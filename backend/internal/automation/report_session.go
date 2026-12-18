package automation

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"kairo/backend/internal/config"
	"kairo/backend/internal/eino"
	"kairo/backend/internal/exporter"
	"kairo/backend/internal/store"
)

type LiveToolStep struct {
	Name       string `json:"name"`
	Done       bool   `json:"done"`
	DurationMs int64  `json:"duration_ms,omitempty"`
}

type PendingInteraction struct {
	ID          string    `json:"id"`
	SessionID   string    `json:"session_id"`
	GroupID     string    `json:"group_id"`
	GroupName   string    `json:"group_name"`
	Kind        string    `json:"kind"` // tool_ask | followup
	Title       string    `json:"title"`
	Question    string    `json:"question"`
	Options     []string  `json:"options"`
	AllowCustom bool      `json:"allow_custom"`
	Placeholder string    `json:"placeholder,omitempty"`
	CreatedAt   time.Time `json:"created_at"`

	mu        sync.Mutex
	closed    bool
	answerCh  chan string
	cancelRun context.CancelFunc
	group     store.ReportGroup
	skill     store.Skill
	docs      []eino.LoadedSlotDoc
	periodKey string
	reason    string
}

type LiveSessionState struct {
	SessionID          string              `json:"session_id"`
	GroupID            string              `json:"group_id,omitempty"`
	GroupName          string              `json:"group_name,omitempty"`
	Streaming          bool                `json:"streaming"`
	Status             string              `json:"status"` // idle | thinking | streaming | waiting_input | done | error
	ThinkingContent    string              `json:"thinking_content"`
	LiveContent        string              `json:"live_content"`
	ActiveTools        []LiveToolStep      `json:"active_tools"`
	PendingInteraction *PendingInteraction `json:"pending_interaction,omitempty"`
}

type ReportGroupRunStart struct {
	SessionID string `json:"session_id"`
	GroupID   string `json:"group_id"`
	GroupName string `json:"group_name"`
	Status    string `json:"status"`
}

func (s *Service) StartReportGroupSession(ctx context.Context, groupID uuid.UUID, triggerReason string) (*ReportGroupRunStart, error) {
	g, err := s.store.GetReportGroup(ctx, groupID)
	if err != nil || g == nil {
		return nil, fmt.Errorf("报表产出组不存在")
	}
	sk, err := s.store.GetSkill(ctx, g.SkillID)
	if err != nil || sk == nil {
		return nil, fmt.Errorf("引用的技能 %s 不存在", g.SkillID)
	}
	if b, err := os.ReadFile(filepath.Join(s.workspaceDir, filepath.FromSlash(sk.DirPath), "SKILL.md")); err == nil {
		sk.SkillMD = string(b)
	}

	now := time.Now()
	periodKey := now.Format("2006-01")
	if g.CollectionTaskID != nil {
		if ct, _ := s.store.GetCollectionTask(ctx, *g.CollectionTaskID); ct != nil {
			periodKey = CurrentPeriodKey(*ct, now)
		}
	}

	docs, err := s.collectGroupDocs(ctx, *g, periodKey)
	if err != nil {
		_ = s.store.UpdateReportGroupSession(ctx, g.ID, g.LastSessionID, "failed", err.Error(), now.UTC())
		return nil, err
	}
	if len(docs) == 0 {
		msg := "未找到可引用的文件，请先上传或配置引用来源"
		_ = s.store.UpdateReportGroupSession(ctx, g.ID, g.LastSessionID, "failed", msg, now.UTC())
		if s.emit != nil {
			s.emit("report_group.updated", g)
		}
		return nil, fmt.Errorf("%s", msg)
	}

	if strings.TrimSpace(triggerReason) == "" {
		triggerReason = "手动执行生成"
	}

	sessTitle := fmt.Sprintf("报表生成 · %s (%s)", g.Name, periodKey)
	sess, err := s.store.CreateChatSessionWithMeta(ctx, sessTitle, "报表产出", "default")
	if err != nil {
		return nil, fmt.Errorf("创建报表思考会话失败: %w", err)
	}

	_ = s.store.UpdateReportGroupSession(ctx, g.ID, &sess.ID, "running", triggerReason, now.UTC())
	g.LastSessionID = &sess.ID
	g.LastStatus = "running"
	g.LastTriggerReason = triggerReason

	s.liveMu.Lock()
	s.liveSessions[sess.ID.String()] = &LiveSessionState{
		SessionID:   sess.ID.String(),
		GroupID:     g.ID.String(),
		GroupName:   g.Name,
		Streaming:   true,
		Status:      "thinking",
		ActiveTools: []LiveToolStep{},
	}
	s.liveMu.Unlock()

	if s.emit != nil {
		s.emit("report_group.updated", g)
		s.emit("chat_sessions.updated", sess)
	}

	prompt := buildReportSessionPrompt(s.workspaceDir, *g, *sk, docs, periodKey, triggerReason)
	gCopy := *g
	skCopy := *sk

	go func() {
		runCtx, cancel := context.WithTimeout(context.Background(), 35*time.Minute)
		defer cancel()
		s.runReportSessionTurn(runCtx, cancel, gCopy, skCopy, docs, periodKey, triggerReason, sess.ID, prompt)
	}()

	return &ReportGroupRunStart{
		SessionID: sess.ID.String(),
		GroupID:   g.ID.String(),
		GroupName: g.Name,
		Status:    "running",
	}, nil
}

