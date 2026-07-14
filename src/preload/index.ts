import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC } from '../../shared/ipc'
import type { AgentEvent, AppConfig } from '../../shared/types'
import type { SkillPack, SkillStatus } from '../../shared/electron-api'

type CreateInput = {
  parentDir: string
  name: string
  genre?: string
}

type CreateFromBriefInput = {
  brief: string
  genre?: string
  title?: string
}

const api = {
  project: {
    create: (input: CreateInput) => ipcRenderer.invoke(IPC.PROJECT_CREATE, input),
    createFromBrief: (input: CreateFromBriefInput) =>
      ipcRenderer.invoke(IPC.PROJECT_CREATE_FROM_BRIEF, input),
    seedDeck: (input: {
      path: string
      cardCount?: number
      preferLlm?: boolean
      chapterIndexes?: number[]
    }) => ipcRenderer.invoke(IPC.PROJECT_SEED_DECK, input),
    seedIndex: (path: string) => ipcRenderer.invoke(IPC.PROJECT_SEED_INDEX, path),
    seedAnalyze: (input: {
      path: string
      chapterIndexes: number[]
      cardCount?: number
      preferLlm?: boolean
    }) => ipcRenderer.invoke(IPC.PROJECT_SEED_ANALYZE, input),
    createFromCard: (input: {
      card: {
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
      source?: unknown
      analysis?: unknown
      selectedIndexes?: number[]
      attachSourceNotes?: boolean
    }) => ipcRenderer.invoke(IPC.PROJECT_CREATE_FROM_CARD, input),
    open: (dirPath: string) => ipcRenderer.invoke(IPC.PROJECT_OPEN, dirPath),
    close: () => ipcRenderer.invoke(IPC.PROJECT_CLOSE),
    get: () => ipcRenderer.invoke(IPC.PROJECT_GET),
    tree: () => ipcRenderer.invoke(IPC.PROJECT_TREE),
    readFile: (relPath: string) => ipcRenderer.invoke(IPC.PROJECT_READ_FILE, relPath),
    writeFile: (relPath: string, content: string) =>
      ipcRenderer.invoke(IPC.PROJECT_WRITE_FILE, relPath, content),
    listRecent: () => ipcRenderer.invoke(IPC.PROJECT_LIST_RECENT),
    listNovels: () => ipcRenderer.invoke(IPC.PROJECT_LIST_NOVELS),
    deleteNovel: (dirPath: string) => ipcRenderer.invoke(IPC.PROJECT_DELETE_NOVEL, dirPath),
    importReference: (input: { text?: string; filePath?: string; title?: string }) =>
      ipcRenderer.invoke(IPC.PROJECT_IMPORT_REFERENCE, input),
    importNovel: (input: {
      text?: string
      filePath?: string
      title?: string
      genre?: string
      createIfMissing?: boolean
    }) => ipcRenderer.invoke(IPC.PROJECT_IMPORT_NOVEL, input),
    exportBook: () => ipcRenderer.invoke(IPC.PROJECT_EXPORT_BOOK),
    exportVolumes: (opts?: { volumeSize?: number; alsoFull?: boolean }) =>
      ipcRenderer.invoke(IPC.PROJECT_EXPORT_VOLUMES, opts),
    backup: () => ipcRenderer.invoke(IPC.PROJECT_BACKUP),
    exportPackage: () => ipcRenderer.invoke(IPC.PROJECT_EXPORT_PACKAGE),
    importPackage: (input: { filePath: string; allowDifferentProject?: boolean }) =>
      ipcRenderer.invoke(IPC.PROJECT_IMPORT_PACKAGE, input),
    openInFolder: (dirPath?: string) => ipcRenderer.invoke(IPC.PROJECT_OPEN_IN_FOLDER, dirPath)
  },
  config: {
    get: () => ipcRenderer.invoke(IPC.CONFIG_GET),
    set: (patch: Partial<AppConfig>) => ipcRenderer.invoke(IPC.CONFIG_SET, patch),
    test: () => ipcRenderer.invoke(IPC.CONFIG_TEST),
    listModels: () => ipcRenderer.invoke(IPC.CONFIG_LIST_MODELS),
    probeEndpoint: (input: {
      baseUrl: string
      apiKey?: string
      previousModel?: string
      testChat?: boolean
    }) => ipcRenderer.invoke(IPC.CONFIG_PROBE_ENDPOINT, input)
  },
  agent: {
    listSessions: () => ipcRenderer.invoke(IPC.AGENT_LIST_SESSIONS),
    createSession: (title?: string) => ipcRenderer.invoke(IPC.AGENT_CREATE_SESSION, title),
    getSession: (sessionId: string) => ipcRenderer.invoke(IPC.AGENT_GET_SESSION, sessionId),
    deleteSession: (sessionId: string) => ipcRenderer.invoke(IPC.AGENT_DELETE_SESSION, sessionId),
    send: (sessionId: string, content: string, mentions?: string[]) =>
      ipcRenderer.invoke(IPC.AGENT_SEND, sessionId, content, mentions),
    cancel: (runId: string) => ipcRenderer.invoke(IPC.AGENT_CANCEL, runId),
    onEvent: (handler: (event: AgentEvent) => void) => {
      const listener = (_: IpcRendererEvent, event: AgentEvent): void => handler(event)
      ipcRenderer.on(IPC.AGENT_EVENT, listener)
      return () => ipcRenderer.removeListener(IPC.AGENT_EVENT, listener)
    }
  },
  book: {
    status: () => ipcRenderer.invoke(IPC.BOOK_STATUS),
    start: (opts?: {
      targetChapters?: number
      maxChaptersThisCall?: number
      sessionId?: string
    }) => ipcRenderer.invoke(IPC.BOOK_START, opts),
    pause: (reason?: string) => ipcRenderer.invoke(IPC.BOOK_PAUSE, reason),
    resume: (opts?: {
      resetRepair?: boolean
      maxChaptersThisCall?: number
      sessionId?: string
      continueRun?: boolean
    }) => ipcRenderer.invoke(IPC.BOOK_RESUME, opts),
    stop: () => ipcRenderer.invoke(IPC.BOOK_STOP)
  },
  skills: {
    list: (filter?: { status?: SkillStatus | SkillStatus[]; tag?: string; query?: string }) =>
      ipcRenderer.invoke(IPC.SKILLS_LIST, filter),
    get: (id: string) => ipcRenderer.invoke(IPC.SKILLS_GET, id),
    create: (input: {
      id: string
      title?: string
      tags?: string[]
      when?: string
      body: string
      status?: SkillStatus
    }) => ipcRenderer.invoke(IPC.SKILLS_CREATE, input),
    update: (input: {
      id: string
      body?: string
      title?: string
      tags?: string[]
      when?: string
      status?: SkillStatus
      bumpVersion?: boolean
    }) => ipcRenderer.invoke(IPC.SKILLS_UPDATE, input),
    evolve: (input: { skillId: string; reason: string; extraContext?: string }) =>
      ipcRenderer.invoke(IPC.SKILLS_EVOLVE, input),
    rate: (input: {
      skillId: string
      rating: 'up' | 'down'
      comment?: string
      autoEvolve?: boolean
    }) => ipcRenderer.invoke(IPC.SKILLS_RATE, input),
    rollback: (id: string, toVersion?: number) =>
      ipcRenderer.invoke(IPC.SKILLS_ROLLBACK, id, toVersion),
    upgradeStale: (opts?: { max?: number; reason?: string }) =>
      ipcRenderer.invoke(IPC.SKILLS_UPGRADE_STALE, opts),
    history: (id: string) => ipcRenderer.invoke(IPC.SKILLS_HISTORY, id),
    duplicate: (id: string, newId?: string) => ipcRenderer.invoke(IPC.SKILLS_DUPLICATE, id, newId),
    exportPack: (ids?: string[]) => ipcRenderer.invoke(IPC.SKILLS_EXPORT_PACK, ids),
    importPack: (input: { pack?: SkillPack; text?: string; overwrite?: boolean }) =>
      ipcRenderer.invoke(IPC.SKILLS_IMPORT_PACK, input),
    setStatus: (id: string, status: SkillStatus) =>
      ipcRenderer.invoke(IPC.SKILLS_SET_STATUS, id, status)
  },
  meme: {
    list: (filter?: { status?: string; query?: string }) =>
      ipcRenderer.invoke(IPC.MEME_LIST, filter),
    fetch: (input?: { query?: string; maxResults?: number; genreHint?: string }) =>
      ipcRenderer.invoke(IPC.MEME_FETCH, input),
    add: (input: {
      tag: string
      summary: string
      fuseHint?: string
      tags?: string[]
      score?: number
      status?: string
    }) => ipcRenderer.invoke(IPC.MEME_ADD, input),
    update: (input: {
      id: string
      status: string
      score?: number
      fuseHint?: string
      usedAtChapter?: string
      notes?: string
      tag?: string
      summary?: string
    }) => ipcRenderer.invoke(IPC.MEME_UPDATE, input),
    remove: (id: string) => ipcRenderer.invoke(IPC.MEME_REMOVE, id),
    removeMany: (ids: string[]) => ipcRenderer.invoke(IPC.MEME_REMOVE_MANY, ids),
    pick: (input?: {
      n?: number
      queryHints?: string
      chapterId?: string
      includeUsed?: boolean
    }) => ipcRenderer.invoke(IPC.MEME_PICK, input)
  },
  dialog: {
    openDir: () => ipcRenderer.invoke(IPC.DIALOG_OPEN_DIR),
    saveDir: () => ipcRenderer.invoke(IPC.DIALOG_SAVE_DIR),
    openFile: (filters?: Array<{ name: string; extensions: string[] }>) =>
      ipcRenderer.invoke(IPC.DIALOG_OPEN_FILE, filters)
  }
}

contextBridge.exposeInMainWorld('api', api)