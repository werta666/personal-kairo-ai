package store

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

type AppSettings struct {
	LLMBaseURL         string `json:"llm_base_url"`
	LLMAPIKey          string `json:"llm_api_key"`
	LLMModel           string `json:"llm_model"`
	ActiveProviderID   string `json:"active_provider_id"`
	ActiveModelID      string `json:"active_model_id"`
	ReasoningEffort    string `json:"reasoning_effort"`
	HarnessAutoPropose bool   `json:"harness_auto_propose"`
	Theme              string `json:"theme"`
	WorkspaceDir       string `json:"workspace_dir"`
	// SystemPrompt 用户自定义系统提示词，每轮会追加注入在内置提示词之后。
	SystemPrompt string `json:"system_prompt"`
	// 免费联网搜索引擎配置（基于 DDDMUC/dsh-free-search）。
	SearchEnabled    bool   `json:"search_enabled"`
	SearchEngine     string `json:"search_engine"` // auto | bing | ddg-lite | anysearch | searxng | tavily | exa | you
	SearchAutoIntent bool   `json:"search_auto_intent"`
	SearchSearxngURL string `json:"search_searxng_url"`
	SearchTavilyKey  string `json:"search_tavily_key"`
	SearchExaKey     string `json:"search_exa_key"`
	SearchYouKey     string `json:"search_you_key"`
}

// ReasoningLevel maps a UI tier label to the raw API parameter value.
type ReasoningLevel struct {
	Label string `json:"label"`
	Value string `json:"value"`
}

type LLMModelConfig struct {
	ID                string `json:"id"`
	Name              string `json:"name"`
	Enabled           bool   `json:"enabled"`
	SupportsVision    bool   `json:"supports_vision"`
	SupportsReasoning bool   `json:"supports_reasoning"`
	ReasoningEffort   string `json:"reasoning_effort"` // default tier label, or "off"
	// ReasoningParam is the request body field carrying the tier value.
	// "reasoning_effort" (default, OpenAI/DeepSeek style) or a dotted path such as
	// "thinking.budget_tokens" / "enable_thinking" for other providers.
	ReasoningParam  string           `json:"reasoning_param"`
	ReasoningLevels []ReasoningLevel `json:"reasoning_levels"`
	MaxTokens       int              `json:"max_tokens"`
	ContextWindow   int              `json:"context_window"`
}

type SessionSearchHit struct {
	SessionID string `json:"session_id"`
	Title     string `json:"title"`
	GroupName string `json:"group_name"`
	MatchKind string `json:"match_kind"`
	Snippet   string `json:"snippet"`
}

type LLMProvider struct {
	ID        string           `json:"id"`
	Name      string           `json:"name"`
	Adapter   string           `json:"adapter"` // openai_compat | deepseek | openai | gemini | anthropic_compat | ollama
	BaseURL   string           `json:"base_url"`
	APIKey    string           `json:"api_key"`
	Enabled   bool             `json:"enabled"`
	Models    []LLMModelConfig `json:"models"`
	CreatedAt time.Time        `json:"created_at"`
	UpdatedAt time.Time        `json:"updated_at"`
}

type Document struct {
	ID           uuid.UUID       `json:"id"`
	Kind         string          `json:"kind"` // library | memory | inbox
	RelPath      string          `json:"rel_path"`
	Title        string          `json:"title"`
	MimeType     string          `json:"mime_type"`
	SizeBytes    int64           `json:"size_bytes"`
	SHA256       string          `json:"sha256"`
	Tags         []string        `json:"tags"`
	Frontmatter  json.RawMessage `json:"frontmatter"`
	Excerpt      string          `json:"excerpt"`
	MTime        time.Time       `json:"mtime"`
	CreatedAt    time.Time       `json:"created_at"`
	IndexVersion int             `json:"-"` // 内部字段：索引结构版本号，用于旧数据自动重建索引
}

type SearchHit struct {
	DocID   uuid.UUID `json:"doc_id"`
	Kind    string    `json:"kind"`
	RelPath string    `json:"rel_path"`
	Title   string    `json:"title"`
	Tags    []string  `json:"tags"`
	Snippet string    `json:"snippet"`
	Score   float64   `json:"score"`
}