func (s *Service) runReportSessionTurn(
	ctx context.Context,
	cancelRun context.CancelFunc,
	g store.ReportGroup,
	sk store.Skill,
	docs []eino.LoadedSlotDoc,
	periodKey, triggerReason string,
	sessionID uuid.UUID,
	userPrompt string,
) {
	sid := sessionID.String()

	// Check if an online LLM is configured; if not, fall back gracefully to deterministic WorkflowEngine.
	cm, meta, _ := eino.ResolveActiveModel(ctx, s.store, config.Config{WorkspaceDir: s.workspaceDir}, "", "", "")
	if s.agent == nil || cm == nil {
		_, _ = s.store.AppendChatMessage(ctx, sessionID, "user", userPrompt, nil)
		title := fmt.Sprintf("%s · %s", g.Name, periodKey)
		_, outRec, runErr := s.workflow.RunSkillWithCustomDocs(ctx, sk, eino.CustomRunOptions{
			Title:            title,
			BatchKey:         periodKey,
			OutputDir:        g.OutputDir,
			Formats:          g.OutputFormats,
			Docs:             docs,
			SuppressOnOutput: true,
		})
		if runErr != nil {
			errMsg := fmt.Sprintf("生成失败：%v", runErr)
			_, _ = s.store.AppendChatMessage(ctx, sessionID, "assistant", errMsg, nil)
			_ = s.store.UpdateReportGroupSession(ctx, g.ID, &sessionID, "failed", errMsg, time.Now().UTC())
			s.finishLiveSession(sid, g.ID.String(), g.Name, "error", "")
			return
		}
		if outRec != nil {
			doneMsg := fmt.Sprintf("已按「%s」使用本地结构化引擎生成报表：%s（路径：`%s`）。", sk.Name, outRec.Title, outRec.RelPath)
			_, _ = s.store.AppendChatMessage(ctx, sessionID, "assistant", doneMsg, nil)
			s.finalizeReportOutput(ctx, g, periodKey, triggerReason, outRec)
		}
		s.finishLiveSession(sid, g.ID.String(), g.Name, "done", "")
		return
	}

	s.liveMu.Lock()
	st, exists := s.liveSessions[sid]
	if !exists {
		st = &LiveSessionState{
			SessionID:   sid,
			GroupID:     g.ID.String(),
			GroupName:   g.Name,
			ActiveTools: []LiveToolStep{},
		}
		s.liveSessions[sid] = st
	}
	st.Streaming = true
	st.Status = "thinking"
	st.ThinkingContent = ""
	st.LiveContent = ""
	st.ActiveTools = []LiveToolStep{}
	st.PendingInteraction = nil
	s.liveMu.Unlock()

	var capturedMu sync.Mutex
	var capturedOutput *store.OutputRecord
	var fullReply strings.Builder

	targetFormats := g.OutputFormats
	if len(targetFormats) == 0 {
		targetFormats = []string{"md", "html", "docx"}
	}
	var formatTips strings.Builder
	for _, f := range targetFormats {
		switch strings.ToLower(strings.TrimSpace(f)) {
		case "xlsx":
			formatTips.WriteString("\n- 需要导出 XLSX 表格：请务必在正文/输出中包含标准的 Markdown 表格（| 列1 | 列2 | ...），每个表格上方写 `## 工作表名称`，系统将自动转换为多 Sheet 的 Excel 表格。")
		case "pptx", "ppt":
			formatTips.WriteString("\n- 需要导出 PPTX 汇报材料：请使用 `## 章节标题` 划分每一页核心内容，配合精炼要点列表（`- 要点`）和简洁汇总表格，系统将自动分页排版为 16:9 演示文稿。")
		}
	}

	extraInst := fmt.Sprintf(`你正在执行 Kairo「报表产出组：%s」的自动化生成任务（当前周期：%s，引用技能：%s，目标导出格式：%s）。
请严格遵循以下协作原则：
1. 若技能规范（SKILL.md）存在多种方案（如方案 A / 方案 B）、需要确认口径、或输入材料有缺漏需要用户决定处理方式，必须先调用 ask_user 工具弹出交互框让用户选择或补充，禁止自行猜测。
2. ask_user 返回用户选择后，立即按要求处理材料，并调用 write_output_file 工具输出完整 Markdown 报表（使用 .md 后缀写入完整结构化内容，系统会自动同步渲染为全部目标格式）。%s
3. 思考过程保持条理清晰，输出真实材料中的数据，不编造不存在的记录。`, g.Name, periodKey, sk.Name, strings.Join(targetFormats, ", "), formatTips.String())

	opts := eino.ChatOptions{
		WorkspaceID:               "default",
		ProviderID:                meta.Settings.ActiveProviderID,
		ModelID:                   meta.Settings.ActiveModelID,
		ReasoningEffort:           meta.Settings.ReasoningEffort,
		Mode:                      "standard",
		Permission:                "workspace",
		ExtraInstruction:          extraInst,
		MaxIterations:             50,
		SuppressGlobalOutputToast: true,
		OnTurnOutput: func(rec store.OutputRecord) {
			capturedMu.Lock()
			if capturedOutput == nil {
				rCopy := rec
				capturedOutput = &rCopy
			}
			capturedMu.Unlock()
		},
		AskUser: func(askCtx context.Context, req eino.AskUserRequest) (string, error) {
			if req.Options == nil {
				req.Options = []string{}
			}
			title := strings.TrimSpace(req.Title)
			if title == "" {
				title = fmt.Sprintf("%s · 需要你确认", g.Name)
			}
			inter := &PendingInteraction{
				ID:          uuid.NewString(),
				SessionID:   sid,
				GroupID:     g.ID.String(),
				GroupName:   g.Name,
				Kind:        "tool_ask",
				Title:       title,
				Question:    req.Question,
				Options:     req.Options,
				AllowCustom: req.AllowCustom,
				Placeholder: req.Placeholder,
				CreatedAt:   time.Now().UTC(),
				answerCh:    make(chan string, 1),
				cancelRun:   cancelRun,
				group:       g,
				skill:       sk,
				docs:        docs,
				periodKey:   periodKey,
				reason:      triggerReason,
			}

			s.registerInteraction(inter)
			_ = s.store.UpdateReportGroupSession(askCtx, g.ID, &sessionID, "waiting_input", "等待用户交互确认", time.Now().UTC())
			g.LastStatus = "waiting_input"
			if s.emit != nil {
				s.emit("report_group.updated", g)
				s.emit("interaction.required", inter)
			}
			if s.notify != nil {
				s.notify(title, inter.Question)
			}

			select {
			case ans, ok := <-inter.answerCh:
				s.clearLiveInteraction(sid)
				_ = s.store.UpdateReportGroupSession(askCtx, g.ID, &sessionID, "running", triggerReason, time.Now().UTC())
				g.LastStatus = "running"
				if s.emit != nil {
					s.emit("report_group.updated", g)
				}
				if !ok {
					return "", fmt.Errorf("用户取消了本次交互")
				}
				return ans, nil
			case <-askCtx.Done():
				s.removeInteraction(inter.ID)
				s.clearLiveInteraction(sid)
				return "", askCtx.Err()
			}
		},
	}

	var streamErrMsg string
	err := s.agent.ChatStream(ctx, sessionID, opts, userPrompt, func(ev eino.StreamEvent) {
		if ev.Type == "delta" && ev.Content != "" {
			fullReply.WriteString(ev.Content)
		} else if ev.Type == "error" && ev.Content != "" {
			streamErrMsg = ev.Content
		} else if ev.Type == "telemetry" && ev.Telemetry != nil && ev.Telemetry.Status == "error" && ev.Telemetry.ErrorMessage != "" {
			streamErrMsg = ev.Telemetry.ErrorMessage
		}
		s.applyLiveEvent(sid, g.ID.String(), g.Name, ev)
	})

	if err != nil {
		_ = s.store.UpdateReportGroupSession(context.Background(), g.ID, &sessionID, "failed", err.Error(), time.Now().UTC())
		s.finishLiveSession(sid, g.ID.String(), g.Name, "error", err.Error())
		if s.emit != nil {
			s.emit("report_group.updated", g)
		}
		return
	}

	replyStr := strings.TrimSpace(fullReply.String())
	capturedMu.Lock()
	outRec := capturedOutput
	capturedMu.Unlock()

	if outRec == nil && (streamErrMsg != "" || strings.HasPrefix(replyStr, "[执行遇到错误：")) {
		errMsg := streamErrMsg
		if errMsg == "" {
			errMsg = replyStr
		}
		_ = s.store.UpdateReportGroupSession(context.Background(), g.ID, &sessionID, "failed", errMsg, time.Now().UTC())
		s.finishLiveSession(sid, g.ID.String(), g.Name, "error", errMsg)
		if s.emit != nil {
			s.emit("report_group.updated", g)
		}
		return
	}

	if outRec != nil {
		// If the agent wrote a Markdown report and the group configured multiple/specific target formats (e.g. xlsx/pptx),
		// render all requested formats via exporter.Render so every format is downloadable.
		if strings.EqualFold(outRec.Format, "md") && len(targetFormats) > 0 {
			if rawMD, rErr := os.ReadFile(filepath.Join(s.workspaceDir, filepath.FromSlash(outRec.RelPath))); rErr == nil && len(rawMD) > 0 {
				if expanded := s.renderGroupRecord(context.Background(), g, sk, docs, periodKey, string(rawMD)); expanded != nil {
					outRec = expanded
				}
			}
		}
		s.finalizeReportOutput(context.Background(), g, periodKey, triggerReason, outRec)
		s.finishLiveSession(sid, g.ID.String(), g.Name, "done", "")
		return
	}

	// Fallback if model asked a question in plain text instead of calling ask_user tool.
	if looksLikeQuestion(replyStr) {
		optsList := extractQuestionOptions(replyStr)
		inter := &PendingInteraction{
			ID:          uuid.NewString(),
			SessionID:   sid,
			GroupID:     g.ID.String(),
			GroupName:   g.Name,
			Kind:        "followup",
			Title:       fmt.Sprintf("%s · AI 需要你的回复", g.Name),
			Question:    replyStr,
			Options:     optsList,
			AllowCustom: true,
			Placeholder: "输入你的选择或补充说明，提交后 AI 将继续生成报表...",
			CreatedAt:   time.Now().UTC(),
			group:       g,
			skill:       sk,
			docs:        docs,
			periodKey:   periodKey,
			reason:      triggerReason,
		}
		s.registerInteraction(inter)
		_ = s.store.UpdateReportGroupSession(context.Background(), g.ID, &sessionID, "waiting_input", "等待用户回复 AI 提问", time.Now().UTC())
		g.LastStatus = "waiting_input"
		s.finishLiveSession(sid, g.ID.String(), g.Name, "done", "")
		if s.emit != nil {
			s.emit("report_group.updated", g)
			s.emit("interaction.required", inter)
		}
		if s.notify != nil {
			s.notify(inter.Title, "请在 Kairo 弹窗中选择方案或补充说明")
		}
		return
	}

	// If model produced the report directly in markdown without calling write_output_file, render & save it.
	if replyStr != "" {
		if rec := s.renderGroupRecord(context.Background(), g, sk, docs, periodKey, replyStr); rec != nil {
			s.finalizeReportOutput(context.Background(), g, periodKey, triggerReason, rec)
		}
	}

	s.finishLiveSession(sid, g.ID.String(), g.Name, "done", "")
}

