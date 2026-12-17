package eino

import (
	"context"
	"encoding/json"

	"github.com/cloudwego/eino/adk"
	"github.com/cloudwego/eino/adk/middlewares/summarization"
	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	"github.com/google/uuid"

	"kairo/backend/internal/textsearch"
)

// compressionState 记录本轮对话是否触发了上下文自动压缩，以及压缩后的摘要。
// ChatStream 在收尾时用它补充可观测轨迹（trace）与上下文占用估算。
type compressionState struct {
	compressed bool
	summary    string
}

// estimateMessageForContext 估算一条消息在上下文中的 token 占用（含工具调用参数）。
// 图片等多模态内容按固定 800 token 粗估，避免 base64 字符串被误算成海量文本。
func estimateMessageForContext(m *schema.Message) int {
	if m == nil {
		return 0
	}
	total := 6 // 角色与格式开销
	total += textsearch.EstimateTokens(m.Content)
	for _, tc := range m.ToolCalls {
		total += textsearch.EstimateTokens(tc.Function.Name) + textsearch.EstimateTokens(tc.Function.Arguments) + 4
	}
	for _, part := range m.UserInputMultiContent {
		if part.Type == schema.ChatMessagePartTypeText {
			total += textsearch.EstimateTokens(part.Text)
		} else {
			total += 800
		}
	}
	return total
}

// extractLatestSummaryText 从 summarization 中间件 finalize 后的消息列表里取出最新摘要。
// Eino 默认 finalize 会把摘要作为最后一条非 system 消息放回上下文。
func extractLatestSummaryText(msgs []*schema.Message) string {
	for i := len(msgs) - 1; i >= 0; i-- {
		m := msgs[i]
		if m == nil || m.Role == schema.System {
			continue
		}
		if m.Content != "" {
			return m.Content
		}
	}
	return ""
}

const contextSummaryInstruction = `请将以上个人助手对话压缩为结构化摘要，供后续轮次继续使用。必须保留：
1. 用户身份、偏好、称呼与明确约束；
2. 用户的目标、已确认的决定与重要事实；
3. 已执行工具得到、后续仍然有用的结论（包含文件标题、相对路径、产出位置）；
4. 尚未完成的任务、TODO 与下一步计划。
要求：使用简体中文 Markdown，精炼准确，不得编造，不要遗漏用户最新问题中的关键要求。`

// buildSummarizationMiddleware 使用 Eino 官方自带的 summarization 中间件，
// 在每轮模型调用前自动统计上下文 token；当超过模型上下文窗口的约 72% 时，
// 自动把较早的对话历史压缩成摘要并持久化到数据库（chat_sessions.context_summary），
// 下一轮只加载“摘要 + 摘要之后的新消息”，从而支持无限长的连续对话。
func (a *AgentService) buildSummarizationMiddleware(
	ctx context.Context,
	cm model.ToolCallingChatModel,
	sessionID uuid.UUID,
	lastLoadedMsgID int64,
	contextWindow int,
	systemPrompt string,
	toolCount int,
	emit func(StreamEvent),
) (adk.ChatModelAgentMiddleware, *compressionState, error) {
	state := &compressionState{}
	if contextWindow <= 0 {
		contextWindow = 128000
	}
	// 触发阈值：模型上下文窗口的 72%（给回答与工具输出预留空间）。
	triggerTokens := int(float64(contextWindow) * 0.72)
	if triggerTokens < 4000 {
		triggerTokens = 4000
	}
	// 系统提示词 + 工具定义本身会占掉固定开销；阈值必须高于这部分，
	// 否则摘要后仍超阈值会导致中间件反复压缩陷入循环。
	baseline := textsearch.EstimateTokens(systemPrompt) + toolCount*120
	if minTrigger := baseline + 1500; triggerTokens < minTrigger {
		triggerTokens = minTrigger
	}

	mw, err := summarization.New(ctx, &summarization.Config{
		Model: cm, // ChatModel 实现了 BaseModel[*schema.Message]，可直接用于生成摘要
		Trigger: &summarization.TriggerCondition{
			ContextTokens: triggerTokens,
		},
		// 自定义 token 计数器：按中文 1 token/字、英文 1 token/4 字符估算，比 Eino 默认的
		// “只信任上一条 assistant 的 usage”更适合本地估算与中文场景。
		TokenCounter: func(_ context.Context, in *summarization.TokenCounterInput) (int, error) {
			total := 0
			for _, m := range in.Messages {
				total += estimateMessageForContext(m)
			}
			for _, tl := range in.Tools {
				if tl == nil {
					continue
				}
				if b, err := json.Marshal(tl); err == nil {
					total += textsearch.EstimateTokens(string(b)) + 4
				}
			}
			return total, nil
		},
		UserInstruction: contextSummaryInstruction,
		// 摘要生成并替换上下文后，立即持久化到数据库，后续轮次无需重复压缩。
		Callback: func(cbCtx context.Context, before, after adk.ChatModelAgentState) error {
			summary := extractLatestSummaryText(after.Messages)
			if summary == "" {
				return nil
			}
			state.compressed = true
			state.summary = summary
			if lastLoadedMsgID > 0 {
				// 保存失败不影响本轮对话继续；下一轮最多再次触发一次压缩。
				_ = a.store.SaveChatContext(cbCtx, sessionID, summary, lastLoadedMsgID)
			}
			if emit != nil {
				emit(StreamEvent{Type: "status", Content: "context_compressed"})
			}
			return nil
		},
	})
	if err != nil {
		return nil, nil, err
	}
	return mw, state, nil
}
