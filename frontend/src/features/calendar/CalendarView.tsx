import { useMemo, useState } from 'react'
import {
  Plus,
  Check,
  Clock,
  Trash2,
  Calendar as CalIcon,
  Repeat,
  Bell,
  ChevronLeft,
  ChevronRight,
  FolderCheck,
  Download,
  ExternalLink,
  Timer,
} from 'lucide-react'
import { api, type CollectionTaskView, type RecurrenceRule } from '../../lib/api'
import { describeRecurrence, eventOccursOnDate } from '../../lib/recurrence'
import { RecurrencePicker } from '../../components/RecurrencePicker'
import { useAppStore } from '../../store/useAppStore'

function collectionCoversDay(cv: CollectionTaskView, year: number, monthZeroBased: number, day: number): boolean {
  const t = cv.task
  if (!t.enabled || !t.show_in_calendar) return false
  if (t.cycle_type === 'monthly') {
    const start = Math.max(1, t.window_start_day || 1)
    const end = Math.max(start, t.window_end_day || 25)
    return day >= start && day <= end
  }
  if (t.cycle_type === 'yearly') {
    return year === new Date().getFullYear()
  }
  if (t.cycle_type === 'custom' && t.start_date && t.end_date) {
    const pad = (n: number) => String(n).padStart(2, '0')
    const cur = `${year}-${pad(monthZeroBased + 1)}-${pad(day)}`
    return cur >= t.start_date && cur <= t.end_date
  }
  return false
}

