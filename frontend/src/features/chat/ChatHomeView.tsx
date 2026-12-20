import { memo, useEffect, useMemo, useRef, useState, type WheelEvent as ReactWheelEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowDown,
  ArrowUp,
  Plus,
  Folder,
  FolderOutput,
  Sparkles,
  Wrench,
  BookmarkPlus,
  PanelRight,
  ChevronDown,
  ShieldCheck,
  CalendarClock,
  Workflow,
  FileOutput,
  Check,
  SlidersHorizontal,
  RefreshCw,
  Image as ImageIcon,
  X,
  Copy,
  FileText,
  Paperclip,
  Shield,
  ShieldAlert,
  Puzzle,
  Wand2,
  UploadCloud,
  Loader2,
  Network,
} from 'lucide-react'
import {
  api,
  getWailsBridge,
  type ChatAttachment,
  type ChatImageInput,
  type ChatMessage,
  type ChatTelemetry,
  type OutputRecord,
  type SessionTelemetrySummary,
  type SourceRef,
  type TeamRunState,
} from '../../lib/api'
import { folderGroupName, useAppStore } from '../../store/useAppStore'
import { formatTokenCompact } from '../../lib/tokenUnits'
import { ReasoningSlider } from '../../components/ReasoningSlider'
import { AgentObservabilityPanel, AgentTelemetryBar, type ObsTab } from './AgentObservability'
import { WorkspaceInspector } from './WorkspaceInspector'
import { QilinDotBackdrop } from './QilinDotBackdrop'
import { OutputFileCard, UserAttachmentCards, parseUserMessageContent } from './ChatCards'
import { OutputPreviewModal } from './OutputPreviewModal'
import { SourcePreviewModal } from './SourcePreviewModal'

type ChatMode = 'standard' | 'retrieval' | 'create' | 'team'
type PermissionMode = 'read_only' | 'workspace' | 'full'

interface ChatArtifact {
  kind: 'plugin' | 'skill'
  id: string
  name: string
  approved?: boolean
}

const MODE_LABELS: Record<ChatMode, string> = {
  standard: '标准模式',
  retrieval: '记忆与资料检索',
  create: '创造模式',
  team: '多 Agent 协作',
}

const MODE_HINTS: Record<ChatMode, string> = {
  standard: '通用问答、日程、资料读取与报表导出',
  retrieval: '优先检索 library/ 与 Obsidian 双链记忆并附出处',
  create: '直接对话构建 Harness 模块插件与 Skill 技能',
  team: '拆解复杂问题，多子 Agent 隔离并行调研/起草，主控汇总',
}

const PERMISSION_META: Record<PermissionMode, { label: string; desc: string }> = {
  read_only: { label: '仅可查看', desc: '只读文档，禁止写入文件或执行脚本' },
  workspace: { label: '工作区内修改', desc: '允许写入产出目录与知识库笔记，禁止修改解析记录' },
  full: { label: '完全权限', desc: '允许修改挂载目录并运行插件本地脚本' },
}

const WARM_QUOTES = [
  '把零碎的资料理顺，也是在为明天的自己留出一片安静。',
  '慢慢来，每一步被记录下来的微光，都会在需要时照亮全局。',
  '好用的工具从不催促你，只是安静地把繁杂留给自己。',
  '你只管专注当下重要的事，剩下的归档与提醒交给我。',
  '日复一日的复盘，会让模糊的直觉变成清晰可见的航线。',
  '今天收集的每一份微末细节，都是明天决策的从容底气。',
  '世界很吵的时候，先把手边这一件小事稳稳做好。',
  '灵感像风，记录是网；每一次认真梳理都算数。',
  '工作不必总是绷紧弦，有节奏的推进才走得更远。',
  '整理好桌面与思绪，便是新的一场轻装出发。',
  '所有长期主义，都藏在每日不慌不忙的秩序里。',
  '有些答案不在远方，就藏在你曾经写下的笔记双链之中。',
]

