package study

import (
	"math"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"

	"kairo/backend/internal/store"
)

type NodeProgress struct {
	NodeKey        string `json:"node_key"`
	Title          string `json:"title"`
	Summary        string `json:"summary"`
	Importance     int    `json:"importance"`
	QuestionCount  int    `json:"question_count"`
	AnsweredCount  int    `json:"answered_count"`
	CorrectCount   int    `json:"correct_count"`
	WrongCount     int    `json:"wrong_count"`
	BlindspotCount int    `json:"blindspot_count"`
	ProbesPassed   int    `json:"probes_passed"`
	DueCards       int    `json:"due_cards"`
	MasteredCards  int    `json:"mastered_cards"`
	MasteryPct     int    `json:"mastery_pct"`
	Status         string `json:"status"` // unstarted | weak | learning | mastered
}

type BloomStat struct {
	Level   int `json:"level"`
	Total   int `json:"total"`
	Correct int `json:"correct"`
}

type InterleavedItem struct {
	Kind       string    `json:"kind"` // question | card
	ID         uuid.UUID `json:"id"`
	NodeKey    string    `json:"node_key"`
	Reason     string    `json:"reason"`
	Prompt     string    `json:"prompt"`
	BloomLevel int       `json:"bloom_level,omitempty"`
}

type ProgressReport struct {
	TopicID            uuid.UUID         `json:"topic_id"`
	TotalQuestions     int               `json:"total_questions"`
	Answered           int               `json:"answered"`
	Correct            int               `json:"correct"`
	Wrong              int               `json:"wrong"`
	AccuracyPct        int               `json:"accuracy_pct"`
	HighRiskBlindspots int               `json:"high_risk_blindspots"`
	ProbesTotal        int               `json:"probes_total"`
	ProbesPassed       int               `json:"probes_passed"`
	TotalCards         int               `json:"total_cards"`
	DueCards           int               `json:"due_cards"`
	MasteredCards      int               `json:"mastered_cards"`
	OverallMasteryPct  int               `json:"overall_mastery_pct"`
	Nodes              []NodeProgress    `json:"nodes"`
	BloomStats         []BloomStat       `json:"bloom_stats"`
	InterleavedQueue   []InterleavedItem `json:"interleaved_queue"`
}

// ApplySM2 schedules the next review interval for a flashcard given rating 1..4
// (1=忘了, 2=困难, 3=记住了, 4=轻松).
// shortcut: SM-2 fixed ease formula; upgrade to FSRS when review history exceeds ~1000 cards.
func ApplySM2(card store.StudyCard, rating int, now time.Time) store.StudyCard {
	if rating < 1 {
		rating = 1
	} else if rating > 4 {
		rating = 4
	}
	ef := card.EaseFactor
	if ef < 1.3 {
		ef = 2.5
	}
	switch rating {
	case 1: // 忘了 / Again: reset streak, re-queue in 10 minutes
		card.Repetitions = 0
		card.Lapses++
		card.IntervalDays = 0
		ef = math.Max(1.3, ef-0.20)
		card.DueAt = now.Add(10 * time.Minute)
	case 2: // 困难 / Hard
		if card.Repetitions == 0 {
			card.IntervalDays = 1
		} else {
			card.IntervalDays = maxInt(1, int(math.Round(float64(card.IntervalDays)*1.2)))
		}
		card.Repetitions++
		ef = math.Max(1.3, ef-0.15)
		card.DueAt = now.AddDate(0, 0, card.IntervalDays)
	case 3: // 记住了 / Good
		switch card.Repetitions {
		case 0:
			card.IntervalDays = 1
		case 1:
			card.IntervalDays = 6
		default:
			card.IntervalDays = maxInt(1, int(math.Round(float64(card.IntervalDays)*ef)))
		}
		card.Repetitions++
		card.DueAt = now.AddDate(0, 0, card.IntervalDays)
	case 4: // 轻松 / Easy
		if card.Repetitions == 0 {
			card.IntervalDays = 4
		} else {
			card.IntervalDays = maxInt(2, int(math.Round(float64(card.IntervalDays)*ef*1.3)))
		}
		card.Repetitions++
		ef = math.Min(3.0, ef+0.15)
		card.DueAt = now.AddDate(0, 0, card.IntervalDays)
	}
	card.EaseFactor = math.Round(ef*100) / 100
	t := now.UTC()
	card.DueAt = card.DueAt.UTC()
	card.LastReviewedAt = &t
	return card
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// GradeObjective deterministically grades single/multi/judge/blank questions locally.
func GradeObjective(q store.StudyQuestion, userAnswer string) (correct bool, score int) {
	ua := strings.TrimSpace(userAnswer)
	ans := strings.TrimSpace(q.Answer)
	if ua == "" || ans == "" {
		return false, 0
	}
	switch q.QType {
	case "single":
		l1 := firstOptionLetter(ua)
		l2 := firstOptionLetter(ans)
		if l1 != "" && l2 != "" {
			ok := l1 == l2
			return ok, boolScore(ok)
		}
		ok := strings.EqualFold(ua, ans)
		return ok, boolScore(ok)
	case "multi":
		s1 := extractOptionLetters(ua)
		s2 := extractOptionLetters(ans)
		ok := s1 != "" && s1 == s2
		return ok, boolScore(ok)
	case "judge":
		j1 := normalizeJudge(ua)
		j2 := normalizeJudge(ans)
		ok := j1 != "" && j1 == j2
		return ok, boolScore(ok)
	case "blank":
		normUser := normalizeBlank(ua)
		for _, alt := range strings.FieldsFunc(ans, func(r rune) bool { return r == '|' || r == '/' || r == '｜' }) {
			if normUser != "" && normUser == normalizeBlank(alt) {
				return true, 100
			}
		}
		return false, 0
	default:
		ok := strings.EqualFold(ua, ans)
		return ok, boolScore(ok)
	}
}

func boolScore(ok bool) int {
	if ok {
		return 100
	}
	return 0
}

func firstOptionLetter(s string) string {
	for _, r := range strings.ToUpper(strings.TrimSpace(s)) {
		if r >= 'A' && r <= 'F' {
			return string(r)
		}
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return ""
		}
	}
	return ""
}

