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

// Scheduler manages one-shot reminders and recurring cron tasks backed by PostgreSQL.
type Scheduler struct {
	store  *store.Store
	cron   *cron.Cron
	onFire FireCallback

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

// Reload rebuilds cron schedules from active calendar_events in PostgreSQL.
func (s *Scheduler) Reload(ctx context.Context) error {
	events, err := s.store.ListCalendarEvents(ctx, "active")
	if err != nil {
		return err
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
			runCtx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancel()
			_ = s.store.UpdateCalendarEventStatus(runCtx, evCopy.ID, "active", &now)
			if s.onFire != nil {
				s.onFire(runCtx, evCopy)
			}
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
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-s.stopCh:
			return
		case <-ticker.C:
			s.checkDueReminders()
		}
	}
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
