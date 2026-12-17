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
  Brain,
} from 'lucide-react'
import { api, getWailsBridge, type Backlink, type DocumentItem, type GraphData } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'
import { MemoryPanel } from './MemoryPanel'
import { VaultGraph } from './VaultGraph'

type SubTab = 'memory' | 'library' | 'graph' | 'memories'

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

  // 只有知识库里的 Markdown 笔记允许编辑；知识库导入的文件和解析记录均为只读解析视图。
  const editableDoc = activeDoc?.kind === 'memory' && /\.md$/i.test(activeDoc?.rel_path || '')
  const uploadFolder = subTab === 'memory' ? 'memory' : 'library'

  // 桌面端统一走 Wails 原生文件对话框：HTML <input type="file"> 在部分 Windows/WebView2 环境
  // 打开系统对话框时会直接让进程闪退（与对话页上传闪退同因）；浏览器开发模式才用隐藏 input 兜底。
  const pickAndImport = async () => {
    const bridge = getWailsBridge()
    if (bridge?.PickFiles && bridge?.ImportLocalFiles) {
      try {
        const paths = await bridge.PickFiles()
        if (!Array.isArray(paths) || paths.length === 0) return
        const docs = await bridge.ImportLocalFiles(paths, uploadFolder)
        await Promise.all([refreshVault(), refreshSkills()])
        pushToast({
          title: uploadFolder === 'memory' ? '已导入知识库' : '已保存解析记录',
          body:
            uploadFolder === 'memory'
              ? `已解析并索引 ${docs?.length || 0} 个文件，可在对话中直接检索`
              : `${docs?.length || 0} 个文件仅作为解析记录留存，不进入 RAG 索引`,
          kind: 'success',
        })
      } catch (err: any) {
        pushToast({ title: '导入失败', body: err?.message || '文件读取失败', kind: 'warning' })
      }
      return
    }
    fileInputRef.current?.click()
  }

  return (
    <div className="flex h-full flex-col">
      {/* Top toolbar */}
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-2.5">
        <div className="flex items-center gap-0.5 rounded-xl bg-[var(--bg-subtle)] p-0.5 text-[11.5px] font-medium">
          <button
            onClick={() => setSubTab('memory')}
            title="知识库：唯一进入 RAG 检索索引的范围。可新建 Obsidian 风格 Markdown 笔记，也可上传文件解析后导入，AI 通过 search_vault 检索"
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition ${
              subTab === 'memory' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" /> 知识库 <span className="opacity-60">{memoryDocs.length}</span>
          </button>
          <button
            onClick={() => setSubTab('library')}
            title="解析记录：上传与解析归档的留存记录，仅供查看，不进入知识库 RAG 索引"
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition ${
              subTab === 'library' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" /> 解析记录 <span className="opacity-60">{libraryDocs.length}</span>
          </button>
          <button
            onClick={() => setSubTab('memories')}
            title="长期记忆：从对话中自动沉淀的用户画像、偏好、事实与约定，每轮按相关度自动注入上下文"
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition ${
              subTab === 'memories' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Brain className="h-3.5 w-3.5" /> 长期记忆
          </button>
          <button
            onClick={() => setSubTab('graph')}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition ${
              subTab === 'graph' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Network className="h-3.5 w-3.5" /> 关系图谱
          </button>
        </div>

        <div className="flex items-center gap-2">
          {(subTab === 'memory' || subTab === 'library') && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={subTab === 'library' ? '检索解析记录...' : '检索知识库...'}
                  className="apple-input w-48 py-1 pl-7 pr-2.5 text-[11.5px]"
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
                    await api.uploadFile(f, { folder: uploadFolder })
                  }
                  await Promise.all([refreshVault(), refreshSkills()])
                  pushToast({
                    title: uploadFolder === 'memory' ? '已导入知识库' : '已保存解析记录',
                    body:
                      uploadFolder === 'memory'
                        ? `已解析并索引 ${files.length} 个文件，可被 AI 检索`
                        : `${files.length} 个文件仅作为解析记录留存，不进入 RAG 索引`,
                    kind: 'success',
                  })
                  e.target.value = ''
                }}
              />
              <button
                onClick={() => void pickAndImport()}
                className="apple-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px]"
              >
                <Upload className="h-3.5 w-3.5" /> {subTab === 'memory' ? '导入知识库' : '上传解析记录'}
              </button>
            </>
          )}
        </div>
      </div>

      {subTab === 'graph' ? (
        <div className="flex-1 overflow-hidden bg-[var(--bg-canvas)] p-4 md:p-5">
          <div className="mx-auto h-full w-full max-w-[1040px]">
            <VaultGraph graph={graph} onSelectTitle={(t) => void openNote(t)} />
          </div>
        </div>
      ) : subTab === 'memories' ? (
        <div className="flex-1 overflow-hidden bg-[var(--bg-canvas)] p-4 md:p-5">
          <MemoryPanel />
        </div>
      ) : (
        <div className="flex flex-1 overflow-hidden">
          {/* Left document list */}
          <div className="flex w-[232px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {subTab === 'memory' && (
              <form onSubmit={createNote} className="flex gap-1.5 border-b border-[var(--border-hairline)] p-3">
                <input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="新建知识笔记标题..."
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
                    onClick={() =>
                      doc.kind === 'memory' && /\.md$/i.test(doc.rel_path)
                        ? void openNote(doc.rel_path)
                        : void openLibraryDoc(doc)
                    }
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
                <div className="px-4 py-12 text-center text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                  {subTab === 'library'
                    ? '暂无解析记录。这里仅留存上传与解析归档，不进入 RAG 索引'
                    : '暂无知识内容。可新建笔记，或点击右上角「导入知识库」上传文件解析导入'}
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
                    {editableDoc && (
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

                {editableDoc ? (
                  <div className="grid flex-1 grid-cols-1 gap-3 overflow-hidden p-3.5 lg:grid-cols-2">
                    <div className="relative flex flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]">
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
                        className="flex-1 resize-none bg-transparent p-3.5 font-mono text-[12.5px] leading-relaxed text-[var(--text-primary)] outline-none"
                      />
                      {wikiSuggest !== null && (
                        <div className="absolute bottom-3 left-3 right-3 max-h-40 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-float)]">
                          {memoryDocs
                            .filter(
                              (m) =>
                                /\.md$/i.test(m.rel_path) && m.title.toLowerCase().includes(wikiSuggest.toLowerCase()),
                            )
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

                    <div className="flex flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]">
                      <div className="border-b border-[var(--border-hairline)] px-4 py-2 text-[11px] font-medium text-[var(--text-secondary)]">
                        实时双链预览
                      </div>
                      <div className="markdown-body flex-1 overflow-y-auto p-4 text-[13.5px] leading-relaxed">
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
                  <div className="flex-1 overflow-y-auto p-4">
                    <div className="mx-auto max-w-[780px] rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)]">
                      <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                        <Tag className="h-3.5 w-3.5" />
                        {activeDoc.kind === 'library'
                          ? '解析记录归档视图（仅留存，不进入 RAG 索引）'
                          : '知识库文件解析视图（已导入 RAG 索引）'}
                        <span className="opacity-50">·</span>
                        <span>{(activeDoc.size_bytes / 1024).toFixed(1)} KB</span>
                        {activeDoc.tags.length > 0 && (
                          <span className="flex flex-wrap gap-1">
                            {activeDoc.tags.map((t) => (
                              <span key={t} className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px]">
                                #{t}
                              </span>
                            ))}
                          </span>
                        )}
                      </div>
                      <div className="markdown-body text-[13px] leading-relaxed">
                        {content.trim() ? (
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
                        ) : (
                          <div className="text-[var(--text-secondary)]">（暂无解析文本，可能是暂不支持的格式）</div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {editableDoc && (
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
              <div className="mx-auto flex max-w-[420px] flex-1 flex-col items-center justify-center gap-1.5 text-center text-[12px] leading-relaxed text-[var(--text-secondary)]">
                <span className="text-[13px] font-medium text-[var(--text-primary)]">
                  {subTab === 'library' ? '解析记录' : '知识库'}
                </span>
                <span>
                  {subTab === 'library'
                    ? '这里只留存上传与解析归档记录，不进入知识库 RAG 索引。'
                    : '知识库是唯一进入 RAG 索引的范围：可新建 Markdown 笔记，也可点击右上角上传文件解析后导入。'}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}


