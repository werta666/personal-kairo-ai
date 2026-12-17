package eino

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/cloudwego/eino-ext/components/model/openai"
	"github.com/cloudwego/eino/components/model"

	"kairo/backend/internal/config"
	"kairo/backend/internal/store"
)

type ResolvedModelMeta struct {
	ProviderID        string
	ProviderName      string
	ModelID           string
	SupportsVision    bool
	SupportsReasoning bool
	ReasoningEffort   string
	MaxTokens         int
	ContextWindow     int
	Settings          store.AppSettings
}

// NormalizeOpenAIBaseURL strips trailing /chat/completions or /completions so both full endpoint URLs and /v1 bases work.
func NormalizeOpenAIBaseURL(raw string) string {
	u := strings.TrimSpace(raw)
	u = strings.TrimRight(u, "/")
	for _, suffix := range []string{"/chat/completions", "/completions"} {
		if strings.HasSuffix(strings.ToLower(u), suffix) {
			u = strings.TrimRight(u[:len(u)-len(suffix)], "/")
		}
	}
	return u
}

// ResolveActiveModel builds an Eino ToolCallingChatModel from active provider + model capabilities.
func ResolveActiveModel(
	ctx context.Context,
	st *store.Store,
	defaults config.Config,
	overrideProviderID, overrideModelID, overrideEffort string,
) (model.ToolCallingChatModel, ResolvedModelMeta, error) {
	settings, err := st.GetSettings(ctx, defaults)
	if err != nil {
		return nil, ResolvedModelMeta{Settings: settings, ContextWindow: 128000}, err
	}

	provID := strings.TrimSpace(overrideProviderID)
	if provID == "" {
		provID = strings.TrimSpace(settings.ActiveProviderID)
	}
	modelID := strings.TrimSpace(overrideModelID)
	if modelID == "" {
		modelID = strings.TrimSpace(settings.ActiveModelID)
	}
	effort := strings.TrimSpace(overrideEffort)
	if effort == "" {
		effort = strings.TrimSpace(settings.ReasoningEffort)
	}

	var baseURL, apiKey, provName string
	var modelCfg *store.LLMModelConfig

	if provID != "" {
		if prov, pErr := st.GetProvider(ctx, provID); pErr == nil && prov != nil {
			provName = prov.Name
			baseURL = prov.BaseURL
			apiKey = prov.APIKey
			for i := range prov.Models {
				if prov.Models[i].ID == modelID || (modelID == "" && prov.Models[i].Enabled) {
					modelCfg = &prov.Models[i]
					modelID = prov.Models[i].ID
					break
				}
			}
			if modelCfg == nil && len(prov.Models) > 0 && modelID == "" {
				modelCfg = &prov.Models[0]
				modelID = prov.Models[0].ID
			}
		}
	}

	// Legacy / direct AppSettings fallback
	if baseURL == "" {
		baseURL = settings.LLMBaseURL
	}
	if apiKey == "" {
		apiKey = settings.LLMAPIKey
	}
	if modelID == "" {
		modelID = settings.LLMModel
	}
	if modelID == "" {
		modelID = "deepseek-chat"
	}

	meta := ResolvedModelMeta{
		ProviderID:    provID,
		ProviderName:  provName,
		ModelID:       modelID,
		ContextWindow: 128000,
		MaxTokens:     8192,
		Settings:      settings,
	}
	if modelCfg != nil {
		meta.SupportsVision = modelCfg.SupportsVision
		meta.SupportsReasoning = modelCfg.SupportsReasoning
		if effort == "" {
			effort = modelCfg.ReasoningEffort
		}
		if modelCfg.MaxTokens > 0 {
			meta.MaxTokens = modelCfg.MaxTokens
		}
		if modelCfg.ContextWindow > 0 {
			meta.ContextWindow = modelCfg.ContextWindow
		}
	}
	meta.ReasoningEffort = effort

	if strings.TrimSpace(apiKey) == "" && !strings.Contains(strings.ToLower(baseURL), "127.0.0.1") && !strings.Contains(strings.ToLower(baseURL), "localhost") {
		return nil, meta, nil
	}

	normURL := NormalizeOpenAIBaseURL(baseURL)
	if normURL == "" {
		normURL = "https://api.deepseek.com/v1"
	}
	if apiKey == "" {
		apiKey = "ollama"
	}

	cfg := &openai.ChatModelConfig{
		APIKey:  apiKey,
		BaseURL: normURL,
		Model:   modelID,
		Timeout: 120 * time.Second,
	}
	if meta.MaxTokens > 0 {
		mt := meta.MaxTokens
		cfg.MaxTokens = &mt
	}
	if meta.SupportsReasoning {
		var levels []store.ReasoningLevel
		param := ""
		if modelCfg != nil {
			levels = modelCfg.ReasoningLevels
			param = modelCfg.ReasoningParam
		}
		applyReasoning(cfg, param, levels, effort)
	}

	cm, err := openai.NewChatModel(ctx, cfg)
	if err != nil {
		return nil, meta, err
	}
	return cm, meta, nil
}

