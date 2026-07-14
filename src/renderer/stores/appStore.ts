import { create } from 'zustand'
import type {
  AgentEvent,
  AppConfig,
  ChatMessage,
  FileTreeNode,
  NovelProjectMeta,
  NovelShelfItem,
  SessionData,
  SessionMeta,
  SubAgentRecord,
  ToolCallRecord
} from '@shared/types'
import type { NovelSourceMeta, OpenBookCard, SeedAnalysis } from '@shared/electron-api'

type Page =
  | 'shelf'
  | 'workspace'
  | 'settings'
  | 'board'
  | 'genealogy'
  | 'skills'
  | 'memes'

type AppState = {
  page: Page
  project: NovelProjectMeta | null
  shelf: NovelShelfItem[]
  shelfLoading: boolean
  tree: FileTreeNode[]
  sessions: SessionMeta[]
  session: SessionData | null
  previewPath: string | null
  previewContent: string
  previewDirty: boolean
  pendingDiskContent: string | null
  config: AppConfig | null
  running: boolean
  runId: string | null
  streamBuffer: string
  liveToolCalls: ToolCallRecord[]
  liveSubAgents: SubAgentRecord[]
  error: string | null
  encryptionOk: boolean | null
  /** 手机壳工作区面板：chat / files / preview — 仅移动端生效；桌面恒并排显示 */
  mobilePane: 'chat' | 'files' | 'preview'

  setPage: (p: Page) => void
  setError: (e: string | null) => void
  setPreviewDirty: (d: boolean) => void
  setMobilePane: (p: 'chat' | 'files' | 'preview') => void
  setPreviewDraft: (content: string) => void
  reloadDiskPreview: () => Promise<void>
  refreshProject: () => Promise<void>
  loadShelf: () => Promise<void>
  closeToShelf: () => Promise<void>
  deleteNovel: (path: string) => Promise<void>
  openProject: (path: string) => Promise<void>
  createProject: (parentDir: string, name: string, genre: string) => Promise<void>
  createFromBrief: (brief: string, genre?: string, title?: string) => Promise<void>
  createFromCard: (input: {
    card: OpenBookCard
    source?: NovelSourceMeta
    analysis?: SeedAnalysis
    selectedIndexes?: number[]
  }) => Promise<void>
  loadTree: () => Promise<void>
  openFile: (path: string) => Promise<void>
  savePreview: (content: string) => Promise<void>
  loadSessions: () => Promise<void>
  selectSession: (id: string) => Promise<void>
  newSession: () => Promise<void>
  deleteSession: (id: string) => Promise<void>
  loadConfig: () => Promise<void>
  saveConfig: (patch: Partial<AppConfig>) => Promise<void>
  sendMessage: (text: string, mentions?: string[]) => Promise<void>
  cancelRun: () => Promise<void>
  handleAgentEvent: (ev: AgentEvent) => void
  importReference: (input: {
    text?: string
    filePath?: string
    title?: string
  }) => Promise<{ title: string; totalChars: number; parts: number; files: string[] }>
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
  pendingAsk: string | null
  clearPendingAsk: () => void
}

function clearWorkspaceFields() {
  return {
    project: null as NovelProjectMeta | null,
    session: null as SessionData | null,
    sessions: [] as SessionMeta[],
    tree: [] as FileTreeNode[],
    previewPath: null as string | null,
    previewContent: '',
    previewDirty: false,
    pendingDiskContent: null as string | null,
    streamBuffer: '',
    liveToolCalls: [] as ToolCallRecord[],
    liveSubAgents: [] as SubAgentRecord[],
    running: false,
    runId: null as string | null,
    error: null as string | null,
    pendingAsk: null as string | null,
    mobilePane: 'chat' as 'chat' | 'files' | 'preview'
  }
}

// file_changed 竞态守卫序列号：递增计数，旧 readFile resolve 时比较丢弃
let fileChangedSeq = 0

