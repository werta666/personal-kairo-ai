import { useEffect, useMemo, useRef, useState } from 'react'
import { Link2, Network, Plus, Minus, RotateCcw, ArrowUpRight } from 'lucide-react'
import type { GraphData } from '../../lib/api'

interface Point {
  x: number
  y: number
}

interface Ring {
  cx: number
  cy: number
  rx: number
  ry: number
}

type LayoutMode = 'topology' | 'focus' | 'ring'

interface ViewState {
  x: number
  y: number
  k: number
}

const W = 980
const H = 580

const LAYOUT_OPTIONS: { value: LayoutMode; label: string }[] = [
  { value: 'topology', label: '层级拓扑' },
  { value: 'focus', label: '焦点排列' },
  { value: 'ring', label: '环形分布' },
]

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

// 估算节点胶囊宽度（中文按 11px、英文数字按 6.2px 粗略计算）。
function pillWidth(title: string): number {
  let units = 0
  for (const ch of title) units += /[\u4e00-\u9fff]/.test(ch) ? 11 : 6.2
  return Math.min(160, Math.max(62, Math.round(units + 34)))
}

// 关系图谱：轻量 SVG 拓扑图，支持层级/焦点/环形三种布局、滚轮缩放与拖拽平移。
export function VaultGraph({
  graph,
  onSelectTitle,
}: {
  graph: GraphData
  onSelectTitle: (title: string) => void
}) {
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('topology')
  const [focusId, setFocusId] = useState<string>('')
  const [selectedId, setSelectedId] = useState<string>('')
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [view, setView] = useState<ViewState>({ x: 0, y: 0, k: 1 })
  const [dragging, setDragging] = useState(false)

  const svgRef = useRef<SVGSVGElement | null>(null)
  const viewRef = useRef<ViewState>({ x: 0, y: 0, k: 1 })
  const rafRef = useRef<number | null>(null)
  const panRef = useRef<{ clientX: number; clientY: number; vx: number; vy: number } | null>(null)

  const nodes = useMemo(() => graph.nodes || [], [graph.nodes])
  const edges = useMemo(() => graph.edges || [], [graph.edges])

  // 节流视图更新，避免滚轮/拖拽高频触发 React 重渲染导致鼠标卡顿。
  const applyView = (updater: (v: ViewState) => ViewState) => {
    viewRef.current = updater(viewRef.current)
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        setView(viewRef.current)
      })
    }
  }

  const resetView = () => {
    const v = { x: 0, y: 0, k: 1 }
    viewRef.current = v
    setView(v)
  }

  useEffect(() => {
    resetView()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutMode])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  // 原生非 passive wheel 监听：滚轮以鼠标位置为中心缩放画布。
  const hasNodes = nodes.length > 0
  useEffect(() => {
    const el = svgRef.current
    if (!el || !hasNodes) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return
      const px = ((e.clientX - rect.left) / rect.width) * W
      const py = ((e.clientY - rect.top) / rect.height) * H
      const factor = e.deltaY < 0 ? 1.12 : 0.9
      applyView((v) => {
        const k = clamp(v.k * factor, 0.35, 2.6)
        const worldX = (px - v.x) / v.k
        const worldY = (py - v.y) / v.k
        return { k, x: px - worldX * k, y: py - worldY * k }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasNodes])

  const zoomBy = (factor: number) => {
    const cx = W / 2
    const cy = H / 2
    applyView((v) => {
      const k = clamp(v.k * factor, 0.35, 2.6)
      const worldX = (cx - v.x) / v.k
      const worldY = (cy - v.y) / v.k
      return { k, x: cx - worldX * k, y: cy - worldY * k }
    })
  }

  const layout = useMemo(() => {
    const coords = new Map<string, Point>()
    const rings: Ring[] = []
    if (nodes.length === 0) return { coords, rings, hubId: '' }

    if (layoutMode === 'ring') {
      // 环形分布：按引用数从高到低排列，节点多时分成内外两环
      const sorted = [...nodes].sort((a, b) => (b.deg || 0) - (a.deg || 0))
      if (sorted.length === 1) {
        coords.set(sorted[0].id, { x: W / 2, y: H / 2 })
        return { coords, rings, hubId: sorted[0].id }
      }
      const twoRings = sorted.length > 12
      const innerCount = twoRings ? Math.ceil(sorted.length * 0.36) : sorted.length
      const placeRing = (list: typeof sorted, rx: number, ry: number, offset: number) => {
        rings.push({ cx: W / 2, cy: H / 2, rx, ry })
        list.forEach((node, i) => {
          const angle = -Math.PI / 2 + offset + (i / list.length) * Math.PI * 2
          coords.set(node.id, {
            x: W / 2 + Math.cos(angle) * rx,
            y: H / 2 + Math.sin(angle) * ry,
          })
        })
      }
      if (twoRings) {
        placeRing(sorted.slice(0, innerCount), W * 0.24, H * 0.22, 0)
        placeRing(sorted.slice(innerCount), W * 0.42, H * 0.39, 0.3)
      } else {
        placeRing(sorted, W * 0.36, H * 0.34, 0)
      }
      return { coords, rings, hubId: sorted[0].id }
    }

    // 构建邻接表与连通分量
    const adj = new Map<string, Set<string>>()
    for (const n of nodes) adj.set(n.id, new Set())
    for (const e of edges) {
      if (adj.has(e.source) && adj.has(e.target)) {
        adj.get(e.source)!.add(e.target)
        adj.get(e.target)!.add(e.source)
      }
    }
    const visited = new Set<string>()
    const comps: string[][] = []
    for (const n of nodes) {
      if (visited.has(n.id)) continue
      const queue = [n.id]
      visited.add(n.id)
      const comp: string[] = []
      while (queue.length > 0) {
        const cur = queue.shift()!
        comp.push(cur)
        for (const nb of adj.get(cur) || []) {
          if (!visited.has(nb)) {
            visited.add(nb)
            queue.push(nb)
          }
        }
      }
      comps.push(comp)
    }
    comps.sort((a, b) => b.length - a.length)

    const degreeOf = (id: string) => adj.get(id)?.size || 0

    // 在一个区域内按 BFS 层级做放射布局：startId 作为中心，各层排成椭圆环
    const placeCluster = (
      comp: string[],
      cx: number,
      cy: number,
      maxRx: number,
      maxRy: number,
      recordRings: boolean,
      startOverride: string,
    ) => {
      if (comp.length === 1) {
        coords.set(comp[0], { x: cx, y: cy })
        return comp[0]
      }
      const start =
        startOverride && comp.includes(startOverride)
          ? startOverride
          : [...comp].sort((a, b) => degreeOf(b) - degreeOf(a))[0]
      const level = new Map<string, number>()
      level.set(start, 0)
      const queue = [start]
      while (queue.length > 0) {
        const cur = queue.shift()!
        const lv = level.get(cur)!
        for (const nb of adj.get(cur) || []) {
          if (comp.includes(nb) && !level.has(nb)) {
            level.set(nb, lv + 1)
            queue.push(nb)
          }
        }
      }
      const byLevel = new Map<number, string[]>()
      for (const id of comp) {
        const lv = level.get(id) ?? 1
        if (!byLevel.has(lv)) byLevel.set(lv, [])
        byLevel.get(lv)!.push(id)
      }
      const maxLevel = Math.max(...byLevel.keys())
      coords.set(start, { x: cx, y: cy })
      let prev = 0
      for (let lv = 1; lv <= maxLevel; lv++) {
        const list = byLevel.get(lv) || []
        if (list.length === 0) continue
        const need = Math.max(118 + (lv - 1) * 82, (list.length * 140) / (2 * Math.PI))
        const rx = Math.min(maxRx, Math.max(prev + 66, need))
        const ry = Math.min(maxRy, Math.max(76, rx * 0.66))
        if (recordRings) rings.push({ cx, cy, rx, ry })
        const offset = -Math.PI / 2 + (lv % 2 === 0 ? 0.26 : -0.12)
        list.forEach((id, i) => {
          const angle = offset + (i / list.length) * Math.PI * 2
          coords.set(id, {
            x: cx + Math.cos(angle) * rx,
            y: cy + Math.sin(angle) * ry,
          })
        })
        prev = rx
      }
      return start
    }

    // 焦点排列：优先把选中节点所在网络/focusId 作为中心网络
    const focusComp =
      layoutMode === 'focus' && focusId ? comps.find((c) => c.includes(focusId)) || null : null
    const main = focusComp || comps[0]
    const leftovers = comps.filter((c) => c !== main)
    let hubId = ''

    if (leftovers.length === 0) {
      hubId = placeCluster(
        main,
        W / 2,
        H / 2,
        W * 0.4,
        H * 0.37,
        true,
        layoutMode === 'focus' ? focusId : '',
      )
    } else {
      const leftoverCount = leftovers.reduce((sum, c) => sum + c.length, 0)
      if (main.length >= nodes.length * 0.5 && leftoverCount <= 12) {
        const rows = leftoverCount > 6 ? 2 : 1
        const bandH = rows * 50
        const topH = H - bandH - 22
        hubId = placeCluster(
          main,
          W / 2,
          topH / 2 + 4,
          W * 0.4,
          topH * 0.37,
          true,
          layoutMode === 'focus' ? focusId : '',
        )
        let idx = 0
        const perRow = Math.ceil(leftoverCount / rows)
        for (const comp of leftovers) {
          for (const id of comp) {
            const row = Math.floor(idx / perRow)
            const col = idx % perRow
            const countInRow = Math.min(perRow, leftoverCount - row * perRow)
            coords.set(id, {
              x: (W * (col + 1)) / (countInRow + 1),
              y: topH + 26 + row * 50,
            })
            idx++
          }
        }
      } else {
        const cols = Math.ceil(Math.sqrt(comps.length))
        const rows = Math.ceil(comps.length / cols)
        const cw = W / cols
        const ch = H / rows
        // 焦点/主网络放到第一个格子，其余按网格排布
        const ordered = [main, ...leftovers]
        ordered.forEach((comp, i) => {
          const col = i % cols
          const row = Math.floor(i / cols)
          const start = placeCluster(
            comp,
            col * cw + cw / 2,
            row * ch + ch / 2,
            cw * 0.38,
            ch * 0.32,
            i === 0,
            i === 0 && layoutMode === 'focus' ? focusId : '',
          )
          if (i === 0) hubId = start
        })
      }
    }
    return { coords, rings, hubId }
  }, [graph, layoutMode, focusId, nodes, edges])

  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedId) || null, [nodes, selectedId])

  const activeId = hoverId || selectedId || null
  const activeNeighbors = useMemo(() => {
    if (!activeId) return null
    const set = new Set<string>([activeId])
    for (const e of edges) {
      if (e.source === activeId) set.add(e.target)
      if (e.target === activeId) set.add(e.source)
    }
    return set
  }, [activeId, edges])

  // 画布拖拽平移
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('[data-graph-node]')) return
    const el = svgRef.current
    if (!el) return
    panRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      vx: viewRef.current.x,
      vy: viewRef.current.y,
    }
    el.setPointerCapture(e.pointerId)
    setDragging(true)
  }

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pan = panRef.current
    const el = svgRef.current
    if (!pan || !el) return
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    const dx = ((e.clientX - pan.clientX) / rect.width) * W
    const dy = ((e.clientY - pan.clientY) / rect.height) * H
    applyView((v) => ({ ...v, x: pan.vx + dx, y: pan.vy + dy }))
  }

  const endPan = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!panRef.current) return
    panRef.current = null
    try {
      svgRef.current?.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    setDragging(false)
  }

  const handleNodeClick = (node: { id: string; path?: string; title: string }) => {
    setSelectedId(node.id)
    if (layoutMode === 'focus') {
      if (focusId !== node.id) setFocusId(node.id)
      else onSelectTitle(node.path || node.title)
    }
  }

  const openSelected = () => {
    if (selectedNode) onSelectTitle(selectedNode.path || selectedNode.title)
  }

  const dense = nodes.length > 120

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]">
      {/* 标题栏 */}
      <div className="border-b border-[var(--border-hairline)] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Network className="h-4 w-4" />
            </span>
            <div>
              <h2 className="m-0 text-[13.5px] font-semibold tracking-tight">记忆双链拓扑</h2>
              <p className="mb-0 mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                {layoutMode === 'focus'
                  ? '单击节点设为中心并重新排列 · 滚轮缩放 · 拖拽平移'
                  : '单击选中 · 双击打开笔记 · 滚轮缩放 · 拖拽平移'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-0.5 rounded-xl bg-[var(--bg-subtle)] p-0.5 text-[10.5px] font-medium">
            {LAYOUT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setLayoutMode(opt.value)}
                className={`rounded-lg px-2 py-1 transition-colors ${
                  layoutMode === opt.value
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[10.5px] text-[var(--text-secondary)] tabular-nums">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[var(--accent)]" /> 已有笔记
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full border border-dashed border-[var(--text-secondary)]" /> 待建引用
          </span>
          <span>
            {nodes.length} 节点 · {edges.length} 关联
          </span>
          {layoutMode === 'focus' && (
            <span className="text-[var(--accent)]">
              {focusId ? `当前焦点：${nodes.find((n) => n.id === focusId)?.title || '未知'}` : '点击任意节点作为焦点'}
            </span>
          )}
        </div>
      </div>

      {/* 画布 */}
      <div className="relative min-h-0 flex-1 bg-[var(--bg-canvas)]">
        {nodes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-[var(--text-secondary)]">
            <Link2 className="h-7 w-7 opacity-35" />
            <span className="text-[12px]">暂无笔记双链，在记忆笔记里输入 [[标题]] 即可建立关系</span>
          </div>
        ) : (
          <>
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              className={`h-full w-full touch-none select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endPan}
              onPointerCancel={endPan}
            >
              <defs>
                <pattern id="kairo-graph-dots" width="24" height="24" patternUnits="userSpaceOnUse">
                  <circle cx="1.2" cy="1.2" r="1.1" fill="var(--border-hairline)" />
                </pattern>
              </defs>
              <rect width={W} height={H} fill="url(#kairo-graph-dots)" opacity="0.55" />

              <g transform={`translate(${view.x}, ${view.y}) scale(${view.k})`}>
                {/* 环形参考线 */}
                {layout.rings.map((r, i) => (
                  <ellipse
                    key={i}
                    cx={r.cx}
                    cy={r.cy}
                    rx={r.rx}
                    ry={r.ry}
                    fill="none"
                    stroke="var(--border-hairline)"
                    strokeDasharray="4 6"
                    opacity={0.55}
                  />
                ))}

                {/* 连线 */}
                {edges.map((e, i) => {
                  const s = layout.coords.get(e.source)
                  const t = layout.coords.get(e.target)
                  if (!s || !t) return null
                  const mx = (s.x + t.x) / 2
                  const my = (s.y + t.y) / 2
                  const dx = t.x - s.x
                  const dy = t.y - s.y
                  const norm = Math.max(1, Math.sqrt(dx * dx + dy * dy))
                  const bend = (i % 2 === 0 ? 1 : -1) * Math.min(20, norm * 0.08)
                  const cx = mx + (-dy / norm) * bend
                  const cy = my + (dx / norm) * bend
                  const linked = activeId !== null && (e.source === activeId || e.target === activeId)
                  return (
                    <path
                      key={`${e.source}-${e.target}-${i}`}
                      d={`M ${s.x} ${s.y} Q ${cx} ${cy} ${t.x} ${t.y}`}
                      fill="none"
                      stroke={linked ? 'var(--accent)' : 'var(--text-secondary)'}
                      strokeOpacity={activeId ? (linked ? 0.72 : 0.09) : 0.22}
                      strokeWidth={linked ? 1.6 : 1.1}
                      strokeLinecap="round"
                    />
                  )
                })}

                {/* 节点胶囊 */}
                {nodes.map((node) => {
                  const p = layout.coords.get(node.id)
                  if (!p) return null
                  const isGhost = node.kind === 'ghost'
                  const rawTitle = node.title || ''
                  const label = rawTitle.length > 14 ? rawTitle.slice(0, 13) + '…' : rawTitle
                  const w = pillWidth(label)
                  const h = 28
                  const hovered = hoverId === node.id
                  const isSelected = selectedId === node.id
                  const neighbor = activeNeighbors !== null && activeNeighbors.has(node.id) && !hovered && !isSelected
                  const dimmed = !dense && activeNeighbors !== null && !activeNeighbors.has(node.id)
                  const isHub = node.id === layout.hubId && !isGhost
                  return (
                    <g
                      key={node.id}
                      data-graph-node="true"
                      transform={`translate(${p.x}, ${p.y})`}
                      className="cursor-pointer"
                      opacity={dimmed ? 0.28 : 1}
                      onMouseEnter={() => setHoverId(node.id)}
                      onMouseLeave={() => setHoverId(null)}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleNodeClick(node)
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation()
                        onSelectTitle(node.path || node.title)
                      }}
                    >
                      <title>{`${node.title} · ${node.deg || 0} 条引用`}</title>
                      {(hovered || isSelected || neighbor) && (
                        <rect
                          x={-w / 2 - 4}
                          y={-h / 2 - 4}
                          width={w + 8}
                          height={h + 8}
                          rx={h / 2 + 4}
                          fill="var(--accent)"
                          opacity={isSelected ? 0.2 : hovered ? 0.16 : 0.07}
                        />
                      )}
                      <rect
                        x={-w / 2}
                        y={-h / 2}
                        width={w}
                        height={h}
                        rx={h / 2}
                        fill={isHub ? 'var(--accent)' : 'var(--bg-surface)'}
                        stroke={
                          isHub
                            ? 'var(--accent)'
                            : isGhost
                              ? 'var(--text-secondary)'
                              : isSelected || hovered
                                ? 'var(--accent)'
                                : 'var(--border-hairline)'
                        }
                        strokeOpacity={isGhost ? 0.55 : 1}
                        strokeWidth={isSelected || hovered ? 1.5 : 1}
                        strokeDasharray={isGhost ? '3 2' : undefined}
                      />
                      <circle
                        cx={-w / 2 + 13}
                        cy={0}
                        r={3.1}
                        fill={isHub ? '#fff' : isGhost ? 'var(--text-secondary)' : 'var(--accent)'}
                        opacity={isGhost ? 0.45 : 1}
                      />
                      <text
                        x={-w / 2 + 22}
                        y={3.6}
                        fontSize="10.5"
                        fontWeight={hovered || isSelected || isHub ? 600 : 500}
                        fill={isHub ? '#fff' : isGhost ? 'var(--text-secondary)' : 'var(--text-primary)'}
                      >
                        {label}
                      </text>
                    </g>
                  )
                })}
              </g>
            </svg>

            {/* 选中节点操作条 */}
            {selectedNode && (
              <div className="absolute bottom-3 left-3 flex max-w-[calc(100%-120px)] items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] shadow-[var(--shadow-card)]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                <span className="truncate font-medium text-[var(--text-primary)]">{selectedNode.title}</span>
                <span className="shrink-0 text-[10px] text-[var(--text-secondary)] tabular-nums">
                  {selectedNode.deg || 0} 引用
                </span>
                <button
                  type="button"
                  onClick={openSelected}
                  className="flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-1 text-[10.5px] font-medium text-[var(--accent)] transition-colors"
                >
                  打开笔记 <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* 缩放控制 */}
            <div className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 shadow-[var(--shadow-card)]">
              <button
                type="button"
                onClick={() => zoomBy(0.88)}
                title="缩小"
                className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="w-9 text-center text-[10px] tabular-nums text-[var(--text-secondary)]">
                {Math.round(view.k * 100)}%
              </span>
              <button
                type="button"
                onClick={() => zoomBy(1.14)}
                title="放大"
                className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={resetView}
                title="重置视图"
                className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
