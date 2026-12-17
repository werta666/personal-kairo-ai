package api

import (
	"os"
	"path/filepath"
	"testing"

	"kairo/backend/internal/store"
)

func TestRemoveOutputFiles(t *testing.T) {
	t.Run("removes multi-format report bundle and empty timestamped dir", func(t *testing.T) {
		wsDir := t.TempDir()
		allowedRoots := []string{filepath.Join(wsDir, "outputs")}
		skillDir := filepath.Join(wsDir, "outputs", "skill-a")
		bundleDir := filepath.Join(skillDir, "20261217-100000_skill-a")
		if err := os.MkdirAll(bundleDir, 0o755); err != nil {
			t.Fatal(err)
		}
		for _, name := range []string{"report.md", "report.html", "report.docx"} {
			if err := os.WriteFile(filepath.Join(bundleDir, name), []byte("data"), 0o644); err != nil {
				t.Fatal(err)
			}
		}

		rec := &store.OutputRecord{
			RelPath: "outputs/skill-a/20261217-100000_skill-a/report.md",
			Format:  "md",
			Formats: []string{"md", "html", "docx"},
		}
		removeOutputFiles(wsDir, allowedRoots, rec)

		if _, err := os.Stat(bundleDir); !os.IsNotExist(err) {
			t.Fatalf("expected bundle dir %s to be removed, err=%v", bundleDir, err)
		}
		if _, err := os.Stat(skillDir); err != nil {
			t.Fatalf("expected parent skill dir %s to remain, err=%v", skillDir, err)
		}
	})

	t.Run("removes single agent file and leaves sibling and outputs root intact", func(t *testing.T) {
		wsDir := t.TempDir()
		outputsDir := filepath.Join(wsDir, "outputs")
		if err := os.MkdirAll(outputsDir, 0o755); err != nil {
			t.Fatal(err)
		}
		target := filepath.Join(outputsDir, "summary.md")
		sibling := filepath.Join(outputsDir, "other.md")
		if err := os.WriteFile(target, []byte("summary"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(sibling, []byte("other"), 0o644); err != nil {
			t.Fatal(err)
		}

		rec := &store.OutputRecord{
			RelPath: "outputs/summary.md",
			Format:  "md",
			Formats: []string{"md"},
		}
		removeOutputFiles(wsDir, []string{outputsDir}, rec)

		if _, err := os.Stat(target); !os.IsNotExist(err) {
			t.Fatalf("expected target file to be removed, err=%v", err)
		}
		if _, err := os.Stat(sibling); err != nil {
			t.Fatalf("expected sibling file to remain, err=%v", err)
		}
		if _, err := os.Stat(outputsDir); err != nil {
			t.Fatalf("expected outputs root to remain, err=%v", err)
		}
	})

	t.Run("removes absolute path inside allowed custom workspace output dir", func(t *testing.T) {
		wsDir := t.TempDir()
		customOutDir := t.TempDir()
		target := filepath.Join(customOutDir, "custom-report.md")
		if err := os.WriteFile(target, []byte("custom"), 0o644); err != nil {
			t.Fatal(err)
		}

		rec := &store.OutputRecord{
			RelPath: target,
			Format:  "md",
			Formats: []string{"md"},
		}
		removeOutputFiles(wsDir, []string{filepath.Join(wsDir, "outputs"), customOutDir}, rec)

		if _, err := os.Stat(target); !os.IsNotExist(err) {
			t.Fatalf("expected custom output file to be removed, err=%v", err)
		}
	})

	t.Run("refuses to delete files outside allowed roots", func(t *testing.T) {
		parent := t.TempDir()
		wsDir := filepath.Join(parent, "workspace")
		outputsDir := filepath.Join(wsDir, "outputs")
		if err := os.MkdirAll(outputsDir, 0o755); err != nil {
			t.Fatal(err)
		}
		secret := filepath.Join(parent, "secret.txt")
		if err := os.WriteFile(secret, []byte("keep"), 0o644); err != nil {
			t.Fatal(err)
		}
		outsideDir := t.TempDir()
		outsideFile := filepath.Join(outsideDir, "outside.md")
		if err := os.WriteFile(outsideFile, []byte("keep"), 0o644); err != nil {
			t.Fatal(err)
		}

		removeOutputFiles(wsDir, []string{outputsDir}, &store.OutputRecord{
			RelPath: "../secret.txt",
			Format:  "txt",
			Formats: []string{"txt"},
		})
		removeOutputFiles(wsDir, []string{outputsDir}, &store.OutputRecord{
			RelPath: outsideFile,
			Format:  "md",
			Formats: []string{"md"},
		})

		if _, err := os.Stat(secret); err != nil {
			t.Fatalf("expected secret file outside root to remain, err=%v", err)
		}
		if _, err := os.Stat(outsideFile); err != nil {
			t.Fatalf("expected outside file to remain, err=%v", err)
		}
	})
}
