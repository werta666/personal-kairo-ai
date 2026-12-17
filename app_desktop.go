package main

import (
	"context"
	"fmt"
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

// ImportLocalFiles 接收 PickFiles 返回的本地路径列表，归档进资料库并返回可直接附加到对话的文档信息。
// folder 为空或非法时后端会默认归档到 library/。
func (d *DesktopApp) ImportLocalFiles(paths []string, folder string) ([]kairoapp.ImportedDoc, error) {
	if d.server == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	return d.server.ImportLocalFiles(ctx, paths, folder)
}

// ReadImageDataURL 读取本地图片并返回 data URL，供对话界面预览与识别。
func (d *DesktopApp) ReadImageDataURL(path string) (string, error) {
	if d.server == nil {
		return "", nil
	}
	return d.server.ReadImageDataURL(path)
}

// RevealOutputFolder 直接打开该产出文件所属的产出文件夹（不依赖 /select 选文件，避免 explorer 解析异常乱开目录）。
func (d *DesktopApp) RevealOutputFolder(outputID string) error {
	if d.server == nil {
		return fmt.Errorf("后端服务尚未就绪")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	abs, err := d.server.ResolveOutputPath(ctx, outputID)
	if err != nil {
		return err
	}
	dir := filepath.Dir(abs)
	if info, statErr := os.Stat(abs); statErr == nil && info.IsDir() {
		dir = abs
	}
	if info, statErr := os.Stat(dir); statErr != nil || !info.IsDir() {
		return fmt.Errorf("产出文件夹不存在：%s", dir)
	}
	switch runtime.GOOS {
	case "windows":
		// 使用 explorer.exe 绝对路径并把文件夹作为普通参数传入，行为最稳定。
		explorer := "explorer.exe"
		for _, env := range []string{"SystemRoot", "WINDIR"} {
			root := os.Getenv(env)
			if root == "" {
				continue
			}
			candidate := filepath.Join(root, "explorer.exe")
			if _, statErr := os.Stat(candidate); statErr == nil {
				explorer = candidate
				break
			}
		}
		return exec.Command(explorer, dir).Start()
	case "darwin":
		return exec.Command("open", dir).Start()
	default:
		return exec.Command("xdg-open", dir).Start()
	}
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
