package exporter

import (
	"archive/zip"
	"bytes"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type SourceDocMeta struct {
	Title   string
	RelPath string
}

type RenderInput struct {
	OutputDir  string
	BaseName   string
	Title      string
	SkillName  string
	BatchKey   string
	Markdown   string
	Sources    []SourceDocMeta
	Formats    []string
	GeneratedAt time.Time
}

type RenderedArtifact struct {
	PrimaryRelPath string
	PrimaryFormat  string
	Formats        []string
	Paths          map[string]string
}

// Render writes the generated report in requested formats (md, html, docx) into workspace/outputs/.
func Render(workspaceDir string, in RenderInput) (*RenderedArtifact, error) {
	if len(in.Formats) == 0 {
		in.Formats = []string{"md", "html", "docx"}
	}
	if in.GeneratedAt.IsZero() {
		in.GeneratedAt = time.Now()
	}
	subDir := filepath.Clean(strings.TrimPrefix(in.OutputDir, "/"))
	if subDir == "." || subDir == "" {
		subDir = "outputs"
	}
	if !strings.HasPrefix(filepath.ToSlash(subDir), "outputs") {
		subDir = filepath.Join("outputs", subDir)
	}
	stampDir := fmt.Sprintf("%s_%s", in.GeneratedAt.Format("20060102-150405"), sanitizeName(in.BaseName))
	targetDir := filepath.Join(workspaceDir, subDir, stampDir)
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return nil, err
	}

	res := &RenderedArtifact{
		Paths: make(map[string]string),
	}

	seenFormats := map[string]bool{}
	for _, f := range in.Formats {
		fmtKey := strings.ToLower(strings.TrimSpace(f))
		if fmtKey == "markdown" {
			fmtKey = "md"
		}
		if fmtKey == "ppt" {
			fmtKey = "pptx"
		}
		if fmtKey == "" || seenFormats[fmtKey] {
			continue
		}
		seenFormats[fmtKey] = true
		switch fmtKey {
		case "md":
			p := filepath.Join(targetDir, "report.md")
			if err := os.WriteFile(p, []byte(in.Markdown), 0o644); err != nil {
				return nil, err
			}
			rel, _ := filepath.Rel(workspaceDir, p)
			rel = filepath.ToSlash(rel)
			res.Paths["md"] = rel
			res.Formats = append(res.Formats, "md")
			if res.PrimaryRelPath == "" {
				res.PrimaryRelPath = rel
				res.PrimaryFormat = "md"
			}
		case "html":
			p := filepath.Join(targetDir, "report.html")
			htmlDoc := buildAppleHTML(in)
			if err := os.WriteFile(p, []byte(htmlDoc), 0o644); err != nil {
				return nil, err
			}
			rel, _ := filepath.Rel(workspaceDir, p)
			rel = filepath.ToSlash(rel)
			res.Paths["html"] = rel
			res.Formats = append(res.Formats, "html")
			if res.PrimaryRelPath == "" {
				res.PrimaryRelPath = rel
				res.PrimaryFormat = "html"
			}
		case "docx":
			p := filepath.Join(targetDir, "report.docx")
			docxBytes, err := buildDOCX(in.Title, in.Markdown, in.Sources, in.GeneratedAt)
			if err != nil {
				return nil, err
			}
			if err := os.WriteFile(p, docxBytes, 0o644); err != nil {
				return nil, err
			}
			rel, _ := filepath.Rel(workspaceDir, p)
			rel = filepath.ToSlash(rel)
			res.Paths["docx"] = rel
			res.Formats = append(res.Formats, "docx")
			if res.PrimaryRelPath == "" {
				res.PrimaryRelPath = rel
				res.PrimaryFormat = "docx"
			}
		case "xlsx":
			p := filepath.Join(targetDir, "report.xlsx")
			xlsxBytes, err := MarkdownToXLSX(in.Markdown)
			if err != nil {
				return nil, err
			}
			if err := os.WriteFile(p, xlsxBytes, 0o644); err != nil {
				return nil, err
			}
			rel, _ := filepath.Rel(workspaceDir, p)
			rel = filepath.ToSlash(rel)
			res.Paths["xlsx"] = rel
			res.Formats = append(res.Formats, "xlsx")
			if res.PrimaryRelPath == "" {
				res.PrimaryRelPath = rel
				res.PrimaryFormat = "xlsx"
			}
		case "pptx":
			p := filepath.Join(targetDir, "report.pptx")
			pptxBytes, err := MarkdownToPPTX(in.Title, in.Markdown)
			if err != nil {
				return nil, err
			}
			if err := os.WriteFile(p, pptxBytes, 0o644); err != nil {
				return nil, err
			}
			rel, _ := filepath.Rel(workspaceDir, p)
			rel = filepath.ToSlash(rel)
			res.Paths["pptx"] = rel
			res.Formats = append(res.Formats, "pptx")
			if res.PrimaryRelPath == "" {
				res.PrimaryRelPath = rel
				res.PrimaryFormat = "pptx"
			}
		}
	}

	if res.PrimaryRelPath == "" {
		p := filepath.Join(targetDir, "report.md")
		_ = os.WriteFile(p, []byte(in.Markdown), 0o644)
		rel, _ := filepath.Rel(workspaceDir, p)
		res.PrimaryRelPath = filepath.ToSlash(rel)
		res.PrimaryFormat = "md"
		res.Formats = []string{"md"}
	}
	return res, nil
}

