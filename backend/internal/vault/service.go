package vault

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/google/uuid"

	"kairo/backend/internal/store"
	"kairo/backend/internal/textsearch"
)

// OnArchivedHook is notified whenever a file is indexed or newly archived.
type OnArchivedHook func(ctx context.Context, doc *store.Document)

// Service manages library/, memory/, and inbox/ indexing, fsnotify watching, and search.
type Service struct {
	workspaceDir string
	store        *store.Store
	watcher      *fsnotify.Watcher
	stopCh       chan struct{}
	wg           sync.WaitGroup

	mu         sync.RWMutex
	onArchived []OnArchivedHook
}

func NewService(workspaceDir string, st *store.Store) *Service {
	return &Service{
		workspaceDir: workspaceDir,
		store:        st,
		stopCh:       make(chan struct{}),
	}
}

func (s *Service) RegisterOnArchived(fn OnArchivedHook) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.onArchived = append(s.onArchived, fn)
}

func (s *Service) notifyArchived(ctx context.Context, doc *store.Document) {
	s.mu.RLock()
	hooks := append([]OnArchivedHook(nil), s.onArchived...)
	s.mu.RUnlock()
	for _, fn := range hooks {
		fn(ctx, doc)
	}
}

func (s *Service) Start(ctx context.Context) error {
	for _, sub := range []string{"inbox", "library", "memory"} {
		if err := os.MkdirAll(filepath.Join(s.workspaceDir, sub), 0o755); err != nil {
			return err
		}
	}

	if err := s.SyncAll(ctx); err != nil {
		return err
	}

	w, err := fsnotify.NewWatcher()
	if err != nil {
		return err
	}
	s.watcher = w

	for _, sub := range []string{"inbox", "library", "memory"} {
		root := filepath.Join(s.workspaceDir, sub)
		_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err == nil && d.IsDir() {
				_ = w.Add(p)
			}
			return nil
		})
	}

	s.wg.Add(1)
	go s.watchLoop()
	return nil
}

func (s *Service) Stop() {
	close(s.stopCh)
	if s.watcher != nil {
		_ = s.watcher.Close()
	}
	s.wg.Wait()
}

func (s *Service) watchLoop() {
	defer s.wg.Done()
	for {
		select {
		case <-s.stopCh:
			return
		case ev, ok := <-s.watcher.Events:
			if !ok {
				return
			}
			name := filepath.Base(ev.Name)
			if strings.HasPrefix(name, ".") || strings.HasPrefix(name, "~$") {
				continue
			}
			if ev.Op&(fsnotify.Create|fsnotify.Write|fsnotify.Rename) != 0 {
				if info, err := os.Stat(ev.Name); err == nil {
					if info.IsDir() {
						_ = s.watcher.Add(ev.Name)
						continue
					}
					ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
					_, _ = s.IndexFile(ctx, ev.Name, false)
					cancel()
				}
			} else if ev.Op&fsnotify.Remove != 0 {
				if rel, err := filepath.Rel(s.workspaceDir, ev.Name); err == nil {
					rel = filepath.ToSlash(rel)
					ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
					_ = s.store.DeleteDocumentByPath(ctx, rel)
					cancel()
				}
			}
		case _, ok := <-s.watcher.Errors:
			if !ok {
				return
			}
		}
	}
}

