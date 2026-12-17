package eino

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/adk/middlewares/filesystem"
	"github.com/cloudwego/eino/adk/middlewares/skill"
	"github.com/cloudwego/eino/components/tool"
	"github.com/cloudwego/eino/components/tool/utils"
	"github.com/cloudwego/eino/compose"
	"github.com/cloudwego/eino/schema"
	"github.com/google/uuid"

	"kairo/backend/internal/config"
	"kairo/backend/internal/store"
	"kairo/backend/internal/vault"
)

type SkillController interface {
	ListSkillsWithStatus(ctx context.Context) (any, error)
	TriggerSkill(ctx context.Context, skillID string) (*store.WorkflowRun, error)
	SaveSkill(ctx context.Context, sk *store.Skill) (*store.Skill, error)
}

type CalendarController interface {
	ListEvents(ctx context.Context) ([]store.CalendarEvent, error)
	CreateEvent(ctx context.Context, ev *store.CalendarEvent) error
	CompleteEvent(ctx context.Context, id uuid.UUID) error
}

type HarnessBridge interface {
	ProposeFromJSON(ctx context.Context, rawSpec json.RawMessage) (*store.HarnessPlugin, error)
	DynamicTools(ctx context.Context) []tool.BaseTool
}

type ChatImageInput struct {
	Name    string `json:"name,omitempty"`
	DataURL string `json:"data_url"`
}

type ChatOptions struct {
	WorkspaceID     string           `json:"workspace_id"`
	ProviderID      string           `json:"provider_id"`
	ModelID         string           `json:"model_id"`
	ReasoningEffort string           `json:"reasoning_effort"`
	Images          []ChatImageInput `json:"images,omitempty"`
}

type StreamEvent struct {
	Type      string                         `json:"type"` // status | delta | tool_start | tool_end | telemetry | done | error
	Content   string                         `json:"content,omitempty"`
	Tool      string                         `json:"tool,omitempty"`
	Duration  int64                          `json:"duration_ms,omitempty"`
	Summary   string                         `json:"summary,omitempty"`
	Telemetry *store.ChatTelemetry           `json:"telemetry,omitempty"`
	Session   *store.SessionTelemetrySummary `json:"session_summary,omitempty"`
}

// AgentService wraps Eino ADK ChatModelAgent + skill/filesystem middlewares + Kairo domain tools.
type AgentService struct {
	cfg      config.Config
	store    *store.Store
	vault    *vault.Service
	skills   SkillController
	calendar CalendarController
	harness  HarnessBridge
	onOutput func(out store.OutputRecord)
}

func NewAgentService(
	cfg config.Config,
	st *store.Store,
	v *vault.Service,
	sk SkillController,
	cal CalendarController,
	hb HarnessBridge,
	onOutput func(out store.OutputRecord),
) *AgentService {
	adk.SetLanguage(adk.LanguageChinese)
	return &AgentService{
		cfg:      cfg,
		store:    st,
		vault:    v,
		skills:   sk,
		calendar: cal,
		harness:  hb,
		onOutput: onOutput,
	}
}

