import { create } from 'zustand'
import {
  api,
  getApiBase,
  getWailsBridge,
  type AppSettings,
  type CalendarEvent,
  type ChatSession,
  type CollectionTaskView,
  type DocumentItem,
  type HarnessPlugin,
  type LLMProvider,
  type LiveSessionState,
  type OutputRecord,
  type PendingInteraction,
  type ReportGroup,
  type ScheduledTask,
  type SkillStatusView,
  type WorkflowRun,
  type WorkspaceProfile,
} from '../lib/api'

// Extract the trailing folder segment (e.g. "E:\My code life\kairo\build\bin-win" -> "bin-win").
export function folderGroupName(dirPath?: string | null): string {
  const clean = (dirPath || '').trim().replace(/[\\/]+$/, '')
  if (!clean) return ''
  const parts = clean.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || ''
}

export type NavTarget =
  | 'chat'
  | 'calendar'
  | 'schedules'
  | 'collections'
  | 'vault'
  | 'study'
  | 'files'
  | 'skills'
  | 'outputs'
  | 'harness-studio'
  | `plugin:${string}`

export interface ToastItem {
  id: string
  title: string
  body: string
  kind?: 'info' | 'success' | 'warning'
  eventId?: string
  pluginId?: string
  outputId?: string
  outputPath?: string
  outputFormat?: string
  outputFormats?: string[]
  navTarget?: NavTarget
  sessionId?: string
}

interface AppState {
  activeNav: NavTarget
  sidebarCollapsed: boolean
  inspectorOpen: boolean
  workspaceModalOpen: boolean
  selectedMemoryPath: string | null
  selectedFilePath: string | null
  selectedOutputId: string | null
  spotlightOpen: boolean
  settingsOpen: boolean
  theme: 'light' | 'dark' | 'system'
  backendReady: boolean
  backendError: string | null

  settings: AppSettings | null
  providers: LLMProvider[]
  activeProviderID: string
  activeModelID: string
  activeEffort: string
  workspaces: WorkspaceProfile[]
  activeWorkspaceID: string
  customGroups: string[]
  documents: DocumentItem[]
  vaultDirs: string[]
  events: CalendarEvent[]
  schedules: ScheduledTask[]
  collections: CollectionTaskView[]
  reportGroups: ReportGroup[]
  preselectedCollectionForGroup: string | null
  skills: SkillStatusView[]
  runs: WorkflowRun[]
  outputs: OutputRecord[]
  plugins: HarnessPlugin[]
  chatSessions: ChatSession[]
  activeSessionID: string | null
  unreadSessionIDs: string[]
  toasts: ToastItem[]
  chatDraftPrompt: string | null
  pendingInteractions: PendingInteraction[]
  minimizedInteraction: boolean
  liveSessions: Record<string, LiveSessionState>

  setActiveNav: (nav: NavTarget) => void
  setSidebarCollapsed: (collapsed: boolean) => void
  setInspectorOpen: (open: boolean) => void
  setWorkspaceModalOpen: (open: boolean) => void
  setActiveWorkspaceID: (id: string) => void
  addCustomGroup: (name: string) => void
  addWorkspaceFolder: (bindCurrentSession?: boolean) => Promise<void>
  deleteChatGroup: (groupName: string) => Promise<void>
  openMemoryNote: (relPath: string) => void
  openFileManager: (targetPath?: string | null) => void
  openOutput: (id: string) => void
  openReportGroupCreator: (collectionTaskID?: string | null) => void
  setSpotlightOpen: (open: boolean) => void
  openInteractionModal: () => void
  setMinimizedInteraction: (v: boolean) => void
  setSettingsOpen: (open: boolean) => void
  setTheme: (theme: 'light' | 'dark' | 'system') => void
  setActiveSessionID: (id: string | null) => void
  selectActiveModel: (providerID: string, modelID: string, effort?: string) => Promise<void>
  newChatSession: (groupName?: string) => Promise<string | null>
  forkChatSession: (id: string) => Promise<void>
  markSessionUnread: (id: string, unread: boolean) => void
  updateSessionMeta: (id: string, patch: { title?: string; group_name?: string; workspace_id?: string; pinned?: boolean }) => Promise<void>
  deleteChatSession: (id: string) => Promise<void>
  askAI: (prompt: string) => void
  clearChatDraftPrompt: () => void
  pushToast: (t: Omit<ToastItem, 'id'>) => void
  dismissToast: (id: string) => void

