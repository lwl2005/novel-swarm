import type {
  AgentEvent,
  AppConfig,
  FileTreeNode,
  NovelProjectMeta,
  NovelShelfItem,
  SessionData,
  SessionMeta
} from './types'

export type CreateProjectInput = {
  parentDir: string
  name: string
  genre?: string
}

export type CreateFromBriefInput = {
  brief: string
  genre?: string
  title?: string
}

/** 开书抽卡：单张卡片 */
export type OpenBookCard = {
  id: string
  title: string
  genre: string
  logline: string
  protagonist: string
  world: string
  conflict: string
  hooks: string[]
  sellPoints: string[]
  first30: string
  angle: string
  brief: string
  styleNotes: string
  bans: string[]
}

export type NovelSourceMeta = {
  title: string
  author: string
  genre: string
  tags: string[]
  blurb: string
  status: string
  chapterCount: number
  volumeTitles: string[]
  chapterTitles: string[]
  earlyBeats: string[]
  midBeats: string[]
  lateBeats: string[]
  sampleHead: string
  sampleMid: string
  sourcePath: string
  fileName: string
  totalChars: number
}

export type SeedDeckResult = {
  source: NovelSourceMeta
  cards: OpenBookCard[]
  llmUsed: boolean
  message: string
  analysis?: SeedAnalysis
  selectedIndexes?: number[]
}

/** 章目录项（1-based） */
export type ChapterIndexItem = {
  index: number
  title: string
  approxChars: number
}

export type SeedIndexResult = {
  sourcePath: string
  fileName: string
  title: string
  author: string
  genre: string
  tags: string[]
  blurb: string
  status: string
  chapterCount: number
  volumeTitles: string[]
  totalChars: number
  chapters: ChapterIndexItem[]
  defaultSelected: number[]
  message: string
  /** true：未识别标准章标题，目录为虚拟分片（整本已读入） */
  virtualChapters?: boolean
}

export type SeedAnalysis = {
  goldenThree: string
  chapterEssences: string[]
  transferable: string[]
  overall: string
  selectedTitles: string[]
}

export type SeedAnalyzeResult = SeedDeckResult & {
  analysis: SeedAnalysis
  selectedIndexes: number[]
}

export type SkillStatus = 'draft' | 'active' | 'stale' | 'archived'

/** 热梗库条目状态 */
export type MemeStatus = 'candidate' | 'approved' | 'used' | 'rejected' | 'stale'

export type MemeEntry = {
  id: string
  tag: string
  summary: string
  fuseHint?: string
  source?: string
  url?: string
  tags: string[]
  status: MemeStatus
  score: number
  fetchedAt: string
  usedAtChapter?: string
  notes?: string
}

export type MemeBank = {
  version: 1
  updatedAt: string
  memes: MemeEntry[]
  lastFetchAt?: string
  lastFetchQuery?: string
  lastError?: string
}

export type MemeBankView = {
  bank: MemeBank
  memes: MemeEntry[]
  counts: Record<string, number>
}

export type MemeOpResult = {
  ok?: boolean
  message?: string
  filesChanged?: string[]
  bank?: MemeBank
  entry?: MemeEntry
  added?: number
  picked?: MemeEntry[]
  text?: string
}

export type SkillMetrics = {
  invokeCount: number
  lastInvokedAt?: string
  avgScoreDelta?: number
  gateFailRate?: number
  userThumbsDown: number
  userThumbsUp: number
}

export type SkillCatalogEntry = {
  id: string
  version: number
  status: SkillStatus
  tags: string[]
  path: string
  title?: string
  when?: string
  source?: 'builtin' | 'user' | 'evolved'
  metrics?: Partial<SkillMetrics>
}

export type SkillMeta = {
  id: string
  title: string
  version: number
  status: SkillStatus
  createdAt: string
  updatedAt: string
  source: 'builtin' | 'user' | 'evolved'
  parentVersion?: number
  tags: string[]
  when: string
  metrics: SkillMetrics
  staleness: {
    lastEvolvedChapter?: number
    maxIdleChapters: number
  }
}

export type SkillRecordView = {
  meta: SkillMeta
  body: string
  dir: string
}

export type SkillHistoryEntry = {
  version: number
  path: string
  label: string
}

export type SkillPack = {
  version: 1
  exportedAt: string
  skills: Array<{
    id: string
    title: string
    tags: string[]
    when: string
    status: SkillStatus
    body: string
    source?: SkillMeta['source']
  }>
}

export type SkillOpResult = {
  ok: boolean
  message: string
  filesChanged?: string[]
  meta?: SkillMeta
  shouldEvolve?: boolean
  upgraded?: string[]
  imported?: string[]
  skipped?: string[]
  pack?: SkillPack
  path?: string
}

