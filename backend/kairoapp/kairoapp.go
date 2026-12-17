package kairoapp

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"

	"kairo/backend/internal/app"
	"kairo/backend/internal/config"
)

type Config = config.Config

// ImportedDoc 是本地文件导入资料库后返回给前端的精简文档信息。
type ImportedDoc struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	RelPath string `json:"rel_path"`
	Kind    string `json:"kind"`
}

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

// ImportLocalFiles 把桌面端文件选择器选中的本地文件逐个归档进 workspace/library（或指定文件夹）并立即建立索引。
// 这样前端不需要用 HTML file input 打开系统文件对话框（该方式在部分 Windows/WebView2 环境会闪退），
// 而是统一走 Wails 原生对话框（自带安全的默认目录参数）。
func (s *Server) ImportLocalFiles(ctx context.Context, paths []string, folder string) ([]ImportedDoc, error) {
	// 支持直接拖入文件夹：展开其中的文件（最多 50 个），跳过隐藏文件与 Office 临时文件。
	var files []string
	for _, p := range paths {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		files = append(files, collectLocalFiles(p, 50-len(files))...)
		if len(files) >= 50 {
			break
		}
	}

	out := make([]ImportedDoc, 0, len(files))
	for _, p := range files {
		f, err := os.Open(p)
		if err != nil {
			continue
		}
		doc, err := s.inner.Vault.ArchiveUpload(ctx, folder, filepath.Base(p), f)
		_ = f.Close()
		if err != nil || doc == nil {
			continue
		}
		out = append(out, ImportedDoc{ID: doc.ID.String(), Title: doc.Title, RelPath: doc.RelPath, Kind: doc.Kind})
	}
	if len(out) == 0 && len(paths) > 0 {
		return out, fmt.Errorf("没有可导入的文件")
	}
	return out, nil
}

// collectLocalFiles 把单个文件或文件夹展开成待导入的文件路径列表（最多 max 个）。
func collectLocalFiles(p string, max int) []string {
	if max <= 0 {
		return nil
	}
	info, err := os.Stat(p)
	if err != nil {
		return nil
	}
	if !info.IsDir() {
		return []string{p}
	}
	var files []string
	_ = filepath.WalkDir(p, func(path string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") || strings.HasPrefix(name, "~$") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		files = append(files, path)
		if len(files) >= max {
			return filepath.SkipAll
		}
		return nil
	})
	return files
}

// ResolveOutputPath 根据产出记录 ID 解析磁盘上的绝对路径（相对路径以工作区根目录为基准）。
func (s *Server) ResolveOutputPath(ctx context.Context, outputID string) (string, error) {
	id, err := uuid.Parse(strings.TrimSpace(outputID))
	if err != nil {
		return "", fmt.Errorf("无效的产物编号")
	}
	rec, err := s.inner.Store.GetOutput(ctx, id)
	if err != nil {
		return "", err
	}
	if rec == nil {
		return "", fmt.Errorf("产物记录不存在")
	}
	abs := rec.RelPath
	if !filepath.IsAbs(abs) {
		abs = filepath.Join(s.inner.Config.WorkspaceDir, filepath.FromSlash(abs))
	}
	return filepath.Clean(abs), nil
}

// ReadImageDataURL 读取本地图片并转成 data URL 供前端预览与视觉模型使用。
// 限制 10MB，避免超大图片导致的 WebView2 内存压力或模型请求体过大。
func (s *Server) ReadImageDataURL(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	const maxImageBytes = 10 << 20
	if info.Size() > maxImageBytes {
		return "", fmt.Errorf("图片超过 10MB，请压缩后再上传")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	mimeType := mimeByImageExt(filepath.Ext(path))
	if mimeType == "" {
		mimeType = http.DetectContentType(data)
	}
	return "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}

func mimeByImageExt(ext string) string {
	switch strings.ToLower(ext) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".bmp":
		return "image/bmp"
	default:
		return ""
	}
}

func (s *Server) Stop(ctx context.Context) error {
	return s.inner.Stop(ctx)
}
