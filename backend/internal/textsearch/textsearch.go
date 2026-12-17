// Package textsearch 提供轻量的本地文本检索基础设施：
// 中文按“二元切分（bigram）”生成检索词，英文/数字按完整单词切分。
// 这样无需任何向量模型或外部分词扩展，就能让 PostgreSQL 的 tsvector 对中文自然语言查询生效，
// 同时配合 Go 侧重排实现“关键词 + 覆盖度 + 短语精确命中”的混合检索。
package textsearch

import (
	"strings"
	"unicode"
)

// isCJK 判断一个字符是否属于中日韩表意文字/假名/谚文等需要二元切分的文字。
func isCJK(r rune) bool {
	return unicode.Is(unicode.Han, r) ||
		unicode.Is(unicode.Hiragana, r) ||
		unicode.Is(unicode.Katakana, r) ||
		unicode.Is(unicode.Hangul, r)
}

// Tokenize 把文本切成可索引的检索词：
//   - 英文/数字连续串：转小写后作为一个词（长度 >= 2 才保留，避免单字母噪声）；
//   - 中文连续串：切成相邻两字组成的二元词（如“周报撰写规范” → 周报/报撰/撰写/写规/规范）；
//     单字独立出现时保留该单字。
//
// 中文二元切分是 Lucene CJKAnalyzer / Bleve CJK analyzer 等成熟检索引擎的通用做法，
// 不需要词典也能获得稳定的召回率。
func Tokenize(text string) []string {
	tokens := make([]string, 0, len(text)/2+1)
	if text == "" {
		return tokens
	}
	runes := []rune(strings.ToLower(text))
	buf := make([]rune, 0, 16)

	flush := func() {
		if len(buf) == 0 {
			return
		}
		if isCJK(buf[0]) {
			if len(buf) == 1 {
				tokens = append(tokens, string(buf[0]))
			} else {
				for i := 0; i+1 < len(buf); i++ {
					tokens = append(tokens, string(buf[i:i+2]))
				}
			}
		} else if len(buf) >= 2 {
			tokens = append(tokens, string(buf))
		}
		buf = buf[:0]
	}

	for _, r := range runes {
		// 字母与数字参与分词；标点、空白、符号全部作为分隔符。
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			if len(buf) > 0 && isCJK(r) != isCJK(buf[0]) {
				flush()
			}
			buf = append(buf, r)
		} else {
			flush()
		}
	}
	flush()
	return tokens
}

// EstimateTokens 估算一段文本的模型 token 数（用于上下文压缩阈值判断）：
// 中文/日韩等 CJK 字符按约 1 token/字，其余 ASCII 字符按约 4 字符/token，略微保守。
func EstimateTokens(s string) int {
	if s == "" {
		return 0
	}
	cjk, other := 0, 0
	for _, r := range s {
		if isCJK(r) {
			cjk++
		} else {
			other++
		}
	}
	return cjk + (other+3)/4
}

// TokensText 把文本转换成以空格分隔的检索词串，用于写入 PostgreSQL 的 search_tokens 列。
// PostgreSQL 的 simple 配置会按空格切分，从而把每个二元词/单词当作独立词项建立 GIN 索引。
func TokensText(text string) string {
	return strings.Join(Tokenize(text), " ")
}

// queryStopwords 过滤自然语言提问里高频但无区分度的词项，避免干扰 tsquery 与覆盖度。
var queryStopwords = map[string]struct{}{
	// 常见英文虚词
	"or": {}, "and": {}, "the": {}, "of": {}, "to": {}, "in": {}, "on": {}, "is": {}, "are": {},
	"was": {}, "be": {}, "as": {}, "at": {}, "by": {}, "it": {}, "for": {}, "with": {}, "from": {},
	"that": {}, "this": {}, "an": {}, "if": {},
	// 常见中文口语/提问二元组
	"帮我": {}, "我找": {}, "找一": {}, "一下": {}, "请问": {}, "请帮": {}, "帮忙": {},
	"我们": {}, "你们": {}, "他们": {}, "这个": {}, "那个": {}, "哪些": {}, "什么": {},
	"怎么": {}, "如何": {}, "为何": {}, "关于": {}, "有关": {}, "可以": {}, "能否": {},
	"是否": {}, "以及": {}, "然后": {}, "我想": {}, "我要": {}, "需要": {}, "一个": {},
}