/** 写书控制条 DTO（与 main bookControl 对齐） */
export type BookCtaAction =
  | { id: 'open_gate'; label: string; path: string }
  | { id: 'open_score'; label: string; path: string }
  | { id: 'open_settings'; label: string; focus?: string }
  | { id: 'inject_fix'; label: string; text: string }
  | { id: 'resume'; label: string }
  | { id: 'resume_reset_repair'; label: string }
  | { id: 'pause'; label: string }
  | { id: 'stop'; label: string }

export type BookRunStatus = 'idle' | 'running' | 'paused' | 'completed' | 'failed'

export type BookRunView = {
  status: BookRunStatus
  currentChapterId: string
  targetChapters: number
  written: number
  repairAttempt: number
  maxRepairPerChapter: number
  lastMessage?: string
  lastError?: string
  lastGateSummary?: string
  lastScoreSummary?: string
  runId?: string
  agentBusy: boolean
  agentRunId: string | null
  formatted: string
  ctas: BookCtaAction[]
  updatedAt: string
}

export type BookStartResult = {
  runId: string
  status: BookRunView
  message: string
}

export type ElectronAPI = {
  project: {
    create: (input: CreateProjectInput) => Promise<NovelProjectMeta>
    createFromBrief: (input: CreateFromBriefInput) => Promise<NovelProjectMeta>
    /** 拆解本地小说/文件夹 → 抽卡（兼容旧：默认选章后分析） */
    seedDeck: (input: {
      path: string
      cardCount?: number
      preferLlm?: boolean
      chapterIndexes?: number[]
    }) => Promise<SeedDeckResult>
    /** 仅建章目录 */
    seedIndex: (path: string) => Promise<SeedIndexResult>
    /** 对勾选章节拆书+抽卡 */
    seedAnalyze: (input: {
      path: string
      chapterIndexes: number[]
      cardCount?: number
      preferLlm?: boolean
    }) => Promise<SeedAnalyzeResult>
    /** 选中卡片创建新书 */
    createFromCard: (input: {
      card: OpenBookCard
      source?: NovelSourceMeta
      analysis?: SeedAnalysis
      selectedIndexes?: number[]
      attachSourceNotes?: boolean
    }) => Promise<NovelProjectMeta>
    open: (dirPath: string) => Promise<NovelProjectMeta>
    close: () => Promise<{ ok: true }>
    get: () => Promise<NovelProjectMeta | null>
    tree: () => Promise<FileTreeNode[]>
    readFile: (relPath: string) => Promise<string>
    writeFile: (relPath: string, content: string) => Promise<void>
    listRecent: () => Promise<string[]>
    listNovels: () => Promise<NovelShelfItem[]>
    deleteNovel: (dirPath: string) => Promise<{ ok: true; path: string; message: string }>
    importReference: (input: {
      text?: string
      filePath?: string
      title?: string
    }) => Promise<{ title: string; totalChars: number; parts: number; files: string[] }>
    /** 上传小说：拆章写入 chapters/；无项目时可自动建稿 */
    importNovel: (input: {
      text?: string
      filePath?: string
      title?: string
      genre?: string
      createIfMissing?: boolean
    }) => Promise<{
      title: string
      chapterCount: number
      totalChars: number
      message: string
      reportPath: string
      files: string[]
      singleFileFallback?: boolean
      project?: NovelProjectMeta
    }>
    exportBook: () => Promise<{ path: string; chapterCount: number }>
    exportVolumes: (opts?: {
      volumeSize?: number
      alsoFull?: boolean
    }) => Promise<{ paths: string[]; chapterCount: number; message: string }>
    backup: () => Promise<{ path: string; files: number; message: string }>
    exportPackage: () => Promise<{
      path: string
      files: number
      bytes: number
      message: string
    }>
    importPackage: (input: {
      filePath: string
      allowDifferentProject?: boolean
    }) => Promise<{
      projectId: string
      projectName: string
      imported: number
      unchanged: number
      conflicts: string[]
      backupRoot: string | null
      message: string
    }>
    openInFolder: (dirPath?: string) => Promise<{ ok: true; path: string }>
  }
  config: {
    get: () => Promise<AppConfig>
    set: (patch: Partial<AppConfig>) => Promise<AppConfig>
    test: () => Promise<{ ok: boolean; message: string; toolsSupported?: boolean }>
    /** 拉取当前 Provider 的 /models 列表；失败返回空数组与原因，UI 仍允许手输 */
    listModels: () => Promise<{ ok: boolean; models: string[]; message: string }>
    /**
     * 粘贴 Base URL（+ 可选 Key）→ 自动试多种 /v1 形态、拉模型、选优选模型、可选 chat 探活。
     * 不改磁盘配置；调用方写入 draft / setConfig。
     */
    probeEndpoint: (input: {
      baseUrl: string
      apiKey?: string
      previousModel?: string
      /** 默认 true：有模型后做一次短 chat 探活 */
      testChat?: boolean
    }) => Promise<{
      ok: boolean
      message: string
      baseUrl?: string
      models?: string[]
      preferredModel?: string
      modelsFromList?: boolean
      chatOk?: boolean
      chatMessage?: string
      tried?: Array<{ baseUrl: string; error: string }>
    }>
  }
  agent: {
    listSessions: () => Promise<SessionMeta[]>
    createSession: (title?: string) => Promise<SessionData>
    getSession: (sessionId: string) => Promise<SessionData | null>
    deleteSession: (sessionId: string) => Promise<{ ok: true; id: string }>
    /** mentions：@ 选中的项目相对路径，正文注入本轮 goal，不写入会话长文 */
    send: (
      sessionId: string,
      content: string,
      mentions?: string[]
    ) => Promise<{ runId: string }>
    cancel: (runId: string) => Promise<void>
    onEvent: (handler: (event: AgentEvent) => void) => () => void
  }
  book: {
    status: () => Promise<BookRunView>
    start: (opts?: {
      targetChapters?: number
      maxChaptersThisCall?: number
      sessionId?: string
    }) => Promise<BookStartResult>
    pause: (reason?: string) => Promise<BookRunView>
    resume: (opts?: {
      resetRepair?: boolean
      maxChaptersThisCall?: number
      sessionId?: string
      continueRun?: boolean
    }) => Promise<BookStartResult | BookRunView>
    stop: () => Promise<BookRunView>
  }
  skills: {
    list: (filter?: {
      status?: SkillStatus | SkillStatus[]
      tag?: string
      query?: string
    }) => Promise<SkillCatalogEntry[]>
    get: (id: string) => Promise<SkillRecordView | null>
    create: (input: {
      id: string
      title?: string
      tags?: string[]
      when?: string
      body: string
      status?: SkillStatus
    }) => Promise<SkillOpResult>
    update: (input: {
      id: string
      body?: string
      title?: string
      tags?: string[]
      when?: string
      status?: SkillStatus
      bumpVersion?: boolean
    }) => Promise<SkillOpResult>
    evolve: (input: {
      skillId: string
      reason: string
      extraContext?: string
    }) => Promise<SkillOpResult>
    rate: (input: {
      skillId: string
      rating: 'up' | 'down'
      comment?: string
      autoEvolve?: boolean
    }) => Promise<SkillOpResult>
    rollback: (id: string, toVersion?: number) => Promise<SkillOpResult>
    upgradeStale: (opts?: { max?: number; reason?: string }) => Promise<SkillOpResult>
    history: (id: string) => Promise<SkillHistoryEntry[]>
    duplicate: (id: string, newId?: string) => Promise<SkillOpResult>
    exportPack: (ids?: string[]) => Promise<SkillOpResult>
    importPack: (input: {
      pack?: SkillPack
      text?: string
      overwrite?: boolean
    }) => Promise<SkillOpResult>
    setStatus: (id: string, status: SkillStatus) => Promise<SkillOpResult>
  }
  /** 热梗库：联网采集 + 审批/删除/本期挑选 */
  meme: {
    list: (filter?: { status?: MemeStatus | 'all'; query?: string }) => Promise<MemeBankView>
    fetch: (input?: {
      query?: string
      maxResults?: number
      genreHint?: string
    }) => Promise<{ bank: MemeBank; added: number; message: string; filesChanged: string[] }>
    add: (input: {
      tag: string
      summary: string
      fuseHint?: string
      tags?: string[]
      score?: number
      status?: MemeStatus
    }) => Promise<{ bank: MemeBank; entry: MemeEntry; filesChanged: string[] }>
    update: (input: {
      id: string
      status: MemeStatus
      score?: number
      fuseHint?: string
      usedAtChapter?: string
      notes?: string
      tag?: string
      summary?: string
    }) => Promise<{
      ok: boolean
      message: string
      filesChanged: string[]
      entry?: MemeEntry
    }>
    remove: (id: string) => Promise<{ ok: boolean; message: string; filesChanged: string[] }>
    /** 批量删除；桌面/手机共用 */
    removeMany: (ids: string[]) => Promise<{
      ok: boolean
      removed: number
      message: string
      filesChanged: string[]
    }>
    pick: (input?: {
      n?: number
      queryHints?: string
      chapterId?: string
      includeUsed?: boolean
    }) => Promise<{ picked: MemeEntry[]; text: string; filesChanged: string[] }>
  }
  dialog: {
    openDir: () => Promise<string | null>
    saveDir: () => Promise<string | null>
    openFile: (filters?: Array<{ name: string; extensions: string[] }>) => Promise<string | null>
  }
}

declare global {
  interface Window {
    api: ElectronAPI
  }
}

export {}