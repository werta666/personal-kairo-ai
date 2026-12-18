package study

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/cloudwego/eino/schema"
	"github.com/google/uuid"

	"kairo/backend/internal/calendar"
	"kairo/backend/internal/config"
	"kairo/backend/internal/eino"
	"kairo/backend/internal/store"
	"kairo/backend/internal/vault"
)

var ErrModelNotConfigured = errors.New("未配置在线模型 API Key，请先在左下角「设置」中配置服务商")

type Service struct {
	cfg      config.Config
	store    *store.Store
	vault    *vault.Service
	calendar *calendar.Scheduler
}

func NewService(cfg config.Config, st *store.Store, v *vault.Service, cal *calendar.Scheduler) *Service {
	return &Service{cfg: cfg, store: st, vault: v, calendar: cal}
}

func (s *Service) callLLM(ctx context.Context, sysPrompt, userPrompt string) (string, error) {
	cm, _, err := eino.ResolveActiveModel(ctx, s.store, s.cfg, "", "", "")
	if err != nil {
		return "", err
	}
	if cm == nil {
		return "", ErrModelNotConfigured
	}
	lctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	resp, err := cm.Generate(lctx, []*schema.Message{
		schema.SystemMessage(sysPrompt),
		schema.UserMessage(userPrompt),
	})
	if err != nil {
		return "", err
	}
	if resp == nil {
		return "", fmt.Errorf("模型未返回内容")
	}
	return resp.Content, nil
}

func (s *Service) collectTopicContext(ctx context.Context, topic *store.StudyTopic, maxRunes int) string {
	var b strings.Builder
	remaining := maxRunes
	appendPart := func(header, body string) {
		body = strings.TrimSpace(body)
		if body == "" || remaining <= 120 {
			return
		}
		if header != "" {
			b.WriteString(header + "\n")
		}
		rs := []rune(body)
		if len(rs) > remaining {
			b.WriteString(string(rs[:remaining]) + "\n...[已截断]\n\n")
			remaining = 0
		} else {
			b.WriteString(body + "\n\n")
			remaining -= len(rs)
		}
	}

	if strings.TrimSpace(topic.ScopeText) != "" {
		appendPart("【用户指定学习范围/大纲】", topic.ScopeText)
	}
	for _, idStr := range topic.DocIDs {
		if remaining <= 120 {
			break
		}
		uid, err := uuid.Parse(strings.TrimSpace(idStr))
		if err != nil {
			continue
		}
		doc, err := s.store.GetDocumentByID(ctx, uid)
		if err != nil || doc == nil {
			continue
		}
		absPath := filepath.Join(s.cfg.WorkspaceDir, doc.RelPath)
		md, err := vault.ToMarkdown(absPath)
		if err != nil || strings.TrimSpace(md) == "" {
			txt, _, extErr := vault.ExtractText(absPath)
			if extErr != nil {
				continue
			}
			md = txt
		}
		appendPart(fmt.Sprintf("【学习资料：%s (%s)】", doc.Title, doc.RelPath), md)
	}
	return strings.TrimSpace(b.String())
}

// --- Topic CRUD & Upload ---

func (s *Service) ListTopics(ctx context.Context) ([]store.StudyTopic, error) {
	return s.store.ListStudyTopics(ctx)
}

func (s *Service) CreateTopic(ctx context.Context, title, mode, scopeText string, docIDs []string) (*store.StudyTopic, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return nil, fmt.Errorf("学习主题名称不能为空")
	}
	t := &store.StudyTopic{
		Title:     title,
		Mode:      mode,
		ScopeText: strings.TrimSpace(scopeText),
		DocIDs:    docIDs,
	}
	if err := s.store.CreateStudyTopic(ctx, t); err != nil {
		return nil, err
	}
	return t, nil
}