func (s *Service) renderGroupRecord(
	ctx context.Context,
	g store.ReportGroup,
	sk store.Skill,
	docs []eino.LoadedSlotDoc,
	periodKey, markdown string,
) *store.OutputRecord {
	outDir := g.OutputDir
	if outDir == "" {
		outDir = sk.Output.Dir
	}
	if outDir == "" {
		outDir = "outputs/" + sk.ID
	}
	fmts := g.OutputFormats
	if len(fmts) == 0 {
		fmts = []string{"md", "html", "docx"}
	}
	var sources []exporter.SourceDocMeta
	var sourceIDs []uuid.UUID
	for _, d := range docs {
		sources = append(sources, exporter.SourceDocMeta{Title: d.Title, RelPath: d.RelPath})
		if d.DocID != uuid.Nil {
			sourceIDs = append(sourceIDs, d.DocID)
		}
	}
	title := fmt.Sprintf("%s · %s", g.Name, periodKey)
	art, rErr := exporter.Render(s.workspaceDir, exporter.RenderInput{
		OutputDir:   outDir,
		BaseName:    sk.ID,
		Title:       title,
		SkillName:   sk.Name,
		BatchKey:    periodKey,
		Markdown:    markdown,
		Sources:     sources,
		Formats:     fmts,
		GeneratedAt: time.Now(),
	})
	if rErr != nil {
		return nil
	}
	rec := store.OutputRecord{
		ID:           uuid.New(),
		SkillID:      sk.ID,
		Title:        title,
		RelPath:      art.PrimaryRelPath,
		Format:       art.PrimaryFormat,
		Formats:      art.Formats,
		SourceDocIDs: sourceIDs,
		CreatedAt:    time.Now(),
	}
	if s.store.CreateOutput(ctx, &rec) != nil {
		return nil
	}
	return &rec
}

