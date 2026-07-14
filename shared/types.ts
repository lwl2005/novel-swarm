/** Shared types for main + renderer */

export type ProviderConfig = {
  id: string
  name: string
  baseUrl: string
  /** empty string when not set; never returned as plaintext from safe path after load */
  apiKey: string
  defaultModel: string
  timeoutMs: number
  maxRetries: number
}

/** 新建 Provider 时的公共默认值 */
export const PROVIDER_DEFAULTS = {
  apiKey: '',
  timeoutMs: 120_000,
  maxRetries: 2
} as const

/** 空白供应商模板：只贴 URL + Key，由自动探测填端点/模型 */
export function makeBlankProvider(overrides?: Partial<ProviderConfig>): ProviderConfig {
  const stamp = Date.now().toString(36)
  return {
    id: overrides?.id ?? `custom-${stamp}`,
    name: overrides?.name ?? '自定义',
    baseUrl: overrides?.baseUrl ?? '',
    defaultModel: overrides?.defaultModel ?? '',
    apiKey: overrides?.apiKey ?? '',
    timeoutMs: overrides?.timeoutMs ?? PROVIDER_DEFAULTS.timeoutMs,
    maxRetries: overrides?.maxRetries ?? PROVIDER_DEFAULTS.maxRetries
  }
}

export type AgentModelOverride = {
  providerId: string
  model?: string
  temperature?: number
}

export type AgentRole =
  | 'orchestrator'
  | 'architect'
  | 'outline'
  | 'lore'
  | 'character'
  | 'genealogy'
  | 'writer'
  | 'editor'
  | 'continuity'

export const SPECIALIST_ROLES: AgentRole[] = [
  'architect',
  'outline',
  'lore',
  'character',
  'genealogy',
  'writer',
  'editor',
  'continuity'
]

export type AppConfig = {
  providers: ProviderConfig[]
  activeProviderId: string
  agents: Record<string, AgentModelOverride>
  /** auto | confirm — confirm 时危险写操作需用户在聊天中明确授权（当前实现：非 auto 时 write 工具要求 reason 字段并记录） */
  writeMode: 'auto' | 'confirm'
  maxToolSteps: number
  /** 单轮任务墙钟超时 ms，0 表示按 provider.timeout * steps 推算 */
  runTimeoutMs: number
  recentProjects: string[]
  /** 自定义小说存放根目录；空则用 userData/novels */
  novelsRoot?: string
  /** 子代理并行上限 */
  maxSwarmConcurrency?: number
  /** 单轮最多 spawn 子代理数 */
  maxSubAgentsPerRun?: number
  /** safeStorage 不可用时是否已提示（内部） */
  secretsPlaintextWarned?: boolean
  /** true 时禁用 write_chapter，强制 commit_chapter */
  strictChapterCommit?: boolean
  /**
   * 写章计划启用阶段硬门：outline → lore∥character∥genealogy → writer → editor → continuity。
   * 默认 true。非写章任务或未登记计划时不生效。
   */
  chapterPhaseGates?: boolean
  /**
   * 禁止 commit_chapter(force=true)。全自动/严格模式默认 true。
   */
  forbidForceCommit?: boolean
  /**
   * 缺 time_advance 升为 error（挡落地）。默认 true。
   */
  strictTimelineGate?: boolean
  /**
   * 单章门禁失败最多自动修复次数（BookRunner）。默认 3。
   */
  maxRepairPerChapter?: number
  /**
   * 子代理默认工具步数上限（非 writer）。默认 16。
   */
  subAgentMaxSteps?: number
  /**
   * writer 角色工具步数上限。默认 32。
   */
  writerMaxSteps?: number
  /** 是否允许 Agent 联网搜索/抓取 */
  webSearchEnabled?: boolean
  /**
   * 搜索源：
   * - auto：Bing→百度→DDG 自动降级（国内默认推荐）
   * - bing / baidu / duckduckgo：指定首选，失败仍降级
   * - tavily：需 API Key，失败再降级 HTML 源
   */
  webSearchProvider?: 'auto' | 'bing' | 'baidu' | 'duckduckgo' | 'tavily'
  /** Tavily 等搜索 API Key（secrets 存储时可明文进 secrets.bin） */
  webSearchApiKey?: string
  /**
   * 用户明确不满（rate down / evolve 请求）时自动调用 LLM 进化 skill。
   * 默认 true。
   */
  skillAutoEvolve?: boolean
  /**
   * 指标驱动（gateFailRate 过高等）自动进化。默认 false，防乱改。
   */
  skillAutoEvolveOnMetrics?: boolean
  /**
   * 写章意图时自动 match + invoke 技能并注入本轮上下文。默认 true。
   */
  skillAutoInvokeOnWrite?: boolean
  /**
   * commit 成功后自动跑网文感评分并回写 skill avgScoreDelta。默认 true。
   */
  autoScoreOnCommit?: boolean
  /**
   * 网文感总分低于此值触发 scoreFailPolicy（不替代协议门禁）。默认 60；0=关闭阈值。
   */
  minScoreToAdvance?: number
  /**
   * 推进前必须有与正文 bodySha 一致的 state/scores（BookRunner）。默认 true。
   * false 时无评分可 silent 推进（不推荐）。
   */
  requireScoreOnAdvance?: boolean
  /**
   * 低分策略：warn=仅提示仍推进；editor_once=BookRunner 强制 editor 改一版再评；pause=低分 pause。
   * 默认 warn。协议 error 永远不前进。
   */
  scoreFailPolicy?: 'warn' | 'editor_once' | 'pause'
  /**
   * 正式章正文最少字数（中文按字符计）。默认 1500；低于此 error 挡落地。
   * 协议最小底线仍不低于 80。
   */
  chapterWordsMin?: number
  /**
   * 单章正文最多字数。0=不限制。超限 error，应局部 edit 再 commit，勿反复整章重抽。
   */
  chapterWordsMax?: number
  /**
   * 写章候选草稿数（1=不生成多候选）。默认 1；2～3 时落盘 drafts/candidates 再 pick。
   */
  chapterCandidateCount?: number
  /**
   * 本书累计估算 USD 告警阈值；0=关闭。
   */
  budgetUsdWarn?: number
  /**
   * 本书累计估算 USD 硬停；0=关闭。超限 pause book_run。
   */
  budgetUsdHardStop?: number
  /**
   * 写章前轻量世界 tick（离屏可见/隐藏）。默认 false。
   */
  worldTickBeforeWrite?: boolean
  /**
   * 启用 embedding 语义检索（需 provider 支持 embeddings API）。默认 false，词法降级。
   */
  embeddingEnabled?: boolean
  /**
   * 会话历史最多保留的 user 轮数（跨轮上下文窗口）。默认 12；0=不截断（易爆）。
   */
  chatHistoryMaxTurns?: number
  /**
   * 单条历史气泡最大字符。默认 4000。
   */
  chatHistoryMsgMaxChars?: number
  /**
   * 会话历史总字符软上限。默认 24000。
   */
  chatHistoryTotalMaxChars?: number
  /**
   * 本轮完整保留的最近 tool 结果条数，更早的折叠为摘要桩。默认 6。
   */
  inTurnToolKeepRecent?: number
  /**
   * 单条 tool 结果完整保留上限（字符）。默认 12000。
   */
  inTurnToolResultMaxChars?: number
  /**
   * 写章意图时主编排只带极短会话历史（默认 true：maxTurns=4）。
   * 正文靠子代理 isolation + pack_chapter_context，不靠聊天堆叠。
   */
  chapterWriteIsolateChat?: boolean
}