// SyncAll scans inbox/, library/, and memory/ and reconciles PostgreSQL state.
func (s *Service) SyncAll(ctx context.Context) error {
	for _, sub := range []string{"library", "memory", "inbox"} {
		root := filepath.Join(s.workspaceDir, sub)
		err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if d.IsDir() {
				if strings.HasPrefix(d.Name(), ".") && p != root {
					return filepath.SkipDir
				}
				return nil
			}
			if strings.HasPrefix(d.Name(), ".") || strings.HasPrefix(d.Name(), "~$") {
				return nil
			}
			_, _ = s.IndexFile(ctx, p, false)
			return nil
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// IndexFile parses a file under workspaceDir and upserts it into PostgreSQL.
func (s *Service) IndexFile(ctx context.Context, absPath string, emitHook bool) (*store.Document, error) {
	rel, err := filepath.Rel(s.workspaceDir, absPath)
	if err != nil {
		return nil, err
	}
	rel = filepath.ToSlash(rel)
	parts := strings.SplitN(rel, "/", 2)
	if len(parts) < 2 {
		return nil, fmt.Errorf("file must live inside inbox/, library/, or memory/: %s", rel)
	}
	kind := parts[0]
	if kind != "library" && kind != "memory" && kind != "inbox" {
		return nil, fmt.Errorf("unsupported vault root %q", kind)
	}

	info, err := os.Stat(absPath)
	if err != nil {
		return nil, err
	}
	sum, err := fileSHA256(absPath)
	if err != nil {
		return nil, err
	}

	existing, err := s.store.GetDocumentByPath(ctx, rel)
	if err != nil {
		return nil, err
	}
	if existing != nil && existing.SHA256 == sum && existing.IndexVersion >= store.CurrentIndexVersion {
		return existing, nil
	}

	text, mimeType, err := ExtractText(absPath)
	if err != nil {
		return nil, err
	}

	title := strings.TrimSuffix(filepath.Base(absPath), filepath.Ext(absPath))
	doc := &store.Document{
		Kind:        kind,
		RelPath:     rel,
		Title:       title,
		MimeType:    mimeType,
		SizeBytes:   info.Size(),
		SHA256:      sum,
		Frontmatter: []byte("{}"),
		Excerpt:     buildExcerpt(text, 220),
		MTime:       info.ModTime().UTC(),
	}
	if existing != nil {
		doc.ID = existing.ID
	} else {
		doc.ID = uuid.New()
	}

	var wikiLinks []string
	bodyForChunks := text
	if strings.EqualFold(filepath.Ext(absPath), ".md") {
		parsed := ParseMarkdown(text)
		doc.Frontmatter = parsed.FrontmatterJSON
		doc.Tags = parsed.Tags
		if parsed.Excerpt != "" {
			doc.Excerpt = parsed.Excerpt
		}
		wikiLinks = parsed.WikiLinks
		bodyForChunks = parsed.Body
	}

	// 只有知识库（memory/，包含笔记与解析导入的文件）进入 RAG 分块索引；
	// library/ 作为「解析记录」只保留文档元数据与解析文本，不生成检索分块。
	var chunks []store.ChunkRecord
	if kind != "library" {
		// 结构感知分块：按标题/段落/表格/代码块切分，每个分块额外生成中文二元检索词。
		textChunks := ChunkDocument(bodyForChunks, 800, 120)
		chunks = make([]store.ChunkRecord, 0, len(textChunks))
		for _, tc := range textChunks {
			// 检索词同时包含“标题 + 章节路径 + 分块正文”，使标题命中与章节检索都能生效；
			// 排序阶段再由 Go 侧区分标题覆盖度与正文覆盖度，避免标题命中淹没正文差异。
			tokens := textsearch.TokensText(doc.Title + " " + tc.Heading + " " + tc.Content)
			chunks = append(chunks, store.ChunkRecord{
				Content: tc.Content,
				Heading: tc.Heading,
				Tokens:  tokens,
			})
		}
	}
	if err := s.store.UpsertDocument(ctx, doc, chunks, wikiLinks); err != nil {
		return nil, err
	}

	if emitHook || existing == nil {
		s.notifyArchived(ctx, doc)
	}
	return doc, nil
}

// ArchiveUpload saves an uploaded stream into library/ (or memory/ or inbox/, including subdirectories) and indexes it immediately.
func (s *Service) ArchiveUpload(ctx context.Context, targetFolder, filename string, r io.Reader) (*store.Document, error) {
	normDir, err := NormalizeVaultDir(targetFolder)
	if err != nil {
		normDir = "library"
	}
	cleanName := filepath.Base(strings.TrimSpace(filename))
	if cleanName == "" || cleanName == "." || cleanName == ".." {
		return nil, fmt.Errorf("invalid filename")
	}
	destDir, err := s.EnsureDir(normDir)
	if err != nil {
		return nil, err
	}
	destPath := filepath.Join(destDir, cleanName)
	data, err := io.ReadAll(r)
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(destPath, data, 0o644); err != nil {
		return nil, err
	}
	return s.IndexFile(ctx, destPath, true)
}

// NormalizeVaultDir validates and normalizes a relative vault directory under library/, memory/, or inbox/.
func NormalizeVaultDir(relDir string) (string, error) {
	s := strings.TrimSpace(strings.ReplaceAll(relDir, "\\", "/"))
	s = strings.Trim(s, "/")
	if s == "" {
		return "library", nil
	}
	clean := filepath.ToSlash(filepath.Clean(s))
	if clean == "." || strings.Contains(clean, "..") {
		return "", fmt.Errorf("invalid vault dir: %s", relDir)
	}
	root := strings.SplitN(clean, "/", 2)[0]
	if root != "library" && root != "memory" && root != "inbox" {
		return "", fmt.Errorf("vault dir must be inside library/, memory/, or inbox/: %s", relDir)
	}
	return clean, nil
}

// EnsureDir creates a vault subdirectory under workspaceDir and registers it with fsnotify watcher.
func (s *Service) EnsureDir(relDir string) (string, error) {
	norm, err := NormalizeVaultDir(relDir)
	if err != nil {
		return "", err
	}
	abs := filepath.Join(s.workspaceDir, filepath.FromSlash(norm))
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return "", err
	}
	if s.watcher != nil {
		_ = s.watcher.Add(abs)
	}
	return abs, nil
}

// ListDirs lists all directories under library/ and memory/ (always including both roots).
func (s *Service) ListDirs() ([]string, error) {
	seen := map[string]bool{
		"library": true,
		"memory":  true,
	}
	for _, rootName := range []string{"library", "memory"} {
		root := filepath.Join(s.workspaceDir, rootName)
		_ = os.MkdirAll(root, 0o755)
		_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || !d.IsDir() {
				return nil
			}
			if strings.HasPrefix(d.Name(), ".") && p != root {
				return filepath.SkipDir
			}
			rel, rErr := filepath.Rel(s.workspaceDir, p)
			if rErr == nil {
				seen[filepath.ToSlash(rel)] = true
			}
			return nil
		})
	}
	out := make([]string, 0, len(seen))
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	return out, nil
}