func (s *Service) UpdateTopic(ctx context.Context, id uuid.UUID, title, mode, scopeText *string, docIDs *[]string, tree *[]store.StudyNode) (*store.StudyTopic, error) {
	t, err := s.store.GetStudyTopic(ctx, id)
	if err != nil {
		return nil, err
	}
	if title != nil && strings.TrimSpace(*title) != "" {
		t.Title = strings.TrimSpace(*title)
	}
	if mode != nil && *mode != "" {
		t.Mode = *mode
	}
	if scopeText != nil {
		t.ScopeText = strings.TrimSpace(*scopeText)
	}
	if docIDs != nil {
		t.DocIDs = *docIDs
	}
	if tree != nil {
		t.KnowledgeTree = *tree
	}
	if err := s.store.UpdateStudyTopic(ctx, t); err != nil {
		return nil, err
	}
	return t, nil
}

func (s *Service) DeleteTopic(ctx context.Context, id uuid.UUID) error {
	return s.store.DeleteStudyTopic(ctx, id)
}

func (s *Service) UploadStudyDoc(ctx context.Context, topicID uuid.UUID, filename string, r io.Reader) (*store.StudyTopic, *store.Document, error) {
	t, err := s.store.GetStudyTopic(ctx, topicID)
	if err != nil {
		return nil, nil, err
	}
	doc, err := s.vault.ArchiveUpload(ctx, "library/study", filename, r)
	if err != nil {
		return nil, nil, err
	}
	idStr := doc.ID.String()
	found := false
	for _, existing := range t.DocIDs {
		if existing == idStr {
			found = true
			break
		}
	}
	if !found {
		t.DocIDs = append(t.DocIDs, idStr)
		if err := s.store.UpdateStudyTopic(ctx, t); err != nil {
			return nil, nil, err
		}
	}
	return t, doc, nil
}

// --- Knowledge Tree Parsing ---

func (s *Service) ParseKnowledgeTree(ctx context.Context, topicID uuid.UUID) (*store.StudyTopic, error) {
	t, err := s.store.GetStudyTopic(ctx, topicID)
	if err != nil {
		return nil, err
	}
	ctxText := s.collectTopicContext(ctx, t, 14000)
	if ctxText == "" {
		return nil, fmt.Errorf("请先填写学习范围，或上传/关联至少一份学习资料")
	}

	sys := `你是顶级教研与认知科学课程设计师。请把学习资料或大纲拆解为清晰、可考察的知识树（4 到 10 个核心知识点）。
仅输出 JSON 数组，不要代码块或额外说明：
[{"key":"英文短标识如k1","title":"知识点名称（15字内）","summary":"核心概念、边界与易混点（60字内）","importance":5,"source_ref":"出处文件名或范围章节"}]
importance 取值 1-5。`
	user := fmt.Sprintf("学习主题：%s\n模式：%s\n\n学习素材：\n%s", t.Title, t.Mode, ctxText)
	raw, err := s.callLLM(ctx, sys, user)
	if err != nil {
		return nil, err
	}
	arrJSON := ExtractJSON(raw, true)
	if arrJSON == "" {
		return nil, fmt.Errorf("模型未能生成有效知识点结构，请重试")
	}
	var nodes []store.StudyNode
	if err := json.Unmarshal([]byte(arrJSON), &nodes); err != nil || len(nodes) == 0 {
		return nil, fmt.Errorf("解析知识点失败: %v", err)
	}
	for i := range nodes {
		if strings.TrimSpace(nodes[i].Key) == "" {
			nodes[i].Key = fmt.Sprintf("node_%d", i+1)
		}
		if nodes[i].Importance < 1 || nodes[i].Importance > 5 {
			nodes[i].Importance = 3
		}
	}
	t.KnowledgeTree = nodes
	if err := s.store.UpdateStudyTopic(ctx, t); err != nil {
		return nil, err
	}
	return t, nil
}

// --- Question Generation & Grading ---

func (s *Service) ListQuestions(ctx context.Context, topicID uuid.UUID, status, nodeKey string) ([]store.StudyQuestion, error) {
	return s.store.ListStudyQuestions(ctx, topicID, status, nodeKey)
}

