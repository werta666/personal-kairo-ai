export interface WsTreeEntry {
  name: string
  path: string
  rel_path: string
  is_dir: boolean
  size: number
  mod_time: string
  ext: string
}

export interface WsFilePreview {
  name: string
  path: string
  ext: string
  size: number
  is_binary: boolean
  truncated: boolean
  editable?: boolean
  content: string
}

export interface GitFileChange {
  path: string
  status: string
  staged: boolean
}

export interface GitCommitInfo {
  hash: string
  short_hash: string
  subject: string
  author: string
  rel_time: string
  refs: string[]
}

export interface GitStatusResponse {
  is_repo: boolean
  repo_root: string
  branch: string
  ahead: number
  behind: number
  branches: string[]
  staged_changes: GitFileChange[]
  changes: GitFileChange[]
  commits: GitCommitInfo[]
}

export interface AppSettings {
  llm_base_url: string
  llm_api_key: string
  llm_model: string
  active_provider_id: string
  active_model_id: string
  reasoning_effort: string
  harness_auto_propose: boolean
  theme: string
  workspace_dir: string
  system_prompt: string
  search_enabled: boolean
  search_engine: string
  search_auto_intent: boolean
  search_searxng_url: string
  search_tavily_key: string
  search_exa_key: string
  search_you_key: string
}

export interface WebSearchResultItem {
  title: string
  url: string
  snippet: string
  engine: string
}

export interface WebSearchTestResponse {
  ok: boolean
  query?: string
  engine_used?: string
  intent?: string
  results?: WebSearchResultItem[]
  attempted?: string[]
  fallback_note?: string
  error?: string
  duration_ms: number
}

export interface SystemPromptPreview {
  core_prompt: string
  custom_prompt: string
  core_tokens: number
  custom_tokens: number
  total_tokens: number
}

export interface ReasoningLevel {
  label: string
  value: string
}

export interface LLMModelConfig {
  id: string
  name: string
  enabled: boolean
  supports_vision: boolean
  supports_reasoning: boolean
  reasoning_effort: string
  reasoning_param?: string
  reasoning_levels?: ReasoningLevel[]
  max_tokens: number
  context_window: number
}

export interface LLMProvider {
  id: string
  name: string
  adapter: string
  base_url: string
  api_key: string
  enabled: boolean
  models: LLMModelConfig[]
  created_at?: string
  updated_at?: string
}

export interface ChatImageInput {
  name?: string
  data_url: string
}

export interface ChatAttachment {
  doc_id?: string
  path?: string
  title?: string
}

export interface SessionSearchHit {
  session_id: string
  title: string
  group_name: string
  match_kind?: 'title' | 'message'
  snippet: string
}

export interface DocumentItem {
  id: string
  kind: 'library' | 'memory' | 'inbox'
  rel_path: string
  title: string
  mime_type: string
  size_bytes: number
  tags: string[]
  excerpt: string
  mtime: string
  created_at: string
}

export interface SearchHit {
  doc_id: string
  kind: string
  rel_path: string
  title: string
  tags: string[]
  snippet: string
  score: number
}

export interface MemoryItem {
  id: string
  kind: 'profile' | 'preference' | 'fact' | 'event' | string
  title: string
  content: string
  tags: string[]
  source: 'chat' | 'manual' | string
  importance: number
  status: string
  created_at: string
  updated_at: string
  last_used_at?: string
}

export interface Backlink {
  source_doc_id: string
  source_title: string
  source_path: string
  excerpt: string
}

export interface GraphData {
  nodes: { id: string; title: string; kind: string; path: string; deg: number }[]
  edges: { source: string; target: string }[]
}

export interface RecurrenceRule {
  type: 'none' | 'daily' | 'weekly' | 'monthly' | 'custom'
  time?: string
  weekdays?: number[]
  day_of_month?: number
}

export interface CalendarEvent {
  id: string
  title: string
  notes: string
  kind: 'reminder' | 'skill_cron' | 'scheduled_task' | 'report_notice'
  start_at?: string
  end_at?: string
  cron_expr: string
  recurrence?: RecurrenceRule
  skill_id: string
  task_id?: string
  source_type?: 'manual' | 'scheduled_task' | 'collection' | 'report_notice'
  payload?: Record<string, any>
  status: 'active' | 'done' | 'paused'
  last_run_at?: string
  created_at: string
}

export interface SkillRefItem {
  kind: 'scheduled_task' | 'calendar_event' | 'report_group'
  id: string
  name: string
}

export interface ScheduledTask {
  id: string
  name: string
  description: string
  skill_id: string
  report_group_id?: string
  recurrence: RecurrenceRule
  cron_expr: string
  enabled: boolean
  show_in_calendar: boolean
  last_run_at?: string
  last_status: string
  last_message: string
  created_at: string
  updated_at: string
}

export interface CollectionTask {
  id: string
  name: string
  description: string
  vault_dir: string
  cycle_type: 'monthly' | 'yearly' | 'custom'
  window_start_day: number
  window_end_day: number
  start_date: string
  end_date: string
  remind_days_before: number
  remind_time: string
  requirement_mode: 'fixed_tags' | 'year_months'
  required_tags: string[]
  show_in_calendar: boolean
  enabled: boolean
  last_reminded_key: string
  created_at: string
  updated_at: string
}

export interface CollectionItem {
  id: string
  task_id: string
  period_key: string
  tag: string
  doc_id: string
  doc_title: string
  doc_rel_path: string
  created_at: string
}

