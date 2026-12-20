package websearch

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
)

const (
	userAgent  = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
	acceptLang = "zh-CN,zh;q=0.9,en;q=0.8"
)

// Public endpoints collected from DDDMUC/dsh-free-search + domestic 360 Search (so.com).
var (
	SoURL            = "https://www.so.com/s"
	BingURL          = "https://www.bing.com/search"
	DDGLiteURL       = "https://lite.duckduckgo.com/lite/"
	AnySearchURL     = "https://api.anysearch.com/v1/search"
	TavilyURL        = "https://api.tavily.com/search"
	ExaAPIURL        = "https://api.exa.ai/search"
	ExaMCPURL        = "https://mcp.exa.ai/mcp"
	YouFreeURL       = "https://api.you.com/v1/agents/search"
	YouKeyedURL      = "https://ydc-index.io/v1/search"
	SearxngInstances = []string{
		"https://opnxng.com",
		"https://priv.au",
		"https://searx.be",
		"https://searx.tiekoetter.com",
		"https://search.inetol.net",
		"https://paulgo.io",
	}

	sharedHTTPClient = &http.Client{
		Timeout: 6 * time.Second,
		Transport: &http.Transport{
			MaxIdleConns:        24,
			MaxIdleConnsPerHost: 8,
			IdleConnTimeout:     60 * time.Second,
			TLSHandshakeTimeout: 4 * time.Second,
		},
	}
)

type SearchConfig struct {
	Enabled    bool   `json:"enabled"`
	Engine     string `json:"engine"` // auto | bing | ddg-lite | anysearch | searxng | tavily | exa | you
	AutoIntent bool   `json:"auto_intent"`
	SearxngURL string `json:"searxng_url"`
	TavilyKey  string `json:"tavily_key"`
	ExaKey     string `json:"exa_key"`
	YouKey     string `json:"you_key"`
}

type SearchResult struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	Snippet string `json:"snippet"`
	Engine  string `json:"engine"`
}

type SearchResponse struct {
	Query        string         `json:"query"`
	EngineUsed   string         `json:"engine_used"`
	Intent       string         `json:"intent"`
	Results      []SearchResult `json:"results"`
	Attempted    []string       `json:"attempted"`
	FallbackNote string         `json:"fallback_note,omitempty"`
}

