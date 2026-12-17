package eino

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/cloudwego/eino/compose"
	"github.com/cloudwego/eino/schema"
	"github.com/google/uuid"

	"kairo/backend/internal/config"
	"kairo/backend/internal/exporter"
	"kairo/backend/internal/store"
	"kairo/backend/internal/vault"
)

func init() {
	schema.RegisterName[WorkflowState]("kairo_workflow_state")
	schema.RegisterName[WorkflowInput]("kairo_workflow_input")
	schema.RegisterName[WorkflowOutput]("kairo_workflow_output")
}

type WorkflowInput struct {
	RunID           string
	SkillID         string
	BatchID         string
	CustomTitle     string
	CustomBatchKey  string
	CustomOutputDir string
	CustomFormats   []string
	CustomDocs      []LoadedSlotDoc
}

type CustomRunOptions struct {
	Title            string
	BatchKey         string
	OutputDir        string
	Formats          []string
	Docs             []LoadedSlotDoc
	SuppressOnOutput bool
}

type LoadedSlotDoc struct {
	SlotKey string
	DocID   uuid.UUID
	Title   string
	RelPath string
	Content string
}

type WorkflowState struct {
	RunID         string
	Skill         store.Skill
	Batch         store.SkillBatch
	Docs          []LoadedSlotDoc
	StepOutputs   []string
	Markdown      string
	OutputTitle   string
	OutputDir     string
	OutputFormats []string
}

type WorkflowOutput struct {
	RunID    string
	OutputID uuid.UUID
	RelPath  string
	Formats  []string
	Summary  string
}

// WorkflowEngine compiles and runs Skill workflows via Eino compose.Workflow with PostgreSQL checkpoints.
type WorkflowEngine struct {
	cfg      config.Config
	store    *store.Store
	vault    *vault.Service
	cpStore  *PGCheckPointStore
	onOutput func(ctx context.Context, out store.OutputRecord, run store.WorkflowRun)
}

func NewWorkflowEngine(cfg config.Config, st *store.Store, v *vault.Service, onOutput func(ctx context.Context, out store.OutputRecord, run store.WorkflowRun)) *WorkflowEngine {
	return &WorkflowEngine{
		cfg:      cfg,
		store:    st,
		vault:    v,
		cpStore:  NewPGCheckPointStore(st),
		onOutput: onOutput,
	}
}

