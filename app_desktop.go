package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"kairo/backend/kairoapp"
)

// DesktopApp exposes native desktop bridge methods and synchronized backend readiness to the React frontend.
type DesktopApp struct {
	ctx        context.Context
	server     *kairoapp.Server
	apiBaseURL string
	startErr   string
	cfg        kairoapp.Config

	readyOnce sync.Once
	readyCh   chan struct{}
}

func NewDesktopApp(cfg kairoapp.Config) *DesktopApp {
	return &DesktopApp{
		cfg:     cfg,
		readyCh: make(chan struct{}),
	}
}

func (d *DesktopApp) startup(ctx context.Context) {
	d.ctx = ctx
	go func() {
		defer d.readyOnce.Do(func() { close(d.readyCh) })

		srv, addr, err := kairoapp.Start(ctx, d.cfg, func(title, body string) {
			d.Notify(title, body)
		})
		if err != nil {
			d.startErr = err.Error()
			wailsRuntime.LogErrorf(ctx, "Kairo backend startup failed: %v", err)
			wailsRuntime.EventsEmit(ctx, "kairo:ready", map[string]string{"url": "", "error": d.startErr})
			return
		}
		d.server = srv
		d.apiBaseURL = addr
		wailsRuntime.EventsEmit(ctx, "kairo:ready", map[string]string{"url": addr, "error": ""})
	}()
}

func (d *DesktopApp) shutdown(_ context.Context) {
	if d.server != nil {
		shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = d.server.Stop(shutCtx)
	}
}

// GetAPIBaseURL waits for bundled PostgreSQL + HTTP backend startup before returning the local API URL.
func (d *DesktopApp) GetAPIBaseURL() string {
	select {
	case <-d.readyCh:
		return d.apiBaseURL
	case <-time.After(45 * time.Second):
		return d.apiBaseURL
	}
}

func (d *DesktopApp) GetStartError() string {
	select {
	case <-d.readyCh:
		return d.startErr
	default:
		return ""
	}
}

func (d *DesktopApp) WindowMinimise() {
	if d.ctx != nil {
		wailsRuntime.WindowMinimise(d.ctx)
	}
}

func (d *DesktopApp) WindowToggleMaximise() {
	if d.ctx != nil {
		wailsRuntime.WindowToggleMaximise(d.ctx)
	}
}

func (d *DesktopApp) WindowClose() {
	if d.ctx != nil {
		wailsRuntime.Quit(d.ctx)
	}
}

func (d *DesktopApp) OpenWorkspace() {
	dir := d.cfg.WorkspaceDir
	if d.server != nil {
		dir = d.server.WorkspaceDir()
	}
	switch runtime.GOOS {
	case "windows":
		_ = exec.Command("explorer", dir).Start()
	case "darwin":
		_ = exec.Command("open", dir).Start()
	default:
		_ = exec.Command("xdg-open", dir).Start()
	}
}

// dialogDefaultDir returns an existing absolute folder for native dialogs.
// Windows file dialogs can crash the whole process when DefaultDirectory is empty
// and the user cancels (corrupted ComDlg32 view state), so always pass a real path.
func (d *DesktopApp) dialogDefaultDir() string {
	candidates := []string{d.cfg.WorkspaceDir}
	if d.server != nil {
		candidates = append([]string{d.server.WorkspaceDir()}, candidates...)
	}
	if home, err := os.UserHomeDir(); err == nil {
		candidates = append(candidates, home)
	}
	for _, c := range candidates {
		if c == "" {
			continue
		}
		abs, err := filepath.Abs(c)
		if err != nil {
			continue
		}
		if info, err := os.Stat(abs); err == nil && info.IsDir() {
			return abs
		}
	}
	return "C:\\"
}

// PickFiles returns nil (not an error) when the user cancels.
func (d *DesktopApp) PickFiles() ([]string, error) {
	files, err := wailsRuntime.OpenMultipleFilesDialog(d.ctx, wailsRuntime.OpenDialogOptions{
		Title:            "选择要归档至 Kairo 资料库的文件",
		DefaultDirectory: d.dialogDefaultDir(),
	})
	if err != nil {
		return nil, nil
	}
	return files, nil
}

// PickDirectory returns "" (not an error) when the user cancels.
func (d *DesktopApp) PickDirectory(title string) (string, error) {
	if title == "" {
		title = "选择工作区目录"
	}
	dir, err := wailsRuntime.OpenDirectoryDialog(d.ctx, wailsRuntime.OpenDialogOptions{
		Title:                title,
		DefaultDirectory:     d.dialogDefaultDir(),
		CanCreateDirectories: true,
	})
	if err != nil {
		return "", nil
	}
	return dir, nil
}

func (d *DesktopApp) Notify(title, body string) {
	if d.ctx == nil {
		return
	}
	wailsRuntime.EventsEmit(d.ctx, "kairo:notify", map[string]string{
		"title": title,
		"body":  body,
	})
}
