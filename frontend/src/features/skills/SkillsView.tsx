import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Play,
  Plus,
  CheckCircle2,
  CircleDashed,
  Upload,
  Trash2,
  PauseCircle,
  Save,
  Sparkles,
  DownloadCloud,
  FolderOpen,
  Search,
  Power,
  FileCode2,
  FileText,
  Link2,
  AlertTriangle,
  X,
} from 'lucide-react'
import { ApiError, api, getWailsBridge, type Skill, type SkillFileInfo, type SkillRefItem, type SkillStatusView } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

export function SkillsView() {
  const {
    skills,
    runs,
    documents,
    refreshSkills,
    refreshVault,
    refreshOutputs,
    refreshSchedules,
    refreshCalendar,
    refreshReportGroups,
    pushToast,
    openOutput,
    askAI,
    setActiveNav,
  } = useAppStore()
  const [editing, setEditing] = useState<Skill | null>(null)
  const [runningID, setRunningID] = useState<string | null>(null)
  const [blockedDelete, setBlockedDelete] = useState<{ skillId: string; skillName: string; refs: SkillRefItem[] } | null>(null)
  const [unbinding, setUnbinding] = useState(false)
  const [search, setSearch] = useState('')
  const [importMode, setImportMode] = useState<'none' | 'url' | 'ai'>('none')
  const [urlInput, setUrlInput] = useState('')
  const [aiPrompt, setAiPrompt] = useState('')
  const [installing, setInstalling] = useState(false)
  const [skillFiles, setSkillFiles] = useState<SkillFileInfo[]>([])
  const [filesLoading, setFilesLoading] = useState(false)
  const [activeFile, setActiveFile] = useState<{ path: string; content: string; isBinary: boolean } | null>(null)
  const [newFilePath, setNewFilePath] = useState('')
  const [uploadSubdir, setUploadSubdir] = useState('')
  const [fileSaving, setFileSaving] = useState(false)
  const fileImportRef = useRef<HTMLInputElement>(null)
  const dirImportRef = useRef<HTMLInputElement>(null)
  const companionUploadRef = useRef<HTMLInputElement>(null)
  const companionDirUploadRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setActiveFile(null)
    setNewFilePath('')
    if (!editing?.id) {
      setSkillFiles([])
      return
    }
    let alive = true
    setFilesLoading(true)
    api
      .listSkillFiles(editing.id)
      .then((list) => {
        if (alive) setSkillFiles(Array.isArray(list) ? list : [])
      })
      .catch(() => {
        if (alive) setSkillFiles([])
      })
      .finally(() => {
        if (alive) setFilesLoading(false)
      })
    return () => {
      alive = false
    }
  }, [editing?.id])

  const interruptedRuns = runs.filter((r) => r.status === 'interrupted')

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return skills
    return skills.filter(
      (sv) =>
        sv.skill.name.toLowerCase().includes(q) ||
        sv.skill.id.toLowerCase().includes(q) ||
        sv.skill.description.toLowerCase().includes(q),
    )
  }, [skills, search])

  const startNewSkill = () => {
    const id = `skill-${Date.now().toString(36)}`
    setEditing({
      id,
      name: '新自动化报表 Skill',
      description: '集齐指定材料后自动整理输出报表',
      trigger_mode: 'auto_when_full',
      cycle: 'weekly',
      enabled: true,
      slots: [
        {
          key: 'source_data',
          label: '核心数据表 (.xlsx / .xls / .csv)',
          required: true,
          source: 'file',
          match: { ext: ['.xlsx', '.xls', '.csv'], name_contains: ['数据', '明细'] },
        },
        {
          key: 'summary_note',
          label: '补充说明文档 (.md / .docx)',
          required: true,
          source: 'file',
          match: { ext: ['.md', '.docx', '.txt'], name_contains: ['说明', '周记'] },
        },
      ],
      workflow: {
        steps: [
          { id: 'extract', title: '数据提炼', instruction: '解析已收集文件的核心指标与结论', require_approval: false },
          { id: 'compose', title: '报表撰写', instruction: '按结构化模板输出中文报表', require_approval: false },
        ],
      },
      output: { formats: ['md', 'html', 'docx'], dir: `outputs/${id}` },
      skill_md: '# 报表规范\n\n请基于收集材料提炼核心洞察与行动项。\n',
    })
  }

  const saveSkill = async () => {
    if (!editing) return
    try {
      await api.saveSkill(editing)
      setEditing(null)
      await refreshSkills()
      pushToast({ title: 'Skill 已保存', body: `${editing.name} 已同步至 workspace/skills/`, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleLocalDirImport = async () => {
    const bridge = getWailsBridge()
    if (bridge?.PickDirectory) {
      try {
        const dir = await bridge.PickDirectory('选择包含 SKILL.md 或 manifest.yaml 的本地技能文件夹')
        if (!dir) return
        const sk = await api.importLocalSkillDir(dir)
        await refreshSkills()
        pushToast({ title: '本地 Skill 已导入', body: `${sk.name}（附带脚本与参考文件已保留）`, kind: 'success' })
      } catch (err: any) {
        pushToast({ title: '导入失败', body: err?.message || '', kind: 'warning' })
      }
      return
    }
    dirImportRef.current?.click()
  }

  const handleFolderUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    const files = Array.from(fileList)
    const paths = files.map((f) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name)
    const firstSeg = (paths[0] || '').split('/')[0] || ''
    try {
      const sk = await api.importSkillFiles(files, paths, firstSeg)
      await refreshSkills()
      pushToast({
        title: '本地技能文件夹已导入',
        body: `${sk.name}（共上传 ${files.length} 个文件，脚本与参考文件已保留）`,
        kind: 'success',
      })
    } catch (err: any) {
      pushToast({ title: '导入失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const ensureSkillPersistedForFiles = async (): Promise<string | null> => {
    if (!editing) return null
    const existing = skills.some((s) => s.skill.id === editing.id)
    if (existing) return editing.id
    const saved = await api.saveSkill(editing)
    await refreshSkills()
    return saved.id
  }

  const openSkillFile = async (relPath: string) => {
    if (!editing?.id) return
    try {
      const res = await api.readSkillFile(editing.id, relPath)
      setActiveFile({ path: res.path, content: res.content, isBinary: res.is_binary })
    } catch (err: any) {
      pushToast({ title: '读取文件失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleCompanionUpload = async (fileList: FileList | null, preserveRelativePath: boolean) => {
    if (!fileList || fileList.length === 0 || !editing) return
    try {
      const skillID = await ensureSkillPersistedForFiles()
      if (!skillID) return
      const files = Array.from(fileList)
      const paths = files.map((f) => {
        if (!preserveRelativePath) return f.name
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name
        const parts = rel.split('/').filter(Boolean)
        return parts.length > 1 ? parts.slice(1).join('/') : rel
      })
      const updated = await api.uploadSkillFiles(skillID, files, paths, uploadSubdir.trim() || undefined)
      setSkillFiles(updated)
      await refreshSkills()
      pushToast({ title: '附带文件已上传', body: `共 ${files.length} 个文件`, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '上传失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleCreateSkillFile = async () => {
    if (!editing) return
    const rel = newFilePath.trim()
    if (!rel) return
    setFileSaving(true)
    try {
      const skillID = await ensureSkillPersistedForFiles()
      if (!skillID) return
      await api.saveSkillFile(skillID, rel, '')
      const updated = await api.listSkillFiles(skillID)
      setSkillFiles(updated)
      setNewFilePath('')
      setActiveFile({ path: rel, content: '', isBinary: false })
      await refreshSkills()
    } catch (err: any) {
      pushToast({ title: '创建文件失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setFileSaving(false)
    }
  }

  const handleSaveActiveSkillFile = async () => {
    if (!editing?.id || !activeFile || activeFile.isBinary) return
    setFileSaving(true)
    try {
      await api.saveSkillFile(editing.id, activeFile.path, activeFile.content)
      const updated = await api.listSkillFiles(editing.id)
      setSkillFiles(updated)
      await refreshSkills()
      pushToast({ title: '文件已保存', body: activeFile.path, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存文件失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setFileSaving(false)
    }
  }

  const handleDeleteSkillFile = async (relPath: string) => {
    if (!editing?.id) return
    try {
      await api.deleteSkillFile(editing.id, relPath)
      const updated = await api.listSkillFiles(editing.id)
      setSkillFiles(updated)
      if (activeFile?.path === relPath) setActiveFile(null)
      await refreshSkills()
    } catch (err: any) {
      pushToast({ title: '删除文件失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleURLInstall = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!urlInput.trim()) return
    setInstalling(true)
    try {
      const sk = await api.installSkillFromURL(urlInput.trim())
      setUrlInput('')
      setImportMode('none')
      await refreshSkills()
      pushToast({ title: '外部 Skill 下载成功', body: sk.name, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '下载失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setInstalling(false)
    }
  }

  const uploadToSlot = async (skillID: string, slotKey: string, file: File) => {
    try {
      await api.uploadFile(file, { folder: 'library', skill_id: skillID, slot_key: slotKey })
      await Promise.all([refreshVault(), refreshSkills(), refreshOutputs()])
    } catch (err: any) {
      pushToast({ title: '上传失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const runNow = async (sv: SkillStatusView) => {
    setRunningID(sv.skill.id)
    try {
      const run = await api.runSkill(sv.skill.id)
      await Promise.all([refreshSkills(), refreshOutputs()])
      if (run.status === 'completed') {
        pushToast({ title: '工作流执行完成', body: run.summary || sv.skill.name, kind: 'success' })
      } else if (run.status === 'interrupted') {
        pushToast({ title: '工作流等待人工确认', body: run.interrupt_info?.info?.reason || '请确认后继续', kind: 'warning' })
      }
    } catch (err: any) {
      pushToast({ title: '执行失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setRunningID(null)
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-7">
      {/* Apple-style header with clean 4-way entry */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 text-[26px] font-semibold tracking-tight">技能管理与文件收集</h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            支持本地导入、外部 URL 下载与 AI 自动创建；渐进式披露按需加载，槽位集齐即自动出报
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileImportRef}
            type="file"
            accept=".md,.yaml,.yml,.zip"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (!f) return
              try {
                const sk = await api.importSkillFile(f)
                await refreshSkills()
                pushToast({ title: 'Skill 文件已导入', body: `${sk.name}（压缩包附带文件已保留）`, kind: 'success' })
              } catch (err: any) {
                pushToast({ title: '导入失败', body: err?.message || '', kind: 'warning' })
              }
              e.target.value = ''
            }}
          />
          <input
            ref={dirImportRef}
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as any)}
            className="hidden"
            onChange={(e) => {
              void handleFolderUpload(e.target.files)
              e.target.value = ''
            }}
          />
          <button
            onClick={() => void handleLocalDirImport()}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12.5px]"
          >
            <FolderOpen className="h-3.5 w-3.5" /> 本地导入目录
          </button>
          <button
            onClick={() => fileImportRef.current?.click()}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12.5px]"
          >
            <FileCode2 className="h-3.5 w-3.5" /> 导入 .md / .zip
          </button>
          <button
            onClick={() => setImportMode(importMode === 'url' ? 'none' : 'url')}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12.5px]"
          >
            <DownloadCloud className="h-3.5 w-3.5" /> 外部下载
          </button>
          <button
            onClick={() => setImportMode(importMode === 'ai' ? 'none' : 'ai')}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] text-[var(--accent)]"
          >
            <Sparkles className="h-3.5 w-3.5" /> AI 创建 Skill
          </button>
          <button onClick={startNewSkill} className="apple-btn-primary flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px]">
            <Plus className="h-3.5 w-3.5" /> 手动编排
          </button>
        </div>
      </div>

      {/* External URL install bar */}
      {importMode === 'url' && (
        <form onSubmit={handleURLInstall} className="apple-card flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center">
          <DownloadCloud className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <input
            autoFocus
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="粘贴外部 SKILL.md / manifest.yaml 或 .zip 包的直链 URL（如 GitHub Raw 链接）"
            className="apple-input flex-1 px-3 py-1.5 text-[13px]"
          />
          <button type="submit" disabled={installing} className="apple-btn-primary shrink-0 px-4 py-1.5 text-[12.5px]">
            {installing ? '下载安装中...' : '下载并安装'}
          </button>
        </form>
      )}

      {/* AI one-sentence Skill creator */}
      {importMode === 'ai' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const desc = aiPrompt.trim() || '创建一个月度采购对账单自动汇总 Skill，集齐采购明细表和发票汇总表后自动输出报表'
            askAI(`请使用 create_or_update_skill 工具直接为 Kairo 创建并落盘这个新技能：${desc}`)
            setAiPrompt('')
            setImportMode('none')
          }}
          className="apple-card flex flex-col gap-2.5 p-4 sm:flex-row sm:items-center"
        >
          <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <input
            autoFocus
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="用一句话描述你想要的 Skill（例如：集齐月度考勤表和绩效表后自动生成人事月报）"
            className="apple-input flex-1 px-3 py-1.5 text-[13px]"
          />
          <button type="submit" className="apple-btn-primary shrink-0 px-4 py-1.5 text-[12.5px]">
            让 AI 生成并自动添加
          </button>
        </form>
      )}

      {/* Search & stats row */}
      <div className="flex items-center justify-between gap-3">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索 Skill 名称或 ID..."
            className="apple-input w-full py-1.5 pl-8 pr-3 text-[12.5px]"
          />
        </div>
        <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
          共 {skills.length} 个 Skill · {skills.filter((s) => s.skill.enabled).length} 个已启用（渐进式披露按需加载）
        </span>
      </div>

      {/* Interrupted checkpoints */}
      {interruptedRuns.map((run) => (
        <div key={run.id} className="apple-card flex items-center justify-between border-amber-500/40 bg-amber-500/5 p-4">
          <div className="flex items-center gap-3">
            <PauseCircle className="h-5 w-5 text-amber-500" />
            <div>
              <div className="text-[14px] font-semibold">
                Eino Checkpoint 挂起：{run.interrupt_info?.info?.step_title || run.skill_id}
              </div>
              <div className="text-[12px] text-[var(--text-secondary)]">
                {run.interrupt_info?.info?.reason || '等待你的复核确认以继续生成最终报表'}
              </div>
            </div>
          </div>
          <button
            onClick={async () => {
              await api.resumeRun(run.id, 'approved')
              await Promise.all([refreshSkills(), refreshOutputs()])
            }}
            className="apple-btn-primary px-3.5 py-1.5 text-[12px]"
          >
            确认继续 Resume
          </button>
        </div>
      ))}

      {/* Shortcuts-style Skill Editor */}
      {editing && (
        <div className="apple-card space-y-5 p-6">
          <div className="flex items-center justify-between">
            <div className="text-[16px] font-semibold">编排 Skill：{editing.name}</div>
            <div className="flex gap-2">
              <button onClick={() => setEditing(null)} className="apple-btn-secondary px-3 py-1.5 text-[12px]">
                取消
              </button>
              <button onClick={saveSkill} className="apple-btn-primary flex items-center gap-1 px-3.5 py-1.5 text-[12px]">
                <Save className="h-3.5 w-3.5" /> 保存 Skill
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder="技能名称"
              className="apple-input px-3 py-2 text-[13px]"
            />
            <select
              value={editing.trigger_mode}
              onChange={(e) => setEditing({ ...editing, trigger_mode: e.target.value as Skill['trigger_mode'] })}
              className="apple-input px-3 py-2 text-[13px]"
            >
              <option value="auto_when_full">文件集齐自动执行</option>
              <option value="ask_before_run">集齐后提醒确认</option>
              <option value="manual">仅手动执行</option>
            </select>
            <select
              value={editing.cycle}
              onChange={(e) => setEditing({ ...editing, cycle: e.target.value as Skill['cycle'] })}
              className="apple-input px-3 py-2 text-[13px]"
            >
              <option value="weekly">按周批次</option>
              <option value="monthly">按月批次</option>
              <option value="ongoing">按日 / 单次</option>
            </select>
          </div>
          <input
            value={editing.description}
            onChange={(e) => setEditing({ ...editing, description: e.target.value })}
            placeholder="简述这个 Skill 的用途"
            className="apple-input w-full px-3 py-2 text-[13px]"
          />

          {/* Step 1: Slots */}
          <div className="space-y-2 rounded-xl bg-[var(--bg-canvas)] p-4">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold">1. 文件收集槽位</span>
              <button
                type="button"
                onClick={() => {
                  const curSlots = editing.slots || []
                  setEditing({
                    ...editing,
                    slots: [
                      ...curSlots,
                      {
                        key: `slot_${curSlots.length + 1}`,
                        label: '新增材料槽位',
                        required: true,
                        source: 'file',
                        match: { ext: ['.pdf', '.docx', '.xlsx', '.xls', '.md'], name_contains: [] },
                      },
                    ],
                  })
                }}
                className="text-[12px] font-medium text-[var(--accent)]"
              >
                + 添加槽位
              </button>
            </div>
            {(editing.slots || []).map((slot, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-2 rounded-lg bg-[var(--bg-surface)] p-2.5 sm:grid-cols-4">
                <input
                  value={slot.label}
                  onChange={(e) => {
                    const next = [...(editing.slots || [])]
                    next[idx] = { ...slot, label: e.target.value }
                    setEditing({ ...editing, slots: next })
                  }}
                  placeholder="槽位展示名称"
                  className="apple-input px-2.5 py-1.5 text-[12px]"
                />
                <input
                  value={(slot.match?.ext || []).join(',')}
                  onChange={(e) => {
                    const next = [...(editing.slots || [])]
                    next[idx] = {
                      ...slot,
                      match: { ...slot.match, ext: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) },
                    }
                    setEditing({ ...editing, slots: next })
                  }}
                  placeholder="扩展名 .xlsx,.xls,.csv"
                  className="apple-input px-2.5 py-1.5 text-[12px]"
                />
                <input
                  value={(slot.match?.name_contains || []).join(',')}
                  onChange={(e) => {
                    const next = [...(editing.slots || [])]
                    next[idx] = {
                      ...slot,
                      match: { ...slot.match, name_contains: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) },
                    }
                    setEditing({ ...editing, slots: next })
                  }}
                  placeholder="文件名关键词 销售,周报"
                  className="apple-input px-2.5 py-1.5 text-[12px]"
                />
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-[12px]">
                    <input
                      type="checkbox"
                      checked={slot.required}
                      onChange={(e) => {
                        const next = [...(editing.slots || [])]
                        next[idx] = { ...slot, required: e.target.checked }
                        setEditing({ ...editing, slots: next })
                      }}
                    />
                    必填
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditing({ ...editing, slots: (editing.slots || []).filter((_, i) => i !== idx) })}
                    className="text-[var(--text-secondary)] hover:text-red-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Step 2: Workflow steps */}
          <div className="space-y-2 rounded-xl bg-[var(--bg-canvas)] p-4">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold">2. Eino Workflow 处理步骤</span>
              <button
                type="button"
                onClick={() => {
                  const curSteps = editing.workflow?.steps || []
                  setEditing({
                    ...editing,
                    workflow: {
                      steps: [
                        ...curSteps,
                        { id: `step_${curSteps.length + 1}`, title: '新步骤', instruction: '处理收集到的材料' },
                      ],
                    },
                  })
                }}
                className="text-[12px] font-medium text-[var(--accent)]"
              >
                + 添加步骤
              </button>
            </div>
            {(editing.workflow?.steps || []).map((st, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-2 rounded-lg bg-[var(--bg-surface)] p-2.5 sm:grid-cols-3">
                <input
                  value={st.title}
                  onChange={(e) => {
                    const steps = [...(editing.workflow?.steps || [])]
                    steps[idx] = { ...st, title: e.target.value }
                    setEditing({ ...editing, workflow: { steps } })
                  }}
                  placeholder="步骤标题"
                  className="apple-input px-2.5 py-1.5 text-[12px]"
                />
                <input
                  value={st.instruction}
                  onChange={(e) => {
                    const steps = [...(editing.workflow?.steps || [])]
                    steps[idx] = { ...st, instruction: e.target.value }
                    setEditing({ ...editing, workflow: { steps } })
                  }}
                  placeholder="步骤指令"
                  className="apple-input px-2.5 py-1.5 text-[12px] sm:col-span-2"
                />
              </div>
            ))}
          </div>

          {/* Step 3: Output formats */}
          <div className="space-y-2 rounded-xl bg-[var(--bg-canvas)] p-4">
            <div className="text-[12px] font-semibold">3. 默认导出报表格式</div>
            <div className="flex flex-wrap gap-3 text-[12px]">
              {[
                { id: 'md', label: 'MD' },
                { id: 'html', label: 'HTML' },
                { id: 'docx', label: 'DOCX' },
                { id: 'xlsx', label: 'XLSX 表格' },
                { id: 'pptx', label: 'PPT 汇报' },
              ].map((item) => {
                const fmts = editing.output?.formats || ['md', 'html', 'docx']
                const checked = fmts.includes(item.id)
                return (
                  <label key={item.id} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked ? [...fmts, item.id] : fmts.filter((x) => x !== item.id)
                        setEditing({
                          ...editing,
                          output: {
                            dir: editing.output?.dir || `outputs/${editing.id}`,
                            formats: next.length > 0 ? next : [item.id],
                          },
                        })
                      }}
                    />
                    {item.label}
                  </label>
                )
              })}
            </div>
          </div>

          {/* Step 4: SKILL.md */}
          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">4. SKILL.md 写作规范</label>
            <textarea
              rows={4}
              value={editing.skill_md || ''}
              onChange={(e) => setEditing({ ...editing, skill_md: e.target.value })}
              className="apple-input w-full p-3 font-mono text-[12px]"
            />
          </div>

          {/* Step 5: Companion files (scripts, references, templates) */}
          <div className="space-y-3 rounded-xl bg-[var(--bg-canvas)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[12px] font-semibold">5. 技能附带文件（脚本 / 指令 / 参考资料）</span>
                <span className="ml-2 text-[11px] text-[var(--text-secondary)]">
                  共 {skillFiles.length} 个文件 · 保存于 workspace/skills/{editing.id}/
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={uploadSubdir}
                  onChange={(e) => setUploadSubdir(e.target.value)}
                  placeholder="目标子目录（如 scripts）"
                  className="apple-input w-36 px-2.5 py-1 text-[11.5px]"
                />
                <input
                  ref={companionUploadRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleCompanionUpload(e.target.files, false)
                    e.target.value = ''
                  }}
                />
                <input
                  ref={companionDirUploadRef}
                  type="file"
                  multiple
                  {...({ webkitdirectory: '', directory: '' } as any)}
                  className="hidden"
                  onChange={(e) => {
                    void handleCompanionUpload(e.target.files, true)
                    e.target.value = ''
                  }}
                />
                <button
                  type="button"
                  onClick={() => companionUploadRef.current?.click()}
                  className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1 text-[11.5px]"
                >
                  <Upload className="h-3 w-3" /> 上传文件
                </button>
                <button
                  type="button"
                  onClick={() => companionDirUploadRef.current?.click()}
                  className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1 text-[11.5px]"
                >
                  <FolderOpen className="h-3 w-3" /> 上传文件夹
                </button>
              </div>
            </div>

            <div className="flex gap-2">
              <input
                value={newFilePath}
                onChange={(e) => setNewFilePath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleCreateSkillFile()
                  }
                }}
                placeholder="新建附带文件相对路径，例如 scripts/merge_plan.py 或 references/source_format.md"
                className="apple-input flex-1 px-2.5 py-1.5 font-mono text-[11.5px]"
              />
              <button
                type="button"
                disabled={fileSaving || !newFilePath.trim()}
                onClick={() => void handleCreateSkillFile()}
                className="apple-btn-secondary px-3 py-1.5 text-[11.5px]"
              >
                新建文件
              </button>
            </div>

            {filesLoading ? (
              <div className="text-[11.5px] text-[var(--text-secondary)]">正在加载技能文件...</div>
            ) : skillFiles.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border-hairline)] px-3 py-2.5 text-[11.5px] text-[var(--text-secondary)]">
                暂无附带文件。可将 Python 脚本、模板或参考资料上传到此处（支持保留 scripts/、references/ 等目录结构）。
              </div>
            ) : (
              <div className="max-h-44 space-y-1 overflow-y-auto">
                {skillFiles.map((f) => {
                  const isSel = activeFile?.path === f.path
                  return (
                    <div
                      key={f.path}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[12px] ${
                        isSel
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void openSkillFile(f.path)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        <span className="truncate font-mono text-[11.5px]">{f.path}</span>
                        <span className="shrink-0 text-[10.5px] text-[var(--text-secondary)] tabular-nums">
                          {f.size < 1024 ? `${f.size} B` : `${(f.size / 1024).toFixed(1)} KB`}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSkillFile(f.path)}
                        title="删除此文件"
                        className="ml-2 text-[var(--text-secondary)] hover:text-red-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

            {activeFile && (
              <div className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[11.5px] font-medium">{activeFile.path}</span>
                  <div className="flex items-center gap-1.5">
                    {!activeFile.isBinary && (
                      <button
                        type="button"
                        disabled={fileSaving}
                        onClick={() => void handleSaveActiveSkillFile()}
                        className="apple-btn-primary px-2.5 py-1 text-[11px]"
                      >
                        {fileSaving ? '保存中...' : '保存文件'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveFile(null)}
                      className="apple-btn-secondary px-2 py-1 text-[11px]"
                    >
                      关闭
                    </button>
                  </div>
                </div>
                {activeFile.isBinary ? (
                  <div className="rounded bg-[var(--bg-canvas)] px-3 py-2 text-[11.5px] text-[var(--text-secondary)]">
                    二进制文件暂不支持在线文本预览，已完整保留在技能目录中供脚本或模板调用。
                  </div>
                ) : (
                  <textarea
                    rows={10}
                    value={activeFile.content}
                    onChange={(e) => setActiveFile({ ...activeFile, content: e.target.value })}
                    className="apple-input w-full p-2.5 font-mono text-[11.5px] leading-relaxed"
                  />
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Skill Cards */}
      <div className="space-y-4">
        {filteredSkills.map((sv) => {
          const filledMap = sv.active_batch?.filled_slots || {}
          const pct = sv.total_required > 0 ? Math.round((sv.filled_count / sv.total_required) * 100) : 0
          return (
            <div key={sv.skill.id} className={`apple-card p-5 transition ${sv.skill.enabled ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                    <h2 className="m-0 text-[16px] font-semibold">{sv.skill.name}</h2>
                    <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                      {sv.skill.id}
                    </span>
                    {sv.total_required > 0 && (
                      <span className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                        收集 {sv.filled_count}/{sv.total_required}
                      </span>
                    )}
                    {sv.is_ready && sv.total_required > 0 && (
                      <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-500">
                        已集齐
                      </span>
                    )}
                    {(sv.references?.length || 0) > 0 && (
                      <span
                        title={(sv.references || []).map((r) => r.name).join('、')}
                        className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400"
                      >
                        <Link2 className="h-3 w-3" />
                        {(sv.scheduled_ref_count || 0) > 0 && `定时引用 ${sv.scheduled_ref_count}`}
                        {(sv.scheduled_ref_count || 0) > 0 && (sv.report_group_ref_count || 0) > 0 && ' · '}
                        {(sv.report_group_ref_count || 0) > 0 && `报表组引用 ${sv.report_group_ref_count}`}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">{sv.skill.description || '无描述'}</p>
                  {(sv.files?.length || 0) > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[var(--text-secondary)]">附带文件：</span>
                      {(sv.files || []).slice(0, 8).map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => {
                            setEditing({
                              ...sv.skill,
                              slots: sv.skill.slots || [],
                              workflow: { steps: sv.skill.workflow?.steps || [] },
                              output: {
                                formats: sv.skill.output?.formats || ['md', 'html', 'docx'],
                                dir: sv.skill.output?.dir || `outputs/${sv.skill.id}`,
                              },
                            })
                            void api
                              .readSkillFile(sv.skill.id, f.path)
                              .then((res) => setActiveFile({ path: res.path, content: res.content, isBinary: res.is_binary }))
                              .catch(() => {})
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] transition hover:text-[var(--accent)]"
                        >
                          <FileCode2 className="h-3 w-3 shrink-0" />
                          {f.path}
                        </button>
                      ))}
                      {(sv.files?.length || 0) > 8 && (
                        <span className="text-[10.5px] text-[var(--text-secondary)]">
                          等共 {sv.files?.length} 个文件
                        </span>
                      )}
                    </div>
                  )}
                  {(sv.references?.length || 0) > 0 && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                      <span>引用来源：</span>
                      {(sv.references || []).map((r) => (
                        <button
                          key={`${r.kind}-${r.id}`}
                          type="button"
                          onClick={() =>
                            setActiveNav(
                              r.kind === 'scheduled_task'
                                ? 'schedules'
                                : r.kind === 'calendar_event'
                                  ? 'calendar'
                                  : 'outputs',
                            )
                          }
                          className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] hover:text-[var(--accent)]"
                        >
                          {r.kind === 'scheduled_task' ? '定时任务' : r.kind === 'calendar_event' ? '日历日程' : '报表组'}：{r.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {sv.total_required > 0 && (
                    <div className="mt-2.5 h-1.5 w-52 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div style={{ width: `${pct}%` }} className="h-full rounded-full bg-[var(--accent)] transition-all" />
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={async () => {
                      await api.saveSkill({ ...sv.skill, enabled: !sv.skill.enabled })
                      await refreshSkills()
                    }}
                    title={sv.skill.enabled ? '停用' : '启用'}
                    className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                  >
                    <Power className="h-3.5 w-3.5" /> {sv.skill.enabled ? '已启用' : '已停用'}
                  </button>
                  <button
                    onClick={() =>
                      setEditing({
                        ...sv.skill,
                        slots: sv.skill.slots || [],
                        workflow: { steps: sv.skill.workflow?.steps || [] },
                        output: {
                          formats: sv.skill.output?.formats || ['md', 'html', 'docx'],
                          dir: sv.skill.output?.dir || `outputs/${sv.skill.id}`,
                        },
                      })
                    }
                    className="apple-btn-secondary px-3 py-1.5 text-[12px]"
                  >
                    编辑
                  </button>
                  <button
                    onClick={() => void runNow(sv)}
                    disabled={runningID === sv.skill.id}
                    className="apple-btn-primary flex items-center gap-1.5 px-3.5 py-1.5 text-[12px]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {runningID === sv.skill.id ? '生成中...' : '执行'}
                  </button>
                  <button
                    onClick={async () => {
                      if (sv.references && sv.references.length > 0) {
                        setBlockedDelete({ skillId: sv.skill.id, skillName: sv.skill.name, refs: sv.references })
                        return
                      }
                      try {
                        await api.deleteSkill(sv.skill.id)
                        await refreshSkills()
                        pushToast({ title: 'Skill 已删除', body: sv.skill.name, kind: 'info' })
                      } catch (err: any) {
                        if (err instanceof ApiError && err.status === 409 && Array.isArray(err.data?.references)) {
                          setBlockedDelete({ skillId: sv.skill.id, skillName: sv.skill.name, refs: err.data.references })
                          return
                        }
                        pushToast({ title: '删除失败', body: err?.message || '', kind: 'warning' })
                      }
                    }}
                    title="删除 Skill"
                    className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {(sv.skill.slots?.length || 0) > 0 && (
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                  {(sv.skill.slots || []).map((slot) => {
                    const docIDs = filledMap[slot.key] || []
                    const matchedDocs = docIDs.map((id) => documents.find((d) => d.id === id)).filter(Boolean)
                    const done = matchedDocs.length > 0
                    return (
                      <div
                        key={slot.key}
                        className={`rounded-xl border p-3.5 transition ${
                          done
                            ? 'border-emerald-500/30 bg-emerald-500/[0.04]'
                            : 'border-dashed border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[13px] font-medium">
                            {done ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                            ) : (
                              <CircleDashed className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                            )}
                            <span>{slot.label}</span>
                          </div>
                          {slot.required && <span className="text-[10px] text-[var(--text-secondary)]">必填</span>}
                        </div>

                        <div className="mt-2 space-y-1">
                          {matchedDocs.map((d) => (
                            <div key={d!.id} className="truncate rounded bg-[var(--bg-surface)] px-2 py-1 text-[11px]">
                              {d!.title}
                            </div>
                          ))}
                          {!done && (
                            <div className="text-[11px] text-[var(--text-secondary)]">
                              {slot.source === 'memory'
                                ? `自动匹配知识库 #${slot.match.tag || '笔记'}`
                                : `匹配规则：${(slot.match.ext || []).join('/')} ${(slot.match.name_contains || []).join(' ')}`}
                            </div>
                          )}
                        </div>

                        {slot.source !== 'memory' && (
                          <label className="mt-2.5 inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline">
                            <Upload className="h-3 w-3" /> 上传填入此槽位
                            <input
                              type="file"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0]
                                if (f) void uploadToSlot(sv.skill.id, slot.key, f)
                                e.target.value = ''
                              }}
                            />
                          </label>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Recent workflow runs */}
      {runs.length > 0 && (
        <div className="apple-card p-5">
          <h3 className="m-0 mb-3 text-[14px] font-semibold">近期 Eino Workflow 执行记录</h3>
          <div className="space-y-2">
            {runs.slice(0, 6).map((r) => (
              <div key={r.id} className="flex items-center justify-between rounded-xl bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[12px]">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      r.status === 'completed' ? 'bg-emerald-500' : r.status === 'failed' ? 'bg-red-500' : 'bg-amber-500'
                    }`}
                  />
                  <span className="font-medium">{r.skill_id}</span>
                  <span className="text-[var(--text-secondary)]">{r.summary || r.error_message || r.status}</span>
                </div>
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {new Date(r.started_at).toLocaleString('zh-CN')}
                </span>
              </div>
            ))}
          </div>
          <button onClick={() => openOutput('')} className="mt-3 text-[12px] font-medium text-[var(--accent)]">
            前往产出区查看全部生成报表 →
          </button>
        </div>
      )}

      {/* Blocking modal when skill is referenced by scheduled tasks / report groups */}
      {blockedDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="apple-card w-full max-w-md space-y-4 p-5 shadow-[var(--shadow-float)]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-amber-500">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="m-0 text-[15px] font-semibold text-[var(--text-primary)]">
                  无法直接删除「{blockedDelete.skillName}」
                </h3>
              </div>
              <button
                onClick={() => setBlockedDelete(null)}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="m-0 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              该技能当前正被以下 <strong className="text-[var(--text-primary)]">{blockedDelete.refs.length}</strong> 处任务或报表组引用，请先解除绑定后再删除，避免定时任务失效：
            </p>
            <div className="max-h-56 space-y-2 overflow-y-auto">
              {blockedDelete.refs.map((r) => (
                <div
                  key={`${r.kind}-${r.id}`}
                  className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-[12.5px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{r.name}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {r.kind === 'scheduled_task'
                        ? '定时任务'
                        : r.kind === 'calendar_event'
                          ? '今日日历调度'
                          : '报表产出组'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setBlockedDelete(null)
                      setActiveNav(
                        r.kind === 'scheduled_task'
                          ? 'schedules'
                          : r.kind === 'calendar_event'
                            ? 'calendar'
                            : 'outputs',
                      )
                    }}
                    className="apple-btn-secondary shrink-0 px-2.5 py-1 text-[11px] text-[var(--accent)]"
                  >
                    前往解绑
                  </button>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBlockedDelete(null)}
                className="apple-btn-secondary px-4 py-1.5 text-[12.5px]"
              >
                知道了
              </button>
              <button
                type="button"
                disabled={unbinding}
                onClick={async () => {
                  if (!blockedDelete) return
                  setUnbinding(true)
                  try {
                    const res = await api.unbindSkill(blockedDelete.skillId)
                    await Promise.all([refreshSkills(), refreshSchedules(), refreshCalendar(), refreshReportGroups()])
                    const { skillName, refs } = blockedDelete
                    setBlockedDelete(null)
                    pushToast({
                      title: '已一键解绑全部引用',
                      body: `已解除 ${res.unbound || refs.length} 处绑定，现在可删除「${skillName}」`,
                      kind: 'success',
                    })
                  } catch (err: any) {
                    pushToast({ title: '解绑失败', body: err?.message || '', kind: 'warning' })
                  } finally {
                    setUnbinding(false)
                  }
                }}
                className="apple-btn-primary px-4 py-1.5 text-[12.5px]"
              >
                {unbinding ? '解绑中...' : '一键解绑'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
