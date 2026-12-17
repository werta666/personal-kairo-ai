import { X, Bell, CheckCircle2, Sparkles, Clock, Download } from 'lucide-react'
import { api } from '../lib/api'
import { useAppStore } from '../store/useAppStore'

export function ToastBanner() {
  const { toasts, dismissToast, openOutput, setActiveNav, setActiveSessionID, refreshCalendar, refreshHarness } = useAppStore()

  if (toasts.length === 0) return null

  return (
    <div className="fixed right-5 top-5 z-50 flex w-84 flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="apple-card flex flex-col gap-2 p-3.5 shadow-[var(--shadow-float)]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              {t.kind === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />}
              {t.kind === 'warning' && <Bell className="h-4 w-4 shrink-0 text-amber-500" />}
              {(!t.kind || t.kind === 'info') && <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent)]" />}
              <span className="text-[13px] font-semibold">{t.title}</span>
            </div>
            <button onClick={() => dismissToast(t.id)} className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {t.body && <p className="m-0 text-[12px] text-[var(--text-secondary)]">{t.body}</p>}

          {t.outputId && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => {
                  openOutput(t.outputId!)
                  dismissToast(t.id)
                }}
                className="apple-btn-primary px-2.5 py-1 text-[11px]"
              >
                点击跳转查看
              </button>
              <button
                onClick={async () => {
                  const fmt = t.outputFormat || t.outputFormats?.[0] || 'md'
                  const url = await api.getOutputDownloadUrl(t.outputId!, fmt)
                  window.open(url, '_blank')
                }}
                className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1 text-[11px]"
              >
                <Download className="h-3 w-3" /> 下载报表
              </button>
            </div>
          )}
          {t.sessionId && (
            <button
              onClick={() => {
                setActiveSessionID(t.sessionId!)
                dismissToast(t.id)
              }}
              className="apple-btn-primary self-start px-2.5 py-1 text-[11px]"
            >
              进入思考会话
            </button>
          )}
          {t.navTarget && !t.outputId && (
            <button
              onClick={() => {
                setActiveNav(t.navTarget!)
                dismissToast(t.id)
              }}
              className="apple-btn-primary self-start px-2.5 py-1 text-[11px]"
            >
              前往查看
            </button>
          )}
          {t.pluginId && (
            <button
              onClick={() => {
                setActiveNav('harness-studio')
                void refreshHarness()
                dismissToast(t.id)
              }}
              className="apple-btn-primary self-start px-2.5 py-1 text-[11px]"
            >
              前往审批模块
            </button>
          )}
          {t.eventId && !t.outputId && (
            <div className="flex gap-1.5">
              <button
                onClick={async () => {
                  await api.completeCalendar(t.eventId!)
                  await refreshCalendar()
                  dismissToast(t.id)
                }}
                className="apple-btn-primary px-2.5 py-1 text-[11px]"
              >
                标记完成
              </button>
              <button
                onClick={async () => {
                  await api.snoozeCalendar(t.eventId!, 15)
                  await refreshCalendar()
                  dismissToast(t.id)
                }}
                className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1 text-[11px]"
              >
                <Clock className="h-3 w-3" /> 15 分钟后提醒
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
