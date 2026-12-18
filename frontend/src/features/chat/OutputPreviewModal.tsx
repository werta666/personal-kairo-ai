import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { X, FolderOpen, FileText, Loader2, AlertCircle, FileOutput } from 'lucide-react'
import { api, type OutputRecord } from '../../lib/api'
import { SpreadsheetViewer } from '../../components/SpreadsheetViewer'

// 对话内产物预览弹窗：点「查看」后直接在对话上方弹出预览，不再跳转到产出区页面。
export function OutputPreviewModal({
  output,
  onClose,
  onReveal,
}: {
  output: OutputRecord | null
  onClose: () => void
  onReveal: (output: OutputRecord) => void
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [content, setContent] = useState('')
  const [markdown, setMarkdown] = useState('')
  const [html, setHtml] = useState('')

  useEffect(() => {
    if (!output) return
    let cancelled = false
    setLoading(true)
    setError('')
    setContent('')
    setMarkdown('')
    setHtml('')
    api
      .getOutputContent(output.id)
      .then((res) => {
        if (cancelled) return
        setContent(res.content || '')
        setMarkdown(res.markdown || '')
        setHtml(res.html || '')
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const msg =
          typeof err === 'string'
            ? err
            : err && typeof err === 'object' && 'message' in err
              ? String((err as { message?: string }).message)
              : '预览加载失败'
        setError(msg)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [output?.id])

  useEffect(() => {
    if (!output) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [output, onClose])

  if (!output) return null

  const fmt = (output.format || '').toLowerCase()
  const isHtml = fmt === 'html' || fmt === 'htm'
  const htmlDoc = html || (isHtml ? content : '')
  const textContent = markdown || content
  const isPlain = !markdown && ['txt', 'log', 'csv', 'json', 'yaml', 'yml'].includes(fmt)
  const unsupported = ['pdf', 'doc', 'ppt'].includes(fmt)

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[84vh] w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              {isHtml ? <FileOutput className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">{output.title}</div>
              <div className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                AI 生成 · {(fmt || 'file').toUpperCase()}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onReveal(output)}
              title="打开所在文件夹"
              className="flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              所在文件夹
            </button>
            <button
              type="button"
              onClick={onClose}
              title="关闭预览"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Preview body */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--bg-canvas)] p-4">
          {loading ? (
            <div className="flex h-56 items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" /> 正在加载预览...
            </div>
          ) : error ? (
            <div className="flex h-56 flex-col items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <AlertCircle className="h-5 w-5 text-amber-500" />
              <span>{error}</span>
            </div>
          ) : unsupported ? (
            <div className="flex h-56 flex-col items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <FileText className="h-6 w-6 opacity-50" />
              <span>该格式暂不支持对话内预览，可点击右上角「所在文件夹」直接打开</span>
            </div>
          ) : htmlDoc ? (
            <iframe
              title={output.title}
              srcDoc={htmlDoc}
              className="h-[58vh] w-full rounded-xl border border-[var(--border-hairline)] bg-white"
            />
          ) : ['xlsx', 'xls', 'csv', 'tsv'].includes(fmt) && textContent ? (
            <div className="h-[58vh]">
              <SpreadsheetViewer content={textContent} ext={fmt} />
            </div>
          ) : isPlain ? (
            <pre className="max-h-[58vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 font-mono text-[12px] leading-relaxed text-[var(--text-primary)]">
              {textContent || '（空文件）'}
            </pre>
          ) : (
            <div className="apple-card markdown-body max-h-[58vh] overflow-y-auto p-5">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{textContent || '（空文件）'}</ReactMarkdown>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
