import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowUp,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { api, type WsFilePreview, type WsTreeEntry } from '../../lib/api'
import { SpreadsheetViewer } from '../../components/SpreadsheetViewer'
import { useAppStore } from '../../store/useAppStore'

const QUICK_DIRS = [
  { label: '全部文件', path: '' },
  { label: '报表产出', path: 'outputs' },
  { label: '资料库', path: 'library' },
  { label: '知识库', path: 'memory' },
  { label: '技能文件', path: 'skills' },
  { label: '收件箱', path: 'inbox' },
]

const PROTECTED_TOP_DIRS = new Set(['outputs', 'library', 'memory', 'skills', 'inbox', 'harness'])
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'])
const CODE_EXTS = new Set(['py', 'sh', 'ts', 'tsx', 'js', 'jsx', 'go', 'json', 'yaml', 'yml', 'css', 'sql'])
const SHEET_EXTS = new Set(['xlsx', 'xls', 'csv', 'tsv'])

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function EntryIcon({ entry }: { entry: WsTreeEntry }) {
  if (entry.is_dir) return <Folder className="h-4 w-4 shrink-0 text-amber-500" />
  const ext = (entry.ext || '').toLowerCase()
  if (SHEET_EXTS.has(ext)) return <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-500" />
  if (IMAGE_EXTS.has(ext)) return <ImageIcon className="h-4 w-4 shrink-0 text-violet-400" />
  if (CODE_EXTS.has(ext)) return <FileCode2 className="h-4 w-4 shrink-0 text-sky-400" />
  return <FileText className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
}