export type NovelProjectMeta = {
  id: string
  name: string
  genre: string
  rootPath: string
  createdAt: string
  updatedAt: string
  currentChapter?: string
}

/** 书架格子展示项 */
export type NovelShelfItem = {
  id: string
  name: string
  genre: string
  rootPath: string
  createdAt: string
  updatedAt: string
  currentChapter?: string
  chapterCount: number
  sessionCount: number
  /** 不在 novels 根内的外置书稿 */
  external?: boolean
}

export type FileTreeNode = {
  name: string
  path: string
  type: 'file' | 'dir'
  children?: FileTreeNode[]
}

export type ChatRole = 'user' | 'assistant' | 'system' | 'tool'

export type ToolCallRecord = {
  id: string
  name: string
  args: unknown
  resultSummary?: string
  ok?: boolean
  status: 'running' | 'done' | 'error'
}

export type SubAgentRecord = {
  id: string
  role: string
  goal: string
  status: 'running' | 'done' | 'error'
  summary?: string
  phase?: string
  parallelGroup?: string
  /** plan_tasks 任务 id */
  taskId?: string
  /** handoff 落盘路径 */
  handoffPath?: string
  facts?: string[]
  artifacts?: string[]
  risks?: string[]
  next_hooks?: string[]
}

/** 指挥官任务计划中的单步 */
export type PlanTask = {
  id: string
  role: AgentRole | string
  goal: string
  dependsOn?: string[]
  parallelGroup?: string
  phase?: string
  contextPaths?: string[]
}

export type TaskPlan = {
  intent: string
  isChapterWork: boolean
  tasks: PlanTask[]
  notes?: string
}

/** 子代理结构化回报 */
export type SubAgentResult = {
  summary: string
  artifacts: string[]
  facts: string[]
  risks: string[]
  next_hooks?: string[]
}

export type SpawnInput = {
  role: AgentRole
  goal: string
  contextPaths?: string[]
  phase?: string
  parallelGroup?: string
  /** plan_tasks 中的任务 id，用于 handoff 落盘与依赖 */
  taskId?: string
  /** 上游 taskId 列表；spawn 时注入其 handoff facts */
  dependsOn?: string[]
}

export type SpawnOutput = SubAgentResult & {
  filesChanged: string[]
  ok: boolean
  handoffPath?: string
  taskId?: string
}

export type ChatMessage = {
  id: string
  role: ChatRole
  content: string
  createdAt: string
  toolCalls?: ToolCallRecord[]
  subAgents?: SubAgentRecord[]
  toolCallId?: string
  name?: string
}

