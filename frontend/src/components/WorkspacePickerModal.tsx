import { useEffect, useState } from 'react'
import { X, FolderOutput, Plus, Check, Lock } from 'lucide-react'
import { api, getWailsBridge, type WorkspaceProfile } from '../lib/api'
import { folderGroupName, useAppStore } from '../store/useAppStore'

// 工作区管理弹窗：
// - 「默认工作区」固定指向内置 \workspace\outputs，不可编辑也不展示路径；
// - 用户添加其他文件夹即“新增”自定义工作区，仅自定义工作区展示路径并可绑定到当前会话。
export function WorkspacePickerModal() {
  const {
    workspaceModalOpen,
    setWorkspaceModalOpen,
    workspaces,
    activeWorkspaceID,
    setActiveWorkspaceID,
    activeSessionID,
    updateSessionMeta,
    addCustomGroup,
    refreshWorkspaces,
    pushToast,
  } = useAppStore()

  const [selectedID, setSelectedID] = useState(activeWorkspaceID)
  const [name, setName] = useState('')
  const [outputDir, setOutputDir] = useState('')
  const [saving, setSaving] = useState(false)

  const bridge = getWailsBridge()

  useEffect(() => {
    if (workspaceModalOpen) {
      setSelectedID(activeWorkspaceID || 'default')
    }
  }, [workspaceModalOpen, activeWorkspaceID])

  useEffect(() => {
    if (!workspaceModalOpen) return
    if (selectedID === '__NEW__') return
    const target = workspaces.find((w) => w.id === selectedID) || workspaces[0]
    if (target) {
      setSelectedID(target.id)
      setName(target.name)
      setOutputDir(target.id === 'default' ? '' : target.output_dir || '')
    }
  }, [workspaceModalOpen, selectedID, workspaces])

  if (!workspaceModalOpen) return null

  const isDefault = selectedID === 'default'
  const isNew = selectedID === '__NEW__'

  const createNewDraft = async () => {
    setSelectedID('__NEW__')
    setName('')
    setOutputDir('')
    if (bridge?.PickDirectory) {
      const dir = (await bridge.PickDirectory('选择要新增的工作区文件夹'))?.trim()
      if (dir) {
        setOutputDir(dir)
        setName(folderGroupName(dir) || '自定义工作区')
      }
    }
  }

  const pickCustomDir = async () => {
    if (!bridge?.PickDirectory) return
    const dir = (await bridge.PickDirectory('选择工作区文件夹'))?.trim()
    if (!dir) return
    setOutputDir(dir)
    if (!name.trim()) {
      setName(folderGroupName(dir) || '自定义工作区')
    }
  }

  const saveCustom = async () => {
    if (isDefault) {
      setActiveWorkspaceID('default')
      if (activeSessionID) {
        await updateSessionMeta(activeSessionID, { workspace_id: 'default' })
      }
      setWorkspaceModalOpen(false)
      return
    }
    const trimmedOut = outputDir.trim()
    if (!trimmedOut) {
      pushToast({ title: '请先选择自定义文件夹路径', body: '', kind: 'warning' })
      return
    }
    const autoFolder = folderGroupName(trimmedOut)
    const finalName = name.trim() || autoFolder || '自定义工作区'
    setSaving(true)
    try {
      const id = isNew ? `ws-${Date.now().toString(36)}` : selectedID
      const payload: Partial<WorkspaceProfile> = {
        id,
        name: finalName,
        read_dirs: [],
        output_dir: trimmedOut,
        is_default: false,
      }
      const saved = await api.saveWorkspace(payload)
      await refreshWorkspaces()
      if (autoFolder) addCustomGroup(autoFolder)
      setActiveWorkspaceID(saved.id)
      if (activeSessionID) {
        await updateSessionMeta(activeSessionID, { workspace_id: saved.id })
      }
      setWorkspaceModalOpen(false)
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35"
      onClick={() => setWorkspaceModalOpen(false)}
    >
      <div
        className="flex w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left workspace list */}
        <div className="flex w-44 shrink-0 flex-col justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-chrome)] p-3">
          <div className="min-h-0 flex-1 overflow-y-auto">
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
              {isNew && (
                <div className="rounded-lg bg-[var(--accent-soft)] px-2.5 py-2 text-[12.5px] font-medium text-[var(--accent)]">
                  {name.trim() || '新建工作区...'}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void createNewDraft()}
            className="apple-btn-secondary mt-3 flex w-full items-center justify-center gap-1.5 py-1.5 text-[12px]"
          >
            <Plus className="h-3.5 w-3.5" /> 添加文件夹
          </button>
        </div>

        {/* Right config form */}
        <div className="flex flex-1 flex-col justify-between p-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="m-0 text-[15px] font-semibold">
                  {isDefault ? '默认工作区' : isNew ? '添加工作区文件夹' : '自定义工作区'}
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  {isDefault
                    ? '内置默认工作区，不可修改'
                    : '仅作用于所选会话，开始对话后按末尾文件夹名自动分组'}
                </p>
              </div>
              <button onClick={() => setWorkspaceModalOpen(false)} className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-black/5">
                <X className="h-4 w-4" />
              </button>
            </div>

            {isDefault ? (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                <div className="mb-1.5 flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <Lock className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  系统默认路径（\workspace\outputs）
                </div>
                <p>默认工作区固定用于常规对话与产出归档。若需要操作其他项目文件夹，请点击左侧「+ 添加文件夹」新增工作区。</p>
              </div>
            ) : (
              <>
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]">工作区名称</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="默认取文件夹末尾名（如 bin-win）"
                    className="apple-input w-full px-3 py-2 text-[13px]"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-[12px] font-medium text-[var(--text-secondary)]">文件夹路径</label>
                    {bridge?.PickDirectory && (
                      <button
                        type="button"
                        onClick={() => void pickCustomDir()}
                        className="flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline"
                      >
                        <FolderOutput className="h-3.5 w-3.5" /> 选择文件夹
                      </button>
                    )}
                  </div>
                  <input
                    value={outputDir}
                    onChange={(e) => setOutputDir(e.target.value)}
                    placeholder="例如 E:\My code life\kairo\build\bin-win"
                    className="apple-input w-full px-3 py-2 font-mono text-[12px]"
                  />
                  {outputDir.trim() && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--accent)]">
                      开始对话后左侧将自动归入「<span className="font-semibold">{folderGroupName(outputDir)}</span>」分组。
                    </p>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="mt-6 flex items-center justify-between">
            <div>
              {!isDefault && !isNew && workspaces.some((w) => w.id === selectedID) && (
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteWorkspace(selectedID)
                    await refreshWorkspaces()
                    setSelectedID('default')
                    setActiveWorkspaceID('default')
                    if (activeSessionID) {
                      await updateSessionMeta(activeSessionID, { workspace_id: 'default' })
                    }
                  }}
                  className="text-[12px] text-[var(--text-secondary)] hover:text-red-400 hover:underline"
                >
                  删除此工作区
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button onClick={() => setWorkspaceModalOpen(false)} className="apple-btn-secondary px-4 py-2 text-[12.5px]">
                取消
              </button>
              <button
                onClick={() => void saveCustom()}
                disabled={saving || (!isDefault && !outputDir.trim())}
                className="apple-btn-primary px-4 py-2 text-[12.5px] disabled:opacity-45"
              >
                {isDefault ? '切换为默认工作区' : saving ? '保存中...' : '保存并应用到当前会话'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
