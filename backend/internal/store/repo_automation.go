package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// --- Scheduled Tasks ---

func (s *Store) ListScheduledTasks(ctx context.Context) ([]ScheduledTask, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, name, description, skill_id, report_group_id, recurrence, cron_expr,
		       enabled, show_in_calendar, last_run_at, last_status, last_message, created_at, updated_at
		FROM scheduled_tasks
		ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ScheduledTask, 0)
	for rows.Next() {
		t, err := scanScheduledTask(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *Store) GetScheduledTask(ctx context.Context, id uuid.UUID) (*ScheduledTask, error) {
	row := s.Pool.QueryRow(ctx, `
		SELECT id, name, description, skill_id, report_group_id, recurrence, cron_expr,
		       enabled, show_in_calendar, last_run_at, last_status, last_message, created_at, updated_at
		FROM scheduled_tasks
		WHERE id = $1
	`, id)
	t, err := scanScheduledTask(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (s *Store) UpsertScheduledTask(ctx context.Context, t *ScheduledTask) error {
	if t.ID == uuid.Nil {
		t.ID = uuid.New()
	}
	if t.Recurrence.Type == "" {
		t.Recurrence.Type = "daily"
	}
	recRaw, err := json.Marshal(t.Recurrence)
	if err != nil {
		return err
	}
	return s.Pool.QueryRow(ctx, `
		INSERT INTO scheduled_tasks (
			id, name, description, skill_id, report_group_id, recurrence, cron_expr,
			enabled, show_in_calendar, last_run_at, last_status, last_message, updated_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			description = EXCLUDED.description,
			skill_id = EXCLUDED.skill_id,
			report_group_id = EXCLUDED.report_group_id,
			recurrence = EXCLUDED.recurrence,
			cron_expr = EXCLUDED.cron_expr,
			enabled = EXCLUDED.enabled,
			show_in_calendar = EXCLUDED.show_in_calendar,
			updated_at = now()
		RETURNING created_at, updated_at
	`, t.ID, t.Name, t.Description, t.SkillID, t.ReportGroupID, recRaw, t.CronExpr,
		t.Enabled, t.ShowInCalendar, t.LastRunAt, t.LastStatus, t.LastMessage).Scan(&t.CreatedAt, &t.UpdatedAt)
}

func (s *Store) UpdateScheduledTaskRun(ctx context.Context, id uuid.UUID, status, message string, runAt time.Time) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE scheduled_tasks
		SET last_run_at = $2, last_status = $3, last_message = $4, updated_at = now()
		WHERE id = $1
	`, id, runAt, status, message)
	return err
}

func (s *Store) DeleteScheduledTask(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM scheduled_tasks WHERE id = $1`, id)
	return err
}

// --- Collection Tasks & Items ---

func (s *Store) ListCollectionTasks(ctx context.Context) ([]CollectionTask, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, name, description, vault_dir, cycle_type, window_start_day, window_end_day,
		       start_date, end_date, remind_days_before, remind_time, requirement_mode, required_tags,
		       show_in_calendar, enabled, last_reminded_key, created_at, updated_at
		FROM collection_tasks
		ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]CollectionTask, 0)
	for rows.Next() {
		t, err := scanCollectionTask(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *Store) GetCollectionTask(ctx context.Context, id uuid.UUID) (*CollectionTask, error) {
	row := s.Pool.QueryRow(ctx, `
		SELECT id, name, description, vault_dir, cycle_type, window_start_day, window_end_day,
		       start_date, end_date, remind_days_before, remind_time, requirement_mode, required_tags,
		       show_in_calendar, enabled, last_reminded_key, created_at, updated_at
		FROM collection_tasks
		WHERE id = $1
	`, id)
	t, err := scanCollectionTask(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (s *Store) UpsertCollectionTask(ctx context.Context, t *CollectionTask) error {
	if t.ID == uuid.Nil {
		t.ID = uuid.New()
	}
	if t.VaultDir == "" {
		t.VaultDir = "library"
	}
	if t.CycleType == "" {
		t.CycleType = "monthly"
	}
	if t.RemindTime == "" {
		t.RemindTime = "09:00"
	}
	if t.RequirementMode == "" {
		t.RequirementMode = "fixed_tags"
	}
	if t.RequiredTags == nil {
		t.RequiredTags = []string{}
	}
	return s.Pool.QueryRow(ctx, `
		INSERT INTO collection_tasks (
			id, name, description, vault_dir, cycle_type, window_start_day, window_end_day,
			start_date, end_date, remind_days_before, remind_time, requirement_mode, required_tags,
			show_in_calendar, enabled, last_reminded_key, updated_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, now())
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			description = EXCLUDED.description,
			vault_dir = EXCLUDED.vault_dir,
			cycle_type = EXCLUDED.cycle_type,
			window_start_day = EXCLUDED.window_start_day,
			window_end_day = EXCLUDED.window_end_day,
			start_date = EXCLUDED.start_date,
			end_date = EXCLUDED.end_date,
			remind_days_before = EXCLUDED.remind_days_before,
			remind_time = EXCLUDED.remind_time,
			requirement_mode = EXCLUDED.requirement_mode,
			required_tags = EXCLUDED.required_tags,
			show_in_calendar = EXCLUDED.show_in_calendar,
			enabled = EXCLUDED.enabled,
			updated_at = now()
		RETURNING created_at, updated_at
	`, t.ID, t.Name, t.Description, t.VaultDir, t.CycleType, t.WindowStartDay, t.WindowEndDay,
		t.StartDate, t.EndDate, t.RemindDaysBefore, t.RemindTime, t.RequirementMode, t.RequiredTags,
		t.ShowInCalendar, t.Enabled, t.LastRemindedKey).Scan(&t.CreatedAt, &t.UpdatedAt)
}

func (s *Store) UpdateCollectionTaskReminded(ctx context.Context, id uuid.UUID, key string) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE collection_tasks SET last_reminded_key = $2, updated_at = now() WHERE id = $1
	`, id, key)
	return err
}

func (s *Store) DeleteCollectionTask(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM collection_tasks WHERE id = $1`, id)
	return err
}

func (s *Store) ListCollectionItems(ctx context.Context, taskID uuid.UUID, periodKey string) ([]CollectionItem, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT ci.id, ci.task_id, ci.period_key, ci.tag, ci.doc_id, d.title, d.rel_path, ci.created_at
		FROM collection_items ci
		JOIN documents d ON d.id = ci.doc_id
		WHERE ci.task_id = $1 AND ($2 = '' OR ci.period_key = $2)
		ORDER BY ci.created_at DESC
	`, taskID, periodKey)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]CollectionItem, 0)
	for rows.Next() {
		var it CollectionItem
		if err := rows.Scan(&it.ID, &it.TaskID, &it.PeriodKey, &it.Tag, &it.DocID, &it.DocTitle, &it.DocRelPath, &it.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func (s *Store) UpsertCollectionItem(ctx context.Context, item *CollectionItem) error {
	if item.ID == uuid.Nil {
		item.ID = uuid.New()
	}
	return s.Pool.QueryRow(ctx, `
		INSERT INTO collection_items (id, task_id, period_key, tag, doc_id)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (task_id, period_key, tag, doc_id) DO UPDATE SET tag = EXCLUDED.tag
		RETURNING id, created_at
	`, item.ID, item.TaskID, item.PeriodKey, item.Tag, item.DocID).Scan(&item.ID, &item.CreatedAt)
}

func (s *Store) DeleteCollectionItem(ctx context.Context, taskID, itemID uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM collection_items WHERE id = $1 AND task_id = $2`, itemID, taskID)
	return err
}

