import { useState, type ReactNode } from 'react'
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
  PanelBottom,
  PanelRight,
  Network,
} from 'lucide-react'
import type { ChatTelemetry, SessionTelemetrySummary, TeamRunState } from '../../lib/api'
import { MultiAgentFlowPanel } from './MultiAgentFlowPanel'

export type ObsTab = 'all' | 'trace' | 'trend' | 'team'

interface BarProps {
  items: ChatTelemetry[]
  summary: SessionTelemetrySummary | null
  streaming: boolean
  liveStatus: string
  modelLabel: string
  mode?: string
  liveTeamRun?: TeamRunState | null
  openTab: ObsTab | null
  onOpen: (tab: ObsTab) => void
}

type TipRow = { label: string; value: ReactNode }

// Hover card above a bar segment (pure CSS hover via .group > .kairo-tip).
function HoverTip({ rows, footer }: { rows: TipRow[]; footer: string }) {
  return (
    <div className="kairo-tip absolute bottom-full left-1/2 z-40 mb-2.5 w-64 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 p-3.5 text-left shadow-[var(--shadow-float)] backdrop-blur-md">
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-3 text-[12px]">
            <span className="text-[var(--text-secondary)]">{r.label}</span>
            <span className="font-semibold text-[var(--text-primary)] tabular-nums">{r.value}</span>
          </div>
        ))}
      </div>
      <div className="mt-2.5 border-t border-[var(--border-hairline)] pt-2 text-right text-[11px] text-[var(--text-secondary)]">{footer}</div>
    </div>
  )
}

