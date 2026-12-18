package eino

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cloudwego/eino/adk/filesystem"
)

func TestWorkspaceFSExecute(t *testing.T) {
	wsDir := t.TempDir()
	scriptPath := filepath.Join(wsDir, "skills", "demo", "scripts")
	if err := os.MkdirAll(scriptPath, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(scriptPath, "hello.sh"), []byte("#!/bin/sh\necho skill-ok\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	fsBackend := NewWorkspaceFS(wsDir)
	res, err := fsBackend.Execute(context.Background(), &filesystem.ExecuteRequest{
		Command: "sh skills/demo/scripts/hello.sh",
	})
	if err != nil {
		t.Fatalf("Execute failed: %v", err)
	}
	if res.ExitCode == nil || *res.ExitCode != 0 {
		t.Fatalf("expected exit code 0, got %v (output=%q)", res.ExitCode, res.Output)
	}
	if !strings.Contains(res.Output, "skill-ok") {
		t.Fatalf("unexpected output: %q", res.Output)
	}

	failRes, err := fsBackend.Execute(context.Background(), &filesystem.ExecuteRequest{
		Command: "exit 2",
	})
	if err != nil {
		t.Fatalf("non-zero command should not error: %v", err)
	}
	if failRes.ExitCode == nil || *failRes.ExitCode != 2 {
		t.Fatalf("expected exit code 2, got %v", failRes.ExitCode)
	}
}
