package exporter

import (
	"archive/zip"
	"bytes"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// MarkdownToDOCX renders Markdown into a minimal valid .docx.
func MarkdownToDOCX(title, markdown string) ([]byte, error) {
	return buildDOCX(title, markdown, nil, time.Now())
}

// MarkdownToHTML renders Markdown into the Apple-styled standalone HTML report.
func MarkdownToHTML(title, markdown string) string {
	return buildAppleHTML(RenderInput{Title: title, SkillName: "Kairo Agent", BatchKey: "-", Markdown: markdown, GeneratedAt: time.Now()})
}

// MarkdownToXLSX turns every Markdown table into a worksheet (inline strings, numbers kept numeric).
// Content without any table becomes a single-column sheet of lines.
func MarkdownToXLSX(markdown string) ([]byte, error) {
	tables := parseMarkdownTables(markdown)
	if len(tables) == 0 {
		var rows [][]string
		for _, l := range strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n") {
			if s := strings.TrimSpace(l); s != "" {
				rows = append(rows, []string{s})
			}
		}
		tables = [][][]string{rows}
	}

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	add := func(name, content string) error {
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		_, err = w.Write([]byte(content))
		return err
	}

	var ctOverrides, wbSheets, wbRels strings.Builder
	for i := range tables {
		n := i + 1
		ctOverrides.WriteString(fmt.Sprintf(`<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`, n))
		wbSheets.WriteString(fmt.Sprintf(`<sheet name="Sheet%d" sheetId="%d" r:id="rId%d"/>`, n, n, n))
		wbRels.WriteString(fmt.Sprintf(`<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/>`, n, n))
	}

	files := map[string]string{
		"[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` + ctOverrides.String() + `</Types>`,
		"_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		"xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` + wbSheets.String() + `</sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` + wbRels.String() + `</Relationships>`,
	}
	for name, content := range files {
		if err := add(name, content); err != nil {
			return nil, err
		}
	}
	for i, rows := range tables {
		if err := add(fmt.Sprintf("xl/worksheets/sheet%d.xml", i+1), sheetXML(rows)); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func sheetXML(rows [][]string) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
	for ri, r := range rows {
		b.WriteString(fmt.Sprintf(`<row r="%d">`, ri+1))
		for ci, v := range r {
			ref := colName(ci) + strconv.Itoa(ri+1)
			v = strings.TrimSpace(v)
			if _, err := strconv.ParseFloat(v, 64); err == nil && v != "" {
				b.WriteString(fmt.Sprintf(`<c r="%s"><v>%s</v></c>`, ref, v))
			} else {
				b.WriteString(fmt.Sprintf(`<c r="%s" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`, ref, xmlEscape(v)))
			}
		}
		b.WriteString(`</row>`)
	}
	b.WriteString(`</sheetData></worksheet>`)
	return b.String()
}

func colName(i int) string {
	s := ""
	for i >= 0 {
		s = string(rune('A'+i%26)) + s
		i = i/26 - 1
	}
	return s
}

// parseMarkdownTables extracts GitHub-style pipe tables; separator rows are skipped.
func parseMarkdownTables(md string) [][][]string {
	var tables [][][]string
	var cur [][]string
	flush := func() {
		if len(cur) > 0 {
			tables = append(tables, cur)
			cur = nil
		}
	}
	for _, line := range strings.Split(strings.ReplaceAll(md, "\r\n", "\n"), "\n") {
		l := strings.TrimSpace(line)
		if !strings.HasPrefix(l, "|") {
			flush()
			continue
		}
		cells := strings.Split(strings.Trim(l, "|"), "|")
		isSep := true
		for i := range cells {
			cells[i] = strings.TrimSpace(strings.ReplaceAll(cells[i], `\|`, "|"))
			if strings.Trim(cells[i], ":- ") != "" {
				isSep = false
			}
		}
		if isSep {
			continue
		}
		cur = append(cur, cells)
	}
	flush()
	return tables
}
