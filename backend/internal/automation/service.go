package automation

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"kairo/backend/internal/calendar"
	"kairo/backend/internal/collector"
	"kairo/backend/internal/eino"
	"kairo/backend/internal/store"
	"kairo/backend/internal/vault"
)

type CollectionTagStatus struct {
	Tag       string                 `json:"tag"`
	Completed bool                   `json:"completed"`
	Items     []store.CollectionItem `json:"items"`
}

type CollectionTaskView struct {
	Task           store.CollectionTask  `json:"task"`
	PeriodKey      string                `json:"period_key"`
	RequiredTags   []string              `json:"required_tags"`
	TagStatuses    []CollectionTagStatus `json:"tag_statuses"`
	CompletedCount int                   `json:"completed_count"`
	TotalCount     int                   `json:"total_count"`
	IsComplete     bool                  `json:"is_complete"`
	WindowLabel    string                `json:"window_label"`
	DeadlineDate   string                `json:"deadline_date"`
}

type Service struct {
	workspaceDir string
	store        *store.Store
	vault        *vault.Service
	collector    *collector.Service
	workflow     *eino.WorkflowEngine
	scheduler    *calendar.Scheduler
	agent        *eino.AgentService
	emit         func(eventType string, payload any)
	notify       func(title, body string)

	mu           sync.Mutex
	liveMu       sync.RWMutex
	liveSessions map[string]*LiveSessionState
	interactions map[string]*PendingInteraction
}

func NewService(
	workspaceDir string,
	st *store.Store,
	v *vault.Service,
	col *collector.Service,
	wf *eino.WorkflowEngine,
	sched *calendar.Scheduler,
	emit func(eventType string, payload any),
	notify func(title, body string),
) *Service {
	return &Service{
		workspaceDir: workspaceDir,
		store:        st,
		vault:        v,
		collector:    col,
		workflow:     wf,
		scheduler:    sched,
		emit:         emit,
		notify:       notify,
		liveSessions: make(map[string]*LiveSessionState),
		interactions: make(map[string]*PendingInteraction),
	}
}

func (s *Service) SetAgent(agent *eino.AgentService) {
	s.mu.Lock()
	s.agent = agent
	s.mu.Unlock()
}

// --- Cron & Periodic Tick Integration ---

func (s *Service) BuildCronJobs(ctx context.Context) ([]calendar.ExtraJob, error) {
	jobs := make([]calendar.ExtraJob, 0)

	schedules, err := s.store.ListScheduledTasks(ctx)
	if err == nil {
		for _, t := range schedules {
			if !t.Enabled || strings.TrimSpace(t.CronExpr) == "" {
				continue
			}
			taskID := t.ID
			jobs = append(jobs, calendar.ExtraJob{
				CronExpr: t.CronExpr,
				Run: func(runCtx context.Context) {
					_, _ = s.RunScheduledTask(runCtx, taskID)
				},
			})
		}
	}

	groups, err := s.store.ListReportGroups(ctx)
	if err == nil {
		for _, g := range groups {
			if !g.Enabled || strings.TrimSpace(g.CronExpr) == "" {
				continue
			}
			if g.TriggerMode != "scheduled" && g.TriggerMode != "both" {
				continue
			}
			grp := g
			jobs = append(jobs, calendar.ExtraJob{
				CronExpr: grp.CronExpr,
				Run: func(runCtx context.Context) {
					reason := fmt.Sprintf("到达定时触发周期（%s）", describeRecurrence(grp.Recurrence, grp.CronExpr))
					if s.agent != nil {
						_, _ = s.StartReportGroupSession(runCtx, grp.ID, reason)
					} else {
						_, _ = s.RunReportGroup(runCtx, grp.ID, reason)
					}
				},
			})
		}
	}

	return jobs, nil
}

func (s *Service) PeriodicTick(ctx context.Context) {
	s.CheckCollectionDeadlineReminders(ctx)
}

// --- Scheduled Tasks ---

func (s *Service) ListScheduledTasks(ctx context.Context) ([]store.ScheduledTask, error) {
	return s.store.ListScheduledTasks(ctx)
}

func (s *Service) SaveScheduledTask(ctx context.Context, t *store.ScheduledTask) (*store.ScheduledTask, error) {
	if strings.TrimSpace(t.Name) == "" {
		return nil, fmt.Errorf("任务名称不能为空")
	}
	if strings.TrimSpace(t.SkillID) == "" && t.ReportGroupID == nil {
		return nil, fmt.Errorf("请绑定一个技能或报表产出组")
	}
	t.CronExpr = calendar.BuildCronExpr(t.Recurrence, t.CronExpr)
	if t.CronExpr == "" {
		return nil, fmt.Errorf("请配置有效的执行周期或 Cron 表达式")
	}
	if err := calendar.ValidateCron(t.CronExpr); err != nil {
		return nil, fmt.Errorf("Cron 表达式无效: %w", err)
	}
	if err := s.store.UpsertScheduledTask(ctx, t); err != nil {
		return nil, err
	}
	if s.scheduler != nil {
		_ = s.scheduler.Reload(ctx)
	}
	if s.emit != nil {
		s.emit("schedule.updated", t)
	}
	return t, nil
}

