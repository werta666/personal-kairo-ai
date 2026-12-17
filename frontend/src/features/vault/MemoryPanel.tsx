import { useEffect, useMemo, useState } from 'react'
import { Brain, Plus, Search, Trash2 } from 'lucide-react'
import { api, type MemoryItem } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

const KIND_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: '全部' },
  { value: 'profile', label: '用户画像' },
  { value: 'preference', label: '偏好' },
  { value: 'fact', label: '事实' },
  { value: 'event', label: '事件/约定' },
]

const KIND_LABEL: Record<string, string> = {
  profile: '用户画像',
  preference: '偏好',
  fact: '事实',
  event: '事件/约定',
}

const KIND_TONE: Record<string, string> = {
  profile: 'bg-[#5B8DEF]/12 text-[#7EAEFF]',
  preference: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  fact: 'bg-emerald-500/12 text-emerald-400',
  event: 'bg-amber-500/12 text-amber-400',
}

export function MemoryPanel() {
  const { pushToast } = useAppStore()
  const [items, setItems] = useState<MemoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [kindFilter, setKindFilter] = useState('')
  const [query, setQuery] = useState('')
  const [newContent, setNewContent] = useState('')
  const [newKind, setNewKind] = useState('preference')
  const [saving, setSaving] = useState(false)

  const load = async (kind = kindFilter, q = query) => {
    setLoading(true)
    try {
      const list = await api.listMemories(kind, q)
      setItems(list || [])
    } catch (err: any) {
      pushToast({ title: '长期记忆加载失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load('', '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const filtered = useMemo(() => {
    if (!kindFilter) return items
    return items.filter((m) => m.kind === kindFilter)
  }, [items, kindFilter])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const content = newContent.trim()
    if (!content) return
    setSaving(true)
    try {
      await api.createMemory({ kind: newKind, content, importance: 4 })
      setNewContent('')
      await load(kindFilter, query)
      pushToast({ title: '已加入长期记忆', body: content.slice(0, 28), kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const remove = async (id: string, content: string) => {
    try {
      await api.deleteMemory(id)
      setItems((prev) => prev.filter((m) => m.id !== id))
      pushToast({ title: '已删除记忆', body: content.slice(0, 28), kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '删除失败', body: err?.message || '', kind: 'warning' })
    }
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-[960px] flex-col gap-3 overflow-hidden">
      {/* 顶部控制卡 */}
      <div className="shrink-0 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Brain className="h-4 w-4" />
            </span>
            <div>
              <h2 className="m-0 text-[14px] font-semibold tracking-tight">长期记忆</h2>
              <p className="mb-0 mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                对话结束后自动抽取值得长期记住的信息；与已有记忆高度相似时合并更新，可手动补充或删除
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] tabular-nums">
            {filtered.length} 条
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
            {KIND_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setKindFilter(opt.value)}
                className={`rounded-md px-2 py-1 text-[11px] transition ${
                  kindFilter === opt.value
                    ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void load(kindFilter, query)
            }}
            className="relative ml-auto"
          >
            <Search className="pointer-events-none absolute left-2.5 top-1.5 h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="按关键词回忆…"
              className="apple-input w-44 py-1 pl-7 pr-2.5 text-[11.5px]"
            />
          </form>
        </div>

        <form onSubmit={submit} className="mt-2.5 flex items-center gap-2">
          <select
            value={newKind}
            onChange={(e) => setNewKind(e.target.value)}
            className="apple-input w-[92px] shrink-0 px-2 py-1.5 text-[11.5px]"
          >
            <option value="preference">偏好</option>
            <option value="profile">用户画像</option>
            <option value="fact">事实</option>
            <option value="event">事件/约定</option>
          </select>
          <input
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder="手动添加一条希望助手永远记住的信息…"
            className="apple-input min-w-0 flex-1 px-3 py-1.5 text-[11.5px]"
          />
          <button
            type="submit"
            disabled={saving || !newContent.trim()}
            className="apple-btn-primary flex shrink-0 items-center gap-1 px-3 py-1.5 text-[11.5px] disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" /> 记住
          </button>
        </form>
      </div>

      {/* 记忆列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {loading ? (
          <div className="py-16 text-center text-[12px] text-[var(--text-secondary)]">正在加载长期记忆…</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-16 text-center">
            <Brain className="h-6 w-6 text-[var(--text-secondary)] opacity-50" />
            <div className="text-[12.5px] font-medium">还没有长期记忆</div>
            <div className="max-w-[300px] text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              和助手正常聊天即可，它会自动提炼你的稳定偏好、身份与重要事实
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {filtered.map((m) => (
              <div
                key={m.id}
                className="group flex flex-col gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 transition-colors hover:border-[var(--accent)]/25"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                      KIND_TONE[m.kind] || 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {KIND_LABEL[m.kind] || '记忆'}
                  </span>
                  <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-secondary)]">
                    <span>{m.source === 'manual' ? '手动添加' : '对话沉淀'}</span>
                    <span className="opacity-40">·</span>
                    <span className="tabular-nums">{new Date(m.updated_at).toLocaleDateString('zh-CN')}</span>
                    <button
                      type="button"
                      onClick={() => void remove(m.id, m.content)}
                      title="删除这条记忆"
                      className="rounded-md p-0.5 opacity-0 transition hover:bg-[var(--bg-subtle)] group-hover:opacity-100"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                {m.title && <div className="text-[12.5px] font-semibold leading-snug">{m.title}</div>}
                <div className="line-clamp-4 text-[12px] leading-relaxed text-[var(--text-secondary)]">{m.content}</div>
                {m.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {m.tags.slice(0, 4).map((t) => (
                      <span
                        key={t}
                        className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-secondary)]"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
