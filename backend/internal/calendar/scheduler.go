package calendar

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/robfig/cron/v3"

	"kairo/backend/internal/store"
)

// FireCallback is invoked when a reminder or scheduled skill check triggers.
type FireCallback func(ctx context.Context, ev store.CalendarEvent)

// ExtraJob represents a cron-scheduled job registered outside calendar_events (e.g. scheduled_tasks, report_groups).
type ExtraJob struct {
	CronExpr string
	Run      func(ctx context.Context)
}

// Scheduler manages one-shot reminders and recurring cron tasks backed by PostgreSQL.
type Scheduler struct {
	store             *store.Store
	cron              *cron.Cron
	onFire            FireCallback
	extraJobsProvider func(ctx context.Context) ([]ExtraJob, error)
	periodicTick      func(ctx context.Context)

	mu     sync.Mutex
	stopCh chan struct{}
	wg     sync.WaitGroup
}

func NewScheduler(st *store.Store, onFire FireCallback) *Scheduler {
	return &Scheduler{
		store:  st,
		onFire: onFire,
		stopCh: make(chan struct{}),
	}
}

func (s *Scheduler) SetExtraJobsProvider(fn func(ctx context.Context) ([]ExtraJob, error)) {
	s.mu.Lock()
	s.extraJobsProvider = fn
	s.mu.Unlock()
}

func (s *Scheduler) SetPeriodicTick(fn func(ctx context.Context)) {
	s.mu.Lock()
	s.periodicTick = fn
	s.mu.Unlock()
}

func (s *Scheduler) Start(ctx context.Context) error {
	if err := s.Reload(ctx); err != nil {
		return err
	}
	s.wg.Add(1)
	go s.oneShotLoop()
	return nil
}

func (s *Scheduler) Stop() {
	close(s.stopCh)
	s.mu.Lock()
	if s.cron != nil {
		ctx := s.cron.Stop()
		<-ctx.Done()
	}
	s.mu.Unlock()
	s.wg.Wait()
}

// Reload rebuilds cron schedules from active calendar_events and extra automation jobs in PostgreSQL.
func (s *Scheduler) Reload(ctx context.Context) error {
	events, err := s.store.ListCalendarEvents(ctx, "active")
	if err != nil {
		return err
	}

	s.mu.Lock()
	provider := s.extraJobsProvider
	s.mu.Unlock()

	var extraJobs []ExtraJob
	if provider != nil {
		if jobs, err := provider(ctx); err == nil {
			extraJobs = jobs
		}
	}

	s.mu.Lock()
	if s.cron != nil {
		c := s.cron.Stop()
		<-c.Done()
	}
	c := cron.New()
	for _, ev := range events {
		if ev.CronExpr == "" {
			continue
		}
		evCopy := ev
		_, _ = c.AddFunc(ev.CronExpr, func() {
			now := time.Now().UTC()
			runCtx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
			defer cancel()
			_ = s.store.UpdateCalendarEventStatus(runCtx, evCopy.ID, "active", &now)
			if s.onFire != nil {
				s.onFire(runCtx, evCopy)
			}
		})
	}
	for _, job := range extraJobs {
		if job.CronExpr == "" || job.Run == nil {
			continue
		}
		jobCopy := job
		_, _ = c.AddFunc(jobCopy.CronExpr, func() {
			runCtx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
			defer cancel()
			jobCopy.Run(runCtx)
		})
	}
	c.Start()
	s.cron = c
	s.mu.Unlock()
	return nil
}

func (s *Scheduler) oneShotLoop() {
	defer s.wg.Done()
	// Check immediately on boot (handles missed due reminders gently) then every 20s.
	s.checkDueReminders()
	s.runPeriodicTick()
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	tickCount := 0
	for {
		select {
		case <-s.stopCh:
			return
		case <-ticker.C:
			s.checkDueReminders()
			tickCount++
			if tickCount%3 == 0 {
				s.runPeriodicTick()
			}
		}
	}
}

func (s *Scheduler) runPeriodicTick() {
	s.mu.Lock()
	fn := s.periodicTick
	s.mu.Unlock()
	if fn == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1*time.Minute)
	defer cancel()
	fn(ctx)
}

func (s *Scheduler) checkDueReminders() {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	events, err := s.store.ListCalendarEvents(ctx, "active")
	if err != nil {
		return
	}
	now := time.Now().UTC()
	for _, ev := range events {
		if ev.CronExpr != "" || ev.StartAt == nil {
			continue
		}
		if !ev.StartAt.After(now) && ev.LastRunAt == nil {
			_ = s.store.UpdateCalendarEventStatus(ctx, ev.ID, "active", &now)
			if s.onFire != nil {
				s.onFire(ctx, ev)
			}
		}
	}
}

func (s *Scheduler) CreateOrUpdate(ctx context.Context, ev *store.CalendarEvent) error {
	if ev.Recurrence.Type != "" && ev.Recurrence.Type != "none" {
		ev.CronExpr = BuildCronExpr(ev.Recurrence, ev.CronExpr)
	}
	if ev.CronExpr != "" {
		if err := ValidateCron(ev.CronExpr); err != nil {
			return err
		}
	}
	if err := s.store.UpsertCalendarEvent(ctx, ev); err != nil {
		return err
	}
	return s.Reload(ctx)
}

func (s *Scheduler) Complete(ctx context.Context, id uuid.UUID) error {
	now := time.Now().UTC()
	if err := s.store.UpdateCalendarEventStatus(ctx, id, "done", &now); err != nil {
		return err
	}
	return s.Reload(ctx)
}

func (s *Scheduler) Snooze(ctx context.Context, id uuid.UUID, d time.Duration) error {
	if d <= 0 {
		d = 15 * time.Minute
	}
	if err := s.store.SnoozeCalendarEvent(ctx, id, time.Now().UTC().Add(d)); err != nil {
		return err
	}
	return s.Reload(ctx)
}

func (s *Scheduler) Delete(ctx context.Context, id uuid.UUID) error {
	if err := s.store.DeleteCalendarEvent(ctx, id); err != nil {
		return err
	}
	return s.Reload(ctx)
}
