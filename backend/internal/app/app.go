package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/google/uuid"

	"kairo/backend/internal/api"
	"kairo/backend/internal/automation"
	"kairo/backend/internal/calendar"
	"kairo/backend/internal/collector"
	"kairo/backend/internal/config"
	"kairo/backend/internal/eino"
	"kairo/backend/internal/harness"
	"kairo/backend/internal/store"
	"kairo/backend/internal/study"
	"kairo/backend/internal/vault"
)

type SSEMessage struct {
	Event string `json:"event"`
	Data  any    `json:"data"`
}

// App owns the full Kairo backend lifecycle, independent of any desktop shell.
type App struct {
	Config     config.Config
	Store      *store.Store
	Vault      *vault.Service
	Calendar   *calendar.Scheduler
	Workflow   *eino.WorkflowEngine
	Collector  *collector.Service
	Automation *automation.Service
	Harness    *harness.Manager
	Agent      *eino.AgentService
	Study      *study.Service

	OnDesktopNotify func(title, body string)
	Addr            string

	httpServer *http.Server
	mu         sync.RWMutex
	subs       map[chan api.SSEEventItem]struct{}
}

func New(ctx context.Context, cfg config.Config, notify func(title, body string)) (*App, error) {
	if err := os.MkdirAll(cfg.WorkspaceDir, 0o755); err != nil {
		return nil, err
	}
	absWS, err := filepath.Abs(cfg.WorkspaceDir)
	if err == nil {
		cfg.WorkspaceDir = absWS
	}

	st, err := store.Open(ctx, cfg)
	if err != nil {
		return nil, err
	}

	a := &App{
		Config:          cfg,
		Store:           st,
		OnDesktopNotify: notify,
		subs:            make(map[chan api.SSEEventItem]struct{}),
	}

	SeedWorkspace(ctx, cfg.WorkspaceDir, st)

	a.Vault = vault.NewService(cfg.WorkspaceDir, st)
	a.Workflow = eino.NewWorkflowEngine(cfg, st, a.Vault, func(_ context.Context, out store.OutputRecord, _ store.WorkflowRun) {
		a.Broadcast("output.created", out)
		if a.OnDesktopNotify != nil {
			a.OnDesktopNotify("Kairo 报表已生成", out.Title)
		}
	})
	a.Collector = collector.NewService(cfg.WorkspaceDir, st, a.Workflow, a.Broadcast)
	a.Harness = harness.NewManager(cfg.WorkspaceDir, st, a.Broadcast)
	a.Calendar = calendar.NewScheduler(st, func(cctx context.Context, ev store.CalendarEvent) {
		if ev.TaskID != nil && a.Automation != nil {
			_, _ = a.Automation.RunScheduledTask(cctx, *ev.TaskID)
			return
		}
		if (ev.Kind == "skill_cron" || ev.Kind == "scheduled_task") && ev.SkillID != "" {
			run, err := a.Collector.TriggerSkill(cctx, ev.SkillID)
			msg := fmt.Sprintf("日程「%s」已触发技能执行", ev.Title)
			if err != nil {
				msg = fmt.Sprintf("日程「%s」执行技能失败：%v", ev.Title, err)
			} else if run != nil && run.Summary != "" {
				msg = run.Summary
			}
			a.Broadcast("calendar.reminder", map[string]any{
				"id":      ev.ID.String(),
				"title":   fmt.Sprintf("日程定时执行：%s", ev.Title),
				"message": msg,
			})
			if a.OnDesktopNotify != nil {
				a.OnDesktopNotify("日程定时执行", ev.Title)
			}
			return
		}
		a.Broadcast("calendar.reminder", ev)
		if a.OnDesktopNotify != nil {
			a.OnDesktopNotify("工作提醒", ev.Title)
		}
	})
	a.Automation = automation.NewService(cfg.WorkspaceDir, st, a.Vault, a.Collector, a.Workflow, a.Calendar, a.Broadcast, a.OnDesktopNotify)
	a.Study = study.NewService(cfg, st, a.Vault, a.Calendar)
	a.Calendar.SetExtraJobsProvider(a.Automation.BuildCronJobs)
	a.Calendar.SetPeriodicTick(a.Automation.PeriodicTick)

	a.Vault.RegisterOnArchived(func(cctx context.Context, doc *store.Document) {
		a.Broadcast("vault.updated", doc)
		a.Collector.OnDocumentArchived(cctx, doc)
		a.Automation.OnDocumentArchived(cctx, doc)
	})

	calBridge := &calendarBridge{sched: a.Calendar, st: st}
	a.Agent = eino.NewAgentService(cfg, st, a.Vault, a.Collector, calBridge, a.Harness, func(out store.OutputRecord) {
		a.Broadcast("output.created", out)
	})
	a.Automation.SetAgent(a.Agent)

	if err := a.Vault.Start(ctx); err != nil {
		_ = st.Close()
		return nil, err
	}
	if err := a.Collector.SyncFromDisk(ctx); err != nil {
		a.Vault.Stop()
		_ = st.Close()
		return nil, err
	}
	if err := a.Harness.SyncFromDisk(ctx); err != nil {
		a.Vault.Stop()
		_ = st.Close()
		return nil, err
	}
	if err := a.Calendar.Start(ctx); err != nil {
		a.Vault.Stop()
		_ = st.Close()
		return nil, err
	}

	return a, nil
}

