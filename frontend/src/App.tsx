import { Component, Suspense, lazy, useEffect, type ErrorInfo, type ReactNode } from 'react'
import { TitleBar } from './components/TitleBar'
import { Sidebar } from './components/Sidebar'
import { CommandPalette } from './components/CommandPalette'
import { DropZonePill } from './components/DropZonePill'
import { ToastBanner } from './components/ToastBanner'
import { WorkspacePickerModal } from './components/WorkspacePickerModal'
import { InteractionModal } from './components/InteractionModal'
import { ChatHomeView } from './features/chat/ChatHomeView'
import { useAppStore } from './store/useAppStore'

const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
)
const CalendarView = lazy(() =>
  import('./features/calendar/CalendarView').then((m) => ({ default: m.CalendarView })),
)
const SchedulesView = lazy(() =>
  import('./features/schedules/SchedulesView').then((m) => ({ default: m.SchedulesView })),
)
const CollectionsView = lazy(() =>
  import('./features/collections/CollectionsView').then((m) => ({ default: m.CollectionsView })),
)
const VaultView = lazy(() =>
  import('./features/vault/VaultView').then((m) => ({ default: m.VaultView })),
)
const StudyView = lazy(() =>
  import('./features/study/StudyView').then((m) => ({ default: m.StudyView })),
)
const FilesView = lazy(() =>
  import('./features/files/FilesView').then((m) => ({ default: m.FilesView })),
)
const SkillsView = lazy(() =>
  import('./features/skills/SkillsView').then((m) => ({ default: m.SkillsView })),
)
const OutputsView = lazy(() =>
  import('./features/outputs/OutputsView').then((m) => ({ default: m.OutputsView })),
)
const HarnessStudioView = lazy(() =>
  import('./features/harness/HarnessStudioView').then((m) => ({ default: m.HarnessStudioView })),
)
const SchemaRenderer = lazy(() =>
  import('./features/harness/SchemaRenderer').then((m) => ({ default: m.SchemaRenderer })),
)

const ModuleFallback = (
  <div className="flex h-full items-center justify-center text-[12px] text-[var(--text-secondary)]">
    加载模块中...
  </div>
)

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Kairo UI ErrorBoundary caught:', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] p-6 text-center text-[var(--text-primary)]">
          <div className="text-[16px] font-semibold">界面渲染遇到异常</div>
          <div className="max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-[12px] text-[var(--text-secondary)]">
            {this.state.error.message || '未知渲染错误'}
          </div>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="apple-btn-primary px-4 py-1.5 text-[12.5px]"
          >
            恢复界面
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

export function App() {
  const { activeNav, sidebarCollapsed, plugins, backendReady, backendError, settingsOpen, bootstrap, connectSSE } =
    useAppStore()

  useEffect(() => {
    let closeSSE: (() => void) | undefined
    let cancelled = false
    void bootstrap().then(() => {
      if (cancelled) return
      void connectSSE().then((fn) => {
        if (cancelled) fn()
        else closeSSE = fn
      })
    })
    return () => {
      cancelled = true
      closeSSE?.()
    }
  }, [bootstrap, connectSSE])

  const activePlugin =
    activeNav.startsWith('plugin:')
      ? plugins.find((p) => p.id === activeNav.slice('plugin:'.length))
      : undefined

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-chrome)] text-[var(--text-primary)]">
      <TitleBar />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <main className={`${sidebarCollapsed ? 'mx-2' : 'mr-2'} mb-2 min-w-0 flex-1 ${activeNav === 'chat' || activeNav === 'files' || activeNav === 'outputs' || activeNav === 'study' ? 'overflow-hidden' : 'overflow-y-auto'} rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)]`}>
          {!backendReady && backendError ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="text-[16px] font-semibold">内置数据引擎启动失败</div>
              <div className="max-w-md text-[12.5px] text-[var(--text-secondary)]">{backendError}</div>
              <button onClick={() => void bootstrap()} className="apple-btn-primary px-4 py-2 text-[13px]">
                重试启动
              </button>
            </div>
          ) : (
            <Suspense fallback={ModuleFallback}>
              {activeNav === 'chat' && <ChatHomeView />}
              {activeNav === 'calendar' && <CalendarView />}
              {activeNav === 'schedules' && <SchedulesView />}
              {activeNav === 'collections' && <CollectionsView />}
              {activeNav === 'vault' && <VaultView />}
              {activeNav === 'study' && <StudyView />}
              {activeNav === 'files' && <FilesView />}
              {activeNav === 'skills' && <SkillsView />}
              {activeNav === 'outputs' && <OutputsView />}
              {activeNav === 'harness-studio' && <HarnessStudioView />}
              {activePlugin && <SchemaRenderer plugin={activePlugin} />}
            </Suspense>
          )}
        </main>
      </div>

      <DropZonePill />
      <ToastBanner />
      <CommandPalette />
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal />
        </Suspense>
      )}
      <WorkspacePickerModal />
      <InteractionModal />
    </div>
  )
}

export default function RootApp() {
  return (
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  )
}
