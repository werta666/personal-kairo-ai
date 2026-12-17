package vault_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kairo/backend/internal/exporter"
	"kairo/backend/internal/vault"
)

func TestOfficeMarkdownRoundTrip(t *testing.T) {
	dir := t.TempDir()

	xlsx, err := exporter.MarkdownToXLSX("| 部门 | 营收 |\n| --- | --- |\n| 华东 | 128000 |\n| 华南 | 96000 |\n")
	if err != nil {
		t.Fatal(err)
	}
	xp := filepath.Join(dir, "sales.xlsx")
	_ = os.WriteFile(xp, xlsx, 0o644)
	md, err := vault.ToMarkdown(xp)
	if err != nil || !strings.Contains(md, "| 华东 | 128000 |") || !strings.Contains(md, "| --- |") {
		t.Fatalf("xlsx -> markdown table failed: %q (err=%v)", md, err)
	}

	docx, err := exporter.MarkdownToDOCX("周报", "# 本周结论\n营收增长 12%")
	if err != nil {
		t.Fatal(err)
	}
	dp := filepath.Join(dir, "r.docx")
	_ = os.WriteFile(dp, docx, 0o644)
	md, err = vault.ToMarkdown(dp)
	if err != nil || !strings.Contains(md, "本周结论") || !strings.Contains(md, "营收增长 12%") {
		t.Fatalf("docx -> markdown failed: %q (err=%v)", md, err)
	}
}
