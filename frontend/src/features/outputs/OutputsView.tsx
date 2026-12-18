import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Check,
  ChevronDown,
  Download,
  FileOutput,
  FileText,
  FileSpreadsheet,
  Presentation,
  FolderOpen,
  Link2,
  Loader2,
  Plus,
  Play,
  Power,
  Pencil,
  Trash2,
  Layers,
  History,
  Folder,
  FolderCheck,
  Search,
  ExternalLink,
  MessageSquare,
  X,
} from 'lucide-react'
import {
  api,
  getWailsBridge,
  type DocumentItem,
  type OutputRecord,
  type RecurrenceRule,
  type ReportGroup,
} from '../../lib/api'
import { describeRecurrence } from '../../lib/recurrence'
import { RecurrencePicker } from '../../components/RecurrencePicker'
import { SpreadsheetViewer } from '../../components/SpreadsheetViewer'
import { useAppStore } from '../../store/useAppStore'

function outputIcon(out: OutputRecord) {
  const fmt = (out.format || '').toLowerCase()
  if (fmt === 'xlsx' || fmt === 'xls' || fmt === 'csv') return FileSpreadsheet
  if (fmt === 'pptx' || fmt === 'ppt') return Presentation
  if (fmt === 'html' || fmt === 'htm') return FileOutput
  return FileText
}

