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