func (s *Service) ToggleScheduledTask(ctx context.Context, id uuid.UUID, enabled bool) (*store.ScheduledTask, error) {
	t, err := s.store.GetScheduledTask(ctx, id)
	if err != nil || t == nil {
		return nil, fmt.Errorf("定时任务不存在")
	}
	t.Enabled = enabled
	if err := s.store.UpsertScheduledTask(ctx, t); err != nil {
		return nil, err
	}
	if s.scheduler != nil {
		_ = s.scheduler.Reload(ctx)
	}
	if s.emit != nil {
		s.emit("schedule.updated", t)
	}
	return t, nil
}

func (s *Service) DeleteScheduledTask(ctx context.Context, id uuid.UUID) error {
	if err := s.store.DeleteScheduledTask(ctx, id); err != nil {
		return err
	}
	if s.scheduler != nil {
		_ = s.scheduler.Reload(ctx)
	}
	if s.emit != nil {
		s.emit("schedule.updated", map[string]string{"deleted": id.String()})
	}
	return nil
}

func (s *Service) RunScheduledTask(ctx context.Context, id uuid.UUID) (map[string]any, error) {
	t, err := s.store.GetScheduledTask(ctx, id)
	if err != nil || t == nil {
		return nil, fmt.Errorf("定时任务不存在")
	}

	now := time.Now().UTC()
	var res map[string]any
	if t.ReportGroupID != nil {
		reason := fmt.Sprintf("定时任务「%s」触发", t.Name)
		if s.agent != nil {
			start, runErr := s.StartReportGroupSession(ctx, *t.ReportGroupID, reason)
			if runErr != nil {
				_ = s.store.UpdateScheduledTaskRun(ctx, t.ID, "failed", runErr.Error(), now)
				if s.emit != nil {
					s.emit("schedule.updated", t)
				}
				return nil, runErr
			}
			msg := fmt.Sprintf("已启动报表生成会话：%s", start.GroupName)
			_ = s.store.UpdateScheduledTaskRun(ctx, t.ID, "ok", msg, now)
			res = map[string]any{"status": "ok", "message": msg, "session_id": start.SessionID}
		} else {
			out, runErr := s.RunReportGroup(ctx, *t.ReportGroupID, reason)
			if runErr != nil {
				_ = s.store.UpdateScheduledTaskRun(ctx, t.ID, "failed", runErr.Error(), now)
				if s.emit != nil {
					s.emit("schedule.updated", t)
				}
				return nil, runErr
			}
			msg := "已触发报表产出"
			if out != nil {
				msg = fmt.Sprintf("已生成报表：%s", out.Title)
			}
			_ = s.store.UpdateScheduledTaskRun(ctx, t.ID, "ok", msg, now)
			res = map[string]any{"status": "ok", "message": msg, "output": out}
		}
	} else if t.SkillID != "" {
		run, runErr := s.collector.TriggerSkill(ctx, t.SkillID)
		if runErr != nil {
			_ = s.store.UpdateScheduledTaskRun(ctx, t.ID, "failed", runErr.Error(), now)
			if s.emit != nil {
				s.emit("schedule.updated", t)
			}
			return nil, runErr
		}
		msg := run.Summary
		if msg == "" {
			msg = fmt.Sprintf("技能 %s 执行完成 (%s)", t.SkillID, run.Status)
		}
		_ = s.store.UpdateScheduledTaskRun(ctx, t.ID, run.Status, msg, now)
		res = map[string]any{"status": run.Status, "message": msg, "run": run}
	} else {
		return nil, fmt.Errorf("定时任务未绑定执行目标")
	}

	if s.emit != nil {
		s.emit("schedule.updated", t)
	}
	return res, nil
}

// --- File Collection Tasks ---

func (s *Service) ListCollectionTaskViews(ctx context.Context) ([]CollectionTaskView, error) {
	tasks, err := s.store.ListCollectionTasks(ctx)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	views := make([]CollectionTaskView, 0, len(tasks))
	for _, t := range tasks {
		v, err := s.BuildCollectionView(ctx, t, CurrentPeriodKey(t, now), now)
		if err != nil {
			continue
		}
		views = append(views, v)
	}
	return views, nil
}

