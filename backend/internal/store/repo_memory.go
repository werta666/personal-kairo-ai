package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"kairo/backend/internal/textsearch"
)

// memoryTokens 生成一条记忆的可检索词串：标题 + 正文 + 标签 全部参与索引。
func memoryTokens(m *MemoryItem) string {
	return textsearch.TokensText(m.Title + " " + m.Content + " " + strings.Join(m.Tags, " "))
}

// normalizeMemory 为记忆条目补齐默认值，避免调用方遗漏字段。
func normalizeMemory(m *MemoryItem) {
	if m.ID == uuid.Nil {
		m.ID = uuid.New()
	}
	m.Kind = strings.TrimSpace(m.Kind)
	if m.Kind == "" {
		m.Kind = "fact"
	}
	m.Title = strings.TrimSpace(m.Title)
	m.Content = strings.TrimSpace(m.Content)
	if m.Source == "" {
		m.Source = "manual"
	}
	if m.Importance <= 0 || m.Importance > 5 {
		m.Importance = 3
	}
	if m.Status == "" {
		m.Status = "active"
	}
	if m.Tags == nil {
		m.Tags = []string{}
	}
}

// CreateMemoryItem 新增一条长期记忆。
func (s *Store) CreateMemoryItem(ctx context.Context, m *MemoryItem) error {
	normalizeMemory(m)
	tokens := memoryTokens(m)
	err := s.Pool.QueryRow(ctx, `
		INSERT INTO memories (id, kind, title, content, tags, source, session_id, importance, status, search_tokens)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		RETURNING created_at, updated_at
	`, m.ID, m.Kind, m.Title, m.Content, m.Tags, m.Source, m.SessionID, m.Importance, m.Status, tokens).Scan(&m.CreatedAt, &m.UpdatedAt)
	return err
}

// UpdateMemoryItem 更新一条已有记忆的内容、标签与重要度，并重新生成检索词。
func (s *Store) UpdateMemoryItem(ctx context.Context, m *MemoryItem) error {
	normalizeMemory(m)
	tokens := memoryTokens(m)
	err := s.Pool.QueryRow(ctx, `
		UPDATE memories SET
			kind = $2, title = $3, content = $4, tags = $5, importance = $6, status = $7,
			search_tokens = $8, updated_at = now()
		WHERE id = $1
		RETURNING updated_at
	`, m.ID, m.Kind, m.Title, m.Content, m.Tags, m.Importance, m.Status, tokens).Scan(&m.UpdatedAt)
	return err
}

// DeleteMemory 删除一条长期记忆。
func (s *Store) DeleteMemory(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM memories WHERE id = $1`, id)
	return err
}

// ListMemories 列出有效记忆（可选按 kind 过滤），按重要度与更新时间倒序。
func (s *Store) ListMemories(ctx context.Context, kind string, limit int) ([]MemoryItem, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := s.Pool.Query(ctx, `
		SELECT id, kind, title, content, tags, source, session_id, importance, status, created_at, updated_at, last_used_at
		FROM memories
		WHERE status = 'active' AND ($1 = '' OR kind = $1)
		ORDER BY importance DESC, updated_at DESC
		LIMIT $2
	`, strings.TrimSpace(kind), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanMemories(rows)
}

// ListCoreMemories 返回“核心记忆”：用户画像与长期偏好，每轮对话都会自动注入。
func (s *Store) ListCoreMemories(ctx context.Context, limit int) ([]MemoryItem, error) {
	if limit <= 0 || limit > 50 {
		limit = 6
	}
	rows, err := s.Pool.Query(ctx, `
		SELECT id, kind, title, content, tags, source, session_id, importance, status, created_at, updated_at, last_used_at
		FROM memories
		WHERE status = 'active' AND kind IN ('profile', 'preference')
		ORDER BY importance DESC, updated_at DESC
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanMemories(rows)
}

