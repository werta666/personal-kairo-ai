import React from 'react'

export type EffortLevel = 'off' | 'low' | 'medium' | 'high'

const LEVELS: { value: EffortLevel; label: string; en: string }[] = [
  { value: 'off', label: '关闭', en: 'Off' },
  { value: 'low', label: '低', en: 'Low' },
  { value: 'medium', label: '中', en: 'Medium' },
  { value: 'high', label: '高', en: 'High' },
]

const GRADIENTS: Record<EffortLevel, string> = {
  off: 'linear-gradient(90deg, rgba(113,113,122,0.35) 0%, rgba(161,161,170,0.45) 100%)',
  low: 'linear-gradient(90deg, rgba(59,130,246,0.45) 0%, rgba(56,189,248,0.85) 100%)',
  medium: 'linear-gradient(90deg, rgba(79,70,229,0.5) 0%, rgba(139,92,246,0.92) 100%)',
  high: 'linear-gradient(90deg, rgba(91,33,182,0.58) 0%, rgba(147,51,234,0.92) 55%, rgba(192,132,252,0.96) 100%)',
}

const SPARKLES = [
  { left: '12%', top: '34%', size: 3 },
  { left: '24%', top: '65%', size: 2.5 },
  { left: '36%', top: '28%', size: 3 },
  { left: '48%', top: '56%', size: 3.5 },
  { left: '58%', top: '26%', size: 2.5 },
  { left: '68%', top: '68%', size: 3 },
  { left: '78%', top: '38%', size: 3.5 },
  { left: '86%', top: '60%', size: 2.5 },
]

export function ReasoningSlider({
  value,
  onChange,
  compact = false,
}: {
  value: string
  onChange: (next: EffortLevel) => void
  compact?: boolean
}) {
  const current: EffortLevel =
    value === 'off' || value === 'low' || value === 'medium' || value === 'high' ? value : 'medium'
  const idx = LEVELS.findIndex((l) => l.value === current)
  const pct = (idx / (LEVELS.length - 1)) * 100
  const meta = LEVELS[idx]

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const picked = Math.round(ratio * (LEVELS.length - 1))
    onChange(LEVELS[picked].value)
  }

  return (
    <div
      className={`rounded-2xl border border-purple-500/25 bg-[var(--bg-surface)] ${
        compact ? 'p-2.5' : 'p-3.5'
      }`}
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[12.5px] font-medium text-[var(--text-primary)]">推理等级</span>
        <span
          className={`text-[12px] font-semibold ${
            current === 'high'
              ? 'text-purple-400'
              : current === 'medium'
                ? 'text-indigo-400'
                : current === 'low'
                  ? 'text-sky-400'
                  : 'text-[var(--text-secondary)]'
          }`}
        >
          {meta.en} · {meta.label}
        </span>
      </div>

      {/* Codex-inspired glowing track with subtle starlight dots + smooth white pill thumb */}
      <div
        onClick={handleTrackClick}
        className={`relative cursor-pointer overflow-hidden rounded-full border border-white/15 bg-black/25 select-none ${
          compact ? 'h-8' : 'h-10'
        }`}
      >
        <div
          style={{
            width: `${Math.max(16, pct)}%`,
            background: GRADIENTS[current],
            boxShadow: current === 'off' ? 'none' : '0 0 22px rgba(147, 51, 234, 0.45)',
          }}
          className="absolute inset-y-0 left-0 rounded-full transition-all duration-300 ease-out"
        />

        {/* Starlight particles */}
        {current !== 'off' &&
          SPARKLES.map((sp, i) => (
            <span
              key={i}
              style={{
                left: sp.left,
                top: sp.top,
                width: sp.size,
                height: sp.size,
                opacity: i / SPARKLES.length <= idx / 3 ? 0.9 : 0.2,
              }}
              className="pointer-events-none absolute rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.95)] transition-opacity duration-300"
            />
          ))}

        {/* Rounded white thumb */}
        <div
          style={{
            left: `calc(${pct}% - ${pct === 0 ? 0 : pct === 100 ? (compact ? 28 : 36) : compact ? 14 : 18}px)`,
          }}
          className={`pointer-events-none absolute top-1 rounded-full bg-white shadow-[0_2px_10px_rgba(0,0,0,0.35)] transition-all duration-300 ease-out ${
            compact ? 'h-6 w-7' : 'h-8 w-9'
          }`}
        />
      </div>

      {/* Clickable 4-stop labels */}
      <div className="mt-1.5 flex justify-between px-1 text-[10.5px] text-[var(--text-secondary)]">
        {LEVELS.map((l) => (
          <button
            key={l.value}
            type="button"
            onClick={() => onChange(l.value)}
            className={`transition hover:text-[var(--text-primary)] ${
              l.value === current ? 'font-semibold text-[var(--text-primary)]' : ''
            }`}
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  )
}
