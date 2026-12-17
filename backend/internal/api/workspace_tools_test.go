package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/go-chi/chi/v5"

	"kairo/backend/internal/config"
)

func TestWorkspaceToolsGitStageUnstageDiscard(t *testing.T) {
	wsDir := t.TempDir()
	ctx := context.Background()
	if out, err := runGit(ctx, wsDir, "init"); err != nil {
		t.Fatalf("git init failed: %v %s", err, out)
	}
	sample := filepath.Join(wsDir, "app.txt")
	if err := os.WriteFile(sample, []byte("v1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if out, err := runGit(ctx, wsDir, "add", "app.txt"); err != nil {
		t.Fatalf("git add failed: %v %s", err, out)
	}
	if out, err := runGit(ctx, wsDir, "-c", "user.name=test", "-c", "user.email=test@local", "commit", "-m", "init"); err != nil {
		t.Fatalf("git commit failed: %v %s", err, out)
	}

	r := chi.NewRouter()
	Deps{Config: config.Config{WorkspaceDir: wsDir}}.registerWorkspaceToolsRoutes(r)

	if err := os.WriteFile(sample, []byte("v2\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	getStatus := func() (staged, changes []gitFileChange) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/workspace-tools/git/status", nil)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("git/status code=%d body=%s", rec.Code, rec.Body.String())
		}
		var out struct {
			StagedChanges []gitFileChange `json:"staged_changes"`
			Changes       []gitFileChange `json:"changes"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out.StagedChanges, out.Changes
	}

	staged, changes := getStatus()
	if len(staged) != 0 || len(changes) != 1 || changes[0].Path != "app.txt" {
		t.Fatalf("expected 1 unstaged change app.txt, got staged=%+v changes=%+v", staged, changes)
	}

	// Stage app.txt
	stageBody, _ := json.Marshal(map[string]any{"path": "app.txt"})
	req := httptest.NewRequest(http.MethodPost, "/workspace-tools/git/stage", bytes.NewReader(stageBody))
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("git/stage code=%d body=%s", rec.Code, rec.Body.String())
	}
	staged, changes = getStatus()
	if len(staged) != 1 || staged[0].Path != "app.txt" || len(changes) != 0 {
		t.Fatalf("expected app.txt staged, got staged=%+v changes=%+v", staged, changes)
	}

	// Unstage app.txt
	req = httptest.NewRequest(http.MethodPost, "/workspace-tools/git/unstage", bytes.NewReader(stageBody))
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("git/unstage code=%d body=%s", rec.Code, rec.Body.String())
	}
	staged, changes = getStatus()
	if len(staged) != 0 || len(changes) != 1 {
		t.Fatalf("expected app.txt unstaged again, got staged=%+v changes=%+v", staged, changes)
	}

	// Discard app.txt restores v1
	req = httptest.NewRequest(http.MethodPost, "/workspace-tools/git/discard", bytes.NewReader(stageBody))
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("git/discard code=%d body=%s", rec.Code, rec.Body.String())
	}
	got, _ := os.ReadFile(sample)
	if string(got) != "v1\n" {
		t.Fatalf("expected discard to restore v1, got %q", string(got))
	}

	// Escaping path rejected with 403
	escBody, _ := json.Marshal(map[string]any{"path": "../escape.txt"})
	req = httptest.NewRequest(http.MethodPost, "/workspace-tools/git/discard", bytes.NewReader(escBody))
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for escaping discard path, got %d", rec.Code)
	}
}

func TestWorkspaceToolsFileSaveAndPreview(t *testing.T) {
	wsDir := t.TempDir()
	sample := filepath.Join(wsDir, "hello.ts")
	if err := os.WriteFile(sample, []byte("const a = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	r := chi.NewRouter()
	Deps{Config: config.Config{WorkspaceDir: wsDir}}.registerWorkspaceToolsRoutes(r)

	t.Run("writes file inside workspace and previews editable flag", func(t *testing.T) {
		body, _ := json.Marshal(map[string]string{
			"path":    "hello.ts",
			"content": "const a = 42\n",
		})
		req := httptest.NewRequest(http.MethodPut, "/workspace-tools/file", bytes.NewReader(body))
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("PUT /workspace-tools/file status=%d body=%s", rec.Code, rec.Body.String())
		}

		got, err := os.ReadFile(sample)
		if err != nil || string(got) != "const a = 42\n" {
			t.Fatalf("unexpected saved content=%q err=%v", string(got), err)
		}

		pReq := httptest.NewRequest(http.MethodGet, "/workspace-tools/preview?path=hello.ts", nil)
		pRec := httptest.NewRecorder()
		r.ServeHTTP(pRec, pReq)
		if pRec.Code != http.StatusOK {
			t.Fatalf("GET /workspace-tools/preview status=%d body=%s", pRec.Code, pRec.Body.String())
		}
		var out struct {
			Content  string `json:"content"`
			Editable bool   `json:"editable"`
		}
		if err := json.Unmarshal(pRec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if !out.Editable || out.Content != "const a = 42\n" {
			t.Fatalf("unexpected preview response: %+v", out)
		}
	})

	t.Run("rejects path escaping workspace root with 403", func(t *testing.T) {
		body, _ := json.Marshal(map[string]string{
			"path":    "../escape.txt",
			"content": "bad",
		})
		req := httptest.NewRequest(http.MethodPut, "/workspace-tools/file", bytes.NewReader(body))
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for escaping path, got status=%d body=%s", rec.Code, rec.Body.String())
		}
	})
}