// ChatStream runs a conversation turn using Eino ADK Runner, streams SSE events, and persists real telemetry.
func (a *AgentService) ChatStream(ctx context.Context, sessionID uuid.UUID, opts ChatOptions, userText string, emit func(StreamEvent)) error {
	startTime := time.Now()
	emit(StreamEvent{Type: "status", Content: "thinking"})

	if _, err := a.store.AppendChatMessage(ctx, sessionID, "user", userText, nil); err != nil {
		return err
	}

	// Auto-title session if still default
	if sessions, err := a.store.ListChatSessions(ctx); err == nil {
		for _, cs := range sessions {
			if cs.ID == sessionID && (cs.Title == "新会话" || cs.Title == "新对话") {
				clean := strings.TrimSpace(strings.ReplaceAll(userText, "\n", " "))
				runes := []rune(clean)
				if len(runes) > 18 {
					clean = string(runes[:18]) + "..."
				}
				if clean != "" {
					_, _ = a.store.UpdateChatSession(ctx, sessionID, &clean, nil, nil, nil)
				}
				break
			}
		}
	}

	// Resolve active workspace profile (read_dirs + output_dir)
	wsProfile, _ := a.store.GetWorkspace(ctx, opts.WorkspaceID)
	if wsProfile == nil {
		wsProfile = &store.WorkspaceProfile{
			ID:        "default",
			Name:      "默认工作区",
			ReadDirs:  []string{filepath.Join(a.cfg.WorkspaceDir, "library"), filepath.Join(a.cfg.WorkspaceDir, "memory")},
			OutputDir: filepath.Join(a.cfg.WorkspaceDir, "outputs"),
		}
	}
	scopedFS := NewScopedWorkspaceFS(a.cfg.WorkspaceDir, wsProfile.ReadDirs, wsProfile.OutputDir)

	prevItems, _, _ := a.store.ListChatTelemetry(ctx, sessionID)
	roundIdx := len(prevItems) + 1

	cm, meta, err := ResolveActiveModel(ctx, a.store, a.cfg, opts.ProviderID, opts.ModelID, opts.ReasoningEffort)
	settings := meta.Settings
	if err != nil {
		msg := fmt.Sprintf("模型初始化失败：%v。请在设置中检查服务商地址与 API Key。", err)
		emit(StreamEvent{Type: "delta", Content: msg})
		_, _ = a.store.AppendChatMessage(ctx, sessionID, "assistant", msg, nil)
		a.finishAndSaveTelemetry(ctx, sessionID, roundIdx, meta.ModelID, meta.ContextWindow, "error", startTime, time.Now(), 0, 0, 0, 0, "estimated", store.ContextBreakdown{}, nil, err.Error(), emit)
		emit(StreamEvent{Type: "done"})
		return nil
	}
	if cm == nil {
		reply, trace := a.offlineReply(ctx, userText, settings, wsProfile)
		firstTok := time.Now()
		emit(StreamEvent{Type: "delta", Content: reply})
		_, _ = a.store.AppendChatMessage(ctx, sessionID, "assistant", reply, nil)
		bd := store.ContextBreakdown{
			System:      180,
			Tools:       140,
			Skills:      90,
			History:     estimateTokens(userText),
			ToolOutputs: estimateTokens(reply) / 2,
		}
		pTok := bd.System + bd.Tools + bd.Skills + bd.History + bd.ToolOutputs
		cTok := estimateTokens(reply)
		a.finishAndSaveTelemetry(ctx, sessionID, roundIdx, "local-vault-search", meta.ContextWindow, "ok", startTime, firstTok, pTok, cTok, 0, pTok+cTok, "estimated", bd, trace, "", emit)
		emit(StreamEvent{Type: "done"})
		return nil
	}

	historyMsgs, err := a.store.ListChatMessages(ctx, sessionID)
	if err != nil {
		return err
	}
	var einoHistory []*schema.Message
	start := 0
	if len(historyMsgs) > 16 {
		start = len(historyMsgs) - 16
	}
	var historyTokens int
	slice := historyMsgs[start:]
	for idx, m := range slice {
		historyTokens += estimateTokens(m.Content)
		switch m.Role {
		case "user":
			isLatestUser := idx == len(slice)-1
			if isLatestUser && len(opts.Images) > 0 && meta.SupportsVision {
				parts := []schema.MessageInputPart{
					{Type: schema.ChatMessagePartTypeText, Text: m.Content},
				}
				for _, img := range opts.Images {
					if img.DataURL == "" {
						continue
					}
					u := img.DataURL
					parts = append(parts, schema.MessageInputPart{
						Type: schema.ChatMessagePartTypeImageURL,
						Image: &schema.MessageInputImage{
							MessagePartCommon: schema.MessagePartCommon{URL: &u},
						},
					})
				}
				einoHistory = append(einoHistory, &schema.Message{
					Role:                  schema.User,
					UserInputMultiContent: parts,
				})
			} else {
				einoHistory = append(einoHistory, schema.UserMessage(m.Content))
			}
		case "assistant":
			einoHistory = append(einoHistory, schema.AssistantMessage(m.Content, nil))
		}
	}

	toolsList, err := a.buildTools(ctx, wsProfile, settings.HarnessAutoPropose)
	if err != nil {
		return err
	}

	var handlers []adk.ChatModelAgentMiddleware
	skillCount := 0
	skillDir := filepath.Join(a.cfg.WorkspaceDir, "skills")
	if sb, err := skill.NewBackendFromFilesystem(ctx, &skill.BackendFromFilesystemConfig{
		Backend: scopedFS,
		BaseDir: skillDir,
	}); err == nil {
		if list, lErr := sb.List(ctx); lErr == nil {
			skillCount = len(list)
		}
		if smw, err := skill.NewMiddleware(ctx, &skill.Config{Backend: sb}); err == nil {
			handlers = append(handlers, smw)
		}
	}
	if fmw, err := filesystem.New(ctx, &filesystem.MiddlewareConfig{
		Backend: scopedFS,
	}); err == nil {
		handlers = append(handlers, fmw)
	}

	instruction := fmt.Sprintf(`你是 Kairo（开罗），一个克制、高效、懂用户工作节奏的个人桌面 AI 助手。
当前日期时间：%s
当前工作区：%s
内容读取目录：%s
产出内容目录：%s
内建目录：library/（资料库）、memory/（Obsidian 双链记忆库）、skills/（自编排技能）、outputs/（默认产出区）、harness/（模块扩展）。

原则：
1. 优先调用工具（search_vault / list_workspace_files / skill / calendar_manage / write_output_file）查询真实资料或交付成果，不编造内容。
2. 需要给用户产出文档/报表时，优先使用 write_output_file 写入当前工作区的产出目录。
3. 当用户希望你“新增一个功能模块 / 新建侧边栏入口 / 追踪某类数据”时，使用 propose_harness_plugin 提交插件草案（进入 staging 待用户审批）。
4. 回答简洁、结构清晰、默认中文。`,
		time.Now().Format("2006-01-02 15:04"),
		wsProfile.Name,
		strings.Join(wsProfile.ReadDirs, "; "),
		wsProfile.OutputDir,
	)

	agent, err := adk.NewChatModelAgent(ctx, &adk.ChatModelAgentConfig{
		Name:        "KairoAssistant",
		Description: "Lightweight desktop assistant with Vault, Calendar, Skills, and Harness extension capabilities.",
		Instruction: instruction,
		Model:       cm,
		ToolsConfig: adk.ToolsConfig{
			ToolsNodeConfig: compose.ToolsNodeConfig{
				Tools: toolsList,
			},
		},
		Handlers:      handlers,
		MaxIterations: 12,
	})
	if err != nil {
		return err
	}

	runner := adk.NewRunner(ctx, adk.RunnerConfig{
		Agent:           agent,
		EnableStreaming: true,
	})

	iter := runner.Run(ctx, einoHistory)
	var fullReply strings.Builder
	var toolLogs []map[string]string
	var trace []store.TraceStep
	activeToolStarts := map[string]time.Time{}

	var firstTokenAt time.Time
	var promptTokens, completionTokens, cachedTokens, totalTokens int
	var toolOutputTokens int
	usageSource := "estimated"
	runErrMsg := ""

	recordUsage := func(meta *schema.ResponseMeta) {
		if meta == nil || meta.Usage == nil {
			return
		}
		u := meta.Usage
		if u.PromptTokens > 0 || u.CompletionTokens > 0 || u.TotalTokens > 0 {
			promptTokens += u.PromptTokens
			completionTokens += u.CompletionTokens
			cachedTokens += u.PromptTokenDetails.CachedTokens
			totalTokens += u.TotalTokens
			usageSource = "provider"
		}
	}

	for {
		ev, ok := iter.Next()
		if !ok {
			break
		}
		if ev.Err != nil {
			runErrMsg = ev.Err.Error()
			errText := fmt.Sprintf("\n\n[执行遇到错误：%v]", ev.Err)
			fullReply.WriteString(errText)
			emit(StreamEvent{Type: "delta", Content: errText})
			break
		}
		if ev.Output == nil || ev.Output.MessageOutput == nil {
			continue
		}
		mv := ev.Output.MessageOutput
		if mv.Role == schema.Tool {
			toolName := mv.ToolName
			if toolName == "" {
				toolName = "tool"
			}
			var durMs int64
			if st, ok := activeToolStarts[toolName]; ok {
				durMs = time.Since(st).Milliseconds()
				delete(activeToolStarts, toolName)
			}
			var summary string
			if mv.Message != nil {
				toolOutputTokens += estimateTokens(mv.Message.Content)
				summary = shortRunes(mv.Message.Content, 120)
			}
			trace = append(trace, store.TraceStep{
				Type:       "tool",
				Name:       toolName,
				Status:     "ok",
				DurationMs: durMs,
				Summary:    summary,
			})
			emit(StreamEvent{Type: "tool_end", Tool: toolName, Duration: durMs, Summary: summary})
			emit(StreamEvent{Type: "status", Content: "thinking"})
			continue
		}

		if mv.IsStreaming && mv.MessageStream != nil {
			for {
				chunk, err := mv.MessageStream.Recv()
				if errors.Is(err, io.EOF) {
					break
				}
				if err != nil {
					break
				}
				recordUsage(chunk.ResponseMeta)
				if len(chunk.ToolCalls) > 0 {
					for _, tc := range chunk.ToolCalls {
						if tc.Function.Name != "" {
							activeToolStarts[tc.Function.Name] = time.Now()
							emit(StreamEvent{Type: "tool_start", Tool: tc.Function.Name})
							emit(StreamEvent{Type: "status", Content: "tool:" + tc.Function.Name})
							toolLogs = append(toolLogs, map[string]string{"name": tc.Function.Name})
						}
					}
				}
				if chunk.Content != "" {
					if firstTokenAt.IsZero() {
						firstTokenAt = time.Now()
						emit(StreamEvent{Type: "status", Content: "streaming"})
					}
					fullReply.WriteString(chunk.Content)
					emit(StreamEvent{Type: "delta", Content: chunk.Content})
				}
			}
		} else if mv.Message != nil {
			recordUsage(mv.Message.ResponseMeta)
			if len(mv.Message.ToolCalls) > 0 {
				for _, tc := range mv.Message.ToolCalls {
					activeToolStarts[tc.Function.Name] = time.Now()
					emit(StreamEvent{Type: "tool_start", Tool: tc.Function.Name})
					emit(StreamEvent{Type: "status", Content: "tool:" + tc.Function.Name})
					toolLogs = append(toolLogs, map[string]string{"name": tc.Function.Name})
				}
			}
			if mv.Message.Content != "" {
				if firstTokenAt.IsZero() {
					firstTokenAt = time.Now()
					emit(StreamEvent{Type: "status", Content: "streaming"})
				}
				fullReply.WriteString(mv.Message.Content)
				emit(StreamEvent{Type: "delta", Content: mv.Message.Content})
			}
		}
	}

	replyStr := strings.TrimSpace(fullReply.String())
	if replyStr == "" {
		replyStr = "已完成处理。"
	}
	tcJSON, _ := json.Marshal(toolLogs)
	_, _ = a.store.AppendChatMessage(ctx, sessionID, "assistant", replyStr, tcJSON)

	bd := store.ContextBreakdown{
		System:      estimateTokens(instruction),
		Tools:       len(toolsList) * 95,
		Skills:      skillCount * 60,
		History:     historyTokens,
		ToolOutputs: toolOutputTokens,
	}
	if usageSource != "provider" {
		promptTokens = bd.System + bd.Tools + bd.Skills + bd.History + bd.ToolOutputs
		completionTokens = estimateTokens(replyStr)
		totalTokens = promptTokens + completionTokens
	} else if totalTokens == 0 {
		totalTokens = promptTokens + completionTokens
	}

	status := "ok"
	if runErrMsg != "" {
		status = "error"
	}
	a.finishAndSaveTelemetry(ctx, sessionID, roundIdx, meta.ModelID, meta.ContextWindow, status, startTime, firstTokenAt, promptTokens, completionTokens, cachedTokens, totalTokens, usageSource, bd, trace, runErrMsg, emit)
	emit(StreamEvent{Type: "done"})
	return nil
}

