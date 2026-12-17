package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"kairo/backend/internal/app"
	"kairo/backend/internal/config"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cfg := config.DefaultConfig()
	application, err := app.New(ctx, cfg, func(title, body string) {
		log.Printf("[NOTIFY] %s: %s", title, body)
	})
	if err != nil {
		log.Fatalf("kairo init failed: %v", err)
	}

	addr, err := application.StartHTTP()
	if err != nil {
		log.Fatalf("kairo http start failed: %v", err)
	}
	fmt.Printf("Kairo backend listening at %s (workspace: %s)\n", addr, cfg.WorkspaceDir)

	<-ctx.Done()
	shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := application.Stop(shutCtx); err != nil {
		log.Printf("shutdown warning: %v", err)
	}
}
