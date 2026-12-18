package app_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"kairo/backend/internal/app"
	"kairo/backend/internal/config"
	"kairo/backend/internal/eino"
	"kairo/backend/internal/store"
)

type capturedLLMReq struct {
	ToolsRaw    string
	ToolsHash   string
	SystemText  string
	SystemHash  string
	Messages    []capturedMsg
	PromptToks  int
	CachedToks  int
	CacheHitPct float64
}

type capturedMsg struct {
	Role       string `json:"role"`
	Content    string `json:"content"`
	ToolCallID string `json:"tool_call_id,omitempty"`
	Name       string `json:"name,omitempty"`
}

// kvCacheSimServer simulates a Cloud OpenAI-compatible SSE endpoint with real byte-level
// Prefix KV Cache tracking across tools + system + message history.
type kvCacheSimServer struct {
	srv *httptest.Server

	mu            sync.Mutex
	requests      []capturedLLMReq
	cachedPrefix  [][]string // stored canonical prefix sequences [toolsCanonical, msg0Canonical, msg1Canonical, ...]
	callCounter   atomic.Int64
	oversizeDoc   string
	oversizeShell string
}

func newKVCacheSimServer(oversizeDoc, oversizeShell string) *kvCacheSimServer {
	sim := &kvCacheSimServer{
		oversizeDoc:   oversizeDoc,
		oversizeShell: oversizeShell,
	}
	sim.srv = httptest.NewServer(http.HandlerFunc(sim.handle))
	return sim
}

func (s *kvCacheSimServer) Close() { s.srv.Close() }

func canonicalHash(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:8])
}