// ChunkRecord 是写入 document_chunks 表的一条结构化分块。
type ChunkRecord struct {
	Content string // 分块正文（保持原文）
	Heading string // 所属 Markdown 标题路径，如 "经营复盘 > 核心指标"
	Tokens  string // 预分词后的检索词串（空格分隔，供 PostgreSQL tsvector simple 配置索引）
}

// ChunkHit 是面向 RAG 的分块级检索结果：直接携带完整分块正文与章节定位，模型无需二次猜测。
type ChunkHit struct {
	DocID      uuid.UUID `json:"doc_id"`
	Kind       string    `json:"kind"`
	RelPath    string    `json:"rel_path"`
	Title      string    `json:"title"`
	Tags       []string  `json:"tags"`
	Heading    string    `json:"heading,omitempty"`
	ChunkIndex int       `json:"chunk_index"`
	Content    string    `json:"content"`
	Score      float64   `json:"score"`
}

// MemoryItem 是自动沉淀/手动维护的结构化长期记忆条目。
type MemoryItem struct {
	ID         uuid.UUID  `json:"id"`
	Kind       string     `json:"kind"` // profile | preference | fact | event
	Title      string     `json:"title"`
	Content    string     `json:"content"`
	Tags       []string   `json:"tags"`
	Source     string     `json:"source"` // chat | manual
	SessionID  *uuid.UUID `json:"session_id,omitempty"`
	Importance int        `json:"importance"`
	Status     string     `json:"status"` // active | archived
	CreatedAt  time.Time  `json:"created_at"`
	UpdatedAt  time.Time  `json:"updated_at"`
	LastUsedAt *time.Time `json:"last_used_at,omitempty"`
}

type Backlink struct {
	SourceDocID uuid.UUID `json:"source_doc_id"`
	SourceTitle string    `json:"source_title"`
	SourcePath  string    `json:"source_path"`
	Excerpt     string    `json:"excerpt"`
}

type GraphNode struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Kind  string `json:"kind"`
	Path  string `json:"path"`
	Deg   int    `json:"deg"`
}

type GraphEdge struct {
	Source string `json:"source"`
	Target string `json:"target"`
}

type GraphData struct {
	Nodes []GraphNode `json:"nodes"`
	Edges []GraphEdge `json:"edges"`
}

type RecurrenceRule struct {
	Type       string `json:"type"`                   // none | daily | weekly | monthly | custom
	Time       string `json:"time,omitempty"`         // "HH:MM"
	Weekdays   []int  `json:"weekdays,omitempty"`     // 0=Sun..6=Sat
	DayOfMonth int    `json:"day_of_month,omitempty"` // 1..31
}

type CalendarEvent struct {
	ID         uuid.UUID       `json:"id"`
	Title      string          `json:"title"`
	Notes      string          `json:"notes"`
	Kind       string          `json:"kind"` // reminder | skill_cron | scheduled_task | report_notice
	StartAt    *time.Time      `json:"start_at,omitempty"`
	EndAt      *time.Time      `json:"end_at,omitempty"`
	CronExpr   string          `json:"cron_expr"`
	Recurrence RecurrenceRule  `json:"recurrence"`
	SkillID    string          `json:"skill_id"`
	TaskID     *uuid.UUID      `json:"task_id,omitempty"`
	SourceType string          `json:"source_type"` // manual | scheduled_task | collection | report_notice
	Payload    json.RawMessage `json:"payload"`
	Status     string          `json:"status"` // active | done | paused
	LastRunAt  *time.Time      `json:"last_run_at,omitempty"`
	CreatedAt  time.Time       `json:"created_at"`
}

type SkillRefItem struct {
	Kind string `json:"kind"` // scheduled_task | calendar_event | report_group
	ID   string `json:"id"`
	Name string `json:"name"`
}

