import { useRef, useState } from 'react'
import {
  Sparkles,
  Upload,
  FileText,
  CheckSquare,
  Square,
  Layers,
  Zap,
  BookMarked,
  Loader2,
  X,
  Save,
} from 'lucide-react'
import { api, type DocumentItem, type StudyMode, type StudyTopic } from '../../lib/api'
import { useAppStore } from '../../store/useAppStore'

interface Props {
  topic: StudyTopic
  onTopicChange: (t: StudyTopic) => void
  onQuestionsGenerated: () => Promise<void>
  onCardsGenerated: () => Promise<void>
}

export function ContentTab({ topic, onTopicChange, onQuestionsGenerated, onCardsGenerated }: Props) {
  const { documents, refreshVault, pushToast } = useAppStore()
  const [scopeText, setScopeText] = useState(topic.scope_text)
  const [mode, setMode] = useState<StudyMode>(topic.mode)
  const [selectedNodes, setSelectedNodes] = useState<string[]>([])
  const [questionCount, setQuestionCount] = useState(6)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [parsing, setParsing] = useState(false)
  const [generating, setGenerating] = useState<'pretest' | 'quiz' | 'cards' | null>(null)
  const [showVaultPicker, setShowVaultPicker] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const [lastTopicId, setLastTopicId] = useState(topic.id)
  if (topic.id !== lastTopicId) {
    setLastTopicId(topic.id)
    setScopeText(topic.scope_text)
    setMode(topic.mode)
    setSelectedNodes([])
  }

  const linkedDocs: DocumentItem[] = topic.doc_ids
    .map((id) => documents.find((d) => d.id === id))
    .filter((d): d is DocumentItem => Boolean(d))

  const saveScope = async () => {
    setSaving(true)
    try {
      const updated = await api.studyUpdateTopic(topic.id, { scope_text: scopeText, mode })
      onTopicChange(updated)
      pushToast({ title: '学习范围已保存', body: updated.title, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    try {
      let latest = topic
      for (const f of Array.from(files)) {
        const res = await api.studyUploadDoc(topic.id, f)
        latest = res.topic
      }
      onTopicChange(latest)
      await refreshVault()
      pushToast({ title: '学习资料已归档解析', body: `已关联 ${files.length} 份资料并同步到知识库`, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '上传失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const toggleVaultDoc = async (docId: string) => {
    const exists = topic.doc_ids.includes(docId)
    const next = exists ? topic.doc_ids.filter((id) => id !== docId) : [...topic.doc_ids, docId]
    try {
      const updated = await api.studyUpdateTopic(topic.id, { doc_ids: next })
      onTopicChange(updated)
    } catch (err: any) {
      pushToast({ title: '更新关联失败', body: err?.message || '', kind: 'warning' })
    }
  }

  const handleParseTree = async () => {
    setParsing(true)
    try {
      if (scopeText !== topic.scope_text || mode !== topic.mode) {
        const saved = await api.studyUpdateTopic(topic.id, { scope_text: scopeText, mode })
        onTopicChange(saved)
      }
      const updated = await api.studyParseTree(topic.id)
      onTopicChange(updated)
      setSelectedNodes(updated.knowledge_tree.map((n) => n.key))
      pushToast({ title: '知识点树已拆解', body: `共提炼 ${updated.knowledge_tree.length} 个核心考点`, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '解析失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setParsing(false)
    }
  }

  const handleGenerateQuiz = async (pretest: boolean) => {
    setGenerating(pretest ? 'pretest' : 'quiz')
    try {
      const created = await api.studyGenerateQuestions(topic.id, {
        node_keys: pretest ? [] : selectedNodes,
        count: pretest ? 3 : questionCount,
        mode,
        pretest,
      })
      pushToast({
        title: pretest ? '摸底前测已就绪' : '针对性题库已生成',
        body: `已生成 ${created.length} 道题目，前往「刷题与错题」开始作答`,
        kind: 'success',
      })
      await onQuestionsGenerated()
    } catch (err: any) {
      pushToast({ title: '出题失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setGenerating(null)
    }
  }

  const handleGenerateCards = async () => {
    setGenerating('cards')
    try {
      const cards = await api.studyGenerateCards(topic.id, { node_keys: selectedNodes, count: 6 })
      pushToast({ title: '记忆卡片已生成', body: `已提炼 ${cards.length} 张康奈尔线索翻牌卡`, kind: 'success' })
      await onCardsGenerated()
    } catch (err: any) {
      pushToast({ title: '制卡失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setGenerating(null)
    }
  }

  const toggleNode = (key: string) => {
    setSelectedNodes((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-3.5 p-4 lg:grid-cols-12">
      <section className="min-w-0 space-y-3.5 lg:col-span-5">
        <div className="apple-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">学习范围与模式</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)]">输入章节大纲、考试范围或关键问题</p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveScope()}
              className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1 text-[11.5px]"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? '保存中' : '保存'}
            </button>
          </div>

          <div className="mb-3 grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1 text-[12px]">
            {(
              [
                ['exam', '应试刷题'],
                ['mixed', '应试+自学'],
                ['self', '深度自学'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-lg py-1.5 font-medium transition ${
                  mode === m
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <textarea
            value={scopeText}
            onChange={(e) => setScopeText(e.target.value)}
            rows={6}
            placeholder="例如：操作系统期末复习——进程调度、死锁四条件与银行家算法、虚拟内存分页与页面置换算法..."
            className="apple-input w-full resize-none px-3 py-2.5 text-[12.5px] leading-relaxed"
          />
        </div>

        <div className="apple-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">学习资料（自动同步知识库）</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)]">支持 Word / PDF / Excel / PPTX / MD / TXT</p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowVaultPicker((v) => !v)}
                className="apple-btn-secondary flex items-center gap-1 px-2.5 py-1 text-[11.5px]"
              >
                <BookMarked className="h-3.5 w-3.5" />
                关联知识库
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="apple-btn-primary flex items-center gap-1 px-2.5 py-1 text-[11.5px]"
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                上传资料
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => void handleUploadFiles(e.target.files)}
              />
            </div>
          </div>

          {linkedDocs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-hairline)] px-3 py-5 text-center text-[12px] text-[var(--text-secondary)]">
              暂未关联文件。上传后会自动解析为结构化 Markdown 并标明题目出处。
            </div>
          ) : (
            <div className="space-y-1.5">
              {linkedDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 px-3 py-2 text-[12px]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                    <span className="truncate font-medium text-[var(--text-primary)]">{doc.title}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void toggleVaultDoc(doc.id)}
                    className="rounded p-1 text-[var(--text-secondary)] hover:text-red-400"
                    title="移除关联"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {showVaultPicker && (
            <div className="mt-3 max-h-48 space-y-1 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2">
              {documents.length === 0 ? (
                <div className="py-3 text-center text-[11.5px] text-[var(--text-secondary)]">知识库暂无可选文档</div>
              ) : (
                documents.map((doc) => {
                  const checked = topic.doc_ids.includes(doc.id)
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => void toggleVaultDoc(doc.id)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] hover:bg-[var(--bg-subtle)]"
                    >
                      {checked ? (
                        <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      ) : (
                        <Square className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      )}
                      <span className="truncate text-[var(--text-primary)]">{doc.title}</span>
                      <span className="ml-auto shrink-0 text-[10.5px] text-[var(--text-secondary)]">{doc.kind}</span>
                    </button>
                  )
                })
              )}
            </div>
          )}
        </div>
      </section>

      <section className="min-w-0 space-y-3.5 lg:col-span-7">
        <div className="apple-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">知识点树（布鲁姆考点拆解）</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)]">
                AI 自动提取核心考点与出处，勾选后可针对性出题或生成记忆卡片
              </p>
            </div>
            <button
              type="button"
              disabled={parsing}
              onClick={() => void handleParseTree()}
              className="apple-btn-primary flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] disabled:opacity-50"
            >
              {parsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {parsing ? 'AI 解析中...' : topic.knowledge_tree.length > 0 ? '重新解析知识点' : 'AI 解析知识点'}
            </button>
          </div>

          {topic.knowledge_tree.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-hairline)] px-4 py-10 text-center">
              <Layers className="mx-auto mb-2 h-6 w-6 text-[var(--text-secondary)] opacity-60" />
              <div className="text-[13px] font-medium text-[var(--text-primary)]">尚未拆解知识点</div>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                在左侧输入范围或上传资料后，点击「AI 解析知识点」自动生成结构化考点树。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {topic.knowledge_tree.map((node) => {
                const picked = selectedNodes.includes(node.key)
                return (
                  <div
                    key={node.key}
                    onClick={() => toggleNode(node.key)}
                    className={`cursor-pointer rounded-xl border p-3 transition ${
                      picked
                        ? 'border-[var(--accent)]/60 bg-[var(--accent-soft)]/50'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)]/30'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {picked ? (
                          <CheckSquare className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                        ) : (
                          <Square className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                        )}
                        <span className="text-[13px] font-semibold text-[var(--text-primary)]">{node.title}</span>
                      </div>
                      <span className="shrink-0 text-[11px] tracking-tight text-amber-500">
                        {'★'.repeat(Math.min(5, Math.max(1, node.importance)))}
                      </span>
                    </div>
                    <p className="mt-1.5 break-words pl-6 text-[12px] leading-relaxed text-[var(--text-secondary)]">{node.summary}</p>
                    {node.source_ref && (
                      <div className="mt-1.5 pl-6 text-[11px] text-[var(--text-secondary)]/80">出处：{node.source_ref}</div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="apple-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={generating !== null}
              onClick={() => void handleGenerateQuiz(true)}
              className="apple-btn-secondary flex items-center gap-1.5 px-3 py-2 text-[12px] disabled:opacity-50"
              title="前测效应：先用 3 题快速暴露知识盲区"
            >
              {generating === 'pretest' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5 text-amber-500" />}
              3 题摸底前测
            </button>

            <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[12px]">
              <span className="text-[var(--text-secondary)]">题量</span>
              <select
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
                className="bg-transparent font-medium text-[var(--text-primary)] outline-none"
              >
                {[4, 6, 8, 10].map((n) => (
                  <option key={n} value={n} className="bg-[var(--bg-surface)]">
                    {n} 题
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={generating !== null}
              onClick={() => void handleGenerateQuiz(false)}
              className="apple-btn-primary flex items-center gap-1.5 px-3.5 py-2 text-[12px] disabled:opacity-50"
            >
              {generating === 'quiz' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {selectedNodes.length > 0 ? `针对已选 ${selectedNodes.length} 点出题` : '全范围针对性出题'}
            </button>
          </div>

          <button
            type="button"
            disabled={generating !== null}
            onClick={() => void handleGenerateCards()}
            className="apple-btn-secondary flex items-center gap-1.5 px-3 py-2 text-[12px] disabled:opacity-50"
          >
            {generating === 'cards' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" />}
            一键提炼记忆卡片
          </button>
        </div>
      </section>
    </div>
  )
}