function formatWhen(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function normalizeRelFolder(folder: string): string {
  return folder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function docInFolder(relPath: string, folder: string): boolean {
  const dir = normalizeRelFolder(folder)
  if (!dir) return true
  return normalizeRelFolder(relPath).startsWith(`${dir}/`)
}

const TRIGGER_LABELS: Record<ReportGroup['trigger_mode'], string> = {
  both: '收齐或到期自动生成',
  on_complete: '收齐即自动生成',
  scheduled: '按周期定时生成',
  manual: '仅手动生成',
}

export function OutputsView() {
  const {
    outputs,
    reportGroups,
    skills,
    collections,
    documents,
    vaultDirs,
    pendingInteractions,
    selectedOutputId,
    preselectedCollectionForGroup,
    openMemoryNote,
    openFileManager,
    setActiveSessionID,
    openInteractionModal,
    refreshReportGroups,
    refreshOutputs,
    refreshCalendar,
    refreshChatSessions,
    pushToast,
  } = useAppStore()

  const [tab, setTab] = useState<'groups' | 'history'>(() =>
    selectedOutputId ? 'history' : 'groups',
  )

  // History preview state
  const [active, setActive] = useState<OutputRecord | null>(null)
  const [viewMode, setViewMode] = useState<'html' | 'md'>('html')
  const [loading, setLoading] = useState(false)
  const [markdown, setMarkdown] = useState('')
  const [hasMarkdown, setHasMarkdown] = useState(false)
  const [html, setHtml] = useState('')
  const [sources, setSources] = useState<DocumentItem[]>([])

  // Report Group editor state
  const [editingGroup, setEditingGroup] = useState<Partial<ReportGroup> | null>(null)
  const [docSearch, setDocSearch] = useState('')
  const [runningGroupID, setRunningGroupID] = useState<string | null>(null)
  const [savingGroup, setSavingGroup] = useState(false)
  const [deletingOutputID, setDeletingOutputID] = useState<string | null>(null)

  // In-page folder combobox state
  const [folderMenuOpen, setFolderMenuOpen] = useState(false)
  const [folderQueryDirty, setFolderQueryDirty] = useState(false)
  const [folderHighlightIdx, setFolderHighlightIdx] = useState(0)
  const folderDropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!folderMenuOpen) return
    const handleMouseDown = (e: MouseEvent) => {
      if (folderDropdownRef.current && !folderDropdownRef.current.contains(e.target as Node)) {
        setFolderMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleMouseDown)
    return () => document.removeEventListener('mousedown', handleMouseDown)
  }, [folderMenuOpen])

  useEffect(() => {
    if (selectedOutputId) {
      setTab('history')
    }
  }, [selectedOutputId])

  useEffect(() => {
    if (preselectedCollectionForGroup) {
      setTab('groups')
      setEditingGroup({
        name: '',
        description: '',
        skill_id: skills[0]?.skill.id || '',
        source_mode: 'collection',
        collection_task_id: preselectedCollectionForGroup,
        source_folder: '',
        source_doc_ids: [],
        trigger_mode: 'both',
        recurrence: { type: 'monthly', time: '09:00', day_of_month: 26, weekdays: [1] },
        output_dir: '',
        output_formats: ['md', 'html', 'docx'],
        enabled: true,
      })
      useAppStore.setState({ preselectedCollectionForGroup: null })
    }
  }, [preselectedCollectionForGroup, skills])

  const selectOutput = async (out: OutputRecord) => {
    setActive(out)
    setLoading(true)
    try {
      const res = await api.getOutputContent(out.id)
      setMarkdown(res.markdown || res.content || '')
      setHasMarkdown(Boolean(res.markdown))
      setHtml(res.html || '')
      setSources(res.sources || [])
      setViewMode(res.html ? 'html' : 'md')
    } catch {
      setMarkdown('')
      setHtml('')
      setSources([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (selectedOutputId) {
      const found = outputs.find((o) => o.id === selectedOutputId)
      if (found) {
        void selectOutput(found)
        return
      }
    }
    if (active && !outputs.some((o) => o.id === active.id)) {
      if (outputs.length > 0) {
        void selectOutput(outputs[0])
      } else {
        setActive(null)
        setMarkdown('')
        setHasMarkdown(false)
        setHtml('')
        setSources([])
      }
      return
    }
    if (!active && outputs.length > 0) {
      void selectOutput(outputs[0])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outputs, selectedOutputId])

  const triggerDownload = async (out: OutputRecord, fmtStr: string) => {
    const url = await api.getOutputDownloadUrl(out.id, fmtStr)
    window.open(url, '_blank')
  }

  const openFolder = async () => {
    if (!active) return
    const bridge = getWailsBridge()
    if (!bridge?.RevealOutputFolder) {
      openFileManager(active.rel_path)
      return
    }
    try {
      await bridge.RevealOutputFolder(active.id)
    } catch (err: unknown) {
      const msg = typeof err === 'string' ? err : (err as { message?: string })?.message || '无法打开文件夹'
      pushToast({ title: '打开文件夹失败', body: msg, kind: 'warning' })
    }
  }

  const startNewGroup = () => {
    setDocSearch('')
    setFolderMenuOpen(false)
    setFolderQueryDirty(false)
    setEditingGroup({
      name: '',
      description: '',
      skill_id: skills[0]?.skill.id || '',
      source_mode: 'mixed',
      collection_task_id: collections[0]?.task.id || undefined,
      source_folder: '',
      source_doc_ids: [],
      trigger_mode: 'both',
      recurrence: { type: 'monthly', time: '09:00', day_of_month: 26, weekdays: [1] },
      output_dir: '',
      output_formats: ['md', 'html', 'docx'],
      enabled: true,
    })
  }

  const startEditGroup = (g: ReportGroup) => {
    setDocSearch('')
    setFolderMenuOpen(false)
    setFolderQueryDirty(false)
    const folder = (g.source_folder || '').trim()
    let nextDocIds = g.source_doc_ids || []
    if (folder) {
      const inFolderIds = documents.filter((d) => docInFolder(d.rel_path, folder)).map((d) => d.id)
      if (nextDocIds.length === 0) {
        nextDocIds = inFolderIds
      } else {
        const inFolderSet = new Set(inFolderIds)
        nextDocIds = nextDocIds.filter((id) => inFolderSet.has(id))
      }
    }
    setEditingGroup({ ...g, source_doc_ids: nextDocIds })
  }

  const selectSourceFolder = (nextFolder: string) => {
    const trimmed = nextFolder.trim()
    setDocSearch('')
    setFolderMenuOpen(false)
    setFolderQueryDirty(false)
    setEditingGroup((prev) => {
      if (!prev) return prev
      if (!trimmed) {
        return { ...prev, source_folder: '', source_doc_ids: [] }
      }
      const inFolderIds = documents.filter((d) => docInFolder(d.rel_path, trimmed)).map((d) => d.id)
      return { ...prev, source_folder: trimmed, source_doc_ids: inFolderIds }
    })
  }

  const pickLocalFolder = async () => {
    const bridge = getWailsBridge()
    if (!bridge?.PickDirectory) {
      pushToast({ title: '提示', body: 'Web 模式请直接从下拉选择工作区目录或输入文件夹路径', kind: 'info' })
      return
    }
    try {
      const dir = await bridge.PickDirectory('选择报表引用的本地文件夹')
      if (dir) {
        selectSourceFolder(dir)
      }
    } catch {
      // ignore
    }
  }

  const deleteOutputRecord = async (target: OutputRecord) => {
    if (deletingOutputID) return
    setDeletingOutputID(target.id)
    try {
      await api.deleteOutput(target.id)
      if (selectedOutputId === target.id) {
        useAppStore.setState({ selectedOutputId: null })
      }
      const remaining = outputs.filter((o) => o.id !== target.id)
      if (active?.id === target.id) {
        if (remaining.length > 0) {
          void selectOutput(remaining[0])
        } else {
          setActive(null)
          setMarkdown('')
          setHasMarkdown(false)
          setHtml('')
          setSources([])
        }
      }
      await Promise.all([refreshOutputs(), refreshReportGroups()])
      pushToast({ title: '已删除产出文件', body: target.title, kind: 'info' })
    } catch (err: any) {
      pushToast({ title: '删除失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setDeletingOutputID(null)
    }
  }

  const sourceFolder = (editingGroup?.source_folder || '').trim()

  const folderOptions = useMemo(() => {
    const q = folderQueryDirty ? (editingGroup?.source_folder || '').trim().toLowerCase() : ''
    if (!q) return vaultDirs
    return vaultDirs.filter((d) => d.toLowerCase().includes(q))
  }, [vaultDirs, folderQueryDirty, editingGroup?.source_folder])

  const folderDocs = useMemo(() => {
    if (!sourceFolder) return documents
    return documents.filter((d) => docInFolder(d.rel_path, sourceFolder))
  }, [documents, sourceFolder])

  const saveGroup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingGroup) return
    if (!editingGroup.name?.trim()) {
      pushToast({ title: '请填写报表组名称', body: '', kind: 'warning' })
      return
    }
    if (!editingGroup.skill_id) {
      pushToast({ title: '请选择引用技能', body: '', kind: 'warning' })
      return
    }
    setSavingGroup(true)
    try {
      const hasCol = Boolean(editingGroup.collection_task_id)
      const hasFolder = Boolean(editingGroup.source_folder?.trim())
      const dedupDocIds = Array.from(new Set(editingGroup.source_doc_ids || []))
      const folderDocIdSet = new Set(folderDocs.map((d) => d.id))
      const finalDocIds =
        hasFolder && folderDocs.length > 0 ? dedupDocIds.filter((id) => folderDocIdSet.has(id)) : dedupDocIds
      const hasFiles = finalDocIds.length > 0
      const modes = [hasCol, hasFolder, hasFiles].filter(Boolean).length
      const source_mode: ReportGroup['source_mode'] =
        modes > 1 ? 'mixed' : hasCol ? 'collection' : hasFolder ? 'folder' : hasFiles ? 'files' : 'collection'

      await api.saveReportGroup({
        ...editingGroup,
        name: editingGroup.name.trim(),
        description: editingGroup.description?.trim() || '',
        source_mode,
        collection_task_id: editingGroup.collection_task_id || undefined,
        source_folder: editingGroup.source_folder?.trim() || '',
        source_doc_ids: finalDocIds,
      })
      setEditingGroup(null)
      await refreshReportGroups()
      pushToast({ title: '报表产出组已保存', body: editingGroup.name.trim(), kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSavingGroup(false)
    }
  }

  const runGroupNow = async (g: ReportGroup) => {
    setRunningGroupID(g.id)
    try {
      const start = await api.runReportGroup(g.id, '手动执行生成')
      await Promise.all([refreshReportGroups(), refreshChatSessions(), refreshOutputs()])
      pushToast({
        title: `已启动「${g.name}」生成任务`,
        body: 'AI 正在思考并整理数据，点击可进入会话查看实时流程',
        kind: 'info',
        sessionId: start.session_id,
      })
    } catch (err: any) {
      pushToast({ title: '生成失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setRunningGroupID(null)
    }
  }

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase()
    if (!q) return sourceFolder ? folderDocs : folderDocs.slice(0, 40)
    return folderDocs.filter(
      (d) => d.title.toLowerCase().includes(q) || d.rel_path.toLowerCase().includes(q),
    )
  }, [folderDocs, docSearch, sourceFolder])

  const selectedDocIdSet = useMemo(
    () => new Set(editingGroup?.source_doc_ids || []),
    [editingGroup?.source_doc_ids],
  )

  const selectedInFolderCount = useMemo(
    () => folderDocs.filter((d) => selectedDocIdSet.has(d.id)).length,
    [folderDocs, selectedDocIdSet],
  )

  const allFilteredSelected =
    filteredDocs.length > 0 && filteredDocs.every((d) => selectedDocIdSet.has(d.id))

  const fmt = (active?.format || 'md').toLowerCase()
  const isPlain = !hasMarkdown && ['txt', 'log', 'csv', 'json', 'yaml', 'yml'].includes(fmt)
  const Icon = active ? outputIcon(active) : FileOutput

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Top Bar with 2 Tabs: 报表产出组 / 历史产物 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-3">
        <div className="flex items-center gap-3">
          <h1 className="m-0 text-[16px] font-semibold tracking-tight">报表产出</h1>
          <div className="flex rounded-xl bg-[var(--bg-subtle)] p-0.5 text-[12.5px]">
            <button
              type="button"
              onClick={() => setTab('groups')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition ${
                tab === 'groups'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              产出组
              {reportGroups.length > 0 && (
                <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 text-[10.5px] tabular-nums">
                  {reportGroups.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition ${
                tab === 'history'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              历史产物
              {outputs.length > 0 && (
                <span className="rounded-full bg-[var(--bg-subtle)] px-1.5 text-[10.5px] tabular-nums">
                  {outputs.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {tab === 'groups' && (
          <button onClick={startNewGroup} className="apple-btn-primary flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px]">
            <Plus className="h-3.5 w-3.5" /> 新增报表产出组
          </button>
        )}
      </div>

      {/* Tab 1: 报表产出组 */}
      {tab === 'groups' ? (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-5xl space-y-5">
            {editingGroup && (
              <form onSubmit={saveGroup} className="apple-card space-y-4 p-5">
                <div className="flex items-center justify-between">
                  <h2 className="m-0 text-[15px] font-semibold">
                    {editingGroup.id ? '编辑报表产出组' : '新增报表产出组'}
                  </h2>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingGroup(null)}
                      className="apple-btn-secondary px-3 py-1.5 text-[12px]"
                    >
                      取消
                    </button>
                    <button type="submit" disabled={savingGroup} className="apple-btn-primary px-4 py-1.5 text-[12px]">
                      {savingGroup ? '保存中...' : '保存产出组'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">报表组名称</label>
                    <input
                      value={editingGroup.name || ''}
                      onChange={(e) => setEditingGroup({ ...editingGroup, name: e.target.value })}
                      placeholder="例如：每月养护台账"
                      className="apple-input w-full px-3 py-2 text-[13px]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">引用技能</label>
                    <select
                      value={editingGroup.skill_id || ''}
                      onChange={(e) => setEditingGroup({ ...editingGroup, skill_id: e.target.value })}
                      className="apple-input w-full px-3 py-2 text-[13px]"
                    >
                      {skills.length === 0 && <option value="">暂无可用技能</option>}
                      {skills.map((s) => (
                        <option key={s.skill.id} value={s.skill.id}>
                          {s.skill.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">说明（可选）</label>
                    <input
                      value={editingGroup.description || ''}
                      onChange={(e) => setEditingGroup({ ...editingGroup, description: e.target.value })}
                      placeholder="备注用途"
                      className="apple-input w-full px-3 py-2 text-[13px]"
                    />
                  </div>
                </div>

                {/* 引用文件来源（三源可单独或组合） */}
                <div className="space-y-3 rounded-xl bg-[var(--bg-canvas)] p-4">
                  <div className="text-[12px] font-medium">1. 引用文件来源（支持联动收集任务 / 文件夹 / 多选资料）</div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--text-secondary)]">
                        联动「文件收集」任务（收齐自动触发）
                      </label>
                      <select
                        value={editingGroup.collection_task_id || ''}
                        onChange={(e) =>
                          setEditingGroup({ ...editingGroup, collection_task_id: e.target.value || undefined })
                        }
                        className="apple-input w-full px-3 py-1.5 text-[12.5px]"
                      >
                        <option value="">不绑定文件收集任务</option>
                        {collections.map((c) => (
                          <option key={c.task.id} value={c.task.id}>
                            {c.task.name} ({c.task.vault_dir})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--text-secondary)]">
                        引用文件夹（资料目录或本地路径）
                      </label>
                      <div className="flex gap-1.5">
                        <div ref={folderDropdownRef} className="relative min-w-0 flex-1">
                          <input
                            type="text"
                            autoComplete="off"
                            role="combobox"
                            aria-expanded={folderMenuOpen}
                            aria-controls="kairo-folder-listbox"
                            value={editingGroup.source_folder || ''}
                            onFocus={() => {
                              setFolderMenuOpen(true)
                              setFolderQueryDirty(false)
                              setFolderHighlightIdx(0)
                            }}
                            onClick={() => {
                              setFolderMenuOpen(true)
                              setFolderQueryDirty(false)
                            }}
                            onChange={(e) => {
                              const val = e.target.value
                              const trimmed = val.trim()
                              setFolderQueryDirty(true)
                              setFolderMenuOpen(true)
                              setFolderHighlightIdx(0)
                              setEditingGroup((prev) => {
                                if (!prev) return prev
                                if (!trimmed) {
                                  return { ...prev, source_folder: val, source_doc_ids: [] }
                                }
                                const exactDir = vaultDirs.some(
                                  (d) => normalizeRelFolder(d) === normalizeRelFolder(trimmed),
                                )
                                if (exactDir) {
                                  const inFolderIds = documents
                                    .filter((d) => docInFolder(d.rel_path, trimmed))
                                    .map((d) => d.id)
                                  return { ...prev, source_folder: val, source_doc_ids: inFolderIds }
                                }
                                const inFolderIds = new Set(
                                  documents.filter((d) => docInFolder(d.rel_path, trimmed)).map((d) => d.id),
                                )
                                return {
                                  ...prev,
                                  source_folder: val,
                                  source_doc_ids: (prev.source_doc_ids || []).filter((id) => inFolderIds.has(id)),
                                }
                              })
                            }}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return
                              if (e.key === 'ArrowDown') {
                                e.preventDefault()
                                if (!folderMenuOpen) {
                                  setFolderMenuOpen(true)
                                  setFolderHighlightIdx(0)
                                } else if (folderOptions.length > 0) {
                                  setFolderHighlightIdx((idx) => (idx + 1) % folderOptions.length)
                                }
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault()
                                if (folderMenuOpen && folderOptions.length > 0) {
                                  setFolderHighlightIdx(
                                    (idx) => (idx - 1 + folderOptions.length) % folderOptions.length,
                                  )
                                }
                              } else if (e.key === 'Escape') {
                                if (folderMenuOpen) {
                                  e.preventDefault()
                                  setFolderMenuOpen(false)
                                }
                              } else if (e.key === 'Enter' && folderMenuOpen) {
                                e.preventDefault()
                                const chosen = folderOptions[folderHighlightIdx]
                                if (chosen) {
                                  selectSourceFolder(chosen)
                                } else {
                                  setFolderMenuOpen(false)
                                }
                              }
                            }}
                            placeholder="如 library/12月养护台账 或本地目录路径"
                            className="apple-input w-full py-1.5 pl-3 pr-14 text-[12.5px]"
                          />
                          <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                            {editingGroup.source_folder && (
                              <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => selectSourceFolder('')}
                                className="rounded p-1 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                                title="清空文件夹"
                                aria-label="清空文件夹"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setFolderQueryDirty(false)
                                setFolderHighlightIdx(0)
                                setFolderMenuOpen((open) => !open)
                              }}
                              className="rounded p-1 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                              title="展开资料目录列表"
                              aria-label="展开资料目录列表"
                            >
                              <ChevronDown
                                className={`h-3.5 w-3.5 transition-transform ${folderMenuOpen ? 'rotate-180' : ''}`}
                              />
                            </button>
                          </div>

                          {folderMenuOpen && (
                            <div
                              id="kairo-folder-listbox"
                              role="listbox"
                              className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1 shadow-[var(--shadow-float)]"
                            >
                              <button
                                type="button"
                                role="option"
                                aria-selected={!sourceFolder}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => selectSourceFolder('')}
                                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] transition ${
                                  !sourceFolder
                                    ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <span>不引用文件夹</span>
                              </button>
                              {folderOptions.map((d, idx) => {
                                const selected = normalizeRelFolder(d) === normalizeRelFolder(sourceFolder)
                                const highlighted = idx === folderHighlightIdx
                                return (
                                  <button
                                    key={d}
                                    type="button"
                                    role="option"
                                    aria-selected={selected}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onMouseEnter={() => setFolderHighlightIdx(idx)}
                                    onClick={() => selectSourceFolder(d)}
                                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] transition ${
                                      selected
                                        ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                                        : highlighted
                                          ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                                    }`}
                                  >
                                    <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                    <span className="min-w-0 flex-1 truncate">{d}</span>
                                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                                  </button>
                                )
                              })}
                              {folderOptions.length === 0 && (
                                <div className="px-3 py-2 text-[11.5px] text-[var(--text-secondary)]">
                                  未匹配到资料库目录，可直接输入本地路径或点击右侧图标选择
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void pickLocalFolder()}
                          className="apple-btn-secondary shrink-0 px-2.5 py-1.5 text-[11.5px]"
                          title="选择本地文件夹"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {sourceFolder
                          ? `文件夹内文件（已选 ${selectedInFolderCount} / ${folderDocs.length} 份）`
                          : `多选资料库已有文件（已选 ${editingGroup.source_doc_ids?.length || 0} 份）`}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={filteredDocs.length === 0}
                          onClick={() => {
                            const current = editingGroup.source_doc_ids || []
                            const filteredIds = filteredDocs.map((d) => d.id)
                            const filteredSet = new Set(filteredIds)
                            const next = allFilteredSelected
                              ? current.filter((id) => !filteredSet.has(id))
                              : Array.from(new Set([...current, ...filteredIds]))
                            setEditingGroup({ ...editingGroup, source_doc_ids: next })
                          }}
                          className="apple-btn-secondary shrink-0 px-2.5 py-1 text-[11px] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {allFilteredSelected ? '取消全选' : '全选'}
                        </button>
                        <div className="relative w-52">
                          <Search className="pointer-events-none absolute left-2.5 top-2 h-3 w-3 text-[var(--text-secondary)]" />
                          <input
                            value={docSearch}
                            onChange={(e) => setDocSearch(e.target.value)}
                            placeholder={sourceFolder ? '筛选文件夹内文件...' : '筛选资料库文件...'}
                            className="apple-input w-full py-1 pl-7 pr-2 text-[11.5px]"
                          />
                        </div>
                      </div>
                    </div>
                    <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 sm:grid-cols-2">
                      {filteredDocs.map((doc) => {
                        const checked = selectedDocIdSet.has(doc.id)
                        return (
                          <label
                            key={doc.id}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[11.5px] hover:bg-[var(--bg-subtle)]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const prev = editingGroup.source_doc_ids || []
                                const next = e.target.checked
                                  ? Array.from(new Set([...prev, doc.id]))
                                  : prev.filter((id) => id !== doc.id)
                                setEditingGroup({ ...editingGroup, source_doc_ids: next })
                              }}
                            />
                            <span className="truncate">{doc.title}</span>
                            <span className="ml-auto shrink-0 text-[10px] text-[var(--text-secondary)]">
                              {doc.rel_path}
                            </span>
                          </label>
                        )
                      })}
                      {filteredDocs.length === 0 && (
                        <div className="col-span-2 py-4 text-center text-[11px] text-[var(--text-secondary)]">
                          {sourceFolder && folderDocs.length === 0
                            ? '该文件夹内暂无资料库文件（若为本地目录，生成时将自动读取目录内文档）'
                            : '暂无匹配文件'}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 触发条件 & 输出配置 */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="space-y-2.5 rounded-xl bg-[var(--bg-canvas)] p-3.5">
                    <div className="text-[12px] font-medium">2. 自动生成条件</div>
                    <select
                      value={editingGroup.trigger_mode || 'both'}
                      onChange={(e) =>
                        setEditingGroup({
                          ...editingGroup,
                          trigger_mode: e.target.value as ReportGroup['trigger_mode'],
                        })
                      }
                      className="apple-input w-full px-3 py-1.5 text-[12.5px]"
                    >
                      <option value="both">收齐文件 或 到达周期时间自动生成</option>
                      <option value="on_complete">仅收集达标时自动生成</option>
                      <option value="scheduled">仅按周期定时生成</option>
                      <option value="manual">仅手动点击生成</option>
                    </select>
                    {(editingGroup.trigger_mode === 'scheduled' || editingGroup.trigger_mode === 'both') && (
                      <RecurrencePicker
                        value={
                          (editingGroup.recurrence as RecurrenceRule) || {
                            type: 'monthly',
                            time: '09:00',
                            day_of_month: 26,
                          }
                        }
                        onChange={(recurrence) => setEditingGroup({ ...editingGroup, recurrence })}
                        cronExpr={editingGroup.cron_expr || ''}
                        onCronExprChange={(cron_expr) => setEditingGroup({ ...editingGroup, cron_expr })}
                      />
                    )}
                  </div>

                  <div className="space-y-2.5 rounded-xl bg-[var(--bg-canvas)] p-3.5">
                    <div className="text-[12px] font-medium">3. 产物导出格式与目录</div>
                    <div className="flex flex-wrap gap-3 text-[12px]">
                      {[
                        { id: 'md', label: 'MD' },
                        { id: 'html', label: 'HTML' },
                        { id: 'docx', label: 'DOCX' },
                        { id: 'xlsx', label: 'XLSX 表格' },
                        { id: 'pptx', label: 'PPT 汇报' },
                      ].map((item) => {
                        const fmts = editingGroup.output_formats || ['md', 'html', 'docx']
                        const activeFmt = fmts.includes(item.id)
                        return (
                          <label key={item.id} className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={activeFmt}
                              onChange={(e) => {
                                const next = e.target.checked ? [...fmts, item.id] : fmts.filter((x) => x !== item.id)
                                setEditingGroup({
                                  ...editingGroup,
                                  output_formats: next.length > 0 ? next : [item.id],
                                })
                              }}
                            />
                            {item.label}
                          </label>
                        )
                      })}
                    </div>
                    <input
                      value={editingGroup.output_dir || ''}
                      onChange={(e) => setEditingGroup({ ...editingGroup, output_dir: e.target.value })}
                      placeholder="可选产出子目录（留空则按技能默认 outputs/<skill>）"
                      className="apple-input w-full px-3 py-1.5 text-[12px]"
                    />
                  </div>
                </div>
              </form>
            )}

            {reportGroups.length === 0 ? (
              <div className="apple-card flex flex-col items-center gap-2 py-14 text-center">
                <Layers className="h-8 w-8 text-[var(--text-secondary)] opacity-45" />
                <div className="text-[14px] font-medium">暂无报表产出组</div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  可配置如「每月养护台账」：绑定收集任务/文件夹与技能，达标或到期后自动生成报表并发送工作日历通知
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                {reportGroups.map((g) => {
                  const sk = skills.find((s) => s.skill.id === g.skill_id)?.skill
                  const col = collections.find((c) => c.task.id === g.collection_task_id)
                  const latestOut = g.last_output_id ? outputs.find((o) => o.id === g.last_output_id) : undefined
                  const pendingInter = pendingInteractions.find((p) => p.group_id === g.id)
                  const isRunning = g.last_status === 'running'
                  const isWaiting = Boolean(pendingInter) || g.last_status === 'waiting_input'
                  return (
                    <div key={g.id} className={`apple-card p-5 transition ${g.enabled ? '' : 'opacity-65'}`}>
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <FileOutput className="h-4 w-4 text-[var(--accent)]" />
                            <h3 className="m-0 text-[15.5px] font-semibold">{g.name}</h3>
                            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                              {TRIGGER_LABELS[g.trigger_mode] || g.trigger_mode}
                            </span>
                            {(g.trigger_mode === 'scheduled' || g.trigger_mode === 'both') && (
                              <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                                {describeRecurrence(g.recurrence, g.cron_expr)}
                              </span>
                            )}
                            {isRunning && !isWaiting && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-medium text-blue-500">
                                <Loader2 className="h-3 w-3 animate-spin" /> AI 思考生成中...
                              </span>
                            )}
                            {isWaiting && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-500">
                                等待你的回复
                              </span>
                            )}
                          </div>
                          {g.description && (
                            <p className="m-0 text-[12.5px] text-[var(--text-secondary)]">{g.description}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-secondary)]">
                            <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-emerald-600 dark:text-emerald-400">
                              引用技能：{sk?.name || g.skill_id}
                            </span>
                            {col && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5">
                                <FolderCheck className="h-3 w-3 text-[var(--accent)]" />
                                收集：{col.task.name} ({col.completed_count}/{col.total_count})
                              </span>
                            )}
                            {g.source_folder && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10.5px]">
                                <Folder className="h-3 w-3" /> {g.source_folder}
                              </span>
                            )}
                            {(g.source_doc_ids?.length || 0) > 0 && (
                              <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5">
                                自选文档 {g.source_doc_ids.length} 份
                              </span>
                            )}
                            {(g.output_formats?.length || 0) > 0 && (
                              <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 uppercase">
                                格式：{g.output_formats.join(' / ')}
                              </span>
                            )}
                          </div>

                          {(g.last_run_at || latestOut) && (
                            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11.5px] text-[var(--text-secondary)]">
                              {g.last_run_at && (
                                <span className="tabular-nums">
                                  上次生成：{new Date(g.last_run_at).toLocaleString('zh-CN')}
                                  {g.last_trigger_reason ? ` · ${g.last_trigger_reason}` : ''}
                                </span>
                              )}
                              {latestOut && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTab('history')
                                      void selectOutput(latestOut)
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)]"
                                  >
                                    <ExternalLink className="h-3 w-3" /> 查看产物
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void triggerDownload(latestOut, latestOut.format || 'md')}
                                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-0.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                                  >
                                    <Download className="h-3 w-3" /> 下载
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {pendingInter && (
                            <button
                              onClick={() => openInteractionModal()}
                              className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-3 py-1.5 text-[12px] font-medium text-white shadow-xs transition hover:opacity-90"
                            >
                              回答 AI 提问
                            </button>
                          )}
                          {g.last_session_id && (
                            <button
                              onClick={() => setActiveSessionID(g.last_session_id!)}
                              className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px] text-[var(--accent)]"
                              title="进入关联的 AI 思考会话"
                            >
                              <MessageSquare className="h-3.5 w-3.5" /> 查看思考会话
                            </button>
                          )}
                          <button
                            onClick={async () => {
                              await api.toggleReportGroup(g.id, !g.enabled)
                              await refreshReportGroups()
                            }}
                            className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                          >
                            <Power className="h-3.5 w-3.5" /> {g.enabled ? '已启用' : '已暂停'}
                          </button>
                          <button
                            onClick={() => startEditGroup(g)}
                            className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                          >
                            <Pencil className="h-3.5 w-3.5" /> 编辑
                          </button>
                          <button
                            onClick={() => void runGroupNow(g)}
                            disabled={runningGroupID === g.id}
                            className="apple-btn-primary flex items-center gap-1 px-3 py-1.5 text-[12px]"
                          >
                            <Play className="h-3.5 w-3.5" />
                            {runningGroupID === g.id ? '启动中...' : '立即生成'}
                          </button>
                          <button
                            onClick={async () => {
                              await api.deleteReportGroup(g.id)
                              await refreshReportGroups()
                              pushToast({ title: '已删除报表产出组', body: g.name, kind: 'info' })
                            }}
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Tab 2: 历史产物（原 2 栏预览体验） */
        <div className="min-h-0 flex-1 overflow-hidden p-4 md:p-5">
          <div className="mx-auto flex h-full max-w-[1120px] overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]">
            <aside className="flex w-[248px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <div className="px-4 pb-3 pt-4">
                <div className="flex items-center justify-between">
                  <h2 className="m-0 text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">历史产物</h2>
                  <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                    {outputs.length}
                  </span>
                </div>
                <p className="mb-0 mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  AI、技能与产出组生成的交付文件，可预览或导出
                </p>
              </div>

              <div className="flex-1 space-y-1.5 overflow-y-auto px-2 pb-3">
                {outputs.map((o) => {
                  const ItemIcon = outputIcon(o)
                  const selected = active?.id === o.id
                  const isDeleting = deletingOutputID === o.id
                  return (
                    <div
                      key={o.id}
                      className={`group flex w-full items-center gap-1 rounded-xl border px-2.5 py-2 transition-colors ${
                        selected
                          ? 'border-[var(--accent)]/25 bg-[var(--accent-soft)]'
                          : 'border-transparent hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void selectOutput(o)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                            selected
                              ? 'bg-[var(--bg-surface)] text-[var(--accent)]'
                              : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <ItemIcon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div
                            className={`truncate text-[12px] font-medium ${
                              selected ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {o.title}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-secondary)] tabular-nums">
                            <span className="uppercase">{(o.format || 'md').toUpperCase()}</span>
                            <span className="opacity-40">·</span>
                            <span>{formatWhen(o.created_at)}</span>
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteOutputRecord(o)}
                        disabled={isDeleting}
                        title="删除产出文件"
                        aria-label={`删除产出文件 ${o.title}`}
                        className={`shrink-0 rounded-lg p-1 text-[var(--text-secondary)] transition hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50 ${
                          selected || isDeleting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                        }`}
                      >
                        {isDeleting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  )
                })}
                {outputs.length === 0 && (
                  <div className="flex flex-col items-center gap-2 px-3 py-14 text-center">
                    <FileOutput className="h-6 w-6 text-[var(--text-secondary)] opacity-50" />
                    <div className="text-[12px] font-medium text-[var(--text-secondary)]">暂无产出</div>
                    <div className="text-[11px] leading-relaxed text-[var(--text-secondary)] opacity-80">
                      可在「产出组」配置自动生成，或在对话与技能页生成报告
                    </div>
                  </div>
                )}
              </div>
            </aside>

            <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {active ? (
                <>
                  <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <h2 className="m-0 truncate text-[13.5px] font-semibold text-[var(--text-primary)]">{active.title}</h2>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-[var(--text-secondary)]">
                          <span className="uppercase">{fmt}</span>
                          {formatWhen(active.created_at) && (
                            <>
                              <span className="opacity-40">·</span>
                              <span>{formatWhen(active.created_at)}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {html && (
                        <div className="flex rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px]">
                          <button
                            onClick={() => setViewMode('html')}
                            className={`rounded-md px-2 py-1 transition ${
                              viewMode === 'html' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            精排
                          </button>
                          <button
                            onClick={() => setViewMode('md')}
                            className={`rounded-md px-2 py-1 transition ${
                              viewMode === 'md' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            Markdown
                          </button>
                        </div>
                      )}
                      <button
                        onClick={() => void openFolder()}
                        title="打开所在文件夹"
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                      {(active.formats?.length ? active.formats : [fmt]).map((f) => (
                        <button
                          key={f}
                          onClick={() => void triggerDownload(active, f)}
                          className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2 py-1 text-[10.5px] font-medium uppercase text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                        >
                          <Download className="h-3 w-3" /> {f}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => void deleteOutputRecord(active)}
                        disabled={deletingOutputID === active.id}
                        title="删除产出文件"
                        aria-label="删除产出文件"
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] transition hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
                      >
                        {deletingOutputID === active.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </header>

                  {sources.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] px-5 py-2 text-[10.5px] text-[var(--text-secondary)]">
                      <Link2 className="h-3 w-3" /> 溯源：
                      {sources.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => {
                            if (s.kind === 'memory') openMemoryNote(s.rel_path)
                          }}
                          className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] transition hover:text-[var(--accent)]"
                        >
                          {s.title}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="min-h-0 flex-1 overflow-hidden bg-[var(--bg-canvas)] p-4">
                    {loading ? (
                      <div className="flex h-full items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
                        <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" /> 正在加载内容...
                      </div>
                    ) : viewMode === 'html' && html ? (
                      <iframe
                        title={active.title}
                        srcDoc={html}
                        className="h-full w-full rounded-xl border border-[var(--border-hairline)] bg-white"
                      />
                    ) : ['xlsx', 'xls', 'csv', 'tsv'].includes(fmt) && markdown ? (
                      <SpreadsheetViewer content={markdown} ext={fmt} />
                    ) : isPlain ? (
                      <div className="mx-auto h-full max-w-[760px] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                        <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-[var(--text-primary)]">
                          {markdown || '（空文件）'}
                        </pre>
                      </div>
                    ) : (
                      <div className="mx-auto h-full max-w-[1040px] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                        <div className="markdown-body">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown || '（空文件）'}</ReactMarkdown>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-[var(--text-secondary)]">
                  <FileOutput className="h-7 w-7 opacity-40" />
                  <span className="text-[12.5px]">选择左侧产物即可预览或导出</span>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
