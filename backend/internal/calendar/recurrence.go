package calendar

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/robfig/cron/v3"

	"kairo/backend/internal/store"
)

// BuildCronExpr converts a RecurrenceRule into a 5-field standard cron expression.
// For "custom" or "none", it returns fallback if valid/non-empty.
func BuildCronExpr(rule store.RecurrenceRule, fallback string) string {
	hour, minute := parseHHMM(rule.Time)
	switch strings.ToLower(strings.TrimSpace(rule.Type)) {
	case "daily":
		return fmt.Sprintf("%d %d * * *", minute, hour)
	case "weekly":
		days := normalizeWeekdays(rule.Weekdays)
		if len(days) == 0 {
			days = []int{1} // default Monday
		}
		parts := make([]string, len(days))
		for i, d := range days {
			parts[i] = strconv.Itoa(d)
		}
		return fmt.Sprintf("%d %d * * %s", minute, hour, strings.Join(parts, ","))
	case "monthly":
		dom := rule.DayOfMonth
		if dom < 1 {
			dom = 1
		}
		if dom > 31 {
			dom = 31
		}
		return fmt.Sprintf("%d %d %d * *", minute, hour, dom)
	case "custom":
		return strings.TrimSpace(fallback)
	default:
		return strings.TrimSpace(fallback)
	}
}

// ValidateCron validates a 5-field standard cron expression.
func ValidateCron(expr string) error {
	expr = strings.TrimSpace(expr)
	if expr == "" {
		return nil
	}
	_, err := cron.ParseStandard(expr)
	return err
}

func parseHHMM(raw string) (int, int) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 9, 0
	}
	parts := strings.Split(raw, ":")
	if len(parts) != 2 {
		return 9, 0
	}
	h, err1 := strconv.Atoi(strings.TrimSpace(parts[0]))
	m, err2 := strconv.Atoi(strings.TrimSpace(parts[1]))
	if err1 != nil || err2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 9, 0
	}
	return h, m
}

func normalizeWeekdays(days []int) []int {
	seen := map[int]bool{}
	out := make([]int, 0, len(days))
	for _, d := range days {
		if d >= 0 && d <= 6 && !seen[d] {
			seen[d] = true
			out = append(out, d)
		}
	}
	sort.Ints(out)
	return out
}
