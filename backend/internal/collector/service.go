package collector

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"gopkg.in/yaml.v3"

	"kairo/backend/internal/eino"
	"kairo/backend/internal/store"
)

type SkillManifest struct {
	ID          string                  `yaml:"id"`
	Name        string                  `yaml:"name"`
	Description string                  `yaml:"description"`
	Trigger     struct {
		Mode  string `yaml:"mode"`
		Cycle string `yaml:"cycle"`
	} `yaml:"trigger"`
	Slots    []store.SkillSlotSpec  `yaml:"slots"`
	Workflow store.SkillWorkflowSpec `yaml:"workflow"`
	Output   store.SkillOutputSpec   `yaml:"output"`
	Enabled  *bool                   `yaml:"enabled"`
}

type SkillStatusView struct {
	Skill       store.Skill       `json:"skill"`
	ActiveBatch *store.SkillBatch `json:"active_batch"`
	FilledCount int               `json:"filled_count"`
	TotalReq    int               `json:"total_required"`
	IsReady     bool              `json:"is_ready"`
	Missing     []string          `json:"missing_labels"`
}

type EventEmitter func(eventType string, payload any)

// Service manages self-orchestrated Skills, File Slot readiness, and auto-triggering Eino Workflows.
type Service struct {
	workspaceDir string
	store        *store.Store
	engine       *eino.WorkflowEngine
	emit         EventEmitter

	mu sync.Mutex
}

func NewService(workspaceDir string, st *store.Store, engine *eino.WorkflowEngine, emit EventEmitter) *Service {
	return &Service{
		workspaceDir: workspaceDir,
		store:        st,
		engine:       engine,
		emit:         emit,
	}
}

func (s *Service) SyncFromDisk(ctx context.Context) error {
	skillsRoot := filepath.Join(s.workspaceDir, "skills")
	if err := os.MkdirAll(skillsRoot, 0o755); err != nil {
		return err
	}
	entries, err := os.ReadDir(skillsRoot)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		dir := filepath.Join(skillsRoot, e.Name())
		manifestPath := filepath.Join(dir, "manifest.yaml")
		b, err := os.ReadFile(manifestPath)
		if err != nil {
			continue
		}
		var m SkillManifest
		if err := yaml.Unmarshal(b, &m); err != nil {
			continue
		}
		if m.ID == "" {
			m.ID = e.Name()
		}
		if m.Name == "" {
			m.Name = m.ID
		}
		if m.Trigger.Mode == "" {
			m.Trigger.Mode = "auto_when_full"
		}
		if m.Trigger.Cycle == "" {
			m.Trigger.Cycle = "ongoing"
		}
		enabled := true
		if m.Enabled != nil {
			enabled = *m.Enabled
		}
		sk := &store.Skill{
			ID:          m.ID,
			Name:        m.Name,
			Description: m.Description,
			DirPath:     "skills/" + e.Name(),
			TriggerMode: m.Trigger.Mode,
			Cycle:       m.Trigger.Cycle,
			Slots:       m.Slots,
			Workflow:    m.Workflow,
			Output:      m.Output,
			Enabled:     enabled,
		}
		if err := s.store.UpsertSkill(ctx, sk); err == nil {
			_, _ = s.store.GetOrCreateActiveBatch(ctx, sk.ID, batchKeyForCycle(sk.Cycle))
		}
	}
	return nil
}