// DefaultReasoningLevels is used when a model has no custom tiers configured.
var DefaultReasoningLevels = []store.ReasoningLevel{
	{Label: "low", Value: "low"},
	{Label: "medium", Value: "medium"},
	{Label: "high", Value: "high"},
}

// applyReasoning maps the selected tier label to the provider request field.
// "reasoning_effort" with low/medium/high uses Eino's native field; any other
// param or value (e.g. "xhigh", "thinking.budget_tokens"=4096) goes into ExtraFields.
func applyReasoning(cfg *openai.ChatModelConfig, param string, levels []store.ReasoningLevel, effort string) {
	effort = strings.TrimSpace(effort)
	if effort == "" || strings.EqualFold(effort, "off") {
		return
	}
	if len(levels) == 0 {
		levels = DefaultReasoningLevels
	}
	value := ""
	for _, l := range levels {
		if strings.EqualFold(l.Label, effort) {
			value = strings.TrimSpace(l.Value)
			break
		}
	}
	if value == "" {
		value = effort
	}
	param = strings.TrimSpace(param)
	if param == "" {
		param = "reasoning_effort"
	}
	if param == "reasoning_effort" {
		switch strings.ToLower(value) {
		case "low":
			cfg.ReasoningEffort = openai.ReasoningEffortLevelLow
			return
		case "medium":
			cfg.ReasoningEffort = openai.ReasoningEffortLevelMedium
			return
		case "high":
			cfg.ReasoningEffort = openai.ReasoningEffortLevelHigh
			return
		}
	}
	if cfg.ExtraFields == nil {
		cfg.ExtraFields = map[string]any{}
	}
	setDottedField(cfg.ExtraFields, param, parseParamValue(value))
}

// parseParamValue converts tier text to a typed JSON value (number, bool, object or string).
func parseParamValue(v string) any {
	if v == "true" {
		return true
	}
	if v == "false" {
		return false
	}
	if i, err := strconv.Atoi(v); err == nil {
		return i
	}
	if f, err := strconv.ParseFloat(v, 64); err == nil {
		return f
	}
	if strings.HasPrefix(v, "{") || strings.HasPrefix(v, "[") {
		var obj any
		if json.Unmarshal([]byte(v), &obj) == nil {
			return obj
		}
	}
	return v
}

func setDottedField(m map[string]any, path string, val any) {
	parts := strings.Split(path, ".")
	cur := m
	for i, p := range parts {
		if i == len(parts)-1 {
			cur[p] = val
			return
		}
		next, ok := cur[p].(map[string]any)
		if !ok {
			next = map[string]any{}
			cur[p] = next
		}
		cur = next
	}
}

// NewChatModel keeps compatibility for WorkflowEngine using active provider settings.
func NewChatModel(ctx context.Context, st *store.Store, defaults config.Config) (model.ToolCallingChatModel, store.AppSettings, error) {
	cm, meta, err := ResolveActiveModel(ctx, st, defaults, "", "", "")
	if meta.ModelID != "" {
		meta.Settings.LLMModel = meta.ModelID
	}
	return cm, meta.Settings, err
}

