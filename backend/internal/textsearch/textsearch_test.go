package textsearch

import "testing"

func TestTokenizeChineseBigrams(t *testing.T) {
	tokens := Tokenize("周报撰写规范 v2")
	// 中文 6 字 → 5 个二元词；英文数字 v2 保留为独立词。
	want := map[string]bool{"周报": true, "报撰": true, "撰写": true, "写规": true, "规范": true, "v2": true}
	if len(tokens) != len(want) {
		t.Fatalf("unexpected token count %d: %v", len(tokens), tokens)
	}
	for _, tok := range tokens {
		if !want[tok] {
			t.Fatalf("unexpected token %q in %v", tok, tokens)
		}
	}
}

func TestQueryTokensAndTsQuerySafe(t *testing.T) {
	tokens := QueryTokens(`帮我找 "周报" (规范) OR :*`)
	ts := TsQuery(tokens)
	if ts == "" {
		t.Fatal("expected non-empty tsquery")
	}
	for _, bad := range []string{`"`, "(", ")", ":", "*", "| |"} {
		if bad != "" && contains(ts, bad) {
			t.Fatalf("tsquery contains unsafe sequence %q: %s", bad, ts)
		}
	}
	// 去重后应包含 周报 与 规范
	var hasWeekly, hasSpec bool
	for _, tok := range tokens {
		if tok == "周报" {
			hasWeekly = true
		}
		if tok == "规范" {
			hasSpec = true
		}
	}
	if !hasWeekly || !hasSpec {
		t.Fatalf("expected 周报 and 规范 tokens, got %v", tokens)
	}
}

func TestCoverageAndJaccard(t *testing.T) {
	q := QueryTokens("周报撰写规范")
	matched, total := Coverage(q, "# 周报撰写规范\n每次周报需包含核心产出")
	if matched != total {
		t.Fatalf("expected full coverage %d/%d", matched, total)
	}
	if sim := JaccardText("用户喜欢简洁的界面设计", "用户喜欢简洁的界面风格"); sim < 0.4 {
		t.Fatalf("expected similar sentences to have decent jaccard, got %v", sim)
	}
	if sim := JaccardText("完全无关的一段话", "今天天气很好"); sim > 0.1 {
		t.Fatalf("expected unrelated sentences to have near-zero jaccard, got %v", sim)
	}
}

func TestSnippetCentersOnQuery(t *testing.T) {
	text := "前面一大堆无关内容一二三四五六七八九十甲乙丙丁戊己庚辛壬癸。关键结论：里程碑已经达成，后面继续描述其他事项。"
	snip := Snippet(text, "里程碑", 30)
	if !contains(snip, "里程碑") {
		t.Fatalf("expected snippet around query, got %q", snip)
	}
}

func contains(s, sub string) bool {
	if sub == "" {
		return false
	}
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}