func (s *Service) SaveCollectionTask(ctx context.Context, t *store.CollectionTask) (*CollectionTaskView, error) {
	if strings.TrimSpace(t.Name) == "" {
		return nil, fmt.Errorf("收集任务名称不能为空")
	}
	normDir, err := vault.NormalizeVaultDir(t.VaultDir)
	if err != nil {
		return nil, err
	}
	if _, err := s.vault.EnsureDir(normDir); err != nil {
		return nil, err
	}
	t.VaultDir = normDir

	if t.CycleType == "monthly" {
		if t.WindowStartDay <= 0 {
			t.WindowStartDay = 1
		}
		if t.WindowEndDay <= 0 {
			t.WindowEndDay = 25
		}
		if t.WindowEndDay < t.WindowStartDay {
			t.WindowEndDay = t.WindowStartDay
		}
	}
	if t.RemindDaysBefore < 0 {
		t.RemindDaysBefore = 0
	}
	if t.RemindTime == "" {
		t.RemindTime = "09:00"
	}

	cleanTags := make([]string, 0, len(t.RequiredTags))
	seen := map[string]bool{}
	for _, raw := range t.RequiredTags {
		tag := strings.TrimSpace(raw)
		if tag != "" && !seen[tag] {
			seen[tag] = true
			cleanTags = append(cleanTags, tag)
		}
	}
	t.RequiredTags = cleanTags

	if err := s.store.UpsertCollectionTask(ctx, t); err != nil {
		return nil, err
	}

	// Scan existing documents inside t.VaultDir to backfill matching collection items.
	s.backfillCollectionFromVaultDir(ctx, *t)

	now := time.Now()
	view, err := s.BuildCollectionView(ctx, *t, CurrentPeriodKey(*t, now), now)
	if err != nil {
		return nil, err
	}
	if s.emit != nil {
		s.emit("collection.updated", view)
	}
	if view.IsComplete {
		s.CheckReportGroupsForCollection(ctx, t.ID, view.PeriodKey)
	}
	return &view, nil
}

func (s *Service) DeleteCollectionTask(ctx context.Context, id uuid.UUID) error {
	if err := s.store.DeleteCollectionTask(ctx, id); err != nil {
		return err
	}
	if s.emit != nil {
		s.emit("collection.updated", map[string]string{"deleted": id.String()})
	}
	return nil
}

func (s *Service) UploadToCollection(ctx context.Context, taskID uuid.UUID, periodKey, explicitTag, filename string, r io.Reader) (*CollectionTaskView, error) {
	t, err := s.store.GetCollectionTask(ctx, taskID)
	if err != nil || t == nil {
		return nil, fmt.Errorf("文件收集任务不存在")
	}
	now := time.Now()
	if strings.TrimSpace(periodKey) == "" {
		periodKey = CurrentPeriodKey(*t, now)
	}
	doc, err := s.vault.ArchiveUpload(ctx, t.VaultDir, filename, r)
	if err != nil {
		return nil, err
	}

	tags := EffectiveRequiredTags(*t, now)
	matchedTag := strings.TrimSpace(explicitTag)
	if matchedTag == "" {
		matchedTag = MatchTagForDoc(tags, doc, now.Year())
	}
	if matchedTag == "" && len(tags) > 0 {
		matchedTag = "未分类"
	}
	if matchedTag != "" {
		_ = s.store.AddDocumentTag(ctx, doc.ID, matchedTag)
		_ = s.store.UpsertCollectionItem(ctx, &store.CollectionItem{
			TaskID:    t.ID,
			PeriodKey: periodKey,
			Tag:       matchedTag,
			DocID:     doc.ID,
		})
	}

	view, err := s.BuildCollectionView(ctx, *t, periodKey, now)
	if err != nil {
		return nil, err
	}
	if s.emit != nil {
		s.emit("collection.updated", view)
	}
	if view.IsComplete {
		s.CheckReportGroupsForCollection(ctx, t.ID, periodKey)
	}
	return &view, nil
}

func (s *Service) LinkDocToCollection(ctx context.Context, taskID uuid.UUID, periodKey, tag string, docID uuid.UUID) (*CollectionTaskView, error) {
	t, err := s.store.GetCollectionTask(ctx, taskID)
	if err != nil || t == nil {
		return nil, fmt.Errorf("文件收集任务不存在")
	}
	doc, err := s.store.GetDocumentByID(ctx, docID)
	if err != nil || doc == nil {
		return nil, fmt.Errorf("文档不存在")
	}
	now := time.Now()
	if strings.TrimSpace(periodKey) == "" {
		periodKey = CurrentPeriodKey(*t, now)
	}
	tag = strings.TrimSpace(tag)
	if tag == "" {
		tag = MatchTagForDoc(EffectiveRequiredTags(*t, now), doc, now.Year())
	}
	if tag == "" {
		tag = doc.Title
	}
	_ = s.store.AddDocumentTag(ctx, doc.ID, tag)
	if err := s.store.UpsertCollectionItem(ctx, &store.CollectionItem{
		TaskID:    t.ID,
		PeriodKey: periodKey,
		Tag:       tag,
		DocID:     doc.ID,
	}); err != nil {
		return nil, err
	}
	view, err := s.BuildCollectionView(ctx, *t, periodKey, now)
	if err != nil {
		return nil, err
	}
	if s.emit != nil {
		s.emit("collection.updated", view)
	}
	if view.IsComplete {
		s.CheckReportGroupsForCollection(ctx, t.ID, periodKey)
	}
	return &view, nil
}