func (s *Service) DeleteQuestion(ctx context.Context, id uuid.UUID) error {
	return s.store.DeleteStudyQuestion(ctx, id)
}

func (s *Service) GenerateQuestions(ctx context.Context, topicID uuid.UUID, nodeKeys []string, count int, mode string, pretest bool) ([]store.StudyQuestion, error) {
	t, err := s.store.GetStudyTopic(ctx, topicID)
	if err != nil {
		return nil, err
	}
	if pretest {
		count = 3
	} else if count <= 0 || count > 15 {
		count = 6
	}
	if mode == "" {
		mode = t.Mode
	}
	ctxText := s.collectTopicContext(ctx, t, 12000)
	if ctxText == "" && len(t.KnowledgeTree) == 0 {
		return nil, fmt.Errorf("请先输入学习范围、上传资料或解析知识点")
	}

	targetNodes := t.KnowledgeTree
	if len(nodeKeys) > 0 {
		wanted := map[string]bool{}
		for _, k := range nodeKeys {
			wanted[k] = true
		}
		filtered := make([]store.StudyNode, 0)
		for _, n := range t.KnowledgeTree {
			if wanted[n.Key] {
				filtered = append(filtered, n)
			}
		}
		if len(filtered) > 0 {
			targetNodes = filtered
		}
	}
	nodesJSON, _ := json.Marshal(targetNodes)

	typeSpec := "题型混合：客观题（single 单选、multi 多选、judge 判断、blank 填空）与主观题（short 简答、case 场景应用）各约一半。"
	switch mode {
	case "exam":
		typeSpec = "偏重应试备考：以 single（4选项）、multi（4选项）、judge、blank 为主（约80%），可配少量 short。选择题干扰项要有真实易错点。"
	case "self":
		typeSpec = "偏重理解与迁移：以 short（核心原理简答）、case（真实场景应用分析）为主，每题必须提供清晰 rubric 得分要点。"
	}
	pretestHint := ""
	if pretest {
		pretestHint = "\n本次为「前测效应」摸底诊断测验：优先挑选最关键的易混与核心概念出 3 题，涵盖记忆到应用层级。"
	}

	sys := `你是严格遵循布鲁姆认知分层（L1记忆/L2理解/L3应用/L4分析）的命题专家。
请根据学习素材与目标知识点出题。每题必须忠实于材料并标明 source_ref（出处），不编造材料之外的冷门事实。
仅输出 JSON 数组：
[{
  "node_key": "对应知识点key",
  "q_type": "single|multi|judge|blank|short|case",
  "bloom_level": 2,
  "prompt": "题干",
  "options": ["A. ...", "B. ...", "C. ...", "D. ..."],
  "answer": "single写A；multi写AC；judge写对或错；blank写精确词（同义可用|分隔）；short/case写完整参考答案",
  "rubric": "short/case的评分关键点（客观题可留空）",
  "explanation": "解析（说明为什么对、常见误区是什么）",
  "source_ref": "出处文件名或章节"
}]
注意：只有 single/multi 填 options，其它题型 options 设为 []。`

	user := fmt.Sprintf("主题：%s\n题量：%d 题\n%s%s\n\n目标知识点：\n%s\n\n原始素材：\n%s",
		t.Title, count, typeSpec, pretestHint, string(nodesJSON), ctxText)

	raw, err := s.callLLM(ctx, sys, user)
	if err != nil {
		return nil, err
	}
	arrJSON := ExtractJSON(raw, true)
	if arrJSON == "" {
		return nil, fmt.Errorf("模型未能生成有效题目 JSON，请重试")
	}
	var gen []store.StudyQuestion
	if err := json.Unmarshal([]byte(arrJSON), &gen); err != nil || len(gen) == 0 {
		return nil, fmt.Errorf("解析题目失败: %v", err)
	}
	for i := range gen {
		gen[i].TopicID = t.ID
		gen[i].IsPretest = pretest
		if gen[i].QType == "" {
			gen[i].QType = "single"
		}
		if gen[i].NodeKey == "" && len(targetNodes) > 0 {
			gen[i].NodeKey = targetNodes[0].Key
		}
	}
	if err := s.store.CreateStudyQuestions(ctx, gen); err != nil {
		return nil, err
	}
	return gen, nil
}

