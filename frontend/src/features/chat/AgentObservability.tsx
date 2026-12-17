import { useState } from 'react'
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'
import type { ChatTelemetry, SessionTelemetrySummary } from '../../lib/api'

interface BarProps {
  summary: SessionTelemetrySummary | null
  streaming: boolean
  liveStatus: string
  expanded: boolean
  onToggle: () => void
}

export function AgentTelemetryBar({ summary, streaming, liveStatus, expanded, onToggle }: BarProps) {
  const rounds = summary?.rounds ?? 0
  const steps = summary?.total_steps ?? 0
  const tokPerSec = summary?.avg_tok_per_sec ?? 0
  const totalTokens = summary?.total_tokens ?? 0
  const cacheRate = summary?.cache_hit_rate ?? 0
  const ctxPct = Math.min(100, summary?.context_percent ?? 0)
  const hasErrors = (summary?.error_count ?? 0) > 0

  const radius = 6.5
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference - (ctxPct / 100) * circumference

  const statusText = streaming
    ? liveStatus.startsWith('tool:')
      ? `调用 ${liveStatus.slice(5)}`
      : liveStatus === 'streaming'
        ? '输出中'
        : '推理中'
    : hasErrors
      ? '有异常'
      : '就绪'

  return (
    <div className="flex justify-center border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-1.5 select-none">
      <button
        type="button"
        onClick={onToggle}
        title="点击展开或收起 Agent 运行洞察面板"
        className="flex flex-wrap items-center gap-3 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1 text-[11.5px] text-[var(--text-secondary)] shadow-2xs transition hover:border-[var(--accent)]/40 hover:text-[var(--text-primary)] tabular-nums"
      >
        <span className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
          <span
            className={`h-2 w-2 rounded-full ${
              streaming ? 'animate-pulse bg-[var(--accent)]' : hasErrors ? 'bg-amber-500' : 'bg-emerald-500'
            }`}
          />
          {statusText}
        </span>

        <span className="h-3 w-[1px] bg-[var(--border-hairline)]" />

        <span className="flex items-center gap-1.5">
          <Clock className="h-3 w-3 opacity-75" />
          <span>
            {rounds} 轮 {steps} 步
          </span>
          {tokPerSec > 0 && <span>· {tokPerSec.toFixed(0)} tok/s</span>}
        </span>

        <span className="h-3 w-[1px] bg-[var(--border-hairline)]" />

        <span className="flex items-center gap-1.5">
          <Database className="h-3 w-3 opacity-75" />
          <span>{formatTokens(totalTokens)} tok</span>
          <span>· 缓存 {cacheRate.toFixed(0)}%</span>
        </span>

        <span className="h-3 w-[1px] bg-[var(--border-hairline)]" />

        <span className="flex items-center gap-1.5">
          <svg width="16" height="16" viewBox="0 0 18 18" className="-rotate-90">
            <circle
              cx="9"
              cy="9"
              r={radius}
              fill="none"
              stroke="var(--border-hairline)"
              strokeWidth="2.2"
            />
            <circle
              cx="9"
              cy="9"
              r={radius}
              fill="none"
              stroke={ctxPct > 80 ? '#f59e0b' : 'var(--accent)'}
              strokeWidth="2.2"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
            />
          </svg>
          <span>{ctxPct.toFixed(1)}%</span>
        </span>

        <span className="text-[10.5px] text-[var(--accent)]">{expanded ? '收起洞察' : '运作洞察'}</span>
      </button>
    </div>
  )
}