// ReadMemoryNote reads a markdown note under workspace/memory/.
func (s *Service) ReadMemoryNote(ctx context.Context, relOrTitle string) (string, *store.Document, error) {
	rel := normalizeMemoryRel(relOrTitle)
	abs, err := s.safeMemoryPath(rel)
	if err != nil {
		return "", nil, err
	}
	b, err := os.ReadFile(abs)
	if err != nil {
		return "", nil, err
	}
	doc, err := s.IndexFile(ctx, abs, false)
	return string(b), doc, err
}

// SaveMemoryNote writes a markdown note under workspace/memory/ and re-indexes backlinks.
func (s *Service) SaveMemoryNote(ctx context.Context, relOrTitle, content string) (*store.Document, error) {
	rel := normalizeMemoryRel(relOrTitle)
	abs, err := s.safeMemoryPath(rel)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		return nil, err
	}
	if err := os.WriteFile(abs, []byte(content), 0o644); err != nil {
		return nil, err
	}
	return s.IndexFile(ctx, abs, true)
}

// DeleteVaultFile deletes a file under workspace/memory/ or workspace/library/ and removes its DB record.
func (s *Service) DeleteVaultFile(ctx context.Context, relPath string) error {
	clean := filepath.ToSlash(filepath.Clean(strings.TrimPrefix(relPath, "/")))
	if !strings.HasPrefix(clean, "memory/") && !strings.HasPrefix(clean, "library/") && !strings.HasPrefix(clean, "inbox/") {
		return fmt.Errorf("forbidden path: %s", relPath)
	}
	abs := filepath.Join(s.workspaceDir, filepath.FromSlash(clean))
	_ = os.Remove(abs)
	return s.store.DeleteDocumentByPath(ctx, clean)
}

// ReadDocumentText returns extracted plain text for a document ID.
func (s *Service) ReadDocumentText(ctx context.Context, id uuid.UUID) (*store.Document, string, error) {
	doc, err := s.store.GetDocumentByID(ctx, id)
	if err != nil || doc == nil {
		return doc, "", err
	}
	abs := filepath.Join(s.workspaceDir, filepath.FromSlash(doc.RelPath))
	txt, _, err := ExtractText(abs)
	return doc, txt, err
}

func normalizeMemoryRel(relOrTitle string) string {
	s := strings.TrimSpace(strings.ReplaceAll(relOrTitle, "\\", "/"))
	s = strings.TrimPrefix(s, "/")
	s = strings.TrimPrefix(s, "memory/")
	if !strings.HasSuffix(strings.ToLower(s), ".md") {
		s += ".md"
	}
	return "memory/" + s
}

func (s *Service) safeMemoryPath(rel string) (string, error) {
	clean := filepath.ToSlash(filepath.Clean(rel))
	if !strings.HasPrefix(clean, "memory/") || strings.Contains(clean, "..") {
		return "", fmt.Errorf("invalid memory path: %s", rel)
	}
	return filepath.Join(s.workspaceDir, filepath.FromSlash(clean)), nil
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