func (s *Service) RemoveCollectionItem(ctx context.Context, taskID, itemID uuid.UUID) (*CollectionTaskView, error) {
	t, err := s.store.GetCollectionTask(ctx, taskID)
	if err != nil || t == nil {
		return nil, fmt.Errorf("文件收集任务不存在")
	}
	if err := s.store.DeleteCollectionItem(ctx, taskID, itemID); err != nil {
		return nil, err
	}
	now := time.Now()
	view, err := s.BuildCollectionView(ctx, *t, CurrentPeriodKey(*t, now), now)
	if err != nil {
		return nil, err
	}
	if s.emit != nil {
		s.emit("collection.updated", view)
	}
	return &view, nil
}

func (s *Service) OnDocumentArchived(ctx context.Context, doc *store.Document) {
	if doc == nil {
		return
	}
	tasks, err := s.store.ListCollectionTasks(ctx)
	if err != nil {
		return
	}
	now := time.Now()
	for _, t := range tasks {
		if !t.Enabled {
			continue
		}
		if !docInVaultDir(doc.RelPath, t.VaultDir) {
			continue
		}
		tags := EffectiveRequiredTags(t, now)
		matched := MatchTagForDoc(tags, doc, now.Year())
		if matched == "" {
			continue
		}
		periodKey := CurrentPeriodKey(t, now)
		_ = s.store.AddDocumentTag(ctx, doc.ID, matched)
		_ = s.store.UpsertCollectionItem(ctx, &store.CollectionItem{
			TaskID:    t.ID,
			PeriodKey: periodKey,
			Tag:       matched,
			DocID:     doc.ID,
		})
		if view, err := s.BuildCollectionView(ctx, t, periodKey, now); err == nil {
			if s.emit != nil {
				s.emit("collection.updated", view)
			}
			if view.IsComplete {
				s.CheckReportGroupsForCollection(ctx, t.ID, periodKey)
			}
		}
	}
}

func (s *Service) backfillCollectionFromVaultDir(ctx context.Context, t store.CollectionTask) {
	docs, err := s.store.ListDocuments(ctx, "", "")
	if err != nil {
		return
	}
	now := time.Now()
	tags := EffectiveRequiredTags(t, now)
	periodKey := CurrentPeriodKey(t, now)
	for i := range docs {
		doc := &docs[i]
		if !docInVaultDir(doc.RelPath, t.VaultDir) {
			continue
		}
		matched := MatchTagForDoc(tags, doc, now.Year())
		if matched == "" {
			continue
		}
		_ = s.store.AddDocumentTag(ctx, doc.ID, matched)
		_ = s.store.UpsertCollectionItem(ctx, &store.CollectionItem{
			TaskID:    t.ID,
			PeriodKey: periodKey,
			Tag:       matched,
			DocID:     doc.ID,
		})
	}
}

func (s *Service) BuildCollectionView(ctx context.Context, t store.CollectionTask, periodKey string, now time.Time) (CollectionTaskView, error) {
	if periodKey == "" {
		periodKey = CurrentPeriodKey(t, now)
	}
	reqTags := EffectiveRequiredTags(t, now)
	items, err := s.store.ListCollectionItems(ctx, t.ID, periodKey)
	if err != nil {
		return CollectionTaskView{}, err
	}

	byTag := make(map[string][]store.CollectionItem)
	for _, it := range items {
		byTag[it.Tag] = append(byTag[it.Tag], it)
	}

	statuses := make([]CollectionTagStatus, 0, len(reqTags))
	completed := 0
	for _, tag := range reqTags {
		matched := byTag[tag]
		if matched == nil {
			matched = []store.CollectionItem{}
		}
		done := len(matched) > 0
		if done {
			completed++
		}
		statuses = append(statuses, CollectionTagStatus{
			Tag:       tag,
			Completed: done,
			Items:     matched,
		})
	}

	winLabel, deadline := collectionWindowInfo(t, now)
	return CollectionTaskView{
		Task:           t,
		PeriodKey:      periodKey,
		RequiredTags:   reqTags,
		TagStatuses:    statuses,
		CompletedCount: completed,
		TotalCount:     len(reqTags),
		IsComplete:     len(reqTags) > 0 && completed >= len(reqTags),
		WindowLabel:    winLabel,
		DeadlineDate:   deadline,
	}, nil
}

