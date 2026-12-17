<div align="center">

# Kairo

**Local-First Personal AI Workspace · 个人智能工作台**

[![Go](https://img.shields.io/badge/Go-1.24+-00ADD8?style=flat-square&logo=go)](https://go.dev/)
[![Eino](https://img.shields.io/badge/CloudWeGo-Eino%20v0.9.24-3B82F6?style=flat-square)](https://github.com/cloudwego/eino)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Embedded%2016-4169E1?style=flat-square&logo=postgresql)](https://www.postgresql.org/)
[![Wails](https://img.shields.io/badge/Wails-v2.15-DF0000?style=flat-square)](https://wails.io/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react)](https://react.dev/)

</div>

---

**Kairo** 是一款轻量、前后端分离、Local-First 的桌面个人 AI 工作台。将 **知识与双链记忆库**、**工作日历定时调度**、**自编排 Skill 自动出报**、**多服务商对话助手** 与 **类 DeepSeek Harness 自扩展模块** 融为一体，单文件即可开箱运行。

## 核心特性

### 1. 资料归档 + 类 Obsidian 记忆库
- **纯本地存储**：所有笔记与资料保存在 `workspace/`（可用 Obsidian 直接打开 `workspace/memory/`）。
- **双链与图谱**：支持 YAML Frontmatter、`#标签`、`[[WikiLink]]` 自动补全、反向链接（Backlinks）与交互式关系图谱。
- **纯 Go 文档解析**：原生解析 `.md` / `.txt` / `.csv` / `.json` / `.docx` / `.xlsx` / `.pptx`，结合 PostgreSQL 全文 + 中文子串混合检索。

### 2. 工作日历 & 定时调度
- 基于 `robfig/cron/v3`，支持一次性人工提醒（支持完成 / 延后 15 分钟）与周期性 `Skill Cron` 任务。
- 到点自动检查对应 Skill 槽位：材料齐备即自动出报，缺件则发出待补提示。

### 3. 自编排 Skill + 收集满额自动出报
- 声明式定义输入文件槽位（扩展名、文件名关键词、记忆库标签）与 **CloudWeGo Eino `compose.Workflow`** 步骤。
- 拖入文件至软件窗口自动匹配槽位，必填项集齐后自动触发工作流（支持 PostgreSQL `CheckPointStore` 中断与人工恢复），导出 **Markdown / Apple 精排 HTML / DOCX** 至 `workspace/outputs/`，完整记录输入文件溯源。

### 4. 对话主页 + 多服务商适配 + 运作可视化
- **多服务商 & 第三方网关**：内置 OpenAI 兼容 / DeepSeek / OpenAI / Gemini / Ollama 适配，支持一键拉取远端模型、测试连通性，以及单模型独立配置 **识图（Vision）**、**Codex 风格思考强度滑块（Off/Low/Medium/High）**、**最大输出 Token** 与 **上下文窗口**。
- **会话分组管理**：支持分组折叠、新建分组、置顶、重命名、标为未读、分叉会话（Fork）、移动分组与删除。
- **工作区读写目录隔离**：可为不同工作区挂载本地读取目录（`read_dirs`）与指定产出目录（`output_dir`）。
- **实时运作洞察**：对话底部状态条实时展示轮次、工具步数、`tok/s`、缓存命中率与上下文占用圆环；点击展开完整全景面板（分段上下文构成、逐轮请求明细、Eino 工具调用轨迹、增量趋势图）。

### 5. AI 自我模块化扩展（DeepSeek Harness 理念）
- 对话中可直接让 AI 调用 `propose_harness_plugin` 或 `create_or_update_skill` 为自己新增侧边栏功能入口、隔离数据表与自动化技能。
- 所有草案先进入 `workspace/harness/staging/`，经用户审批后零重启热加载生效。

---

## 技术架构

```text
kairo/
├── main.go / app_desktop.go    # Wails v2 无边框桌面外壳（捆绑启停 + Windows Job Object 退出清理）
├── backend/
│   ├── cmd/server/             # 独立无头 HTTP/SSE 服务入口
│   ├── kairoapp/               # 公开启动门面
│   └── internal/
│       ├── store/              # 静默托管 Embedded PostgreSQL 16 + pgx/v5 + 自动迁移
│       ├── vault/              # fsnotify 监听 + 纯 Go 文档解析 + 双链图谱
│       ├── calendar/           # robfig/cron/v3 调度器
│       ├── eino/               # Eino v0.9.24 ADK Agent + Skill/FS 中间件 + Workflow + Telemetry
│       ├── collector/          # Skill 槽位匹配与满额自动触发器
│       ├── exporter/           # MD / HTML / DOCX 报表渲染器
│       ├── harness/            # 模块化插件总线与审批门控
│       └── api/                # chi REST + SSE 路由
└── frontend/                   # React 19 + TypeScript + Tailwind v4 + Zustand
```

---

## 快速开始

### 直接使用（Windows）
1. 前往 [Releases](https://github.com/werta666/personal-kairo-ai/releases) 下载最新 `kairo.exe`。
2. **普通权限双击运行**即可（首次启动会自动静默下载并初始化内嵌 PostgreSQL，之后离线可用；请勿使用管理员身份运行，PostgreSQL 内核限制管理员权限启动）。
3. 点击左下角「设置」配置或切换你的模型服务商与 API Key。

### 本地开发与构建
```bash
# 1. 运行后端全量集成测试（自动拉起内嵌 PostgreSQL）
go test -v ./backend/...

# 2. 前后端分离开发
go run ./backend/cmd/server
pnpm --dir frontend install
pnpm --dir frontend dev

# 3. 构建单文件桌面端 (输出至 build/bin/kairo.exe)
wails build
```