var (
	intentFinanceRe  = regexp.MustCompile(`(?i)股票|基金|财报|利率|汇率|贷款|债券|通胀|市值|IPO|加密货币|比特币|stock|equity|fund|earnings|inflation|interest rate|forex|lpr|crypto|bitcoin|nasdaq|nyse`)
	intentAcademicRe = regexp.MustCompile(`(?i)论文|文献|学术|引用|期刊|会议|研究综述|arxiv|doi|citation|paper|study|pubmed|scholar|journal|conference|preprint`)
	intentCodeRe     = regexp.MustCompile(`(?i)代码|报错|编译|函数|接口|依赖|仓库|github|gitlab|npm|pypi|python|javascript|typescript|rust|golang|java|docker|kubernetes|stack trace|exception|regex|api error`)
	intentNewsRe     = regexp.MustCompile(`(?i)新闻|最新|今天|昨天|本周|本月|今年|发布|突发|breaking|today|latest|this week|this month|announced|launch`)
	intentShoppingRe = regexp.MustCompile(`(?i)价格|购买|优惠|折扣|测评|推荐|哪款|性价比|price|buy|discount|deal|review|best|cheap`)

	explicitSearchRe = regexp.MustCompile(`(?i)搜索|搜一下|帮我搜|查一下网|上网查|联网查|联网搜|百度一下|google一下|web\s*search|search\s+for`)
	realtimeCueRe    = regexp.MustCompile(`(?i)最新|今天.*(新闻|天气|股价|汇率|发生)|实时|刚刚|本周|本月|2026年|官网|最新版|发布时间|多少钱|价格|天气预报|股价|汇率|比特币`)
	localOnlyRe      = regexp.MustCompile(`(?i)知识库|资料库|记忆库|本地文件|工作区|日历|提醒|定时任务|周报|合同|skill|技能|插件|模块|harness`)

	soItemRe     = regexp.MustCompile(`(?s)<li[^>]*class="[^"]*res-list[^"]*"[^>]*>(.*?)</li>`)
	soTitleRe    = regexp.MustCompile(`(?s)<h3[^>]*class="[^"]*res-title[^"]*"[^>]*>.*?<a([^>]*)>(.*?)</a>`)
	soHrefRe     = regexp.MustCompile(`href="([^"]+)"`)
	soMDURLRe    = regexp.MustCompile(`data-mdurl="([^"]+)"`)
	soDescRe     = regexp.MustCompile(`(?s)<p[^>]*class="[^"]*res-desc[^"]*"[^>]*>(.*?)</p>`)
	bingAlgoRe   = regexp.MustCompile(`(?s)<li[^>]*class="[^"]*b_algo[^"]*"[^>]*>(.*?)</li>`)
	bingTitleRe  = regexp.MustCompile(`(?s)<h2[^>]*>.*?<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>`)
	bingSnipRe   = regexp.MustCompile(`(?s)<(?:p|div)[^>]*class="[^"]*b_(?:caption|lineclamp|paractl)[^"]*"[^>]*>(.*?)</(?:p|div)>`)
	ddgLinkRe    = regexp.MustCompile(`(?s)<a[^>]*class=['"]result-link['"][^>]*href="([^"]+)"[^>]*>(.*?)</a>|<a[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>(.*?)</a>`)
	ddgSnipRe    = regexp.MustCompile(`(?s)class=['"]result-snippet['"][^>]*>(.*?)</td>`)
	htmlTagRe    = regexp.MustCompile(`(?s)<[^>]+>`)
	multiSpaceRe = regexp.MustCompile(`\s+`)
)

func ClassifyIntent(query string) string {
	switch {
	case intentFinanceRe.MatchString(query):
		return "finance"
	case intentAcademicRe.MatchString(query):
		return "academic"
	case intentCodeRe.MatchString(query):
		return "code"
	case intentNewsRe.MatchString(query):
		return "news"
	case intentShoppingRe.MatchString(query):
		return "shopping"
	default:
		return "general"
	}
}

