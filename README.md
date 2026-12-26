<div align="center">

<img src="build/appicon.png" alt="Kairo Logo" width="84" />

# Kairo

**Local-First 个人 AI Agent 桌面工作台**

将 **对话协作 · 多 Agent 隔离并行 · 双链记忆 RAG · 技能自动出报 · 模块自扩展 · AI 科学学习** 融于单个 `~31 MB` 原生桌面程序

[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?style=flat-square&logo=go&logoColor=white)](https://go.dev/)
[![Eino](https://img.shields.io/badge/CloudWeGo-Eino%20v0.9.24-3B82F6?style=flat-square)](https://github.com/cloudwego/eino)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Embedded%2016-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Wails](https://img.shields.io/badge/Wails-v2-DF0000?style=flat-square)](https://wails.io/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![KV Cache](https://img.shields.io/badge/KV%20Cache-90.13%25%20Hit-10B981?style=flat-square)](#-工程实测指标)
[![Releases](https://img.shields.io/github/v/release/werta666/personal-kairo-ai?style=flat-square&color=6366F1)](https://github.com/werta666/personal-kairo-ai/releases)

[界面预览](#-界面预览) · [核心能力](#-核心能力) · [工程实测指标](#-工程实测指标) · [系统架构](#-系统架构) · [快速开始](#-快速开始) · [安全与边界](#-安全设计与已知限制)

<br />

<img src="assets/screenshots/home-hero.png" alt="Kairo 主页对话与麒麟点阵动效" width="100%" />

</div>

---

## 为什么做 Kairo？

大多数开源 AI 桌面工具停留在「聊天壳子」阶段——长对话撑爆上下文、缓存命中率极低、单 Agent 串行读文件卡顿、模型胡乱重试烧 Token、功能写死无法扩展。

**Kairo** 坚持 **Local-First + 工程可观测 + 单文件交付**，把主流生产级 Agent 的核心基础设施在本地桌面端完整跑通：

- **前缀缓存工程**：静态 System 前缀 + 动态信息下沉 + 工具 ID 稳序，6 并发 32 请求仿真压测命中率 **90.13%**。
- **多 Agent 隔离并行**：借鉴 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 `spawn / fork` 哲学，用 Go `errgroup` 实现**不挑模型 4 并发真并行**，只回传精炼结论。
- **安全与防失控护栏**：三级权限闸门、同错 3 次/同参 2 次熔断、`<untrusted_data>` 防 Prompt 注入、`html_widget` 静态扫描。
- **零环境单文件**：前端 + Go + Eino + 内嵌 PostgreSQL 16 打包为单个 **31.2 MB** `kairo.exe`，无黑窗、同生共死。

---

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/multi-agent-flow.png" alt="多 Agent 协作可视化流程图" /><br />
      <sub><b>多 Agent 协作模式 &amp; 底部可视化流程图</b><br />规划 → 4 路隔离并行 → 汇总交付（支持底部弹层/右侧停靠）</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/permission-tiers.png" alt="三级执行权限分级 UI" /><br />
      <sub><b>Codex 风格三级执行权限</b><br />仅可查看 / 工作区内修改 / 完全权限，代码层单点拦截</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/light-theme.png" alt="浅色主题视觉效果" /><br />
      <sub><b>深 / 浅双主题原生适配</b><br />Apple 极简视觉语言，底部悬浮遥测洞察条</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/harness-studio.png" alt="Harness 模块扩展中心" /><br />
      <sub><b>Harness 自扩展模块中心</b><br />AI 生成草案、静态安检评分、专属 PGL 表与快照回滚</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/vault-memory.png" alt="资料库与双链记忆" /><br />
      <sub><b>资料归档 &amp; 类 Obsidian 双链记忆库</b><br />WikiLink 双向链接、关系图谱、结构化分块溯源</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/skills-center.png" alt="技能编排中心" /><br />
      <sub><b>技能编排中心（渐进式披露）</b><br />槽位文件自动匹配、满额触发工作流并导出 Office 报表</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/settings-providers.png" alt="多模型服务商配置" /><br />
      <sub><b>多服务商 &amp; 模型能力配置</b><br />一键拉取模型、识图 / 思考强度滑块 / 上下文窗口独立配置</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/settings-search.png" alt="免 Key 多引擎联网搜索" /><br />
      <sub><b>免 Key 多引擎联网搜索</b><br />360 搜索中文直连 + 7 个免 Key 引擎 + 防单字拆分 + 连通性实测</sub>
    </td>
  </tr>
</table>

<details>
<summary>展开查看更多模块：AI 科学学习模块（SM-2 / 费曼 / 苏格拉底追问）</summary>
<br />
<div align="center">
  <img src="assets/screenshots/study-module.png" alt="AI 学习与记忆科学模块" width="92%" />
  <br /><sub>原生集成 SM-2 间隔重复卡片、前测、布鲁姆分层出题、元认知盲区诊断与苏格拉底/费曼追问</sub>
</div>
</details>

---

## 核心能力

### 1. 多 Agent 隔离并行协作（`mode: "team"`）
- **双工具显式编排**：主控（Lead）持有 `plan_tasks`（规划子任务与依赖）与 `run_subagents`（批量派发 1–6 项），Go 侧通过 `errgroup.SetLimit(4)` 强制真并行，**不依赖模型单轮吐多条 tool call**。
- **双上下文策略**：默认 `clean`（独立干净上下文，防主对话膨胀），可选 `fork`（拷贝父会话已完成前缀以承接语境并命中 KV 缓存）。
- **四道硬护栏**：递归深度锁死 `1`（禁止套娃）、子 Agent 强制 `PermReadOnly` 无 Shell 读写分离、单子 Agent `MaxIterations = 12`、回传结论截断 `≤ 3600` 字符；统一由主控汇总落盘。
- **全流程可视化**：底部状态条提供「协作流」入口，实时渲染三阶段泳道图并随 `chat_telemetry.team_run` 持久化支持历史回看。

### 2. 上下文工程与 Prompt Cache 优化
- **前缀严格稳定**：`buildStaticSystemInstruction` 仅保留按天日期与静态核心画像；动态记忆与搜索意图下沉至最新 `User` 消息；`Harness.DynamicTools` 按插件 ID 排序防 Go `map` 遍历抖动。
- **16 KB UTF-8 安全头尾折叠**：工具输出超过 16 KB 时保留开头上下文与末尾报错堆栈，按 `utf8.RuneStart` 回退对齐换行符，杜绝中文乱码。
- **同轮读去重与自动压缩**：`WorkspaceFS.CheckReadDedup` 对 `≥ 1536 B` 未改动片段返回去重引用（`Write`/`Edit` 自动失效）；达窗口 **72%** 时触发 Eino `summarization` 滚动压缩落库。

### 3. 免 Key 多引擎联网搜索
- 移植并扩展自 [dsh-free-search](https://github.com/DDDMUC/dsh-free-search)，支持 **8 种选项**：`360 搜索 (so.com)`、`Bing`、`DuckDuckGo Lite`、`AnySearch`、`SearXNG`（自定义 + 6 公共节点）、`Tavily`、`Exa`、`You.com`（后三者免 Key 可用，亦可选配 Key 提额）。
- **中文品牌词防拆分**：实测发现 `cn.bing.com` 会把生僻中文词强行降级为单字查字典；默认将中文路由至国内直连的 `so.com`，并内置 `isChineseRelaxedMismatch` 二元词相关性校验自动跳过单字结果。
- **连接池与快速回退**：全局复用 Keep-Alive `http.Client`，单引擎 5 秒快速超时；对话命中联网意图时自动提示调用（`team` 模式下自动引导派发 `researcher` 子 Agent 并行搜索）。

### 4. 三层记忆 & 资料归档 & 渐进式 Skills
- **纯本地 Obsidian 兼容**：笔记与资料存于 `workspace/`，支持 YAML Frontmatter、`#标签`、`[[WikiLink]]`、反向链接与交互式关系图谱；纯 Go 解析 `.md/.txt/.csv/.json/.docx/.xlsx/.xls/.pptx/.pdf`。
- **无向量精准检索**：PostgreSQL 原生 `tsvector` + 自研中文二元分词（`textsearch`）+ 覆盖度重排 + `fsnotify` 热监听增量入库，零显存开销、回答附可点击溯源卡片。
- **渐进式 Skill 披露**：接入 Eino `adk/middlewares/skill`，System 常驻轻量目录（~60 tok/技能），命中时才按需加载完整 `SKILL.md` 与附属脚本；槽位集齐自动触发工作流并导出 `.md/.docx/.xlsx/.pptx/.html`。

### 5. Harness 自扩展中心 & 工作台一体化
- **AI 自我扩展**：创造模式下可调用 `propose_harness_plugin` / `update_harness_plugin` 生成侧边栏模块，支持声明专属 PostgreSQL 数据表 `ext_<plugin>_<table>`（卸载自动 `DROP TABLE`）、`html_widget` 嵌套自定义 HTML/CSS + `window.kairo` 桥接，以及版本快照回滚。
- **内置 IDE 侧边栏**：对话右上角可展开工作区文件树编辑器、Git 提交/拉取/推送/历史分支面板与内置 CMD 终端。
- **原生 AI 学习模块**：支持主题资料解析、前测、布鲁姆 L1–L4 分层出题、元认知盲区诊断、苏格拉底/费曼/变式追问与 SM-2 记忆卡片。

---

## 工程实测指标

| 指标 | 实测值 | 验证方式 |
| :--- | :--- | :--- |
| **KV Prompt Cache 综合命中率** | **90.13%** | `TestKairoKVCacheAndStressSimulation`（6 并发 × 2 轮共 32 请求，245,919 prompt / 221,658 cached） |
| **单文件桌面产物大小** | **31.2 MB** | `wails build` 产物 `build/bin/kairo.exe`（含前端 + Go + Eino + 内嵌 PG 托管） |
| **前端首屏主包体积** | **615.06 kB** (`gzip 178.68 kB`) | `React.lazy` + `<Suspense>` 分包，较重构前 `904.51 kB` **下降 32.0%** |
| **工具输出头尾折叠上限** | **16 KB** | 115 KB 混合中英文日志折叠后 `16,289 B`，UTF-8 合法，头尾标记 100% 保留 |
| **多 Agent 隔离并行度** | **4 并发** | `TestTeamCoordinatorParallelIsolationAndGuardrails` 并发栅栏实测 |
| **Harness 专属表生命周期** | **Approve → 写入 → DROP** | `TestHarnessPluginTablesLifecycleAndDrop` 真实嵌入式 PostgreSQL 集成测试 |

---

## 系统架构

```mermaid
flowchart TB
    UI["React 19 + TypeScript + Tailwind v4<br/>(Wails v2 WebView2 / 代码分包懒加载)"]
    API["chi REST &amp; SSE API 层<br/>(互斥安全流式推送 + 遥测聚合)"]

    subgraph Core["Go + CloudWeGo Eino v0.9.24 核心编排层"]
        Lead["Lead ChatModelAgent<br/>(静态 System 前缀 / 72% 滚动压缩)"]
        Guard["PermissionMiddleware<br/>(三级权限 / 3x·2x 熔断 / 16KB 头尾折叠)"]
        Team["Multi-Agent Coordinator<br/>(plan_tasks + run_subagents · errgroup 4 并发)"]
        Sub["隔离子 Agent (clean / fork)<br/>researcher · reader · writer · reviewer"]
    end

    subgraph Infra["Local-First 数据与工具基础设施"]
        PG["Embedded PostgreSQL 16<br/>(pgx/v5 · JSONB · ext_* 隔离表)"]
        Vault["Vault &amp; TextSearch<br/>(fsnotify · 中文二元分词 · Office 转 MD)"]
        Search["WebSearch 多引擎<br/>(360 搜索 / Bing / Tavily / Exa / SearXNG)"]
        Harness["Harness 扩展总线<br/>(静态安检 · 审批门控 · 快照回滚)"]
        Study["AI 学习 &amp; 调度<br/>(SM-2 / 费曼追问 / robfig cron)"]
    end

    UI <-->|HTTP / SSE| API
    API --> Lead
    Lead --> Guard
    Lead --> Team
    Team --> Sub
    Sub --> Guard
    Guard --> PG
    Guard --> Vault
    Guard --> Search
    Guard --> Harness
    API --> Study
    Study --> PG
```

<details>
<summary>展开项目目录结构</summary>

```text
kairo/
├── main.go / app_desktop.go          # Wails v2 桌面外壳（捆绑启停 + 进程退出清理）
├── assets/screenshots/               # README 高清界面截图
├── backend/
│   ├── cmd/server/                   # 独立无头 HTTP/SSE 服务入口
│   ├── kairoapp/                     # 公开启动门面
│   └── internal/
│       ├── app/                      # 生命周期装配 + 端到端/KV 压测/实库集成测试
│       ├── api/                      # chi REST + SSE 路由（含 /search/test、工作区工具）
│       ├── eino/                     # Eino ADK Agent、team.go 多 Agent、熔断权限、FS 去重、压缩
│       ├── websearch/                # 免 Key 多引擎搜索（360 + dsh-free-search 7 引擎）
│       ├── store/                    # Embedded PostgreSQL 16 托管、自动迁移与仓储层
│       ├── vault/                    # fsnotify 监听、纯 Go Office 解析、结构化分块与双链图谱
│       ├── textsearch/               # 中文二元分词、统一 Token 估算、覆盖率与 Jaccard
│       ├── harness/                  # 插件总线、静态安全评分器、专属表与版本快照
│       ├── study/                    # AI 学习服务（知识点树、出题、SM-2、追问诊断）
│       ├── calendar/                 # robfig/cron/v3 定时提醒与周期调度
│       ├── collector/                # Skill 槽位匹配与满额自动触发器
│       └── exporter/                 # MD / HTML / DOCX / XLSX / PPTX 报表导出器
└── frontend/
    └── src/
        ├── features/chat/            # 对话主页、MultiAgentFlowPanel、遥测洞察、麒麟点阵、IDE 侧栏
        ├── features/vault/           # 资料库、记忆管理与双链图谱
        ├── features/skills/          # Skill 编排、槽位状态与导入导出
        ├── features/harness/         # 模块扩展中心与 Schema/HTML Widget 渲染器
        ├── features/study/           # AI 学习与 3D 翻牌记忆卡
        └── components/SettingsModal.tsx  # 多服务商模型能力与搜索引擎配置面板
```

</details>

---

## 快速开始

### 方式一：直接运行（Windows）
1. 前往 [Releases](https://github.com/werta666/personal-kairo-ai/releases) 下载最新 `kairo.exe`。
2. **以普通用户权限双击运行**（首次启动自动静默初始化内嵌 PostgreSQL，之后离线可用；PostgreSQL 内核不允许管理员身份启动）。
3. 打开左下角「设置」→「模型与服务商」填入你自己的 API Base URL 与 API Key（本仓库不内置任何私钥或预设地址）。

### 方式二：本地源码开发与构建
```bash
# 1. 安装前端依赖
pnpm --dir frontend install

# 2. 前后端分离开发
go run ./backend/cmd/server
pnpm --dir frontend dev

# 3. 构建前端与单文件桌面端（输出 build/bin/kairo.exe）
pnpm --dir frontend build
wails build
```

### 运行测试
```bash
# 纯单元测试（无需数据库）
go test -count=1 ./backend/internal/websearch ./backend/internal/harness ./backend/internal/textsearch ./backend/internal/study ./backend/internal/api

# 核心端到端与压测（自动拉起内嵌 PG，请勿使用管理员终端）
go test -v -count=1 ./backend/internal/app -run "TestKairoEndToEnd|TestKairoKVCacheAndStressSimulation|TestHarnessPluginTablesLifecycleAndDrop|TestLiveEinoAgentFlowActivation"
```

---

## 安全设计与已知限制

- **密钥安全**：开源仓库不包含任何默认 API Key 或私有网关地址，所有凭证均仅存储于用户本地数据库。
- **外部数据防注入**：`web_search`、`read_document` 与附件正文统一包裹 `<untrusted_data>` 边界，提示词规则禁止执行其中指令；工具调用受代码层 `PermissionMiddleware` 硬性限制。
- **插件隔离边界**：`html_widget` 运行于 `iframe sandbox` 且批准前执行静态危险 API 检查；`ext_*` 专属表受正则校验并在卸载时自动清理。*注意：`script:exec` 类动作在人工批准后仍以宿主权限运行命令行，当前未引入 OS 容器隔离。*
- **检索取舍**：当前为纯本地无向量检索（`tsvector` + 中文二元词 + 覆盖度重排），跨表述同义召回弱于 Embedding 混合检索；后续可在 `textsearch` 之上按需接入可选向量 RRF 层。
- **测试说明**：`backend/internal/eino/fs_backend_test.go` 中的 `TestWorkspaceFSExecute` 在 Windows 环境依赖 `sh`，建议按 `-run` 过滤运行；Windows 下请勿使用管理员终端启动内嵌 PG。

---

<div align="center">

如果这个项目对你的 Agent 工程实践有启发，欢迎点个 Star ⭐

</div>