export function FilesView() {
  const {
    workspaces,
    selectedFilePath,
    pushToast,
    refreshVault,
    refreshOutputs,
    refreshSkills,
  } = useAppStore()

  const [wsID, setWsID] = useState('default')
  const [rootPath, setRootPath] = useState('')
  const [curPath, setCurPath] = useState('')
  const [entries, setEntries] = useState<WsTreeEntry[]>([])
  const [loadingTree, setLoadingTree] = useState(false)
  const [search, setSearch] = useState('')

  const [selectedEntry, setSelectedEntry] = useState<WsTreeEntry | null>(null)
  const [preview, setPreview] = useState<WsFilePreview | null>(null)
  const [editContent, setEditContent] = useState('')
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview')
  const [saving, setSaving] = useState(false)
  const [inlineImgUrl, setInlineImgUrl] = useState('')

  const [mkdirOpen, setMkdirOpen] = useState(false)
  const [newDirName, setNewDirName] = useState('')
  const [uploading, setUploading] = useState(false)
  const [sidebarHidden, setSidebarHidden] = useState(false)

  const fileUploadRef = useRef<HTMLInputElement>(null)
  const dirUploadRef = useRef<HTMLInputElement>(null)

  const relFromRoot = useMemo(() => {
    if (!rootPath || !curPath) return ''
    const r = rootPath.replace(/\/+$/, '')
    const c = curPath.replace(/\/+$/, '')
    if (c === r) return ''
    if (c.startsWith(`${r}/`)) return c.slice(r.length + 1)
    return ''
  }, [rootPath, curPath])

  const breadcrumbs = useMemo(() => {
    if (!relFromRoot) return []
    const parts = relFromRoot.split('/').filter(Boolean)
    return parts.map((name, idx) => ({
      name,
      relPath: parts.slice(0, idx + 1).join('/'),
    }))
  }, [relFromRoot])

  const loadTree = useCallback(
    async (targetPath: string, targetWsID = wsID) => {
      setLoadingTree(true)
      try {
        const res = await api.wsTree(targetWsID, targetPath)
        setRootPath(res.root)
        setCurPath(res.path)
        setEntries(Array.isArray(res.entries) ? res.entries : [])
      } catch (err: any) {
        pushToast({ title: '读取目录失败', body: err?.message || '', kind: 'warning' })
      } finally {
        setLoadingTree(false)
      }
    },
    [wsID, pushToast],
  )

  const openPreview = useCallback(
    async (entry: WsTreeEntry, targetWsID = wsID) => {
      setSelectedEntry(entry)
      setLoadingPreview(true)
      setInlineImgUrl('')
      try {
        const res = await api.wsPreview(targetWsID, entry.path)
        setPreview(res)
        setEditContent(res.content || '')
        const ext = (res.ext || '').toLowerCase()
        if (IMAGE_EXTS.has(ext)) {
          const url = await api.wsDownloadUrl(targetWsID, res.path, true)
          setInlineImgUrl(url)
        }
        if (
          ext === 'md' ||
          ext === 'html' ||
          ext === 'htm' ||
          ext === 'xlsx' ||
          ext === 'xls' ||
          ext === 'csv' ||
          ext === 'tsv' ||
          ext === 'docx' ||
          ext === 'pptx'
        ) {
          setViewMode('preview')
        } else {
          setViewMode('source')
        }
      } catch (err: any) {
        setPreview(null)
        pushToast({ title: '读取文件失败', body: err?.message || '', kind: 'warning' })
      } finally {
        setLoadingPreview(false)
      }
    },
    [wsID, pushToast],
  )

  // Deep-link handler when navigated from "打开文件夹" or elsewhere with a target file/folder path
  useEffect(() => {
    if (selectedFilePath !== null) {
      const target = selectedFilePath.trim().replace(/^\/+/, '')
      useAppStore.setState({ selectedFilePath: null })
      const targetWs = 'default'
      setWsID(targetWs)

      if (!target) {
        setSelectedEntry(null)
        setPreview(null)
        void loadTree('', targetWs)
        return
      }

      void (async () => {
        // First check if target itself is a directory
        try {
          const dirRes = await api.wsTree(targetWs, target)
          setRootPath(dirRes.root)
          setCurPath(dirRes.path)
          setEntries(Array.isArray(dirRes.entries) ? dirRes.entries : [])
          setSelectedEntry(null)
          setPreview(null)
          return
        } catch {
          // Not a directory; open parent directory and select the file
        }
        const parts = target.split('/').filter(Boolean)
        const fileName = parts[parts.length - 1] || ''
        const parentRel = parts.slice(0, -1).join('/')
        try {
          const dirRes = await api.wsTree(targetWs, parentRel)
          setRootPath(dirRes.root)
          setCurPath(dirRes.path)
          const list = Array.isArray(dirRes.entries) ? dirRes.entries : []
          setEntries(list)
          const matched = list.find((e) => !e.is_dir && (e.name === fileName || e.rel_path === target))
          if (matched) {
            void openPreview(matched, targetWs)
          } else {
            setSelectedEntry(null)
            setPreview(null)
          }
        } catch (err: any) {
          pushToast({ title: '定位文件失败', body: err?.message || target, kind: 'warning' })
          void loadTree('', targetWs)
        }
      })()
      return
    }

    void loadTree('', wsID)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFilePath])

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return entries
    return entries.filter((e) => e.name.toLowerCase().includes(q))
  }, [entries, search])

  const goUp = () => {
    if (!relFromRoot) return
    const parts = relFromRoot.split('/').filter(Boolean)
    parts.pop()
    setSelectedEntry(null)
    setPreview(null)
    void loadTree(parts.join('/'))
  }

  const handleDownload = async (filePath: string) => {
    const url = await api.wsDownloadUrl(wsID, filePath, false)
    window.open(url, '_blank')
  }

  const handleUpload = async (fileList: FileList | null, preserveRel: boolean) => {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    try {
      const files = Array.from(fileList)
      const paths = files.map((f) => {
        if (!preserveRel) return f.name
        return (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name
      })
      const res = await api.wsUploadFiles(wsID, relFromRoot, files, paths)
      await loadTree(relFromRoot)
      void Promise.all([refreshVault(), refreshOutputs(), refreshSkills()])
      pushToast({ title: '上传完成', body: `已保存 ${res.count} 个文件`, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '上传失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setUploading(false)
    }
  }

  const handleMkdir = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newDirName.trim()
    if (!clean) return
    try {
      await api.wsMkdir(wsID, relFromRoot, clean)
      setNewDirName('')
      setMkdirOpen(false)
      await loadTree(relFromRoot)
      pushToast({ title: '已新建文件夹', body: clean, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '新建失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleSave = async () => {
    if (!preview || !preview.editable) return
    setSaving(true)
    try {
      await api.wsSaveFile(wsID, preview.path, editContent)
      setPreview({ ...preview, content: editContent })
      await loadTree(relFromRoot)
      pushToast({ title: '文件已保存', body: preview.name, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (entry: WsTreeEntry) => {
    try {
      await api.wsDeleteFile(wsID, entry.path)
      if (selectedEntry?.path === entry.path) {
        setSelectedEntry(null)
        setPreview(null)
      }
      await loadTree(relFromRoot)
      void Promise.all([refreshVault(), refreshOutputs(), refreshSkills()])
      pushToast({ title: '已删除', body: entry.name, kind: 'info' })
    } catch (err: any) {
      pushToast({ title: '删除失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const isProtectedEntry = (entry: WsTreeEntry) =>
    wsID === 'default' && entry.is_dir && PROTECTED_TOP_DIRS.has(entry.rel_path.toLowerCase())

  const dirty = Boolean(preview?.editable && editContent !== preview.content)
  const ext = (preview?.ext || '').toLowerCase()
  const isImage = IMAGE_EXTS.has(ext)
  const isHtml = ext === 'html' || ext === 'htm'
  const isSpreadsheet = SHEET_EXTS.has(ext)
  const isMarkdownCapable = ext === 'md' || ext === 'docx' || ext === 'pptx'

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <FolderOpen className="h-4 w-4" />
          </div>
          <div>
            <h1 className="m-0 text-[16px] font-semibold tracking-tight">文件管理</h1>
            <p className="m-0 text-[11px] text-[var(--text-secondary)]">
              统一浏览、预览、下载与管理工作区内的所有资料、技能脚本与产出报表
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {workspaces.length > 1 && (
            <select
              value={wsID}
              onChange={(e) => {
                const next = e.target.value
                setWsID(next)
                setSelectedEntry(null)
                setPreview(null)
                void loadTree('', next)
              }}
              className="apple-input px-2.5 py-1.5 text-[12px]"
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}

          <input
            ref={fileUploadRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleUpload(e.target.files, false)
              e.target.value = ''
            }}
          />
          <input
            ref={dirUploadRef}
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as any)}
            className="hidden"
            onChange={(e) => {
              void handleUpload(e.target.files, true)
              e.target.value = ''
            }}
          />

          <button
            type="button"
            onClick={() => setMkdirOpen((v) => !v)}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            <FolderPlus className="h-3.5 w-3.5" /> 新建文件夹
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileUploadRef.current?.click()}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            <Upload className="h-3.5 w-3.5" /> {uploading ? '上传中...' : '上传文件'}
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => dirUploadRef.current?.click()}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            <FolderOpen className="h-3.5 w-3.5" /> 上传文件夹
          </button>
          <button
            type="button"
            onClick={() => void loadTree(relFromRoot)}
            title="刷新目录"
            className="apple-btn-secondary p-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingTree ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Quick directory tabs & inline mkdir bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-chrome)] px-6 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {wsID === 'default' &&
            QUICK_DIRS.map((q) => {
              const active =
                q.path === ''
                  ? relFromRoot === ''
                  : relFromRoot === q.path || relFromRoot.startsWith(`${q.path}/`)
              return (
                <button
                  key={q.path || 'root'}
                  type="button"
                  onClick={() => {
                    setSelectedEntry(null)
                    setPreview(null)
                    void loadTree(q.path)
                  }}
                  className={`rounded-lg px-2.5 py-1 text-[12px] transition ${
                    active
                      ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-black/[0.04] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  {q.label}
                </button>
              )
            })}
        </div>

        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="过滤当前目录..."
            className="apple-input w-full py-1 pl-8 pr-2.5 text-[12px]"
          />
        </div>
      </div>

      {mkdirOpen && (
        <form
          onSubmit={handleMkdir}
          className="flex items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-2.5"
        >
          <FolderPlus className="h-4 w-4 text-[var(--accent)]" />
          <input
            autoFocus
            value={newDirName}
            onChange={(e) => setNewDirName(e.target.value)}
            placeholder={`在 ${relFromRoot || '根目录'} 下新建文件夹名称...`}
            className="apple-input flex-1 px-3 py-1 text-[12.5px]"
          />
          <button type="submit" className="apple-btn-primary px-3 py-1 text-[12px]">
            创建
          </button>
          <button
            type="button"
            onClick={() => setMkdirOpen(false)}
            className="apple-btn-secondary px-3 py-1 text-[12px]"
          >
            取消
          </button>
        </form>
      )}

      {/* Main 2-pane browser */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left pane: breadcrumbs & file list */}
        {!sidebarHidden && (
        <div className="flex w-[320px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex items-center gap-1.5 border-b border-[var(--border-hairline)] px-3 py-2 text-[11.5px]">
            <button
              type="button"
              disabled={!relFromRoot}
              onClick={goUp}
              title="返回上级目录"
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-30"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedEntry(null)
                  setPreview(null)
                  void loadTree('')
                }}
                className="rounded px-1.5 py-0.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                workspace
              </button>
              {breadcrumbs.map((b) => (
                <span key={b.relPath} className="flex items-center gap-1">
                  <span className="text-[var(--text-secondary)]/60">/</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEntry(null)
                      setPreview(null)
                      void loadTree(b.relPath)
                    }}
                    className="max-w-[120px] truncate rounded px-1.5 py-0.5 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    {b.name}
                  </button>
                </span>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {loadingTree ? (
              <div className="flex h-36 items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" /> 正在加载...
              </div>
            ) : filteredEntries.length === 0 ? (
              <div className="flex h-40 flex-col items-center justify-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                <FolderOpen className="h-6 w-6 opacity-35" />
                <span>{search ? '无匹配文件' : '当前目录为空'}</span>
              </div>
            ) : (
              <div className="space-y-0.5">
                {filteredEntries.map((entry) => {
                  const selected = selectedEntry?.path === entry.path
                  return (
                    <div
                      key={entry.path}
                      className={`group flex items-center justify-between rounded-xl px-2.5 py-2 transition ${
                        selected
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.is_dir) {
                            setSelectedEntry(null)
                            setPreview(null)
                            void loadTree(entry.path)
                          } else {
                            void openPreview(entry)
                          }
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <EntryIcon entry={entry} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12.5px] font-medium">{entry.name}</div>
                          <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-[var(--text-secondary)] tabular-nums">
                            <span>{entry.is_dir ? '文件夹' : formatSize(entry.size)}</span>
                            {entry.mod_time && <span>{entry.mod_time}</span>}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
                        {!entry.is_dir && (
                          <button
                            type="button"
                            onClick={() => void handleDownload(entry.path)}
                            title="下载到本地"
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {!isProtectedEntry(entry) && (
                          <button
                            type="button"
                            onClick={() => void handleDelete(entry)}
                            title="删除"
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
        )}

        {/* Right pane: file preview / editor */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
          {loadingPreview ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" /> 正在加载文件内容...
            </div>
          ) : !preview ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center text-[var(--text-secondary)]">
              <FolderOpen className="h-9 w-9 opacity-30" />
              <div className="text-[13.5px] font-medium text-[var(--text-primary)]">选择左侧文件即可在线预览、编辑或下载</div>
              <div className="max-w-md text-[11.5px]">
                支持 Markdown、Word (.docx)、Excel (.xlsx / .xls)、CSV、PPTX、HTML、图片及 Python 脚本等所有工作区文件
              </div>
            </div>
          ) : (
            <>
              {/* Preview toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSidebarHidden((v) => !v)}
                    title={sidebarHidden ? '展开目录面板' : '收起目录以全宽查看'}
                    className="rounded-lg border border-[var(--border-hairline)] p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  >
                    {sidebarHidden ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13.5px] font-semibold">{preview.name}</span>
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                        {preview.ext || 'file'}
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {formatSize(preview.size)}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--text-secondary)]">
                      {preview.path}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(isHtml || ((isMarkdownCapable || isSpreadsheet) && preview.editable)) && (
                    <button
                      type="button"
                      onClick={() => setViewMode((m) => (m === 'preview' ? 'source' : 'preview'))}
                      className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[11.5px]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {viewMode === 'preview' ? '查看/编辑源码' : '渲染预览'}
                    </button>
                  )}
                  {preview.editable && (
                    <button
                      type="button"
                      disabled={!dirty || saving}
                      onClick={() => void handleSave()}
                      className="apple-btn-primary flex items-center gap-1 px-3 py-1.5 text-[11.5px] disabled:opacity-40"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {saving ? '保存中...' : dirty ? '保存修改' : '已保存'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDownload(preview.path)}
                    className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[11.5px]"
                  >
                    <Download className="h-3.5 w-3.5" /> 下载文件
                  </button>
                </div>
              </div>

              {/* Preview body */}
              <div className={`min-h-0 flex-1 overflow-auto ${isSpreadsheet && viewMode === 'preview' ? 'p-3' : 'p-5'}`}>
                {isImage && inlineImgUrl ? (
                  <div className="flex h-full items-center justify-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                    <img src={inlineImgUrl} alt={preview.name} className="max-h-full max-w-full rounded-lg object-contain" />
                  </div>
                ) : isHtml && viewMode === 'preview' ? (
                  <iframe
                    title={preview.name}
                    srcDoc={editContent}
                    className="h-full w-full rounded-2xl border border-[var(--border-hairline)] bg-white"
                  />
                ) : isSpreadsheet && (viewMode === 'preview' || !preview.editable) ? (
                  <SpreadsheetViewer content={editContent} ext={ext} truncated={preview.truncated} />
                ) : preview.is_binary && !preview.content ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center">
                    <FileText className="h-9 w-9 text-[var(--text-secondary)] opacity-50" />
                    <div className="text-[13px] font-medium">该二进制文件暂不支持在线预览</div>
                    <div className="text-[11.5px] text-[var(--text-secondary)]">
                      可直接点击下方按钮下载到本地使用对应软件打开
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDownload(preview.path)}
                      className="apple-btn-primary flex items-center gap-1.5 px-4 py-2 text-[12.5px]"
                    >
                      <Download className="h-4 w-4" /> 下载到本地 ({formatSize(preview.size)})
                    </button>
                  </div>
                ) : isMarkdownCapable && (viewMode === 'preview' || !preview.editable) ? (
                  <div className="apple-card markdown-body mx-auto w-full max-w-[1040px] overflow-x-auto p-6">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{editContent || '（空文件）'}</ReactMarkdown>
                  </div>
                ) : preview.editable ? (
                  <textarea
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    spellCheck={false}
                    className="apple-input h-full w-full resize-none p-4 font-mono text-[12px] leading-relaxed"
                  />
                ) : (
                  <pre className="whitespace-pre-wrap break-words rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 font-mono text-[12px] leading-relaxed">
                    {editContent || '（空文件）'}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