func (e *WorkflowEngine) buildRunnable(ctx context.Context) (compose.Runnable[WorkflowInput, WorkflowOutput], error) {
	wf := compose.NewWorkflow[WorkflowInput, WorkflowOutput]()

	wf.AddLambdaNode("load_inputs", compose.InvokableLambda(func(ctx context.Context, in WorkflowInput) (WorkflowState, error) {
		sk, err := e.store.GetSkill(ctx, in.SkillID)
		if err != nil || sk == nil {
			return WorkflowState{}, fmt.Errorf("skill %s not found", in.SkillID)
		}
		if b, err := os.ReadFile(filepath.Join(e.cfg.WorkspaceDir, filepath.FromSlash(sk.DirPath), "SKILL.md")); err == nil {
			sk.SkillMD = string(b)
		}
		var batch *store.SkillBatch
		var loaded []LoadedSlotDoc
		if len(in.CustomDocs) > 0 || in.CustomBatchKey != "" {
			batchKey := in.CustomBatchKey
			if batchKey == "" {
				batchKey = time.Now().Format("2006-01")
			}
			batch = &store.SkillBatch{
				SkillID:  sk.ID,
				BatchKey: batchKey,
			}
			loaded = make([]LoadedSlotDoc, 0, len(in.CustomDocs))
			for _, d := range in.CustomDocs {
				txt := d.Content
				if len([]rune(txt)) > 6000 {
					txt = string([]rune(txt)[:6000]) + "\n...(内容已截断)"
				}
				loaded = append(loaded, LoadedSlotDoc{
					SlotKey: d.SlotKey,
					DocID:   d.DocID,
					Title:   d.Title,
					RelPath: d.RelPath,
					Content: txt,
				})
			}
		} else {
			if bid, bErr := uuid.Parse(in.BatchID); bErr == nil {
				batch, err = e.store.GetBatchByID(ctx, bid)
			}
			if batch == nil {
				batch, err = e.store.GetOrCreateActiveBatch(ctx, sk.ID, time.Now().Format("2006-01"))
			}
			if err != nil || batch == nil {
				return WorkflowState{}, fmt.Errorf("batch not found: %v", err)
			}

			seen := map[uuid.UUID]bool{}
			for slotKey, ids := range batch.FilledSlots {
				for _, id := range ids {
					if seen[id] {
						continue
					}
					seen[id] = true
					doc, text, err := e.vault.ReadDocumentText(ctx, id)
					if err != nil || doc == nil {
						continue
					}
					if len([]rune(text)) > 6000 {
						text = string([]rune(text)[:6000]) + "\n...(内容已截断)"
					}
					loaded = append(loaded, LoadedSlotDoc{
						SlotKey: slotKey,
						DocID:   doc.ID,
						Title:   doc.Title,
						RelPath: doc.RelPath,
						Content: text,
					})
				}
			}
		}

		return WorkflowState{
			RunID:         in.RunID,
			Skill:         *sk,
			Batch:         *batch,
			Docs:          loaded,
			OutputTitle:   in.CustomTitle,
			OutputDir:     in.CustomOutputDir,
			OutputFormats: in.CustomFormats,
		}, nil
	})).AddInput(compose.START)

	wf.AddLambdaNode("analyze_steps", compose.InvokableLambda(func(ctx context.Context, st WorkflowState) (WorkflowState, error) {
		wasInterrupted, hasState, prevState := compose.GetInterruptState[WorkflowState](ctx)
		if wasInterrupted && hasState {
			st = prevState
		}

		cm, _, _ := NewChatModel(ctx, e.store, e.cfg)

		var sourceBundle strings.Builder
		for _, d := range st.Docs {
			sourceBundle.WriteString(fmt.Sprintf("### [%s] %s (%s)\n%s\n\n", d.SlotKey, d.Title, d.RelPath, d.Content))
		}

		steps := st.Skill.Workflow.Steps
		if len(steps) == 0 {
			steps = []store.WorkflowStepSpec{
				{ID: "synthesize", Title: "综合分析与报表生成", Instruction: "结合所有已收集文件与技能规范，输出结构化中文专业报表。"},
			}
		}

		startIdx := len(st.StepOutputs)
		for i := startIdx; i < len(steps); i++ {
			step := steps[i]
			if step.RequireApproval && !wasInterrupted {
				return st, compose.StatefulInterrupt(ctx, map[string]any{
					"step_id":    step.ID,
					"step_title": step.Title,
					"reason":     "该步骤配置了人工复核确认，请确认输入材料与中间结论后继续生成最终报表。",
				}, st)
			}
			wasInterrupted = false

			var stepText string
			if cm != nil {
				prompt := fmt.Sprintf(
					"你是 Kairo 智能报表分析引擎。\n当前技能：%s\n技能规范：\n%s\n\n当前步骤：%s\n步骤指令：%s\n\n已收集输入材料：\n%s\n\n请基于真实材料内容用清晰简洁的 Markdown 输出本步骤结果。",
					st.Skill.Name, st.Skill.SkillMD, step.Title, step.Instruction, sourceBundle.String(),
				)
				resp, err := cm.Generate(ctx, []*schema.Message{
					schema.SystemMessage("严格基于提供材料进行分析，不编造未出现的数据，结构清晰。"),
					schema.UserMessage(prompt),
				})
				if err == nil && resp != nil {
					stepText = resp.Content
				} else if err != nil {
					stepText = fmt.Sprintf("> 模型调用失败，已切换本地结构化汇总（%v）\n\n%s", err, buildDeterministicSummary(st.Skill, st.Docs, step))
				}
			} else {
				stepText = buildDeterministicSummary(st.Skill, st.Docs, step)
			}
			st.StepOutputs = append(st.StepOutputs, fmt.Sprintf("## %s\n\n%s", step.Title, stepText))
		}

		var report strings.Builder
		report.WriteString(fmt.Sprintf("# %s（%s）\n\n", st.Skill.Name, st.Batch.BatchKey))
		report.WriteString(strings.Join(st.StepOutputs, "\n\n---\n\n"))
		st.Markdown = report.String()
		return st, nil
	})).AddInput("load_inputs")

	wf.AddLambdaNode("render_report", compose.InvokableLambda(func(ctx context.Context, st WorkflowState) (WorkflowOutput, error) {
		var sources []exporter.SourceDocMeta
		var sourceIDs []uuid.UUID
		for _, d := range st.Docs {
			sources = append(sources, exporter.SourceDocMeta{Title: d.Title, RelPath: d.RelPath})
			if d.DocID != uuid.Nil {
				sourceIDs = append(sourceIDs, d.DocID)
			}
		}

		outDir := st.OutputDir
		if outDir == "" {
			outDir = st.Skill.Output.Dir
		}
		if outDir == "" {
			outDir = "outputs/" + st.Skill.ID
		}
		formats := st.OutputFormats
		if len(formats) == 0 {
			formats = st.Skill.Output.Formats
		}
		if len(formats) == 0 {
			formats = []string{"md", "html", "docx"}
		}

		title := st.OutputTitle
		if title == "" {
			title = fmt.Sprintf("%s · %s", st.Skill.Name, st.Batch.BatchKey)
		}
		art, err := exporter.Render(e.cfg.WorkspaceDir, exporter.RenderInput{
			OutputDir:   outDir,
			BaseName:    st.Skill.ID,
			Title:       title,
			SkillName:   st.Skill.Name,
			BatchKey:    st.Batch.BatchKey,
			Markdown:    st.Markdown,
			Sources:     sources,
			Formats:     formats,
			GeneratedAt: time.Now(),
		})
		if err != nil {
			return WorkflowOutput{}, err
		}

		runUUID, _ := uuid.Parse(st.RunID)
		rec := store.OutputRecord{
			ID:           uuid.New(),
			RunID:        &runUUID,
			SkillID:      st.Skill.ID,
			Title:        title,
			RelPath:      art.PrimaryRelPath,
			Format:       art.PrimaryFormat,
			Formats:      art.Formats,
			SourceDocIDs: sourceIDs,
			CreatedAt:    time.Now(),
		}
		if err := e.store.CreateOutput(ctx, &rec); err != nil {
			return WorkflowOutput{}, err
		}
		return WorkflowOutput{
			RunID:    st.RunID,
			OutputID: rec.ID,
			RelPath:  rec.RelPath,
			Formats:  rec.Formats,
			Summary:  fmt.Sprintf("已输出 %s（共引用 %d 份材料）", rec.Title, len(sourceIDs)),
		}, nil
	})).AddInput("analyze_steps")

	wf.AddEnd("render_report")
	return wf.Compile(ctx, compose.WithCheckPointStore(e.cpStore))
}

