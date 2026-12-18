package vault_test

import (
	"bytes"
	"encoding/binary"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"

	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/unicode"

	"kairo/backend/internal/exporter"
	"kairo/backend/internal/vault"
)

func TestCSVFormatsAndEncodings(t *testing.T) {
	dir := t.TempDir()

	// 1. UTF-8 with BOM + comma inside quotes + CRLF
	utf8BOM := append([]byte{0xEF, 0xBB, 0xBF}, []byte("部门,备注,营收\r\n华东,\"一季度,含税\",128000\r\n")...)
	p1 := filepath.Join(dir, "utf8bom.csv")
	_ = os.WriteFile(p1, utf8BOM, 0o644)
	txt, mime, err := vault.ExtractText(p1)
	if err != nil || mime != "text/csv" || !strings.Contains(txt, "华东 | 一季度,含税 | 128000") {
		t.Fatalf("utf8bom ExtractText failed: mime=%q err=%v txt=%q", mime, err, txt)
	}
	md, err := vault.ToMarkdown(p1)
	if err != nil || !strings.Contains(md, "| 部门 | 备注 | 营收 |") || !strings.Contains(md, "| 华东 | 一季度,含税 | 128000 |") {
		t.Fatalf("utf8bom ToMarkdown failed: err=%v md=%q", err, md)
	}

	// 2. GB18030 / GBK encoded Chinese CSV with semicolon delimiter
	gbkRaw, err := simplifiedchinese.GB18030.NewEncoder().Bytes([]byte("姓名;部门;金额\n张三;研发部;5200\n"))
	if err != nil {
		t.Fatal(err)
	}
	p2 := filepath.Join(dir, "gbk_semi.csv")
	_ = os.WriteFile(p2, gbkRaw, 0o644)
	txt, _, err = vault.ExtractText(p2)
	if err != nil || !strings.Contains(txt, "张三 | 研发部 | 5200") {
		t.Fatalf("gbk semicolon ExtractText failed: err=%v txt=%q", err, txt)
	}
	md, err = vault.ToMarkdown(p2)
	if err != nil || !strings.Contains(md, "| 姓名 | 部门 | 金额 |") || !strings.Contains(md, "| 张三 | 研发部 | 5200 |") {
		t.Fatalf("gbk semicolon ToMarkdown failed: err=%v md=%q", err, md)
	}

	// 3. UTF-16LE with BOM + Tab delimiter (.tsv and .csv)
	utf16Raw, err := unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewEncoder().Bytes([]byte("城市\t销量\r\n上海\t990\r\n"))
	if err != nil {
		t.Fatal(err)
	}
	p3 := filepath.Join(dir, "utf16.tsv")
	_ = os.WriteFile(p3, utf16Raw, 0o644)
	md, err = vault.ToMarkdown(p3)
	if err != nil || !strings.Contains(md, "| 城市 | 销量 |") || !strings.Contains(md, "| 上海 | 990 |") {
		t.Fatalf("utf16 tsv ToMarkdown failed: err=%v md=%q", err, md)
	}

	// 4. Lazy quotes + CR line endings
	p4 := filepath.Join(dir, "lazy.csv")
	_ = os.WriteFile(p4, []byte("名称,说明\r产品A,规格\"100mm\r"), 0o644)
	md, err = vault.ToMarkdown(p4)
	if err != nil || !strings.Contains(md, "| 产品A | 规格\"100mm |") {
		t.Fatalf("lazy quotes CR ToMarkdown failed: err=%v md=%q", err, md)
	}
}