func buildAppleHTML(in RenderInput) string {
	var srcChips strings.Builder
	for _, s := range in.Sources {
		srcChips.WriteString(fmt.Sprintf(`<span class="chip">%s</span>`, html.EscapeString(s.Title)))
	}
	bodyHTML := markdownToSimpleHTML(in.Markdown)
	return fmt.Sprintf(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>%s</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; padding: 48px 20px;
    background: #F5F5F7; color: #1D1D1F;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
    line-height: 1.65; -webkit-font-smoothing: antialiased;
  }
  .sheet {
    max-width: 820px; margin: 0 auto; background: #FFFFFF;
    border-radius: 18px; padding: 44px 48px;
    border: 1px solid rgba(0,0,0,0.06);
    box-shadow: 0 10px 30px rgba(0,0,0,0.04);
  }
  .meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; color: #86868B; font-size: 13px; margin-bottom: 24px; }
  .chip { background: #F5F5F7; color: #1D1D1F; padding: 3px 10px; border-radius: 999px; font-size: 12px; border: 1px solid rgba(0,0,0,0.06); }
  h1 { font-size: 28px; font-weight: 600; letter-spacing: -0.02em; margin: 0 0 8px; }
  h2 { font-size: 19px; font-weight: 600; margin: 28px 0 10px; padding-bottom: 6px; border-bottom: 1px solid rgba(0,0,0,0.07); }
  h3 { font-size: 16px; font-weight: 600; margin: 20px 0 8px; }
  p { margin: 10px 0; }
  ul { padding-left: 20px; }
  li { margin: 6px 0; }
  pre, code { background: #F5F5F7; border-radius: 6px; padding: 2px 6px; font-size: 13px; }
  blockquote { margin: 14px 0; padding: 10px 16px; border-left: 3px solid #0071E3; background: #F5F8FF; border-radius: 0 8px 8px 0; }
  table { width: 100%%; border-collapse: collapse; margin: 16px 0; font-size: 14px; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid rgba(0,0,0,0.08); }
  th { color: #86868B; font-weight: 500; }
  @media print { body { background: #FFF; padding: 0; } .sheet { box-shadow: none; border: none; padding: 16px; } }
</style>
</head>
<body>
  <article class="sheet">
    <h1>%s</h1>
    <div class="meta">
      <span>Skill: %s</span>
      <span>·</span>
      <span>批次: %s</span>
      <span>·</span>
      <span>生成时间: %s</span>
    </div>
    <div class="meta"><span>溯源输入:</span>%s</div>
    <hr style="border:none;border-top:1px solid rgba(0,0,0,0.06);margin:20px 0 28px;" />
    %s
  </article>
</body>
</html>`,
		html.EscapeString(in.Title),
		html.EscapeString(in.Title),
		html.EscapeString(in.SkillName),
		html.EscapeString(in.BatchKey),
		in.GeneratedAt.Format("2006-01-02 15:04"),
		srcChips.String(),
		bodyHTML,
	)
}

func markdownToSimpleHTML(md string) string {
	lines := strings.Split(strings.ReplaceAll(md, "\r\n", "\n"), "\n")
	var out strings.Builder
	inList := false
	closeList := func() {
		if inList {
			out.WriteString("</ul>\n")
			inList = false
		}
	}
	for _, raw := range lines {
		line := strings.TrimSpace(raw)
		if line == "" {
			closeList()
			continue
		}
		switch {
		case strings.HasPrefix(line, "### "):
			closeList()
			out.WriteString("<h3>" + html.EscapeString(strings.TrimPrefix(line, "### ")) + "</h3>\n")
		case strings.HasPrefix(line, "## "):
			closeList()
			out.WriteString("<h2>" + html.EscapeString(strings.TrimPrefix(line, "## ")) + "</h2>\n")
		case strings.HasPrefix(line, "# "):
			closeList()
			out.WriteString("<h1>" + html.EscapeString(strings.TrimPrefix(line, "# ")) + "</h1>\n")
		case strings.HasPrefix(line, "- ") || strings.HasPrefix(line, "* "):
			if !inList {
				out.WriteString("<ul>\n")
				inList = true
			}
			out.WriteString("<li>" + html.EscapeString(line[2:]) + "</li>\n")
		case strings.HasPrefix(line, "> "):
			closeList()
			out.WriteString("<blockquote>" + html.EscapeString(strings.TrimPrefix(line, "> ")) + "</blockquote>\n")
		default:
			closeList()
			out.WriteString("<p>" + html.EscapeString(line) + "</p>\n")
		}
	}
	closeList()
	return out.String()
}

// buildDOCX creates a valid minimal OOXML .docx archive using only Go stdlib.
func buildDOCX(title, markdown string, sources []SourceDocMeta, generatedAt time.Time) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	addFile := func(name, content string) error {
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		_, err = w.Write([]byte(content))
		return err
	}

	contentTypes := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`

	rels := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`

	var paras strings.Builder
	writePara := func(text string, bold bool, sizeHalfPt int) {
		bTag := ""
		if bold {
			bTag = "<w:b/>"
		}
		paras.WriteString(fmt.Sprintf(`<w:p><w:r><w:rPr>%s<w:sz w:val="%d"/></w:rPr><w:t xml:space="preserve">%s</w:t></w:r></w:p>`, bTag, sizeHalfPt, xmlEscape(text)))
	}

	writePara(title, true, 32)
	writePara("Generated by Kairo · "+generatedAt.Format("2006-01-02 15:04"), false, 18)
	if len(sources) > 0 {
		var names []string
		for _, s := range sources {
			names = append(names, s.Title)
		}
		writePara("Sources: "+strings.Join(names, ", "), false, 18)
	}
	for _, line := range strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n") {
		trim := strings.TrimSpace(line)
		if trim == "" {
			continue
		}
		switch {
		case strings.HasPrefix(trim, "# "):
			writePara(strings.TrimPrefix(trim, "# "), true, 28)
		case strings.HasPrefix(trim, "## "):
			writePara(strings.TrimPrefix(trim, "## "), true, 24)
		case strings.HasPrefix(trim, "### "):
			writePara(strings.TrimPrefix(trim, "### "), true, 22)
		default:
			writePara(trim, false, 20)
		}
	}

	docXML := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>` + paras.String() + `<w:sectPr/></w:body></w:document>`

	if err := addFile("[Content_Types].xml", contentTypes); err != nil {
		return nil, err
	}
	if err := addFile("_rels/.rels", rels); err != nil {
		return nil, err
	}
	if err := addFile("word/document.xml", docXML); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func xmlEscape(s string) string {
	var b bytes.Buffer
	_ = xmlEscapeBuf(&b, s)
	return b.String()
}

func xmlEscapeBuf(b *bytes.Buffer, s string) error {
	for _, r := range s {
		switch r {
		case '&':
			b.WriteString("&amp;")
		case '<':
			b.WriteString("&lt;")
		case '>':
			b.WriteString("&gt;")
		case '"':
			b.WriteString("&quot;")
		case '\'':
			b.WriteString("&apos;")
		default:
			b.WriteRune(r)
		}
	}
	return nil
}

func sanitizeName(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "report"
	}
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "report"
	}
	return b.String()
}
