import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Download, FileOutput, Link2 } from 'lucide-react'
import { api, type DocumentItem, type OutputRecord } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

export function OutputsView() {
  const { outputs, selectedOutputId, openMemoryNote } = useAppStore()
  const [active, setActive] = useState<OutputRecord | null>(null)
  const [viewMode, setViewMode] = useState<'html' | 'md'>('html')
  const [markdown, setMarkdown] = useState('')
  const [html, setHtml] = useState('')
  const [sources, setSources] = useState<DocumentItem[]>([])

  const selectOutput = async (out: OutputRecord) => {
    setActive(out)
    try {
      const res = await api.getOutputContent(out.id)
      setMarkdown(res.markdown || res.content || '')
      setHtml(res.html || '')
      setSources(res.sources || [])
    } catch {
      setMarkdown('')
      setHtml('')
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

  return (
    <div className="flex h-full overflow-hidden">
      {/* Left list */}
      <div className="flex w-72 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3.5">
          <div className="text-[15px] font-semibold">产出区</div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">Skill 收集满额自动生成的报表</div>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {outputs.map((o) => (
            <button
              key={o.id}
              onClick={() => void selectOutput(o)}
              className={`w-full rounded-xl px-3 py-2.5 text-left transition ${
                active?.id === o.id ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <div className="truncate text-[13px] font-medium">{o.title}</div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)] tabular-nums">
                <span>{o.skill_id}</span>
                <span>{new Date(o.created_at).toLocaleDateString('zh-CN')}</span>
              </div>
            </button>
          ))}
          {outputs.length === 0 && (
            <div className="py-16 text-center text-[12px] text-[var(--text-secondary)]">
              暂无报表。拖满任意 Skill 槽位文件后会自动产出。
            </div>
          )}
        </div>
      </div>

      {/* Right preview */}
      <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
        {active ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-3">
              <div>
                <h2 className="m-0 text-[16px] font-semibold">{active.title}</h2>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <Link2 className="h-3 w-3" /> 溯源输入：
                  {sources.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => {
                        if (s.kind === 'memory') openMemoryNote(s.rel_path)
                      }}
                      className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] hover:text-[var(--accent)]"
                    >
                      {s.title}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[12px]">
                  <button
                    onClick={() => setViewMode('html')}
                    className={`rounded-md px-2.5 py-1 ${viewMode === 'html' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'}`}
                  >
                    精排视图
                  </button>
                  <button
                    onClick={() => setViewMode('md')}
                    className={`rounded-md px-2.5 py-1 ${viewMode === 'md' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'}`}
                  >
                    Markdown
                  </button>
                </div>
                {(active.formats || ['md', 'html', 'docx']).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => void triggerDownload(fmt)}
                    className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[11px] uppercase"
                  >
                    <Download className="h-3 w-3" /> {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-hidden p-5">
              {viewMode === 'html' && html ? (
                <iframe
                  title={active.title}
                  srcDoc={html}
                  className="h-full w-full rounded-2xl border border-[var(--border-hairline)] bg-white shadow-[var(--shadow-card)]"
                />
              ) : (
                <div className="apple-card markdown-body h-full overflow-y-auto p-6">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-[var(--text-secondary)]">
            <FileOutput className="h-8 w-8 opacity-40" />
            <span className="text-[13px]">选择左侧报表预览或导出</span>
          </div>
        )}
      </div>
    </div>
  )
}