func (a *AgentService) finishAndSaveTelemetry(
	ctx context.Context,
	sessionID uuid.UUID,
	roundIdx int,
	modelName string,
	contextWindow int,
	status string,
	startTime time.Time,
	firstTokenAt time.Time,
	promptTokens, completionTokens, cachedTokens, totalTokens int,
	usageSource string,
	bd store.ContextBreakdown,
	trace []store.TraceStep,
	errMsg string,
	emit func(StreamEvent),
) {
	if contextWindow <= 0 {
		contextWindow = 128000
	}
	durMs := time.Since(startTime).Milliseconds()
	if durMs < 1 {
		durMs = 1
	}
	var ttftMs int64
	if !firstTokenAt.IsZero() {
		ttftMs = firstTokenAt.Sub(startTime).Milliseconds()
	} else {
		ttftMs = durMs
	}
	tokPerSec := 0.0
	if completionTokens > 0 && durMs > 0 {
		tokPerSec = float64(completionTokens) / (float64(durMs) / 1000.0)
	}
	tel := &store.ChatTelemetry{
		SessionID:        sessionID,
		RoundIndex:       roundIdx,
		ModelName:        modelName,
		Status:           status,
		PromptTokens:     promptTokens,
		CompletionTokens: completionTokens,
		CachedTokens:     cachedTokens,
		TotalTokens:      totalTokens,
		ContextWindow:    contextWindow,
		TTFTMs:           ttftMs,
		DurationMs:       durMs,
		TokPerSec:        tokPerSec,
		ToolSteps:        len(trace),
		UsageSource:      usageSource,
		Breakdown:        bd,
		Trace:            trace,
		ErrorMessage:     errMsg,
	}
	_ = a.store.AppendChatTelemetry(ctx, tel)
	_, summary, _ := a.store.ListChatTelemetry(ctx, sessionID)
	emit(StreamEvent{
		Type:      "telemetry",
		Telemetry: tel,
		Session:   &summary,
	})
}

