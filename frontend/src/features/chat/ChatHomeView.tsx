import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowUp,
  Plus,
  Folder,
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
} from 'lucide-react'
import {
  api,
  type ChatAttachment,
  type ChatImageInput,
  type ChatMessage,
  type ChatTelemetry,
  type SessionTelemetrySummary,
} from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'
import { ReasoningSlider } from '../../components/ReasoningSlider'
import { AgentObservabilityPanel, AgentTelemetryBar, type ObsTab } from './AgentObservability'

type ChatMode = 'standard' | 'retrieval' | 'create'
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
}

const MODE_HINTS: Record<ChatMode, string> = {
  standard: '通用问答、日程、资料读取与报表导出',
  retrieval: '优先检索 library/ 与 Obsidian 双链记忆并附出处',
  create: '直接对话构建 Harness 模块插件与 Skill 技能',
}

const PERMISSION_META: Record<PermissionMode, { label: string; desc: string }> = {
  read_only: { label: '仅可查看', desc: '只读文档，禁止写入文件或执行脚本' },
  workspace: { label: '工作区内修改', desc: '允许写入产出区与记忆库，禁止改原读取目录' },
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
    setActiveSessionID,
    workspaces,
    activeWorkspaceID,
    setActiveWorkspaceID,
    setWorkspaceModalOpen,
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
    refreshVault,
    refreshCalendar,
    refreshSkills,
    refreshHarness,
    refreshChatSessions,
    pushToast,
  } = useAppStore()

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [telemetryItems, setTelemetryItems] = useState<ChatTelemetry[]>([])
  const [telemetrySummary, setTelemetrySummary] = useState<SessionTelemetrySummary | null>(null)
  const [obsTab, setObsTab] = useState<ObsTab | null>(null)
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
  const [activeTools, setActiveTools] = useState<{ name: string; done?: boolean; duration?: number }[]>([])

  const fileRef = useRef<HTMLInputElement>(null)
  const imgRef = useRef<HTMLInputElement>(null)
  const endRef = useRef<HTMLDivElement>(null)

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceID) || workspaces[0]

  const currentModel = useMemo(() => {
    const prov = providers.find((p) => p.id === activeProviderID) || providers.find((p) => p.enabled)
    const mod = prov?.models.find((m) => m.id === activeModelID) || prov?.models.find((m) => m.enabled)
    return { prov, mod }
  }, [providers, activeProviderID, activeModelID])

  useEffect(() => {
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
    ])
  }, [activeSessionID])

  useEffect(() => {
    if (chatDraftPrompt) {
      setInput(chatDraftPrompt)
      clearChatDraftPrompt()
    }
  }, [chatDraftPrompt, clearChatDraftPrompt])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, streaming, activeTools])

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

    let sid = activeSessionID
    if (!sid) {
      const title = raw.length > 18 ? raw.slice(0, 18) + '...' : raw
      const created = await api.createChatSession(title, '默认分组', activeWorkspaceID || 'default')
      sid = created.id
      setActiveSessionID(sid)
      await refreshChatSessions()
    }

    const attachedImages = [...images]
    const attachedDocs = [...attachments]
    setInput('')
    setImages([])
    setAttachments([])
    setStreaming(true)
    setLiveStatus('thinking')
    setActiveTools([])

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
    setMessages((prev) => [...prev, tempUser, tempAssistant])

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
          } else if (ev.type === 'tool_start' && ev.tool) {
            setActiveTools((prev) => [...prev, { name: ev.tool! }])
          } else if (ev.type === 'tool_end' && ev.tool) {
            setActiveTools((prev) => {
              const idx = [...prev].reverse().findIndex((t) => t.name === ev.tool && !t.done)
              if (idx === -1) return [...prev, { name: ev.tool!, done: true, duration: ev.duration_ms }]
              const realIdx = prev.length - 1 - idx
              const copy = [...prev]
              copy[realIdx] = { ...copy[realIdx], done: true, duration: ev.duration_ms }
              return copy
            })
          } else if (ev.type === 'artifact' && ev.artifact_id && ev.artifact_kind) {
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
          } else if (ev.type === 'delta' && ev.content) {
            setMessages((prev) => {
              const copy = [...prev]
              const last = copy[copy.length - 1]
              if (last && last.role === 'assistant') {
                copy[copy.length - 1] = { ...last, content: last.content + ev.content }
              }
              return copy
            })
          } else if (ev.type === 'telemetry') {
            if (ev.telemetry) {
              setTelemetryItems((prev) => [...prev, ev.telemetry!])
            }
            if (ev.session_summary) {
              setTelemetrySummary(ev.session_summary)
            }
          } else if (ev.type === 'error' && ev.content) {
            pushToast({ title: '对话错误', body: ev.content, kind: 'warning' })
          }
        },
      )
      void Promise.all([refreshVault(), refreshCalendar(), refreshSkills(), refreshHarness(), refreshChatSessions()])
    } catch (err: any) {
      pushToast({ title: '发送失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setStreaming(false)
      setLiveStatus('idle')
    }
  }

  const saveToMemory = async (content: string) => {
    const title = `AI 纪要 ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '')}`
    await api.saveMemory(title, `---\ntags:\n  - AI纪要\n---\n\n# ${title}\n\n${content}`)
    await refreshVault()
    pushToast({ title: '已存入记忆库', body: `memory/${title}.md`, kind: 'success' })
  }

  const handleAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    const uploaded: ChatAttachment[] = []
    for (const f of files) {
      const doc = await api.uploadFile(f, { folder: 'library' })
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
  const isEmpty = messages.length === 0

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
            <div className="px-2.5 py-1 text-[10.5px] font-medium text-[var(--text-secondary)]">切换工作区（含读写目录）</div>
            {workspaces.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  setActiveWorkspaceID(w.id)
                  setWsDropdownOpen(false)
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--bg-subtle)]"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[var(--text-primary)]">{w.name}</div>
                  <div className="truncate text-[10.5px] text-[var(--text-secondary)]">
                    {(w.read_dirs || []).length} 读取目录 · 产出 {w.output_dir ? '已配置' : '默认'}
                  </div>
                </div>
                {w.id === activeWorkspaceID && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
              </button>
            ))}
            <div className="my-1 border-t border-[var(--border-hairline)]" />
            <button
              type="button"
              onClick={() => {
                setWsDropdownOpen(false)
                setWorkspaceModalOpen(true)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              配置读取与产出目录...
            </button>
          </div>
        )}
      </div>

      <div ref={modeRef} className="relative">
        <button
          type="button"
          onClick={() => setModeDropdownOpen(!modeDropdownOpen)}
          className={`flex items-center gap-1.5 transition hover:text-[var(--text-primary)] ${
            mode === 'create' ? 'font-medium text-[var(--accent)]' : ''
          }`}
        >
          {mode === 'create' ? <Wand2 className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
          <span>{MODE_LABELS[mode]}</span>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>

        {modeDropdownOpen && (
          <div className="absolute bottom-7 left-0 z-30 w-64 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-float)]">
            {(['standard', 'retrieval', 'create'] as ChatMode[]).map((m) => (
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
    </div>
  )

  const composerBlock = (
    <div className="w-full max-w-[600px]">
      {workspaceModeSelectors}

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void sendMessage()
        }}
        className="apple-composer px-3.5 pb-2 pt-2.5"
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
          rows={isEmpty ? 2 : 1}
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
              ? '描述你想让 Kairo 创造的功能模块或自动化 Skill...'
              : '描述你想处理的任务，支持表格/Office 文档、/ Skill 或 @ 资料...'
          }
          className="w-full resize-none bg-transparent text-[13.5px] leading-snug text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
        />

        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <input ref={fileRef} type="file" multiple className="hidden" onChange={handleAttach} />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              title="上传文件（自动入库并转 Markdown 分析，支持 docx/xlsx/pptx/csv/pdf/md）"
              className="flex h-6.5 w-6.5 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>

            <div ref={docPickerRef} className="relative">
              <button
                type="button"
                onClick={() => setDocPickerOpen(!docPickerOpen)}
                title="引用资料库已有文档 / Office 表格"
                className="flex h-6.5 w-6.5 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--accent)]"
              >
                <Paperclip className="h-3.5 w-3.5" />
              </button>
              {docPickerOpen && (
                <div className="absolute bottom-9 left-0 z-30 w-64 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-float)]">
                  <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)]">引用资料库文档（自动转 Markdown）</div>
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
                  onClick={() => imgRef.current?.click()}
                  title="上传图片（当前模型支持识图）"
                  className="flex h-6.5 w-6.5 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-[var(--accent)]"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {/* Figure-5 Execution Permission Mode Selector */}
            <div ref={permRef} className="relative">
              <button
                type="button"
                onClick={() => setPermDropdownOpen(!permDropdownOpen)}
                className={`flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11.5px] transition hover:bg-black/[0.05] dark:hover:bg-white/[0.08] ${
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
                <div className="absolute bottom-9 left-0 z-30 w-56 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 p-1.5 shadow-[var(--shadow-float)] backdrop-blur-md">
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
              className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] text-[var(--text-secondary)] transition hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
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
              <div className="absolute bottom-10 right-0 z-30 w-72 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 shadow-[var(--shadow-float)]">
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
                                    <span>{Math.round((m.context_window || 128000) / 1000)}K</span>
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
    <div className="relative flex h-full w-full overflow-hidden">
      {/* Main chat canvas */}
      <div className="relative flex flex-1 flex-col overflow-hidden">
        <button
          onClick={() => setInspectorOpen(!inspectorOpen)}
          title={inspectorOpen ? '收起工作区速览' : '展开工作区速览'}
          className="absolute right-4 top-3.5 z-10 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
        >
          <PanelRight className="h-4 w-4" />
        </button>

        {isEmpty ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 pb-8">
            {/* Pure clean white large 一言 Hero (centered, no extra title) */}
            <div className="mb-9 flex max-w-[680px] flex-col items-center text-center">
              <button
                type="button"
                onClick={nextQuote}
                title="轻触换一句温暖一言"
                className="group inline-flex items-center gap-2 text-[28px] font-semibold leading-snug tracking-tight text-[var(--text-primary)] transition hover:opacity-85"
              >
                <span>“{WARM_QUOTES[quoteIdx]}”</span>
                <RefreshCw className="h-4 w-4 shrink-0 opacity-0 transition group-hover:opacity-60" />
              </button>
            </div>

            {composerBlock}

            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {[
                '查一下记忆库里的复盘规范',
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
            <div className="flex-1 overflow-y-auto px-6 pb-8 pt-12">
              <div className="mx-auto max-w-[760px] space-y-6">
                {messages.map((m) => (
                  <div key={m.id} className={`group flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                    {m.role === 'user' ? (
                      <div className="max-w-[78%] rounded-2xl rounded-tr-sm border border-white/15 bg-gradient-to-br from-[#4C8DFF] to-[#2F6FE4] px-4 py-2.5 text-[14px] leading-relaxed text-white shadow-[0_6px_20px_rgba(47,111,228,0.28)]">
                        <span className="whitespace-pre-wrap">{m.content}</span>
                      </div>
                    ) : (
                      <div className="w-full max-w-[92%]">
                        <div className="mb-1.5 flex items-center gap-2 px-1">
                          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[10px] font-bold text-[var(--accent)]">
                            K
                          </span>
                          <span className="text-[12px] font-medium text-[var(--text-secondary)]">Kairo</span>
                        </div>
                        <div className="rounded-2xl rounded-tl-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-5 py-3.5 text-[14px] leading-relaxed text-[var(--text-primary)] shadow-[var(--shadow-card)]">
                          <div className="markdown-body">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {m.content || (streaming ? '思考中...' : '')}
                            </ReactMarkdown>
                          </div>
                        </div>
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
                              <BookmarkPlus className="h-3 w-3" /> 存入记忆库
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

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
                <div ref={endRef} />
              </div>
            </div>

            <div className="flex justify-center border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-6 py-2.5">
              {composerBlock}
            </div>
          </>
        )}

        {/* Expandable Apple-style Agent Observability Panel */}
        {obsTab && (
          <AgentObservabilityPanel
            key={obsTab}
            initialTab={obsTab}
            items={telemetryItems}
            summary={telemetrySummary}
            streaming={streaming}
            onClose={() => setObsTab(null)}
          />
        )}

        {/* Bottom telemetry bar: hover = quick peek, click = open insight panel at that view */}
        {(!isEmpty || telemetryItems.length > 0) && (
          <AgentTelemetryBar
            items={telemetryItems}
            summary={telemetrySummary}
            streaming={streaming}
            liveStatus={liveStatus}
            modelLabel={modelLabel}
            openTab={obsTab}
            onOpen={(tab) => setObsTab(obsTab === tab ? null : tab)}
          />
        )}
      </div>

      {/* Optional collapsible right workspace inspector */}
      {inspectorOpen && (
        <aside className="flex h-full w-[280px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="text-[13px] font-semibold">工作区速览</div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
              <span className="flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" /> 待办提醒</span>
              <button onClick={() => setActiveNav('calendar')} className="text-[var(--accent)]">全部</button>
            </div>
            {events.filter((e) => e.status === 'active').slice(0, 3).map((ev) => (
              <div key={ev.id} className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 text-[12px]">
                <div className="truncate font-medium">{ev.title}</div>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
              <span className="flex items-center gap-1"><Workflow className="h-3.5 w-3.5" /> 技能收集</span>
              <button onClick={() => setActiveNav('skills')} className="text-[var(--accent)]">管理</button>
            </div>
            {skills.slice(0, 3).map((sv) => (
              <div key={sv.skill.id} className="flex items-center justify-between rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 text-[12px]">
                <span className="truncate">{sv.skill.name}</span>
                <span className="tabular-nums text-[11px] text-[var(--text-secondary)]">{sv.filled_count}/{sv.total_required}</span>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
              <span className="flex items-center gap-1"><FileOutput className="h-3.5 w-3.5" /> 最新产出</span>
              <button onClick={() => setActiveNav('outputs')} className="text-[var(--accent)]">查看</button>
            </div>
            {outputs.slice(0, 3).map((o) => (
              <button
                key={o.id}
                onClick={() => openOutput(o.id)}
                className="w-full rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 text-left text-[12px] hover:text-[var(--accent)]"
              >
                <div className="truncate font-medium">{o.title}</div>
              </button>
            ))}
            {outputs.length === 0 && <div className="text-[11px] text-[var(--text-secondary)]">暂无产出报表</div>}
          </div>
        </aside>
      )}
    </div>
  )
}

function fileToDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}