func (e *WorkflowEngine) RunSkill(ctx context.Context, sk store.Skill, batch *store.SkillBatch) (*store.WorkflowRun, error) {
	runID := uuid.New()
	cpID := "cp-" + runID.String()
	run := &store.WorkflowRun{
		ID:           runID,
		SkillID:      sk.ID,
		BatchID:      &batch.ID,
		Status:       "running",
		CheckpointID: cpID,
		StartedAt:    time.Now().UTC(),
	}
	if err := e.store.CreateWorkflowRun(ctx, run); err != nil {
		return nil, err
	}

	runnable, err := e.buildRunnable(ctx)
	if err != nil {
		now := time.Now().UTC()
		run.Status = "failed"
		run.ErrorMessage = err.Error()
		run.FinishedAt = &now
		_ = e.store.UpdateWorkflowRun(ctx, run)
		return run, err
	}

	out, err := runnable.Invoke(ctx, WorkflowInput{
		RunID:   runID.String(),
		SkillID: sk.ID,
		BatchID: batch.ID.String(),
	}, compose.WithCheckPointID(cpID))
	run, _, finErr := e.finalizeInvoke(ctx, run, batch, out, err, false)
	return run, finErr
}

// RunSkillWithCustomDocs executes a Skill workflow over an explicit list of documents (e.g. from a ReportGroup).
func (e *WorkflowEngine) RunSkillWithCustomDocs(ctx context.Context, sk store.Skill, opts CustomRunOptions) (*store.WorkflowRun, *store.OutputRecord, error) {
	runID := uuid.New()
	cpID := "cp-" + runID.String()
	run := &store.WorkflowRun{
		ID:           runID,
		SkillID:      sk.ID,
		Status:       "running",
		CheckpointID: cpID,
		StartedAt:    time.Now().UTC(),
	}
	if err := e.store.CreateWorkflowRun(ctx, run); err != nil {
		return nil, nil, err
	}

	runnable, err := e.buildRunnable(ctx)
	if err != nil {
		now := time.Now().UTC()
		run.Status = "failed"
		run.ErrorMessage = err.Error()
		run.FinishedAt = &now
		_ = e.store.UpdateWorkflowRun(ctx, run)
		return run, nil, err
	}

	out, err := runnable.Invoke(ctx, WorkflowInput{
		RunID:           runID.String(),
		SkillID:         sk.ID,
		CustomTitle:     opts.Title,
		CustomBatchKey:  opts.BatchKey,
		CustomOutputDir: opts.OutputDir,
		CustomFormats:   opts.Formats,
		CustomDocs:      opts.Docs,
	}, compose.WithCheckPointID(cpID))
	return e.finalizeInvoke(ctx, run, nil, out, err, opts.SuppressOnOutput)
}

