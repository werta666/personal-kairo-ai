package collector

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

const (
	maxSkillBundleFiles = 500
	maxSkillFileBytes   = 32 << 20
	maxSkillTotalBytes  = 64 << 20
)

// SkillFileInfo describes a companion file stored under workspace/skills/<id>/.
type SkillFileInfo struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
}

type skillBundleFile struct {
	RelPath string
	Data    []byte
	Mode    os.FileMode
}

type skillBundle struct {
	FallbackName  string
	ManifestBytes []byte
	SkillMDBytes  []byte
	Files         []skillBundleFile
}

func isIgnoredSkillSegment(seg string) bool {
	if seg == "" || seg == "." || seg == ".." {
		return true
	}
	low := strings.ToLower(seg)
	switch low {
	case "__macosx", ".ds_store", ".git", "__pycache__", "node_modules", ".pytest_cache", ".mypy_cache":
		return true
	}
	return strings.HasPrefix(seg, "._")
}

func cleanSkillRelPath(raw string) (string, error) {
	s := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	s = strings.TrimLeft(s, "/")
	if s == "" {
		return "", fmt.Errorf("文件路径不能为空")
	}
	cleaned := path.Clean(s)
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") || strings.HasPrefix(cleaned, "/") {
		return "", fmt.Errorf("非法路径: %s", raw)
	}
	for _, seg := range strings.Split(cleaned, "/") {
		if isIgnoredSkillSegment(seg) {
			return "", fmt.Errorf("跳过或非法的路径片段: %s", seg)
		}
	}
	return cleaned, nil
}

func isSkillMetaFile(relPath string) bool {
	low := strings.ToLower(relPath)
	return low == "manifest.yaml" || low == "manifest.yml" || low == "skill.md"
}

func isSkillRootMarkerBase(base string) bool {
	low := strings.ToLower(base)
	return low == "skill.md" || low == "manifest.yaml" || low == "manifest.yml"
}

func inferBundleRootPrefix(relPaths []string) (string, bool) {
	bestPrefix := ""
	bestDepth := 1 << 30
	found := false
	for _, p := range relPaths {
		if !isSkillRootMarkerBase(path.Base(p)) {
			continue
		}
		dir := path.Dir(p)
		if dir == "." {
			dir = ""
		}
		depth := 0
		if dir != "" {
			depth = strings.Count(dir, "/") + 1
		}
		if !found || depth < bestDepth || (depth == bestDepth && strings.EqualFold(path.Base(p), "skill.md")) {
			bestDepth = depth
			bestPrefix = dir
			found = true
		}
	}
	return bestPrefix, found
}

func stripBundlePrefix(relPath, prefix string) (string, bool) {
	if prefix == "" {
		return relPath, true
	}
	if relPath == prefix {
		return "", false
	}
	want := prefix + "/"
	if !strings.HasPrefix(relPath, want) {
		return "", false
	}
	return strings.TrimPrefix(relPath, want), true
}

func extractZipSkillBundle(fallbackName string, data []byte) (*skillBundle, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("解析压缩包失败: %w", err)
	}

	type rawEntry struct {
		file    *zip.File
		relPath string
	}
	var entries []rawEntry
	var candidatePaths []string
	for _, f := range zr.File {
		if f.FileInfo().IsDir() || f.Mode()&os.ModeSymlink != 0 {
			continue
		}
		cleaned, cErr := cleanSkillRelPath(f.Name)
		if cErr != nil {
			continue
		}
		entries = append(entries, rawEntry{file: f, relPath: cleaned})
		candidatePaths = append(candidatePaths, cleaned)
	}

	rootPrefix, ok := inferBundleRootPrefix(candidatePaths)
	if !ok {
		return nil, fmt.Errorf("压缩包中未找到 SKILL.md 或 manifest.yaml")
	}

	if rootPrefix != "" && strings.TrimSpace(fallbackName) == "" {
		fallbackName = path.Base(rootPrefix)
	}

	bundle := &skillBundle{FallbackName: fallbackName}
	var totalBytes int64
	seen := map[string]bool{}
	for _, e := range entries {
		subRel, inRoot := stripBundlePrefix(e.relPath, rootPrefix)
		if !inRoot || subRel == "" {
			continue
		}
		cleaned, cErr := cleanSkillRelPath(subRel)
		if cErr != nil || seen[cleaned] {
			continue
		}
		if len(bundle.Files) >= maxSkillBundleFiles {
			return nil, fmt.Errorf("技能包文件数量超过上限（%d）", maxSkillBundleFiles)
		}
		if e.file.UncompressedSize64 > uint64(maxSkillFileBytes) {
			return nil, fmt.Errorf("文件 %s 超过大小限制（32MB）", cleaned)
		}
		rc, oErr := e.file.Open()
		if oErr != nil {
			continue
		}
		b, rErr := io.ReadAll(io.LimitReader(rc, maxSkillFileBytes+1))
		_ = rc.Close()
		if rErr != nil {
			return nil, fmt.Errorf("读取文件 %s 失败: %w", cleaned, rErr)
		}
		if int64(len(b)) > maxSkillFileBytes {
			return nil, fmt.Errorf("文件 %s 超过大小限制（32MB）", cleaned)
		}
		totalBytes += int64(len(b))
		if totalBytes > maxSkillTotalBytes {
			return nil, fmt.Errorf("技能包解压总大小超过限制（64MB）")
		}
		seen[cleaned] = true

		low := strings.ToLower(cleaned)
		switch low {
		case "manifest.yaml", "manifest.yml":
			bundle.ManifestBytes = b
		case "skill.md":
			bundle.SkillMDBytes = b
		default:
			mode := os.FileMode(0o644)
			if e.file.Mode()&0o111 != 0 || strings.HasSuffix(low, ".sh") {
				mode = 0o755
			}
			bundle.Files = append(bundle.Files, skillBundleFile{
				RelPath: cleaned,
				Data:    b,
				Mode:    mode,
			})
		}
	}

	if len(bundle.ManifestBytes) == 0 && len(bundle.SkillMDBytes) == 0 {
		return nil, fmt.Errorf("压缩包中未找到 SKILL.md 或 manifest.yaml")
	}
	return bundle, nil
}

