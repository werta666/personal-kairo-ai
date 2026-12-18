import { useCallback, useEffect, useState } from 'react'
import {
  Plus,
  Trash2,
  GraduationCap,
  Bell,
  Shuffle,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
} from 'lucide-react'
import {
  api,
  type StudyCard,
  type StudyMode,
  type StudyProbe,
  type StudyProbeStyle,
  type StudyProgress,
  type StudyQuestion,
  type StudyTopic,
} from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'
import { ContentTab } from './ContentTab'
import { QuizTab } from './QuizTab'
import { ProbeTab } from './ProbeTab'
import { CardsTab } from './CardsTab'

type StudyTab = 'content' | 'quiz' | 'probe' | 'progress' | 'cards'

const MODE_LABEL: Record<StudyMode, string> = {
  exam: '应试备考',
  self: '深度自学',
  mixed: '应试+自学',
}

const STATUS_BADGE: Record<string, { text: string; cls: string }> = {
  mastered: { text: '已掌握', cls: 'bg-emerald-500/15 text-emerald-500' },
  learning: { text: '巩固中', cls: 'bg-[var(--accent-soft)] text-[var(--accent)]' },
  weak: { text: '薄弱项', cls: 'bg-rose-500/15 text-rose-500' },
  unstarted: { text: '未开始', cls: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]' },
}

