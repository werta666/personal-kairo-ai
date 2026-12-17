import { useState } from 'react'
import { Play, Plus, Power, Timer, Trash2, Pencil, CalendarDays, CheckCircle2, AlertCircle } from 'lucide-react'
import { api, type RecurrenceRule, type ScheduledTask } from '../../lib/api'
import { describeRecurrence } from '../../lib/recurrence'
import { RecurrencePicker } from '../../components/RecurrencePicker'
import { useAppStore } from '../../store/useAppStore'

export function SchedulesView() {
  const { schedules, skills, reportGroups, refreshSchedules, refreshCalendar, refreshOutputs, pushToast } = useAppStore()
  const [editing, setEditing] = useState<Partial<ScheduledTask> | null>(null)
  const [targetType, setTargetType] = useState<'skill' | 'report_group'>('skill')
  const [runningId, setRunningId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const openCreate = () => {
    setTargetType('skill')
    setEditing({
      name: '',
      description: '',
      skill_id: skills[0]?.skill.id || '',
      report_group_id: undefined,
      recurrence: { type: 'daily', time: '09:00', weekdays: [1, 3, 5], day_of_month: 1 },
      cron_expr: '0 9 * * *',
      enabled: true,
      show_in_calendar: true,
    })
  }

  const openEdit = (t: ScheduledTask) => {
    setTargetType(t.report_group_id ? 'report_group' : 'skill')
    setEditing({ ...t })
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing) return
    if (!editing.name?.trim()) {
      pushToast({ title: '请填写任务名称', body: '', kind: 'warning' })
      return
    }
    setSaving(true)
    try {
      const payload: Partial<ScheduledTask> = {
        ...editing,
        name: editing.name.trim(),
        description: editing.description?.trim() || '',
        skill_id: targetType === 'skill' ? editing.skill_id || skills[0]?.skill.id || '' : '',
        report_group_id: targetType === 'report_group' ? editing.report_group_id || reportGroups[0]?.id : undefined,
      }
      await api.saveSchedule(payload)
      setEditing(null)
      await Promise.all([refreshSchedules(), refreshCalendar()])
      pushToast({ title: '定时任务已保存', body: payload.name || '', kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '请检查参数', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const runNow = async (t: ScheduledTask) => {
    setRunningId(t.id)
    try {
      const res = await api.runSchedule(t.id)
      await Promise.all([refreshSchedules(), refreshOutputs()])
      pushToast({
        title: `定时任务「${t.name}」执行完成`,
        body: res?.message || '已完成运行',
        kind: 'success',
      })
    } catch (err: any) {
      pushToast({ title: '执行失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setRunningId(null)
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 text-[26px] font-semibold tracking-tight">定时任务</h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            设定每日 / 每周 / 每月或自定义 Cron 周期，自动触发技能或报表产出组运行
          </p>
        </div>
        <button onClick={openCreate} className="apple-btn-primary flex items-center gap-1.5 px-3.5 py-2 text-[13px]">
          <Plus className="h-4 w-4" /> 新建定时任务
        </button>
      </div>

      {editing && (
        <form onSubmit={save} className="apple-card space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="m-0 text-[15px] font-semibold">{editing.id ? '编辑定时任务' : '新建定时任务'}</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setEditing(null)} className="apple-btn-secondary px-3 py-1.5 text-[12px]">
                取消
              </button>
              <button type="submit" disabled={saving} className="apple-btn-primary px-4 py-1.5 text-[12px]">
                {saving ? '保存中...' : '保存任务'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">任务名称</label>
              <input
                value={editing.name || ''}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder="例如：每周五自动生成销售复盘"
                className="apple-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">任务说明（可选）</label>
              <input
                value={editing.description || ''}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                placeholder="补充用途说明"
                className="apple-input w-full px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-xl bg-[var(--bg-canvas)] p-3.5">
            <div className="text-[12px] font-medium">1. 绑定执行目标</div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => setTargetType('skill')}
                  className={`rounded-md px-3 py-1 font-medium transition ${
                    targetType === 'skill' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  执行技能
                </button>
                <button
                  type="button"
                  onClick={() => setTargetType('report_group')}
                  className={`rounded-md px-3 py-1 font-medium transition ${
                    targetType === 'report_group' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  执行报表产出组
                </button>
              </div>

              {targetType === 'skill' ? (
                <select
                  value={editing.skill_id || skills[0]?.skill.id || ''}
                  onChange={(e) => setEditing({ ...editing, skill_id: e.target.value })}
                  className="apple-input min-w-[240px] flex-1 px-3 py-1.5 text-[13px]"
                >
                  {skills.length === 0 && <option value="">暂无可用技能</option>}
                  {skills.map((s) => (
                    <option key={s.skill.id} value={s.skill.id}>
                      {s.skill.name} ({s.skill.id})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={editing.report_group_id || reportGroups[0]?.id || ''}
                  onChange={(e) => setEditing({ ...editing, report_group_id: e.target.value })}
                  className="apple-input min-w-[240px] flex-1 px-3 py-1.5 text-[13px]"
                >
                  {reportGroups.length === 0 && <option value="">暂无可用报表产出组</option>}
                  {reportGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="space-y-2 rounded-xl bg-[var(--bg-canvas)] p-3.5">
            <div className="text-[12px] font-medium">2. 运行周期设定</div>
            <RecurrencePicker
              value={(editing.recurrence as RecurrenceRule) || { type: 'daily', time: '09:00' }}
              onChange={(recurrence) => setEditing({ ...editing, recurrence })}
              cronExpr={editing.cron_expr || ''}
              onCronExprChange={(cron_expr) => setEditing({ ...editing, cron_expr })}
            />
          </div>

          <div className="flex flex-wrap items-center gap-5 text-[12.5px]">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={editing.enabled ?? true}
                onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })}
              />
              创建后立即启用
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={editing.show_in_calendar ?? true}
                onChange={(e) => setEditing({ ...editing, show_in_calendar: e.target.checked })}
              />
              在「今日日历」中显示周期计划
            </label>
          </div>
        </form>
      )}

      <div className="space-y-3">
        {schedules.length === 0 ? (
          <div className="apple-card flex flex-col items-center gap-2 py-14 text-center">
            <Timer className="h-8 w-8 text-[var(--text-secondary)] opacity-45" />
            <div className="text-[14px] font-medium">暂无定时任务</div>
            <div className="text-[12px] text-[var(--text-secondary)]">点击右上角「新建定时任务」设定周期自动运行</div>
          </div>
        ) : (
          schedules.map((t) => {
            const boundSkill = skills.find((s) => s.skill.id === t.skill_id)?.skill
            const boundGroup = reportGroups.find((g) => g.id === t.report_group_id)
            return (
              <div key={t.id} className={`apple-card p-5 transition ${t.enabled ? '' : 'opacity-65'}`}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Timer className="h-4 w-4 text-[var(--accent)]" />
                      <span className="text-[15px] font-semibold">{t.name}</span>
                      <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                        {describeRecurrence(t.recurrence, t.cron_expr)}
                      </span>
                      {t.show_in_calendar && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
                          <CalendarDays className="h-3 w-3" /> 日历同步
                        </span>
                      )}
                    </div>
                    {t.description && <p className="m-0 text-[12.5px] text-[var(--text-secondary)]">{t.description}</p>}
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11.5px] text-[var(--text-secondary)]">
                      {boundSkill && (
                        <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-emerald-600 dark:text-emerald-400">
                          绑定技能：{boundSkill.name}
                        </span>
                      )}
                      {!boundSkill && t.skill_id && (
                        <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-amber-500">
                          绑定技能：{t.skill_id}
                        </span>
                      )}
                      {boundGroup && (
                        <span className="rounded-md bg-blue-500/10 px-2 py-0.5 text-blue-500">
                          绑定报表组：{boundGroup.name}
                        </span>
                      )}
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10.5px]">
                        {t.cron_expr}
                      </span>
                      {t.last_run_at && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          {t.last_status === 'failed' ? (
                            <AlertCircle className="h-3.5 w-3.5 text-red-500" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          )}
                          上次运行：{new Date(t.last_run_at).toLocaleString('zh-CN')}
                          {t.last_message ? ` · ${t.last_message}` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      onClick={async () => {
                        await api.toggleSchedule(t.id, !t.enabled)
                        await refreshSchedules()
                      }}
                      className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                    >
                      <Power className="h-3.5 w-3.5" /> {t.enabled ? '已启用' : '已暂停'}
                    </button>
                    <button
                      onClick={() => openEdit(t)}
                      className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                    >
                      <Pencil className="h-3.5 w-3.5" /> 编辑
                    </button>
                    <button
                      onClick={() => void runNow(t)}
                      disabled={runningId === t.id}
                      className="apple-btn-primary flex items-center gap-1 px-3 py-1.5 text-[12px]"
                    >
                      <Play className="h-3.5 w-3.5" /> {runningId === t.id ? '执行中...' : '立即运行'}
                    </button>
                    <button
                      onClick={async () => {
                        await api.deleteSchedule(t.id)
                        await Promise.all([refreshSchedules(), refreshCalendar()])
                        pushToast({ title: '已删除定时任务', body: t.name, kind: 'info' })
                      }}
                      title="删除"
                      className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