type ScheduledTask struct {
	ID             uuid.UUID      `json:"id"`
	Name           string         `json:"name"`
	Description    string         `json:"description"`
	SkillID        string         `json:"skill_id"`
	ReportGroupID  *uuid.UUID     `json:"report_group_id,omitempty"`
	Recurrence     RecurrenceRule `json:"recurrence"`
	CronExpr       string         `json:"cron_expr"`
	Enabled        bool           `json:"enabled"`
	ShowInCalendar bool           `json:"show_in_calendar"`
	LastRunAt      *time.Time     `json:"last_run_at,omitempty"`
	LastStatus     string         `json:"last_status"`
	LastMessage    string         `json:"last_message"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
}

type CollectionTask struct {
	ID               uuid.UUID `json:"id"`
	Name             string    `json:"name"`
	Description      string    `json:"description"`
	VaultDir         string    `json:"vault_dir"`
	CycleType        string    `json:"cycle_type"` // monthly | yearly | custom
	WindowStartDay   int       `json:"window_start_day"`
	WindowEndDay     int       `json:"window_end_day"`
	StartDate        string    `json:"start_date"`
	EndDate          string    `json:"end_date"`
	RemindDaysBefore int       `json:"remind_days_before"`
	RemindTime       string    `json:"remind_time"`
	RequirementMode  string    `json:"requirement_mode"` // fixed_tags | year_months
	RequiredTags     []string  `json:"required_tags"`
	ShowInCalendar   bool      `json:"show_in_calendar"`
	Enabled          bool      `json:"enabled"`
	LastRemindedKey  string    `json:"last_reminded_key"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}

type CollectionItem struct {
	ID         uuid.UUID `json:"id"`
	TaskID     uuid.UUID `json:"task_id"`
	PeriodKey  string    `json:"period_key"`
	Tag        string    `json:"tag"`
	DocID      uuid.UUID `json:"doc_id"`
	DocTitle   string    `json:"doc_title"`
	DocRelPath string    `json:"doc_rel_path"`
	CreatedAt  time.Time `json:"created_at"`
}

type ReportGroup struct {
	ID                  uuid.UUID      `json:"id"`
	Name                string         `json:"name"`
	Description         string         `json:"description"`
	SkillID             string         `json:"skill_id"`
	SourceMode          string         `json:"source_mode"` // collection | folder | files | mixed
	CollectionTaskID    *uuid.UUID     `json:"collection_task_id,omitempty"`
	SourceFolder        string         `json:"source_folder"`
	SourceDocIDs        []uuid.UUID    `json:"source_doc_ids"`
	TriggerMode         string         `json:"trigger_mode"` // on_complete | scheduled | both | manual
	Recurrence          RecurrenceRule `json:"recurrence"`
	CronExpr            string         `json:"cron_expr"`
	OutputDir           string         `json:"output_dir"`
	OutputFormats       []string       `json:"output_formats"`
	Enabled             bool           `json:"enabled"`
	LastRunAt           *time.Time     `json:"last_run_at,omitempty"`
	LastOutputID        *uuid.UUID     `json:"last_output_id,omitempty"`
	LastSessionID       *uuid.UUID     `json:"last_session_id,omitempty"`
	LastTriggerReason   string         `json:"last_trigger_reason"`
	LastTriggeredPeriod string         `json:"last_triggered_period"`
	LastStatus          string         `json:"last_status"`
	CreatedAt           time.Time      `json:"created_at"`
	UpdatedAt           time.Time      `json:"updated_at"`
}

type SlotMatchRule struct {
	Ext          []string `json:"ext" yaml:"ext"`
	NameContains []string `json:"name_contains" yaml:"name_contains"`
	Tag          string   `json:"tag" yaml:"tag"`
	Kind         string   `json:"kind" yaml:"kind"`
}

type SkillSlotSpec struct {
	Key      string        `json:"key" yaml:"key"`
	Label    string        `json:"label" yaml:"label"`
	Required bool          `json:"required" yaml:"required"`
	Source   string        `json:"source" yaml:"source"` // file | memory
	Match    SlotMatchRule `json:"match" yaml:"match"`
}

