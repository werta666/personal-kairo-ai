package calendar

import (
	"testing"

	"kairo/backend/internal/store"
)

func TestBuildCronExpr(t *testing.T) {
	cases := []struct {
		name     string
		rule     store.RecurrenceRule
		fallback string
		want     string
	}{
		{
			name: "daily",
			rule: store.RecurrenceRule{Type: "daily", Time: "08:30"},
			want: "30 8 * * *",
		},
		{
			name: "weekly multi-day unsorted",
			rule: store.RecurrenceRule{Type: "weekly", Time: "17:05", Weekdays: []int{5, 1, 5}},
			want: "5 17 * * 1,5",
		},
		{
			name: "monthly day",
			rule: store.RecurrenceRule{Type: "monthly", Time: "09:00", DayOfMonth: 25},
			want: "0 9 25 * *",
		},
		{
			name:     "custom keeps fallback",
			rule:     store.RecurrenceRule{Type: "custom"},
			fallback: "0 18 * * 1-5",
			want:     "0 18 * * 1-5",
		},
		{
			name:     "none keeps fallback",
			rule:     store.RecurrenceRule{Type: "none"},
			fallback: "",
			want:     "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := BuildCronExpr(tc.rule, tc.fallback)
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
			if got != "" {
				if err := ValidateCron(got); err != nil {
					t.Fatalf("ValidateCron(%q) unexpected error: %v", got, err)
				}
			}
		})
	}
}
