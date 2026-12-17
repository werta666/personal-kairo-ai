import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Search,
  Plus,
  Upload,
  Link2,
  Network,
  FileText,
  BookOpen,
  Trash2,
  Save,
  Tag,
} from 'lucide-react'
import { api, type Backlink, type DocumentItem, type GraphData } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

type SubTab = 'memory' | 'library' | 'graph'

export function VaultView() {
  const { documents, selectedMemoryPath, refreshVault, refreshSkills, pushToast } = useAppStore()
  const [subTab, setSubTab] = useState<SubTab>('memory')
  const [query, setQuery] = useState('')
  const [activeDoc, setActiveDoc] = useState<DocumentItem | null>(null)
  const [content, setContent] = useState('')
  const [backlinks, setBacklinks] = useState<Backlink[]>([])
  const [dirty, setDirty] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [graph, setGraph] = useState<GraphData>({ nodes: [], edges: [] })
  const [wikiSuggest, setWikiSuggest] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const memoryDocs = useMemo(() => documents.filter((d) => d.kind === 'memory'), [documents])
  const libraryDocs = useMemo(() => documents.filter((d) => d.kind !== 'memory'), [documents])

  const visibleList = useMemo(() => {
    const base = subTab === 'library' ? libraryDocs : memoryDocs
    const q = query.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.excerpt.toLowerCase().includes(q) ||
        d.tags.some((t) => t.toLowerCase().includes(q)),
    )
  }, [subTab, libraryDocs, memoryDocs, query])

  const openNote = async (pathOrTitle: string) => {
    try {
      const res = await api.readMemory(pathOrTitle)
      setActiveDoc(res.document)
      setContent(res.content)
      setBacklinks(res.backlinks || [])
      setDirty(false)
      setSubTab('memory')
    } catch {
      // Create note cleanly if clicking a [[ghost]] wikilink
      const cleanTitle = pathOrTitle.replace(/^memory\//, '').replace(/\.md$/i, '')
      const initial = `# ${cleanTitle}\n\n`
      const saved = await api.saveMemory(cleanTitle, initial)
      await refreshVault()
      setActiveDoc(saved.document)
      setContent(initial)
      setBacklinks(saved.backlinks || [])
      setDirty(false)
      setSubTab('memory')
    }
  }

  const openLibraryDoc = async (doc: DocumentItem) => {
    try {
      const res = await api.getDocumentText(doc.id)
      setActiveDoc(res.document)
      setContent(res.content)
      setBacklinks([])
      setDirty(false)
    } catch (err: any) {
      pushToast({ title: '读取失败', body: err?.message || '', kind: 'warning' })
    }
  }

  useEffect(() => {
    if (selectedMemoryPath) {
      void openNote(selectedMemoryPath)
    } else if (!activeDoc && memoryDocs.length > 0 && subTab === 'memory') {
      void openNote(memoryDocs[0].rel_path)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMemoryPath, memoryDocs.length])

  useEffect(() => {
    if (subTab === 'graph') {
      void api.getGraph().then(setGraph).catch(() => {})
    }
  }, [subTab, documents])

  const saveCurrent = async () => {
    if (!activeDoc || activeDoc.kind !== 'memory') return
    try {
      const res = await api.saveMemory(activeDoc.rel_path, content)
      setActiveDoc(res.document)
      setBacklinks(res.backlinks || [])
      setDirty(false)
      await refreshVault()
      pushToast({ title: '记忆笔记已保存', body: res.document.title, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const createNote = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) return
    const title = newTitle.trim()
    setNewTitle('')
    await api.saveMemory(title, `---\ntags:\n  - 笔记\n---\n\n# ${title}\n\n`)
    await refreshVault()
    await openNote(title)
  }

  const handleEditorChange = (val: string) => {
    setContent(val)
    setDirty(true)
    const match = val.match(/\[\[([^\]\n]*)$/)
    setWikiSuggest(match ? match[1] : null)
  }

  const insertWikiLink = (title: string) => {
    const next = content.replace(/\[\[([^\]\n]*)$/, `[[${title}]]`)
    setContent(next)
    setDirty(true)
    setWikiSuggest(null)
  }

  // Transform [[WikiLink]] syntax into markdown links handled by custom anchor renderer
  const markdownWithLinks = useMemo(() => {
    return content.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => {
      const label = alias || target
      return `[${label}](kairo-wiki://${encodeURIComponent(target.trim())})`
    })
  }, [content])

  return (
    <div className="flex h-full flex-col">
      {/* Top toolbar */}
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-3">
        <div className="flex items-center gap-2 rounded-xl bg-[var(--bg-subtle)] p-1 text-[12px] font-medium">
          <button
            onClick={() => setSubTab('memory')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
              subTab === 'memory' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" /> 记忆库 ({memoryDocs.length})
          </button>
          <button
            onClick={() => setSubTab('library')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
              subTab === 'library' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" /> 资料库 ({libraryDocs.length})
          </button>
          <button
            onClick={() => setSubTab('graph')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
              subTab === 'graph' ? 'bg-[var(--bg-surface)] shadow-xs' : 'text-[var(--text-secondary)]'
            }`}
          >
            <Network className="h-3.5 w-3.5" /> 关系图谱
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="检索标题、正文或 #标签"
              className="apple-input w-56 py-1.5 pl-8 pr-3 text-[12px]"
            />
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={async (e) => {
              const files = Array.from(e.target.files || [])
              for (const f of files) {
                await api.uploadFile(f, { folder: 'library' })
              }
              await Promise.all([refreshVault(), refreshSkills()])
              e.target.value = ''
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            <Upload className="h-3.5 w-3.5" /> 归档文件
          </button>
        </div>
      </div>

      {subTab === 'graph' ? (
        <div className="flex-1 overflow-hidden p-6">
          <div className="apple-card flex h-full flex-col p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="m-0 text-[16px] font-semibold">Obsidian 记忆双链关系图谱</h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">点击任意节点打开或创建对应笔记（蓝色=已有笔记，虚线灰=待建引用）</p>
              </div>
              <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                {graph.nodes.length} 节点 · {graph.edges.length} 关联
              </span>
            </div>
            <MemoryGraphSVG graph={graph} onSelectTitle={(t) => void openNote(t)} />
          </div>
        </div>
      ) : (
        <div className="flex flex-1 overflow-hidden">
          {/* Left document list */}
          <div className="flex w-64 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {subTab === 'memory' && (
              <form onSubmit={createNote} className="flex gap-1.5 border-b border-[var(--border-hairline)] p-3">
                <input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="新建记忆笔记标题..."
                  className="apple-input flex-1 px-2.5 py-1.5 text-[12px]"
                />
                <button type="submit" className="apple-btn-primary px-2.5 py-1.5">
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </form>
            )}
            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {visibleList.map((doc) => {
                const selected = activeDoc?.id === doc.id
                return (
                  <button
                    key={doc.id}
                    onClick={() => (doc.kind === 'memory' ? void openNote(doc.rel_path) : void openLibraryDoc(doc))}
                    className={`w-full rounded-xl px-3 py-2.5 text-left transition ${
                      selected ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div className="truncate text-[13px] font-medium">{doc.title}</div>
                    <div className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">
                      {doc.excerpt || doc.rel_path}
                    </div>
                    {doc.tags.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {doc.tags.slice(0, 3).map((t) => (
                          <span key={t} className="rounded bg-black/[0.05] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] dark:bg-white/10">
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                )
              })}
              {visibleList.length === 0 && (
                <div className="py-12 text-center text-[12px] text-[var(--text-secondary)]">
                  {subTab === 'library' ? '拖入 PDF / DOCX / XLSX / CSV 到窗口即可归档' : '暂无记忆笔记'}
                </div>
              )}
            </div>
          </div>

          {/* Center editor / viewer */}
          <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
            {activeDoc ? (
              <>
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-[14px] font-semibold">{activeDoc.title}</span>
                    <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                      {activeDoc.rel_path}
                    </span>
                    {dirty && <span className="text-[11px] text-amber-500">· 未保存</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    {activeDoc.kind === 'memory' && (
                      <button onClick={saveCurrent} className="apple-btn-primary flex items-center gap-1 px-3 py-1.5 text-[12px]">
                        <Save className="h-3.5 w-3.5" /> 保存
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        await api.deleteVaultFile(activeDoc.rel_path)
                        setActiveDoc(null)
                        setContent('')
                        await refreshVault()
                      }}
                      className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {activeDoc.kind === 'memory' ? (
                  <div className="grid flex-1 grid-cols-1 gap-4 overflow-hidden p-4 lg:grid-cols-2">
                    <div className="apple-card relative flex flex-col overflow-hidden">
                      <div className="border-b border-[var(--border-hairline)] px-4 py-2 text-[11px] font-medium text-[var(--text-secondary)]">
                        Markdown 编辑 · 输入 [[ 建立双链
                      </div>
                      <textarea
                        value={content}
                        onChange={(e) => handleEditorChange(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                            e.preventDefault()
                            void saveCurrent()
                          }
                        }}
                        className="flex-1 resize-none bg-transparent p-4 font-mono text-[13px] leading-relaxed text-[var(--text-primary)] outline-none"
                      />
                      {wikiSuggest !== null && (
                        <div className="absolute bottom-3 left-3 right-3 max-h-40 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-float)]">
                          {memoryDocs
                            .filter((m) => m.title.toLowerCase().includes(wikiSuggest.toLowerCase()))
                            .slice(0, 6)
                            .map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => insertWikiLink(m.title)}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--accent-soft)]"
                              >
                                <Link2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                                {m.title}
                              </button>
                            ))}
                        </div>
                      )}
                    </div>

                    <div className="apple-card flex flex-col overflow-hidden">
                      <div className="border-b border-[var(--border-hairline)] px-4 py-2 text-[11px] font-medium text-[var(--text-secondary)]">
                        实时双链预览
                      </div>
                      <div className="markdown-body flex-1 overflow-y-auto p-5 text-[14px]">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            a: ({ href, children }) => {
                              if (href?.startsWith('kairo-wiki://')) {
                                const target = decodeURIComponent(href.replace('kairo-wiki://', ''))
                                return (
                                  <span className="wikilink" onClick={() => void openNote(target)}>
                                    [[{children}]]
                                  </span>
                                )
                              }
                              return <a href={href} target="_blank" rel="noreferrer">{children}</a>
                            },
                          }}
                        >
                          {markdownWithLinks}
                        </ReactMarkdown>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto p-5">
                    <div className="apple-card p-6">
                      <div className="mb-3 flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                        <Tag className="h-3.5 w-3.5" /> 归档文本解析视图 · {(activeDoc.size_bytes / 1024).toFixed(1)} KB
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-[var(--text-primary)]">{content}</pre>
                    </div>
                  </div>
                )}

                {activeDoc.kind === 'memory' && (
                  <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">
                      <Link2 className="h-3.5 w-3.5 text-[var(--accent)]" /> 反向链接 Backlinks ({backlinks.length})
                    </div>
                    {backlinks.length === 0 ? (
                      <div className="text-[12px] text-[var(--text-secondary)]">暂无其他笔记引用此页</div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {backlinks.map((b) => (
                          <button
                            key={b.source_doc_id}
                            onClick={() => void openNote(b.source_path)}
                            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[12px] hover:border-[var(--accent)]"
                          >
                            [[{b.source_title}]]
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--text-secondary)]">
                选择左侧笔记或拖入文件开始归档
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function MemoryGraphSVG({ graph, onSelectTitle }: { graph: GraphData; onSelectTitle: (title: string) => void }) {
  const w = 820
  const h = 440
  const cx = w / 2
  const cy = h / 2

  const pos = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>()
    const n = Math.max(1, graph.nodes.length)
    graph.nodes.forEach((node, idx) => {
      const angle = (idx / n) * Math.PI * 2 - Math.PI / 2
      const r = n <= 1 ? 0 : Math.min(w, h) * 0.34
      map.set(node.id, { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) })
    })
    return map
  }, [graph.nodes])

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-full w-full flex-1 rounded-xl bg-[var(--bg-canvas)]">
      {graph.edges.map((e, i) => {
        const s = pos.get(e.source)
        const t = pos.get(e.target)
        if (!s || !t) return null
        return (
          <line
            key={i}
            x1={s.x}
            y1={s.y}
            x2={t.x}
            y2={t.y}
            stroke="var(--text-secondary)"
            strokeOpacity={0.35}
            strokeWidth={1.5}
          />
        )
      })}
      {graph.nodes.map((node) => {
        const p = pos.get(node.id)
        if (!p) return null
        const isGhost = node.kind === 'ghost'
        return (
          <g key={node.id} className="cursor-pointer" onClick={() => onSelectTitle(node.path || node.title)}>
            <circle
              cx={p.x}
              cy={p.y}
              r={10 + Math.min(8, node.deg * 2)}
              fill={isGhost ? 'var(--bg-surface)' : 'var(--accent)'}
              stroke={isGhost ? 'var(--text-secondary)' : '#ffffff'}
              strokeDasharray={isGhost ? '3 2' : undefined}
              strokeWidth={2}
            />
            <text
              x={p.x}
              y={p.y + 24}
              textAnchor="middle"
              fontSize="12"
              fill="var(--text-primary)"
              fontWeight={500}
            >
              {node.title}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
