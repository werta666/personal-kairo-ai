import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { X, FileText, Loader2 } from 'lucide-react'
import { api, type SourceRef } from '../../lib/api'

// 根据文件扩展名推断展示用的格式标签与主题色（与产物/附件卡片一致的风格）。
function docTypeMeta(relPath: string): { label: string; color: string } {
  const ext = (relPath.split('.').pop() || '').toLowerCase()
  switch (ext) {
    case 'md':
      return { label: 'MD', color: '#4C8DFF' }
    case 'docx':
      return { label: 'DOCX', color: '#2B7CD3' }
    case 'xlsx':
      return { label: 'XLSX', color: '#1E9E66' }
    case 'xls':
      return { label: 'XLS', color: '#1E9E66' }
    case 'pptx':
      return { label: 'PPTX', color: '#E0662E' }
    case 'csv':
      return { label: 'CSV', color: '#0E9B8C' }
    case 'pdf':
      return { label: 'PDF', color: '#D24B4B' }
    case 'txt':
      return { label: 'TXT', color: '#8A8F98' }
    default:
      return { label: ext ? ext.toUpperCase() : 'FILE', color: '#8A8F98' }
  }
}

// 溯源来源预览弹窗：点击对话里的“参考来源”卡片后弹出，展示该知识库文档的解析正文。
// 设计与 OutputPreviewModal 保持一致：实底背景、大圆角、轻边框，无毛玻璃（避免 WebView2 掉帧）。
export function SourcePreviewModal({ source, onClose }: { source: SourceRef; onClose: () => void }) {
  const [content, setContent] = useState('')
  const [relPath, setRelPath] = useState(source.rel_path || '')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    api
      .getDocumentText(source.doc_id)
      .then((res) => {
        if (!alive) return
        setContent(res.content || '')
        setRelPath(res.document?.rel_path || source.rel_path || '')
      })
      .catch((err: any) => {
        if (alive) setError(err?.message || '无法读取文档内容')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      alive = false
      window.removeEventListener('keydown', onKey)
    }
  }, [source.doc_id, onClose, source.rel_path])

  const meta = docTypeMeta(relPath)
  const isMarkdownLike = /\.(md|txt|csv|json)$/i.test(relPath) || relPath === ''

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6" onClick={onClose}>
      <div
        className="flex max-h-[80vh] w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[0_18px_48px_rgba(0,0,0,0.45)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题栏：文档类型徽标 + 标题 + 章节路径 */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-7 shrink-0 items-center rounded-md px-1.5 text-[10px] font-bold tracking-wide text-white"
              style={{ backgroundColor: meta.color }}
            >
              {meta.label}
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">{source.title}</div>
              {source.heading && (
                <div className="truncate text-[10.5px] text-[var(--text-secondary)]">章节：{source.heading}</div>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 正文 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {loading ? (
            <div className="flex h-40 items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" /> 正在加载文档内容...
            </div>
          ) : error ? (
            <div className="flex h-40 items-center justify-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <FileText className="h-4 w-4 opacity-50" /> {error}
            </div>
          ) : isMarkdownLike ? (
            <div className="markdown-body text-[13px] leading-relaxed">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{content || '（暂无解析文本）'}</ReactMarkdown>
            </div>
          ) : (
            <pre className="whitespace-pre-wrap font-sans text-[12.5px] leading-relaxed text-[var(--text-primary)]">
              {content || '（暂无解析文本）'}
            </pre>
          )}
        </div>
      </div>
    </div>
  )
}