func (a *AgentService) buildTools(ctx context.Context, ws *store.WorkspaceProfile, allowSelfExtend bool) ([]tool.BaseTool, error) {
	type searchVaultIn struct {
		Query string `json:"query" jsonschema:"required,description=搜索关键词或自然语言问题"`
		Kind  string `json:"kind,omitempty" jsonschema:"description=可选过滤：library 或 memory"`
	}
	searchTool, err := utils.InferTool("search_vault", "检索 Kairo 资料库和 Obsidian 记忆库中的相关内容", func(ctx context.Context, in searchVaultIn) (any, error) {
		hits, err := a.store.SearchDocuments(ctx, in.Query, in.Kind, "", 8)
		if err != nil {
			return nil, err
		}
		return map[string]any{"hits": hits}, nil
	})
	if err != nil {
		return nil, err
	}

	type listWSFilesIn struct {
		Query string `json:"query,omitempty" jsonschema:"description=可选文件名过滤关键词"`
	}
	listWSFilesTool, err := utils.InferTool("list_workspace_files", "列出当前工作区配置的内容读取目录中的文件并读取摘要", func(ctx context.Context, in listWSFilesIn) (any, error) {
		type fileEntry struct {
			Path string `json:"path"`
			Size int64  `json:"size"`
		}
		var out []fileEntry
		q := strings.ToLower(strings.TrimSpace(in.Query))
		for _, dir := range ws.ReadDirs {
			_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
				if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), ".") {
					return nil
				}
				if q != "" && !strings.Contains(strings.ToLower(p), q) {
					return nil
				}
				info, _ := d.Info()
				var sz int64
				if info != nil {
					sz = info.Size()
				}
				out = append(out, fileEntry{Path: filepath.ToSlash(p), Size: sz})
				if len(out) >= 40 {
					return filepath.SkipAll
				}
				return nil
			})
		}
		return map[string]any{"read_dirs": ws.ReadDirs, "files": out}, nil
	})
	if err != nil {
		return nil, err
	}

	type writeOutIn struct {
		Filename string `json:"filename" jsonschema:"required,description=输出文件名，例如 report.md"`
		Title    string `json:"title" jsonschema:"required,description=文档或报表标题"`
		Content  string `json:"content" jsonschema:"required,description=完整文本或 Markdown 内容"`
	}
	writeOutputTool, err := utils.InferTool("write_output_file", "将生成的文档或报表写入当前工作区的产出内容目录并登记到产出区", func(ctx context.Context, in writeOutIn) (any, error) {
		outDir := strings.TrimSpace(ws.OutputDir)
		if outDir == "" {
			outDir = filepath.Join(a.cfg.WorkspaceDir, "outputs")
		}
		if err := os.MkdirAll(outDir, 0o755); err != nil {
			return nil, err
		}
		base := filepath.Base(strings.TrimSpace(in.Filename))
		if base == "" || base == "." {
			base = "agent-output.md"
		}
		target := filepath.Join(outDir, base)
		if err := os.WriteFile(target, []byte(in.Content), 0o644); err != nil {
			return nil, err
		}
		rel := filepath.ToSlash(target)
		if r, rErr := filepath.Rel(a.cfg.WorkspaceDir, target); rErr == nil && !strings.HasPrefix(r, "..") {
			rel = filepath.ToSlash(r)
		}
		ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(base)), ".")
		if ext == "" {
			ext = "md"
		}
		rec := store.OutputRecord{
			ID:        uuid.New(),
			SkillID:   "agent",
			Title:     in.Title,
			RelPath:   rel,
			Format:    ext,
			Formats:   []string{ext},
			CreatedAt: time.Now(),
		}
		_ = a.store.CreateOutput(ctx, &rec)
		if a.onOutput != nil {
			a.onOutput(rec)
		}
		return map[string]any{"output_id": rec.ID, "path": target}, nil
	})
	if err != nil {
		return nil, err
	}

	type saveMemoryIn struct {
		Title   string   `json:"title" jsonschema:"required,description=记忆笔记标题（将保存为 memory/<title>.md）"`
		Content string   `json:"content" jsonschema:"required,description=Markdown 正文，可使用 [[其他笔记]] 建立双链"`
		Tags    []string `json:"tags,omitempty" jsonschema:"description=标签列表"`
	}
	saveMemoryTool, err := utils.InferTool("save_memory", "将重要结论或知识整理保存为类 Obsidian 双链 Markdown 记忆笔记", func(ctx context.Context, in saveMemoryIn) (any, error) {
		var sb strings.Builder
		if len(in.Tags) > 0 {
			sb.WriteString("---\ntags:\n")
			for _, t := range in.Tags {
				sb.WriteString("  - " + strings.TrimPrefix(t, "#") + "\n")
			}
			sb.WriteString("---\n\n")
		}
		sb.WriteString("# " + in.Title + "\n\n" + in.Content)
		doc, err := a.vault.SaveMemoryNote(ctx, in.Title, sb.String())
		if err != nil {
			return nil, err
		}
		return map[string]any{"saved_path": doc.RelPath, "doc_id": doc.ID}, nil
	})
	if err != nil {
		return nil, err
	}

	type calIn struct {
		Action   string `json:"action" jsonschema:"required,description=list | create | complete"`
		Title    string `json:"title,omitempty" jsonschema:"description=提醒或定时任务标题"`
		StartAt  string `json:"start_at,omitempty" jsonschema:"description=RFC3339 时间，如 2026-12-18T09:00:00+08:00"`
		CronExpr string `json:"cron_expr,omitempty" jsonschema:"description=5位 Cron 表达式，如 0 9 * * 1"`
		SkillID  string `json:"skill_id,omitempty" jsonschema:"description=关联自动检查的 Skill ID"`
		EventID  string `json:"event_id,omitempty" jsonschema:"description=complete 时传入事件 UUID"`
	}
	calTool, err := utils.InferTool("calendar_manage", "查询、创建或完成工作日历提醒与定时任务", func(ctx context.Context, in calIn) (any, error) {
		switch in.Action {
		case "list":
			return a.calendar.ListEvents(ctx)
		case "create":
			ev := &store.CalendarEvent{
				Title:    in.Title,
				Kind:     "reminder",
				CronExpr: in.CronExpr,
				SkillID:  in.SkillID,
				Status:   "active",
			}
			if in.SkillID != "" {
				ev.Kind = "skill_cron"
			}
			if in.StartAt != "" {
				if t, err := time.Parse(time.RFC3339, in.StartAt); err == nil {
					ev.StartAt = &t
				}
			}
			if err := a.calendar.CreateEvent(ctx, ev); err != nil {
				return nil, err
			}
			return ev, nil
		case "complete":
			id, err := uuid.Parse(in.EventID)
			if err != nil {
				return nil, err
			}
			return map[string]any{"ok": true}, a.calendar.CompleteEvent(ctx, id)
		default:
			return nil, fmt.Errorf("unknown action %s", in.Action)
		}
	})
	if err != nil {
		return nil, err
	}

	type skillIn struct {
		Action  string `json:"action" jsonschema:"required,description=status | run"`
		SkillID string `json:"skill_id,omitempty" jsonschema:"description=run 时指定 Skill ID"`
	}
	skillTool, err := utils.InferTool("skill_status_and_run", "查看各 Skill 文件收集槽位进度，或手动触发指定 Skill 工作流输出报表", func(ctx context.Context, in skillIn) (any, error) {
		if in.Action == "run" && in.SkillID != "" {
			return a.skills.TriggerSkill(ctx, in.SkillID)
		}
		return a.skills.ListSkillsWithStatus(ctx)
	})
	if err != nil {
		return nil, err
	}

	type listHarnessIn struct{}
	listHarnessTool, err := utils.InferTool("list_harness_plugins", "查看当前软件已安装及待审批的 Harness 模块扩展列表", func(ctx context.Context, _ listHarnessIn) (any, error) {
		return a.store.ListHarnessPlugins(ctx)
	})
	if err != nil {
		return nil, err
	}

	toolsList := []tool.BaseTool{searchTool, listWSFilesTool, writeOutputTool, saveMemoryTool, calTool, skillTool, listHarnessTool}

	if allowSelfExtend {
		type harnessIn struct {
			PluginJSON string `json:"plugin_json" jsonschema:"required,description=符合 Kairo Harness 规范的完整 plugin.json 字符串"`
		}
		harnessTool, err := utils.InferTool("propose_harness_plugin", "为 Kairo 提交一个可扩展的模块化功能插件草案（含侧边栏入口与 Apple UI Schema），进入待审批区", func(ctx context.Context, in harnessIn) (any, error) {
			p, err := a.harness.ProposeFromJSON(ctx, json.RawMessage(in.PluginJSON))
			if err != nil {
				return nil, err
			}
			return map[string]any{"status": "staging", "plugin_id": p.ID, "name": p.Name, "message": "已提交至 Harness 审批中心，等待用户确认启用。"}, nil
		})
		if err != nil {
			return nil, err
		}

		type createSkillIn struct {
			ID          string                `json:"id" jsonschema:"required,description=英文短横线 Skill ID，如 monthly-summary"`
			Name        string                `json:"name" jsonschema:"required,description=技能显示名称"`
			Description string                `json:"description" jsonschema:"required,description=用途说明"`
			TriggerMode string                `json:"trigger_mode,omitempty" jsonschema:"description=auto_when_full | ask_before_run | manual"`
			Slots       []store.SkillSlotSpec `json:"slots" jsonschema:"required,description=需要收集的文件槽位"`
			SkillMD     string                `json:"skill_md,omitempty" jsonschema:"description=SKILL.md 指令内容"`
		}
		createSkillTool, err := utils.InferTool("create_or_update_skill", "让 AI 自己为 Kairo 编排或拓展一个新的自动化收集技能（写入 workspace/skills/）", func(ctx context.Context, in createSkillIn) (any, error) {
			tm := in.TriggerMode
			if tm == "" {
				tm = "auto_when_full"
			}
			sk := &store.Skill{
				ID:          in.ID,
				Name:        in.Name,
				Description: in.Description,
				TriggerMode: tm,
				Cycle:       "ongoing",
				Slots:       in.Slots,
				Enabled:     true,
				SkillMD:     in.SkillMD,
			}
			saved, err := a.skills.SaveSkill(ctx, sk)
			if err != nil {
				return nil, err
			}
			return map[string]any{"skill_id": saved.ID, "name": saved.Name, "message": "新技能已加入 Kairo 技能编排区"}, nil
		})
		if err != nil {
			return nil, err
		}
		toolsList = append(toolsList, harnessTool, createSkillTool)
	}

	if a.harness != nil {
		toolsList = append(toolsList, a.harness.DynamicTools(ctx)...)
	}
	return toolsList, nil
}