export const useAppStore = create<AppState>((set, get) => ({
  page: 'shelf',
  project: null,
  shelf: [],
  shelfLoading: false,
  tree: [],
  sessions: [],
  session: null,
  previewPath: null,
  previewContent: '',
  previewDirty: false,
  pendingDiskContent: null,
  config: null,
  running: false,
  runId: null,
  streamBuffer: '',
  liveToolCalls: [],
  liveSubAgents: [],
  error: null,
  encryptionOk: null,
  pendingAsk: null,
  mobilePane: 'chat',

  setPage: (p) => set({ page: p }),
  setError: (e) => set({ error: e }),
  clearPendingAsk: () => set({ pendingAsk: null }),
  setPreviewDirty: (d) => set({ previewDirty: d }),
  setMobilePane: (p) => set({ mobilePane: p }),
  setPreviewDraft: (content) => set({ previewContent: content, previewDirty: true }),

  reloadDiskPreview: async () => {
    const path = get().previewPath
    if (!path) return
    const content = await window.api.project.readFile(path)
    set({ previewContent: content, previewDirty: false, pendingDiskContent: null })
  },

  loadShelf: async () => {
    set({ shelfLoading: true })
    try {
      const shelf = await window.api.project.listNovels()
      set({ shelf, shelfLoading: false })
    } catch {
      set({ shelfLoading: false })
    }
  },

  closeToShelf: async () => {
    // 先同步切换页面，避免视觉卡在更多/工作台
    set({ ...clearWorkspaceFields(), page: 'shelf' })
    if (get().running) await get().cancelRun()
    try {
      await window.api.project.close()
    } catch {
      /* */ 
    }
    await get().loadShelf()
  },

  deleteNovel: async (path) => {
    if (get().running) await get().cancelRun()
    const cur = get().project
    const same =
      cur &&
      (cur.rootPath.replace(/\\/g, '/').toLowerCase() === path.replace(/\\/g, '/').toLowerCase())
    await window.api.project.deleteNovel(path)
    if (same) {
      set({ ...clearWorkspaceFields(), page: 'shelf' })
    }
    await get().loadShelf()
  },

  refreshProject: async () => {
    // 启动不自动打开上次书稿；书架模式只刷列表
    if (get().page === 'shelf' || !get().project) {
      await get().loadShelf()
      return
    }
    const project = await window.api.project.get()
    set({ project })
    if (project) {
      await get().loadTree()
      await get().loadSessions()
    } else {
      set({ ...clearWorkspaceFields(), page: 'shelf' })
      await get().loadShelf()
    }
  },

  openProject: async (path) => {
    if (get().running) await get().cancelRun()
    const project = await window.api.project.open(path)
    // 竞态守卫：open 期间若用户已切到其他 project，丢弃本次结果
    if (get().project && get().project?.rootPath !== path && get().project?.rootPath !== project.rootPath) {
      return
    }
    set({
      project,
      page: 'workspace',
      session: null,
      previewPath: null,
      previewContent: '',
      previewDirty: false,
      pendingDiskContent: null
    })
    await get().loadTree()
    // 二次校验：await 期间用户若已切走，不覆盖
    if (get().project?.rootPath !== project.rootPath) return
    await get().loadSessions()
    if (get().project?.rootPath !== project.rootPath) return
    if (get().sessions.length === 0) {
      await get().newSession()
    } else {
      await get().selectSession(get().sessions[0].id)
    }
    void get().loadShelf()
  },

  createProject: async (parentDir, name, genre) => {
    if (get().running) await get().cancelRun()
    const project = await window.api.project.create({ parentDir, name, genre })
    set({
      project,
      page: 'workspace',
      session: null,
      previewPath: null,
      previewContent: '',
      previewDirty: false,
      pendingDiskContent: null
    })
    await get().loadTree()
    await get().newSession()
    void get().loadShelf()
  },

  createFromBrief: async (brief, genre, title) => {
    if (get().running) await get().cancelRun()
    const project = await window.api.project.createFromBrief({ brief, genre, title })
    set({
      project,
      page: 'workspace',
      session: null,
      previewPath: null,
      previewContent: '',
      previewDirty: false,
      pendingDiskContent: null,
      error: null
    })
    await get().loadTree()
    await get().newSession()
    void get().loadShelf()
  },

  createFromCard: async (input) => {
    if (get().running) await get().cancelRun()
    const project = await window.api.project.createFromCard({
      card: input.card,
      source: input.source,
      analysis: input.analysis,
      selectedIndexes: input.selectedIndexes,
      attachSourceNotes: true
    })
    set({
      project,
      page: 'workspace',
      session: null,
      previewPath: null,
      previewContent: '',
      previewDirty: false,
      pendingDiskContent: null,
      error: null
    })
    await get().loadTree()
    await get().newSession()
    void get().loadShelf()
  },

  loadTree: async () => {
    const tree = await window.api.project.tree()
    set({ tree })
  },

  openFile: async (path) => {
    if (get().previewDirty && get().previewPath && get().previewPath !== path) {
      const ok = window.confirm('当前文件有未保存修改，切换将丢弃，是否继续？')
      if (!ok) return
    }
    const content = await window.api.project.readFile(path)
    set({
      previewPath: path,
      previewContent: content,
      previewDirty: false,
      pendingDiskContent: null,
      // 移动端：自动切到「正文」面板，确保内容可见；桌面恒并排显示不受影响
      mobilePane: 'preview'
    })
  },

  savePreview: async (content) => {
    const path = get().previewPath
    if (!path) return
    await window.api.project.writeFile(path, content)
    set({ previewContent: content, previewDirty: false, pendingDiskContent: null })
  },

  loadSessions: async () => {
    const sessions = await window.api.agent.listSessions()
    set({ sessions })
  },

  selectSession: async (id) => {
    if (get().running) {
      const ok = window.confirm('当前有任务在运行，切换会话将取消任务，是否继续？')
      if (!ok) return
      await get().cancelRun()
    }
    const session = await window.api.agent.getSession(id)
    set({
      session,
      streamBuffer: '',
      liveToolCalls: [],
      liveSubAgents: [],
      running: false,
      runId: null,
      error: null
    })
  },

  newSession: async () => {
    if (get().running) {
      const ok = window.confirm('当前有任务在运行，新建会话将取消任务，是否继续？')
      if (!ok) return
      await get().cancelRun()
    }
    const session = await window.api.agent.createSession()
    await get().loadSessions()
    set({
      session,
      streamBuffer: '',
      liveToolCalls: [],
      liveSubAgents: [],
      running: false,
      runId: null,
      error: null
    })
  },

  deleteSession: async (id) => {
    if (get().running) {
      const ok = window.confirm('当前有任务在运行，删除会话将取消任务，是否继续？')
      if (!ok) return
      await get().cancelRun()
    }
    await window.api.agent.deleteSession(id)
    const wasCurrent = get().session?.id === id
    await get().loadSessions()
    if (wasCurrent) {
      const rest = get().sessions
      if (rest.length > 0) {
        await get().selectSession(rest[0].id)
      } else {
        await get().newSession()
      }
    }
  },

  loadConfig: async () => {
    const config = await window.api.config.get()
    set({
      config,
      encryptionOk: config.secretsPlaintextWarned === true ? false : true
    })
  },

  saveConfig: async (patch) => {
    const config = await window.api.config.set(patch)
    set({ config })
  },

  importReference: async (input) => {
    const res = await window.api.project.importReference(input)
    await get().loadTree()
    return res
  },

  importNovel: async (input) => {
    const res = await window.api.project.importNovel(input)
    if (res.project) {
      set({
        project: res.project,
        page: 'workspace',
        session: null,
        previewPath: null,
        previewContent: '',
        previewDirty: false,
        pendingDiskContent: null,
        error: null
      })
      await get().loadTree()
      await get().loadSessions()
      if (get().sessions.length === 0) {
        await get().newSession()
      } else {
        await get().selectSession(get().sessions[0].id)
      }
      void get().loadShelf()
    } else {
      const cur = await window.api.project.get()
      if (cur) set({ project: cur })
      await get().loadTree()
    }
    return res
  },

  sendMessage: async (text, mentions) => {
    const session = get().session
    if (!session || get().running) return
    const trimmed = text.trim()
    const paths = (mentions ?? []).map((p) => p.replace(/\\/g, '/').trim()).filter(Boolean)
    if (!trimmed && paths.length === 0) return

    set({
      running: true,
      streamBuffer: '',
      liveToolCalls: [],
      liveSubAgents: [],
      error: null,
      pendingAsk: null
    })

    try {
      const { runId } = await window.api.agent.send(
        session.id,
        trimmed || '请参考我 @ 的文件',
        paths.length ? paths : undefined
      )
      set({ runId })
    } catch (e) {
      set({
        running: false,
        runId: null,
        error: e instanceof Error ? e.message : String(e)
      })
    }
  },

  cancelRun: async () => {
    const runId = get().runId
    if (runId) {
      await window.api.agent.cancel(runId)
    }
  },

  handleAgentEvent: (ev) => {
    const state = get()
    if (
      state.runId &&
      'runId' in ev &&
      ev.runId !== state.runId &&
      ev.type !== 'run_start'
    ) {
      if (ev.type !== 'file_changed') return
    }

    switch (ev.type) {
      case 'run_start':
        set({
          runId: ev.runId,
          running: true,
          streamBuffer: '',
          liveToolCalls: [],
          liveSubAgents: [],
          error: null
        })
        void window.api.agent.getSession(ev.sessionId).then((fresh: SessionData | null) => {
          // 竞态守卫：若用户已切走 session，丢弃旧 run 回灌的 session
          if (fresh && get().session?.id === ev.sessionId) set({ session: fresh })
        })
        break
      case 'text_delta':
        set({ streamBuffer: get().streamBuffer + ev.text })
        break
      case 'tool_start':
        set({
          liveToolCalls: [
            ...get().liveToolCalls,
            { id: ev.id, name: ev.name, args: ev.args, status: 'running' }
          ]
        })
        break
      case 'tool_result':
        set({
          liveToolCalls: get().liveToolCalls.map((t) =>
            t.id === ev.id
              ? {
                  ...t,
                  status: ev.ok ? 'done' : 'error',
                  ok: ev.ok,
                  resultSummary: ev.summary
                }
              : t
          )
        })
        break
      case 'agent_spawn':
        set({
          liveSubAgents: [
            ...get().liveSubAgents,
            {
              id: ev.agentId,
              role: ev.role,
              goal: ev.goal,
              status: 'running',
              phase: ev.phase,
              parallelGroup: ev.parallelGroup,
              taskId: ev.taskId
            }
          ]
        })
        break
      case 'agent_done':
        set({
          liveSubAgents: get().liveSubAgents.map((s) =>
            s.id === ev.agentId
              ? {
                  ...s,
                  status: ev.ok === false || ev.summary.startsWith('失败') ? 'error' : 'done',
                  summary: ev.summary,
                  phase: ev.phase ?? s.phase,
                  parallelGroup: ev.parallelGroup ?? s.parallelGroup,
                  taskId: ev.taskId ?? s.taskId,
                  handoffPath: ev.handoffPath,
                  facts: ev.facts,
                  artifacts: ev.artifacts,
                  risks: ev.risks,
                  next_hooks: ev.next_hooks
                }
              : s
          )
        })
        break
      case 'file_changed': {
        // project 已切走则丢弃过时事件
        if (!get().project?.rootPath) break
        void get().loadTree()
        if (get().previewPath === ev.path) {
          if (get().previewDirty) {
            const readSeq = ++fileChangedSeq
            void window.api.project.readFile(ev.path).then((disk: string) => {
              // 竞态守卫：丢弃旧 readFile 结果
              if (fileChangedSeq !== readSeq) return
              set({ pendingDiskContent: disk })
            })
          } else {
            void get().openFile(ev.path)
          }
        }
        break
      }
      case 'ask_user':
        set({
          pendingAsk: ev.question,
          streamBuffer:
            get().streamBuffer +
            (get().streamBuffer ? '\n\n' : '') +
            `❓ ${ev.question}`
        })
        break
      case 'error':
        set({ error: ev.message })
        break
      case 'done': {
        const doneRoot = get().project?.rootPath
        set({
          running: false,
          runId: null,
          streamBuffer: '',
          liveToolCalls: [],
          liveSubAgents: []
        })
        void (async () => {
          const fresh = await window.api.agent.getSession(ev.sessionId)
          // 竞态守卫：用户切走 session/project 后丢弃旧 done 回灌
          if (fresh && get().session?.id === ev.sessionId) set({ session: fresh })
          if (get().project?.rootPath !== doneRoot) return
          await get().loadSessions()
          await get().loadTree()
        })()
        break
      }
    }
  }
}))

void 0 as unknown as ChatMessage
void 0 as unknown as SubAgentRecord
void 0 as unknown as ToolCallRecord