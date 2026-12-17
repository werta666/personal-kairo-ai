import React, { useEffect, useMemo, useState } from 'react'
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
} from 'lucide-react'
import { getWailsBridge } from '../lib/api'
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
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-[12px] font-bold text-white">
            K
          </div>
          <span className="text-[16px] font-semibold tracking-tight lowercase">kairo</span>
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
                onClick={() => setSpotlightOpen(true)}
                title="快速搜索 (Ctrl+K)"
                className="rounded p-1 hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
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
            {groupNames.map((gName) => {
              const groupSessions = chatSessions.filter((c) => (c.group_name || '默认分组') === gName)
              const isCollapsed = collapsedGroups[gName]
              return (
                <div key={gName}>
                  <div className="group flex items-center justify-between rounded-md px-1.5 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04]">
                    <button
                      onClick={() => setCollapsedGroups({ ...collapsedGroups, [gName]: !isCollapsed })}
                      className="flex flex-1 items-center gap-1.5 text-left"
                    >
                      {isCollapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      <Folder className="h-3.5 w-3.5 opacity-80" />
                      <span className="truncate font-medium text-[var(--text-primary)]/90">{gName}</span>
                      <span className="tabular-nums text-[10px] opacity-60">{groupSessions.length}</span>
                    </button>
                    <button
                      onClick={() => void newChatSession(gName)}
                      title={`在「${gName}」新建会话`}
                      className="hidden rounded p-0.5 hover:text-[var(--accent)] group-hover:block"
                    >
                      <PlusCircle className="h-3.5 w-3.5" />
                    </button>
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
            })}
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
    </aside>
  )
}
