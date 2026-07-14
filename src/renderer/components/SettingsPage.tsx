import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppConfig, ProviderConfig } from '@shared/types'
import { makeBlankProvider } from '@shared/types'
import { formatAppVersion } from '@shared/app-version'
import { useAppStore } from '../stores/appStore'

const AGENT_ROLES = [
  'orchestrator',
  'architect',
  'outline',
  'lore',
  'character',
  'genealogy',
  'writer',
  'editor',
  'continuity'
] as const

/**
 * 模型字段：下拉（探测/获取填充）+ 手输兜底。
 */
function ModelSelect(props: {
  provider: ProviderConfig | undefined
  updateProvider: (patch: Partial<ProviderConfig>) => void
  /** 外部探测写入的模型列表 */
  externalModels?: string[]
  onModelsChange?: (models: string[]) => void
}) {
  const { provider, updateProvider, externalModels, onModelsChange } = props
  const [models, setModels] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [hint, setHint] = useState<string | null>(null)

  useEffect(() => {
    if (externalModels && externalModels.length) {
      setModels(externalModels)
    }
  }, [externalModels])

  const onFetch = useCallback(async () => {
    setLoading(true)
    setHint(null)
    try {
      const res = await window.api.config.listModels()
      if (res.ok && res.models.length) {
        setModels(res.models)
        onModelsChange?.(res.models)
        setHint(res.message)
      } else {
        setHint(`获取失败：${res.message}（仍可手输模型名）`)
      }
    } catch (e) {
      setHint(`获取失败：${e instanceof Error ? e.message : String(e)}（仍可手输模型名）`)
    } finally {
      setLoading(false)
    }
  }, [onModelsChange])

  return (
    <label className="block text-[11px] text-ink-400">
      默认模型
      <div className="mt-1 flex items-center gap-2">
        {models.length > 0 ? (
          <select
            className="field flex-1 font-mono"
            value={provider?.defaultModel ?? ''}
            onChange={(e) => updateProvider({ defaultModel: e.target.value })}
          >
            {!models.includes(provider?.defaultModel ?? '') && provider?.defaultModel ? (
              <option value={provider.defaultModel}>{provider.defaultModel}（不在列表）</option>
            ) : null}
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="field flex-1 font-mono"
            placeholder="自动探测后填充，也可手输"
            value={provider?.defaultModel ?? ''}
            onChange={(e) => updateProvider({ defaultModel: e.target.value })}
          />
        )}
        <button
          type="button"
          disabled={loading}
          className="btn-soft shrink-0 px-3 py-1.5 text-[11px]"
          onClick={() => void onFetch()}
        >
          {loading ? '…' : '获取'}
        </button>
      </div>
      {hint && <span className="mt-1 block text-[10px] text-ink-500">{hint}</span>}
    </label>
  )
}

