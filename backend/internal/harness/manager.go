package harness

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/cloudwego/eino/components/tool"
	"github.com/cloudwego/eino/components/tool/utils"
	"github.com/google/uuid"

	"kairo/backend/internal/store"
)

type EventEmitter func(eventType string, payload any)

// Manager implements a DeepSeek-Harness-inspired hot-loadable modular plugin bus with staging approval.
type Manager struct {
	workspaceDir string
	store        *store.Store
	emit         EventEmitter

	mu      sync.RWMutex
	plugins map[string]PluginSpec
}

func NewManager(workspaceDir string, st *store.Store, emit EventEmitter) *Manager {
	return &Manager{
		workspaceDir: workspaceDir,
		store:        st,
		emit:         emit,
		plugins:      make(map[string]PluginSpec),
	}
}

func (m *Manager) SyncFromDisk(ctx context.Context) error {
	for _, sub := range []string{"plugins", "staging"} {
		dir := filepath.Join(m.workspaceDir, "harness", sub)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		status := "active"
		if sub == "staging" {
			status = "staging"
		}
		for _, e := range entries {
			if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			raw, err := os.ReadFile(filepath.Join(dir, e.Name(), "plugin.json"))
			if err != nil {
				continue
			}
			var spec PluginSpec
			if err := json.Unmarshal(raw, &spec); err != nil {
				continue
			}
			if err := ValidateSpec(&spec); err != nil {
				continue
			}
			existing, _ := m.store.GetHarnessPlugin(ctx, spec.ID)
			finalStatus := status
			if existing != nil && existing.Status == "disabled" && sub == "plugins" {
				finalStatus = "disabled"
			}
			uiRaw, _ := json.Marshal(spec.UISchema)
			rec := &store.HarnessPlugin{
				ID:           spec.ID,
				Name:         spec.Name,
				Description:  spec.Description,
				Icon:         spec.Icon,
				Version:      spec.Version,
				Status:       finalStatus,
				SidebarEntry: spec.SidebarEntry,
				Manifest:     spec.MarshalManifest(),
				UISchema:     uiRaw,
			}
			if err := m.store.UpsertHarnessPlugin(ctx, rec); err == nil && finalStatus == "active" {
				m.mu.Lock()
				m.plugins[spec.ID] = spec
				m.mu.Unlock()
				_ = m.ensureTables(ctx, spec)
			}
		}
	}
	return nil
}

// ProposeFromJSON validates a plugin draft, writes it to harness/staging/<id>/plugin.json, and awaits user approval.
func (m *Manager) ProposeFromJSON(ctx context.Context, raw json.RawMessage) (*store.HarnessPlugin, error) {
	var spec PluginSpec
	if err := json.Unmarshal(raw, &spec); err != nil {
		return nil, fmt.Errorf("parse plugin json: %w", err)
	}
	if err := ValidateSpec(&spec); err != nil {
		return nil, err
	}

	stagingDir := filepath.Join(m.workspaceDir, "harness", "staging", spec.ID)
	if err := os.MkdirAll(stagingDir, 0o755); err != nil {
		return nil, err
	}
	pretty, _ := json.MarshalIndent(spec, "", "  ")
	if err := os.WriteFile(filepath.Join(stagingDir, "plugin.json"), pretty, 0o644); err != nil {
		return nil, err
	}

	uiRaw, _ := json.Marshal(spec.UISchema)
	rec := &store.HarnessPlugin{
		ID:           spec.ID,
		Name:         spec.Name,
		Description:  spec.Description,
		Icon:         spec.Icon,
		Version:      spec.Version,
		Status:       "staging",
		SidebarEntry: spec.SidebarEntry,
		Manifest:     spec.MarshalManifest(),
		UISchema:     uiRaw,
	}
	if err := m.store.UpsertHarnessPlugin(ctx, rec); err != nil {
		return nil, err
	}
	if m.emit != nil {
		m.emit("harness.staging_proposed", rec)
	}
	return rec, nil
}