type AnswerResult struct {
	Question          *store.StudyQuestion `json:"question"`
	HighRiskBlindspot bool                 `json:"high_risk_blindspot"`
}

func (s *Service) SubmitAnswer(ctx context.Context, questionID uuid.UUID, userAnswer string, confidence int) (*AnswerResult, error) {
	q, err := s.store.GetStudyQuestion(ctx, questionID)
	if err != nil {
		return nil, err
	}
	if confidence < 1 || confidence > 3 {
		confidence = 2
	}
	q.UserAnswer = strings.TrimSpace(userAnswer)
	q.Confidence = confidence
	q.AttemptCount++

	isObjective := q.QType == "single" || q.QType == "multi" || q.QType == "judge" || q.QType == "blank"
	if isObjective {
		ok, sc := GradeObjective(*q, q.UserAnswer)
		q.Score = sc
		if ok {
			q.Status = "correct"
			q.ErrorType = ""
			q.ErrorAnalysis = ""
		} else {
			q.Status = "wrong"
			q.ErrorType = "concept"
			q.ErrorAnalysis = "参考答案与你的作答不一致，建议结合解析核对关键概念或发起深度追问。"
			// Best-effort AI diagnosis; never fail objective grading if offline.
			if errType, analysis := s.diagnoseObjectiveError(ctx, q); analysis != "" {
				q.ErrorType = errType
				q.ErrorAnalysis = analysis
			}
		}
	} else {
		sys := `你是严苛但鼓励思考的导师。请按评分要点对学生的简答/案例作答评分与错因诊断。
仅输出 JSON 对象：{"is_correct":false,"score":65,"error_type":"concept|memory|careless|transfer","error_analysis":"用100字以内指出答对了什么、漏掉了哪个关键推理或概念混淆在哪里"}
score >= 70 视为 is_correct=true；正确时 error_type 置空。`
		user := fmt.Sprintf("题目：%s\n参考答案：%s\n评分要点：%s\n学生作答：%s\n学生信心度(1-3)：%d",
			q.Prompt, q.Answer, q.Rubric, q.UserAnswer, confidence)
		raw, err := s.callLLM(ctx, sys, user)
		if err != nil {
			return nil, err
		}
		objJSON := ExtractJSON(raw, false)
		var graded struct {
			IsCorrect     bool   `json:"is_correct"`
			Score         int    `json:"score"`
			ErrorType     string `json:"error_type"`
			ErrorAnalysis string `json:"error_analysis"`
		}
		if objJSON == "" || json.Unmarshal([]byte(objJSON), &graded) != nil {
			return nil, fmt.Errorf("模型评分解析失败，请重试")
		}
		q.Score = graded.Score
		if graded.Score >= 70 || graded.IsCorrect {
			q.Status = "correct"
			q.ErrorType = ""
			q.ErrorAnalysis = graded.ErrorAnalysis
		} else {
			q.Status = "wrong"
			q.ErrorType = normalizeErrorType(graded.ErrorType)
			q.ErrorAnalysis = graded.ErrorAnalysis
		}
	}

	if err := s.store.UpdateStudyQuestionAttempt(ctx, q); err != nil {
		return nil, err
	}
	return &AnswerResult{
		Question:          q,
		HighRiskBlindspot: q.Status == "wrong" && q.Confidence == 3,
	}, nil
}