/** 默认层：Provider + 连通 + 字数 + 门禁四件套 */
function BasicsSection(props: {
  draft: AppConfig
  setDraft: (d: AppConfig) => void
  provider: ProviderConfig | undefined
  updateProvider: (patch: Partial<ProviderConfig>) => void
  onSelectProvider: (id: string) => void
  onAddProvider: () => void
  onRemoveProvider: () => void
  onProbeEndpoint: () => void
  onCredentialBlur: () => void
  probing: boolean
  probeMsg: string | null
  probedModels: string[]
  setProbedModels: (m: string[]) => void
}) {
  const {
    draft,
    setDraft,
    provider,
    updateProvider,
    onSelectProvider,
    onAddProvider,
    onRemoveProvider,
    onProbeEndpoint,
    onCredentialBlur,
    probing,
    probeMsg,
    probedModels,
    setProbedModels
  } = props
  const canRemove = draft.providers.length > 1

  return (
    <section className="space-y-3.5 rounded-lg border border-paper-line bg-paper p-4 shadow-panel">
      <h2 className="text-[13px] font-medium text-ink-100">基础</h2>
      <p className="text-[11px] text-ink-400">
        只贴 Base URL + Key → 失焦自动探测端点、选模型、测连通（OpenAI 兼容）
      </p>

      <label className="block text-[11px] text-ink-400">
        当前供应商
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <select
            className="field min-w-0 flex-1"
            value={draft.activeProviderId}
            onChange={(e) => onSelectProvider(e.target.value)}
          >
            {draft.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name || p.id}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-soft shrink-0 px-2.5 py-1.5 text-[11px]"
            title="添加空白供应商"
            onClick={() => onAddProvider()}
          >
            + 自定义
          </button>
          <button
            type="button"
            disabled={!canRemove}
            className="btn-ghost shrink-0 px-2.5 py-1.5 text-[11px] disabled:opacity-40"
            title="删除当前供应商"
            onClick={() => onRemoveProvider()}
          >
            删除
          </button>
        </div>
      </label>

      <label className="block text-[11px] text-ink-400">
        名称
        <input
          className="field mt-1"
          value={provider?.name ?? ''}
          onChange={(e) => updateProvider({ name: e.target.value })}
        />
      </label>

      <label className="block text-[11px] text-ink-400">
        Base URL（粘贴即可，不必手写 /v1）
        <input
          className="field mt-1 font-mono"
          placeholder="https://api.xxx.com 或 …/v1 或完整 chat 路径"
          value={provider?.baseUrl ?? ''}
          onChange={(e) => updateProvider({ baseUrl: e.target.value })}
          onBlur={() => onCredentialBlur()}
        />
      </label>
      <label className="block text-[11px] text-ink-400">
        API Key（*** 表示已保存；重新输入可覆盖）
        <input
          type="password"
          className="field mt-1 font-mono"
          placeholder="sk-..."
          value={provider?.apiKey === '***' ? '' : (provider?.apiKey ?? '')}
          onChange={(e) => updateProvider({ apiKey: e.target.value })}
          onFocus={() => {
            if (provider?.apiKey === '***') updateProvider({ apiKey: '' })
          }}
          onBlur={() => onCredentialBlur()}
        />
      </label>

      <div className="rounded-md border border-accent/25 bg-accent/5 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-primary px-3 py-1.5 text-[12px]"
            disabled={probing || !provider?.baseUrl?.trim()}
            onClick={() => void onProbeEndpoint()}
          >
            {probing ? '探测中…' : '自动探测 · 选模型 · 测连通'}
          </button>
          <span className="text-[10px] text-ink-400">
            自动试 /v1、/api/v1；也可点此手动重探
          </span>
        </div>
        {probeMsg && (
          <p
            className={`mt-2 whitespace-pre-wrap text-[11px] leading-relaxed ${
              /失败|未能|错误|请先/i.test(probeMsg) ? 'text-amber-100/90' : 'text-emerald-100/90'
            }`}
          >
            {probeMsg}
          </p>
        )}
      </div>

      <ModelSelect
        provider={provider}
        updateProvider={updateProvider}
        externalModels={probedModels}
        onModelsChange={setProbedModels}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-[11px] text-ink-400">
          超时 (ms)
          <input
            type="number"
            className="field mt-1"
            value={provider?.timeoutMs ?? 120000}
            onChange={(e) => updateProvider({ timeoutMs: Number(e.target.value) })}
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          重试次数
          <input
            type="number"
            className="field mt-1"
            value={provider?.maxRetries ?? 2}
            onChange={(e) => updateProvider({ maxRetries: Number(e.target.value) || 0 })}
          />
        </label>
      </div>

      <label className="block text-[11px] text-ink-400">
        写盘模式
        <select
          className="field mt-1"
          value={draft.writeMode}
          onChange={(e) =>
            setDraft({
              ...draft,
              writeMode: e.target.value === 'confirm' ? 'confirm' : 'auto'
            })
          }
        >
          <option value="auto">auto — 直接写入</option>
          <option value="confirm">confirm — 写操作必须带 reason</option>
        </select>
      </label>

      {/* 门禁四件套摘要 */}
      <div className="rounded-md border border-paper-line/80 bg-ink-950/40 px-3 py-2.5">
        <div className="mb-2 text-[11px] font-medium text-ink-300">写盘 / 门禁</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-[12px] text-ink-300">
            <input
              type="checkbox"
              checked={Boolean(draft.strictChapterCommit)}
              onChange={(e) => setDraft({ ...draft, strictChapterCommit: e.target.checked })}
            />
            强制 commit_chapter
          </label>
          <label className="flex items-center gap-2 text-[12px] text-ink-300">
            <input
              type="checkbox"
              checked={draft.forbidForceCommit !== false}
              onChange={(e) => setDraft({ ...draft, forbidForceCommit: e.target.checked })}
            />
            禁止 force
          </label>
          <label className="flex items-center gap-2 text-[12px] text-ink-300">
            <input
              type="checkbox"
              checked={draft.autoScoreOnCommit !== false}
              onChange={(e) => setDraft({ ...draft, autoScoreOnCommit: e.target.checked })}
            />
            commit 后自动评分
          </label>
          <label className="flex items-center gap-2 text-[12px] text-ink-300">
            <input
              type="checkbox"
              checked={draft.requireScoreOnAdvance !== false}
              onChange={(e) => setDraft({ ...draft, requireScoreOnAdvance: e.target.checked })}
            />
            推进前必须评分
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-[11px] text-ink-400">
          章最少字数
          <input
            type="number"
            className="field mt-1"
            min={80}
            value={draft.chapterWordsMin ?? 1500}
            onChange={(e) =>
              setDraft({
                ...draft,
                chapterWordsMin: Math.max(80, Number(e.target.value) || 1500)
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          章最多字数（0=不限）
          <input
            type="number"
            className="field mt-1"
            min={0}
            value={draft.chapterWordsMax ?? 0}
            onChange={(e) =>
              setDraft({
                ...draft,
                chapterWordsMax: Math.max(0, Number(e.target.value) || 0)
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          文笔推进阈值（0=关）
          <input
            type="number"
            className="field mt-1"
            min={0}
            max={100}
            value={draft.minScoreToAdvance ?? 60}
            onChange={(e) =>
              setDraft({
                ...draft,
                minScoreToAdvance: Math.max(0, Number(e.target.value) || 0)
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          低分策略
          <select
            className="field mt-1"
            value={draft.scoreFailPolicy ?? 'warn'}
            onChange={(e) => {
              const v = e.target.value
              setDraft({
                ...draft,
                scoreFailPolicy: v === 'editor_once' || v === 'pause' ? v : 'warn'
              })
            }}
          >
            <option value="warn">warn — 提示仍推进</option>
            <option value="editor_once">editor_once — 强制改一版</option>
            <option value="pause">pause — 低分暂停</option>
          </select>
        </label>
      </div>
    </section>
  )
}

function AdvancedSection(props: {
  draft: AppConfig
  setDraft: (d: AppConfig) => void
}) {
  const { draft, setDraft } = props
  return (
    <section className="space-y-3.5 rounded-lg border border-paper-line bg-paper p-4 shadow-panel">
      <h2 className="text-[13px] font-medium text-ink-100">高级</h2>
      <p className="text-[11px] text-ink-400">蜂群 · 预算 · 联网 · 实验能力</p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-[11px] text-ink-400">
          最大工具步数
          <input
            type="number"
            className="field mt-1"
            value={draft.maxToolSteps}
            onChange={(e) => setDraft({ ...draft, maxToolSteps: Number(e.target.value) || 40 })}
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          整轮超时 (ms，0=自动)
          <input
            type="number"
            className="field mt-1"
            value={draft.runTimeoutMs ?? 0}
            onChange={(e) => setDraft({ ...draft, runTimeoutMs: Number(e.target.value) || 0 })}
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          单章最大修复次数
          <input
            type="number"
            className="field mt-1"
            value={draft.maxRepairPerChapter ?? 3}
            onChange={(e) =>
              setDraft({
                ...draft,
                maxRepairPerChapter: Number(e.target.value) || 3
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          writer 步数上限
          <input
            type="number"
            className="field mt-1"
            value={draft.writerMaxSteps ?? 32}
            onChange={(e) =>
              setDraft({
                ...draft,
                writerMaxSteps: Number(e.target.value) || 32
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          子代理步数上限
          <input
            type="number"
            className="field mt-1"
            value={draft.subAgentMaxSteps ?? 16}
            onChange={(e) =>
              setDraft({
                ...draft,
                subAgentMaxSteps: Number(e.target.value) || 16
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          写章候选数（1=关）
          <input
            type="number"
            className="field mt-1"
            min={1}
            max={5}
            value={draft.chapterCandidateCount ?? 1}
            onChange={(e) =>
              setDraft({
                ...draft,
                chapterCandidateCount: Math.min(5, Math.max(1, Number(e.target.value) || 1))
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          蜂群并发
          <input
            type="number"
            className="field mt-1"
            value={draft.maxSwarmConcurrency ?? 6}
            onChange={(e) =>
              setDraft({
                ...draft,
                maxSwarmConcurrency: Number(e.target.value) || 3
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          单轮子代理上限
          <input
            type="number"
            className="field mt-1"
            value={draft.maxSubAgentsPerRun ?? 200}
            onChange={(e) =>
              setDraft({
                ...draft,
                maxSubAgentsPerRun: Number(e.target.value) || 200
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          会话历史轮数（0=不截断）
          <input
            type="number"
            className="field mt-1"
            min={0}
            value={draft.chatHistoryMaxTurns ?? 12}
            onChange={(e) =>
              setDraft({
                ...draft,
                chatHistoryMaxTurns: Math.max(0, Number(e.target.value) || 0)
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          本轮完整 tool 条数
          <input
            type="number"
            className="field mt-1"
            min={2}
            value={draft.inTurnToolKeepRecent ?? 6}
            onChange={(e) =>
              setDraft({
                ...draft,
                inTurnToolKeepRecent: Math.max(2, Number(e.target.value) || 6)
              })
            }
          />
        </label>
        <label className="flex items-center gap-2 text-[11px] text-ink-300 sm:col-span-2">
          <input
            type="checkbox"
            checked={draft.chapterWriteIsolateChat !== false}
            onChange={(e) =>
              setDraft({ ...draft, chapterWriteIsolateChat: e.target.checked })
            }
          />
          写章时缩短会话历史并强制子代理隔离（推荐；对齐「每章独立上下文」）
        </label>
        <label className="block text-[11px] text-ink-400">
          预算告警 USD（0=关）
          <input
            type="number"
            className="field mt-1"
            min={0}
            step={0.1}
            value={draft.budgetUsdWarn ?? 0}
            onChange={(e) =>
              setDraft({
                ...draft,
                budgetUsdWarn: Math.max(0, Number(e.target.value) || 0)
              })
            }
          />
        </label>
        <label className="block text-[11px] text-ink-400">
          预算硬停 USD（0=关）
          <input
            type="number"
            className="field mt-1"
            min={0}
            step={0.1}
            value={draft.budgetUsdHardStop ?? 0}
            onChange={(e) =>
              setDraft({
                ...draft,
                budgetUsdHardStop: Math.max(0, Number(e.target.value) || 0)
              })
            }
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          <input
            type="checkbox"
            checked={draft.strictTimelineGate !== false}
            onChange={(e) => setDraft({ ...draft, strictTimelineGate: e.target.checked })}
          />
          时间线硬门
        </label>
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          <input
            type="checkbox"
            checked={draft.chapterPhaseGates !== false}
            onChange={(e) => setDraft({ ...draft, chapterPhaseGates: e.target.checked })}
          />
          写章阶段硬门
        </label>
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          <input
            type="checkbox"
            checked={draft.webSearchEnabled !== false}
            onChange={(e) => setDraft({ ...draft, webSearchEnabled: e.target.checked })}
          />
          允许联网
        </label>
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          <input
            type="checkbox"
            checked={draft.skillAutoInvokeOnWrite !== false}
            onChange={(e) => setDraft({ ...draft, skillAutoInvokeOnWrite: e.target.checked })}
          />
          写章自动加载技能
        </label>
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          <input
            type="checkbox"
            checked={draft.skillAutoEvolve !== false}
            onChange={(e) => setDraft({ ...draft, skillAutoEvolve: e.target.checked })}
          />
          差评自动进化技能
        </label>
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          <input
            type="checkbox"
            checked={draft.worldTickBeforeWrite === true}
            onChange={(e) => setDraft({ ...draft, worldTickBeforeWrite: e.target.checked })}
          />
          写章前世界 tick
        </label>
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          <input
            type="checkbox"
            checked={draft.embeddingEnabled === true}
            onChange={(e) => setDraft({ ...draft, embeddingEnabled: e.target.checked })}
          />
          Embedding 检索（实验）
        </label>
      </div>

      <label className="block text-[11px] text-ink-400">
        小说根目录 novelsRoot（空=userData/novels）
        <input
          className="field mt-1 font-mono"
          placeholder="留空使用默认"
          value={draft.novelsRoot ?? ''}
          onChange={(e) => setDraft({ ...draft, novelsRoot: e.target.value || undefined })}
        />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-[11px] text-ink-400">
          搜索 Provider
          <select
            className="field mt-1"
            value={draft.webSearchProvider ?? 'auto'}
            onChange={(e) => {
              const v = e.target.value
              const allowed = ['auto', 'bing', 'baidu', 'duckduckgo', 'tavily'] as const
              type P = (typeof allowed)[number]
              setDraft({
                ...draft,
                webSearchProvider: (allowed.includes(v as P) ? v : 'auto') as P
              })
            }}
          >
            <option value="auto">自动（Bing→百度→DDG，国内推荐）</option>
            <option value="bing">Bing</option>
            <option value="baidu">百度</option>
            <option value="duckduckgo">DuckDuckGo</option>
            <option value="tavily">Tavily（需 API Key）</option>
          </select>
        </label>
        <label className="block text-[11px] text-ink-400">
          搜索 API Key
          <input
            type="password"
            className="field mt-1 font-mono"
            placeholder="tvly-..."
            value={draft.webSearchApiKey === '***' ? '' : (draft.webSearchApiKey ?? '')}
            onChange={(e) => setDraft({ ...draft, webSearchApiKey: e.target.value })}
            onFocus={() => {
              if (draft.webSearchApiKey === '***') {
                setDraft({ ...draft, webSearchApiKey: '' })
              }
            }}
          />
        </label>
      </div>
    </section>
  )
}

function AgentsSection(props: {
  draft: AppConfig
  setDraft: (d: AppConfig) => void
}) {
  const { draft, setDraft } = props
  return (
    <section className="space-y-3 rounded-lg border border-paper-line bg-paper p-4 shadow-panel">
      <h2 className="text-[13px] font-medium text-ink-100">角色模型覆盖</h2>
      <p className="text-[11px] text-ink-400">
        留空则用 Provider 默认。也可在项目{' '}
        <code className="text-accent-soft">agent/prompts/{'{role}'}.md</code> 覆盖提示词。
      </p>
      <div className="space-y-1.5">
        {AGENT_ROLES.map((role) => {
          const ov = draft.agents[role] ?? { providerId: draft.activeProviderId }
          return (
            <div key={role} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[88px_1fr_72px]">
              <span className="font-mono text-[11px] text-ink-400">{role}</span>
              <input
                className="field py-1.5 font-mono text-[12px]"
                placeholder="model"
                value={ov.model ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agents: {
                      ...draft.agents,
                      [role]: { ...ov, model: e.target.value || undefined }
                    }
                  })
                }
              />
              <input
                type="number"
                step="0.05"
                min={0}
                max={2}
                className="field py-1.5 text-[12px]"
                title="temperature"
                value={ov.temperature ?? 0.5}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agents: {
                      ...draft.agents,
                      [role]: {
                        ...ov,
                        temperature: Number(e.target.value)
                      }
                    }
                  })
                }
              />
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function SettingsPage() {
  const config = useAppStore((s) => s.config)
  const loadConfig = useAppStore((s) => s.loadConfig)
  const saveConfig = useAppStore((s) => s.saveConfig)
  const setPage = useAppStore((s) => s.setPage)
  const [draft, setDraft] = useState<AppConfig | null>(null)
  const [testMsg, setTestMsg] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showAgents, setShowAgents] = useState(false)
  const [probing, setProbing] = useState(false)
  const [probeMsg, setProbeMsg] = useState<string | null>(null)
  const [probedModels, setProbedModels] = useState<string[]>([])
  const probeGen = useRef(0)
  /** 探测中禁止 config→draft 回写，避免冲掉刚写入的端点/模型 */
  const probingRef = useRef(false)
  const draftRef = useRef<AppConfig | null>(null)
  /** 同一 URL+Key 组合只自动探测一次，避免 blur 连发 */
  const autoProbedSig = useRef('')

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  useEffect(() => {
    if (config && !probingRef.current) {
      const next = structuredClone(config)
      draftRef.current = next
      setDraft(next)
    }
  }, [config])

  /** 同步写 draftRef，避免 blur 时读到上一帧 */
  const commitDraft = (next: AppConfig) => {
    draftRef.current = next
    setDraft(next)
  }

  if (!draft) {
    return <div className="p-8 text-[13px] text-ink-300">加载配置…</div>
  }

  const provider =
    draft.providers.find((p) => p.id === draft.activeProviderId) ?? draft.providers[0]

  const updateProvider = (patch: Partial<ProviderConfig>) => {
    if (!provider) return
    commitDraft({
      ...draft,
      providers: draft.providers.map((p) => (p.id === provider.id ? { ...p, ...patch } : p))
    })
  }

  const onSelectProvider = (id: string) => {
    if (!draft.providers.some((p) => p.id === id)) return
    setProbedModels([])
    setProbeMsg(null)
    autoProbedSig.current = ''
    commitDraft({
      ...draft,
      activeProviderId: id,
      // 角色覆盖未单独指定 provider 时，跟随全局 active
      agents: Object.fromEntries(
        Object.entries(draft.agents).map(([role, ov]) => [
          role,
          {
            ...ov,
            providerId:
              !ov.providerId || ov.providerId === draft.activeProviderId ? id : ov.providerId
          }
        ])
      )
    })
  }

  const onAddProvider = () => {
    const next = makeBlankProvider()
    setProbedModels([])
    setProbeMsg(null)
    autoProbedSig.current = ''
    commitDraft({
      ...draft,
      providers: [...draft.providers, next],
      activeProviderId: next.id
    })
  }

  const onRemoveProvider = () => {
    if (draft.providers.length <= 1 || !provider) return
    const rest = draft.providers.filter((p) => p.id !== provider.id)
    const nextActive =
      draft.activeProviderId === provider.id ? rest[0]!.id : draft.activeProviderId
    setProbedModels([])
    setProbeMsg(null)
    autoProbedSig.current = ''
    commitDraft({
      ...draft,
      providers: rest,
      activeProviderId: nextActive,
      agents: Object.fromEntries(
        Object.entries(draft.agents).map(([role, ov]) => [
          role,
          {
            ...ov,
            providerId: ov.providerId === provider.id ? nextActive : ov.providerId
          }
        ])
      )
    })
  }

  const onProbeEndpoint = async (opts?: { auto?: boolean }) => {
    const cur = draftRef.current
    if (!cur) return
    const p =
      cur.providers.find((x) => x.id === cur.activeProviderId) ?? cur.providers[0]
    if (!p?.baseUrl?.trim()) {
      if (!opts?.auto) setProbeMsg('请先粘贴 Base URL')
      return
    }
    const keyDraft = p.apiKey && p.apiKey !== '***' ? p.apiKey : undefined
    // auto：必须已有明文 key 或已保存 ***，且同一组合不重复
    if (opts?.auto) {
      const sig = `${p.id}|${p.baseUrl.trim()}|${keyDraft || (p.apiKey === '***' ? '***' : '')}`
      if (!keyDraft && p.apiKey !== '***') return
      if (autoProbedSig.current === sig) return
      autoProbedSig.current = sig
    }

    const gen = ++probeGen.current
    probingRef.current = true
    setProbing(true)
    setProbeMsg(opts?.auto ? '检测到 URL/Key，自动探测中…' : '正在探测端点…')
    try {
      // 新 key 先落盘，便于后续 listModels / test 用存盘 key
      if (keyDraft) {
        await saveConfig(cur)
        if (gen !== probeGen.current) return
      }
      const res = await window.api.config.probeEndpoint({
        baseUrl: p.baseUrl,
        apiKey: keyDraft,
        previousModel: p.defaultModel || undefined,
        testChat: true
      })
      if (gen !== probeGen.current) return
      if (!res.ok || !res.baseUrl) {
        // 失败允许改 URL/Key 后再次自动探测
        if (opts?.auto) autoProbedSig.current = ''
        setProbeMsg(res.message || '探测失败')
        return
      }
      const models = res.models ?? []
      setProbedModels(models)
      const nextModel = res.preferredModel || p.defaultModel || ''
      const hostHint = (() => {
        try {
          return new URL(res.baseUrl!).host
        } catch {
          return 'API'
        }
      })()
      const namePatch = !p.name || /^自定义/.test(p.name) || p.name === 'OpenAI 兼容' ? hostHint : p.name

      const nextDraft: AppConfig = {
        ...cur,
        providers: cur.providers.map((x) =>
          x.id === p.id
            ? {
                ...x,
                baseUrl: res.baseUrl!,
                defaultModel: nextModel,
                name: namePatch,
                // 明文 key 保留到落盘；*** 表示沿用已存
                apiKey: keyDraft ?? x.apiKey
              }
            : x
        )
      }
      draftRef.current = nextDraft
      setDraft(nextDraft)
      // 探测成功即落盘，避免「界面已通、磁盘仍是旧 URL/空模型」
      await saveConfig(nextDraft)
      if (gen !== probeGen.current) return
      setProbeMsg(
        res.chatOk === false
          ? `${res.message}\n（已写入端点/模型；chat 未通：${res.chatMessage || '未知'}）`
          : `${res.message} · 已自动保存`
      )
      setTestMsg(
        res.chatOk === false
          ? `探测成功但 chat 未通 · ${res.chatMessage || ''}`
          : '连通正常（自动探测）'
      )
    } catch (e) {
      if (gen !== probeGen.current) return
      if (opts?.auto) autoProbedSig.current = ''
      setProbeMsg(e instanceof Error ? e.message : String(e))
    } finally {
      if (gen === probeGen.current) {
        probingRef.current = false
        setProbing(false)
      }
    }
  }

  /** URL 或 Key 失焦时：两者齐备则自动探测一次 */
  const onCredentialBlur = () => {
    if (probingRef.current) return
    void onProbeEndpoint({ auto: true })
  }

  const onSave = async () => {
    await saveConfig(draft)
    setTestMsg('已保存')
  }

  const onTest = async () => {
    setTesting(true)
    setTestMsg(null)
    try {
      await saveConfig(draft)
      const res = await window.api.config.test()
      setTestMsg(res.ok ? `连通正常 · ${res.message}` : `失败 · ${res.message}`)
    } catch (e) {
      setTestMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="h-full overflow-auto bg-ink-950">
      <div className="mx-auto max-w-2xl space-y-5 p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[15px] font-semibold text-ink-50">设置</h1>
            <p className="mt-0.5 text-[12px] text-ink-400">
              默认一屏 · 高级折叠 · 版本 {formatAppVersion()}
            </p>
          </div>
          <button type="button" className="btn-ghost" onClick={() => setPage('workspace')}>
            返回工作台
          </button>
        </div>

        {draft.secretsPlaintextWarned && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/[0.08] px-3 py-2 text-[12px] text-amber-100/95">
            系统凭据加密不可用，API Key 将以明文保存在 userData。
          </div>
        )}

        <BasicsSection
          draft={draft}
          setDraft={commitDraft}
          provider={provider}
          updateProvider={updateProvider}
          onSelectProvider={onSelectProvider}
          onAddProvider={onAddProvider}
          onRemoveProvider={onRemoveProvider}
          onProbeEndpoint={() => void onProbeEndpoint()}
          onCredentialBlur={onCredentialBlur}
          probing={probing}
          probeMsg={probeMsg}
          probedModels={probedModels}
          setProbedModels={setProbedModels}
        />

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary px-4" onClick={() => void onSave()}>
            保存
          </button>
          <button
            type="button"
            disabled={testing}
            className="btn-soft"
            onClick={() => void onTest()}
          >
            {testing ? '测试中…' : '连通测试'}
          </button>
          {testMsg && <span className="text-[12px] text-ink-300">{testMsg}</span>}
        </div>
        <p className="text-[11px] text-ink-500">
          只贴 Base URL + Key 即可；失焦后自动探测 /v1、/api/v1 并选模型。模型需支持 tools + stream。
        </p>

        <button
          type="button"
          className="flex w-full items-center justify-between rounded-lg border border-paper-line bg-paper px-4 py-2.5 text-left text-[13px] text-ink-100 hover:bg-white/[0.03]"
          onClick={() => setShowAdvanced((v) => !v)}
        >
          <span>高级选项</span>
          <span className="text-ink-400">{showAdvanced ? '▾' : '▸'}</span>
        </button>
        {showAdvanced && <AdvancedSection draft={draft} setDraft={commitDraft} />}

        <button
          type="button"
          className="flex w-full items-center justify-between rounded-lg border border-paper-line bg-paper px-4 py-2.5 text-left text-[13px] text-ink-100 hover:bg-white/[0.03]"
          onClick={() => setShowAgents((v) => !v)}
        >
          <span>角色模型覆盖</span>
          <span className="text-ink-400">{showAgents ? '▾' : '▸'}</span>
        </button>
        {showAgents && <AgentsSection draft={draft} setDraft={commitDraft} />}

        {showAdvanced && (
          <div className="flex flex-wrap items-center gap-2 pb-6">
            <button type="button" className="btn-primary px-4" onClick={() => void onSave()}>
              保存高级设置
            </button>
          </div>
        )}
      </div>
    </div>
  )
}