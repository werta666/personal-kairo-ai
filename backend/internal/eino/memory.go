package eino

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cloudwego/eino/components/model"
	"github.com/cloudwego/eino/schema"
	"github.com/google/uuid"

	"kairo/backend/internal/store"
	"kairo/backend/internal/textsearch"
)

// 记忆类型中文标签，用于注入提示词与前端展示时的可读性。
func memoryKindLabel(kind string) string {
	switch kind {
	case "profile":
		return "用户画像"
	case "preference":
		return "偏好"
	case "event":
		return "事件/约定"
	default:
		return "事实"
	}
}

// recallMemoryBlock 保留兼容调用：合并核心画像与当轮相关记忆。
func (a *AgentService) recallMemoryBlock(ctx context.Context, userText string) string {
	core, related := a.recallMemorySplit(ctx, userText)
	return core + related
}

// recallMemorySplit 将长期记忆拆分为两部分以保护云端 KV Prompt Cache 前缀稳定：
//   - coreBlock：用户画像与长期偏好（放入 System Prompt，跨轮次保持字节稳定）；
//   - relatedBlock：按本轮问题检索的动态记忆（仅拼入当轮 User 消息，不破坏 System 前缀）。
func (a *AgentService) recallMemorySplit(ctx context.Context, userText string) (coreBlock string, relatedBlock string) {
	if a.store == nil {
		return "", ""
	}
	core, _ := a.store.ListCoreMemories(ctx, 6)
	var related []store.MemoryItem
	if strings.TrimSpace(userText) != "" {
		related, _ = a.store.SearchMemories(ctx, userText, 6)
	}

	seen := map[string]bool{}
	var coreItems, relItems, allUsed []store.MemoryItem
	for _, m := range core {
		key := m.ID.String()
		if !seen[key] {
			seen[key] = true
			coreItems = append(coreItems, m)
			allUsed = append(allUsed, m)
		}
	}
	for _, m := range related {
		key := m.ID.String()
		if !seen[key] {
			seen[key] = true
			relItems = append(relItems, m)
			allUsed = append(allUsed, m)
		}
	}
	if len(allUsed) == 0 {
		return "", ""
	}
	// 标记这些记忆刚刚被使用过（异步更新 last_used_at，不改变核心记忆排序键 updated_at）。
	go func(items []store.MemoryItem) {
		tctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		ids := make([]uuid.UUID, 0, len(items))
		for _, it := range items {
			ids = append(ids, it.ID)
		}
		a.store.TouchMemories(tctx, ids)
	}(allUsed)

	formatList := func(header string, items []store.MemoryItem, maxRunes int) string {
		if len(items) == 0 {
			return ""
		}
		var b strings.Builder
		b.WriteString(header)
		total := 0
		for _, m := range items {
			line := fmt.Sprintf("- [%s] %s\n", memoryKindLabel(m.Kind), strings.TrimSpace(m.Content))
			n := utf8.RuneCountInString(line)
			if total+n > maxRunes {
				remain := maxRunes - total
				if remain > 30 {
					b.WriteString(shortRunes(strings.TrimSpace(m.Content), remain-12) + "\n")
				}
				break
			}
			b.WriteString(line)
			total += n
		}
		return b.String()
	}

	coreBlock = formatList("\n\n【核心记忆（用户画像与长期偏好，跨轮稳定）】\n", coreItems, 900)
	relatedBlock = formatList("\n\n【本轮相关长期记忆参考（请自然参考，不要生硬复述）】\n", relItems, 800)
	return coreBlock, relatedBlock
}

// memoryExtraction 是模型抽取出的单条记忆结构。
type memoryExtraction struct {
	Kind       string   `json:"kind"`
	Title      string   `json:"title"`
	Content    string   `json:"content"`
	Tags       []string `json:"tags"`
	Importance int      `json:"importance"`
}

// shouldExtractMemory 用轻量启发式过滤明显不值得调用模型沉淀的轮次（寒暄、极短消息）。
func shouldExtractMemory(userText, assistantReply string) bool {
	u := strings.TrimSpace(strings.ToLower(userText))
	r := strings.TrimSpace(assistantReply)
	if utf8.RuneCountInString(u) < 4 || utf8.RuneCountInString(r) < 12 {
		return false
	}
	greetings := map[string]bool{
		"你好": true, "您好": true, "hi": true, "hello": true, "hey": true,
		"在吗": true, "谢谢": true, "多谢": true, "好的": true, "ok": true, "嗯": true, "收到": true,
	}
	if greetings[u] {
		return false
	}
	return true
}

const memoryExtractionPrompt = `你是 Kairo 的长期记忆整理器。请从下面这一轮对话中，提取“未来仍值得记住”的信息。

只记录用户明确表达或可确认的稳定信息：
1. profile：用户身份、角色、所在行业/团队；
2. preference：长期偏好、工作习惯、格式/风格要求、明确反感点；
3. fact：正在进行的项目、重要事实、明确约束、重要文件或系统信息；
4. event：明确约定/计划/截止日期。

不要记录：寒暄、一次性提问、助手自己的推测或客套话、文件原文大段内容。
每条必须独立成句、简体中文、具体简洁（不超过 80 字）。
若没有值得长期记住的内容，直接输出 []。最多 5 条。

只输出 JSON 数组，不要任何解释或代码块标记，格式：
[{"kind":"profile|preference|fact|event","title":"不超过12字的短标题","content":"完整事实句","tags":["标签1"],"importance":3}]`

