package store

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

func (s *Store) ListCalendarEvents(ctx context.Context, status string) ([]CalendarEvent, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, title, notes, kind, start_at, end_at, cron_expr, recurrence, skill_id, task_id, source_type, payload, status, last_run_at, created_at
		FROM calendar_events
		WHERE ($1 = '' OR status = $1)
		ORDER BY COALESCE(start_at, created_at) ASC
	`, status)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]CalendarEvent, 0)
	for rows.Next() {
		var e CalendarEvent
		var recRaw []byte
		if err := rows.Scan(
			&e.ID, &e.Title, &e.Notes, &e.Kind, &e.StartAt, &e.EndAt,
			&e.CronExpr, &recRaw, &e.SkillID, &e.TaskID, &e.SourceType,
			&e.Payload, &e.Status, &e.LastRunAt, &e.CreatedAt,
		); err != nil {
			return nil, err
		}
		if len(recRaw) > 0 {
			_ = json.Unmarshal(recRaw, &e.Recurrence)
		}
		if e.Recurrence.Type == "" {
			e.Recurrence.Type = "none"
		}
		if e.SourceType == "" {
			e.SourceType = "manual"
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (s *Store) UpsertCalendarEvent(ctx context.Context, e *CalendarEvent) error {
	if e.ID == uuid.Nil {
		e.ID = uuid.New()
	}
	if len(e.Payload) == 0 {
		e.Payload = []byte("{}")
	}
	if e.Status == "" {
		e.Status = "active"
	}
	if e.Kind == "" {
		e.Kind = "reminder"
	}
	if e.Recurrence.Type == "" {
		e.Recurrence.Type = "none"
	}
	if e.SourceType == "" {
		e.SourceType = "manual"
	}
	recRaw, err := json.Marshal(e.Recurrence)
	if err != nil {
		return err
	}
	_, err = s.Pool.Exec(ctx, `
		INSERT INTO calendar_events (id, title, notes, kind, start_at, end_at, cron_expr, recurrence, skill_id, task_id, source_type, payload, status, last_run_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
		ON CONFLICT (id) DO UPDATE SET
			title = EXCLUDED.title,
			notes = EXCLUDED.notes,
			kind = EXCLUDED.kind,
			start_at = EXCLUDED.start_at,
			end_at = EXCLUDED.end_at,
			cron_expr = EXCLUDED.cron_expr,
			recurrence = EXCLUDED.recurrence,
			skill_id = EXCLUDED.skill_id,
			task_id = EXCLUDED.task_id,
			source_type = EXCLUDED.source_type,
			payload = EXCLUDED.payload,
			status = EXCLUDED.status
	`, e.ID, e.Title, e.Notes, e.Kind, e.StartAt, e.EndAt, e.CronExpr, recRaw, e.SkillID, e.TaskID, e.SourceType, e.Payload, e.Status, e.LastRunAt)
	return err
}

func (s *Store) UpdateCalendarEventStatus(ctx context.Context, id uuid.UUID, status string, lastRun *time.Time) error {
	if lastRun != nil {
		_, err := s.Pool.Exec(ctx, `UPDATE calendar_events SET status = $2, last_run_at = $3 WHERE id = $1`, id, status, *lastRun)
		return err
	}
	_, err := s.Pool.Exec(ctx, `UPDATE calendar_events SET status = $2 WHERE id = $1`, id, status)
	return err
}

func (s *Store) SnoozeCalendarEvent(ctx context.Context, id uuid.UUID, nextStart time.Time) error {
	_, err := s.Pool.Exec(ctx, `UPDATE calendar_events SET start_at = $2, status = 'active' WHERE id = $1`, id, nextStart)
	return err
}

func (s *Store) DeleteCalendarEvent(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM calendar_events WHERE id = $1`, id)
	return err
}