// SearchMemories 按相关性检索长期记忆（同样使用中文二元词 + 覆盖度重排）。
func (s *Store) SearchMemories(ctx context.Context, query string, limit int) ([]MemoryItem, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return []MemoryItem{}, nil
	}
	if limit <= 0 || limit > 50 {
		limit = 6
	}
	qTokens := textsearch.QueryTokens(q)
	tsq := textsearch.TsQuery(qTokens)
	if tsq == "" {
		return []MemoryItem{}, nil
	}
	like := "%" + escapeLike(q) + "%"
	// 先多召回一些候选，再在 Go 侧按覆盖度重排，避免只依赖 ts_rank 排序。
	rows, err := s.Pool.Query(ctx, `
		SELECT id, kind, title, content, tags, source, session_id, importance, status, created_at, updated_at, last_used_at,
		       ts_rank(search_tsv, to_tsquery('simple', $1)) AS rank,
		       CASE WHEN title ILIKE $2 ESCAPE '\' OR content ILIKE $2 ESCAPE '\' THEN 1 ELSE 0 END AS phrase_hit
		FROM memories
		WHERE status = 'active'
		  AND (search_tsv @@ to_tsquery('simple', $1) OR title ILIKE $2 ESCAPE '\' OR content ILIKE $2 ESCAPE '\')
		ORDER BY (ts_rank(search_tsv, to_tsquery('simple', $1)) * 2.0
		          + CASE WHEN title ILIKE $2 ESCAPE '\' OR content ILIKE $2 ESCAPE '\' THEN 1.0 ELSE 0 END) DESC
		LIMIT 60
	`, tsq, like)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type scored struct {
		item  MemoryItem
		score float64
	}
	items := make([]scored, 0, 16)
	for rows.Next() {
		var m MemoryItem
		var rank, phrase float64
		if err := rows.Scan(&m.ID, &m.Kind, &m.Title, &m.Content, &m.Tags, &m.Source, &m.SessionID,
			&m.Importance, &m.Status, &m.CreatedAt, &m.UpdatedAt, &m.LastUsedAt, &rank, &phrase); err != nil {
			return nil, err
		}
		matched := 0
		set := textsearch.TokenSet(m.Title + " " + m.Content + " " + strings.Join(m.Tags, " "))
		for _, qt := range qTokens {
			if _, ok := set[qt]; ok {
				matched++
			}
		}
		cov := 0.0
		if len(qTokens) > 0 {
			cov = float64(matched) / float64(len(qTokens))
		}
		// 重要度只做轻微加权（0~0.4），避免高重要度但完全不相关的记忆压过相关记忆。
		score := rank*2.0 + phrase*1.0 + cov*5.0 + float64(m.Importance)*0.1
		items = append(items, scored{item: m, score: score})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// 简单插入排序（候选最多 60 条），按分数降序。
	for i := 1; i < len(items); i++ {
		for j := i; j > 0 && items[j].score > items[j-1].score; j-- {
			items[j], items[j-1] = items[j-1], items[j]
		}
	}
	if len(items) > limit {
		items = items[:limit]
	}
	out := make([]MemoryItem, 0, len(items))
	for _, it := range items {
		out = append(out, it.item)
	}
	return out, nil
}

// GetMemory 按 ID 读取单条记忆（找不到返回 nil, nil）。
func (s *Store) GetMemory(ctx context.Context, id uuid.UUID) (*MemoryItem, error) {
	var m MemoryItem
	err := s.Pool.QueryRow(ctx, `
		SELECT id, kind, title, content, tags, source, session_id, importance, status, created_at, updated_at, last_used_at
		FROM memories WHERE id = $1
	`, id).Scan(&m.ID, &m.Kind, &m.Title, &m.Content, &m.Tags, &m.Source, &m.SessionID,
		&m.Importance, &m.Status, &m.CreatedAt, &m.UpdatedAt, &m.LastUsedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

// TouchMemories 更新被召回记忆的最后使用时间，便于后续做记忆权重调整（失败不影响主流程）。
func (s *Store) TouchMemories(ctx context.Context, ids []uuid.UUID) {
	if len(ids) == 0 {
		return
	}
	_, _ = s.Pool.Exec(ctx, `UPDATE memories SET last_used_at = $2 WHERE id = ANY($1)`, ids, time.Now().UTC())
}

// scanMemories 把查询结果行扫描为 MemoryItem 列表。
func scanMemories(rows pgx.Rows) ([]MemoryItem, error) {
	out := make([]MemoryItem, 0)
	for rows.Next() {
		var m MemoryItem
		if err := rows.Scan(&m.ID, &m.Kind, &m.Title, &m.Content, &m.Tags, &m.Source, &m.SessionID,
			&m.Importance, &m.Status, &m.CreatedAt, &m.UpdatedAt, &m.LastUsedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
