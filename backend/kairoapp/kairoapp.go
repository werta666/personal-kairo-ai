package kairoapp

import (
	"context"

	"kairo/backend/internal/app"
	"kairo/backend/internal/config"
)

type Config = config.Config

func DefaultConfig() Config {
	return config.DefaultConfig()
}

type Server struct {
	inner *app.App
}

func Start(ctx context.Context, cfg Config, notify func(title, body string)) (*Server, string, error) {
	a, err := app.New(ctx, cfg, notify)
	if err != nil {
		return nil, "", err
	}
	addr, err := a.StartHTTP()
	if err != nil {
		_ = a.Stop(ctx)
		return nil, "", err
	}
	return &Server{inner: a}, addr, nil
}

func (s *Server) WorkspaceDir() string {
	return s.inner.Config.WorkspaceDir
}

func (s *Server) Stop(ctx context.Context) error {
	return s.inner.Stop(ctx)
}
