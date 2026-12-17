package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func normalizeSkillSlices(sk *Skill) {
	if sk == nil {
		return
	}
	if sk.Slots == nil {
		sk.Slots = []SkillSlotSpec{}
	}
	for i := range sk.Slots {
		if sk.Slots[i].Match.Ext == nil {
			sk.Slots[i].Match.Ext = []string{}
		}
		if sk.Slots[i].Match.NameContains == nil {
			sk.Slots[i].Match.NameContains = []string{}
		}
	}
	if sk.Workflow.Steps == nil {
		sk.Workflow.Steps = []WorkflowStepSpec{}
	}
	if sk.Output.Formats == nil {
		sk.Output.Formats = []string{}
	}
}

func (s *Store) UpsertSkill(ctx context.Context, sk *Skill) error {
	normalizeSkillSlices(sk)
	slotsJSON, err := json.Marshal(sk.Slots)
	if err != nil {
		return err
	}
	wfJSON, err := json.Marshal(sk.Workflow)
	if err != nil {
		return err
	}
	outJSON, err := json.Marshal(sk.Output)
	if err != nil {
		return err
	}
	_, err = s.Pool.Exec(ctx, `
		INSERT INTO skills (id, name, description, dir_path, trigger_mode, cycle, slots_spec, workflow_spec, output_spec, enabled, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			description = EXCLUDED.description,
			dir_path = EXCLUDED.dir_path,
			trigger_mode = EXCLUDED.trigger_mode,
			cycle = EXCLUDED.cycle,
			slots_spec = EXCLUDED.slots_spec,
			workflow_spec = EXCLUDED.workflow_spec,
			output_spec = EXCLUDED.output_spec,
			enabled = EXCLUDED.enabled,
			updated_at = now()
	`, sk.ID, sk.Name, sk.Description, sk.DirPath, sk.TriggerMode, sk.Cycle, slotsJSON, wfJSON, outJSON, sk.Enabled)
	return err
}

func (s *Store) ListSkills(ctx context.Context) ([]Skill, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, name, description, dir_path, trigger_mode, cycle, slots_spec, workflow_spec, output_spec, enabled, updated_at
		FROM skills ORDER BY name
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Skill, 0)
	for rows.Next() {
		var sk Skill
		var slotsRaw, wfRaw, outRaw []byte
		if err := rows.Scan(&sk.ID, &sk.Name, &sk.Description, &sk.DirPath, &sk.TriggerMode, &sk.Cycle, &slotsRaw, &wfRaw, &outRaw, &sk.Enabled, &sk.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(slotsRaw, &sk.Slots)
		_ = json.Unmarshal(wfRaw, &sk.Workflow)
		_ = json.Unmarshal(outRaw, &sk.Output)
		normalizeSkillSlices(&sk)
		out = append(out, sk)
	}
	return out, rows.Err()
}