func (s *Service) CheckCollectionDeadlineReminders(ctx context.Context) {
	tasks, err := s.store.ListCollectionTasks(ctx)
	if err != nil {
		return
	}
	now := time.Now()
	todayStr := now.Format("2006-01-02")
	hhmm := now.Format("15:04")

	for _, t := range tasks {
		if !t.Enabled || !t.ShowInCalendar {
			continue
		}
		_, deadlineStr := collectionWindowInfo(t, now)
		if deadlineStr == "" {
			continue
		}
		deadline, err := time.ParseInLocation("2006-01-02", deadlineStr, now.Location())
		if err != nil {
			continue
		}
		remindStart := deadline.AddDate(0, 0, -t.RemindDaysBefore)
		todayDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
		if todayDate.Before(remindStart) || todayDate.After(deadline) {
			continue
		}
		remindTime := t.RemindTime
		if remindTime == "" {
			remindTime = "09:00"
		}
		if hhmm < remindTime {
			continue
		}

		periodKey := CurrentPeriodKey(t, now)
		remindedKey := periodKey + ":" + todayStr
		if t.LastRemindedKey == remindedKey {
			continue
		}

		view, err := s.BuildCollectionView(ctx, t, periodKey, now)
		if err != nil || view.IsComplete {
			continue
		}
		var missing []string
		for _, st := range view.TagStatuses {
			if !st.Completed {
				missing = append(missing, st.Tag)
			}
		}
		if len(missing) == 0 {
			continue
		}

		_ = s.store.UpdateCollectionTaskReminded(ctx, t.ID, remindedKey)
		msg := fmt.Sprintf("收集周期 %s（截止 %s），当前 %d/%d，尚缺：%s",
			view.WindowLabel, deadlineStr, view.CompletedCount, view.TotalCount, strings.Join(missing, "、"))
		title := fmt.Sprintf("文件收集提醒：%s", t.Name)

		if s.emit != nil {
			s.emit("calendar.reminder", map[string]any{
				"title":      title,
				"message":    msg,
				"nav_target": "collections",
			})
		}
		if s.notify != nil {
			s.notify(title, msg)
		}
	}
}

// --- Report Groups ---

func (s *Service) ListReportGroups(ctx context.Context) ([]store.ReportGroup, error) {
	return s.store.ListReportGroups(ctx)
}

func (s *Service) SaveReportGroup(ctx context.Context, g *store.ReportGroup) (*store.ReportGroup, error) {
	if strings.TrimSpace(g.Name) == "" {
		return nil, fmt.Errorf("报表组名称不能为空")
	}
	if strings.TrimSpace(g.SkillID) == "" {
		return nil, fmt.Errorf("请选择引用的技能")
	}
	if g.TriggerMode == "scheduled" || g.TriggerMode == "both" {
		g.CronExpr = calendar.BuildCronExpr(g.Recurrence, g.CronExpr)
		if g.CronExpr == "" {
			return nil, fmt.Errorf("定时触发模式下请设置周期时间")
		}
		if err := calendar.ValidateCron(g.CronExpr); err != nil {
			return nil, fmt.Errorf("Cron 表达式无效: %w", err)
		}
	} else {
		g.CronExpr = ""
	}
	if err := s.store.UpsertReportGroup(ctx, g); err != nil {
		return nil, err
	}
	if s.scheduler != nil {
		_ = s.scheduler.Reload(ctx)
	}
	if s.emit != nil {
		s.emit("report_group.updated", g)
	}
	return g, nil
}

func (s *Service) ToggleReportGroup(ctx context.Context, id uuid.UUID, enabled bool) (*store.ReportGroup, error) {
	g, err := s.store.GetReportGroup(ctx, id)
	if err != nil || g == nil {
		return nil, fmt.Errorf("报表产出组不存在")
	}
	g.Enabled = enabled
	if err := s.store.UpsertReportGroup(ctx, g); err != nil {
		return nil, err
	}
	if s.scheduler != nil {
		_ = s.scheduler.Reload(ctx)
	}
	if s.emit != nil {
		s.emit("report_group.updated", g)
	}
	return g, nil
}

func (s *Service) DeleteReportGroup(ctx context.Context, id uuid.UUID) error {
	if err := s.store.DeleteReportGroup(ctx, id); err != nil {
		return err
	}
	if s.scheduler != nil {
		_ = s.scheduler.Reload(ctx)
	}
	if s.emit != nil {
		s.emit("report_group.updated", map[string]string{"deleted": id.String()})
	}
	return nil
}

