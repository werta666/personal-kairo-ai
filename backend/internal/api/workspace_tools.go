package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"kairo/backend/internal/vault"
)

type wsTreeEntry struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	RelPath string `json:"rel_path"`
	IsDir   bool   `json:"is_dir"`
	Size    int64  `json:"size"`
	ModTime string `json:"mod_time"`
	Ext     string `json:"ext"`
}

type gitFileChange struct {
	Path   string `json:"path"`
	Status string `json:"status"`
	Staged bool   `json:"staged"`
}

type gitCommitInfo struct {
	Hash      string   `json:"hash"`
	ShortHash string   `json:"short_hash"`
	Subject   string   `json:"subject"`
	Author    string   `json:"author"`
	RelTime   string   `json:"rel_time"`
	Refs      []string `json:"refs"`
}

func (d Deps) resolveWorkspaceRoots(ctx context.Context, wsID string) (primary string, allowed []string) {
	seen := map[string]bool{}
	norm := func(p string) string {
		p = strings.TrimSpace(p)
		if p == "" {
			return ""
		}
		if !filepath.IsAbs(p) {
			p = filepath.Join(d.Config.WorkspaceDir, filepath.FromSlash(p))
		}
		abs, err := filepath.Abs(p)
		if err != nil {
			return ""
		}
		return filepath.Clean(abs)
	}
	add := func(p string) {
		abs := norm(p)
		if abs == "" {
			return
		}
		key := strings.ToLower(abs)
		if !seen[key] {
			seen[key] = true
			allowed = append(allowed, abs)
			if primary == "" {
				primary = abs
			}
		}
	}

	defLib := strings.ToLower(norm(filepath.Join(d.Config.WorkspaceDir, "library")))
	defMem := strings.ToLower(norm(filepath.Join(d.Config.WorkspaceDir, "memory")))
	defOut := strings.ToLower(norm(filepath.Join(d.Config.WorkspaceDir, "outputs")))
	isBuiltin := func(abs string) bool {
		k := strings.ToLower(abs)
		return k == defLib || k == defMem || k == defOut
	}

	if wsID == "" {
		wsID = "default"
	}
	// Default workspace must use WorkspaceDir as primary so relative subdirs
	// ("skills", "outputs", "library", "memory", "inbox") resolve from workspace root.
	if wsID == "default" {
		add(d.Config.WorkspaceDir)
	}
	if d.Store != nil {
		if ws, err := d.Store.GetWorkspace(ctx, wsID); err == nil && ws != nil {
			if wsID != "default" {
				// Prioritize user-customized directories first (e.g. custom output_dir or custom read_dirs)
				if outAbs := norm(ws.OutputDir); outAbs != "" && !isBuiltin(outAbs) {
					add(outAbs)
				}
				for _, rd := range ws.ReadDirs {
					if abs := norm(rd); abs != "" && !isBuiltin(abs) {
						add(abs)
					}
				}
			}
			for _, rd := range ws.ReadDirs {
				add(rd)
			}
			add(ws.OutputDir)
		}
	}
	add(d.Config.WorkspaceDir)
	return primary, allowed
}

func (d Deps) findGitRepoRoot(ctx context.Context, wsID string) (string, string) {
	primary, allowed := d.resolveWorkspaceRoots(ctx, wsID)
	for _, root := range allowed {
		if _, err := os.Stat(filepath.Join(root, ".git")); err == nil {
			return filepath.Clean(root), primary
		}
	}
	for _, root := range allowed {
		if top, err := runGit(ctx, root, "rev-parse", "--show-toplevel"); err == nil && strings.TrimSpace(top) != "" {
			return filepath.Clean(strings.TrimSpace(top)), primary
		}
	}
	return "", primary
}

func resolveRepoFile(repoRoot, rawPath string) (relSlash string, full string, err error) {
	p := strings.TrimSpace(strings.ReplaceAll(rawPath, "\\", "/"))
	p = strings.TrimPrefix(p, "/")
	if p == "" || p == "." {
		return "", "", fmt.Errorf("file path required")
	}
	full = filepath.Clean(filepath.Join(repoRoot, filepath.FromSlash(p)))
	if !pathWithinRoot(full, repoRoot) {
		return "", "", fmt.Errorf("path outside repository root")
	}
	rel, relErr := filepath.Rel(repoRoot, full)
	if relErr != nil || strings.HasPrefix(rel, "..") {
		return "", "", fmt.Errorf("path outside repository root")
	}
	return filepath.ToSlash(rel), full, nil
}

func isPathInAnyRoot(target string, roots []string) bool {
	abs, err := filepath.Abs(target)
	if err != nil {
		return false
	}
	abs = filepath.Clean(abs)
	for _, r := range roots {
		if strings.EqualFold(abs, r) || pathWithinRoot(abs, r) {
			return true
		}
	}
	return false
}

