package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"

	"kairo/backend/internal/automation"
	"kairo/backend/internal/calendar"
	"kairo/backend/internal/collector"
	"kairo/backend/internal/config"
	"kairo/backend/internal/eino"
	"kairo/backend/internal/harness"
	"kairo/backend/internal/store"
	"kairo/backend/internal/study"
	"kairo/backend/internal/vault"
	"kairo/backend/internal/websearch"
)

type SSEEvent interface {
	GetEvent() string
}

type Deps struct {
	Config     config.Config
	Store      *store.Store
	Vault      *vault.Service
	Calendar   *calendar.Scheduler
	Collector  *collector.Service
	Automation *automation.Service
	Workflow   *eino.WorkflowEngine
	Harness    *harness.Manager
	Agent      *eino.AgentService
	Study      *study.Service
	Subscribe  func() (<-chan SSEEventItem, func())
	Broadcast  func(eventType string, payload any)
}

func NewRouter(d Deps) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(corsMiddleware)

	r.Route("/api/v1", func(r chi.Router) {
		r.Get("/health", func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, 200, map[string]any{"status": "ok", "app": "Kairo", "time": time.Now()})
		})

		r.Get("/events", func(w http.ResponseWriter, r *http.Request) {
			handleSSE(w, r, d.Subscribe)
		})

		// Settings
		r.Get("/settings", func(w http.ResponseWriter, r *http.Request) {
			st, err := d.Store.GetSettings(r.Context(), d.Config)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, st)
		})
		r.Put("/settings", func(w http.ResponseWriter, r *http.Request) {
			var in store.AppSettings
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			in.WorkspaceDir = d.Config.WorkspaceDir
			if err := d.Store.SaveSettings(r.Context(), in); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, in)
		})

		// Test free web search engines (dsh-free-search adapters)
		r.Post("/search/test", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Query      string `json:"query"`
				Engine     string `json:"engine"`
				SearxngURL string `json:"searxng_url"`
				TavilyKey  string `json:"tavily_key"`
				ExaKey     string `json:"exa_key"`
				YouKey     string `json:"you_key"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			q := strings.TrimSpace(in.Query)
			if q == "" {
				q = "DeepSeek Harness 最新动态"
			}
			t0 := time.Now()
			res, err := websearch.Search(r.Context(), websearch.SearchConfig{
				Enabled:    true,
				Engine:     in.Engine,
				SearxngURL: in.SearxngURL,
				TavilyKey:  in.TavilyKey,
				ExaKey:     in.ExaKey,
				YouKey:     in.YouKey,
			}, q, 5)
			durMs := time.Since(t0).Milliseconds()
			if err != nil {
				writeJSON(w, 200, map[string]any{
					"ok":          false,
					"error":       err.Error(),
					"attempted":   res.Attempted,
					"duration_ms": durMs,
				})
				return
			}
			writeJSON(w, 200, map[string]any{
				"ok":            true,
				"query":         res.Query,
				"engine_used":   res.EngineUsed,
				"intent":        res.Intent,
				"results":       res.Results,
				"attempted":     res.Attempted,
				"fallback_note": res.FallbackNote,
				"duration_ms":   durMs,
			})
		})

		// 系统提示词预览：返回内置核心提示词、自定义提示词及 token 预估，供设置页查看/编辑。
		r.Get("/system-prompt", func(w http.ResponseWriter, r *http.Request) {
			st, err := d.Store.GetSettings(r.Context(), d.Config)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			core := eino.RenderBaseInstruction("standard")
			custom := st.SystemPrompt
			coreTokens := eino.EstimateTokens(core)
			customTokens := eino.EstimateTokens(custom)
			writeJSON(w, 200, map[string]any{
				"core_prompt":   core,
				"custom_prompt": custom,
				"core_tokens":   coreTokens,
				"custom_tokens": customTokens,
				"total_tokens":  coreTokens + customTokens,
			})
		})

		// Multi-Provider LLM & Model Capabilities
		r.Get("/providers", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Store.ListProviders(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, list)
		})
		r.Post("/providers", func(w http.ResponseWriter, r *http.Request) {
			var p store.LLMProvider
			if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
				writeErr(w, 400, err)
				return
			}
			if strings.TrimSpace(p.Name) == "" {
				writeErr(w, 400, fmt.Errorf("provider name required"))
				return
			}
			if err := d.Store.UpsertProvider(r.Context(), &p); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, p)
		})
		r.Delete("/providers/{id}", func(w http.ResponseWriter, r *http.Request) {
			if err := d.Store.DeleteProvider(r.Context(), chi.URLParam(r, "id")); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/providers/fetch-models", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Adapter string `json:"adapter"`
				BaseURL string `json:"base_url"`
				APIKey  string `json:"api_key"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			models, err := eino.FetchProviderModels(r.Context(), in.Adapter, in.BaseURL, in.APIKey)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, map[string]any{"models": models})
		})
		r.Post("/providers/test", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Adapter string `json:"adapter"`
				BaseURL string `json:"base_url"`
				APIKey  string `json:"api_key"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			lat, count, err := eino.TestProviderConnection(r.Context(), in.Adapter, in.BaseURL, in.APIKey)
			if err != nil {
				writeJSON(w, 200, map[string]any{"ok": false, "latency_ms": lat, "error": err.Error()})
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true, "latency_ms": lat, "models_count": count})
		})

		// Vault: Library + Obsidian Memory
		r.Get("/vault/dirs", func(w http.ResponseWriter, r *http.Request) {
			dirs, err := d.Vault.ListDirs()
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, dirs)
		})
		r.Post("/vault/dirs", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Path string `json:"path"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			norm, err := vault.NormalizeVaultDir(in.Path)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if _, err := d.Vault.EnsureDir(norm); err != nil {
				writeErr(w, 500, err)
				return
			}
			dirs, _ := d.Vault.ListDirs()
			writeJSON(w, 200, map[string]any{"path": norm, "dirs": dirs})
		})
		r.Get("/vault/documents", func(w http.ResponseWriter, r *http.Request) {
			kind := r.URL.Query().Get("kind")
			tag := r.URL.Query().Get("tag")
			docs, err := d.Store.ListDocuments(r.Context(), kind, tag)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, docs)
		})
		r.Get("/vault/search", func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query().Get("q")
			kind := r.URL.Query().Get("kind")
			tag := r.URL.Query().Get("tag")
			hits, err := d.Store.SearchDocuments(r.Context(), q, kind, tag, 30)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, hits)
		})
		r.Get("/vault/graph", func(w http.ResponseWriter, r *http.Request) {
			g, err := d.Store.GetMemoryGraph(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, g)
		})
		r.Post("/vault/upload", func(w http.ResponseWriter, r *http.Request) {
			if err := r.ParseMultipartForm(64 << 20); err != nil {
				writeErr(w, 400, err)
				return
			}
			file, header, err := r.FormFile("file")
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			defer file.Close()
			folder := r.FormValue("folder")
			doc, err := d.Vault.ArchiveUpload(r.Context(), folder, header.Filename, file)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			if slotSkill := r.FormValue("skill_id"); slotSkill != "" {
				if slotKey := r.FormValue("slot_key"); slotKey != "" {
					_, _ = d.Collector.AssignDocToSlot(r.Context(), slotSkill, slotKey, doc.ID)
				}
			}
			writeJSON(w, 200, doc)
		})
		r.Get("/vault/document/{id}/text", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			doc, text, err := d.Vault.ReadDocumentText(r.Context(), id)
			if err != nil || doc == nil {
				writeErr(w, 404, fmt.Errorf("document not found"))
				return
			}
			var backlinks []store.Backlink
			if doc.Kind == "memory" {
				backlinks, _ = d.Store.GetBacklinks(r.Context(), doc.Title, doc.ID)
			}
			writeJSON(w, 200, map[string]any{"document": doc, "content": text, "backlinks": backlinks})
		})
		r.Get("/vault/memory", func(w http.ResponseWriter, r *http.Request) {
			path := r.URL.Query().Get("path")
			content, doc, err := d.Vault.ReadMemoryNote(r.Context(), path)
			if err != nil {
				writeErr(w, 404, err)
				return
			}
			backlinks, _ := d.Store.GetBacklinks(r.Context(), doc.Title, doc.ID)
			writeJSON(w, 200, map[string]any{"document": doc, "content": content, "backlinks": backlinks})
		})
		r.Put("/vault/memory", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Path    string `json:"path"`
				Content string `json:"content"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			doc, err := d.Vault.SaveMemoryNote(r.Context(), in.Path, in.Content)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			backlinks, _ := d.Store.GetBacklinks(r.Context(), doc.Title, doc.ID)
			writeJSON(w, 200, map[string]any{"document": doc, "backlinks": backlinks})
		})
		r.Delete("/vault/file", func(w http.ResponseWriter, r *http.Request) {
			rel := r.URL.Query().Get("path")
			if err := d.Vault.DeleteVaultFile(r.Context(), rel); err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		// 结构化长期记忆（自动从对话沉淀 + 手动新增/删除管理）
		r.Get("/memories", func(w http.ResponseWriter, r *http.Request) {
			kind := r.URL.Query().Get("kind")
			q := strings.TrimSpace(r.URL.Query().Get("q"))
			var (
				items []store.MemoryItem
				err   error
			)
			if q != "" {
				items, err = d.Store.SearchMemories(r.Context(), q, 50)
			} else {
				items, err = d.Store.ListMemories(r.Context(), kind, 200)
			}
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			if items == nil {
				items = []store.MemoryItem{}
			}
			writeJSON(w, 200, items)
		})
		r.Post("/memories", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Kind       string   `json:"kind"`
				Title      string   `json:"title"`
				Content    string   `json:"content"`
				Tags       []string `json:"tags"`
				Importance int      `json:"importance"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			if strings.TrimSpace(in.Content) == "" {
				writeErr(w, 400, fmt.Errorf("记忆内容不能为空"))
				return
			}
			item := &store.MemoryItem{
				Kind:       in.Kind,
				Title:      in.Title,
				Content:    in.Content,
				Tags:       in.Tags,
				Source:     "manual",
				Importance: in.Importance,
				Status:     "active",
			}
			if err := d.Store.CreateMemoryItem(r.Context(), item); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, item)
		})
		r.Delete("/memories/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Store.DeleteMemory(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		// Calendar & Cron
		r.Get("/calendar/events", func(w http.ResponseWriter, r *http.Request) {
			status := r.URL.Query().Get("status")
			evs, err := d.Store.ListCalendarEvents(r.Context(), status)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, evs)
		})
		r.Post("/calendar/events", func(w http.ResponseWriter, r *http.Request) {
			var ev store.CalendarEvent
			if err := json.NewDecoder(r.Body).Decode(&ev); err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Calendar.CreateOrUpdate(r.Context(), &ev); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, ev)
		})
		r.Post("/calendar/events/{id}/complete", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Calendar.Complete(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/calendar/events/{id}/snooze", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Minutes int `json:"minutes"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			if in.Minutes <= 0 {
				in.Minutes = 15
			}
			if err := d.Calendar.Snooze(r.Context(), id, time.Duration(in.Minutes)*time.Minute); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Delete("/calendar/events/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Calendar.Delete(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		// Skills, Collector & Workflow Runs
		r.Get("/skills", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Collector.ListSkillsWithStatus(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, list)
		})
		r.Post("/skills", func(w http.ResponseWriter, r *http.Request) {
			var sk store.Skill
			if err := json.NewDecoder(r.Body).Decode(&sk); err != nil {
				writeErr(w, 400, err)
				return
			}
			saved, err := d.Collector.SaveSkill(r.Context(), &sk)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, saved)
		})
		r.Post("/skills/import-local", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Path string `json:"path"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil || strings.TrimSpace(in.Path) == "" {
				writeErr(w, 400, fmt.Errorf("local directory path required"))
				return
			}
			sk, err := d.Collector.ImportFromLocalDir(r.Context(), in.Path)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, sk)
		})
		r.Post("/skills/import-file", func(w http.ResponseWriter, r *http.Request) {
			if err := r.ParseMultipartForm(64 << 20); err != nil {
				writeErr(w, 400, err)
				return
			}
			file, header, err := r.FormFile("file")
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			defer file.Close()
			data, err := io.ReadAll(io.LimitReader(file, 64<<20))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			sk, err := d.Collector.ImportFromUpload(r.Context(), header.Filename, data)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, sk)
		})
		r.Post("/skills/import-files", func(w http.ResponseWriter, r *http.Request) {
			if err := r.ParseMultipartForm(64 << 20); err != nil {
				writeErr(w, 400, err)
				return
			}
			if r.MultipartForm == nil || len(r.MultipartForm.File["file"]) == 0 {
				writeErr(w, 400, fmt.Errorf("未收到任何上传文件"))
				return
			}
			fileHeaders := r.MultipartForm.File["file"]
			relPaths := r.MultipartForm.Value["paths"]
			folderName := strings.TrimSpace(r.FormValue("folder_name"))

			fileMap := make(map[string][]byte, len(fileHeaders))
			var total int64
			for i, fh := range fileHeaders {
				f, err := fh.Open()
				if err != nil {
					continue
				}
				b, rErr := io.ReadAll(io.LimitReader(f, (32<<20)+1))
				_ = f.Close()
				if rErr != nil || int64(len(b)) > 32<<20 {
					writeErr(w, 400, fmt.Errorf("文件 %s 读取失败或超过 32MB 限制", fh.Filename))
					return
				}
				total += int64(len(b))
				if total > 64<<20 {
					writeErr(w, 400, fmt.Errorf("上传文件总大小超过 64MB 限制"))
					return
				}
				rel := fh.Filename
				if i < len(relPaths) && strings.TrimSpace(relPaths[i]) != "" {
					rel = relPaths[i]
				}
				fileMap[rel] = b
			}
			sk, err := d.Collector.ImportFromFiles(r.Context(), folderName, fileMap)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, sk)
		})
		r.Get("/skills/{id}/files", func(w http.ResponseWriter, r *http.Request) {
			files, err := d.Collector.ListSkillFiles(r.Context(), chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 404, err)
				return
			}
			writeJSON(w, 200, files)
		})
		r.Post("/skills/{id}/files", func(w http.ResponseWriter, r *http.Request) {
			if err := r.ParseMultipartForm(64 << 20); err != nil {
				writeErr(w, 400, err)
				return
			}
			if r.MultipartForm == nil || len(r.MultipartForm.File["file"]) == 0 {
				writeErr(w, 400, fmt.Errorf("请选择要上传的文件"))
				return
			}
			skillID := chi.URLParam(r, "id")
			fileHeaders := r.MultipartForm.File["file"]
			relPaths := r.MultipartForm.Value["paths"]
			dirPrefix := strings.Trim(strings.ReplaceAll(strings.TrimSpace(r.FormValue("dir")), "\\", "/"), "/")

			for i, fh := range fileHeaders {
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
				rel := filepath.Base(fh.Filename)
				if i < len(relPaths) && strings.TrimSpace(relPaths[i]) != "" {
					rel = relPaths[i]
				}
				if dirPrefix != "" {
					rel = dirPrefix + "/" + strings.TrimLeft(rel, "/")
				}
				if _, err := d.Collector.SaveSkillFile(r.Context(), skillID, rel, b); err != nil {
					writeErr(w, 400, err)
					return
				}
			}
			files, err := d.Collector.ListSkillFiles(r.Context(), skillID)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, files)
		})
		r.Get("/skills/{id}/file", func(w http.ResponseWriter, r *http.Request) {
			skillID := chi.URLParam(r, "id")
			relPath := strings.TrimSpace(r.URL.Query().Get("path"))
			content, isBinary, size, err := d.Collector.ReadSkillFile(r.Context(), skillID, relPath)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, map[string]any{
				"path":      relPath,
				"content":   content,
				"is_binary": isBinary,
				"size":      size,
			})
		})
		r.Put("/skills/{id}/file", func(w http.ResponseWriter, r *http.Request) {
			skillID := chi.URLParam(r, "id")
			var in struct {
				Path    string `json:"path"`
				Content string `json:"content"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			info, err := d.Collector.SaveSkillFile(r.Context(), skillID, in.Path, []byte(in.Content))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, info)
		})
		r.Delete("/skills/{id}/file", func(w http.ResponseWriter, r *http.Request) {
			skillID := chi.URLParam(r, "id")
			relPath := strings.TrimSpace(r.URL.Query().Get("path"))
			if err := d.Collector.DeleteSkillFile(r.Context(), skillID, relPath); err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/skills/install-url", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				URL string `json:"url"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil || strings.TrimSpace(in.URL) == "" {
				writeErr(w, 400, fmt.Errorf("url required"))
				return
			}
			sk, err := d.Collector.InstallFromURL(r.Context(), in.URL)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, sk)
		})
		r.Delete("/skills/{id}", func(w http.ResponseWriter, r *http.Request) {
			if err := d.Collector.DeleteSkill(r.Context(), chi.URLParam(r, "id")); err != nil {
				var inUse *collector.SkillInUseError
				if errors.As(err, &inUse) {
					writeJSON(w, 409, map[string]any{
						"error":      inUse.Error(),
						"references": inUse.Refs,
					})
					return
				}
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/skills/{id}/unbind", func(w http.ResponseWriter, r *http.Request) {
			skillID := chi.URLParam(r, "id")
			count, err := d.Store.UnbindSkillReferences(r.Context(), skillID)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			if d.Calendar != nil {
				_ = d.Calendar.Reload(r.Context())
			}
			if d.Broadcast != nil {
				d.Broadcast("skill.updated", map[string]string{"unbound": skillID})
				d.Broadcast("schedule.updated", map[string]string{"unbound_skill": skillID})
				d.Broadcast("report_group.updated", map[string]string{"unbound_skill": skillID})
			}
			writeJSON(w, 200, map[string]any{"ok": true, "unbound": count})
		})

		// Scheduled Tasks
		r.Get("/schedules", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Automation.ListScheduledTasks(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, list)
		})
		r.Post("/schedules", func(w http.ResponseWriter, r *http.Request) {
			var t store.ScheduledTask
			if err := json.NewDecoder(r.Body).Decode(&t); err != nil {
				writeErr(w, 400, err)
				return
			}
			saved, err := d.Automation.SaveScheduledTask(r.Context(), &t)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, saved)
		})
		r.Post("/schedules/{id}/toggle", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Enabled bool `json:"enabled"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			saved, err := d.Automation.ToggleScheduledTask(r.Context(), id, in.Enabled)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, saved)
		})
		r.Post("/schedules/{id}/run", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			res, err := d.Automation.RunScheduledTask(r.Context(), id)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, res)
		})
		r.Delete("/schedules/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Automation.DeleteScheduledTask(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		// File Collection Tasks
		r.Get("/collections", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Automation.ListCollectionTaskViews(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, list)
		})
		r.Post("/collections", func(w http.ResponseWriter, r *http.Request) {
			var t store.CollectionTask
			if err := json.NewDecoder(r.Body).Decode(&t); err != nil {
				writeErr(w, 400, err)
				return
			}
			view, err := d.Automation.SaveCollectionTask(r.Context(), &t)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, view)
		})
		r.Delete("/collections/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Automation.DeleteCollectionTask(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/collections/{id}/upload", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := r.ParseMultipartForm(64 << 20); err != nil {
				writeErr(w, 400, err)
				return
			}
			file, header, err := r.FormFile("file")
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			defer file.Close()
			view, err := d.Automation.UploadToCollection(
				r.Context(),
				id,
				r.FormValue("period_key"),
				r.FormValue("tag"),
				header.Filename,
				file,
			)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, view)
		})
		r.Post("/collections/{id}/link-doc", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				PeriodKey string    `json:"period_key"`
				Tag       string    `json:"tag"`
				DocID     uuid.UUID `json:"doc_id"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			view, err := d.Automation.LinkDocToCollection(r.Context(), id, in.PeriodKey, in.Tag, in.DocID)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, view)
		})
		r.Delete("/collections/{id}/items/{itemID}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			itemID, err := uuid.Parse(chi.URLParam(r, "itemID"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			view, err := d.Automation.RemoveCollectionItem(r.Context(), id, itemID)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, view)
		})

		// Report Groups
		r.Get("/report-groups", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Automation.ListReportGroups(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, list)
		})
		r.Post("/report-groups", func(w http.ResponseWriter, r *http.Request) {
			var g store.ReportGroup
			if err := json.NewDecoder(r.Body).Decode(&g); err != nil {
				writeErr(w, 400, err)
				return
			}
			saved, err := d.Automation.SaveReportGroup(r.Context(), &g)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, saved)
		})
		r.Post("/report-groups/{id}/toggle", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Enabled bool `json:"enabled"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			saved, err := d.Automation.ToggleReportGroup(r.Context(), id, in.Enabled)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, saved)
		})
		r.Post("/report-groups/{id}/run", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Reason string `json:"reason"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			start, err := d.Automation.StartReportGroupSession(r.Context(), id, in.Reason)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, start)
		})
		r.Get("/chat/sessions/{id}/live", func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, 200, d.Automation.GetLiveSession(chi.URLParam(r, "id")))
		})
		r.Get("/interactions", func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, 200, d.Automation.ListPendingInteractions())
		})
		r.Post("/interactions/{id}/reply", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Answer string `json:"answer"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Automation.ReplyInteraction(r.Context(), chi.URLParam(r, "id"), in.Answer); err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/interactions/{id}/cancel", func(w http.ResponseWriter, r *http.Request) {
			if err := d.Automation.CancelInteraction(r.Context(), chi.URLParam(r, "id")); err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Delete("/report-groups/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Automation.DeleteReportGroup(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/skills/{id}/slots/{slotKey}", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				DocID uuid.UUID `json:"doc_id"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			view, err := d.Collector.AssignDocToSlot(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "slotKey"), in.DocID)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, view)
		})
		r.Post("/skills/{id}/run", func(w http.ResponseWriter, r *http.Request) {
			run, err := d.Collector.TriggerSkill(r.Context(), chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, run)
		})
		r.Get("/runs", func(w http.ResponseWriter, r *http.Request) {
			runs, err := d.Store.ListWorkflowRuns(r.Context(), 30)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, runs)
		})
		r.Post("/runs/{id}/resume", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Feedback string `json:"feedback"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			run, err := d.Workflow.ResumeRun(r.Context(), id, in.Feedback)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, run)
		})

		// Outputs
		r.Get("/outputs", func(w http.ResponseWriter, r *http.Request) {
			outs, err := d.Store.ListOutputs(r.Context(), 50)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, outs)
		})
		r.Get("/outputs/{id}/content", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			rec, err := d.Store.GetOutput(r.Context(), id)
			if err != nil || rec == nil {
				writeErr(w, 404, fmt.Errorf("output not found"))
				return
			}
			reqFmt := r.URL.Query().Get("format")
			targetRel := rec.RelPath
			if reqFmt != "" {
				dir := filepath.Dir(filepath.FromSlash(rec.RelPath))
				targetRel = filepath.ToSlash(filepath.Join(dir, "report."+reqFmt))
			}
			abs := filepath.Join(d.Config.WorkspaceDir, filepath.FromSlash(targetRel))
			b, err := os.ReadFile(abs)
			if err != nil {
				writeErr(w, 404, err)
				return
			}
			// Load MD alongside HTML for convenient viewer rendering.
			dir := filepath.Dir(abs)
			mdBytes, _ := os.ReadFile(filepath.Join(dir, "report.md"))
			htmlBytes, _ := os.ReadFile(filepath.Join(dir, "report.html"))
			// Agent 直接产出的 txt/md/docx/xlsx 等文件没有配套 report.md，
			// 这里统一用 vault.ToMarkdown 转出可读 Markdown，供对话内弹窗预览与产出区展示。
			if len(mdBytes) == 0 {
				if conv, convErr := vault.ToMarkdown(abs); convErr == nil {
					mdBytes = []byte(conv)
				}
			}

			var sources []store.Document
			for _, docID := range rec.SourceDocIDs {
				if doc, err := d.Store.GetDocumentByID(r.Context(), docID); err == nil && doc != nil {
					sources = append(sources, *doc)
				}
			}

			writeJSON(w, 200, map[string]any{
				"output":   rec,
				"content":  string(b),
				"markdown": string(mdBytes),
				"html":     string(htmlBytes),
				"sources":  sources,
			})
		})
		r.Get("/outputs/{id}/download", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			rec, err := d.Store.GetOutput(r.Context(), id)
			if err != nil || rec == nil {
				writeErr(w, 404, fmt.Errorf("output not found"))
				return
			}
			reqFmt := strings.ToLower(r.URL.Query().Get("format"))
			if reqFmt == "" {
				reqFmt = strings.ToLower(rec.Format)
			}
			if reqFmt == "ppt" {
				reqFmt = "pptx"
			}
			dir := filepath.Dir(filepath.FromSlash(rec.RelPath))
			abs := filepath.Join(d.Config.WorkspaceDir, dir, "report."+reqFmt)
			if _, err := os.Stat(abs); err != nil {
				if strings.EqualFold(reqFmt, rec.Format) {
					abs = filepath.Join(d.Config.WorkspaceDir, filepath.FromSlash(rec.RelPath))
				}
				if _, err2 := os.Stat(abs); err2 != nil {
					writeErr(w, 404, err2)
					return
				}
			}
			w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.%s"`, rec.SkillID, reqFmt))
			http.ServeFile(w, r, abs)
		})
		r.Delete("/outputs/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			rec, err := d.Store.GetOutput(r.Context(), id)
			if err != nil || rec == nil {
				writeErr(w, 404, fmt.Errorf("output not found"))
				return
			}
			allowedRoots := []string{filepath.Join(d.Config.WorkspaceDir, "outputs")}
			if workspaces, err := d.Store.ListWorkspaces(r.Context()); err == nil {
				for _, ws := range workspaces {
					dir := strings.TrimSpace(ws.OutputDir)
					if dir == "" {
						continue
					}
					if !filepath.IsAbs(dir) {
						dir = filepath.Join(d.Config.WorkspaceDir, filepath.FromSlash(dir))
					}
					allowedRoots = append(allowedRoots, dir)
				}
			}
			removeOutputFiles(d.Config.WorkspaceDir, allowedRoots, rec)
			if err := d.Store.DeleteOutput(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		// Harness Modular Plugins
		r.Get("/harness/registry", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Store.ListHarnessPlugins(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, list)
		})
		r.Post("/harness/propose", func(w http.ResponseWriter, r *http.Request) {
			var raw json.RawMessage
			if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
				writeErr(w, 400, err)
				return
			}
			p, err := d.Harness.ProposeFromJSON(r.Context(), raw)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, p)
		})
		r.Post("/harness/plugins/{id}/approve", func(w http.ResponseWriter, r *http.Request) {
			p, err := d.Harness.Approve(r.Context(), chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, p)
		})
		r.Post("/harness/plugins/{id}/toggle", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Enabled bool `json:"enabled"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			p, err := d.Harness.Toggle(r.Context(), chi.URLParam(r, "id"), in.Enabled)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, p)
		})
		r.Delete("/harness/plugins/{id}", func(w http.ResponseWriter, r *http.Request) {
			if err := d.Harness.Delete(r.Context(), chi.URLParam(r, "id")); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Put("/harness/plugins/{id}", func(w http.ResponseWriter, r *http.Request) {
			var raw json.RawMessage
			if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
				writeErr(w, 400, err)
				return
			}
			p, err := d.Harness.UpdatePlugin(r.Context(), chi.URLParam(r, "id"), raw, true)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, p)
		})
		r.Post("/harness/validate", func(w http.ResponseWriter, r *http.Request) {
			var raw json.RawMessage
			if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
				writeErr(w, 400, err)
				return
			}
			rep, _ := d.Harness.ValidateRaw(raw)
			writeJSON(w, 200, rep)
		})
		r.Get("/harness/plugins/{id}/history", func(w http.ResponseWriter, r *http.Request) {
			versions, err := d.Harness.ListHistory(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"versions": versions})
		})
		r.Post("/harness/plugins/{id}/rollback", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Version string `json:"version"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.Version == "" {
				writeErr(w, 400, fmt.Errorf("version required"))
				return
			}
			p, err := d.Harness.Rollback(r.Context(), chi.URLParam(r, "id"), in.Version)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, p)
		})
		r.Get("/harness/plugins/{id}/records", func(w http.ResponseWriter, r *http.Request) {
			col := r.URL.Query().Get("collection")
			recs, err := d.Store.ListPluginRecords(r.Context(), chi.URLParam(r, "id"), col)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, recs)
		})
		r.Post("/harness/plugins/{id}/records", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				ID         uuid.UUID       `json:"id"`
				Collection string          `json:"collection"`
				Data       json.RawMessage `json:"data"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			rec := &store.PluginRecord{
				ID:         in.ID,
				PluginID:   chi.URLParam(r, "id"),
				Collection: in.Collection,
				Data:       in.Data,
			}
			if err := d.Store.UpsertPluginRecord(r.Context(), rec); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, rec)
		})
		r.Delete("/harness/plugins/{id}/records/{recordID}", func(w http.ResponseWriter, r *http.Request) {
			recID, err := uuid.Parse(chi.URLParam(r, "recordID"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Store.DeletePluginRecord(r.Context(), chi.URLParam(r, "id"), recID); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/harness/plugins/{id}/actions/{action}", func(w http.ResponseWriter, r *http.Request) {
			var raw json.RawMessage
			_ = json.NewDecoder(r.Body).Decode(&raw)
			out, err := d.Harness.InvokeAction(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "action"), raw)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, out)
		})
		r.Get("/harness/plugins/{id}/tables", func(w http.ResponseWriter, r *http.Request) {
			tables, err := d.Store.ListPluginTables(r.Context(), chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, tables)
		})
		r.Get("/harness/plugins/{id}/tables/{table}/rows", func(w http.ResponseWriter, r *http.Request) {
			rows, err := d.Store.QueryPluginTableRows(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "table"), 200)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, rows)
		})
		r.Post("/harness/plugins/{id}/tables/{table}/rows", func(w http.ResponseWriter, r *http.Request) {
			var row map[string]any
			if err := json.NewDecoder(r.Body).Decode(&row); err != nil {
				writeErr(w, 400, err)
				return
			}
			out, err := d.Store.UpsertPluginTableRow(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "table"), row)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, out)
		})
		r.Delete("/harness/plugins/{id}/tables/{table}/rows/{rowID}", func(w http.ResponseWriter, r *http.Request) {
			rowID, err := uuid.Parse(chi.URLParam(r, "rowID"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Store.DeletePluginTableRow(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "table"), rowID); err != nil {
				writeErr(w, 400, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		// Workspaces (Read directories & Output directory)
		r.Get("/workspaces", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Store.ListWorkspaces(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, list)
		})
		r.Post("/workspaces", func(w http.ResponseWriter, r *http.Request) {
			var in store.WorkspaceProfile
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			if in.ID == "default" {
				writeErr(w, 400, fmt.Errorf("默认工作区不可修改，请新增自定义工作区"))
				return
			}
			if strings.TrimSpace(in.Name) == "" {
				writeErr(w, 400, fmt.Errorf("workspace name required"))
				return
			}
			if err := d.Store.UpsertWorkspace(r.Context(), &in); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, in)
		})
		r.Delete("/workspaces/{id}", func(w http.ResponseWriter, r *http.Request) {
			id := chi.URLParam(r, "id")
			if id == "default" {
				writeErr(w, 400, fmt.Errorf("cannot delete default workspace"))
				return
			}
			if err := d.Store.DeleteWorkspace(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})

		// Lightweight Chat Agent (SSE Streaming + Groups + Telemetry + Search)
		r.Get("/chat/sessions", func(w http.ResponseWriter, r *http.Request) {
			list, err := d.Store.ListChatSessions(r.Context())
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, list)
		})
		r.Get("/chat/sessions/search", func(w http.ResponseWriter, r *http.Request) {
			q := strings.TrimSpace(r.URL.Query().Get("q"))
			hits, err := d.Store.SearchChatSessions(r.Context(), q, 30)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, hits)
		})
		r.Delete("/chat/groups/{name}", func(w http.ResponseWriter, r *http.Request) {
			groupName := strings.TrimSpace(chi.URLParam(r, "name"))
			if groupName == "" || groupName == "默认分组" {
				writeErr(w, 400, fmt.Errorf("cannot delete default group"))
				return
			}
			deleted, err := d.Store.DeleteChatGroup(r.Context(), groupName)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true, "deleted_sessions": deleted})
		})
		r.Post("/chat/sessions", func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Title       string `json:"title"`
				GroupName   string `json:"group_name"`
				WorkspaceID string `json:"workspace_id"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			cs, err := d.Store.CreateChatSessionWithMeta(r.Context(), in.Title, in.GroupName, in.WorkspaceID)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, cs)
		})
		r.Patch("/chat/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Title       *string `json:"title"`
				GroupName   *string `json:"group_name"`
				WorkspaceID *string `json:"workspace_id"`
				Pinned      *bool   `json:"pinned"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeErr(w, 400, err)
				return
			}
			cs, err := d.Store.UpdateChatSession(r.Context(), id, in.Title, in.GroupName, in.WorkspaceID, in.Pinned)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, cs)
		})
		r.Delete("/chat/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			if err := d.Store.DeleteChatSession(r.Context(), id); err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"ok": true})
		})
		r.Post("/chat/sessions/{id}/fork", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			forked, err := d.Store.ForkChatSession(r.Context(), id)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, forked)
		})
		r.Get("/chat/sessions/{id}/messages", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			msgs, err := d.Store.ListChatMessages(r.Context(), id)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, msgs)
		})
		r.Get("/chat/sessions/{id}/telemetry", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			items, summary, err := d.Store.ListChatTelemetry(r.Context(), id)
			if err != nil {
				writeErr(w, 500, err)
				return
			}
			writeJSON(w, 200, map[string]any{"items": items, "summary": summary})
		})
		r.Post("/chat/sessions/{id}/stream", func(w http.ResponseWriter, r *http.Request) {
			id, err := uuid.Parse(chi.URLParam(r, "id"))
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			var in struct {
				Message         string                `json:"message"`
				WorkspaceID     string                `json:"workspace_id"`
				ProviderID      string                `json:"provider_id"`
				ModelID         string                `json:"model_id"`
				ReasoningEffort string                `json:"reasoning_effort"`
				Mode            string                `json:"mode"`
				Permission      string                `json:"permission"`
				Images          []eino.ChatImageInput `json:"images"`
				Attachments     []eino.ChatAttachment `json:"attachments"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil || strings.TrimSpace(in.Message) == "" {
				writeErr(w, 400, fmt.Errorf("message required"))
				return
			}
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("Connection", "keep-alive")
			flusher, _ := w.(http.Flusher)

			opts := eino.ChatOptions{
				WorkspaceID:     in.WorkspaceID,
				ProviderID:      in.ProviderID,
				ModelID:         in.ModelID,
				ReasoningEffort: in.ReasoningEffort,
				Mode:            in.Mode,
				Permission:      in.Permission,
				Images:          in.Images,
				Attachments:     in.Attachments,
			}
			err = d.Agent.ChatStream(r.Context(), id, opts, in.Message, func(ev eino.StreamEvent) {
				b, _ := json.Marshal(ev)
				_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
				if flusher != nil {
					flusher.Flush()
				}
			})
			if err != nil {
				b, _ := json.Marshal(eino.StreamEvent{Type: "error", Content: err.Error()})
				_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
				if flusher != nil {
					flusher.Flush()
				}
			}
		})

		d.registerWorkspaceToolsRoutes(r)
		d.registerStudyRoutes(r)
	})

	return r
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