export interface CollectionTagStatus {
  tag: string
  completed: boolean
  items: CollectionItem[]
}

export interface CollectionTaskView {
  task: CollectionTask
  period_key: string
  required_tags: string[]
  tag_statuses: CollectionTagStatus[]
  completed_count: number
  total_count: number
  is_complete: boolean
  window_label: string
  deadline_date: string
}

export interface ReportGroup {
  id: string
  name: string
  description: string
  skill_id: string
  source_mode: 'collection' | 'folder' | 'files' | 'mixed'
  collection_task_id?: string
  source_folder: string
  source_doc_ids: string[]
  trigger_mode: 'on_complete' | 'scheduled' | 'both' | 'manual'
  recurrence: RecurrenceRule
  cron_expr: string
  output_dir: string
  output_formats: string[]
  enabled: boolean
  last_run_at?: string
  last_output_id?: string
  last_session_id?: string
  last_trigger_reason: string
  last_triggered_period: string
  last_status: string
  created_at: string
  updated_at: string
}

export interface LiveToolStep {
  name: string
  done?: boolean
  duration_ms?: number
}

export interface PendingInteraction {
  id: string
  session_id: string
  group_id: string
  group_name: string
  kind: 'tool_ask' | 'followup'
  title: string
  question: string
  options: string[]
  allow_custom: boolean
  placeholder?: string
  created_at: string
}

export interface LiveSessionState {
  session_id: string
  group_id?: string
  group_name?: string
  streaming: boolean
  status: string
  thinking_content: string
  live_content: string
  active_tools: LiveToolStep[]
  pending_interaction?: PendingInteraction
}

export interface ReportGroupRunStart {
  session_id: string
  group_id: string
  group_name: string
  status: string
}

export interface SkillSlotSpec {
  key: string
  label: string
  required: boolean
  source: 'file' | 'memory'
  match: {
    ext?: string[]
    name_contains?: string[]
    tag?: string
    kind?: string
  }
}

export interface WorkflowStepSpec {
  id: string
  title: string
  instruction: string
  require_approval?: boolean
}

export interface Skill {
  id: string
  name: string
  description: string
  dir_path?: string
  trigger_mode: 'auto_when_full' | 'ask_before_run' | 'manual'
  cycle: 'ongoing' | 'weekly' | 'monthly'
  slots: SkillSlotSpec[]
  workflow: { steps: WorkflowStepSpec[] }
  output: { formats: string[]; dir: string }
  enabled: boolean
  skill_md?: string
}

export interface SkillBatch {
  id: string
  skill_id: string
  batch_key: string
  status: string
  filled_slots: Record<string, string[]>
  updated_at: string
}

export interface SkillFileInfo {
  path: string
  size: number
}

export interface SkillStatusView {
  skill: Skill
  active_batch: SkillBatch
  filled_count: number
  total_required: number
  is_ready: boolean
  missing_labels: string[]
  references?: SkillRefItem[]
  scheduled_ref_count?: number
  report_group_ref_count?: number
  files?: SkillFileInfo[]
}

export interface WorkflowRun {
  id: string
  skill_id: string
  batch_id?: string
  status: string
  checkpoint_id: string
  interrupt_info?: {
    interrupt_id?: string
    info?: { step_title?: string; reason?: string }
  }
  summary: string
  error_message: string
  started_at: string
  finished_at?: string
}

export interface OutputRecord {
  id: string
  run_id?: string
  skill_id: string
  title: string
  rel_path: string
  format: string
  formats: string[]
  source_doc_ids: string[]
  created_at: string
}

export interface PluginTableSpec {
  name: string
  description?: string
  columns: { name: string; type: string; required?: boolean; default?: string }[]
}

export interface PluginTableInfo {
  name: string
  physical_table: string
  row_count: number
  columns: string[]
}

export interface UIBlock {
  type: 'kpi_grid' | 'data_table' | 'record_form' | 'markdown_card' | 'action_bar' | 'html_widget'
  title: string
  collection?: string
  table?: string
  content?: string
  html?: string
  css?: string
  height?: number
  metrics?: { label: string; field?: string; agg?: string; equals?: string; value?: string; tone?: string }[]
  columns?: { key: string; label: string; type?: string }[]
  fields?: { key: string; label: string; type: string; required?: boolean; options?: string[] }[]
  actions?: { label: string; action: string; style?: string }[]
}

export interface HarnessPlugin {
  id: string
  name: string
  description: string
  icon: string
  version: string
  status: 'staging' | 'active' | 'disabled'
  sidebar_entry: boolean
  manifest: {
    permissions?: string[]
    tables?: PluginTableSpec[]
    actions?: { name: string; description: string; type: string; collection?: string; table?: string }[]
  }
  ui_schema: UIBlock[]
  installed_at: string
}

export interface PluginRecord {
  id: string
  plugin_id: string
  collection: string
  data: Record<string, any>
  created_at: string
  updated_at: string
}

export interface ChatSession {
  id: string
  title: string
  group_name: string
  workspace_id: string
  pinned: boolean
  created_at: string
  updated_at: string
}

export interface WorkspaceProfile {
  id: string
  name: string
  read_dirs: string[]
  output_dir: string
  is_default: boolean
  created_at?: string
}

export interface TraceStep {
  type: string
  name: string
  status: string
  duration_ms: number
  summary?: string
}

export interface ContextBreakdown {
  system: number
  tools: number
  skills: number
  history: number
  tool_outputs: number
}

export interface SourceRef {
  doc_id: string
  title: string
  kind: string
  rel_path?: string
  heading?: string
}

