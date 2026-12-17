import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'

export interface ReasoningTier {
  label: string
  value: string
}

export const DEFAULT_REASONING_TIERS: ReasoningTier[] = [
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' },
]

// Palette stops based on normalized level intensity.
const PALETTE = {
  off: { stops: '#52525b, #71717a, #52525b', glow: 'rgba(161,161,170,0.0)', text: '#a1a1aa', speed: 0 },
  low: { stops: '#2563eb, #38bdf8, #60a5fa, #2563eb', glow: 'rgba(56,189,248,0.45)', text: '#7dd3fc', speed: 4.2 },
  medium: { stops: '#4338ca, #7c3aed, #a78bfa, #4338ca', glow: 'rgba(139,92,246,0.5)', text: '#a5b4fc', speed: 3 },
  high: { stops: '#6d28d9, #a855f7, #e879f9, #c084fc, #6d28d9', glow: 'rgba(192,132,252,0.6)', text: '#d8b4fe', speed: 1.8 },
}

function themeForIndex(i: number, total: number) {
  if (i <= 0 || total <= 1) return PALETTE.off
  const pos = i / (total - 1)
  if (pos <= 0.45) return PALETTE.low
  if (pos <= 0.78) return PALETTE.medium
  return PALETTE.high
}

// Fixed star field (percent positions) so stars do not jump between renders.
const STARS = Array.from({ length: 16 }, (_, i) => ({
  x: 4 + ((i * 37) % 92),
  y: 22 + ((i * 53) % 58),
  size: 1.5 + ((i * 7) % 3) * 0.7,
  delay: ((i * 0.37) % 2.4).toFixed(2),
}))

const THUMB = 34 // px