func (d Deps) registerWorkspaceToolsRoutes(r chi.Router) {
	r.Get("/workspace-tools/roots", func(w http.ResponseWriter, r *http.Request) {
		wsID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), wsID)
		slashRoots := make([]string, 0, len(allowed))
		for _, p := range allowed {
			slashRoots = append(slashRoots, filepath.ToSlash(p))
		}
		writeJSON(w, 200, map[string]any{
			"primary": filepath.ToSlash(primary),
			"roots":   slashRoots,
		})
	})

	r.Get("/workspace-tools/tree", func(w http.ResponseWriter, r *http.Request) {
		wsID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
		reqPath := strings.TrimSpace(r.URL.Query().Get("path"))
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), wsID)
		target := primary
		if reqPath != "" {
			if !filepath.IsAbs(reqPath) {
				target = filepath.Join(primary, filepath.FromSlash(reqPath))
			} else {
				target = reqPath
			}
		}
		target = filepath.Clean(target)
		if !isPathInAnyRoot(target, allowed) {
			writeErr(w, 403, fmt.Errorf("path outside workspace roots: %s", reqPath))
			return
		}
		items, err := os.ReadDir(target)
		if err != nil {
			if os.IsNotExist(err) && d.Config.WorkspaceDir != "" {
				if relWS, rErr := filepath.Rel(d.Config.WorkspaceDir, target); rErr == nil {
					switch strings.ToLower(filepath.ToSlash(relWS)) {
					case "library", "memory", "outputs", "skills", "inbox", "harness":
						writeJSON(w, 200, map[string]any{
							"root":    filepath.ToSlash(primary),
							"path":    filepath.ToSlash(target),
							"entries": []wsTreeEntry{},
						})
						return
					}
				}
			}
			writeErr(w, 400, err)
			return
		}
		entries := make([]wsTreeEntry, 0, len(items))
		for _, it := range items {
			name := it.Name()
			if name == ".git" || name == "node_modules" || name == ".DS_Store" || name == "__pycache__" {
				continue
			}
			full := filepath.Join(target, name)
			info, _ := it.Info()
			var sz int64
			var mod string
			if info != nil {
				sz = info.Size()
				mod = info.ModTime().Format("2006-01-02 15:04")
			}
			rel, err := filepath.Rel(primary, full)
			if err != nil {
				rel = name
			}
			entries = append(entries, wsTreeEntry{
				Name:    name,
				Path:    filepath.ToSlash(full),
				RelPath: filepath.ToSlash(rel),
				IsDir:   it.IsDir(),
				Size:    sz,
				ModTime: mod,
				Ext:     strings.TrimPrefix(strings.ToLower(filepath.Ext(name)), "."),
			})
		}
		sort.Slice(entries, func(i, j int) bool {
			if entries[i].IsDir != entries[j].IsDir {
				return entries[i].IsDir
			}
			return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
		})
		writeJSON(w, 200, map[string]any{
			"root":    filepath.ToSlash(primary),
			"path":    filepath.ToSlash(target),
			"entries": entries,
		})
	})

	r.Get("/workspace-tools/preview", func(w http.ResponseWriter, r *http.Request) {
		wsID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
		reqPath := strings.TrimSpace(r.URL.Query().Get("path"))
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), wsID)
		target := reqPath
		if !filepath.IsAbs(target) {
			target = filepath.Join(primary, filepath.FromSlash(reqPath))
		}
		target = filepath.Clean(target)
		if !isPathInAnyRoot(target, allowed) {
			writeErr(w, 403, fmt.Errorf("path outside workspace roots"))
			return
		}
		info, err := os.Stat(target)
		if err != nil || info.IsDir() {
			writeErr(w, 400, fmt.Errorf("file not found"))
			return
		}
		ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(target)), ".")
		var content string
		var truncated bool
		var isBinary bool
		var readOnlyPreview bool

		switch ext {
		case "docx", "xlsx", "xls", "pptx":
			readOnlyPreview = true
			if md, err := vault.ToMarkdown(target); err == nil && strings.TrimSpace(md) != "" {
				content = md
			}
		case "csv", "tsv":
			const maxBytes = 512 * 1024
			raw, err := os.ReadFile(target)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			if len(raw) > maxBytes {
				raw = raw[:maxBytes]
				truncated = true
			}
			if bytes.IndexByte(raw, 0) < 0 && utf8.Valid(raw) {
				content = string(raw)
			} else {
				content = vault.DecodeTextBytes(raw)
				readOnlyPreview = true
			}
		case "pdf":
			readOnlyPreview = true
			if txt, _, err := vault.ExtractText(target); err == nil {
				content = txt
			}
		case "png", "jpg", "jpeg", "gif", "webp", "exe", "dll", "zip", "bin":
			isBinary = true
		}

		if content == "" && !isBinary {
			const maxBytes = 512 * 1024
			raw, err := os.ReadFile(target)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			if len(raw) > maxBytes {
				raw = raw[:maxBytes]
				truncated = true
			}
			if bytes.IndexByte(raw, 0) >= 0 || !utf8.Valid(raw) {
				isBinary = true
			} else {
				content = string(raw)
			}
		}
		if len([]rune(content)) > 400000 {
			content = string([]rune(content)[:400000])
			truncated = true
		}

		writeJSON(w, 200, map[string]any{
			"name":      filepath.Base(target),
			"path":      filepath.ToSlash(target),
			"ext":       ext,
			"size":      info.Size(),
			"is_binary": isBinary,
			"truncated": truncated,
			"editable":  !isBinary && !truncated && !readOnlyPreview,
			"content":   content,
		})
	})

	r.Put("/workspace-tools/file", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
			Path        string `json:"path"`
			Content     string `json:"content"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeErr(w, 400, err)
			return
		}
		reqPath := strings.TrimSpace(in.Path)
		if reqPath == "" {
			writeErr(w, 400, fmt.Errorf("path required"))
			return
		}
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), in.WorkspaceID)
		target := reqPath
		if !filepath.IsAbs(target) {
			target = filepath.Join(primary, filepath.FromSlash(reqPath))
		}
		target = filepath.Clean(target)
		if !isPathInAnyRoot(target, allowed) {
			writeErr(w, 403, fmt.Errorf("path outside workspace roots"))
			return
		}
		info, err := os.Stat(target)
		if err != nil {
			writeErr(w, 404, fmt.Errorf("file not found"))
			return
		}
		if info.IsDir() {
			writeErr(w, 400, fmt.Errorf("target is a directory"))
			return
		}
		perm := info.Mode().Perm()
		if perm == 0 {
			perm = 0o644
		}
		data := []byte(in.Content)
		if err := os.WriteFile(target, data, perm); err != nil {
			writeErr(w, 500, err)
			return
		}
		updatedInfo, _ := os.Stat(target)
		modTime := ""
		if updatedInfo != nil {
			modTime = updatedInfo.ModTime().Format("2006-01-02 15:04")
		}
		writeJSON(w, 200, map[string]any{
			"ok":       true,
			"path":     filepath.ToSlash(target),
			"size":     len(data),
			"mod_time": modTime,
		})
	})

	r.Get("/workspace-tools/download", func(w http.ResponseWriter, r *http.Request) {
		wsID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
		reqPath := strings.TrimSpace(r.URL.Query().Get("path"))
		if reqPath == "" {
			writeErr(w, 400, fmt.Errorf("path required"))
			return
		}
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), wsID)
		target := reqPath
		if !filepath.IsAbs(target) {
			target = filepath.Join(primary, filepath.FromSlash(reqPath))
		}
		target = filepath.Clean(target)
		if !isPathInAnyRoot(target, allowed) {
			writeErr(w, 403, fmt.Errorf("path outside workspace roots"))
			return
		}
		info, err := os.Stat(target)
		if err != nil || info.IsDir() {
			writeErr(w, 404, fmt.Errorf("file not found"))
			return
		}
		if r.URL.Query().Get("inline") != "1" {
			base := filepath.Base(target)
			w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(base)))
		}
		http.ServeFile(w, r, target)
	})

	r.Post("/workspace-tools/upload", func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseMultipartForm(64 << 20); err != nil {
			writeErr(w, 400, err)
			return
		}
		if r.MultipartForm == nil || len(r.MultipartForm.File["file"]) == 0 {
			writeErr(w, 400, fmt.Errorf("未收到任何上传文件"))
			return
		}
		wsID := strings.TrimSpace(r.FormValue("workspace_id"))
		reqDir := strings.TrimSpace(r.FormValue("dir"))
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), wsID)
		baseDir := primary
		if reqDir != "" {
			if !filepath.IsAbs(reqDir) {
				baseDir = filepath.Join(primary, filepath.FromSlash(reqDir))
			} else {
				baseDir = reqDir
			}
		}
		baseDir = filepath.Clean(baseDir)
		if !isPathInAnyRoot(baseDir, allowed) {
			writeErr(w, 403, fmt.Errorf("upload dir outside workspace roots"))
			return
		}
		if err := os.MkdirAll(baseDir, 0o755); err != nil {
			writeErr(w, 500, err)
			return
		}

		fileHeaders := r.MultipartForm.File["file"]
		relPaths := r.MultipartForm.Value["paths"]
		var saved []string
		var total int64
		for i, fh := range fileHeaders {
			rel := fh.Filename
			if i < len(relPaths) && strings.TrimSpace(relPaths[i]) != "" {
				rel = relPaths[i]
			}
			rel = strings.TrimLeft(strings.ReplaceAll(strings.TrimSpace(rel), "\\", "/"), "/")
			cleaned := path.Clean(rel)
			if cleaned == "" || cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") || strings.HasPrefix(cleaned, "/") {
				writeErr(w, 400, fmt.Errorf("非法文件名: %s", rel))
				return
			}
			dest := filepath.Clean(filepath.Join(baseDir, filepath.FromSlash(cleaned)))
			if !isPathInAnyRoot(dest, []string{baseDir}) {
				writeErr(w, 403, fmt.Errorf("path escapes target dir: %s", rel))
				return
			}
			f, err := fh.Open()
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			b, rErr := io.ReadAll(io.LimitReader(f, (32<<20)+1))
			_ = f.Close()
			if rErr != nil || int64(len(b)) > 32<<20 {
				writeErr(w, 400, fmt.Errorf("文件 %s 读取失败或超过 32MB 限制", fh.Filename))
				return
			}
			total += int64(len(b))
			if total > 64<<20 {
				writeErr(w, 400, fmt.Errorf("上传总大小超过 64MB 限制"))
				return
			}
			if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
				writeErr(w, 500, err)
				return
			}
			if err := os.WriteFile(dest, b, 0o644); err != nil {
				writeErr(w, 500, err)
				return
			}
			if d.Vault != nil && d.Config.WorkspaceDir != "" {
				if relWS, rErr := filepath.Rel(d.Config.WorkspaceDir, dest); rErr == nil {
					sl := filepath.ToSlash(relWS)
					if strings.HasPrefix(sl, "library/") || strings.HasPrefix(sl, "memory/") || strings.HasPrefix(sl, "inbox/") {
						_, _ = d.Vault.IndexFile(r.Context(), dest, true)
					}
				}
			}
			saved = append(saved, filepath.ToSlash(dest))
		}
		writeJSON(w, 200, map[string]any{"ok": true, "count": len(saved), "files": saved})
	})

	r.Post("/workspace-tools/mkdir", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
			Parent      string `json:"parent"`
			Name        string `json:"name"`
			Path        string `json:"path"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeErr(w, 400, err)
			return
		}
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), in.WorkspaceID)
		var target string
		if strings.TrimSpace(in.Path) != "" {
			reqPath := strings.TrimSpace(in.Path)
			if !filepath.IsAbs(reqPath) {
				target = filepath.Join(primary, filepath.FromSlash(reqPath))
			} else {
				target = reqPath
			}
		} else {
			name := strings.TrimSpace(strings.ReplaceAll(in.Name, "\\", "/"))
			if name == "" || name == "." || name == ".." || strings.Contains(name, "..") {
				writeErr(w, 400, fmt.Errorf("文件夹名称不合法"))
				return
			}
			parent := strings.TrimSpace(in.Parent)
			parentDir := primary
			if parent != "" {
				if !filepath.IsAbs(parent) {
					parentDir = filepath.Join(primary, filepath.FromSlash(parent))
				} else {
					parentDir = parent
				}
			}
			target = filepath.Join(parentDir, filepath.FromSlash(strings.TrimLeft(name, "/")))
		}
		target = filepath.Clean(target)
		if !isPathInAnyRoot(target, allowed) {
			writeErr(w, 403, fmt.Errorf("path outside workspace roots"))
			return
		}
		if err := os.MkdirAll(target, 0o755); err != nil {
			writeErr(w, 500, err)
			return
		}
		rel, _ := filepath.Rel(primary, target)
		writeJSON(w, 200, map[string]any{
			"ok":       true,
			"path":     filepath.ToSlash(target),
			"rel_path": filepath.ToSlash(rel),
		})
	})

	r.Delete("/workspace-tools/file", func(w http.ResponseWriter, r *http.Request) {
		wsID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
		reqPath := strings.TrimSpace(r.URL.Query().Get("path"))
		if reqPath == "" {
			writeErr(w, 400, fmt.Errorf("path required"))
			return
		}
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), wsID)
		target := reqPath
		if !filepath.IsAbs(target) {
			target = filepath.Join(primary, filepath.FromSlash(reqPath))
		}
		target = filepath.Clean(target)
		if !isPathInAnyRoot(target, allowed) {
			writeErr(w, 403, fmt.Errorf("path outside workspace roots"))
			return
		}
		for _, root := range allowed {
			if filepath.Clean(root) == target {
				writeErr(w, 403, fmt.Errorf("不能删除工作区根目录"))
				return
			}
		}
		if rel, err := filepath.Rel(primary, target); err == nil {
			switch strings.ToLower(filepath.ToSlash(rel)) {
			case ".", "library", "memory", "outputs", "skills", "inbox", "harness":
				writeErr(w, 403, fmt.Errorf("不能删除系统保留目录 %s", rel))
				return
			}
		}
		if err := os.RemoveAll(target); err != nil {
			writeErr(w, 500, err)
			return
		}
		if d.Store != nil && d.Config.WorkspaceDir != "" {
			if relWS, err := filepath.Rel(d.Config.WorkspaceDir, target); err == nil {
				sl := filepath.ToSlash(relWS)
				if strings.HasPrefix(sl, "library/") || strings.HasPrefix(sl, "memory/") || strings.HasPrefix(sl, "inbox/") {
					_ = d.Store.DeleteDocumentByPath(r.Context(), sl)
				}
			}
		}
		writeJSON(w, 200, map[string]any{"ok": true})
	})

	r.Post("/workspace-tools/terminal/exec", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
			Cwd         string `json:"cwd"`
			Command     string `json:"command"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeErr(w, 400, err)
			return
		}
		cmdStr := strings.TrimSpace(in.Command)
		if cmdStr == "" {
			writeErr(w, 400, fmt.Errorf("command required"))
			return
		}
		primary, allowed := d.resolveWorkspaceRoots(r.Context(), in.WorkspaceID)
		cwd := strings.TrimSpace(in.Cwd)
		if cwd == "" {
			cwd = primary
		} else if !filepath.IsAbs(cwd) {
			cwd = filepath.Join(primary, filepath.FromSlash(cwd))
		}
		cwd = filepath.Clean(cwd)
		if !isPathInAnyRoot(cwd, allowed) {
			writeErr(w, 403, fmt.Errorf("cwd outside workspace roots"))
			return
		}

		// Handle bare `cd <target>` so interactive terminal tracks directory state.
		lower := strings.ToLower(cmdStr)
		if lower == "cd" || strings.HasPrefix(lower, "cd ") || strings.HasPrefix(lower, "cd\t") {
			arg := strings.TrimSpace(cmdStr[2:])
			arg = strings.Trim(arg, `"'`)
			if arg == "" {
				writeJSON(w, 200, map[string]any{
					"cwd":       filepath.ToSlash(cwd),
					"exit_code": 0,
					"stdout":    filepath.ToSlash(cwd) + "\n",
					"stderr":    "",
				})
				return
			}
			nextDir := arg
			if !filepath.IsAbs(nextDir) {
				nextDir = filepath.Join(cwd, filepath.FromSlash(arg))
			}
			nextDir = filepath.Clean(nextDir)
			if !isPathInAnyRoot(nextDir, allowed) {
				writeJSON(w, 200, map[string]any{
					"cwd":       filepath.ToSlash(cwd),
					"exit_code": 1,
					"stdout":    "",
					"stderr":    "路径超出工作区授权范围: " + nextDir,
				})
				return
			}
			if st, err := os.Stat(nextDir); err != nil || !st.IsDir() {
				writeJSON(w, 200, map[string]any{
					"cwd":       filepath.ToSlash(cwd),
					"exit_code": 1,
					"stdout":    "",
					"stderr":    "目录不存在: " + nextDir,
				})
				return
			}
			writeJSON(w, 200, map[string]any{
				"cwd":       filepath.ToSlash(nextDir),
				"exit_code": 0,
				"stdout":    "",
				"stderr":    "",
			})
			return
		}

		runCtx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
		defer cancel()
		t0 := time.Now()
		cmd := shellCommand(runCtx, cmdStr)
		hideConsoleWindow(cmd)
		cmd.Dir = cwd
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		err := cmd.Run()
		exitCode := 0
		if err != nil {
			exitCode = 1
			if exitErr, ok := err.(*exec.ExitError); ok {
				exitCode = exitErr.ExitCode()
			}
		}
		writeJSON(w, 200, map[string]any{
			"cwd":         filepath.ToSlash(cwd),
			"exit_code":   exitCode,
			"stdout":      truncateOutput(decodeShellBytes(stdout.Bytes()), 32000),
			"stderr":      truncateOutput(decodeShellBytes(stderr.Bytes()), 16000),
			"duration_ms": time.Since(t0).Milliseconds(),
		})
	})

	r.Get("/workspace-tools/git/status", func(w http.ResponseWriter, r *http.Request) {
		wsID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
		repoRoot, primary := d.findGitRepoRoot(r.Context(), wsID)
		if repoRoot == "" {
			writeJSON(w, 200, map[string]any{
				"is_repo":        false,
				"repo_root":      filepath.ToSlash(primary),
				"staged_changes": []gitFileChange{},
				"changes":        []gitFileChange{},
				"commits":        []gitCommitInfo{},
				"branches":       []string{},
			})
			return
		}

		var (
			branch   string
			ahead    int
			behind   int
			branches []string
			stOut    string
			logOut   string
			wg       sync.WaitGroup
		)
		wg.Add(5)
		go func() {
			defer wg.Done()
			b, _ := runGit(r.Context(), repoRoot, "rev-parse", "--abbrev-ref", "HEAD")
			branch = strings.TrimSpace(b)
		}()
		go func() {
			defer wg.Done()
			if counts, err := runGit(r.Context(), repoRoot, "rev-list", "--left-right", "--count", "HEAD...@{u}"); err == nil {
				parts := strings.Fields(strings.TrimSpace(counts))
				if len(parts) == 2 {
					ahead, _ = strconv.Atoi(parts[0])
					behind, _ = strconv.Atoi(parts[1])
				}
			}
		}()
		go func() {
			defer wg.Done()
			if brOut, err := runGit(r.Context(), repoRoot, "branch", "--format=%(refname:short)"); err == nil {
				for _, ln := range strings.Split(brOut, "\n") {
					if s := strings.TrimSpace(ln); s != "" {
						branches = append(branches, s)
					}
				}
			}
		}()
		go func() {
			defer wg.Done()
			stOut, _ = runGit(r.Context(), repoRoot, "-c", "core.quotepath=false", "status", "--porcelain=v1", "-uall")
		}()
		go func() {
			defer wg.Done()
			logOut, _ = runGit(r.Context(), repoRoot, "log", "-n", "25", "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%cr%x1f%D")
		}()
		wg.Wait()

		stagedChanges, changes := parseGitPorcelainStatus(stOut)

		commits := make([]gitCommitInfo, 0)
		for _, ln := range strings.Split(logOut, "\n") {
			if strings.TrimSpace(ln) == "" {
				continue
			}
			cols := strings.Split(ln, "\x1f")
			if len(cols) < 5 {
				continue
			}
			var refs []string
			if len(cols) >= 6 && strings.TrimSpace(cols[5]) != "" {
				for _, rf := range strings.Split(cols[5], ",") {
					if s := strings.TrimSpace(rf); s != "" {
						refs = append(refs, s)
					}
				}
			}
			commits = append(commits, gitCommitInfo{
				Hash:      cols[0],
				ShortHash: cols[1],
				Subject:   cols[2],
				Author:    cols[3],
				RelTime:   cols[4],
				Refs:      refs,
			})
		}

		writeJSON(w, 200, map[string]any{
			"is_repo":        true,
			"repo_root":      filepath.ToSlash(repoRoot),
			"branch":         branch,
			"ahead":          ahead,
			"behind":         behind,
			"branches":       branches,
			"staged_changes": stagedChanges,
			"changes":        changes,
			"commits":        commits,
		})
	})

	r.Get("/workspace-tools/git/diff", func(w http.ResponseWriter, r *http.Request) {
		wsID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
		rawPath := strings.TrimSpace(r.URL.Query().Get("path"))
		staged := r.URL.Query().Get("staged") == "true"
		repoRoot, _ := d.findGitRepoRoot(r.Context(), wsID)
		if repoRoot == "" {
			writeErr(w, 400, fmt.Errorf("not a git repository"))
			return
		}
		filePath, full, err := resolveRepoFile(repoRoot, rawPath)
		if err != nil {
			writeErr(w, 403, err)
			return
		}
		var diffOut string
		if staged {
			diffOut, _ = runGit(r.Context(), repoRoot, "-c", "core.quotepath=false", "diff", "--cached", "--", filePath)
		} else {
			diffOut, _ = runGit(r.Context(), repoRoot, "-c", "core.quotepath=false", "diff", "--", filePath)
			if strings.TrimSpace(diffOut) == "" {
				diffOut, _ = runGit(r.Context(), repoRoot, "-c", "core.quotepath=false", "diff", "--cached", "--", filePath)
			}
			if strings.TrimSpace(diffOut) == "" {
				if raw, rErr := os.ReadFile(full); rErr == nil && utf8.Valid(raw) {
					diffOut = truncateOutput(string(raw), 16000)
				}
			}
		}
		writeJSON(w, 200, map[string]any{
			"path": filePath,
			"diff": truncateOutput(diffOut, 24000),
		})
	})

	r.Post("/workspace-tools/git/stage", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
			Path        string `json:"path"`
			All         bool   `json:"all"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeErr(w, 400, err)
			return
		}
		repoRoot, _ := d.findGitRepoRoot(r.Context(), in.WorkspaceID)
		if repoRoot == "" {
			writeErr(w, 400, fmt.Errorf("not a git repository"))
			return
		}
		var out string
		var err error
		if in.All {
			out, err = runGit(r.Context(), repoRoot, "add", "-A")
		} else {
			rel, _, pathErr := resolveRepoFile(repoRoot, in.Path)
			if pathErr != nil {
				writeErr(w, 403, pathErr)
				return
			}
			out, err = runGit(r.Context(), repoRoot, "add", "--", rel)
		}
		if err != nil {
			writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
			return
		}
		staged, unstaged := readGitWorkingChanges(r.Context(), repoRoot)
		writeJSON(w, 200, map[string]any{
			"ok":             true,
			"staged_changes": staged,
			"changes":        unstaged,
		})
	})

	r.Post("/workspace-tools/git/unstage", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
			Path        string `json:"path"`
			All         bool   `json:"all"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeErr(w, 400, err)
			return
		}
		repoRoot, _ := d.findGitRepoRoot(r.Context(), in.WorkspaceID)
		if repoRoot == "" {
			writeErr(w, 400, fmt.Errorf("not a git repository"))
			return
		}
		var out string
		var err error
		if in.All {
			out, err = runGit(r.Context(), repoRoot, "reset", "HEAD")
			if err != nil {
				out, err = runGit(r.Context(), repoRoot, "rm", "-r", "--cached", ".")
			}
		} else {
			rel, _, pathErr := resolveRepoFile(repoRoot, in.Path)
			if pathErr != nil {
				writeErr(w, 403, pathErr)
				return
			}
			out, err = runGit(r.Context(), repoRoot, "reset", "HEAD", "--", rel)
			if err != nil {
				out, err = runGit(r.Context(), repoRoot, "rm", "--cached", "--", rel)
			}
		}
		if err != nil {
			writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
			return
		}
		staged, unstaged := readGitWorkingChanges(r.Context(), repoRoot)
		writeJSON(w, 200, map[string]any{
			"ok":             true,
			"staged_changes": staged,
			"changes":        unstaged,
		})
	})

	r.Post("/workspace-tools/git/discard", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
			Path        string `json:"path"`
			All         bool   `json:"all"`
			Untracked   bool   `json:"untracked"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeErr(w, 400, err)
			return
		}
		repoRoot, _ := d.findGitRepoRoot(r.Context(), in.WorkspaceID)
		if repoRoot == "" {
			writeErr(w, 400, fmt.Errorf("not a git repository"))
			return
		}
		if in.All {
			_, cur := readGitWorkingChanges(r.Context(), repoRoot)
			hasTracked, hasUntracked := false, false
			for _, c := range cur {
				if c.Status == "??" {
					hasUntracked = true
				} else {
					hasTracked = true
				}
			}
			if hasTracked {
				if out1, err1 := runGit(r.Context(), repoRoot, "checkout", "--", "."); err1 != nil {
					writeErr(w, 400, fmt.Errorf("%v: %s", err1, out1))
					return
				}
			}
			if hasUntracked {
				if out2, err2 := runGit(r.Context(), repoRoot, "clean", "-fd"); err2 != nil {
					writeErr(w, 400, fmt.Errorf("%v: %s", err2, out2))
					return
				}
			}
			staged, unstaged := readGitWorkingChanges(r.Context(), repoRoot)
			writeJSON(w, 200, map[string]any{
				"ok":             true,
				"staged_changes": staged,
				"changes":        unstaged,
			})
			return
		}
		rel, full, pathErr := resolveRepoFile(repoRoot, in.Path)
		if pathErr != nil {
			writeErr(w, 403, pathErr)
			return
		}
		if in.Untracked {
			if err := os.RemoveAll(full); err != nil {
				writeErr(w, 500, err)
				return
			}
			staged, unstaged := readGitWorkingChanges(r.Context(), repoRoot)
			writeJSON(w, 200, map[string]any{
				"ok":             true,
				"staged_changes": staged,
				"changes":        unstaged,
			})
			return
		}
		out, err := runGit(r.Context(), repoRoot, "checkout", "--", rel)
		if err != nil {
			out, err = runGit(r.Context(), repoRoot, "restore", "--worktree", "--", rel)
		}
		if err != nil {
			writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
			return
		}
		staged, unstaged := readGitWorkingChanges(r.Context(), repoRoot)
		writeJSON(w, 200, map[string]any{
			"ok":             true,
			"staged_changes": staged,
			"changes":        unstaged,
		})
	})

	r.Post("/workspace-tools/git/commit", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
			Message     string `json:"message"`
			StageAll    bool   `json:"stage_all"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeErr(w, 400, err)
			return
		}
		msg := strings.TrimSpace(in.Message)
		if msg == "" {
			writeErr(w, 400, fmt.Errorf("commit message required"))
			return
		}
		repoRoot, _ := d.findGitRepoRoot(r.Context(), in.WorkspaceID)
		if repoRoot == "" {
			writeErr(w, 400, fmt.Errorf("not a git repository"))
			return
		}
		if in.StageAll {
			if out, err := runGit(r.Context(), repoRoot, "add", "-A"); err != nil {
				writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
				return
			}
		} else {
			stagedCheck, _ := runGit(r.Context(), repoRoot, "diff", "--cached", "--name-only")
			if strings.TrimSpace(stagedCheck) == "" {
				if out, err := runGit(r.Context(), repoRoot, "add", "-A"); err != nil {
					writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
					return
				}
			}
		}
		out, err := runGit(r.Context(), repoRoot, "commit", "-m", msg)
		if err != nil {
			writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true, "output": out})
	})

	r.Post("/workspace-tools/git/pull", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
		}
		_ = json.NewDecoder(r.Body).Decode(&in)
		repoRoot, _ := d.findGitRepoRoot(r.Context(), in.WorkspaceID)
		if repoRoot == "" {
			writeErr(w, 400, fmt.Errorf("not a git repository"))
			return
		}
		out, err := runGitTimeout(r.Context(), repoRoot, 90*time.Second, "pull")
		if err != nil {
			writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true, "output": out})
	})

	r.Post("/workspace-tools/git/push", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
		}
		_ = json.NewDecoder(r.Body).Decode(&in)
		repoRoot, _ := d.findGitRepoRoot(r.Context(), in.WorkspaceID)
		if repoRoot == "" {
			writeErr(w, 400, fmt.Errorf("not a git repository"))
			return
		}
		var out string
		var err error
		if up, upErr := runGit(r.Context(), repoRoot, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"); upErr == nil && strings.TrimSpace(up) != "" {
			out, err = runGitTimeout(r.Context(), repoRoot, 90*time.Second, "push")
		} else {
			remotes, _ := runGit(r.Context(), repoRoot, "remote")
			remoteList := strings.Fields(remotes)
			if len(remoteList) == 0 {
				writeErr(w, 400, fmt.Errorf("未配置 Git 远程仓库（请先 git remote add origin <url>）"))
				return
			}
			branchOut, _ := runGit(r.Context(), repoRoot, "rev-parse", "--abbrev-ref", "HEAD")
			br := strings.TrimSpace(branchOut)
			if br == "" || br == "HEAD" {
				br = "main"
			}
			out, err = runGitTimeout(r.Context(), repoRoot, 90*time.Second, "push", "-u", remoteList[0], br)
		}
		if err != nil {
			writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true, "output": out})
	})

	r.Post("/workspace-tools/git/checkout", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			WorkspaceID string `json:"workspace_id"`
			Branch      string `json:"branch"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil || strings.TrimSpace(in.Branch) == "" {
			writeErr(w, 400, fmt.Errorf("branch required"))
			return
		}
		repoRoot, _ := d.findGitRepoRoot(r.Context(), in.WorkspaceID)
		if repoRoot == "" {
			writeErr(w, 400, fmt.Errorf("not a git repository"))
			return
		}
		out, err := runGit(r.Context(), repoRoot, "checkout", strings.TrimSpace(in.Branch))
		if err != nil {
			writeErr(w, 400, fmt.Errorf("%v: %s", err, out))
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true, "output": out})
	})
}

func readGitWorkingChanges(ctx context.Context, repoRoot string) ([]gitFileChange, []gitFileChange) {
	stOut, _ := runGit(ctx, repoRoot, "-c", "core.quotepath=false", "status", "--porcelain=v1", "-uall")
	return parseGitPorcelainStatus(stOut)
}

func parseGitPorcelainStatus(stOut string) ([]gitFileChange, []gitFileChange) {
	stagedChanges := make([]gitFileChange, 0)
	changes := make([]gitFileChange, 0)
	for _, ln := range strings.Split(stOut, "\n") {
		if len(ln) < 4 {
			continue
		}
		xy := ln[:2]
		filePath := strings.TrimSpace(ln[3:])
		if idx := strings.Index(filePath, " -> "); idx >= 0 {
			filePath = strings.TrimSpace(filePath[idx+4:])
		}
		filePath = strings.Trim(filePath, `"`)
		slashed := filepath.ToSlash(filePath)
		if xy == "??" {
			changes = append(changes, gitFileChange{
				Path:   slashed,
				Status: "??",
				Staged: false,
			})
			continue
		}
		if xy[0] != ' ' && xy[0] != '?' {
			stagedChanges = append(stagedChanges, gitFileChange{
				Path:   slashed,
				Status: string(xy[0]),
				Staged: true,
			})
		}
		if xy[1] != ' ' && xy[1] != '?' {
			changes = append(changes, gitFileChange{
				Path:   slashed,
				Status: string(xy[1]),
				Staged: false,
			})
		}
	}
	return stagedChanges, changes
}

func runGit(ctx context.Context, dir string, args ...string) (string, error) {
	return runGitTimeout(ctx, dir, 25*time.Second, args...)
}

func runGitTimeout(ctx context.Context, dir string, timeout time.Duration, args ...string) (string, error) {
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(runCtx, "git", args...)
	hideConsoleWindow(cmd)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func truncateOutput(s string, maxChars int) string {
	r := []rune(s)
	if len(r) <= maxChars {
		return s
	}
	return string(r[:maxChars]) + "\n...[输出过长已截断]"
}
