import type { RecurrenceRule } from '../lib/api'
import { WEEKDAY_OPTIONS } from '../lib/recurrence'

interface Props {
  value: RecurrenceRule
  onChange: (next: RecurrenceRule) => void
  allowNone?: boolean
  cronExpr?: string
  onCronExprChange?: (expr: string) => void
}

export function RecurrencePicker({ value, onChange, allowNone = false, cronExpr = '', onCronExprChange }: Props) {
  const mode = value?.type || (allowNone ? 'none' : 'daily')
  const time = value?.time || '09:00'
  const weekdays = value?.weekdays || [1]
  const dayOfMonth = value?.day_of_month || 1

  const setType = (type: RecurrenceRule['type']) => {
    onChange({
      type,
      time,
      weekdays: type === 'weekly' && weekdays.length === 0 ? [1] : weekdays,
      day_of_month: type === 'monthly' && !value?.day_of_month ? 1 : dayOfMonth,
    })
  }

  const toggleWeekday = (wd: number) => {
    const exists = weekdays.includes(wd)
    const next = exists ? weekdays.filter((d) => d !== wd) : [...weekdays, wd]
    onChange({ ...value, type: 'weekly', time, weekdays: next.length > 0 ? next : [wd] })
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5 text-[12px]">
        {allowNone && (
          <button
            type="button"
            onClick={() => setType('none')}
            className={`rounded-lg px-2.5 py-1 font-medium transition ${
              mode === 'none'
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            单次
          </button>
        )}
        {(
          [
            ['daily', '每日'],
            ['weekly', '每周'],
            ['monthly', '每月'],
            ...(onCronExprChange ? [['custom', '自定义 Cron']] : []),
          ] as [RecurrenceRule['type'], string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setType(k)}
            className={`rounded-lg px-2.5 py-1 font-medium transition ${
              mode === k
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode !== 'none' && mode !== 'custom' && (
        <div className="flex flex-wrap items-center gap-3">
          {mode === 'weekly' && (
            <div className="flex items-center gap-1">
              {WEEKDAY_OPTIONS.map((w) => {
                const active = weekdays.includes(w.value)
                return (
                  <button
                    key={w.value}
                    type="button"
                    onClick={() => toggleWeekday(w.value)}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg text-[11.5px] font-medium transition ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/40'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {w.short}
                  </button>
                )
              })}
            </div>
          )}

          {mode === 'monthly' && (
            <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
              每月第
              <input
                type="number"
                min={1}
                max={31}
                value={dayOfMonth}
                onChange={(e) =>
                  onChange({
                    ...value,
                    type: 'monthly',
                    time,
                    day_of_month: Math.min(31, Math.max(1, Number(e.target.value) || 1)),
                  })
                }
                className="apple-input w-16 px-2 py-1 text-center text-[12px] tabular-nums"
              />
              日
            </label>
          )}

          <label className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
            执行时间
            <input
              type="time"
              value={time}
              onChange={(e) => onChange({ ...value, type: mode, time: e.target.value || '09:00' })}
              className="apple-input px-2.5 py-1 text-[12px] tabular-nums"
            />
          </label>
        </div>
      )}

      {mode === 'custom' && onCronExprChange && (
        <input
          value={cronExpr}
          onChange={(e) => onCronExprChange(e.target.value)}
          placeholder="标准 5 段 Cron 表达式，例如 0 9 * * 1-5"
          className="apple-input w-full px-3 py-1.5 font-mono text-[12px]"
        />
      )}
    </div>
  )
}
