package vault

import (
	"bytes"
	"encoding/csv"
	"encoding/xml"
	"fmt"
	"html"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/shakinm/xlsReader/xls"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/unicode"
)

type spreadsheetSheet struct {
	Name string
	Rows [][]string
}

const maxSpreadsheetBytes = 64 << 20

// DecodeTextBytes decodes UTF-8 (with optional BOM), UTF-16LE/BE (with BOM),
// and fallback GB18030/GBK bytes into clean UTF-8 text.
func DecodeTextBytes(raw []byte) string {
	if len(raw) == 0 {
		return ""
	}
	if bytes.HasPrefix(raw, []byte{0xEF, 0xBB, 0xBF}) {
		return strings.ToValidUTF8(string(raw[3:]), "")
	}
	if bytes.HasPrefix(raw, []byte{0xFF, 0xFE}) || bytes.HasPrefix(raw, []byte{0xFE, 0xFF}) {
		dec := unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewDecoder()
		if out, err := dec.Bytes(raw); err == nil {
			return strings.ToValidUTF8(string(out), "")
		}
	}
	if utf8.Valid(raw) {
		return string(raw)
	}
	if out, err := simplifiedchinese.GB18030.NewDecoder().Bytes(raw); err == nil && utf8.Valid(out) {
		return string(out)
	}
	return strings.ToValidUTF8(string(raw), "")
}

func normalizeSpreadsheetRow(row []string) []string {
	out := make([]string, len(row))
	lastNonEmpty := -1
	for i, cell := range row {
		clean := strings.TrimSpace(cell)
		out[i] = clean
		if clean != "" {
			lastNonEmpty = i
		}
	}
	if lastNonEmpty < 0 {
		return nil
	}
	return out[:lastNonEmpty+1]
}

func detectCSVDelimiter(text string) rune {
	candidates := []rune{',', '\t', ';'}
	lines := strings.Split(text, "\n")
	var sample []string
	for _, ln := range lines {
		if strings.TrimSpace(ln) != "" {
			sample = append(sample, ln)
			if len(sample) >= 10 {
				break
			}
		}
	}
	if len(sample) == 0 {
		return ','
	}

	bestDelim := ','
	bestScore := -1
	for _, delim := range candidates {
		multiColRows := 0
		consistent := true
		firstCols := -1
		for _, ln := range sample {
			cols := countCSVFieldsQuoteAware(ln, delim)
			if cols >= 2 {
				multiColRows++
			}
			if firstCols < 0 {
				firstCols = cols
			} else if cols != firstCols {
				consistent = false
			}
		}
		if multiColRows == 0 {
			continue
		}
		score := multiColRows * 10
		if consistent && firstCols >= 2 {
			score += 5
		}
		if score > bestScore {
			bestScore = score
			bestDelim = delim
		}
	}
	return bestDelim
}

func countCSVFieldsQuoteAware(line string, delim rune) int {
	inQuotes := false
	cols := 1
	runes := []rune(line)
	for i := 0; i < len(runes); i++ {
		ch := runes[i]
		if ch == '"' {
			if inQuotes && i+1 < len(runes) && runes[i+1] == '"' {
				i++
				continue
			}
			inQuotes = !inQuotes
			continue
		}
		if !inQuotes && ch == delim {
			cols++
		}
	}
	return cols
}

func parseCSVRows(raw []byte) [][]string {
	text := DecodeTextBytes(raw)
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	if strings.TrimSpace(text) == "" {
		return nil
	}

	delim := detectCSVDelimiter(text)
	r := csv.NewReader(strings.NewReader(text))
	r.Comma = delim
	r.FieldsPerRecord = -1
	r.LazyQuotes = true

	var rows [][]string
	for {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			// Skip malformed record if partial fields weren't returned; continue reading rest.
			if len(rec) == 0 {
				continue
			}
		}
		if norm := normalizeSpreadsheetRow(rec); len(norm) > 0 {
			rows = append(rows, norm)
		}
	}
	return rows
}

func formatSheetsPlainText(sheets []spreadsheetSheet) string {
	var out strings.Builder
	for i, sh := range sheets {
		name := strings.TrimSpace(sh.Name)
		if name == "" {
			name = fmt.Sprintf("Sheet%d", i+1)
		}
		out.WriteString("[" + name + "]\n")
		for _, r := range sh.Rows {
			var vals []string
			for _, cell := range r {
				if cell != "" {
					vals = append(vals, cell)
				}
			}
			if len(vals) > 0 {
				out.WriteString(strings.Join(vals, " | "))
				out.WriteByte('\n')
			}
		}
		out.WriteByte('\n')
	}
	return strings.TrimSpace(out.String())
}