func (s *Service) CheckReportGroupsForCollection(ctx context.Context, collectionTaskID uuid.UUID, periodKey string) {
	groups, err := s.store.ListReportGroups(ctx)
	if err != nil {
		return
	}
	for _, g := range groups {
		if !g.Enabled || g.CollectionTaskID == nil || *g.CollectionTaskID != collectionTaskID {
			continue
		}
		if g.TriggerMode != "on_complete" && g.TriggerMode != "both" {
			continue
		}
		if g.LastTriggeredPeriod == periodKey && periodKey != "" {
			continue
		}
		grp := g
		go func() {
			runCtx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
			defer cancel()
			if s.agent != nil {
				_, _ = s.StartReportGroupSession(runCtx, grp.ID, "关联文件收集要求已全部达标")
			} else {
				_, _ = s.RunReportGroup(runCtx, grp.ID, "关联文件收集要求已全部达标")
			}
		}()
	}
}

func (s *Service) RunReportGroup(ctx context.Context, groupID uuid.UUID, triggerReason string) (*store.OutputRecord, error) {
	s.mu.Lock()
	g, err := s.store.GetReportGroup(ctx, groupID)
	s.mu.Unlock()
	if err != nil || g == nil {
		return nil, fmt.Errorf("报表产出组不存在")
	}

	sk, err := s.store.GetSkill(ctx, g.SkillID)
	if err != nil || sk == nil {
		return nil, fmt.Errorf("引用的技能 %s 不存在", g.SkillID)
	}

	now := time.Now()
	periodKey := now.Format("2006-01")
	if g.CollectionTaskID != nil {
		if ct, _ := s.store.GetCollectionTask(ctx, *g.CollectionTaskID); ct != nil {
			periodKey = CurrentPeriodKey(*ct, now)
		}
	}

	docs, err := s.collectGroupDocs(ctx, *g, periodKey)
	if err != nil {
		_ = s.store.UpdateReportGroupRun(ctx, g.ID, nil, triggerReason, "", "failed", now.UTC())
		return nil, err
	}
	if len(docs) == 0 {
		msg := "未找到可引用的文件，请先上传或配置引用来源"
		_ = s.store.UpdateReportGroupRun(ctx, g.ID, nil, msg, "", "failed", now.UTC())
		if s.emit != nil {
			s.emit("report_group.updated", g)
		}
		return nil, fmt.Errorf("%s", msg)
	}

	if strings.TrimSpace(triggerReason) == "" {
		triggerReason = "手动执行生成"
	}

	title := fmt.Sprintf("%s · %s", g.Name, periodKey)
	run, outRec, runErr := s.workflow.RunSkillWithCustomDocs(ctx, *sk, eino.CustomRunOptions{
		Title:            title,
		BatchKey:         periodKey,
		OutputDir:        g.OutputDir,
		Formats:          g.OutputFormats,
		Docs:             docs,
		SuppressOnOutput: true,
	})
	if runErr != nil {
		_ = s.store.UpdateReportGroupRun(ctx, g.ID, nil, runErr.Error(), "", "failed", time.Now().UTC())
		if s.emit != nil {
			s.emit("report_group.updated", g)
		}
		return nil, runErr
	}
	if run != nil && run.Status == "interrupted" {
		_ = s.store.UpdateReportGroupRun(ctx, g.ID, nil, "等待人工确认恢复", "", "interrupted", time.Now().UTC())
		if s.emit != nil {
			s.emit("report_group.updated", g)
		}
		return nil, nil
	}
	if outRec == nil {
		return nil, fmt.Errorf("报表未生成输出记录")
	}

	s.finalizeReportOutput(ctx, *g, periodKey, triggerReason, outRec)
	return outRec, nil
}

