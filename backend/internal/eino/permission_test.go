package eino

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/cloudwego/eino/adk/filesystem"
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

func TestPermissionMiddlewareCircuitBreaker(t *testing.T) {
	mw := PermissionMiddleware(PermWorkspace)
	calls := 0
	shouldFail := true
	endpoint := mw.Invokable(func(_ context.Context, _ *compose.ToolInput) (*compose.ToolOutput, error) {
		calls++
		if shouldFail {
			return nil, errors.New("boom")
		}
		return &compose.ToolOutput{Result: "ok"}, nil
	})

	// 1st & 2nd failure with same args -> 3rd short-circuits via circuit_open
	for i := 0; i < 2; i++ {
		_, _ = endpoint(context.Background(), &compose.ToolInput{Name: "web_search", Arguments: `{"query":"x"}`})
	}
	res3, _ := endpoint(context.Background(), &compose.ToolInput{Name: "web_search", Arguments: `{"query":"x"}`})
	if calls != 2 || !strings.Contains(res3.Result, `"circuit_open":true`) {
		t.Fatalf("expected circuit breaker to open after repeated failure, calls=%d res=%s", calls, res3.Result)
	}

	// Different args still run until 3rd consecutive failure opens tool-wide breaker
	_, _ = endpoint(context.Background(), &compose.ToolInput{Name: "web_search", Arguments: `{"query":"y"}`})
	res5, _ := endpoint(context.Background(), &compose.ToolInput{Name: "web_search", Arguments: `{"query":"z"}`})
	if calls != 3 || !strings.Contains(res5.Result, `"circuit_open":true`) {
		t.Fatalf("expected tool-wide breaker after 3 consecutive errors, calls=%d res=%s", calls, res5.Result)
	}
}

func TestWorkspaceFSReadDedupAndInvalidate(t *testing.T) {
	dir := t.TempDir()
	fp := filepath.Join(dir, "big.txt")
	body := strings.Repeat("这是重复读取去重测试行0123456789\n", 120)
	if err := os.WriteFile(fp, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	ws := NewWorkspaceFS(dir)

	r1, err := ws.Read(context.Background(), &filesystem.ReadRequest{FilePath: "big.txt", Offset: 1, Limit: 200})
	if err != nil || !strings.Contains(r1.Content, "重复读取去重测试行") {
		t.Fatalf("first read failed: err=%v len=%d", err, len(r1.Content))
	}
	r2, err := ws.Read(context.Background(), &filesystem.ReadRequest{FilePath: "big.txt", Offset: 1, Limit: 200})
	if err != nil || !strings.Contains(r2.Content, "[去重引用]") {
		t.Fatalf("expected dedup marker on second unchanged read, got %q", r2.Content)
	}
	// Write invalidates dedup cache so fresh content is returned
	updated := body + "\nNEW_LINE_UPDATED"
	if err := ws.Write(context.Background(), &filesystem.WriteRequest{FilePath: "big.txt", Content: updated}); err != nil {
		t.Fatal(err)
	}
	r3, err := ws.Read(context.Background(), &filesystem.ReadRequest{FilePath: "big.txt", Offset: 1, Limit: 200})
	if err != nil || !strings.Contains(r3.Content, "NEW_LINE_UPDATED") {
		t.Fatalf("expected fresh content after Write invalidation, got len=%d", len(r3.Content))
	}
}
