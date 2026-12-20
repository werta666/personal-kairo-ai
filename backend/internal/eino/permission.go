package eino

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/cloudwego/eino/compose"
)

// MaxToolOutputBytes caps any single tool output injected into conversation history
// so oversized logs or directory greps do not bloat context or trigger premature cache drops.
const MaxToolOutputBytes = 16 * 1024

// Permission modes (mirrors Codex-style sandbox tiers).
const (
	PermReadOnly  = "read_only" // 仅可查看
	PermWorkspace = "workspace" // 工作区内修改（默认）
	PermFull      = "full"      // 完全权限
)

func NormalizePermission(p string) string {
	switch p {
	case PermReadOnly, PermFull:
		return p
	default:
		return PermWorkspace
	}
}

func PermissionLabel(p string) string {
	switch NormalizePermission(p) {
	case PermReadOnly:
		return "仅可查看"
	case PermFull:
		return "完全权限"
	default:
		return "工作区内修改"
	}
}

// Tools that only read state; always allowed.
var readOnlyTools = map[string]bool{
	"search_vault":         true,
	"web_search":           true,
	"plan_tasks":           true,
	"run_subagents":        true,
	"list_workspace_files": true,
	"read_document":        true,
	"list_harness_plugins": true,
	"ask_user":             true,
	"skill":                true, // Eino skill middleware (loads SKILL.md)
	"ls":                   true,
	"read_file":            true,
	"glob":                 true,
	"grep":                 true,
}

// checkToolPermission decides whether a tool call is allowed under the given mode.
// Eino ships interrupt/resume and tool middlewares but no built-in permission tiers,
// so Kairo enforces them here, at the single choke point every tool call passes.
func checkToolPermission(mode, name, args string) (bool, string) {
	mode = NormalizePermission(mode)
	if mode == PermFull || readOnlyTools[name] {
		return true, ""
	}
	if mode == PermReadOnly {
		var a struct {
			Action string `json:"action"`
		}
		_ = json.Unmarshal([]byte(args), &a)
		if (name == "calendar_manage" && a.Action == "list") || (name == "skill_status_and_run" && a.Action == "status") {
			return true, ""
		}
		return false, fmt.Sprintf("[权限限制] 当前会话为「仅可查看」模式，已拦截工具 %s。请告知用户如需执行写入操作，需切换到「工作区内修改」或「完全权限」。", name)
	}
	// Workspace mode: writes are already sandboxed to the workspace/output roots by WorkspaceFS;
	// script-type Harness actions are not registered outside full mode.
	return true, ""
}

// PermissionMiddleware returns an Eino tool middleware enforcing the permission mode
// and capping oversized tool outputs with Head-Tail folding.
// Denied calls and recoverable tool errors (such as out-of-workspace path probes)
// return a readable tool result instead of crashing the agent run with NodeRunError.
func PermissionMiddleware(mode string) compose.ToolMiddleware {
	var mu sync.Mutex
	consecErrors := map[string]int{}
	sameArgErrors := map[string]int{}

	return compose.ToolMiddleware{
		Invokable: func(next compose.InvokableToolEndpoint) compose.InvokableToolEndpoint {
			return func(ctx context.Context, in *compose.ToolInput) (*compose.ToolOutput, error) {
				if ok, reason := checkToolPermission(mode, in.Name, in.Arguments); !ok {
					return &compose.ToolOutput{Result: reason}, nil
				}
				argKey := in.Name + "|" + strings.TrimSpace(in.Arguments)
				mu.Lock()
				if consecErrors[in.Name] >= 3 || sameArgErrors[argKey] >= 2 {
					mu.Unlock()
					b, _ := json.Marshal(map[string]any{
						"ok":           false,
						"circuit_open": true,
						"tool":         in.Name,
						"error":        "工具连续失败已触发防死循环熔断",
						"hint":         "该工具已连续多次失败。请停止重复调用，直接向用户说明具体阻塞原因或改用其他方法。",
					})
					return &compose.ToolOutput{Result: string(b)}, nil
				}
				mu.Unlock()

				out, err := next(ctx, in)
				if err != nil && ctx.Err() == nil {
					mu.Lock()
					consecErrors[in.Name]++
					sameArgErrors[argKey]++
					hits := consecErrors[in.Name]
					mu.Unlock()
					hint := "请检查路径并改用当前工作区内的相对路径，或调用 list_workspace_files / search_vault。"
					if hits >= 3 {
						hint = "该工具已连续失败 3 次，后续同类调用将被熔断；请换策略或直接告知用户原因。"
					}
					b, _ := json.Marshal(map[string]any{
						"ok":    false,
						"tool":  in.Name,
						"error": err.Error(),
						"hint":  hint,
					})
					return &compose.ToolOutput{Result: string(b)}, nil
				}
				if err == nil {
					mu.Lock()
					consecErrors[in.Name] = 0
					delete(sameArgErrors, argKey)
					mu.Unlock()
				}
				if err == nil && out != nil && len(out.Result) > MaxToolOutputBytes {
					folded, _ := truncateHeadTailUTF8(out.Result, MaxToolOutputBytes)
					out = &compose.ToolOutput{Result: folded}
				}
				return out, err
			}
		},
		Streamable: func(next compose.StreamableToolEndpoint) compose.StreamableToolEndpoint {
			return func(ctx context.Context, in *compose.ToolInput) (*compose.StreamToolOutput, error) {
				if ok, reason := checkToolPermission(mode, in.Name, in.Arguments); !ok {
					return nil, fmt.Errorf("%s", reason)
				}
				return next(ctx, in)
			}
		},
	}
}

// truncateHeadTailUTF8 keeps the beginning (first error/context) and ending (final summary/traceback)
// of an oversized UTF-8 string while collapsing repetitive middle content.
func truncateHeadTailUTF8(s string, maxBytes int) (string, bool) {
	s = strings.ToValidUTF8(s, "")
	if maxBytes <= 0 || len(s) <= maxBytes {
		return s, false
	}
	omittedNotice := func(omitted int) string {
		if omitted >= 1024 {
			return fmt.Sprintf("\n\n...[输出较长已头尾折叠，中间省略约 %.1f KB]...\n\n", float64(omitted)/1024.0)
		}
		return fmt.Sprintf("\n\n...[输出较长已头尾折叠，中间省略 %d 字节]...\n\n", omitted)
	}
	sampleMarker := omittedNotice(len(s))
	avail := maxBytes - len(sampleMarker) - 16
	if avail < 64 {
		// Tiny budget fallback: keep pure valid UTF-8 prefix.
		end := maxBytes
		for end > 0 && !utf8.RuneStart(s[end]) {
			end--
		}
		return s[:end], true
	}
	headBudget := avail / 2
	tailBudget := avail - headBudget

	headEnd := headBudget
	for headEnd > 0 && !utf8.RuneStart(s[headEnd]) {
		headEnd--
	}
	if nl := strings.LastIndexByte(s[:headEnd], '\n'); nl > headEnd/2 {
		headEnd = nl + 1
	}

	tailStart := len(s) - tailBudget
	if tailStart < headEnd {
		tailStart = headEnd
	}
	for tailStart < len(s) && !utf8.RuneStart(s[tailStart]) {
		tailStart++
	}
	if nl := strings.IndexByte(s[tailStart:], '\n'); nl >= 0 && nl < (len(s)-tailStart)/2 {
		tailStart += nl + 1
	}

	omitted := tailStart - headEnd
	if omitted <= 0 {
		return s, false
	}
	return s[:headEnd] + omittedNotice(omitted) + s[tailStart:], true
}
