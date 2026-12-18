package store

import (
	"context"
	"errors"
	"sort"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"kairo/backend/internal/textsearch"
)

// CurrentIndexVersion 是当前资料库分块/检索词结构的版本号。
// 代码逻辑升级后递增该值，Vault 启动扫描会发现旧版本文档并自动重建索引。
// v3：只有知识库（memory/，含笔记与导入文件）生成 RAG 分块，解析记录（library/）不再索引。
// v4：新增 .xls 表格解析与 .csv/.tsv 编码及分隔符自动识别。
const CurrentIndexVersion = 4

func (s *Store) GetDocumentByPath(ctx context.Context, relPath string) (*Document, error) {
	var d Document
	err := s.Pool.QueryRow(ctx, `
		SELECT id, kind, rel_path, title, mime_type, size_bytes, sha256, tags, frontmatter, excerpt, mtime, created_at, index_version
		FROM documents WHERE rel_path = $1
	`, relPath).Scan(&d.ID, &d.Kind, &d.RelPath, &d.Title, &d.MimeType, &d.SizeBytes, &d.SHA256, &d.Tags, &d.Frontmatter, &d.Excerpt, &d.MTime, &d.CreatedAt, &d.IndexVersion)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &d, nil
}

func (s *Store) GetDocumentByID(ctx context.Context, id uuid.UUID) (*Document, error) {
	var d Document
	err := s.Pool.QueryRow(ctx, `
		SELECT id, kind, rel_path, title, mime_type, size_bytes, sha256, tags, frontmatter, excerpt, mtime, created_at, index_version
		FROM documents WHERE id = $1
	`, id).Scan(&d.ID, &d.Kind, &d.RelPath, &d.Title, &d.MimeType, &d.SizeBytes, &d.SHA256, &d.Tags, &d.Frontmatter, &d.Excerpt, &d.MTime, &d.CreatedAt, &d.IndexVersion)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &d, nil
}