// --- Report Groups ---

func (s *Store) ListReportGroups(ctx context.Context) ([]ReportGroup, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, name, description, skill_id, source_mode, collection_task_id, source_folder, source_doc_ids,
		       trigger_mode, recurrence, cron_expr, output_dir, output_formats, enabled,
		       last_run_at, last_output_id, last_session_id, last_trigger_reason, last_triggered_period, last_status,
		       created_at, updated_at
		FROM report_groups
		ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ReportGroup, 0)
	for rows.Next() {
		g, err := scanReportGroup(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

func (s *Store) GetReportGroup(ctx context.Context, id uuid.UUID) (*ReportGroup, error) {
	row := s.Pool.QueryRow(ctx, `
		SELECT id, name, description, skill_id, source_mode, collection_task_id, source_folder, source_doc_ids,
		       trigger_mode, recurrence, cron_expr, output_dir, output_formats, enabled,
		       last_run_at, last_output_id, last_session_id, last_trigger_reason, last_triggered_period, last_status,
		       created_at, updated_at
		FROM report_groups
		WHERE id = $1
	`, id)
	g, err := scanReportGroup(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &g, nil
}

func (s *Store) UpsertReportGroup(ctx context.Context, g *ReportGroup) error {
	if g.ID == uuid.Nil {
		g.ID = uuid.New()
	}
	if g.SourceMode == "" {
		g.SourceMode = "collection"
	}
	if g.TriggerMode == "" {
		g.TriggerMode = "both"
	}
	if g.Recurrence.Type == "" {
		g.Recurrence.Type = "none"
	}
	if g.SourceDocIDs == nil {
		g.SourceDocIDs = []uuid.UUID{}
	}
	if len(g.OutputFormats) == 0 {
		g.OutputFormats = []string{"md", "html", "docx"}
	}
	recRaw, err := json.Marshal(g.Recurrence)
	if err != nil {
		return err
	}
	return s.Pool.QueryRow(ctx, `
		INSERT INTO report_groups (
			id, name, description, skill_id, source_mode, collection_task_id, source_folder, source_doc_ids,
			trigger_mode, recurrence, cron_expr, output_dir, output_formats, enabled,
			last_run_at, last_output_id, last_session_id, last_trigger_reason, last_triggered_period, last_status, updated_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, now())
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			description = EXCLUDED.description,
			skill_id = EXCLUDED.skill_id,
			source_mode = EXCLUDED.source_mode,
			collection_task_id = EXCLUDED.collection_task_id,
			source_folder = EXCLUDED.source_folder,
			source_doc_ids = EXCLUDED.source_doc_ids,
			trigger_mode = EXCLUDED.trigger_mode,
			recurrence = EXCLUDED.recurrence,
			cron_expr = EXCLUDED.cron_expr,
			output_dir = EXCLUDED.output_dir,
			output_formats = EXCLUDED.output_formats,
			enabled = EXCLUDED.enabled,
			updated_at = now()
		RETURNING created_at, updated_at
	`, g.ID, g.Name, g.Description, g.SkillID, g.SourceMode, g.CollectionTaskID, g.SourceFolder, g.SourceDocIDs,
		g.TriggerMode, recRaw, g.CronExpr, g.OutputDir, g.OutputFormats, g.Enabled,
		g.LastRunAt, g.LastOutputID, g.LastSessionID, g.LastTriggerReason, g.LastTriggeredPeriod, g.LastStatus).Scan(&g.CreatedAt, &g.UpdatedAt)
}

func (s *Store) UpdateReportGroupSession(ctx context.Context, id uuid.UUID, sessionID *uuid.UUID, status, reason string, runAt time.Time) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE report_groups
		SET last_session_id = COALESCE($2, last_session_id),
		    last_status = CASE WHEN $3 <> '' THEN $3 ELSE last_status END,
		    last_trigger_reason = CASE WHEN $4 <> '' THEN $4 ELSE last_trigger_reason END,
		    last_run_at = $5,
		    updated_at = now()
		WHERE id = $1
	`, id, sessionID, status, reason, runAt)
	return err
}

func (s *Store) UpdateReportGroupRun(ctx context.Context, id uuid.UUID, outputID *uuid.UUID, reason, period, status string, runAt time.Time) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE report_groups
		SET last_run_at = $2,
		    last_output_id = COALESCE($3, last_output_id),
		    last_trigger_reason = $4,
		    last_triggered_period = CASE WHEN $5 <> '' THEN $5 ELSE last_triggered_period END,
		    last_status = $6,
		    updated_at = now()
		WHERE id = $1
	`, id, runAt, outputID, reason, period, status)
	return err
}

func (s *Store) DeleteReportGroup(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM report_groups WHERE id = $1`, id)
	return err
}

// --- Cross-module helpers ---

func (s *Store) GetSkillReferences(ctx context.Context, skillID string) ([]SkillRefItem, error) {
	refs := make([]SkillRefItem, 0)

	if rows, err := s.Pool.Query(ctx, `SELECT id, name FROM scheduled_tasks WHERE skill_id = $1 ORDER BY created_at DESC`, skillID); err == nil {
		for rows.Next() {
			var id uuid.UUID
			var name string
			if rows.Scan(&id, &name) == nil {
				refs = append(refs, SkillRefItem{Kind: "scheduled_task", ID: id.String(), Name: name})
			}
		}
		rows.Close()
	}

	if rows, err := s.Pool.Query(ctx, `SELECT id, title FROM calendar_events WHERE skill_id = $1 AND status = 'active' ORDER BY created_at DESC`, skillID); err == nil {
		for rows.Next() {
			var id uuid.UUID
			var title string
			if rows.Scan(&id, &title) == nil {
				refs = append(refs, SkillRefItem{Kind: "calendar_event", ID: id.String(), Name: title})
			}
		}
		rows.Close()
	}

	if rows, err := s.Pool.Query(ctx, `SELECT id, name FROM report_groups WHERE skill_id = $1 ORDER BY created_at DESC`, skillID); err == nil {
		for rows.Next() {
			var id uuid.UUID
			var name string
			if rows.Scan(&id, &name) == nil {
				refs = append(refs, SkillRefItem{Kind: "report_group", ID: id.String(), Name: name})
			}
		}
		rows.Close()
	}

	return refs, nil
}

func (s *Store) UnbindSkillReferences(ctx context.Context, skillID string) (int64, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var total int64
	if tag, err := tx.Exec(ctx, `UPDATE scheduled_tasks SET skill_id = '', enabled = FALSE, updated_at = now() WHERE skill_id = $1`, skillID); err != nil {
		return 0, err
	} else {
		total += tag.RowsAffected()
	}
	if tag, err := tx.Exec(ctx, `UPDATE calendar_events SET skill_id = '', status = CASE WHEN kind = 'skill_cron' THEN 'paused' ELSE status END WHERE skill_id = $1 AND status = 'active'`, skillID); err != nil {
		return 0, err
	} else {
		total += tag.RowsAffected()
	}
	if tag, err := tx.Exec(ctx, `UPDATE report_groups SET skill_id = '', enabled = FALSE, updated_at = now() WHERE skill_id = $1`, skillID); err != nil {
		return 0, err
	} else {
		total += tag.RowsAffected()
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return total, nil
}

func (s *Store) AddDocumentTag(ctx context.Context, docID uuid.UUID, tag string) error {
	if tag == "" {
		return nil
	}
	_, err := s.Pool.Exec(ctx, `
		UPDATE documents
		SET tags = array_append(tags, $2)
		WHERE id = $1 AND NOT ($2 = ANY(tags))
	`, docID, tag)
	return err
}

// --- Row scanners ---

type pgxScanner interface {
	Scan(dest ...any) error
}

func scanScheduledTask(row pgxScanner) (ScheduledTask, error) {
	var t ScheduledTask
	var recRaw []byte
	err := row.Scan(
		&t.ID, &t.Name, &t.Description, &t.SkillID, &t.ReportGroupID, &recRaw, &t.CronExpr,
		&t.Enabled, &t.ShowInCalendar, &t.LastRunAt, &t.LastStatus, &t.LastMessage, &t.CreatedAt, &t.UpdatedAt,
	)
	if err != nil {
		return t, err
	}
	if len(recRaw) > 0 {
		_ = json.Unmarshal(recRaw, &t.Recurrence)
	}
	if t.Recurrence.Type == "" {
		t.Recurrence.Type = "none"
	}
	return t, nil
}

func scanCollectionTask(row pgxScanner) (CollectionTask, error) {
	var t CollectionTask
	err := row.Scan(
		&t.ID, &t.Name, &t.Description, &t.VaultDir, &t.CycleType, &t.WindowStartDay, &t.WindowEndDay,
		&t.StartDate, &t.EndDate, &t.RemindDaysBefore, &t.RemindTime, &t.RequirementMode, &t.RequiredTags,
		&t.ShowInCalendar, &t.Enabled, &t.LastRemindedKey, &t.CreatedAt, &t.UpdatedAt,
	)
	if err != nil {
		return t, err
	}
	if t.RequiredTags == nil {
		t.RequiredTags = []string{}
	}
	return t, nil
}

func scanReportGroup(row pgxScanner) (ReportGroup, error) {
	var g ReportGroup
	var recRaw []byte
	err := row.Scan(
		&g.ID, &g.Name, &g.Description, &g.SkillID, &g.SourceMode, &g.CollectionTaskID, &g.SourceFolder, &g.SourceDocIDs,
		&g.TriggerMode, &recRaw, &g.CronExpr, &g.OutputDir, &g.OutputFormats, &g.Enabled,
		&g.LastRunAt, &g.LastOutputID, &g.LastSessionID, &g.LastTriggerReason, &g.LastTriggeredPeriod, &g.LastStatus,
		&g.CreatedAt, &g.UpdatedAt,
	)
	if err != nil {
		return g, err
	}
	if len(recRaw) > 0 {
		_ = json.Unmarshal(recRaw, &g.Recurrence)
	}
	if g.Recurrence.Type == "" {
		g.Recurrence.Type = "none"
	}
	if g.SourceDocIDs == nil {
		g.SourceDocIDs = []uuid.UUID{}
	}
	if g.OutputFormats == nil {
		g.OutputFormats = []string{"md", "html", "docx"}
	}
	return g, nil
}