// extractMemoriesAsync 在正常对话结束后，异步调用模型抽取长期记忆并写入数据库。
// 使用独立的后台上下文，即使页面关闭也不影响已经开始的沉淀；失败只忽略，不打断对话。
func (a *AgentService) extractMemoriesAsync(sessionID uuid.UUID, cm model.ToolCallingChatModel, userText, assistantReply string) {
	if cm == nil || !shouldExtractMemory(userText, assistantReply) {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()

		userInput := fmt.Sprintf("用户说：\n%s\n\n助手回复：\n%s", shortRunes(userText, 3000), shortRunes(assistantReply, 3000))
		resp, err := cm.Generate(ctx, []*schema.Message{
			schema.SystemMessage(memoryExtractionPrompt),
			schema.UserMessage(userInput),
		})
		if err != nil || resp == nil {
			return
		}
		items := parseMemoryExtraction(resp.Content)
		if len(items) == 0 {
			return
		}
		// 读取现有记忆用于去重/更新（按内容词项 Jaccard 相似度判断是否同一条）。
		existing, err := a.store.ListMemories(ctx, "", 500)
		if err != nil {
			existing = nil
		}
		for _, it := range items {
			saveExtractedMemory(ctx, a.store, sessionID, "chat", it, &existing)
		}
	}()
}

// parseMemoryExtraction 从模型输出中稳健地解析 JSON 数组（容忍模型加上的 ```json 围栏或前后解释文字）。
func parseMemoryExtraction(raw string) []memoryExtraction {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil
	}
	// 去掉代码块围栏
	s = strings.TrimPrefix(s, "```json")
	s = strings.TrimPrefix(s, "```JSON")
	s = strings.TrimPrefix(s, "```")
	s = strings.TrimSuffix(s, "```")
	s = strings.TrimSpace(s)
	start := strings.Index(s, "[")
	end := strings.LastIndex(s, "]")
	if start < 0 || end <= start {
		return nil
	}
	var out []memoryExtraction
	if err := json.Unmarshal([]byte(s[start:end+1]), &out); err != nil {
		return nil
	}
	return out
}

// saveExtractedMemory 对单条抽取结果做规范化、去重（相似则更新）与写入。
// source 用于区分“对话自动沉淀(chat)”与“手动保存(manual)”；existing 会在新增后追加，
// 这样同一轮抽取出的多条相似记忆也能正确合并；返回值是最终写入或更新的记忆条目。
func saveExtractedMemory(ctx context.Context, st *store.Store, sessionID uuid.UUID, source string, it memoryExtraction, existing *[]store.MemoryItem) *store.MemoryItem {
	if source == "" {
		source = "chat"
	}
	kind := strings.ToLower(strings.TrimSpace(it.Kind))
	switch kind {
	case "profile", "preference", "fact", "event":
	default:
		kind = "fact"
	}
	content := strings.TrimSpace(it.Content)
	if utf8.RuneCountInString(content) < 2 {
		return nil
	}
	if utf8.RuneCountInString(content) > 300 {
		content = shortRunes(content, 300)
	}
	title := strings.TrimSpace(it.Title)
	if title == "" {
		title = shortRunes(content, 12)
	}
	if it.Importance < 1 || it.Importance > 5 {
		it.Importance = 3
	}
	tags := make([]string, 0, len(it.Tags))
	for _, t := range it.Tags {
		t = strings.TrimSpace(strings.TrimPrefix(t, "#"))
		if t != "" {
			tags = append(tags, t)
		}
	}

	newTokens := textsearch.TokenSet(title + " " + content + " " + strings.Join(tags, " "))
	// 去重：如果与已有记忆高度相似（Jaccard >= 0.55），则视为同一条并更新其内容。
	var dup *store.MemoryItem
	if existing != nil {
		best := 0.0
		for i := range *existing {
			m := (*existing)[i]
			if m.Kind != kind && !(kind == "fact" && m.Kind == "event") && !(kind == "event" && m.Kind == "fact") {
				continue
			}
			sim := textsearch.Jaccard(newTokens, textsearch.TokenSet(m.Title+" "+m.Content+" "+strings.Join(m.Tags, " ")))
			if sim > best && sim >= 0.55 {
				best = sim
				dup = &(*existing)[i]
			}
		}
	}

	var sid *uuid.UUID
	if sessionID != uuid.Nil {
		s := sessionID
		sid = &s
	}
	if dup != nil {
		merged := *dup
		// 保留更完整的信息：新内容更长时替换，否则保留旧内容但合并标签。
		if utf8.RuneCountInString(content) >= utf8.RuneCountInString(merged.Content) {
			merged.Content = content
			if title != "" {
				merged.Title = title
			}
		}
		merged.Tags = mergeTags(merged.Tags, tags)
		if it.Importance > merged.Importance {
			merged.Importance = it.Importance
		}
		if err := st.UpdateMemoryItem(ctx, &merged); err == nil {
			// 同步回 existing，避免同一轮多条抽取结果重复命中旧内容。
			if existing != nil {
				for i := range *existing {
					if (*existing)[i].ID == merged.ID {
						(*existing)[i] = merged
						break
					}
				}
			}
			return &merged
		}
		return nil
	}

	item := &store.MemoryItem{
		Kind:       kind,
		Title:      title,
		Content:    content,
		Tags:       tags,
		Source:     source,
		SessionID:  sid,
		Importance: it.Importance,
		Status:     "active",
	}
	if err := st.CreateMemoryItem(ctx, item); err == nil {
		if existing != nil {
			*existing = append(*existing, *item)
		}
		return item
	}
	return nil
}

func mergeTags(a, b []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(a)+len(b))
	for _, t := range append(append([]string{}, a...), b...) {
		t = strings.TrimSpace(t)
		if t == "" || seen[t] {
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	return out
}