func (s *Store) ListDocuments(ctx context.Context, kind, tag string) ([]Document, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, kind, rel_path, title, mime_type, size_bytes, sha256, tags, frontmatter, excerpt, mtime, created_at, index_version
		FROM documents
		WHERE ($1 = '' OR kind = $1)
		  AND ($2 = '' OR $2 = ANY(tags))
		ORDER BY mtime DESC, created_at DESC
	`, kind, tag)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Document, 0)
	for rows.Next() {
		var d Document
		if err := rows.Scan(&d.ID, &d.Kind, &d.RelPath, &d.Title, &d.MimeType, &d.SizeBytes, &d.SHA256, &d.Tags, &d.Frontmatter, &d.Excerpt, &d.MTime, &d.CreatedAt, &d.IndexVersion); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) UpsertDocument(ctx context.Context, d *Document, chunks []ChunkRecord, wikiLinks []string) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if d.ID == uuid.Nil {
		d.ID = uuid.New()
	}
	if len(d.Frontmatter) == 0 {
		d.Frontmatter = []byte("{}")
	}
	if d.Tags == nil {
		d.Tags = []string{}
	}
	d.IndexVersion = CurrentIndexVersion

	err = tx.QueryRow(ctx, `
		INSERT INTO documents (id, kind, rel_path, title, mime_type, size_bytes, sha256, tags, frontmatter, excerpt, mtime, index_version)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		ON CONFLICT (rel_path) DO UPDATE SET
			kind = EXCLUDED.kind,
			title = EXCLUDED.title,
			mime_type = EXCLUDED.mime_type,
			size_bytes = EXCLUDED.size_bytes,
			sha256 = EXCLUDED.sha256,
			tags = EXCLUDED.tags,
			frontmatter = EXCLUDED.frontmatter,
			excerpt = EXCLUDED.excerpt,
			mtime = EXCLUDED.mtime,
			index_version = EXCLUDED.index_version
		RETURNING id
	`, d.ID, d.Kind, d.RelPath, d.Title, d.MimeType, d.SizeBytes, d.SHA256, d.Tags, d.Frontmatter, d.Excerpt, d.MTime, d.IndexVersion).Scan(&d.ID)
	if err != nil {
		return err
	}

	if _, err := tx.Exec(ctx, `DELETE FROM document_chunks WHERE doc_id = $1`, d.ID); err != nil {
		return err
	}
	for i, c := range chunks {
		if strings.TrimSpace(c.Content) == "" {
			continue
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO document_chunks (doc_id, chunk_index, content, heading, search_tokens)
			VALUES ($1, $2, $3, $4, $5)
		`, d.ID, i, c.Content, c.Heading, c.Tokens); err != nil {
			return err
		}
	}

	if _, err := tx.Exec(ctx, `DELETE FROM memory_links WHERE source_doc_id = $1`, d.ID); err != nil {
		return err
	}
	seen := make(map[string]struct{}, len(wikiLinks))
	for _, target := range wikiLinks {
		t := strings.TrimSpace(target)
		if t == "" {
			continue
		}
		if _, ok := seen[t]; ok {
			continue
		}
		seen[t] = struct{}{}
		_, err := tx.Exec(ctx, `
			INSERT INTO memory_links (source_doc_id, target_title, target_doc_id)
			VALUES ($1, $2, (SELECT id FROM documents WHERE kind = 'memory' AND lower(title) = lower($2) LIMIT 1))
			ON CONFLICT DO NOTHING
		`, d.ID, t)
		if err != nil {
			return err
		}
	}

	// Backfill any previously dangling links pointing to this note's title.
	if d.Kind == "memory" {
		if _, err := tx.Exec(ctx, `
			UPDATE memory_links
			SET target_doc_id = $1
			WHERE lower(target_title) = lower($2) AND target_doc_id IS NULL
		`, d.ID, d.Title); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

func (s *Store) DeleteDocumentByPath(ctx context.Context, relPath string) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM documents WHERE rel_path = $1`, relPath)
	return err
}

func (s *Store) GetBacklinks(ctx context.Context, title string, docID uuid.UUID) ([]Backlink, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT d.id, d.title, d.rel_path, d.excerpt
		FROM memory_links ml
		JOIN documents d ON d.id = ml.source_doc_id
		WHERE (ml.target_doc_id = $1 OR lower(ml.target_title) = lower($2))
		  AND d.id <> $1
		ORDER BY d.mtime DESC
	`, docID, title)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Backlink, 0)
	for rows.Next() {
		var b Backlink
		if err := rows.Scan(&b.SourceDocID, &b.SourceTitle, &b.SourcePath, &b.Excerpt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// escapeLike 转义 LIKE 通配符，保证用户输入按字面匹配。
func escapeLike(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

// rankedChunkHits 是混合检索的核心：
// 1) PostgreSQL 先用中文二元词 tsvector 召回（解决中文自然语言查询）+ 子串/短语兜底；
// 2) 每个文档最多取 3 个候选分块，避免某个标题命中的大文档挤占候选池；
// 3) 回到 Go 做二次重排：计算查询词覆盖度、标题覆盖度、短语精确命中，形成最终相关性分数。
// 全程不依赖 embedding / 向量库，只使用 PostgreSQL 与确定性算法，结果可复现、可解释。
func (s *Store) rankedChunkHits(ctx context.Context, query, kind, tag string, candidateLimit int) ([]ChunkHit, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, nil
	}
	if candidateLimit <= 0 || candidateLimit > 300 {
		candidateLimit = 160
	}
	qTokens := textsearch.QueryTokens(q)
	tsq := textsearch.TsQuery(qTokens)
	if tsq == "" {
		// 纯标点等无法构词时，用一个不可能命中的占位词，实际匹配交给 ILIKE 兜底。
		tsq = "kairoimpossibletoken"
	}
	like := "%" + escapeLike(q) + "%"

	rows, err := s.Pool.Query(ctx, `
		WITH q AS (SELECT to_tsquery('simple', $1) AS tsq),
		scored AS (
			SELECT
				c.doc_id,
				c.chunk_index,
				c.content,
				c.heading,
				d.kind,
				d.rel_path,
				d.title,
				d.tags,
				ts_rank_cd(c.search_tsv, q.tsq, 32) AS rank,
				CASE WHEN d.title ILIKE $2 ESCAPE '\' THEN 1.0 ELSE 0.0 END AS title_exact,
				CASE WHEN c.content ILIKE $2 ESCAPE '\' THEN 1.0 ELSE 0.0 END AS phrase_hit,
				CASE WHEN d.rel_path ILIKE $2 ESCAPE '\' THEN 1.0 ELSE 0.0 END AS path_hit,
				ROW_NUMBER() OVER (
					PARTITION BY c.doc_id
					ORDER BY ts_rank_cd(c.search_tsv, q.tsq, 32) DESC,
						CASE WHEN c.content ILIKE $2 ESCAPE '\' THEN 1 ELSE 0 END DESC,
						c.chunk_index ASC
				) AS rn
			FROM document_chunks c
			JOIN documents d ON d.id = c.doc_id
			CROSS JOIN q
			WHERE d.kind = 'memory'
			  AND ($3 = '' OR d.kind = $3)
			  AND ($4 = '' OR $4 = ANY(d.tags))
			  AND (
				c.search_tsv @@ q.tsq
				OR d.title ILIKE $2 ESCAPE '\'
				OR c.content ILIKE $2 ESCAPE '\'
				OR d.rel_path ILIKE $2 ESCAPE '\'
			  )
		)
		SELECT doc_id, chunk_index, content, heading, kind, rel_path, title, tags,
		       rank, title_exact, phrase_hit, path_hit
		FROM scored
		WHERE rn <= 3
		ORDER BY (rank * 3.0 + title_exact * 4.0 + phrase_hit * 2.0 + path_hit) DESC, chunk_index ASC
		LIMIT $5
	`, tsq, like, kind, tag, candidateLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type scoredHit struct {
		hit  ChunkHit
		base float64
	}
	cands := make([]scoredHit, 0, 64)
	lowerQuery := strings.ToLower(q)
	for rows.Next() {
		var h ChunkHit
		var heading string
		var rank, titleExact, phraseHit, pathHit float64
		if err := rows.Scan(&h.DocID, &h.ChunkIndex, &h.Content, &heading, &h.Kind, &h.RelPath, &h.Title, &h.Tags,
			&rank, &titleExact, &phraseHit, &pathHit); err != nil {
			return nil, err
		}
		h.Heading = heading
		base := rank*3.0 + titleExact*4.0 + phraseHit*2.0 + pathHit

		// Go 侧重排：计算查询词在“标题+章节+正文”中的覆盖比例。
		contentMatch := 0
		contentSet := textsearch.TokenSet(heading + " " + h.Content)
		for _, qt := range qTokens {
			if _, ok := contentSet[qt]; ok {
				contentMatch++
			}
		}
		contentCov := 0.0
		if len(qTokens) > 0 {
			contentCov = float64(contentMatch) / float64(len(qTokens))
		}
		titleMatch := 0
		titleSet := textsearch.TokenSet(h.Title)
		for _, qt := range qTokens {
			if _, ok := titleSet[qt]; ok {
				titleMatch++
			}
		}
		titleCov := 0.0
		if len(qTokens) > 0 {
			titleCov = float64(titleMatch) / float64(len(qTokens))
		}
		tagBonus := 0.0
		for _, t := range h.Tags {
			if strings.Contains(strings.ToLower(t), lowerQuery) || strings.Contains(lowerQuery, strings.ToLower(t)) {
				tagBonus = 0.8
				break
			}
		}
		h.Score = base + contentCov*6.0 + titleCov*3.0 + tagBonus
		cands = append(cands, scoredHit{hit: h, base: h.Score})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	sort.SliceStable(cands, func(i, j int) bool {
		if cands[i].base != cands[j].base {
			return cands[i].base > cands[j].base
		}
		return cands[i].hit.ChunkIndex < cands[j].hit.ChunkIndex
	})
	out := make([]ChunkHit, 0, len(cands))
	for _, c := range cands {
		out = append(out, c.hit)
	}
	return out, nil
}

// SearchChunks 返回分块级检索结果（供 Agent RAG 使用），每条结果携带完整分块正文与章节标题。
// 同一文档最多返回 2 个分块，保证结果多样性。
func (s *Store) SearchChunks(ctx context.Context, query, kind, tag string, limit int) ([]ChunkHit, error) {
	if limit <= 0 || limit > 50 {
		limit = 10
	}
	ranked, err := s.rankedChunkHits(ctx, query, kind, tag, 160)
	if err != nil {
		return nil, err
	}
	perDoc := map[uuid.UUID]int{}
	out := make([]ChunkHit, 0, limit)
	for _, c := range ranked {
		if perDoc[c.DocID] >= 2 {
			continue
		}
		perDoc[c.DocID]++
		out = append(out, c)
		if len(out) >= limit {
			break
		}
	}
	return out, nil
}

// SearchDocuments 返回文档级检索结果（供资料库页面与离线模式使用）。
// 内部复用分块混合检索，再按文档聚合取最高分的分块摘要。
func (s *Store) SearchDocuments(ctx context.Context, query, kind, tag string, limit int) ([]SearchHit, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	q := strings.TrimSpace(query)
	if q == "" {
		docs, err := s.ListDocuments(ctx, kind, tag)
		if err != nil {
			return nil, err
		}
		if len(docs) > limit {
			docs = docs[:limit]
		}
		hits := make([]SearchHit, 0, len(docs))
		for _, d := range docs {
			hits = append(hits, SearchHit{
				DocID:   d.ID,
				Kind:    d.Kind,
				RelPath: d.RelPath,
				Title:   d.Title,
				Tags:    d.Tags,
				Snippet: d.Excerpt,
				Score:   1.0,
			})
		}
		return hits, nil
	}

	ranked, err := s.rankedChunkHits(ctx, q, kind, tag, 200)
	if err != nil {
		return nil, err
	}
	seen := map[uuid.UUID]bool{}
	hits := make([]SearchHit, 0, limit)
	for _, c := range ranked {
		if seen[c.DocID] {
			continue
		}
		seen[c.DocID] = true
		hits = append(hits, SearchHit{
			DocID:   c.DocID,
			Kind:    c.Kind,
			RelPath: c.RelPath,
			Title:   c.Title,
			Tags:    c.Tags,
			Snippet: textsearch.Snippet(c.Content, q, 260),
			Score:   c.Score,
		})
		if len(hits) >= limit {
			break
		}
	}
	return hits, nil
}

func (s *Store) GetMemoryGraph(ctx context.Context) (GraphData, error) {
	graph := GraphData{
		Nodes: make([]GraphNode, 0),
		Edges: make([]GraphEdge, 0),
	}
	rows, err := s.Pool.Query(ctx, `SELECT id::text, title, kind, rel_path FROM documents WHERE kind = 'memory' AND lower(rel_path) LIKE '%.md' ORDER BY title`)
	if err != nil {
		return graph, err
	}
	defer rows.Close()

	deg := map[string]int{}
	byID := map[string]bool{}
	for rows.Next() {
		var n GraphNode
		if err := rows.Scan(&n.ID, &n.Title, &n.Kind, &n.Path); err != nil {
			return graph, err
		}
		byID[n.ID] = true
		graph.Nodes = append(graph.Nodes, n)
	}
	if err := rows.Err(); err != nil {
		return graph, err
	}

	edgeRows, err := s.Pool.Query(ctx, `
		SELECT source_doc_id::text, COALESCE(target_doc_id::text, 'ghost:' || target_title), target_title, target_doc_id IS NOT NULL
		FROM memory_links
	`)
	if err != nil {
		return graph, err
	}
	defer edgeRows.Close()

	ghosts := map[string]string{}
	for edgeRows.Next() {
		var src, dst, title string
		var exists bool
		if err := edgeRows.Scan(&src, &dst, &title, &exists); err != nil {
			return graph, err
		}
		if !exists {
			ghosts[dst] = title
		}
		graph.Edges = append(graph.Edges, GraphEdge{Source: src, Target: dst})
		deg[src]++
		deg[dst]++
	}
	if err := edgeRows.Err(); err != nil {
		return graph, err
	}

	for id, title := range ghosts {
		if !byID[id] {
			graph.Nodes = append(graph.Nodes, GraphNode{ID: id, Title: title, Kind: "ghost", Deg: deg[id]})
		}
	}
	for i := range graph.Nodes {
		graph.Nodes[i].Deg = deg[graph.Nodes[i].ID]
	}
	return graph, nil
}
