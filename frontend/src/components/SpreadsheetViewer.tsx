import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Columns, Maximize2, MoveHorizontal, Search, WrapText } from 'lucide-react'

export type SheetFitMode = 'scroll' | 'fit-cols' | 'fit-sheet'

interface ParsedSheet {
  name: string
  headers: string[]
  rows: string[][]
}

function unescapeCell(s: string): string {
  return s.replace(/\\\|/g, '|').trim()
}

function splitMarkdownRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      cur += '|'
      i++
      continue
    }
    if (ch === '|') {
      cells.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  cells.push(cur.trim())
  return cells.map(unescapeCell)
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.trim()))
}

export function parseMarkdownSheets(md: string): ParsedSheet[] {
  const lines = md.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const sheets: ParsedSheet[] = []
  let pendingHeading = ''
  let i = 0

  while (i < lines.length) {
    const line = lines[i].trim()
    if (line.startsWith('## ')) {
      pendingHeading = line.slice(3).trim()
      i++
      continue
    }
    if (line.startsWith('# ') && !pendingHeading) {
      pendingHeading = line.slice(2).trim()
      i++
      continue
    }
    if (line.startsWith('|') && i + 1 < lines.length) {
      const headerCells = splitMarkdownRow(line)
      const sepLine = lines[i + 1].trim()
      if (sepLine.startsWith('|') && isSeparatorRow(splitMarkdownRow(sepLine))) {
        const rows: string[][] = []
        i += 2
        while (i < lines.length) {
          const rowLine = lines[i].trim()
          if (!rowLine.startsWith('|')) break
          rows.push(splitMarkdownRow(rowLine))
          i++
        }
        sheets.push({
          name: pendingHeading || `Sheet${sheets.length + 1}`,
          headers: headerCells,
          rows,
        })
        pendingHeading = ''
        continue
      }
    }
    i++
  }
  return sheets
}

function detectDelimiter(lines: string[]): string {
  const sample = lines.filter((l) => l.trim().length > 0).slice(0, 8)
  if (sample.length === 0) return ','
  const candidates = [',', '\t', ';']
  let best = ','
  let bestScore = -1
  for (const delim of candidates) {
    let multi = 0
    for (const ln of sample) {
      let inQ = false
      let cols = 1
      for (let i = 0; i < ln.length; i++) {
        const ch = ln[i]
        if (ch === '"') {
          if (inQ && ln[i + 1] === '"') {
            i++
            continue
          }
          inQ = !inQ
        } else if (!inQ && ch === delim) {
          cols++
        }
      }
      if (cols >= 2) multi++
    }
    if (multi > bestScore) {
      bestScore = multi
      best = delim
    }
  }
  return bestScore > 0 ? best : ','
}

