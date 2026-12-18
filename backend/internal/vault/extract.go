package vault

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"mime"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// ExtractText extracts searchable UTF-8 text from common document formats using pure Go.
func ExtractText(absPath string) (text string, mimeType string, err error) {
	ext := strings.ToLower(filepath.Ext(absPath))
	mimeType = mime.TypeByExtension(ext)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}

	switch ext {
	case ".md", ".txt", ".json", ".yaml", ".yml", ".log", ".html", ".htm":
		b, err := os.ReadFile(absPath)
		if err != nil {
			return "", mimeType, err
		}
		if ext == ".md" {
			mimeType = "text/markdown"
		}
		return DecodeTextBytes(b), mimeType, nil
	case ".csv", ".tsv":
		t, err := extractCSV(absPath)
		if ext == ".tsv" {
			mimeType = "text/tab-separated-values"
		} else {
			mimeType = "text/csv"
		}
		return t, mimeType, err
	case ".docx":
		t, err := extractDOCX(absPath)
		return t, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", err
	case ".xlsx":
		t, err := extractXLSX(absPath)
		return t, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", err
	case ".xls":
		t, err := extractXLS(absPath)
		return t, "application/vnd.ms-excel", err
	case ".pptx":
		t, err := extractPPTX(absPath)
		return t, "application/vnd.openxmlformats-officedocument.presentationml.presentation", err
	default:
		// Index filename & metadata for binary formats (PDF, images, archives).
		return filepath.Base(absPath), mimeType, nil
	}
}

func extractDOCX(path string) (string, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return "", err
	}
	defer zr.Close()
	var buf strings.Builder
	for _, f := range zr.File {
		if f.Name == "word/document.xml" || strings.HasPrefix(f.Name, "word/header") || strings.HasPrefix(f.Name, "word/footer") {
			rc, err := f.Open()
			if err != nil {
				continue
			}
			b, _ := io.ReadAll(rc)
			_ = rc.Close()
			buf.WriteString(extractXMLText(b, map[string]bool{"p": true, "tr": true, "br": true}))
			buf.WriteString("\n")
		}
	}
	return strings.TrimSpace(buf.String()), nil
}

func extractXLSX(path string) (string, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return "", err
	}
	defer zr.Close()

	var shared []string
	var sheets []*zip.File
	for _, f := range zr.File {
		switch {
		case f.Name == "xl/sharedStrings.xml":
			rc, err := f.Open()
			if err == nil {
				b, _ := io.ReadAll(rc)
				_ = rc.Close()
				shared = parseXLSXSharedStrings(b)
			}
		case strings.HasPrefix(f.Name, "xl/worksheets/sheet") && strings.HasSuffix(f.Name, ".xml"):
			sheets = append(sheets, f)
		}
	}
	sort.Slice(sheets, func(i, j int) bool { return sheets[i].Name < sheets[j].Name })

	var out strings.Builder
	for _, sf := range sheets {
		rc, err := sf.Open()
		if err != nil {
			continue
		}
		b, _ := io.ReadAll(rc)
		_ = rc.Close()
		// 表头不带 .xml 扩展名，避免 "xml" 等无意义词污染检索索引。
		out.WriteString("[" + strings.TrimSuffix(filepath.Base(sf.Name), ".xml") + "]\n")
		out.WriteString(parseXLSXSheet(b, shared))
		out.WriteString("\n")
	}
	return strings.TrimSpace(out.String()), nil
}

func extractPPTX(path string) (string, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return "", err
	}
	defer zr.Close()
	var slides []*zip.File
	for _, f := range zr.File {
		if strings.HasPrefix(f.Name, "ppt/slides/slide") && strings.HasSuffix(f.Name, ".xml") {
			slides = append(slides, f)
		}
	}
	sort.Slice(slides, func(i, j int) bool { return slides[i].Name < slides[j].Name })
	var out strings.Builder
	for _, f := range slides {
		rc, err := f.Open()
		if err != nil {
			continue
		}
		b, _ := io.ReadAll(rc)
		_ = rc.Close()
		out.WriteString(extractXMLText(b, map[string]bool{"p": true, "br": true}))
		out.WriteString("\n")
	}
	return strings.TrimSpace(out.String()), nil
}

func extractXMLText(data []byte, lineBreakTags map[string]bool) string {
	dec := xml.NewDecoder(bytes.NewReader(data))
	var out strings.Builder
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.CharData:
			s := strings.TrimSpace(string(t))
			if s != "" {
				if out.Len() > 0 && !strings.HasSuffix(out.String(), "\n") {
					out.WriteByte(' ')
				}
				out.WriteString(s)
			}
		case xml.EndElement:
			if lineBreakTags[t.Name.Local] && out.Len() > 0 && !strings.HasSuffix(out.String(), "\n") {
				out.WriteByte('\n')
			}
		}
	}
	return out.String()
}

func parseXLSXSharedStrings(data []byte) []string {
	type si struct {
		T string `xml:"t"`
		R []struct {
			T string `xml:"t"`
		} `xml:"r"`
	}
	type sst struct {
		Items []si `xml:"si"`
	}
	var parsed sst
	_ = xml.Unmarshal(data, &parsed)
	out := make([]string, 0, len(parsed.Items))
	for _, item := range parsed.Items {
		if item.T != "" {
			out = append(out, item.T)
			continue
		}
		var sb strings.Builder
		for _, r := range item.R {
			sb.WriteString(r.T)
		}
		out = append(out, sb.String())
	}
	return out
}

func parseXLSXSheet(data []byte, shared []string) string {
	type cell struct {
		T  string `xml:"t,attr"`
		V  string `xml:"v"`
		IS struct {
			T string `xml:"t"`
		} `xml:"is"`
	}
	type row struct {
		Cells []cell `xml:"c"`
	}
	type worksheet struct {
		Rows []row `xml:"sheetData>row"`
	}
	var ws worksheet
	_ = xml.Unmarshal(data, &ws)
	var out strings.Builder
	for _, r := range ws.Rows {
		vals := make([]string, 0, len(r.Cells))
		for _, c := range r.Cells {
			val := strings.TrimSpace(c.V)
			switch c.T {
			case "s":
				// 共享字符串：v 存的是 sharedStrings 里的下标
				if val != "" {
					var idx int
					for _, ch := range val {
						if ch >= '0' && ch <= '9' {
							idx = idx*10 + int(ch-'0')
						}
					}
					if idx >= 0 && idx < len(shared) {
						val = shared[idx]
					}
				}
			case "inlineStr":
				// 内联字符串：文字直接写在 <is><t> 里，没有 <v>（WPS 等常见写法）。
				val = strings.TrimSpace(c.IS.T)
			}
			if val != "" {
				vals = append(vals, val)
			}
		}
		if len(vals) > 0 {
			out.WriteString(strings.Join(vals, " | "))
			out.WriteByte('\n')
		}
	}
	return out.String()
}

// ChunkText splits extracted content into overlapping ~800-rune chunks for search & RAG.
func ChunkText(text string, size, overlap int) []string {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	if size <= 0 {
		size = 800
	}
	if overlap < 0 || overlap >= size {
		overlap = 120
	}
	runes := []rune(text)
	if len(runes) <= size {
		return []string{text}
	}
	var chunks []string
	for start := 0; start < len(runes); {
		end := start + size
		if end > len(runes) {
			end = len(runes)
		}
		chunks = append(chunks, string(runes[start:end]))
		if end == len(runes) {
			break
		}
		start = end - overlap
	}
	return chunks
}
