import { useState } from 'react'
import { Check, Sparkles, Power, Trash2, ShieldAlert } from 'lucide-react'
import { api } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

export function HarnessStudioView() {
  const { plugins, refreshHarness, setActiveNav, askAI, pushToast } = useAppStore()
  const [promptInput, setPromptInput] = useState('')

  const staging = plugins.filter((p) => p.status === 'staging')
  const installed = plugins.filter((p) => p.status !== 'staging')

  const createQuickExpenseTemplate = async () => {
    await api.proposeHarness({
      id: 'expense-ledger',
      name: '差旅与发票台账',
      description: 'AI 生成的极简报销记录模块，带统计指标与明细表',
      icon: 'Receipt',
      version: '1.0.0',
      sidebar_entry: true,
      permissions: ['records:rw'],
      ui_schema: [
        {
          type: 'kpi_grid',
          title: '报销汇总',
          collection: 'expenses',
          metrics: [
            { label: '单据数量', agg: 'count' },
            { label: '累计金额', agg: 'sum', field: 'amount' },
            { label: '待报销', agg: 'count_where', field: 'status', equals: '待报销' },
          ],
        },
        {
          type: 'record_form',
          title: '登记新票据',
          collection: 'expenses',
          fields: [
            { key: 'item', label: '消费项目', type: 'text', required: true },
            { key: 'amount', label: '金额', type: 'number', required: true },
            { key: 'date', label: '日期', type: 'date' },
            { key: 'status', label: '状态', type: 'select', options: ['待报销', '已报销'] },
          ],
        },
        {
          type: 'data_table',
          title: '票据明细',
          collection: 'expenses',
          columns: [
            { key: 'item', label: '项目', type: 'text' },
            { key: 'amount', label: '金额', type: 'number' },
            { key: 'date', label: '日期', type: 'date' },
            { key: 'status', label: '状态', type: 'badge' },
          ],
        },
      ],
      actions: [{ name: 'add_expense', description: '新增报销单据', type: 'record_upsert', collection: 'expenses' }],
    })
    await refreshHarness()
    pushToast({ title: '已生成扩展草案', body: '请在下方审批启用，侧边栏将即时出现入口', kind: 'info' })
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 text-[26px] font-semibold tracking-tight">Harness 模块扩展中心</h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            类似 DeepSeek Harness：让 AI 为自己新增独立功能入口与数据工具，经你审批后零重启热生效
          </p>
        </div>
        <button onClick={createQuickExpenseTemplate} className="apple-btn-secondary px-3.5 py-2 text-[12px]">
          + 试玩示例模块（差旅台账）
        </button>
      </div>

      {/* Ask AI to build a new module */}
      <div className="apple-card flex flex-col gap-3 p-5 sm:flex-row sm:items-center">
        <div className="flex flex-1 items-center gap-2.5">
          <Sparkles className="h-5 w-5 shrink-0 text-[var(--accent)]" />
          <input
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder="描述你想让 AI 给你新增的软件模块（例如：帮我加一个「客户跟进与回访提醒」入口）"
            className="apple-input w-full px-3.5 py-2 text-[13px]"
          />
        </div>
        <button
          onClick={() => {
            const q = promptInput.trim() || '帮我设计并用 propose_harness_plugin 创建一个「项目里程碑追踪」模块入口'
            askAI(`请调用 propose_harness_plugin 工具为 Kairo 创建一个可扩展模块：${q}`)
            setPromptInput('')
          }}
          className="apple-btn-primary shrink-0 px-4 py-2 text-[13px]"
        >
          让 AI 生成模块
        </button>
      </div>

      {/* Staging approvals */}
      {staging.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-amber-600 dark:text-amber-400">
            <ShieldAlert className="h-4 w-4" /> 待审批模块 ({staging.length})
          </div>
          {staging.map((p) => (
            <div key={p.id} className="apple-card flex flex-wrap items-center justify-between gap-4 border-amber-500/40 p-5">
              <div>
                <div className="text-[15px] font-semibold">{p.name}</div>
                <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{p.description}</div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5">ID: {p.id}</span>
                  {(p.manifest?.permissions || []).map((perm) => (
                    <span key={perm} className="rounded bg-amber-500/10 px-2 py-0.5 text-amber-600 dark:text-amber-400">
                      权限: {perm}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={async () => {
                    await api.deleteHarness(p.id)
                    await refreshHarness()
                  }}
                  className="apple-btn-secondary px-3 py-1.5 text-[12px]"
                >
                  拒绝
                </button>
                <button
                  onClick={async () => {
                    await api.approveHarness(p.id)
                    await refreshHarness()
                    pushToast({ title: '模块已热加载启用', body: `侧边栏已新增「${p.name}」`, kind: 'success' })
                  }}
                  className="apple-btn-primary flex items-center gap-1 px-3.5 py-1.5 text-[12px]"
                >
                  <Check className="h-3.5 w-3.5" /> 批准并热启用
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Installed modules */}
      <div className="apple-card p-5">
        <h2 className="m-0 mb-3 text-[15px] font-semibold">已安装扩展模块 ({installed.length})</h2>
        <div className="divide-y divide-[var(--border-hairline)]">
          {installed.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0">
              <div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => p.status === 'active' && setActiveNav(`plugin:${p.id}`)}
                    className="text-[14px] font-semibold hover:text-[var(--accent)]"
                  >
                    {p.name}
                  </button>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      p.status === 'active'
                        ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {p.status === 'active' ? '运行中' : '已停用'}
                  </span>
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{p.description}</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    await api.toggleHarness(p.id, p.status !== 'active')
                    await refreshHarness()
                  }}
                  className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                >
                  <Power className="h-3.5 w-3.5" /> {p.status === 'active' ? '停用' : '启用'}
                </button>
                <button
                  onClick={async () => {
                    await api.deleteHarness(p.id)
                    await refreshHarness()
                  }}
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
