import { useMemo, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FilePenLine,
  GitBranch,
  Globe,
  Layers,
  Loader2,
  Network,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react'
import type { ChatTelemetry, TeamRunState, TeamTaskRun } from '../../lib/api'

const ROLE_META: Record<string, { label: string; dot: string; badge: string }> = {
  researcher: {
    label: '资料调研员',
    dot: 'bg-sky-500',
    badge: 'bg-sky-500/12 text-sky-400',
  },
  reader: {
    label: '文档分析员',
    dot: 'bg-indigo-500',
    badge: 'bg-indigo-500/12 text-indigo-400',
  },
  writer: {
    label: '方案撰稿员',
    dot: 'bg-violet-500',
    badge: 'bg-violet-500/12 text-violet-400',
  },
  reviewer: {
    label: '质量审校员',
    dot: 'bg-amber-500',
    badge: 'bg-amber-500/12 text-amber-400',
  },
  general: {
    label: '综合协作者',
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-500/12 text-emerald-400',
  },
}

const STAGE_LABEL: Record<string, string> = {
  planning: '主控规划拆解中',
  running: '子 Agent 隔离并行中',
  synthesizing: '主控校验汇总中',
  done: '协作已完成',
  error: '协作存在异常',
}

function RoleIcon({ role }: { role: string }) {
  switch (role) {
    case 'researcher':
      return <Globe className="h-3.5 w-3.5" />
    case 'reader':
      return <BookOpen className="h-3.5 w-3.5" />
    case 'writer':
      return <FilePenLine className="h-3.5 w-3.5" />
    case 'reviewer':
      return <ShieldCheck className="h-3.5 w-3.5" />
    default:
      return <Sparkles className="h-3.5 w-3.5" />
  }
}

function formatTok(n?: number): string {
  if (!n || n <= 0) return '0'
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
  return String(n)
}

function formatMs(ms?: number): string {
  if (!ms || ms <= 0) return '—'
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`
  return `${ms}ms`
}

interface Props {
  liveRun: TeamRunState | null
  items: ChatTelemetry[]
  streaming: boolean
  rightDock?: boolean
}

export function MultiAgentFlowPanel({ liveRun, items, streaming, rightDock = false }: Props) {
  const historyRuns = useMemo(
    () => items.filter((r) => r.team_run && (r.team_run.tasks?.length || 0) > 0),
    [items],
  )
  const [selectedRound, setSelectedRound] = useState<'live' | number>('live')
  const [expandedTaskID, setExpandedTaskID] = useState<string | null>(null)

  const activeRun: TeamRunState | null = useMemo(() => {
    if (selectedRound === 'live') {
      if (liveRun && liveRun.tasks.length > 0) return liveRun
      const last = historyRuns[historyRuns.length - 1]
      return last?.team_run || liveRun || null
    }
    const found = historyRuns.find((r) => r.round_index === selectedRound)
    return found?.team_run || liveRun || null
  }, [selectedRound, liveRun, historyRuns])

  const groupedWaves = useMemo(() => {
    if (!activeRun || activeRun.tasks.length === 0) return [] as { key: string; label: string; tasks: TeamTaskRun[] }[]
    const byWave = new Map<number, TeamTaskRun[]>()
    for (const t of activeRun.tasks) {
      const w = t.wave && t.wave > 0 ? t.wave : 0
      const list = byWave.get(w) || []
      list.push(t)
      byWave.set(w, list)
    }
    const keys = [...byWave.keys()].sort((a, b) => {
      if (a === 0) return 1
      if (b === 0) return -1
      return a - b
    })
    return keys.map((k) => ({
      key: `wave-${k}`,
      label: k > 0 ? `第 ${k} 批并行执行` : '待派发子任务',
      tasks: byWave.get(k) || [],
    }))
  }, [activeRun])

  if (!activeRun || activeRun.tasks.length === 0) {
    return (
      <div className="apple-card space-y-4 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold">
            <Network className="h-4 w-4 text-[var(--accent)]" />
            <span>多 Agent 隔离协作工作流</span>
          </div>
          <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
            {streaming ? '规划拆解中...' : '待触发'}
          </span>
        </div>

        <div className={`grid gap-2.5 ${rightDock ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
          {[
            {
              step: '01',
              title: '主控规划拆解',
              desc: 'Lead 分析复杂目标，拆出独立子任务与依赖顺序',
            },
            {
              step: '02',
              title: '子 Agent 隔离并行',
              desc: '最多 4 个独立上下文并发调研/分析/起草，只回传结论',
            },
            {
              step: '03',
              title: '统一审校交付',
              desc: 'Lead 校验口径、综合各路结论并统一输出交付文件',
            },
          ].map((s) => (
            <div
              key={s.step}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent)] tabular-nums">
                <span>STAGE {s.step}</span>
              </div>
              <div className="mt-1 text-[12.5px] font-semibold text-[var(--text-primary)]">{s.title}</div>
              <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">{s.desc}</div>
            </div>
          ))}
        </div>

        <div className="text-[11px] text-[var(--text-secondary)]">
          选择「多 Agent 协作」模式发送复杂问题后，这里会实时展示每个子 Agent 的并行进度、工具轨迹与回传结论。
        </div>
      </div>
    )
  }

  const tasks = activeRun.tasks
  const doneCount = tasks.filter((t) => t.status === 'done').length
  const runningCount = tasks.filter((t) => t.status === 'running').length
  const errCount = tasks.filter((t) => t.status === 'error').length
  const stageText = STAGE_LABEL[activeRun.stage] || activeRun.stage

  return (
    <div className="space-y-3">
      {/* Historical round switcher if session has multiple multi-agent rounds */}
      {historyRuns.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[var(--text-secondary)]">协作记录：</span>
          {liveRun && liveRun.tasks.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedRound('live')}
              className={`rounded-lg px-2 py-0.5 transition ${
                selectedRound === 'live'
                  ? 'bg-[var(--accent)] font-medium text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              最新
            </button>
          )}
          {[...historyRuns].reverse().map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedRound(r.round_index)}
              className={`rounded-lg px-2 py-0.5 tabular-nums transition ${
                selectedRound === r.round_index
                  ? 'bg-[var(--accent)] font-medium text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              R{r.round_index} ({r.team_run?.tasks.length || 0} 子任务)
            </button>
          ))}
        </div>
      )}

      {/* Stage 1: Lead Planner Node */}
      <div className="apple-card p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <Network className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[12.5px] font-semibold">阶段 1 · 主控规划拆解（Lead）</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    activeRun.stage === 'done'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : activeRun.stage === 'error'
                        ? 'bg-amber-500/15 text-amber-400'
                        : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  }`}
                >
                  {stageText}
                </span>
              </div>
              {activeRun.goal && (
                <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-secondary)]">{activeRun.goal}</div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3 text-[11px] text-[var(--text-secondary)] tabular-nums">
            <span>
              进度 {doneCount}/{tasks.length}
              {runningCount > 0 ? ` · ${runningCount} 并行` : ''}
              {errCount > 0 ? ` · ${errCount} 异常` : ''}
            </span>
            {activeRun.total_tokens ? <span>子任务 {formatTok(activeRun.total_tokens)} tok</span> : null}
            {activeRun.duration_ms ? <span>{formatMs(activeRun.duration_ms)}</span> : null}
          </div>
        </div>
      </div>

      {/* Connector */}
      <div className="flex justify-center">
        <div className="h-3.5 w-px bg-[var(--border-hairline)]" />
      </div>

      {/* Stage 2: Parallel Subagent Waves */}
      <div className="space-y-3">
        {groupedWaves.map((wave) => (
          <div key={wave.key} className="space-y-2">
            <div className="flex items-center justify-between px-1 text-[11px] text-[var(--text-secondary)]">
              <span className="flex items-center gap-1.5 font-medium">
                <Layers className="h-3 w-3 text-[var(--accent)]" />
                {wave.label}（{wave.tasks.length} 个隔离子 Agent）
              </span>
              <span className="text-[10.5px]">点击卡片查看目标与结论</span>
            </div>

            <div className={`grid gap-2.5 ${rightDock ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'}`}>
              {wave.tasks.map((task) => {
                const roleMeta = ROLE_META[task.role] || ROLE_META.general
                const isOpen = expandedTaskID === task.id
                const isRunning = task.status === 'running'
                const isDone = task.status === 'done'
                const isErr = task.status === 'error'
                return (
                  <div
                    key={task.id}
                    className={`rounded-2xl border bg-[var(--bg-surface)] transition ${
                      isRunning
                        ? 'border-[var(--accent)]/60 shadow-[0_0_0_1px_rgba(76,141,255,0.16)]'
                        : isErr
                          ? 'border-amber-500/45'
                          : 'border-[var(--border-hairline)] hover:border-[var(--accent)]/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedTaskID(isOpen ? null : task.id)}
                      className="w-full p-3 text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${roleMeta.badge}`}>
                            <RoleIcon role={task.role} />
                            {roleMeta.label}
                          </span>
                          <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-secondary)]">
                            {task.context_mode === 'fork' ? '分叉缓存' : '隔离'}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {isRunning ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                          ) : isDone ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                          ) : isErr ? (
                            <AlertCircle className="h-3.5 w-3.5 text-amber-500" />
                          ) : (
                            <Clock className="h-3.5 w-3.5 text-[var(--text-secondary)]/60" />
                          )}
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                          )}
                        </div>
                      </div>

                      <div className="mt-2 truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                        {task.title}
                      </div>

                      <div className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {isRunning && task.current_tool
                          ? `正在调用 ${task.current_tool}...`
                          : task.summary || task.error || task.goal || '等待执行...'}
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-secondary)] tabular-nums">
                        <span className="flex items-center gap-1 truncate">
                          {task.current_tool ? (
                            <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                              <Wrench className="h-2.5 w-2.5 animate-pulse" />
                              {task.current_tool}
                            </span>
                          ) : (task.tools?.length || 0) > 0 ? (
                            <span>{task.tools!.length} 次工具调用</span>
                          ) : (
                            <span>{isDone ? '纯推理产出' : isRunning ? '思考中...' : '排队中'}</span>
                          )}
                        </span>
                        <span className="shrink-0">
                          {formatMs(task.duration_ms)}
                          {task.total_tokens ? ` · ${formatTok(task.total_tokens)}` : ''}
                        </span>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="space-y-2 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/70 px-3 py-2.5 text-[11px]">
                        <div>
                          <div className="font-medium text-[var(--text-secondary)]">分配目标</div>
                          <div className="mt-0.5 whitespace-pre-wrap leading-relaxed text-[var(--text-primary)]">
                            {task.goal || '—'}
                          </div>
                        </div>

                        {(task.depends_on?.length || 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[var(--text-secondary)]">依赖：</span>
                            {task.depends_on!.map((dep) => (
                              <span key={dep} className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px]">
                                {dep}
                              </span>
                            ))}
                          </div>
                        )}

                        {(task.tools?.length || 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[var(--text-secondary)]">工具：</span>
                            {task.tools!.map((tl, idx) => (
                              <span
                                key={`${tl}-${idx}`}
                                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px]"
                              >
                                {tl}
                              </span>
                            ))}
                          </div>
                        )}

                        {task.summary && (
                          <div>
                            <div className="font-medium text-emerald-500">回传结论摘要</div>
                            <div className="mt-0.5 whitespace-pre-wrap leading-relaxed text-[var(--text-primary)]">
                              {task.summary}
                            </div>
                          </div>
                        )}

                        {task.error && (
                          <div className="rounded-lg bg-amber-500/10 px-2 py-1 text-amber-400">
                            异常：{task.error}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Connector */}
      <div className="flex justify-center">
        <div className="h-3.5 w-px bg-[var(--border-hairline)]" />
      </div>

      {/* Stage 3: Lead Synthesis Node */}
      <div className="apple-card flex items-center justify-between gap-3 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--text-primary)]">
            <GitBranch className="h-3.5 w-3.5" />
          </span>
          <div>
            <div className="text-[12.5px] font-semibold">阶段 3 · 结论汇总与最终交付（Lead）</div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              {activeRun.stage === 'done'
                ? '已综合各隔离子 Agent 结论完成输出（文件落盘由主控单点执行，无写冲突）'
                : activeRun.stage === 'synthesizing'
                  ? '正在校验各路结论一致性并整合最终回复...'
                  : activeRun.stage === 'error'
                    ? '部分环节异常，已尽可能整合可用结论'
                    : '等待并行子任务回传结论后统一汇总'}
            </div>
          </div>
        </div>
        <span className="shrink-0 text-[11px] font-medium text-[var(--text-secondary)]">
          {activeRun.stage === 'done' ? (
            <span className="text-emerald-500">已完成</span>
          ) : activeRun.stage === 'synthesizing' ? (
            <span className="text-[var(--accent)]">汇总中...</span>
          ) : (
            '等待中'
          )}
        </span>
      </div>
    </div>
  )
}
