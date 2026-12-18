package study

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"kairo/backend/internal/store"
)

func TestApplySM2(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	card := store.StudyCard{EaseFactor: 2.5}

	// First Good -> 1 day
	c1 := ApplySM2(card, 3, now)
	if c1.Repetitions != 1 || c1.IntervalDays != 1 {
		t.Fatalf("expected rep=1 interval=1 on first Good, got %+v", c1)
	}
	// Second Good -> 6 days
	c2 := ApplySM2(c1, 3, now)
	if c2.Repetitions != 2 || c2.IntervalDays != 6 {
		t.Fatalf("expected rep=2 interval=6 on second Good, got %+v", c2)
	}
	// Third Easy -> > 6 days, EF rises
	c3 := ApplySM2(c2, 4, now)
	if c3.Repetitions != 3 || c3.IntervalDays <= 10 || c3.EaseFactor <= 2.5 {
		t.Fatalf("expected growth on Easy, got %+v", c3)
	}
	// Lapse (Again=1) -> resets reps, increments lapses, 10min re-queue
	c4 := ApplySM2(c3, 1, now)
	if c4.Repetitions != 0 || c4.Lapses != 1 || c4.IntervalDays != 0 {
		t.Fatalf("expected lapse reset on Again, got %+v", c4)
	}
	if !c4.DueAt.Equal(now.Add(10 * time.Minute)) {
		t.Fatalf("expected 10m re-queue due_at, got %v", c4.DueAt)
	}
	// EF floor >= 1.3 even after repeated lapses
	low := store.StudyCard{EaseFactor: 1.35}
	lowAfter := ApplySM2(low, 1, now)
	if lowAfter.EaseFactor < 1.3 {
		t.Fatalf("ease factor dipped below 1.3: %v", lowAfter.EaseFactor)
	}
}

func TestGradeObjective(t *testing.T) {
	cases := []struct {
		name string
		q    store.StudyQuestion
		ua   string
		want bool
	}{
		{"single letter", store.StudyQuestion{QType: "single", Answer: "B"}, "b. 选项二", true},
		{"single wrong", store.StudyQuestion{QType: "single", Answer: "A"}, "C", false},
		{"multi unordered", store.StudyQuestion{QType: "multi", Answer: "A,C"}, "c、a", true},
		{"multi partial wrong", store.StudyQuestion{QType: "multi", Answer: "ACD"}, "AC", false},
		{"judge zh", store.StudyQuestion{QType: "judge", Answer: "对"}, "正确", true},
		{"judge false", store.StudyQuestion{QType: "judge", Answer: "错"}, "对", false},
		{"blank synonyms", store.StudyQuestion{QType: "blank", Answer: "间隔重复 | Spaced Repetition"}, "spaced repetition", true},
	}
	for _, tc := range cases {
		ok, _ := GradeObjective(tc.q, tc.ua)
		if ok != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, ok, tc.want)
		}
	}
}

func TestExtractJSON(t *testing.T) {
	rawArr := "```json\n前置说明：\n[{\"key\":\"k1\"}]\n```"
	if got := ExtractJSON(rawArr, true); got != `[{"key":"k1"}]` {
		t.Fatalf("unexpected extracted array: %q", got)
	}
	rawObj := "结果：\n{\"is_correct\":true,\"score\":90}"
	if got := ExtractJSON(rawObj, false); got != `{"is_correct":true,"score":90}` {
		t.Fatalf("unexpected extracted object: %q", got)
	}
}

func TestComputeProgressMasteryAndBlindspot(t *testing.T) {
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	topic := &store.StudyTopic{
		ID: uuid.New(),
		KnowledgeTree: []store.StudyNode{
			{Key: "k1", Title: "节点一", Importance: 5},
			{Key: "k2", Title: "节点二", Importance: 4},
		},
	}
	q1 := store.StudyQuestion{ID: uuid.New(), NodeKey: "k1", BloomLevel: 2, Status: "wrong", Confidence: 3, Prompt: "盲区题"}
	q2 := store.StudyQuestion{ID: uuid.New(), NodeKey: "k2", BloomLevel: 3, Status: "correct", Confidence: 3, Prompt: "掌握题"}
	probes := []store.StudyProbe{{ID: uuid.New(), NodeKey: "k2", Passed: true}}
	cards := []store.StudyCard{
		{ID: uuid.New(), NodeKey: "k1", Front: "待复习卡", DueAt: now.Add(-time.Hour)},
		{ID: uuid.New(), NodeKey: "k2", Front: "已掌握卡", Repetitions: 3, IntervalDays: 10, DueAt: now.AddDate(0, 0, 10)},
	}

	rep := ComputeProgress(topic, []store.StudyQuestion{q1, q2}, probes, cards, now)
	if rep.HighRiskBlindspots != 1 || rep.AccuracyPct != 50 || rep.DueCards != 1 || rep.MasteredCards != 1 {
		t.Fatalf("unexpected progress report: %+v", rep)
	}
	if len(rep.InterleavedQueue) != 2 || rep.InterleavedQueue[0].ID != q1.ID {
		t.Fatalf("expected blindspot first in interleaved queue, got %+v", rep.InterleavedQueue)
	}
	if rep.Nodes[0].Status != "weak" || rep.Nodes[1].Status != "mastered" {
		t.Fatalf("unexpected node statuses: %+v", rep.Nodes)
	}
}