func extractOptionLetters(s string) string {
	seen := map[rune]bool{}
	for _, r := range strings.ToUpper(s) {
		if r >= 'A' && r <= 'F' {
			seen[r] = true
		}
	}
	if len(seen) == 0 {
		return ""
	}
	letters := make([]string, 0, len(seen))
	for r := range seen {
		letters = append(letters, string(r))
	}
	sort.Strings(letters)
	return strings.Join(letters, "")
}

func normalizeJudge(s string) string {
	v := strings.ToLower(strings.TrimSpace(s))
	switch v {
	case "对", "正确", "是", "true", "t", "1", "yes", "y", "√", "✔":
		return "true"
	case "错", "错误", "否", "false", "f", "0", "no", "n", "×", "✘":
		return "false"
	}
	if strings.Contains(v, "正确") || strings.HasPrefix(v, "对") {
		return "true"
	}
	if strings.Contains(v, "错误") || strings.HasPrefix(v, "错") {
		return "false"
	}
	return ""
}

func normalizeBlank(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	return strings.Join(strings.Fields(s), " ")
}

// ExtractJSON strips markdown fences and returns the outermost JSON array or object slice.
func ExtractJSON(raw string, array bool) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	s = strings.TrimPrefix(s, "```json")
	s = strings.TrimPrefix(s, "```JSON")
	s = strings.TrimPrefix(s, "```")
	s = strings.TrimSuffix(s, "```")
	s = strings.TrimSpace(s)
	openCh, closeCh := "{", "}"
	if array {
		openCh, closeCh = "[", "]"
	}
	start := strings.Index(s, openCh)
	end := strings.LastIndex(s, closeCh)
	if start < 0 || end <= start {
		return ""
	}
	return s[start : end+1]
}

