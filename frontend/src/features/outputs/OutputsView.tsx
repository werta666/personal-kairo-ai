import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Download,
  FileOutput,
  FileText,
  FileSpreadsheet,
  Presentation,
  FolderOpen,
  Link2,
  Loader2,
} from 'lucide-react'
import { api, getWailsBridge, type DocumentItem, type OutputRecord } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

function outputIcon(out: OutputRecord) {
  const fmt = (out.format || '').toLowerCase()
  if (fmt === 'xlsx' || fmt === 'xls' || fmt === 'csv') return FileSpreadsheet
  if (fmt === 'pptx' || fmt === 'ppt') return Presentation
  if (fmt === 'html' || fmt === 'htm') return FileOutput
  return FileText
}

function formatWhen(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function OutputsView() {
  const { outputs, selectedOutputId, openMemoryNote, pushToast } = useAppStore()
  const [active, setActive] = useState<OutputRecord | null>(null)
  const [viewMode, setViewMode] = useState<'html' | 'md'>('html')
  const [loading, setLoading] = useState(false)
  const [markdown, setMarkdown] = useState('')
  const [html, setHtml] = useState('')
  const [sources, setSources] = useState<DocumentItem[]>([])

  const selectOutput = async (out: OutputRecord) => {
    setActive(out)
    setLoading(true)
    try {
      const res = await api.getOutputContent(out.id)
      setMarkdown(res.markdown || res.content || '')
      setHtml(res.html || '')
      setSources(res.sources || [])
      // 没有精排 HTML 的产物（txt/docx 等）直接展示可读 Markdown 视图。
      setViewMode(res.html ? 'html' : 'md')
    } catch {
      setMarkdown('')
      setHtml('')
      setSources([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (selectedOutputId) {
      const found = outputs.find((o) => o.id === selectedOutputId)
      if (found) {
        void selectOutput(found)
        return
      }
    }
    if (!active && outputs.length > 0) {
      void selectOutput(outputs[0])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outputs, selectedOutputId])

  const triggerDownload = async (fmt: string) => {
    if (!active) return
    const url = await api.getOutputDownloadUrl(active.id, fmt)
    window.open(url, '_blank')
  }

  const openFolder = async () => {
    if (!active) return
    const bridge = getWailsBridge()
    if (!bridge?.RevealOutputFolder) {
      pushToast({ title: '仅桌面端支持打开文件夹', body: active.rel_path, kind: 'warning' })
      return
    }
    try {
      await bridge.RevealOutputFolder(active.id)
    } catch (err: unknown) {
      const msg = typeof err === 'string' ? err : (err as { message?: string })?.message || '无法打开文件夹'
      pushToast({ title: '打开文件夹失败', body: msg, kind: 'warning' })
    }
  }

  const fmt = (active?.format || 'md').toLowerCase()
  const isPlain = ['txt', 'log', 'csv', 'json', 'yaml', 'yml'].includes(fmt)
  const Icon = active ? outputIcon(active) : FileOutput

  return (
    <div className="h-full overflow-hidden bg-[var(--bg-canvas)] p-4 md:p-5">
      <div className="mx-auto flex h-full max-w-[1120px] overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]">
        {/* 左侧：产出列表 */}
        <aside className="flex w-[248px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="px-4 pb-3 pt-4">
            <div className="flex items-center justify-between">
              <h1 className="m-0 text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">产出区</h1>
              <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                {outputs.length}
              </span>
            </div>
            <p className="mb-0 mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              AI 与技能生成的交付文件，可预览或导出
            </p>
          </div>

          <div className="flex-1 space-y-1.5 overflow-y-auto px-2 pb-3">
            {outputs.map((o) => {
              const ItemIcon = outputIcon(o)
              const selected = active?.id === o.id
              return (
                <button
                  key={o.id}
                  onClick={() => void selectOutput(o)}
                  className={`flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                    selected
                      ? 'border-[var(--accent)]/25 bg-[var(--accent-soft)]'
                      : 'border-transparent hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                      selected ? 'bg-[var(--bg-surface)] text-[var(--accent)]' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <ItemIcon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate text-[12px] font-medium ${
                        selected ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {o.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-secondary)] tabular-nums">
                      <span className="uppercase">{(o.format || 'md').toUpperCase()}</span>
                      <span className="opacity-40">·</span>
                      <span>{formatWhen(o.created_at)}</span>
                    </div>
                  </div>
                </button>
              )
            })}
            {outputs.length === 0 && (
              <div className="flex flex-col items-center gap-2 px-3 py-14 text-center">
                <FileOutput className="h-6 w-6 text-[var(--text-secondary)] opacity-50" />
                <div className="text-[12px] font-medium text-[var(--text-secondary)]">暂无产出</div>
                <div className="text-[11px] leading-relaxed text-[var(--text-secondary)] opacity-80">
                  在对话中让 AI 生成报告，或在技能页收集材料自动出报
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* 右侧：预览 */}
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {active ? (
            <>
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="m-0 truncate text-[13.5px] font-semibold text-[var(--text-primary)]">{active.title}</h2>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-[var(--text-secondary)]">
                      <span className="uppercase">{fmt}</span>
                      {formatWhen(active.created_at) && (
                        <>
                          <span className="opacity-40">·</span>
                          <span>{formatWhen(active.created_at)}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {html && (
                    <div className="flex rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px]">
                      <button
                        onClick={() => setViewMode('html')}
                        className={`rounded-md px-2 py-1 transition ${
                          viewMode === 'html' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        精排
                      </button>
                      <button
                        onClick={() => setViewMode('md')}
                        className={`rounded-md px-2 py-1 transition ${
                          viewMode === 'md' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Markdown
                      </button>
                    </div>
                  )}
                  <button
                    onClick={() => void openFolder()}
                    title="打开所在文件夹"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </button>
                  {(active.formats?.length ? active.formats : [fmt]).map((f) => (
                    <button
                      key={f}
                      onClick={() => void triggerDownload(f)}
                      className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2 py-1 text-[10.5px] font-medium uppercase text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                    >
                      <Download className="h-3 w-3" /> {f}
                    </button>
                  ))}
                </div>
              </header>

              {sources.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] px-5 py-2 text-[10.5px] text-[var(--text-secondary)]">
                  <Link2 className="h-3 w-3" /> 溯源：
                  {sources.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => {
                        if (s.kind === 'memory') openMemoryNote(s.rel_path)
                      }}
                      className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] transition hover:text-[var(--accent)]"
                    >
                      {s.title}
                    </button>
                  ))}
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-hidden bg-[var(--bg-canvas)] p-4">
                {loading ? (
                  <div className="flex h-full items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" /> 正在加载内容...
                  </div>
                ) : viewMode === 'html' && html ? (
                  <iframe
                    title={active.title}
                    srcDoc={html}
                    className="h-full w-full rounded-xl border border-[var(--border-hairline)] bg-white"
                  />
                ) : isPlain ? (
                  <div className="mx-auto h-full max-w-[760px] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                    <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-[var(--text-primary)]">
                      {markdown || '（空文件）'}
                    </pre>
                  </div>
                ) : (
                  <div className="mx-auto h-full max-w-[760px] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                    <div className="markdown-body">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown || '（空文件）'}</ReactMarkdown>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-[var(--text-secondary)]">
              <FileOutput className="h-7 w-7 opacity-40" />
              <span className="text-[12.5px]">选择左侧产出即可预览或导出</span>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