export function AgentTelemetryBar({
  items,
  summary,
  streaming,
  liveStatus,
  modelLabel,
  mode,
  liveTeamRun,
  openTab,
  onOpen,
}: BarProps) {
  const latestTeamRun =
    (liveTeamRun && liveTeamRun.tasks.length > 0 ? liveTeamRun : null) ||
    [...items].reverse().find((r) => r.team_run && (r.team_run.tasks?.length || 0) > 0)?.team_run ||
    null
  const showTeamSegment = mode === 'team' || Boolean(latestTeamRun)
  const teamTasks = latestTeamRun?.tasks || []
  const teamDone = teamTasks.filter((t) => t.status === 'done').length
  const teamRunning = teamTasks.filter((t) => t.status === 'running').length
  const teamActive = streaming && (mode === 'team' || teamRunning > 0 || latestTeamRun?.stage === 'planning' || latestTeamRun?.stage === 'running')
  const teamLabel = teamTasks.length
    ? teamRunning > 0
      ? `协作 ${teamRunning}/${teamTasks.length} 并行`
      : latestTeamRun?.stage === 'synthesizing' && streaming
        ? `协作汇总 ${teamDone}/${teamTasks.length}`
        : `协作流 ${teamDone}/${teamTasks.length}`
    : '多 Agent 协作流'
  const rounds = summary?.rounds ?? 0
  const steps = summary?.total_steps ?? 0
  const tokPerSec = summary?.avg_tok_per_sec ?? 0
  const totalTokens = summary?.total_tokens ?? 0
  const promptTokens = summary?.prompt_tokens ?? 0
  const cachedTokens = summary?.cached_tokens ?? 0
  const newPromptTokens = Math.max(0, promptTokens - cachedTokens)
  const outputTokens = Math.max(0, totalTokens - promptTokens)
  const cacheRate = summary?.cache_hit_rate ?? 0
  const ctxWindow = summary?.context_window || 128000
  const ctxUsed = summary?.context_used ?? 0
  const ctxPct = Math.min(100, summary?.context_percent ?? 0)
  const errorCount = summary?.error_count ?? 0
  const hasErrors = errorCount > 0

  const latest = items[items.length - 1]
  const avgTTFT = items.length ? items.reduce((a, r) => a + r.ttft_ms, 0) / items.length : 0

  const radius = 6.5
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference - (ctxPct / 100) * circumference

  const statusText = streaming
    ? liveStatus.startsWith('tool:')
      ? `调用 ${liveStatus.slice(5)}`
      : liveStatus === 'streaming'
        ? '生成中'
        : liveStatus === 'context_compressed'
          ? '已自动压缩上下文'
          : '推理中'
    : hasErrors
      ? '有异常'
      : '就绪'

  const seg = (tab: ObsTab) =>
    `group relative flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition hover:bg-black/[0.05] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.07] ${
      openTab === tab ? 'bg-black/[0.06] text-[var(--text-primary)] dark:bg-white/[0.09]' : ''
    }`

  return (
    <div className="flex justify-center px-4 py-1.5 select-none">
      <div className="flex flex-wrap items-center gap-1 text-[11.5px] text-[var(--text-secondary)] tabular-nums">
        {/* Status */}
        <button type="button" onClick={() => onOpen('all')} className={seg('all')}>
          <span
            className={`h-2 w-2 rounded-full ${
              streaming ? 'animate-pulse bg-[var(--accent)]' : hasErrors ? 'bg-amber-500' : 'bg-emerald-500'
            }`}
          />
          <span className="font-medium text-[var(--text-primary)]">{statusText}</span>
          <HoverTip
            footer="点击查看核心全景"
            rows={[
              { label: '运行状态', value: statusText },
              { label: '当前模型', value: modelLabel },
              { label: '计量来源', value: latest ? (latest.usage_source === 'provider' ? '精确计量' : '本地估算') : '—' },
              { label: '异常次数', value: errorCount },
            ]}
          />
        </button>

        {/* Multi-Agent Collaboration Flow entry */}
        {showTeamSegment && (
          <button type="button" onClick={() => onOpen('team')} className={seg('team')}>
            <Network
              className={`h-3 w-3 ${
                teamActive ? 'animate-pulse text-[var(--accent)]' : teamTasks.length > 0 ? 'text-emerald-500' : 'text-[var(--accent)]'
              }`}
            />
            <span className="font-medium text-[var(--text-primary)]">{teamLabel}</span>
            <HoverTip
              footer="点击展开可视化协作流程图"
              rows={
                teamTasks.length > 0
                  ? [
                      { label: '协作阶段', value: latestTeamRun?.stage === 'done' ? '已完成' : teamRunning > 0 ? `${teamRunning} 并发运行中` : '已拆解' },
                      ...teamTasks.slice(0, 4).map((t) => ({
                        label: t.title,
                        value:
                          t.status === 'running'
                            ? t.current_tool || '运行中'
                            : t.status === 'done'
                              ? '已完成'
                              : t.status === 'error'
                                ? '异常'
                                : '待执行',
                      })),
                    ]
                  : [
                      { label: '协作模式', value: '规划 · 隔离并行 · 汇总' },
                      { label: '并发上限', value: '4 路独立子 Agent' },
                      { label: '上下文策略', value: '结论回传，防主对话膨胀' },
                    ]
              }
            />
          </button>
        )}

        {/* Rounds / steps / speed */}
        <button type="button" onClick={() => onOpen('trace')} className={seg('trace')}>
          <Clock className="h-3 w-3 opacity-75" />
          <span>
            {rounds} 轮 {steps} 步{tokPerSec > 0 ? ` · ${tokPerSec.toFixed(0)} tok/s` : ''}
          </span>
          <HoverTip
            footer="点击查看运作轨迹"
            rows={[
              { label: '对话轮次', value: `${rounds} 轮` },
              { label: '工具步数', value: `${steps} 步` },
              { label: '平均生成速度', value: `${tokPerSec.toFixed(0)} tok/s` },
              { label: '平均首字延迟', value: `${(avgTTFT / 1000).toFixed(2)}s` },
              { label: '最近一轮耗时', value: latest ? `${(latest.duration_ms / 1000).toFixed(2)}s` : '—' },
            ]}
          />
        </button>

        {/* Tokens & cache */}
        <button type="button" onClick={() => onOpen('trace')} className={seg('trace')}>
          <Database className="h-3 w-3 opacity-75" />
          <span>
            {formatTokens(totalTokens)} · 缓存 {cacheRate.toFixed(0)}%
          </span>
          <HoverTip
            footer="点击查看实时请求"
            rows={[
              { label: '累计 Token 消耗', value: `${formatTokens(totalTokens)} tok` },
              { label: '缓存命中', value: `${cacheRate.toFixed(0)}%` },
              { label: '缓存读写', value: `读缓存 ${formatTokens(cachedTokens)} · 新增 ${formatTokens(newPromptTokens)}` },
              { label: '输入 / 输出', value: `${formatTokens(promptTokens)} / ${formatTokens(outputTokens)}` },
            ]}
          />
        </button>

        {/* Context window ring */}
        <button type="button" onClick={() => onOpen('trend')} className={seg('trend')}>
          <svg width="15" height="15" viewBox="0 0 18 18" className="-rotate-90">
            <circle cx="9" cy="9" r={radius} fill="none" stroke="var(--border-hairline)" strokeWidth="2.4" />
            <circle
              cx="9"
              cy="9"
              r={radius}
              fill="none"
              stroke={ctxPct > 78 ? '#f59e0b' : 'var(--accent)'}
              strokeWidth="2.4"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              style={{ transition: 'stroke-dashoffset 600ms ease' }}
            />
          </svg>
          <span>{ctxPct.toFixed(ctxPct < 10 ? 1 : 0)}%</span>
          <HoverTip
            footer="点击查看当前会话"
            rows={[
              { label: '已用 / 上限', value: `${formatTokens(ctxUsed)} / ${formatTokens(ctxWindow)}` },
              { label: '剩余空间', value: formatTokens(Math.max(0, ctxWindow - ctxUsed)) },
              { label: '距压缩阈值 (78%)', value: formatTokens(Math.max(0, Math.round(ctxWindow * 0.78) - ctxUsed)) },
            ]}
          />
        </button>
      </div>
    </div>
  )
}

