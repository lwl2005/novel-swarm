/**
 * 天命启发的长篇连贯层：
 * - 15 维事实快照（磁盘真相，不靠模型记忆）
 * - 12 类 CHANGES 变更声明
 * - 写章 6 门门控
 *
 * 协议字段用中文键与英文键双兼容，便于 Agent 输出。
 */

export type Appearance = {
  hair?: string
  eyes?: string
  features?: string
  /** 其它外观标签 */
  tags?: string[]
}

export type CharacterFact = {
  name?: string
  /** 境界/等级 */
  realm?: string
  abilities?: string[]
  psychology?: string
  /** 当前地点 id 或名称 */
  location?: string
  appearance?: Appearance
  traits?: string[]
  /** 对其他角色的信任度等 */
  relations?: Record<string, number | string>
  /** 最近关键事件摘要 */
  lastEvent?: string
  [key: string]: unknown
}

export type ForeshadowFact = {
  id: string
  title?: string
  /** setup | active | payoff | overdue */
  status: 'setup' | 'active' | 'payoff' | 'overdue'
  /** 1 战略 / 2 战役 / 3 战术 */
  tier?: 1 | 2 | 3
  chapterSetup?: string
  chapterPayoff?: string
  summary?: string
  [key: string]: unknown
}

export type ConflictFact = {
  id: string
  title?: string
  status?: string
  progress?: string
  lastEvent?: string
  [key: string]: unknown
}

export type PlotNode = {
  chapterId?: string
  keywords?: string[]
  summary?: string
  characters?: string[]
  /** 主线 / 支线 */
  storyline?: string
  [key: string]: unknown
}

export type SecretFact = {
  id: string
  title?: string
  /** hidden | partially_revealed | public */
  status?: string
  knownBy?: string[]
  [key: string]: unknown
}

export type OathFact = {
  id: string
  title?: string
  parties?: string[]
  terms?: string
  consequence?: string
  status?: string
  [key: string]: unknown
}

export type DeadlineFact = {
  id: string
  title?: string
  trigger?: string
  deadline?: string
  status?: string
  [key: string]: unknown
}

export type ItemFact = {
  name?: string
  holder?: string
  status?: string
  [key: string]: unknown
}

export type ChapterSummaryEntry = {
  chapterId: string
  title?: string
  summary: string
  endingSnippet?: string
}

export type Milestone = {
  chapterId?: string
  title: string
  summary?: string
  tags?: string[]
}

/** 15 维事实快照 */
export type FactSnapshot = {
  version: 1
  updatedAt?: string
  lastChapterId?: string
  /** 1 角色状态（含能力/心理/关系） */
  characters: Record<string, CharacterFact>
  /** 2 角色位置 — 冗余在 characters[].location，此处可放快捷索引 */
  locations_index?: Record<string, string[]>
  /** 3 角色外貌 — 存在 characters[].appearance */
  /** 4 冲突进度 */
  conflicts: Record<string, ConflictFact>
  /** 5 伏笔状态 */
  foreshadowing: Record<string, ForeshadowFact>
  /** 6 剧情节点 */
  plotNodes: PlotNode[]
  /** 7 地点状态 */
  locations: Record<string, { name?: string; status?: string; lastEvent?: string; [k: string]: unknown }>
  /** 8 势力状态 */
  factions: Record<string, { name?: string; status?: string; lastEvent?: string; [k: string]: unknown }>
  /** 9 时间线 */
  timeline: Array<{ chapterId?: string; period?: string; elapsed?: string; event?: string }>
  /** 10 物品状态 */
  items: Record<string, ItemFact>
  /** 11 世界观硬约束 */
  hardRules: string[]
  /** 12 地点特征（描写防崩） */
  locationTraits: Record<string, { name?: string; features?: string; environment?: string; [k: string]: unknown }>
  /** 13 秘密状态 */
  secrets: Record<string, SecretFact>
  /** 14 誓约约束 */
  oaths: Record<string, OathFact>
  /** 15 截止约束 */
  deadlines: Record<string, DeadlineFact>
  /** 辅助：历史里程碑 / 前章摘要链（写章打包用） */
  milestones: Milestone[]
  chapterSummaries: ChapterSummaryEntry[]
}