// Approve promotes a staging plugin to active, hot-registering its UI & tools with zero restart.
func (m *Manager) Approve(ctx context.Context, id string) (*store.HarnessPlugin, error) {
	stagingDir := filepath.Join(m.workspaceDir, "harness", "staging", id)
	activeDir := filepath.Join(m.workspaceDir, "harness", "plugins", id)

	raw, err := os.ReadFile(filepath.Join(stagingDir, "plugin.json"))
	if err != nil {
		raw, err = os.ReadFile(filepath.Join(activeDir, "plugin.json"))
		if err != nil {
			return nil, fmt.Errorf("plugin %q not found in staging or plugins", id)
		}
	} else {
		_ = os.RemoveAll(activeDir)
		if err := os.MkdirAll(filepath.Dir(activeDir), 0o755); err != nil {
			return nil, err
		}
		if err := os.Rename(stagingDir, activeDir); err != nil {
			return nil, err
		}
	}

	var spec PluginSpec
	if err := json.Unmarshal(raw, &spec); err != nil {
		return nil, err
	}
	if err := ValidateSpec(&spec); err != nil {
		return nil, err
	}

	if err := m.store.UpdateHarnessPluginStatus(ctx, id, "active"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	m.plugins[id] = spec
	m.mu.Unlock()
	if err := m.ensureTables(ctx, spec); err != nil {
		return nil, err
	}

	p, err := m.store.GetHarnessPlugin(ctx, id)
	if m.emit != nil {
		m.emit("harness.updated", p)
	}
	return p, err
}

func (m *Manager) Toggle(ctx context.Context, id string, enabled bool) (*store.HarnessPlugin, error) {
	status := "disabled"
	if enabled {
		status = "active"
	}
	if err := m.store.UpdateHarnessPluginStatus(ctx, id, status); err != nil {
		return nil, err
	}
	m.mu.Lock()
	if !enabled {
		delete(m.plugins, id)
	} else {
		if raw, err := os.ReadFile(filepath.Join(m.workspaceDir, "harness", "plugins", id, "plugin.json")); err == nil {
			var spec PluginSpec
			if json.Unmarshal(raw, &spec) == nil {
				m.plugins[id] = spec
			}
		}
	}
	m.mu.Unlock()

	p, err := m.store.GetHarnessPlugin(ctx, id)
	if m.emit != nil {
		m.emit("harness.updated", p)
	}
	return p, err
}

func (m *Manager) Delete(ctx context.Context, id string) error {
	m.mu.Lock()
	delete(m.plugins, id)
	m.mu.Unlock()
	_ = os.RemoveAll(filepath.Join(m.workspaceDir, "harness", "plugins", id))
	_ = os.RemoveAll(filepath.Join(m.workspaceDir, "harness", "staging", id))
	_, _ = m.store.DropPluginTables(ctx, id)
	err := m.store.DeleteHarnessPlugin(ctx, id)
	if m.emit != nil {
		m.emit("harness.updated", map[string]string{"deleted": id})
	}
	return err
}

func (m *Manager) ensureTables(ctx context.Context, spec PluginSpec) error {
	if len(spec.Tables) == 0 {
		return nil
	}
	defs := make([]store.PluginTableDef, 0, len(spec.Tables))
	for _, t := range spec.Tables {
		cols := make([]store.PluginColumnDef, 0, len(t.Columns))
		for _, c := range t.Columns {
			cols = append(cols, store.PluginColumnDef{
				Name:     c.Name,
				Type:     c.Type,
				Required: c.Required,
				Default:  c.Default,
			})
		}
		defs = append(defs, store.PluginTableDef{
			Name:        t.Name,
			Description: t.Description,
			Columns:     cols,
		})
	}
	return m.store.EnsurePluginTables(ctx, spec.ID, defs)
}

// UpdatePlugin allows post-generation editing & version iteration (with automatic snapshot history).
func (m *Manager) UpdatePlugin(ctx context.Context, id string, raw json.RawMessage, bumpVersion bool) (*store.HarnessPlugin, error) {
	var spec PluginSpec
	if err := json.Unmarshal(raw, &spec); err != nil {
		return nil, fmt.Errorf("parse plugin json: %w", err)
	}
	if spec.ID == "" {
		spec.ID = id
	}
	if spec.ID != id {
		return nil, fmt.Errorf("plugin id mismatch (%s != %s)", spec.ID, id)
	}
	if err := ValidateSpec(&spec); err != nil {
		return nil, err
	}

	existing, _ := m.store.GetHarnessPlugin(ctx, id)
	status := "staging"
	targetDir := filepath.Join(m.workspaceDir, "harness", "staging", id)
	if existing != nil && (existing.Status == "active" || existing.Status == "disabled") {
		status = existing.Status
		targetDir = filepath.Join(m.workspaceDir, "harness", "plugins", id)
	}

	// Snapshot previous plugin.json before overwriting
	if prevBytes, err := os.ReadFile(filepath.Join(targetDir, "plugin.json")); err == nil {
		var prevSpec PluginSpec
		if json.Unmarshal(prevBytes, &prevSpec) == nil && prevSpec.Version != "" {
			histDir := filepath.Join(targetDir, "history")
			_ = os.MkdirAll(histDir, 0o755)
			_ = os.WriteFile(filepath.Join(histDir, "v"+prevSpec.Version+".json"), prevBytes, 0o644)
			if bumpVersion && spec.Version == prevSpec.Version {
				spec.Version = bumpPatchVersion(prevSpec.Version)
			}
		}
	}

	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return nil, err
	}
	pretty, _ := json.MarshalIndent(spec, "", "  ")
	if err := os.WriteFile(filepath.Join(targetDir, "plugin.json"), pretty, 0o644); err != nil {
		return nil, err
	}

	uiRaw, _ := json.Marshal(spec.UISchema)
	rec := &store.HarnessPlugin{
		ID:           spec.ID,
		Name:         spec.Name,
		Description:  spec.Description,
		Icon:         spec.Icon,
		Version:      spec.Version,
		Status:       status,
		SidebarEntry: spec.SidebarEntry,
		Manifest:     spec.MarshalManifest(),
		UISchema:     uiRaw,
	}
	if err := m.store.UpsertHarnessPlugin(ctx, rec); err != nil {
		return nil, err
	}
	if status == "active" {
		m.mu.Lock()
		m.plugins[spec.ID] = spec
		m.mu.Unlock()
		if err := m.ensureTables(ctx, spec); err != nil {
			return nil, err
		}
	}
	if m.emit != nil {
		m.emit("harness.updated", rec)
	}
	return rec, nil
}

