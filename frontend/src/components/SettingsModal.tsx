import { useEffect, useMemo, useRef, useState } from 'react'
import {
  X,
  FolderOpen,
  Cpu,
  Sliders,
  Sparkles,
  Plus,
  RefreshCw,
  CheckCircle2,
  Eye,
  EyeOff,
  Brain,
  Image as ImageIcon,
  Trash2,
  Zap,
  MessageSquare,
  RotateCcw,
  Lock,
  ChevronDown,
  ChevronUp,
  Globe,
  Search,
} from 'lucide-react'
import { api, getWailsBridge, type LLMModelConfig, type LLMProvider, type WebSearchTestResponse } from '../lib/api'
import { formatTokenInput, parseTokenCount } from '../lib/tokenUnits'
import { useAppStore } from '../store/useAppStore'
import { ReasoningSlider } from './ReasoningSlider'

type SettingsTab = 'providers' | 'search' | 'system' | 'general' | 'harness'

const SEARCH_ENGINES = [
  { id: 'auto', name: '智能自动', badge: '免 Key', desc: '中文优先 360 搜索，自动跳过单字拆分结果并故障回退' },
  { id: 'so', name: '360 搜索', badge: '免 Key · 中文推荐', desc: '国内直连秒开，准确匹配中文品牌/长尾词' },
  { id: 'bing', name: 'Bing', badge: '免 Key', desc: '通用网页搜索（生僻中文词易被 cn.bing.com 拆分）' },
  { id: 'ddg-lite', name: 'DuckDuckGo Lite', badge: '免 Key', desc: '轻量无追踪网页搜索' },
  { id: 'anysearch', name: 'AnySearch', badge: '免 Key', desc: '免密钥聚合 JSON 搜索接口' },
  { id: 'searxng', name: 'SearXNG', badge: '免 Key', desc: '支持自定义实例，默认轮询 6 个公共节点' },
  { id: 'tavily', name: 'Tavily', badge: '免 Key / 可选提额', desc: '默认 keyless 模式，填入 Key 可提额' },
  { id: 'exa', name: 'Exa', badge: '免 Key / 可选提额', desc: '默认走 MCP 免 Key 入口，偏技术/论文' },
  { id: 'you', name: 'You.com', badge: '免 Key / 可选提额', desc: '默认 agents/search 免费接口' },
]

const ADAPTER_OPTIONS = [
  { value: 'openai_compat', label: 'OpenAI 兼容 / 第三方网关' },
  { value: 'deepseek', label: 'DeepSeek 官方' },
  { value: 'openai', label: 'OpenAI 官方' },
  { value: 'gemini', label: 'Google Gemini (OpenAI 兼容)' },
  { value: 'anthropic_compat', label: 'Anthropic / 中转兼容' },
  { value: 'ollama', label: 'Ollama 本地模型' },
]

const MAX_TOKEN_PRESETS = [
  { label: '4K', val: 4096 },
  { label: '8K', val: 8192 },
  { label: '16K', val: 16384 },
  { label: '32K', val: 32768 },
  { label: '64K', val: 65536 },
]
const CTX_WINDOW_PRESETS = [
  { label: '64K', val: 64000 },
  { label: '128K', val: 128000 },
  { label: '256K', val: 256000 },
  { label: '512K', val: 512000 },
  { label: '1M', val: 1000000 },
]

