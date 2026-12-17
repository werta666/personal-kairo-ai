package eino

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/cloudwego/eino/compose"
)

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

// PermissionMiddleware returns an Eino tool middleware enforcing the permission mode.
// Denied calls and recoverable tool errors (such as out-of-workspace path probes)
// return a readable tool result instead of crashing the agent run with NodeRunError.
func PermissionMiddleware(mode string) compose.ToolMiddleware {
	return compose.ToolMiddleware{
		Invokable: func(next compose.InvokableToolEndpoint) compose.InvokableToolEndpoint {
			return func(ctx context.Context, in *compose.ToolInput) (*compose.ToolOutput, error) {
				if ok, reason := checkToolPermission(mode, in.Name, in.Arguments); !ok {
					return &compose.ToolOutput{Result: reason}, nil
				}
				out, err := next(ctx, in)
				if err != nil && ctx.Err() == nil {
					b, _ := json.Marshal(map[string]any{
						"ok":    false,
						"tool":  in.Name,
						"error": err.Error(),
						"hint":  "请检查路径并改用当前工作区内的相对路径，或调用 list_workspace_files / search_vault。",
					})
					return &compose.ToolOutput{Result: string(b)}, nil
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
