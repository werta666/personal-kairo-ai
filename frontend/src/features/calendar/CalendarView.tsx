import { useMemo, useState } from 'react'
import { Plus, Check, Clock, Trash2, Calendar as CalIcon, Repeat, Bell } from 'lucide-react'
import { api } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

export function CalendarView() {
  const { events, skills, refreshCalendar, pushToast } = useAppStore()
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<'reminder' | 'skill_cron'>('reminder')
  const [startAt, setStartAt] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000)
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  })
  const [cronExpr, setCronExpr] = useState('0 17 * * 5')
  const [skillID, setSkillID] = useState('')
  const [notes, setNotes] = useState('')

  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth()
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const activeEvents = useMemo(() => events.filter((e) => e.status === 'active'), [events])
  const doneEvents = useMemo(() => events.filter((e) => e.status === 'done'), [events])

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    try {
      await api.upsertCalendar({
        title: title.trim(),
        notes: notes.trim(),
        kind,
        start_at: kind === 'reminder' && startAt ? new Date(startAt).toISOString() : undefined,
        cron_expr: kind === 'skill_cron' ? cronExpr.trim() : '',
        skill_id: kind === 'skill_cron' ? skillID || skills[0]?.skill.id || '' : '',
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
            {now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })} · 到点通知并联动 Skill 定时检查
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Left: Month grid + Create form */}
        <div className="space-y-5">
          <div className="apple-card p-4">
            <div className="mb-3 flex items-center justify-between text-[13px] font-semibold">
              <span className="flex items-center gap-1.5">
                <CalIcon className="h-4 w-4 text-[var(--accent)]" />
                {year} 年 {month + 1} 月
              </span>
              <span className="text-[11px] font-normal text-[var(--text-secondary)] tabular-nums">{activeEvents.length} 项待办</span>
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
                const isToday = day === now.getDate()
                const hasEv = activeEvents.some((ev) => ev.start_at && new Date(ev.start_at).getDate() === day && new Date(ev.start_at).getMonth() === month)
                return (
                  <div
                    key={day}
                    className={`tabular-nums relative flex h-8 items-center justify-center rounded-lg text-[12px] ${
                      isToday ? 'bg-[var(--accent)] font-semibold text-white' : 'hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    {day}
                    {hasEv && !isToday && <span className="absolute bottom-1 h-1 w-1 rounded-full bg-[var(--accent)]" />}
                  </div>
                )
              })}
            </div>
          </div>

          <form onSubmit={create} className="apple-card space-y-3 p-4">
            <div className="text-[13px] font-semibold">新建提醒 / 定时任务</div>
            <div className="flex rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => setKind('reminder')}
                className={`flex-1 rounded-md py-1.5 font-medium transition ${
                  kind === 'reminder' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                }`}
              >
                人工干活提醒
              </button>
              <button
                type="button"
                onClick={() => setKind('skill_cron')}
                className={`flex-1 rounded-md py-1.5 font-medium transition ${
                  kind === 'skill_cron' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                }`}
              >
                Skill 定时触发
              </button>
            </div>

            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={kind === 'reminder' ? '例如：下午 4 点整理月度销售表' : '例如：每周五自动检查并生成周报'}
              className="apple-input w-full px-3 py-2 text-[13px]"
            />

            {kind === 'reminder' ? (
              <input
                type="datetime-local"
                value={startAt}
                onChange={(e) => setStartAt(e.target.value)}
                className="apple-input w-full px-3 py-2 text-[13px] tabular-nums"
              />
            ) : (
              <div className="space-y-2">
                <input
                  value={cronExpr}
                  onChange={(e) => setCronExpr(e.target.value)}
                  placeholder="Cron 表达式，如 0 17 * * 5"
                  className="apple-input w-full px-3 py-2 text-[13px] tabular-nums"
                />
                <select
                  value={skillID || skills[0]?.skill.id || ''}
                  onChange={(e) => setSkillID(e.target.value)}
                  className="apple-input w-full px-3 py-2 text-[13px]"
                >
                  {skills.map((s) => (
                    <option key={s.skill.id} value={s.skill.id}>
                      联动 Skill：{s.skill.name}
                    </option>
                  ))}
                </select>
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
            <h2 className="m-0 mb-3 text-[15px] font-semibold">进行中的提醒与定时调度</h2>
            {activeEvents.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[var(--text-secondary)]">暂无待办，保持轻松节奏</div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {activeEvents.map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                        {ev.kind === 'skill_cron' ? <Repeat className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
                      </div>
                      <div>
                        <div className="text-[14px] font-medium">{ev.title}</div>
                        {ev.notes && <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{ev.notes}</div>}
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
                          {ev.start_at && <span>时间：{new Date(ev.start_at).toLocaleString('zh-CN')}</span>}
                          {ev.cron_expr && <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5">Cron: {ev.cron_expr}</span>}
                          {ev.skill_id && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-600 dark:text-emerald-400">Skill: {ev.skill_id}</span>}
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