export function CalendarView() {
  const {
    events,
    skills,
    schedules,
    collections,
    refreshCalendar,
    openOutput,
    setActiveNav,
    pushToast,
  } = useAppStore()

  const [viewMonth, setViewMonth] = useState(() => {
    const n = new Date()
    return new Date(n.getFullYear(), n.getMonth(), 1)
  })
  const [title, setTitle] = useState('')
  const [bindMode, setBindMode] = useState<'reminder' | 'skill_cron' | 'scheduled_task'>('reminder')
  const [recurrence, setRecurrence] = useState<RecurrenceRule>({
    type: 'none',
    time: '09:00',
    weekdays: [1],
    day_of_month: 1,
  })
  const [startAt, setStartAt] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000)
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  })
  const [skillID, setSkillID] = useState('')
  const [taskID, setTaskID] = useState('')
  const [notes, setNotes] = useState('')

  const now = new Date()
  const year = viewMonth.getFullYear()
  const month = viewMonth.getMonth()
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const activeEvents = useMemo(() => events.filter((e) => e.status === 'active'), [events])
  const doneEvents = useMemo(() => events.filter((e) => e.status === 'done'), [events])
  const calendarCollections = useMemo(
    () => collections.filter((c) => c.task.enabled && c.task.show_in_calendar),
    [collections],
  )
  const calendarSchedules = useMemo(
    () => schedules.filter((s) => s.enabled && s.show_in_calendar),
    [schedules],
  )

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    const isRecurring = recurrence.type !== 'none'
    const chosenSkillID = bindMode === 'skill_cron' ? skillID || skills[0]?.skill.id || '' : ''
    const chosenTaskID = bindMode === 'scheduled_task' ? taskID || schedules[0]?.id || undefined : undefined

    if (bindMode === 'skill_cron' && !chosenSkillID) {
      pushToast({ title: '请先在技能编排中创建一个技能', body: '', kind: 'warning' })
      return
    }
    if (bindMode === 'scheduled_task' && !chosenTaskID) {
      pushToast({ title: '请先创建一个定时任务', body: '', kind: 'warning' })
      return
    }

    try {
      await api.upsertCalendar({
        title: title.trim(),
        notes: notes.trim(),
        kind: bindMode,
        start_at: !isRecurring && startAt ? new Date(startAt).toISOString() : undefined,
        recurrence: bindMode === 'scheduled_task' ? { type: 'none' } : recurrence,
        skill_id: chosenSkillID,
        task_id: chosenTaskID,
        source_type: bindMode === 'scheduled_task' ? 'scheduled_task' : 'manual',
        status: 'active',
      })
      setTitle('')
      setNotes('')
      await refreshCalendar()
      pushToast({ title: '已加入工作日历', body: title.trim(), kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '创建失败', body: err?.message || '请重试', kind: 'warning' })
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-7">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="m-0 text-[26px] font-semibold tracking-tight">今日与工作日历</h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)] tabular-nums">
            {now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })} · 支持周期循环、绑定技能直跑与文件收集计划展示
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Left: Month grid + Collection plans + Create form */}
        <div className="space-y-5">
          <div className="apple-card p-4">
            <div className="mb-3 flex items-center justify-between text-[13px] font-semibold">
              <span className="flex items-center gap-1.5">
                <CalIcon className="h-4 w-4 text-[var(--accent)]" />
                {year} 年 {month + 1} 月
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setViewMonth(new Date(year, month - 1, 1))}
                  className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMonth(new Date(now.getFullYear(), now.getMonth(), 1))}
                  className="rounded-md px-1.5 py-0.5 text-[11px] font-normal text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                >
                  本月
                </button>
                <button
                  type="button"
                  onClick={() => setViewMonth(new Date(year, month + 1, 1))}
                  className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-[var(--text-secondary)]">
              {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
                <div key={d} className="py-1">{d}</div>
              ))}
              {Array.from({ length: firstDay }).map((_, i) => (
                <div key={`empty-${i}`} />
              ))}
              {Array.from({ length: daysInMonth }).map((_, idx) => {
                const day = idx + 1
                const isToday =
                  day === now.getDate() && month === now.getMonth() && year === now.getFullYear()
                const hasEv =
                  activeEvents.some((ev) => eventOccursOnDate(ev, year, month, day)) ||
                  calendarSchedules.some((s) => eventOccursOnDate({ recurrence: s.recurrence, cron_expr: s.cron_expr }, year, month, day))
                const inCollectionWindow = calendarCollections.some((cv) => collectionCoversDay(cv, year, month, day))
                return (
                  <div
                    key={day}
                    title={inCollectionWindow ? '文件收集计划时间段' : undefined}
                    className={`tabular-nums relative flex h-8 items-center justify-center rounded-lg text-[12px] ${
                      isToday
                        ? 'bg-[var(--accent)] font-semibold text-white'
                        : inCollectionWindow
                          ? 'bg-emerald-500/12 font-medium text-emerald-700 dark:text-emerald-300'
                          : 'hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {day}
                    {hasEv && !isToday && (
                      <span className="absolute bottom-1 h-1 w-1 rounded-full bg-[var(--accent)]" />
                    )}
                  </div>
                )
              })}
            </div>

            {calendarCollections.length > 0 && (
              <div className="mt-3 space-y-1.5 border-t border-[var(--border-hairline)] pt-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
                  <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <FolderCheck className="h-3.5 w-3.5" /> 本月文件收集计划
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveNav('collections')}
                    className="text-[var(--accent)] hover:underline"
                  >
                    管理
                  </button>
                </div>
                {calendarCollections.map((cv) => (
                  <button
                    key={cv.task.id}
                    type="button"
                    onClick={() => setActiveNav('collections')}
                    className="flex w-full items-center justify-between rounded-lg bg-[var(--bg-canvas)] px-2.5 py-1.5 text-left text-[11.5px] hover:bg-[var(--bg-subtle)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--text-primary)]">{cv.task.name}</div>
                      <div className="text-[10.5px] text-[var(--text-secondary)]">{cv.window_label}</div>
                    </div>
                    <span className={`ml-2 shrink-0 rounded-full px-2 py-0.5 text-[10.5px] tabular-nums ${
                      cv.is_complete ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500'
                    }`}>
                      {cv.completed_count}/{cv.total_count}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={create} className="apple-card space-y-3 p-4">
            <div className="text-[13px] font-semibold">新建日历 / 绑定定时任务</div>
            <div className="flex rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => setBindMode('reminder')}
                className={`flex-1 rounded-md py-1.5 font-medium transition ${
                  bindMode === 'reminder' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                }`}
              >
                工作提醒
              </button>
              <button
                type="button"
                onClick={() => setBindMode('skill_cron')}
                className={`flex-1 rounded-md py-1.5 font-medium transition ${
                  bindMode === 'skill_cron' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                }`}
              >
                直接绑定技能
              </button>
              <button
                type="button"
                onClick={() => setBindMode('scheduled_task')}
                className={`flex-1 rounded-md py-1.5 font-medium transition ${
                  bindMode === 'scheduled_task' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                }`}
              >
                绑定定时任务
              </button>
            </div>

            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                bindMode === 'reminder'
                  ? '例如：核对月度台账进度'
                  : bindMode === 'skill_cron'
                    ? '例如：每周五自动运行复盘技能'
                    : '例如：月初台账自动汇总'
              }
              className="apple-input w-full px-3 py-2 text-[13px]"
            />

            {bindMode === 'skill_cron' && (
              <select
                value={skillID || skills[0]?.skill.id || ''}
                onChange={(e) => setSkillID(e.target.value)}
                className="apple-input w-full px-3 py-2 text-[13px]"
              >
                {skills.length === 0 && <option value="">暂无可用技能</option>}
                {skills.map((s) => (
                  <option key={s.skill.id} value={s.skill.id}>
                    执行技能：{s.skill.name}
                  </option>
                ))}
              </select>
            )}

            {bindMode === 'scheduled_task' && (
              <select
                value={taskID || schedules[0]?.id || ''}
                onChange={(e) => setTaskID(e.target.value)}
                className="apple-input w-full px-3 py-2 text-[13px]"
              >
                {schedules.length === 0 && <option value="">暂无可用定时任务</option>}
                {schedules.map((t) => (
                  <option key={t.id} value={t.id}>
                    定时任务：{t.name} ({describeRecurrence(t.recurrence, t.cron_expr)})
                  </option>
                ))}
              </select>
            )}

            {bindMode !== 'scheduled_task' && (
              <div className="space-y-2 rounded-xl bg-[var(--bg-canvas)] p-3">
                <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">周期循环设定</div>
                <RecurrencePicker value={recurrence} onChange={setRecurrence} allowNone />
                {recurrence.type === 'none' && (
                  <input
                    type="datetime-local"
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="apple-input mt-1 w-full px-3 py-1.5 text-[12.5px] tabular-nums"
                  />
                )}
              </div>
            )}

            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="备注说明（可选）"
              className="apple-input w-full px-3 py-2 text-[12px]"
            />

            <button type="submit" className="apple-btn-primary flex w-full items-center justify-center gap-1.5 py-2 text-[13px]">
              <Plus className="h-4 w-4" /> 添加至日程
            </button>
          </form>
        </div>

        {/* Right: Active & Completed agenda */}
        <div className="space-y-4 lg:col-span-2">
          <div className="apple-card p-5">
            <h2 className="m-0 mb-3 text-[15px] font-semibold">进行中的提醒、定时调度与产出通知</h2>
            {activeEvents.length === 0 && calendarSchedules.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[var(--text-secondary)]">暂无待办，保持轻松节奏</div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {activeEvents.map((ev) => {
                  const outputId = ev.payload?.output_id as string | undefined
                  const outputFormat = (ev.payload?.output_format as string | undefined) || 'md'
                  const boundSkill = skills.find((s) => s.skill.id === ev.skill_id)?.skill
                  const boundTask = schedules.find((t) => t.id === ev.task_id)
                  const recLabel = describeRecurrence(ev.recurrence, ev.cron_expr)
                  return (
                    <div key={ev.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                      <div className="flex items-start gap-3">
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                          {ev.kind === 'skill_cron' || ev.kind === 'scheduled_task' ? (
                            <Repeat className="h-3.5 w-3.5" />
                          ) : (
                            <Bell className="h-3.5 w-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[14px] font-medium">{ev.title}</div>
                          {ev.notes && <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{ev.notes}</div>}
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
                            {ev.start_at && (!ev.recurrence || ev.recurrence.type === 'none') && (
                              <span>时间：{new Date(ev.start_at).toLocaleString('zh-CN')}</span>
                            )}
                            {(ev.recurrence?.type && ev.recurrence.type !== 'none') || ev.cron_expr ? (
                              <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5">{recLabel}</span>
                            ) : null}
                            {ev.skill_id && (
                              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-600 dark:text-emerald-400">
                                绑定技能：{boundSkill?.name || ev.skill_id}
                              </span>
                            )}
                            {boundTask && (
                              <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-blue-500">
                                关联任务：{boundTask.name}
                              </span>
                            )}
                            {outputId && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openOutput(outputId)}
                                  className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)] hover:opacity-85"
                                >
                                  <ExternalLink className="h-3 w-3" /> 点击跳转产物
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const url = await api.getOutputDownloadUrl(outputId, outputFormat)
                                    window.open(url, '_blank')
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-0.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                                >
                                  <Download className="h-3 w-3" /> 下载
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          onClick={async () => {
                            await api.snoozeCalendar(ev.id, 15)
                            await refreshCalendar()
                          }}
                          title="延后 15 分钟"
                          className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                        >
                          <Clock className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={async () => {
                            await api.completeCalendar(ev.id)
                            await refreshCalendar()
                          }}
                          title="标记完成"
                          className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-500/10"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          onClick={async () => {
                            await api.deleteCalendar(ev.id)
                            await refreshCalendar()
                          }}
                          title="删除"
                          className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}

                {calendarSchedules.map((st) => (
                  <div key={`sched-${st.id}`} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--accent)]">
                        <Timer className="h-3.5 w-3.5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 text-[13.5px] font-medium">
                          <span>{st.name}</span>
                          <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] text-[var(--accent)]">
                            {describeRecurrence(st.recurrence, st.cron_expr)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                          来自「定时任务」同步日程 · {st.skill_id ? `技能 ${st.skill_id}` : '报表产出组'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveNav('schedules')}
                      className="text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                    >
                      去管理 →
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {doneEvents.length > 0 && (
            <div className="apple-card p-5 opacity-80">
              <h3 className="m-0 mb-3 text-[13px] font-semibold text-[var(--text-secondary)]">已完成 ({doneEvents.length})</h3>
              <div className="space-y-2">
                {doneEvents.slice(0, 6).map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between text-[13px] text-[var(--text-secondary)]">
                    <span className="line-through">{ev.title}</span>
                    <button
                      onClick={async () => {
                        await api.deleteCalendar(ev.id)
                        await refreshCalendar()
                      }}
                      className="text-[11px] hover:text-red-500"
                    >
                      清除
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