func (s *Store) GetSkill(ctx context.Context, id string) (*Skill, error) {
	var sk Skill
	var slotsRaw, wfRaw, outRaw []byte
	err := s.Pool.QueryRow(ctx, `
		SELECT id, name, description, dir_path, trigger_mode, cycle, slots_spec, workflow_spec, output_spec, enabled, updated_at
		FROM skills WHERE id = $1
	`, id).Scan(&sk.ID, &sk.Name, &sk.Description, &sk.DirPath, &sk.TriggerMode, &sk.Cycle, &slotsRaw, &wfRaw, &outRaw, &sk.Enabled, &sk.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(slotsRaw, &sk.Slots)
	_ = json.Unmarshal(wfRaw, &sk.Workflow)
	_ = json.Unmarshal(outRaw, &sk.Output)
	normalizeSkillSlices(&sk)
	return &sk, nil
}

func (s *Store) DeleteSkill(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM skills WHERE id = $1`, id)
	return err
}

func (s *Store) GetOrCreateActiveBatch(ctx context.Context, skillID, batchKey string) (*SkillBatch, error) {
	var b SkillBatch
	var filledRaw []byte
	err := s.Pool.QueryRow(ctx, `
		SELECT id, skill_id, batch_key, status, filled_slots, updated_at, created_at
		FROM skill_batches
		WHERE skill_id = $1 AND status IN ('collecting', 'ready', 'interrupted')
		ORDER BY created_at DESC LIMIT 1
	`, skillID).Scan(&b.ID, &b.SkillID, &b.BatchKey, &b.Status, &filledRaw, &b.UpdatedAt, &b.CreatedAt)
	if err == nil {
		b.FilledSlots = make(map[string][]uuid.UUID)
		_ = json.Unmarshal(filledRaw, &b.FilledSlots)
		return &b, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}

	b = SkillBatch{
		ID:          uuid.New(),
		SkillID:     skillID,
		BatchKey:    batchKey,
		Status:      "collecting",
		FilledSlots: map[string][]uuid.UUID{},
		UpdatedAt:   time.Now(),
		CreatedAt:   time.Now(),
	}
	raw, _ := json.Marshal(b.FilledSlots)
	_, err = s.Pool.Exec(ctx, `
		INSERT INTO skill_batches (id, skill_id, batch_key, status, filled_slots, updated_at, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, b.ID, b.SkillID, b.BatchKey, b.Status, raw, b.UpdatedAt, b.CreatedAt)
	if err != nil {
		return nil, err
	}
	return &b, nil
}

func (s *Store) GetBatchByID(ctx context.Context, id uuid.UUID) (*SkillBatch, error) {
	var b SkillBatch
	var filledRaw []byte
	err := s.Pool.QueryRow(ctx, `
		SELECT id, skill_id, batch_key, status, filled_slots, updated_at, created_at
		FROM skill_batches WHERE id = $1
	`, id).Scan(&b.ID, &b.SkillID, &b.BatchKey, &b.Status, &filledRaw, &b.UpdatedAt, &b.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	b.FilledSlots = make(map[string][]uuid.UUID)
	_ = json.Unmarshal(filledRaw, &b.FilledSlots)
	return &b, nil
}

func (s *Store) UpdateBatch(ctx context.Context, b *SkillBatch) error {
	raw, err := json.Marshal(b.FilledSlots)
	if err != nil {
		return err
	}
	_, err = s.Pool.Exec(ctx, `
		UPDATE skill_batches SET status = $2, filled_slots = $3, updated_at = now() WHERE id = $1
	`, b.ID, b.Status, raw)
	return err
}

func (s *Store) CreateWorkflowRun(ctx context.Context, run *WorkflowRun) error {
	if run.ID == uuid.Nil {
		run.ID = uuid.New()
	}
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO workflow_runs (id, skill_id, batch_id, status, checkpoint_id, summary, error_message, started_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	`, run.ID, run.SkillID, run.BatchID, run.Status, run.CheckpointID, run.Summary, run.ErrorMessage, run.StartedAt)
	return err
}

func (s *Store) UpdateWorkflowRun(ctx context.Context, run *WorkflowRun) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE workflow_runs
		SET status = $2, checkpoint_id = $3, interrupt_info = $4, summary = $5, error_message = $6, finished_at = $7
		WHERE id = $1
	`, run.ID, run.Status, run.CheckpointID, run.InterruptInfo, run.Summary, run.ErrorMessage, run.FinishedAt)
	return err
}

func (s *Store) GetWorkflowRun(ctx context.Context, id uuid.UUID) (*WorkflowRun, error) {
	var r WorkflowRun
	err := s.Pool.QueryRow(ctx, `
		SELECT id, skill_id, batch_id, status, checkpoint_id, interrupt_info, summary, error_message, started_at, finished_at
		FROM workflow_runs WHERE id = $1
	`, id).Scan(&r.ID, &r.SkillID, &r.BatchID, &r.Status, &r.CheckpointID, &r.InterruptInfo, &r.Summary, &r.ErrorMessage, &r.StartedAt, &r.FinishedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) ListWorkflowRuns(ctx context.Context, limit int) ([]WorkflowRun, error) {
	if limit <= 0 {
		limit = 30
	}
	rows, err := s.Pool.Query(ctx, `
		SELECT id, skill_id, batch_id, status, checkpoint_id, interrupt_info, summary, error_message, started_at, finished_at
		FROM workflow_runs ORDER BY started_at DESC LIMIT $1
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]WorkflowRun, 0)
	for rows.Next() {
		var r WorkflowRun
		if err := rows.Scan(&r.ID, &r.SkillID, &r.BatchID, &r.Status, &r.CheckpointID, &r.InterruptInfo, &r.Summary, &r.ErrorMessage, &r.StartedAt, &r.FinishedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) SaveCheckpoint(ctx context.Context, checkpointID string, blob []byte) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE workflow_runs SET checkpoint_blob = $2 WHERE checkpoint_id = $1
	`, checkpointID, blob)
	return err
}

func (s *Store) LoadCheckpoint(ctx context.Context, checkpointID string) ([]byte, bool, error) {
	var blob []byte
	err := s.Pool.QueryRow(ctx, `SELECT checkpoint_blob FROM workflow_runs WHERE checkpoint_id = $1`, checkpointID).Scan(&blob)
	if errors.Is(err, pgx.ErrNoRows) || len(blob) == 0 {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return blob, true, nil
}

func (s *Store) CreateOutput(ctx context.Context, o *OutputRecord) error {
	if o.ID == uuid.Nil {
		o.ID = uuid.New()
	}
	if o.Formats == nil {
		o.Formats = []string{o.Format}
	}
	if o.SourceDocIDs == nil {
		o.SourceDocIDs = []uuid.UUID{}
	}
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO outputs (id, run_id, skill_id, title, rel_path, format, formats, source_doc_ids)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	`, o.ID, o.RunID, o.SkillID, o.Title, o.RelPath, o.Format, o.Formats, o.SourceDocIDs)
	return err
}

func (s *Store) ListOutputs(ctx context.Context, limit int) ([]OutputRecord, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.Pool.Query(ctx, `
		SELECT id, run_id, skill_id, title, rel_path, format, formats, source_doc_ids, created_at
		FROM outputs ORDER BY created_at DESC LIMIT $1
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]OutputRecord, 0)
	for rows.Next() {
		var o OutputRecord
		if err := rows.Scan(&o.ID, &o.RunID, &o.SkillID, &o.Title, &o.RelPath, &o.Format, &o.Formats, &o.SourceDocIDs, &o.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

func (s *Store) GetOutput(ctx context.Context, id uuid.UUID) (*OutputRecord, error) {
	var o OutputRecord
	err := s.Pool.QueryRow(ctx, `
		SELECT id, run_id, skill_id, title, rel_path, format, formats, source_doc_ids, created_at
		FROM outputs WHERE id = $1
	`, id).Scan(&o.ID, &o.RunID, &o.SkillID, &o.Title, &o.RelPath, &o.Format, &o.Formats, &o.SourceDocIDs, &o.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &o, nil
}

func (s *Store) DeleteOutput(ctx context.Context, id uuid.UUID) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `UPDATE report_groups SET last_output_id = NULL WHERE last_output_id = $1`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM outputs WHERE id = $1`, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
