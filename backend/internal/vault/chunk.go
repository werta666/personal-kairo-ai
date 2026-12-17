package vault

import (
	"strings"
	"unicode/utf8"
)

// TextChunk 表示一个带章节上下文的结构化文本分块。
// Heading 记录该分块所属的 Markdown 标题路径（如 "经营复盘 > 核心指标"），
// 用于检索结果定位、给模型提供上下文，以及索引时增强召回。
type TextChunk struct {
	Content string
	Heading string
}

// 分块时使用的内部块类型，用于决定换行与是否按行切分。
type blockKind int

const (
	blockParagraph blockKind = iota
	blockTable
	blockCode
)

type textBlock struct {
	heading string
	text    string
	kind    blockKind
}

// ChunkDocument 采用“结构感知”的分块策略，替代原先的固定 800 字盲切：
//   - 按 Markdown 标题维护章节路径（Heading），不同章节的内容不会混进同一个分块；
//   - 代码块整体保留，不被切断；
//   - 表格按行切分，并在每个分块中重复表头，保证每个分块单独交给模型也能读懂；
//   - 段落按语义边界聚合到 maxRunes 以内，单个超长段落才使用带 overlap 的滑窗切分。
func ChunkDocument(text string, maxRunes, overlap int) []TextChunk {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	if strings.TrimSpace(text) == "" {
		return nil
	}
	if maxRunes <= 0 {
		maxRunes = 800
	}
	if overlap < 0 || overlap >= maxRunes {
		overlap = 120
	}

	blocks := splitBlocks(text, maxRunes)
	if len(blocks) == 0 {
		return nil
	}

	chunks := make([]TextChunk, 0, len(blocks))
	var cur []string
	curHeading := ""
	curLen := 0

	flush := func() {
		if len(cur) == 0 {
			return
		}
		content := strings.TrimSpace(strings.Join(cur, "\n\n"))
		if content != "" {
			chunks = append(chunks, TextChunk{Content: content, Heading: curHeading})
		}
		cur = cur[:0]
		curLen = 0
	}

	for _, b := range blocks {
		// 不同章节不合并到同一分块，确保每个分块的 Heading 准确。
		if len(cur) > 0 && b.heading != curHeading {
			flush()
		}
		blen := utf8.RuneCountInString(b.text)
		// 单个块本身超过上限：先刷出当前分块，再对该块做滑窗切分。
		if blen > maxRunes {
			flush()
			for _, piece := range splitLongText(b.text, maxRunes, overlap) {
				chunks = append(chunks, TextChunk{Content: piece, Heading: b.heading})
			}
			continue
		}
		// 加入当前块会超限：先刷出，再重新开始一个分块。
		if len(cur) > 0 && curLen+blen+2 > maxRunes {
			flush()
		}
		if len(cur) == 0 {
			curHeading = b.heading
		}
		cur = append(cur, b.text)
		curLen += blen + 2
	}
	flush()
	return chunks
}

