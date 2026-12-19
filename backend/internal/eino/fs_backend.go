package eino

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/cloudwego/eino/adk/filesystem"
)

// WorkspaceFS implements Eino adk/filesystem.Backend strictly sandboxed inside workspaceDir
// plus optional user-configured readRoots and outputRoot.
type readSig struct {
	size    int64
	modUnix int64
}

type WorkspaceFS struct {
	root       string
	readRoots  []string
	outputRoot string
	// writeReadRoots allows writes inside user-mounted read roots ("完全权限" mode only).
	writeReadRoots bool
	// onOutputFile 在 Agent 通过 write_file/edit_file 成功写入产出目录时回调，用于登记产物卡片。
	onOutputFile func(absPath string)

	readMu    sync.Mutex
	readCache map[string]readSig
}

// CheckReadDedup tracks large read spans per turn so unchanged slices aren't re-injected verbatim.
func (w *WorkspaceFS) CheckReadDedup(absPath string, startLine, limit, contentLen int) bool {
	if contentLen < 1536 {
		return false
	}
	info, err := os.Stat(absPath)
	if err != nil || info.IsDir() {
		return false
	}
	sig := readSig{size: info.Size(), modUnix: info.ModTime().UnixNano()}
	key := fmt.Sprintf("%s|%d|%d", filepath.Clean(absPath), startLine, limit)
	w.readMu.Lock()
	defer w.readMu.Unlock()
	if w.readCache == nil {
		w.readCache = map[string]readSig{}
	}
	if prev, ok := w.readCache[key]; ok && prev == sig {
		return true
	}
	w.readCache[key] = sig
	return false
}

func (w *WorkspaceFS) invalidateReadPath(absPath string) {
	prefix := filepath.Clean(absPath) + "|"
	w.readMu.Lock()
	for k := range w.readCache {
		if strings.HasPrefix(k, prefix) {
			delete(w.readCache, k)
		}
	}
	w.readMu.Unlock()
}

// SetOutputFileHook 设置产出目录写入回调。只有写入 outputRoot 内部的文件才会触发。
func (w *WorkspaceFS) SetOutputFileHook(fn func(absPath string)) {
	w.onOutputFile = fn
}

// notifyOutputFile 判断文件是否落在产出目录内，是则通知外部登记为产物。
func (w *WorkspaceFS) notifyOutputFile(absPath string) {
	if w.onOutputFile == nil {
		return
	}
	out := w.outputRoot
	if strings.TrimSpace(out) == "" {
		out = filepath.Join(w.root, "outputs")
	}
	if isWithin(out, absPath) {
		w.onOutputFile(absPath)
	}
}

// AllowReadRootWrites enables writes into mounted read directories (full permission).
func (w *WorkspaceFS) AllowReadRootWrites() { w.writeReadRoots = true }

// ResolveReadPath exposes the sandboxed read resolution for Kairo tools.
func (w *WorkspaceFS) ResolveReadPath(p string) (string, error) { return w.resolveRead(p) }

func NewWorkspaceFS(workspaceDir string) *WorkspaceFS {
	return NewScopedWorkspaceFS(workspaceDir, nil, "")
}

func NewScopedWorkspaceFS(workspaceDir string, readDirs []string, outputDir string) *WorkspaceFS {
	absRoot, err := filepath.Abs(workspaceDir)
	if err != nil {
		absRoot = filepath.Clean(workspaceDir)
	}
	var reads []string
	for _, d := range readDirs {
		d = strings.TrimSpace(d)
		if d == "" {
			continue
		}
		if a, err := filepath.Abs(d); err == nil {
			reads = append(reads, a)
		}
	}
	var outAbs string
	if strings.TrimSpace(outputDir) != "" {
		if a, err := filepath.Abs(outputDir); err == nil {
			outAbs = a
		}
	}
	return &WorkspaceFS{
		root:       absRoot,
		readRoots:  reads,
		outputRoot: outAbs,
	}
}

func isWithin(base, target string) bool {
	if base == "" {
		return false
	}
	rel, err := filepath.Rel(base, target)
	if err != nil {
		return false
	}
	return rel == "." || (!strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel))
}