func (s *Service) finalizeReportOutput(ctx context.Context, g store.ReportGroup, periodKey, triggerReason string, outRec *store.OutputRecord) {
	if outRec == nil {
		return
	}
	_ = s.store.UpdateReportGroupRun(ctx, g.ID, &outRec.ID, triggerReason, periodKey, "completed", time.Now().UTC())

	// Create a persistent work calendar notice event + emit rich toast with jump & download.
	noticeMsg := fmt.Sprintf("「%s」已满足「%s」，生成产物已存放至 %s", g.Name, triggerReason, outRec.RelPath)
	noticeTitle := fmt.Sprintf("报表产出通知：%s", g.Name)
	payloadBytes, _ := json.Marshal(map[string]any{
		"output_id":       outRec.ID.String(),
		"output_path":     outRec.RelPath,
		"output_format":   outRec.Format,
		"formats":         outRec.Formats,
		"report_group_id": g.ID.String(),
		"group_name":      g.Name,
		"condition_label": triggerReason,
	})
	nowUTC := time.Now().UTC()
	noticeEv := &store.CalendarEvent{
		Title:      noticeTitle,
		Notes:      noticeMsg,
		Kind:       "report_notice",
		StartAt:    &nowUTC,
		SkillID:    g.SkillID,
		SourceType: "report_notice",
		Payload:    payloadBytes,
		Status:     "active",
		LastRunAt:  &nowUTC,
	}
	_ = s.store.UpsertCalendarEvent(ctx, noticeEv)

	if s.emit != nil {
		s.emit("output.created", map[string]any{
			"id":             outRec.ID,
			"run_id":         outRec.RunID,
			"skill_id":       outRec.SkillID,
			"title":          outRec.Title,
			"rel_path":       outRec.RelPath,
			"format":         outRec.Format,
			"formats":        outRec.Formats,
			"source_doc_ids": outRec.SourceDocIDs,
			"created_at":     outRec.CreatedAt,
			"silent":         true,
		})
		s.emit("report_group.updated", g)
		s.emit("calendar.reminder", map[string]any{
			"id":            noticeEv.ID.String(),
			"title":         noticeTitle,
			"message":       noticeMsg,
			"output_id":     outRec.ID.String(),
			"output_path":   outRec.RelPath,
			"output_format": outRec.Format,
			"formats":       outRec.Formats,
		})
	}
	if s.notify != nil {
		s.notify(noticeTitle, noticeMsg)
	}
}

func (s *Service) collectGroupDocs(ctx context.Context, g store.ReportGroup, periodKey string) ([]eino.LoadedSlotDoc, error) {
	docs := make([]eino.LoadedSlotDoc, 0)
	seenID := map[uuid.UUID]bool{}
	seenPath := map[string]bool{}

	appendVaultDoc := func(slotKey string, docID uuid.UUID) {
		if seenID[docID] {
			return
		}
		doc, txt, err := s.vault.ReadDocumentText(ctx, docID)
		if err != nil || doc == nil {
			return
		}
		seenID[docID] = true
		seenPath[doc.RelPath] = true
		docs = append(docs, eino.LoadedSlotDoc{
			SlotKey: slotKey,
			DocID:   doc.ID,
			Title:   doc.Title,
			RelPath: doc.RelPath,
			Content: txt,
		})
	}

	// 1. Bound collection task (tagged items + all files in its vault_dir)
	if g.CollectionTaskID != nil {
		if ct, _ := s.store.GetCollectionTask(ctx, *g.CollectionTaskID); ct != nil {
			if items, err := s.store.ListCollectionItems(ctx, ct.ID, periodKey); err == nil {
				for _, it := range items {
					appendVaultDoc(it.Tag, it.DocID)
				}
			}
			if allDocs, err := s.store.ListDocuments(ctx, "", ""); err == nil {
				for _, d := range allDocs {
					if docInVaultDir(d.RelPath, ct.VaultDir) {
						appendVaultDoc(ct.Name, d.ID)
					}
				}
			}
		}
	}

	// 2. Source folder (workspace-relative vault dir OR absolute local dir)
	if folder := strings.TrimSpace(g.SourceFolder); folder != "" {
		if norm, err := vault.NormalizeVaultDir(folder); err == nil {
			if len(g.SourceDocIDs) == 0 {
				if allDocs, err := s.store.ListDocuments(ctx, "", ""); err == nil {
					for _, d := range allDocs {
						if docInVaultDir(d.RelPath, norm) {
							appendVaultDoc("folder", d.ID)
						}
					}
				}
			}
		} else {
			absDir := folder
			if !filepath.IsAbs(absDir) {
				absDir = filepath.Join(s.workspaceDir, filepath.FromSlash(folder))
			}
			_ = filepath.WalkDir(absDir, func(p string, d fs.DirEntry, err error) error {
				if err != nil || d.IsDir() {
					return nil
				}
				if strings.HasPrefix(d.Name(), ".") || strings.HasPrefix(d.Name(), "~$") {
					return nil
				}
				if seenPath[p] {
					return nil
				}
				txt, _, exErr := vault.ExtractText(p)
				if exErr != nil || strings.TrimSpace(txt) == "" {
					return nil
				}
				seenPath[p] = true
				docs = append(docs, eino.LoadedSlotDoc{
					SlotKey: "folder",
					Title:   strings.TrimSuffix(d.Name(), filepath.Ext(d.Name())),
					RelPath: p,
					Content: txt,
				})
				return nil
			})
		}
	}

	// 3. Explicitly picked documents
	for _, docID := range g.SourceDocIDs {
		appendVaultDoc("selected", docID)
	}

	return docs, nil
}

