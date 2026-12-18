import { useMemo, useState } from 'react'
import {
  CheckCircle2,
  Send,
  Repeat2,
  MessageSquareMore,
  Sparkles,
  Loader2,
  Award,
  ArrowRight,
} from 'lucide-react'
import { api, type StudyProbe, type StudyProbeStyle, type StudyQuestion } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

interface Props {
  questions: StudyQuestion[]
  probes: StudyProbe[]
  activeProbeId: string | null
  onSelectProbe: (id: string) => void
  onStartProbe: (questionId: string, style: StudyProbeStyle) => Promise<void>
  onRefresh: () => Promise<void>
  onJumpToQuiz: () => void
}

const STYLE_META: Record<StudyProbeStyle, { short: string; label: string; role: string; desc: string }> = {
  socratic: {
    short: '苏格拉底',
    label: '苏格拉底导师追问',
    role: '苏格拉底导师',
    desc: '牛津/剑桥导师制：不直接给答案，通过反例与边界问题引导自证',
  },
  feynman: {
    short: '费曼',
    label: '费曼讲给小白听',
    role: '好奇小白学生',
    desc: '用大白话+生活例子讲清楚，AI 扮演挑刺小白揪出模糊点',
  },
  variant: {
    short: '变式',
    label: '变式重测',
    role: '变式命题官',
    desc: '同考点换场景/换题型再考一遍，杜绝背答案',
  },
}