func (s *Service) diagnoseObjectiveError(ctx context.Context, q *store.StudyQuestion) (string, string) {
	sys := `用一句话诊断错题原因，输出 JSON：{"error_type":"concept|memory|careless|transfer","error_analysis":"60字以内直指误区"}`
	user := fmt.Sprintf("题干：%s\n标准答案：%s\n学生错选/错填：%s\n原解析：%s\n信心度(1-3)：%d",
		q.Prompt, q.Answer, q.UserAnswer, q.Explanation, q.Confidence)
	raw, err := s.callLLM(ctx, sys, user)
	if err != nil {
		return "", ""
	}
	objJSON := ExtractJSON(raw, false)
	var out struct {
		ErrorType     string `json:"error_type"`
		ErrorAnalysis string `json:"error_analysis"`
	}
	if objJSON == "" || json.Unmarshal([]byte(objJSON), &out) != nil {
		return "", ""
	}
	return normalizeErrorType(out.ErrorType), strings.TrimSpace(out.ErrorAnalysis)
}

func normalizeErrorType(s string) string {
	switch strings.TrimSpace(strings.ToLower(s)) {
	case "concept", "memory", "careless", "transfer":
		return strings.TrimSpace(strings.ToLower(s))
	default:
		return "concept"
	}
}

// --- Deep Probing (Variant / Socratic / Feynman) ---

func (s *Service) ListProbes(ctx context.Context, topicID uuid.UUID, questionID *uuid.UUID) ([]store.StudyProbe, error) {
	return s.store.ListStudyProbes(ctx, topicID, questionID)
}

type StartProbeResult struct {
	Probe           *store.StudyProbe    `json:"probe"`
	VariantQuestion *store.StudyQuestion `json:"variant_question,omitempty"`
}

func (s *Service) StartProbe(ctx context.Context, questionID uuid.UUID, style string) (*StartProbeResult, error) {
	q, err := s.store.GetStudyQuestion(ctx, questionID)
	if err != nil {
		return nil, err
	}
	switch style {
	case "variant", "socratic", "feynman":
	default:
		style = "socratic"
	}

	if style == "variant" {
		sys := `你是认知迁移命题专家。学生刚答错了一道题。请针对完全相同的底层考点，强制“换问法、换场景或反向设问/换题型”出一道全新的变式重测题（不能只是换个选项顺序）。
仅输出一个 JSON 对象：
{"q_type":"single|multi|judge|blank|short|case","bloom_level":3,"prompt":"新题干","options":[],"answer":"标准答案","rubric":"评分要点","explanation":"解析","source_ref":"出处"}`
		user := fmt.Sprintf("原题(%s)：%s\n标准答案：%s\n学生错答：%s\n错因诊断：%s\n出处：%s",
			q.QType, q.Prompt, q.Answer, q.UserAnswer, q.ErrorAnalysis, q.SourceRef)
		raw, err := s.callLLM(ctx, sys, user)
		if err != nil {
			return nil, err
		}
		objJSON := ExtractJSON(raw, false)
		var vq store.StudyQuestion
		if objJSON == "" || json.Unmarshal([]byte(objJSON), &vq) != nil || strings.TrimSpace(vq.Prompt) == "" {
			return nil, fmt.Errorf("生成变式重测题失败，请重试")
		}
		vq.TopicID = q.TopicID
		vq.NodeKey = q.NodeKey
		if vq.QType == "" {
			vq.QType = q.QType
		}
		if vq.SourceRef == "" {
			vq.SourceRef = q.SourceRef
		}
		pid := q.ID
		vq.ParentQuestionID = &pid
		if err := s.store.CreateStudyQuestions(ctx, []store.StudyQuestion{vq}); err != nil {
			return nil, err
		}
		// Fetch stored question with ID and timestamps
		createdList, _ := s.store.ListStudyQuestions(ctx, q.TopicID, "", "")
		var createdQ *store.StudyQuestion
		for i := range createdList {
			if createdList[i].ParentQuestionID != nil && *createdList[i].ParentQuestionID == q.ID && createdList[i].Prompt == vq.Prompt {
				createdQ = &createdList[i]
				break
			}
		}
		if createdQ == nil {
			createdQ = &vq
		}

		p := &store.StudyProbe{
			TopicID:    q.TopicID,
			QuestionID: &q.ID,
			NodeKey:    q.NodeKey,
			Style:      "variant",
			Messages: []store.StudyProbeMessage{{
				Role:      "assistant",
				Content:   "已针对同一考点为你生成「换问法变式重测题」：" + createdQ.Prompt,
				CreatedAt: time.Now().UTC(),
			}},
		}
		if err := s.store.CreateStudyProbe(ctx, p); err != nil {
			return nil, err
		}
		return &StartProbeResult{Probe: p, VariantQuestion: createdQ}, nil
	}

	var sys string
	if style == "feynman" {
		sys = `你正在执行「费曼学习法」：你扮演一个聪明但完全没学过这门课的小白学生。
请基于用户的错题考点，用友好、好奇的口吻请对方“用大白话+一个生活例子”把这个概念讲给你听（不要直接讲出标准答案）。限 80 字以内，只吐出一句开场问题。`
	} else {
		sys = `你是牛津/剑桥导师制下的「苏格拉底导师」。学生刚答错了一道题。
绝不要直接说出标准答案或完整解释！请针对他的具体误区，提一个尖锐而温和的引导性问题（追问前提、边界或反例），逼他自己发现矛盾。限 90 字以内。`
	}
	user := fmt.Sprintf("原题：%s\n标准答案：%s\n学生作答：%s\n错因：%s", q.Prompt, q.Answer, q.UserAnswer, q.ErrorAnalysis)
	opener, err := s.callLLM(ctx, sys, user)
	if err != nil {
		return nil, err
	}
	p := &store.StudyProbe{
		TopicID:    q.TopicID,
		QuestionID: &q.ID,
		NodeKey:    q.NodeKey,
		Style:      style,
		Messages: []store.StudyProbeMessage{{
			Role:      "assistant",
			Content:   strings.TrimSpace(opener),
			CreatedAt: time.Now().UTC(),
		}},
	}
	if err := s.store.CreateStudyProbe(ctx, p); err != nil {
		return nil, err
	}
	return &StartProbeResult{Probe: p}, nil
}

