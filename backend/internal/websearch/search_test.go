package websearch

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDecodeURLs(t *testing.T) {
	target := "https://example.com/hello?a=1"
	enc := "a1" + base64.RawURLEncoding.EncodeToString([]byte(target))
	gotBing := DecodeBingURL("https://www.bing.com/ck/a?!&&u=" + enc)
	if gotBing != target {
		t.Fatalf("DecodeBingURL got %q want %q", gotBing, target)
	}
	gotDDG := DecodeDDGURL("//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fhello%3Fa%3D1")
	if gotDDG != target {
		t.Fatalf("DecodeDDGURL got %q want %q", gotDDG, target)
	}
}

func TestIntentAndAutoSearch(t *testing.T) {
	if got := ClassifyIntent("Go golang error stack trace"); got != "code" {
		t.Fatalf("expected code intent, got %q", got)
	}
	if got := ClassifyIntent("最新美元汇率"); got != "finance" {
		t.Fatalf("expected finance intent, got %q", got)
	}
	if !ShouldAutoSearch("帮我搜一下今天的最新科技新闻") {
		t.Fatalf("expected ShouldAutoSearch=true for explicit search cue")
	}
	if ShouldAutoSearch("查一下知识库里的周报模板") {
		t.Fatalf("expected ShouldAutoSearch=false for local vault query")
	}
	order := SelectEngineOrder(SearchConfig{Engine: "auto"}, "arxiv paper transformer")
	if order[0] != "exa" {
		t.Fatalf("expected exa first for academic auto query, got %v", order)
	}
	pref := SelectEngineOrder(SearchConfig{Engine: "tavily"}, "你好")
	if pref[0] != "tavily" {
		t.Fatalf("expected explicit engine tavily first, got %v", pref)
	}
}

func TestSearchFallbackWithMockServers(t *testing.T) {
	origBing, origDDG, origAny, origTavily := BingURL, DDGLiteURL, AnySearchURL, TavilyURL
	defer func() {
		BingURL, DDGLiteURL, AnySearchURL, TavilyURL = origBing, origDDG, origAny, origTavily
	}()

	failSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "rate limited", http.StatusTooManyRequests)
	}))
	defer failSrv.Close()

	ddgSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`<table>
			<tr><td><a class='result-link' href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fgo.dev">Go Official</a></td></tr>
			<tr><td class='result-snippet'>The Go programming language</td></tr>
		</table>`))
	}))
	defer ddgSrv.Close()

	tavilySrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-tavily-access-mode") != "keyless" {
			http.Error(w, "missing keyless header", 400)
			return
		}
		_, _ = w.Write([]byte(`{"results":[{"title":"Tavily Hit","url":"https://tavily.com","content":"keyless works"}]}`))
	}))
	defer tavilySrv.Close()

	BingURL = failSrv.URL
	AnySearchURL = failSrv.URL
	DDGLiteURL = ddgSrv.URL
	TavilyURL = tavilySrv.URL

	// Expect bing (429) -> tavily (200 keyless)
	res, err := Search(context.Background(), SearchConfig{Enabled: true, Engine: "auto"}, "Go language", 5)
	if err != nil {
		t.Fatalf("Search failed: %v", err)
	}
	if res.EngineUsed != "tavily" || len(res.Results) != 1 || res.FallbackNote == "" {
		t.Fatalf("unexpected fallback response: %+v", res)
	}

	// Explicit ddg-lite HTML parsing
	res2, err := Search(context.Background(), SearchConfig{Enabled: true, Engine: "ddg-lite"}, "Go language", 5)
	if err != nil || res2.EngineUsed != "ddg-lite" || res2.Results[0].URL != "https://go.dev" {
		t.Fatalf("ddg-lite parse failed: res=%+v err=%v", res2, err)
	}
}

func TestChineseRoutingAndSoParserAndBingRelaxGuard(t *testing.T) {
	// Chinese auto queries must route to so.com first.
	order := SelectEngineOrder(SearchConfig{Engine: "auto"}, "极创云计算")
	if order[0] != "so" {
		t.Fatalf("expected so first for Chinese query, got %v", order)
	}

	// Single-char Bing relaxation must be detected.
	bingRelaxed := []SearchResult{
		{Title: "极（汉语文字）_百度百科", URL: "https://baike.baidu.com/item/1", Snippet: "极字释义", Engine: "bing"},
		{Title: "極 jí - 汉典", URL: "https://www.zdic.net/hans/1", Snippet: "字典", Engine: "bing"},
	}
	if !isChineseRelaxedMismatch("极创云计算", bingRelaxed) {
		t.Fatalf("expected isChineseRelaxedMismatch=true for single-char Bing dictionary hits")
	}

	origSo, origBing := SoURL, BingURL
	defer func() {
		SoURL, BingURL = origSo, origBing
	}()

	soSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`<ul class="result">
			<li class="res-list"><h3 class="res-title"><a href="https://www.so.com/link?m=abc" data-mdurl="https://www.yuntue.com/info/jichuangyun"><em>极创云</em> - 云服务器网</a></h3>
			<p class="res-desc"><span data-result-summary><em>极创云计算</em>为深圳市天启创值贸易有限公司的云服务品牌</span></p></li>
		</ul>`))
	}))
	defer soSrv.Close()

	bingBadSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`<li class="b_algo"><h2><a href="https://baike.baidu.com/item/1">极（汉语文字）_百度百科</a></h2><div class="b_caption"><p>极字的意思</p></div></li>`))
	}))
	defer bingBadSrv.Close()

	SoURL = soSrv.URL
	BingURL = bingBadSrv.URL

	res, err := Search(context.Background(), SearchConfig{Enabled: true, Engine: "auto"}, "极创云计算", 5)
	if err != nil {
		t.Fatalf("so Search failed: %v", err)
	}
	if res.EngineUsed != "so" || len(res.Results) != 1 || res.Results[0].URL != "https://www.yuntue.com/info/jichuangyun" {
		t.Fatalf("unexpected so.com parsed result: %+v", res)
	}

	// Forced bing mode still returns results with a helpful warning note instead of silently failing.
	resBing, err := Search(context.Background(), SearchConfig{Enabled: true, Engine: "bing"}, "极创云计算", 5)
	if err != nil || resBing.EngineUsed != "bing" || resBing.FallbackNote == "" {
		t.Fatalf("expected forced bing warning note, got res=%+v err=%v", resBing, err)
	}
}
