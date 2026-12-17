package store

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestNormalizeSkillSlicesAvoidsNullJSON(t *testing.T) {
	sk := Skill{
		ID:   "md-only-skill",
		Name: "md-only-skill",
	}
	normalizeSkillSlices(&sk)

	raw, err := json.Marshal(sk)
	if err != nil {
		t.Fatalf("marshal error: %v", err)
	}
	s := string(raw)
	if strings.Contains(s, `"slots":null`) {
		t.Fatalf("expected non-null slots array, got %s", s)
	}
	if strings.Contains(s, `"steps":null`) {
		t.Fatalf("expected non-null workflow steps array, got %s", s)
	}
	if strings.Contains(s, `"formats":null`) {
		t.Fatalf("expected non-null output formats array, got %s", s)
	}
}