func (m *Manager) ListHistory(id string) ([]string, error) {
	for _, sub := range []string{"plugins", "staging"} {
		histDir := filepath.Join(m.workspaceDir, "harness", sub, id, "history")
		entries, err := os.ReadDir(histDir)
		if err != nil {
			continue
		}
		var versions []string
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
				versions = append(versions, strings.TrimSuffix(strings.TrimPrefix(e.Name(), "v"), ".json"))
			}
		}
		sort.Sort(sort.Reverse(sort.StringSlice(versions)))
		return versions, nil
	}
	return []string{}, nil
}

func (m *Manager) Rollback(ctx context.Context, id, version string) (*store.HarnessPlugin, error) {
	for _, sub := range []string{"plugins", "staging"} {
		snapPath := filepath.Join(m.workspaceDir, "harness", sub, id, "history", "v"+version+".json")
		raw, err := os.ReadFile(snapPath)
		if err == nil {
			return m.UpdatePlugin(ctx, id, raw, false)
		}
	}
	return nil, fmt.Errorf("version %s snapshot not found", version)
}

func (m *Manager) ValidateRaw(raw json.RawMessage) (QualityReport, error) {
	var spec PluginSpec
	if err := json.Unmarshal(raw, &spec); err != nil {
		return QualityReport{Score: 0, Errors: []string{err.Error()}}, err
	}
	return ValidateWithReport(&spec), nil
}