func (w *WorkspaceFS) resolveRead(rel string) (string, error) {
	clean := strings.TrimSpace(strings.ReplaceAll(rel, "\\", "/"))
	if clean == "" || clean == "." {
		return w.root, nil
	}
	if filepath.IsAbs(rel) {
		abs := filepath.Clean(rel)
		if isWithin(w.root, abs) || isWithin(w.outputRoot, abs) {
			return abs, nil
		}
		for _, r := range w.readRoots {
			if isWithin(r, abs) {
				return abs, nil
			}
		}
		return "", fmt.Errorf("path outside workspace read roots: %s", rel)
	}
	joined := filepath.Clean(filepath.Join(w.root, filepath.FromSlash(strings.TrimPrefix(clean, "/"))))
	if !isWithin(w.root, joined) {
		return "", fmt.Errorf("path escapes workspace: %s", rel)
	}
	return joined, nil
}

func (w *WorkspaceFS) resolveWrite(rel string) (string, error) {
	clean := strings.TrimSpace(strings.ReplaceAll(rel, "\\", "/"))
	if clean == "" || clean == "." {
		return "", fmt.Errorf("file path required")
	}
	if filepath.IsAbs(rel) {
		abs := filepath.Clean(rel)
		if isWithin(w.root, abs) || isWithin(w.outputRoot, abs) {
			return abs, nil
		}
		if w.writeReadRoots {
			for _, r := range w.readRoots {
				if isWithin(r, abs) {
					return abs, nil
				}
			}
		}
		return "", fmt.Errorf("write path outside workspace/output root: %s", rel)
	}
	joined := filepath.Clean(filepath.Join(w.root, filepath.FromSlash(strings.TrimPrefix(clean, "/"))))
	if !isWithin(w.root, joined) {
		return "", fmt.Errorf("write path escapes workspace: %s", rel)
	}
	return joined, nil
}

func (w *WorkspaceFS) LsInfo(_ context.Context, req *filesystem.LsInfoRequest) ([]filesystem.FileInfo, error) {
	dir, err := w.resolveRead(req.Path)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := make([]filesystem.FileInfo, 0, len(entries))
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, filesystem.FileInfo{
			Path:       e.Name(),
			IsDir:      e.IsDir(),
			Size:       info.Size(),
			ModifiedAt: info.ModTime().UTC().Format(time.RFC3339),
		})
	}
	return out, nil
}

func (w *WorkspaceFS) Read(_ context.Context, req *filesystem.ReadRequest) (*filesystem.FileContent, error) {
	p, err := w.resolveRead(req.FilePath)
	if err != nil {
		return nil, err
	}
	if info, stErr := os.Stat(p); stErr == nil && info.IsDir() {
		return nil, fmt.Errorf("path %q is a directory, use ls or glob instead", req.FilePath)
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.ReplaceAll(string(b), "\r\n", "\n"), "\n")
	start := 0
	if req.Offset > 1 {
		start = req.Offset - 1
	}
	if start > len(lines) {
		start = len(lines)
	}
	end := len(lines)
	if req.Limit > 0 && start+req.Limit < end {
		end = start + req.Limit
	}
	content := strings.Join(lines[start:end], "\n")
	if w.CheckReadDedup(p, req.Offset, req.Limit, len(content)) {
		return &filesystem.FileContent{
			Content: fmt.Sprintf("[去重引用] 本轮已读取过 %s 的相同片段（行偏移 %d，文件未修改），请直接参考前文读取内容。", req.FilePath, req.Offset),
		}, nil
	}
	return &filesystem.FileContent{
		Content: content,
	}, nil
}

func (w *WorkspaceFS) GrepRaw(_ context.Context, req *filesystem.GrepRequest) ([]filesystem.GrepMatch, error) {
	base, err := w.resolveRead(req.Path)
	if err != nil {
		return nil, err
	}
	pat := req.Pattern
	if req.CaseInsensitive {
		pat = "(?i)" + pat
	}
	re, err := regexp.Compile(pat)
	if err != nil {
		return nil, err
	}
	var matches []filesystem.GrepMatch
	_ = filepath.WalkDir(base, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), ".") {
			if err == nil && d.IsDir() && strings.HasPrefix(d.Name(), ".") && p != base {
				return filepath.SkipDir
			}
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(base, p)
		rel = filepath.ToSlash(rel)
		for i, line := range strings.Split(string(b), "\n") {
			if re.MatchString(line) {
				matches = append(matches, filesystem.GrepMatch{
					Content: strings.TrimSpace(line),
					Path:    rel,
					Line:    i + 1,
				})
				if len(matches) >= 80 {
					return filepath.SkipAll
				}
			}
		}
		return nil
	})
	return matches, nil
}