export function AgentObservabilityPanel({
  items,
  summary,
  streaming,
  onClose,
}: {
  items: ChatTelemetry[]
  summary: SessionTelemetrySummary | null
  streaming: boolean
  onClose: () => void
}) {
  const [tab, setTab] = useState<'all' | 'trace' | 'trend'>('all')
  const [expandedRound, setExpandedRound] = useState<number | null>(null)

  const latest = items[items.length - 1]
  const ctxWindow = summary?.context_window || 128000
  const ctxUsed = summary?.context_used || 0
  const ctxPct = Math.min(100, summary?.context_percent || 0)
  const thresholdTokens = Math.round(ctxWindow * 0.78)
  const distToCompress = Math.max(0, thresholdTokens - ctxUsed)

  const bd = latest?.breakdown || { system: 0, tools: 0, skills: 0, history: 0, tool_outputs: 0 }
  const bdTotal = Math.max(1, bd.system + bd.tools + bd.skills + bd.history + bd.tool_outputs)

  const segments = [
    { key: 'system', label: '系统提示', val: bd.system, color: '#64748b' },
    { key: 'tools', label: '工具定义', val: bd.tools, color: '#6366f1' },
    { key: 'skills', label: '技能说明', val: bd.skills, color: '#a855f7' },
    { key: 'history', label: '对话历史', val: bd.history, color: '#4c8dff' },
    { key: 'tool_outputs', label: '工具返回', val: bd.tool_outputs, color: '#f59e0b' },
  ]

  return (
    <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-chrome)] px-5 py-4">
      <div className="mx-auto max-w-[820px] space-y-3.5">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 text-[13px] font-semibold">
              <Activity className="h-4 w-4 text-[var(--accent)]" />
              Agent 运行与上下文洞察
            </span>
            <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
              {streaming ? '实时运行中' : '会话就绪'}
            </span>
            {latest && (
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] text-[var(--accent)]">
                {latest.usage_source === 'provider' ? '精确计量' : '本地估算'} · {latest.model_name || 'default'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {(['all', 'trace', 'trend'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded-lg px-2.5 py-1 text-[11.5px] transition ${
                  tab === t
                    ? 'bg-[var(--accent)] font-medium text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t === 'all' ? '核心全景' : t === 'trace' ? '运作轨迹' : '上下文趋势'}
              </button>
            ))}
            <button
              onClick={onClose}
              className="ml-1 rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Overview KPI + Multi-segment progress bar */}
        {(tab === 'all' || tab === 'trend') && (
          <div className="apple-card space-y-3.5 p-4">
            {/* Multi-segment bar */}
            <div>
              <div className="mb-1.5 flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                {segments.map((seg) => {
                  const pct = (seg.val / Math.max(bdTotal, ctxWindow * 0.2)) * 100
                  if (pct <= 0) return null
                  return (
                    <div
                      key={seg.key}
                      style={{ width: `${Math.min(100, pct)}%`, backgroundColor: seg.color }}
                      title={`${seg.label}: ${formatTokens(seg.val)}`}
                    />
                  )
                })}
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-[var(--text-secondary)] tabular-nums">
                {segments.map((seg) => (
                  <span key={seg.key} className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: seg.color }} />
                    {seg.label} {formatTokens(seg.val)}
                  </span>
                ))}
              </div>
            </div>

            {/* 6 Apple KPI tiles */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <MetricTile label="上下文占用" value={`${ctxPct.toFixed(1)}%`} sub={`${formatTokens(ctxUsed)} / ${formatTokens(ctxWindow)}`} />
              <MetricTile label="距压缩阈值" value={formatTokens(distToCompress)} sub="阈值 78%" />
              <MetricTile label="缓存命中率" value={`${(summary?.cache_hit_rate ?? 0).toFixed(1)}%`} sub={`命中 ${formatTokens(summary?.cached_tokens ?? 0)}`} />
              <MetricTile label="生成速度" value={`${(summary?.avg_tok_per_sec ?? 0).toFixed(0)} tok/s`} sub={`${summary?.rounds ?? 0} 轮请求`} />
              <MetricTile label="工具运作步数" value={`${summary?.total_steps ?? 0} 步`} sub={`总计 ${formatTokens(summary?.total_tokens ?? 0)}`} />
              <MetricTile label="异常与错误" value={`${summary?.error_count ?? 0}`} sub={summary?.error_count ? '查看轨迹详情' : '运行正常'} />
            </div>
          </div>
        )}

        {/* Request Timeline & Tool Trace */}
        {(tab === 'all' || tab === 'trace') && (
          <div className="apple-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5 text-[12px] font-semibold">
              <span className="flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
                请求明细与 Agent 工具轨迹
              </span>
              <span className="text-[11px] font-normal text-[var(--text-secondary)]">点击单行展开 Eino 工具调用步骤</span>
            </div>

            <div className="max-h-52 overflow-y-auto divide-y divide-[var(--border-hairline)] text-[12px] tabular-nums">
              {items.length === 0 ? (
                <div className="py-6 text-center text-[var(--text-secondary)]">发送第一条消息后，这里将展示每轮 Token 与工具执行轨迹</div>
              ) : (
                [...items].reverse().map((row) => {
                  const hitRate = row.prompt_tokens > 0 ? (row.cached_tokens / row.prompt_tokens) * 100 : 0
                  const isOpen = expandedRound === row.round_index
                  return (
                    <div key={row.id}>
                      <button
                        type="button"
                        onClick={() => setExpandedRound(isOpen ? null : row.round_index)}
                        className="flex w-full items-center justify-between px-4 py-2 text-left hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="flex items-center gap-2.5">
                          {isOpen ? <ChevronDown className="h-3.5 w-3.5 opacity-60" /> : <ChevronRight className="h-3.5 w-3.5 opacity-60" />}
                          <span className="font-semibold">R{row.round_index}</span>
                          {row.status === 'ok' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <AlertCircle className="h-3.5 w-3.5 text-amber-500" />
                          )}
                          <span className="text-[var(--text-secondary)]">{row.tool_steps} 工具步</span>
                        </div>
                        <div className="flex items-center gap-4 text-[11.5px] text-[var(--text-secondary)]">
                          <span>命中 {hitRate.toFixed(0)}%</span>
                          <span>输出 {formatTokens(row.completion_tokens)}</span>
                          <span>首字 {(row.ttft_ms / 1000).toFixed(2)}s</span>
                          <span>耗时 {(row.duration_ms / 1000).toFixed(2)}s</span>
                        </div>
                      </button>

                      {isOpen && (
                        <div className="space-y-1.5 bg-[var(--bg-canvas)] px-8 py-2.5 text-[11.5px]">
                          {(row.trace || []).length === 0 ? (
                            <div className="text-[var(--text-secondary)]">本轮直接生成回复，未调用外部工具。</div>
                          ) : (
                            row.trace.map((st, idx) => (
                              <div key={idx} className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5">
                                <div className="min-w-0">
                                  <span className="font-medium text-[var(--accent)]">{st.name}</span>
                                  {st.summary && <div className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">{st.summary}</div>}
                                </div>
                                <span className="shrink-0 text-[var(--text-secondary)]">{st.duration_ms}ms</span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        )}

        {/* Context trend stacked bars */}
        {(tab === 'all' || tab === 'trend') && items.length > 0 && (
          <div className="apple-card p-4">
            <div className="mb-2 flex items-center justify-between text-[12px] font-semibold">
              <span>轮次上下文增量趋势</span>
              <span className="text-[11px] font-normal text-[var(--text-secondary)] tabular-nums">窗口上限 {formatTokens(ctxWindow)}</span>
            </div>
            <div className="flex h-20 items-end gap-1.5 pt-2">
              {items.map((r) => {
                const maxVal = Math.max(1, ...items.map((x) => x.total_tokens))
                const hPct = Math.max(10, Math.round((r.total_tokens / maxVal) * 100))
                return (
                  <div key={r.id} className="group relative flex flex-1 flex-col items-center gap-1">
                    <div
                      style={{ height: `${hPct}%` }}
                      title={`R${r.round_index}: ${formatTokens(r.total_tokens)} tok`}
                      className="w-full max-w-[26px] rounded-t-md bg-[var(--accent)]/85 transition group-hover:bg-[var(--accent)]"
                    />
                    <span className="text-[10px] text-[var(--text-secondary)] tabular-nums">R{r.round_index}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function MetricTile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2">
      <div className="text-[11px] text-[var(--text-secondary)]">{label}</div>
      <div className="mt-0.5 text-[16px] font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="mt-0.5 truncate text-[10.5px] text-[var(--text-secondary)] tabular-nums">{sub}</div>
    </div>
  )
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}
