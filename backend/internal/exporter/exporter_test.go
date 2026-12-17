package exporter

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func validateZipXML(t *testing.T, raw []byte) map[string]string {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("open zip failed: %v", err)
	}
	entries := make(map[string]string, len(zr.File))
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatalf("open entry %s: %v", f.Name, err)
		}
		b, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			t.Fatalf("read entry %s: %v", f.Name, err)
		}
		entries[f.Name] = string(b)
		if strings.HasSuffix(f.Name, ".xml") || strings.HasSuffix(f.Name, ".rels") {
			dec := xml.NewDecoder(bytes.NewReader(b))
			for {
				if _, err := dec.Token(); err == io.EOF {
					break
				} else if err != nil {
					t.Fatalf("invalid XML in %s: %v\n%s", f.Name, err, string(b))
				}
			}
		}
	}
	return entries
}

func TestMarkdownToXLSXCustomSheetNames(t *testing.T) {
	md := `# 月度养护台账

## 养护单位汇总:2026/12
| 单位 | 完成数 | 里程(KM) |
| --- | --- | --- |
| 第一养护公司 | 12 | 24.5 |

## 异常问题清单
| 单位 | 问题 |
| --- | --- |
| 第二养护公司 | 超出单条3KM限制 |
`
	raw, err := MarkdownToXLSX(md)
	if err != nil {
		t.Fatalf("MarkdownToXLSX failed: %v", err)
	}
	entries := validateZipXML(t, raw)
	wb := entries["xl/workbook.xml"]
	if !strings.Contains(wb, `name="养护单位汇总 2026 12"`) {
		t.Fatalf("expected sanitized heading sheet name in workbook.xml, got: %s", wb)
	}
	if !strings.Contains(wb, `name="异常问题清单"`) {
		t.Fatalf("expected second sheet name in workbook.xml, got: %s", wb)
	}
	if entries["xl/worksheets/sheet1.xml"] == "" || entries["xl/worksheets/sheet2.xml"] == "" {
		t.Fatalf("expected both sheet1.xml and sheet2.xml")
	}
}

func TestMarkdownToPPTXValidOOXML(t *testing.T) {
	md := `# 12月排水管网养护汇报

## 本月执行概览
- 共收集 12 家养护单位计划表
- 发现异常工单 3 条，均已闭环

## 单位完成情况
| 单位 | 计划数 | 状态 |
| --- | --- | --- |
| 第一养护公司 | 10 | 已达标 |
| 第二养护公司 | 8 | 待整改 |
`
	raw, err := MarkdownToPPTX("12月排水管网养护汇报", md)
	if err != nil {
		t.Fatalf("MarkdownToPPTX failed: %v", err)
	}
	entries := validateZipXML(t, raw)
	if entries["ppt/presentation.xml"] == "" {
		t.Fatal("missing ppt/presentation.xml")
	}
	if entries["ppt/slides/slide1.xml"] == "" || entries["ppt/slides/slide2.xml"] == "" || entries["ppt/slides/slide3.xml"] == "" {
		t.Fatalf("expected cover + 2 content slides, got keys: %v", len(entries))
	}
	if !strings.Contains(entries["ppt/slides/slide3.xml"], "<a:tbl>") {
		t.Fatalf("expected native PPTX table in slide3.xml")
	}
}

func TestRenderAllFormatsIncludesXLSXAndPPTX(t *testing.T) {
	tmp := t.TempDir()
	art, err := Render(tmp, RenderInput{
		OutputDir:   "outputs/test",
		BaseName:    "monthly",
		Title:       "测试多格式报表",
		SkillName:   "测试技能",
		BatchKey:    "2026-12",
		Markdown:    "## 汇总\n\n| 项目 | 数值 |\n| --- | --- |\n| 数量 | 42 |\n",
		Formats:     []string{"md", "html", "docx", "xlsx", "pptx", "ppt"},
		GeneratedAt: time.Date(2026, 12, 17, 19, 30, 0, 0, time.Local),
	})
	if err != nil {
		t.Fatalf("Render failed: %v", err)
	}
	if len(art.Formats) != 5 {
		t.Fatalf("expected 5 deduplicated formats, got %v", art.Formats)
	}
	for _, k := range []string{"md", "html", "docx", "xlsx", "pptx"} {
		rel := art.Paths[k]
		if rel == "" {
			t.Fatalf("missing path for format %s", k)
		}
		info, err := os.Stat(filepath.Join(tmp, filepath.FromSlash(rel)))
		if err != nil || info.Size() == 0 {
			t.Fatalf("expected non-empty file for %s (%s): %v", k, rel, err)
		}
	}
}
