package harness

import (
	"fmt"
	"regexp"
	"strings"
)

var validPluginIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9\-]{1,48}$`)

var validIdentRe = regexp.MustCompile(`^[a-z][a-z0-9_]{1,32}$`)

var allowedPermissions = map[string]bool{
	"records:rw":     true,
	"tables:rw":      true,
	"vault:read":     true,
	"calendar:write": true,
	"script:exec":    true,
}

var allowedUIBlocks = map[string]bool{
	"kpi_grid":      true,
	"data_table":    true,
	"record_form":   true,
	"markdown_card": true,
	"action_bar":    true,
	"html_widget":   true,
}

var allowedColumnTypes = map[string]bool{
	"text": true, "int": true, "number": true, "bool": true, "date": true, "timestamptz": true, "json": true,
}

type QualityReport struct {
	Score    int      `json:"score"`
	Warnings []string `json:"warnings"`
	Errors   []string `json:"errors"`
}

// ValidateWithReport checks structural, security, and UX completeness of a Harness plugin.
func ValidateWithReport(spec *PluginSpec) QualityReport {
	rep := QualityReport{Score: 100, Warnings: []string{}, Errors: []string{}}
	spec.ID = strings.TrimSpace(strings.ToLower(spec.ID))
	if !validPluginIDRe.MatchString(spec.ID) {
		rep.Errors = append(rep.Errors, fmt.Sprintf("invalid plugin id %q: use lowercase alphanumeric and hyphens (2-49 chars)", spec.ID))
	}
	if strings.TrimSpace(spec.Name) == "" {
		rep.Errors = append(rep.Errors, "plugin name is required")
	}
	if strings.TrimSpace(spec.Description) == "" {
		rep.Warnings = append(rep.Warnings, "建议补充模块描述以便检索与维护")
		rep.Score -= 5
	}
	if spec.Version == "" {
		spec.Version = "1.0.0"
	}
	if spec.Icon == "" {
		spec.Icon = "Sparkles"
	}
	for _, perm := range spec.Permissions {
		if !allowedPermissions[perm] {
			rep.Errors = append(rep.Errors, fmt.Sprintf("unsupported permission %q", perm))
		}
		if perm == "script:exec" {
			rep.Warnings = append(rep.Warnings, "包含 script:exec 本地脚本执行权限，审批前请确认命令安全")
			rep.Score -= 10
		}
	}
	if len(spec.UISchema) == 0 {
		rep.Warnings = append(rep.Warnings, "未定义 ui_schema 视图块，侧边栏将无法渲染界面")
		rep.Score -= 20
	}
	for idx, blk := range spec.UISchema {
		if !allowedUIBlocks[blk.Type] {
			rep.Errors = append(rep.Errors, fmt.Sprintf("unsupported UI block type %q", blk.Type))
			continue
		}
		switch blk.Type {
		case "data_table":
			if len(blk.Columns) == 0 {
				rep.Warnings = append(rep.Warnings, fmt.Sprintf("UI 块 #%d (data_table) 缺少 columns 列定义", idx+1))
				rep.Score -= 10
			}
		case "record_form":
			if len(blk.Fields) == 0 {
				rep.Warnings = append(rep.Warnings, fmt.Sprintf("UI 块 #%d (record_form) 缺少 fields 表单字段", idx+1))
				rep.Score -= 10
			}
		case "kpi_grid":
			if len(blk.Metrics) == 0 {
				rep.Warnings = append(rep.Warnings, fmt.Sprintf("UI 块 #%d (kpi_grid) 缺少 metrics 指标", idx+1))
				rep.Score -= 5
			}
		case "html_widget":
			if strings.TrimSpace(blk.HTML) == "" {
				rep.Warnings = append(rep.Warnings, fmt.Sprintf("UI 块 #%d (html_widget) 缺少 html 内容", idx+1))
				rep.Score -= 10
			} else {
				low := strings.ToLower(blk.HTML)
				for _, bad := range []string{"parent.document", "window.top", "top.location", "document.cookie"} {
					if strings.Contains(low, bad) {
						rep.Errors = append(rep.Errors, fmt.Sprintf("html_widget 块 #%d 包含禁止的宿主页越权访问: %s", idx+1, bad))
					}
				}
				if strings.Contains(low, "eval(") || strings.Contains(low, "new function(") {
					rep.Warnings = append(rep.Warnings, fmt.Sprintf("html_widget 块 #%d 含动态代码执行（eval/new Function），审批前请确认来源", idx+1))
					rep.Score -= 15
				}
				if strings.Contains(low, "<script src=\"http") || strings.Contains(low, "<script src='http") {
					rep.Warnings = append(rep.Warnings, fmt.Sprintf("html_widget 块 #%d 引用外部脚本 CDN，离线环境可能不可用", idx+1))
					rep.Score -= 10
				}
				if strings.Count(low, "<script") != strings.Count(low, "</script>") {
					rep.Warnings = append(rep.Warnings, fmt.Sprintf("html_widget 块 #%d 的 <script> 标签可能未成对闭合", idx+1))
					rep.Score -= 10
				}
			}
		}
	}
	for _, tbl := range spec.Tables {
		tName := strings.TrimSpace(strings.ToLower(tbl.Name))
		if !validIdentRe.MatchString(tName) {
			rep.Errors = append(rep.Errors, fmt.Sprintf("invalid table name %q: use lowercase letters, digits, underscores (2-33 chars)", tbl.Name))
		}
		for _, col := range tbl.Columns {
			cName := strings.TrimSpace(strings.ToLower(col.Name))
			if !validIdentRe.MatchString(cName) || cName == "id" || cName == "created_at" || cName == "updated_at" {
				rep.Errors = append(rep.Errors, fmt.Sprintf("invalid column name %q in table %q", col.Name, tbl.Name))
			}
			ct := strings.TrimSpace(strings.ToLower(col.Type))
			if ct != "" && !allowedColumnTypes[ct] {
				rep.Errors = append(rep.Errors, fmt.Sprintf("unsupported column type %q in %s.%s", col.Type, tbl.Name, col.Name))
			}
		}
	}
	for _, act := range spec.Actions {
		if strings.TrimSpace(act.Name) == "" {
			rep.Errors = append(rep.Errors, "action name cannot be empty")
		}
		if act.Type == "script" {
			hasPerm := false
			for _, p := range spec.Permissions {
				if p == "script:exec" {
					hasPerm = true
					break
				}
			}
			if !hasPerm {
				rep.Errors = append(rep.Errors, fmt.Sprintf("script action %q requires permission script:exec", act.Name))
			}
			for _, arg := range act.Command {
				if strings.Contains(arg, "..") {
					rep.Errors = append(rep.Errors, fmt.Sprintf("script argument %q cannot contain '..'", arg))
				}
			}
		}
	}
	if len(rep.Errors) > 0 {
		rep.Score = 0
	} else if rep.Score < 0 {
		rep.Score = 0
	}
	return rep
}

// ValidateSpec enforces structural and safety rules before a plugin enters staging or active state.
func ValidateSpec(spec *PluginSpec) error {
	rep := ValidateWithReport(spec)
	if len(rep.Errors) > 0 {
		return fmt.Errorf("%s", strings.Join(rep.Errors, "; "))
	}
	return nil
}
