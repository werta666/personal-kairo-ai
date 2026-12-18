package app

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"time"

	"github.com/google/uuid"

	"kairo/backend/internal/store"
)

// SeedWorkspace creates helpful initial files on first run when directories are empty.
func SeedWorkspace(ctx context.Context, workspaceDir string, st *store.Store) {
	_ = st.EnsureDefaultWorkspace(ctx, filepath.ToSlash(workspaceDir))
	_ = st.EnsureDefaultProviders(ctx)
	memDir := filepath.Join(workspaceDir, "memory")
	if isEmptyDir(memDir) {
		_ = os.MkdirAll(memDir, 0o755)
		_ = os.WriteFile(filepath.Join(memDir, "欢迎使用 Kairo.md"), []byte(`---
tags:
  - 指南
  - Kairo
---

# 欢迎使用 Kairo

Kairo 是你的轻量本地知识库、工作节奏与自动化工作台：

1. **资料与记忆库**：所有文档保存在本地，支持类似 Obsidian 的 `+"`[[双链]]`"+` 与反向链接。参考 [[Q4 经营复盘框架]] 与 [[周报撰写规范]]。
2. **工作日历**：设置人工提醒或定时自动检查 Skill。
3. **技能与收集**：把所需文件拖入软件，槽位集齐即自动触发 Eino 工作流生成报表至产出区。
4. **Harness 模块化扩展**：可在右侧对话让 AI 帮你新增自定义功能入口，审批后零重启生效。
`), 0o644)

		_ = os.WriteFile(filepath.Join(memDir, "Q4 经营复盘框架.md"), []byte(`---
tags:
  - 复盘
  - 经营
---

# Q4 经营复盘框架

- 核心指标：营收增速、毛利率、客户留存率
- 关联规范：[[周报撰写规范]]
- 返回导航：[[欢迎使用 Kairo]]
`), 0o644)

		_ = os.WriteFile(filepath.Join(memDir, "周报撰写规范.md"), []byte(`---
tags:
  - 周报
  - 规范
---

# 周报撰写规范

每次周报需包含：
1. 本周核心产出与关键数字
2. 风险项与阻塞问题
3. 下周行动计划与负责人

参见 [[Q4 经营复盘框架]]。
`), 0o644)
	}

	skillDir := filepath.Join(workspaceDir, "skills", "weekly-ops-report")
	if _, err := os.Stat(filepath.Join(skillDir, "manifest.yaml")); os.IsNotExist(err) {
		_ = os.MkdirAll(skillDir, 0o755)
		_ = os.WriteFile(filepath.Join(skillDir, "manifest.yaml"), []byte(`id: weekly-ops-report
name: 周度经营分析报表
description: 集齐「销售明细表」与「运营周记」后，自动运行 Eino Workflow 输出周报至产出区
trigger:
  mode: auto_when_full
  cycle: weekly
enabled: true
slots:
  - key: sales_sheet
    label: 销售明细表 (.xlsx / .xls / .csv)
    required: true
    source: file
    match:
      ext: [".xlsx", ".xls", ".csv"]
      name_contains: ["销售", "sales", "周报"]
  - key: ops_notes
    label: 运营周记 (.md / .docx / .txt)
    required: true
    source: file
    match:
      ext: [".md", ".docx", ".txt"]
      name_contains: ["运营", "ops", "周记", "总结"]
  - key: review_memory
    label: 复盘规范（记忆库自动关联）
    required: false
    source: memory
    match:
      tag: 周报
workflow:
  steps:
    - id: extract_metrics
      title: 关键指标提炼
      instruction: 从销售表与运营周记中提取本周核心业务指标、环比变化与重点事件。
    - id: compose_report
      title: 经营报表撰写
      instruction: 结合《周报撰写规范》输出结论先行、带行动建议的周度经营分析报表。
output:
  formats: ["md", "html", "docx"]
  dir: outputs/weekly-ops-report
`), 0o644)

		_ = os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte(`---
name: weekly-ops-report
description: 集齐销售明细表与运营周记后自动生成周度经营分析报表
---

# 周度经营分析报表执行规范

1. 提炼关键数值与变化趋势（严禁编造原始文件中没有的数据）。
2. 总结本周重点进展、异常项与下周优先事项。
3. 以清晰的 Apple 极简结构化 Markdown 呈现。
`), 0o644)
	}

	pluginDir := filepath.Join(workspaceDir, "harness", "plugins", "contract-tracker")
	if _, err := os.Stat(filepath.Join(pluginDir, "plugin.json")); os.IsNotExist(err) {
		_ = os.MkdirAll(pluginDir, 0o755)
		_ = os.WriteFile(filepath.Join(pluginDir, "plugin.json"), []byte(`{
  "id": "contract-tracker",
  "name": "合同与事项追踪",
  "description": "示例 Harness 动态扩展模块：演示 AI 生成的可视化入口、表单与隔离数据表",
  "icon": "FileCheck2",
  "version": "1.0.0",
  "sidebar_entry": true,
  "permissions": ["records:rw"],
  "ui_schema": [
    {
      "type": "kpi_grid",
      "title": "概览指标",
      "collection": "contracts",
      "metrics": [
        { "label": "追踪总数", "agg": "count", "tone": "blue" },
        { "label": "待续签", "agg": "count_where", "field": "status", "equals": "待续签", "tone": "amber" },
        { "label": "已归档", "agg": "count_where", "field": "status", "equals": "已归档", "tone": "green" }
      ]
    },
    {
      "type": "record_form",
      "title": "快速登记",
      "collection": "contracts",
      "fields": [
        { "key": "title", "label": "合同 / 事项名称", "type": "text", "required": true },
        { "key": "owner", "label": "对接人", "type": "text" },
        { "key": "due_date", "label": "到期日", "type": "date" },
        { "key": "status", "label": "状态", "type": "select", "options": ["进行中", "待续签", "已归档"] }
      ]
    },
    {
      "type": "data_table",
      "title": "台账明细",
      "collection": "contracts",
      "columns": [
        { "key": "title", "label": "名称", "type": "text" },
        { "key": "owner", "label": "对接人", "type": "text" },
        { "key": "due_date", "label": "到期日", "type": "date" },
        { "key": "status", "label": "状态", "type": "badge" }
      ]
    }
  ],
  "actions": [
    {
      "name": "add_contract",
      "description": "新增一条合同或事项追踪记录",
      "type": "record_upsert",
      "collection": "contracts"
    }
  ]
}`), 0o644)

		seedRec := &store.PluginRecord{
			ID:         uuid.New(),
			PluginID:   "contract-tracker",
			Collection: "contracts",
			Data:       json.RawMessage(`{"title":"云帆智能年度服务协议","owner":"林总监","due_date":"2026-12-31","status":"待续签"}`),
		}
		_ = st.UpsertPluginRecord(ctx, seedRec)
	}

	// Seed 2 initial calendar events if empty.
	if evs, err := st.ListCalendarEvents(ctx, ""); err == nil && len(evs) == 0 {
		later := time.Now().Add(2 * time.Hour).UTC()
		_ = st.UpsertCalendarEvent(ctx, &store.CalendarEvent{
			Title:   "整理本周销售与运营材料，拖入 Kairo 自动出报",
			Notes:   "拖入《销售明细表》和《运营周记》后会自动触发周报生成。",
			Kind:    "reminder",
			StartAt: &later,
			Status:  "active",
		})
		_ = st.UpsertCalendarEvent(ctx, &store.CalendarEvent{
			Title:    "每周五 17:00 自动检查周报材料是否齐备",
			Notes:    "如齐备则自动出报；未齐备将弹窗提醒补齐。",
			Kind:     "skill_cron",
			CronExpr: "0 17 * * 5",
			SkillID:  "weekly-ops-report",
			Status:   "active",
		})
	}
}

func isEmptyDir(dir string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return true
	}
	return len(entries) == 0
}