func (s *Service) ReplyProbe(ctx context.Context, probeID uuid.UUID, userMsg string) (*store.StudyProbe, error) {
	userMsg = strings.TrimSpace(userMsg)
	if userMsg == "" {
		return nil, fmt.Errorf("回复内容不能为空")
	}
	p, err := s.store.GetStudyProbe(ctx, probeID)
	if err != nil {
		return nil, err
	}
	var qCtx string
	if p.QuestionID != nil {
		if q, qErr := s.store.GetStudyQuestion(ctx, *p.QuestionID); qErr == nil {
			qCtx = fmt.Sprintf("原错题：%s\n标准答案：%s\n解析：%s", q.Prompt, q.Answer, q.Explanation)
		}
	}

	p.Messages = append(p.Messages, store.StudyProbeMessage{
		Role:      "user",
		Content:   userMsg,
		CreatedAt: time.Now().UTC(),
	})

	var hist strings.Builder
	for _, m := range p.Messages {
		hist.WriteString(fmt.Sprintf("%s: %s\n", m.Role, m.Content))
	}

	roleDesc := "牛津/剑桥苏格拉底导师：继续追问逻辑漏洞或反例，直到学生自己推导出正确结论。"
	if p.Style == "feynman" {
		roleDesc = "费曼小白听众：若对方用了生硬术语、含糊跳步或缺少例子，继续装作没听懂并精准追问那个卡点；若已经讲得通俗且无概念错误，则通过。"
	}
	sys := fmt.Sprintf(`%s
仅输出 JSON 对象：
{"reply":"你的下一句追问或肯定总结（100字内）","passed":false,"feedback":"若 passed=true，用50字总结学生本次掌握突破点；否则留空"}`, roleDesc)

	user := fmt.Sprintf("%s\n\n当前对话（已进行 %d 轮）：\n%s", qCtx, len(p.Messages)/2, hist.String())
	raw, err := s.callLLM(ctx, sys, user)
	if err != nil {
		return nil, err
	}
	objJSON := ExtractJSON(raw, false)
	var res struct {
		Reply    string `json:"reply"`
		Passed   bool   `json:"passed"`
		Feedback string `json:"feedback"`
	}
	if objJSON == "" || json.Unmarshal([]byte(objJSON), &res) != nil {
		res.Reply = strings.TrimSpace(raw)
	}
	if strings.TrimSpace(res.Reply) == "" {
		res.Reply = "能再举一个具体的反例来验证你的说法吗？"
	}
	p.Messages = append(p.Messages, store.StudyProbeMessage{
		Role:      "assistant",
		Content:   strings.TrimSpace(res.Reply),
		CreatedAt: time.Now().UTC(),
	})
	if res.Passed {
		p.Passed = true
		p.Feedback = strings.TrimSpace(res.Feedback)
	}
	if err := s.store.UpdateStudyProbe(ctx, p); err != nil {
		return nil, err
	}
	return p, nil
}

