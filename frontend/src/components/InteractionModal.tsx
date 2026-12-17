import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MessageSquare, Minimize2, Send, Sparkles, X } from 'lucide-react'
import { api } from '../lib/api'
import { useAppStore } from '../store/useAppStore'

export function InteractionModal() {
  const {
    activeNav,
    activeSessionID,
    pendingInteractions,
    minimizedInteraction,
    setMinimizedInteraction,
    setActiveSessionID,
    refreshInteractions,
    refreshReportGroups,
    pushToast,
  } = useAppStore()

  const item = pendingInteractions[0]
  const [selectedOption, setSelectedOption] = useState('')
  const [customText, setCustomText] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setSelectedOption('')
    setCustomText('')
  }, [item?.id])

  if (!item) return null

  // If the user is already inside that exact chat session, the inline interaction card handles it.
  const viewingSameSession = activeNav === 'chat' && activeSessionID === item.session_id
  if (viewingSameSession) return null

  if (minimizedInteraction) {
    return (
      <button
        type="button"
        onClick={() => setMinimizedInteraction(false)}
        className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500 px-4 py-2 text-[12.5px] font-medium text-white shadow-[var(--shadow-float)] transition hover:opacity-95"
      >
        <Sparkles className="h-4 w-4 animate-pulse" />
        AI 提问待确认 ({pendingInteractions.length}) · 点击处理
      </button>
    )
  }

  const finalAnswer =
    selectedOption && customText.trim()
      ? `${selectedOption}\n补充说明：${customText.trim()}`
      : customText.trim() || selectedOption

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!finalAnswer) {
      pushToast({ title: '请选择一个选项或输入内容', body: '', kind: 'warning' })
      return
    }
    setSubmitting(true)
    try {
      await api.replyInteraction(item.id, finalAnswer)
      await Promise.all([refreshInteractions(), refreshReportGroups()])
      pushToast({ title: '已提交给 AI，正在继续生成报表', body: item.group_name, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '提交失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancel = async () => {
    setSubmitting(true)
    try {
      await api.cancelInteraction(item.id)
      await Promise.all([refreshInteractions(), refreshReportGroups()])
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]">
      <form
        onSubmit={handleSubmit}
        className="apple-card flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden shadow-[var(--shadow-float)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-chrome)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <div className="text-[13.5px] font-semibold">{item.title}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">报表产出交互 · {item.group_name}</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveSessionID(item.session_id)}
              className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1 text-[11.5px] text-[var(--accent)]"
            >
              <MessageSquare className="h-3.5 w-3.5" /> 查看思考会话
            </button>
            <button
              type="button"
              onClick={() => setMinimizedInteraction(true)}
              title="最小化"
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <Minimize2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-3 text-[13.5px]">
            <div className="markdown-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.question}</ReactMarkdown>
            </div>
          </div>

          {(item.options?.length || 0) > 0 && (
            <div className="space-y-2">
              <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">快速选择方案</div>
              <div className="space-y-2">
                {item.options.map((opt) => {
                  const active = selectedOption === opt
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setSelectedOption(active ? '' : opt)}
                      className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-[13px] transition ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/45 hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span>{opt}</span>
                      {active && <span className="text-[11px]">已选</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {item.allow_custom !== false && (
            <div className="space-y-1.5">
              <label className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                {(item.options?.length || 0) > 0 ? '补充说明或自定义指令（可选）' : '请输入你的回复'}
              </label>
              <textarea
                rows={3}
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder={item.placeholder || '输入你的选择、参数要求或补充信息...'}
                className="apple-input w-full p-3 text-[13px]"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-chrome)] px-5 py-3">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleCancel()}
            className="apple-btn-secondary flex items-center gap-1 px-3 py-1.5 text-[12px]"
          >
            <X className="h-3.5 w-3.5" /> 取消本次生成
          </button>
          <button
            type="submit"
            disabled={submitting || !finalAnswer}
            className="apple-btn-primary flex items-center gap-1.5 px-4 py-1.5 text-[12.5px] disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" /> {submitting ? '提交中...' : '提交并继续生成'}
          </button>
        </div>
      </form>
    </div>
  )
}
