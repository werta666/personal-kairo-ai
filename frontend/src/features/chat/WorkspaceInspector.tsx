import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  Eye,
  FileCode2,
  FileOutput,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Terminal,
  Trash2,
  Upload,
  Workflow,
  X,
} from 'lucide-react'
import {
  api,
  type GitFileChange,
  type GitStatusResponse,
  type WsFilePreview,
  type WsTreeEntry,
} from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

export type InspectorTab = 'overview' | 'files' | 'git' | 'terminal'

interface TermEntry {
  id: number
  cwd: string
  command: string
  stdout: string
  stderr: string
  exit_code: number
  duration_ms?: number
}

export function WorkspaceInspector({ onClose }: { onClose: () => void }) {
  const {
    activeWorkspaceID,
    workspaces,
    events,
    skills,
    outputs,
    setActiveNav,
    openOutput,
    pushToast,
  } = useAppStore()

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceID)
  const wsKey = `${activeWorkspaceID}|${activeWs?.output_dir || ''}|${(activeWs?.read_dirs || []).join(',')}`

  const [tab, setTab] = useState<InspectorTab>('files')

  // Explorer & IDE editor state
  const [selectedRoot, setSelectedRoot] = useState('')
  const [treeCache, setTreeCache] = useState<Record<string, WsTreeEntry[]>>({})
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({})
  const [loadingTree, setLoadingTree] = useState(false)
  const [preview, setPreview] = useState<WsFilePreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)

  // Git state
  const [git, setGit] = useState<GitStatusResponse | null>(null)
  const [gitLoading, setGitLoading] = useState(false)
  const [gitBusy, setGitBusy] = useState<string | null>(null)
  const [gitError, setGitError] = useState<string | null>(null)
  const [commitMsg, setCommitMsg] = useState('')
  const [selectedDiff, setSelectedDiff] = useState<{ path: string; staged: boolean; diff: string } | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null)

  // Terminal state
  const [termCwd, setTermCwd] = useState('')
  const [termInput, setTermInput] = useState('')
  const [termBusy, setTermBusy] = useState(false)
  const [termLogs, setTermLogs] = useState<TermEntry[]>([])
  const [cmdHistory, setCmdHistory] = useState<string[]>([])
  const [histIdx, setHistIdx] = useState(-1)
  const termEndRef = useRef<HTMLDivElement>(null)

  const loadDir = useCallback(
    async (dirPath: string) => {
      setLoadingTree(true)
      try {
        const res = await api.wsTree(activeWorkspaceID, dirPath)
        setTreeCache((prev) => ({
          ...prev,
          [res.path]: res.entries || [],
          ...(dirPath ? { [dirPath]: res.entries || [] } : {}),
        }))
        if (!dirPath) {
          setSelectedRoot(res.path)
        }
      } catch (err: any) {
        pushToast({ title: '读取目录失败', body: err?.message || '', kind: 'warning' })
      } finally {
        setLoadingTree(false)
      }
    },
    [activeWorkspaceID, pushToast],
  )

  const refreshRootsAndTree = useCallback(
    async (forcePrimary = false) => {
      try {
        const r = await api.wsRoots(activeWorkspaceID)
        const base = r.primary || (r.roots && r.roots[0]) || ''
        setSelectedRoot((prev) => (!forcePrimary && prev ? prev : base))
        if (forcePrimary) {
          setTermCwd(base)
        } else {
          setTermCwd((prev) => prev || base)
        }
        const targetDir = forcePrimary ? base : selectedRoot || base
        if (targetDir) {
          await loadDir(targetDir)
        }
      } catch {
        // ignore
      }
    },
    [activeWorkspaceID, loadDir, selectedRoot],
  )

  const loadGit = useCallback(async () => {
    setGitLoading(true)
    try {
      const res = await api.gitStatus(activeWorkspaceID)
      setGit(res)
      setGitError(null)
    } catch (err: any) {
      setGitError(err?.message || 'Git 状态获取失败')
    } finally {
      setGitLoading(false)
    }
  }, [activeWorkspaceID])

  useEffect(() => {
    setTreeCache({})
    setExpandedDirs({})
    setPreview(null)
    setSelectedDiff(null)
    setConfirmDiscard(null)
    setTermCwd('')
    void refreshRootsAndTree(true)
    void loadGit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsKey])

  useEffect(() => {
    if (tab === 'git') {
      void loadGit()
    } else if (tab === 'files' && !selectedRoot) {
      void refreshRootsAndTree()
    } else if (tab === 'terminal' && !termCwd) {
      void api
        .wsRoots(activeWorkspaceID)
        .then((r) => setTermCwd(r.primary || ''))
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  useEffect(() => {
    termEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [termLogs, termBusy])

  const toggleDir = useCallback(
    async (dirPath: string) => {
      const next = !expandedDirs[dirPath]
      setExpandedDirs((prev) => ({ ...prev, [dirPath]: next }))
      if (next && !treeCache[dirPath]) {
        await loadDir(dirPath)
      }
    },
    [expandedDirs, loadDir, treeCache],
  )

  const openFilePreview = useCallback(
    async (entry: WsTreeEntry) => {
      setPreviewLoading(true)
      try {
        const res = await api.wsPreview(activeWorkspaceID, entry.path)
        setPreview(res)
      } catch (err: any) {
        pushToast({ title: '读取文件失败', body: err?.message || '', kind: 'warning' })
      } finally {
        setPreviewLoading(false)
      }
    },
    [activeWorkspaceID, pushToast],
  )

  const handleSaveFile = useCallback(
    async (filePath: string, nextContent: string): Promise<boolean> => {
      try {
        await api.wsSaveFile(activeWorkspaceID, filePath, nextContent)
        setPreview((prev) => (prev && prev.path === filePath ? { ...prev, content: nextContent } : prev))
        pushToast({ title: '已保存', body: filePath.split('/').pop() || '', kind: 'success' })
        void loadGit()
        return true
      } catch (err: any) {
        pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
        return false
      }
    },
    [activeWorkspaceID, loadGit, pushToast],
  )

  const closeEditor = useCallback(() => {
    setPreview(null)
  }, [])

  const syncOpenEditorAfterDiscard = async (discardedPath?: string, untracked?: boolean) => {
    if (!preview) return
    if (discardedPath) {
      const normPreview = preview.path.replace(/\\/g, '/')
      const matches = normPreview === discardedPath || normPreview.endsWith('/' + discardedPath)
      if (!matches) return
      if (untracked) {
        setPreview(null)
        return
      }
    }
    try {
      const fresh = await api.wsPreview(activeWorkspaceID, preview.path)
      setPreview(fresh)
    } catch {
      setPreview(null)
    }
  }

  const runGitAction = async (
    kind: 'commit' | 'commit_push' | 'pull' | 'push' | 'sync' | 'checkout' | 'stage' | 'unstage' | 'discard',
    opts?: { branch?: string; path?: string; all?: boolean; untracked?: boolean },
  ) => {
    if (gitBusy) return
    setGitError(null)
    setGitBusy(kind)
    const prevGit = git
    try {
      if (kind === 'commit' || kind === 'commit_push') {
        if (!commitMsg.trim()) return
        const stageAll = (git?.staged_changes?.length || 0) === 0
        await api.gitCommit(activeWorkspaceID, commitMsg.trim(), stageAll)
        setCommitMsg('')
        setSelectedDiff(null)
        if (kind === 'commit_push') {
          await api.gitPush(activeWorkspaceID)
        }
        await loadGit()
      } else if (kind === 'pull') {
        await api.gitPull(activeWorkspaceID)
        await loadGit()
      } else if (kind === 'push') {
        await api.gitPush(activeWorkspaceID)
        await loadGit()
      } else if (kind === 'sync') {
        if ((git?.behind || 0) > 0) {
          await api.gitPull(activeWorkspaceID)
        }
        await api.gitPush(activeWorkspaceID)
        await loadGit()
      } else if (kind === 'checkout' && opts?.branch) {
        await api.gitCheckout(activeWorkspaceID, opts.branch)
        await loadGit()
      } else if (kind === 'stage') {
        if (git) {
          if (opts?.all) {
            const moved = git.changes.map((c) => ({ ...c, status: c.status === '??' ? 'A' : c.status, staged: true }))
            setGit({ ...git, staged_changes: [...git.staged_changes, ...moved], changes: [] })
          } else if (opts?.path) {
            const target = git.changes.find((c) => c.path === opts.path)
            if (target) {
              setGit({
                ...git,
                changes: git.changes.filter((c) => c.path !== opts.path),
                staged_changes: [...git.staged_changes, { ...target, status: target.status === '??' ? 'A' : target.status, staged: true }],
              })
            }
          }
        }
        const res = await api.gitStage(activeWorkspaceID, opts?.path || '', Boolean(opts?.all))
        if (opts?.all) setSelectedDiff(null)
        if (res.staged_changes && res.changes) {
          setGit((cur) => (cur ? { ...cur, staged_changes: res.staged_changes!, changes: res.changes! } : cur))
        }
      } else if (kind === 'unstage') {
        if (git) {
          if (opts?.all) {
            const moved = git.staged_changes.map((c) => ({ ...c, staged: false }))
            setGit({ ...git, staged_changes: [], changes: [...git.changes, ...moved] })
          } else if (opts?.path) {
            const target = git.staged_changes.find((c) => c.path === opts.path)
            if (target) {
              setGit({
                ...git,
                staged_changes: git.staged_changes.filter((c) => c.path !== opts.path),
                changes: [...git.changes, { ...target, staged: false }],
              })
            }
          }
        }
        const res = await api.gitUnstage(activeWorkspaceID, opts?.path || '', Boolean(opts?.all))
        if (opts?.all) setSelectedDiff(null)
        if (res.staged_changes && res.changes) {
          setGit((cur) => (cur ? { ...cur, staged_changes: res.staged_changes!, changes: res.changes! } : cur))
        }
      } else if (kind === 'discard') {
        setConfirmDiscard(null)
        setSelectedDiff(null)
        if (git) {
          setGit({
            ...git,
            changes: opts?.all ? [] : git.changes.filter((c) => c.path !== opts?.path),
          })
        }
        const res = await api.gitDiscard(activeWorkspaceID, opts?.path || '', Boolean(opts?.all), Boolean(opts?.untracked))
        if (res.staged_changes && res.changes) {
          setGit((cur) => (cur ? { ...cur, staged_changes: res.staged_changes!, changes: res.changes! } : cur))
        }
        void syncOpenEditorAfterDiscard(opts?.all ? undefined : opts?.path, opts?.untracked)
        if ((opts?.all || opts?.untracked) && selectedRoot) {
          void loadDir(selectedRoot)
        }
      }
    } catch (err: any) {
      if (prevGit && (kind === 'stage' || kind === 'unstage' || kind === 'discard')) {
        setGit(prevGit)
      }
      setGitError(err?.message || 'Git 操作失败')
    } finally {
      setGitBusy(null)
    }
  }

  const runTerminalCmd = async () => {
    const cmd = termInput.trim()
    if (!cmd || termBusy) return
    setTermInput('')
    setCmdHistory((prev) => [cmd, ...prev.slice(0, 39)])
    setHistIdx(-1)
    if (cmd.toLowerCase() === 'cls' || cmd.toLowerCase() === 'clear') {
      setTermLogs([])
      return
    }
    setTermBusy(true)
    const usedCwd = termCwd || selectedRoot
    try {
      const res = await api.termExec(activeWorkspaceID, usedCwd, cmd)
      if (res.cwd) setTermCwd(res.cwd)
      setTermLogs((prev) => [
        ...prev,
        {
          id: Date.now(),
          cwd: usedCwd,
          command: cmd,
          stdout: res.stdout || '',
          stderr: res.stderr || '',
          exit_code: res.exit_code,
          duration_ms: res.duration_ms,
        },
      ])
    } catch (err: any) {
      setTermLogs((prev) => [
        ...prev,
        {
          id: Date.now(),
          cwd: usedCwd,
          command: cmd,
          stdout: '',
          stderr: err?.message || '执行失败',
          exit_code: 1,
        },
      ])
    } finally {
      setTermBusy(false)
    }
  }

  const renderTree = (dirPath: string, depth = 0) => {
    const entries = treeCache[dirPath] || []
    return entries.map((e) => {
      const isOpen = !!expandedDirs[e.path]
      return (
        <div key={e.path}>
          <button
            type="button"
            onClick={() => (e.is_dir ? void toggleDir(e.path) : void openFilePreview(e))}
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className={`flex w-full items-center gap-1.5 rounded-lg py-1 pr-2 text-left text-[12px] transition hover:bg-black/[0.04] dark:hover:bg-white/[0.06] ${
              preview?.path === e.path
                ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                : 'text-[var(--text-primary)]'
            }`}
          >
            {e.is_dir ? (
              <>
                {isOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                )}
                {isOpen ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500/85" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500/85" />
                )}
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" />
                <FileBadge ext={e.ext} />
              </>
            )}
            <span className="truncate">{e.name}</span>
          </button>
          {e.is_dir && isOpen && <div>{renderTree(e.path, depth + 1)}</div>}
        </div>
      )
    })
  }

  const ideOpen = tab === 'files' && (Boolean(preview) || previewLoading)
  const stagedChanges = git?.staged_changes || []
  const unstagedChanges = git?.changes || []
  const gitTotalCount = stagedChanges.length + unstagedChanges.length

  return (
    <aside
      className={`flex h-full shrink-0 flex-col overflow-hidden border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] ${
        ideOpen ? 'w-[min(64vw,860px)]' : 'w-[320px]'
      }`}
    >
      {/* Segmented header */}
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-2.5 py-2">
        <div className="flex items-center gap-0.5 rounded-xl bg-[var(--bg-canvas)] p-0.5 text-[11.5px]">
          {(
            [
              { id: 'overview', label: '速览' },
              { id: 'files', label: '文件' },
              { id: 'git', label: 'Git', badge: gitTotalCount },
              { id: 'terminal', label: '终端' },
            ] as { id: InspectorTab; label: string; badge?: number }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                tab === t.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>{t.label}</span>
              {t.badge !== undefined && t.badge > 0 && (
                <span className="rounded-full bg-[var(--accent)] px-1.5 py-0 text-[9.5px] font-semibold text-white tabular-nums">
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-0.5">
          {tab === 'files' && (
            <button
              type="button"
              onClick={() => selectedRoot && void loadDir(selectedRoot)}
              title="刷新目录"
              className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingTree ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="收起面板"
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Overview Tab */}
      {tab === 'overview' && (
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
              <span className="flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" /> 待办提醒</span>
              <button onClick={() => setActiveNav('calendar')} className="text-[var(--accent)]">全部</button>
            </div>
            {events.filter((e) => e.status === 'active').slice(0, 4).map((ev) => (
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
            {skills.slice(0, 4).map((sv) => (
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
            {outputs.slice(0, 4).map((o) => (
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
        </div>
      )}

      {/* Workspace Files Tab (Two-pane IDE layout when file opened) */}
      {tab === 'files' && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={`overflow-y-auto p-1.5 ${
              ideOpen ? 'w-[220px] shrink-0 border-r border-[var(--border-hairline)]' : 'flex-1'
            }`}
          >
            {selectedRoot && renderTree(selectedRoot)}
            {selectedRoot && (treeCache[selectedRoot] || []).length === 0 && !loadingTree && (
              <div className="py-8 text-center text-[11.5px] text-[var(--text-secondary)]">当前目录为空</div>
            )}
          </div>

          {ideOpen && (
            <CodeEditorPane
              preview={preview}
              loading={previewLoading}
              onSave={handleSaveFile}
              onClose={closeEditor}
            />
          )}
        </div>
      )}

      {/* Git Tab (IDE Source Control workflow) */}
      {tab === 'git' && (
        <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              {git?.is_repo ? (
                <select
                  value={git.branch}
                  disabled={!!gitBusy}
                  onChange={(e) => void runGitAction('checkout', { branch: e.target.value })}
                  className="apple-input max-w-[150px] truncate px-2 py-0.5 text-[11.5px] font-medium"
                >
                  {(git.branches || [git.branch]).map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[12px] text-[var(--text-secondary)]">非 Git 仓库</span>
              )}
              {git?.is_repo && (git.ahead > 0 || git.behind > 0) && (
                <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] tabular-nums text-[var(--text-secondary)]">
                  ↑{git.ahead} ↓{git.behind}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setGitError(null)
                void loadGit()
              }}
              title="刷新 Git 状态"
              className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${gitLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {gitError && (
            <div className="flex items-start justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-400">
              <span className="min-w-0 break-all">{gitError}</span>
              <button type="button" onClick={() => setGitError(null)} className="shrink-0 p-0.5 hover:text-red-300">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {!git?.is_repo ? (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-[11.5px] text-[var(--text-secondary)]">
              当前工作区根目录（<code className="text-[11px]">{git?.repo_root || selectedRoot}</code>）未初始化 Git 仓库。可切换到「终端」执行 <code className="text-[11px]">git init</code>，或在左下角选择包含 Git 仓库的工作区。
            </div>
          ) : (
            <>
              {/* Commit box */}
              <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5">
                <textarea
                  rows={2}
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault()
                      void runGitAction('commit')
                    }
                  }}
                  placeholder={`提交变更内容 (Ctrl+Enter 在 "${git.branch}" 提交)...`}
                  className="w-full resize-none bg-transparent text-[12px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
                />
                <div className="flex items-center gap-1.5">
                  {gitTotalCount === 0 && ((git.ahead || 0) > 0 || (git.behind || 0) > 0) ? (
                    <button
                      type="button"
                      disabled={!!gitBusy}
                      onClick={() =>
                        void runGitAction(
                          git.ahead > 0 && git.behind === 0
                            ? 'push'
                            : git.behind > 0 && git.ahead === 0
                              ? 'pull'
                              : 'sync',
                        )
                      }
                      className="apple-btn-primary flex flex-1 items-center justify-center gap-1 py-1 text-[11.5px] disabled:opacity-40"
                    >
                      {gitBusy === 'push' || gitBusy === 'pull' || gitBusy === 'sync' ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : git.ahead > 0 && git.behind === 0 ? (
                        <Upload className="h-3 w-3" />
                      ) : (
                        <Download className="h-3 w-3" />
                      )}
                      {git.ahead > 0 && git.behind === 0
                        ? `推送到远端 (↑${git.ahead})`
                        : git.behind > 0 && git.ahead === 0
                          ? `拉取远端 (↓${git.behind})`
                          : `同步更改 (↑${git.ahead} ↓${git.behind})`}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={!!gitBusy || !commitMsg.trim() || gitTotalCount === 0}
                        onClick={() => void runGitAction('commit')}
                        className="apple-btn-primary flex flex-1 items-center justify-center gap-1 py-1 text-[11.5px] disabled:opacity-40"
                      >
                        {gitBusy === 'commit' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                        {stagedChanges.length > 0 ? `提交已暂存 (${stagedChanges.length})` : '暂存并提交'}
                      </button>
                      {commitMsg.trim() && gitTotalCount > 0 && (
                        <button
                          type="button"
                          disabled={!!gitBusy}
                          onClick={() => void runGitAction('commit_push')}
                          title="本地提交并直接推送到远端"
                          className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11.5px] text-[var(--accent)] hover:border-[var(--accent)]/60 disabled:opacity-40"
                        >
                          {gitBusy === 'commit_push' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                          并推送
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    disabled={!!gitBusy}
                    onClick={() => void runGitAction('pull')}
                    title="拉取远端更新 (git pull)"
                    className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11.5px] text-[var(--text-primary)] hover:border-[var(--accent)]/50 disabled:opacity-40"
                  >
                    {gitBusy === 'pull' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                    拉取
                  </button>
                  <button
                    type="button"
                    disabled={!!gitBusy}
                    onClick={() => void runGitAction('push')}
                    title="推送到远端 (git push)"
                    className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11.5px] text-[var(--text-primary)] hover:border-[var(--accent)]/50 disabled:opacity-40"
                  >
                    {gitBusy === 'push' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                    推送
                  </button>
                </div>
              </div>

              {/* Staged Changes */}
              {stagedChanges.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    <span>暂存的更改 ({stagedChanges.length})</span>
                    <button
                      type="button"
                      disabled={!!gitBusy}
                      onClick={() => void runGitAction('unstage', { all: true })}
                      title="全部取消暂存"
                      className="rounded p-0.5 hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="max-h-36 space-y-0.5 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-1">
                    {stagedChanges.map((c) => (
                      <GitChangeRow
                        key={`staged:${c.path}`}
                        change={c}
                        selected={selectedDiff?.path === c.path && selectedDiff.staged}
                        busy={!!gitBusy}
                        onSelect={async () => {
                          try {
                            const d = await api.gitDiff(activeWorkspaceID, c.path, true)
                            setSelectedDiff({ path: d.path, staged: true, diff: d.diff })
                          } catch {
                            // ignore
                          }
                        }}
                        onUnstage={() => void runGitAction('unstage', { path: c.path })}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Working Tree Changes */}
              <div className="space-y-1">
                <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  <span>更改 ({unstagedChanges.length})</span>
                  <div className="flex items-center gap-1">
                    {unstagedChanges.length > 0 && (
                      <>
                        {confirmDiscard === '__ALL__' ? (
                          <div className="flex items-center gap-1 text-[10.5px]">
                            <button
                              type="button"
                              onClick={() => void runGitAction('discard', { all: true })}
                              className="rounded bg-red-500 px-1.5 py-0.5 font-medium text-white hover:bg-red-600"
                            >
                              确认放弃全部?
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDiscard(null)}
                              className="rounded px-1 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={!!gitBusy}
                              onClick={() => setConfirmDiscard('__ALL__')}
                              title="放弃全部更改"
                              className="rounded p-0.5 hover:bg-red-500/10 hover:text-red-400"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={!!gitBusy}
                              onClick={() => void runGitAction('stage', { all: true })}
                              title="暂存所有更改"
                              className="rounded p-0.5 hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </>
                    )}
                    {selectedDiff && (
                      <button onClick={() => setSelectedDiff(null)} className="ml-1 text-[10.5px] text-[var(--accent)]">
                        关闭差异
                      </button>
                    )}
                  </div>
                </div>

                {unstagedChanges.length === 0 ? (
                  <div className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-2 text-[11.5px] text-[var(--text-secondary)]">
                    {stagedChanges.length > 0 ? '工作区已全部暂存' : '工作区干净，暂无未提交更改'}
                  </div>
                ) : (
                  <div className="max-h-44 space-y-0.5 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-1">
                    {unstagedChanges.map((c) => (
                      <GitChangeRow
                        key={`work:${c.path}`}
                        change={c}
                        selected={selectedDiff?.path === c.path && !selectedDiff.staged}
                        busy={!!gitBusy}
                        confirmingDiscard={confirmDiscard === c.path}
                        onSelect={async () => {
                          try {
                            const d = await api.gitDiff(activeWorkspaceID, c.path, false)
                            setSelectedDiff({ path: d.path, staged: false, diff: d.diff })
                          } catch {
                            // ignore
                          }
                        }}
                        onStage={() => void runGitAction('stage', { path: c.path })}
                        onRequestDiscard={() => setConfirmDiscard(c.path)}
                        onCancelDiscard={() => setConfirmDiscard(null)}
                        onConfirmDiscard={() =>
                          void runGitAction('discard', { path: c.path, untracked: c.status === '??' })
                        }
                      />
                    ))}
                  </div>
                )}

                {selectedDiff && <DiffViewer diff={selectedDiff.diff} />}
              </div>

              {/* Commit graph / history */}
              <div className="space-y-1">
                <div className="px-0.5 text-[11px] font-medium text-[var(--text-secondary)]">提交图形与历史</div>
                <div className="space-y-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2">
                  {git.commits.map((cm, idx) => (
                    <div key={cm.hash} className="relative flex gap-2.5 pb-2.5 last:pb-0">
                      <div className="flex flex-col items-center">
                        <span
                          className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full border-2 ${
                            idx === 0
                              ? 'border-[var(--accent)] bg-[var(--accent)]'
                              : 'border-sky-500/80 bg-[var(--bg-surface)]'
                          }`}
                        />
                        {idx < git.commits.length - 1 && <span className="w-[1.5px] flex-1 bg-sky-500/35" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="truncate text-[11.5px] font-medium text-[var(--text-primary)]">{cm.subject}</span>
                        </div>
                        {cm.refs && cm.refs.length > 0 && (
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {cm.refs.map((rf) => (
                              <span
                                key={rf}
                                className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--accent)]"
                              >
                                {rf}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-0.5 flex items-center gap-2 text-[10px] text-[var(--text-secondary)] tabular-nums">
                          <span className="inline-flex items-center gap-0.5 font-mono">
                            <GitCommitHorizontal className="h-2.5 w-2.5" />
                            {cm.short_hash}
                          </span>
                          <span className="truncate">{cm.author}</span>
                          <span className="ml-auto shrink-0">{cm.rel_time}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Built-in Terminal Tab */}
      {tab === 'terminal' && (
        <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
              <Terminal className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <span className="truncate font-mono">{termCwd || selectedRoot || 'workspace'}</span>
            </span>
            <button
              type="button"
              onClick={() => setTermLogs([])}
              title="清空输出"
              className="rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto p-3 font-mono text-[11px]">
            {termLogs.length === 0 && (
              <div className="text-[var(--text-secondary)]">
                内置 CMD 终端已就绪。输入命令后按 Enter 执行（支持 <span className="text-[var(--text-primary)]">cd</span>、<span className="text-[var(--text-primary)]">dir</span>、<span className="text-[var(--text-primary)]">git</span>、<span className="text-[var(--text-primary)]">go</span> 等）。
              </div>
            )}
            {termLogs.map((entry) => (
              <div key={entry.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="truncate text-[var(--accent)]">&gt; {entry.command}</span>
                  <span className={`shrink-0 tabular-nums ${entry.exit_code === 0 ? 'text-emerald-500' : 'text-red-400'}`}>
                    {entry.exit_code === 0 ? '0' : `err:${entry.exit_code}`}
                    {entry.duration_ms !== undefined ? ` · ${entry.duration_ms}ms` : ''}
                  </span>
                </div>
                {entry.stdout && (
                  <pre className="whitespace-pre-wrap break-all leading-relaxed text-[var(--text-primary)]">{entry.stdout}</pre>
                )}
                {entry.stderr && (
                  <pre className="whitespace-pre-wrap break-all leading-relaxed text-red-400">{entry.stderr}</pre>
                )}
              </div>
            ))}
            {termBusy && (
              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                执行中...
              </div>
            )}
            <div ref={termEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void runTerminalCmd()
            }}
            className="flex items-center gap-1.5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2"
          >
            <span className="font-mono text-[12px] font-bold text-[var(--accent)]">&gt;</span>
            <input
              value={termInput}
              onChange={(e) => setTermInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                  e.preventDefault()
                  const next = Math.min(cmdHistory.length - 1, histIdx + 1)
                  setHistIdx(next)
                  setTermInput(cmdHistory[next])
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  if (histIdx <= 0) {
                    setHistIdx(-1)
                    setTermInput('')
                  } else {
                    const next = histIdx - 1
                    setHistIdx(next)
                    setTermInput(cmdHistory[next])
                  }
                }
              }}
              placeholder="输入 CMD 命令..."
              className="w-full bg-transparent font-mono text-[12px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
            />
          </form>
        </div>
      )}
    </aside>
  )
}

// Isolated memoized IDE code editor so keystrokes do not re-render the tree or chat list.
const CodeEditorPane = memo(function CodeEditorPane({
  preview,
  loading,
  onSave,
  onClose,
}: {
  preview: WsFilePreview | null
  loading: boolean
  onSave: (path: string, content: string) => Promise<boolean>
  onClose: () => void
}) {
  const [draft, setDraft] = useState('')
  const [saved, setSaved] = useState('')
  const [saving, setSaving] = useState(false)
  const [mdPreview, setMdPreview] = useState(false)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const gutterRef = useRef<HTMLPreElement>(null)

  useEffect(() => {
    const txt = preview?.content || ''
    setDraft(txt)
    setSaved(txt)
    setMdPreview(false)
  }, [preview?.path, preview?.content])

  const isDirty = Boolean(preview?.editable) && draft !== saved

  const gutterText = useMemo(() => {
    let lines = 1
    for (let i = 0; i < draft.length; i++) {
      if (draft.charCodeAt(i) === 10) lines++
    }
    const nums = new Array<string>(lines)
    for (let i = 0; i < lines; i++) {
      nums[i] = String(i + 1)
    }
    return nums.join('\n')
  }, [draft])

  const triggerSave = async () => {
    if (!preview?.editable || saving || draft === saved) return
    setSaving(true)
    const ok = await onSave(preview.path, draft)
    if (ok) setSaved(draft)
    setSaving(false)
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px]">
        <div className="flex min-w-0 items-center gap-1.5" title={preview?.path || ''}>
          {preview && <FileBadge ext={preview.ext} />}
          <span className="truncate font-medium text-[var(--text-primary)]">
            {loading ? '正在加载...' : preview?.name}
          </span>
          {isDirty && <span title="有未保存更改" className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />}
        </div>

        {preview && (
          <div className="flex shrink-0 items-center gap-1.5">
            {preview.editable && preview.ext === 'md' && (
              <button
                type="button"
                onClick={() => setMdPreview((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {mdPreview ? <Code2 className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                {mdPreview ? '编辑' : '预览'}
              </button>
            )}

            {preview.editable ? (
              <button
                type="button"
                disabled={!isDirty || saving}
                onClick={() => void triggerSave()}
                title="保存 (Ctrl+S)"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                  isDirty
                    ? 'bg-[var(--accent)] text-white hover:opacity-90'
                    : 'border border-[var(--border-hairline)] text-[var(--text-secondary)] opacity-55'
                }`}
              >
                {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                保存
              </button>
            ) : (
              <span className="rounded bg-black/[0.06] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] dark:bg-white/10">
                只读
              </span>
            )}

            <button
              type="button"
              onClick={onClose}
              title="关闭编辑器"
              className="rounded p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          加载文件内容...
        </div>
      ) : preview?.is_binary ? (
        <div className="flex flex-1 items-center justify-center p-4 text-[12px] text-[var(--text-secondary)]">
          二进制文件（{preview.size} 字节），暂不支持文本编辑或预览。
        </div>
      ) : !preview?.editable || (preview.ext === 'md' && mdPreview) ? (
        <div className="flex-1 overflow-auto p-4 text-[12.5px]">
          <div className="markdown-body text-[12.5px]">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview?.content || '(空文件)'}</ReactMarkdown>
          </div>
          {preview?.truncated && (
            <div className="mt-3 text-[11px] text-amber-500">文件较大已截断，当前仅展示前段内容（只读）。</div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <pre
            ref={gutterRef}
            className="m-0 w-11 shrink-0 select-none overflow-hidden border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]/50 py-2.5 pr-2 text-right font-mono text-[11px] leading-6 text-[var(--text-secondary)]/65 tabular-nums"
          >
            {gutterText}
          </pre>
          <textarea
            ref={editorRef}
            value={draft}
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onScroll={(e) => {
              if (gutterRef.current) {
                gutterRef.current.scrollTop = e.currentTarget.scrollTop
              }
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault()
                void triggerSave()
                return
              }
              if (e.key === 'Tab') {
                e.preventDefault()
                const el = e.currentTarget
                const start = el.selectionStart
                const end = el.selectionEnd
                const next = draft.slice(0, start) + '  ' + draft.slice(end)
                setDraft(next)
                requestAnimationFrame(() => {
                  if (editorRef.current) {
                    editorRef.current.selectionStart = start + 2
                    editorRef.current.selectionEnd = start + 2
                  }
                })
              }
            }}
            className="min-w-0 flex-1 resize-none overflow-auto whitespace-pre bg-transparent px-3 py-2.5 font-mono text-[12px] leading-6 text-[var(--text-primary)] outline-none"
          />
        </div>
      )}
    </div>
  )
})

function GitChangeRow({
  change,
  selected,
  busy,
  confirmingDiscard,
  onSelect,
  onStage,
  onUnstage,
  onRequestDiscard,
  onCancelDiscard,
  onConfirmDiscard,
}: {
  change: GitFileChange
  selected: boolean
  busy: boolean
  confirmingDiscard?: boolean
  onSelect: () => void
  onStage?: () => void
  onUnstage?: () => void
  onRequestDiscard?: () => void
  onCancelDiscard?: () => void
  onConfirmDiscard?: () => void
}) {
  return (
    <div
      className={`group flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11.5px] transition hover:bg-black/[0.04] dark:hover:bg-white/[0.06] ${
        selected ? 'bg-[var(--accent-soft)]' : ''
      }`}
    >
      <button type="button" onClick={onSelect} className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-[var(--text-primary)]">
        {change.path}
      </button>

      {confirmingDiscard ? (
        <div className="flex shrink-0 items-center gap-1 text-[10px]">
          <button
            type="button"
            disabled={busy}
            onClick={onConfirmDiscard}
            className="rounded bg-red-500 px-1.5 py-0.5 font-medium text-white hover:bg-red-600"
          >
            确定?
          </button>
          <button
            type="button"
            onClick={onCancelDiscard}
            className="rounded px-1 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            取消
          </button>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-1">
          <div className="hidden items-center gap-0.5 group-hover:flex">
            {onRequestDiscard && (
              <button
                type="button"
                disabled={busy}
                onClick={onRequestDiscard}
                title={change.status === '??' ? '删除未跟踪文件' : '放弃更改'}
                className="rounded p-0.5 text-[var(--text-secondary)] hover:bg-red-500/15 hover:text-red-400"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
            {onStage && (
              <button
                type="button"
                disabled={busy}
                onClick={onStage}
                title="暂存更改"
                className="rounded p-0.5 text-[var(--text-secondary)] hover:bg-black/[0.08] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.1]"
              >
                <Plus className="h-3 w-3" />
              </button>
            )}
            {onUnstage && (
              <button
                type="button"
                disabled={busy}
                onClick={onUnstage}
                title="取消暂存"
                className="rounded p-0.5 text-[var(--text-secondary)] hover:bg-black/[0.08] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.1]"
              >
                <Minus className="h-3 w-3" />
              </button>
            )}
          </div>
          <span
            className={`w-4 text-right font-mono text-[10.5px] font-semibold ${
              change.status.includes('?') || change.status.includes('A')
                ? 'text-emerald-500'
                : change.status.includes('D')
                  ? 'text-red-400'
                  : 'text-amber-500'
            }`}
          >
            {change.status}
          </span>
        </div>
      )}
    </div>
  )
}

function DiffViewer({ diff }: { diff: string }) {
  const lines = (diff || '(无文本差异)').split('\n')
  return (
    <pre className="max-h-52 overflow-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2 font-mono text-[10.5px] leading-relaxed">
      {lines.map((ln, idx) => {
        const cls =
          ln.startsWith('+') && !ln.startsWith('+++')
            ? 'bg-emerald-500/12 text-emerald-400'
            : ln.startsWith('-') && !ln.startsWith('---')
              ? 'bg-red-500/12 text-red-400'
              : ln.startsWith('@@')
                ? 'text-sky-400'
                : ln.startsWith('diff ') || ln.startsWith('--- ') || ln.startsWith('+++ ')
                  ? 'text-[var(--text-secondary)]'
                  : 'text-[var(--text-primary)]'
        return (
          <div key={idx} className={`whitespace-pre px-1 ${cls}`}>
            {ln || ' '}
          </div>
        )
      })}
    </pre>
  )
}

function FileBadge({ ext }: { ext: string }) {
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv' || ext === 'tsv') {
    return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
  }
  if (['ts', 'tsx', 'js', 'jsx', 'go', 'py', 'json', 'sh', 'bat', 'yaml', 'yml'].includes(ext)) {
    return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-sky-400" />
  }
  return <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
}
