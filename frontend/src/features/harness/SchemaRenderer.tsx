import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Trash2, Plus } from 'lucide-react'
import { api, type HarnessPlugin, type PluginRecord, type UIBlock } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

export function SchemaRenderer({ plugin }: { plugin: HarnessPlugin }) {
  const { pushToast } = useAppStore()
  const [recordsByCol, setRecordsByCol] = useState<Record<string, PluginRecord[]>>({})

  const collections = Array.from(
    new Set((plugin.ui_schema || []).map((b) => b.collection || 'default')),
  )

  const reloadAll = async () => {
    const entries = await Promise.all(
      collections.map(async (col) => [col, await api.listPluginRecords(plugin.id, col).catch(() => [])] as const),
    )
    setRecordsByCol(Object.fromEntries(entries))
  }

  useEffect(() => {
    void reloadAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugin.id])

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-7">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="m-0 text-[26px] font-semibold tracking-tight">{plugin.name}</h1>
          <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
            Harness v{plugin.version}
          </span>
        </div>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{plugin.description}</p>
      </div>

      {(plugin.ui_schema || []).map((blk, idx) => (
        <BlockRenderer
          key={idx}
          plugin={plugin}
          block={blk}
          records={recordsByCol[blk.collection || 'default'] || []}
          onChanged={reloadAll}
          onNotify={(title, body) => pushToast({ title, body, kind: 'success' })}
        />
      ))}
    </div>
  )
}

function BlockRenderer({
  plugin,
  block,
  records,
  onChanged,
  onNotify,
}: {
  plugin: HarnessPlugin
  block: UIBlock
  records: PluginRecord[]
  onChanged: () => Promise<void>
  onNotify: (t: string, b: string) => void
}) {
  const [formData, setFormData] = useState<Record<string, any>>({})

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
          return (
            <div key={i} className="apple-card p-4">
              <div className="text-[12px] text-[var(--text-secondary)]">{m.label}</div>
              <div className="mt-1 text-[26px] font-semibold tracking-tight tabular-nums">{val}</div>
            </div>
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
      await api.upsertPluginRecord(plugin.id, col, formData)
      setFormData({})
      await onChanged()
      onNotify(plugin.name, '已新增记录')
    }
    return (
      <form onSubmit={submit} className="apple-card p-5">
        <div className="mb-3 text-[14px] font-semibold">{block.title || '新增记录'}</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          {fields.map((f) =>
            f.type === 'select' ? (
              <select
                key={f.key}
                value={formData[f.key] || ''}
                required={f.required}
                onChange={(e) => setFormData({ ...formData, [f.key]: e.target.value })}
                className="apple-input px-3 py-2 text-[13px]"
              >
                <option value="">选择{f.label}</option>
                {(f.options || []).map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            ) : (
              <input
                key={f.key}
                type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
                required={f.required}
                value={formData[f.key] || ''}
                onChange={(e) => setFormData({ ...formData, [f.key]: e.target.value })}
                placeholder={f.label}
                className="apple-input px-3 py-2 text-[13px]"
              />
            ),
          )}
        </div>
        <button type="submit" className="apple-btn-primary mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px]">
          <Plus className="h-3.5 w-3.5" /> 提交保存
        </button>
      </form>
    )
  }

  if (block.type === 'data_table') {
    const cols = block.columns || []
    return (
      <div className="apple-card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-5 py-3.5 text-[14px] font-semibold">
          {block.title || '数据列表'}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]">
              <tr>
                {cols.map((c) => (
                  <th key={c.key} className="px-4 py-2.5 font-medium">{c.label}</th>
                ))}
                <th className="w-12 px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {records.map((r) => (
                <tr key={r.id} className="hover:bg-[var(--bg-canvas)]">
                  {cols.map((c) => (
                    <td key={c.key} className="px-4 py-2.5 tabular-nums">
                      {c.type === 'badge' ? (
                        <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px]">
                          {String(r.data?.[c.key] ?? '-')}
                        </span>
                      ) : (
                        String(r.data?.[c.key] ?? '-')
                      )}
                    </td>
                  ))}
                  <td className="px-4 py-2.5 text-right">
                    <button
                      onClick={async () => {
                        await api.deletePluginRecord(plugin.id, r.id)
                        await onChanged()
                      }}
                      className="text-[var(--text-secondary)] hover:text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {records.length === 0 && (
                <tr>
                  <td colSpan={cols.length + 1} className="py-10 text-center text-[12px] text-[var(--text-secondary)]">
                    暂无数据记录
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

  return null
}
