import { useEffect, useState } from 'react'
import { X, FolderOutput, Plus, Check } from 'lucide-react'
import { api, getWailsBridge, type WorkspaceProfile } from '../lib/api'
import { useAppStore } from '../store/useAppStore'

// 工作区配置弹窗（极简 Agent 风格）：
// 每个工作区只关心“产出文件夹目录”，Agent 的交付物会统一写到这里；
// 读取范围由系统内部默认（资料库 + 记忆库）负责，不再让用户配置。
export function WorkspacePickerModal() {
  const {
    workspaceModalOpen,
    setWorkspaceModalOpen,
    workspaces,
    activeWorkspaceID,
    setActiveWorkspaceID,
    refreshWorkspaces,
    pushToast,
  } = useAppStore()

  const [selectedID, setSelectedID] = useState(activeWorkspaceID)
  const [name, setName] = useState('')
  const [outputDir, setOutputDir] = useState('')
  // 保留已有工作区的 read_dirs 原值，避免保存时把系统默认读取目录清空。
  const [existingReadDirs, setExistingReadDirs] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const bridge = getWailsBridge()

  useEffect(() => {
    if (!workspaceModalOpen) return
    const target = workspaces.find((w) => w.id === selectedID) || workspaces[0]
    if (target) {
      setSelectedID(target.id)
      setName(target.name)
      setOutputDir(target.output_dir || '')
      setExistingReadDirs(target.read_dirs || [])
    }
  }, [workspaceModalOpen, selectedID, workspaces])

  if (!workspaceModalOpen) return null

  const createNewDraft = () => {
    setSelectedID(`ws-${Date.now().toString(36)}`)
    setName('新工作区')
    setOutputDir('')
    setExistingReadDirs([])
  }

  const pickOutputDir = async () => {
    if (bridge?.PickDirectory) {
      const dir = await bridge.PickDirectory('选择产出文件夹目录')
      if (dir) setOutputDir(dir)
    }
  }

  const save = async () => {
    if (!name.trim()) return
    setSaving(true)
    try {
      const payload: Partial<WorkspaceProfile> = {
        id: selectedID,
        name: name.trim(),
        read_dirs: existingReadDirs,
        output_dir: outputDir.trim(),
        is_default: selectedID === 'default',
      }
      const saved = await api.saveWorkspace(payload)
      await refreshWorkspaces()
      setActiveWorkspaceID(saved.id)
      pushToast({
        title: '工作区已保存',
        body: saved.output_dir ? `产出目录：${saved.output_dir}` : '使用默认产出目录',
        kind: 'success',
      })
      setWorkspaceModalOpen(false)
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 "
      onClick={() => setWorkspaceModalOpen(false)}
    >
      <div
        className="flex w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left workspace list */}
        <div className="flex w-44 shrink-0 flex-col justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-chrome)] p-3">
          <div>
            <div className="mb-2 px-2 text-[11px] font-medium text-[var(--text-secondary)]">工作区</div>
            <div className="space-y-1">
              {workspaces.map((w) => (
                <button
                  key={w.id}
                  onClick={() => setSelectedID(w.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[12.5px] transition ${
                    selectedID === w.id
                      ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <span className="truncate">{w.name}</span>
                  {activeWorkspaceID === w.id && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              ))}
            </div>
          </div>
          <button
            onClick={createNewDraft}
            className="apple-btn-secondary flex w-full items-center justify-center gap-1.5 py-1.5 text-[12px]"
          >
            <Plus className="h-3.5 w-3.5" /> 新建工作区
          </button>
        </div>

        {/* Right config form: output folder only */}
        <div className="flex flex-1 flex-col justify-between p-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="m-0 text-[15px] font-semibold">产出文件夹目录</h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  Agent 生成的报表与交付文件会保存到这个文件夹
                </p>
              </div>
              <button onClick={() => setWorkspaceModalOpen(false)} className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-black/5">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">工作区名称</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：经营分析"
                className="apple-input w-full px-3 py-2 text-[13px]"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[12px] font-medium text-[var(--text-secondary)]">产出目录</label>
                {bridge?.PickDirectory && (
                  <button
                    type="button"
                    onClick={() => void pickOutputDir()}
                    className="flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline"
                  >
                    <FolderOutput className="h-3.5 w-3.5" /> 选择文件夹
                  </button>
                )}
              </div>
              <input
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="留空则使用默认 workspace/outputs"
                className="apple-input w-full px-3 py-2 font-mono text-[12px]"
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                资料检索自动使用知识库与长期记忆，无需额外挂载读取目录。
              </p>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between">
            <div>
              {selectedID !== 'default' && workspaces.some((w) => w.id === selectedID) && (
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteWorkspace(selectedID)
                    await refreshWorkspaces()
                    setSelectedID('default')
                    setActiveWorkspaceID('default')
                  }}
                  className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                >
                  删除此工作区
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button onClick={() => setWorkspaceModalOpen(false)} className="apple-btn-secondary px-4 py-2 text-[12.5px]">
                取消
              </button>
              <button onClick={save} disabled={saving} className="apple-btn-primary px-4 py-2 text-[12.5px]">
                {saving ? '保存中...' : '保存并设为当前工作区'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