type WorkflowStepSpec struct {
	ID              string `json:"id" yaml:"id"`
	Title           string `json:"title" yaml:"title"`
	Instruction     string `json:"instruction" yaml:"instruction"`
	RequireApproval bool   `json:"require_approval" yaml:"require_approval"`
}

type SkillWorkflowSpec struct {
	Steps []WorkflowStepSpec `json:"steps" yaml:"steps"`
}

type SkillOutputSpec struct {
	Formats []string `json:"formats" yaml:"formats"`
	Dir     string   `json:"dir" yaml:"dir"`
}

type Skill struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Description string            `json:"description"`
	DirPath     string            `json:"dir_path"`
	TriggerMode string            `json:"trigger_mode"` // auto_when_full | ask_before_run | manual
	Cycle       string            `json:"cycle"`        // ongoing | weekly | monthly
	Slots       []SkillSlotSpec   `json:"slots"`
	Workflow    SkillWorkflowSpec `json:"workflow"`
	Output      SkillOutputSpec   `json:"output"`
	Enabled     bool              `json:"enabled"`
	SkillMD     string            `json:"skill_md,omitempty"`
	UpdatedAt   time.Time         `json:"updated_at"`
}

type SkillBatch struct {
	ID          uuid.UUID              `json:"id"`
	SkillID     string                 `json:"skill_id"`
	BatchKey    string                 `json:"batch_key"`
	Status      string                 `json:"status"` // collecting | ready | running | interrupted | completed | failed
	FilledSlots map[string][]uuid.UUID `json:"filled_slots"`
	UpdatedAt   time.Time              `json:"updated_at"`
	CreatedAt   time.Time              `json:"created_at"`
}

type WorkflowRun struct {
	ID            uuid.UUID       `json:"id"`
	SkillID       string          `json:"skill_id"`
	BatchID       *uuid.UUID      `json:"batch_id,omitempty"`
	Status        string          `json:"status"`
	CheckpointID  string          `json:"checkpoint_id"`
	InterruptInfo json.RawMessage `json:"interrupt_info,omitempty"`
	Summary       string          `json:"summary"`
	ErrorMessage  string          `json:"error_message"`
	StartedAt     time.Time       `json:"started_at"`
	FinishedAt    *time.Time      `json:"finished_at,omitempty"`
}

type OutputRecord struct {
	ID           uuid.UUID   `json:"id"`
	RunID        *uuid.UUID  `json:"run_id,omitempty"`
	SkillID      string      `json:"skill_id"`
	Title        string      `json:"title"`
	RelPath      string      `json:"rel_path"`
	Format       string      `json:"format"`
	Formats      []string    `json:"formats"`
	SourceDocIDs []uuid.UUID `json:"source_doc_ids"`
	CreatedAt    time.Time   `json:"created_at"`
}

type HarnessPlugin struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	Description  string          `json:"description"`
	Icon         string          `json:"icon"`
	Version      string          `json:"version"`
	Status       string          `json:"status"` // staging | active | disabled
	SidebarEntry bool            `json:"sidebar_entry"`
	Manifest     json.RawMessage `json:"manifest"`
	UISchema     json.RawMessage `json:"ui_schema"`
	InstalledAt  time.Time       `json:"installed_at"`
}

type PluginRecord struct {
	ID         uuid.UUID       `json:"id"`
	PluginID   string          `json:"plugin_id"`
	Collection string          `json:"collection"`
	Data       json.RawMessage `json:"data"`
	CreatedAt  time.Time       `json:"created_at"`
	UpdatedAt  time.Time       `json:"updated_at"`
}