func formatSheetsMarkdown(sheets []spreadsheetSheet) string {
	var out strings.Builder
	for i, sh := range sheets {
		title := strings.TrimSpace(sh.Name)
		if title == "" {
			title = fmt.Sprintf("Sheet%d", i+1)
		}
		out.WriteString("## " + title + "\n\n")
		if len(sh.Rows) == 0 {
			out.WriteString("_（空工作表）_\n\n")
			continue
		}
		out.WriteString(rowsToMarkdownTable(sh.Rows))
		out.WriteString("\n")
	}
	return strings.TrimSpace(out.String())
}

func readXLSXSheets(path string) ([]spreadsheetSheet, error) {
	files, err := readZipFiles(path, func(n string) bool {
		return n == "xl/sharedStrings.xml" || n == "xl/workbook.xml" ||
			(strings.HasPrefix(n, "xl/worksheets/sheet") && strings.HasSuffix(n, ".xml"))
	})
	if err != nil {
		return nil, err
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

	sheets := make([]spreadsheetSheet, 0, len(names))
	for i, n := range names {
		title := fmt.Sprintf("Sheet%d", i+1)
		if i < len(wb.Sheets) && wb.Sheets[i].Name != "" {
			title = wb.Sheets[i].Name
		}
		sheets = append(sheets, spreadsheetSheet{
			Name: title,
			Rows: parseXLSXRows(files[n], shared),
		})
	}
	return sheets, nil
}

func readXLSSheets(path string) ([]spreadsheetSheet, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	raw, err := io.ReadAll(io.LimitReader(f, maxSpreadsheetBytes))
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return nil, fmt.Errorf("空文件")
	}

	// 1. Disguised XLSX (ZIP archive saved with .xls extension)
	if bytes.HasPrefix(raw, []byte{'P', 'K', 0x03, 0x04}) {
		return readXLSXSheets(path)
	}

	// 2. Genuine OLE2 / CFBF binary Excel 97-2003 (.xls)
	if bytes.HasPrefix(raw, []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1}) {
		return readBinaryXLSSheets(raw)
	}

	decoded := DecodeTextBytes(raw)
	trimmed := strings.TrimSpace(decoded)
	lower := strings.ToLower(trimmed)

	// 3. SpreadsheetML 2003 XML disguised as .xls
	if (strings.HasPrefix(lower, "<?xml") || strings.Contains(lower, "<workbook")) &&
		(strings.Contains(lower, "<worksheet") || strings.Contains(lower, "<table")) {
		if sheets, xmlErr := parseSpreadsheetML(decoded); xmlErr == nil && len(sheets) > 0 {
			return sheets, nil
		}
	}

	// 4. HTML table disguised as .xls (common ERP/CRM/OA export)
	if strings.Contains(lower, "<table") && strings.Contains(lower, "<tr") {
		if sheets := parseHTMLTableSheets(decoded); len(sheets) > 0 {
			return sheets, nil
		}
	}

	// 5. Plain text CSV/TSV saved with .xls extension
	if bytes.IndexByte(raw, 0) < 0 || bytes.HasPrefix(raw, []byte{0xFF, 0xFE}) || bytes.HasPrefix(raw, []byte{0xFE, 0xFF}) {
		if rows := parseCSVRows(raw); len(rows) > 0 {
			return []spreadsheetSheet{{Name: "Sheet1", Rows: rows}}, nil
		}
	}

	return nil, fmt.Errorf("无法识别的 .xls 文件格式")
}

func readBinaryXLSSheets(raw []byte) (sheets []spreadsheetSheet, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("解析二进制 .xls 异常: %v", r)
		}
	}()

	wb, openErr := xls.OpenReader(bytes.NewReader(raw))
	if openErr != nil {
		return nil, openErr
	}

	rawSheets := wb.GetSheets()
	if len(rawSheets) == 0 {
		return nil, fmt.Errorf(".xls 工作簿中未包含工作表")
	}

	sheets = make([]spreadsheetSheet, 0, len(rawSheets))
	for i := range rawSheets {
		sh := &rawSheets[i]
		name := strings.TrimSpace(sh.GetName())
		if name == "" {
			name = fmt.Sprintf("Sheet%d", i+1)
		}
		var rows [][]string
		for _, r := range sh.GetRows() {
			if r == nil {
				continue
			}
			cols := r.GetCols()
			vals := make([]string, len(cols))
			for ci, c := range cols {
				if c != nil {
					vals[ci] = strings.ToValidUTF8(c.GetString(), "")
				}
			}
			if norm := normalizeSpreadsheetRow(vals); len(norm) > 0 {
				rows = append(rows, norm)
			}
		}
		sheets = append(sheets, spreadsheetSheet{Name: name, Rows: rows})
	}
	return sheets, nil
}