func TestXLSVariantsAndRealBIFF8(t *testing.T) {
	dir := t.TempDir()

	// 1. Real OLE2 / CFBF + BIFF8 .xls binary with UTF-16LE Chinese strings + numbers
	biffBytes := buildMinimalBIFF8XLS("月度营收", [][]any{
		{"区域", "营收"},
		{"华东区", float64(128000)},
		{"华南区", float64(96500)},
	})
	pBin := filepath.Join(dir, "real_biff8.xls")
	if err := os.WriteFile(pBin, biffBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	txt, mime, err := vault.ExtractText(pBin)
	if err != nil || mime != "application/vnd.ms-excel" {
		t.Fatalf("biff8 ExtractText failed: mime=%q err=%v txt=%q", mime, err, txt)
	}
	if !strings.Contains(txt, "[月度营收]") || !strings.Contains(txt, "华东区 | 128000") {
		t.Fatalf("biff8 ExtractText content mismatch: %q", txt)
	}
	md, err := vault.ToMarkdown(pBin)
	if err != nil {
		t.Fatalf("biff8 ToMarkdown failed: err=%v", err)
	}
	if !strings.Contains(md, "## 月度营收") || !strings.Contains(md, "| 区域 | 营收 |") || !strings.Contains(md, "| 华东区 | 128000 |") || !strings.Contains(md, "| 华南区 | 96500 |") {
		t.Fatalf("biff8 ToMarkdown content mismatch:\n%s", md)
	}

	// 2. ZIP-based .xlsx renamed to .xls
	xlsxBytes, err := exporter.MarkdownToXLSX("| 项目 | 状态 |\n| --- | --- |\n| 验收 | 完成 |\n")
	if err != nil {
		t.Fatal(err)
	}
	pZip := filepath.Join(dir, "disguised_xlsx.xls")
	_ = os.WriteFile(pZip, xlsxBytes, 0o644)
	md, err = vault.ToMarkdown(pZip)
	if err != nil || !strings.Contains(md, "| 验收 | 完成 |") {
		t.Fatalf("zip-as-xls failed: err=%v md=%q", err, md)
	}

	// 3. SpreadsheetML 2003 XML saved as .xls (with sparse Index attribute)
	xmlDoc := `<?xml version="1.0" encoding="UTF-8"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet Name="成本明细">
    <Table>
      <Row><Cell><Data>科目</Data></Cell><Cell Index="3"><Data>金额</Data></Cell></Row>
      <Row><Cell><Data>云主机</Data></Cell><Cell Index="3"><Data>4200</Data></Cell></Row>
    </Table>
  </Worksheet>
</Workbook>`
	pXML := filepath.Join(dir, "spreadsheetml.xls")
	_ = os.WriteFile(pXML, []byte(xmlDoc), 0o644)
	md, err = vault.ToMarkdown(pXML)
	if err != nil || !strings.Contains(md, "## 成本明细") || !strings.Contains(md, "| 云主机 |  | 4200 |") {
		t.Fatalf("xml-as-xls failed: err=%v md=%q", err, md)
	}

	// 4. GBK HTML <table> saved as .xls
	htmlGBK, err := simplifiedchinese.GB18030.NewEncoder().Bytes([]byte(
		"<html><body><table><tr><th>编号</th><th>客户</th></tr><tr><td>A01</td><td>星辰科技</td></tr></table></body></html>",
	))
	if err != nil {
		t.Fatal(err)
	}
	pHTML := filepath.Join(dir, "html_export.xls")
	_ = os.WriteFile(pHTML, htmlGBK, 0o644)
	md, err = vault.ToMarkdown(pHTML)
	if err != nil || !strings.Contains(md, "| 编号 | 客户 |") || !strings.Contains(md, "| A01 | 星辰科技 |") {
		t.Fatalf("html-as-xls failed: err=%v md=%q", err, md)
	}

	// 5. TSV saved as .xls
	pTSV := filepath.Join(dir, "tsv_export.xls")
	_ = os.WriteFile(pTSV, []byte("日期\tPV\n2026-12-01\t1500\n"), 0o644)
	md, err = vault.ToMarkdown(pTSV)
	if err != nil || !strings.Contains(md, "| 日期 | PV |") || !strings.Contains(md, "| 2026-12-01 | 1500 |") {
		t.Fatalf("tsv-as-xls failed: err=%v md=%q", err, md)
	}
}

// buildMinimalBIFF8XLS builds a valid CFBF (OLE2) + BIFF8 .xls binary in memory.
func buildMinimalBIFF8XLS(sheetName string, rows [][]any) []byte {
	writeRec := func(buf *bytes.Buffer, id uint16, payload []byte) {
		var hdr [4]byte
		binary.LittleEndian.PutUint16(hdr[0:2], id)
		binary.LittleEndian.PutUint16(hdr[2:4], uint16(len(payload)))
		buf.Write(hdr[:])
		buf.Write(payload)
	}
	encodeUTF16LE := func(s string) []byte {
		u := utf16.Encode([]rune(s))
		b := make([]byte, len(u)*2)
		for i, v := range u {
			binary.LittleEndian.PutUint16(b[i*2:i*2+2], v)
		}
		return b
	}

	// Collect unique strings into SST.
	var stringsList []string
	strIndex := map[string]uint32{}
	totalStrings := uint32(0)
	for _, r := range rows {
		for _, cell := range r {
			if s, ok := cell.(string); ok {
				totalStrings++
				if _, exists := strIndex[s]; !exists {
					strIndex[s] = uint32(len(stringsList))
					stringsList = append(stringsList, s)
				}
			}
		}
	}

	// Build Workbook globals up to BoundSheet placeholder.
	var globalsPrefix bytes.Buffer
	// BOF (0x0809): vers=0x0600 (BIFF8), dt=0x0005 (Workbook globals), rupBuild=0x0DBB, rupYear=0x07CC
	bofWb := make([]byte, 16)
	binary.LittleEndian.PutUint16(bofWb[0:2], 0x0600)
	binary.LittleEndian.PutUint16(bofWb[2:4], 0x0005)
	binary.LittleEndian.PutUint16(bofWb[4:6], 0x0DBB)
	binary.LittleEndian.PutUint16(bofWb[6:8], 0x07CC)
	writeRec(&globalsPrefix, 0x0809, bofWb)

	// CodePage (0x0042): 1200 (UTF-16LE)
	cp := make([]byte, 2)
	binary.LittleEndian.PutUint16(cp, 1200)
	writeRec(&globalsPrefix, 0x0042, cp)

	// BoundSheet (0x0085) payload size: 4 (lbPlyPos) + 2 (grbit) + 1 (cch) + 1 (grbit string) + utf16 bytes
	nameUTF16 := encodeUTF16LE(sheetName)
	nameChars := len([]rune(sheetName))
	bsPayloadLen := 8 + len(nameUTF16)
	boundSheetRecordOffset := globalsPrefix.Len()

	// Build SST + EOF after BoundSheet.
	var globalsSuffix bytes.Buffer
	var sstPayload bytes.Buffer
	var counts [8]byte
	binary.LittleEndian.PutUint32(counts[0:4], totalStrings)
	binary.LittleEndian.PutUint32(counts[4:8], uint32(len(stringsList)))
	sstPayload.Write(counts[:])
	for _, s := range stringsList {
		b := encodeUTF16LE(s)
		var sh [3]byte
		binary.LittleEndian.PutUint16(sh[0:2], uint16(len([]rune(s))))
		sh[2] = 0x01 // fHighByte = 1 (UTF-16LE)
		sstPayload.Write(sh[:])
		sstPayload.Write(b)
	}
	writeRec(&globalsSuffix, 0x00FC, sstPayload.Bytes())
	writeRec(&globalsSuffix, 0x000A, nil) // EOF

	sheetStartOffset := uint32(globalsPrefix.Len() + 4 + bsPayloadLen + globalsSuffix.Len())

	var bsPayload bytes.Buffer
	var posGrbit [6]byte
	binary.LittleEndian.PutUint32(posGrbit[0:4], sheetStartOffset)
	binary.LittleEndian.PutUint16(posGrbit[4:6], 0x0000) // visible worksheet
	bsPayload.Write(posGrbit[:])
	bsPayload.WriteByte(byte(nameChars))
	bsPayload.WriteByte(0x01) // UTF-16LE
	bsPayload.Write(nameUTF16)

	var wbStream bytes.Buffer
	wbStream.Write(globalsPrefix.Bytes())
	_ = boundSheetRecordOffset
	writeRec(&wbStream, 0x0085, bsPayload.Bytes())
	wbStream.Write(globalsSuffix.Bytes())

	// Worksheet substream at sheetStartOffset.
	bofSheet := make([]byte, 16)
	binary.LittleEndian.PutUint16(bofSheet[0:2], 0x0600)
	binary.LittleEndian.PutUint16(bofSheet[2:4], 0x0010) // Worksheet
	binary.LittleEndian.PutUint16(bofSheet[4:6], 0x0DBB)
	binary.LittleEndian.PutUint16(bofSheet[6:8], 0x07CC)
	writeRec(&wbStream, 0x0809, bofSheet)

	for rIdx, r := range rows {
		for cIdx, cell := range r {
			switch v := cell.(type) {
			case string:
				p := make([]byte, 10)
				binary.LittleEndian.PutUint16(p[0:2], uint16(rIdx))
				binary.LittleEndian.PutUint16(p[2:4], uint16(cIdx))
				binary.LittleEndian.PutUint16(p[4:6], 0)
				binary.LittleEndian.PutUint32(p[6:10], strIndex[v])
				writeRec(&wbStream, 0x00FD, p) // LABELSST
			case float64:
				p := make([]byte, 14)
				binary.LittleEndian.PutUint16(p[0:2], uint16(rIdx))
				binary.LittleEndian.PutUint16(p[2:4], uint16(cIdx))
				binary.LittleEndian.PutUint16(p[4:6], 0)
				binary.LittleEndian.PutUint64(p[6:14], math.Float64bits(v))
				writeRec(&wbStream, 0x0203, p) // NUMBER
			}
		}
	}
	writeRec(&wbStream, 0x000A, nil) // EOF

	// Pad Workbook stream to >= 4096 bytes so CFBF uses normal FAT (not MiniFAT).
	if wbStream.Len() < 4096 {
		wbStream.Write(make([]byte, 4096-wbStream.Len()))
	}
	wbBytes := wbStream.Bytes()
	wbSectors := (len(wbBytes) + 511) / 512

	// CFBF Layout (512-byte sectors):
	// Sector 0: FAT
	// Sector 1: Directory
	// Sector 2..(2+wbSectors-1): Workbook stream
	const (
		freeSect   = 0xFFFFFFFF
		endOfChain = 0xFFFFFFFE
		fatSect    = 0xFFFFFFFD
	)

	var fat [128]uint32
	for i := range fat {
		fat[i] = freeSect
	}
	fat[0] = fatSect
	fat[1] = endOfChain
	for i := 0; i < wbSectors; i++ {
		sect := 2 + i
		if i == wbSectors-1 {
			fat[sect] = endOfChain
		} else {
			fat[sect] = uint32(sect + 1)
		}
	}

	var out bytes.Buffer

	// CFBF Header (512 bytes)
	hdr := make([]byte, 512)
	copy(hdr[0:8], []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1})
	binary.LittleEndian.PutUint16(hdr[24:26], 0x003E) // minor version
	binary.LittleEndian.PutUint16(hdr[26:28], 0x0003) // major version 3 (512B sectors)
	binary.LittleEndian.PutUint16(hdr[28:30], 0xFFFE) // little-endian BOM
	binary.LittleEndian.PutUint16(hdr[30:32], 9)      // sector shift = 512
	binary.LittleEndian.PutUint16(hdr[32:34], 6)      // mini sector shift = 64
	binary.LittleEndian.PutUint32(hdr[44:48], 1)      // 1 FAT sector
	binary.LittleEndian.PutUint32(hdr[48:52], 1)      // first directory sector = 1
	binary.LittleEndian.PutUint32(hdr[56:60], 4096)   // mini stream cutoff = 4096
	binary.LittleEndian.PutUint32(hdr[60:64], endOfChain)
	binary.LittleEndian.PutUint32(hdr[68:72], endOfChain)
	binary.LittleEndian.PutUint32(hdr[76:80], 0) // DIFAT[0] = sector 0
	for i := 1; i < 109; i++ {
		binary.LittleEndian.PutUint32(hdr[76+i*4:80+i*4], freeSect)
	}
	out.Write(hdr)

	// Sector 0: FAT
	fatBuf := make([]byte, 512)
	for i, v := range fat {
		binary.LittleEndian.PutUint32(fatBuf[i*4:i*4+4], v)
	}
	out.Write(fatBuf)

	// Sector 1: Directory (Root Entry + Workbook entry)
	dirBuf := make([]byte, 512)
	writeDirEntry := func(dst []byte, name string, objType byte, left, right, child uint32, startSect uint32, size uint32) {
		u := utf16.Encode([]rune(name))
		for i, ch := range u {
			binary.LittleEndian.PutUint16(dst[i*2:i*2+2], ch)
		}
		binary.LittleEndian.PutUint16(dst[64:66], uint16((len(u)+1)*2))
		dst[66] = objType
		dst[67] = 1 // black
		binary.LittleEndian.PutUint32(dst[68:72], left)
		binary.LittleEndian.PutUint32(dst[72:76], right)
		binary.LittleEndian.PutUint32(dst[76:80], child)
		binary.LittleEndian.PutUint32(dst[116:120], startSect)
		binary.LittleEndian.PutUint32(dst[120:124], size)
	}
	writeDirEntry(dirBuf[0:128], "Root Entry", 5, freeSect, freeSect, 1, endOfChain, 0)
	writeDirEntry(dirBuf[128:256], "Workbook", 2, freeSect, freeSect, freeSect, 2, uint32(len(wbBytes)))
	out.Write(dirBuf)

	// Sectors 2..: Workbook stream padded to 512B boundary
	out.Write(wbBytes)
	if rem := len(wbBytes) % 512; rem != 0 {
		out.Write(make([]byte, 512-rem))
	}
	return out.Bytes()
}