// StartHTTP binds and serves the REST + SSE API on configured Host:Port (or next free local port).
func (a *App) StartHTTP() (string, error) {
	handler := api.NewRouter(api.Deps{
		Config:     a.Config,
		Store:      a.Store,
		Vault:      a.Vault,
		Calendar:   a.Calendar,
		Collector:  a.Collector,
		Automation: a.Automation,
		Workflow:   a.Workflow,
		Harness:    a.Harness,
		Agent:      a.Agent,
		Study:      a.Study,
		Subscribe:  a.Subscribe,
		Broadcast:  a.Broadcast,
	})

	addr := fmt.Sprintf("%s:%d", a.Config.Host, a.Config.Port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		ln, err = net.Listen("tcp", fmt.Sprintf("%s:0", a.Config.Host))
		if err != nil {
			return "", err
		}
	}
	a.Addr = "http://" + ln.Addr().String()
	a.httpServer = &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 15 * time.Second,
	}
	go func() {
		_ = a.httpServer.Serve(ln)
	}()
	return a.Addr, nil
}

func (a *App) Stop(ctx context.Context) error {
	if a.httpServer != nil {
		_ = a.httpServer.Shutdown(ctx)
	}
	if a.Calendar != nil {
		a.Calendar.Stop()
	}
	if a.Vault != nil {
		a.Vault.Stop()
	}
	if a.Store != nil {
		return a.Store.Close()
	}
	return nil
}

func isDroppableLiveChunk(eventType string, payload any) bool {
	if eventType != "session.live" {
		return false
	}
	m, ok := payload.(map[string]any)
	if !ok {
		return false
	}
	switch ev := m["event"].(type) {
	case eino.StreamEvent:
		return ev.Type == "delta" || ev.Type == "thinking"
	case *eino.StreamEvent:
		return ev != nil && (ev.Type == "delta" || ev.Type == "thinking")
	default:
		return false
	}
}

func (a *App) Broadcast(eventType string, payload any) {
	msg := api.SSEEventItem{Event: eventType, Data: payload}
	droppable := isDroppableLiveChunk(eventType, payload)
	a.mu.RLock()
	for ch := range a.subs {
		if droppable && len(ch) >= 448 {
			continue
		}
		select {
		case ch <- msg:
		default:
		}
	}
	a.mu.RUnlock()
}

func (a *App) Subscribe() (<-chan api.SSEEventItem, func()) {
	ch := make(chan api.SSEEventItem, 512)
	a.mu.Lock()
	a.subs[ch] = struct{}{}
	a.mu.Unlock()
	return ch, func() {
		a.mu.Lock()
		delete(a.subs, ch)
		close(ch)
		a.mu.Unlock()
	}
}

type calendarBridge struct {
	sched *calendar.Scheduler
	st    *store.Store
}

func (c *calendarBridge) ListEvents(ctx context.Context) ([]store.CalendarEvent, error) {
	return c.st.ListCalendarEvents(ctx, "")
}

func (c *calendarBridge) CreateEvent(ctx context.Context, ev *store.CalendarEvent) error {
	return c.sched.CreateOrUpdate(ctx, ev)
}

func (c *calendarBridge) CompleteEvent(ctx context.Context, id uuid.UUID) error {
	return c.sched.Complete(ctx, id)
}

func MarshalSSEData(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
