package store

import (
	"context"
	"time"

	"github.com/google/uuid"
)

func (s *Store) ListCalendarEvents(ctx context.Context, status string) ([]CalendarEvent, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, title, notes, kind, start_at, cron_expr, skill_id, payload, status, last_run_at, created_at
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
		if err := rows.Scan(&e.ID, &e.Title, &e.Notes, &e.Kind, &e.StartAt, &e.CronExpr, &e.SkillID, &e.Payload, &e.Status, &e.LastRunAt, &e.CreatedAt); err != nil {
			return nil, err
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
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO calendar_events (id, title, notes, kind, start_at, cron_expr, skill_id, payload, status, last_run_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (id) DO UPDATE SET
			title = EXCLUDED.title,
			notes = EXCLUDED.notes,
			kind = EXCLUDED.kind,
			start_at = EXCLUDED.start_at,
			cron_expr = EXCLUDED.cron_expr,
			skill_id = EXCLUDED.skill_id,
			payload = EXCLUDED.payload,
			status = EXCLUDED.status
	`, e.ID, e.Title, e.Notes, e.Kind, e.StartAt, e.CronExpr, e.SkillID, e.Payload, e.Status, e.LastRunAt)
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
