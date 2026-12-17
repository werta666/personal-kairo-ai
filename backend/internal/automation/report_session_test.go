package automation

import (
	"context"
	"testing"
	"time"
)

func TestLooksLikeQuestionAndExtractOptions(t *testing.T) {
	reply := `检测到 12 家养护单位的表格包含两种版式，请问您希望采用哪种合并方案？
- **方案 A：按源表格式直接合并**（保留原始列结构）
- **方案 B：按区统一格式整理**（14 列规范校验）

请确认选择方案 A 还是方案 B？`

	if !looksLikeQuestion(reply) {
		t.Fatalf("expected looksLikeQuestion to be true")
	}
	opts := extractQuestionOptions(reply)
	if len(opts) != 2 {
		t.Fatalf("expected 2 extracted options, got %v", opts)
	}

	nonQuestion := "# 12月养护计划汇总\n\n已完成 12 家单位数据的清洗与汇总，生成产物见附件。"
	if looksLikeQuestion(nonQuestion) {
		t.Fatalf("expected looksLikeQuestion to be false for completed report")
	}
}

func TestReplyInteractionToolAskUnblocksChannel(t *testing.T) {
	svc := &Service{
		liveSessions: make(map[string]*LiveSessionState),
		interactions: make(map[string]*PendingInteraction),
	}
	inter := &PendingInteraction{
		ID:        "inter-1",
		SessionID: "sess-1",
		GroupID:   "grp-1",
		GroupName: "每月台账",
		Kind:      "tool_ask",
		Title:     "选择方案",
		Question:  "选 A 还是 B？",
		Options:   []string{"方案 A", "方案 B"},
		answerCh:  make(chan string, 1),
	}
	svc.liveSessions["sess-1"] = &LiveSessionState{
		SessionID:   "sess-1",
		Streaming:   true,
		Status:      "thinking",
		ActiveTools: []LiveToolStep{},
	}
	svc.registerInteraction(inter)

	if list := svc.ListPendingInteractions(); len(list) != 1 {
		t.Fatalf("expected 1 pending interaction, got %d", len(list))
	}

	if err := svc.ReplyInteraction(context.Background(), "inter-1", "方案 B"); err != nil {
		t.Fatalf("ReplyInteraction error: %v", err)
	}

	select {
	case got := <-inter.answerCh:
		if got != "方案 B" {
			t.Fatalf("got answer %q, want 方案 B", got)
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for answerCh")
	}

	if list := svc.ListPendingInteractions(); len(list) != 0 {
		t.Fatalf("expected 0 pending interactions after reply, got %d", len(list))
	}
}
