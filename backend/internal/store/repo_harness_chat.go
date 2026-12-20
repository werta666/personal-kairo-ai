package store

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (s *Store) UpsertHarnessPlugin(ctx context.Context, p *HarnessPlugin) error {
	if len(p.Manifest) == 0 {
		p.Manifest = []byte("{}")
	}
	if len(p.UISchema) == 0 {
		p.UISchema = []byte("[]")
	}
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO harness_plugins (id, name, description, icon, version, status, sidebar_entry, manifest, ui_schema)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			description = EXCLUDED.description,
			icon = EXCLUDED.icon,
			version = EXCLUDED.version,
			status = EXCLUDED.status,
			sidebar_entry = EXCLUDED.sidebar_entry,
			manifest = EXCLUDED.manifest,
			ui_schema = EXCLUDED.ui_schema
	`, p.ID, p.Name, p.Description, p.Icon, p.Version, p.Status, p.SidebarEntry, p.Manifest, p.UISchema)
	return err
}

func (s *Store) ListHarnessPlugins(ctx context.Context) ([]HarnessPlugin, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, name, description, icon, version, status, sidebar_entry, manifest, ui_schema, installed_at
		FROM harness_plugins ORDER BY installed_at ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]HarnessPlugin, 0)
	for rows.Next() {
		var p HarnessPlugin
		if err := rows.Scan(&p.ID, &p.Name, &p.Description, &p.Icon, &p.Version, &p.Status, &p.SidebarEntry, &p.Manifest, &p.UISchema, &p.InstalledAt); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) GetHarnessPlugin(ctx context.Context, id string) (*HarnessPlugin, error) {
	var p HarnessPlugin
	err := s.Pool.QueryRow(ctx, `
		SELECT id, name, description, icon, version, status, sidebar_entry, manifest, ui_schema, installed_at
		FROM harness_plugins WHERE id = $1
	`, id).Scan(&p.ID, &p.Name, &p.Description, &p.Icon, &p.Version, &p.Status, &p.SidebarEntry, &p.Manifest, &p.UISchema, &p.InstalledAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &p, nil
}

func (s *Store) UpdateHarnessPluginStatus(ctx context.Context, id, status string) error {
	_, err := s.Pool.Exec(ctx, `UPDATE harness_plugins SET status = $2 WHERE id = $1`, id, status)
	return err
}

func (s *Store) DeleteHarnessPlugin(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM harness_plugins WHERE id = $1`, id)
	return err
}

func (s *Store) ListPluginRecords(ctx context.Context, pluginID, collection string) ([]PluginRecord, error) {
	if collection == "" {
		collection = "default"
	}
	rows, err := s.Pool.Query(ctx, `
		SELECT id, plugin_id, collection, data, created_at, updated_at
		FROM plugin_records
		WHERE plugin_id = $1 AND collection = $2
		ORDER BY created_at DESC
	`, pluginID, collection)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]PluginRecord, 0)
	for rows.Next() {
		var r PluginRecord
		if err := rows.Scan(&r.ID, &r.PluginID, &r.Collection, &r.Data, &r.CreatedAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) UpsertPluginRecord(ctx context.Context, r *PluginRecord) error {
	if r.ID == uuid.Nil {
		r.ID = uuid.New()
	}
	if r.Collection == "" {
		r.Collection = "default"
	}
	if len(r.Data) == 0 {
		r.Data = []byte("{}")
	}
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO plugin_records (id, plugin_id, collection, data)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()
		WHERE plugin_records.plugin_id = EXCLUDED.plugin_id
	`, r.ID, r.PluginID, r.Collection, r.Data)
	return err
}

func (s *Store) DeletePluginRecord(ctx context.Context, pluginID string, recordID uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM plugin_records WHERE id = $1 AND plugin_id = $2`, recordID, pluginID)
	return err
}

func (s *Store) ListChatSessions(ctx context.Context) ([]ChatSession, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, title, group_name, workspace_id, pinned, created_at, updated_at
		FROM chat_sessions
		ORDER BY pinned DESC, updated_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ChatSession, 0)
	for rows.Next() {
		var cs ChatSession
		if err := rows.Scan(&cs.ID, &cs.Title, &cs.GroupName, &cs.WorkspaceID, &cs.Pinned, &cs.CreatedAt, &cs.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, cs)
	}
	return out, rows.Err()
}

