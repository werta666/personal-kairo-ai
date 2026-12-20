package eino

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/components/tool"
	"github.com/cloudwego/eino/components/tool/utils"
	"github.com/cloudwego/eino/schema"
)

type mockTeamModel struct {
	mu            sync.Mutex
	boundTools    []*schema.ToolInfo
	active        atomic.Int32
	maxConcurrent atomic.Int32
	barrierCh     chan struct{}
	barrierTarget int32
	arrived       atomic.Int32
	seenInputs    [][]string
	seenToolNames [][]string
}

func (m *mockTeamModel) WithTools(tools []*schema.ToolInfo) (model.ToolCallingChatModel, error) {
	cp := &mockTeamModel{
		boundTools:    append([]*schema.ToolInfo(nil), tools...),
		barrierCh:     m.barrierCh,
		barrierTarget: m.barrierTarget,
	}
	// Share metrics pointers by writing back into parent in Generate/Stream via closure-free hook?
	// Simpler: point back to parent mockTeamModel for recording while preserving per-agent boundTools.
	return &mockBoundTeamModel{parent: m, boundTools: cp.boundTools}, nil
}

func (m *mockTeamModel) Generate(ctx context.Context, input []*schema.Message, opts ...model.Option) (*schema.Message, error) {
	return m.handleCall(ctx, m.boundTools, input)
}

func (m *mockTeamModel) Stream(ctx context.Context, input []*schema.Message, opts ...model.Option) (*schema.StreamReader[*schema.Message], error) {
	msg, err := m.handleCall(ctx, m.boundTools, input)
	if err != nil {
		return nil, err
	}
	return schema.StreamReaderFromArray([]*schema.Message{msg}), nil
}

type mockBoundTeamModel struct {
	parent     *mockTeamModel
	boundTools []*schema.ToolInfo
}

func (b *mockBoundTeamModel) WithTools(tools []*schema.ToolInfo) (model.ToolCallingChatModel, error) {
	return &mockBoundTeamModel{parent: b.parent, boundTools: append([]*schema.ToolInfo(nil), tools...)}, nil
}

func (b *mockBoundTeamModel) Generate(ctx context.Context, input []*schema.Message, opts ...model.Option) (*schema.Message, error) {
	return b.parent.handleCall(ctx, b.boundTools, input)
}

func (b *mockBoundTeamModel) Stream(ctx context.Context, input []*schema.Message, opts ...model.Option) (*schema.StreamReader[*schema.Message], error) {
	msg, err := b.parent.handleCall(ctx, b.boundTools, input)
	if err != nil {
		return nil, err
	}
	return schema.StreamReaderFromArray([]*schema.Message{msg}), nil
}