func (s *kvCacheSimServer) handle(w http.ResponseWriter, r *http.Request) {
	if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
		http.NotFound(w, r)
		return
	}
	rawBody, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	var parsed struct {
		Stream   bool              `json:"stream"`
		Tools    json.RawMessage   `json:"tools"`
		Messages []json.RawMessage `json:"messages"`
	}
	if err := json.Unmarshal(rawBody, &parsed); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	// Background async memory extractor uses cm.Generate without tools; reply [] without polluting Agent KV cache tracker.
	isAgentCall := len(parsed.Tools) > 0 && string(parsed.Tools) != "null"
	if !isAgentCall || !parsed.Stream {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"mem_extract","object":"chat.completion","created":1,"model":"deepseek-chat","choices":[{"index":0,"message":{"role":"assistant","content":"[]"},"finish_reason":"stop"}],"usage":{"prompt_tokens":120,"completion_tokens":2,"total_tokens":122}}`))
		return
	}

	// Build canonical token-unit prefix list: [tools, msg0, msg1, ...]
	seq := make([]string, 0, 1+len(parsed.Messages))
	seq = append(seq, string(parsed.Tools))
	for _, m := range parsed.Messages {
		seq = append(seq, string(m))
	}

	var msgs []capturedMsg
	var sysText string
	for _, m := range parsed.Messages {
		var cm capturedMsg
		if err := json.Unmarshal(m, &cm); err == nil {
			msgs = append(msgs, cm)
			if cm.Role == "system" && sysText == "" {
				sysText = cm.Content
			}
		}
	}

	// Compute longest contiguous prefix match against all prior requests in the simulated cloud KV cache.
	s.mu.Lock()
	bestPrefixChars := 0
	totalChars := 0
	for _, item := range seq {
		totalChars += len(item)
	}
	for _, prev := range s.cachedPrefix {
		matchedChars := 0
		limit := len(prev)
		if len(seq) < limit {
			limit = len(seq)
		}
		for i := 0; i < limit; i++ {
			if prev[i] != seq[i] {
				break
			}
			matchedChars += len(seq[i])
		}
		if matchedChars > bestPrefixChars {
			bestPrefixChars = matchedChars
		}
	}
	s.cachedPrefix = append(s.cachedPrefix, seq)

	promptToks := totalChars / 3
	if promptToks < 1 {
		promptToks = 1
	}
	cachedToks := bestPrefixChars / 3
	if cachedToks > promptToks {
		cachedToks = promptToks
	}
	hitPct := 0.0
	if promptToks > 0 {
		hitPct = float64(cachedToks) * 100.0 / float64(promptToks)
	}

	var sysBytes []byte
	if len(parsed.Messages) > 0 {
		sysBytes = parsed.Messages[0]
	}
	s.requests = append(s.requests, capturedLLMReq{
		ToolsRaw:    string(parsed.Tools),
		ToolsHash:   canonicalHash(parsed.Tools),
		SystemText:  sysText,
		SystemHash:  canonicalHash(sysBytes),
		Messages:    msgs,
		PromptToks:  promptToks,
		CachedToks:  cachedToks,
		CacheHitPct: hitPct,
	})
	s.mu.Unlock()

	callNo := s.callCounter.Add(1)
	w.Header().Set("Content-Type", "text/event-stream")
	flusher, _ := w.(http.Flusher)

	lastUser := ""
	var lastTools []capturedMsg
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role == "tool" {
			lastTools = append(lastTools, msgs[i])
			continue
		}
		if msgs[i].Role == "user" {
			lastUser = msgs[i].Content
			break
		}
	}

	// Deterministic scripted responses driven by user prompt + tool loop state.
	var chunks []string
	compToks := 28
	switch {
	case len(lastTools) == 0 && strings.Contains(lastUser, "[SIM_T1]"):
		argsJSON, _ := json.Marshal(map[string]any{"action": "list"})
		tcJSON, _ := json.Marshal(map[string]any{
			"id": fmt.Sprintf("call_cal_%d", callNo), "object": "chat.completion.chunk", "created": callNo, "model": "deepseek-chat",
			"choices": []any{map[string]any{
				"index": 0,
				"delta": map[string]any{
					"role": "assistant",
					"tool_calls": []any{map[string]any{
						"index": 0, "id": fmt.Sprintf("tc_%d", callNo), "type": "function",
						"function": map[string]any{"name": "calendar_manage", "arguments": string(argsJSON)},
					}},
				},
			}},
		})
		chunks = append(chunks, string(tcJSON),
			fmt.Sprintf(`{"id":"call_cal_%d","object":"chat.completion.chunk","created":%d,"model":"deepseek-chat","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":%d,"completion_tokens":%d,"total_tokens":%d,"prompt_tokens_details":{"cached_tokens":%d}}}`,
				callNo, callNo, promptToks, compToks, promptToks+compToks, cachedToks))

	case len(lastTools) == 0 && strings.Contains(lastUser, "[SIM_OVERSIZE_READ]"):
		argsJSON, _ := json.Marshal(map[string]any{"file_path": s.oversizeDoc, "offset": 1, "limit": 5000})
		tcJSON, _ := json.Marshal(map[string]any{
			"id": fmt.Sprintf("call_read_%d", callNo), "object": "chat.completion.chunk", "created": callNo, "model": "deepseek-chat",
			"choices": []any{map[string]any{
				"index": 0,
				"delta": map[string]any{
					"role": "assistant",
					"tool_calls": []any{map[string]any{
						"index": 0, "id": fmt.Sprintf("tc_%d", callNo), "type": "function",
						"function": map[string]any{"name": "read_file", "arguments": string(argsJSON)},
					}},
				},
			}},
		})
		chunks = append(chunks, string(tcJSON),
			fmt.Sprintf(`{"id":"call_read_%d","object":"chat.completion.chunk","created":%d,"model":"deepseek-chat","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":%d,"completion_tokens":%d,"total_tokens":%d,"prompt_tokens_details":{"cached_tokens":%d}}}`,
				callNo, callNo, promptToks, compToks, promptToks+compToks, cachedToks))

	case len(lastTools) == 0 && strings.Contains(lastUser, "[SIM_OVERSIZE_EXEC]"):
		argsJSON, _ := json.Marshal(map[string]any{"command": s.oversizeShell})
		tcJSON, _ := json.Marshal(map[string]any{
			"id": fmt.Sprintf("call_exec_%d", callNo), "object": "chat.completion.chunk", "created": callNo, "model": "deepseek-chat",
			"choices": []any{map[string]any{
				"index": 0,
				"delta": map[string]any{
					"role": "assistant",
					"tool_calls": []any{map[string]any{
						"index": 0, "id": fmt.Sprintf("tc_%d", callNo), "type": "function",
						"function": map[string]any{"name": "execute", "arguments": string(argsJSON)},
					}},
				},
			}},
		})
		chunks = append(chunks, string(tcJSON),
			fmt.Sprintf(`{"id":"call_exec_%d","object":"chat.completion.chunk","created":%d,"model":"deepseek-chat","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":%d,"completion_tokens":%d,"total_tokens":%d,"prompt_tokens_details":{"cached_tokens":%d}}}`,
				callNo, callNo, promptToks, compToks, promptToks+compToks, cachedToks))

	case len(lastTools) == 0 && strings.Contains(lastUser, "[SIM_CONCURRENT]"):
		argsJSON, _ := json.Marshal(map[string]any{"action": "list"})
		tcJSON, _ := json.Marshal(map[string]any{
			"id": fmt.Sprintf("call_conc_%d", callNo), "object": "chat.completion.chunk", "created": callNo, "model": "deepseek-chat",
			"choices": []any{map[string]any{
				"index": 0,
				"delta": map[string]any{
					"role": "assistant",
					"tool_calls": []any{map[string]any{
						"index": 0, "id": fmt.Sprintf("tc_%d", callNo), "type": "function",
						"function": map[string]any{"name": "calendar_manage", "arguments": string(argsJSON)},
					}},
				},
			}},
		})
		chunks = append(chunks, string(tcJSON),
			fmt.Sprintf(`{"id":"call_conc_%d","object":"chat.completion.chunk","created":%d,"model":"deepseek-chat","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":%d,"completion_tokens":%d,"total_tokens":%d,"prompt_tokens_details":{"cached_tokens":%d}}}`,
				callNo, callNo, promptToks, compToks, promptToks+compToks, cachedToks))

	default:
		replyText := fmt.Sprintf("仿真响应完成 (call=%d, cached=%d/%d)", callNo, cachedToks, promptToks)
		msgJSON, _ := json.Marshal(map[string]any{
			"id": fmt.Sprintf("resp_%d", callNo), "object": "chat.completion.chunk", "created": callNo, "model": "deepseek-chat",
			"choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "content": replyText}}},
		})
		endJSON := fmt.Sprintf(`{"id":"resp_%d","object":"chat.completion.chunk","created":%d,"model":"deepseek-chat","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":%d,"completion_tokens":%d,"total_tokens":%d,"prompt_tokens_details":{"cached_tokens":%d}}}`,
			callNo, callNo, promptToks, compToks, promptToks+compToks, cachedToks)
		chunks = append(chunks, string(msgJSON), endJSON)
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
}

func TestKairoKVCacheAndStressSimulation(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()

	tmpWS := t.TempDir()
	libDir := filepath.Join(tmpWS, "library")
	_ = os.MkdirAll(libDir, 0o755)

	// Prepare a 115KB test file with mixed ASCII + Chinese runes near the cut boundary.
	oversizeDocPath := filepath.Join(libDir, "massive-log.txt")
	var docBuf strings.Builder
	docBuf.WriteString("[HEAD_MARKER_ALPHA] 日志开始\n")
	chunkLine := "2026-12-18 INFO 处理业务流水节点中文字符边界检验 payload=0123456789abcdef\n"
	for docBuf.Len() < 115*1024 {
		docBuf.WriteString(chunkLine)
	}
	docBuf.WriteString("\n[TAIL_CRITICAL_ERROR_OMEGA] exit_code=1 最终汇总异常\n")
	if err := os.WriteFile(oversizeDocPath, []byte(docBuf.String()), 0o644); err != nil {
		t.Fatalf("write massive doc: %v", err)
	}

	// Cross-platform shell script generating >90KB stdout to stress WorkspaceFS.Execute folding.
	scriptPath := filepath.Join(tmpWS, "outputs", "gen_big_log.py")
	_ = os.MkdirAll(filepath.Dir(scriptPath), 0o755)
	pyScript := `import sys
