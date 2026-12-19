package app_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"kairo/backend/internal/app"
	"kairo/backend/internal/config"
)

func TestHarnessPluginTablesLifecycleAndDrop(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	cfg := config.DefaultConfig()
	cfg.WorkspaceDir = t.TempDir()
	cfg.PGPort = 15444
	cfg.Port = 0

	application, err := app.New(ctx, cfg, nil)
	if err != nil {
		t.Fatalf("app.New failed: %v", err)
	}
	defer func() {
		sc, shutCancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer shutCancel()
		_ = application.Stop(sc)
	}()

	specJSON := json.RawMessage(`{
		"id": "tbl-lifecycle",
		"name": "表生命周期测试",
		"description": "验证创建专属表、写入行、删除插件自动 DROP",
		"version": "1.0.0",
		"sidebar_entry": false,
		"permissions": ["tables:rw"],
		"tables": [{
			"name": "items",
			"columns": [
				{"name": "title", "type": "text", "required": true},
				{"name": "qty", "type": "int"}
			]
		}],
		"ui_schema": [{"type": "markdown_card", "title": "info", "content": "ok"}],
		"actions": []
	}`)

	if _, err := application.Harness.ProposeFromJSON(ctx, specJSON); err != nil {
		t.Fatalf("ProposeFromJSON failed: %v", err)
	}
	if _, err := application.Harness.Approve(ctx, "tbl-lifecycle"); err != nil {
		t.Fatalf("Approve failed: %v", err)
	}

	var exists int
	if err := application.Store.Pool.QueryRow(ctx,
		`SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename = 'ext_tbl_lifecycle_items'`,
	).Scan(&exists); err != nil || exists != 1 {
		t.Fatalf("expected dedicated table ext_tbl_lifecycle_items to exist, got count=%d err=%v", exists, err)
	}

	if _, err := application.Store.UpsertPluginTableRow(ctx, "tbl-lifecycle", "items", map[string]any{
		"title": "测试条目",
		"qty":   42,
	}); err != nil {
		t.Fatalf("UpsertPluginTableRow failed: %v", err)
	}
	rows, err := application.Store.QueryPluginTableRows(ctx, "tbl-lifecycle", "items", 10)
	if err != nil || len(rows) != 1 || rows[0]["title"] != "测试条目" {
		t.Fatalf("unexpected rows: %+v err=%v", rows, err)
	}

	if err := application.Harness.Delete(ctx, "tbl-lifecycle"); err != nil {
		t.Fatalf("Harness.Delete failed: %v", err)
	}

	if err := application.Store.Pool.QueryRow(ctx,
		`SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename = 'ext_tbl_lifecycle_items'`,
	).Scan(&exists); err != nil || exists != 0 {
		t.Fatalf("expected ext_tbl_lifecycle_items to be DROPPED on plugin delete, got count=%d err=%v", exists, err)
	}
}