function TokenLimitField({
  label,
  value,
  presets,
  placeholder,
  onChange,
}: {
  label: string
  value: number
  presets: { label: string; val: number }[]
  placeholder: string
  onChange: (val: number) => void
}) {
  const [isCustom, setIsCustom] = useState(() => !presets.some((p) => p.val === value))
  const [customText, setCustomText] = useState(() => formatTokenInput(value))

  useEffect(() => {
    if (parseTokenCount(customText) !== value) {
      setCustomText(formatTokenInput(value))
      if (!isCustom) {
        setIsCustom(!presets.some((p) => p.val === value))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const parsed = parseTokenCount(customText)

  return (
    <div>
      <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">{label}</label>
      <select
        value={isCustom ? '__custom__' : String(value)}
        onChange={(e) => {
          if (e.target.value === '__custom__') {
            setIsCustom(true)
            setCustomText(formatTokenInput(value))
            return
          }
          setIsCustom(false)
          onChange(Number(e.target.value))
        }}
        className="apple-input w-full px-3 py-1.5 text-[12px] tabular-nums"
      >
        {presets.map((p) => (
          <option key={p.val} value={String(p.val)}>
            {p.label} ({p.val.toLocaleString()})
          </option>
        ))}
        <option value="__custom__">自定义...</option>
      </select>
      {isCustom && (
        <>
          <input
            value={customText}
            onChange={(e) => {
              const nextText = e.target.value
              setCustomText(nextText)
              const nextVal = parseTokenCount(nextText)
              if (nextVal !== null) {
                onChange(nextVal)
              }
            }}
            placeholder={placeholder}
            className="apple-input mt-1.5 w-full px-3 py-1.5 font-mono text-[12px]"
          />
          <div className={`mt-1 text-[10.5px] tabular-nums ${parsed !== null ? 'text-[var(--text-secondary)]' : 'text-amber-500'}`}>
            {parsed !== null ? `= ${parsed.toLocaleString()} tokens` : '请输入有效数值，支持单位如 65536、384K、1M'}
          </div>
        </>
      )}
    </div>
  )
}

export function SettingsModal() {
  const {
    settingsOpen,
    setSettingsOpen,
    settings,
    providers,
    activeProviderID,
    activeModelID,
    plugins,
    bootstrap,
    refreshProviders,
    selectActiveModel,
    setTheme,
    setActiveNav,
    openFileManager,
    setWorkspaceModalOpen,
    pushToast,
  } = useAppStore()

  const [tab, setTab] = useState<SettingsTab>('providers')
  const [selectedProvID, setSelectedProvID] = useState<string>('custom-gateway')
  const [draft, setDraft] = useState<LLMProvider | null>(null)
  const [showKey, setShowKey] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const [manualModelID, setManualModelID] = useState('')
  const [saving, setSaving] = useState(false)
  const wasOpenRef = useRef(false)
  const backdropMouseDownRef = useRef(false)

  const [themeVal, setThemeVal] = useState('dark')
  const [autoPropose, setAutoPropose] = useState(true)

  // 免费多引擎联网搜索（移植自 DDDMUC/dsh-free-search）
  const [searchEnabled, setSearchEnabled] = useState(true)
  const [searchEngine, setSearchEngine] = useState('auto')
  const [searchAutoIntent, setSearchAutoIntent] = useState(true)
  const [searchSearxngURL, setSearchSearxngURL] = useState('')
  const [searchTavilyKey, setSearchTavilyKey] = useState('')
  const [searchExaKey, setSearchExaKey] = useState('')
  const [searchYouKey, setSearchYouKey] = useState('')
  const [searchKeysExpanded, setSearchKeysExpanded] = useState(false)
  const [searchTestQuery, setSearchTestQuery] = useState('DeepSeek Harness 最新动态')
  const [searchTesting, setSearchTesting] = useState(false)
  const [searchTestRes, setSearchTestRes] = useState<WebSearchTestResponse | null>(null)

  // 系统提示词：自定义补充编辑 + 内置核心提示词查看 + token 预估
  const [systemDraft, setSystemDraft] = useState('')
  const [corePrompt, setCorePrompt] = useState('')
  const [coreTokens, setCoreTokens] = useState(0)
  const [promptExpanded, setPromptExpanded] = useState(false)
  const [promptLoading, setPromptLoading] = useState(false)
  const customTokens = useMemo(() => {
    const n = Array.from(systemDraft).length
    return n === 0 ? 0 : Math.max(1, Math.ceil(n / 2))
  }, [systemDraft])

  useEffect(() => {
    if (!settingsOpen) {
      wasOpenRef.current = false
      return
    }
    if (wasOpenRef.current) return
    wasOpenRef.current = true
    setThemeVal(settings?.theme || 'dark')
    setAutoPropose(settings?.harness_auto_propose ?? true)
    setSearchEnabled(settings?.search_enabled ?? true)
    setSearchEngine(settings?.search_engine || 'auto')
    setSearchAutoIntent(settings?.search_auto_intent ?? true)
    setSearchSearxngURL(settings?.search_searxng_url || '')
    setSearchTavilyKey(settings?.search_tavily_key || '')
    setSearchExaKey(settings?.search_exa_key || '')
    setSearchYouKey(settings?.search_you_key || '')
    setSearchTestRes(null)
    const initialID = activeProviderID || providers[0]?.id || 'custom-gateway'
    setSelectedProvID(initialID)
    const found = providers.find((p) => p.id === initialID) || providers[0] || null
    setDraft(found ? structuredClone(found) : null)
    setTestResult(null)
  }, [settingsOpen, providers, activeProviderID, settings])

  useEffect(() => {
    if (!settingsOpen || draft || providers.length === 0) return
    const initialID = activeProviderID || providers[0]?.id || 'custom-gateway'
    setSelectedProvID(initialID)
    const found = providers.find((p) => p.id === initialID) || providers[0] || null
    setDraft(found ? structuredClone(found) : null)
  }, [settingsOpen, draft, providers, activeProviderID])

  // 打开设置时拉取内置核心提示词与当前自定义提示词
  useEffect(() => {
    if (!settingsOpen) return
    setPromptExpanded(false)
    setPromptLoading(true)
    api
      .getSystemPrompt()
      .then((res) => {
        setCorePrompt(res.core_prompt || '')
        setCoreTokens(res.core_tokens || 0)
        setSystemDraft(res.custom_prompt || '')
      })
      .catch(() => {
        setSystemDraft(settings?.system_prompt || '')
      })
      .finally(() => setPromptLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen])

  if (!settingsOpen) return null

  const pickProvider = (p: LLMProvider) => {
    setSelectedProvID(p.id)
    setDraft(structuredClone(p))
    setTestResult(null)
  }

  const addThirdPartyProvider = () => {
    const id = `custom-${Date.now().toString(36)}`
    const newProv: LLMProvider = {
      id,
      name: '新第三方服务商',
      adapter: 'openai_compat',
      base_url: 'https://api.example.com/v1',
      api_key: '',
      enabled: true,
      models: [],
    }
    setSelectedProvID(id)
    setDraft(newProv)
    setTestResult(null)
  }

  const fetchModels = async () => {
    if (!draft) return
    setFetching(true)
    setTestResult(null)
    try {
      const res = await api.fetchProviderModels(draft.adapter, draft.base_url.trim(), draft.api_key.trim())
      const fetched = Array.isArray(res?.models) ? res.models : []
      const existingMap = new Map(draft.models.map((m) => [m.id, m]))
      const merged = fetched.map((m) => existingMap.get(m.id) || m)
      for (const old of draft.models) {
        if (!merged.some((m) => m.id === old.id)) merged.push(old)
      }
      const safeName = draft.name.trim() || '新第三方服务商'
      const next: LLMProvider = { ...draft, name: safeName, models: merged }
      setDraft(next)
      setSelectedProvID(next.id)
      try {
        const saved = await api.saveProvider(next)
        setDraft(structuredClone(saved))
        setSelectedProvID(saved.id)
        await refreshProviders()
        pushToast({ title: '模型列表已更新并保存', body: `共获取 ${fetched.length} 个可用模型`, kind: 'success' })
      } catch (saveErr: any) {
        pushToast({
          title: '模型已拉取，但保存失败',
          body: saveErr?.message || '请手动点击保存服务商',
          kind: 'warning',
        })
      }
    } catch (err: any) {
      pushToast({ title: '获取模型失败', body: err?.message || '请检查地址与 Key', kind: 'warning' })
    } finally {
      setFetching(false)
    }
  }

  const testConn = async () => {
    if (!draft) return
    setTesting(true)
    setTestResult(null)
    try {
      const res = await api.testProvider(draft.adapter, draft.base_url, draft.api_key)
      if (res.ok) {
        setTestResult({ ok: true, msg: `连接成功 · ${res.latency_ms}ms · 发现 ${res.models_count ?? 0} 个模型` })
      } else {
        setTestResult({ ok: false, msg: res.error || '连接失败' })
      }
    } catch (err: any) {
      setTestResult({ ok: false, msg: err?.message || '网络异常' })
    } finally {
      setTesting(false)
    }
  }

  const addManualModel = () => {
    if (!draft || !manualModelID.trim()) return
    const id = manualModelID.trim()
    if (draft.models.some((m) => m.id === id)) {
      setManualModelID('')
      return
    }
    const newModel: LLMModelConfig = {
      id,
      name: id,
      enabled: true,
      supports_vision: false,
      supports_reasoning: false,
      reasoning_effort: 'off',
      max_tokens: 8192,
      context_window: 128000,
    }
    setDraft({ ...draft, models: [...draft.models, newModel] })
    setManualModelID('')
  }

  const updateModel = (idx: number, patch: Partial<LLMModelConfig>) => {
    if (!draft) return
    const copy = [...draft.models]
    copy[idx] = { ...copy[idx], ...patch }
    setDraft({ ...draft, models: copy })
  }

  const removeModel = (idx: number) => {
    if (!draft) return
    setDraft({ ...draft, models: draft.models.filter((_, i) => i !== idx) })
  }

  const saveProviderDraft = async () => {
    if (!draft) return
    const trimmedName = draft.name.trim()
    if (!trimmedName) {
      pushToast({ title: '请填写服务商名称', body: '', kind: 'warning' })
      return
    }
    setSaving(true)
    try {
      const saved = await api.saveProvider({ ...draft, name: trimmedName })
      setSelectedProvID(saved.id)
      setDraft(structuredClone(saved))
      await refreshProviders()
      if (saved.id === activeProviderID && saved.models.length > 0 && !saved.models.some((m) => m.id === activeModelID)) {
        await selectActiveModel(saved.id, saved.models[0].id, saved.models[0].reasoning_effort)
      }
      pushToast({ title: '服务商配置已保存', body: saved.name, kind: 'success' })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const buildSettingsPatch = (overrides?: Partial<typeof settings>) => ({
    ...settings!,
    theme: themeVal,
    harness_auto_propose: autoPropose,
    system_prompt: systemDraft,
    search_enabled: searchEnabled,
    search_engine: searchEngine,
    search_auto_intent: searchAutoIntent,
    search_searxng_url: searchSearxngURL.trim(),
    search_tavily_key: searchTavilyKey.trim(),
    search_exa_key: searchExaKey.trim(),
    search_you_key: searchYouKey.trim(),
    ...overrides,
  })

  const saveGeneralAndHarness = async () => {
    if (!settings) return
    setSaving(true)
    try {
      await api.saveSettings(buildSettingsPatch())
      setTheme(themeVal as 'light' | 'dark' | 'system')
      await bootstrap()
      pushToast({ title: '偏好已保存', body: '系统设置已生效', kind: 'success' })
      setSettingsOpen(false)
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const saveSearchSettings = async () => {
    if (!settings) return
    setSaving(true)
    try {
      await api.saveSettings(buildSettingsPatch())
      await bootstrap()
      pushToast({
        title: '搜索引擎已保存',
        body: searchEnabled ? `当前引擎：${searchEngine}` : '已关闭联网搜索',
        kind: 'success',
      })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const runSearchTest = async () => {
    setSearchTesting(true)
    setSearchTestRes(null)
    try {
      const res = await api.testWebSearch({
        query: searchTestQuery.trim() || 'DeepSeek Harness 最新动态',
        engine: searchEngine,
        searxng_url: searchSearxngURL.trim(),
        tavily_key: searchTavilyKey.trim(),
        exa_key: searchExaKey.trim(),
        you_key: searchYouKey.trim(),
      })
      setSearchTestRes(res)
    } catch (err: any) {
      setSearchTestRes({ ok: false, error: err?.message || '测试请求失败', duration_ms: 0 })
    } finally {
      setSearchTesting(false)
    }
  }

  const saveSystemPrompt = async () => {
    if (!settings) return
    setSaving(true)
    try {
      await api.saveSettings(buildSettingsPatch({ system_prompt: systemDraft.trim() }))
      await bootstrap()
      pushToast({
        title: '系统提示词已保存',
        body: `预计每轮注入约 ${coreTokens + customTokens} tok`,
        kind: 'success',
      })
    } catch (err: any) {
      pushToast({ title: '保存失败', body: err?.message || '', kind: 'warning' })
    } finally {
      setSaving(false)
    }
  }

  const activePluginsCount = plugins.filter((p) => p.status === 'active').length
  const stagingPluginsCount = plugins.filter((p) => p.status === 'staging').length
  const navClass = (active: boolean) =>
    `flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[12.5px] font-medium transition ${
      active
        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
        : 'text-[var(--text-secondary)] hover:bg-black/[0.04] hover:text-[var(--text-primary)] dark:hover:bg-white/[0.05]'
    }`

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          setSettingsOpen(false)
        }
        backdropMouseDownRef.current = false
      }}
    >
      <div
        className="flex h-[640px] w-full max-w-[880px] overflow-hidden rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[0_14px_36px_rgba(0,0,0,0.35)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left System Settings Sidebar */}
        <div className="flex w-[190px] shrink-0 flex-col justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-chrome)] p-3">
          <div>
            <div className="mb-3.5 px-2 pt-1">
              <div className="text-[14.5px] font-semibold tracking-tight">Kairo 设置</div>
              <div className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">模型、提示词与工作区</div>
            </div>
            <div className="space-y-1">
              <button onClick={() => setTab('providers')} className={navClass(tab === 'providers')}>
                <Cpu className={`h-3.5 w-3.5 ${tab === 'providers' ? 'text-[var(--accent)]' : ''}`} /> 模型与服务商
              </button>
              <button onClick={() => setTab('search')} className={navClass(tab === 'search')}>
                <Globe className={`h-3.5 w-3.5 ${tab === 'search' ? 'text-[var(--accent)]' : ''}`} /> 搜索引擎
              </button>
              <button onClick={() => setTab('system')} className={navClass(tab === 'system')}>
                <MessageSquare className={`h-3.5 w-3.5 ${tab === 'system' ? 'text-[var(--accent)]' : ''}`} /> 系统提示词
              </button>
              <button onClick={() => setTab('general')} className={navClass(tab === 'general')}>
                <Sliders className={`h-3.5 w-3.5 ${tab === 'general' ? 'text-[var(--accent)]' : ''}`} /> 外观与工作区
              </button>
              <button onClick={() => setTab('harness')} className={navClass(tab === 'harness')}>
                <Sparkles className={`h-3.5 w-3.5 ${tab === 'harness' ? 'text-[var(--accent)]' : ''}`} /> AI 自我拓展
              </button>
            </div>
          </div>

          <button onClick={() => setSettingsOpen(false)} className="apple-btn-secondary w-full py-1.5 text-[11.5px]">
            完成关闭
          </button>
        </div>

        {/* Main Content */}
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3">
            <div>
              <div className="text-[14px] font-semibold tracking-tight">
                {tab === 'providers' && '模型服务商'}
                {tab === 'search' && '搜索引擎'}
                {tab === 'system' && '系统提示词'}
                {tab === 'general' && '外观与工作区'}
                {tab === 'harness' && 'AI 自我拓展'}
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                {tab === 'providers' && '配置服务商、模型能力与思考等级'}
                {tab === 'search' && '免 Key 多引擎联网搜索与意图自动触发（基于 dsh-free-search）'}
                {tab === 'system' && '查看内置提示词，编辑自定义指令并预估每轮注入开销'}
                {tab === 'general' && '外观主题与 Local-First 本地工作区'}
                {tab === 'harness' && 'AI 自我模块化拓展（DeepSeek Harness）'}
              </div>
            </div>
            <button
              onClick={() => setSettingsOpen(false)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {tab === 'providers' && (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Provider List */}
              <div className="flex w-48 shrink-0 flex-col justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5">
                <div className="space-y-1 overflow-y-auto">
                  {providers.map((p) => {
                    const isSel = selectedProvID === p.id
                    const isActive = activeProviderID === p.id
                    return (
                      <button
                        key={p.id}
                        onClick={() => pickProvider(p)}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] transition ${
                          isSel
                            ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                            : 'text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 truncate">
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${p.enabled ? 'bg-emerald-500' : 'bg-[var(--text-secondary)]/40'}`} />
                            <span className="truncate">{p.name}</span>
                          </div>
                          <div className="mt-0.5 truncate pl-3 text-[10.5px] text-[var(--text-secondary)]">
                            {p.models.length} 模型{isActive ? ' · 当前使用' : ''}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                  {draft && !providers.some((p) => p.id === draft.id) && (
                    <button
                      key={draft.id}
                      onClick={() => {
                        setSelectedProvID(draft.id)
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] transition ${
                        selectedProvID === draft.id
                          ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                          : 'text-[var(--text-primary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 truncate">
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                          <span className="truncate">{draft.name || '新第三方服务商'}</span>
                        </div>
                        <div className="mt-0.5 truncate pl-3 text-[10.5px] text-[var(--text-secondary)]">
                          {draft.models.length} 模型 · 未保存
                        </div>
                      </div>
                    </button>
                  )}
                </div>
                <button
                  onClick={addThirdPartyProvider}
                  className="apple-btn-secondary mt-2 flex w-full items-center justify-center gap-1.5 py-1.5 text-[12px]"
                >
                  <Plus className="h-3.5 w-3.5" /> 添加第三方服务商
                </button>
              </div>

              {/* Provider & Model Editor */}
              {draft && (
                <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">服务商名称</label>
                      <input
                        value={draft.name}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        className="apple-input w-full px-3 py-1.5 text-[13px]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">协议适配器</label>
                      <select
                        value={draft.adapter}
                        onChange={(e) => setDraft({ ...draft, adapter: e.target.value })}
                        className="apple-input w-full px-3 py-1.5 text-[13px]"
                      >
                        {ADAPTER_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">
                      API 地址（支持直接填写含 /v1/chat/completions 或 /v1 的地址，自动适配）
                    </label>
                    <input
                      value={draft.base_url}
                      onChange={(e) => setDraft({ ...draft, base_url: e.target.value })}
                      placeholder="https://api.deepseek.com/v1"
                      className="apple-input w-full px-3 py-1.5 font-mono text-[12px]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]">API Key</label>
                    <div className="relative flex items-center">
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={draft.api_key}
                        onChange={(e) => setDraft({ ...draft, api_key: e.target.value })}
                        placeholder="sk-..."
                        className="apple-input w-full py-1.5 pl-3 pr-9 font-mono text-[12px]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey(!showKey)}
                        className="absolute right-2.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>

                  {/* Action row: fetch models, test connection, save */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-canvas)] p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void fetchModels()}
                        disabled={fetching}
                        className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${fetching ? 'animate-spin' : ''}`} />
                        {fetching ? '拉取中...' : '获取模型'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void testConn()}
                        disabled={testing}
                        className="apple-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
                      >
                        <Zap className="h-3.5 w-3.5 text-amber-500" />
                        {testing ? '检测中...' : '测试连通'}
                      </button>
                      <label className="ml-1 flex items-center gap-1.5 text-[12px]">
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                        />
                        启用
                      </label>
                    </div>

                    <div className="flex items-center gap-2">
                      {providers.some((p) => p.id === draft.id) && draft.id !== 'custom-gateway' && draft.id !== 'deepseek' && (
                        <button
                          type="button"
                          onClick={async () => {
                            const deletingID = draft.id
                            await api.deleteProvider(deletingID)
                            const remaining = providers.filter((p) => p.id !== deletingID)
                            const fallback = remaining[0] || null
                            setSelectedProvID(fallback?.id || '')
                            setDraft(fallback ? structuredClone(fallback) : null)
                            await refreshProviders()
                          }}
                          className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void saveProviderDraft()}
                        disabled={saving}
                        className="apple-btn-primary px-3.5 py-1.5 text-[12px]"
                      >
                        {saving ? '保存中...' : '保存服务商'}
                      </button>
                    </div>
                  </div>

                  {testResult && (
                    <div
                      className={`rounded-xl px-3 py-2 text-[12px] ${
                        testResult.ok ? 'bg-emerald-500/10 text-emerald-500' : 'bg-red-500/10 text-red-400'
                      }`}
                    >
                      {testResult.msg}
                    </div>
                  )}

                  {/* Per-model capability configuration */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold">模型能力配置（{draft.models.length}）</span>
                      <div className="flex gap-1.5">
                        <input
                          value={manualModelID}
                          onChange={(e) => setManualModelID(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              addManualModel()
                            }
                          }}
                          placeholder="手动添加模型 ID"
                          className="apple-input px-2.5 py-1 text-[11.5px]"
                        />
                        <button type="button" onClick={addManualModel} className="apple-btn-secondary px-2.5 py-1 text-[11.5px]">
                          添加
                        </button>
                      </div>
                    </div>

                    {draft.models.map((m, idx) => {
                      const isCurrentDefault = activeProviderID === draft.id && activeModelID === m.id
                      return (
                        <div key={`${draft.id}:${m.id}`} className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={m.enabled}
                                onChange={(e) => updateModel(idx, { enabled: e.target.checked })}
                              />
                              <span className="font-mono text-[13px] font-semibold">{m.id}</span>
                              {isCurrentDefault && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
                                  <CheckCircle2 className="h-3 w-3" /> 当前对话模型
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              {!isCurrentDefault && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await api.saveProvider(draft)
                                    await refreshProviders()
                                    await selectActiveModel(draft.id, m.id, m.reasoning_effort)
                                    pushToast({ title: '已切换默认模型', body: `${draft.name} · ${m.id}`, kind: 'success' })
                                  }}
                                  className="apple-btn-secondary px-2.5 py-1 text-[11px]"
                                >
                                  设为当前使用
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => removeModel(idx)}
                                className="text-[var(--text-secondary)] hover:text-red-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Capability toggles & clean vertical dropdowns + Codex-style ReasoningSlider */}
                          <div className="space-y-3 pt-1.5 text-[12px]">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5">
                                <input
                                  type="checkbox"
                                  checked={m.supports_vision}
                                  onChange={(e) => updateModel(idx, { supports_vision: e.target.checked })}
                                />
                                <ImageIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
                                <span>支持识图</span>
                              </label>

                              <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5">
                                <input
                                  type="checkbox"
                                  checked={m.supports_reasoning}
                                  onChange={(e) =>
                                    updateModel(idx, {
                                      supports_reasoning: e.target.checked,
                                      reasoning_effort: e.target.checked ? (m.reasoning_effort === 'off' ? 'medium' : m.reasoning_effort) : 'off',
                                    })
                                  }
                                />
                                <Brain className="h-3.5 w-3.5 text-purple-400" />
                                <span>支持思考</span>
                              </label>
                            </div>

                            {m.supports_reasoning && (
                              <div className="space-y-2.5">
                                <ReasoningSlider
                                  compact
                                  value={m.reasoning_effort}
                                  levels={m.reasoning_levels}
                                  onChange={(lvl) => updateModel(idx, { reasoning_effort: lvl })}
                                />
                                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                                      API 参数名（支持点分路径如 <code className="text-[var(--accent)]">thinking.budget_tokens</code>）
                                    </span>
                                    <input
                                      list={`reasoning-param-presets-${idx}`}
                                      value={m.reasoning_param ?? 'reasoning_effort'}
                                      onChange={(e) => updateModel(idx, { reasoning_param: e.target.value })}
                                      placeholder="reasoning_effort"
                                      className="apple-input w-48 px-2.5 py-1 text-[11.5px] font-mono"
                                    />
                                    <datalist id={`reasoning-param-presets-${idx}`}>
                                      <option value="reasoning_effort" />
                                      <option value="thinking.budget_tokens" />
                                      <option value="enable_thinking" />
                                      <option value="reasoning.effort" />
                                    </datalist>
                                  </div>

                                  <div className="grid grid-cols-[1fr_1fr_28px] gap-1.5 text-[10.5px] text-[var(--text-secondary)]">
                                    <span>档位显示名</span>
                                    <span>API 参数值（支持字符串 / 数字 / true）</span>
                                    <span />
                                  </div>

                                  {(m.reasoning_levels && m.reasoning_levels.length > 0
                                    ? m.reasoning_levels
                                    : [
                                        { label: 'low', value: 'low' },
                                        { label: 'medium', value: 'medium' },
                                        { label: 'high', value: 'high' },
                                      ]
                                  ).map((tier, tIdx, arr) => (
                                    <div key={tIdx} className="grid grid-cols-[1fr_1fr_28px] items-center gap-1.5">
                                      <input
                                        value={tier.label}
                                        onChange={(e) => {
                                          const next = arr.map((x, j) => (j === tIdx ? { ...x, label: e.target.value } : x))
                                          updateModel(idx, { reasoning_levels: next })
                                        }}
                                        placeholder="如 low / 深度"
                                        className="apple-input px-2.5 py-1 text-[11.5px]"
                                      />
                                      <input
                                        value={tier.value}
                                        onChange={(e) => {
                                          const next = arr.map((x, j) => (j === tIdx ? { ...x, value: e.target.value } : x))
                                          updateModel(idx, { reasoning_levels: next })
                                        }}
                                        placeholder="如 low / 16000 / true"
                                        className="apple-input px-2.5 py-1 text-[11.5px] font-mono"
                                      />
                                      <button
                                        type="button"
                                        disabled={arr.length <= 1}
                                        onClick={() => {
                                          const next = arr.filter((_, j) => j !== tIdx)
                                          updateModel(idx, { reasoning_levels: next })
                                        }}
                                        title="删除档位"
                                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-red-500/10 hover:text-red-400 disabled:opacity-30"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  ))}

                                  <button
                                    type="button"
                                    onClick={() => {
                                      const base =
                                        m.reasoning_levels && m.reasoning_levels.length > 0
                                          ? m.reasoning_levels
                                          : [
                                              { label: 'low', value: 'low' },
                                              { label: 'medium', value: 'medium' },
                                              { label: 'high', value: 'high' },
                                            ]
                                      updateModel(idx, {
                                        reasoning_levels: [...base, { label: `档位${base.length + 1}`, value: '' }],
                                      })
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                                  >
                                    <Plus className="h-3 w-3" />
                                    添加档位
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <TokenLimitField
                                label="最大输出 Token"
                                value={m.max_tokens || 8192}
                                presets={MAX_TOKEN_PRESETS}
                                placeholder="如 16384、64K、128K"
                                onChange={(val) => updateModel(idx, { max_tokens: val })}
                              />

                              <TokenLimitField
                                label="上下文窗口"
                                value={m.context_window || 128000}
                                presets={CTX_WINDOW_PRESETS}
                                placeholder="如 65536、384K、1M"
                                onChange={(val) => updateModel(idx, { context_window: val })}
                              />
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'system' && (
            <div className="flex flex-1 flex-col justify-between overflow-hidden p-5">
              <div className="flex-1 space-y-3.5 overflow-y-auto pr-1">
                {/* Token 预估概览 */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                    <div className="text-[10.5px] text-[var(--text-secondary)]">内置核心提示词</div>
                    <div className="mt-1 text-[20px] font-semibold tracking-tight tabular-nums">
                      {coreTokens}
                      <span className="ml-1 text-[10.5px] font-medium text-[var(--text-secondary)]">tok</span>
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                    <div className="text-[10.5px] text-[var(--text-secondary)]">自定义补充</div>
                    <div className="mt-1 text-[20px] font-semibold tracking-tight tabular-nums">
                      {customTokens}
                      <span className="ml-1 text-[10.5px] font-medium text-[var(--text-secondary)]">tok</span>
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] p-3.5">
                    <div className="text-[10.5px] text-[var(--accent)]">预计每轮注入</div>
                    <div className="mt-1 text-[20px] font-semibold tracking-tight tabular-nums text-[var(--accent)]">
                      {coreTokens + customTokens}
                      <span className="ml-1 text-[10.5px] font-medium opacity-75">tok</span>
                    </div>
                  </div>
                </div>

                {/* 自定义系统提示词编辑 */}
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                        <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" /> 自定义系统提示词
                      </div>
                      <p className="mb-0 mt-0.5 text-[10.5px] leading-relaxed text-[var(--text-secondary)]">
                        每轮对话会追加注入在内置核心提示词之后，适合写角色设定、回答风格、输出规范或长期约束。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSystemDraft('')}
                      className="flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-[10.5px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    >
                      <RotateCcw className="h-3 w-3" /> 清空
                    </button>
                  </div>
                  <textarea
                    value={systemDraft}
                    onChange={(e) => setSystemDraft(e.target.value)}
                    placeholder={'例如：\n- 回答保持简洁，先给结论再给依据\n- 涉及报表时默认输出 Markdown 表格\n- 写作保持克制、高级、专业语气'}
                    className="apple-input h-[172px] w-full resize-none px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10px] text-[var(--text-secondary)] tabular-nums">
                    <span>{Array.from(systemDraft).length} 字符 · 预估 {customTokens} tok</span>
                    <span>注入预估不含工具定义与长期记忆</span>
                  </div>
                </div>

                {/* 内置核心提示词查看 */}
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                  <button
                    type="button"
                    onClick={() => setPromptExpanded((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                      <Lock className="h-3.5 w-3.5 text-[var(--text-secondary)]" /> 内置核心系统提示词
                      <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-secondary)]">
                        只读 · 约 {coreTokens} tok
                      </span>
                    </div>
                    <span className="flex items-center gap-1 text-[10.5px] text-[var(--text-secondary)]">
                      {promptExpanded ? '收起' : '查看'}
                      {promptExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </span>
                  </button>
                  {promptExpanded && (
                    <pre className="mb-0 mt-2.5 max-h-[190px] overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono text-[10.5px] leading-relaxed text-[var(--text-secondary)]">
                      {promptLoading ? '正在加载内置提示词...' : corePrompt || '暂无内置提示词'}
                    </pre>
                  )}
                  <div className="mt-2 text-[10px] leading-relaxed text-[var(--text-secondary)] opacity-80">
                    提示词只保留身份与工具使用原则；当前时间、目录与权限等运行上下文会在执行时按需补充，不再写死在提示词中。
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-3">
                <button
                  onClick={() => void saveSystemPrompt()}
                  disabled={saving}
                  className="apple-btn-primary px-4 py-1.5 text-[12.5px]"
                >
                  {saving ? '保存中...' : '保存系统提示词'}
                </button>
              </div>
            </div>
          )}

          {tab === 'general' && (
            <div className="flex flex-1 flex-col justify-between overflow-hidden p-5">
              <div className="flex-1 space-y-3.5 overflow-y-auto pr-1">
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                  <div className="text-[12.5px] font-semibold">外观主题</div>
                  <p className="mb-2 mt-0.5 text-[10.5px] text-[var(--text-secondary)]">选择界面明暗风格，工作台全局同步</p>
                  <div className="inline-flex rounded-xl bg-[var(--bg-subtle)] p-0.5">
                    {[
                      { v: 'dark', label: '深色专注' },
                      { v: 'light', label: '浅色简洁' },
                      { v: 'system', label: '跟随系统' },
                    ].map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => setThemeVal(opt.v)}
                        className={`rounded-lg px-3 py-1.5 text-[11.5px] transition ${
                          themeVal === opt.v
                            ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                  <div className="text-[12.5px] font-semibold">本地工作区根目录</div>
                  <p className="mb-2 mt-0.5 text-[10.5px] text-[var(--text-secondary)]">Local-First：所有资料、记忆与产出都保存在本地磁盘</p>
                  <div className="flex items-center gap-2">
                    <input
                      value={settings?.workspace_dir || ''}
                      readOnly
                      className="apple-input min-w-0 flex-1 px-3 py-1.5 text-[11.5px] text-[var(--text-secondary)]"
                    />
                    <button
                      onClick={() => {
                        const bridge = getWailsBridge()
                        if (bridge?.OpenWorkspace) {
                          void bridge.OpenWorkspace()
                        } else {
                          setSettingsOpen(false)
                          openFileManager('')
                        }
                      }}
                      className="apple-btn-secondary flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-[11.5px]"
                    >
                      <FolderOpen className="h-3.5 w-3.5" /> 打开
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                  <div>
                    <div className="text-[12.5px] font-semibold">产出文件夹目录</div>
                    <div className="mt-0.5 text-[10.5px] leading-relaxed text-[var(--text-secondary)]">
                      Agent 生成的报表与交付文件会保存到指定文件夹
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setSettingsOpen(false)
                      setWorkspaceModalOpen(true)
                    }}
                    className="apple-btn-secondary shrink-0 px-2.5 py-1.5 text-[11.5px]"
                  >
                    配置产出目录
                  </button>
                </div>
              </div>

              <div className="flex justify-end pt-3">
                <button
                  onClick={() => void saveGeneralAndHarness()}
                  disabled={saving}
                  className="apple-btn-primary px-4 py-1.5 text-[12.5px]"
                >
                  {saving ? '保存中...' : '保存设置'}
                </button>
              </div>
            </div>
          )}

          {tab === 'search' && (
            <div className="flex flex-1 flex-col justify-between overflow-hidden p-5">
              <div className="flex-1 space-y-3.5 overflow-y-auto pr-1">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                    <div>
                      <div className="text-[12.5px] font-semibold">启用联网搜索</div>
                      <div className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                        向 Agent 注册 <code className="rounded bg-[var(--bg-subtle)] px-1">web_search</code> 工具
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={searchEnabled}
                      onClick={() => setSearchEnabled((v) => !v)}
                      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                        searchEnabled ? 'bg-[var(--accent)]' : 'bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                          searchEnabled ? 'left-[22px]' : 'left-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                    <div>
                      <div className="text-[12.5px] font-semibold">对话意图自动搜索</div>
                      <div className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                        识别实时/新闻/查资料意图后自动提示调用
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={searchAutoIntent}
                      onClick={() => setSearchAutoIntent((v) => !v)}
                      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                        searchAutoIntent ? 'bg-[var(--accent)]' : 'bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                          searchAutoIntent ? 'left-[22px]' : 'left-0.5'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">默认搜索引擎</div>
                  <div className="grid grid-cols-2 gap-2">
                    {SEARCH_ENGINES.map((eng) => {
                      const active = searchEngine === eng.id
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => setSearchEngine(eng.id)}
                          className={`rounded-xl border p-2.5 text-left transition ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold">{eng.name}</span>
                            <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-secondary)]">
                              {eng.badge}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[10.5px] leading-snug text-[var(--text-secondary)]">
                            {eng.desc}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                    自定义 SearXNG 实例地址（可选）
                  </label>
                  <input
                    value={searchSearxngURL}
                    onChange={(e) => setSearchSearxngURL(e.target.value)}
                    placeholder="https://your-searxng.example.com（留空则轮询内置公共节点）"
                    className="apple-input w-full px-3 py-1.5 font-mono text-[11.5px]"
                  />

                  <button
                    type="button"
                    onClick={() => setSearchKeysExpanded((v) => !v)}
                    className="mt-2.5 flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {searchKeysExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    可选提额 API Key（Tavily / Exa / You.com，留空仍走免费模式）
                  </button>
                  {searchKeysExpanded && (
                    <div className="mt-2.5 grid grid-cols-1 gap-2">
                      <input
                        type="password"
                        value={searchTavilyKey}
                        onChange={(e) => setSearchTavilyKey(e.target.value)}
                        placeholder="Tavily API Key（tvly-...）"
                        className="apple-input w-full px-3 py-1.5 font-mono text-[11.5px]"
                      />
                      <input
                        type="password"
                        value={searchExaKey}
                        onChange={(e) => setSearchExaKey(e.target.value)}
                        placeholder="Exa API Key"
                        className="apple-input w-full px-3 py-1.5 font-mono text-[11.5px]"
                      />
                      <input
                        type="password"
                        value={searchYouKey}
                        onChange={(e) => setSearchYouKey(e.target.value)}
                        placeholder="You.com API Key"
                        className="apple-input w-full px-3 py-1.5 font-mono text-[11.5px]"
                      />
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[12px] font-semibold">连通性测试</span>
                    <span className="text-[10.5px] text-[var(--text-secondary)]">不保存也可直接测试当前选项</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={searchTestQuery}
                      onChange={(e) => setSearchTestQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void runSearchTest()
                      }}
                      placeholder="输入测试关键词..."
                      className="apple-input flex-1 px-3 py-1.5 text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => void runSearchTest()}
                      disabled={searchTesting}
                      className="apple-btn-secondary flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-[11.5px]"
                    >
                      <Search className="h-3.5 w-3.5" />
                      {searchTesting ? '搜索中...' : '测试搜索'}
                    </button>
                  </div>

                  {searchTestRes && (
                    <div className="mt-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[11px]">
                      {searchTestRes.ok ? (
                        <>
                          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--text-secondary)]">
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-500">
                              成功 · {searchTestRes.engine_used}
                            </span>
                            <span>{searchTestRes.duration_ms} ms</span>
                            {searchTestRes.intent && <span>意图：{searchTestRes.intent}</span>}
                            {searchTestRes.fallback_note && (
                              <span className="text-amber-500">{searchTestRes.fallback_note}</span>
                            )}
                          </div>
                          <div className="max-h-36 space-y-1.5 overflow-y-auto">
                            {(searchTestRes.results || []).slice(0, 5).map((item, idx) => (
                              <div key={`${item.url}-${idx}`} className="rounded-lg bg-[var(--bg-surface)] px-2 py-1.5">
                                <div className="truncate font-medium text-[var(--text-primary)]">{item.title}</div>
                                <div className="truncate font-mono text-[9.5px] text-[var(--text-secondary)]">{item.url}</div>
                              </div>
                            ))}
                            {(!searchTestRes.results || searchTestRes.results.length === 0) && (
                              <div className="text-[var(--text-secondary)]">无匹配结果</div>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="text-amber-500">
                          测试失败：{searchTestRes.error}
                          {searchTestRes.attempted && searchTestRes.attempted.length > 0
                            ? `（已尝试：${searchTestRes.attempted.join(', ')}）`
                            : ''}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end pt-3">
                <button
                  onClick={() => void saveSearchSettings()}
                  disabled={saving}
                  className="apple-btn-primary px-4 py-1.5 text-[12.5px]"
                >
                  {saving ? '保存中...' : '保存搜索引擎设置'}
                </button>
              </div>
            </div>
          )}

          {tab === 'harness' && (
            <div className="flex flex-1 flex-col justify-between overflow-hidden p-5">
              <div className="flex-1 space-y-3.5 overflow-y-auto pr-1">
                <div className="flex items-start justify-between gap-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                  <div>
                    <div className="text-[12.5px] font-semibold">允许 AI 自主拓展模块与技能</div>
                    <div className="mt-1 text-[10.5px] leading-relaxed text-[var(--text-secondary)]">
                      开启后，AI 助手在对话中可直接调用{' '}
                      <code className="rounded bg-[var(--bg-subtle)] px-1">propose_harness_plugin</code> 与{' '}
                      <code className="rounded bg-[var(--bg-subtle)] px-1">create_or_update_skill</code>{' '}
                      为自己生成新的侧边栏入口、数据表和自动化技能，并在你审批后热加载生效。
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoPropose}
                    onClick={() => setAutoPropose((v) => !v)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                      autoPropose ? 'bg-[var(--accent)]' : 'bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                        autoPropose ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                    <div className="text-[10.5px] text-[var(--text-secondary)]">已激活扩展模块</div>
                    <div className="mt-1 text-[22px] font-semibold tracking-tight tabular-nums">{activePluginsCount}</div>
                  </div>
                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                    <div className="text-[10.5px] text-[var(--text-secondary)]">待审批草案</div>
                    <div className="mt-1 text-[22px] font-semibold tracking-tight tabular-nums text-amber-500">
                      {stagingPluginsCount}
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => {
                    setSettingsOpen(false)
                    setActiveNav('harness-studio')
                  }}
                  className="apple-btn-secondary px-3 py-1.5 text-[11.5px]"
                >
                  前往模块扩展中心审批或管理 →
                </button>
              </div>

              <div className="flex justify-end pt-3">
                <button
                  onClick={() => void saveGeneralAndHarness()}
                  disabled={saving}
                  className="apple-btn-primary px-4 py-1.5 text-[12.5px]"
                >
                  {saving ? '保存中...' : '保存设置'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
