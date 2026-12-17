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
- **纯 Go 文档解析**：原生解析 `.md` / `.txt` / `.csv` / `.json` / `.docx` / `.xlsx` / `.pptx`。
- **无向量语义检索（PostgreSQL 原生）**：不依赖 embedding 模型，采用中文二元分词（bigram）+ PostgreSQL `tsvector` GIN 索引召回，再在 Go 侧按“查询词覆盖度 + 标题覆盖度 + 短语精确命中”二次重排；同时提供 `pg_trgm` 模糊索引兜底。
- **结构感知分块与 RAG**：按 Markdown 标题、段落、表格、代码块语义分块并记录章节路径，大表格自动重复表头；`search_vault` 直接返回带章节标题的完整分块正文，不再只给 260 字摘要。

### 1.1 三层长期记忆系统
- **Obsidian 记忆笔记**：`workspace/memory/` 下的手工知识库（支持双链/标签/反向链接）。
- **结构化长期记忆**：每轮对话结束后自动调用模型抽取用户画像、偏好、事实与约定，按词项 Jaccard 相似度去重合并，写入 `memories` 表；下一轮开始前自动召回“核心画像/偏好 + 与当前问题相关记忆”并注入系统提示词。
- **可视化记忆管理**：资料库页面新增「长期记忆」标签页，可按类型筛选、关键词回忆、手动新增与删除。
- **对话上下文自动压缩**：接入 Eino 官方 `adk/middlewares/summarization` 中间件，上下文接近模型窗口 72% 时自动压缩较早历史为结构化摘要并持久化到会话，下一轮只加载“摘要 + 摘要之后的新消息”，支持长对话不丢关键约束。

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
│       ├── vault/              # fsnotify 监听 + 纯 Go 文档解析 + 结构化分块 + 双链图谱
│       ├── textsearch/         # 中文二元分词、查询词构造、覆盖率重排工具（无 embedding）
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

---

## 检索 / 记忆 / 上下文压缩实现说明与已知限制

- **升级旧资料库**：`documents.index_version` 用于索引版本控制；升级后首次启动会自动为旧文档重建“结构化分块 + 检索词”索引，无需手动清理数据库。
- **无向量检索的取舍**：中文二元分词 + 覆盖度重排对关键词类、短句类问题精准且完全本地可复现；对高度同义改写（例如只换概念词、不含任何相同二字词）的召回仍弱于向量模型，可后续在 `textsearch` 基础上追加可选向量层，不影响现有链路。
- **长期记忆沉淀**：每轮正常对话结束后会异步触发一次轻量模型抽取（寒暄/极短对话自动跳过）；抽取与合并失败只静默忽略，不影响主对话。
- **上下文压缩**：触发阈值取模型上下文窗口的 72%，并保证高于“系统提示 + 工具定义”的固定开销，避免摘要后反复触发。
- **测试环境注意**：Windows 下内嵌 PostgreSQL 不允许以管理员权限启动；若 `go test ./backend/internal/app/...` 报 PostgreSQL readiness 超时，请用普通权限终端运行。纯算法单元测试（`textsearch` / `vault` / `eino`）无需数据库即可执行。