export function ReasoningSlider({
  value,
  onChange,
  levels,
  compact = false,
}: {
  value: string
  onChange: (next: string) => void
  levels?: ReasoningTier[]
  compact?: boolean
}) {
  const customTiers = (levels && levels.length > 0 ? levels : DEFAULT_REASONING_TIERS).filter(
    (l) => l.value !== 'off',
  )
  const stops: ReasoningTier[] = [{ label: '关闭', value: 'off' }, ...(customTiers.length > 0 ? customTiers : DEFAULT_REASONING_TIERS)]

  let idx = stops.findIndex((s) => s.value === value || s.label === value)
  if (idx < 0) {
    idx = value && value !== 'off' ? Math.min(1, stops.length - 1) : 0
  }
  const current = stops[idx].value

  const trackRef = useRef<HTMLDivElement>(null)
  const [dragPct, setDragPct] = useState<number | null>(null)
  const [popKey, setPopKey] = useState(0)

  const maxIdx = Math.max(1, stops.length - 1)
  const snappedPct = (idx / maxIdx) * 100
  const pct = dragPct ?? snappedPct
  const liveIdx = Math.max(0, Math.min(maxIdx, Math.round((pct / 100) * maxIdx)))
  const liveStop = stops[liveIdx]
  const live = liveStop.value
  const theme = themeForIndex(liveIdx, stops.length)

  useEffect(() => {
    setPopKey((k) => k + 1)
  }, [live])

  const pctFromClientX = (clientX: number) => {
    const el = trackRef.current
    if (!el) return pct
    const rect = el.getBoundingClientRect()
    const usable = Math.max(1, rect.width - THUMB)
    return Math.max(0, Math.min(100, ((clientX - rect.left - THUMB / 2) / usable) * 100))
  }

  const commit = (p: number) => {
    const picked = stops[Math.max(0, Math.min(maxIdx, Math.round((p / 100) * maxIdx)))].value
    setDragPct(null)
    if (picked !== current) onChange(picked)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragPct(pctFromClientX(e.clientX))
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragPct === null) return
    setDragPct(pctFromClientX(e.clientX))
  }
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (dragPct === null) return
    commit(pctFromClientX(e.clientX))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault()
      onChange(stops[Math.min(maxIdx, idx + 1)].value)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault()
      onChange(stops[Math.max(0, idx - 1)].value)
    }
  }

  const dragging = dragPct !== null
  const ease = dragging ? 'none' : 'all 420ms cubic-bezier(0.34, 1.56, 0.64, 1)'
  const h = compact ? 36 : 42
  const fillWidth = `calc((100% - ${THUMB}px) * ${pct / 100} + ${THUMB}px)`
  const thumbLeft = `calc((100% - ${THUMB}px) * ${pct / 100})`

  return (
    <div
      className={`rounded-2xl border bg-[var(--bg-surface)] transition-colors duration-500 ${compact ? 'p-2.5' : 'p-3.5'}`}
      style={{ borderColor: live === 'off' ? 'var(--border-hairline)' : theme.glow }}
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[12.5px] font-medium text-[var(--text-primary)]">推理等级</span>
        <span
          key={popKey}
          className="text-[12px] font-semibold tabular-nums"
          style={{ color: theme.text, animation: 'kairo-pop 360ms ease-out' }}
        >
          {liveStop.label === liveStop.value ? liveStop.label : `${liveStop.label} · ${liveStop.value}`}
        </span>
      </div>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={maxIdx}
        aria-valuenow={idx}
        aria-valuetext={stops[idx].label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDragPct(null)}
        onKeyDown={onKeyDown}
        style={{ height: h }}
        className="relative cursor-grab touch-none overflow-hidden rounded-full bg-black/30 shadow-[inset_0_1px_3px_rgba(0,0,0,0.45)] outline-none select-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50 active:cursor-grabbing"
      >
        {/* Flowing gradient fill */}
        <div
          className="absolute inset-y-0 left-0 overflow-hidden rounded-full"
          style={{
            width: fillWidth,
            transition: ease,
            background: `linear-gradient(90deg, ${theme.stops})`,
            backgroundSize: '200% 100%',
            animation: theme.speed ? `kairo-flow ${theme.speed}s linear infinite` : undefined,
            boxShadow: live === 'off' ? 'none' : `0 0 22px ${theme.glow}`,
            opacity: live === 'off' ? 0.55 : 1,
          }}
        >
          {/* Light sweep */}
          {live !== 'off' && (
            <span
              className="pointer-events-none absolute inset-y-0 w-1/3"
              style={{
                background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.28), transparent)',
                animation: `kairo-shimmer ${theme.speed + 0.8}s ease-in-out infinite`,
              }}
            />
          )}
        </div>

        {/* Twinkling star field: bright inside the fill, dim outside */}
        {STARS.map((s, i) => {
          const inside = s.x <= pct * 0.92 + 4
          const style: CSSProperties = {
            left: `${s.x}%`,
            top: `${s.y}%`,
            width: s.size,
            height: s.size,
            animation:
              live !== 'off' && inside
                ? `kairo-twinkle ${Math.max(1.1, theme.speed * 0.7)}s ease-in-out ${s.delay}s infinite`
                : undefined,
            opacity: live === 'off' ? 0.08 : inside ? undefined : 0.12,
          }
          return (
            <span
              key={i}
              style={style}
              className="pointer-events-none absolute rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]"
            />
          )
        })}

        {/* Thumb */}
        <div
          className="pointer-events-none absolute rounded-full bg-white"
          style={
            {
              left: thumbLeft,
              top: 3,
              width: THUMB,
              height: h - 6,
              transition: ease,
              transform: dragging ? 'scale(1.08)' : 'scale(1)',
              boxShadow: '0 2px 10px rgba(0,0,0,0.35)',
              '--glow': theme.glow,
              animation: live !== 'off' && !dragging ? 'kairo-breathe 2.4s ease-in-out infinite' : undefined,
            } as CSSProperties
          }
        />
      </div>

      <div className="mt-1.5 flex justify-between px-1 text-[10.5px] text-[var(--text-secondary)]">
        {stops.map((l, i) => (
          <button
            key={`${l.value}-${i}`}
            type="button"
            onClick={() => onChange(l.value)}
            className="max-w-[68px] truncate transition hover:text-[var(--text-primary)]"
            style={i === liveIdx ? { color: themeForIndex(i, stops.length).text, fontWeight: 600 } : undefined}
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  )
}
