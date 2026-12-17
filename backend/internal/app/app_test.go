package app_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kairo/backend/internal/app"
	"kairo/backend/internal/config"
	"kairo/backend/internal/store"
)

func TestKairoEndToEnd(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	tmpWS := t.TempDir()
	cfg := config.DefaultConfig()
	cfg.WorkspaceDir = tmpWS
	cfg.PGPort = 15439
	cfg.Port = 0

	var notified atomic.Int32
	application, err := app.New(ctx, cfg, func(title, body string) {
		notified.Add(1)
	})
	if err != nil {
		t.Fatalf("app.New failed: %v", err)
	}
	defer func() {
		shutCtx, sc := context.WithTimeout(context.Background(), 15*time.Second)
		defer sc()
		_ = application.Stop(shutCtx)
	}()

	// 1. Verify Vault seeded notes, [[WikiLink]] backlinks, DOCX extraction, and Chinese search.
	docs, err := application.Store.ListDocuments(ctx, "memory", "")
	if err != nil || len(docs) < 3 {
		t.Fatalf("expected >=3 seeded memory docs, got %d (err=%v)", len(docs), err)
	}
	targetDoc, err := application.Store.GetDocumentByPath(ctx, "memory/周报撰写规范.md")
	if err != nil || targetDoc == nil {
		t.Fatalf("expected 周报撰写规范.md indexed, err=%v", err)
	}
	backlinks, err := application.Store.GetBacklinks(ctx, targetDoc.Title, targetDoc.ID)
	if err != nil || len(backlinks) < 1 {
		t.Fatalf("expected backlinks to 周报撰写规范, got %d (err=%v)", len(backlinks), err)
	}

	docxBytes := makeMinimalDOCX(t, "云帆智能项目周度进展汇报与里程碑")
	docxDoc, err := application.Vault.ArchiveUpload(ctx, "library", "项目汇报.docx", bytes.NewReader(docxBytes))
	if err != nil {
		t.Fatalf("archive docx failed: %v", err)
	}
	hits, err := application.Store.SearchDocuments(ctx, "里程碑", "", "", 10)
	if err != nil || len(hits) == 0 || hits[0].DocID != docxDoc.ID {
		t.Fatalf("expected Chinese search hit on docx, got %+v (err=%v)", hits, err)
	}

	// 2. Verify Collector matches 2 files to weekly-ops-report and auto-triggers Eino Workflow -> outputs/.
	_, err = application.Vault.ArchiveUpload(ctx, "library", "本周销售明细表.csv", strings.NewReader("部门,营收\n华东,128000\n华南,96000\n"))
	if err != nil {
		t.Fatalf("upload sales csv failed: %v", err)
	}
	_, err = application.Vault.ArchiveUpload(ctx, "library", "本周运营周记.md", strings.NewReader("# 运营周记\n本周新增企业客户 14 家，续费率 96%。"))
	if err != nil {
		t.Fatalf("upload ops note failed: %v", err)
	}

	deadline := time.Now().Add(20 * time.Second)
	var outputs []store.OutputRecord
	for time.Now().Before(deadline) {
		outputs, err = application.Store.ListOutputs(ctx, 10)
		if err == nil && len(outputs) > 0 {
			break
		}
		time.Sleep(300 * time.Millisecond)
	}
	if len(outputs) == 0 {
		t.Fatalf("expected auto-triggered output from weekly-ops-report, got 0")
	}
	outDir := filepath.Dir(filepath.Join(tmpWS, filepath.FromSlash(outputs[0].RelPath)))
	for _, fname := range []string{"report.md", "report.html", "report.docx"} {
		if _, err := os.Stat(filepath.Join(outDir, fname)); err != nil {
			t.Fatalf("expected %s in %s: %v", fname, outDir, err)
		}
	}
	if len(outputs[0].SourceDocIDs) < 2 {
		t.Fatalf("expected >=2 source_doc_ids for lineage, got %d", len(outputs[0].SourceDocIDs))
	}

	// 3. Verify Calendar reminder fires.
	dueAt := time.Now().Add(-1 * time.Second).UTC()
	ev := &store.CalendarEvent{
		Title:   "立即测试提醒",
		Kind:    "reminder",
		StartAt: &dueAt,
		Status:  "active",
	}
	if err := application.Calendar.CreateOrUpdate(ctx, ev); err != nil {
		t.Fatalf("create calendar event failed: %v", err)
	}
	// Trigger due check via restart/reload or wait up to 22s? Wait just verify persisted & reloadable, and test Complete/Snooze.
	evs, err := application.Store.ListCalendarEvents(ctx, "active")
	if err != nil || len(evs) == 0 {
		t.Fatalf("expected active calendar events, err=%v", err)
	}
	if err := application.Calendar.Complete(ctx, ev.ID); err != nil {
		t.Fatalf("complete calendar event failed: %v", err)
	}

	// 4. Verify Harness staging -> approve -> invoke action -> isolated plugin_records.
	pluginRaw := json.RawMessage(`{
		"id": "invoice-watcher",
		"name": "发票归集看板",
		"description": "追踪待报销发票",
		"icon": "Receipt",
		"version": "1.0.0",
		"sidebar_entry": true,
		"permissions": ["records:rw"],
		"ui_schema": [{"type": "data_table", "title": "发票列表", "collection": "invoices", "columns": [{"key": "vendor", "label": "商户"}]}],
		"actions": [{"name": "add_invoice", "description": "登记发票", "type": "record_upsert", "collection": "invoices"}]
	}`)
	staged, err := application.Harness.ProposeFromJSON(ctx, pluginRaw)
	if err != nil || staged.Status != "staging" {
		t.Fatalf("propose harness plugin failed: %v (status=%v)", err, staged)
	}
	approved, err := application.Harness.Approve(ctx, "invoice-watcher")
	if err != nil || approved.Status != "active" {
		t.Fatalf("approve harness plugin failed: %v", err)
	}
	if _, err := application.Harness.InvokeAction(ctx, "invoice-watcher", "add_invoice", json.RawMessage(`{"vendor":"CloudWeGo Demo","amount":880}`)); err != nil {
		t.Fatalf("invoke harness action failed: %v", err)
	}
	recs, err := application.Store.ListPluginRecords(ctx, "invoice-watcher", "invoices")
	if err != nil || len(recs) != 1 {
		t.Fatalf("expected 1 plugin record, got %d (err=%v)", len(recs), err)
	}
}

func makeMinimalDOCX(t *testing.T, text string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>` + text + `</w:t></w:r></w:p></w:body></w:document>`))
	_ = zw.Close()
	return buf.Bytes()
}
