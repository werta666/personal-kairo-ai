package eino

import (
	"testing"
	"time"

	"github.com/cloudwego/eino/schema"
)

func TestParseMemoryExtractionTolerant(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want int
	}{
		{
			name: "plain json array",
			raw:  `[{"kind":"preference","title":"界面偏好","content":"用户喜欢简约界面","tags":["UI"],"importance":4}]`,
			want: 1,
		},
		{
			name: "fenced json with explanation",
			raw:  "好的，以下是提取结果：\n```json\n[{\"kind\":\"fact\",\"title\":\"项目\",\"content\":\"用户在做 Kairo 项目\",\"importance\":3}]\n```\n",
			want: 1,
		},
		{
			name: "empty array",
			raw:  `[]`,
			want: 0,
		},
		{
			name: "no json",
			raw:  `没有值得记忆的内容`,
			want: 0,
		},
	}
	for _, tc := range cases {
		got := parseMemoryExtraction(tc.raw)
		if len(got) != tc.want {
			t.Fatalf("%s: expected %d items, got %d (%+v)", tc.name, tc.want, len(got), got)
		}
	}
}

func TestShouldExtractMemory(t *testing.T) {
	if shouldExtractMemory("你好", "你好！有什么可以帮你的？") {
		t.Fatal("greetings should not trigger memory extraction")
	}
	if shouldExtractMemory("以后所有报表都用极简苹果风，不要用红色", "好的，后续我会统一使用极简苹果风排版并避免红色装饰。") == false {
		t.Fatal("meaningful preference turn should trigger memory extraction")
	}
}

func TestEstimateMessageAndSummaryExtraction(t *testing.T) {
	msgs := []*schema.Message{
		schema.SystemMessage("system prompt"),
		schema.UserMessage("较早内容"),
		schema.AssistantMessage("回答", nil),
		schema.UserMessage("【摘要】用户在推进 Kairo 项目"),
	}
	if got := extractLatestSummaryText(msgs); got != "【摘要】用户在推进 Kairo 项目" {
		t.Fatalf("unexpected summary text: %q", got)
	}
	big := schema.UserMessage("中文内容大约每个字一个 token")
	small := schema.UserMessage("a")
	if estimateMessageForContext(big) <= estimateMessageForContext(small) {
		t.Fatal("expected Chinese message to estimate more tokens than a single ascii char")
	}
}

func TestBuildStaticSystemInstructionPrefixStability(t *testing.T) {
	t1 := time.Date(2026, 12, 18, 9, 1, 0, 0, time.FixedZone("CST", 8*3600))
	t2 := time.Date(2026, 12, 18, 23, 59, 0, 0, time.FixedZone("CST", 8*3600))

	core := "\n\n【核心记忆（用户画像与长期偏好，跨轮稳定）】\n- [偏好] 回答简洁直接\n"
	s1 := buildStaticSystemInstruction("standard", "始终中文", core, "", t1)
	s2 := buildStaticSystemInstruction("standard", "始终中文", core, "", t2)
	if s1 != s2 {
		t.Fatalf("expected system instruction prefix to remain identical across minutes on same day:\n%s\nVS\n%s", s1, s2)
	}
}