func hasChinese(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

// ShouldAutoSearch deterministically decides whether a chat turn warrants automatic web search.
func ShouldAutoSearch(userText string) bool {
	t := strings.TrimSpace(userText)
	if len([]rune(t)) < 3 {
		return false
	}
	if explicitSearchRe.MatchString(t) {
		return true
	}
	// Avoid firing web search for purely local vault/calendar/skill instructions.
	if localOnlyRe.MatchString(t) {
		return false
	}
	return realtimeCueRe.MatchString(t)
}

func SelectEngineOrder(cfg SearchConfig, query string) []string {
	intent := ClassifyIntent(query)
	var pool []string
	if intent == "academic" || intent == "code" {
		if hasChinese(query) {
			pool = []string{"so", "bing", "exa", "tavily", "ddg-lite", "anysearch", "searxng", "you"}
		} else {
			pool = []string{"exa", "tavily", "bing", "ddg-lite", "anysearch", "searxng", "you", "so"}
		}
	} else if hasChinese(query) {
		// Domestic Chinese queries route to 360 (so.com) first because cn.bing.com relaxes rare Chinese terms to single chars.
		pool = []string{"so", "bing", "anysearch", "tavily", "ddg-lite", "searxng", "you", "exa"}
	} else if intent == "news" || intent == "finance" || intent == "shopping" {
		pool = []string{"bing", "anysearch", "tavily", "ddg-lite", "searxng", "you", "exa", "so"}
	} else {
		pool = []string{"bing", "tavily", "exa", "ddg-lite", "anysearch", "searxng", "you", "so"}
	}

	preferred := strings.TrimSpace(strings.ToLower(cfg.Engine))
	if preferred == "" || preferred == "auto" {
		return pool
	}
	out := []string{preferred}
	for _, e := range pool {
		if e != preferred {
			out = append(out, e)
		}
	}
	return out
}

// isChineseRelaxedMismatch detects when an engine (notably cn.bing.com) dropped a multi-char Chinese term
// and returned unrelated single-character dictionary hits (e.g. "极创云计算" -> "极（汉语文字）_百度百科").
func isChineseRelaxedMismatch(query string, results []SearchResult) bool {
	if len(results) == 0 {
		return false
	}
	var han []rune
	for _, r := range query {
		if unicode.Is(unicode.Han, r) {
			han = append(han, r)
		}
	}
	if len(han) < 3 {
		return false
	}
	bigrams := make([]string, 0, len(han)-1)
	for i := 0; i < len(han)-1; i++ {
		bigrams = append(bigrams, string(han[i:i+2]))
	}
	for _, res := range results {
		blob := res.Title + " " + res.Snippet
		for _, bg := range bigrams {
			if strings.Contains(blob, bg) {
				return false
			}
		}
	}
	return true
}

func Search(ctx context.Context, cfg SearchConfig, query string, maxResults int) (*SearchResponse, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, fmt.Errorf("search query required")
	}
	if maxResults <= 0 || maxResults > 15 {
		maxResults = 6
	}
	intent := ClassifyIntent(q)
	order := SelectEngineOrder(cfg, q)
	preferred := strings.TrimSpace(strings.ToLower(cfg.Engine))
	resp := &SearchResponse{
		Query:     q,
		Intent:    intent,
		Results:   []SearchResult{},
		Attempted: []string{},
	}

	var errs []string
	client := sharedHTTPClient
	for _, eng := range order {
		if ctx.Err() != nil {
			break
		}
		resp.Attempted = append(resp.Attempted, eng)
		ectx, cancel := context.WithTimeout(ctx, 5*time.Second)
		var results []SearchResult
		var err error
		switch eng {
		case "so":
			results, err = searchSo(ectx, client, q, maxResults)
		case "bing":
			results, err = searchBing(ectx, client, q, maxResults)
		case "ddg-lite":
			results, err = searchDDGLite(ectx, client, q, maxResults)
		case "anysearch":
			results, err = searchAnySearch(ectx, client, q, maxResults)
		case "searxng":
			results, err = searchSearxng(ectx, client, cfg.SearxngURL, q, maxResults)
		case "tavily":
			results, err = searchTavily(ectx, client, cfg.TavilyKey, q, maxResults)
		case "exa":
			results, err = searchExa(ectx, client, cfg.ExaKey, q, maxResults)
		case "you":
			results, err = searchYou(ectx, client, cfg.YouKey, q, maxResults)
		default:
			err = fmt.Errorf("unknown engine %s", eng)
		}
		cancel()
		if err != nil {
			errs = append(errs, fmt.Sprintf("%s: %v", eng, err))
			continue
		}
		results = dedupeResults(results, maxResults)
		if len(results) > 0 {
			// Guard against cn.bing.com collapsing rare Chinese brand/entity queries to a single char.
			if eng == "bing" && isChineseRelaxedMismatch(q, results) && (preferred == "" || preferred == "auto") {
				errs = append(errs, "bing: 中文词被过度拆分（相关性不足），已自动切换")
				continue
			}
			resp.EngineUsed = eng
			resp.Results = results
			if len(resp.Attempted) > 1 {
				resp.FallbackNote = fmt.Sprintf("前序引擎不可用，已自动回退至 %s", eng)
			} else if eng == "bing" && isChineseRelaxedMismatch(q, results) {
				resp.FallbackNote = "提示：Bing 将该中文词拆分为单字返回，建议切换为「智能自动」或「360 搜索」"
			}
			return resp, nil
		}
		errs = append(errs, fmt.Sprintf("%s: empty results", eng))
	}
	return resp, fmt.Errorf("所有搜索引擎均未返回结果：%s", strings.Join(errs, " | "))
}

