import { useMemo, useState } from 'react'
import {
  Check,
  Sparkles,
  Power,
  Trash2,
  ShieldAlert,
  Pencil,
  History,
  RotateCcw,
  ShieldCheck,
  Save,
  X,
} from 'lucide-react'
import { api, type HarnessPlugin } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'
import { SchemaRenderer } from './SchemaRenderer'

export function HarnessStudioView() {
  const { plugins, refreshHarness, setActiveNav, askAI, pushToast } = useAppStore()
  const [promptInput, setPromptInput] = useState('')
  const [editingPlugin, setEditingPlugin] = useState<HarnessPlugin | null>(null)
  const [jsonText, setJsonText] = useState('')
  const [quality, setQuality] = useState<{ score: number; warnings: string[]; errors: string[] } | null>(null)
  const [historyVersions, setHistoryVersions] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const staging = plugins.filter((p) => p.status === 'staging')
  const installed = plugins.filter((p) => p.status !== 'staging')

  const openEditor = async (p: HarnessPlugin) => {
    setEditingPlugin(p)
    const fullSpec = {
      id: p.id,
      name: p.name,
      description: p.description,
      icon: p.icon,
      version: p.version,
      sidebar_entry: p.sidebar_entry,
      permissions: p.manifest?.permissions || [],
      tables: p.manifest?.tables || [],
      ui_schema: p.ui_schema || [],
      actions: p.manifest?.actions || [],
    }
    const rawStr = JSON.stringify(fullSpec, null, 2)
    setJsonText(rawStr)
    const [rep, hist] = await Promise.all([
      api.validateHarness(fullSpec).catch(() => null),
      api.getHarnessHistory(p.id).catch(() => ({ versions: [] })),
    ])
    setQuality(rep)
    setHistoryVersions(hist.versions || [])
  }

  const parsedPreview = useMemo<HarnessPlugin | null>(() => {
    if (!editingPlugin) return null
    try {
      const obj = JSON.parse(jsonText)
      return {
        ...editingPlugin,
        name: obj.name || editingPlugin.name,
        description: obj.description || editingPlugin.description,
        version: obj.version || editingPlugin.version,
        ui_schema: Array.isArray(obj.ui_schema) ? obj.ui_schema : editingPlugin.ui_schema,
      }
    } catch {
      return null
    }
  }, [editingPlugin, jsonText])

  const runValidate = async () => {
    try {
      const obj = JSON.parse(jsonText)
      const rep = await api.validateHarness(obj)
      setQuality(rep)
    } catch (err: any) {
      setQuality({ score: 0, warnings: [], errors: [err?.message || 'JSON 格式错误'] })
    }
  }

  const saveEdit = async () => {
    if (!editingPlugin) return
    setSaving(true)
    try {
      const obj = JSON.parse(jsonText)
      const rep = await api.validateHarness(obj)
      setQuality(rep)
      if (rep.errors.length > 0) {
        pushToast({ title: '质量校验未通过', body: rep.errors[0], kind: 'warning' })
        return
      }
      const updated = await api.updateHarness(editingPlugin.id, obj)
      await refreshHarness()
      const hist = await api.getHarnessHistory(editingPlugin.id).catch(() => ({ versions: [] }))
      setHistoryVersions(hist.versions || [])
      setEditingPlugin(updated)
      setJsonText(
        JSON.stringify(
          {
            id: updated.id,
            name: updated.name,
            description: updated.description,
            icon: updated.icon,
            version: updated.version,
            sidebar_entry: updated.sidebar_entry,
            permissions: updated.manifest?.permissions || [],
            tables: updated.manifest?.tables || [],
            ui_schema: updated.ui_schema || [],
            actions: updated.manifest?.actions || [],
          },
          null,
          2,
        ),
      )
      pushToast({ title: '模块已迭代保存', body: `${updated.name} 已升级至 v${updated.version}`, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '请检查 JSON', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const createQuickExpenseTemplate = async () => {
    await api.proposeHarness({
      id: 'expense-ledger',
      name: '差旅与发票台账',
      description: 'AI 生成的极简报销记录模块，带统计指标与明细表',
      icon: 'Receipt',
      version: '1.0.0',
      sidebar_entry: true,
      permissions: ['records:rw', 'tables:rw'],
      tables: [
        {
          name: 'expenses',
          description: '差旅与票据独立数据表',
          columns: [
            { name: 'item', type: 'text', required: true },
            { name: 'amount', type: 'number', required: true },
            { name: 'date', type: 'date' },
            { name: 'status', type: 'text' },
          ],
        },
      ],
      ui_schema: [
        {
          type: 'html_widget',
          title: '预算仪表盘（HTML + CSS 嵌套组件）',
          table: 'expenses',
          height: 155,
          css: `.wrap{display:flex;gap:12px;align-items:center;justify-content:space-between}.card{flex:1;padding:12px 14px;border-radius:12px;background:var(--bg-subtle);border:1px solid var(--border-hairline)}.num{font-size:22px;font-weight:700;color:var(--accent);margin-top:4px}.bar{height:8px;border-radius:99px;background:rgba(128,128,128,.2);overflow:hidden;margin-top:8px}.fill{height:100%;background:linear-gradient(90deg,var(--accent),#34d399);transition:width .4s}`,
          html: `<div class="wrap"><div class="card"><div>专属数据表记录数</div><div class="num" id="cnt">0</div></div><div class="card"><div>月度预算使用率 (上限 ¥5000)</div><div class="num" id="pct">0%</div><div class="bar"><div class="fill" id="bar" style="width:0%"></div></div></div></div><script>(async()=>{try{const rows=await kairo.getTable('expenses');const sum=rows.reduce((a,r)=>a+Number(r.amount||0),0);const p=Math.min(100,Math.round(sum/50));document.getElementById('cnt').textContent=rows.length+' 条';document.getElementById('pct').textContent='¥'+sum+' ('+p+'%)';document.getElementById('bar').style.width=p+'%';}catch{}})()</script>`,
        },
        {
          type: 'kpi_grid',
          title: '报销汇总',
          collection: 'expenses',
          metrics: [
            { label: '单据数量', agg: 'count', tone: 'blue' },
            { label: '累计金额', agg: 'sum', field: 'amount', tone: 'green' },
            { label: '待报销', agg: 'count_where', field: 'status', equals: '待报销', tone: 'amber' },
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
    <div className="mx-auto max-w-6xl space-y-6 p-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 text-[26px] font-semibold tracking-tight">Harness 模块扩展中心</h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            支持质量评分校验、二次可视化编辑、AI 持续迭代与版本快照回滚，所有模块零重启热生效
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
            askAI(`请切换并调用 propose_harness_plugin 工具为 Kairo 创建一个可扩展模块（可结合 tables 专属数据表与 html_widget 嵌套 HTML/CSS 交互组件）：${q}`)
            setPromptInput('')
          }}
          className="apple-btn-primary shrink-0 px-4 py-2 text-[13px]"
        >
          让 AI 生成模块
        </button>
      </div>

      {/* Split Live Editor + Preview for Secondary Editing & Iteration */}
      {editingPlugin && (
        <div className="apple-card overflow-hidden border-[var(--accent)]/40">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-chrome)] px-5 py-3">
            <div className="flex items-center gap-2.5">
              <Pencil className="h-4 w-4 text-[var(--accent)]" />
              <span className="text-[14px] font-semibold">二次编辑与迭代：{editingPlugin.name}</span>
              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] tabular-nums">
                v{editingPlugin.version}
              </span>
              {quality && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    quality.errors.length > 0
                      ? 'bg-red-500/15 text-red-400'
                      : quality.score >= 90
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : 'bg-amber-500/15 text-amber-500'
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" /> 质量评分 {quality.score}/100
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {historyVersions.length > 0 && (
                <div className="flex items-center gap-1">
                  <History className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <select
                    defaultValue=""
                    onChange={async (e) => {
                      const ver = e.target.value
                      if (!ver) return
                      const rolled = await api.rollbackHarness(editingPlugin.id, ver)
                      await refreshHarness()
                      await openEditor(rolled)
                      pushToast({ title: '已回滚版本', body: `恢复至 v${ver}`, kind: 'success' })
                    }}
                    className="apple-input px-2 py-1 text-[11.5px]"
                  >
                    <option value="">历史快照回滚 ({historyVersions.length})</option>
                    {historyVersions.map((v) => (
                      <option key={v} value={v}>
                        回滚至 v{v}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                onClick={() => {
                  askAI(
                    `请使用 update_harness_plugin 对现有模块「${editingPlugin.id}」进行优化升级（保持 ID 不变）。当前配置如下：\n\`\`\`json\n${jsonText}\n\`\`\`\n我的优化需求：`,
                  )
                }}
                className="apple-btn-secondary flex items-center gap-1 px-3 py-1.5 text-[12px] text-[var(--accent)]"
              >
                <Sparkles className="h-3.5 w-3.5" /> 让 AI 迭代
              </button>
              <button onClick={() => void runValidate()} className="apple-btn-secondary px-3 py-1.5 text-[12px]">
                质量检查
              </button>
              <button onClick={() => void saveEdit()} disabled={saving} className="apple-btn-primary flex items-center gap-1 px-3.5 py-1.5 text-[12px]">
                <Save className="h-3.5 w-3.5" /> {saving ? '保存中...' : '保存并升级版本'}
              </button>
              <button onClick={() => setEditingPlugin(null)} className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {quality && (quality.errors.length > 0 || quality.warnings.length > 0) && (
            <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-2 text-[12px]">
              {quality.errors.map((e, i) => (
                <div key={i} className="text-red-400">错误：{e}</div>
              ))}
              {quality.warnings.map((w, i) => (
                <div key={i} className="text-amber-500">提示：{w}</div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2">
            <div className="flex flex-col border-b border-[var(--border-hairline)] lg:border-b-0 lg:border-r">
              <div className="border-b border-[var(--border-hairline)] px-4 py-2 text-[11px] text-[var(--text-secondary)]">
                plugin.json 结构定义（支持修改字段、KPI、表单、表格列与权限）
              </div>
              <textarea
                rows={18}
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                className="flex-1 resize-none bg-transparent p-4 font-mono text-[12px] leading-relaxed outline-none"
              />
            </div>

            <div className="max-h-[460px] overflow-y-auto bg-[var(--bg-canvas)]">
              <div className="border-b border-[var(--border-hairline)] px-4 py-2 text-[11px] text-[var(--text-secondary)]">
                实时界面预览（Apple UI Schema）
              </div>
              {parsedPreview ? (
                <SchemaRenderer plugin={parsedPreview} previewOnly />
              ) : (
                <div className="p-8 text-center text-[12px] text-red-400">JSON 语法有误，修正后实时预览</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Staging approvals */}
      {staging.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-amber-500">
            <ShieldAlert className="h-4 w-4" /> 待审批模块 ({staging.length})
          </div>
          {staging.map((p) => (
            <div key={p.id} className="apple-card flex flex-wrap items-center justify-between gap-4 border-amber-500/40 p-5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-semibold">{p.name}</span>
                  <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] tabular-nums">v{p.version}</span>
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{p.description}</div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5">ID: {p.id}</span>
                  {(p.manifest?.permissions || []).map((perm) => (
                    <span key={perm} className="rounded bg-amber-500/10 px-2 py-0.5 text-amber-500">
                      权限: {perm}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => void openEditor(p)} className="apple-btn-secondary flex items-center gap-1 px-3 py-1.5 text-[12px]">
                  <Pencil className="h-3.5 w-3.5" /> 检查 / 修改
                </button>
                <button
                  onClick={async () => {
                    await api.deleteHarness(p.id)
                    await refreshHarness()
                    pushToast({ title: '已删除扩展模块', body: '模块文件与专属数据表已一并清理', kind: 'info' })
                  }}
                  title="删除模块及其专属数据表"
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
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0">
              <div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => p.status === 'active' && setActiveNav(`plugin:${p.id}`)}
                    className="text-[14px] font-semibold hover:text-[var(--accent)]"
                  >
                    {p.name}
                  </button>
                  <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] tabular-nums">
                    v{p.version}
                  </span>
                  {(p.manifest?.tables?.length || 0) > 0 && (
                    <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                      {p.manifest.tables!.length} 张专属表
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      p.status === 'active'
                        ? 'bg-emerald-500/12 text-emerald-500'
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
                  onClick={() => void openEditor(p)}
                  className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> 二次编辑 / 版本
                </button>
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
                    pushToast({ title: '已删除扩展模块', body: '模块文件与专属数据表已一并清理', kind: 'info' })
                  }}
                  title="删除模块及其专属数据表"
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
