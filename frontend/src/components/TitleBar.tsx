import type React from 'react'
import { PanelLeft, PlusCircle, Minus, Square, X } from 'lucide-react'
import { getWailsBridge } from '../lib/api'
import { useAppStore } from '../store/useAppStore'

const dragStyle = { '--wails-draggable': 'drag' } as React.CSSProperties
const noDragStyle = { '--wails-draggable': 'no-drag' } as React.CSSProperties

export function TitleBar() {
  const {
    sidebarCollapsed,
    setSidebarCollapsed,
    newChatSession,
    setSpotlightOpen,
    setSettingsOpen,
  } = useAppStore()
  const bridge = getWailsBridge()

  const openWorkspace = () => {
    if (bridge?.OpenWorkspace) {
      void bridge.OpenWorkspace()
    } else {
      setSettingsOpen(true)
    }
  }

  return (
    <header
      style={dragStyle}
      onDoubleClick={() => void bridge?.WindowToggleMaximise?.()}
      className="flex h-[38px] shrink-0 items-center justify-between bg-[var(--bg-chrome)] px-3 select-none"
    >
      {/* Left compact controls (no white frame, no app name text) */}
      <div style={noDragStyle} className="flex items-center gap-1">
        <button
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          title={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        {sidebarCollapsed && (
          <button
            onClick={() => void newChatSession()}
            title="新建对话"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
          >
            <PlusCircle className="h-4 w-4" />
          </button>
        )}

        <button
          onClick={openWorkspace}
          className="rounded-md px-2 py-1 text-[12px] text-[var(--text-secondary)] transition hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
        >
          工作区
        </button>
        <button
          onClick={() => setSpotlightOpen(true)}
          className="rounded-md px-2 py-1 text-[12px] text-[var(--text-secondary)] transition hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
        >
          搜索
        </button>
      </div>

      {/* Right seamless window controls */}
      <div style={noDragStyle} className="flex items-center gap-0.5">
        <button
          onClick={() => void bridge?.WindowMinimise?.()}
          title="最小化"
          className="flex h-7 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] transition hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => void bridge?.WindowToggleMaximise?.()}
          title="最大化 / 还原"
          className="flex h-7 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] transition hover:bg-black/[0.06] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.08]"
        >
          <Square className="h-3 w-3" />
        </button>
        <button
          onClick={() => void bridge?.WindowClose?.()}
          title="关闭"
          className="flex h-7 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] transition hover:bg-red-500/90 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  )
}