type ChatSession struct {
	ID          uuid.UUID `json:"id"`
	Title       string    `json:"title"`
	GroupName   string    `json:"group_name"`
	WorkspaceID string    `json:"workspace_id"`
	Pinned      bool      `json:"pinned"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type WorkspaceProfile struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	ReadDirs  []string  `json:"read_dirs"`
	OutputDir string    `json:"output_dir"`
	IsDefault bool      `json:"is_default"`
	CreatedAt time.Time `json:"created_at"`
}

type TraceStep struct {
	Type       string `json:"type"`
	Name       string `json:"name"`
	Status     string `json:"status"`
	DurationMs int64  `json:"duration_ms"`
	Summary    string `json:"summary,omitempty"`
}

type ContextBreakdown struct {
	System      int `json:"system"`
	Tools       int `json:"tools"`
	Skills      int `json:"skills"`
	History     int `json:"history"`
	ToolOutputs int `json:"tool_outputs"`
}

// SourceRef 记录一轮回答中实际引用的知识库来源（由 search_vault 工具结果聚合而来），
// 前端据此在 AI 结论下方渲染“溯源卡片”，点击可查看原文。
type SourceRef struct {
	DocID   string `json:"doc_id"`
	Title   string `json:"title"`
	Kind    string `json:"kind"`
	RelPath string `json:"rel_path,omitempty"`
	Heading string `json:"heading,omitempty"`
}

// TeamTaskRun tracks a single isolated subagent execution inside a multi-agent turn.
type TeamTaskRun struct {
	ID               string   `json:"id"`
	Role             string   `json:"role"`
	Title            string   `json:"title"`
	Goal             string   `json:"goal"`
	ContextMode      string   `json:"context_mode,omitempty"` // clean | fork
	DependsOn        []string `json:"depends_on,omitempty"`
	Wave             int      `json:"wave,omitempty"`
	Status           string   `json:"status"` // pending | running | done | error
	CurrentTool      string   `json:"current_tool,omitempty"`
	Tools            []string `json:"tools,omitempty"`
	Summary          string   `json:"summary,omitempty"`
	Error            string   `json:"error,omitempty"`
	DurationMs       int64    `json:"duration_ms,omitempty"`
	PromptTokens     int      `json:"prompt_tokens,omitempty"`
	CompletionTokens int      `json:"completion_tokens,omitempty"`
	CachedTokens     int      `json:"cached_tokens,omitempty"`
	TotalTokens      int      `json:"total_tokens,omitempty"`
}

// TeamRunState is the live & persisted visual workflow snapshot for multi-agent mode.
type TeamRunState struct {
	Goal        string        `json:"goal,omitempty"`
	Stage       string        `json:"stage"` // planning | running | synthesizing | done | error
	Tasks       []TeamTaskRun `json:"tasks"`
	Waves       int           `json:"waves,omitempty"`
	DurationMs  int64         `json:"duration_ms,omitempty"`
	TotalTokens int           `json:"total_tokens,omitempty"`
}

type ChatTelemetry struct {
	ID               int64            `json:"id"`
	SessionID        uuid.UUID        `json:"session_id"`
	RoundIndex       int              `json:"round_index"`
	ModelName        string           `json:"model_name"`
	Status           string           `json:"status"`
	PromptTokens     int              `json:"prompt_tokens"`
	CompletionTokens int              `json:"completion_tokens"`
	CachedTokens     int              `json:"cached_tokens"`
	TotalTokens      int              `json:"total_tokens"`
	ContextUsed      int              `json:"context_used"`
	ContextWindow    int              `json:"context_window"`
	TTFTMs           int64            `json:"ttft_ms"`
	DurationMs       int64            `json:"duration_ms"`
	TokPerSec        float64          `json:"tok_per_sec"`
	ToolSteps        int              `json:"tool_steps"`
	UsageSource      string           `json:"usage_source"`
	Breakdown        ContextBreakdown `json:"breakdown"`
	Trace            []TraceStep      `json:"trace"`
	Sources          []SourceRef      `json:"sources,omitempty"`
	TeamRun          *TeamRunState    `json:"team_run,omitempty"`
	ErrorMessage     string           `json:"error_message,omitempty"`
	CreatedAt        time.Time        `json:"created_at"`
}

type SessionTelemetrySummary struct {
	Rounds         int     `json:"rounds"`
	TotalSteps     int     `json:"total_steps"`
	TotalTokens    int     `json:"total_tokens"`
	PromptTokens   int     `json:"prompt_tokens"`
	CachedTokens   int     `json:"cached_tokens"`
	CacheHitRate   float64 `json:"cache_hit_rate"`
	ContextUsed    int     `json:"context_used"`
	ContextWindow  int     `json:"context_window"`
	ContextPercent float64 `json:"context_percent"`
	AvgTokPerSec   float64 `json:"avg_tok_per_sec"`
	ErrorCount     int     `json:"error_count"`
}

type ChatMessage struct {
	ID        int64           `json:"id"`
	SessionID uuid.UUID       `json:"session_id"`
	Role      string          `json:"role"`
	Content   string          `json:"content"`
	ToolCalls json.RawMessage `json:"tool_calls"`
	CreatedAt time.Time       `json:"created_at"`
}

type StudyNode struct {
	Key        string `json:"key"`
	Title      string `json:"title"`
	Summary    string `json:"summary"`
	Importance int    `json:"importance"`
	SourceRef  string `json:"source_ref"`
}

type StudyTopic struct {
	ID            uuid.UUID   `json:"id"`
	Title         string      `json:"title"`
	Mode          string      `json:"mode"` // exam | self | mixed
	ScopeText     string      `json:"scope_text"`
	DocIDs        []string    `json:"doc_ids"`
	KnowledgeTree []StudyNode `json:"knowledge_tree"`
	CreatedAt     time.Time   `json:"created_at"`
	UpdatedAt     time.Time   `json:"updated_at"`
}

type StudyQuestion struct {
	ID               uuid.UUID  `json:"id"`
	TopicID          uuid.UUID  `json:"topic_id"`
	NodeKey          string     `json:"node_key"`
	QType            string     `json:"q_type"`      // single | multi | judge | blank | short | case
	BloomLevel       int        `json:"bloom_level"` // 1..4
	IsPretest        bool       `json:"is_pretest"`
	Prompt           string     `json:"prompt"`
	Options          []string   `json:"options"`
	Answer           string     `json:"answer"`
	Rubric           string     `json:"rubric"`
	Explanation      string     `json:"explanation"`
	SourceRef        string     `json:"source_ref"`
	UserAnswer       string     `json:"user_answer"`
	Confidence       int        `json:"confidence"` // 0..3
	Status           string     `json:"status"`     // unanswered | correct | wrong
	Score            int        `json:"score"`      // 0..100
	ErrorType        string     `json:"error_type"` // concept | memory | careless | transfer
	ErrorAnalysis    string     `json:"error_analysis"`
	AttemptCount     int        `json:"attempt_count"`
	ParentQuestionID *uuid.UUID `json:"parent_question_id,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
}

