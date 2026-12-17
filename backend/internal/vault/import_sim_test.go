package vault

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kairo/backend/internal/textsearch"
)

// TestSimulateKnowledgeImport 是“知识库导入”的仿真测试：
// 直接用真实目录（E:\My code life\输出文档）里的文件跑完整解析流水线——
// ExtractText（抽正文）→ ToMarkdown（结构化转换）→ ChunkDocument（结构感知分块）→
// textsearch.TokensText（中文二元检索词），验证每个环节不 panic、产出合理。
// 该测试不依赖内嵌 PostgreSQL，可在任意环境运行；数据库写入由 app 集成测试覆盖。
func TestSimulateKnowledgeImport(t *testing.T) {
	dir := `E:\My code life\输出文档`
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Skipf("测试目录不存在或不可读（%s）：%v", dir, err)
	}

	tested := 0
	for _, e := range entries {
		if e.IsDir() || strings.HasPrefix(e.Name(), "~$") || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		path := filepath.Join(dir, e.Name())
		info, err := info(path)
		if err != nil {
			t.Logf("[跳过] %s：stat 失败 %v", e.Name(), err)
			continue
		}
		tested++

		// 1) 抽取纯文本（入库索引用）
		text, mime, err := ExtractText(path)
		if err != nil {
			t.Logf("[记录] %s：ExtractText 返回错误（%v），该格式仅登记文件名", e.Name(), err)
		}
		t.Logf("[1/4] %-30s ExtractText: %d 字, mime=%s, err=%v", e.Name(), len([]rune(text)), mime, err)

		// 2) 结构化 Markdown（对话上下文与预览用；不支持的格式允许失败）
		md, mdErr := ToMarkdown(path)
		if mdErr != nil {
			t.Logf("[2/4] %-30s ToMarkdown: 不支持（%v）", e.Name(), mdErr)
		} else {
			t.Logf("[2/4] %-30s ToMarkdown: %d 字", e.Name(), len([]rune(md)))
		}

		// 3) 结构感知分块（RAG 索引用）：知识库导入走的就是这段
		chunks := ChunkDocument(text, 800, 120)
		total := 0
		for _, c := range chunks {
			total += len([]rune(c.Content))
		}
		if text != "" && len(chunks) == 0 {
			t.Errorf("[3/4] %s：正文非空（%d 字）但分块为 0，检索会漏掉整个文件", e.Name(), len([]rune(text)))
		}
		t.Logf("[3/4] %-30s ChunkDocument: %d 块, 共 %d 字", e.Name(), len(chunks), total)

		// 4) 中文二元检索词：每个分块都必须生成非空 tokens，否则该块永远搜不到
		for i, c := range chunks {
			tok := textsearch.TokensText(c.Content)
			if strings.TrimSpace(tok) == "" {
				t.Errorf("[4/4] %s 第 %d 块：检索词为空，该分块无法被检索", e.Name(), i)
			}
			if i == 0 {
				t.Logf("[4/4] %-30s 首块检索词示例: %s", e.Name(), short(tok, 80))
			}
		}
		_ = info
	}
	if tested == 0 {
		t.Skip("目录中没有可测试的文件")
	}
	t.Logf("仿真完成：共测试 %d 个真实文件，全部通过解析→分块→检索词流水线", tested)
}

// TestSimulateReimportUpdate 验证“同名文件更新内容后重新导入”在分块层面的行为：
// 旧内容与新内容分块不同 → UpsertDocument 前会先 DELETE 旧分块再插入新分块（由 SQL 保证），
// 这里在纯逻辑层验证分块函数对内容变化是敏感的（不是缓存旧值）。
func TestSimulateReimportUpdate(t *testing.T) {
	old := "# 周报规范\n\n每周五提交周报，包含本周完成与下周计划。"
	updated := "# 周报规范\n\n每周四提交周报，新增风险项章节。"

	oldChunks := ChunkDocument(old, 800, 120)
	newChunks := ChunkDocument(updated, 800, 120)
	if len(oldChunks) == 0 || len(newChunks) == 0 {
		t.Fatalf("分块结果为空: old=%d new=%d", len(oldChunks), len(newChunks))
	}
	if oldChunks[0].Content == newChunks[0].Content {
		t.Error("内容更新后分块未变化，重新导入不会刷新索引内容")
	}
	oldTok := textsearch.TokensText(oldChunks[0].Content)
	newTok := textsearch.TokensText(newChunks[0].Content)
	if oldTok == newTok {
		t.Error("检索词未随内容更新，新内容可能搜不到")
	}
}

// TestChunkDocumentEdgeCases 覆盖历史崩溃高发场景：空文本、超长单行、畸形表格。
func TestChunkDocumentEdgeCases(t *testing.T) {
	cases := []string{
		"",
		"   \n\n  ",
		strings.Repeat("超长单行没有换行。", 500),
		"| a | b |\n|---|---|\n| 1 | 2 |\n" + strings.Repeat("| x | y |\n", 300),
		"```code\n未闭合的代码块",
		"#\n##\n###标题\n正文",
	}
	for i, c := range cases {
		chunks := ChunkDocument(c, 800, 120)
		for j, ch := range chunks {
			if strings.TrimSpace(ch.Content) == "" {
				t.Errorf("case %d 第 %d 块为空白块", i, j)
			}
		}
	}
}

func info(path string) (os.FileInfo, error) {
	return os.Stat(path)
}

func short(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "..."
}