// ComputeProgress aggregates mastery per knowledge node, Bloom levels, blindspots, and an interleaved queue.
func ComputeProgress(
	topic *store.StudyTopic,
	questions []store.StudyQuestion,
	probes []store.StudyProbe,
	cards []store.StudyCard,
	now time.Time,
) ProgressReport {
	rep := ProgressReport{
		TopicID:          topic.ID,
		Nodes:            []NodeProgress{},
		BloomStats:       []BloomStat{{Level: 1}, {Level: 2}, {Level: 3}, {Level: 4}},
		InterleavedQueue: []InterleavedItem{},
	}

	nodeMap := map[string]*NodeProgress{}
	nodeOrder := []string{}
	ensureNode := func(key, title, summary string, imp int) *NodeProgress {
		k := strings.TrimSpace(key)
		if k == "" {
			k = "_general"
		}
		if np, ok := nodeMap[k]; ok {
			return np
		}
		if title == "" {
			if k == "_general" {
				title = "综合考点"
			} else {
				title = k
			}
		}
		if imp <= 0 {
			imp = 3
		}
		np := &NodeProgress{NodeKey: k, Title: title, Summary: summary, Importance: imp, Status: "unstarted"}
		nodeMap[k] = np
		nodeOrder = append(nodeOrder, k)
		return np
	}
	for _, n := range topic.KnowledgeTree {
		ensureNode(n.Key, n.Title, n.Summary, n.Importance)
	}

	var blindspots []store.StudyQuestion
	var wrongByNode = map[string][]store.StudyQuestion{}

	for _, q := range questions {
		rep.TotalQuestions++
		np := ensureNode(q.NodeKey, "", "", 3)
		np.QuestionCount++

		lvl := q.BloomLevel
		if lvl < 1 || lvl > 4 {
			lvl = 2
		}
		if q.Status == "correct" || q.Status == "wrong" {
			rep.Answered++
			np.AnsweredCount++
			rep.BloomStats[lvl-1].Total++
		}
		if q.Status == "correct" {
			rep.Correct++
			np.CorrectCount++
			rep.BloomStats[lvl-1].Correct++
		} else if q.Status == "wrong" {
			rep.Wrong++
			np.WrongCount++
			if q.Confidence == 3 {
				rep.HighRiskBlindspots++
				np.BlindspotCount++
				blindspots = append(blindspots, q)
			} else {
				wrongByNode[np.NodeKey] = append(wrongByNode[np.NodeKey], q)
			}
		}
	}

	for _, p := range probes {
		rep.ProbesTotal++
		if p.Passed {
			rep.ProbesPassed++
			np := ensureNode(p.NodeKey, "", "", 3)
			np.ProbesPassed++
		}
	}

	var dueCards []store.StudyCard
	for _, c := range cards {
		rep.TotalCards++
		np := ensureNode(c.NodeKey, "", "", 3)
		if !c.DueAt.After(now) {
			rep.DueCards++
			np.DueCards++
			dueCards = append(dueCards, c)
		}
		if c.Repetitions >= 3 && c.IntervalDays >= 6 {
			rep.MasteredCards++
			np.MasteredCards++
		}
	}

	if rep.Answered > 0 {
		rep.AccuracyPct = int(math.Round(float64(rep.Correct) * 100.0 / float64(rep.Answered)))
	}

	masterySum := 0
	masteryCount := 0
	for _, k := range nodeOrder {
		np := nodeMap[k]
		if np.AnsweredCount == 0 && np.ProbesPassed == 0 && np.MasteredCards == 0 {
			np.Status = "unstarted"
			np.MasteryPct = 0
		} else {
			acc := 0.0
			if np.AnsweredCount > 0 {
				acc = float64(np.CorrectCount) * 100.0 / float64(np.AnsweredCount)
			}
			bonus := math.Min(25.0, float64(np.ProbesPassed)*15.0+float64(np.MasteredCards)*5.0)
			penalty := float64(np.BlindspotCount) * 12.0
			m := int(math.Round(math.Max(0, math.Min(100, acc*0.85+bonus-penalty))))
			np.MasteryPct = m
			switch {
			case m >= 80 && np.BlindspotCount == 0:
				np.Status = "mastered"
			case m < 55 || np.BlindspotCount > 0:
				np.Status = "weak"
			default:
				np.Status = "learning"
			}
			masterySum += m
			masteryCount++
		}
		rep.Nodes = append(rep.Nodes, *np)
	}
	if masteryCount > 0 {
		rep.OverallMasteryPct = int(math.Round(float64(masterySum) / float64(masteryCount)))
	}

	// Build Interleaved Queue (max 8 items): high-risk blindspots first, then round-robin wrong nodes + due cards.
	for _, q := range blindspots {
		if len(rep.InterleavedQueue) >= 8 {
			break
		}
		rep.InterleavedQueue = append(rep.InterleavedQueue, InterleavedItem{
			Kind: "question", ID: q.ID, NodeKey: q.NodeKey,
			Reason: "高危盲区（确定却答错）", Prompt: q.Prompt, BloomLevel: q.BloomLevel,
		})
	}
	for len(rep.InterleavedQueue) < 8 {
		added := false
		for _, k := range nodeOrder {
			if len(wrongByNode[k]) > 0 {
				q := wrongByNode[k][0]
				wrongByNode[k] = wrongByNode[k][1:]
				rep.InterleavedQueue = append(rep.InterleavedQueue, InterleavedItem{
					Kind: "question", ID: q.ID, NodeKey: q.NodeKey,
					Reason: "错题交错巩固", Prompt: q.Prompt, BloomLevel: q.BloomLevel,
				})
				added = true
				if len(rep.InterleavedQueue) >= 8 {
					break
				}
			}
		}
		if len(dueCards) > 0 && len(rep.InterleavedQueue) < 8 {
			c := dueCards[0]
			dueCards = dueCards[1:]
			rep.InterleavedQueue = append(rep.InterleavedQueue, InterleavedItem{
				Kind: "card", ID: c.ID, NodeKey: c.NodeKey,
				Reason: "到期记忆卡片", Prompt: c.Front,
			})
			added = true
		}
		if !added {
			break
		}
	}
	return rep
}