export function ProbeTab({
  questions,
  probes,
  activeProbeId,
  onSelectProbe,
  onStartProbe,
  onRefresh,
  onJumpToQuiz,
}: Props) {
  const { pushToast } = useAppStore()
  const [replyText, setReplyText] = useState('')
  const [sending, setSending] = useState(false)
  const [startingKey, setStartingKey] = useState<string | null>(null)

  const wrongQuestions = useMemo(() => questions.filter((q) => q.status === 'wrong'), [questions])
  const questionMap = useMemo(() => {
    const m: Record<string, StudyQuestion> = {}
    for (const q of questions) m[q.id] = q
    return m
  }, [questions])

  const activeProbe = useMemo(
    () => probes.find((p) => p.id === activeProbeId) || probes[0] || null,
    [probes, activeProbeId],
  )

  const linkedQuestion = activeProbe?.question_id ? questionMap[activeProbe.question_id] : undefined

  const handleSend = async () => {
    if (!activeProbe || !replyText.trim() || sending) return
    setSending(true)
    try {
      const updated = await api.studyReplyProbe(activeProbe.id, replyText.trim())
      setReplyText('')
      await onRefresh()
      if (updated.passed) {
        pushToast({ title: '深度追问已通关', body: updated.feedback || '你已真正理解该考点！', kind: 'success' })
      }
    } catch (err: any) {
      pushToast({ title: '回复失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSending(false)
    }
  }

  const triggerStart = async (qid: string, style: StudyProbeStyle) => {
    const k = `${qid}:${style}`
    setStartingKey(k)
    try {
      await onStartProbe(qid, style)
    } finally {
      setStartingKey(null)
    }
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 overflow-hidden">
      {/* Compact Left Rail */}
      <aside className="flex min-h-0 w-[264px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]/45 p-3">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          追问记录 ({probes.length})
        </div>
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
          {probes.length === 0 && (
            <div className="rounded-xl border border-dashed border-[var(--border-hairline)] px-3 py-5 text-center text-[11.5px] text-[var(--text-secondary)]">
              暂无追问记录
            </div>
          )}

          {probes.map((p) => {
            const q = p.question_id ? questionMap[p.question_id] : undefined
            const selected = activeProbe?.id === p.id
            const meta = STYLE_META[p.style]
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProbe(p.id)}
                className={`block w-full min-w-0 rounded-xl border p-2.5 text-left transition ${
                  selected
                    ? 'border-[var(--accent)]/60 bg-[var(--accent-soft)]/60'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/30'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)]">
                    {meta?.short || p.style}
                  </span>
                  {p.passed ? (
                    <span className="flex items-center gap-0.5 text-[10px] font-medium text-emerald-500">
                      <CheckCircle2 className="h-3 w-3" /> 已通关
                    </span>
                  ) : (
                    <span className="tabular-nums text-[10px] text-[var(--text-secondary)]">{p.messages.length} 轮</span>
                  )}
                </div>
                <div className="mt-1.5 line-clamp-2 break-words whitespace-normal text-[11.5px] leading-snug text-[var(--text-primary)]">
                  {q?.prompt || p.messages[0]?.content || '深度追问'}
                </div>
              </button>
            )
          })}

          {wrongQuestions.length > 0 && (
            <div className="pt-3">
              <div className="mb-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                待攻克错题 ({wrongQuestions.length})
              </div>
              <div className="space-y-2">
                {wrongQuestions.map((wq) => (
                  <div key={wq.id} className="min-w-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5">
                    <div className="line-clamp-2 break-words whitespace-normal text-[11.5px] font-medium leading-snug text-[var(--text-primary)]">
                      {wq.prompt}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {(
                        [
                          ['socratic', '苏格拉底', MessageSquareMore],
                          ['feynman', '费曼', Sparkles],
                          ['variant', '变式题', Repeat2],
                        ] as const
                      ).map(([st, lbl, Icon]) => (
                        <button
                          key={st}
                          type="button"
                          disabled={startingKey !== null}
                          onClick={() => void triggerStart(wq.id, st)}
                          className="apple-btn-secondary flex items-center gap-1 px-2 py-0.5 text-[10.5px]"
                        >
                          {startingKey === `${wq.id}:${st}` ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Icon className="h-3 w-3" />
                          )}
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Right Dialogue Stage */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
        {!activeProbe ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <MessageSquareMore className="mb-2 h-7 w-7 text-[var(--text-secondary)] opacity-60" />
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">选择错题发起二次深度追问</div>
            <p className="mt-1 max-w-md text-[12px] leading-relaxed text-[var(--text-secondary)]">
              支持牛津/剑桥苏格拉底追问、费曼讲给小白听，以及强制换场景换问法的变式重测。
            </p>
          </div>
        ) : (
          <>
            {/* Compact Wrapped Header */}
            <div className="shrink-0 border-b border-[var(--border-hairline)] px-5 py-3">
              <div className="mx-auto w-full max-w-2xl space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                        {STYLE_META[activeProbe.style]?.label || activeProbe.style}
                      </span>
                      {activeProbe.passed && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-500">
                          <Award className="h-3 w-3" /> 理解已验证通关
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 break-words text-[11.5px] text-[var(--text-secondary)]">
                      {STYLE_META[activeProbe.style]?.desc}
                    </p>
                  </div>

                  {activeProbe.style === 'variant' ? (
                    <button
                      type="button"
                      onClick={onJumpToQuiz}
                      className="apple-btn-primary flex shrink-0 items-center gap-1 px-3 py-1.5 text-[11.5px]"
                    >
                      前往题库作答变式题 <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    linkedQuestion && (
                      <div className="flex shrink-0 items-center gap-1">
                        {(['socratic', 'feynman', 'variant'] as const)
                          .filter((st) => st !== activeProbe.style)
                          .map((st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={startingKey !== null}
                              onClick={() => void triggerStart(linkedQuestion.id, st)}
                              className="apple-btn-secondary px-2 py-1 text-[10.5px]"
                              title={`切换并开启${STYLE_META[st].label}`}
                            >
                              {startingKey === `${linkedQuestion.id}:${st}` ? '开启中...' : `转${STYLE_META[st].short}`}
                            </button>
                          ))}
                      </div>
                    )
                  )}
                </div>

                {linkedQuestion && (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 px-3 py-2 text-[12px] leading-relaxed text-[var(--text-secondary)] break-words whitespace-pre-wrap">
                    <span className="font-medium text-[var(--text-primary)]">原错题：</span>
                    {linkedQuestion.prompt}
                    {linkedQuestion.user_answer && (
                      <span className="ml-2 text-rose-400">（曾答：{linkedQuestion.user_answer}）</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Dialogue Thread */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <div className="mx-auto w-full max-w-2xl space-y-3">
                {activeProbe.messages.map((m, idx) => (
                  <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                    <span className="mb-1 px-1 text-[10px] text-[var(--text-secondary)]">
                      {m.role === 'user' ? '你的解释' : STYLE_META[activeProbe.style]?.role || '导师'}
                    </span>
                    <div
                      className={`max-w-[82%] break-words whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-[var(--accent)] text-white'
                          : 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      }`}
                    >
                      {m.content}
                    </div>
                  </div>
                ))}

                {activeProbe.passed && activeProbe.feedback && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-[12px] text-emerald-500 break-words">
                    <div className="font-semibold">通关总结</div>
                    <p className="mt-0.5 leading-relaxed">{activeProbe.feedback}</p>
                  </div>
                )}
              </div>
            </div>

            {/* Pinned Composer */}
            {activeProbe.style !== 'variant' && (
              <div className="shrink-0 border-t border-[var(--border-hairline)] px-5 py-3">
                <div className="mx-auto w-full max-w-2xl">
                  <div className="apple-composer flex items-end gap-2 px-3 py-2">
                    <textarea
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          void handleSend()
                        }
                      }}
                      rows={2}
                      placeholder={
                        activeProbe.style === 'feynman'
                          ? '用大白话+生活例子讲给小白听（Enter 发送，Shift+Enter 换行）...'
                          : '写出你的推导、前提或反例（Enter 发送，Shift+Enter 换行）...'
                      }
                      className="max-h-28 flex-1 resize-none bg-transparent text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]/70"
                    />
                    <button
                      type="button"
                      disabled={sending || !replyText.trim()}
                      onClick={() => void handleSend()}
                      className="apple-btn-primary flex h-8 w-8 shrink-0 items-center justify-center disabled:opacity-40"
                    >
                      {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