func (a *AgentService) offlineReply(ctx context.Context, userText string, st store.AppSettings, ws *store.WorkspaceProfile) (string, []store.TraceStep) {
	t0 := time.Now()
	hits, _ := a.store.SearchDocuments(ctx, userText, "", "", 4)
	trace := []store.TraceStep{{
		Type:       "tool",
		Name:       "search_vault",
		Status:     "ok",
		DurationMs: time.Since(t0).Milliseconds(),
		Summary:    fmt.Sprintf("工作区「%s」命中 %d 条", ws.Name, len(hits)),
	}}
	var b strings.Builder
	b.WriteString("当前尚未配置在线 LLM API Key（Base URL: `" + st.LLMBaseURL + "`），已对当前工作区「**" + ws.Name + "**」执行本地即时检索：\n\n")
	if len(hits) == 0 {
		b.WriteString("- 资料库与记忆库暂无直接匹配项。\n")
	} else {
		for _, h := range hits {
			b.WriteString(fmt.Sprintf("- **%s** (`%s`)：%s\n", h.Title, h.RelPath, h.Snippet))
		}
	}
	b.WriteString("\n点击左下角「**设置**」填入 DeepSeek / OpenAI 兼容 API Key 后，即可启用完整 Eino ADK 多步推理与真实 Token/缓存监控。")
	return b.String(), trace
}

func estimateTokens(s string) int {
	if s == "" {
		return 0
	}
	// Rough multilingual estimate (~2.2 runes per token for mixed Chinese/English).
	n := utf8.RuneCountInString(s)
	tok := (n + 1) / 2
	if tok < 1 {
		return 1
	}
	return tok
}

func shortRunes(s string, max int) string {
	s = strings.TrimSpace(strings.ReplaceAll(s, "\n", " "))
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "..."
}
