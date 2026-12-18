import { useEffect, useMemo, useState } from 'react'
import { RotateCw, Plus, Sparkles, Eye, Trash2, CheckCircle2, Loader2, ChevronLeft, ChevronRight } from 'lucide-react'
import { api, type StudyCard, type StudyTopic } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

interface Props {
  topic: StudyTopic
  cards: StudyCard[]
  onRefresh: () => Promise<void>
}

const CARD_TYPE_LABEL: Record<string, string> = {
  qa: '精确问答',
  cloze: '挖空回忆',
  contrast: '易混辨析',
}

function renderClozeFront(text: string): string {
  return text.replace(/\{\{([^}]+)\}\}/g, ' [ ___ ] ')
}

function renderClozeBack(text: string): string {
  return text.replace(/\{\{([^}]+)\}\}/g, '【$1】')
}

export function CardsTab({ topic, cards, onRefresh }: Props) {
  const { pushToast } = useAppStore()
  const [dueOnly, setDueOnly] = useState(true)
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [showHint, setShowHint] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [hint, setHint] = useState('')
  const [cardType, setCardType] = useState<'qa' | 'cloze' | 'contrast'>('qa')

  const nowMs = Date.now()
  const dueCards = useMemo(() => cards.filter((c) => new Date(c.due_at).getTime() <= nowMs), [cards, nowMs])
  const queue = dueOnly ? dueCards : cards
  const activeCard = queue[index] || queue[0] || null

  useEffect(() => {
    if (index >= queue.length && queue.length > 0) {
      setIndex(0)
    }
    setFlipped(false)
    setShowHint(false)
  }, [dueOnly, queue.length, index])

  const handleRate = async (rating: 1 | 2 | 3 | 4) => {
    if (!activeCard || reviewing) return
    setReviewing(true)
    try {
      const updated = await api.studyReviewCard(activeCard.id, rating)
      setFlipped(false)
      setShowHint(false)
      await onRefresh()
      if (rating === 1) {
        pushToast({ title: '已重置为短期重排', body: '10 分钟后再次巩固这张卡片', kind: 'info' })
      } else {
        pushToast({
          title: '记忆排期已更新',
          body: `下次复习间隔：${updated.interval_days} 天（SM-2 间隔重复）`,
          kind: 'success',
        })
      }
      if (!dueOnly) {
        setIndex((i) => (i + 1 < queue.length ? i + 1 : 0))
      }
    } catch (err: any) {
      pushToast({ title: '评分失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setReviewing(false)
    }
  }

  // Keyboard shortcuts: Space to flip, 1-4 to grade when flipped
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !activeCard) return
      if (e.code === 'Space') {
        e.preventDefault()
        setFlipped((f) => !f)
      } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault()
        void handleRate(Number(e.key) as 1 | 2 | 3 | 4)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCard?.id, flipped])

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!front.trim() || !back.trim()) return
    try {
      await api.studyCreateCard(topic.id, { card_type: cardType, front: front.trim(), back: back.trim(), hint: hint.trim() })
      setFront('')
      setBack('')
      setHint('')
      setShowNew(false)
      await onRefresh()
      pushToast({ title: '卡片已创建', body: '已加入今日待复习队列', kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '创建失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleGenFromTopic = async () => {
    setGenerating(true)
    try {
      const created = await api.studyGenerateCards(topic.id, { count: 6 })
      await onRefresh()
      pushToast({ title: 'AI 制卡完成', body: `新增 ${created.length} 张记忆卡片`, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '制卡失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setGenerating(false)
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await api.studyDeleteCard(id)
      await onRefresh()
    } catch (err: any) {
      pushToast({ title: '删除失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const progressPct = queue.length > 0 ? Math.round(((index + 1) / queue.length) * 100) : 0

  return (
    <div className="mx-auto max-w-xl space-y-3 p-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1 text-[11.5px]">
          <button
            type="button"
            onClick={() => setDueOnly(true)}
            className={`rounded-lg px-2.5 py-1 font-medium transition ${
              dueOnly ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs' : 'text-[var(--text-secondary)]'
            }`}
          >
            今日到期 ({dueCards.length})
          </button>
          <button
            type="button"
            onClick={() => setDueOnly(false)}
            className={`rounded-lg px-2.5 py-1 font-medium transition ${
              !dueOnly ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs' : 'text-[var(--text-secondary)]'
            }`}
          >
            全部卡片 ({cards.length})
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenFromTopic()}
            className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1 text-[11.5px]"
          >
            {generating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3 text-[var(--accent)]" />}
            AI 制卡
          </button>
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            className="apple-btn-primary flex items-center gap-1 px-2.5 py-1 text-[11.5px]"
          >
            <Plus className="h-3 w-3" />
            新建
          </button>
        </div>
      </div>

      {showNew && (
        <form onSubmit={(e) => void handleCreateManual(e)} className="apple-card space-y-2.5 rounded-2xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11.5px]">
            <span className="text-[var(--text-secondary)]">类型：</span>
            {(['qa', 'cloze', 'contrast'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setCardType(t)}
                className={`rounded-lg px-2 py-0.5 ${
                  cardType === t ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {CARD_TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          <input
            value={front}
            onChange={(e) => setFront(e.target.value)}
            placeholder={cardType === 'cloze' ? '正面挖空句，例如：银行家算法要求每次分配前先执行 {{安全性检查}}' : '正面问题 / 辨析点'}
            className="apple-input w-full px-3 py-1.5 text-[12px]"
          />
          <textarea
            value={back}
            onChange={(e) => setBack(e.target.value)}
            rows={2}
            placeholder="背面精炼结论与关键区别..."
            className="apple-input w-full px-3 py-1.5 text-[12px]"
          />
          <div className="flex items-center gap-2">
            <input
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              placeholder="可选：康奈尔提示线索"
              className="apple-input flex-1 px-3 py-1 text-[11.5px]"
            />
            <button type="submit" className="apple-btn-primary px-3.5 py-1 text-[11.5px]">
              添加
            </button>
          </div>
        </form>
      )}

      {/* 3D Flip Stage */}
      {!activeCard ? (
        <div className="apple-card rounded-2xl px-6 py-10 text-center">
          <CheckCircle2 className="mx-auto mb-2 h-7 w-7 text-emerald-500 opacity-85" />
          <div className="text-[14px] font-semibold text-[var(--text-primary)]">
            {dueOnly && cards.length > 0 ? '今日到期卡片已全部复习完成' : '暂无记忆卡片'}
          </div>
          <p className="mt-1 text-[11.5px] text-[var(--text-secondary)]">
            {dueOnly && cards.length > 0
              ? '按间隔重复曲线，卡片会在遗忘临界点前重新出现；可切换「全部卡片」自由浏览。'
              : '点击右上角「AI 制卡」，或在错题详情里点「加入记忆卡片」。'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-300" style={{ width: `${progressPct}%` }} />
          </div>

          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span className="tabular-nums">
              {index + 1} / {queue.length} · 重复 {activeCard.repetitions} 次 · 间隔 {activeCard.interval_days} 天
            </span>
            <div className="flex items-center gap-1">
              {queue.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setIndex((i) => (i - 1 + queue.length) % queue.length)}
                    className="rounded-md p-1 hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    title="上一张"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIndex((i) => (i + 1) % queue.length)}
                    className="rounded-md p-1 hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    title="跳过 / 下一张"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleDelete(activeCard.id)}
                className="flex items-center gap-0.5 rounded-md px-1.5 py-0.5 hover:text-rose-400"
              >
                <Trash2 className="h-3 w-3" /> 删除
              </button>
            </div>
          </div>

          <div
            className="study-card-scene cursor-pointer select-none"
            onClick={() => setFlipped((f) => !f)}
          >
            <div className={`study-card-inner ${flipped ? 'study-card-flipped' : ''}`}>
              {/* Front */}
              <div className="study-card-face apple-card relative flex flex-col justify-between overflow-hidden rounded-2xl p-5">
                <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[var(--accent)]/55 to-transparent" />
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent)]">
                    {CARD_TYPE_LABEL[activeCard.card_type] || activeCard.card_type}
                  </span>
                  <span className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
                    <RotateCw className="h-3 w-3" /> Space 翻面
                  </span>
                </div>

                <div className="my-3 flex flex-1 items-center justify-center overflow-y-auto text-center text-[15.5px] font-semibold leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
                  {activeCard.card_type === 'cloze' ? renderClozeFront(activeCard.front) : activeCard.front}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  {activeCard.hint ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setShowHint((h) => !h)
                      }}
                      className="flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <Eye className="h-3 w-3" />
                      {showHint ? `线索：${activeCard.hint}` : '康奈尔线索'}
                    </button>
                  ) : (
                    <span className="text-[var(--text-secondary)]/80">先回忆再翻面核对</span>
                  )}
                  {activeCard.source_ref && (
                    <span className="truncate rounded-full bg-[var(--bg-subtle)]/70 px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
                      {activeCard.source_ref}
                    </span>
                  )}
                </div>
              </div>

              {/* Back */}
              <div className="study-card-face study-card-back apple-card relative flex flex-col justify-between overflow-hidden rounded-2xl border-[var(--accent)]/40 p-5">
                <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-emerald-500/70 to-transparent" />
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-500">
                    参考结论与要点
                  </span>
                  <span className="tabular-nums text-[10.5px] text-[var(--text-secondary)]">EF {activeCard.ease_factor.toFixed(2)}</span>
                </div>

                <div className="my-3 flex-1 space-y-2 overflow-y-auto text-[13.5px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
                  {activeCard.card_type === 'cloze' && (
                    <div className="rounded-xl bg-[var(--bg-subtle)]/70 px-3 py-1.5 text-[12.5px]">
                      {renderClozeBack(activeCard.front)}
                    </div>
                  )}
                  <div className="font-medium">{activeCard.back}</div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-secondary)]">
                  <span className="truncate">{activeCard.hint ? `线索：${activeCard.hint}` : '对照回忆偏差打分'}</span>
                  {activeCard.source_ref && (
                    <span className="truncate rounded-full bg-[var(--bg-subtle)]/70 px-2 py-0.5">
                      {activeCard.source_ref}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* SM-2 Rating Controls */}
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                [1, '1 忘了', '10分钟后', 'border-rose-500/35 hover:bg-rose-500/10 text-rose-400'],
                [2, '2 困难', '短期加强', 'border-amber-500/35 hover:bg-amber-500/10 text-amber-500'],
                [3, '3 记住了', '标准间隔', 'border-[var(--accent)]/35 hover:bg-[var(--accent-soft)] text-[var(--accent)]'],
                [4, '4 轻松', '拉长间隔', 'border-emerald-500/35 hover:bg-emerald-500/10 text-emerald-500'],
              ] as const
            ).map(([rating, title, sub, cls]) => (
              <button
                key={rating}
                type="button"
                disabled={!flipped || reviewing}
                onClick={() => void handleRate(rating)}
                className={`rounded-xl border bg-[var(--bg-surface)] px-2.5 py-2 text-center transition disabled:opacity-40 ${cls}`}
              >
                <div className="text-[12px] font-semibold">{title}</div>
                <div className="mt-0.5 text-[10px] opacity-80">{sub}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