// splitBlocks 把原文拆成段落 / 表格 / 代码块，并为每块记录当时的标题路径。
func splitBlocks(text string, maxRunes int) []textBlock {
	lines := strings.Split(text, "\n")
	blocks := make([]textBlock, 0, len(lines)/2+1)
	var headingStack []headingEntry
	var para []string
	inCode := false
	codeFence := ""
	var codeLines []string
	var tableLines []string

	currentHeading := func() string {
		if len(headingStack) == 0 {
			return ""
		}
		parts := make([]string, 0, len(headingStack))
		for _, h := range headingStack {
			parts = append(parts, h.title)
		}
		return strings.Join(parts, " > ")
	}

	flushPara := func() {
		if len(para) == 0 {
			return
		}
		blocks = append(blocks, textBlock{
			heading: currentHeading(),
			text:    strings.TrimSpace(strings.Join(para, "\n")),
			kind:    blockParagraph,
		})
		para = para[:0]
	}
	flushTable := func() {
		if len(tableLines) == 0 {
			return
		}
		tableText := strings.Join(tableLines, "\n")
		blocks = append(blocks, textBlock{
			heading: currentHeading(),
			text:    tableText,
			kind:    blockTable,
		})
		tableLines = tableLines[:0]
	}
	flushCode := func() {
		if len(codeLines) == 0 {
			return
		}
		blocks = append(blocks, textBlock{
			heading: currentHeading(),
			text:    strings.Join(codeLines, "\n"),
			kind:    blockCode,
		})
		codeLines = codeLines[:0]
	}

	for _, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)

		// 代码块内部：原样收集，直到遇到结束围栏。
		if inCode {
			codeLines = append(codeLines, rawLine)
			if strings.HasPrefix(trimmed, codeFence) {
				inCode = false
				flushCode()
			}
			continue
		}
		if strings.HasPrefix(trimmed, "```") || strings.HasPrefix(trimmed, "~~~") {
			flushPara()
			flushTable()
			inCode = true
			codeFence = trimmed[:3]
			codeLines = append(codeLines, rawLine)
			continue
		}

		// 空行：结束当前段落。
		if trimmed == "" {
			flushPara()
			flushTable()
			continue
		}

		// Markdown 标题：更新章节路径。
		if level, title, ok := parseHeadingLine(trimmed); ok {
			flushPara()
			flushTable()
			for len(headingStack) > 0 && headingStack[len(headingStack)-1].level >= level {
				headingStack = headingStack[:len(headingStack)-1]
			}
			headingStack = append(headingStack, headingEntry{level: level, title: title})
			// 标题行本身并入接下来的段落，保证原始 Markdown 内容不丢失。
			para = append(para, rawLine)
			continue
		}

		// 表格行（以 | 开头）：连续收集；若段落已有内容先刷出。
		if strings.HasPrefix(trimmed, "|") {
			flushPara()
			tableLines = append(tableLines, rawLine)
			continue
		}

		// 普通正文行；若上一块是表格则先结束表格。
		flushTable()
		para = append(para, rawLine)
	}
	flushPara()
	flushTable()
	flushCode()

	// 表格可能很长，按行拆分成多个块，每块都重复表头。
	expanded := make([]textBlock, 0, len(blocks))
	for _, b := range blocks {
		if b.kind == blockTable {
			for _, part := range splitTableBlock(b.text, maxRunes) {
				expanded = append(expanded, textBlock{heading: b.heading, text: part, kind: blockTable})
			}
			continue
		}
		expanded = append(expanded, b)
	}
	return expanded
}

type headingEntry struct {
	level int
	title string
}

// parseHeadingLine 解析 "# 标题" 形式的 Markdown 标题行，返回级别（1-6）、标题文本与是否成功。
func parseHeadingLine(trimmed string) (int, string, bool) {
	if !strings.HasPrefix(trimmed, "#") {
		return 0, "", false
	}
	level := 0
	for level < len(trimmed) && trimmed[level] == '#' {
		level++
	}
	if level == 0 || level > 6 {
		return 0, "", false
	}
	rest := trimmed[level:]
	if !strings.HasPrefix(rest, " ") && !strings.HasPrefix(rest, "\t") {
		return 0, "", false
	}
	title := strings.TrimSpace(strings.TrimRight(rest, "#"))
	if title == "" {
		return 0, "", false
	}
	return level, title, true
}

// splitTableBlock 把大表格按数据行拆成多段，每段保留表头（前两行：列名 + 分隔线），
// 避免一个超长表格被截断后模型看不到列名。
func splitTableBlock(table string, maxRunes ...int) []string {
	limit := 1200
	if len(maxRunes) > 0 && maxRunes[0] > 0 {
		limit = maxRunes[0]
	}
	lines := strings.Split(table, "\n")
	if utf8.RuneCountInString(table) <= limit || len(lines) <= 4 {
		return []string{table}
	}
	headerLines := 1
	if len(lines) >= 2 && strings.Contains(lines[1], "---") {
		headerLines = 2
	}
	header := strings.Join(lines[:headerLines], "\n")
	headerLen := utf8.RuneCountInString(header)
	parts := make([]string, 0, 4)
	cur := []string{header}
	curLen := headerLen
	for _, row := range lines[headerLines:] {
		rowLen := utf8.RuneCountInString(row)
		if curLen+rowLen+1 > limit && len(cur) > headerLines {
			parts = append(parts, strings.Join(cur, "\n"))
			cur = []string{header}
			curLen = headerLen
		}
		cur = append(cur, row)
		curLen += rowLen + 1
	}
	if len(cur) > headerLines {
		parts = append(parts, strings.Join(cur, "\n"))
	}
	if len(parts) == 0 {
		return []string{table}
	}
	return parts
}

// splitLongText 对单个超长段落做带 overlap 的滑窗切分。
func splitLongText(text string, maxRunes, overlap int) []string {
	runes := []rune(text)
	if len(runes) <= maxRunes {
		return []string{text}
	}
	out := make([]string, 0, len(runes)/maxRunes+1)
	for start := 0; start < len(runes); {
		end := start + maxRunes
		if end > len(runes) {
			end = len(runes)
		}
		out = append(out, strings.TrimSpace(string(runes[start:end])))
		if end == len(runes) {
			break
		}
		next := end - overlap
		if next <= start {
			next = end
		}
		start = next
	}
	return out
}
