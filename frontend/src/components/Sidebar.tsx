import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  PlusCircle,
  CalendarDays,
  BookOpen,
  Workflow,
  FileOutput,
  Puzzle,
  Sparkles,
  FileCheck2,
  Receipt,
  Layers,
  Search,
  Settings,
  Sun,
  Moon,
  Trash2,
  FolderOpen,
  Folder,
  ChevronRight,
  ChevronDown,
  Pin,
  Pencil,
  FolderInput,
  FolderPlus,
  MoreHorizontal,
  Mail,
  GitFork,
  Copy,
  X,
} from 'lucide-react'
import { api, getWailsBridge, type SessionSearchHit } from '../lib/api'
import { useAppStore, type NavTarget } from '../store/useAppStore'

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Sparkles,
  FileCheck2,
  Receipt,
  Layers,
  Puzzle,
}

export function Sidebar() {
  const {
    activeNav,
    setActiveNav,
    sidebarCollapsed,
    plugins,
    skills,
    events,
    outputs,
    chatSessions,
    activeSessionID,
    unreadSessionIDs,
    setActiveSessionID,
    newChatSession,
    forkChatSession,
    markSessionUnread,
    updateSessionMeta,
    deleteChatSession,
    customGroups,
    addCustomGroup,
    deleteChatGroup,
    setSpotlightOpen,
    setSettingsOpen,
    setWorkspaceModalOpen,
    workspaces,
    activeWorkspaceID,
    theme,
    setTheme,
    pushToast,
  } = useAppStore()

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [renamingID, setRenamingID] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [menuState, setMenuState] = useState<{ id: string; x: number; y: number; showMove?: boolean } | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchHits, setSearchHits] = useState<SessionSearchHit[]>([])
  const [searching, setSearching] = useState(false)
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<{ name: string; count: number } | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searchOpen) {
      const id = setTimeout(() => searchInputRef.current?.focus(), 60)
      return () => clearTimeout(id)
    }
  }, [searchOpen])

  useEffect(() => {
    const q = searchQuery.trim()
    if (!q) {
      setSearchHits([])
      setSearching(false)
      return
    }
    setSearching(true)
    const t = setTimeout(() => {
      api
        .searchChatSessions(q)
        .then((hits) => setSearchHits(Array.isArray(hits) ? hits : []))
        .catch(() => setSearchHits([]))
        .finally(() => setSearching(false))
    }, 180)
    return () => clearTimeout(t)
  }, [searchQuery])

  const groupNames = useMemo(() => {
    const set = new Set<string>(customGroups)
    for (const cs of chatSessions) {
      set.add(cs.group_name || '默认分组')
    }
    return Array.from(set)
  }, [customGroups, chatSessions])

  useEffect(() => {
    if (!menuState) return
    const close = () => setMenuState(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menuState])

  if (sidebarCollapsed) return null

  const activeEventsCount = events.filter((e) => e.status === 'active').length
  const readySkillsCount = skills.filter((s) => s.is_ready).length
  const stagingPluginsCount = plugins.filter((p) => p.status === 'staging').length
  const dynamicPlugins = plugins.filter((p) => p.status === 'active' && p.sidebar_entry)
  const activeWs = workspaces.find((w) => w.id === activeWorkspaceID)

  const navItems: { id: NavTarget; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { id: 'calendar', label: '今日日历', icon: CalendarDays, badge: activeEventsCount || undefined },
    { id: 'vault', label: '资料与记忆', icon: BookOpen },
    { id: 'skills', label: '技能编排', icon: Workflow, badge: readySkillsCount || undefined },
    { id: 'outputs', label: '报表产出', icon: FileOutput, badge: outputs.length || undefined },
    { id: 'harness-studio', label: '模块扩展', icon: Sparkles, badge: stagingPluginsCount || undefined },
  ]

  const nextTheme = theme === 'dark' ? 'light' : 'dark'

  const menuSession = menuState ? chatSessions.find((c) => c.id === menuState.id) : null

  return (
    <aside className="flex h-full w-[236px] shrink-0 flex-col justify-between bg-[var(--bg-sidebar)] px-3 pb-3 pt-1 select-none">
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Brand row */}
        <div className="mb-3 flex items-center gap-2 px-1.5">
          <span className="rounded border border-[var(--border-hairline)] px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-[var(--text-secondary)]">
            HARNESS
          </span>
        </div>

        {/* New Session CTA */}
        <button
          onClick={() => void newChatSession('默认分组')}
          className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 text-[13px] font-medium text-[var(--text-primary)] shadow-2xs transition hover:border-[var(--accent)]/40 hover:bg-[var(--bg-subtle)]"
        >
          <PlusCircle className="h-4 w-4 text-[var(--text-secondary)]" />
          新会话
        </button>

        {/* Core & Dynamic Harness Modules */}
        <div className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = activeNav === item.id
            return (
              <button
                key={item.id}
                onClick={() => setActiveNav(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                  active
                    ? 'bg-black/[0.06] font-medium text-[var(--text-primary)] dark:bg-white/[0.09]'
                    : 'text-[var(--text-secondary)] hover:bg-black/[0.04] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.05]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 opacity-85" />
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`tabular-nums rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                      item.id === 'harness-studio' && stagingPluginsCount > 0
                        ? 'bg-amber-500 font-semibold text-white'
                        : 'bg-black/[0.06] text-[var(--text-secondary)] dark:bg-white/10'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}

          {dynamicPlugins.map((p) => {
            const Icon = ICON_MAP[p.icon] || Puzzle
            const target: NavTarget = `plugin:${p.id}`
            const active = activeNav === target
            return (
              <button
                key={p.id}
                onClick={() => setActiveNav(target)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                  active
                    ? 'bg-black/[0.06] font-medium text-[var(--text-primary)] dark:bg-white/[0.09]'
                    : 'text-[var(--text-secondary)] hover:bg-black/[0.04] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.05]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0 opacity-85" />
                <span className="truncate">{p.name}</span>
              </button>
            )
          })}
        </div>

        {/* Grouped Sessions Section */}
        <div className="mt-4 flex min-h-0 flex-1 flex-col border-t border-[var(--border-hairline)] pt-3">
          <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-medium text-[var(--text-secondary)]">
            <span>会话分组</span>
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => {
                  if (searchOpen) {
                    setSearchOpen(false)
                    setSearchQuery('')
                  } else {
                    setSearchOpen(true)
                  }
                }}
                title="搜索会话与消息内容"
                className={`rounded p-1 transition hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08] ${
                  searchOpen ? 'bg-black/[0.06] text-[var(--accent)] dark:bg-white/[0.09]' : ''
                }`}
              >
                <Search className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setCreatingGroup(!creatingGroup)}
                title="新建会话分组"
                className="rounded p-1 hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Smooth Figure-4 Session Search Drawer */}
          <div
            className={`origin-top overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              searchOpen ? 'mb-2 max-h-12 opacity-100 scale-y-100' : 'pointer-events-none mb-0 max-h-0 opacity-0 scale-y-95'
            }`}
          >
            <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 shadow-2xs focus-within:border-[var(--accent)]/60">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchOpen(false)
                    setSearchQuery('')
                  }
                }}
                placeholder="搜索会话名或对话词汇..."
                className="w-full bg-transparent text-[12px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]/70"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  title="清空搜索"
                  className="rounded p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {creatingGroup && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (newGroupName.trim()) {
                  addCustomGroup(newGroupName.trim())
                  setNewGroupName('')
                  setCreatingGroup(false)
                }
              }}
              className="mb-2 flex gap-1 px-1"
            >
              <input
                autoFocus
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="输入分组名..."
                className="apple-input w-full px-2 py-1 text-[11.5px]"
              />
            </form>
          )}

          <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
            {searchOpen && searchQuery.trim() ? (
              <div className="space-y-1">
                {searching && (
                  <div className="px-2 py-3 text-center text-[11.5px] text-[var(--text-secondary)]">检索会话与消息中...</div>
                )}
                {!searching && searchHits.length === 0 && (
                  <div className="px-2 py-4 text-center text-[11.5px] text-[var(--text-secondary)]">未找到匹配会话或消息内容</div>
                )}
                {!searching &&
                  searchHits
                    .filter((hit) => hit && hit.session_id)
                    .map((hit) => {
                      const selected = activeNav === 'chat' && activeSessionID === hit.session_id
                      const kind = hit.match_kind || (hit.snippet ? 'message' : 'title')
                      return (
                        <button
                          key={hit.session_id}
                          type="button"
                          onClick={() => setActiveSessionID(hit.session_id)}
                          className={`block w-full rounded-xl px-2.5 py-2 text-left transition ${
                            selected
                              ? 'bg-black/[0.06] text-[var(--text-primary)] dark:bg-white/[0.09]'
                              : 'text-[var(--text-secondary)] hover:bg-black/[0.04] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">{hit.title || '未命名会话'}</span>
                            <span className="shrink-0 rounded bg-black/[0.06] px-1 py-0.5 text-[9.5px] text-[var(--text-secondary)] dark:bg-white/10">
                              {kind === 'message' ? '对话内容' : '会话名'}
                            </span>
                          </div>
                          {hit.group_name && (
                            <div className="mt-0.5 truncate text-[10px] text-[var(--text-secondary)]/75">{hit.group_name}</div>
                          )}
                          {hit.snippet && (
                            <div className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                              {hit.snippet}
                            </div>
                          )}
                        </button>
                      )
                    })}
              </div>
            ) : (
              groupNames.map((gName) => {
                const groupSessions = chatSessions.filter((c) => (c.group_name || '默认分组') === gName)
                const isCollapsed = collapsedGroups[gName]
                return (
                  <div key={gName}>
                    <div className="group flex items-center justify-between rounded-md px-1.5 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04]">
                      <button
                        onClick={() => setCollapsedGroups({ ...collapsedGroups, [gName]: !isCollapsed })}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {isCollapsed ? <ChevronRight className="h-3 w-3 shrink-0" /> : <ChevronDown className="h-3 w-3 shrink-0" />}
                        <Folder className="h-3.5 w-3.5 shrink-0 opacity-80" />
                        <span className="truncate font-medium text-[var(--text-primary)]/90">{gName}</span>
                        <span className="tabular-nums text-[10px] opacity-60">{groupSessions.length}</span>
                      </button>
                      <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                        <button
                          onClick={() => void newChatSession(gName)}
                          title={`在「${gName}」新建会话`}
                          className="rounded p-0.5 hover:text-[var(--accent)]"
                        >
                          <PlusCircle className="h-3.5 w-3.5" />
                        </button>
                        {gName !== '默认分组' && (
                          <button
                            onClick={() => {
                              if (groupSessions.length === 0) {
                                void deleteChatGroup(gName)
                              } else {
                                setConfirmDeleteGroup({ name: gName, count: groupSessions.length })
                              }
                            }}
                            title={`删除分组「${gName}」`}
                            className="rounded p-0.5 hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                  {!isCollapsed && (
                    <div className="mt-0.5 space-y-0.5 pl-4">
                      {groupSessions.map((cs) => {
                        const selected = activeNav === 'chat' && activeSessionID === cs.id
                        const isUnread = unreadSessionIDs.includes(cs.id)
                        return (
                          <div key={cs.id}>
                            {renamingID === cs.id ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault()
                                  if (renameText.trim()) {
                                    void updateSessionMeta(cs.id, { title: renameText.trim() })
                                  }
                                  setRenamingID(null)
                                }}
                                className="px-1 py-0.5"
                              >
                                <input
                                  autoFocus
                                  value={renameText}
                                  onBlur={() => setRenamingID(null)}
                                  onChange={(e) => setRenameText(e.target.value)}
                                  className="apple-input w-full px-2 py-1 text-[12px]"
                                />
                              </form>
                            ) : (
                              <div
                                onClick={() => setActiveSessionID(cs.id)}
                                onContextMenu={(e) => {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  setMenuState({ id: cs.id, x: Math.min(e.clientX, 180), y: Math.min(e.clientY, window.innerHeight - 280) })
                                }}
                                className={`group flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-[12.5px] transition ${
                                  selected
                                    ? 'bg-black/[0.06] font-medium text-[var(--text-primary)] dark:bg-white/[0.09]'
                                    : 'text-[var(--text-secondary)] hover:bg-black/[0.04] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.05]'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  {isUnread && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />}
                                  {cs.pinned && <Pin className="h-2.5 w-2.5 shrink-0 text-[var(--accent)]" />}
                                  <span className="truncate">{cs.title}</span>
                                </span>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    const rect = e.currentTarget.getBoundingClientRect()
                                    setMenuState({
                                      id: cs.id,
                                      x: Math.min(rect.right + 4, 210),
                                      y: Math.min(rect.top, window.innerHeight - 280),
                                    })
                                  }}
                                  className="hidden rounded p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] group-hover:block"
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                  </div>
                )
              })
            )}
          </div>
        </div>
      </div>

      {/* Bottom workspace & settings */}
      <div className="mt-2 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5">
        <button
          onClick={() => setWorkspaceModalOpen(true)}
          title="配置工作区读取与产出目录"
          className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.07]"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{activeWs?.name || '默认工作区'}</span>
        </button>

        <div className="flex items-center gap-0.5">
          <button
            onClick={() => {
              const bridge = getWailsBridge()
              if (bridge?.OpenWorkspace) void bridge.OpenWorkspace()
            }}
            title="在资源管理器打开"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.07]"
          >
            <Folder className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setTheme(nextTheme)}
            title="切换浅色/深色"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.07]"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            title="设置"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.07]"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Figure-5 Session Context Menu */}
      {menuState && menuSession && (
        <div
          style={{ left: menuState.x, top: menuState.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 p-1.5 text-[12.5px] shadow-[var(--shadow-float)] backdrop-blur-md"
        >
          <button
            onClick={() => {
              void updateSessionMeta(menuSession.id, { pinned: !menuSession.pinned })
              setMenuState(null)
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--bg-subtle)]"
          >
            <Pin className="h-3.5 w-3.5 opacity-75" />
            <span>{menuSession.pinned ? '取消置顶' : '置顶会话'}</span>
          </button>

          <button
            onClick={() => {
              setRenamingID(menuSession.id)
              setRenameText(menuSession.title)
              setMenuState(null)
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--bg-subtle)]"
          >
            <Pencil className="h-3.5 w-3.5 opacity-75" />
            <span>重命名</span>
          </button>

          <button
            onClick={() => {
              markSessionUnread(menuSession.id, !unreadSessionIDs.includes(menuSession.id))
              setMenuState(null)
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--bg-subtle)]"
          >
            <Mail className="h-3.5 w-3.5 opacity-75" />
            <span>{unreadSessionIDs.includes(menuSession.id) ? '标为已读' : '标为未读'}</span>
          </button>

          <button
            onClick={() => {
              void forkChatSession(menuSession.id)
              setMenuState(null)
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--bg-subtle)]"
          >
            <GitFork className="h-3.5 w-3.5 opacity-75" />
            <span>分叉会话</span>
          </button>

          <button
            onClick={() => setMenuState({ ...menuState, showMove: !menuState.showMove })}
            className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left hover:bg-[var(--bg-subtle)]"
          >
            <span className="flex items-center gap-2.5">
              <FolderInput className="h-3.5 w-3.5 opacity-75" />
              <span>移动分组</span>
            </span>
            <ChevronRight className="h-3.5 w-3.5 opacity-55" />
          </button>

          {menuState.showMove && (
            <div className="my-1 ml-4 space-y-0.5 rounded-xl bg-[var(--bg-canvas)] p-1">
              {groupNames.map((g) => (
                <button
                  key={g}
                  onClick={() => {
                    void updateSessionMeta(menuSession.id, { group_name: g })
                    setMenuState(null)
                  }}
                  className="block w-full rounded-lg px-2.5 py-1 text-left text-[12px] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                >
                  {g}
                </button>
              ))}
            </div>
          )}

          <div className="my-1 border-t border-[var(--border-hairline)]" />

          <button
            onClick={() => {
              void navigator.clipboard?.writeText(menuSession.id)
              pushToast({ title: '已复制 Session ID', body: menuSession.id, kind: 'success' })
              setMenuState(null)
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--bg-subtle)]"
          >
            <Copy className="h-3.5 w-3.5 opacity-75" />
            <span>复制 Session ID</span>
          </button>

          <div className="my-1 border-t border-[var(--border-hairline)]" />

          <button
            onClick={() => {
              void deleteChatSession(menuSession.id)
              setMenuState(null)
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-red-400 hover:bg-red-500/12"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>删除会话</span>
          </button>
        </div>
      )}

      {/* Group Delete Confirmation Modal */}
      {confirmDeleteGroup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          onClick={() => setConfirmDeleteGroup(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-float)]"
          >
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              删除分组「{confirmDeleteGroup.name}」
            </h3>
            <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              检测到该分组下有 <span className="font-semibold text-[var(--text-primary)]">{confirmDeleteGroup.count}</span> 条会话记录。是否彻底删除该分组及其内部全部会话与聊天记录？（此操作不可恢复）
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteGroup(null)}
                className="rounded-xl border border-[var(--border-hairline)] px-3.5 py-1.5 text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const g = confirmDeleteGroup.name
                  setConfirmDeleteGroup(null)
                  void deleteChatGroup(g)
                }}
                className="rounded-xl bg-red-500 px-3.5 py-1.5 text-[12.5px] font-medium text-white shadow-xs transition hover:bg-red-600"
              >
                彻底删除
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}