func bumpPatchVersion(v string) string {
	parts := strings.Split(strings.TrimPrefix(v, "v"), ".")
	if len(parts) != 3 {
		return "1.0.1"
	}
	patch, err := strconv.Atoi(parts[2])
	if err != nil {
		return "1.0.1"
	}
	return fmt.Sprintf("%s.%s.%d", parts[0], parts[1], patch+1)
}

func (m *Manager) InvokeAction(ctx context.Context, pluginID, actionName string, payload json.RawMessage) (any, error) {
	m.mu.RLock()
	spec, ok := m.plugins[pluginID]
	m.mu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("active plugin %q not found", pluginID)
	}
	var action *PluginAction
	for i := range spec.Actions {
		if spec.Actions[i].Name == actionName {
			action = &spec.Actions[i]
			break
		}
	}
	if action == nil {
		return nil, fmt.Errorf("action %q not declared by plugin %q", actionName, pluginID)
	}

	switch action.Type {
	case "record_upsert":
		col := action.Collection
		if col == "" {
			col = "default"
		}
		rec := &store.PluginRecord{
			ID:         uuid.New(),
			PluginID:   pluginID,
			Collection: col,
			Data:       payload,
		}
		if err := m.store.UpsertPluginRecord(ctx, rec); err != nil {
			return nil, err
		}
		return rec, nil
	case "table_insert":
		tbl := action.Table
		if tbl == "" {
			tbl = action.Collection
		}
		var row map[string]any
		if err := json.Unmarshal(payload, &row); err != nil {
			row = map[string]any{}
		}
		return m.store.UpsertPluginTableRow(ctx, pluginID, tbl, row)
	case "table_query":
		tbl := action.Table
		if tbl == "" {
			tbl = action.Collection
		}
		return m.store.QueryPluginTableRows(ctx, pluginID, tbl, 100)
	case "script":
		if len(action.Command) == 0 {
			return nil, fmt.Errorf("empty script command")
		}
		runCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		cmd := exec.CommandContext(runCtx, action.Command[0], action.Command[1:]...)
		hideCmdWindow(cmd)
		cmd.Dir = filepath.Join(m.workspaceDir, "harness", "plugins", pluginID)
		cmd.Stdin = bytes.NewReader(payload)
		out, err := cmd.CombinedOutput()
		if err != nil {
			return map[string]any{"output": string(out), "error": err.Error()}, err
		}
		return map[string]any{"output": string(out)}, nil
	default:
		return nil, fmt.Errorf("unsupported action type %q", action.Type)
	}
}

// DynamicTools exposes active plugin actions as Eino BaseTools to the ChatModelAgent.
// Plugin IDs are sorted so the serialized OpenAI `tools` JSON prefix stays byte-stable across requests (KV Prompt Cache).
func (m *Manager) DynamicTools(_ context.Context, allowScript bool) []tool.BaseTool {
	m.mu.RLock()
	defer m.mu.RUnlock()

	ids := make([]string, 0, len(m.plugins))
	for id := range m.plugins {
		ids = append(ids, id)
	}
	sort.Strings(ids)

	var out []tool.BaseTool
	for _, id := range ids {
		spec := m.plugins[id]
		for _, act := range spec.Actions {
			if act.Type == "script" && !allowScript {
				continue
			}
			pID := spec.ID
			aName := act.Name
			toolName := fmt.Sprintf("plugin_%s_%s", strings.ReplaceAll(pID, "-", "_"), aName)
			desc := fmt.Sprintf("[%s] %s", spec.Name, act.Description)

			type dynIn struct {
				Payload map[string]any `json:"payload" jsonschema:"description=动作参数 JSON 对象"`
			}
			t, err := utils.InferTool(toolName, desc, func(ctx context.Context, in dynIn) (any, error) {
				b, _ := json.Marshal(in.Payload)
				return m.InvokeAction(ctx, pID, aName, b)
			})
			if err == nil {
				out = append(out, t)
			}
		}
	}
	return out
}
