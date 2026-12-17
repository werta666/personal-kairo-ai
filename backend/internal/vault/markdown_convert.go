package vault

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/xml"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// ToMarkdown converts a document into LLM-friendly Markdown (headings, lists and
// tables preserved), the same approach mainstream agents use before handing
// office files to a model (cf. Microsoft MarkItDown / Claude docx skill).
func ToMarkdown(absPath string) (string, error) {
	ext := strings.ToLower(filepath.Ext(absPath))
	switch ext {
	case ".md", ".txt", ".log", ".yaml", ".yml", ".html", ".htm":
		b, err := os.ReadFile(absPath)
		return string(b), err
	case ".json":
		b, err := os.ReadFile(absPath)
		return "```json\n" + string(b) + "\n```", err
	case ".csv":
		f, err := os.Open(absPath)
		if err != nil {
			return "", err
		}
		defer f.Close()
		r := csv.NewReader(f)
		r.FieldsPerRecord = -1
		rows, err := r.ReadAll()
		if err != nil {
			return "", err
		}
		return rowsToMarkdownTable(rows), nil
	case ".xlsx":
		return xlsxToMarkdown(absPath)
	case ".docx":
		return docxToMarkdown(absPath)
	case ".pptx":
		return pptxToMarkdown(absPath)
	default:
		return "", fmt.Errorf("暂不支持将 %s 转换为 Markdown", ext)
	}
}

func rowsToMarkdownTable(rows [][]string) string {
	if len(rows) == 0 {
		return ""
	}
	width := 0
	for _, r := range rows {
		if len(r) > width {
			width = len(r)
		}
	}
	if width == 0 {
		return ""
	}
	var b strings.Builder
	writeRow := func(r []string) {
		b.WriteString("|")
		for i := 0; i < width; i++ {
			cell := ""
			if i < len(r) {
				cell = strings.ReplaceAll(strings.TrimSpace(r[i]), "|", "\\|")
				cell = strings.ReplaceAll(cell, "\n", " ")
			}
			b.WriteString(" " + cell + " |")
		}
		b.WriteString("\n")
	}
	writeRow(rows[0])
	b.WriteString("|" + strings.Repeat(" --- |", width) + "\n")
	for _, r := range rows[1:] {
		writeRow(r)
	}
	return b.String()
}

func readZipFiles(path string, match func(name string) bool) (map[string][]byte, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return nil, err
	}
	defer zr.Close()
	out := map[string][]byte{}
	for _, f := range zr.File {
		if !match(f.Name) {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			continue
		}
		b, _ := io.ReadAll(io.LimitReader(rc, 32<<20))
		_ = rc.Close()
		out[f.Name] = b
	}
	return out, nil
}

// ---------- XLSX ----------

func xlsxToMarkdown(path string) (string, error) {
	files, err := readZipFiles(path, func(n string) bool {
		return n == "xl/sharedStrings.xml" || n == "xl/workbook.xml" ||
			(strings.HasPrefix(n, "xl/worksheets/sheet") && strings.HasSuffix(n, ".xml"))
	})
	if err != nil {
		return "", err
	}
	shared := parseXLSXSharedStrings(files["xl/sharedStrings.xml"])

	var wb struct {
		Sheets []struct {
			Name string `xml:"name,attr"`
		} `xml:"sheets>sheet"`
	}
	_ = xml.Unmarshal(files["xl/workbook.xml"], &wb)

	var names []string
	for n := range files {
		if strings.HasPrefix(n, "xl/worksheets/sheet") {
			names = append(names, n)
		}
	}
	sort.Slice(names, func(i, j int) bool { return sheetNum(names[i]) < sheetNum(names[j]) })

	var out strings.Builder
	for i, n := range names {
		title := fmt.Sprintf("Sheet%d", i+1)
		if i < len(wb.Sheets) && wb.Sheets[i].Name != "" {
			title = wb.Sheets[i].Name
		}
		rows := parseXLSXRows(files[n], shared)
		out.WriteString("## " + title + "\n\n")
		if len(rows) == 0 {
			out.WriteString("_（空工作表）_\n\n")
			continue
		}
		out.WriteString(rowsToMarkdownTable(rows))
		out.WriteString("\n")
	}
	return strings.TrimSpace(out.String()), nil
}

func sheetNum(name string) int {
	base := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(name), "sheet"), ".xml")
	n := 0
	fmt.Sscanf(base, "%d", &n)
	return n
}