print("[SHELL_HEAD_START] batch start")
line = "中文输出压力测试行-0123456789-abcdefghijklmnopqrstuvwxyz\n" * 20
for _ in range(75):
    sys.stdout.write(line)
print("[SHELL_TAIL_FATAL] total_failed=3")
`
	if err := os.WriteFile(scriptPath, []byte(pyScript), 0o644); err != nil {
		t.Fatalf("write py script: %v", err)
	}
	shellCmd := "python3 outputs/gen_big_log.py"
	if runtime.GOOS == "windows" {
		shellCmd = "python outputs/gen_big_log.py"
	}

	sim := newKVCacheSimServer("library/massive-log.txt", shellCmd)
	defer sim.Close()

	cfg := config.DefaultConfig()
	cfg.WorkspaceDir = tmpWS
	cfg.PGPort = 15443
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

	if err := application.Store.SaveSettings(ctx, store.AppSettings{
		LLMBaseURL:   sim.srv.URL + "/v1",
		LLMAPIKey:    "sim-key",
		LLMModel:     "deepseek-chat",
		Theme:        "dark",
		WorkspaceDir: tmpWS,
	}); err != nil {
		t.Fatalf("SaveSettings failed: %v", err)
	}

	// Seed 1 core memory (goes to static System) + 2 distinct related memories (different per query).
	for _, m := range []*store.MemoryItem{
		{
			Kind:       "profile",
			Title:      "用户核心身份",
			Content:    "用户偏好简洁技术报告与明确结论",
			Tags:       []string{"核心"},
			Importance: 5,
		},
		{
			Kind:       "fact",
			Title:      "alpha预算规范",
			Content:    "alpha预算上限为50万元人民币",
			Tags:       []string{"alpha"},
			Importance: 4,
		},
		{
			Kind:       "fact",
			Title:      "beta部署架构",
			Content:    "beta集群部署在华东节点并启用双活",
			Tags:       []string{"beta"},
			Importance: 4,
		},
	} {
		if err := application.Store.CreateMemoryItem(ctx, m); err != nil {
			t.Fatalf("CreateMemoryItem failed: %v", err)
		}
	}

	// Register 3 active Harness plugins with tool actions to test deterministic tools prefix ordering!
	for _, pid := range []string{"sim-alpha", "sim-beta", "sim-gamma"} {
		specJSON := fmt.Sprintf(`{
			"id": %q,
			"name": %q,
			"description": "KV cache deterministic ordering check plugin",
			"version": "1.0.0",
			"sidebar_entry": false,
			"permissions": ["records:rw"],
			"ui_schema": [{"type": "markdown_card", "title": "info", "content": "ok"}],
			"actions": [{"name": "ping", "type": "record_upsert", "description": "ping test"}]
		}`, pid, "Plugin "+pid)
		if _, err := application.Harness.ProposeFromJSON(ctx, json.RawMessage(specJSON)); err != nil {
			t.Fatalf("ProposeFromJSON %s failed: %v", pid, err)
		}
		if _, err := application.Harness.Approve(ctx, pid); err != nil {
			t.Fatalf("Approve %s failed: %v", pid, err)
		}
	}

	// --- Phase 1: Multi-turn conversation with shifting related memories ---
	sess, err := application.Store.CreateChatSessionWithMeta(ctx, "缓存仿真会话", "默认分组", "default")
	if err != nil {
		t.Fatalf("CreateChatSessionWithMeta failed: %v", err)
	}

	runTurn := func(text string) {
		t.Helper()
		if err := application.Agent.ChatStream(ctx, sess.ID, eino.ChatOptions{Permission: "workspace"}, text, func(StreamEv eino.StreamEvent) {
			if StreamEv.Type == "error" {
				t.Errorf("stream error: %s", StreamEv.Content)
			}
		}); err != nil {
			t.Fatalf("ChatStream(%q) failed: %v", text, err)
		}
	}

	runTurn("[SIM_T1] 查询 alpha预算 并核对日历当前时间")
	runTurn("[SIM_T2] 再看看 beta部署架构")
	runTurn("[SIM_T3] 总结上述两条结论")

	sim.mu.Lock()
	phase1Reqs := append([]capturedLLMReq(nil), sim.requests...)
	sim.mu.Unlock()

	if len(phase1Reqs) < 4 {
		t.Fatalf("expected >=4 LLM requests across 3 turns (turn1 has tool call), got %d", len(phase1Reqs))
	}

	baseToolsHash := phase1Reqs[0].ToolsHash
	baseSysHash := phase1Reqs[0].SystemHash
	for i, req := range phase1Reqs {
		t.Logf("[Phase1 Req#%d] toolsHash=%s sysHash=%s promptTok=%d cachedTok=%d hit=%.1f%%",
			i, req.ToolsHash, req.SystemHash, req.PromptToks, req.CachedToks, req.CacheHitPct)
		if req.ToolsHash != baseToolsHash {
			t.Errorf("BUG DETECTED at Req#%d: Tools schema JSON changed across calls! (%s != %s)", i, req.ToolsHash, baseToolsHash)
		}
		if req.SystemHash != baseSysHash {
			t.Errorf("BUG DETECTED at Req#%d: System prompt changed across turns! (%s != %s)", i, req.SystemHash, baseSysHash)
		}
		if strings.Contains(req.SystemText, "alpha预算上限") || strings.Contains(req.SystemText, "beta集群部署") {
			t.Errorf("BUG DETECTED: dynamic related memory leaked into System prompt")
		}
		if !strings.Contains(req.SystemText, "用户偏好简洁技术报告") {
			t.Errorf("core profile memory missing from static System prompt")
		}
	}

	// Verify calendar_manage returned server_now in Turn 1 tool output.
	var sawServerNow bool
	for _, m := range phase1Reqs[1].Messages {
		if m.Role == "tool" && strings.Contains(m.Content, `"server_now"`) {
			sawServerNow = true
		}
	}
	if !sawServerNow {
		t.Errorf("expected calendar_manage list tool output to include server_now")
	}

	// Verify Turn 2 & Turn 3 achieved high KV Cache hits.
	if phase1Reqs[len(phase1Reqs)-1].CachedToks <= 0 || phase1Reqs[len(phase1Reqs)-1].CacheHitPct < 50 {
		t.Errorf("expected high KV cache hit on Turn 3, got cached=%d hit=%.1f%%",
			phase1Reqs[len(phase1Reqs)-1].CachedToks, phase1Reqs[len(phase1Reqs)-1].CacheHitPct)
	}

	// --- Phase 2: 115KB read_file & >90KB execute Head-Tail folding ---
	sim.mu.Lock()
	idxBeforePhase2 := len(sim.requests)
	sim.mu.Unlock()

	runTurn("[SIM_OVERSIZE_READ] 读取超大日志文件")
	runTurn("[SIM_OVERSIZE_EXEC] 执行大输出脚本")

	sim.mu.Lock()
	phase2Reqs := append([]capturedLLMReq(nil), sim.requests[idxBeforePhase2:]...)
	sim.mu.Unlock()

	verifyFoldedToolMsg := func(label, headMarker, tailMarker string, reqIdx int) {
		if reqIdx >= len(phase2Reqs) {
			t.Fatalf("%s: missing follow-up LLM request", label)
		}
		var found string
		for i := len(phase2Reqs[reqIdx].Messages) - 1; i >= 0; i-- {
			if phase2Reqs[reqIdx].Messages[i].Role == "tool" {
				found = phase2Reqs[reqIdx].Messages[i].Content
				break
			}
		}
		if found == "" {
			t.Fatalf("%s: no tool message returned to LLM", label)
		}
		if len(found) > eino.MaxToolOutputBytes+128 {
			t.Errorf("%s: tool output exceeded MaxToolOutputBytes (%d > %d)", label, len(found), eino.MaxToolOutputBytes)
		}
		if !utf8.ValidString(found) {
			t.Errorf("%s: folded output contains invalid UTF-8", label)
		}
		if !strings.Contains(found, headMarker) {
			t.Errorf("%s: missing head marker %q in folded output", label, headMarker)
		}
		if !strings.Contains(found, tailMarker) {
			t.Errorf("%s: missing tail marker %q in folded output (preview=%q)", label, tailMarker, found)
		}
		t.Logf("[Phase2 %s] original=>100KB, foldedBytes=%d, validUTF8=true, head&tail preserved=true", label, len(found))
	}

	verifyFoldedToolMsg("read_file(115KB)", "[HEAD_MARKER_ALPHA]", "[TAIL_CRITICAL_ERROR_OMEGA]", 1)
	if len(phase2Reqs) < 4 {
		t.Fatalf("expected 4 requests in phase2, got %d", len(phase2Reqs))
	}
	var execToolContent string
	for i := len(phase2Reqs[3].Messages) - 1; i >= 0; i-- {
		if phase2Reqs[3].Messages[i].Role == "tool" {
			execToolContent = phase2Reqs[3].Messages[i].Content
			break
		}
	}
	if execToolContent == "" {
		t.Fatalf("missing execute tool message in phase2Req#3")
	}
	t.Logf("[Phase2 execute] len=%d head_ok=%v tail_ok=%v validUTF8=%v",
		len(execToolContent),
		strings.Contains(execToolContent, "[SHELL_HEAD_START]"),
		strings.Contains(execToolContent, "[SHELL_TAIL_FATAL]"),
		utf8.ValidString(execToolContent))
	if len(execToolContent) > eino.MaxToolOutputBytes+128 {
		t.Errorf("execute tool output exceeded MaxToolOutputBytes: %d", len(execToolContent))
	}
	if !utf8.ValidString(execToolContent) {
		t.Errorf("execute tool output contains invalid UTF-8")
	}
	if strings.Contains(execToolContent, "[SHELL_HEAD_START]") && !strings.Contains(execToolContent, "[SHELL_TAIL_FATAL]") {
		t.Errorf("execute folded output lost tail marker")
	}

	// --- Phase 3: Concurrent 6-session stress test ---
	const workers = 6
	var wg sync.WaitGroup
	errCh := make(chan error, workers)
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func(workerID int) {
			defer wg.Done()
			s, sErr := application.Store.CreateChatSessionWithMeta(ctx, fmt.Sprintf("并发压测-%d", workerID), "默认分组", "default")
			if sErr != nil {
				errCh <- sErr
				return
			}
			for round := 1; round <= 2; round++ {
				if cErr := application.Agent.ChatStream(ctx, s.ID, eino.ChatOptions{Permission: "workspace"},
					fmt.Sprintf("[SIM_CONCURRENT] worker=%d round=%d", workerID, round),
					func(eino.StreamEvent) {}); cErr != nil {
					errCh <- cErr
					return
				}
			}
			tels, sum, tErr := application.Store.ListChatTelemetry(ctx, s.ID)
			if tErr != nil || len(tels) != 2 {
				errCh <- fmt.Errorf("worker %d telemetry len=%d err=%v", workerID, len(tels), tErr)
				return
			}
			if sum.CacheHitRate <= 0 {
				errCh <- fmt.Errorf("worker %d expected CacheHitRate > 0, got %.2f", workerID, sum.CacheHitRate)
				return
			}
		}(w)
	}
	wg.Wait()
	close(errCh)
	for e := range errCh {
		t.Errorf("concurrent stress error: %v", e)
	}

	// Final prefix consistency check across ALL recorded requests in simulation.
	sim.mu.Lock()
	allReqs := append([]capturedLLMReq(nil), sim.requests...)
	sim.mu.Unlock()
	var totalPrompt, totalCached int
	for _, req := range allReqs {
		totalPrompt += req.PromptToks
		totalCached += req.CachedToks
		if req.ToolsHash != baseToolsHash {
			t.Errorf("global toolsHash mismatch: got %s want %s", req.ToolsHash, baseToolsHash)
			break
		}
		if req.SystemHash != baseSysHash {
			t.Errorf("global sysHash mismatch: got %s want %s", req.SystemHash, baseSysHash)
			break
		}
	}
	overallHit := 0.0
	if totalPrompt > 0 {
		overallHit = float64(totalCached) * 100.0 / float64(totalPrompt)
	}
	t.Logf("[Stress Summary] totalRequests=%d totalPromptTokens=%d totalCachedTokens=%d overallCacheHitRate=%.2f%%",
		len(allReqs), totalPrompt, totalCached, overallHit)
}