  bootstrap: () => Promise<void>
  refreshProviders: () => Promise<void>
  refreshWorkspaces: () => Promise<void>
  refreshVault: () => Promise<void>
  refreshVaultDirs: () => Promise<void>
  refreshCalendar: () => Promise<void>
  refreshSchedules: () => Promise<void>
  refreshCollections: () => Promise<void>
  refreshReportGroups: () => Promise<void>
  refreshInteractions: () => Promise<void>
  refreshSkills: () => Promise<void>
  refreshOutputs: () => Promise<void>
  refreshHarness: () => Promise<void>
  refreshChatSessions: () => Promise<void>
  connectSSE: () => Promise<() => void>
}

export const useAppStore = create<AppState>((set, get) => ({
  activeNav: 'chat',
  sidebarCollapsed: false,
  inspectorOpen: false,
  workspaceModalOpen: false,
  selectedMemoryPath: null,
  selectedFilePath: null,
  selectedOutputId: null,
  spotlightOpen: false,
  settingsOpen: false,
  theme: 'dark',
  backendReady: false,
  backendError: null,

  settings: null,
  providers: [],
  activeProviderID: 'custom-gateway',
  activeModelID: 'deepseek-v4-flash',
  activeEffort: 'medium',
  workspaces: [],
  activeWorkspaceID: 'default',
  customGroups: ['默认分组'],
  documents: [],
  vaultDirs: ['library', 'memory'],
  events: [],
  schedules: [],
  collections: [],
  reportGroups: [],
  preselectedCollectionForGroup: null,
  skills: [],
  runs: [],
  outputs: [],
  plugins: [],
  chatSessions: [],
  activeSessionID: null,
  unreadSessionIDs: [],
  toasts: [],
  chatDraftPrompt: null,
  pendingInteractions: [],
  minimizedInteraction: false,
  liveSessions: {},

  setActiveNav: (nav) => set({ activeNav: nav }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setWorkspaceModalOpen: (workspaceModalOpen) => set({ workspaceModalOpen }),
  setActiveWorkspaceID: (activeWorkspaceID) => set({ activeWorkspaceID }),
  addCustomGroup: (name) => {
    const clean = name.trim()
    if (!clean) return
    set((s) => ({
      customGroups: s.customGroups.includes(clean) ? s.customGroups : [...s.customGroups, clean],
    }))
  },
  addWorkspaceFolder: async (bindCurrentSession = false) => {
    const bridge = getWailsBridge()
    if (!bridge?.PickDirectory) {
      set({ workspaceModalOpen: true })
      return
    }
    const dir = (await bridge.PickDirectory('选择工作区文件夹'))?.trim()
    if (!dir) return
    const groupName = folderGroupName(dir) || '自定义工作区'
    const existing = get().workspaces.find(
      (w) => w.id !== 'default' && w.output_dir.trim().toLowerCase() === dir.toLowerCase(),
    )
    const saved =
      existing ||
      (await api.saveWorkspace({
        id: `ws-${Date.now().toString(36)}`,
        name: groupName,
        read_dirs: [],
        output_dir: dir,
        is_default: false,
      }))
    await get().refreshWorkspaces()
    set((s) => ({
      customGroups: s.customGroups.includes(groupName) ? s.customGroups : [groupName, ...s.customGroups],
      activeWorkspaceID: saved.id,
      activeNav: 'chat',
      ...(bindCurrentSession ? {} : { activeSessionID: null }),
    }))
    const sid = get().activeSessionID
    if (bindCurrentSession && sid) {
      await get().updateSessionMeta(sid, { workspace_id: saved.id })
    }
    get().pushToast({
      title: `已添加工作区：${saved.name}`,
      body: `路径 ${dir} · 开始对话将归入「${groupName}」`,
      kind: 'success',
    })
  },
  deleteChatGroup: async (groupName) => {
    const clean = groupName.trim()
    if (!clean || clean === '默认分组') return
    await api.deleteChatGroup(clean).catch(() => {})
    const matchedWs = get().workspaces.filter(
      (w) => w.id !== 'default' && (folderGroupName(w.output_dir) === clean || w.name === clean),
    )
    for (const w of matchedWs) {
      await api.deleteWorkspace(w.id).catch(() => {})
    }
    if (matchedWs.length > 0) {
      await get().refreshWorkspaces()
    }
    set((s) => {
      const nextSessions = s.chatSessions.filter((c) => (c.group_name || '默认分组') !== clean)
      const stillActive = nextSessions.some((c) => c.id === s.activeSessionID)
      const deletedActiveWs = matchedWs.some((w) => w.id === s.activeWorkspaceID)
      return {
        customGroups: s.customGroups.filter((g) => g !== clean),
        chatSessions: nextSessions,
        activeSessionID: stillActive ? s.activeSessionID : (nextSessions[0]?.id ?? null),
        ...(deletedActiveWs ? { activeWorkspaceID: 'default' } : {}),
      }
    })
  },
  openMemoryNote: (relPath) => set({ activeNav: 'vault', selectedMemoryPath: relPath }),
  openFileManager: (targetPath = null) => set({ activeNav: 'files', selectedFilePath: targetPath ?? null }),
  openOutput: (id) => set({ activeNav: 'outputs', selectedOutputId: id }),
  openReportGroupCreator: (collectionTaskID = null) =>
    set({ activeNav: 'outputs', selectedOutputId: null, preselectedCollectionForGroup: collectionTaskID }),
  setSpotlightOpen: (spotlightOpen) => set({ spotlightOpen }),
  openInteractionModal: () => set({ minimizedInteraction: false }),
  setMinimizedInteraction: (minimizedInteraction) => set({ minimizedInteraction }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setTheme: (theme) => {
    set({ theme })
    applyTheme(theme)
  },
  setActiveSessionID: (id) => {
    const sess = get().chatSessions.find((c) => c.id === id)
    set((s) => ({
      activeSessionID: id,
      activeNav: 'chat',
      unreadSessionIDs: id ? s.unreadSessionIDs.filter((u) => u !== id) : s.unreadSessionIDs,
      activeWorkspaceID: sess?.workspace_id || 'default',
    }))
  },
  forkChatSession: async (id) => {
    try {
      const forked = await api.forkChatSession(id)
      set((s) => ({
        chatSessions: [forked, ...s.chatSessions],
        activeSessionID: forked.id,
        activeNav: 'chat',
      }))
    } catch {
      // ignore
    }
  },
  markSessionUnread: (id, unread) => {
    set((s) => ({
      unreadSessionIDs: unread
        ? Array.from(new Set([...s.unreadSessionIDs, id]))
        : s.unreadSessionIDs.filter((u) => u !== id),
    }))
  },
  selectActiveModel: async (providerID, modelID, effort) => {
    const prev = get().settings
    const nextEffort = effort ?? get().activeEffort ?? 'medium'
    set({ activeProviderID: providerID, activeModelID: modelID, activeEffort: nextEffort })
    if (prev) {
      const updated: AppSettings = {
        ...prev,
        active_provider_id: providerID,
        active_model_id: modelID,
        reasoning_effort: nextEffort,
      }
      set({ settings: updated })
      await api.saveSettings(updated).catch(() => {})
    }
  },
  newChatSession: async (groupName = '默认分组') => {
    try {
      let wsID = 'default'
      if (groupName !== '默认分组') {
        const matchedWs = get().workspaces.find(
          (w) => w.id !== 'default' && (folderGroupName(w.output_dir) === groupName || w.name === groupName),
        )
        if (matchedWs) {
          wsID = matchedWs.id
        } else {
          const peer = get().chatSessions.find(
            (c) => c.group_name === groupName && c.workspace_id && c.workspace_id !== 'default',
          )
          if (peer) wsID = peer.workspace_id
        }
      }
      const created = await api.createChatSession('新会话', groupName, wsID)
      set((s) => ({
        chatSessions: [created, ...s.chatSessions],
        activeSessionID: created.id,
        activeWorkspaceID: wsID,
        activeNav: 'chat',
      }))
      return created.id
    } catch {
      return null
    }
  },
  updateSessionMeta: async (id, patch) => {
    try {
      const updated = await api.updateChatSession(id, patch)
      set((s) => ({
        chatSessions: s.chatSessions.map((c) => (c.id === id ? updated : c)),
      }))
    } catch {
      // ignore
    }
  },
  deleteChatSession: async (id) => {
    await api.deleteChatSession(id).catch(() => {})
    set((s) => {
      const next = s.chatSessions.filter((c) => c.id !== id)
      return {
        chatSessions: next,
        activeSessionID: s.activeSessionID === id ? (next[0]?.id ?? null) : s.activeSessionID,
      }
    })
  },
  askAI: (prompt) => set({ activeNav: 'chat', chatDraftPrompt: prompt }),
  clearChatDraftPrompt: () => set({ chatDraftPrompt: null }),
  pushToast: (t) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    set((s) => ({ toasts: [{ ...t, id }, ...s.toasts].slice(0, 4) }))
    setTimeout(() => {
      get().dismissToast(id)
    }, 3000)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  bootstrap: async () => {
    applyTheme(get().theme)
    try {
      await getApiBase()
      const [
        settings,
        providers,
        workspaces,
        documents,
        vaultDirs,
        events,
        schedules,
        collections,
        reportGroups,
        skills,
        runs,
        outputs,
        plugins,
        chatSessions,
        pendingInteractions,
      ] = await Promise.all([
        api.getSettings().catch(() => null),
        api.listProviders().catch(() => []),
        api.listWorkspaces().catch(() => []),
        api.listDocuments().catch(() => []),
        api.listVaultDirs().catch(() => ['library', 'memory']),
        api.listCalendar().catch(() => []),
        api.listSchedules().catch(() => []),
        api.listCollections().catch(() => []),
        api.listReportGroups().catch(() => []),
        api.listSkills().catch(() => []),
        api.listRuns().catch(() => []),
        api.listOutputs().catch(() => []),
        api.listHarness().catch(() => []),
        api.listChatSessions().catch(() => []),
        api.listInteractions().catch(() => []),
      ])
      const theme = (settings?.theme as 'light' | 'dark' | 'system') || 'dark'
      applyTheme(theme)
      set({
        backendReady: true,
        backendError: null,
        settings,
        providers,
        activeProviderID: settings?.active_provider_id || providers[0]?.id || 'custom-gateway',
        activeModelID: settings?.active_model_id || providers[0]?.models?.[0]?.id || 'deepseek-v4-flash',
        activeEffort: settings?.reasoning_effort || 'medium',
        workspaces,
        documents,
        vaultDirs,
        events,
        schedules,
        collections,
        reportGroups,
        skills,
        runs,
        outputs,
        plugins,
        chatSessions,
        pendingInteractions: Array.isArray(pendingInteractions) ? pendingInteractions : [],
        activeSessionID: get().activeSessionID ?? chatSessions[0]?.id ?? null,
        theme,
      })
    } catch (err: any) {
      set({ backendReady: false, backendError: err?.message || '服务启动失败' })
    }
  },

  refreshProviders: async () => {
    const providers = await api.listProviders().catch(() => get().providers)
    set({ providers })
  },
  refreshWorkspaces: async () => {
    const workspaces = await api.listWorkspaces().catch(() => get().workspaces)
    set({ workspaces })
  },
  refreshVault: async () => {
    const documents = await api.listDocuments().catch(() => get().documents)
    set({ documents })
  },
  refreshVaultDirs: async () => {
    const vaultDirs = await api.listVaultDirs().catch(() => get().vaultDirs)
    set({ vaultDirs })
  },
  refreshCalendar: async () => {
    const events = await api.listCalendar().catch(() => get().events)
    set({ events })
  },
  refreshSchedules: async () => {
    const [schedules, skills] = await Promise.all([
      api.listSchedules().catch(() => get().schedules),
      api.listSkills().catch(() => get().skills),
    ])
    set({ schedules, skills })
  },
  refreshCollections: async () => {
    const [collections, vaultDirs] = await Promise.all([
      api.listCollections().catch(() => get().collections),
      api.listVaultDirs().catch(() => get().vaultDirs),
    ])
    set({ collections, vaultDirs })
  },
  refreshReportGroups: async () => {
    const [reportGroups, skills] = await Promise.all([
      api.listReportGroups().catch(() => get().reportGroups),
      api.listSkills().catch(() => get().skills),
    ])
    set({ reportGroups, skills })
  },
  refreshInteractions: async () => {
    const prevIds = new Set(get().pendingInteractions.map((x) => x.id))
    const fetched = await api.listInteractions().catch(() => get().pendingInteractions)
    const next = Array.isArray(fetched) ? fetched : []
    const state = get()
    const hasNewOtherSession = next.some(
      (x) => !prevIds.has(x.id) && !(state.activeNav === 'chat' && state.activeSessionID === x.session_id),
    )
    set({
      pendingInteractions: next,
      ...(hasNewOtherSession ? { minimizedInteraction: false } : {}),
    })
  },
  refreshSkills: async () => {
    const [skills, runs] = await Promise.all([
      api.listSkills().catch(() => get().skills),
      api.listRuns().catch(() => get().runs),
    ])
    set({ skills, runs })
  },
  refreshOutputs: async () => {
    const outputs = await api.listOutputs().catch(() => get().outputs)
    set({ outputs })
  },
  refreshHarness: async () => {
    const plugins = await api.listHarness().catch(() => get().plugins)
    set({ plugins })
  },
  refreshChatSessions: async () => {
    const chatSessions = await api.listChatSessions().catch(() => get().chatSessions)
    set({ chatSessions })
  },

  connectSSE: async () => {
    const base = await getApiBase()
    const es = new EventSource(`${base}/api/v1/events`)

    es.addEventListener('connected', () => {
      void get().refreshInteractions()
    })
    es.addEventListener('vault.updated', () => {
      void get().refreshVault()
    })
    es.addEventListener('skill.slot_updated', (e) => {
      const data = safeParse(e.data)
      void get().refreshSkills()
      if (data?.skill_name) {
        get().pushToast({
          title: `已匹配「${data.skill_name}」`,
          body: `${data.doc_title}（收集进度 ${data.filled_count}/${data.total_req}）`,
          kind: data.is_ready ? 'success' : 'info',
        })
      }
    })
    es.addEventListener('skill.run_finished', () => {
      void get().refreshSkills()
      void get().refreshOutputs()
    })
    es.addEventListener('skill.updated', () => {
      void get().refreshSkills()
    })
    es.addEventListener('output.created', (e) => {
      const out = safeParse(e.data) as (OutputRecord & { silent?: boolean }) | null
      void get().refreshOutputs()
      if (out?.title && !out.silent) {
        get().pushToast({
          title: '报表已生成至产出区',
          body: out.title,
          kind: 'success',
          outputId: out.id,
          outputPath: out.rel_path,
          outputFormat: out.format,
          outputFormats: out.formats,
        })
      }
    })
    es.addEventListener('schedule.updated', () => {
      void get().refreshSchedules()
    })
    es.addEventListener('collection.updated', () => {
      void get().refreshCollections()
    })
    es.addEventListener('report_group.updated', () => {
      void get().refreshReportGroups()
      void get().refreshInteractions()
    })
    es.addEventListener('chat_sessions.updated', () => {
      void get().refreshChatSessions()
    })
    es.addEventListener('interaction.required', (e) => {
      const inter = safeParse(e.data) as PendingInteraction | null
      if (!inter?.id) return
      const state = get()
      const viewingSame = state.activeNav === 'chat' && state.activeSessionID === inter.session_id
      set((s) => ({
        pendingInteractions: [...s.pendingInteractions.filter((x) => x.id !== inter.id), inter],
        minimizedInteraction: viewingSame ? s.minimizedInteraction : false,
      }))
      void get().refreshReportGroups()
    })
    es.addEventListener('interaction.resolved', (e) => {
      const data = safeParse(e.data) as { id?: string } | null
      if (data?.id) {
        set((s) => ({
          pendingInteractions: s.pendingInteractions.filter((x) => x.id !== data.id),
        }))
      } else {
        void get().refreshInteractions()
      }
      void get().refreshReportGroups()
    })
    es.addEventListener('session.live', (e) => {
      const payload = safeParse(e.data) as {
        session_id?: string
        group_id?: string
        group_name?: string
        event?: { type: string; content?: string; tool?: string; duration_ms?: number }
      } | null
      const sid = payload?.session_id
      const ev = payload?.event
      if (!sid || !ev) return
      set((s) => {
        const prev: LiveSessionState = s.liveSessions[sid] || {
          session_id: sid,
          group_id: payload.group_id,
          group_name: payload.group_name,
          streaming: true,
          status: 'thinking',
          thinking_content: '',
          live_content: '',
          active_tools: [],
        }
        const next: LiveSessionState = {
          ...prev,
          active_tools: [...(prev.active_tools || [])],
        }
        if (ev.type === 'status' && ev.content) {
          next.streaming = true
          next.status = ev.content
        } else if (ev.type === 'thinking' && ev.content) {
          next.streaming = true
          next.thinking_content += ev.content
        } else if (ev.type === 'delta' && ev.content) {
          next.streaming = true
          next.live_content += ev.content
        } else if (ev.type === 'tool_start' && ev.tool) {
          next.streaming = true
          next.active_tools.push({ name: ev.tool })
        } else if (ev.type === 'tool_end' && ev.tool) {
          const revIdx = [...next.active_tools].reverse().findIndex((t) => t.name === ev.tool && !t.done)
          if (revIdx === -1) {
            next.active_tools.push({ name: ev.tool, done: true, duration_ms: ev.duration_ms })
          } else {
            const idx = next.active_tools.length - 1 - revIdx
            next.active_tools[idx] = { ...next.active_tools[idx], done: true, duration_ms: ev.duration_ms }
          }
        } else if (ev.type === 'done' || ev.type === 'error') {
          next.streaming = false
          next.status = ev.type === 'error' ? 'error' : 'idle'
        }
        return {
          liveSessions: {
            ...s.liveSessions,
            [sid]: next,
          },
        }
      })
      if ((ev.type === 'tool_start' && ev.tool === 'ask_user') || ev.type === 'done') {
        void get().refreshInteractions()
      }
      if (ev.type === 'done') {
        void Promise.all([
          get().refreshOutputs(),
          get().refreshReportGroups(),
          get().refreshChatSessions(),
        ])
      }
    })
    es.addEventListener('calendar.reminder', (e) => {
      const ev = safeParse(e.data)
      void get().refreshCalendar()
      get().pushToast({
        title: ev?.title || '工作提醒',
        body: ev?.message || ev?.notes || '到点处理任务了',
        kind: ev?.output_id ? 'success' : 'warning',
        eventId: ev?.id,
        outputId: ev?.output_id,
        outputPath: ev?.output_path,
        outputFormat: ev?.output_format,
        outputFormats: ev?.formats,
        navTarget: ev?.nav_target,
      })
    })
    es.addEventListener('harness.staging_proposed', (e) => {
      const p = safeParse(e.data) as HarnessPlugin | null
      void get().refreshHarness()
      get().pushToast({
        title: 'AI 提交了新功能模块草案',
        body: p ? `「${p.name}」等待你审批启用` : '前往模块扩展查看',
        kind: 'info',
        pluginId: p?.id,
      })
    })
    es.addEventListener('harness.updated', () => {
      void get().refreshHarness()
    })

    const pollTimer = window.setInterval(() => {
      const st = get()
      const hasActiveRun =
        Object.values(st.liveSessions).some((ls) => ls.streaming) ||
        st.reportGroups.some((g) => g.last_status === 'running' || g.last_status === 'waiting_input')
      if (hasActiveRun) {
        void st.refreshInteractions()
      }
    }, 3000)

    return () => {
      window.clearInterval(pollTimer)
      es.close()
    }
  },
}))

function safeParse(raw: string): any {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function applyTheme(theme: 'light' | 'dark' | 'system') {
  const root = document.documentElement
  const dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.classList.toggle('dark', dark)
}
