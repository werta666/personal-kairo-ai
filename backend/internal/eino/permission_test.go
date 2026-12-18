package eino

import (
	"context"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/cloudwego/eino/compose"
)

func TestTruncateHeadTailUTF8(t *testing.T) {
	head := "HEAD_START_开头中文内容\n"
	middle := strings.Repeat("中间冗余日志行 repeated log line 中文日志内容\n", 800)
	tail := "\nTAIL_FINAL_报错堆栈或统计结论_完成"
	full := head + middle + tail

	out, truncated := truncateHeadTailUTF8(full, 4096)
	if !truncated {
		t.Fatal("expected oversized string to be truncated")
	}
	if len(out) > 4096 {
		t.Fatalf("expected output <= 4096 bytes, got %d", len(out))
	}
	if !utf8.ValidString(out) {
		t.Fatal("truncated output is not valid UTF-8")
	}
	if !strings.Contains(out, "HEAD_START_开头中文内容") {
		t.Fatalf("missing head content in %q", out[:120])
	}
	if !strings.Contains(out, "TAIL_FINAL_报错堆栈或统计结论_完成") {
		t.Fatalf("missing tail content in %q", out[len(out)-120:])
	}
	if !strings.Contains(out, "头尾折叠") {
		t.Fatal("expected fold marker notice in truncated output")
	}
}

func TestPermissionMiddlewareHeadTail(t *testing.T) {
	mw := PermissionMiddleware(PermWorkspace)
	bigOut := "FIRST_LINE_关键开头\n" + strings.Repeat("X", MaxToolOutputBytes*2) + "\nLAST_LINE_结尾总结"
	endpoint := mw.Invokable(func(_ context.Context, _ *compose.ToolInput) (*compose.ToolOutput, error) {
		return &compose.ToolOutput{Result: bigOut}, nil
	})

	res, err := endpoint(context.Background(), &compose.ToolInput{Name: "grep", Arguments: "{}"})
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if len(res.Result) > MaxToolOutputBytes {
		t.Fatalf("expected middleware output <= %d, got %d", MaxToolOutputBytes, len(res.Result))
	}
	if !strings.Contains(res.Result, "FIRST_LINE_关键开头") || !strings.Contains(res.Result, "LAST_LINE_结尾总结") {
		t.Fatal("expected both head and tail preserved by middleware")
	}
}