func parseXLSXRows(data []byte, shared []string) [][]string {
	type cell struct {
		R  string `xml:"r,attr"`
		T  string `xml:"t,attr"`
		V  string `xml:"v"`
		IS struct {
			T string `xml:"t"`
		} `xml:"is"`
	}
	type row struct {
		Cells []cell `xml:"c"`
	}
	var ws struct {
		Rows []row `xml:"sheetData>row"`
	}
	_ = xml.Unmarshal(data, &ws)

	var rows [][]string
	for _, r := range ws.Rows {
		var vals []string
		for ci, c := range r.Cells {
			col := colIndex(c.R)
			if col < 0 {
				col = ci
			}
			for len(vals) < col {
				vals = append(vals, "")
			}
			v := strings.TrimSpace(c.V)
			switch c.T {
			case "s":
				var idx int
				fmt.Sscanf(v, "%d", &idx)
				if idx >= 0 && idx < len(shared) {
					v = shared[idx]
				}
			case "inlineStr":
				v = c.IS.T
			}
			if col < len(vals) {
				vals[col] = v
			} else {
				vals = append(vals, v)
			}
		}
		nonEmpty := false
		for _, v := range vals {
			if v != "" {
				nonEmpty = true
				break
			}
		}
		if nonEmpty {
			rows = append(rows, vals)
		}
	}
	return rows
}

// colIndex converts "C7" to 2.
func colIndex(ref string) int {
	n := 0
	seen := false
	for _, ch := range ref {
		if ch >= 'A' && ch <= 'Z' {
			n = n*26 + int(ch-'A'+1)
			seen = true
		} else {
			break
		}
	}
	if !seen {
		return -1
	}
	return n - 1
}

// ---------- DOCX ----------

func docxToMarkdown(path string) (string, error) {
	files, err := readZipFiles(path, func(n string) bool { return n == "word/document.xml" })
	if err != nil {
		return "", err
	}
	data, ok := files["word/document.xml"]
	if !ok {
		return "", fmt.Errorf("docx 缺少 word/document.xml")
	}

	dec := xml.NewDecoder(bytes.NewReader(data))
	var out strings.Builder
	var para strings.Builder
	style := ""
	isList := false
	tableDepth := 0
	var tableRows [][]string
	var curRow []string
	var cell strings.Builder
	inCell := false

	flushPara := func() {
		text := strings.TrimSpace(para.String())
		para.Reset()
		if inCell {
			if text != "" {
				if cell.Len() > 0 {
					cell.WriteString(" ")
				}
				cell.WriteString(text)
			}
			return
		}
		if text == "" {
			return
		}
		switch {
		case strings.HasPrefix(style, "Heading"), strings.HasPrefix(style, "heading"):
			lvl := 1
			fmt.Sscanf(strings.TrimLeft(style, "Headingheading"), "%d", &lvl)
			if lvl < 1 || lvl > 6 {
				lvl = 1
			}
			out.WriteString(strings.Repeat("#", lvl) + " " + text + "\n\n")
		case style == "Title":
			out.WriteString("# " + text + "\n\n")
		case isList:
			out.WriteString("- " + text + "\n")
		default:
			out.WriteString(text + "\n\n")
		}
	}

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "p":
				style, isList = "", false
			case "pStyle":
				for _, a := range t.Attr {
					if a.Name.Local == "val" {
						style = a.Value
					}
				}
			case "numPr":
				isList = true
			case "tab":
				para.WriteString("\t")
			case "br":
				para.WriteString(" ")
			case "tbl":
				tableDepth++
				if tableDepth == 1 {
					tableRows = nil
				}
			case "tr":
				curRow = nil
			case "tc":
				inCell = true
				cell.Reset()
			case "t":
				var s string
				if err := dec.DecodeElement(&s, &t); err == nil {
					para.WriteString(s)
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "p":
				flushPara()
			case "tc":
				curRow = append(curRow, cell.String())
				inCell = false
			case "tr":
				tableRows = append(tableRows, curRow)
			case "tbl":
				tableDepth--
				if tableDepth == 0 && len(tableRows) > 0 {
					out.WriteString("\n" + rowsToMarkdownTable(tableRows) + "\n")
				}
			}
		}
	}
	return strings.TrimSpace(out.String()), nil
}

// ---------- PPTX ----------

func pptxToMarkdown(path string) (string, error) {
	files, err := readZipFiles(path, func(n string) bool {
		return strings.HasPrefix(n, "ppt/slides/slide") && strings.HasSuffix(n, ".xml")
	})
	if err != nil {
		return "", err
	}
	var names []string
	for n := range files {
		names = append(names, n)
	}
	sort.Slice(names, func(i, j int) bool {
		return slideNum(names[i]) < slideNum(names[j])
	})
	var out strings.Builder
	for i, n := range names {
		out.WriteString(fmt.Sprintf("## 第 %d 页\n\n", i+1))
		for _, line := range strings.Split(extractXMLText(files[n], map[string]bool{"p": true, "br": true}), "\n") {
			if s := strings.TrimSpace(line); s != "" {
				out.WriteString("- " + s + "\n")
			}
		}
		out.WriteString("\n")
	}
	return strings.TrimSpace(out.String()), nil
}

func slideNum(name string) int {
	base := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(name), "slide"), ".xml")
	n := 0
	fmt.Sscanf(base, "%d", &n)
	return n
}