func extractFileMapSkillBundle(fallbackName string, rawFiles map[string][]byte) (*skillBundle, error) {
	type rawEntry struct {
		relPath string
		data    []byte
	}
	var entries []rawEntry
	var candidatePaths []string
	for rawPath, data := range rawFiles {
		cleaned, cErr := cleanSkillRelPath(rawPath)
		if cErr != nil {
			continue
		}
		entries = append(entries, rawEntry{relPath: cleaned, data: data})
		candidatePaths = append(candidatePaths, cleaned)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].relPath < entries[j].relPath })

	rootPrefix, ok := inferBundleRootPrefix(candidatePaths)
	if !ok {
		return nil, fmt.Errorf("所选文件夹中未找到 SKILL.md 或 manifest.yaml")
	}
	if rootPrefix != "" && strings.TrimSpace(fallbackName) == "" {
		fallbackName = path.Base(rootPrefix)
	}

	bundle := &skillBundle{FallbackName: fallbackName}
	var totalBytes int64
	seen := map[string]bool{}
	for _, e := range entries {
		subRel, inRoot := stripBundlePrefix(e.relPath, rootPrefix)
		if !inRoot || subRel == "" {
			continue
		}
		cleaned, cErr := cleanSkillRelPath(subRel)
		if cErr != nil || seen[cleaned] {
			continue
		}
		if len(bundle.Files) >= maxSkillBundleFiles {
			return nil, fmt.Errorf("技能文件数量超过上限（%d）", maxSkillBundleFiles)
		}
		if int64(len(e.data)) > maxSkillFileBytes {
			return nil, fmt.Errorf("文件 %s 超过大小限制（32MB）", cleaned)
		}
		totalBytes += int64(len(e.data))
		if totalBytes > maxSkillTotalBytes {
			return nil, fmt.Errorf("技能总大小超过限制（64MB）")
		}
		seen[cleaned] = true

		low := strings.ToLower(cleaned)
		switch low {
		case "manifest.yaml", "manifest.yml":
			bundle.ManifestBytes = e.data
		case "skill.md":
			bundle.SkillMDBytes = e.data
		default:
			mode := os.FileMode(0o644)
			if strings.HasSuffix(low, ".sh") {
				mode = 0o755
			}
			bundle.Files = append(bundle.Files, skillBundleFile{
				RelPath: cleaned,
				Data:    e.data,
				Mode:    mode,
			})
		}
	}

	if len(bundle.ManifestBytes) == 0 && len(bundle.SkillMDBytes) == 0 {
		return nil, fmt.Errorf("所选文件夹中未找到 SKILL.md 或 manifest.yaml")
	}
	return bundle, nil
}

func hasSkillMarkerInDir(dir string) bool {
	for _, name := range []string{"SKILL.md", "skill.md", "manifest.yaml", "manifest.yml"} {
		if info, err := os.Stat(filepath.Join(dir, name)); err == nil && !info.IsDir() {
			return true
		}
	}
	return false
}

