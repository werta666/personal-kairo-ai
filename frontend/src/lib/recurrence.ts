import type { RecurrenceRule } from './api'

export const WEEKDAY_OPTIONS: { value: number; label: string; short: string }[] = [
  { value: 1, label: '周一', short: '一' },
  { value: 2, label: '周二', short: '二' },
  { value: 3, label: '周三', short: '三' },
  { value: 4, label: '周四', short: '四' },
  { value: 5, label: '周五', short: '五' },
  { value: 6, label: '周六', short: '六' },
  { value: 0, label: '周日', short: '日' },
]

export function describeRecurrence(rule?: RecurrenceRule | null, cronExpr?: string): string {
  if (!rule || rule.type === 'none') {
    return cronExpr ? `Cron: ${cronExpr}` : '单次'
  }
  const time = rule.time || '09:00'
  switch (rule.type) {
    case 'daily':
      return `每日 ${time}`
    case 'weekly': {
      const days = (rule.weekdays && rule.weekdays.length > 0 ? rule.weekdays : [1])
        .map((d) => WEEKDAY_OPTIONS.find((w) => w.value === d)?.label || `周${d}`)
        .join('、')
      return `每${days} ${time}`
    }
    case 'monthly':
      return `每月 ${rule.day_of_month || 1} 日 ${time}`
    case 'custom':
      return cronExpr ? `Cron: ${cronExpr}` : '自定义周期'
    default:
      return cronExpr ? `Cron: ${cronExpr}` : '单次'
  }
}

export function eventOccursOnDate(
  ev: { start_at?: string; recurrence?: RecurrenceRule; cron_expr?: string },
  year: number,
  monthZeroBased: number,
  day: number,
): boolean {
  const rec = ev.recurrence
  if (rec && rec.type && rec.type !== 'none') {
    const dt = new Date(year, monthZeroBased, day)
    if (rec.type === 'daily') return true
    if (rec.type === 'weekly') {
      const days = rec.weekdays && rec.weekdays.length > 0 ? rec.weekdays : [1]
      return days.includes(dt.getDay())
    }
    if (rec.type === 'monthly') {
      const target = rec.day_of_month || 1
      const lastDay = new Date(year, monthZeroBased + 1, 0).getDate()
      return day === Math.min(target, lastDay)
    }
  }
  if (ev.start_at) {
    const d = new Date(ev.start_at)
    return d.getFullYear() === year && d.getMonth() === monthZeroBased && d.getDate() === day
  }
  return false
}