// SaveSkill persists a Skill both to disk (SKILL.md + manifest.yaml) and PostgreSQL.
func (s *Service) SaveSkill(ctx context.Context, sk *store.Skill) (*store.Skill, error) {
	if sk.ID == "" {
		return nil, fmt.Errorf("skill id required")
	}
	if sk.TriggerMode == "" {
		sk.TriggerMode = "auto_when_full"
	}
	if sk.Cycle == "" {
		sk.Cycle = "ongoing"
	}
	if sk.DirPath == "" {
		sk.DirPath = "skills/" + sk.ID
	}
	if len(sk.Output.Formats) == 0 {
		sk.Output.Formats = []string{"md", "html", "docx"}
	}
	if sk.Output.Dir == "" {
		sk.Output.Dir = "outputs/" + sk.ID
	}

	dir := filepath.Join(s.workspaceDir, filepath.FromSlash(sk.DirPath))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}

	enabled := sk.Enabled
	m := SkillManifest{
		ID:          sk.ID,
		Name:        sk.Name,
		Description: sk.Description,
		Slots:       sk.Slots,
		Workflow:    sk.Workflow,
		Output:      sk.Output,
		Enabled:     &enabled,
	}
	m.Trigger.Mode = sk.TriggerMode
	m.Trigger.Cycle = sk.Cycle

	yml, err := yaml.Marshal(m)
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(dir, "manifest.yaml"), yml, 0o644); err != nil {
		return nil, err
	}

	skillMD := sk.SkillMD
	if strings.TrimSpace(skillMD) == "" {
		skillMD = fmt.Sprintf("---\nname: %s\ndescription: %s\n---\n\n# %s\n\n请根据收集到的槽位材料，按照以下流程生成结构化报表。\n", sk.ID, sk.Description, sk.Name)
	}
	if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte(skillMD), 0o644); err != nil {
		return nil, err
	}

	if err := s.store.UpsertSkill(ctx, sk); err != nil {
		return nil, err
	}
	_, _ = s.store.GetOrCreateActiveBatch(ctx, sk.ID, batchKeyForCycle(sk.Cycle))
	return sk, nil
}

func (s *Service) DeleteSkill(ctx context.Context, id string) error {
	sk, err := s.store.GetSkill(ctx, id)
	if err != nil {
		return err
	}
	if sk != nil && sk.DirPath != "" {
		_ = os.RemoveAll(filepath.Join(s.workspaceDir, filepath.FromSlash(sk.DirPath)))
	}
	return s.store.DeleteSkill(ctx, id)
}

func (s *Service) ListSkillsWithStatus(ctx context.Context) (any, error) {
	skills, err := s.store.ListSkills(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]SkillStatusView, 0, len(skills))
	for i := range skills {
		sk := &skills[i]
		if b, err := os.ReadFile(filepath.Join(s.workspaceDir, filepath.FromSlash(sk.DirPath), "SKILL.md")); err == nil {
			sk.SkillMD = string(b)
		}
		batch, err := s.store.GetOrCreateActiveBatch(ctx, sk.ID, batchKeyForCycle(sk.Cycle))
		if err != nil {
			continue
		}
		out = append(out, computeStatus(*sk, batch))
	}
	return out, nil
}

// OnDocumentArchived inspects newly archived files and matches them into active Skill slots.
func (s *Service) OnDocumentArchived(ctx context.Context, doc *store.Document) {
	s.mu.Lock()
	defer s.mu.Unlock()

	skills, err := s.store.ListSkills(ctx)
	if err != nil {
		return
	}
	for _, sk := range skills {
		if !sk.Enabled {
			continue
		}
		batch, err := s.store.GetOrCreateActiveBatch(ctx, sk.ID, batchKeyForCycle(sk.Cycle))
		if err != nil || (batch.Status != "collecting" && batch.Status != "ready") {
			continue
		}

		matched := false
		for _, slot := range sk.Slots {
			if slotMatchesDoc(slot, doc) {
				if !containsUUID(batch.FilledSlots[slot.Key], doc.ID) {
					batch.FilledSlots[slot.Key] = append(batch.FilledSlots[slot.Key], doc.ID)
					matched = true
				}
			}
		}
		if !matched {
			continue
		}

		s.fillMemorySlots(ctx, sk, batch)
		view := computeStatus(sk, batch)
		if view.IsReady {
			if sk.TriggerMode == "auto_when_full" {
				batch.Status = "running"
			} else {
				batch.Status = "ready"
			}
		}
		_ = s.store.UpdateBatch(ctx, batch)

		if s.emit != nil {
			s.emit("skill.slot_updated", map[string]any{
				"skill_id":     sk.ID,
				"skill_name":   sk.Name,
				"doc_title":    doc.Title,
				"filled_count": view.FilledCount,
				"total_req":    view.TotalReq,
				"is_ready":     view.IsReady,
			})
		}

		if view.IsReady && sk.TriggerMode == "auto_when_full" {
			skCopy := sk
			batchCopy := *batch
			go func() {
				runCtx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
				defer cancel()
				_, _ = s.executeSkill(runCtx, skCopy, &batchCopy)
			}()
		}
	}
}