export type SessionMeta = {
  id: string
  title: string
  projectPath: string
  createdAt: string
  updatedAt: string
}

export type SessionData = SessionMeta & {
  messages: ChatMessage[]
  /** 本会话近期 invoke 的 skill id（用于 commit 门禁/评分回写） */
  activeSkills?: string[]
}

/** Stream events from agent runtime → UI */
export type AgentEvent =
  | { type: 'run_start'; runId: string; sessionId: string }
  | { type: 'text_delta'; runId: string; text: string }
  | {
      type: 'tool_start'
      runId: string
      id: string
      name: string
      args: unknown
      parentAgentId?: string
    }
  | {
      type: 'tool_result'
      runId: string
      id: string
      name: string
      ok: boolean
      summary: string
      parentAgentId?: string
    }
  | {
      type: 'agent_spawn'
      runId: string
      agentId: string
      role: string
      goal: string
      phase?: string
      parallelGroup?: string
      taskId?: string
      dependsOn?: string[]
    }
  | {
      type: 'agent_done'
      runId: string
      agentId: string
      role: string
      summary: string
      phase?: string
      parallelGroup?: string
      taskId?: string
      handoffPath?: string
      facts?: string[]
      artifacts?: string[]
      risks?: string[]
      next_hooks?: string[]
      ok?: boolean
    }
  | { type: 'file_changed'; runId: string; path: string }
  | { type: 'ask_user'; runId: string; question: string }
  | { type: 'error'; runId: string; message: string }
  | { type: 'done'; runId: string; sessionId: string }

export type LlmChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
  name?: string
}

export type ToolDefinition = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export type ToolHandlerResult = {
  ok: boolean
  content: string
  summary: string
  filesChanged?: string[]
  halt?: boolean
  userQuestion?: string
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  providers: [
    // 默认空白槽：只贴 Base URL + Key，探测自动填 /v1 与模型
    makeBlankProvider({
      id: 'default',
      name: 'OpenAI 兼容',
      baseUrl: '',
      defaultModel: '',
      timeoutMs: 120_000
    })
  ],
  activeProviderId: 'default',
  agents: {
    orchestrator: { providerId: 'default', temperature: 0.5 },
    architect: { providerId: 'default', temperature: 0.4 },
    outline: { providerId: 'default', temperature: 0.55 },
    lore: { providerId: 'default', temperature: 0.35 },
    character: { providerId: 'default', temperature: 0.45 },
    genealogy: { providerId: 'default', temperature: 0.3 },
    writer: { providerId: 'default', temperature: 0.85 },
    editor: { providerId: 'default', temperature: 0.3 },
    continuity: { providerId: 'default', temperature: 0.25 }
  },
  writeMode: 'auto',
  maxToolSteps: 40,
  runTimeoutMs: 0,
  recentProjects: [],
  maxSwarmConcurrency: 6,
  maxSubAgentsPerRun: 200,
  strictChapterCommit: true,
  chapterPhaseGates: true,
  forbidForceCommit: true,
  strictTimelineGate: true,
  maxRepairPerChapter: 3,
  subAgentMaxSteps: 16,
  writerMaxSteps: 32,
  webSearchEnabled: true,
  webSearchProvider: 'auto',
  webSearchApiKey: '',
  skillAutoEvolve: true,
  skillAutoEvolveOnMetrics: false,
  skillAutoInvokeOnWrite: true,
  autoScoreOnCommit: true,
  minScoreToAdvance: 60,
  requireScoreOnAdvance: true,
  scoreFailPolicy: 'warn',
  chapterWordsMin: 1500,
  chapterWordsMax: 0,
  chapterCandidateCount: 1,
  budgetUsdWarn: 0,
  budgetUsdHardStop: 0,
  worldTickBeforeWrite: false,
  embeddingEnabled: false,
  chatHistoryMaxTurns: 12,
  chatHistoryMsgMaxChars: 4000,
  chatHistoryTotalMaxChars: 24000,
  inTurnToolKeepRecent: 6,
  inTurnToolResultMaxChars: 12000,
  chapterWriteIsolateChat: true
}

export const NOVEL_DIRS = [
  'settings',
  'settings/research',
  'characters',
  'outlines/volumes',
  'outlines/chapters',
  'outlines/blueprints',
  'chapters',
  'drafts',
  'references',
  'references/raw',
  'references/chapter_skeletons',
  'references/craft',
  'state',
  'state/changes',
  'state/scores',
  'state/gates',
  'state/summaries/chapters',
  'state/summaries/volumes',
  'state/rag',
  'drafts/candidates',
  'chapters/.history',
  'backups',
  'agent/sessions',
  'agent/prompts',
  'agent/handoffs',
  'agent/gacha',
  'agent/skills',
  'agent/skills/library',
  'agent/skills/feedback'
] as const

/** 创作进度（对齐 novel-creator 的状态文件职责） */
export type NovelProgress = {
  currentChapter?: string
  lastEnding?: string
  chapterHook?: string
  nextOpening?: string
  nextCoreSuspense?: string
  updatedAt?: string
}