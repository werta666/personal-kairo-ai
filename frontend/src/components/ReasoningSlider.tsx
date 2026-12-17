import { type KeyboardEvent } from 'react'

export interface ReasoningTier {
  label: string
  value: string
}

export const DEFAULT_REASONING_TIERS: ReasoningTier[] = [
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' },
]

// 紧凑型推理等级选择器（macOS 分段控件风格）：
// 用简单的文字分段按钮替代此前的发光滑块，视觉更轻，符合模型配置的克制感。
export function ReasoningSlider({
  value,
  onChange,
  levels,
}: {
  value: string
  onChange: (next: string) => void
  levels?: ReasoningTier[]
  compact?: boolean
}) {
  const customTiers = (levels && levels.length > 0 ? levels : DEFAULT_REASONING_TIERS).filter(
    (l) => l.value !== 'off',
  )
  const stops: ReasoningTier[] = [
    { label: '关闭', value: 'off' },
    ...(customTiers.length > 0 ? customTiers : DEFAULT_REASONING_TIERS),
  ]

  let idx = stops.findIndex((s) => s.value === value || s.label === value)
  if (idx < 0) {
    idx = value && value !== 'off' ? Math.min(1, stops.length - 1) : 0
  }
  const current = stops[idx]

  // 支持键盘左右方向键切换档位，保持可访问性。
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault()
      onChange(stops[Math.min(stops.length - 1, idx + 1)].value)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault()
      onChange(stops[Math.max(0, idx - 1)].value)
    }
  }

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2">
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">推理等级</span>
        <span className="text-[11.5px] font-medium text-[var(--text-primary)]">{current.label}</span>
      </div>
      <div
        role="radiogroup"
        aria-label="推理等级"
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
      >
        {stops.map((s, i) => {
          const selected = i === idx
          return (
            <button
              key={`${s.value}-${i}`}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(s.value)}
              className={`flex-1 truncate rounded-md px-2 py-1 text-[11.5px] transition ${
                selected
                  ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {s.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
