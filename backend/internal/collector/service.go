package collector

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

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
	Skill               store.Skill          `json:"skill"`
	ActiveBatch         *store.SkillBatch    `json:"active_batch"`
	FilledCount         int                  `json:"filled_count"`
	TotalReq            int                  `json:"total_required"`
	IsReady             bool                 `json:"is_ready"`
	Missing             []string             `json:"missing_labels"`
	References          []store.SkillRefItem `json:"references"`
	ScheduledRefCount   int                  `json:"scheduled_ref_count"`
	ReportGroupRefCount int                  `json:"report_group_ref_count"`
	Files               []SkillFileInfo      `json:"files,omitempty"`
}

// SkillInUseError is returned when deleting a Skill that is still referenced by schedules or report groups.
type SkillInUseError struct {
	SkillID string
	Refs    []store.SkillRefItem
}

func (e *SkillInUseError) Error() string {
	return fmt.Sprintf("该技能正被 %d 个定时任务或报表产出组引用，请先解绑后再删除", len(e.Refs))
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
	if sk.Slots == nil {
		sk.Slots = []store.SkillSlotSpec{}
	}
	if sk.Workflow.Steps == nil {
		sk.Workflow.Steps = []store.WorkflowStepSpec{}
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
	if s.emit != nil {
		s.emit("skill.updated", sk)
	}
	return sk, nil
}

func (s *Service) DeleteSkill(ctx context.Context, id string) error {
	refs, err := s.store.GetSkillReferences(ctx, id)
	if err == nil && len(refs) > 0 {
		return &SkillInUseError{SkillID: id, Refs: refs}
	}
	sk, err := s.store.GetSkill(ctx, id)
	if err != nil {
		return err
	}
	if sk != nil && sk.DirPath != "" {
		_ = os.RemoveAll(filepath.Join(s.workspaceDir, filepath.FromSlash(sk.DirPath)))
	}
	if err := s.store.DeleteSkill(ctx, id); err != nil {
		return err
	}
	if s.emit != nil {
		s.emit("skill.updated", map[string]string{"deleted": id})
	}
	return nil
}

// ImportFromLocalDir imports a local skill folder containing SKILL.md and/or manifest.yaml
// along with all companion files (scripts, references, templates, etc.).
func (s *Service) ImportFromLocalDir(ctx context.Context, srcDir string) (*store.Skill, error) {
	bundle, skillRoot, err := collectLocalDirSkillBundle(srcDir)
	if err != nil {
		return nil, err
	}
	return s.parseAndSaveSkillWithFiles(ctx, bundle, skillRoot)
}

// ImportFromUpload imports a .zip skill archive (preserving all companion files) or standalone .md/.yaml skill file.
func (s *Service) ImportFromUpload(ctx context.Context, filename string, data []byte) (*store.Skill, error) {
	ext := strings.ToLower(filepath.Ext(filename))
	base := strings.TrimSuffix(filepath.Base(filename), ext)
	if ext == ".zip" {
		bundle, err := extractZipSkillBundle(base, data)
		if err != nil {
			return nil, err
		}
		return s.parseAndSaveSkillWithFiles(ctx, bundle, "")
	}
	if ext == ".yaml" || ext == ".yml" {
		return s.parseAndSaveSkill(ctx, base, data, nil)
	}
	return s.parseAndSaveSkill(ctx, base, nil, data)
}

// ImportFromFiles imports an uploaded folder (map of relative path -> bytes) preserving all companion files.
func (s *Service) ImportFromFiles(ctx context.Context, folderName string, files map[string][]byte) (*store.Skill, error) {
	bundle, err := extractFileMapSkillBundle(folderName, files)
	if err != nil {
		return nil, err
	}
	return s.parseAndSaveSkillWithFiles(ctx, bundle, "")
}

// InstallFromURL downloads a remote SKILL.md, manifest.yaml, or .zip package and installs it.
func (s *Service) InstallFromURL(ctx context.Context, rawURL string) (*store.Skill, error) {
	rawURL = strings.TrimSpace(rawURL)
	if !strings.HasPrefix(rawURL, "http://") && !strings.HasPrefix(rawURL, "https://") {
		return nil, fmt.Errorf("请输入以 http:// 或 https:// 开头的外部链接")
	}
	client := &http.Client{Timeout: 20 * time.Second}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("下载失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("远端返回 HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxSkillTotalBytes))
	if err != nil {
		return nil, err
	}
	name := filepath.Base(strings.Split(rawURL, "?")[0])
	if name == "" || name == "." || name == "/" {
		name = "remote-skill.md"
	}
	return s.ImportFromUpload(ctx, name, data)
}

