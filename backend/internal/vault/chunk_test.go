package vault

import (
	"strings"
	"testing"
)

func TestChunkDocumentKeepsHeadingPaths(t *testing.T) {
	text := `# 经营复盘

## 核心指标

营收增速与毛利率是核心关注点。

## 行动计划

下周重点推进华南区域续约。

## 风险

供应链存在交付延期风险。`
	chunks := ChunkDocument(text, 800, 120)
	if len(chunks) < 3 {
		t.Fatalf("expected heading-aware chunks, got %d: %+v", len(chunks), chunks)
	}
	var sawMetrics, sawAction bool
	for _, c := range chunks {
		if strings.Contains(c.Content, "营收增速") {
			sawMetrics = true
			if !strings.Contains(c.Heading, "经营复盘") || !strings.Contains(c.Heading, "核心指标") {
				t.Fatalf("expected heading path 经营复盘 > 核心指标, got %q", c.Heading)
			}
		}
		if strings.Contains(c.Content, "华南区域续约") {
			sawAction = true
			if !strings.Contains(c.Heading, "行动计划") {
				t.Fatalf("expected heading path containing 行动计划, got %q", c.Heading)
			}
			if strings.Contains(c.Content, "营收增速") {
				t.Fatalf("different sections should not be merged: %q", c.Content)
			}
		}
	}
	if !sawMetrics || !sawAction {
		t.Fatalf("expected both sections, got %+v", chunks)
	}
}

func TestChunkDocumentSplitsLargeTableWithHeader(t *testing.T) {
	var b strings.Builder
	b.WriteString("# 销售明细\n\n")
	b.WriteString("| 部门 | 月份 | 营收 |\n| --- | --- | --- |\n")
	for i := 0; i < 80; i++ {
		b.WriteString("| 华东销售事业部 | 2026-01 | 128000 |\n")
	}
	chunks := ChunkDocument(b.String(), 300, 60)
	if len(chunks) < 2 {
		t.Fatalf("expected table to split into multiple chunks, got %d", len(chunks))
	}
	for i, c := range chunks {
		if !strings.Contains(c.Content, "| 部门 | 月份 | 营收 |") {
			t.Fatalf("chunk %d lost table header: %q", i, c.Content)
		}
		if utf8Len(c.Content) > 300 {
			t.Fatalf("chunk %d exceeds max size: %d", i, utf8Len(c.Content))
		}
	}
}

func TestChunkDocumentSplitsLongParagraph(t *testing.T) {
	long := strings.Repeat("这是一段很长的连续文本用于测试滑窗切分。", 60)
	chunks := ChunkDocument(long, 200, 40)
	if len(chunks) < 3 {
		t.Fatalf("expected long paragraph split into >=3 chunks, got %d", len(chunks))
	}
	for _, c := range chunks {
		if utf8Len(c.Content) > 200 {
			t.Fatalf("chunk exceeds max runes: %d", utf8Len(c.Content))
		}
	}
}

func utf8Len(s string) int {
	return len([]rune(s))
}