function parseDelimitedSheet(raw: string, ext: string): ParsedSheet[] {
  const norm = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!norm.trim()) return []
  const delim = ext === 'tsv' ? '\t' : detectDelimiter(norm.split('\n'))

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQ = false

  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i]
    if (inQ) {
      if (ch === '"') {
        if (norm[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQ = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"' && cell.trim() === '') {
      inQ = true
      cell = ''
      continue
    }
    if (ch === delim) {
      row.push(cell.trim())
      cell = ''
      continue
    }
    if (ch === '\n') {
      row.push(cell.trim())
      if (row.some((c) => c !== '')) rows.push(row)
      row = []
      cell = ''
      continue
    }
    cell += ch
  }
  row.push(cell.trim())
  if (row.some((c) => c !== '')) rows.push(row)

  if (rows.length === 0) return []
  const width = Math.max(...rows.map((r) => r.length))
  const pad = (r: string[]) => Array.from({ length: width }, (_, idx) => r[idx] || '')
  return [
    {
      name: ext.toUpperCase(),
      headers: pad(rows[0]),
      rows: rows.slice(1).map(pad),
    },
  ]
}

export function SpreadsheetViewer({
  content,
  ext,
  truncated = false,
}: {
  content: string
  ext: string
  truncated?: boolean
}) {
  const sheets = useMemo(() => {
    const low = (ext || '').toLowerCase()
    const mdSheets = parseMarkdownSheets(content)
    if (mdSheets.length > 0) return mdSheets
    if (low === 'csv' || low === 'tsv') {
      return parseDelimitedSheet(content, low)
    }
    return []
  }, [content, ext])

  const [sheetIdx, setSheetIdx] = useState(0)
  const [fitMode, setFitMode] = useState<SheetFitMode>('scroll')
  const [wrapCells, setWrapCells] = useState(false)
  const [query, setQuery] = useState('')
  const [showAllRows, setShowAllRows] = useState(false)

  const viewportRef = useRef<HTMLDivElement>(null)
  const tableRef = useRef<HTMLTableElement>(null)
  const [scale, setScale] = useState(1)
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  useEffect(() => {
    setSheetIdx(0)
    setQuery('')
    setShowAllRows(false)
  }, [content, ext])

  useEffect(() => {
    setShowAllRows(false)
  }, [sheetIdx])

  const activeSheet = sheets[sheetIdx] || sheets[0]

  const filteredRows = useMemo(() => {
    if (!activeSheet) return []
    const q = query.trim().toLowerCase()
    if (!q) return activeSheet.rows
    return activeSheet.rows.filter((r) => r.some((c) => c.toLowerCase().includes(q)))
  }, [activeSheet, query])

  const DEFAULT_ROW_LIMIT = 300
  const isTrimmed = !showAllRows && !query.trim() && filteredRows.length > DEFAULT_ROW_LIMIT
  const visibleRows = isTrimmed ? filteredRows.slice(0, DEFAULT_ROW_LIMIT) : filteredRows

  const recomputeScale = () => {
    const vp = viewportRef.current
    const tbl = tableRef.current
    if (!vp || !tbl) return
    const nw = tbl.scrollWidth
    const nh = tbl.scrollHeight
    setNaturalSize({ w: nw, h: nh })

    if (fitMode === 'scroll' || nw <= 0 || nh <= 0) {
      setScale(1)
      return
    }
    const availW = Math.max(200, vp.clientWidth - 20)
    const availH = Math.max(200, vp.clientHeight - 20)
    if (fitMode === 'fit-cols') {
      const s = Math.min(1, availW / nw)
      setScale(Math.max(0.3, s))
      return
    }
    const s = Math.min(1, availW / nw, availH / nh)
    setScale(Math.max(0.25, s))
  }

  useLayoutEffect(() => {
    recomputeScale()
    const vp = viewportRef.current
    if (!vp) return
    const ro = new ResizeObserver(() => recomputeScale())
    ro.observe(vp)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitMode, wrapCells, sheetIdx, visibleRows.length, content])

  if (!activeSheet) {
    return (
      <pre className="whitespace-pre-wrap break-words rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 font-mono text-[12px] leading-relaxed">
        {content || '（空表格）'}
      </pre>
    )
  }

  const colCount = Math.max(activeSheet.headers.length, ...visibleRows.map((r) => r.length))
  const padHeaders = Array.from({ length: colCount }, (_, i) => activeSheet.headers[i] || `列 ${i + 1}`)

  const fitOptions: { id: SheetFitMode; label: string; title: string; icon: typeof MoveHorizontal }[] = [
    { id: 'scroll', label: '原始尺寸', title: '保持舒适列宽并支持横向滚动', icon: MoveHorizontal },
    { id: 'fit-cols', label: '所有列适应页面', title: '等比缩放使全部列在当前页面宽度内完整显示', icon: Columns },
    { id: 'fit-sheet', label: '工作表适应页面', title: '等比缩放使整张工作表适应当前页面视口', icon: Maximize2 },
  ]

  const scaledHeight = fitMode !== 'scroll' && naturalSize.h > 0 ? Math.ceil(naturalSize.h * scale) : undefined
  const scaledWidth = fitMode !== 'scroll' && naturalSize.w > 0 ? Math.ceil(naturalSize.w * scale) : undefined

  return (
    <div className="flex h-full min-h-[360px] flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]">
      {/* Spreadsheet Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-chrome)] px-3.5 py-2">
        {/* Left: sheet tabs + stats */}
        <div className="flex flex-wrap items-center gap-1.5">
          {sheets.map((sh, idx) => {
            const active = idx === sheetIdx
            return (
              <button
                key={`${sh.name}-${idx}`}
                type="button"
                onClick={() => setSheetIdx(idx)}
                className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-black/[0.04] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.05]'
                }`}
              >
                {sh.name}
              </button>
            )
          })}
          <span className="ml-1 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] tabular-nums">
            {filteredRows.length === activeSheet.rows.length
              ? `${activeSheet.rows.length} 行 × ${colCount} 列`
              : `匹配 ${filteredRows.length} / ${activeSheet.rows.length} 行`}
          </span>
          {fitMode !== 'scroll' && (
            <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)] tabular-nums">
              {Math.round(scale * 100)}%
            </span>
          )}
        </div>

        {/* Right: fit modes + wrap toggle + search */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
            {fitOptions.map((opt) => {
              const Icon = opt.icon
              const active = fitMode === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.title}
                  onClick={() => setFitMode(opt.id)}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'bg-[var(--accent)] text-white shadow-2xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{opt.label}</span>
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={() => setWrapCells((v) => !v)}
            title="切换单元格自动换行 / 单行紧凑显示"
            className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
              wrapCells
                ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <WrapText className="h-3 w-3" />
            <span>{wrapCells ? '自动换行' : '单行显示'}</span>
          </button>

          <div className="relative w-40">
            <Search className="pointer-events-none absolute left-2 top-1.5 h-3 w-3 text-[var(--text-secondary)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选表格内容..."
              className="apple-input w-full py-1 pl-6 pr-2 text-[11px]"
            />
          </div>
        </div>
      </div>

      {/* Scroll / Scaled Viewport */}
      <div
        ref={viewportRef}
        className={`min-h-0 flex-1 p-2.5 ${
          fitMode === 'fit-sheet'
            ? 'overflow-hidden'
            : fitMode === 'fit-cols'
              ? 'overflow-y-auto overflow-x-hidden'
              : 'overflow-auto'
        }`}
      >
        <div
          style={
            fitMode !== 'scroll'
              ? {
                  width: scaledWidth ? `${scaledWidth}px` : undefined,
                  height: scaledHeight ? `${scaledHeight}px` : undefined,
                  overflow: 'hidden',
                }
              : undefined
          }
        >
          <table
            ref={tableRef}
            style={
              fitMode !== 'scroll'
                ? {
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                  }
                : undefined
            }
            className="border-separate border-spacing-0 text-[12px] leading-snug"
          >
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-20 border-b border-r border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 text-center font-mono text-[10.5px] font-semibold text-[var(--text-secondary)] select-none">
                  #
                </th>
                {padHeaders.map((h, ci) => (
                  <th
                    key={ci}
                    className="sticky top-0 z-10 whitespace-nowrap border-b border-r border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-left text-[11.5px] font-semibold text-[var(--text-primary)] last:border-r-0"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, ri) => (
                <tr key={ri} className="group transition-colors hover:bg-[var(--accent-soft)]">
                  <td className="sticky left-0 z-10 border-b border-r border-[var(--border-hairline)] bg-[var(--bg-chrome)] px-2.5 py-1.5 text-center font-mono text-[10.5px] text-[var(--text-secondary)] tabular-nums select-none group-hover:bg-[var(--accent-soft)]">
                    {ri + 1}
                  </td>
                  {padHeaders.map((_, ci) => {
                    const val = row[ci] || ''
                    const isNum = /^-?\d+(?:\.\d+)?%?$/.test(val)
                    return (
                      <td
                        key={ci}
                        title={val}
                        className={`border-b border-r border-[var(--border-hairline)] px-3 py-1.5 align-top text-[var(--text-primary)] last:border-r-0 ${
                          isNum ? 'text-right font-mono tabular-nums' : 'text-left'
                        } ${
                          wrapCells
                            ? 'min-w-[90px] max-w-[260px] whitespace-normal break-words'
                            : 'max-w-[280px] truncate whitespace-nowrap'
                        }`}
                      >
                        {val}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Footer notice for large or truncated tables */}
      {(isTrimmed || truncated) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-chrome)] px-3.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
          <span>
            {isTrimmed
              ? `当前展示前 ${DEFAULT_ROW_LIMIT} 行（共 ${filteredRows.length} 行）以保持流畅`
              : '文件内容较长已截断预览，下载原文件可查看全部内容'}
          </span>
          {isTrimmed && (
            <button
              type="button"
              onClick={() => setShowAllRows(true)}
              className="font-medium text-[var(--accent)] hover:underline"
            >
              显示全部 {filteredRows.length} 行
            </button>
          )}
        </div>
      )}
    </div>
  )
}