export interface TeamTaskRun {
  id: string
  role: string
  title: string
  goal: string
  context_mode?: 'clean' | 'fork' | string
  depends_on?: string[]
  wave?: number
  status: 'pending' | 'running' | 'done' | 'error' | string
  current_tool?: string
  tools?: string[]
  summary?: string
  error?: string
  duration_ms?: number
  prompt_tokens?: number
  completion_tokens?: number
  cached_tokens?: number
  total_tokens?: number
}

export interface TeamRunState {
  goal?: string
  stage: 'planning' | 'running' | 'synthesizing' | 'done' | 'error' | string
  tasks: TeamTaskRun[]
  waves?: number
  duration_ms?: number
  total_tokens?: number
}

export interface ChatTelemetry {
  id: number
  session_id: string
  round_index: number
  model_name: string
  status: string
  prompt_tokens: number
  completion_tokens: number
  cached_tokens: number
  total_tokens: number
  context_used?: number
  context_window: number
  ttft_ms: number
  duration_ms: number
  tok_per_sec: number
  tool_steps: number
  usage_source: string
  breakdown: ContextBreakdown
  trace: TraceStep[]
  sources?: SourceRef[]
  team_run?: TeamRunState
  error_message?: string
  created_at: string
}

export interface SessionTelemetrySummary {
  rounds: number
  total_steps: number
  total_tokens: number
  prompt_tokens: number
  cached_tokens: number
  cache_hit_rate: number
  context_used: number
  context_window: number
  context_percent: number
  avg_tok_per_sec: number
  error_count: number
}

export interface StreamChatEvent {
  type: string
  content?: string
  tool?: string
  duration_ms?: number
  summary?: string
  artifact_kind?: 'plugin' | 'skill'
  artifact_id?: string
  artifact_name?: string
  team_run?: TeamRunState
  telemetry?: ChatTelemetry
  session_summary?: SessionTelemetrySummary
}

export interface ChatMessage {
  id: number
  session_id: string
  role: 'user' | 'assistant'
  content: string
  tool_calls?: { name: string }[]
  created_at: string
}

let cachedBase: string | null = null

export interface WailsDesktopBridge {
  GetAPIBaseURL?: () => Promise<string>
  GetStartError?: () => Promise<string>
  OpenWorkspace?: () => Promise<void>
  PickFiles?: () => Promise<string[] | null>
  ImportLocalFiles?: (
    paths: string[],
    folder: string,
  ) => Promise<{ id: string; title: string; rel_path: string; kind: string }[]>
  ReadImageDataURL?: (path: string) => Promise<string>
  RevealOutputFolder?: (outputID: string) => Promise<void>
  PickDirectory?: (title: string) => Promise<string>
  WindowMinimise?: () => Promise<void>
  WindowToggleMaximise?: () => Promise<void>
  WindowClose?: () => Promise<void>
}

export function getWailsBridge(): WailsDesktopBridge | undefined {
  const w = window as unknown as { go?: { main?: { DesktopApp?: WailsDesktopBridge } } }
  return w.go?.main?.DesktopApp
}

export async function getApiBase(): Promise<string> {
  if (cachedBase) return cachedBase
  const bridge = getWailsBridge()
  if (bridge?.GetAPIBaseURL) {
    const url = await bridge.GetAPIBaseURL()
    if (url) {
      cachedBase = url.replace(/\/$/, '')
      return cachedBase
    }
    const err = await bridge.GetStartError?.()
    throw new Error(err || '内置数据库与后端服务启动中或启动失败')
  }
  cachedBase = ''
  return cachedBase
}