// FetchProviderModels queries /models (or Ollama /api/tags) and infers model capabilities.
func FetchProviderModels(ctx context.Context, adapter, rawBaseURL, apiKey string) ([]store.LLMModelConfig, error) {
	base := NormalizeOpenAIBaseURL(rawBaseURL)
	if base == "" {
		return nil, fmt.Errorf("请填写服务商 Base URL")
	}

	client := &http.Client{Timeout: 12 * time.Second}
	modelsURL := base + "/models"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, modelsURL, nil)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(apiKey) != "" {
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(apiKey))
	}

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode == 200 {
		var parsed struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		if err := json.Unmarshal(body, &parsed); err == nil && len(parsed.Data) > 0 {
			out := make([]store.LLMModelConfig, 0, len(parsed.Data))
			seen := map[string]bool{}
			for _, item := range parsed.Data {
				id := strings.TrimSpace(item.ID)
				if id == "" || seen[id] {
					continue
				}
				seen[id] = true
				out = append(out, inferModelDefaults(id))
			}
			sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
			return out, nil
		}
	}

	// Ollama native /api/tags fallback
	if strings.EqualFold(adapter, "ollama") {
		root := strings.TrimSuffix(base, "/v1")
		req2, _ := http.NewRequestWithContext(ctx, http.MethodGet, root+"/api/tags", nil)
		if resp2, err2 := client.Do(req2); err2 == nil {
			defer resp2.Body.Close()
			b2, _ := io.ReadAll(io.LimitReader(resp2.Body, 2<<20))
			var tags struct {
				Models []struct {
					Name string `json:"name"`
				} `json:"models"`
			}
			if json.Unmarshal(b2, &tags) == nil && len(tags.Models) > 0 {
				out := make([]store.LLMModelConfig, 0, len(tags.Models))
				for _, m := range tags.Models {
					out = append(out, inferModelDefaults(m.Name))
				}
				return out, nil
			}
		}
	}

	return nil, fmt.Errorf("获取模型失败（HTTP %d）：%s", resp.StatusCode, strings.TrimSpace(string(body)))
}

func TestProviderConnection(ctx context.Context, adapter, rawBaseURL, apiKey string) (int64, int, error) {
	t0 := time.Now()
	models, err := FetchProviderModels(ctx, adapter, rawBaseURL, apiKey)
	return time.Since(t0).Milliseconds(), len(models), err
}

func inferModelDefaults(id string) store.LLMModelConfig {
	low := strings.ToLower(id)
	vision := strings.Contains(low, "vision") ||
		strings.Contains(low, "vl") ||
		strings.Contains(low, "4o") ||
		strings.Contains(low, "gemini") ||
		strings.Contains(low, "claude-3") ||
		strings.Contains(low, "claude-4") ||
		strings.Contains(low, "flash")
	reasoning := strings.Contains(low, "reason") ||
		strings.Contains(low, "r1") ||
		strings.Contains(low, "o1") ||
		strings.Contains(low, "o3") ||
		strings.Contains(low, "o4") ||
		strings.Contains(low, "thinking") ||
		strings.Contains(low, "v4") ||
		strings.Contains(low, "2.5") ||
		strings.Contains(low, "pro")
	ctxWin := 128000
	if strings.Contains(low, "gemini") {
		ctxWin = 1000000
	} else if strings.Contains(low, "claude") || strings.Contains(low, "o3") || strings.Contains(low, "gpt-4.1") {
		ctxWin = 200000
	}
	effort := "off"
	if reasoning {
		effort = "medium"
	}
	return store.LLMModelConfig{
		ID:                id,
		Name:              id,
		Enabled:           true,
		SupportsVision:    vision,
		SupportsReasoning: reasoning,
		ReasoningEffort:   effort,
		MaxTokens:         8192,
		ContextWindow:     ctxWin,
	}
}