func (e *WorkflowEngine) ResumeRun(ctx context.Context, runID uuid.UUID, feedback string) (*store.WorkflowRun, error) {
	run, err := e.store.GetWorkflowRun(ctx, runID)
	if err != nil || run == nil {
		return nil, fmt.Errorf("workflow run not found")
	}
	var batch *store.SkillBatch
	if run.BatchID != nil {
		batch, _ = e.store.GetOrCreateActiveBatch(ctx, run.SkillID, time.Now().Format("2006-01"))
	}
	runnable, err := e.buildRunnable(ctx)
	if err != nil {
		return nil, err
	}

	var interruptID string
	if len(run.InterruptInfo) > 0 {
		var meta map[string]any
		if json.Unmarshal(run.InterruptInfo, &meta) == nil {
			if id, ok := meta["interrupt_id"].(string); ok {
				interruptID = id
			}
		}
	}
	resumeCtx := ctx
	if interruptID != "" {
		resumeCtx = compose.ResumeWithData(ctx, interruptID, feedback)
	}

	out, err := runnable.Invoke(resumeCtx, WorkflowInput{
		RunID:   run.ID.String(),
		SkillID: run.SkillID,
	}, compose.WithCheckPointID(run.CheckpointID))
	resumed, _, finErr := e.finalizeInvoke(ctx, run, batch, out, err, false)
	return resumed, finErr
}

func (e *WorkflowEngine) finalizeInvoke(ctx context.Context, run *store.WorkflowRun, batch *store.SkillBatch, out WorkflowOutput, err error, suppressOnOutput bool) (*store.WorkflowRun, *store.OutputRecord, error) {
	if err != nil {
		if info, ok := compose.ExtractInterruptInfo(err); ok {
			payload := map[string]any{
				"contexts": info.InterruptContexts,
			}
			if len(info.InterruptContexts) > 0 {
				payload["interrupt_id"] = info.InterruptContexts[0].ID
				payload["info"] = info.InterruptContexts[0].Info
			}
			raw, _ := json.Marshal(payload)
			run.Status = "interrupted"
			run.InterruptInfo = raw
			_ = e.store.UpdateWorkflowRun(ctx, run)
			if batch != nil {
				batch.Status = "interrupted"
				_ = e.store.UpdateBatch(ctx, batch)
			}
			return run, nil, nil
		}
		now := time.Now().UTC()
		run.Status = "failed"
		run.ErrorMessage = err.Error()
		run.FinishedAt = &now
		_ = e.store.UpdateWorkflowRun(ctx, run)
		if batch != nil {
			batch.Status = "failed"
			_ = e.store.UpdateBatch(ctx, batch)
		}
		return run, nil, err
	}

	now := time.Now().UTC()
	run.Status = "completed"
	run.Summary = out.Summary
	run.FinishedAt = &now
	_ = e.store.UpdateWorkflowRun(ctx, run)
	if batch != nil {
		batch.Status = "completed"
		_ = e.store.UpdateBatch(ctx, batch)
	}

	var recPtr *store.OutputRecord
	if rec, gErr := e.store.GetOutput(ctx, out.OutputID); gErr == nil && rec != nil {
		recPtr = rec
		if !suppressOnOutput && e.onOutput != nil {
			e.onOutput(ctx, *rec, *run)
		}
	}
	return run, recPtr, nil
}

func buildDeterministicSummary(sk store.Skill, docs []LoadedSlotDoc, step store.WorkflowStepSpec) string {
	var b strings.Builder
	b.WriteString(fmt.Sprintf("> 未配置在线 LLM API Key，已使用本地离线结构化引擎执行步骤「%s」。在设置中填入 API Key 后可启用深度语义推理。\n\n", step.Title))
	b.WriteString(fmt.Sprintf("本环节共接入 **%d** 份已收集材料：\n\n", len(docs)))
	for _, d := range docs {
		preview := strings.TrimSpace(d.Content)
		runes := []rune(preview)
		if len(runes) > 320 {
			preview = string(runes[:320]) + "..."
		}
		b.WriteString(fmt.Sprintf("- **%s**（槽位 `%s` · `%s`）\n  - 摘要：%s\n", d.Title, d.SlotKey, d.RelPath, strings.ReplaceAll(preview, "\n", " ")))
	}
	if strings.TrimSpace(sk.SkillMD) != "" {
		b.WriteString("\n### 技能执行参考规范\n\n")
		runes := []rune(sk.SkillMD)
		if len(runes) > 400 {
			b.WriteString(string(runes[:400]) + "...")
		} else {
			b.WriteString(sk.SkillMD)
		}
	}
	return b.String()
}
