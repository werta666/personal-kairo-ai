import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Trash2, Plus, Pencil, Search, ChevronDown, ChevronRight, Check, X, Sparkles, Database } from 'lucide-react'
import { api, type HarnessPlugin, type PluginRecord, type PluginTableInfo, type UIBlock } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

export function SchemaRenderer({ plugin, previewOnly = false }: { plugin: HarnessPlugin; previewOnly?: boolean }) {
  const { pushToast, setActiveNav } = useAppStore()
  const [recordsByCol, setRecordsByCol] = useState<Record<string, PluginRecord[]>>({})
  const [activeFilter, setActiveFilter] = useState<{ field?: string; equals?: string } | null>(null)

  const collections = Array.from(new Set((plugin.ui_schema || []).map((b) => b.collection || 'default')))

  const reloadAll = async () => {
    if (previewOnly) return
    const entries = await Promise.all(
      collections.map(async (col) => [col, await api.listPluginRecords(plugin.id, col).catch(() => [])] as const),
    )
    setRecordsByCol(Object.fromEntries(entries))
  }

  useEffect(() => {
    void reloadAll()
    setActiveFilter(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugin.id, previewOnly])

  const formFieldsByCol = useMemo(() => {
    const map: Record<string, NonNullable<UIBlock['fields']>> = {}
    for (const blk of plugin.ui_schema || []) {
      if (blk.type === 'record_form' && blk.fields) {
        map[blk.collection || 'default'] = blk.fields
      }
    }
    return map
  }, [plugin.ui_schema])

  return (
    <div className={previewOnly ? 'space-y-4 p-4' : 'mx-auto max-w-5xl space-y-5 p-7'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className={previewOnly ? 'm-0 text-[20px] font-semibold' : 'm-0 text-[26px] font-semibold tracking-tight'}>
              {plugin.name}
            </h1>
            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)] tabular-nums">
              v{plugin.version}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{plugin.description}</p>
        </div>

        {!previewOnly && (
          <button
            onClick={() => setActiveNav('harness-studio')}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" /> 编辑 / 迭代模块
          </button>
        )}
      </div>

      {(plugin.ui_schema || []).map((blk, idx) => (
        <BlockRenderer
          key={idx}
          plugin={plugin}
          block={blk}
          records={recordsByCol[blk.collection || 'default'] || []}
          formFields={formFieldsByCol[blk.collection || 'default'] || []}
          activeFilter={activeFilter}
          onFilterChange={setActiveFilter}
          previewOnly={previewOnly}
          onChanged={reloadAll}
          onNotify={(title, body) => pushToast({ title, body, kind: 'success' })}
        />
      ))}

      {!previewOnly && (plugin.manifest?.tables?.length || 0) > 0 && (
        <PluginTablesDrawer pluginId={plugin.id} />
      )}
    </div>
  )
}

