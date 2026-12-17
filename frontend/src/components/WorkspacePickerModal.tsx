import { useEffect, useState } from 'react'
import { X, FolderPlus, FolderOutput, Trash2, Plus, Check } from 'lucide-react'
import { api, getWailsBridge, type WorkspaceProfile } from '../lib/api'
import { useAppStore } from '../store/useAppStore'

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
  const [readDirs, setReadDirs] = useState<string[]>([])
  const [outputDir, setOutputDir] = useState('')
  const [newDirInput, setNewDirInput] = useState('')
  const [saving, setSaving] = useState(false)

  const bridge = getWailsBridge()

  useEffect(() => {
    if (!workspaceModalOpen) return
    const target = workspaces.find((w) => w.id === selectedID) || workspaces[0]
    if (target) {
      setSelectedID(target.id)
      setName(target.name)
      setReadDirs(target.read_dirs || [])
      setOutputDir(target.output_dir || '')
    }
  }, [workspaceModalOpen, selectedID, workspaces])

  if (!workspaceModalOpen) return null

  const createNewDraft = () => {
    setSelectedID(`ws-${Date.now().toString(36)}`)
    setName('新项目工作区')
    setReadDirs([])
    setOutputDir('')
  }

  const pickReadDir = async () => {
    if (bridge?.PickDirectory) {
      const dir = await bridge.PickDirectory('选择允许 Agent 读取的文件夹')
      if (dir && !readDirs.includes(dir)) {
        setReadDirs([...readDirs, dir])
      }
      return
    }
    if (newDirInput.trim() && !readDirs.includes(newDirInput.trim())) {
      setReadDirs([...readDirs, newDirInput.trim()])
      setNewDirInput('')
    }
  }

  const pickOutputDir = async () => {
    if (bridge?.PickDirectory) {
      const dir = await bridge.PickDirectory('选择内容产出目录')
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
        read_dirs: readDirs,
        output_dir: outputDir.trim(),
        is_default: selectedID === 'default',
      }
      const saved = await api.saveWorkspace(payload)
      await refreshWorkspaces()
      setActiveWorkspaceID(saved.id)
      pushToast({ title: '工作区已保存', body: `${saved.name}（${saved.read_dirs.length} 个读取目录）`, kind: 'success' })
      setWorkspaceModalOpen(false)
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-xs"
      onClick={() => setWorkspaceModalOpen(false)}
    >
      <div
        className="flex w-full max-w-2xl overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left workspace list */}
        <div className="flex w-48 shrink-0 flex-col justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-chrome)] p-3">
          <div>
            <div className="mb-2 px-2 text-[11px] font-medium text-[var(--text-secondary)]">工作区配置</div>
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

        {/* Right config form */}
        <div className="flex flex-1 flex-col justify-between p-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="m-0 text-[16px] font-semibold">工作区读取与产出目录</h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">限定 Agent 在当前工作区可读取的本地目录与默认产出路径</p>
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
                className="apple-input w-full px-3 py-2 text-[13px]"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[12px] font-medium text-[var(--text-secondary)]">内容读取文件夹（Read Roots）</label>
                <button
                  type="button"
                  onClick={() => void pickReadDir()}
                  className="flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline"
                >
                  <FolderPlus className="h-3.5 w-3.5" /> 选择文件夹
                </button>
              </div>

              <div className="space-y-1.5">
                {readDirs.map((dir) => (
                  <div key={dir} className="flex items-center justify-between rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-[12px]">
                    <span className="truncate font-mono text-[11.5px]">{dir}</span>
                    <button
                      type="button"
                      onClick={() => setReadDirs(readDirs.filter((d) => d !== dir))}
                      className="ml-2 text-[var(--text-secondary)] hover:text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {readDirs.length === 0 && (
                  <div className="rounded-lg border border-dashed border-[var(--border-hairline)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                    未额外挂载，点击「选择文件夹」或下方手动输入路径
                  </div>
                )}
              </div>

              <div className="mt-2 flex gap-2">
                <input
                  value={newDirInput}
                  onChange={(e) => setNewDirInput(e.target.value)}
                  placeholder="手动添加本地读取路径，例如 E:\公司资料"
                  className="apple-input flex-1 px-3 py-1.5 text-[12px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newDirInput.trim() && !readDirs.includes(newDirInput.trim())) {
                      setReadDirs([...readDirs, newDirInput.trim()])
                      setNewDirInput('')
                    }
                  }}
                  className="apple-btn-secondary px-3 py-1.5 text-[12px]"
                >
                  添加
                </button>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[12px] font-medium text-[var(--text-secondary)]">产出内容目录（Output Dir）</label>
                {bridge?.PickDirectory && (
                  <button
                    type="button"
                    onClick={() => void pickOutputDir()}
                    className="flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline"
                  >
                    <FolderOutput className="h-3.5 w-3.5" /> 选择目录
                  </button>
                )}
              </div>
              <input
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="例如 E:\My code life\kairo\workspace\outputs"
                className="apple-input w-full px-3 py-2 font-mono text-[12px]"
              />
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
                  className="text-[12px] text-red-500 hover:underline"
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