// GlobInfo returns matches relative to req.Path (required by Eino skill.NewBackendFromFilesystem).
func (w *WorkspaceFS) GlobInfo(_ context.Context, req *filesystem.GlobInfoRequest) ([]filesystem.FileInfo, error) {
	base, err := w.resolveRead(req.Path)
	if err != nil {
		return nil, err
	}
	var out []filesystem.FileInfo
	_ = filepath.WalkDir(base, func(p string, d fs.DirEntry, err error) error {
		if err != nil || p == base {
			return nil
		}
		if d.IsDir() && strings.HasPrefix(d.Name(), ".") {
			return filepath.SkipDir
		}
		rel, _ := filepath.Rel(base, p)
		rel = filepath.ToSlash(rel)

		matched := false
		if req.Pattern == "" || req.Pattern == "*" || req.Pattern == "**/*" {
			matched = true
		} else {
			if m, _ := filepath.Match(req.Pattern, rel); m {
				matched = true
			} else if !strings.Contains(req.Pattern, "/") {
				if m2, _ := filepath.Match(req.Pattern, filepath.Base(p)); m2 {
					matched = true
				}
			}
		}
		if matched {
			info, _ := d.Info()
			var sz int64
			var mt string
			if info != nil {
				sz = info.Size()
				mt = info.ModTime().UTC().Format(time.RFC3339)
			}
			out = append(out, filesystem.FileInfo{
				Path:       rel,
				IsDir:      d.IsDir(),
				Size:       sz,
				ModifiedAt: mt,
			})
		}
		return nil
	})
	return out, nil
}

func (w *WorkspaceFS) Write(_ context.Context, req *filesystem.WriteRequest) error {
	p, err := w.resolveWrite(req.FilePath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(p, []byte(req.Content), 0o644); err != nil {
		return err
	}
	w.invalidateReadPath(p)
	w.notifyOutputFile(p)
	return nil
}

func (w *WorkspaceFS) Edit(_ context.Context, req *filesystem.EditRequest) error {
	p, err := w.resolveWrite(req.FilePath)
	if err != nil {
		return err
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return err
	}
	content := string(b)
	if req.OldString == "" || !strings.Contains(content, req.OldString) {
		return fmt.Errorf("old_string not found in %s", req.FilePath)
	}
	var updated string
	if req.ReplaceAll {
		updated = strings.ReplaceAll(content, req.OldString, req.NewString)
	} else {
		updated = strings.Replace(content, req.OldString, req.NewString, 1)
	}
	if err := os.WriteFile(p, []byte(updated), 0o644); err != nil {
		return err
	}
	w.invalidateReadPath(p)
	w.notifyOutputFile(p)
	return nil
}

// Execute implements filesystem.Shell so the Agent can run Python/shell scripts bundled with Skills.
func (w *WorkspaceFS) Execute(ctx context.Context, input *filesystem.ExecuteRequest) (*filesystem.ExecuteResponse, error) {
	if input == nil || strings.TrimSpace(input.Command) == "" {
		return nil, fmt.Errorf("command required")
	}
	runCtx := ctx
	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		var cancel context.CancelFunc
		runCtx, cancel = context.WithTimeout(ctx, 120*time.Second)
		defer cancel()
	}

	cmd := einoShellCommand(runCtx, input.Command)
	hideEinoCmd(cmd)
	cmd.Dir = w.root

	var combined bytes.Buffer
	cmd.Stdout = &combined
	cmd.Stderr = &combined

	err := cmd.Run()
	rawOut := strings.ToValidUTF8(decodeEinoShellBytes(combined.Bytes()), "")
	outStr, truncated := truncateHeadTailUTF8(rawOut, MaxToolOutputBytes)

	code := 0
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			code = exitErr.ExitCode()
		} else {
			code = -1
			if outStr == "" {
				outStr = err.Error()
			} else {
				outStr += "\n" + err.Error()
			}
		}
	}

	return &filesystem.ExecuteResponse{
		Output:    outStr,
		ExitCode:  &code,
		Truncated: truncated,
	}, nil
}
