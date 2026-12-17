import { useEffect, useState } from 'react'
import { UploadCloud } from 'lucide-react'
import { api } from '../lib/api'
import { useAppStore } from '../store/useAppStore'

export function DropZonePill() {
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const { refreshVault, refreshSkills, pushToast } = useAppStore()

  useEffect(() => {
    let depth = 0
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        depth++
        setDragging(true)
      }
    }
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault()
      }
    }
    const onDragLeave = () => {
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const onDrop = async (e: DragEvent) => {
      e.preventDefault()
      depth = 0
      setDragging(false)
      const files = Array.from(e.dataTransfer?.files || [])
      if (files.length === 0) return

      setUploading(true)
      try {
        for (const f of files) {
          await api.uploadFile(f, { folder: 'library' })
        }
        await Promise.all([refreshVault(), refreshSkills()])
        pushToast({
          title: '已归档至资料库',
          body: `成功入库 ${files.length} 个文件，已自动检查 Skill 收集槽位`,
          kind: 'success',
        })
      } catch (err: any) {
        pushToast({ title: '归档失败', body: err?.message || '上传出错', kind: 'warning' })
      } finally {
        setUploading(false)
      }
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [refreshVault, refreshSkills, pushToast])

  if (!dragging && !uploading) return null

  return (
    <div className="pointer-events-none fixed inset-x-0 top-5 z-50 flex justify-center">
      <div className="flex items-center gap-3 rounded-full border border-[var(--accent)]/30 bg-[var(--bg-surface)]/95 px-5 py-2.5 shadow-[var(--shadow-float)] backdrop-blur-md">
        <UploadCloud className="h-5 w-5 text-[var(--accent)]" />
        <span className="text-[13px] font-medium">
          {uploading ? '正在归档并匹配 Skill 槽位...' : '松手即可归档至资料库，自动匹配 Skill 收集槽位'}
        </span>
      </div>
    </div>
  )
}