func dedupeResults(in []SearchResult, max int) []SearchResult {
	seen := map[string]bool{}
	out := make([]SearchResult, 0, len(in))
	for _, r := range in {
		u := strings.TrimSpace(r.URL)
		if u == "" || (!strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://")) || seen[u] {
			continue
		}
		seen[u] = true
		r.Title = cleanText(r.Title)
		r.Snippet = cleanText(r.Snippet)
		if r.Title == "" {
			r.Title = u
		}
		out = append(out, r)
		if len(out) >= max {
			break
		}
	}
	return out
}

func cleanText(s string) string {
	s = htmlTagRe.ReplaceAllString(s, " ")
	s = html.UnescapeString(s)
	return strings.TrimSpace(multiSpaceRe.ReplaceAllString(s, " "))
}

// DecodeBingURL unwraps Bing's bing.com/ck/a redirect link (u=a1<base64url>).
func DecodeBingURL(raw string) string {
	u := html.UnescapeString(strings.TrimSpace(raw))
	if !strings.Contains(strings.ToLower(u), "bing.com/ck/a") {
		return u
	}
	parsed, err := url.Parse(u)
	if err != nil {
		return u
	}
	enc := parsed.Query().Get("u")
	if enc == "" {
		return u
	}
	enc = strings.TrimPrefix(enc, "a1")
	decoded, err := base64.RawURLEncoding.DecodeString(enc)
	if err != nil {
		decoded, err = base64.URLEncoding.DecodeString(enc)
		if err != nil {
			return u
		}
	}
	out := string(decoded)
	if strings.HasPrefix(out, "http://") || strings.HasPrefix(out, "https://") {
		return out
	}
	return u
}

// DecodeDDGURL extracts the target URL from DuckDuckGo's uddg redirect link.
func DecodeDDGURL(raw string) string {
	u := html.UnescapeString(strings.TrimSpace(raw))
	if strings.HasPrefix(u, "//") {
		u = "https:" + u
	}
	if parsed, err := url.Parse(u); err == nil {
		if target := parsed.Query().Get("uddg"); target != "" {
			if strings.HasPrefix(target, "http://") || strings.HasPrefix(target, "https://") {
				return target
			}
		}
	}
	return u
}

func searchSo(ctx context.Context, client *http.Client, query string, max int) ([]SearchResult, error) {
	u := SoURL + "?q=" + url.QueryEscape(query)
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept-Language", acceptLang)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	blocks := soItemRe.FindAllStringSubmatch(string(body), max*2)
	out := make([]SearchResult, 0, len(blocks))
	for _, b := range blocks {
		tm := soTitleRe.FindStringSubmatch(b[1])
		if len(tm) < 3 {
			continue
		}
		attrs := tm[1]
		target := ""
		if mm := soMDURLRe.FindStringSubmatch(attrs); len(mm) >= 2 {
			target = html.UnescapeString(strings.TrimSpace(mm[1]))
		}
		if target == "" {
			if hm := soHrefRe.FindStringSubmatch(attrs); len(hm) >= 2 {
				target = html.UnescapeString(strings.TrimSpace(hm[1]))
			}
		}
		if target == "" {
			continue
		}
		snip := ""
		if dm := soDescRe.FindStringSubmatch(b[1]); len(dm) >= 2 {
			snip = cleanText(dm[1])
		}
		out = append(out, SearchResult{
			Title:   cleanText(tm[2]),
			URL:     target,
			Snippet: snip,
			Engine:  "so",
		})
	}
	return out, nil
}

func searchBing(ctx context.Context, client *http.Client, query string, max int) ([]SearchResult, error) {
	u := BingURL + "?q=" + url.QueryEscape(query) + "&adlt=off"
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept-Language", acceptLang)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	blocks := bingAlgoRe.FindAllStringSubmatch(string(body), max*2)
	out := make([]SearchResult, 0, len(blocks))
	for _, b := range blocks {
		tm := bingTitleRe.FindStringSubmatch(b[1])
		if len(tm) < 3 {
			continue
		}
		snip := ""
		if sm := bingSnipRe.FindStringSubmatch(b[1]); len(sm) >= 2 {
			snip = cleanText(sm[1])
		}
		out = append(out, SearchResult{
			Title:   cleanText(tm[2]),
			URL:     DecodeBingURL(tm[1]),
			Snippet: snip,
			Engine:  "bing",
		})
	}
	return out, nil
}