function BlockRenderer({
  plugin,
  block,
  records,
  formFields,
  activeFilter,
  onFilterChange,
  previewOnly,
  onChanged,
  onNotify,
}: {
  plugin: HarnessPlugin
  block: UIBlock
  records: PluginRecord[]
  formFields: NonNullable<UIBlock['fields']>
  activeFilter: { field?: string; equals?: string } | null
  onFilterChange: (f: { field?: string; equals?: string } | null) => void
  previewOnly: boolean
  onChanged: () => Promise<void>
  onNotify: (t: string, b: string) => void
}) {
  const [formData, setFormData] = useState<Record<string, any>>({})
  const [formOpen, setFormOpen] = useState(true)
  const [tableSearch, setTableSearch] = useState('')
  const [editingRec, setEditingRec] = useState<PluginRecord | null>(null)
  const [editDraft, setEditDraft] = useState<Record<string, any>>({})

  if (block.type === 'kpi_grid') {
    const metrics = block.metrics || []
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {metrics.map((m, i) => {
          let val: string | number = m.value ?? 0
          if (m.agg === 'count') val = records.length
          else if (m.agg === 'count_where' && m.field) {
            val = records.filter((r) => String(r.data?.[m.field!] ?? '') === String(m.equals ?? '')).length
          } else if (m.agg === 'sum' && m.field) {
            val = records.reduce((acc, r) => acc + Number(r.data?.[m.field!] || 0), 0)
          }
          const isSelected =
            (m.agg === 'count' && !activeFilter) ||
            (m.agg === 'count_where' && activeFilter?.field === m.field && activeFilter?.equals === m.equals)
          const dotColor =
            m.tone === 'amber'
              ? 'bg-amber-500'
              : m.tone === 'green'
                ? 'bg-emerald-500'
                : m.tone === 'red'
                  ? 'bg-red-500'
                  : 'bg-[var(--accent)]'

          return (
            <button
              key={i}
              type="button"
              onClick={() => {
                if (m.agg === 'count') onFilterChange(null)
                else if (m.agg === 'count_where' && m.field) {
                  onFilterChange(
                    activeFilter?.equals === m.equals ? null : { field: m.field, equals: m.equals },
                  )
                }
              }}
              className={`apple-card p-4 text-left transition ${
                isSelected ? 'ring-1 ring-[var(--accent)]/50' : 'hover:border-[var(--accent)]/30'
              }`}
            >
              <div className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <span className={`h-2 w-2 rounded-full ${dotColor}`} />
                <span>{m.label}</span>
              </div>
              <div className="mt-1.5 text-[28px] font-semibold tracking-tight tabular-nums">{val}</div>
            </button>
          )
        })}
      </div>
    )
  }

  if (block.type === 'record_form') {
    const fields = block.fields || []
    const col = block.collection || 'default'
    const submit = async (e: React.FormEvent) => {
      e.preventDefault()
      if (previewOnly) return
      const payload = { ...formData }
      for (const f of fields) {
        if (f.type === 'select' && !payload[f.key] && f.options?.length) {
          payload[f.key] = f.options[0]
        }
      }
      await api.upsertPluginRecord(plugin.id, col, payload)
      setFormData({})
      await onChanged()
      onNotify(plugin.name, '已新增登记记录')
    }
    return (
      <div className="apple-card overflow-hidden">
        <button
          type="button"
          onClick={() => setFormOpen(!formOpen)}
          className="flex w-full items-center justify-between px-5 py-3 text-left text-[13.5px] font-semibold hover:bg-[var(--bg-canvas)]/50"
        >
          <span className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-[var(--accent)]" />
            {block.title || '快速登记'}
          </span>
          {formOpen ? <ChevronDown className="h-4 w-4 opacity-50" /> : <ChevronRight className="h-4 w-4 opacity-50" />}
        </button>

        {formOpen && (
          <form onSubmit={submit} className="border-t border-[var(--border-hairline)] p-5 pt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              {fields.map((f) => (
                <div key={f.key}>
                  <label className="mb-1 block text-[11px] text-[var(--text-secondary)]">{f.label}</label>
                  {f.type === 'select' ? (
                    <select
                      value={formData[f.key] || ''}
                      required={f.required}
                      onChange={(e) => setFormData({ ...formData, [f.key]: e.target.value })}
                      className="apple-input w-full px-3 py-2 text-[13px]"
                    >
                      <option value="">请选择...</option>
                      {(f.options || []).map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
                      required={f.required}
                      value={formData[f.key] || ''}
                      onChange={(e) => setFormData({ ...formData, [f.key]: e.target.value })}
                      placeholder={f.label}
                      className="apple-input w-full px-3 py-2 text-[13px]"
                    />
                  )}
                </div>
              ))}
            </div>
            <div className="mt-3.5 flex justify-end">
              <button type="submit" className="apple-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-[12.5px]">
                <Plus className="h-3.5 w-3.5" /> 登记保存
              </button>
            </div>
          </form>
        )}
      </div>
    )
  }

  if (block.type === 'data_table') {
    const cols = block.columns || []
    const col = block.collection || 'default'
    const statusField = formFields.find((f) => f.key === 'status' || f.type === 'select')
    const statusOptions = statusField?.options || ['进行中', '待续签', '已归档']

    const filteredRecords = records.filter((r) => {
      if (activeFilter?.field && String(r.data?.[activeFilter.field] ?? '') !== String(activeFilter.equals ?? '')) {
        return false
      }
      if (tableSearch.trim()) {
        const q = tableSearch.trim().toLowerCase()
        const joined = Object.values(r.data || {}).join(' ').toLowerCase()
        if (!joined.includes(q)) return false
      }
      return true
    })

    const cycleStatus = async (r: PluginRecord, key: string) => {
      if (previewOnly) return
      const cur = String(r.data?.[key] ?? '')
      const idx = statusOptions.indexOf(cur)
      const next = statusOptions[(idx + 1) % statusOptions.length]
      await api.upsertPluginRecord(plugin.id, col, { ...r.data, [key]: next }, r.id)
      await onChanged()
      onNotify(plugin.name, `状态已切换为「${next}」`)
    }

    const saveEdit = async () => {
      if (!editingRec || previewOnly) return
      await api.upsertPluginRecord(plugin.id, col, editDraft, editingRec.id)
      setEditingRec(null)
      await onChanged()
      onNotify(plugin.name, '记录已更新')
    }

    return (
      <div className="apple-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3">
          <div className="flex items-center gap-2.5">
            <span className="text-[14px] font-semibold">{block.title || '台账明细'}</span>
            <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
              {filteredRecords.length} 条
            </span>
            {activeFilter && (
              <button
                onClick={() => onFilterChange(null)}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] text-[var(--accent)]"
              >
                筛选：{activeFilter.equals} <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="relative w-52">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <input
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="搜索名称、对接人..."
              className="apple-input w-full py-1 pl-8 pr-2.5 text-[12px]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]">
              <tr>
                {cols.map((c) => (
                  <th key={c.key} className="px-4 py-2.5 font-medium">{c.label}</th>
                ))}
                <th className="w-20 px-4 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filteredRecords.map((r) => {
                const isEditing = editingRec?.id === r.id
                return (
                  <tr key={r.id} className="hover:bg-[var(--bg-canvas)]/60">
                    {cols.map((c) => {
                      const val = String(r.data?.[c.key] ?? '-')
                      if (isEditing) {
                        const fieldDef = formFields.find((f) => f.key === c.key)
                        return (
                          <td key={c.key} className="px-3 py-2">
                            {fieldDef?.type === 'select' ? (
                              <select
                                value={editDraft[c.key] || ''}
                                onChange={(e) => setEditDraft({ ...editDraft, [c.key]: e.target.value })}
                                className="apple-input w-full px-2 py-1 text-[12px]"
                              >
                                {(fieldDef.options || []).map((opt) => (
                                  <option key={opt} value={opt}>{opt}</option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={c.type === 'date' ? 'date' : c.type === 'number' ? 'number' : 'text'}
                                value={editDraft[c.key] ?? ''}
                                onChange={(e) => setEditDraft({ ...editDraft, [c.key]: e.target.value })}
                                className="apple-input w-full px-2 py-1 text-[12px]"
                              />
                            )}
                          </td>
                        )
                      }

                      if (c.type === 'badge') {
                        return (
                          <td key={c.key} className="px-4 py-2.5">
                            <button
                              type="button"
                              title="点击快速切换状态"
                              onClick={() => void cycleStatus(r, c.key)}
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition hover:opacity-80 ${badgeTone(val)}`}
                            >
                              {val}
                            </button>
                          </td>
                        )
                      }

                      if (c.type === 'date') {
                        const urgency = dueUrgency(val, String(r.data?.status ?? ''))
                        return (
                          <td key={c.key} className="px-4 py-2.5 tabular-nums">
                            <span>{val}</span>
                            {urgency === 'overdue' && (
                              <span className="ml-1.5 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] text-red-400">已逾期</span>
                            )}
                            {urgency === 'soon' && (
                              <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">临近</span>
                            )}
                          </td>
                        )
                      }

                      return (
                        <td key={c.key} className="px-4 py-2.5 tabular-nums font-medium">
                          {val}
                        </td>
                      )
                    })}

                    <td className="px-4 py-2.5 text-right">
                      {isEditing ? (
                        <div className="inline-flex items-center gap-1">
                          <button onClick={() => void saveEdit()} className="rounded p-1 text-emerald-500 hover:bg-emerald-500/10">
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button onClick={() => setEditingRec(null)} className="rounded p-1 text-[var(--text-secondary)] hover:bg-black/5">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => {
                              setEditingRec(r)
                              setEditDraft({ ...(r.data || {}) })
                            }}
                            title="编辑记录"
                            className="rounded p-1 text-[var(--text-secondary)] hover:text-[var(--accent)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={async () => {
                              if (previewOnly) return
                              await api.deletePluginRecord(plugin.id, r.id)
                              await onChanged()
                            }}
                            title="删除记录"
                            className="rounded p-1 text-[var(--text-secondary)] hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
              {filteredRecords.length === 0 && (
                <tr>
                  <td colSpan={cols.length + 1} className="py-10 text-center text-[12px] text-[var(--text-secondary)]">
                    {previewOnly ? '预览模式下暂无示例记录' : '暂无符合条件的记录'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  if (block.type === 'markdown_card') {
    return (
      <div className="apple-card markdown-body p-5">
        <div className="mb-2 text-[14px] font-semibold">{block.title}</div>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.content || ''}</ReactMarkdown>
      </div>
    )
  }

  if (block.type === 'action_bar') {
    return (
      <div className="apple-card flex flex-wrap items-center justify-between gap-3 p-4">
        <span className="text-[13px] font-medium">{block.title}</span>
        <div className="flex gap-2">
          {(block.actions || []).map((a, i) => (
            <button
              key={i}
              onClick={async () => {
                if (previewOnly) return
                await api.invokePluginAction(plugin.id, a.action, {})
                await onChanged()
                onNotify(plugin.name, `已执行动作：${a.label}`)
              }}
              className={a.style === 'primary' ? 'apple-btn-primary px-3 py-1.5 text-[12px]' : 'apple-btn-secondary px-3 py-1.5 text-[12px]'}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    )
  }

  if (block.type === 'html_widget') {
    return (
      <HTMLWidgetBlock
        plugin={plugin}
        block={block}
        previewOnly={previewOnly}
        onChanged={onChanged}
        onNotify={onNotify}
      />
    )
  }

  return null
}

function HTMLWidgetBlock({
  plugin,
  block,
  previewOnly,
  onChanged,
  onNotify,
}: {
  plugin: HarnessPlugin
  block: UIBlock
  previewOnly: boolean
  onChanged: () => Promise<void>
  onNotify: (t: string, b: string) => void
}) {
  const { theme } = useAppStore()
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(block.height && block.height > 80 ? block.height : 240)

  const srcDoc = useMemo(() => {
    const cs = typeof window !== 'undefined' ? getComputedStyle(document.documentElement) : null
    const v = (name: string, fb: string) => (cs?.getPropertyValue(name).trim() || fb)
    const vars = `
      :root {
        --bg-canvas: ${v('--bg-canvas', '#1a1a1d')};
        --bg-surface: ${v('--bg-surface', '#202024')};
        --bg-subtle: ${v('--bg-subtle', '#2b2b30')};
        --text-primary: ${v('--text-primary', '#f2f2f7')};
        --text-secondary: ${v('--text-secondary', '#8e8e93')};
        --border-hairline: ${v('--border-hairline', 'rgba(255,255,255,0.08)')};
        --accent: ${v('--accent', '#4c8dff')};
      }
      * { box-sizing: border-box; }
      body { margin: 0; padding: 16px; background: transparent; color: var(--text-primary); font: 13px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif; }
    `
    const bridge = `
      window.kairo = (() => {
        let seq = 0;
        const pending = {};
        window.addEventListener('message', (e) => {
          const d = e.data;
          if (!d || d.type !== 'kairo:resp' || !pending[d.reqId]) return;
          const { resolve, reject } = pending[d.reqId];
          delete pending[d.reqId];
          d.error ? reject(new Error(d.error)) : resolve(d.data);
        });
        const call = (op, args) => new Promise((resolve, reject) => {
          const reqId = ++seq;
          pending[reqId] = { resolve, reject };
          parent.postMessage({ type: 'kairo:call', reqId, op, args }, '*');
        });
        return {
          getTable: (table) => call('getTable', { table }),
          saveRow: (table, row) => call('saveRow', { table, row }),
          deleteRow: (table, id) => call('deleteRow', { table, id }),
          getRecords: (collection) => call('getRecords', { collection }),
          saveRecord: (collection, data, id) => call('saveRecord', { collection, data, id }),
          notify: (title, body) => parent.postMessage({ type: 'kairo:notify', title, body }, '*'),
          resize: () => parent.postMessage({ type: 'kairo:resize', height: document.documentElement.scrollHeight }, '*'),
        };
      })();
      window.addEventListener('load', () => setTimeout(() => window.kairo.resize(), 40));
      new ResizeObserver(() => window.kairo.resize()).observe(document.documentElement);
    `
    return `<!doctype html><html><head><meta charset="utf-8"><style>${vars}\n${block.css || ''}</style></head><body>${block.html || ''}<script>${bridge}<\/script></body></html>`
  }, [block.html, block.css, theme])

  useEffect(() => {
    const onMsg = async (e: MessageEvent) => {
      if (e.source !== iframeRef.current?.contentWindow) return
      const d = e.data
      if (!d || typeof d !== 'object') return
      if (d.type === 'kairo:resize' && typeof d.height === 'number' && !block.height) {
        setHeight(Math.max(120, Math.min(720, Math.ceil(d.height) + 4)))
        return
      }
      if (d.type === 'kairo:notify') {
        onNotify(d.title || plugin.name, d.body || '')
        return
      }
      if (d.type === 'kairo:call') {
        const reply = (data: any, error?: string) =>
          iframeRef.current?.contentWindow?.postMessage({ type: 'kairo:resp', reqId: d.reqId, data, error }, '*')
        if (previewOnly) {
          reply([])
          return
        }
        try {
          let data: any = null
          if (d.op === 'getTable') data = await api.listPluginTableRows(plugin.id, d.args.table)
          else if (d.op === 'saveRow') {
            data = await api.upsertPluginTableRow(plugin.id, d.args.table, d.args.row || {})
            await onChanged()
          } else if (d.op === 'deleteRow') {
            data = await api.deletePluginTableRow(plugin.id, d.args.table, d.args.id)
            await onChanged()
          } else if (d.op === 'getRecords') data = await api.listPluginRecords(plugin.id, d.args.collection || 'default')
          else if (d.op === 'saveRecord') {
            data = await api.upsertPluginRecord(plugin.id, d.args.collection || 'default', d.args.data || {}, d.args.id)
            await onChanged()
          }
          reply(data)
        } catch (err: any) {
          reply(null, err?.message || 'operation failed')
        }
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [plugin.id, plugin.name, block.height, previewOnly, onChanged, onNotify])

  return (
    <div className="apple-card overflow-hidden">
      {block.title && (
        <div className="border-b border-[var(--border-hairline)] px-4 py-2.5 text-[13px] font-semibold">
          {block.title}
        </div>
      )}
      <iframe
        ref={iframeRef}
        title={block.title || 'HTML Widget'}
        sandbox="allow-scripts allow-forms"
        srcDoc={srcDoc}
        style={{ height }}
        className="w-full border-0 bg-transparent"
      />
    </div>
  )
}

function PluginTablesDrawer({ pluginId }: { pluginId: string }) {
  const [open, setOpen] = useState(false)
  const [tables, setTables] = useState<PluginTableInfo[]>([])
  const [activeTbl, setActiveTbl] = useState('')
  const [rows, setRows] = useState<Record<string, any>[]>([])

  useEffect(() => {
    if (!open) return
    void api.listPluginTables(pluginId).then((list) => {
      setTables(list)
      if (list.length > 0 && !activeTbl) setActiveTbl(list[0].name)
    }).catch(() => {})
  }, [open, pluginId, activeTbl])

  useEffect(() => {
    if (!open || !activeTbl) return
    void api.listPluginTableRows(pluginId, activeTbl).then(setRows).catch(() => setRows([]))
  }, [open, pluginId, activeTbl])

  return (
    <div className="apple-card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-[12.5px] font-medium hover:bg-[var(--bg-subtle)]/40"
      >
        <span className="flex items-center gap-2">
          <Database className="h-3.5 w-3.5 text-[var(--accent)]" />
          插件专属数据表（卸载插件时自动清理）
        </span>
        {open ? <ChevronDown className="h-4 w-4 opacity-60" /> : <ChevronRight className="h-4 w-4 opacity-60" />}
      </button>
      {open && (
        <div className="space-y-3 border-t border-[var(--border-hairline)] p-4 text-[12px]">
          {tables.length === 0 ? (
            <div className="text-[var(--text-secondary)]">暂无已建数据表</div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {tables.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => setActiveTbl(t.name)}
                    className={`rounded-lg px-2.5 py-1 ${
                      activeTbl === t.name ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {t.physical_table} ({t.row_count})
                  </button>
                ))}
              </div>
              <div className="max-h-56 overflow-auto rounded-xl border border-[var(--border-hairline)] p-2 font-mono text-[11px]">
                {rows.length === 0 ? '暂无数据行' : JSON.stringify(rows, null, 2)}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function badgeTone(status: string): string {
  if (status.includes('待') || status.includes('预警')) return 'bg-amber-500/15 text-amber-500'
  if (status.includes('归档') || status.includes('完成') || status.includes('已')) return 'bg-emerald-500/15 text-emerald-500'
  if (status.includes('逾期') || status.includes('异常')) return 'bg-red-500/15 text-red-400'
  return 'bg-[var(--accent-soft)] text-[var(--accent)]'
}

function dueUrgency(dateStr: string, status: string): 'none' | 'soon' | 'overdue' {
  if (!dateStr || dateStr === '-' || status.includes('归档') || status.includes('完成')) return 'none'
  const t = Date.parse(dateStr)
  if (Number.isNaN(t)) return 'none'
  const diffDays = (t - Date.now()) / (1000 * 3600 * 24)
  if (diffDays < -1) return 'overdue'
  if (diffDays <= 7) return 'soon'
  return 'none'
}