// QueryTokens 返回去重并过滤口语停用词后的查询检索词（保留出现顺序），最多保留 64 个以控制 tsquery 复杂度。
// 如果查询只有单字符英文/标点等无法分词的输入，则退化为原样小写文本，保证 LIKE 兜底仍可工作。
func QueryTokens(query string) []string {
	raw := Tokenize(query)
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, t := range raw {
		if _, ok := seen[t]; ok {
			continue
		}
		if _, stop := queryStopwords[t]; stop {
			continue
		}
		seen[t] = struct{}{}
		out = append(out, t)
		if len(out) >= 64 {
			break
		}
	}
	if len(out) == 0 {
		// 只保留字母/数字/汉字作为兜底词项，避免标点符号进入 tsquery 造成语法错误。
		var fb []rune
		for _, r := range strings.ToLower(strings.TrimSpace(query)) {
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				fb = append(fb, r)
			}
		}
		if len(fb) > 0 {
			out = append(out, string(fb))
		}
	}
	return out
}

// TsQuery 把查询检索词拼成 PostgreSQL tsquery 字符串（OR 语义）。
// Tokenize 只产出字母/数字/汉字，因此不存在引号或运算符注入问题。
func TsQuery(tokens []string) string {
	safe := make([]string, 0, len(tokens))
	for _, t := range tokens {
		t = strings.TrimSpace(t)
		if t == "" {
			continue
		}
		safe = append(safe, t)
	}
	return strings.Join(safe, " | ")
}

// TokenSet 返回文本的检索词集合，用于计算覆盖率与 Jaccard 相似度。
func TokenSet(text string) map[string]struct{} {
	set := make(map[string]struct{})
	for _, t := range Tokenize(text) {
		set[t] = struct{}{}
	}
	return set
}

// Coverage 计算 queryTokens 中有多少比例出现在 text 的检索词集合里。
// 返回值同时包含命中数与总查询词数，便于排序时综合判断。
func Coverage(queryTokens []string, text string) (matched int, total int) {
	total = len(queryTokens)
	if total == 0 {
		return 0, 0
	}
	textSet := TokenSet(text)
	for _, qt := range queryTokens {
		if _, ok := textSet[qt]; ok {
			matched++
		}
	}
	return matched, total
}

// Jaccard 计算两个集合的 Jaccard 相似度（交集 / 并集），用于记忆去重。
func Jaccard(a, b map[string]struct{}) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0
	}
	inter := 0
	for k := range a {
		if _, ok := b[k]; ok {
			inter++
		}
	}
	union := len(a) + len(b) - inter
	if union == 0 {
		return 0
	}
	return float64(inter) / float64(union)
}

// JaccardText 直接比较两段文本的检索词 Jaccard 相似度。
func JaccardText(a, b string) float64 {
	return Jaccard(TokenSet(a), TokenSet(b))
}

// Snippet 从文本中截取围绕查询命中位置的摘要片段（按字符数截断）。
// 如果找不到精确子串，则退化为开头一段文本。
func Snippet(text, query string, maxRunes int) string {
	text = strings.TrimSpace(text)
	if maxRunes <= 0 {
		maxRunes = 260
	}
	runes := []rune(text)
	if len(runes) <= maxRunes {
		return text
	}
	q := strings.TrimSpace(query)
	if q != "" {
		lowerText := strings.ToLower(text)
		lowerQ := strings.ToLower(q)
		if idx := strings.Index(lowerText, lowerQ); idx >= 0 {
			// 计算命中的字符（rune）位置，避免中英文混排时字节偏移错位。
			runeIdx := len([]rune(lowerText[:idx]))
			start := runeIdx - maxRunes/3
			if start < 0 {
				start = 0
			}
			end := start + maxRunes
			if end > len(runes) {
				end = len(runes)
				start = end - maxRunes
				if start < 0 {
					start = 0
				}
			}
			out := string(runes[start:end])
			if start > 0 {
				out = "…" + out
			}
			if end < len(runes) {
				out += "…"
			}
			return out
		}
	}
	return string(runes[:maxRunes]) + "…"
}