func (s *Store) CreateChatSession(ctx context.Context, title string) (*ChatSession, error) {
	return s.CreateChatSessionWithMeta(ctx, title, "默认分组", "default")
}

func (s *Store) CreateChatSessionWithMeta(ctx context.Context, title, groupName, workspaceID string) (*ChatSession, error) {
	if title == "" {
		title = "新会话"
	}
	if groupName == "" {
		groupName = "默认分组"
	}
	if workspaceID == "" {
		workspaceID = "default"
	}
	cs := &ChatSession{
		ID:          uuid.New(),
		Title:       title,
		GroupName:   groupName,
		WorkspaceID: workspaceID,
	}
	err := s.Pool.QueryRow(ctx, `
		INSERT INTO chat_sessions (id, title, group_name, workspace_id)
		VALUES ($1, $2, $3, $4)
		RETURNING pinned, created_at, updated_at
	`, cs.ID, cs.Title, cs.GroupName, cs.WorkspaceID).Scan(&cs.Pinned, &cs.CreatedAt, &cs.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return cs, nil
}

func (s *Store) UpdateChatSession(ctx context.Context, id uuid.UUID, title, groupName, workspaceID *string, pinned *bool) (*ChatSession, error) {
	var cs ChatSession
	err := s.Pool.QueryRow(ctx, `
		UPDATE chat_sessions SET
			title = COALESCE($2, title),
			group_name = COALESCE($3, group_name),
			workspace_id = COALESCE($4, workspace_id),
			pinned = COALESCE($5, pinned),
			updated_at = now()
		WHERE id = $1
		RETURNING id, title, group_name, workspace_id, pinned, created_at, updated_at
	`, id, title, groupName, workspaceID, pinned).Scan(&cs.ID, &cs.Title, &cs.GroupName, &cs.WorkspaceID, &cs.Pinned, &cs.CreatedAt, &cs.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &cs, nil
}

func (s *Store) DeleteChatSession(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM chat_sessions WHERE id = $1`, id)
	return err
}

// DeleteChatGroup permanently deletes every session (and its messages) in a group.
func (s *Store) DeleteChatGroup(ctx context.Context, groupName string) (int64, error) {
	tag, err := s.Pool.Exec(ctx, `DELETE FROM chat_sessions WHERE group_name = $1`, groupName)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// SearchChatSessions matches session titles and message content (case-insensitive).
func (s *Store) SearchChatSessions(ctx context.Context, q string, limit int) ([]SessionSearchHit, error) {
	q = strings.TrimSpace(q)
	out := make([]SessionSearchHit, 0)
	if q == "" {
		return out, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	like := "%" + q + "%"
	rows, err := s.Pool.Query(ctx, `
		SELECT s.id::text, s.title, s.group_name,
			COALESCE((
				SELECT m.content FROM chat_messages m
				WHERE m.session_id = s.id AND m.content ILIKE $1
				ORDER BY m.id DESC LIMIT 1
			), '')
		FROM chat_sessions s
		WHERE s.title ILIKE $1
		   OR EXISTS (SELECT 1 FROM chat_messages m WHERE m.session_id = s.id AND m.content ILIKE $1)
		ORDER BY s.pinned DESC, s.updated_at DESC
		LIMIT $2
	`, like, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var h SessionSearchHit
		var content string
		if err := rows.Scan(&h.SessionID, &h.Title, &h.GroupName, &content); err != nil {
			return nil, err
		}
		if content != "" {
			h.MatchKind = "message"
			h.Snippet = snippetAround(content, q, 28)
		} else {
			h.MatchKind = "title"
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

// snippetAround returns a short window of text centered on the first match of q.
func snippetAround(text, q string, radius int) string {
	if text == "" {
		return ""
	}
	runes := []rune(strings.ReplaceAll(text, "\n", " "))
	lowerRunes := []rune(strings.ToLower(string(runes)))
	qr := []rune(strings.ToLower(q))
	idx := -1
	for i := 0; i+len(qr) <= len(lowerRunes); i++ {
		if string(lowerRunes[i:i+len(qr)]) == string(qr) {
			idx = i
			break
		}
	}
	if idx < 0 {
		if len(runes) > radius*2 {
			return string(runes[:radius*2]) + "…"
		}
		return string(runes)
	}
	start := idx - radius
	if start < 0 {
		start = 0
	}
	end := idx + len(qr) + radius
	if end > len(runes) {
		end = len(runes)
	}
	prefix, suffix := "", ""
	if start > 0 {
		prefix = "…"
	}
	if end < len(runes) {
		suffix = "…"
	}
	return prefix + string(runes[start:end]) + suffix
}

func (s *Store) ForkChatSession(ctx context.Context, srcID uuid.UUID) (*ChatSession, error) {
	var title, groupName, wsID string
	err := s.Pool.QueryRow(ctx, `SELECT title, group_name, workspace_id FROM chat_sessions WHERE id = $1`, srcID).Scan(&title, &groupName, &wsID)
	if err != nil {
		return nil, err
	}
	forked, err := s.CreateChatSessionWithMeta(ctx, title+" (分叉)", groupName, wsID)
	if err != nil {
		return nil, err
	}
	_, err = s.Pool.Exec(ctx, `
		INSERT INTO chat_messages (session_id, role, content, tool_calls)
		SELECT $1, role, content, tool_calls FROM chat_messages WHERE session_id = $2 ORDER BY id ASC
	`, forked.ID, srcID)
	if err != nil {
		return nil, err
	}
	return forked, nil
}

func (s *Store) EnsureDefaultWorkspace(ctx context.Context, workspaceDir string) error {
	readDirs := []string{
		workspaceDir + "/library",
		workspaceDir + "/memory",
	}
	outputDir := workspaceDir + "/outputs"
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO workspaces (id, name, read_dirs, output_dir, is_default)
		VALUES ('default', '默认工作区', $1, $2, true)
		ON CONFLICT (id) DO UPDATE
		SET name = '默认工作区',
		    read_dirs = EXCLUDED.read_dirs,
		    output_dir = EXCLUDED.output_dir,
		    is_default = true
	`, readDirs, outputDir)
	return err
}

func (s *Store) ListWorkspaces(ctx context.Context) ([]WorkspaceProfile, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, name, read_dirs, output_dir, is_default, created_at
		FROM workspaces ORDER BY is_default DESC, created_at ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]WorkspaceProfile, 0)
	for rows.Next() {
		var w WorkspaceProfile
		if err := rows.Scan(&w.ID, &w.Name, &w.ReadDirs, &w.OutputDir, &w.IsDefault, &w.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (s *Store) GetWorkspace(ctx context.Context, id string) (*WorkspaceProfile, error) {
	if id == "" {
		id = "default"
	}
	var w WorkspaceProfile
	err := s.Pool.QueryRow(ctx, `
		SELECT id, name, read_dirs, output_dir, is_default, created_at
		FROM workspaces WHERE id = $1
	`, id).Scan(&w.ID, &w.Name, &w.ReadDirs, &w.OutputDir, &w.IsDefault, &w.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &w, nil
}

func (s *Store) UpsertWorkspace(ctx context.Context, w *WorkspaceProfile) error {
	if w.ID == "" {
		w.ID = "ws-" + uuid.NewString()[:8]
	}
	if w.ReadDirs == nil {
		w.ReadDirs = []string{}
	}
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO workspaces (id, name, read_dirs, output_dir, is_default)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			read_dirs = EXCLUDED.read_dirs,
			output_dir = EXCLUDED.output_dir
	`, w.ID, w.Name, w.ReadDirs, w.OutputDir, w.IsDefault)
	return err
}

func (s *Store) DeleteWorkspace(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1 AND is_default = false`, id)
	return err
}

func (s *Store) AppendChatTelemetry(ctx context.Context, t *ChatTelemetry) error {
	bdRaw, _ := json.Marshal(t.Breakdown)
	trRaw, _ := json.Marshal(t.Trace)
	if t.Trace == nil {
		trRaw = []byte("[]")
	}
	srRaw, _ := json.Marshal(t.Sources)
	if t.Sources == nil {
		srRaw = []byte("[]")
	}
	var teamRaw []byte
	if t.TeamRun != nil {
		teamRaw, _ = json.Marshal(t.TeamRun)
	}
	return s.Pool.QueryRow(ctx, `
		INSERT INTO chat_telemetry (
			session_id, round_index, model_name, status,
			prompt_tokens, completion_tokens, cached_tokens, total_tokens, context_used, context_window,
			ttft_ms, duration_ms, tok_per_sec, tool_steps, usage_source,
			breakdown, trace, sources, team_run, error_message
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
		RETURNING id, created_at
	`,
		t.SessionID, t.RoundIndex, t.ModelName, t.Status,
		t.PromptTokens, t.CompletionTokens, t.CachedTokens, t.TotalTokens, t.ContextUsed, t.ContextWindow,
		t.TTFTMs, t.DurationMs, t.TokPerSec, t.ToolSteps, t.UsageSource,
		bdRaw, trRaw, srRaw, teamRaw, t.ErrorMessage,
	).Scan(&t.ID, &t.CreatedAt)
}

func (s *Store) ListChatTelemetry(ctx context.Context, sessionID uuid.UUID) ([]ChatTelemetry, SessionTelemetrySummary, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, session_id, round_index, model_name, status,
			prompt_tokens, completion_tokens, cached_tokens, total_tokens, context_used, context_window,
			ttft_ms, duration_ms, tok_per_sec, tool_steps, usage_source,
			breakdown, trace, sources, team_run, error_message, created_at
		FROM chat_telemetry WHERE session_id = $1 ORDER BY round_index ASC, id ASC
	`, sessionID)
	if err != nil {
		return nil, SessionTelemetrySummary{}, err
	}
	defer rows.Close()

	items := make([]ChatTelemetry, 0)
	var sum SessionTelemetrySummary
	sum.ContextWindow = 128000
	var tokRateSum float64
	var tokRateCount int

	for rows.Next() {
		var t ChatTelemetry
		var bdRaw, trRaw, srRaw, teamRaw []byte
		if err := rows.Scan(
			&t.ID, &t.SessionID, &t.RoundIndex, &t.ModelName, &t.Status,
			&t.PromptTokens, &t.CompletionTokens, &t.CachedTokens, &t.TotalTokens, &t.ContextUsed, &t.ContextWindow,
			&t.TTFTMs, &t.DurationMs, &t.TokPerSec, &t.ToolSteps, &t.UsageSource,
			&bdRaw, &trRaw, &srRaw, &teamRaw, &t.ErrorMessage, &t.CreatedAt,
		); err != nil {
			return nil, sum, err
		}
		_ = json.Unmarshal(bdRaw, &t.Breakdown)
		_ = json.Unmarshal(trRaw, &t.Trace)
		_ = json.Unmarshal(srRaw, &t.Sources)
		if len(teamRaw) > 0 && string(teamRaw) != "null" {
			var tr TeamRunState
			if err := json.Unmarshal(teamRaw, &tr); err == nil {
				t.TeamRun = &tr
			}
		}

		effectiveCtx := EffectiveContextUsed(t)
		t.ContextUsed = effectiveCtx
		items = append(items, t)

		sum.Rounds++
		sum.TotalSteps += t.ToolSteps
		sum.TotalTokens += t.TotalTokens
		sum.PromptTokens += t.PromptTokens
		sum.CachedTokens += t.CachedTokens
		sum.ContextUsed = effectiveCtx
		if t.ContextWindow > 0 {
			sum.ContextWindow = t.ContextWindow
		}
		if t.TokPerSec > 0 {
			tokRateSum += t.TokPerSec
			tokRateCount++
		}
		if t.Status != "ok" {
			sum.ErrorCount++
		}
	}
	if sum.PromptTokens > 0 {
		sum.CacheHitRate = float64(sum.CachedTokens) / float64(sum.PromptTokens) * 100.0
	}
	if sum.ContextWindow > 0 {
		sum.ContextPercent = float64(sum.ContextUsed) / float64(sum.ContextWindow) * 100.0
	}
	if tokRateCount > 0 {
		sum.AvgTokPerSec = tokRateSum / float64(tokRateCount)
	}
	return items, sum, rows.Err()
}

// EffectiveContextUsed returns single-request context occupancy, falling back
// cleanly for legacy rows recorded before context_used was persisted.
func EffectiveContextUsed(t ChatTelemetry) int {
	if t.ContextUsed > 0 {
		return t.ContextUsed
	}
	bdSum := t.Breakdown.System + t.Breakdown.Tools + t.Breakdown.Skills + t.Breakdown.History + t.Breakdown.ToolOutputs
	if t.ToolSteps > 0 && bdSum > 0 {
		return bdSum
	}
	if t.ToolSteps > 0 {
		return (t.PromptTokens + t.CompletionTokens) / (t.ToolSteps + 1)
	}
	return t.PromptTokens + t.CompletionTokens
}

func (s *Store) ListChatMessages(ctx context.Context, sessionID uuid.UUID) ([]ChatMessage, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, session_id, role, content, tool_calls, created_at
		FROM chat_messages WHERE session_id = $1 ORDER BY id ASC
	`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ChatMessage, 0)
	for rows.Next() {
		var m ChatMessage
		if err := rows.Scan(&m.ID, &m.SessionID, &m.Role, &m.Content, &m.ToolCalls, &m.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// ListChatMessagesAfter 只返回 ID 大于 afterID 的消息，配合会话摘要实现“摘要 + 增量消息”的上下文重建。
func (s *Store) ListChatMessagesAfter(ctx context.Context, sessionID uuid.UUID, afterID int64) ([]ChatMessage, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, session_id, role, content, tool_calls, created_at
		FROM chat_messages WHERE session_id = $1 AND id > $2 ORDER BY id ASC
	`, sessionID, afterID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ChatMessage, 0)
	for rows.Next() {
		var m ChatMessage
		if err := rows.Scan(&m.ID, &m.SessionID, &m.Role, &m.Content, &m.ToolCalls, &m.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// GetChatContext 读取会话的滚动上下文摘要，以及摘要已经覆盖到的最后一条消息 ID。
func (s *Store) GetChatContext(ctx context.Context, sessionID uuid.UUID) (summary string, uptoID int64, err error) {
	err = s.Pool.QueryRow(ctx, `
		SELECT context_summary, summary_upto_id FROM chat_sessions WHERE id = $1
	`, sessionID).Scan(&summary, &uptoID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0, nil
	}
	return summary, uptoID, err
}

// SaveChatContext 持久化会话的滚动摘要与覆盖边界，使上下文压缩结果在后续轮次继续生效。
func (s *Store) SaveChatContext(ctx context.Context, sessionID uuid.UUID, summary string, uptoID int64) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE chat_sessions SET context_summary = $2, summary_upto_id = $3, updated_at = now() WHERE id = $1
	`, sessionID, summary, uptoID)
	return err
}

func (s *Store) AppendChatMessage(ctx context.Context, sessionID uuid.UUID, role, content string, toolCalls json.RawMessage) (*ChatMessage, error) {
	if len(toolCalls) == 0 {
		toolCalls = []byte("[]")
	}
	m := &ChatMessage{
		SessionID: sessionID,
		Role:      role,
		Content:   content,
		ToolCalls: toolCalls,
	}
	err := s.Pool.QueryRow(ctx, `
		INSERT INTO chat_messages (session_id, role, content, tool_calls)
		VALUES ($1, $2, $3, $4) RETURNING id, created_at
	`, sessionID, role, content, toolCalls).Scan(&m.ID, &m.CreatedAt)
	if err != nil {
		return nil, err
	}
	_, _ = s.Pool.Exec(ctx, `UPDATE chat_sessions SET updated_at = now() WHERE id = $1`, sessionID)
	return m, nil
}