func collectLocalDirSkillBundle(srcDir string) (*skillBundle, string, error) {
	info, err := os.Stat(srcDir)
	if err != nil || !info.IsDir() {
		return nil, "", fmt.Errorf("无效的本地技能目录: %s", srcDir)
	}

	skillRoot := srcDir
	if !hasSkillMarkerInDir(skillRoot) {
		entries, rErr := os.ReadDir(srcDir)
		if rErr == nil {
			var subCandidates []string
			for _, e := range entries {
				if !e.IsDir() || isIgnoredSkillSegment(e.Name()) || strings.HasPrefix(e.Name(), ".") {
					continue
				}
				sub := filepath.Join(srcDir, e.Name())
				if hasSkillMarkerInDir(sub) {
					subCandidates = append(subCandidates, sub)
				}
			}
			if len(subCandidates) == 1 {
				skillRoot = subCandidates[0]
			}
		}
	}

	bundle := &skillBundle{FallbackName: filepath.Base(skillRoot)}
	var totalBytes int64
	err = filepath.WalkDir(skillRoot, func(p string, d fs.DirEntry, wErr error) error {
		if wErr != nil || p == skillRoot {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			if isIgnoredSkillSegment(d.Name()) || strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		rel, rErr := filepath.Rel(skillRoot, p)
		if rErr != nil {
			return nil
		}
		cleaned, cErr := cleanSkillRelPath(filepath.ToSlash(rel))
		if cErr != nil {
			return nil
		}
		if len(bundle.Files) >= maxSkillBundleFiles {
			return fmt.Errorf("技能目录文件数量超过上限（%d）", maxSkillBundleFiles)
		}
		fi, sErr := d.Info()
		if sErr != nil {
			return nil
		}
		if fi.Size() > maxSkillFileBytes {
			return fmt.Errorf("文件 %s 超过大小限制（32MB）", cleaned)
		}
		b, readErr := os.ReadFile(p)
		if readErr != nil {
			return readErr
		}
		totalBytes += int64(len(b))
		if totalBytes > maxSkillTotalBytes {
			return fmt.Errorf("技能目录总大小超过限制（64MB）")
		}

		low := strings.ToLower(cleaned)
		switch low {
		case "manifest.yaml", "manifest.yml":
			bundle.ManifestBytes = b
		case "skill.md":
			bundle.SkillMDBytes = b
		default:
			mode := os.FileMode(0o644)
			if fi.Mode()&0o111 != 0 || strings.HasSuffix(low, ".sh") {
				mode = 0o755
			}
			bundle.Files = append(bundle.Files, skillBundleFile{
				RelPath: cleaned,
				Data:    b,
				Mode:    mode,
			})
		}
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	if len(bundle.ManifestBytes) == 0 && len(bundle.SkillMDBytes) == 0 {
		return nil, "", fmt.Errorf("目录中未找到 SKILL.md 或 manifest.yaml")
	}
	return bundle, skillRoot, nil
}

func writeSkillBundleFiles(dstDir string, files []skillBundleFile) error {
	absDst, err := filepath.Abs(dstDir)
	if err != nil {
		return err
	}
	for _, f := range files {
		cleaned, cErr := cleanSkillRelPath(f.RelPath)
		if cErr != nil || isSkillMetaFile(cleaned) {
			continue
		}
		target := filepath.Clean(filepath.Join(absDst, filepath.FromSlash(cleaned)))
		relCheck, relErr := filepath.Rel(absDst, target)
		if relErr != nil || relCheck == "." || strings.HasPrefix(relCheck, "..") || filepath.IsAbs(relCheck) {
			return fmt.Errorf("非法目标路径: %s", f.RelPath)
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		mode := f.Mode
		if mode == 0 {
			mode = 0o644
		}
		if err := os.WriteFile(target, f.Data, mode); err != nil {
			return err
		}
	}
	return nil
}

func listSkillFiles(skillDir string) []SkillFileInfo {
	var out []SkillFileInfo
	_ = filepath.WalkDir(skillDir, func(p string, d fs.DirEntry, wErr error) error {
		if wErr != nil || p == skillDir {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			if isIgnoredSkillSegment(d.Name()) || strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		rel, rErr := filepath.Rel(skillDir, p)
		if rErr != nil {
			return nil
		}
		cleaned, cErr := cleanSkillRelPath(filepath.ToSlash(rel))
		if cErr != nil || isSkillMetaFile(cleaned) {
			return nil
		}
		fi, err := d.Info()
		if err != nil {
			return nil
		}
		out = append(out, SkillFileInfo{
			Path: cleaned,
			Size: fi.Size(),
		})
		return nil
	})
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out
}