type StudyProbeMessage struct {
	Role      string    `json:"role"` // assistant | user
	Content   string    `json:"content"`
	CreatedAt time.Time `json:"created_at"`
}

type StudyProbe struct {
	ID         uuid.UUID           `json:"id"`
	TopicID    uuid.UUID           `json:"topic_id"`
	QuestionID *uuid.UUID          `json:"question_id,omitempty"`
	NodeKey    string              `json:"node_key"`
	Style      string              `json:"style"` // variant | socratic | feynman
	Messages   []StudyProbeMessage `json:"messages"`
	Passed     bool                `json:"passed"`
	Feedback   string              `json:"feedback"`
	CreatedAt  time.Time           `json:"created_at"`
	UpdatedAt  time.Time           `json:"updated_at"`
}

type StudyCard struct {
	ID             uuid.UUID  `json:"id"`
	TopicID        uuid.UUID  `json:"topic_id"`
	NodeKey        string     `json:"node_key"`
	CardType       string     `json:"card_type"` // qa | cloze | contrast
	Front          string     `json:"front"`
	Back           string     `json:"back"`
	Hint           string     `json:"hint"`
	SourceRef      string     `json:"source_ref"`
	EaseFactor     float64    `json:"ease_factor"`
	IntervalDays   int        `json:"interval_days"`
	Repetitions    int        `json:"repetitions"`
	Lapses         int        `json:"lapses"`
	DueAt          time.Time  `json:"due_at"`
	LastReviewedAt *time.Time `json:"last_reviewed_at,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
}