func (m *mockTeamModel) handleCall(ctx context.Context, bound []*schema.ToolInfo, input []*schema.Message) (*schema.Message, error) {
	cur := m.active.Add(1)
	defer m.active.Add(-1)
	for {
		prev := m.maxConcurrent.Load()
		if cur <= prev || m.maxConcurrent.CompareAndSwap(prev, cur) {
			break
		}
	}

	var texts []string
	for _, msg := range input {
		texts = append(texts, string(msg.Role)+":"+msg.Content)
	}
	var toolNames []string
	for _, ti := range bound {
		toolNames = append(toolNames, ti.Name)
	}
	m.mu.Lock()
	m.seenInputs = append(m.seenInputs, texts)
	m.seenToolNames = append(m.seenToolNames, toolNames)
	m.mu.Unlock()

	if m.barrierCh != nil && m.barrierTarget > 0 {
		if m.arrived.Add(1) >= m.barrierTarget {
			select {
			case <-m.barrierCh:
			default:
				close(m.barrierCh)
			}
		}
		select {
		case <-m.barrierCh:
		case <-time.After(3 * time.Second):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}

	last := input[len(input)-1].Content
	reply := "精炼结论：" + shortRunes(last, 40)
	return &schema.Message{
		Role:    schema.Assistant,
		Content: reply,
		ResponseMeta: &schema.ResponseMeta{
			Usage: &schema.TokenUsage{
				PromptTokens:     120,
				CompletionTokens: 30,
				TotalTokens:      150,
			},
		},
	}, nil
}

func TestTeamCoordinatorParallelIsolationAndGuardrails(t *testing.T) {
	ctx := context.Background()

	// Create parent tools including a forbidden write tool to prove subagents never receive it.
	dummyWriteTool, _ := utils.InferTool("write_output_file", "dummy write", func(_ context.Context, _ struct{}) (any, error) {
		return "ok", nil
	})
	dummySearchTool, _ := utils.InferTool("web_search", "dummy search", func(_ context.Context, _ struct{}) (any, error) {
		return "ok", nil
	})
	dummyVaultTool, _ := utils.InferTool("search_vault", "dummy vault", func(_ context.Context, _ struct{}) (any, error) {
		return "ok", nil
	})

	mm := &mockTeamModel{
		barrierCh:     make(chan struct{}),
		barrierTarget: 3,
	}
	forkPrefix := []*schema.Message{
		schema.UserMessage("PARENT_SECRET_CONTEXT_42"),
		schema.AssistantMessage("PARENT_PRIOR_REPLY", nil),
	}

	var eventsMu sync.Mutex
	var events []StreamEvent
	tc := newTeamCoordinator(
		ctx,
		mm,
		NewWorkspaceFS(t.TempDir()),
		[]tool.BaseTool{dummyWriteTool, dummySearchTool, dummyVaultTool},
		forkPrefix,
		func(ev StreamEvent) {
			eventsMu.Lock()
			events = append(events, ev)
			eventsMu.Unlock()
		},
	)

	tools, err := tc.BuildTools()
	if err != nil || len(tools) != 2 {
		t.Fatalf("BuildTools failed: len=%d err=%v", len(tools), err)
	}
	planInv := tools[0].(tool.InvokableTool)
	runInv := tools[1].(tool.InvokableTool)

	// Step 1: plan_tasks
	planArgs, _ := json.Marshal(planTasksIn{
		Goal: "完成竞品分析与方案设计",
		Tasks: []planTaskInput{
			{ID: "t1", Role: "researcher", Title: "竞品联网调研", Goal: "调研主流竞品", ContextMode: "clean"},
			{ID: "t2", Role: "writer", Title: "架构设计起草", Goal: "起草方案框架", ContextMode: "fork"},
			{ID: "t3", Role: "reviewer", Title: "边界风险审校", Goal: "检查并发风险", ContextMode: "clean"},
		},
	})
	if _, err := planInv.InvokableRun(ctx, string(planArgs)); err != nil {
		t.Fatalf("plan_tasks failed: %v", err)
	}

	// Step 2: run_subagents with 3 tasks — barrier proves true parallel execution!
	runArgs, _ := json.Marshal(runSubagentsIn{
		Tasks: []runSubagentItem{
			{ID: "t1", Role: "researcher", Title: "竞品联网调研", Goal: "调研主流竞品", ContextMode: "clean"},
			{ID: "t2", Role: "writer", Title: "架构设计起草", Goal: "起草方案框架", ContextMode: "fork"},
			{ID: "t3", Role: "reviewer", Title: "边界风险审校", Goal: "检查并发风险", ContextMode: "clean"},
		},
	})
	rawOut, err := runInv.InvokableRun(ctx, string(runArgs))
	if err != nil {
		t.Fatalf("run_subagents failed: %v", err)
	}

	if got := mm.maxConcurrent.Load(); got < 3 {
		t.Fatalf("expected >=3 concurrent subagents running simultaneously, got maxConcurrent=%d", got)
	}

	var parsed struct {
		OK      bool                 `json:"ok"`
		Wave    int                  `json:"wave"`
		Results []subagentConclusion `json:"results"`
	}
	if err := json.Unmarshal([]byte(rawOut), &parsed); err != nil {
		t.Fatalf("unmarshal run_subagents output: %v", err)
	}
	if !parsed.OK || parsed.Wave != 1 || len(parsed.Results) != 3 {
		t.Fatalf("unexpected run_subagents result: %+v", parsed)
	}
	for _, r := range parsed.Results {
		if r.Status != "done" || !strings.Contains(r.Conclusion, "精炼结论") {
			t.Fatalf("unexpected subagent conclusion: %+v", r)
		}
	}

	// Verify clean vs fork isolation and forbidden tools exclusion (depth=1, read-only).
	var sawCleanWithoutParent, sawForkWithParent bool
	for _, inp := range mm.seenInputs {
		joined := strings.Join(inp, "\n")
		hasParent := strings.Contains(joined, "PARENT_SECRET_CONTEXT_42")
		if strings.Contains(joined, "竞品联网调研") && !hasParent {
			sawCleanWithoutParent = true
		}
		if strings.Contains(joined, "架构设计起草") && hasParent {
			sawForkWithParent = true
		}
	}
	if !sawCleanWithoutParent {
		t.Fatalf("clean subagent unexpectedly saw parent history or was not invoked")
	}
	if !sawForkWithParent {
		t.Fatalf("fork subagent did not receive parent history prefix")
	}

	for _, tList := range mm.seenToolNames {
		for _, tn := range tList {
			if tn == "plan_tasks" || tn == "run_subagents" || tn == "write_output_file" {
				t.Fatalf("subagent received forbidden tool %q (all=%v)", tn, tList)
			}
		}
	}

	// Verify token aggregation and Finalize snapshot.
	p, c, _, tot := tc.AggregatedUsage()
	if p != 360 || c != 90 || tot != 450 {
		t.Fatalf("expected rolled-up tokens (360/90/450), got (%d/%d/%d)", p, c, tot)
	}
	finalSnap := tc.Finalize(true)
	if finalSnap == nil || finalSnap.Stage != "done" || len(finalSnap.Tasks) != 3 || finalSnap.TotalTokens != 450 {
		t.Fatalf("unexpected final snapshot: %+v", finalSnap)
	}

	eventsMu.Lock()
	evCount := len(events)
	eventsMu.Unlock()
	if evCount < 5 {
		t.Fatalf("expected multiple live team_state events, got %d", evCount)
	}
}