func pathWithinRoot(target, root string) bool {
	if strings.TrimSpace(target) == "" || strings.TrimSpace(root) == "" {
		return false
	}
	cleanTarget := filepath.Clean(target)
	cleanRoot := filepath.Clean(root)
	rel, err := filepath.Rel(cleanRoot, cleanTarget)
	if err != nil {
		return false
	}
	return rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func removeOutputFiles(workspaceDir string, allowedRoots []string, rec *store.OutputRecord) {
	if rec == nil || strings.TrimSpace(rec.RelPath) == "" {
		return
	}
	abs := strings.TrimSpace(rec.RelPath)
	if !filepath.IsAbs(abs) {
		abs = filepath.Join(workspaceDir, filepath.FromSlash(abs))
	}
	abs = filepath.Clean(abs)

	matchedRoot := ""
	for _, root := range allowedRoots {
		if pathWithinRoot(abs, root) {
			matchedRoot = filepath.Clean(root)
			break
		}
	}
	if matchedRoot == "" {
		return
	}

	_ = os.Remove(abs)

	if strings.HasPrefix(strings.ToLower(filepath.Base(abs)), "report.") {
		dir := filepath.Dir(abs)
		extSeen := map[string]bool{}
		candidates := make([]string, 0, len(rec.Formats)+2)
		for _, f := range rec.Formats {
			ext := strings.ToLower(strings.TrimSpace(f))
			if ext == "markdown" {
				ext = "md"
			} else if ext == "ppt" {
				ext = "pptx"
			}
			if ext != "" && !extSeen[ext] {
				extSeen[ext] = true
				candidates = append(candidates, ext)
			}
		}
		for _, ext := range []string{"md", "html"} {
			if !extSeen[ext] {
				extSeen[ext] = true
				candidates = append(candidates, ext)
			}
		}
		for _, ext := range candidates {
			cand := filepath.Join(dir, "report."+ext)
			if pathWithinRoot(cand, matchedRoot) {
				_ = os.Remove(cand)
			}
		}
		if pathWithinRoot(dir, matchedRoot) {
			_ = os.Remove(dir)
		}
	}
}