// AssignDocToSlot allows manual drag/pick of an existing Vault file into a specific Skill slot.
func (s *Service) AssignDocToSlot(ctx context.Context, skillID, slotKey string, docID uuid.UUID) (*SkillStatusView, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	sk, err := s.store.GetSkill(ctx, skillID)
	if err != nil || sk == nil {
		return nil, fmt.Errorf("skill not found")
	}
	batch, err := s.store.GetOrCreateActiveBatch(ctx, sk.ID, batchKeyForCycle(sk.Cycle))
	if err != nil {
		return nil, err
	}
	if !containsUUID(batch.FilledSlots[slotKey], docID) {
		batch.FilledSlots[slotKey] = append(batch.FilledSlots[slotKey], docID)
	}
	s.fillMemorySlots(ctx, *sk, batch)
	view := computeStatus(*sk, batch)
	if view.IsReady {
		if sk.TriggerMode == "auto_when_full" {
			batch.Status = "running"
		} else {
			batch.Status = "ready"
		}
	}
	if err := s.store.UpdateBatch(ctx, batch); err != nil {
		return nil, err
	}

	if view.IsReady && sk.TriggerMode == "auto_when_full" {
		skCopy := *sk
		batchCopy := *batch
		go func() {
			runCtx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
			defer cancel()
			_, _ = s.executeSkill(runCtx, skCopy, &batchCopy)
		}()
	}
	return &view, nil
}

// TriggerSkill runs a Skill workflow on demand (or checks readiness when invoked by cron).
func (s *Service) TriggerSkill(ctx context.Context, skillID string) (*store.WorkflowRun, error) {
	sk, err := s.store.GetSkill(ctx, skillID)
	if err != nil || sk == nil {
		return nil, fmt.Errorf("skill %s not found", skillID)
	}
	batch, err := s.store.GetOrCreateActiveBatch(ctx, sk.ID, batchKeyForCycle(sk.Cycle))
	if err != nil {
		return nil, err
	}
	s.fillMemorySlots(ctx, *sk, batch)
	_ = s.store.UpdateBatch(ctx, batch)
	return s.executeSkill(ctx, *sk, batch)
}

// CheckAndTriggerFromCron is invoked by Calendar cron jobs: auto-runs if ready, else emits reminder of missing files.
func (s *Service) CheckAndTriggerFromCron(ctx context.Context, skillID string) {
	sk, err := s.store.GetSkill(ctx, skillID)
	if err != nil || sk == nil {
		return
	}
	batch, err := s.store.GetOrCreateActiveBatch(ctx, sk.ID, batchKeyForCycle(sk.Cycle))
	if err != nil {
		return
	}
	s.fillMemorySlots(ctx, *sk, batch)
	view := computeStatus(*sk, batch)
	if view.IsReady {
		_, _ = s.executeSkill(ctx, *sk, batch)
		return
	}
	if s.emit != nil {
		s.emit("calendar.reminder", map[string]any{
			"title":   fmt.Sprintf("「%s」待补齐文件", sk.Name),
			"message": fmt.Sprintf("当前收集 %d/%d，仍缺少：%s", view.FilledCount, view.TotalReq, strings.Join(view.Missing, "、")),
			"skill":   sk.ID,
		})
	}
}