export function StudyView() {
  const { pushToast, refreshCalendar } = useAppStore()
  const [topics, setTopics] = useState<StudyTopic[]>([])
  const [activeId, setActiveId] = useState<string>('')
  const [tab, setTab] = useState<StudyTab>('content')
  const [questions, setQuestions] = useState<StudyQuestion[]>([])
  const [probes, setProbes] = useState<StudyProbe[]>([])
  const [cards, setCards] = useState<StudyCard[]>([])
  const [progress, setProgress] = useState<StudyProgress | null>(null)
  const [activeProbeId, setActiveProbeId] = useState<string | null>(null)
  const [quizFilter, setQuizFilter] = useState<'all' | 'unanswered' | 'wrong' | 'blindspot'>('all')
  const [quizNodeKey, setQuizNodeKey] = useState('')
  const [loading, setLoading] = useState(true)

  // New topic modal/form
  const [creating, setCreating] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newMode, setNewMode] = useState<StudyMode>('mixed')
  const [newScope, setNewScope] = useState('')
  const [remindTime, setRemindTime] = useState('20:00')

  const activeTopic = topics.find((t) => t.id === activeId) || topics[0] || null

  const loadTopics = useCallback(async (preferId?: string) => {
    try {
      const list = await api.studyListTopics()
      const arr = Array.isArray(list) ? list : []
      setTopics(arr)
      if (preferId && arr.some((t) => t.id === preferId)) {
        setActiveId(preferId)
      } else if (arr.length > 0) {
        setActiveId((cur) => (cur && arr.some((t) => t.id === cur) ? cur : arr[0].id))
      } else {
        setActiveId('')
      }
    } finally {
      setLoading(false)
    }
  }, [])

  const loadTopicBundle = useCallback(async (topicId: string) => {
    if (!topicId) return
    const [qs, ps, cs, pg] = await Promise.all([
      api.studyListQuestions(topicId),
      api.studyListProbes(topicId),
      api.studyListCards(topicId, false),
      api.studyGetProgress(topicId),
    ])
    setQuestions(Array.isArray(qs) ? qs : [])
    setProbes(Array.isArray(ps) ? ps : [])
    setCards(Array.isArray(cs) ? cs : [])
    setProgress(pg)
  }, [])

  useEffect(() => {
    void loadTopics()
  }, [loadTopics])

  useEffect(() => {
    if (activeTopic?.id) {
      void loadTopicBundle(activeTopic.id)
    }
  }, [activeTopic?.id, loadTopicBundle])

  const handleCreateTopic = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) return
    try {
      const created = await api.studyCreateTopic({
        title: newTitle.trim(),
        mode: newMode,
        scope_text: newScope.trim(),
      })
      setNewTitle('')
      setNewScope('')
      setCreating(false)
      await loadTopics(created.id)
      setTab('content')
      pushToast({ title: '学习主题已创建', body: created.title, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '创建失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleDeleteTopic = async () => {
    if (!activeTopic) return
    try {
      await api.studyDeleteTopic(activeTopic.id)
      pushToast({ title: '已删除学习主题', body: activeTopic.title, kind: 'info' })
      await loadTopics()
    } catch (err: any) {
      pushToast({ title: '删除失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleStartProbe = async (questionId: string, style: StudyProbeStyle) => {
    if (!activeTopic) return
    try {
      const res = await api.studyStartProbe(questionId, style)
      await loadTopicBundle(activeTopic.id)
      setActiveProbeId(res.probe.id)
      setTab('probe')
      if (style === 'variant' && res.variant_question) {
        pushToast({ title: '变式重测题已生成', body: '已加入题库顶部，可点击「前往题库作答」', kind: 'success' })
      }
    } catch (err: any) {
      pushToast({ title: '发起追问失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleAddReminder = async () => {
    if (!activeTopic) return
    try {
      const ev = await api.studyScheduleReminder(activeTopic.id, remindTime)
      await refreshCalendar()
      pushToast({ title: '每日复习提醒已加入日历', body: `${ev.title} (${remindTime})`, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '设置提醒失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const wrongCount = questions.filter((q) => q.status === 'wrong').length
  const dueCardsCount = progress?.due_cards ?? cards.filter((c) => new Date(c.due_at).getTime() <= Date.now()).length

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Top Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/75 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <GraduationCap className="h-4 w-4 text-[var(--accent)]" />
            <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">AI 学习</span>
          </div>

          {topics.length > 0 && activeTopic && (
            <>
              <select
                value={activeTopic.id}
                onChange={(e) => setActiveId(e.target.value)}
                className="apple-input max-w-[190px] truncate px-2.5 py-1 text-[12px] font-medium"
              >
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
              <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
                {MODE_LABEL[activeTopic.mode]}
              </span>
            </>
          )}

          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="apple-btn-secondary flex shrink-0 items-center gap-1 px-2 py-1 text-[11.5px]"
          >
            <Plus className="h-3.5 w-3.5" /> 新建
          </button>

          {activeTopic && (
            <button
              type="button"
              onClick={() => void handleDeleteTopic()}
              className="shrink-0 rounded-lg p-1 text-[var(--text-secondary)] hover:bg-rose-500/10 hover:text-rose-400"
              title="删除当前学习主题"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* 5 Apple Segmented Tabs */}
        {activeTopic && (
          <nav className="flex flex-wrap items-center gap-0.5 rounded-xl bg-[var(--bg-subtle)] p-1 text-[11.5px]">
            {(
              [
                ['content', '学习内容'],
                ['quiz', wrongCount > 0 ? `刷题与错题 (${wrongCount})` : '刷题与错题'],
                ['probe', '深度追问'],
                ['progress', '学习进度'],
                ['cards', dueCardsCount > 0 ? `记忆卡片 (${dueCardsCount})` : '记忆卡片'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  tab === k
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
      </header>

      {/* Inline Create Topic Drawer */}
      {creating && (
        <form
          onSubmit={(e) => void handleCreateTopic(e)}
          className="shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4"
        >
          <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2.5">
            <input
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="主题名称（如：考研政治马原 / Go 并发模型）"
              className="apple-input min-w-[220px] flex-1 px-3 py-1.5 text-[12.5px]"
            />
            <select
              value={newMode}
              onChange={(e) => setNewMode(e.target.value as StudyMode)}
              className="apple-input px-2.5 py-1.5 text-[12.5px]"
            >
              <option value="mixed">应试 + 自学</option>
              <option value="exam">应试刷题</option>
              <option value="self">深度自学</option>
            </select>
            <input
              value={newScope}
              onChange={(e) => setNewScope(e.target.value)}
              placeholder="可选：简要学习范围或章节..."
              className="apple-input min-w-[220px] flex-1 px-3 py-1.5 text-[12.5px]"
            />
            <button type="submit" className="apple-btn-primary px-4 py-1.5 text-[12.5px]">
              创建
            </button>
          </div>
        </form>
      )}

      {/* Body */}
      <div className={`min-h-0 flex-1 ${tab === 'probe' && activeTopic ? 'overflow-hidden' : 'overflow-y-auto'}`}>
        {loading ? (
          <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-secondary)]">加载中...</div>
        ) : !activeTopic ? (
          <div className="flex h-full items-center justify-center p-6">
            <form onSubmit={(e) => void handleCreateTopic(e)} className="apple-card w-full max-w-lg space-y-4 p-6">
              <div className="flex items-center gap-2.5">
                <GraduationCap className="h-6 w-6 text-[var(--accent)]" />
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">开启你的第一个 AI 学习主题</h2>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    融合主动回忆、前测效应、布鲁姆分层、苏格拉底/费曼追问与 SM-2 间隔重复
                  </p>
                </div>
              </div>
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="输入科目或技能名称，例如：软考高项 / Rust 所有权"
                className="apple-input w-full px-3.5 py-2 text-[13px]"
              />
              <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1 text-[12px]">
                {(
                  [
                    ['exam', '应试刷题'],
                    ['mixed', '应试+自学'],
                    ['self', '深度自学'],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setNewMode(m)}
                    className={`rounded-lg py-1.5 font-medium ${
                      newMode === m ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <textarea
                value={newScope}
                onChange={(e) => setNewScope(e.target.value)}
                rows={3}
                placeholder="可选：贴入考纲、目录或核心问题（创建后也可上传 Word/PDF/PPT/MD 资料）"
                className="apple-input w-full px-3.5 py-2 text-[12.5px]"
              />
              <button type="submit" className="apple-btn-primary w-full py-2 text-[13px]">
                创建并进入学习工作台
              </button>
            </form>
          </div>
        ) : (
          <>
            {tab === 'content' && (
              <ContentTab
                topic={activeTopic}
                onTopicChange={(updated) => {
                  setTopics((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
                }}
                onQuestionsGenerated={async () => {
                  await loadTopicBundle(activeTopic.id)
                  setQuizFilter('unanswered')
                  setQuizNodeKey('')
                  setTab('quiz')
                }}
                onCardsGenerated={async () => {
                  await loadTopicBundle(activeTopic.id)
                  setTab('cards')
                }}
              />
            )}

            {tab === 'quiz' && (
              <QuizTab
                topic={activeTopic}
                questions={questions}
                initialFilter={quizFilter}
                initialNodeKey={quizNodeKey}
                onRefresh={() => loadTopicBundle(activeTopic.id)}
                onStartProbe={handleStartProbe}
              />
            )}

            {tab === 'probe' && (
              <ProbeTab
                questions={questions}
                probes={probes}
                activeProbeId={activeProbeId}
                onSelectProbe={(id) => setActiveProbeId(id)}
                onStartProbe={handleStartProbe}
                onRefresh={() => loadTopicBundle(activeTopic.id)}
                onJumpToQuiz={() => {
                  setQuizFilter('all')
                  setQuizNodeKey('')
                  setTab('quiz')
                }}
              />
            )}

            {tab === 'cards' && (
              <CardsTab
                topic={activeTopic}
                cards={cards}
                onRefresh={() => loadTopicBundle(activeTopic.id)}
              />
            )}

            {tab === 'progress' && progress && (
              <div className="mx-auto max-w-4xl space-y-4 p-4">
                {/* KPI Grid */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="apple-card p-3.5">
                    <div className="text-[11px] text-[var(--text-secondary)]">综合掌握度</div>
                    <div className="mt-1 tabular-nums text-[22px] font-semibold text-[var(--text-primary)]">
                      {progress.overall_mastery_pct}%
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      作答正确率 {progress.accuracy_pct}% ({progress.correct}/{progress.answered})
                    </div>
                  </div>
                  <div className="apple-card p-3.5">
                    <div className="text-[11px] text-[var(--text-secondary)]">高危盲区（确定却答错）</div>
                    <div className="mt-1 flex items-center gap-1.5 tabular-nums text-[22px] font-semibold text-rose-500">
                      {progress.high_risk_blindspots}
                      {progress.high_risk_blindspots > 0 && <AlertTriangle className="h-4.5 w-4.5" />}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setQuizFilter('blindspot')
                        setQuizNodeKey('')
                        setTab('quiz')
                      }}
                      className="mt-0.5 text-[11px] text-[var(--accent)] hover:underline"
                    >
                      集中清理盲区 →
                    </button>
                  </div>
                  <div className="apple-card p-3.5">
                    <div className="text-[11px] text-[var(--text-secondary)]">今日待复习卡片</div>
                    <div className="mt-1 tabular-nums text-[22px] font-semibold text-[var(--accent)]">
                      {progress.due_cards}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      已熟练 {progress.mastered_cards} / 总 {progress.total_cards} 张
                    </div>
                  </div>
                  <div className="apple-card p-3.5">
                    <div className="text-[11px] text-[var(--text-secondary)]">深度追问已通关</div>
                    <div className="mt-1 flex items-center gap-1.5 tabular-nums text-[22px] font-semibold text-emerald-500">
                      {progress.probes_passed}
                      <CheckCircle2 className="h-4.5 w-4.5" />
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">共发起 {progress.probes_total} 次追问</div>
                  </div>
                </div>

                {/* Node Mastery & Bloom Breakdown */}
                <div className="grid gap-4 lg:grid-cols-12">
                  <div className="apple-card p-4 lg:col-span-7">
                    <h3 className="mb-3 text-[13.5px] font-semibold text-[var(--text-primary)]">知识点掌握分布</h3>
                    {progress.nodes.length === 0 ? (
                      <div className="py-6 text-center text-[12px] text-[var(--text-secondary)]">暂无知识点记录</div>
                    ) : (
                      <div className="space-y-3">
                        {progress.nodes.map((np) => {
                          const badge = STATUS_BADGE[np.status] || STATUS_BADGE.unstarted
                          return (
                            <div key={np.node_key} className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-[12.5px]">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="truncate font-medium text-[var(--text-primary)]">{np.title}</span>
                                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium ${badge.cls}`}>
                                    {badge.text}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="tabular-nums text-[12px] font-semibold text-[var(--text-primary)]">
                                    {np.mastery_pct}%
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuizFilter('all')
                                      setQuizNodeKey(np.node_key)
                                      setTab('quiz')
                                    }}
                                    className="text-[11px] text-[var(--accent)] hover:underline"
                                  >
                                    刷题
                                  </button>
                                </div>
                              </div>
                              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    np.status === 'mastered'
                                      ? 'bg-emerald-500'
                                      : np.status === 'weak'
                                        ? 'bg-rose-500'
                                        : 'bg-[var(--accent)]'
                                  }`}
                                  style={{ width: `${Math.max(4, np.mastery_pct)}%` }}
                                />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* Bloom & Daily Calendar Reminder */}
                  <div className="space-y-4 lg:col-span-5">
                    <div className="apple-card p-4">
                      <h3 className="mb-3 text-[13.5px] font-semibold text-[var(--text-primary)]">布鲁姆认知层级表现</h3>
                      <div className="space-y-2.5">
                        {progress.bloom_stats.map((b) => {
                          const pct = b.total > 0 ? Math.round((b.correct * 100) / b.total) : 0
                          const names = ['', 'L1 记忆', 'L2 理解', 'L3 应用', 'L4 分析']
                          return (
                            <div key={b.level} className="flex items-center gap-2.5 text-[12px]">
                              <span className="w-16 shrink-0 text-[var(--text-secondary)]">{names[b.level]}</span>
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                                <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="w-16 shrink-0 text-right tabular-nums text-[var(--text-secondary)]">
                                {b.correct}/{b.total}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    <div className="apple-card p-4">
                      <div className="mb-2 flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--text-primary)]">
                        <Bell className="h-4 w-4 text-[var(--accent)]" />
                        间隔复习日历提醒
                      </div>
                      <p className="mb-3 text-[11.5px] text-[var(--text-secondary)]">
                        接入 Kairo 定时日历，每天固定时间提醒复习到期卡片与错题。
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          type="time"
                          value={remindTime}
                          onChange={(e) => setRemindTime(e.target.value)}
                          className="apple-input px-2.5 py-1.5 text-[12px]"
                        />
                        <button
                          type="button"
                          onClick={() => void handleAddReminder()}
                          className="apple-btn-primary flex-1 py-1.5 text-[12px]"
                        >
                          设为每日提醒
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Interleaved Review Queue */}
                <div className="apple-card p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Shuffle className="h-4 w-4 text-[var(--accent)]" />
                      <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                        今日交错复习推荐（跨知识点混排）
                      </h3>
                    </div>
                    <Sparkles className="h-4 w-4 text-amber-500" />
                  </div>
                  {progress.interleaved_queue.length === 0 ? (
                    <div className="py-4 text-center text-[12px] text-[var(--text-secondary)]">
                      暂无待巩固错题或到期卡片，继续保持！
                    </div>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {progress.interleaved_queue.map((item) => (
                        <button
                          key={`${item.kind}:${item.id}`}
                          type="button"
                          onClick={() => {
                            if (item.kind === 'card') {
                              setTab('cards')
                            } else {
                              setQuizFilter('wrong')
                              setQuizNodeKey(item.node_key || '')
                              setTab('quiz')
                            }
                          }}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5 text-left transition hover:border-[var(--accent)]/50"
                        >
                          <div className="min-w-0">
                            <div className="text-[10.5px] font-medium text-[var(--accent)]">{item.reason}</div>
                            <div className="truncate text-[12px] font-medium text-[var(--text-primary)]">{item.prompt}</div>
                          </div>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
