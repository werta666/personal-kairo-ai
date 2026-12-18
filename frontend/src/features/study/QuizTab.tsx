import { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Sparkles,
  MessageSquareMore,
  Repeat2,
  BookOpenCheck,
  Layers,
  Loader2,
  Trash2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { api, type StudyProbeStyle, type StudyQuestion, type StudyTopic } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

interface Props {
  topic: StudyTopic
  questions: StudyQuestion[]
  initialFilter?: 'all' | 'unanswered' | 'wrong' | 'blindspot'
  initialNodeKey?: string
  onRefresh: () => Promise<void>
  onStartProbe: (questionId: string, style: StudyProbeStyle) => Promise<void>
}

const QTYPE_LABEL: Record<string, string> = {
  single: '单选',
  multi: '多选',
  judge: '判断',
  blank: '填空',
  short: '简答',
  case: '案例',
}

const BLOOM_LABEL: Record<number, string> = {
  1: 'L1 记忆',
  2: 'L2 理解',
  3: 'L3 应用',
  4: 'L4 分析',
}

const ERR_LABEL: Record<string, string> = {
  concept: '概念不清',
  memory: '记忆缺失',
  careless: '审题偏差',
  transfer: '迁移不足',
}

export function QuizTab({ topic, questions, initialFilter = 'all', initialNodeKey = '', onRefresh, onStartProbe }: Props) {
  const { pushToast } = useAppStore()
  const [filter, setFilter] = useState<'all' | 'unanswered' | 'wrong' | 'blindspot'>(initialFilter)
  const [nodeFilter, setNodeFilter] = useState(initialNodeKey)
  const [activeIdx, setActiveIdx] = useState(0)
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({})
  const [confidences, setConfidences] = useState<Record<string, number>>({})
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const [cardingId, setCardingId] = useState<string | null>(null)
  const [probingKey, setProbingKey] = useState<string | null>(null)

  useEffect(() => {
    setFilter(initialFilter)
    setActiveIdx(0)
  }, [initialFilter])

  useEffect(() => {
    setNodeFilter(initialNodeKey)
    setActiveIdx(0)
  }, [initialNodeKey])

  const nodeTitleMap = useMemo(() => {
    const m: Record<string, string> = {}
    for (const n of topic.knowledge_tree) m[n.key] = n.title
    return m
  }, [topic.knowledge_tree])

  const filtered = useMemo(() => {
    return questions.filter((q) => {
      if (nodeFilter && q.node_key !== nodeFilter) return false
      if (filter === 'unanswered') return q.status === 'unanswered'
      if (filter === 'wrong') return q.status === 'wrong'
      if (filter === 'blindspot') return q.status === 'wrong' && q.confidence === 3
      return true
    })
  }, [questions, filter, nodeFilter])

  useEffect(() => {
    if (activeIdx >= filtered.length && filtered.length > 0) {
      setActiveIdx(filtered.length - 1)
    }
  }, [filtered.length, activeIdx])

  const counts = useMemo(
    () => ({
      all: questions.length,
      unanswered: questions.filter((q) => q.status === 'unanswered').length,
      wrong: questions.filter((q) => q.status === 'wrong').length,
      blindspot: questions.filter((q) => q.status === 'wrong' && q.confidence === 3).length,
    }),
    [questions],
  )

  const currentQ = filtered[activeIdx] || null

  const toggleMultiOption = (qid: string, letter: string) => {
    const cur = (draftAnswers[qid] || '').toUpperCase().replace(/[^A-F]/g, '')
    const set = new Set(cur.split('').filter(Boolean))
    if (set.has(letter)) set.delete(letter)
    else set.add(letter)
    const next = Array.from(set).sort().join('')
    setDraftAnswers((prev) => ({ ...prev, [qid]: next }))
  }

  const handleSubmit = async (q: StudyQuestion) => {
    const ans = (draftAnswers[q.id] ?? q.user_answer ?? '').trim()
    if (!ans) {
      pushToast({ title: '请先作答', body: '主动回忆后再提交，记忆留存效果最好', kind: 'info' })
      return
    }
    const conf = confidences[q.id] || 2
    setSubmittingId(q.id)
    try {
      const res = await api.studySubmitAnswer(q.id, ans, conf)
      await onRefresh()
      if (res.high_risk_blindspot) {
        pushToast({
          title: '发现高危知识盲区',
          body: '选择了「确定」却答错，建议发起苏格拉底追问或变式重测',
          kind: 'warning',
        })
      }
    } catch (err: any) {
      pushToast({ title: '判分失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSubmittingId(null)
    }
  }

  const handleMakeCard = async (q: StudyQuestion) => {
    setCardingId(q.id)
    try {
      const created = await api.studyGenerateCards(topic.id, { question_ids: [q.id], count: 2 })
      pushToast({ title: '已加入记忆卡片', body: `提炼了 ${created.length} 张错题翻牌卡`, kind: 'success' })
      await onRefresh()
    } catch (err: any) {
      pushToast({ title: '制卡失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setCardingId(null)
    }
  }

  const triggerProbe = async (qid: string, style: StudyProbeStyle) => {
    const key = `${qid}:${style}`
    setProbingKey(key)
    try {
      await onStartProbe(qid, style)
    } finally {
      setProbingKey(null)
    }
  }

  const handleDelete = async (qid: string) => {
    try {
      await api.studyDeleteQuestion(qid)
      await onRefresh()
    } catch (err: any) {
      pushToast({ title: '删除失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const draft = currentQ ? draftAnswers[currentQ.id] ?? currentQ.user_answer ?? '' : ''
  const conf = currentQ ? confidences[currentQ.id] ?? (currentQ.confidence || 2) : 2
  const isBlindspot = Boolean(currentQ && currentQ.status === 'wrong' && currentQ.confidence === 3)
  const isSubmitting = Boolean(currentQ && submittingId === currentQ.id)
  const shortOptions = Boolean(
    currentQ &&
      (currentQ.q_type === 'single' || currentQ.q_type === 'multi') &&
      currentQ.options.length > 0 &&
      currentQ.options.every((o) => o.replace(/^[A-F][\.\、\s]+/i, '').length <= 18),
  )

  return (
    <div className="mx-auto max-w-2xl space-y-3 p-4">
      {/* Compact Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1 text-[11.5px]">
          {(
            [
              ['all', `全部 ${counts.all}`],
              ['unanswered', `未答 ${counts.unanswered}`],
              ['wrong', `错题 ${counts.wrong}`],
              ['blindspot', `盲区 ${counts.blindspot}`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setFilter(k)
                setActiveIdx(0)
              }}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                filter === k
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {topic.knowledge_tree.length > 0 && (
          <select
            value={nodeFilter}
            onChange={(e) => {
              setNodeFilter(e.target.value)
              setActiveIdx(0)
            }}
            className="apple-input px-2.5 py-1 text-[11.5px]"
          >
            <option value="">全部知识点</option>
            {topic.knowledge_tree.map((n) => (
              <option key={n.key} value={n.key}>
                {n.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Question Number Strip */}
      {filtered.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {filtered.map((q, i) => {
            const active = i === activeIdx
            const blind = q.status === 'wrong' && q.confidence === 3
            let pillCls = 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            if (q.status === 'correct') pillCls = 'bg-emerald-500/15 text-emerald-500'
            else if (q.status === 'wrong') pillCls = 'bg-rose-500/15 text-rose-500'
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setActiveIdx(i)}
                className={`flex h-6 min-w-6 items-center justify-center rounded-lg px-1.5 tabular-nums text-[11px] font-semibold transition ${pillCls} ${
                  active ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-canvas)]' : ''
                } ${blind && !active ? 'ring-1 ring-amber-500/70' : ''}`}
                title={q.prompt.slice(0, 40)}
              >
                {i + 1}
              </button>
            )
          })}
        </div>
      )}

      {!currentQ ? (
        <div className="apple-card rounded-2xl px-6 py-10 text-center">
          <BookOpenCheck className="mx-auto mb-2 h-6 w-6 text-[var(--text-secondary)] opacity-60" />
          <div className="text-[13.5px] font-medium text-[var(--text-primary)]">当前筛选下暂无题目</div>
          <p className="mt-1 text-[11.5px] text-[var(--text-secondary)]">
            前往「学习内容」发起 3 题摸底前测或针对性出题。
          </p>
        </div>
      ) : (
        <article className="apple-card relative overflow-hidden rounded-2xl p-4">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[var(--accent)]/45 to-transparent" />

          {/* Header badges */}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
              <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 font-semibold text-[var(--text-primary)]">
                第 {activeIdx + 1}/{filtered.length} 题 · {QTYPE_LABEL[currentQ.q_type] || currentQ.q_type}
              </span>
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)]">
                {BLOOM_LABEL[currentQ.bloom_level] || `L${currentQ.bloom_level}`}
              </span>
              {currentQ.node_key && (
                <span className="max-w-[160px] truncate rounded-full border border-[var(--border-hairline)] px-2 py-0.5 text-[var(--text-secondary)]">
                  {nodeTitleMap[currentQ.node_key] || currentQ.node_key}
                </span>
              )}
              {currentQ.is_pretest && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-500">前测</span>
              )}
              {currentQ.parent_question_id && (
                <span className="rounded-full bg-purple-500/15 px-2 py-0.5 font-medium text-purple-400">变式</span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {currentQ.status === 'correct' && (
                <span className="flex items-center gap-1 text-[11.5px] font-medium text-emerald-500">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {currentQ.score}分
                </span>
              )}
              {currentQ.status === 'wrong' && (
                <span className="flex items-center gap-1 text-[11.5px] font-medium text-rose-500">
                  {isBlindspot ? <AlertTriangle className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                  {isBlindspot ? '高危盲区' : `${currentQ.score}分`}
                </span>
              )}
              <button
                type="button"
                onClick={() => void handleDelete(currentQ.id)}
                className="rounded p-1 text-[var(--text-secondary)] hover:text-rose-400"
                title="删除题目"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Prompt */}
          <div className="mb-3 whitespace-pre-wrap text-[13.5px] font-medium leading-relaxed text-[var(--text-primary)]">
            {currentQ.prompt}
          </div>

          {/* Answer Controls */}
          {(currentQ.q_type === 'single' || currentQ.q_type === 'multi') && currentQ.options.length > 0 && (
            <div className={`mb-3 grid gap-1.5 ${shortOptions ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
              {currentQ.options.map((opt, oi) => {
                const letter = opt.trim().match(/^([A-F])/i)?.[1]?.toUpperCase() || String.fromCharCode(65 + oi)
                const selected =
                  currentQ.q_type === 'single'
                    ? draft.trim().toUpperCase().startsWith(letter)
                    : draft.toUpperCase().includes(letter)
                return (
                  <button
                    key={oi}
                    type="button"
                    onClick={() =>
                      currentQ.q_type === 'single'
                        ? setDraftAnswers((prev) => ({ ...prev, [currentQ.id]: letter }))
                        : toggleMultiOption(currentQ.id, letter)
                    }
                    className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-[12.5px] transition ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:border-[var(--accent)]/40'
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold ${
                        selected ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {letter}
                    </span>
                    <span className="leading-snug">{opt.replace(/^[A-F][\.\、\s]+/i, '')}</span>
                  </button>
                )
              })}
            </div>
          )}

          {currentQ.q_type === 'judge' && (
            <div className="mb-3 flex gap-2">
              {['对', '错'].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setDraftAnswers((prev) => ({ ...prev, [currentQ.id]: v }))}
                  className={`flex-1 rounded-xl border py-1.5 text-[12.5px] font-medium transition ${
                    draft === v
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)]'
                  }`}
                >
                  {v === '对' ? '正确 (√)' : '错误 (×)'}
                </button>
              ))}
            </div>
          )}

          {currentQ.q_type === 'blank' && (
            <input
              value={draft}
              onChange={(e) => setDraftAnswers((prev) => ({ ...prev, [currentQ.id]: e.target.value }))}
              placeholder="输入填空答案..."
              className="apple-input mb-3 w-full px-3 py-1.5 text-[12.5px]"
            />
          )}

          {(currentQ.q_type === 'short' || currentQ.q_type === 'case') && (
            <textarea
              value={draft}
              onChange={(e) => setDraftAnswers((prev) => ({ ...prev, [currentQ.id]: e.target.value }))}
              rows={3}
              placeholder="用自己的话写出思路与结论（AI 将按评分要点打分并定位误区）..."
              className="apple-input mb-3 w-full resize-y px-3 py-2 text-[12.5px] leading-relaxed"
            />
          )}

          {/* Confidence + Submit */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
            <div className="flex items-center gap-1 text-[11.5px]">
              <span className="text-[var(--text-secondary)]">信心：</span>
              {(
                [
                  [1, '拿不准'],
                  [2, '一般'],
                  [3, '确定'],
                ] as const
              ).map(([lvl, label]) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setConfidences((prev) => ({ ...prev, [currentQ.id]: lvl }))}
                  className={`rounded-lg px-2 py-0.5 text-[11px] transition ${
                    conf === lvl
                      ? 'bg-[var(--accent)] font-medium text-white'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {filtered.length > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveIdx((i) => (i - 1 + filtered.length) % filtered.length)}
                    className="apple-btn-secondary flex h-7 w-7 items-center justify-center p-0"
                    title="上一题"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveIdx((i) => (i + 1) % filtered.length)}
                    className="apple-btn-secondary flex h-7 w-7 items-center justify-center p-0"
                    title="下一题"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSubmit(currentQ)}
                className="apple-btn-primary flex items-center gap-1.5 px-3.5 py-1 text-[12px] disabled:opacity-50"
              >
                {isSubmitting && <Loader2 className="h-3 w-3 animate-spin" />}
                {currentQ.status === 'unanswered' ? '提交并检验' : '重新校验'}
              </button>
            </div>
          </div>

          {/* Revealed Feedback */}
          {currentQ.status !== 'unanswered' && (
            <div className="mt-3 space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 p-3 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[var(--text-primary)]">参考答案：</span>
                  <span className="text-[var(--text-primary)]">{currentQ.answer}</span>
                </div>
                {currentQ.source_ref && (
                  <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
                    出处：{currentQ.source_ref}
                  </span>
                )}
              </div>

              {currentQ.explanation && (
                <div className="leading-relaxed text-[var(--text-secondary)]">
                  <span className="font-medium text-[var(--text-primary)]">解析：</span>
                  {currentQ.explanation}
                </div>
              )}

              {currentQ.error_analysis && (
                <div
                  className={`rounded-lg p-2 text-[11.5px] ${
                    currentQ.status === 'wrong'
                      ? 'border border-rose-500/25 bg-rose-500/8 text-rose-400'
                      : 'border border-emerald-500/25 bg-emerald-500/8 text-emerald-500'
                  }`}
                >
                  {currentQ.error_type && (
                    <span className="mr-1.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold">
                      {ERR_LABEL[currentQ.error_type] || currentQ.error_type}
                    </span>
                  )}
                  {currentQ.error_analysis}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  disabled={probingKey !== null}
                  onClick={() => void triggerProbe(currentQ.id, 'variant')}
                  className="apple-btn-secondary flex items-center gap-1 px-2 py-1 text-[11px]"
                >
                  {probingKey === `${currentQ.id}:variant` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Repeat2 className="h-3 w-3 text-purple-400" />}
                  变式重测
                </button>
                <button
                  type="button"
                  disabled={probingKey !== null}
                  onClick={() => void triggerProbe(currentQ.id, 'socratic')}
                  className="apple-btn-secondary flex items-center gap-1 px-2 py-1 text-[11px]"
                >
                  {probingKey === `${currentQ.id}:socratic` ? <Loader2 className="h-3 w-3 animate-spin" /> : <MessageSquareMore className="h-3 w-3 text-[var(--accent)]" />}
                  苏格拉底追问
                </button>
                <button
                  type="button"
                  disabled={probingKey !== null}
                  onClick={() => void triggerProbe(currentQ.id, 'feynman')}
                  className="apple-btn-secondary flex items-center gap-1 px-2 py-1 text-[11px]"
                >
                  {probingKey === `${currentQ.id}:feynman` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3 text-amber-500" />}
                  费曼复述
                </button>
                <button
                  type="button"
                  disabled={cardingId === currentQ.id}
                  onClick={() => void handleMakeCard(currentQ)}
                  className="apple-btn-secondary ml-auto flex items-center gap-1 px-2 py-1 text-[11px]"
                >
                  {cardingId === currentQ.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Layers className="h-3 w-3" />}
                  制卡
                </button>
              </div>
            </div>
          )}
        </article>
      )}
    </div>
  )
}