// --- Flashcards & SM-2 ---

func (s *Service) ListCards(ctx context.Context, topicID uuid.UUID, dueOnly bool) ([]store.StudyCard, error) {
	return s.store.ListStudyCards(ctx, topicID, dueOnly)
}

func (s *Service) CreateManualCard(ctx context.Context, topicID uuid.UUID, nodeKey, cardType, front, back, hint, sourceRef string) (*store.StudyCard, error) {
	if strings.TrimSpace(front) == "" || strings.TrimSpace(back) == "" {
		return nil, fmt.Errorf("卡片正面与背面内容均不能为空")
	}
	c := store.StudyCard{
		TopicID:   topicID,
		NodeKey:   strings.TrimSpace(nodeKey),
		CardType:  cardType,
		Front:     strings.TrimSpace(front),
		Back:      strings.TrimSpace(back),
		Hint:      strings.TrimSpace(hint),
		SourceRef: strings.TrimSpace(sourceRef),
	}
	if err := s.store.CreateStudyCards(ctx, []store.StudyCard{c}); err != nil {
		return nil, err
	}
	return &c, nil
}

func (s *Service) GenerateCards(ctx context.Context, topicID uuid.UUID, questionIDs []uuid.UUID, nodeKeys []string, count int) ([]store.StudyCard, error) {
	t, err := s.store.GetStudyTopic(ctx, topicID)
	if err != nil {
		return nil, err
	}
	if count <= 0 || count > 15 {
		count = 6
	}

	var basis strings.Builder
	if len(questionIDs) > 0 {
		for _, qid := range questionIDs {
			if q, qErr := s.store.GetStudyQuestion(ctx, qid); qErr == nil {
				fmt.Fprintf(&basis, "- 错题/题目(%s): %s | 答案: %s | 误区: %s | 出处: %s\n",
					q.NodeKey, q.Prompt, q.Answer, q.ErrorAnalysis, q.SourceRef)
			}
		}
		if len(questionIDs) == 1 && count > 2 {
			count = 2
		}
	} else {
		if len(nodeKeys) > 0 {
			wanted := map[string]bool{}
			for _, k := range nodeKeys {
				wanted[k] = true
			}
			for _, n := range t.KnowledgeTree {
				if wanted[n.Key] {
					fmt.Fprintf(&basis, "- 知识点[%s] %s: %s (出处: %s)\n", n.Key, n.Title, n.Summary, n.SourceRef)
				}
			}
		}
		if basis.Len() == 0 {
			basis.WriteString(s.collectTopicContext(ctx, t, 8000))
		}
	}
	if strings.TrimSpace(basis.String()) == "" {
		return nil, fmt.Errorf("缺少生成卡片的题目或知识素材")
	}

	sys := `你是顶级间隔重复卡片设计专家（遵循最小信息原则 + 康奈尔线索）。
请将重点难点或错题提炼为极简、高回忆率的翻牌记忆卡。支持三种 card_type：
- qa：精确问答卡
- cloze：挖空卡（front 中用 {{核心词}} 标出挖空）
- contrast：易混对比辨析卡（front 问“A 与 B 的本质区别？”）
仅输出 JSON 数组：
[{"node_key":"知识点key","card_type":"qa|cloze|contrast","front":"正面触发问题或挖空句","back":"背面精炼结论与判别要点","hint":"康奈尔提示线索（15字内）","source_ref":"出处"}]`
	user := fmt.Sprintf("主题：%s\n请生成 %d 张高质量记忆卡片。\n\n素材：\n%s", t.Title, count, basis.String())
	raw, err := s.callLLM(ctx, sys, user)
	if err != nil {
		return nil, err
	}
	arrJSON := ExtractJSON(raw, true)
	if arrJSON == "" {
		return nil, fmt.Errorf("模型未能生成有效卡片 JSON，请重试")
	}
	var cards []store.StudyCard
	if err := json.Unmarshal([]byte(arrJSON), &cards); err != nil || len(cards) == 0 {
		return nil, fmt.Errorf("解析卡片失败: %v", err)
	}
	for i := range cards {
		cards[i].TopicID = t.ID
		if utf8.RuneCountInString(cards[i].Front) == 0 {
			cards[i].Front = t.Title
		}
	}
	if err := s.store.CreateStudyCards(ctx, cards); err != nil {
		return nil, err
	}
	return cards, nil
}