export function ChatHomeView() {
  const {
    activeSessionID,
    chatSessions,
    setActiveSessionID,
    workspaces,
    activeWorkspaceID,
    setActiveWorkspaceID,
    setWorkspaceModalOpen,
    addWorkspaceFolder,
    addCustomGroup,
    updateSessionMeta,
    providers,
    activeProviderID,
    activeModelID,
    activeEffort,
    selectActiveModel,
    events,
    skills,
    outputs,
    documents,
    inspectorOpen,
    setInspectorOpen,
    chatDraftPrompt,
    clearChatDraftPrompt,
    setActiveNav,
    setSettingsOpen,
    openOutput,
    openFileManager,
    refreshVault,
    refreshCalendar,
    refreshSkills,
    refreshHarness,
    refreshChatSessions,
    refreshInteractions,
    refreshReportGroups,
    liveSessions,
    pendingInteractions,
    pushToast,
  } = useAppStore()

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [telemetryItems, setTelemetryItems] = useState<ChatTelemetry[]>([])
  const [telemetrySummary, setTelemetrySummary] = useState<SessionTelemetrySummary | null>(null)
  const [obsTab, setObsTab] = useState<ObsTab | null>(null)
  // 洞察面板显示方式：bottom = 从底部向上弹出的浮层；right = 停靠在右侧的独立面板
  const [obsDock, setObsDock] = useState<'bottom' | 'right'>('bottom')
  // 对话内产物预览弹窗
  const [previewOutput, setPreviewOutput] = useState<OutputRecord | null>(null)
  const [previewSource, setPreviewSource] = useState<SourceRef | null>(null)
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false)
  const [modeDropdownOpen, setModeDropdownOpen] = useState(false)
  const [permDropdownOpen, setPermDropdownOpen] = useState(false)
  const [docPickerOpen, setDocPickerOpen] = useState(false)
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false)
  const wsRef = useRef<HTMLDivElement>(null)
  const modeRef = useRef<HTMLDivElement>(null)
  const permRef = useRef<HTMLDivElement>(null)
  const docPickerRef = useRef<HTMLDivElement>(null)
  const modelRef = useRef<HTMLDivElement>(null)
  const [quoteIdx, setQuoteIdx] = useState(() => Math.floor(Math.random() * WARM_QUOTES.length))

  const [input, setInput] = useState('')
  const [images, setImages] = useState<ChatImageInput[]>([])
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [msgArtifacts, setMsgArtifacts] = useState<Record<number, ChatArtifact[]>>({})
  const [mode, setMode] = useState<ChatMode>('standard')
  const [permission, setPermission] = useState<PermissionMode>('workspace')
  const [streaming, setStreaming] = useState(false)
  const [liveStatus, setLiveStatus] = useState('idle')
  const [thinkingText, setThinkingText] = useState('')
  const [thinkingExpanded, setThinkingExpanded] = useState(true)
  const [inlineOption, setInlineOption] = useState('')
  const [inlineReply, setInlineReply] = useState('')
  const [replyingInline, setReplyingInline] = useState(false)
  const [activeTools, setActiveTools] = useState<{ name: string; done?: boolean; duration?: number }[]>([])
  const [liveTeamRun, setLiveTeamRun] = useState<TeamRunState | null>(null)

  const prevBgStreamingRef = useRef(false)

  const fileRef = useRef<HTMLInputElement>(null)
  const imgRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const isPinnedToBottomRef = useRef(true)
  const lastScrollTopRef = useRef(0)
  const [showScrollDown, setShowScrollDown] = useState(false)

  // 从资源管理器拖拽文件/文件夹到对话区的状态
  const [dragActive, setDragActive] = useState(false)
  const [dropImporting, setDropImporting] = useState(false)
  const dragDepthRef = useRef(0)
  const dropBusyRef = useRef(false)
  const dropHandlerRef = useRef<(paths: string[]) => void>(() => {})

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceID) || workspaces[0]

  const currentModel = useMemo(() => {
    const prov = providers.find((p) => p.id === activeProviderID) || providers.find((p) => p.enabled)
    const mod = prov?.models.find((m) => m.id === activeModelID) || prov?.models.find((m) => m.enabled)
    return { prov, mod }
  }, [providers, activeProviderID, activeModelID])

  const bgLive = activeSessionID ? liveSessions[activeSessionID] : undefined
  const sessionInteraction = useMemo(
    () => (activeSessionID ? pendingInteractions.find((p) => p.session_id === activeSessionID) : undefined),
    [activeSessionID, pendingInteractions],
  )
  const assistantOrdinalByIdx = useMemo(() => {
    const map: Record<number, number> = {}
    let count = 0
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].role === 'assistant') {
        count += 1
        map[i] = count
      }
    }
    return map
  }, [messages])

  useEffect(() => {
    isPinnedToBottomRef.current = true
    lastScrollTopRef.current = 0
    setShowScrollDown(false)
    setThinkingText('')
    setLiveTeamRun(null)
    setInlineOption('')
    setInlineReply('')
    if (!activeSessionID) {
      setMessages([])
      setTelemetryItems([])
      setTelemetrySummary(null)
      return
    }
    void Promise.all([
      api.listChatMessages(activeSessionID).then(setMessages).catch(() => setMessages([])),
      api
        .getChatTelemetry(activeSessionID)
        .then((res) => {
          setTelemetryItems(res.items || [])
          setTelemetrySummary(res.summary || null)
        })
        .catch(() => {
          setTelemetryItems([])
          setTelemetrySummary(null)
        }),
      api
        .getSessionLive(activeSessionID)
        .then((live) => {
          if (live.streaming) {
            useAppStore.setState((s) => ({
              liveSessions: { ...s.liveSessions, [activeSessionID]: live },
            }))
          }
        })
        .catch(() => {}),
    ])
  }, [activeSessionID])

  useEffect(() => {
    const cur = Boolean(bgLive?.streaming)
    if (prevBgStreamingRef.current && !cur && activeSessionID) {
      void Promise.all([
        api.listChatMessages(activeSessionID).then(setMessages).catch(() => {}),
        api
          .getChatTelemetry(activeSessionID)
          .then((res) => {
            setTelemetryItems(res.items || [])
            setTelemetrySummary(res.summary || null)
          })
          .catch(() => {}),
      ])
    }
    prevBgStreamingRef.current = cur
  }, [bgLive?.streaming, activeSessionID])

  useEffect(() => {
    if (chatDraftPrompt) {
      setInput(chatDraftPrompt)
      clearChatDraftPrompt()
    }
  }, [chatDraftPrompt, clearChatDraftPrompt])

  const handleScrollContainerScroll = () => {
    const el = scrollContainerRef.current
    if (!el) return
    const curTop = el.scrollTop
    const scrollingUp = curTop < lastScrollTopRef.current - 2
    lastScrollTopRef.current = curTop
    const distanceFromBottom = el.scrollHeight - curTop - el.clientHeight
    if (scrollingUp) {
      isPinnedToBottomRef.current = false
      setShowScrollDown(distanceFromBottom > 24)
      return
    }
    const pinned = distanceFromBottom <= 40
    isPinnedToBottomRef.current = pinned
    setShowScrollDown((prev) => (prev === !pinned ? prev : !pinned))
  }

  const handleScrollContainerWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0 && isPinnedToBottomRef.current) {
      isPinnedToBottomRef.current = false
      setShowScrollDown(true)
    }
  }

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current
    if (!el) return
    isPinnedToBottomRef.current = true
    setShowScrollDown(false)
    el.scrollTo({ top: el.scrollHeight, behavior })
  }

  useEffect(() => {
    if (!isPinnedToBottomRef.current) return
    const el = scrollContainerRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    lastScrollTopRef.current = el.scrollTop
  }, [messages, streaming, activeTools, bgLive?.live_content, bgLive?.thinking_content, bgLive?.active_tools, sessionInteraction?.id])

  useEffect(() => {
    if (!sessionInteraction?.id) return
    const timer = window.setTimeout(() => {
      scrollToBottom('smooth')
    }, 50)
    return () => window.clearTimeout(timer)
  }, [sessionInteraction?.id])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [input, messages.length])

  // 注册 Wails 原生文件拖放监听：回调能拿到磁盘绝对路径（含文件夹），
  // 并且只处理落在当前对话区域内的拖放，避免误触其他页面。
  useEffect(() => {
    const win = window as unknown as {
      runtime?: {
        OnFileDrop?: (cb: (x: number, y: number, paths: string[]) => void, useDropTarget?: boolean) => void
        OnFileDropOff?: () => void
      }
    }
    const rt = win.runtime
    if (!rt?.OnFileDrop) return
    rt.OnFileDrop((x, y, paths) => {
      if (!paths || paths.length === 0) return
      const el = document.elementFromPoint(x, y)
      if (!el || !el.closest('[data-chat-dropzone]')) return
      dropHandlerRef.current(paths)
    }, false)
    return () => {
      try {
        rt.OnFileDropOff?.()
      } catch {
        // 忽略清理失败
      }
    }
  }, [])

  // Close popovers when clicking anywhere outside them, or pressing Escape.
  useEffect(() => {
    if (!wsDropdownOpen && !modelPopoverOpen && !modeDropdownOpen && !permDropdownOpen && !docPickerOpen) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (wsDropdownOpen && wsRef.current && !wsRef.current.contains(t)) setWsDropdownOpen(false)
      if (modeDropdownOpen && modeRef.current && !modeRef.current.contains(t)) setModeDropdownOpen(false)
      if (permDropdownOpen && permRef.current && !permRef.current.contains(t)) setPermDropdownOpen(false)
      if (docPickerOpen && docPickerRef.current && !docPickerRef.current.contains(t)) setDocPickerOpen(false)
      if (modelPopoverOpen && modelRef.current && !modelRef.current.contains(t)) setModelPopoverOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWsDropdownOpen(false)
        setModeDropdownOpen(false)
        setPermDropdownOpen(false)
        setDocPickerOpen(false)
        setModelPopoverOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [wsDropdownOpen, modelPopoverOpen, modeDropdownOpen, permDropdownOpen, docPickerOpen])

  const sendMessage = async (textOverride?: string) => {
    const raw = (textOverride ?? input).trim()
    if (!raw || streaming) return

    const customGroup = activeWs && activeWs.id !== 'default' ? folderGroupName(activeWs.output_dir) : ''
    let sid = activeSessionID
    if (!sid) {
      const title = raw.length > 18 ? raw.slice(0, 18) + '...' : raw
      const targetGroup = customGroup || '默认分组'
      if (customGroup) addCustomGroup(customGroup)
      const created = await api.createChatSession(title, targetGroup, activeWorkspaceID || 'default')
      sid = created.id
      setActiveSessionID(sid)
      await refreshChatSessions()
    } else if (customGroup) {
      const curSess = chatSessions.find((c) => c.id === sid)
      if (curSess && (!curSess.group_name || curSess.group_name === '默认分组')) {
        addCustomGroup(customGroup)
        void updateSessionMeta(sid, { group_name: customGroup, workspace_id: activeWorkspaceID || 'default' })
      }
    }

    const attachedImages = [...images]
    const attachedDocs = [...attachments]
    setInput('')
    setImages([])
    setAttachments([])
    setStreaming(true)
    setLiveStatus('thinking')
    setThinkingText('')
    setActiveTools([])
    setLiveTeamRun(mode === 'team' ? { stage: 'planning', tasks: [] } : null)

    const attachNotes: string[] = []
    if (attachedDocs.length > 0) attachNotes.push(`[附加文档: ${attachedDocs.map((a) => a.title || a.path || a.doc_id).join(', ')}]`)
    if (attachedImages.length > 0) attachNotes.push(`[附带 ${attachedImages.length} 张图片]`)

    const assistantMsgID = Date.now() + 1
    const tempUser: ChatMessage = {
      id: Date.now(),
      session_id: sid,
      role: 'user',
      content: raw + (attachNotes.length > 0 ? '\n' + attachNotes.join(' ') : ''),
      created_at: new Date().toISOString(),
    }
    const tempAssistant: ChatMessage = {
      id: assistantMsgID,
      session_id: sid,
      role: 'assistant',
      content: '',
      created_at: new Date().toISOString(),
    }
    isPinnedToBottomRef.current = true
    setShowScrollDown(false)
    setMessages((prev) => [...prev, tempUser, tempAssistant])

    let pendingDelta = ''
    let pendingThinking = ''
    let rafId: number | null = null

    const flushStreamBuffers = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      if (pendingThinking) {
        const chunk = pendingThinking
        pendingThinking = ''
        setThinkingText((prev) => prev + chunk)
      }
      if (pendingDelta) {
        const chunk = pendingDelta
        pendingDelta = ''
        setMessages((prev) => {
          const copy = [...prev]
          const last = copy[copy.length - 1]
          if (last && last.role === 'assistant') {
            copy[copy.length - 1] = { ...last, content: last.content + chunk }
          }
          return copy
        })
      }
    }

    const scheduleFlush = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        flushStreamBuffers()
      })
    }

    try {
      await api.streamChat(
        sid,
        raw,
        {
          workspace_id: activeWorkspaceID || 'default',
          provider_id: currentModel.prov?.id || activeProviderID,
          model_id: currentModel.mod?.id || activeModelID,
          reasoning_effort: activeEffort,
          mode,
          permission,
          images: attachedImages,
          attachments: attachedDocs,
        },
        (ev) => {
          if (ev.type === 'status' && ev.content) {
            setLiveStatus(ev.content)
          } else if (ev.type === 'thinking' && ev.content) {
            pendingThinking += ev.content
            scheduleFlush()
          } else if (ev.type === 'tool_start' && ev.tool) {
            flushStreamBuffers()
            setActiveTools((prev) => [...prev, { name: ev.tool! }])
          } else if (ev.type === 'tool_end' && ev.tool) {
            flushStreamBuffers()
            setActiveTools((prev) => {
              const idx = [...prev].reverse().findIndex((t) => t.name === ev.tool && !t.done)
              if (idx === -1) return [...prev, { name: ev.tool!, done: true, duration: ev.duration_ms }]
              const realIdx = prev.length - 1 - idx
              const copy = [...prev]
              copy[realIdx] = { ...copy[realIdx], done: true, duration: ev.duration_ms }
              return copy
            })
          } else if (ev.type === 'artifact' && ev.artifact_id && ev.artifact_kind) {
            flushStreamBuffers()
            setMsgArtifacts((prev) => ({
              ...prev,
              [assistantMsgID]: [
                ...(prev[assistantMsgID] || []),
                {
                  kind: ev.artifact_kind!,
                  id: ev.artifact_id!,
                  name: ev.artifact_name || ev.artifact_id!,
                },
              ],
            }))
          } else if (ev.type === 'team_state' && ev.team_run) {
            flushStreamBuffers()
            setLiveTeamRun(ev.team_run)
          } else if (ev.type === 'delta' && ev.content) {
            pendingDelta += ev.content
            scheduleFlush()
          } else if (ev.type === 'telemetry') {
            flushStreamBuffers()
            if (ev.telemetry) {
              setTelemetryItems((prev) => [...prev, ev.telemetry!])
            }
            if (ev.session_summary) {
              setTelemetrySummary(ev.session_summary)
            }
          } else if (ev.type === 'error' && ev.content) {
            flushStreamBuffers()
            pushToast({ title: '对话错误', body: ev.content, kind: 'warning' })
          }
        },
      )
      void Promise.all([refreshVault(), refreshCalendar(), refreshSkills(), refreshHarness(), refreshChatSessions()])
    } catch (err: any) {
      pushToast({ title: '发送失败', body: err?.message || '', kind: 'warning' })
    } finally {
      flushStreamBuffers()
      setStreaming(false)
      setLiveStatus('idle')
      // 把本轮助手消息的时间戳更新为完成时刻，用于把本轮生成的产物卡片准确归属到这条结论后面。
      const completedAt = new Date().toISOString()
      setMessages((prev) => {
        const copy = [...prev]
        const last = copy[copy.length - 1]
        if (last && last.role === 'assistant') {
          copy[copy.length - 1] = { ...last, created_at: completedAt }
        }
        return copy
      })
    }
  }

  const saveToMemory = async (content: string) => {
    const title = `AI 纪要 ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '')}`
    await api.saveMemory(title, `---\ntags:\n  - AI纪要\n---\n\n# ${title}\n\n${content}`)
    await refreshVault()
    pushToast({ title: '已存入知识库', body: `memory/${title}.md`, kind: 'success' })
  }

  const handleAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    const uploaded: ChatAttachment[] = []
    for (const f of files) {
      const doc = await api.uploadFile(f, { folder: 'memory' })
      uploaded.push({ doc_id: doc.id, path: doc.rel_path, title: doc.title })
    }
    setAttachments((prev) => [...prev, ...uploaded])
    await Promise.all([refreshVault(), refreshSkills()])
    pushToast({ title: '已归档并附加到对话', body: `已转为 Markdown 上下文准备就绪（${files.length} 个文件）`, kind: 'success' })
    e.target.value = ''
  }

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    for (const f of files) {
      const dataUrl = await fileToDataURL(f)
      setImages((prev) => [...prev, { name: f.name, data_url: dataUrl }])
    }
    e.target.value = ''
  }

  // 桌面端统一走 Wails 原生文件对话框：HTML <input type="file"> 在部分 Windows/WebView2 环境
  // 打开系统对话框时会直接让进程闪退；原生对话框自带安全默认目录参数，稳定性更好。
  // 浏览器开发模式（没有 Wails bridge）继续使用隐藏 input 的兜底逻辑。
  const pickNativeFilePaths = async (): Promise<string[]> => {
    const bridge = getWailsBridge()
    if (!bridge?.PickFiles) return []
    const paths = await bridge.PickFiles()
    return Array.isArray(paths) ? paths : []
  }

  const pickAttachFiles = async () => {
    const bridge = getWailsBridge()
    if (!bridge?.PickFiles || !bridge.ImportLocalFiles) {
      fileRef.current?.click()
      return
    }
    try {
      const paths = await pickNativeFilePaths()
      if (paths.length === 0) return
      const docs = await bridge.ImportLocalFiles(paths, 'memory')
      const uploaded: ChatAttachment[] = (docs || []).map((d) => ({
        doc_id: d.id,
        path: d.rel_path,
        title: d.title,
      }))
      if (uploaded.length === 0) {
        pushToast({ title: '追加失败', body: '没有可导入的文件', kind: 'warning' })
        return
      }
      setAttachments((prev) => [...prev, ...uploaded])
      await Promise.all([refreshVault(), refreshSkills()])
      pushToast({
        title: '已归档并附加到对话',
        body: `已转为 Markdown 上下文准备就绪（${uploaded.length} 个文件）`,
        kind: 'success',
      })
    } catch (err: any) {
      pushToast({ title: '附加失败', body: err?.message || '文件读取失败', kind: 'warning' })
    }
  }

  const pickImages = async () => {
    const bridge = getWailsBridge()
    if (!bridge?.PickFiles || !bridge.ReadImageDataURL) {
      imgRef.current?.click()
      return
    }
    try {
      const paths = await pickNativeFilePaths()
      if (paths.length === 0) return
      const picked: ChatImageInput[] = []
      for (const p of paths) {
        const dataUrl = await bridge.ReadImageDataURL(p)
        if (!dataUrl) continue
        const name = p.split(/[\\/]/).pop() || 'image'
        picked.push({ name, data_url: dataUrl })
      }
      if (picked.length > 0) {
        setImages((prev) => [...prev, ...picked])
      }
    } catch (err: any) {
      pushToast({ title: '图片读取失败', body: err?.message || '无法读取所选图片', kind: 'warning' })
    }
  }

  // 统一的错误消息提取（Wails 绑定的拒绝值可能是字符串）
  const errText = (err: unknown, fallback: string) => {
    if (typeof err === 'string' && err) return err
    if (err && typeof err === 'object' && 'message' in err && (err as { message?: string }).message) {
      return String((err as { message?: string }).message)
    }
    return fallback
  }

  const mergeAttachments = (incoming: ChatAttachment[]) => {
    if (incoming.length === 0) return
    setAttachments((prev) => {
      const key = (a: ChatAttachment) => a.doc_id || a.path || a.title || ''
      const existing = new Set(prev.map(key))
      return [...prev, ...incoming.filter((a) => !existing.has(key(a)))]
    })
  }

  // 桌面端原生拖放：拿到的是真实绝对路径，因此同时支持文件和文件夹。
  const importDroppedPaths = async (paths: string[]) => {
    const bridge = getWailsBridge()
    if (!bridge?.ImportLocalFiles || dropBusyRef.current || paths.length === 0) return
    dropBusyRef.current = true
    setDropImporting(true)
    try {
      const isImage = (p: string) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(p)
      const canReadImages = !!currentModel.mod?.supports_vision && !!bridge.ReadImageDataURL
      const imagePaths = canReadImages ? paths.filter(isImage) : []
      const docPaths = paths.filter((p) => !imagePaths.includes(p))

      const uploaded: ChatAttachment[] = []
      if (docPaths.length > 0) {
        const docs = await bridge.ImportLocalFiles(docPaths, 'memory')
        for (const d of docs || []) {
          uploaded.push({ doc_id: d.id, path: d.rel_path, title: d.title })
        }
      }

      const pickedImages: ChatImageInput[] = []
      for (const p of imagePaths) {
        try {
          const dataUrl = await bridge.ReadImageDataURL!(p)
          if (!dataUrl) continue
          pickedImages.push({ name: p.split(/[\\/]/).pop() || 'image', data_url: dataUrl })
        } catch (err) {
          pushToast({ title: '图片读取失败', body: errText(err, '无法读取图片'), kind: 'warning' })
        }
      }

      if (pickedImages.length > 0) setImages((prev) => [...prev, ...pickedImages])
      mergeAttachments(uploaded)

      const total = uploaded.length + pickedImages.length
      if (total > 0) {
        await Promise.all([refreshVault(), refreshSkills()])
        pushToast({
          title: '已引用到对话',
          body: `已归档并附加 ${total} 个文件，可直接提问`,
          kind: 'success',
        })
      } else {
        pushToast({ title: '没有可引用的文件', body: '请拖入文档或文件夹', kind: 'warning' })
      }
    } catch (err) {
      pushToast({ title: '引用失败', body: errText(err, '文件读取失败'), kind: 'warning' })
    } finally {
      dropBusyRef.current = false
      setDropImporting(false)
    }
  }
  dropHandlerRef.current = (paths: string[]) => {
    void importDroppedPaths(paths)
  }

  // 浏览器/开发模式拖放兜底：通过 HTTP 上传接口归档。
  const importDroppedBrowserFiles = async (files: File[]) => {
    if (dropBusyRef.current || files.length === 0) return
    dropBusyRef.current = true
    setDropImporting(true)
    try {
      const uploaded: ChatAttachment[] = []
      let imageCount = 0
      for (const f of files) {
        if (f.type.startsWith('image/') && currentModel.mod?.supports_vision) {
          const dataUrl = await fileToDataURL(f)
          setImages((prev) => [...prev, { name: f.name, data_url: dataUrl }])
          imageCount++
          continue
        }
        const doc = await api.uploadFile(f, { folder: 'memory' })
        uploaded.push({ doc_id: doc.id, path: doc.rel_path, title: doc.title })
      }
      mergeAttachments(uploaded)
      const total = uploaded.length + imageCount
      if (total > 0) {
        await Promise.all([refreshVault(), refreshSkills()])
        pushToast({ title: '已引用到对话', body: `已添加 ${total} 个文件`, kind: 'success' })
      }
    } catch (err) {
      pushToast({ title: '引用失败', body: errText(err, '上传失败'), kind: 'warning' })
    } finally {
      dropBusyRef.current = false
      setDropImporting(false)
    }
  }

  const hasDraggedFiles = (e: React.DragEvent) => {
    return Array.from(e.dataTransfer.types || []).includes('Files')
  }
  const onChatDragEnter = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    dragDepthRef.current += 1
    setDragActive(true)
  }
  const onChatDragOver = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const onChatDragLeave = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragActive(false)
  }
  const onChatDrop = (e: React.DragEvent) => {
    if (!hasDraggedFiles(e)) return
    e.preventDefault()
    dragDepthRef.current = 0
    setDragActive(false)
    const win = window as unknown as {
      runtime?: { OnFileDrop?: unknown }
      chrome?: { webview?: { postMessageWithAdditionalObjects?: unknown } }
    }
    const canNativeResolve =
      typeof win.runtime?.OnFileDrop === 'function' &&
      typeof win.chrome?.webview?.postMessageWithAdditionalObjects === 'function'
    // 桌面端等 Wails 原生事件返回真实路径（支持文件夹）；否则用浏览器 File 兜底上传。
    if (canNativeResolve) return
    const files = Array.from(e.dataTransfer.files || [])
    if (files.length > 0) void importDroppedBrowserFiles(files)
  }

  const revealOutputFolder = async (output: OutputRecord) => {
    const bridge = getWailsBridge()
    if (!bridge?.RevealOutputFolder) {
      setPreviewOutput(null)
      openFileManager(output.rel_path)
      return
    }
    try {
      await bridge.RevealOutputFolder(output.id)
    } catch (err) {
      pushToast({ title: '打开文件夹失败', body: errText(err, '无法打开所在文件夹'), kind: 'warning' })
    }
  }

  // 计算某条助手回复期间生成的产物：窗口为该条用户消息时间 → 助手回复完成时间。
  // 旧会话刷新后助手消息的 created_at 是落库时间（晚于产物），实时会话在结束时也会刷新为完成时间，
  // 因此两种情况下都能准确挂到对应结论后面，不会串到其他会话。
  const outputsForMessage = (idx: number): OutputRecord[] => {
    const m = messages[idx]
    const prevTs = idx > 0 ? Date.parse(messages[idx - 1].created_at) : 0
    const selfTs = Date.parse(m.created_at)
    const start = Number.isFinite(prevTs) ? prevTs : 0
    const end = Number.isFinite(selfTs) ? selfTs + 500 : Number.MAX_SAFE_INTEGER
    return outputs
      .filter((o) => {
        const t = Date.parse(o.created_at)
        return Number.isFinite(t) && t >= start && t <= end
      })
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
  }

  const nextQuote = () => {
    setQuoteIdx((prev) => (prev + 1 + Math.floor(Math.random() * (WARM_QUOTES.length - 1))) % WARM_QUOTES.length)
  }

  const modelLabel = currentModel.mod?.id || activeModelID || 'deepseek-v4-flash'
  const activeEffortLabel = useMemo(() => {
    if (activeEffort === 'off') return ''
    const custom = currentModel.mod?.reasoning_levels?.find((l) => l.value === activeEffort || l.label === activeEffort)
    if (custom) return custom.label || custom.value
    return activeEffort === 'low' ? '低' : activeEffort === 'high' ? '高' : activeEffort === 'medium' ? '中' : activeEffort
  }, [activeEffort, currentModel.mod])
  const isEmpty = messages.length === 0 && !bgLive?.streaming && !sessionInteraction

  const workspaceModeSelectors = (
    <div className="relative mb-2.5 flex items-center gap-4 px-1 text-[12.5px] text-[var(--text-secondary)]">
      <div ref={wsRef} className="relative">
        <button
          type="button"
          onClick={() => setWsDropdownOpen(!wsDropdownOpen)}
          className="flex items-center gap-1.5 transition hover:text-[var(--text-primary)]"
        >
          <Folder className="h-3.5 w-3.5" />
          <span>{activeWs?.name || '默认工作区'}</span>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>

        {wsDropdownOpen && (
          <div className="absolute bottom-7 left-0 z-30 w-64 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-float)]">
            <div className="px-2.5 py-1 text-[10.5px] font-medium text-[var(--text-secondary)]">切换工作区</div>
            {workspaces.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  setActiveWorkspaceID(w.id)
                  if (activeSessionID) {
                    void updateSessionMeta(activeSessionID, { workspace_id: w.id })
                  }
                  setWsDropdownOpen(false)
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--bg-subtle)]"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[var(--text-primary)]">{w.name}</div>
                  {w.id !== 'default' && w.output_dir && (
                    <div className="truncate font-mono text-[10.5px] text-[var(--text-secondary)]">{w.output_dir}</div>
                  )}
                </div>
                {w.id === activeWorkspaceID && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
              </button>
            ))}
            <div className="my-1 border-t border-[var(--border-hairline)]" />
            <button
              type="button"
              onClick={() => {
                setWsDropdownOpen(false)
                void addWorkspaceFolder(true)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
            >
              <FolderOutput className="h-3.5 w-3.5" />
              添加工作区文件夹...
            </button>
            <button
              type="button"
              onClick={() => {
                setWsDropdownOpen(false)
                setWorkspaceModalOpen(true)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              管理自定义工作区...
            </button>
          </div>
        )}
      </div>

      <div ref={modeRef} className="relative">
        <button
          type="button"
          onClick={() => setModeDropdownOpen(!modeDropdownOpen)}
          className={`flex items-center gap-1.5 transition hover:text-[var(--text-primary)] ${
            mode === 'create' || mode === 'team' ? 'font-medium text-[var(--accent)]' : ''
          }`}
        >
          {mode === 'create' ? (
            <Wand2 className="h-3.5 w-3.5" />
          ) : mode === 'team' ? (
            <Network className="h-3.5 w-3.5" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          <span>{MODE_LABELS[mode]}</span>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>

        {modeDropdownOpen && (
          <div className="absolute bottom-7 left-0 z-30 w-72 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-float)]">
            {(['standard', 'retrieval', 'team', 'create'] as ChatMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m)
                  setModeDropdownOpen(false)
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--bg-subtle)]"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)]">{MODE_LABELS[m]}</div>
                  <div className="truncate text-[10.5px] text-[var(--text-secondary)]">{MODE_HINTS[m]}</div>
                </div>
                {mode === m && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
              </button>
            ))}
          </div>
        )}
      </div>

      {mode === 'create' && (
        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
          对话直出插件 & Skill
        </span>
      )}
      {mode === 'team' && (
        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
          规划 · 隔离并行 · 结论汇总
        </span>
      )}
    </div>
  )

  const composerBlock = (
    <div className="w-full max-w-[760px]">
      {workspaceModeSelectors}

      {dropImporting && (
        <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] text-[var(--text-secondary)]">
          <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
          正在归档并引用文件...
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void sendMessage()
        }}
        className="apple-composer px-4 pb-3 pt-3.5"
      >
        {(images.length > 0 || attachments.length > 0) && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {attachments.map((att, i) => (
              <span
                key={`${att.doc_id || att.path}-${i}`}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]"
              >
                <FileText className="h-3 w-3 text-[var(--accent)]" />
                <span className="max-w-[140px] truncate">{att.title || att.path || att.doc_id}</span>
                <button
                  type="button"
                  onClick={() => setAttachments(attachments.filter((_, idx) => idx !== i))}
                  className="rounded p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
            {images.map((img, i) => (
              <div key={i} className="group relative h-11 w-11 overflow-hidden rounded-lg border border-[var(--border-hairline)]">
                <img src={img.data_url} alt={img.name || 'image'} className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={() => setImages(images.filter((_, idx) => idx !== i))}
                  className="absolute right-0.5 top-0.5 rounded-full bg-black/65 p-0.5 text-white opacity-0 transition group-hover:opacity-100"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={isEmpty ? 3 : 2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void sendMessage()
            }
          }}
          placeholder={
            mode === 'create'
              ? '描述要创造的模块或自动化 Skill...'
              : mode === 'team'
                ? '描述复杂任务（多资料综合、方案分工起草、深度调研），主控将拆解并并行委派子 Agent...'
                : '描述任务，支持 / Skill 或 @ 资料...'
          }
          className={`max-h-[220px] w-full resize-none overflow-y-auto bg-transparent text-[14px] leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)] ${
            isEmpty ? 'min-h-[72px]' : 'min-h-[48px]'
          }`}
        />

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <input ref={fileRef} type="file" multiple className="hidden" onChange={handleAttach} />
            <button
              type="button"
              onClick={() => void pickAttachFiles()}
              title="上传文件（自动入库并转 Markdown 分析，支持 docx/xlsx/xls/pptx/csv/md；也可直接拖拽文件到对话区）"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
            >
              <Plus className="h-4 w-4" />
            </button>

            <div ref={docPickerRef} className="relative">
              <button
                type="button"
                onClick={() => setDocPickerOpen(!docPickerOpen)}
                title="引用知识库已有文档 / Office 表格"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--accent)]"
              >
                <Paperclip className="h-4 w-4" />
              </button>
              {docPickerOpen && (
                <div className="absolute bottom-10 left-0 z-30 w-64 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-float)]">
                  <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)]">引用知识库文档（自动转 Markdown）</div>
                  <div className="max-h-48 space-y-0.5 overflow-y-auto">
                    {documents.slice(0, 20).map((doc) => {
                      const picked = attachments.some((a) => a.doc_id === doc.id)
                      return (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => {
                            if (!picked) {
                              setAttachments((prev) => [...prev, { doc_id: doc.id, path: doc.rel_path, title: doc.title }])
                            }
                            setDocPickerOpen(false)
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] hover:bg-[var(--bg-subtle)]"
                        >
                          <span className="truncate text-[var(--text-primary)]">{doc.title}</span>
                          {picked && <Check className="h-3 w-3 shrink-0 text-[var(--accent)]" />}
                        </button>
                      )
                    })}
                    {documents.length === 0 && (
                      <div className="px-2 py-3 text-center text-[11px] text-[var(--text-secondary)]">暂无文档，可点左侧 + 上传</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {currentModel.mod?.supports_vision && (
              <>
                <input ref={imgRef} type="file" accept="image/*" multiple className="hidden" onChange={handleImagePick} />
                <button
                  type="button"
                  onClick={() => void pickImages()}
                  title="上传图片（当前模型支持识图）"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--accent)]"
                >
                  <ImageIcon className="h-4 w-4" />
                </button>
              </>
            )}

            {/* Figure-5 Execution Permission Mode Selector */}
            <div ref={permRef} className="relative">
              <button
                type="button"
                onClick={() => setPermDropdownOpen(!permDropdownOpen)}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] transition hover:bg-black/[0.05] dark:hover:bg-white/[0.08] ${
                  permission === 'full'
                    ? 'text-amber-400'
                    : permission === 'read_only'
                      ? 'text-[var(--text-secondary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {permission === 'full' ? (
                  <ShieldAlert className="h-3.5 w-3.5" />
                ) : permission === 'read_only' ? (
                  <ShieldCheck className="h-3.5 w-3.5 opacity-80" />
                ) : (
                  <Shield className="h-3.5 w-3.5 opacity-80" />
                )}
                <span>{PERMISSION_META[permission].label}</span>
              </button>

              {permDropdownOpen && (
                <div className="absolute bottom-10 left-0 z-30 w-56 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-float)]">
                  {(['read_only', 'workspace', 'full'] as PermissionMode[]).map((pKey) => {
                    const meta = PERMISSION_META[pKey]
                    const selected = permission === pKey
                    return (
                      <button
                        key={pKey}
                        type="button"
                        onClick={() => {
                          setPermission(pKey)
                          setPermDropdownOpen(false)
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                          selected ? 'bg-[var(--bg-subtle)]' : 'hover:bg-[var(--bg-subtle)]/70'
                        }`}
                      >
                        <div className="flex min-w-0 items-start gap-2">
                          {pKey === 'full' ? (
                            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                          ) : pKey === 'read_only' ? (
                            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" />
                          ) : (
                            <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" />
                          )}
                          <div className="min-w-0">
                            <div className="text-[12px] font-medium text-[var(--text-primary)]">{meta.label}</div>
                            <div className="truncate text-[10px] text-[var(--text-secondary)]">{meta.desc}</div>
                          </div>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          <div ref={modelRef} className="relative flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setModelPopoverOpen(!modelPopoverOpen)}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] text-[var(--text-secondary)] transition hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
            >
              <span>{modelLabel}</span>
              {currentModel.mod?.supports_reasoning && activeEffort !== 'off' && (
                <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px]">
                  思考·{activeEffortLabel}
                </span>
              )}
              <ChevronDown className="h-3 w-3 opacity-60" />
            </button>

            {modelPopoverOpen && (
              <div className="absolute bottom-11 right-0 z-30 w-64 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 shadow-[var(--shadow-float)]">
                <div className="mb-1.5 px-2 text-[10.5px] font-medium text-[var(--text-secondary)]">选择对话模型</div>
                <div className="max-h-56 space-y-2 overflow-y-auto">
                  {providers
                    .filter((p) => p.enabled && p.models.some((m) => m.enabled))
                    .map((p) => (
                      <div key={p.id}>
                        <div className="px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)]">{p.name}</div>
                        {p.models
                          .filter((m) => m.enabled)
                          .map((m) => {
                            const selected = p.id === activeProviderID && m.id === activeModelID
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  void selectActiveModel(p.id, m.id, m.reasoning_effort)
                                  setModelPopoverOpen(false)
                                }}
                                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[12px] hover:bg-[var(--bg-subtle)]"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-[var(--text-primary)]">{m.id}</div>
                                  <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-secondary)]">
                                    {m.supports_vision && <span>识图</span>}
                                    {m.supports_reasoning && <span>思考</span>}
                                    <span>{formatTokenCompact(m.context_window || 128000)}</span>
                                  </div>
                                </div>
                                {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                              </button>
                            )
                          })}
                      </div>
                    ))}
                </div>

                {currentModel.mod?.supports_reasoning && (
                  <div className="mt-2 border-t border-[var(--border-hairline)] pt-2">
                    <ReasoningSlider
                      compact
                      value={activeEffort}
                      levels={currentModel.mod?.reasoning_levels}
                      onChange={(lvl) => void selectActiveModel(activeProviderID, activeModelID, lvl)}
                    />
                  </div>
                )}

                <div className="mt-2 border-t border-[var(--border-hairline)] pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setModelPopoverOpen(false)
                      setSettingsOpen(true)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    管理服务商与模型参数...
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={streaming || !input.trim()}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-white transition hover:opacity-90 disabled:opacity-35"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </div>
      </form>
    </div>
  )

  return (
    <div
      className="relative flex h-full w-full overflow-hidden"
      data-chat-dropzone="true"
      onDragEnter={onChatDragEnter}
      onDragOver={onChatDragOver}
      onDragLeave={onChatDragLeave}
      onDrop={onChatDrop}
    >
      {/* 拖拽文件/文件夹到对话区时的柔和提示层 */}
      {dragActive && (
        <div className="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-2xl border border-dashed border-[var(--accent)]/60 bg-[var(--bg-canvas)]/90">
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-7 py-5 shadow-[var(--shadow-float)]">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <UploadCloud className="h-5 w-5" />
            </span>
            <div className="text-[13px] font-medium text-[var(--text-primary)]">松手即可引用到对话</div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              支持文档与文件夹，自动解析并导入知识库，转为 AI 可读上下文
            </div>
          </div>
        </div>
      )}
      {/* Main chat canvas */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <button
          onClick={() => setInspectorOpen(!inspectorOpen)}
          title={inspectorOpen ? '收起工作区速览' : '展开工作区速览'}
          className="absolute right-4 top-3.5 z-10 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
        >
          <PanelRight className="h-4 w-4" />
        </button>

        {isEmpty ? (
          <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-6 pb-8">
            <QilinDotBackdrop />
            {/* Pure clean white large 一言 Hero (centered, no extra title) */}
            <div className="relative z-10 mb-9 flex w-full flex-col items-center px-6 text-center">
              <button
                type="button"
                onClick={nextQuote}
                title="轻触换一句温暖一言"
                className="group inline-flex items-center gap-2 whitespace-nowrap text-[26px] font-semibold leading-snug tracking-tight text-[var(--text-primary)] transition hover:opacity-85"
              >
                <span className="whitespace-nowrap">“{WARM_QUOTES[quoteIdx]}”</span>
                <RefreshCw className="h-4 w-4 shrink-0 opacity-0 transition group-hover:opacity-60" />
              </button>
            </div>

            <div className="relative z-10 flex w-full flex-col items-center">
              {composerBlock}
            </div>

            <div className="relative z-10 mt-5 flex flex-wrap justify-center gap-2">
              {[
                '查一下知识库里的复盘规范',
                '提醒我明天上午 10 点核对周报',
                '帮我加一个「客户回访追踪」模块',
              ].map((q) => (
                <button
                  key={q}
                  onClick={() => void sendMessage(q)}
                  className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 text-[12px] text-[var(--text-secondary)] transition hover:border-[var(--accent)]/50 hover:text-[var(--text-primary)]"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div
              ref={scrollContainerRef}
              onScroll={handleScrollContainerScroll}
              onWheel={handleScrollContainerWheel}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-8 pt-12"
            >
              <div className="mx-auto max-w-[760px] space-y-6">
                {messages.map((m, mIdx) => {
                  const producedOutputs = m.role === 'assistant' ? outputsForMessage(mIdx) : []
                  const parsedUser = m.role === 'user' ? parseUserMessageContent(m.content) : null
                  // 助手消息按顺序对应会话中第 N 轮 telemetry，取真实耗时展示在 Kairo 名字右侧。
                  const assistantOrdinal = m.role === 'assistant' ? assistantOrdinalByIdx[mIdx] || 0 : 0
                  const durationMs =
                    m.role === 'assistant'
                      ? telemetryItems.find((t) => t.round_index === assistantOrdinal)?.duration_ms
                      : undefined
                  // 本轮 search_vault 命中的知识库来源（后端聚合、去重后持久化），渲染为可点击的溯源卡片。
                  const roundSources =
                    m.role === 'assistant'
                      ? telemetryItems.find((t) => t.round_index === assistantOrdinal)?.sources || []
                      : []
                  return (
                  <div key={m.id} className={`group flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                    {m.role === 'user' ? (
                      <>
                        <UserTimestamp iso={m.created_at} />
                        {parsedUser?.body && (
                          <div className="max-w-[78%] rounded-2xl rounded-tr-sm border border-white/15 bg-gradient-to-br from-[#4C8DFF] to-[#2F6FE4] px-4 py-2.5 text-[14px] leading-relaxed text-white shadow-[0_6px_20px_rgba(47,111,228,0.28)]">
                            <span className="whitespace-pre-wrap">{parsedUser.body}</span>
                          </div>
                        )}
                        {parsedUser && (
                          <UserAttachmentCards docs={parsedUser.docs} imageCount={parsedUser.imageCount} />
                        )}
                      </>
                    ) : (
                      <div className="w-full max-w-[92%]">
                        <div className="mb-1.5 flex items-center gap-2">
                          <span className="text-[12px] font-medium text-[var(--text-secondary)]">Kairo</span>
                          {durationMs !== undefined && durationMs > 0 && (
                            <span className="text-[10.5px] tabular-nums text-[var(--text-secondary)] opacity-70">
                              耗时 {formatDuration(durationMs)}
                            </span>
                          )}
                        </div>
                        <div className="rounded-2xl rounded-tl-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-5 py-3.5 text-[14px] leading-relaxed text-[var(--text-primary)] shadow-[var(--shadow-card)]">
                          <div className="markdown-body">
                            <MarkdownMessage content={m.content || (streaming ? '思考中...' : '')} />
                          </div>
                        </div>
                        {roundSources.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-medium tracking-wide text-[var(--text-secondary)]">
                              参考来源
                            </span>
                            {roundSources.map((s, si) => (
                              <button
                                key={`${s.doc_id}-${si}`}
                                type="button"
                                onClick={() => setPreviewSource(s)}
                                title={`${s.title}${s.heading ? ` · ${s.heading}` : ''}（点击查看原文）`}
                                className="flex max-w-[240px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-secondary)] transition hover:border-[var(--accent)]/40 hover:text-[var(--text-primary)]"
                              >
                                <SourceDocIcon relPath={s.rel_path || ''} />
                                <span className="truncate font-medium text-[var(--text-primary)]">{s.title}</span>
                                {s.heading && <span className="hidden truncate opacity-70 md:inline">· {s.heading}</span>}
                              </button>
                            ))}
                          </div>
                        )}
                        {producedOutputs.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-2">
                            {producedOutputs.map((o) => (
                              <OutputFileCard
                                key={o.id}
                                output={o}
                                onOpen={(out) => setPreviewOutput(out)}
                                onReveal={(out) => void revealOutputFolder(out)}
                              />
                            ))}
                          </div>
                        )}
                        {(msgArtifacts[m.id] || []).length > 0 && (
                          <div className="mt-2 space-y-1.5">
                            {(msgArtifacts[m.id] || []).map((art, aIdx) => (
                              <div
                                key={`${art.kind}-${art.id}-${aIdx}`}
                                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[12px] shadow-2xs"
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                                    {art.kind === 'plugin' ? <Puzzle className="h-3.5 w-3.5" /> : <Workflow className="h-3.5 w-3.5" />}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-[var(--text-primary)]">
                                      {art.kind === 'plugin' ? '已构建 Harness 模块' : '已生成自动化 Skill'}：{art.name}
                                    </div>
                                    <div className="truncate text-[10.5px] font-mono text-[var(--text-secondary)]">{art.id}</div>
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {art.kind === 'plugin' && !art.approved && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await api.approveHarness(art.id)
                                        await refreshHarness()
                                        setMsgArtifacts((prev) => ({
                                          ...prev,
                                          [m.id]: (prev[m.id] || []).map((x, idx) =>
                                            idx === aIdx ? { ...x, approved: true } : x,
                                          ),
                                        }))
                                        pushToast({ title: '模块已批准并上线', body: art.name, kind: 'success' })
                                      }}
                                      className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white transition hover:opacity-90"
                                    >
                                      批准并启用
                                    </button>
                                  )}
                                  {art.kind === 'plugin' && art.approved && (
                                    <span className="rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-400">
                                      已启用
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setActiveNav(art.kind === 'plugin' ? 'harness-studio' : 'skills')}
                                    className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                  >
                                    {art.kind === 'plugin' ? '查看模块' : '查看技能'}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        {m.content && !streaming && (
                          <div className="mt-1.5 flex items-center gap-3 px-1 opacity-75 transition group-hover:opacity-100">
                            <button
                              onClick={() => {
                                void navigator.clipboard?.writeText(m.content)
                                pushToast({ title: '已复制内容', body: '', kind: 'success' })
                              }}
                              className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              <Copy className="h-3 w-3" /> 复制
                            </button>
                            <button
                              onClick={() => void saveToMemory(m.content)}
                              className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent)]"
                            >
                              <BookmarkPlus className="h-3 w-3" /> 存入知识库
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  )
                })}

                {streaming && thinkingText && (
                  <div className="w-full max-w-[92%] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/75 px-4 py-3 text-[12.5px]">
                    <button
                      type="button"
                      onClick={() => setThinkingExpanded((v) => !v)}
                      className="flex w-full items-center justify-between text-left font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <span className="flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 animate-pulse text-[var(--accent)]" />
                        AI 思考流程
                      </span>
                      <ChevronDown className={`h-3.5 w-3.5 transition ${thinkingExpanded ? 'rotate-180' : ''}`} />
                    </button>
                    {thinkingExpanded && (
                      <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-[12px] leading-relaxed text-[var(--text-secondary)]">
                        {thinkingText}
                      </pre>
                    )}
                  </div>
                )}

                {streaming && liveTeamRun && liveTeamRun.tasks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setObsTab('team')}
                    className="flex w-full max-w-[92%] items-center justify-between gap-3 rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/50 px-4 py-2.5 text-left text-[12px] transition hover:border-[var(--accent)]/70"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Network className="h-4 w-4 shrink-0 animate-pulse text-[var(--accent)]" />
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        多 Agent 协作：{liveTeamRun.goal || '子任务并行执行中'}
                      </span>
                    </div>
                    <span className="shrink-0 text-[11px] font-medium text-[var(--accent)] tabular-nums">
                      {liveTeamRun.tasks.filter((t) => t.status === 'done').length}/{liveTeamRun.tasks.length} 完成 · 查看流程图
                    </span>
                  </button>
                )}

                {activeTools.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeTools.map((t, i) => (
                      <span
                        key={`${t.name}-${i}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums"
                      >
                        <Wrench className={`h-3 w-3 ${t.done ? 'text-emerald-500' : 'animate-pulse text-[var(--accent)]'}`} />
                        <span>{t.name}</span>
                        {t.duration !== undefined && <span>{t.duration}ms</span>}
                      </span>
                    ))}
                  </div>
                )}

                {bgLive?.streaming && (
                  <div className="w-full max-w-[92%] space-y-2.5">
                    <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--text-secondary)]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                      <span>Kairo · {bgLive.group_name || '报表生成任务'}</span>
                      <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px]">
                        {bgLive.status === 'waiting_input'
                          ? '等待你的交互回复'
                          : bgLive.status.startsWith('tool:')
                            ? `调用工具 ${bgLive.status.slice(5)}`
                            : bgLive.status === 'streaming'
                              ? '输出中'
                              : '思考中'}
                      </span>
                    </div>

                    {bgLive.thinking_content && (
                      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/75 px-4 py-3 text-[12.5px]">
                        <button
                          type="button"
                          onClick={() => setThinkingExpanded((v) => !v)}
                          className="flex w-full items-center justify-between text-left font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <span className="flex items-center gap-1.5">
                            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                            实时思考过程
                          </span>
                          <ChevronDown className={`h-3.5 w-3.5 transition ${thinkingExpanded ? 'rotate-180' : ''}`} />
                        </button>
                        {thinkingExpanded && (
                          <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap font-sans text-[12px] leading-relaxed text-[var(--text-secondary)]">
                            {bgLive.thinking_content}
                          </pre>
                        )}
                      </div>
                    )}

                    {(bgLive.active_tools?.length || 0) > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {bgLive.active_tools.map((t, i) => (
                          <span
                            key={`${t.name}-${i}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums"
                          >
                            <Wrench className={`h-3 w-3 ${t.done ? 'text-emerald-500' : 'animate-pulse text-[var(--accent)]'}`} />
                            <span>{t.name}</span>
                            {t.duration_ms !== undefined && <span>{t.duration_ms}ms</span>}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="rounded-2xl rounded-tl-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-5 py-3.5 text-[14px] leading-relaxed text-[var(--text-primary)] shadow-[var(--shadow-card)]">
                      <div className="markdown-body">
                        <MarkdownMessage content={bgLive.live_content || '正在分析材料与规划步骤...'} />
                      </div>
                    </div>
                  </div>
                )}

                {sessionInteraction && (
                  <div className="w-full max-w-[92%] space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/[0.06] p-4 shadow-[var(--shadow-card)]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                        <Sparkles className="h-4 w-4 text-amber-500" />
                        <span>{sessionInteraction.title}</span>
                      </div>
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-500">
                        等待你选择或输入
                      </span>
                    </div>
                    <div className="markdown-body text-[13px]">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{sessionInteraction.question}</ReactMarkdown>
                    </div>
                    {(sessionInteraction.options?.length || 0) > 0 && (
                      <div className="space-y-1.5">
                        {sessionInteraction.options.map((opt) => {
                          const picked = inlineOption === opt
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setInlineOption(picked ? '' : opt)}
                              className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-[12.5px] transition ${
                                picked
                                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/40'
                              }`}
                            >
                              <span>{opt}</span>
                              {picked && <span className="text-[11px]">已选</span>}
                            </button>
                          )
                        })}
                      </div>
                    )}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                      <textarea
                        rows={2}
                        value={inlineReply}
                        onChange={(e) => setInlineReply(e.target.value)}
                        placeholder={sessionInteraction.placeholder || '输入你的选择或补充说明...'}
                        className="apple-input min-w-0 flex-1 p-2.5 text-[12.5px]"
                      />
                      <button
                        type="button"
                        disabled={replyingInline || (!inlineOption && !inlineReply.trim())}
                        onClick={async () => {
                          const ans =
                            inlineOption && inlineReply.trim()
                              ? `${inlineOption}\n补充说明：${inlineReply.trim()}`
                              : inlineReply.trim() || inlineOption
                          if (!ans) return
                          setReplyingInline(true)
                          try {
                            await api.replyInteraction(sessionInteraction.id, ans)
                            setInlineOption('')
                            setInlineReply('')
                            await Promise.all([refreshInteractions(), refreshReportGroups()])
                          } finally {
                            setReplyingInline(false)
                          }
                        }}
                        className="apple-btn-primary shrink-0 px-4 py-2 text-[12.5px] disabled:opacity-40"
                      >
                        {replyingInline ? '提交中...' : '提交并继续'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="relative flex justify-center px-6 pb-4 pt-2">
              {showScrollDown && (
                <button
                  type="button"
                  onClick={() => scrollToBottom('smooth')}
                  className="absolute -top-11 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-chrome)]/95 px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-float)] backdrop-blur transition hover:bg-[var(--bg-surface)]"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  回到底部
                </button>
              )}
              {composerBlock}
            </div>
          </>
        )}

        {/* 洞察面板（底部模式）：从下向上滑出的浮层，不再占用/卡在对话框下方的布局空间 */}
        {obsTab && obsDock === 'bottom' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-[34px] z-40 px-3 pb-1">
            <div className="kairo-sheet-up pointer-events-auto mx-auto max-w-[840px] overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-chrome)] shadow-[var(--shadow-float)]">
              <AgentObservabilityPanel
                key={obsTab}
                dock="bottom"
                initialTab={obsTab}
                items={telemetryItems}
                summary={telemetrySummary}
                streaming={streaming}
                liveTeamRun={liveTeamRun}
                onClose={() => setObsTab(null)}
                onToggleDock={() => setObsDock('right')}
              />
            </div>
          </div>
        )}

        {/* Bottom telemetry bar: hover = quick peek, click = open insight panel at that view */}
        {(!isEmpty || telemetryItems.length > 0 || mode === 'team' || Boolean(liveTeamRun)) && (
          <AgentTelemetryBar
            items={telemetryItems}
            summary={telemetrySummary}
            streaming={streaming}
            liveStatus={liveStatus}
            modelLabel={modelLabel}
            mode={mode}
            liveTeamRun={liveTeamRun}
            openTab={obsTab}
            onOpen={(tab) => setObsTab(obsTab === tab ? null : tab)}
          />
        )}
      </div>

      {/* 洞察面板（右侧停靠模式）：作为独立框体从右侧滑入 */}
      {obsTab && obsDock === 'right' && (
        <aside className="kairo-slide-in-right flex h-full w-[390px] shrink-0 flex-col overflow-hidden border-l border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <AgentObservabilityPanel
            key={`right-${obsTab}`}
            dock="right"
            initialTab={obsTab}
            items={telemetryItems}
            summary={telemetrySummary}
            streaming={streaming}
            liveTeamRun={liveTeamRun}
            onClose={() => setObsTab(null)}
            onToggleDock={() => setObsDock('bottom')}
          />
        </aside>
      )}

      {/* Optional collapsible right workspace inspector (Overview / Files / Git / Terminal) */}
      {inspectorOpen && <WorkspaceInspector onClose={() => setInspectorOpen(false)} />}

      {/* 对话内产物预览弹窗：查看不再跳转到产出区 */}
      <OutputPreviewModal
        output={previewOutput}
        onClose={() => setPreviewOutput(null)}
        onReveal={(out) => void revealOutputFolder(out)}
      />
      {/* 溯源来源预览弹窗：点击参考来源卡片后弹出 */}
      {previewSource && (
        <SourcePreviewModal source={previewSource} onClose={() => setPreviewSource(null)} />
      )}
    </div>
  )
}

// 溯源卡片上的小文件图标：按扩展名着色的圆点徽标，轻量不抢视觉。
function SourceDocIcon({ relPath }: { relPath: string }) {
  const ext = (relPath.split('.').pop() || '').toLowerCase()
  const color =
    ext === 'docx'
      ? '#2B7CD3'
      : ext === 'xlsx' || ext === 'xls'
        ? '#1E9E66'
        : ext === 'pptx'
          ? '#E0662E'
          : ext === 'csv'
            ? '#0E9B8C'
            : ext === 'pdf'
              ? '#D24B4B'
              : '#4C8DFF'
  return (
    <span
      className="h-1.5 w-1.5 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  )
}

// 用户消息时间戳：默认只显示 HH:mm，点击后平滑展开为完整年月日时间。
function UserTimestamp({ iso }: { iso: string }) {
  const [expanded, setExpanded] = useState(false)
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return null
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const full = `${d.getFullYear()}年${pad(d.getMonth() + 1)}月${pad(d.getDate())}日 ${time}`
  return (
    <button
      type="button"
      onClick={() => setExpanded((v) => !v)}
      aria-expanded={expanded}
      title={expanded ? '收起日期' : '点击查看完整日期'}
      className="mb-1 flex justify-end pr-1"
    >
      <span className="inline-flex items-center overflow-hidden rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] tabular-nums tracking-wide text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]">
        <span
          className={`overflow-hidden whitespace-nowrap transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            expanded ? 'max-w-0 opacity-0' : 'max-w-[60px] opacity-80'
          }`}
        >
          {time}
        </span>
        <span
          className={`overflow-hidden whitespace-nowrap transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            expanded ? 'max-w-[180px] opacity-80' : 'max-w-0 opacity-0'
          }`}
        >
          {full}
        </span>
      </span>
    </button>
  )
}

// AI 回复耗时：1 秒内显示毫秒，否则保留一到两位小数显示秒。
function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`
  return `${(ms / 1000).toFixed(2)}s`
}

function fileToDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

const REMARK_PLUGINS = [remarkGfm]

const MarkdownMessage = memo(function MarkdownMessage({ content }: { content: string }) {
  return <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{content}</ReactMarkdown>
})