func searchDDGLite(ctx context.Context, client *http.Client, query string, max int) ([]SearchResult, error) {
	u := DDGLiteURL + "?q=" + url.QueryEscape(query) + "&adlt=-1"
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept-Language", acceptLang)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	htmlStr := string(body)
	links := ddgLinkRe.FindAllStringSubmatch(htmlStr, max*2)
	snips := ddgSnipRe.FindAllStringSubmatch(htmlStr, max*2)
	out := make([]SearchResult, 0, len(links))
	for i, m := range links {
		href, title := m[1], m[2]
		if href == "" {
			href, title = m[3], m[4]
		}
		snip := ""
		if i < len(snips) {
			snip = cleanText(snips[i][1])
		}
		out = append(out, SearchResult{
			Title:   cleanText(title),
			URL:     DecodeDDGURL(href),
			Snippet: snip,
			Engine:  "ddg-lite",
		})
	}
	return out, nil
}

func searchAnySearch(ctx context.Context, client *http.Client, query string, max int) ([]SearchResult, error) {
	payload, _ := json.Marshal(map[string]any{"query": query, "max_results": max})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, AnySearchURL, bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Results []struct {
			Title   string `json:"title"`
			URL     string `json:"url"`
			Snippet string `json:"snippet"`
			Content string `json:"content"`
		} `json:"results"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	out := make([]SearchResult, 0, len(parsed.Results))
	for _, r := range parsed.Results {
		snip := r.Snippet
		if snip == "" {
			snip = r.Content
		}
		out = append(out, SearchResult{Title: r.Title, URL: r.URL, Snippet: snip, Engine: "anysearch"})
	}
	return out, nil
}

func searchSearxng(ctx context.Context, client *http.Client, customURL, query string, max int) ([]SearchResult, error) {
	instances := make([]string, 0, len(SearxngInstances)+1)
	if strings.TrimSpace(customURL) != "" {
		instances = append(instances, strings.TrimRight(strings.TrimSpace(customURL), "/"))
	}
	instances = append(instances, SearxngInstances...)

	var lastErr error
	for _, base := range instances {
		u := fmt.Sprintf("%s/search?q=%s&format=json", base, url.QueryEscape(query))
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		req.Header.Set("User-Agent", userAgent)
		req.Header.Set("Accept", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		var parsed struct {
			Results []struct {
				Title   string `json:"title"`
				URL     string `json:"url"`
				Content string `json:"content"`
			} `json:"results"`
		}
		ok := resp.StatusCode == 200 && json.NewDecoder(resp.Body).Decode(&parsed) == nil
		resp.Body.Close()
		if !ok || len(parsed.Results) == 0 {
			lastErr = fmt.Errorf("%s HTTP %d", base, resp.StatusCode)
			continue
		}
		out := make([]SearchResult, 0, len(parsed.Results))
		for _, r := range parsed.Results {
			out = append(out, SearchResult{Title: r.Title, URL: r.URL, Snippet: r.Content, Engine: "searxng"})
			if len(out) >= max {
				break
			}
		}
		return out, nil
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("no searxng instance responded")
	}
	return nil, lastErr
}

func searchTavily(ctx context.Context, client *http.Client, apiKey, query string, max int) ([]SearchResult, error) {
	payload, _ := json.Marshal(map[string]any{
		"query":        query,
		"max_results":  max,
		"search_depth": "basic",
	})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, TavilyURL, bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if strings.TrimSpace(apiKey) != "" {
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(apiKey))
	} else {
		req.Header.Set("x-tavily-access-mode", "keyless")
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Results []struct {
			Title   string `json:"title"`
			URL     string `json:"url"`
			Content string `json:"content"`
		} `json:"results"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	out := make([]SearchResult, 0, len(parsed.Results))
	for _, r := range parsed.Results {
		out = append(out, SearchResult{Title: r.Title, URL: r.URL, Snippet: r.Content, Engine: "tavily"})
	}
	return out, nil
}