func (s *Service) parseAndSaveSkillWithFiles(ctx context.Context, bundle *skillBundle, srcRoot string) (*store.Skill, error) {
	saved, err := s.parseAndSaveSkill(ctx, bundle.FallbackName, bundle.ManifestBytes, bundle.SkillMDBytes)
	if err != nil {
		return nil, err
	}
	if len(bundle.Files) > 0 {
		dstDir := filepath.Join(s.workspaceDir, filepath.FromSlash(saved.DirPath))
		sameDir := false
		if srcRoot != "" {
			if absSrc, err1 := filepath.Abs(srcRoot); err1 == nil {
				if absDst, err2 := filepath.Abs(dstDir); err2 == nil && absSrc == absDst {
					sameDir = true
				}
			}
		}
		if !sameDir {
			if err := writeSkillBundleFiles(dstDir, bundle.Files); err != nil {
				return nil, fmt.Errorf("写入技能附带文件失败: %w", err)
			}
			if s.emit != nil {
				s.emit("skill.updated", saved)
			}
		}
	}
	return saved, nil
}

func (s *Service) parseAndSaveSkill(ctx context.Context, fallbackName string, manifestBytes, skillMDBytes []byte) (*store.Skill, error) {
	var m SkillManifest
	if len(manifestBytes) > 0 {
		_ = yaml.Unmarshal(manifestBytes, &m)
	}
	mdStr := string(skillMDBytes)
	if m.Name == "" || m.Description == "" || m.ID == "" {
		fmName, fmDesc := parseSkillFrontmatter(mdStr)
		if m.ID == "" && fmName != "" {
			m.ID = fmName
		}
		if m.Name == "" {
			if fmName != "" {
				m.Name = fmName
			} else {
				m.Name = fallbackName
			}
		}
		if m.Description == "" {
			m.Description = fmDesc
		}
	}
	id := sanitizeSkillID(m.ID)
	if id == "" {
		id = sanitizeSkillID(fallbackName)
	}
	if id == "" {
		id = "skill-" + uuid.NewString()[:6]
	}
	enabled := true
	if m.Enabled != nil {
		enabled = *m.Enabled
	}
	if m.Trigger.Mode == "" {
		m.Trigger.Mode = "manual"
	}
	if m.Trigger.Cycle == "" {
		m.Trigger.Cycle = "ongoing"
	}
	sk := &store.Skill{
		ID:          id,
		Name:        m.Name,
		Description: m.Description,
		DirPath:     "skills/" + id,
		TriggerMode: m.Trigger.Mode,
		Cycle:       m.Trigger.Cycle,
		Slots:       m.Slots,
		Workflow:    m.Workflow,
		Output:      m.Output,
		Enabled:     enabled,
		SkillMD:     mdStr,
	}
	return s.SaveSkill(ctx, sk)
}

func parseSkillFrontmatter(md string) (name, desc string) {
	norm := strings.ReplaceAll(md, "\r\n", "\n")
	if !strings.HasPrefix(norm, "---\n") {
		return "", ""
	}
	end := strings.Index(norm[4:], "\n---")
	if end < 0 {
		return "", ""
	}
	var fm struct {
		Name        string `yaml:"name"`
		Description string `yaml:"description"`
	}
	_ = yaml.Unmarshal([]byte(norm[4:4+end]), &fm)
	return strings.TrimSpace(fm.Name), strings.TrimSpace(fm.Description)
}

func sanitizeSkillID(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else if r == ' ' {
			b.WriteByte('-')
		}
	}
	return strings.Trim(b.String(), "-_")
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
		view := computeStatus(*sk, batch)
		view.Files = listSkillFiles(filepath.Join(s.workspaceDir, filepath.FromSlash(sk.DirPath)))
		if refs, rErr := s.store.GetSkillReferences(ctx, sk.ID); rErr == nil {
			view.References = refs
			for _, ref := range refs {
				switch ref.Kind {
				case "scheduled_task", "calendar_event":
					view.ScheduledRefCount++
				case "report_group":
					view.ReportGroupRefCount++
				}
			}
		} else {
			view.References = []store.SkillRefItem{}
		}
		out = append(out, view)
	}
	return out, nil
}

