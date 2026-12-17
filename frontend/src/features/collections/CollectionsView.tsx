import { useState } from 'react'
import {
  FolderCheck,
  Plus,
  Trash2,
  Upload,
  CheckCircle2,
  CircleDashed,
  CalendarDays,
  FolderPlus,
  FileOutput,
  Pencil,
  Link2,
  X,
} from 'lucide-react'
import { api, type CollectionTask, type CollectionTaskView } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

export function CollectionsView() {
  const {
    collections,
    vaultDirs,
    documents,
    refreshCollections,
    refreshVault,
    refreshVaultDirs,
    openReportGroupCreator,
    pushToast,
  } = useAppStore()

  const [editing, setEditing] = useState<Partial<CollectionTask> | null>(null)
  const [tagsText, setTagsText] = useState('')
  const [newDirName, setNewDirName] = useState('')
  const [creatingDir, setCreatingDir] = useState(false)
  const [linkingTarget, setLinkingTarget] = useState<{ taskId: string; periodKey: string; tag: string } | null>(null)

  const openCreate = () => {
    setEditing({
      name: '',
      description: '',
      vault_dir: vaultDirs[0] || 'library',
      cycle_type: 'monthly',
      window_start_day: 15,
      window_end_day: 25,
      start_date: '',
      end_date: '',
      remind_days_before: 2,
      remind_time: '09:00',
      requirement_mode: 'fixed_tags',
      required_tags: [],
      show_in_calendar: true,
      enabled: true,
    })
    setTagsText('')
  }

  const openEdit = (cv: CollectionTaskView) => {
    setEditing({ ...cv.task })
    setTagsText((cv.task.required_tags || []).join('\n'))
  }

  const createSubDir = async () => {
    const clean = newDirName.trim().replace(/^\/+/, '')
    if (!clean) return
    const target = clean.startsWith('library/') || clean.startsWith('memory/') ? clean : `library/${clean}`
    try {
      const res = await api.createVaultDir(target)
      await refreshVaultDirs()
      if (editing) {
        setEditing({ ...editing, vault_dir: res.path })
      }
      setNewDirName('')
      setCreatingDir(false)
      pushToast({ title: '目录已创建', body: res.path, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '创建目录失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing?.name?.trim()) {
      pushToast({ title: '请填写收集名称', body: '', kind: 'warning' })
      return
    }
    const parsedTags = tagsText
      .split(/[\n,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    try {
      await api.saveCollection({
        ...editing,
        name: editing.name.trim(),
        required_tags: editing.requirement_mode === 'year_months' ? [] : parsedTags,
      })
      setEditing(null)
      await refreshCollections()
      pushToast({ title: '文件收集任务已保存', body: editing.name.trim(), kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const uploadFile = async (taskId: string, periodKey: string, file: File, tag?: string) => {
    try {
      await api.uploadToCollection(taskId, file, { period_key: periodKey, tag })
      await Promise.all([refreshCollections(), refreshVault()])
      pushToast({
        title: tag ? `已归档至「${tag}」` : '文件已归档并匹配',
        body: file.name,
        kind: 'success',
      })
    } catch (err: any) {
      pushToast({ title: '上传失败', body: err?.message || '', kind: 'warning' })
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 text-[26px] font-semibold tracking-tight">文件收集</h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            绑定「资料与记忆」指定目录，按收集周期与标签清单追踪完成情况，支持日历提醒与自动报表联动
          </p>
        </div>
        <button onClick={openCreate} className="apple-btn-primary flex items-center gap-1.5 px-3.5 py-2 text-[13px]">
          <Plus className="h-4 w-4" /> 新建文件收集
        </button>
      </div>

      {editing && (
        <form onSubmit={save} className="apple-card space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="m-0 text-[15px] font-semibold">{editing.id ? '编辑收集任务' : '新建文件收集任务'}</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setEditing(null)} className="apple-btn-secondary px-3 py-1.5 text-[12px]">
                取消
              </button>
              <button type="submit" className="apple-btn-primary px-4 py-1.5 text-[12px]">
                保存收集规则
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">收集任务名称</label>
              <input
                value={editing.name || ''}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder="例如：每月台账 / 12月养护台账"
                className="apple-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">说明备注（可选）</label>
              <input
                value={editing.description || ''}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                placeholder="收集要求与格式说明"
                className="apple-input w-full px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          {/* 绑定资料与记忆目录 */}
          <div className="space-y-2 rounded-xl bg-[var(--bg-canvas)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium">1. 绑定「资料与记忆」目录</span>
              <button
                type="button"
                onClick={() => setCreatingDir(!creatingDir)}
                className="flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)]"
              >
                <FolderPlus className="h-3.5 w-3.5" /> 新建子目录
              </button>
            </div>
            <select
              value={editing.vault_dir || 'library'}
              onChange={(e) => setEditing({ ...editing, vault_dir: e.target.value })}
              className="apple-input w-full px-3 py-2 text-[13px]"
            >
              {vaultDirs.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            {creatingDir && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  value={newDirName}
                  onChange={(e) => setNewDirName(e.target.value)}
                  placeholder="输入新目录名，如 12月养护台账 或 memory/月度台账"
                  className="apple-input flex-1 px-3 py-1.5 text-[12.5px]"
                />
                <button type="button" onClick={() => void createSubDir()} className="apple-btn-primary px-3 py-1.5 text-[12px]">
                  创建并选中
                </button>
              </div>
            )}
          </div>

          {/* 收集周期与日历通知 */}
          <div className="space-y-3 rounded-xl bg-[var(--bg-canvas)] p-3.5">
            <div className="text-[12px] font-medium">2. 收集周期与日历提醒</div>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              {(
                [
                  ['monthly', '每月固定日期段'],
                  ['yearly', '全年周期'],
                  ['custom', '自定义起止日期'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setEditing({ ...editing, cycle_type: k })}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    editing.cycle_type === k
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {editing.cycle_type === 'monthly' && (
              <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                <span>每月第</span>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={editing.window_start_day ?? 15}
                  onChange={(e) => setEditing({ ...editing, window_start_day: Number(e.target.value) || 1 })}
                  className="apple-input w-16 px-2 py-1 text-center tabular-nums"
                />
                <span>日至第</span>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={editing.window_end_day ?? 25}
                  onChange={(e) => setEditing({ ...editing, window_end_day: Number(e.target.value) || 25 })}
                  className="apple-input w-16 px-2 py-1 text-center tabular-nums"
                />
                <span>日为收集窗口</span>
              </div>
            )}

            {editing.cycle_type === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                <input
                  type="date"
                  value={editing.start_date || ''}
                  onChange={(e) => setEditing({ ...editing, start_date: e.target.value })}
                  className="apple-input px-2.5 py-1 tabular-nums"
                />
                <span>至</span>
                <input
                  type="date"
                  value={editing.end_date || ''}
                  onChange={(e) => setEditing({ ...editing, end_date: e.target.value })}
                  className="apple-input px-2.5 py-1 tabular-nums"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--text-secondary)]">
              <label className="flex items-center gap-1.5 text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={editing.show_in_calendar ?? true}
                  onChange={(e) => setEditing({ ...editing, show_in_calendar: e.target.checked })}
                />
                在「今日日历」展示计划时间段并发送通知
              </label>
              <label className="flex items-center gap-1.5">
                截止前
                <input
                  type="number"
                  min={0}
                  max={15}
                  value={editing.remind_days_before ?? 2}
                  onChange={(e) => setEditing({ ...editing, remind_days_before: Math.max(0, Number(e.target.value) || 0) })}
                  className="apple-input w-14 px-2 py-1 text-center tabular-nums"
                />
                天
              </label>
              <label className="flex items-center gap-1.5">
                通知时间
                <input
                  type="time"
                  value={editing.remind_time || '09:00'}
                  onChange={(e) => setEditing({ ...editing, remind_time: e.target.value || '09:00' })}
                  className="apple-input px-2 py-1 tabular-nums"
                />
              </label>
            </div>
          </div>

          {/* 收集要求 Tags */}
          <div className="space-y-2.5 rounded-xl bg-[var(--bg-canvas)] p-3.5">
            <div className="text-[12px] font-medium">3. 收集要求与 Tag 校验规则</div>
            <div className="flex flex-wrap gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => setEditing({ ...editing, requirement_mode: 'fixed_tags' })}
                className={`rounded-lg px-2.5 py-1 font-medium ${
                  editing.requirement_mode !== 'year_months'
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                固定清单（如 10 家单位名称）
              </button>
              <button
                type="button"
                onClick={() => setEditing({ ...editing, requirement_mode: 'year_months' })}
                className={`rounded-lg px-2.5 py-1 font-medium ${
                  editing.requirement_mode === 'year_months'
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                今年每月（自动生成 1-12 月）
              </button>
            </div>

            {editing.requirement_mode === 'year_months' ? (
              <div className="rounded-lg bg-[var(--bg-surface)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                将自动要求今年 12 个月（{new Date().getFullYear()}-01 至 {new Date().getFullYear()}-12）每月至少 1 份文件，上传文件名含「1月 / 01月 / {new Date().getFullYear()}-01」即可自动匹配。
              </div>
            ) : (
              <textarea
                rows={4}
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder={'每行或逗号分隔输入需要收齐的 Tag（如单位名称）：\n第一养护公司\n第二养护公司\n城南养护公司'}
                className="apple-input w-full p-2.5 text-[12.5px]"
              />
            )}
          </div>
        </form>
      )}

      {/* Existing Collection Tasks */}
      <div className="space-y-4">
        {collections.length === 0 ? (
          <div className="apple-card flex flex-col items-center gap-2 py-14 text-center">
            <FolderCheck className="h-8 w-8 text-[var(--text-secondary)] opacity-45" />
            <div className="text-[14px] font-medium">暂无文件收集任务</div>
            <div className="text-[12px] text-[var(--text-secondary)]">
              可创建如「每月台账」，设定收集日期与单位清单，自动追踪提交进度并联动报表产出
            </div>
          </div>
        ) : (
          collections.map((cv) => {
            const pct = cv.total_count > 0 ? Math.round((cv.completed_count / cv.total_count) * 100) : 0
            return (
              <div key={cv.task.id} className="apple-card space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <FolderCheck className="h-4 w-4 text-[var(--accent)]" />
                      <h2 className="m-0 text-[16px] font-semibold">{cv.task.name}</h2>
                      <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                        {cv.task.vault_dir}
                      </span>
                      <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                        {cv.window_label}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums ${
                          cv.is_complete
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-amber-500/15 text-amber-500'
                        }`}
                      >
                        {cv.is_complete ? '已全部收齐' : `进度 ${cv.completed_count}/${cv.total_count}`}
                      </span>
                    </div>
                    {cv.task.description && (
                      <p className="m-0 text-[12.5px] text-[var(--text-secondary)]">{cv.task.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                      <span>当前周期：{cv.period_key}</span>
                      {cv.deadline_date && <span>截止日：{cv.deadline_date}</span>}
                      {cv.task.show_in_calendar && (
                        <span className="inline-flex items-center gap-1">
                          <CalendarDays className="h-3 w-3" /> 提前 {cv.task.remind_days_before} 天 {cv.task.remind_time} 提醒
                        </span>
                      )}
                    </div>
                    {cv.total_count > 0 && (
                      <div className="h-1.5 w-64 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full transition-all ${cv.is_complete ? 'bg-emerald-500' : 'bg-[var(--accent)]'}`}
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="apple-btn-primary inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-[12px]">
                      <Upload className="h-3.5 w-3.5" /> 上传并自动识别 Tag
                      <input
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const files = Array.from(e.target.files || [])
                          for (const f of files) {
                            void uploadFile(cv.task.id, cv.period_key, f)
                          }
                          e.target.value = ''
                        }}
                      />
                    </label>
                    <button
                      onClick={() => openReportGroupCreator(cv.task.id)}
                      className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px] text-[var(--accent)]"
                      title="以此收集任务创建自动报表产出组"
                    >
                      <FileOutput className="h-3.5 w-3.5" /> 联动报表组
                    </button>
                    <button onClick={() => openEdit(cv)} className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px]">
                      <Pencil className="h-3.5 w-3.5" /> 编辑
                    </button>
                    <button
                      onClick={async () => {
                        await api.deleteCollection(cv.task.id)
                        await refreshCollections()
                        pushToast({ title: '已删除收集任务', body: cv.task.name, kind: 'info' })
                      }}
                      className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Tag checklist */}
                {cv.tag_statuses.length > 0 && (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {cv.tag_statuses.map((ts) => (
                      <div
                        key={ts.tag}
                        className={`rounded-xl border p-3 transition ${
                          ts.completed
                            ? 'border-emerald-500/30 bg-emerald-500/[0.04]'
                            : 'border-dashed border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium">
                            {ts.completed ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                            ) : (
                              <CircleDashed className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                            )}
                            <span className="truncate">{ts.tag}</span>
                          </div>
                          <span className="text-[10.5px] text-[var(--text-secondary)]">
                            {ts.completed ? '已收到' : '待提交'}
                          </span>
                        </div>

                        {ts.items.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {ts.items.map((it) => (
                              <div
                                key={it.id}
                                className="flex items-center justify-between gap-1 rounded bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                              >
                                <span className="truncate">{it.doc_title}</span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await api.deleteCollectionItem(cv.task.id, it.id)
                                    await refreshCollections()
                                  }}
                                  title="移除关联"
                                  className="shrink-0 text-[var(--text-secondary)] hover:text-red-500"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="mt-2.5 flex items-center gap-3 text-[11px]">
                          <label className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--accent)] hover:underline">
                            <Upload className="h-3 w-3" /> 上传
                            <input
                              type="file"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0]
                                if (f) void uploadFile(cv.task.id, cv.period_key, f, ts.tag)
                                e.target.value = ''
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setLinkingTarget({ taskId: cv.task.id, periodKey: cv.period_key, tag: ts.tag })}
                            className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <Link2 className="h-3 w-3" /> 关联已有文件
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Modal to link an existing document to a collection tag */}
      {linkingTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="apple-card w-full max-w-md space-y-3 p-5 shadow-[var(--shadow-float)]">
            <div className="flex items-center justify-between">
              <h3 className="m-0 text-[15px] font-semibold">关联已有文件至「{linkingTarget.tag}」</h3>
              <button onClick={() => setLinkingTarget(null)} className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-72 space-y-1.5 overflow-y-auto">
              {documents.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={async () => {
                    await api.linkDocToCollection(linkingTarget.taskId, {
                      period_key: linkingTarget.periodKey,
                      tag: linkingTarget.tag,
                      doc_id: doc.id,
                    })
                    setLinkingTarget(null)
                    await refreshCollections()
                    pushToast({ title: '已关联文件', body: doc.title, kind: 'success' })
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-[var(--border-hairline)] px-3 py-2 text-left text-[12.5px] hover:border-[var(--accent)]/40 hover:bg-[var(--bg-subtle)]"
                >
                  <span className="truncate font-medium">{doc.title}</span>
                  <span className="ml-2 shrink-0 text-[10.5px] text-[var(--text-secondary)]">{doc.rel_path}</span>
                </button>
              ))}
              {documents.length === 0 && (
                <div className="py-8 text-center text-[12px] text-[var(--text-secondary)]">资料库暂无文档</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