export class ApiError extends Error {
  status: number
  data?: any
  constructor(message: string, status: number, data?: any) {
    super(message)
    this.status = status
    this.data = data
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const base = await getApiBase()
  const res = await fetch(`${base}/api/v1${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }))
    throw new ApiError(err.error || res.statusText, res.status, err)
  }
  return res.json()
}

export const api = {
  getSettings: () => req<AppSettings>('/settings'),
  saveSettings: (s: AppSettings) => req<AppSettings>('/settings', { method: 'PUT', body: JSON.stringify(s) }),
  getSystemPrompt: () => req<SystemPromptPreview>('/system-prompt'),
  testWebSearch: (payload: {
    query: string
    engine: string
    searxng_url?: string
    tavily_key?: string
    exa_key?: string
    you_key?: string
  }) => req<WebSearchTestResponse>('/search/test', { method: 'POST', body: JSON.stringify(payload) }),

  listProviders: () => req<LLMProvider[]>('/providers'),
  saveProvider: (p: Partial<LLMProvider>) =>
    req<LLMProvider>('/providers', { method: 'POST', body: JSON.stringify(p) }),
  deleteProvider: (id: string) => req<{ ok: boolean }>(`/providers/${id}`, { method: 'DELETE' }),
  fetchProviderModels: (adapter: string, base_url: string, api_key: string) =>
    req<{ models: LLMModelConfig[] }>('/providers/fetch-models', {
      method: 'POST',
      body: JSON.stringify({ adapter, base_url, api_key }),
    }),
  testProvider: (adapter: string, base_url: string, api_key: string) =>
    req<{ ok: boolean; latency_ms: number; models_count?: number; error?: string }>('/providers/test', {
      method: 'POST',
      body: JSON.stringify({ adapter, base_url, api_key }),
    }),

  listVaultDirs: () => req<string[]>('/vault/dirs'),
  createVaultDir: (path: string) =>
    req<{ path: string; dirs: string[] }>('/vault/dirs', { method: 'POST', body: JSON.stringify({ path }) }),
  listDocuments: (kind = '', tag = '') =>
    req<DocumentItem[]>(`/vault/documents?kind=${encodeURIComponent(kind)}&tag=${encodeURIComponent(tag)}`),
  searchVault: (q: string, kind = '') =>
    req<SearchHit[]>(`/vault/search?q=${encodeURIComponent(q)}&kind=${encodeURIComponent(kind)}`),
  getGraph: () => req<GraphData>('/vault/graph'),
  getDocumentText: (id: string) =>
    req<{ document: DocumentItem; content: string; backlinks: Backlink[] }>(`/vault/document/${id}/text`),
  readMemory: (path: string) =>
    req<{ document: DocumentItem; content: string; backlinks: Backlink[] }>(`/vault/memory?path=${encodeURIComponent(path)}`),
  saveMemory: (path: string, content: string) =>
    req<{ document: DocumentItem; backlinks: Backlink[] }>('/vault/memory', {
      method: 'PUT',
      body: JSON.stringify({ path, content }),
    }),
  deleteVaultFile: (path: string) =>
    req<{ ok: boolean }>(`/vault/file?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  listMemories: (kind = '', q = '') =>
    req<MemoryItem[]>(`/memories?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(q)}`),
  createMemory: (payload: { kind?: string; title?: string; content: string; tags?: string[]; importance?: number }) =>
    req<MemoryItem>('/memories', { method: 'POST', body: JSON.stringify(payload) }),
  deleteMemory: (id: string) => req<{ ok: boolean }>(`/memories/${id}`, { method: 'DELETE' }),
  uploadFile: async (file: File, opts?: { folder?: string; skill_id?: string; slot_key?: string }) => {
    const fd = new FormData()
    fd.append('file', file)
    if (opts?.folder) fd.append('folder', opts.folder)
    if (opts?.skill_id) fd.append('skill_id', opts.skill_id)
    if (opts?.slot_key) fd.append('slot_key', opts.slot_key)
    return req<DocumentItem>('/vault/upload', { method: 'POST', body: fd })
  },

  listCalendar: () => req<CalendarEvent[]>('/calendar/events'),
  upsertCalendar: (ev: Partial<CalendarEvent>) =>
    req<CalendarEvent>('/calendar/events', { method: 'POST', body: JSON.stringify(ev) }),
  completeCalendar: (id: string) => req<{ ok: boolean }>(`/calendar/events/${id}/complete`, { method: 'POST' }),
  snoozeCalendar: (id: string, minutes = 15) =>
    req<{ ok: boolean }>(`/calendar/events/${id}/snooze`, { method: 'POST', body: JSON.stringify({ minutes }) }),
  deleteCalendar: (id: string) => req<{ ok: boolean }>(`/calendar/events/${id}`, { method: 'DELETE' }),

  listSkills: () => req<SkillStatusView[]>('/skills'),
  saveSkill: (sk: Skill) => req<Skill>('/skills', { method: 'POST', body: JSON.stringify(sk) }),
  importLocalSkillDir: (path: string) =>
    req<Skill>('/skills/import-local', { method: 'POST', body: JSON.stringify({ path }) }),
  importSkillFile: async (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return req<Skill>('/skills/import-file', { method: 'POST', body: fd })
  },
  importSkillFiles: async (files: File[], paths: string[], folderName = '') => {
    const fd = new FormData()
    files.forEach((f, i) => {
      fd.append('file', f)
      fd.append('paths', paths[i] || f.name)
    })
    if (folderName) fd.append('folder_name', folderName)
    return req<Skill>('/skills/import-files', { method: 'POST', body: fd })
  },
  listSkillFiles: (skillID: string) => req<SkillFileInfo[]>(`/skills/${skillID}/files`),
  uploadSkillFiles: async (skillID: string, files: File[], paths?: string[], dir?: string) => {
    const fd = new FormData()
    if (dir) fd.append('dir', dir)
    files.forEach((f, i) => {
      fd.append('file', f)
      fd.append('paths', paths?.[i] || f.name)
    })
    return req<SkillFileInfo[]>(`/skills/${skillID}/files`, { method: 'POST', body: fd })
  },
  readSkillFile: (skillID: string, path: string) =>
    req<{ path: string; content: string; is_binary: boolean; size: number }>(
      `/skills/${skillID}/file?path=${encodeURIComponent(path)}`,
    ),
  saveSkillFile: (skillID: string, path: string, content: string) =>
    req<SkillFileInfo>(`/skills/${skillID}/file`, {
      method: 'PUT',
      body: JSON.stringify({ path, content }),
    }),
  deleteSkillFile: (skillID: string, path: string) =>
    req<{ ok: boolean }>(`/skills/${skillID}/file?path=${encodeURIComponent(path)}`, { method: 'DELETE' }),
  installSkillFromURL: (url: string) =>
    req<Skill>('/skills/install-url', { method: 'POST', body: JSON.stringify({ url }) }),
  deleteSkill: (id: string) => req<{ ok: boolean }>(`/skills/${id}`, { method: 'DELETE' }),
  unbindSkill: (id: string) => req<{ ok: boolean; unbound: number }>(`/skills/${id}/unbind`, { method: 'POST' }),
  assignSlotDoc: (skillID: string, slotKey: string, docID: string) =>
    req<SkillStatusView>(`/skills/${skillID}/slots/${slotKey}`, { method: 'POST', body: JSON.stringify({ doc_id: docID }) }),
  runSkill: (skillID: string) => req<WorkflowRun>(`/skills/${skillID}/run`, { method: 'POST' }),

  listSchedules: () => req<ScheduledTask[]>('/schedules'),
  saveSchedule: (t: Partial<ScheduledTask>) =>
    req<ScheduledTask>('/schedules', { method: 'POST', body: JSON.stringify(t) }),
  toggleSchedule: (id: string, enabled: boolean) =>
    req<ScheduledTask>(`/schedules/${id}/toggle`, { method: 'POST', body: JSON.stringify({ enabled }) }),
  runSchedule: (id: string) => req<any>(`/schedules/${id}/run`, { method: 'POST' }),
  deleteSchedule: (id: string) => req<{ ok: boolean }>(`/schedules/${id}`, { method: 'DELETE' }),

  listCollections: () => req<CollectionTaskView[]>('/collections'),
  saveCollection: (t: Partial<CollectionTask>) =>
    req<CollectionTaskView>('/collections', { method: 'POST', body: JSON.stringify(t) }),
  deleteCollection: (id: string) => req<{ ok: boolean }>(`/collections/${id}`, { method: 'DELETE' }),
  uploadToCollection: async (id: string, file: File, opts?: { period_key?: string; tag?: string }) => {
    const fd = new FormData()
    fd.append('file', file)
    if (opts?.period_key) fd.append('period_key', opts.period_key)
    if (opts?.tag) fd.append('tag', opts.tag)
    return req<CollectionTaskView>(`/collections/${id}/upload`, { method: 'POST', body: fd })
  },
  linkDocToCollection: (id: string, payload: { period_key?: string; tag?: string; doc_id: string }) =>
    req<CollectionTaskView>(`/collections/${id}/link-doc`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteCollectionItem: (taskID: string, itemID: string) =>
    req<CollectionTaskView>(`/collections/${taskID}/items/${itemID}`, { method: 'DELETE' }),

  listReportGroups: () => req<ReportGroup[]>('/report-groups'),
  saveReportGroup: (g: Partial<ReportGroup>) =>
    req<ReportGroup>('/report-groups', { method: 'POST', body: JSON.stringify(g) }),
  toggleReportGroup: (id: string, enabled: boolean) =>
    req<ReportGroup>(`/report-groups/${id}/toggle`, { method: 'POST', body: JSON.stringify({ enabled }) }),
  runReportGroup: (id: string, reason = '') =>
    req<ReportGroupRunStart>(`/report-groups/${id}/run`, { method: 'POST', body: JSON.stringify({ reason }) }),
  deleteReportGroup: (id: string) => req<{ ok: boolean }>(`/report-groups/${id}`, { method: 'DELETE' }),

  getSessionLive: (sessionID: string) => req<LiveSessionState>(`/chat/sessions/${sessionID}/live`),
  listInteractions: () => req<PendingInteraction[]>('/interactions'),
  replyInteraction: (id: string, answer: string) =>
    req<{ ok: boolean }>(`/interactions/${id}/reply`, { method: 'POST', body: JSON.stringify({ answer }) }),
  cancelInteraction: (id: string) =>
    req<{ ok: boolean }>(`/interactions/${id}/cancel`, { method: 'POST' }),
  listRuns: () => req<WorkflowRun[]>('/runs'),
  resumeRun: (runID: string, feedback = '') =>
    req<WorkflowRun>(`/runs/${runID}/resume`, { method: 'POST', body: JSON.stringify({ feedback }) }),

  listOutputs: () => req<OutputRecord[]>('/outputs'),
  getOutputContent: (id: string) =>
    req<{ output: OutputRecord; content: string; markdown: string; html: string; sources: DocumentItem[] }>(`/outputs/${id}/content`),
  getOutputDownloadUrl: async (id: string, format: string) => {
    const base = await getApiBase()
    return `${base}/api/v1/outputs/${id}/download?format=${encodeURIComponent(format)}`
  },
  deleteOutput: (id: string) => req<{ ok: boolean }>(`/outputs/${id}`, { method: 'DELETE' }),

  listHarness: () => req<HarnessPlugin[]>('/harness/registry'),
  proposeHarness: (spec: unknown) => req<HarnessPlugin>('/harness/propose', { method: 'POST', body: JSON.stringify(spec) }),
  approveHarness: (id: string) => req<HarnessPlugin>(`/harness/plugins/${id}/approve`, { method: 'POST' }),
  updateHarness: (id: string, spec: unknown) =>
    req<HarnessPlugin>(`/harness/plugins/${id}`, { method: 'PUT', body: JSON.stringify(spec) }),
  validateHarness: (spec: unknown) =>
    req<{ score: number; warnings: string[]; errors: string[] }>('/harness/validate', {
      method: 'POST',
      body: JSON.stringify(spec),
    }),
  getHarnessHistory: (id: string) => req<{ versions: string[] }>(`/harness/plugins/${id}/history`),
  rollbackHarness: (id: string, version: string) =>
    req<HarnessPlugin>(`/harness/plugins/${id}/rollback`, { method: 'POST', body: JSON.stringify({ version }) }),
  toggleHarness: (id: string, enabled: boolean) =>
    req<HarnessPlugin>(`/harness/plugins/${id}/toggle`, { method: 'POST', body: JSON.stringify({ enabled }) }),
  deleteHarness: (id: string) => req<{ ok: boolean }>(`/harness/plugins/${id}`, { method: 'DELETE' }),
  listPluginRecords: (id: string, collection = 'default') =>
    req<PluginRecord[]>(`/harness/plugins/${id}/records?collection=${encodeURIComponent(collection)}`),
  upsertPluginRecord: (id: string, collection: string, data: Record<string, any>, recordID?: string) =>
    req<PluginRecord>(`/harness/plugins/${id}/records`, {
      method: 'POST',
      body: JSON.stringify({ id: recordID, collection, data }),
    }),
  deletePluginRecord: (id: string, recordID: string) =>
    req<{ ok: boolean }>(`/harness/plugins/${id}/records/${recordID}`, { method: 'DELETE' }),
  listPluginTables: (id: string) => req<PluginTableInfo[]>(`/harness/plugins/${id}/tables`),
  listPluginTableRows: (id: string, table: string) =>
    req<Record<string, any>[]>(`/harness/plugins/${id}/tables/${encodeURIComponent(table)}/rows`),
  upsertPluginTableRow: (id: string, table: string, row: Record<string, any>) =>
    req<Record<string, any>>(`/harness/plugins/${id}/tables/${encodeURIComponent(table)}/rows`, {
      method: 'POST',
      body: JSON.stringify(row),
    }),
  deletePluginTableRow: (id: string, table: string, rowID: string) =>
    req<{ ok: boolean }>(`/harness/plugins/${id}/tables/${encodeURIComponent(table)}/rows/${rowID}`, { method: 'DELETE' }),
  invokePluginAction: (id: string, action: string, payload: Record<string, any>) =>
    req<any>(`/harness/plugins/${id}/actions/${action}`, { method: 'POST', body: JSON.stringify(payload) }),

  listWorkspaces: () => req<WorkspaceProfile[]>('/workspaces'),
  saveWorkspace: (ws: Partial<WorkspaceProfile>) =>
    req<WorkspaceProfile>('/workspaces', { method: 'POST', body: JSON.stringify(ws) }),
  deleteWorkspace: (id: string) => req<{ ok: boolean }>(`/workspaces/${id}`, { method: 'DELETE' }),

  listChatSessions: () => req<ChatSession[]>('/chat/sessions'),
  searchChatSessions: (q: string) =>
    req<SessionSearchHit[]>(`/chat/sessions/search?q=${encodeURIComponent(q)}`),
  deleteChatGroup: (name: string) =>
    req<{ ok: boolean; deleted_sessions: number }>(`/chat/groups/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  createChatSession: (title = '新会话', group_name = '默认分组', workspace_id = 'default') =>
    req<ChatSession>('/chat/sessions', { method: 'POST', body: JSON.stringify({ title, group_name, workspace_id }) }),
  updateChatSession: (
    id: string,
    patch: { title?: string; group_name?: string; workspace_id?: string; pinned?: boolean },
  ) => req<ChatSession>(`/chat/sessions/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteChatSession: (id: string) => req<{ ok: boolean }>(`/chat/sessions/${id}`, { method: 'DELETE' }),
  forkChatSession: (id: string) => req<ChatSession>(`/chat/sessions/${id}/fork`, { method: 'POST' }),
  listChatMessages: (id: string) => req<ChatMessage[]>(`/chat/sessions/${id}/messages`),
  getChatTelemetry: (id: string) =>
    req<{ items: ChatTelemetry[]; summary: SessionTelemetrySummary }>(`/chat/sessions/${id}/telemetry`),
  streamChat: async (
    sessionID: string,
    message: string,
    opts: {
      workspace_id?: string
      provider_id?: string
      model_id?: string
      reasoning_effort?: string
      mode?: string
      permission?: string
      images?: ChatImageInput[]
      attachments?: ChatAttachment[]
    },
    onEvent: (ev: StreamChatEvent) => void,
  ) => {
    const base = await getApiBase()
    const res = await fetch(`${base}/api/v1/chat/sessions/${sessionID}/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, ...opts }),
    })
    if (!res.ok || !res.body) {
      throw new Error('流式对话连接失败')
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const chunks = buf.split('\n\n')
      buf = chunks.pop() || ''
      for (const c of chunks) {
        const line = c.split('\n').find((l) => l.startsWith('data: '))
        if (!line) continue
        try {
          onEvent(JSON.parse(line.slice(6)))
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
  },

  wsRoots: (workspaceID = '') =>
    req<{ primary: string; roots: string[] }>(`/workspace-tools/roots?workspace_id=${encodeURIComponent(workspaceID)}`),
  wsTree: (workspaceID = '', path = '') =>
    req<{ root: string; path: string; entries: WsTreeEntry[] }>(
      `/workspace-tools/tree?workspace_id=${encodeURIComponent(workspaceID)}&path=${encodeURIComponent(path)}`,
    ),
  wsPreview: (workspaceID = '', path: string) =>
    req<WsFilePreview>(
      `/workspace-tools/preview?workspace_id=${encodeURIComponent(workspaceID)}&path=${encodeURIComponent(path)}`,
    ),
  wsSaveFile: (workspace_id: string, path: string, content: string) =>
    req<{ ok: boolean; path: string; size: number; mod_time: string }>('/workspace-tools/file', {
      method: 'PUT',
      body: JSON.stringify({ workspace_id, path, content }),
    }),
  wsDownloadUrl: async (workspaceID = '', path: string, inline = false) => {
    const base = await getApiBase()
    return `${base}/api/v1/workspace-tools/download?workspace_id=${encodeURIComponent(workspaceID)}&path=${encodeURIComponent(path)}${inline ? '&inline=1' : ''}`
  },
  wsUploadFiles: async (workspaceID: string, dir: string, files: File[], paths?: string[]) => {
    const fd = new FormData()
    fd.append('workspace_id', workspaceID)
    if (dir) fd.append('dir', dir)
    files.forEach((f, i) => {
      fd.append('file', f)
      fd.append('paths', paths?.[i] || f.name)
    })
    return req<{ ok: boolean; count: number; files: string[] }>('/workspace-tools/upload', {
      method: 'POST',
      body: fd,
    })
  },
  wsMkdir: (workspace_id: string, parent: string, name: string) =>
    req<{ ok: boolean; path: string; rel_path: string }>('/workspace-tools/mkdir', {
      method: 'POST',
      body: JSON.stringify({ workspace_id, parent, name }),
    }),
  wsDeleteFile: (workspaceID = '', path: string) =>
    req<{ ok: boolean }>(
      `/workspace-tools/file?workspace_id=${encodeURIComponent(workspaceID)}&path=${encodeURIComponent(path)}`,
      { method: 'DELETE' },
    ),
  termExec: (workspace_id: string, cwd: string, command: string) =>
    req<{ cwd: string; exit_code: number; stdout: string; stderr: string; duration_ms?: number }>(
      '/workspace-tools/terminal/exec',
      { method: 'POST', body: JSON.stringify({ workspace_id, cwd, command }) },
    ),
  gitStatus: (workspaceID = '') =>
    req<GitStatusResponse>(`/workspace-tools/git/status?workspace_id=${encodeURIComponent(workspaceID)}`),
  gitDiff: (workspaceID = '', path: string, staged = false) =>
    req<{ path: string; diff: string }>(
      `/workspace-tools/git/diff?workspace_id=${encodeURIComponent(workspaceID)}&path=${encodeURIComponent(path)}${staged ? '&staged=true' : ''}`,
    ),
  gitStage: (workspace_id: string, path = '', all = false) =>
    req<{ ok: boolean; staged_changes?: GitFileChange[]; changes?: GitFileChange[]; output?: string }>(
      '/workspace-tools/git/stage',
      {
        method: 'POST',
        body: JSON.stringify({ workspace_id, path, all }),
      },
    ),
  gitUnstage: (workspace_id: string, path = '', all = false) =>
    req<{ ok: boolean; staged_changes?: GitFileChange[]; changes?: GitFileChange[]; output?: string }>(
      '/workspace-tools/git/unstage',
      {
        method: 'POST',
        body: JSON.stringify({ workspace_id, path, all }),
      },
    ),
  gitDiscard: (workspace_id: string, path = '', all = false, untracked = false) =>
    req<{ ok: boolean; staged_changes?: GitFileChange[]; changes?: GitFileChange[]; output?: string }>(
      '/workspace-tools/git/discard',
      {
        method: 'POST',
        body: JSON.stringify({ workspace_id, path, all, untracked }),
      },
    ),
  gitCommit: (workspace_id: string, message: string, stage_all = true) =>
    req<{ ok: boolean; output: string }>('/workspace-tools/git/commit', {
      method: 'POST',
      body: JSON.stringify({ workspace_id, message, stage_all }),
    }),
  gitPull: (workspace_id: string) =>
    req<{ ok: boolean; output: string }>('/workspace-tools/git/pull', {
      method: 'POST',
      body: JSON.stringify({ workspace_id }),
    }),
  gitPush: (workspace_id: string) =>
    req<{ ok: boolean; output: string }>('/workspace-tools/git/push', {
      method: 'POST',
      body: JSON.stringify({ workspace_id }),
    }),
  gitCheckout: (workspace_id: string, branch: string) =>
    req<{ ok: boolean; output: string }>('/workspace-tools/git/checkout', {
      method: 'POST',
      body: JSON.stringify({ workspace_id, branch }),
    }),

  // --- AI Study Module ---
  studyListTopics: () => req<StudyTopic[]>('/study/topics'),
  studyCreateTopic: (payload: { title: string; mode: StudyMode; scope_text?: string; doc_ids?: string[] }) =>
    req<StudyTopic>('/study/topics', { method: 'POST', body: JSON.stringify(payload) }),
  studyUpdateTopic: (
    id: string,
    payload: { title?: string; mode?: StudyMode; scope_text?: string; doc_ids?: string[]; knowledge_tree?: StudyNode[] },
  ) => req<StudyTopic>(`/study/topics/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  studyDeleteTopic: (id: string) => req<{ ok: boolean }>(`/study/topics/${id}`, { method: 'DELETE' }),
  studyUploadDoc: (topicId: string, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return req<{ topic: StudyTopic; document: DocumentItem }>(`/study/topics/${topicId}/upload`, {
      method: 'POST',
      body: fd,
    })
  },
  studyParseTree: (topicId: string) => req<StudyTopic>(`/study/topics/${topicId}/parse`, { method: 'POST' }),
  studyListQuestions: (topicId: string, status = '', nodeKey = '') =>
    req<StudyQuestion[]>(
      `/study/topics/${topicId}/questions?status=${encodeURIComponent(status)}&node_key=${encodeURIComponent(nodeKey)}`,
    ),
  studyGenerateQuestions: (
    topicId: string,
    payload: { node_keys?: string[]; count?: number; mode?: StudyMode; pretest?: boolean },
  ) => req<StudyQuestion[]>(`/study/topics/${topicId}/questions/generate`, { method: 'POST', body: JSON.stringify(payload) }),
  studySubmitAnswer: (questionId: string, user_answer: string, confidence: number) =>
    req<{ question: StudyQuestion; high_risk_blindspot: boolean }>(`/study/questions/${questionId}/answer`, {
      method: 'POST',
      body: JSON.stringify({ user_answer, confidence }),
    }),
  studyDeleteQuestion: (questionId: string) => req<{ ok: boolean }>(`/study/questions/${questionId}`, { method: 'DELETE' }),
  studyListProbes: (topicId: string, questionId = '') =>
    req<StudyProbe[]>(
      `/study/topics/${topicId}/probes${questionId ? `?question_id=${encodeURIComponent(questionId)}` : ''}`,
    ),
  studyStartProbe: (questionId: string, style: StudyProbeStyle) =>
    req<{ probe: StudyProbe; variant_question?: StudyQuestion }>(`/study/questions/${questionId}/probe`, {
      method: 'POST',
      body: JSON.stringify({ style }),
    }),
  studyReplyProbe: (probeId: string, message: string) =>
    req<StudyProbe>(`/study/probes/${probeId}/reply`, { method: 'POST', body: JSON.stringify({ message }) }),
  studyListCards: (topicId: string, dueOnly = false) =>
    req<StudyCard[]>(`/study/topics/${topicId}/cards${dueOnly ? '?due_only=true' : ''}`),
  studyGenerateCards: (
    topicId: string,
    payload: { question_ids?: string[]; node_keys?: string[]; count?: number },
  ) => req<StudyCard[]>(`/study/topics/${topicId}/cards/generate`, { method: 'POST', body: JSON.stringify(payload) }),
  studyCreateCard: (
    topicId: string,
    payload: { node_key?: string; card_type?: 'qa' | 'cloze' | 'contrast'; front: string; back: string; hint?: string; source_ref?: string },
  ) => req<StudyCard>(`/study/topics/${topicId}/cards`, { method: 'POST', body: JSON.stringify(payload) }),
  studyReviewCard: (cardId: string, rating: 1 | 2 | 3 | 4) =>
    req<StudyCard>(`/study/cards/${cardId}/review`, { method: 'POST', body: JSON.stringify({ rating }) }),
  studyDeleteCard: (cardId: string) => req<{ ok: boolean }>(`/study/cards/${cardId}`, { method: 'DELETE' }),
  studyGetProgress: (topicId: string) => req<StudyProgress>(`/study/topics/${topicId}/progress`),
  studyScheduleReminder: (topicId: string, remind_time: string) =>
    req<{ id: string; title: string; cron_expr: string }>(`/study/topics/${topicId}/reminder`, {
      method: 'POST',
      body: JSON.stringify({ remind_time }),
    }),
}

export type StudyMode = 'exam' | 'self' | 'mixed'
export type StudyProbeStyle = 'variant' | 'socratic' | 'feynman'

export interface StudyNode {
  key: string
  title: string
  summary: string
  importance: number
  source_ref: string
}

export interface StudyTopic {
  id: string
  title: string
  mode: StudyMode
  scope_text: string
  doc_ids: string[]
  knowledge_tree: StudyNode[]
  created_at: string
  updated_at: string
}

export interface StudyQuestion {
  id: string
  topic_id: string
  node_key: string
  q_type: 'single' | 'multi' | 'judge' | 'blank' | 'short' | 'case'
  bloom_level: number
  is_pretest: boolean
  prompt: string
  options: string[]
  answer: string
  rubric: string
  explanation: string
  source_ref: string
  user_answer: string
  confidence: number
  status: 'unanswered' | 'correct' | 'wrong'
  score: number
  error_type: '' | 'concept' | 'memory' | 'careless' | 'transfer'
  error_analysis: string
  attempt_count: number
  parent_question_id?: string
  created_at: string
  updated_at: string
}

export interface StudyProbeMessage {
  role: 'assistant' | 'user'
  content: string
  created_at: string
}

export interface StudyProbe {
  id: string
  topic_id: string
  question_id?: string
  node_key: string
  style: StudyProbeStyle
  messages: StudyProbeMessage[]
  passed: boolean
  feedback: string
  created_at: string
  updated_at: string
}

export interface StudyCard {
  id: string
  topic_id: string
  node_key: string
  card_type: 'qa' | 'cloze' | 'contrast'
  front: string
  back: string
  hint: string
  source_ref: string
  ease_factor: number
  interval_days: number
  repetitions: number
  lapses: number
  due_at: string
  last_reviewed_at?: string
  created_at: string
}

export interface StudyNodeProgress {
  node_key: string
  title: string
  summary: string
  importance: number
  question_count: number
  answered_count: number
  correct_count: number
  wrong_count: number
  blindspot_count: number
  probes_passed: number
  due_cards: number
  mastered_cards: number
  mastery_pct: number
  status: 'unstarted' | 'weak' | 'learning' | 'mastered'
}

export interface StudyProgress {
  topic_id: string
  total_questions: number
  answered: number
  correct: number
  wrong: number
  accuracy_pct: number
  high_risk_blindspots: number
  probes_total: number
  probes_passed: number
  total_cards: number
  due_cards: number
  mastered_cards: number
  overall_mastery_pct: number
  nodes: StudyNodeProgress[]
  bloom_stats: { level: number; total: number; correct: number }[]
  interleaved_queue: {
    kind: 'question' | 'card'
    id: string
    node_key: string
    reason: string
    prompt: string
    bloom_level?: number
  }[]
}
