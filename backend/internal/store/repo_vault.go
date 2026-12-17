package store

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (s *Store) GetDocumentByPath(ctx context.Context, relPath string) (*Document, error) {
	var d Document
	err := s.Pool.QueryRow(ctx, `
		SELECT id, kind, rel_path, title, mime_type, size_bytes, sha256, tags, frontmatter, excerpt, mtime, created_at
		FROM documents WHERE rel_path = $1
	`, relPath).Scan(&d.ID, &d.Kind, &d.RelPath, &d.Title, &d.MimeType, &d.SizeBytes, &d.SHA256, &d.Tags, &d.Frontmatter, &d.Excerpt, &d.MTime, &d.CreatedAt)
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
		SELECT id, kind, rel_path, title, mime_type, size_bytes, sha256, tags, frontmatter, excerpt, mtime, created_at
		FROM documents WHERE id = $1
	`, id).Scan(&d.ID, &d.Kind, &d.RelPath, &d.Title, &d.MimeType, &d.SizeBytes, &d.SHA256, &d.Tags, &d.Frontmatter, &d.Excerpt, &d.MTime, &d.CreatedAt)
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
		SELECT id, kind, rel_path, title, mime_type, size_bytes, sha256, tags, frontmatter, excerpt, mtime, created_at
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
		if err := rows.Scan(&d.ID, &d.Kind, &d.RelPath, &d.Title, &d.MimeType, &d.SizeBytes, &d.SHA256, &d.Tags, &d.Frontmatter, &d.Excerpt, &d.MTime, &d.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) UpsertDocument(ctx context.Context, d *Document, chunks []string, wikiLinks []string) error {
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

	err = tx.QueryRow(ctx, `
		INSERT INTO documents (id, kind, rel_path, title, mime_type, size_bytes, sha256, tags, frontmatter, excerpt, mtime)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		ON CONFLICT (rel_path) DO UPDATE SET
			kind = EXCLUDED.kind,
			title = EXCLUDED.title,
			mime_type = EXCLUDED.mime_type,
			size_bytes = EXCLUDED.size_bytes,
			sha256 = EXCLUDED.sha256,
			tags = EXCLUDED.tags,
			frontmatter = EXCLUDED.frontmatter,
			excerpt = EXCLUDED.excerpt,
			mtime = EXCLUDED.mtime
		RETURNING id
	`, d.ID, d.Kind, d.RelPath, d.Title, d.MimeType, d.SizeBytes, d.SHA256, d.Tags, d.Frontmatter, d.Excerpt, d.MTime).Scan(&d.ID)
	if err != nil {
		return err
	}

	if _, err := tx.Exec(ctx, `DELETE FROM document_chunks WHERE doc_id = $1`, d.ID); err != nil {
		return err
	}
	for i, c := range chunks {
		if strings.TrimSpace(c) == "" {
			continue
		}
		if _, err := tx.Exec(ctx, `INSERT INTO document_chunks (doc_id, chunk_index, content) VALUES ($1, $2, $3)`, d.ID, i, c); err != nil {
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

	like := "%" + q + "%"
	rows, err := s.Pool.Query(ctx, `
		WITH ranked AS (
			SELECT
				d.id,
				d.kind,
				d.rel_path,
				d.title,
				d.tags,
				COALESCE(c.content, d.excerpt) AS snippet,
				(
					CASE WHEN d.title ILIKE $2 THEN 3.0 ELSE 0.0 END +
					CASE WHEN c.content ILIKE $2 THEN 1.5 ELSE 0.0 END +
					COALESCE(ts_rank(c.tsv, plainto_tsquery('simple', $1)), 0.0) * 2.0
				) AS score,
				ROW_NUMBER() OVER (PARTITION BY d.id ORDER BY (
					CASE WHEN d.title ILIKE $2 THEN 3.0 ELSE 0.0 END +
					CASE WHEN c.content ILIKE $2 THEN 1.5 ELSE 0.0 END +
					COALESCE(ts_rank(c.tsv, plainto_tsquery('simple', $1)), 0.0) * 2.0
				) DESC) AS rn
			FROM documents d
			LEFT JOIN document_chunks c ON c.doc_id = d.id
			WHERE ($3 = '' OR d.kind = $3)
			  AND ($4 = '' OR $4 = ANY(d.tags))
			  AND (
				d.title ILIKE $2
				OR d.rel_path ILIKE $2
				OR COALESCE(c.content, '') ILIKE $2
				OR c.tsv @@ plainto_tsquery('simple', $1)
			  )
		)
		SELECT id, kind, rel_path, title, tags, LEFT(snippet, 260), score
		FROM ranked
		WHERE rn = 1
		ORDER BY score DESC
		LIMIT $5
	`, q, like, kind, tag, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	hits := make([]SearchHit, 0)
	for rows.Next() {
		var h SearchHit
		if err := rows.Scan(&h.DocID, &h.Kind, &h.RelPath, &h.Title, &h.Tags, &h.Snippet, &h.Score); err != nil {
			return nil, err
		}
		hits = append(hits, h)
	}
	return hits, rows.Err()
}

func (s *Store) GetMemoryGraph(ctx context.Context) (GraphData, error) {
	graph := GraphData{
		Nodes: make([]GraphNode, 0),
		Edges: make([]GraphEdge, 0),
	}
	rows, err := s.Pool.Query(ctx, `SELECT id::text, title, kind, rel_path FROM documents WHERE kind = 'memory' ORDER BY title`)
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