/** 12 类变更声明（Agent 输出 / commit_chapter 入参） */
export type ChapterChanges = {
  /** 1 角色状态变化 */
  character_state?: Array<{
    id: string
    name?: string
    realm?: string
    add_abilities?: string[]
    remove_abilities?: string[]
    psychology?: string
    last_event?: string
    relations?: Record<string, number | string>
    appearance?: Appearance
    traits?: string[]
  }>
  /** 2 冲突进度 */
  conflict_progress?: Array<{
    id: string
    title?: string
    status?: string
    progress?: string
    event?: string
  }>
  /** 3 新剧情节点 */
  plot_nodes?: PlotNode[]
  /** 4 伏笔动作 setup | payoff */
  foreshadowing?: Array<{
    id: string
    action: 'setup' | 'payoff' | 'advance'
    title?: string
    tier?: 1 | 2 | 3
    summary?: string
  }>
  /** 5 地点状态 */
  location_state?: Array<{ id: string; name?: string; status?: string; event?: string }>
  /** 6 势力状态 */
  faction_state?: Array<{ id: string; name?: string; status?: string; event?: string }>
  /** 7 时间推进 */
  time_advance?: { period?: string; elapsed?: string; event?: string }
  /** 8 角色移动 */
  character_move?: Array<{ id: string; from?: string; to: string }>
  /** 9 物品流转 */
  item_transfer?: Array<{
    id?: string
    name: string
    from?: string
    to?: string
    status?: string
  }>
  /** 10 秘密揭示 */
  secret_reveal?: Array<{
    id: string
    title?: string
    new_knowers?: string[]
    method?: string
    status?: string
  }>
  /** 11 誓约变化 */
  oath_change?: Array<{
    id: string
    action?: string
    parties?: string[]
    terms?: string
    consequence?: string
    status?: string
  }>
  /** 12 截止约束 */
  deadline_change?: Array<{
    id: string
    action?: string
    title?: string
    trigger?: string
    deadline?: string
    status?: string
  }>
  /** 13 关系族谱变更（同步 relation_graph） */
  relation_change?: Array<{
    action: 'add' | 'update' | 'break' | 'reveal'
    from: string
    to: string
    kind?: string
    label?: string
    strength?: number
  }>
  /** 本章摘要（回写摘要链） */
  chapter_summary?: string
  /** 是否记入里程碑 */
  milestone?: { title: string; summary?: string; tags?: string[] }
}

export type ChapterBlueprint = {
  title?: string
  /** 视角角色 */
  pov?: string
  /** 必须出场：角色 / 势力 / 地点 id 或名称 */
  cast?: string[]
  factions?: string[]
  locations?: string[]
  goals?: string[]
  hooks?: string[]
  scenes?: string[]
  raw?: string
}

export type GateIssue = {
  gate: 1 | 2 | 3 | 4 | 5 | 6
  level: 'error' | 'warning'
  code: string
  message: string
  /** 给修复环的可操作提示 */
  hint?: string
}

export type GateReport = {
  ok: boolean
  issues: GateIssue[]
  unknownEntities: string[]
  parsedChanges?: ChapterChanges
}

export function emptyFactSnapshot(): FactSnapshot {
  return {
    version: 1,
    characters: {},
    conflicts: {},
    foreshadowing: {},
    plotNodes: [],
    locations: {},
    factions: {},
    timeline: [],
    items: {},
    hardRules: [],
    locationTraits: {},
    secrets: {},
    oaths: {},
    deadlines: {},
    milestones: [],
    chapterSummaries: []
  }
}

export function emptyChanges(): ChapterChanges {
  return {}
}