package app_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cloudwego/eino/adk/middlewares/skill"

	"kairo/backend/internal/app"
	"kairo/backend/internal/config"
	"kairo/backend/internal/eino"
	"kairo/backend/internal/store"
)

func TestLiveEinoAgentFlowActivation(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()

	// 1. Mock OpenAI-compatible SSE server driving real Eino openai.NewChatModel + adk.NewChatModelAgent tool loop.
	var turn atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
			http.NotFound(w, r)
			return
		}
		n := turn.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)

		if n == 1 {
			// Turn 1: stream two tool calls (search_vault + write_output_file)
			chunks := []string{
				`{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek-chat","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"search_vault","arguments":""}}]},"finish_reason":null}]}`,
				`{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek-chat","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"query\":\"周报撰写规范\"}"}}]},"finish_reason":null}]}`,
				`{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek-chat","choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"call_2","type":"function","function":{"name":"write_output_file","arguments":""}}]},"finish_reason":null}]}`,
				`{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek-chat","choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"arguments":"{\"filename\":\"live-check.md\",\"title\":\"Agent实测报告\",\"content\":\"# Agent 实测结论\\n\\n流程已全链路激活。\"}"}}]},"finish_reason":null}]}`,
				`{"id":"c1","object":"chat.completion.chunk","created":1,"model":"deepseek-chat","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":420,"completion_tokens":48,"total_tokens":468,"prompt_tokens_details":{"cached_tokens":256}}}`,
			}
			for _, c := range chunks {
				_, _ = fmt.Fprintf(w, "data: %s\n\n", c)
				if flusher != nil {
					flusher.Flush()
				}
			}
			_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
			if flusher != nil {
				flusher.Flush()
			}
			return
		}

		// Turn 2: stream final answer with cached prompt usage
		chunks := []string{
			`{"id":"c2","object":"chat.completion.chunk","created":2,"model":"deepseek-chat","choices":[{"index":0,"delta":{"role":"assistant","content":"已检索记忆库并"},"finish_reason":null}]}`,
			`{"id":"c2","object":"chat.completion.chunk","created":2,"model":"deepseek-chat","choices":[{"index":0,"delta":{"content":"将实测报告写入自定义产出目录。"},"finish_reason":null}]}`,
			`{"id":"c2","object":"chat.completion.chunk","created":2,"model":"deepseek-chat","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":580,"completion_tokens":24,"total_tokens":604,"prompt_tokens_details":{"cached_tokens":400}}}`,
		}
		for _, c := range chunks {
			_, _ = fmt.Fprintf(w, "data: %s\n\n", c)
			if flusher != nil {
				flusher.Flush()
			}
		}
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		if flusher != nil {
			flusher.Flush()
		}
	}))
	defer srv.Close()

	tmpWS := t.TempDir()
	customReadDir := filepath.Join(t.TempDir(), "custom-docs")
	customOutDir := filepath.Join(t.TempDir(), "custom-outputs")
	_ = os.MkdirAll(customReadDir, 0o755)
	_ = os.WriteFile(filepath.Join(customReadDir, "参考资料.txt"), []byte("自定义读取目录测试内容"), 0o644)

	cfg := config.DefaultConfig()
	cfg.WorkspaceDir = tmpWS
	cfg.PGPort = 15442
	cfg.Port = 0

	application, err := app.New(ctx, cfg, nil)
	if err != nil {
		t.Fatalf("app.New failed: %v", err)
	}
	defer func() {
		sc, cancelShut := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancelShut()
		_ = application.Stop(sc)
	}()

	// 2. Verify URL normalization & seeded multi-provider presets (including custom-gateway).
	if got := eino.NormalizeOpenAIBaseURL("http://example.invalid:8080/v1/chat/completions"); got != "http://example.invalid:8080/v1" {
		t.Fatalf("unexpected normalized base URL: %q", got)
	}
	provs, err := application.Store.ListProviders(ctx)
	if err != nil || len(provs) < 5 {
		t.Fatalf("expected seeded providers, got %d (err=%v)", len(provs), err)
	}
	gw, err := application.Store.GetProvider(ctx, "custom-gateway")
	if err != nil || gw == nil || len(gw.Models) == 0 || gw.Models[0].ID != "deepseek-v4-flash" {
		t.Fatalf("expected seeded custom-gateway with deepseek-v4-flash, got %+v (err=%v)", gw, err)
	}

	// 3. Verify Eino skill.NewBackendFromFilesystem discovers seeded skill without path doubling.
	sb, err := skill.NewBackendFromFilesystem(ctx, &skill.BackendFromFilesystemConfig{
		Backend: eino.NewWorkspaceFS(tmpWS),
		BaseDir: filepath.Join(tmpWS, "skills"),
	})
	if err != nil {
		t.Fatalf("skill backend init failed: %v", err)
	}
	skillsList, err := sb.List(ctx)
	if err != nil || len(skillsList) == 0 {
		t.Fatalf("expected seeded skill discovered by Eino skill middleware, got %d (err=%v)", len(skillsList), err)
	}

	// 3. Configure LLM settings + Custom Workspace + Grouped Chat Session.
	if err := application.Store.SaveSettings(ctx, store.AppSettings{
		LLMBaseURL:   srv.URL + "/v1",
		LLMAPIKey:    "test-key",
		LLMModel:     "deepseek-chat",
		Theme:        "dark",
		WorkspaceDir: tmpWS,
	}); err != nil {
		t.Fatalf("save settings failed: %v", err)
	}

	ws := &store.WorkspaceProfile{
		ID:        "proj-alpha",
		Name:      "Alpha 项目空间",
		ReadDirs:  []string{customReadDir},
		OutputDir: customOutDir,
	}
	if err := application.Store.UpsertWorkspace(ctx, ws); err != nil {
		t.Fatalf("upsert workspace failed: %v", err)
	}

	sess, err := application.Store.CreateChatSessionWithMeta(ctx, "新会话", "项目分析", "proj-alpha")
	if err != nil {
		t.Fatalf("create grouped session failed: %v", err)
	}

	// 4. Execute live AgentStream.
	var events []eino.StreamEvent
	var finalReply strings.Builder
	err = application.Agent.ChatStream(ctx, sess.ID, eino.ChatOptions{WorkspaceID: "proj-alpha"}, "请检索周报规范并生成实测报告", func(ev eino.StreamEvent) {
		events = append(events, ev)
		if ev.Type == "delta" {
			finalReply.WriteString(ev.Content)
		}
	})
	if err != nil {
		t.Fatalf("Agent.ChatStream failed: %v", err)
	}

	if !strings.Contains(finalReply.String(), "自定义产出目录") {
		t.Fatalf("unexpected final reply: %q", finalReply.String())
	}

	// Verify write_output_file wrote into customOutDir.
	written, err := os.ReadFile(filepath.Join(customOutDir, "live-check.md"))
	if err != nil || !strings.Contains(string(written), "流程已全链路激活") {
		t.Fatalf("expected file written in custom output_dir, err=%v", err)
	}

	// Verify telemetry persisted with provider usage + trace steps.
	items, sum, err := application.Store.ListChatTelemetry(ctx, sess.ID)
	if err != nil || len(items) != 1 {
		b, _ := json.Marshal(events)
		t.Fatalf("expected 1 telemetry row, got %d (err=%v, events=%s)", len(items), err, string(b))
	}
	tel := items[0]
	if tel.UsageSource != "provider" {
		t.Fatalf("expected usage_source=provider, got %q", tel.UsageSource)
	}
	if tel.ToolSteps < 2 || tel.PromptTokens != 1000 || tel.CachedTokens != 656 || sum.CacheHitRate <= 60 {
		t.Fatalf("unexpected telemetry metrics: tel=%+v sum=%+v", tel, sum)
	}
	if tel.ContextUsed <= 0 || tel.ContextUsed >= tel.PromptTokens || sum.ContextUsed != tel.ContextUsed {
		t.Fatalf("expected single-request context_used < cumulative prompt_tokens, got context_used=%d sum.context_used=%d prompt_tokens=%d", tel.ContextUsed, sum.ContextUsed, tel.PromptTokens)
	}

	// Verify session auto-titled & remained in group "项目分析".
	sessions, err := application.Store.ListChatSessions(ctx)
	if err != nil || len(sessions) == 0 {
		t.Fatalf("list sessions failed: %v", err)
	}
	if sessions[0].GroupName != "项目分析" || sessions[0].Title == "新会话" {
		t.Fatalf("expected session in group '项目分析' with auto-title, got %+v", sessions[0])
	}
}
