import { useEffect, useMemo, useState } from 'react'
import { Search, FileText, BookOpen, Workflow, Puzzle, Sparkles } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'

export function CommandPalette() {
  const {
    spotlightOpen,
    setSpotlightOpen,
    documents,
    skills,
    plugins,
    setActiveNav,
    openMemoryNote,
    askAI,
  } = useAppStore()
  const [query, setQuery] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSpotlightOpen(!spotlightOpen)
      } else if (e.key === 'Escape' && spotlightOpen) {
        setSpotlightOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [spotlightOpen, setSpotlightOpen])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    const items: { id: string; title: string; subtitle: string; icon: 'memory' | 'doc' | 'skill' | 'plugin'; onSelect: () => void }[] = []

    for (const d of documents) {
      if (!q || d.title.toLowerCase().includes(q) || d.rel_path.toLowerCase().includes(q)) {
        items.push({
          id: `doc:${d.id}`,
          title: d.title,
          subtitle: d.rel_path,
          icon: d.kind === 'memory' ? 'memory' : 'doc',
          onSelect: () => {
            if (d.kind === 'memory') openMemoryNote(d.rel_path)
            else setActiveNav('vault')
            setSpotlightOpen(false)
          },
        })
      }
    }

    for (const s of skills) {
      if (!q || s.skill.name.toLowerCase().includes(q) || s.skill.id.toLowerCase().includes(q)) {
        items.push({
          id: `skill:${s.skill.id}`,
          title: s.skill.name,
          subtitle: `技能收集 ${s.filled_count}/${s.total_required}`,
          icon: 'skill',
          onSelect: () => {
            setActiveNav('skills')
            setSpotlightOpen(false)
          },
        })
      }
    }

    for (const p of plugins) {
      if (p.status !== 'active') continue
      if (!q || p.name.toLowerCase().includes(q)) {
        items.push({
          id: `plugin:${p.id}`,
          title: p.name,
          subtitle: `Harness 模块 · ${p.version}`,
          icon: 'plugin',
          onSelect: () => {
            setActiveNav(`plugin:${p.id}`)
            setSpotlightOpen(false)
          },
        })
      }
    }
    return items.slice(0, 12)
  }, [query, documents, skills, plugins, openMemoryNote, setActiveNav, setSpotlightOpen])

  if (!spotlightOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/25 pt-24 backdrop-blur-xs"
      onClick={() => setSpotlightOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-hairline)] px-4 py-3.5">
          <Search className="h-4 w-4 text-[var(--text-secondary)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索资料、[[记忆笔记]]、Skill 或 Harness 模块..."
            className="w-full bg-transparent text-[15px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
          />
          <kbd className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">ESC</kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {results.map((item) => (
            <button
              key={item.id}
              onClick={item.onSelect}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-[var(--bg-subtle)]"
            >
              <div className="flex items-center gap-3 min-w-0">
                {item.icon === 'memory' && <BookOpen className="h-4 w-4 shrink-0 text-[var(--accent)]" />}
                {item.icon === 'doc' && <FileText className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />}
                {item.icon === 'skill' && <Workflow className="h-4 w-4 shrink-0 text-emerald-500" />}
                {item.icon === 'plugin' && <Puzzle className="h-4 w-4 shrink-0 text-violet-500" />}
                <div className="truncate">
                  <div className="truncate text-[13px] font-medium">{item.title}</div>
                  <div className="truncate text-[11px] text-[var(--text-secondary)]">{item.subtitle}</div>
                </div>
              </div>
            </button>
          ))}
          {query.trim() && (
            <button
              onClick={() => {
                askAI(query.trim())
                setSpotlightOpen(false)
                setQuery('')
              }}
              className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
            >
              <Sparkles className="h-4 w-4" />
              询问 AI 助手：“{query.trim()}”
            </button>
          )}
          {results.length === 0 && !query.trim() && (
            <div className="py-8 text-center text-[13px] text-[var(--text-secondary)]">输入关键词快速跳转工作区</div>
          )}
        </div>
      </div>
    </div>
  )
}
