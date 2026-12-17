import {
  FileText,
  FileSpreadsheet,
  Presentation,
  FileOutput,
  FolderOpen,
  Image as ImageIcon,
} from 'lucide-react'
import type { OutputRecord } from '../../lib/api'

// 根据文件名/标题推断扩展名对应的图标与柔和配色，保持 Apple 风格的低饱和质感。
function fileMeta(titleOrPath: string): {
  label: string
  Icon: typeof FileText
  tone: string
} {
  const clean = (titleOrPath.split(/[\\/]/).pop() || titleOrPath).trim()
  const ext = clean.includes('.') ? clean.split('.').pop()!.toLowerCase() : ''
  switch (ext) {
    case 'docx':
    case 'doc':
      return { label: 'Word', Icon: FileText, tone: 'bg-[#4C8DFF]/12 text-[#6FA8FF]' }
    case 'xlsx':
    case 'xls':
      return { label: 'Excel', Icon: FileSpreadsheet, tone: 'bg-emerald-500/12 text-emerald-400' }
    case 'csv':
      return { label: 'CSV', Icon: FileSpreadsheet, tone: 'bg-emerald-500/12 text-emerald-400' }
    case 'pptx':
    case 'ppt':
      return { label: 'PPT', Icon: Presentation, tone: 'bg-orange-500/12 text-orange-400' }
    case 'pdf':
      return { label: 'PDF', Icon: FileText, tone: 'bg-violet-500/12 text-violet-400' }
    case 'html':
    case 'htm':
      return { label: 'HTML', Icon: FileText, tone: 'bg-purple-500/12 text-purple-400' }
    case 'md':
      return { label: 'Markdown', Icon: FileText, tone: 'bg-[var(--accent-soft)] text-[var(--accent)]' }
    case 'txt':
    case 'json':
      return { label: ext.toUpperCase(), Icon: FileText, tone: 'bg-[var(--accent-soft)] text-[var(--accent)]' }
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'webp':
    case 'gif':
      return { label: '图片', Icon: ImageIcon, tone: 'bg-pink-500/12 text-pink-400' }
    default:
      return {
        label: ext ? ext.toUpperCase() : 'FILE',
        Icon: FileOutput,
        tone: 'bg-[var(--accent-soft)] text-[var(--accent)]',
      }
  }
}

export interface ParsedUserContent {
  body: string
  docs: string[]
  imageCount: number
}

// 用户消息在库里会把附件信息写成末尾的 "[附加文档: xxx]" / "[附带 N 张图片]"；
// 展示时把这些标记剥离出来渲染成卡片，避免气泡里出现难看的方括号文本。
export function parseUserMessageContent(content: string): ParsedUserContent {
  const docs: string[] = []
  let imageCount = 0
  const bodyLines: string[] = []
  for (const rawLine of content.split('\n')) {
    let line = rawLine
    // 文档与图片标记可能在同一行（用空格拼接），因此用全文匹配逐个剥离。
    line = line.replace(/\[附加文档:\s*([^\]]*)\]/g, (_m, group: string) => {
      for (const item of group.split(',')) {
        const t = item.trim()
        if (t) docs.push(t)
      }
      return ''
    })
    line = line.replace(/\[附带\s*(\d+)\s*张图片\]/g, (_m, n: string) => {
      imageCount += parseInt(n, 10) || 0
      return ''
    })
    bodyLines.push(line)
  }
  return { body: bodyLines.join('\n').trim(), docs, imageCount }
}

// 用户上传的文件：挂在用户气泡下方的小卡片，显示文件类型与名称。
export function UserAttachmentCards({ docs, imageCount }: { docs: string[]; imageCount: number }) {
  if (docs.length === 0 && imageCount === 0) return null
  return (
    <div className="mt-2 flex max-w-[86%] flex-wrap justify-end gap-2">
      {docs.map((title, i) => {
        const meta = fileMeta(title)
        const Icon = meta.Icon
        return (
          <div
            key={`${title}-${i}`}
            className="flex items-center gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 shadow-[var(--shadow-card)]"
          >
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${meta.tone}`}>
              <Icon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="max-w-[190px] truncate text-[12px] font-medium text-[var(--text-primary)]">
                {title}
              </div>
              <div className="mt-0.5 text-[10px] tracking-wide text-[var(--text-secondary)]">
                已附加 · {meta.label}
              </div>
            </div>
          </div>
        )
      })}
      {imageCount > 0 && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 shadow-[var(--shadow-card)]">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-pink-500/12 text-pink-400">
            <ImageIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-[var(--text-primary)]">图片附件</div>
            <div className="mt-0.5 text-[10px] tracking-wide text-[var(--text-secondary)]">
              共 {imageCount} 张
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function formatOutputTime(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// AI 生成的产物卡片：紧贴在助手结论后，可查看或一键打开所在文件夹。
export function OutputFileCard({
  output,
  onOpen,
  onReveal,
}: {
  output: OutputRecord
  onOpen: (output: OutputRecord) => void
  onReveal: (output: OutputRecord) => void
}) {
  // 标题通常不含扩展名，优先用 rel_path 推断格式，退而使用 format 字段。
  const metaSource = output.rel_path || (output.format ? `${output.title}.${output.format}` : output.title)
  const meta = fileMeta(metaSource)
  const Icon = meta.Icon
  const time = formatOutputTime(output.created_at)
  return (
    <div className="group flex w-full max-w-[320px] items-center gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 transition-colors hover:border-[var(--accent)]/35">
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${meta.tone}`}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] font-medium text-[var(--text-primary)]">{output.title}</div>
        <div className="mt-0.5 flex items-center gap-1 truncate text-[10px] text-[var(--text-secondary)]">
          <span>AI 生成</span>
          <span className="opacity-40">·</span>
          <span>{meta.label}</span>
          {time && (
            <>
              <span className="opacity-40">·</span>
              <span>{time}</span>
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => onOpen(output)}
          className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
        >
          查看
        </button>
        <button
          type="button"
          title="打开所在文件夹"
          onClick={() => onReveal(output)}
          className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
