package automation

import (
	"reflect"
	"testing"
	"time"

	"kairo/backend/internal/store"
)

func TestEffectiveRequiredTagsAndPeriodKey(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 0, 0, 0, time.Local)

	monthlyTask := store.CollectionTask{
		CycleType:       "monthly",
		RequirementMode: "fixed_tags",
		RequiredTags:    []string{"华东养护公司", "城南养护公司"},
	}
	if got := CurrentPeriodKey(monthlyTask, now); got != "2026-12" {
		t.Fatalf("CurrentPeriodKey monthly got %q, want 2026-12", got)
	}
	if got := EffectiveRequiredTags(monthlyTask, now); !reflect.DeepEqual(got, []string{"华东养护公司", "城南养护公司"}) {
		t.Fatalf("EffectiveRequiredTags fixed got %v", got)
	}

	yearlyTask := store.CollectionTask{
		CycleType:       "yearly",
		RequirementMode: "year_months",
	}
	if got := CurrentPeriodKey(yearlyTask, now); got != "2026" {
		t.Fatalf("CurrentPeriodKey yearly got %q, want 2026", got)
	}
	months := EffectiveRequiredTags(yearlyTask, now)
	if len(months) != 12 || months[0] != "2026-01" || months[11] != "2026-12" {
		t.Fatalf("EffectiveRequiredTags year_months got %v", months)
	}
}

func TestMatchTagForDoc(t *testing.T) {
	unitTags := []string{"第一养护公司", "第二养护公司"}
	doc1 := &store.Document{
		Title:   "12月台账-第二养护公司",
		RelPath: "library/12月养护台账/12月台账-第二养护公司.xlsx",
	}
	if got := MatchTagForDoc(unitTags, doc1, 2026); got != "第二养护公司" {
		t.Fatalf("MatchTagForDoc unit got %q, want 第二养护公司", got)
	}

	monthTags := []string{"2026-01", "2026-11", "2026-12"}
	doc2 := &store.Document{
		Title:   "12月运营汇总表",
		RelPath: "library/月报/12月运营汇总表.xlsx",
	}
	if got := MatchTagForDoc(monthTags, doc2, 2026); got != "2026-12" {
		t.Fatalf("MatchTagForDoc month alias got %q, want 2026-12", got)
	}

	doc3 := &store.Document{
		Title:   "未命名表格",
		RelPath: "library/未命名表格.xlsx",
		Tags:    []string{"第一养护公司"},
	}
	if got := MatchTagForDoc(unitTags, doc3, 2026); got != "第一养护公司" {
		t.Fatalf("MatchTagForDoc doc tag got %q, want 第一养护公司", got)
	}
}