// --- Helpers (Pure & Testable) ---

func CurrentPeriodKey(t store.CollectionTask, now time.Time) string {
	switch t.CycleType {
	case "yearly":
		return now.Format("2006")
	case "custom":
		if t.StartDate != "" || t.EndDate != "" {
			return strings.TrimSpace(t.StartDate) + "~" + strings.TrimSpace(t.EndDate)
		}
		return now.Format("2006-01")
	default:
		return now.Format("2006-01")
	}
}

func EffectiveRequiredTags(t store.CollectionTask, now time.Time) []string {
	if t.RequirementMode == "year_months" {
		yr := now.Year()
		out := make([]string, 12)
		for m := 1; m <= 12; m++ {
			out[m-1] = fmt.Sprintf("%04d-%02d", yr, m)
		}
		return out
	}
	if t.RequiredTags == nil {
		return []string{}
	}
	out := make([]string, len(t.RequiredTags))
	copy(out, t.RequiredTags)
	return out
}

var monthTagRe = regexp.MustCompile(`^(\d{4})-(\d{2})$`)

// MatchTagForDoc matches a document against required collection tags by checking
// document tags first, then title / rel_path (with YYYY-MM month aliases like "12月").
func MatchTagForDoc(requiredTags []string, doc *store.Document, defaultYear int) string {
	if doc == nil || len(requiredTags) == 0 {
		return ""
	}
	for _, docTag := range doc.Tags {
		for _, want := range requiredTags {
			if strings.EqualFold(strings.TrimSpace(docTag), strings.TrimSpace(want)) {
				return want
			}
		}
	}
	haystack := strings.ToLower(doc.Title + " " + doc.RelPath)
	for _, want := range requiredTags {
		w := strings.TrimSpace(want)
		if w == "" {
			continue
		}
		if strings.Contains(haystack, strings.ToLower(w)) {
			return w
		}
		if m := monthTagRe.FindStringSubmatch(w); len(m) == 3 {
			monthNum, _ := strconv.Atoi(m[2])
			yrStr := m[1]
			aliases := []string{
				fmt.Sprintf("%s年%d月", yrStr, monthNum),
				fmt.Sprintf("%s年%02d月", yrStr, monthNum),
				fmt.Sprintf("%s%02d", yrStr, monthNum),
			}
			if yrStr == strconv.Itoa(defaultYear) {
				aliases = append(aliases,
					fmt.Sprintf("%d月", monthNum),
					fmt.Sprintf("%02d月", monthNum),
				)
			}
			for _, a := range aliases {
				if strings.Contains(haystack, strings.ToLower(a)) {
					return w
				}
			}
		}
	}
	return ""
}

func docInVaultDir(relPath, vaultDir string) bool {
	rel := strings.Trim(filepath.ToSlash(relPath), "/")
	dir := strings.Trim(filepath.ToSlash(vaultDir), "/")
	if dir == "" {
		return false
	}
	return strings.HasPrefix(rel, dir+"/")
}

func collectionWindowInfo(t store.CollectionTask, now time.Time) (string, string) {
	switch t.CycleType {
	case "monthly":
		y, m, _ := now.Date()
		lastDay := time.Date(y, m+1, 0, 0, 0, 0, 0, now.Location()).Day()
		sd := t.WindowStartDay
		if sd < 1 {
			sd = 1
		}
		if sd > lastDay {
			sd = lastDay
		}
		ed := t.WindowEndDay
		if ed < sd {
			ed = sd
		}
		if ed > lastDay {
			ed = lastDay
		}
		return fmt.Sprintf("每月 %d日 ~ %d日", sd, ed), time.Date(y, m, ed, 0, 0, 0, 0, now.Location()).Format("2006-01-02")
	case "yearly":
		y := now.Year()
		return fmt.Sprintf("%d 全年", y), fmt.Sprintf("%d-12-31", y)
	case "custom":
		if t.StartDate != "" && t.EndDate != "" {
			return fmt.Sprintf("%s ~ %s", t.StartDate, t.EndDate), t.EndDate
		}
		return "自定义周期", t.EndDate
	default:
		return "持续收集", ""
	}
}

func describeRecurrence(r store.RecurrenceRule, cronExpr string) string {
	tm := r.Time
	if tm == "" {
		tm = "09:00"
	}
	switch r.Type {
	case "daily":
		return "每日 " + tm
	case "weekly":
		return "每周 " + tm
	case "monthly":
		return fmt.Sprintf("每月%d日 %s", r.DayOfMonth, tm)
	default:
		if cronExpr != "" {
			return "Cron " + cronExpr
		}
		return "周期触发"
	}
}
