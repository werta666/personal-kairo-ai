package collector

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func buildTestZip(t *testing.T, entries map[string]struct {
	data string
	mode os.FileMode
}) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, ent := range entries {
		hdr := &zip.FileHeader{
			Name:   name,
			Method: zip.Deflate,
		}
		if ent.mode != 0 {
			hdr.SetMode(ent.mode)
		}
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(ent.data)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestExtractZipSkillBundlePreservesScriptsAndFiltersJunk(t *testing.T) {
	zipData := buildTestZip(t, map[string]struct {
		data string
		mode os.FileMode
	}{
		"my-skill/SKILL.md":                   {data: "---\nname: my-skill\ndescription: demo\n---\n# Body"},
		"my-skill/scripts/merge_plan.py":      {data: "print('hello')\n", mode: 0o644},
		"my-skill/scripts/run.sh":             {data: "#!/bin/sh\necho ok\n", mode: 0o755},
		"my-skill/references/source_format.md": {data: "# Format"},
		"__MACOSX/my-skill/._SKILL.md":        {data: "junk"},
		"my-skill/.DS_Store":                  {data: "junk"},
		"../../evil.py":                       {data: "evil"},
	})

	bundle, err := extractZipSkillBundle("upload", zipData)
	if err != nil {
		t.Fatalf("extractZipSkillBundle failed: %v", err)
	}
	if !strings.Contains(string(bundle.SkillMDBytes), "my-skill") {
		t.Fatalf("missing SKILL.md bytes")
	}

	got := map[string]skillBundleFile{}
	for _, f := range bundle.Files {
		got[f.RelPath] = f
	}
	if len(got) != 3 {
		t.Fatalf("expected 3 companion files, got %d: %+v", len(got), got)
	}
	if string(got["scripts/merge_plan.py"].Data) != "print('hello')\n" {
		t.Fatalf("python script content mismatch")
	}
	if got["scripts/run.sh"].Mode != 0o755 {
		t.Fatalf("expected executable mode 0755 on run.sh, got %v", got["scripts/run.sh"].Mode)
	}
	if string(got["references/source_format.md"].Data) != "# Format" {
		t.Fatalf("reference file content mismatch")
	}

	dst := filepath.Join(t.TempDir(), "skills", "my-skill")
	if err := writeSkillBundleFiles(dst, bundle.Files); err != nil {
		t.Fatalf("writeSkillBundleFiles failed: %v", err)
	}
	_ = os.WriteFile(filepath.Join(dst, "SKILL.md"), bundle.SkillMDBytes, 0o644)

	listed := listSkillFiles(dst)
	if len(listed) != 3 {
		t.Fatalf("expected 3 listed companion files, got %+v", listed)
	}
}

func TestCollectLocalDirAndFileMapBundle(t *testing.T) {
	tmp := t.TempDir()
	wrapped := filepath.Join(tmp, "outer", "inner-skill")
	if err := os.MkdirAll(filepath.Join(wrapped, "scripts"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(wrapped, ".git"), 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(wrapped, "SKILL.md"), []byte("---\nname: inner-skill\n---\n"), 0o644)
	_ = os.WriteFile(filepath.Join(wrapped, "scripts", "task.py"), []byte("x = 1\n"), 0o644)
	_ = os.WriteFile(filepath.Join(wrapped, ".git", "config"), []byte("ignored"), 0o644)

	bundle, root, err := collectLocalDirSkillBundle(filepath.Join(tmp, "outer"))
	if err != nil {
		t.Fatalf("collectLocalDirSkillBundle failed: %v", err)
	}
	if root != wrapped {
		t.Fatalf("expected wrapped root %s, got %s", wrapped, root)
	}
	if len(bundle.Files) != 1 || bundle.Files[0].RelPath != "scripts/task.py" {
		t.Fatalf("unexpected bundle files: %+v", bundle.Files)
	}

	fileMapBundle, err := extractFileMapSkillBundle("outer", map[string][]byte{
		"outer/SKILL.md":                 []byte("---\nname: web-skill\n---\n"),
		"outer/scripts/merge_plan.py":    []byte("print(1)\n"),
		"outer/__pycache__/cached.pyc":   []byte("pyc"),
		"outer/references/guide.md":      []byte("# Guide"),
	})
	if err != nil {
		t.Fatalf("extractFileMapSkillBundle failed: %v", err)
	}
	if len(fileMapBundle.Files) != 2 {
		t.Fatalf("expected 2 files from fileMap, got %+v", fileMapBundle.Files)
	}
}
