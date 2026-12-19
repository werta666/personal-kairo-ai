package store

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"

	"kairo/backend/internal/config"
)

func (s *Store) GetSettings(ctx context.Context, defaults config.Config) (AppSettings, error) {
	out := AppSettings{
		LLMBaseURL:         defaults.LLMBaseURL,
		LLMAPIKey:          defaults.LLMAPIKey,
		LLMModel:           defaults.LLMModel,
		ActiveProviderID:   "custom-gateway",
		ActiveModelID:      "deepseek-v4-flash",
		ReasoningEffort:    "medium",
		HarnessAutoPropose: true,
		Theme:              "dark",
		WorkspaceDir:       defaults.WorkspaceDir,
		SearchEnabled:      true,
		SearchEngine:       "auto",
		SearchAutoIntent:   true,
	}
	var raw []byte
	err := s.Pool.QueryRow(ctx, `SELECT value FROM app_settings WHERE key = 'core'`).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	var saved AppSettings
	if err := json.Unmarshal(raw, &saved); err == nil {
		if saved.LLMBaseURL != "" {
			out.LLMBaseURL = saved.LLMBaseURL
		}
		if saved.LLMAPIKey != "" {
			out.LLMAPIKey = saved.LLMAPIKey
		}
		if saved.LLMModel != "" {
			out.LLMModel = saved.LLMModel
		}
		// If caller explicitly saved an API key without ActiveProviderID, respect direct endpoint.
		if saved.ActiveProviderID != "" {
			out.ActiveProviderID = saved.ActiveProviderID
		} else if saved.LLMAPIKey != "" {
			out.ActiveProviderID = ""
		}
		if saved.ActiveModelID != "" {
			out.ActiveModelID = saved.ActiveModelID
		}
		if saved.ReasoningEffort != "" {
			out.ReasoningEffort = saved.ReasoningEffort
		}
		out.HarnessAutoPropose = saved.HarnessAutoPropose
		if saved.Theme != "" {
			out.Theme = saved.Theme
		}
		// 系统提示词允许被清空，所以无条件回填。
		out.SystemPrompt = saved.SystemPrompt
		var rawMap map[string]json.RawMessage
		_ = json.Unmarshal(raw, &rawMap)
		if _, ok := rawMap["search_enabled"]; ok {
			out.SearchEnabled = saved.SearchEnabled
		}
		if _, ok := rawMap["search_auto_intent"]; ok {
			out.SearchAutoIntent = saved.SearchAutoIntent
		}
		if saved.SearchEngine != "" {
			out.SearchEngine = saved.SearchEngine
		}
		out.SearchSearxngURL = saved.SearchSearxngURL
		out.SearchTavilyKey = saved.SearchTavilyKey
		out.SearchExaKey = saved.SearchExaKey
		out.SearchYouKey = saved.SearchYouKey
	}
	return out, nil
}

func (s *Store) SaveSettings(ctx context.Context, st AppSettings) error {
	raw, err := json.Marshal(st)
	if err != nil {
		return err
	}
	_, err = s.Pool.Exec(ctx, `
		INSERT INTO app_settings (key, value, updated_at)
		VALUES ('core', $1, now())
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
	`, raw)
	return err
}
