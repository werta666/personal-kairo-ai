package store

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (s *Store) ListProviders(ctx context.Context) ([]LLMProvider, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, name, adapter, base_url, api_key, enabled, models, created_at, updated_at
		FROM llm_providers ORDER BY created_at ASC, id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]LLMProvider, 0)
	for rows.Next() {
		var p LLMProvider
		var mRaw []byte
		if err := rows.Scan(&p.ID, &p.Name, &p.Adapter, &p.BaseURL, &p.APIKey, &p.Enabled, &mRaw, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(mRaw, &p.Models)
		if p.Models == nil {
			p.Models = []LLMModelConfig{}
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) GetProvider(ctx context.Context, id string) (*LLMProvider, error) {
	var p LLMProvider
	var mRaw []byte
	err := s.Pool.QueryRow(ctx, `
		SELECT id, name, adapter, base_url, api_key, enabled, models, created_at, updated_at
		FROM llm_providers WHERE id = $1
	`, id).Scan(&p.ID, &p.Name, &p.Adapter, &p.BaseURL, &p.APIKey, &p.Enabled, &mRaw, &p.CreatedAt, &p.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(mRaw, &p.Models)
	if p.Models == nil {
		p.Models = []LLMModelConfig{}
	}
	return &p, nil
}

func (s *Store) UpsertProvider(ctx context.Context, p *LLMProvider) error {
	if p.ID == "" {
		p.ID = "prov-" + uuid.NewString()[:8]
	}
	if p.Adapter == "" {
		p.Adapter = "openai_compat"
	}
	if p.Models == nil {
		p.Models = []LLMModelConfig{}
	}
	mRaw, err := json.Marshal(p.Models)
	if err != nil {
		return err
	}
	return s.Pool.QueryRow(ctx, `
		INSERT INTO llm_providers (id, name, adapter, base_url, api_key, enabled, models, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, now())
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			adapter = EXCLUDED.adapter,
			base_url = EXCLUDED.base_url,
			api_key = EXCLUDED.api_key,
			enabled = EXCLUDED.enabled,
			models = EXCLUDED.models,
			updated_at = now()
		RETURNING created_at, updated_at
	`, p.ID, p.Name, p.Adapter, p.BaseURL, p.APIKey, p.Enabled, mRaw).Scan(&p.CreatedAt, &p.UpdatedAt)
}

func (s *Store) DeleteProvider(ctx context.Context, id string) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM llm_providers WHERE id = $1`, id)
	return err
}

func (s *Store) EnsureDefaultProviders(ctx context.Context) error {
	presets := []LLMProvider{
		{
			ID:      "custom-gateway",
			Name:    "第三方定制网关",
			Adapter: "openai_compat",
			BaseURL: "",
			APIKey:  "",
			Enabled: false,
			Models: []LLMModelConfig{
				{
					ID:                "deepseek-v4-flash",
					Name:              "deepseek-v4-flash",
					Enabled:           true,
					SupportsVision:    true,
					SupportsReasoning: true,
					ReasoningEffort:   "medium",
					MaxTokens:         8192,
					ContextWindow:     128000,
				},
			},
		},
		{
			ID:      "deepseek",
			Name:    "DeepSeek 官方",
			Adapter: "deepseek",
			BaseURL: "https://api.deepseek.com/v1",
			Enabled: true,
			Models: []LLMModelConfig{
				{ID: "deepseek-chat", Name: "DeepSeek Chat", Enabled: true, SupportsVision: false, SupportsReasoning: false, ReasoningEffort: "off", MaxTokens: 8192, ContextWindow: 128000},
				{ID: "deepseek-reasoner", Name: "DeepSeek Reasoner", Enabled: true, SupportsVision: false, SupportsReasoning: true, ReasoningEffort: "high", MaxTokens: 8192, ContextWindow: 128000},
			},
		},
		{
			ID:      "openai",
			Name:    "OpenAI",
			Adapter: "openai",
			BaseURL: "https://api.openai.com/v1",
			Enabled: false,
			Models: []LLMModelConfig{
				{ID: "gpt-4o", Name: "GPT-4o", Enabled: true, SupportsVision: true, SupportsReasoning: false, ReasoningEffort: "off", MaxTokens: 8192, ContextWindow: 128000},
				{ID: "o3-mini", Name: "o3-mini", Enabled: true, SupportsVision: false, SupportsReasoning: true, ReasoningEffort: "medium", MaxTokens: 16384, ContextWindow: 200000},
			},
		},
		{
			ID:      "gemini",
			Name:    "Google Gemini",
			Adapter: "gemini",
			BaseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
			Enabled: false,
			Models: []LLMModelConfig{
				{ID: "gemini-2.5-flash", Name: "Gemini 2.5 Flash", Enabled: true, SupportsVision: true, SupportsReasoning: true, ReasoningEffort: "medium", MaxTokens: 8192, ContextWindow: 1000000},
				{ID: "gemini-2.5-pro", Name: "Gemini 2.5 Pro", Enabled: true, SupportsVision: true, SupportsReasoning: true, ReasoningEffort: "high", MaxTokens: 16384, ContextWindow: 1000000},
			},
		},
		{
			ID:      "siliconflow",
			Name:    "硅基流动 SiliconFlow",
			Adapter: "openai_compat",
			BaseURL: "https://api.siliconflow.cn/v1",
			Enabled: false,
			Models:  []LLMModelConfig{},
		},
		{
			ID:      "ollama",
			Name:    "Ollama 本地模型",
			Adapter: "ollama",
			BaseURL: "http://127.0.0.1:11434/v1",
			Enabled: false,
			Models:  []LLMModelConfig{},
		},
	}

	for _, p := range presets {
		mRaw, _ := json.Marshal(p.Models)
		if _, err := s.Pool.Exec(ctx, `
			INSERT INTO llm_providers (id, name, adapter, base_url, api_key, enabled, models)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
			ON CONFLICT (id) DO NOTHING
		`, p.ID, p.Name, p.Adapter, p.BaseURL, p.APIKey, p.Enabled, mRaw); err != nil {
			return err
		}
	}
	return nil
}