func searchExa(ctx context.Context, client *http.Client, apiKey, query string, max int) ([]SearchResult, error) {
	if strings.TrimSpace(apiKey) != "" {
		payload, _ := json.Marshal(map[string]any{
			"query":      query,
			"type":       "auto",
			"numResults": max,
			"contents":   map[string]any{"highlights": map[string]any{"highlightsPerUrl": 1}},
		})
		req, _ := http.NewRequestWithContext(ctx, http.MethodPost, ExaAPIURL, bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json")
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(apiKey))
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
		}
		var parsed struct {
			Results []struct {
				Title      string   `json:"title"`
				URL        string   `json:"url"`
				Highlights []string `json:"highlights"`
			} `json:"results"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
			return nil, err
		}
		out := make([]SearchResult, 0, len(parsed.Results))
		for _, r := range parsed.Results {
			snip := ""
			if len(r.Highlights) > 0 {
				snip = r.Highlights[0]
			}
			out = append(out, SearchResult{Title: r.Title, URL: r.URL, Snippet: snip, Engine: "exa"})
		}
		return out, nil
	}

	// Keyless anonymous MCP endpoint (mcp.exa.ai/mcp)
	payload, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "tools/call",
		"params": map[string]any{
			"name":      "web_search_exa",
			"arguments": map[string]any{"query": query, "numResults": max},
		},
	})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, ExaMCPURL, bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	return parseExaMCPText(string(raw), max), nil
}

func parseExaMCPText(raw string, max int) []SearchResult {
	// Handles SSE ("data: {...}") or direct JSON-RPC response containing Title:/URL:/Text: blocks.
	text := raw
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "data:") {
			var rpc struct {
				Result struct {
					Content []struct {
						Text string `json:"text"`
					} `json:"content"`
				} `json:"result"`
			}
			if json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(line, "data:"))), &rpc) == nil && len(rpc.Result.Content) > 0 {
				text = rpc.Result.Content[0].Text
				break
			}
		}
	}
	if text == raw {
		var rpc struct {
			Result struct {
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
		}
		if json.Unmarshal([]byte(raw), &rpc) == nil && len(rpc.Result.Content) > 0 {
			text = rpc.Result.Content[0].Text
		}
	}

	var out []SearchResult
	var cur SearchResult
	flush := func() {
		if cur.URL != "" {
			cur.Engine = "exa"
			out = append(out, cur)
		}
		cur = SearchResult{}
	}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "Title:"):
			flush()
			cur.Title = strings.TrimSpace(strings.TrimPrefix(line, "Title:"))
		case strings.HasPrefix(line, "URL:"):
			cur.URL = strings.TrimSpace(strings.TrimPrefix(line, "URL:"))
		case strings.HasPrefix(line, "Text:"):
			cur.Snippet = strings.TrimSpace(strings.TrimPrefix(line, "Text:"))
		}
		if len(out) >= max {
			break
		}
	}
	flush()
	return out
}

func searchYou(ctx context.Context, client *http.Client, apiKey, query string, max int) ([]SearchResult, error) {
	base := YouFreeURL
	if strings.TrimSpace(apiKey) != "" {
		base = YouKeyedURL
	}
	u := fmt.Sprintf("%s?query=%s&count=%d", base, url.QueryEscape(query), max)
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "kairo/free-search")
	if strings.TrimSpace(apiKey) != "" {
		req.Header.Set("X-API-Key", strings.TrimSpace(apiKey))
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Results struct {
			Web []struct {
				Title       string   `json:"title"`
				URL         string   `json:"url"`
				Description string   `json:"description"`
				Snippets    []string `json:"snippets"`
			} `json:"web"`
		} `json:"results"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	out := make([]SearchResult, 0, len(parsed.Results.Web))
	for _, r := range parsed.Results.Web {
		snip := strings.Join(r.Snippets, " ")
		if snip == "" {
			snip = r.Description
		}
		out = append(out, SearchResult{Title: r.Title, URL: r.URL, Snippet: snip, Engine: "you"})
	}
	return out, nil
}