func (s *Service) resolveSkillDir(ctx context.Context, skillID string) (string, error) {
	sk, err := s.store.GetSkill(ctx, skillID)
	if err != nil || sk == nil {
		return "", fmt.Errorf("skill %s not found", skillID)
	}
	dirPath := sk.DirPath
	if dirPath == "" {
		dirPath = "skills/" + sk.ID
	}
	return filepath.Abs(filepath.Join(s.workspaceDir, filepath.FromSlash(dirPath)))
}

func (s *Service) resolveSkillCompanionFile(ctx context.Context, skillID, relPath string) (skillDir string, cleanedRel string, absTarget string, err error) {
	skillDir, err = s.resolveSkillDir(ctx, skillID)
	if err != nil {
		return "", "", "", err
	}
	cleanedRel, err = cleanSkillRelPath(relPath)
	if err != nil {
		return "", "", "", err
	}
	if isSkillMetaFile(cleanedRel) {
		return "", "", "", fmt.Errorf("SKILL.md 与 manifest.yaml 请在技能编辑器主面板修改")
	}
	absTarget = filepath.Clean(filepath.Join(skillDir, filepath.FromSlash(cleanedRel)))
	relCheck, relErr := filepath.Rel(skillDir, absTarget)
	if relErr != nil || relCheck == "." || strings.HasPrefix(relCheck, "..") || filepath.IsAbs(relCheck) {
		return "", "", "", fmt.Errorf("非法文件路径: %s", relPath)
	}
	return skillDir, cleanedRel, absTarget, nil
}

func (s *Service) ListSkillFiles(ctx context.Context, skillID string) ([]SkillFileInfo, error) {
	skillDir, err := s.resolveSkillDir(ctx, skillID)
	if err != nil {
		return nil, err
	}
	files := listSkillFiles(skillDir)
	if files == nil {
		files = []SkillFileInfo{}
	}
	return files, nil
}

func (s *Service) SaveSkillFile(ctx context.Context, skillID, relPath string, data []byte) (*SkillFileInfo, error) {
	if int64(len(data)) > maxSkillFileBytes {
		return nil, fmt.Errorf("文件大小超过限制（32MB）")
	}
	_, cleanedRel, absTarget, err := s.resolveSkillCompanionFile(ctx, skillID, relPath)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(absTarget), 0o755); err != nil {
		return nil, err
	}
	mode := os.FileMode(0o644)
	if strings.HasSuffix(strings.ToLower(cleanedRel), ".sh") {
		mode = 0o755
	}
	if err := os.WriteFile(absTarget, data, mode); err != nil {
		return nil, err
	}
	if s.emit != nil {
		s.emit("skill.updated", map[string]string{"id": skillID})
	}
	return &SkillFileInfo{Path: cleanedRel, Size: int64(len(data))}, nil
}

func (s *Service) ReadSkillFile(ctx context.Context, skillID, relPath string) (content string, isBinary bool, size int64, err error) {
	_, _, absTarget, err := s.resolveSkillCompanionFile(ctx, skillID, relPath)
	if err != nil {
		return "", false, 0, err
	}
	info, err := os.Stat(absTarget)
	if err != nil || info.IsDir() {
		return "", false, 0, fmt.Errorf("文件不存在: %s", relPath)
	}
	const maxPreviewBytes = 512 * 1024
	f, err := os.Open(absTarget)
	if err != nil {
		return "", false, 0, err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, maxPreviewBytes))
	if err != nil {
		return "", false, 0, err
	}
	if bytes.IndexByte(raw, 0) >= 0 || !utf8.Valid(raw) {
		return "", true, info.Size(), nil
	}
	return string(raw), false, info.Size(), nil
}

func (s *Service) DeleteSkillFile(ctx context.Context, skillID, relPath string) error {
	skillDir, _, absTarget, err := s.resolveSkillCompanionFile(ctx, skillID, relPath)
	if err != nil {
		return err
	}
	if err := os.Remove(absTarget); err != nil {
		return err
	}
	// Prune empty subdirectories up to skillDir.
	for dir := filepath.Dir(absTarget); dir != skillDir && strings.HasPrefix(dir, skillDir+string(filepath.Separator)); dir = filepath.Dir(dir) {
		entries, rErr := os.ReadDir(dir)
		if rErr != nil || len(entries) > 0 {
			break
		}
		_ = os.Remove(dir)
	}
	if s.emit != nil {
		s.emit("skill.updated", map[string]string{"id": skillID})
	}
	return nil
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
		Missing:     []string{},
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