func (s *Service) ReviewCard(ctx context.Context, cardID uuid.UUID, rating int) (*store.StudyCard, error) {
	c, err := s.store.GetStudyCard(ctx, cardID)
	if err != nil {
		return nil, err
	}
	updated := ApplySM2(*c, rating, time.Now())
	if err := s.store.UpdateStudyCard(ctx, &updated); err != nil {
		return nil, err
	}
	return &updated, nil
}

func (s *Service) DeleteCard(ctx context.Context, id uuid.UUID) error {
	return s.store.DeleteStudyCard(ctx, id)
}

// --- Progress & Calendar Reminder ---

func (s *Service) GetProgress(ctx context.Context, topicID uuid.UUID) (*ProgressReport, error) {
	t, err := s.store.GetStudyTopic(ctx, topicID)
	if err != nil {
		return nil, err
	}
	qs, err := s.store.ListStudyQuestions(ctx, topicID, "", "")
	if err != nil {
		return nil, err
	}
	probes, err := s.store.ListStudyProbes(ctx, topicID, nil)
	if err != nil {
		return nil, err
	}
	cards, err := s.store.ListStudyCards(ctx, topicID, false)
	if err != nil {
		return nil, err
	}
	rep := ComputeProgress(t, qs, probes, cards, time.Now().UTC())
	return &rep, nil
}

func (s *Service) ScheduleReviewReminder(ctx context.Context, topicID uuid.UUID, remindTime string) (*store.CalendarEvent, error) {
	if s.calendar == nil {
		return nil, fmt.Errorf("日历调度器未初始化")
	}
	t, err := s.store.GetStudyTopic(ctx, topicID)
	if err != nil {
		return nil, err
	}
	h, m := 20, 0
	parts := strings.Split(strings.TrimSpace(remindTime), ":")
	if len(parts) == 2 {
		if hh, e1 := strconv.Atoi(parts[0]); e1 == nil && hh >= 0 && hh <= 23 {
			h = hh
		}
		if mm, e2 := strconv.Atoi(parts[1]); e2 == nil && mm >= 0 && mm <= 59 {
			m = mm
		}
	}
	cronExpr := fmt.Sprintf("%d %d * * *", m, h)
	ev := &store.CalendarEvent{
		ID:         uuid.New(),
		Title:      "AI 学习复习：" + t.Title,
		Notes:      "打开 Kairo「AI 学习」完成今日到期卡片与错题交错巩固",
		Kind:       "reminder",
		CronExpr:   cronExpr,
		Recurrence: store.RecurrenceRule{Type: "daily", Time: fmt.Sprintf("%02d:%02d", h, m)},
		SourceType: "study",
		Status:     "active",
	}
	if err := s.calendar.CreateOrUpdate(ctx, ev); err != nil {
		return nil, err
	}
	return ev, nil
}