// --- Live State & Interaction APIs ---

func (s *Service) GetLiveSession(sessionID string) LiveSessionState {
	s.liveMu.RLock()
	defer s.liveMu.RUnlock()
	if st, ok := s.liveSessions[sessionID]; ok && st != nil {
		tools := make([]LiveToolStep, len(st.ActiveTools))
		copy(tools, st.ActiveTools)
		copySt := *st
		copySt.ActiveTools = tools
		return copySt
	}
	return LiveSessionState{
		SessionID:   sessionID,
		Streaming:   false,
		Status:      "idle",
		ActiveTools: []LiveToolStep{},
	}
}

func (s *Service) ListPendingInteractions() []PendingInteraction {
	s.liveMu.RLock()
	defer s.liveMu.RUnlock()
	out := make([]PendingInteraction, 0, len(s.interactions))
	for _, inter := range s.interactions {
		if inter == nil {
			continue
		}
		cp := *inter
		if cp.Options == nil {
			cp.Options = []string{}
		}
		out = append(out, cp)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out
}

func (s *Service) ReplyInteraction(ctx context.Context, id, answer string) error {
	answer = strings.TrimSpace(answer)
	if answer == "" {
		return fmt.Errorf("请输入回复或选择一个选项")
	}

	s.liveMu.Lock()
	inter, ok := s.interactions[id]
	if ok {
		delete(s.interactions, id)
	}
	s.liveMu.Unlock()

	if !ok || inter == nil {
		return fmt.Errorf("该交互请求已处理或已失效")
	}

	if s.emit != nil {
		s.emit("interaction.resolved", map[string]string{"id": id, "session_id": inter.SessionID})
	}

	if inter.Kind == "tool_ask" {
		inter.mu.Lock()
		if !inter.closed && inter.answerCh != nil {
			inter.answerCh <- answer
			inter.closed = true
		}
		inter.mu.Unlock()
		return nil
	}

	// Follow-up mode: launch the next turn in the same session with user's answer.
	sidUUID, err := uuid.Parse(inter.SessionID)
	if err != nil {
		return err
	}
	_ = s.store.UpdateReportGroupSession(ctx, inter.group.ID, &sidUUID, "running", inter.reason, time.Now().UTC())
	if s.emit != nil {
		s.emit("report_group.updated", inter.group)
	}
	go func() {
		runCtx, cancel := context.WithTimeout(context.Background(), 35*time.Minute)
		defer cancel()
		s.runReportSessionTurn(runCtx, cancel, inter.group, inter.skill, inter.docs, inter.periodKey, inter.reason, sidUUID, answer)
	}()
	return nil
}

func (s *Service) CancelInteraction(ctx context.Context, id string) error {
	s.liveMu.Lock()
	inter, ok := s.interactions[id]
	if ok {
		delete(s.interactions, id)
	}
	s.liveMu.Unlock()
	if !ok || inter == nil {
		return nil
	}

	inter.mu.Lock()
	if !inter.closed && inter.answerCh != nil {
		close(inter.answerCh)
		inter.closed = true
	}
	inter.mu.Unlock()

	if inter.cancelRun != nil {
		inter.cancelRun()
	}
	s.clearLiveInteraction(inter.SessionID)
	s.finishLiveSession(inter.SessionID, inter.GroupID, inter.GroupName, "done", "")
	if gid, err := uuid.Parse(inter.GroupID); err == nil {
		_ = s.store.UpdateReportGroupSession(ctx, gid, nil, "paused", "用户已取消交互", time.Now().UTC())
		if g, _ := s.store.GetReportGroup(ctx, gid); g != nil && s.emit != nil {
			s.emit("report_group.updated", g)
		}
	}
	if s.emit != nil {
		s.emit("interaction.resolved", map[string]string{"id": id, "session_id": inter.SessionID})
	}
	return nil
}

// --- Internal Live State Helpers ---

func (s *Service) registerInteraction(inter *PendingInteraction) {
	s.liveMu.Lock()
	s.interactions[inter.ID] = inter
	if st, ok := s.liveSessions[inter.SessionID]; ok && st != nil {
		st.Status = "waiting_input"
		st.PendingInteraction = inter
	}
	s.liveMu.Unlock()
}

func (s *Service) clearLiveInteraction(sessionID string) {
	s.liveMu.Lock()
	if st, ok := s.liveSessions[sessionID]; ok && st != nil {
		st.PendingInteraction = nil
		if st.Streaming {
			st.Status = "thinking"
		}
	}
	s.liveMu.Unlock()
}

func (s *Service) removeInteraction(id string) {
	s.liveMu.Lock()
	delete(s.interactions, id)
	s.liveMu.Unlock()
}

func (s *Service) applyLiveEvent(sessionID, groupID, groupName string, ev eino.StreamEvent) {
	s.liveMu.Lock()
	st, ok := s.liveSessions[sessionID]
	if ok && st != nil {
		switch ev.Type {
		case "status":
			if ev.Content != "" {
				st.Status = ev.Content
			}
		case "thinking":
			st.ThinkingContent += ev.Content
		case "delta":
			st.LiveContent += ev.Content
		case "tool_start":
			if ev.Tool != "" {
				st.ActiveTools = append(st.ActiveTools, LiveToolStep{Name: ev.Tool})
			}
		case "tool_end":
			if ev.Tool != "" {
				matched := false
				for i := len(st.ActiveTools) - 1; i >= 0; i-- {
					if st.ActiveTools[i].Name == ev.Tool && !st.ActiveTools[i].Done {
						st.ActiveTools[i].Done = true
						st.ActiveTools[i].DurationMs = ev.Duration
						matched = true
						break
					}
				}
				if !matched {
					st.ActiveTools = append(st.ActiveTools, LiveToolStep{Name: ev.Tool, Done: true, DurationMs: ev.Duration})
				}
			}
		}
	}
	s.liveMu.Unlock()

	if s.emit != nil && ev.Type != "done" {
		s.emit("session.live", map[string]any{
			"session_id": sessionID,
			"group_id":   groupID,
			"group_name": groupName,
			"event":      ev,
		})
	}
}

func (s *Service) finishLiveSession(sessionID, groupID, groupName, status, errMsg string) {
	s.liveMu.Lock()
	if st, ok := s.liveSessions[sessionID]; ok && st != nil {
		st.Streaming = false
		st.Status = status
		st.PendingInteraction = nil
	}
	s.liveMu.Unlock()

	if s.emit != nil {
		ev := eino.StreamEvent{Type: "done"}
		if status == "error" && errMsg != "" {
			ev = eino.StreamEvent{Type: "error", Content: errMsg}
		}
		s.emit("session.live", map[string]any{
			"session_id": sessionID,
			"group_id":   groupID,
			"group_name": groupName,
			"event":      ev,
		})
		if status == "error" {
			s.emit("session.live", map[string]any{
				"session_id": sessionID,
				"group_id":   groupID,
				"group_name": groupName,
				"event":      eino.StreamEvent{Type: "done"},
			})
		}
	}
}

func buildReportSessionPrompt(workspaceDir string, g store.ReportGroup, sk store.Skill, docs []eino.LoadedSlotDoc, periodKey, triggerReason string) string {
	var b strings.Builder
	b.WriteString(fmt.Sprintf("请执行报表产出组「%s」（周期：%s，触发原因：%s）。\n\n", g.Name, periodKey, triggerReason))
	b.WriteString(fmt.Sprintf("### 引用技能：%s (`%s`)\n", sk.Name, sk.ID))
	dirRel := sk.DirPath
	if dirRel == "" {
		dirRel = "skills/" + sk.ID
	}
	skillAbsDir := filepath.Join(workspaceDir, filepath.FromSlash(dirRel))
	var companionFiles []string
	_ = filepath.WalkDir(skillAbsDir, func(p string, d fs.DirEntry, wErr error) error {
		if wErr != nil || p == skillAbsDir || d.IsDir() || strings.HasPrefix(d.Name(), ".") {
			if wErr == nil && d != nil && d.IsDir() && (strings.HasPrefix(d.Name(), ".") || d.Name() == "__pycache__") && p != skillAbsDir {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(skillAbsDir, p)
		if err != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		low := strings.ToLower(relSlash)
		if low == "manifest.yaml" || low == "manifest.yml" || low == "skill.md" {
			return nil
		}
		companionFiles = append(companionFiles, relSlash)
		return nil
	})
	sort.Strings(companionFiles)
	b.WriteString(fmt.Sprintf("技能目录：`%s`（相对工作区：`%s`）\n", filepath.ToSlash(skillAbsDir), dirRel))
	if len(companionFiles) > 0 {
		b.WriteString("技能附带文件（可通过 `read_file` 查看或通过 `execute` 运行脚本）：\n")
		for _, cf := range companionFiles {
			b.WriteString(fmt.Sprintf("- `%s/%s`\n", dirRel, cf))
		}
		b.WriteString("\n")
	}
	if strings.TrimSpace(sk.SkillMD) != "" {
		b.WriteString("#### 技能规范 (SKILL.md)\n")
		b.WriteString(sk.SkillMD)
		b.WriteString("\n\n")
	}
	if len(sk.Workflow.Steps) > 0 {
		b.WriteString("#### 预设处理步骤\n")
		for i, st := range sk.Workflow.Steps {
			b.WriteString(fmt.Sprintf("%d. **%s**：%s\n", i+1, st.Title, st.Instruction))
		}
		b.WriteString("\n")
	}
	b.WriteString(fmt.Sprintf("### 已收集输入文件（共 %d 份）\n", len(docs)))
	for i, d := range docs {
		preview := strings.TrimSpace(d.Content)
		runes := []rune(preview)
		if len(runes) > 1500 {
			preview = string(runes[:1500]) + "\n...(内容已截断，需要全文可使用 read_document 工具读取)"
		}
		b.WriteString(fmt.Sprintf("#### %d. %s (`%s`)\n%s\n\n", i+1, d.Title, d.RelPath, preview))
	}
	b.WriteString("请开始处理：如果需要用户确认方案（如方案 A/B 或处理口径）或补充信息，请先调用 `ask_user` 工具向用户提问；条件明确后请调用 `write_output_file` 生成最终报表。")
	return b.String()
}

var (
	planOptionRe   = regexp.MustCompile(`(?m)^(?:\s*[-*•]?\s*\*{0,2})(方案\s*[A-Za-z0-9]+[^：\n:]*[:：][^\n]+)`)
	bulletOptionRe = regexp.MustCompile(`(?m)^\s*(?:\d+[.、\)]|[-*])\s+\*{0,2}([^\n*]{2,48})\*{0,2}(?:[:：]\s*([^\n]{0,60}))?`)
)

func looksLikeQuestion(text string) bool {
	t := strings.TrimSpace(text)
	if t == "" {
		return false
	}
	// Strong signal: ends with question mark or contains explicit choice / confirmation prompts.
	lastChunk := t
	runes := []rune(t)
	if len(runes) > 260 {
		lastChunk = string(runes[len(runes)-260:])
	}
	if strings.Contains(lastChunk, "？") || strings.Contains(lastChunk, "?") {
		return true
	}
	keywords := []string{"请选择", "请确认", "请问", "请提供", "采用哪种", "使用哪种", "需要你确认", "回复你的选择"}
	for _, kw := range keywords {
		if strings.Contains(t, kw) {
			return true
		}
	}
	return false
}

func extractQuestionOptions(text string) []string {
	seen := map[string]bool{}
	opts := make([]string, 0)
	add := func(s string) {
		s = strings.TrimSpace(strings.Trim(s, "*`"))
		if s == "" || seen[s] {
			return
		}
		seen[s] = true
		opts = append(opts, s)
	}

	for _, m := range planOptionRe.FindAllStringSubmatch(text, 6) {
		if len(m) > 1 {
			add(m[1])
		}
	}
	if len(opts) > 0 {
		return opts
	}

	if looksLikeQuestion(text) {
		for _, m := range bulletOptionRe.FindAllStringSubmatch(text, 5) {
			if len(m) > 1 {
				cand := strings.TrimSpace(m[1])
				if len(m) > 2 && strings.TrimSpace(m[2]) != "" {
					cand += "：" + strings.TrimSpace(m[2])
				}
				if len([]rune(cand)) <= 64 {
					add(cand)
				}
			}
		}
	}
	return opts
}