func parseSpreadsheetML(xmlText string) ([]spreadsheetSheet, error) {
	type dataEl struct {
		Value string `xml:",chardata"`
	}
	type cellEl struct {
		Index int    `xml:"Index,attr"`
		Data  dataEl `xml:"Data"`
	}
	type rowEl struct {
		Cells []cellEl `xml:"Cell"`
	}
	type tableEl struct {
		Rows []rowEl `xml:"Row"`
	}
	type wsEl struct {
		Name  string  `xml:"Name,attr"`
		Table tableEl `xml:"Table"`
	}
	type wbEl struct {
		Worksheets []wsEl `xml:"Worksheet"`
	}
	var wb wbEl
	if err := xml.Unmarshal([]byte(xmlText), &wb); err != nil {
		return nil, err
	}
	var sheets []spreadsheetSheet
	for i, ws := range wb.Worksheets {
		name := strings.TrimSpace(ws.Name)
		if name == "" {
			name = fmt.Sprintf("Sheet%d", i+1)
		}
		var rows [][]string
		for _, r := range ws.Table.Rows {
			var vals []string
			col := 0
			for _, c := range r.Cells {
				if c.Index > 0 {
					col = c.Index - 1
				}
				for len(vals) <= col {
					vals = append(vals, "")
				}
				vals[col] = c.Data.Value
				col++
			}
			if norm := normalizeSpreadsheetRow(vals); len(norm) > 0 {
				rows = append(rows, norm)
			}
		}
		sheets = append(sheets, spreadsheetSheet{Name: name, Rows: rows})
	}
	return sheets, nil
}

var (
	reHTMLTable = regexp.MustCompile(`(?is)<table\b[^>]*>(.*?)</table>`)
	reHTMLRow   = regexp.MustCompile(`(?is)<tr\b[^>]*>(.*?)</tr>`)
	reHTMLCell  = regexp.MustCompile(`(?is)<t[dh]\b[^>]*>(.*?)</t[dh]>`)
	reHTMLBr    = regexp.MustCompile(`(?is)<br\s*/?>`)
	reHTMLTag   = regexp.MustCompile(`(?s)<[^>]+>`)
)

func parseHTMLTableSheets(doc string) []spreadsheetSheet {
	tables := reHTMLTable.FindAllStringSubmatch(doc, -1)
	if len(tables) == 0 {
		return nil
	}
	var sheets []spreadsheetSheet
	for idx, tbl := range tables {
		rowMatches := reHTMLRow.FindAllStringSubmatch(tbl[1], -1)
		var rows [][]string
		for _, rm := range rowMatches {
			cellMatches := reHTMLCell.FindAllStringSubmatch(rm[1], -1)
			if len(cellMatches) == 0 {
				continue
			}
			vals := make([]string, len(cellMatches))
			for ci, cm := range cellMatches {
				txt := reHTMLBr.ReplaceAllString(cm[1], " ")
				txt = reHTMLTag.ReplaceAllString(txt, "")
				txt = html.UnescapeString(txt)
				vals[ci] = strings.Join(strings.Fields(txt), " ")
			}
			if norm := normalizeSpreadsheetRow(vals); len(norm) > 0 {
				rows = append(rows, norm)
			}
		}
		if len(rows) > 0 {
			sheets = append(sheets, spreadsheetSheet{
				Name: fmt.Sprintf("Sheet%d", idx+1),
				Rows: rows,
			})
		}
	}
	return sheets
}

func extractCSV(absPath string) (string, error) {
	raw, err := os.ReadFile(absPath)
	if err != nil {
		return "", err
	}
	rows := parseCSVRows(raw)
	if len(rows) == 0 {
		return strings.TrimSpace(DecodeTextBytes(raw)), nil
	}
	var out strings.Builder
	for _, r := range rows {
		var vals []string
		for _, cell := range r {
			if cell != "" {
				vals = append(vals, cell)
			}
		}
		if len(vals) > 0 {
			out.WriteString(strings.Join(vals, " | "))
			out.WriteByte('\n')
		}
	}
	return strings.TrimSpace(out.String()), nil
}

func csvToMarkdown(absPath string) (string, error) {
	raw, err := os.ReadFile(absPath)
	if err != nil {
		return "", err
	}
	rows := parseCSVRows(raw)
	if len(rows) == 0 {
		return "", nil
	}
	return rowsToMarkdownTable(rows), nil
}

func extractXLS(absPath string) (string, error) {
	sheets, err := readXLSSheets(absPath)
	if err != nil {
		return filepath.Base(absPath), err
	}
	return formatSheetsPlainText(sheets), nil
}

func xlsToMarkdown(absPath string) (string, error) {
	sheets, err := readXLSSheets(absPath)
	if err != nil {
		return "", err
	}
	return formatSheetsMarkdown(sheets), nil
}