func (s *Service) executeSkill(ctx context.Context, sk store.Skill, batch *store.SkillBatch) (*store.WorkflowRun, error) {
	if s.emit != nil {
		s.emit("skill.run_started", map[string]any{"skill_id": sk.ID, "skill_name": sk.Name, "batch_id": batch.ID})
	}
	run, err := s.engine.RunSkill(ctx, sk, batch)
	if err == nil && run != nil && run.Status == "completed" {
		// Open next fresh collecting batch automatically.
		_, _ = s.store.GetOrCreateActiveBatch(ctx, sk.ID, batchKeyForCycle(sk.Cycle))
	}
	if s.emit != nil && run != nil {
		s.emit("skill.run_finished", run)
	}
	return run, err
}

func (s *Service) fillMemorySlots(ctx context.Context, sk store.Skill, batch *store.SkillBatch) {
	for _, slot := range sk.Slots {
		if slot.Source != "memory" {
			continue
		}
		docs, err := s.store.ListDocuments(ctx, "memory", slot.Match.Tag)
		if err != nil {
			continue
		}
		for _, d := range docs {
			if !containsUUID(batch.FilledSlots[slot.Key], d.ID) {
				batch.FilledSlots[slot.Key] = append(batch.FilledSlots[slot.Key], d.ID)
			}
		}
	}
}

func computeStatus(sk store.Skill, batch *store.SkillBatch) SkillStatusView {
	view := SkillStatusView{
		Skill:       sk,
		ActiveBatch: batch,
		IsReady:     true,
	}
	for _, slot := range sk.Slots {
		if !slot.Required {
			continue
		}
		view.TotalReq++
		if len(batch.FilledSlots[slot.Key]) > 0 {
			view.FilledCount++
		} else {
			view.IsReady = false
			label := slot.Label
			if label == "" {
				label = slot.Key
			}
			view.Missing = append(view.Missing, label)
		}
	}
	if view.TotalReq == 0 && len(sk.Slots) > 0 {
		view.TotalReq = len(sk.Slots)
		for _, slot := range sk.Slots {
			if len(batch.FilledSlots[slot.Key]) > 0 {
				view.FilledCount++
			}
		}
	}
	return view
}

func slotMatchesDoc(slot store.SkillSlotSpec, doc *store.Document) bool {
	if slot.Source == "memory" && doc.Kind != "memory" {
		return false
	}
	if slot.Match.Kind != "" && doc.Kind != slot.Match.Kind {
		return false
	}
	if len(slot.Match.Ext) > 0 {
		ext := strings.ToLower(filepath.Ext(doc.RelPath))
		ok := false
		for _, want := range slot.Match.Ext {
			if strings.ToLower(strings.TrimSpace(want)) == ext {
				ok = true
				break
			}
		}
		if !ok {
			return false
		}
	}
	if len(slot.Match.NameContains) > 0 {
		lowerTitle := strings.ToLower(doc.Title + " " + doc.RelPath)
		ok := false
		for _, kw := range slot.Match.NameContains {
			if kw != "" && strings.Contains(lowerTitle, strings.ToLower(kw)) {
				ok = true
				break
			}
		}
		if !ok {
			return false
		}
	}
	if slot.Match.Tag != "" {
		ok := false
		for _, t := range doc.Tags {
			if strings.EqualFold(t, slot.Match.Tag) {
				ok = true
				break
			}
		}
		if !ok {
			return false
		}
	}
	// Require at least one rule constraint for auto-matching so generic files don't pollute all slots.
	return len(slot.Match.Ext) > 0 || len(slot.Match.NameContains) > 0 || slot.Match.Tag != "" || slot.Match.Kind != ""
}

func containsUUID(list []uuid.UUID, target uuid.UUID) bool {
	for _, id := range list {
		if id == target {
			return true
		}
	}
	return false
}

func batchKeyForCycle(cycle string) string {
	now := time.Now()
	switch cycle {
	case "weekly":
		y, w := now.ISOWeek()
		return fmt.Sprintf("%d-W%02d", y, w)
	case "monthly":
		return now.Format("2006-01")
	default:
		return now.Format("2006-01-02")
	}
}