export function AgentObservabilityPanel({
  items,
  summary,
  streaming,
  liveTeamRun = null,
  initialTab = 'all',
  onClose,
  dock = 'bottom',
  onToggleDock,
}: {
  items: ChatTelemetry[]
  summary: SessionTelemetrySummary | null
  streaming: boolean
  liveTeamRun?: TeamRunState | null
  initialTab?: ObsTab
  onClose: () => void
  dock?: 'bottom' | 'right'
  onToggleDock?: () => void
}) {
  const [tab, setTab] = useState<ObsTab>(initialTab)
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

  const rightDock = dock === 'right'

  return (
    <div
      className={
        rightDock
          ? 'h-full overflow-y-auto bg-[var(--bg-surface)] px-4 py-4'
          : 'max-h-[58vh] overflow-y-auto bg-[var(--bg-chrome)] px-5 py-4'
      }
    >
      <div className={rightDock ? 'space-y-3.5' : 'mx-auto max-w-[820px] space-y-3.5'}>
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
            {(['all', 'team', 'trace', 'trend'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded-lg px-2.5 py-1 text-[11.5px] transition ${
                  tab === t
                    ? 'bg-[var(--accent)] font-medium text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t === 'all' ? '核心全景' : t === 'team' ? '协作流' : t === 'trace' ? '运作轨迹' : '上下文趋势'}
              </button>
            ))}
            {onToggleDock && (
              <button
                type="button"
                onClick={onToggleDock}
                title={rightDock ? '切换为底部弹出' : '停靠到右侧面板'}
                className="ml-1 rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                {rightDock ? <PanelBottom className="h-4 w-4" /> : <PanelRight className="h-4 w-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              title="关闭洞察面板"
              className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Multi-Agent Collaboration Flow */}
        {tab === 'team' && (
          <MultiAgentFlowPanel liveRun={liveTeamRun} items={items} streaming={streaming} rightDock={rightDock} />
        )}

        {/* Overview KPI + Multi-segment progress bar */}
        {(tab === 'all' || tab === 'trend') && (
          <div className="apple-card space-y-3.5 p-4">
            {/* Multi-segment bar */}
            <div>
              <div className="relative mb-1.5 h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  className="flex h-full overflow-hidden rounded-full transition-all duration-300"
                  style={{
                    width: `${ctxPct > 0 ? Math.min(100, ctxPct) : 0}%`,
                    minWidth: ctxUsed > 0 ? '6px' : undefined,
                  }}
                >
                  {segments.map((seg) => {
                    const pct = (seg.val / bdTotal) * 100
                    if (pct <= 0) return null
                    return (
                      <div
                        key={seg.key}
                        style={{ width: `${pct}%`, backgroundColor: seg.color }}
                        title={`${seg.label}: ${formatTokens(seg.val)}`}
                      />
                    )
                  })}
                </div>
                <div
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--text-secondary)]/45"
                  style={{ left: '78%' }}
                  title="自动压缩阈值 78%"
                />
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
            <div className={rightDock ? 'grid grid-cols-2 gap-2.5' : 'grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6'}>
              <MetricTile label="上下文占用" value={`${ctxPct.toFixed(1)}%`} sub={`${formatTokens(ctxUsed)} / ${formatTokens(ctxWindow)}`} />
              <MetricTile label="距压缩阈值" value={formatTokens(distToCompress)} sub="阈值 78%" />
              <MetricTile label="缓存命中率" value={`${(summary?.cache_hit_rate ?? 0).toFixed(1)}%`} sub={`命中 ${formatTokens(summary?.cached_tokens ?? 0)}`} />
              <MetricTile label="生成速度" value={`${(summary?.avg_tok_per_sec ?? 0).toFixed(0)} tok/s`} sub={`${summary?.rounds ?? 0} 轮请求`} />
              <MetricTile label="工具运作步数" value={`${summary?.total_steps ?? 0} 步`} sub={`累计消耗 ${formatTokens(summary?.total_tokens ?? 0)}`} />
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
        {(tab === 'all' || tab === 'trend') && items.length > 0 && (() => {
          const getRoundCtx = (r: ChatTelemetry) =>
            r.context_used && r.context_used > 0 ? r.context_used : r.prompt_tokens + r.completion_tokens
          const maxVal = Math.max(1, ...items.map(getRoundCtx))
          return (
            <div className="apple-card p-4">
              <div className="mb-2 flex items-center justify-between text-[12px] font-semibold">
                <span>轮次上下文增量趋势</span>
                <span className="text-[11px] font-normal text-[var(--text-secondary)] tabular-nums">窗口上限 {formatTokens(ctxWindow)}</span>
              </div>
              <div className="flex h-24 items-end gap-2 pt-2">
                {items.map((r) => {
                  const val = getRoundCtx(r)
                  const hPct = Math.max(12, Math.round((val / maxVal) * 100))
                  return (
                    <div key={r.id} className="group relative flex h-full flex-1 flex-col items-center justify-end gap-1">
                      <span className="text-[9.5px] text-[var(--text-secondary)] tabular-nums">{formatTokens(val)}</span>
                      <div className="flex w-full flex-1 items-end justify-center">
                        <div
                          style={{ height: `${hPct}%` }}
                          title={`R${r.round_index}: 上下文 ${formatTokens(val)} · 累计消耗 ${formatTokens(r.total_tokens)}`}
                          className="w-full max-w-[28px] rounded-t-md bg-[var(--accent)]/85 transition group-hover:bg-[var(--accent)]"
                        />
                      </div>
                      <span className="text-[10px] text-[var(--text-secondary)] tabular-nums">R{r.round_index}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })()}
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
