package config

import (
	"os"
	"path/filepath"
	"strconv"
)

// Config holds runtime settings for the Kairo backend server.
type Config struct {
	Host         string
	Port         int
	WorkspaceDir string
	DatabaseURL  string
	PGPort       uint32
	LLMBaseURL   string
	LLMAPIKey    string
	LLMModel     string
}

// DefaultConfig returns sensible defaults, respecting environment overrides
// and resolving the workspace relative to cwd or executable path.
func DefaultConfig() Config {
	ws := os.Getenv("KAIRO_WORKSPACE")
	if ws == "" {
		ws = resolveWorkspaceDir()
	}
	port := 18920
	if p, err := strconv.Atoi(os.Getenv("KAIRO_PORT")); err == nil && p > 0 {
		port = p
	}
	pgPort := uint32(15432)
	if p, err := strconv.Atoi(os.Getenv("KAIRO_PG_PORT")); err == nil && p > 0 {
		pgPort = uint32(p)
	}
	return Config{
		Host:         envOr("KAIRO_HOST", "127.0.0.1"),
		Port:         port,
		WorkspaceDir: ws,
		DatabaseURL:  os.Getenv("DATABASE_URL"),
		PGPort:       pgPort,
		LLMBaseURL:   envOr("KAIRO_LLM_BASE_URL", "https://api.deepseek.com/v1"),
		LLMAPIKey:    os.Getenv("KAIRO_LLM_API_KEY"),
		LLMModel:     envOr("KAIRO_LLM_MODEL", "deepseek-chat"),
	}
}

func resolveWorkspaceDir() string {
	var candidates []string
	if wd, err := os.Getwd(); err == nil {
		candidates = append(candidates, filepath.Join(wd, "workspace"))
	}
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		candidates = append(candidates,
			filepath.Join(exeDir, "workspace"),
			filepath.Clean(filepath.Join(exeDir, "..", "..", "workspace")),
		)
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && info.IsDir() {
			return c
		}
	}
	if exe, err := os.Executable(); err == nil {
		return filepath.Join(filepath.Dir(exe), "workspace")
	}
	wd, _ := os.Getwd()
	return filepath.Join(wd, "workspace")
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
