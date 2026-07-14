import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'path'
import { IPC } from '../../shared/ipc'
import type { AgentEvent, AppConfig } from '../../shared/types'
import type { SkillPack, SkillStatus } from '../../shared/electron-api'
import { createElectronPlatform, setPlatform } from './platform'
import { setProjectIO } from '@shared/services/projectIO'
import { setSha256Impl } from '@shared/core/hash'
import { setHttpFetchOverride } from '@shared/services/webFetch'
import { NodeProjectIO } from './services/platform/nodeProjectIO'
import { injectDesktopSharedHosts } from './services/platform/injectDesktopHosts'
import { getConfigMasked, setConfig } from './services/configService'
import {
  backupProject,
  closeProject,
  createNovelFromBrief,
  createProject,
  deleteNovelProject,
  exportBook,
  exportBookByVolumes,
  getCurrentProject,
  getProjectTree,
  listNovels,
  openProject,
  readProjectFile,
  writeProjectFile
} from './services/projectService'
import {
  importReferenceFile,
  importReferenceText
} from './services/reference'
import { importNovelFile, importNovelText } from './services/novelImport'
import {
  exportCurrentProjectPackage,
  importCurrentProjectPackage
} from './services/projectPackage'
import {
  analyzeSelectedChapters,
  createProjectFromCard,
  drawOpenBookCards,
  indexNovelSource,
  type OpenBookCard,
  type NovelSourceMeta,
  type SeedAnalysis
} from './services/seedDeck'
import { testConnection, listModels, probeEndpoint } from './services/llm/client'
import {
  createSession,
  deleteSession,
  getSession,
  listSessions
} from './services/agent/session'
import { abortAllRuns, cancelRun, startChatTurn } from './services/agent/runtime'
import {
  buildAutoWritePrompt,
  getBookRunView,
  pauseBookFromUi,
  resumeBookFromUi
} from './services/bookControl'
import {
  createSkill,
  duplicateSkill,
  evolveSkill,
  exportSkillPack,
  getSkill,
  importSkillPack,
  listSkillHistory,
  listSkills,
  rateSkill,
  rollbackSkill,
  setSkillStatus,
  updateSkill,
  upgradeStaleSkills
} from './services/agent/skills'
import {
  addMeme,
  getMemeBankView,
  pickMemes,
  removeMeme,
  removeMemes,
  trendFetch,
  updateMemeStatus,
  type MemeStatus
} from './services/trend'

const isDev = !app.isPackaged

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    // 允许缩到手机逻辑宽，便于桌面验收窄屏壳；正式桌面仍默认大窗
    minWidth: 360,
    minHeight: 560,
    show: false,
    title: '小说 Agent',
    backgroundColor: '#12141a',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  win.on('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

function broadcast(event: AgentEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IPC.AGENT_EVENT, event)
  }
}

function requireProject(): void {
  if (!getCurrentProject()) throw new Error('请先打开小说项目')
}

function registerIpc(): void {
  // 注册前 removeHandler：避免二次注册（HMR / 重启）抛 "Attempted to register a second handler" 让 IPC 崩盘
  for (const ch of Object.values(IPC)) {
    ipcMain.removeHandler(ch)
  }

  ipcMain.handle(
    IPC.PROJECT_CREATE,
    async (_e, input: { parentDir: string; name: string; genre?: string }) => {
      return createProject(input.parentDir, input.name, input.genre)
    }
  )

  ipcMain.handle(
    IPC.PROJECT_CREATE_FROM_BRIEF,
    async (_e, input: { brief: string; genre?: string; title?: string }) => {
      return createNovelFromBrief(input)
    }
  )

  ipcMain.handle(
    IPC.PROJECT_SEED_DECK,
    async (
      _e,
      input: {
        path: string
        cardCount?: number
        preferLlm?: boolean
        chapterIndexes?: number[]
      }
    ) => {
      return drawOpenBookCards({
        path: input.path,
        cardCount: input.cardCount,
        preferLlm: input.preferLlm,
        chapterIndexes: input.chapterIndexes
      })
    }
  )

  ipcMain.handle(IPC.PROJECT_SEED_INDEX, async (_e, path: string) => {
    return indexNovelSource(path)
  })

  ipcMain.handle(
    IPC.PROJECT_SEED_ANALYZE,
    async (
      _e,
      input: {
        path: string
        chapterIndexes: number[]
        cardCount?: number
        preferLlm?: boolean
      }
    ) => {
      return analyzeSelectedChapters({
        path: input.path,
        chapterIndexes: input.chapterIndexes ?? [],
        cardCount: input.cardCount,
        preferLlm: input.preferLlm
      })
    }
  )

  ipcMain.handle(
    IPC.PROJECT_CREATE_FROM_CARD,
    async (
      _e,
      input: {
        card: OpenBookCard
        source?: NovelSourceMeta
        analysis?: SeedAnalysis
        selectedIndexes?: number[]
        attachSourceNotes?: boolean
      }
    ) => {
      return createProjectFromCard({
        card: input.card,
        source: input.source,
        analysis: input.analysis,
        selectedIndexes: input.selectedIndexes,
        attachSourceNotes: input.attachSourceNotes
      })
    }
  )

  ipcMain.handle(IPC.PROJECT_OPEN, async (_e, dirPath: string) => openProject(dirPath))
  ipcMain.handle(IPC.PROJECT_CLOSE, async () => {
    closeProject()
    return { ok: true as const }
  })
  ipcMain.handle(IPC.PROJECT_GET, async () => getCurrentProject())
  ipcMain.handle(IPC.PROJECT_TREE, async () => (getCurrentProject() ? getProjectTree() : []))
  // 文件不存在属正常业务分支（如未 import 参考书时 references/style_profile.md 缺失），
  // 不能让它在主进程侧抛 throw → 触发 Electron replyWithError → 写 IPC 管道 → EPIPE。
  // 返回空串与 renderer safeRead 的 empty 兜底语义相容（下游均做 .includes 等字符串运算）。
  ipcMain.handle(
    IPC.PROJECT_READ_FILE,
    async (_e, relPath: string) => {
      try {
        return readProjectFile(relPath)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (/文件不存在|ENOENT/i.test(msg)) return ''
        throw e
      }
    }
  )
  ipcMain.handle(IPC.PROJECT_WRITE_FILE, async (_e, relPath: string, content: string) => {
    writeProjectFile(relPath, content)
  })
  ipcMain.handle(IPC.PROJECT_LIST_RECENT, async () => getConfigMasked().recentProjects)
  ipcMain.handle(IPC.PROJECT_LIST_NOVELS, async () => listNovels())
  ipcMain.handle(IPC.PROJECT_DELETE_NOVEL, async (_e, dirPath: string) =>
    deleteNovelProject(dirPath)
  )

  ipcMain.handle(IPC.PROJECT_EXPORT_BOOK, async () => {
    requireProject()
    return exportBook()
  })

  ipcMain.handle(
    IPC.PROJECT_EXPORT_VOLUMES,
    async (_e, opts?: { volumeSize?: number; alsoFull?: boolean }) => {
      requireProject()
      return exportBookByVolumes(opts)
    }
  )

  ipcMain.handle(IPC.PROJECT_BACKUP, async () => {
    requireProject()
    return backupProject()
  })

  ipcMain.handle(IPC.PROJECT_EXPORT_PACKAGE, async () => {
    requireProject()
    return exportCurrentProjectPackage()
  })

  ipcMain.handle(
    IPC.PROJECT_IMPORT_PACKAGE,
    async (_e, input: { filePath: string; allowDifferentProject?: boolean }) => {
      requireProject()
      return importCurrentProjectPackage(input)
    }
  )

  ipcMain.handle(IPC.PROJECT_OPEN_IN_FOLDER, async (_e, dirPath?: string) => {
    const target = (dirPath ?? getCurrentProject()?.rootPath ?? '').trim()
    if (!target) throw new Error('无可用路径')
    const err = await shell.openPath(target)
    if (err) {
      try {
        shell.showItemInFolder(target)
      } catch {
        throw new Error(err)
      }
    }
    return { ok: true as const, path: target }
  })

  ipcMain.handle(
    IPC.PROJECT_IMPORT_REFERENCE,
    async (
      _e,
      input: { text?: string; filePath?: string; title?: string }
    ) => {
      requireProject()
      const result = input.filePath
        ? importReferenceFile(input.filePath, input.title)
        : importReferenceText({ text: input.text ?? '', title: input.title })
      return {
        title: result.meta.title,
        totalChars: result.meta.totalChars,
        parts: result.meta.parts.length,
        files: result.files
      }
    }
  )

  ipcMain.handle(
    IPC.PROJECT_IMPORT_NOVEL,
    async (
      _e,
      input: {
        text?: string
        filePath?: string
        title?: string
        genre?: string
        createIfMissing?: boolean
      }
    ) => {
      const createIfMissing = input.createIfMissing !== false
      const result = input.filePath
        ? importNovelFile(input.filePath, {
            title: input.title,
            genre: input.genre,
            createIfMissing
          })
        : importNovelText({
            text: input.text ?? '',
            title: input.title,
            genre: input.genre,
            createIfMissing,
            source: 'paste'
          })
      return {
        title: result.title,
        chapterCount: result.chapterCount,
        totalChars: result.totalChars,
        message: result.message,
        reportPath: result.reportPath,
        files: result.files,
        singleFileFallback: result.singleFileFallback,
        project: result.project
      }
    }
  )

  ipcMain.handle(IPC.CONFIG_GET, async () => getConfigMasked())
  ipcMain.handle(IPC.CONFIG_SET, async (_e, patch: Partial<AppConfig>) => setConfig(patch))
  ipcMain.handle(IPC.CONFIG_TEST, async () => testConnection())
  ipcMain.handle(IPC.CONFIG_LIST_MODELS, async () => listModels())
  ipcMain.handle(
    IPC.CONFIG_PROBE_ENDPOINT,
    async (
      _e,
      input: { baseUrl: string; apiKey?: string; previousModel?: string; testChat?: boolean }
    ) => probeEndpoint(input)
  )

  ipcMain.handle(IPC.AGENT_LIST_SESSIONS, async () =>
    getCurrentProject() ? listSessions() : []
  )
  ipcMain.handle(IPC.AGENT_CREATE_SESSION, async (_e, title?: string) => createSession(title))
  ipcMain.handle(IPC.AGENT_GET_SESSION, async (_e, sessionId: string) => getSession(sessionId))
  ipcMain.handle(IPC.AGENT_DELETE_SESSION, async (_e, sessionId: string) => deleteSession(sessionId))
  ipcMain.handle(
    IPC.AGENT_SEND,
    async (_e, sessionId: string, content: string, mentions?: string[]) => {
      const proj = getCurrentProject()
      if (!proj) throw new Error('请先打开小说项目')
      return startChatTurn({
        sessionId,
        userText: content,
        projectKey: proj.rootPath,
        mentions: Array.isArray(mentions) ? mentions : undefined,
        emit: broadcast
      })
    }
  )
  ipcMain.handle(IPC.AGENT_CANCEL, async (_e, runId: string) => {
    cancelRun(runId)
  })

  // —— 写书控制条 ——
  ipcMain.handle(IPC.BOOK_STATUS, async () => {
    requireProject()
    return getBookRunView()
  })

  ipcMain.handle(
    IPC.BOOK_START,
    async (
      _e,
      opts?: {
        targetChapters?: number
        maxChaptersThisCall?: number
        sessionId?: string
      }
    ) => {
      requireProject()
      const proj = getCurrentProject()!
      const sessions = listSessions()
      let sessionId = opts?.sessionId?.trim() || ''
      if (!sessionId || !getSession(sessionId)) {
        sessionId = sessions[0]?.id || createSession('全书写书').id
      }
      const prompt = buildAutoWritePrompt({
        targetChapters: opts?.targetChapters,
        maxChaptersThisCall: opts?.maxChaptersThisCall ?? 5,
        resume: false
      })
      const { runId } = await startChatTurn({
        sessionId,
        userText: prompt,
        projectKey: proj.rootPath,
        emit: broadcast
      })
      return {
        runId,
        status: getBookRunView(),
        message: '已下发 auto_write_book 指令'
      }
    }
  )

  ipcMain.handle(IPC.BOOK_PAUSE, async (_e, reason?: string) => {
    requireProject()
    const before = getBookRunView()
    pauseBookFromUi(reason)
    // 打断当前 agent 循环，使 pause 即时生效（下一章边界也会再读盘）
    if (before.agentRunId) cancelRun(before.agentRunId)
    return getBookRunView()
  })

  ipcMain.handle(
    IPC.BOOK_RESUME,
    async (
      _e,
      opts?: {
        resetRepair?: boolean
        maxChaptersThisCall?: number
        sessionId?: string
        continueRun?: boolean
      }
    ) => {
      requireProject()
      const statusOnly = resumeBookFromUi({ resetRepair: opts?.resetRepair })
      // continueRun 默认 true：恢复后立刻再发 agent 继续写
      if (opts?.continueRun === false) return statusOnly

      const proj = getCurrentProject()!
      const sessions = listSessions()
      let sessionId = opts?.sessionId?.trim() || ''
      if (!sessionId || !getSession(sessionId)) {
        sessionId = sessions[0]?.id || createSession('全书写书').id
      }
      const prompt = buildAutoWritePrompt({
        maxChaptersThisCall: opts?.maxChaptersThisCall ?? 5,
        resume: true,
        resetRepair: opts?.resetRepair
      })
      const { runId } = await startChatTurn({
        sessionId,
        userText: prompt,
        projectKey: proj.rootPath,
        emit: broadcast
      })
      return {
        runId,
        status: getBookRunView(),
        message: '已 resume 并下发继续写书指令'
      }
    }
  )

  ipcMain.handle(IPC.BOOK_STOP, async () => {
    requireProject()
    const view = getBookRunView()
    if (view.agentRunId) cancelRun(view.agentRunId)
    pauseBookFromUi('用户停止写书')
    return getBookRunView()
  })

  // —— Skills 管理 ——
  ipcMain.handle(
    IPC.SKILLS_LIST,
    async (
      _e,
      filter?: { status?: SkillStatus | SkillStatus[]; tag?: string; query?: string }
    ) => {
      if (!getCurrentProject()) return []
      return listSkills(filter)
    }
  )
  ipcMain.handle(IPC.SKILLS_GET, async (_e, id: string) => {
    if (!getCurrentProject()) return null
    return getSkill(id)
  })
  ipcMain.handle(
    IPC.SKILLS_CREATE,
    async (
      _e,
      input: {
        id: string
        title?: string
        tags?: string[]
        when?: string
        body: string
        status?: SkillStatus
      }
    ) => {
      requireProject()
      return createSkill(input)
    }
  )
  ipcMain.handle(
    IPC.SKILLS_UPDATE,
    async (
      _e,
      input: {
        id: string
        body?: string
        title?: string
        tags?: string[]
        when?: string
        status?: SkillStatus
        bumpVersion?: boolean
      }
    ) => {
      requireProject()
      return updateSkill(input)
    }
  )
  ipcMain.handle(
    IPC.SKILLS_EVOLVE,
    async (_e, input: { skillId: string; reason: string; extraContext?: string }) => {
      requireProject()
      return evolveSkill(input)
    }
  )
  ipcMain.handle(
    IPC.SKILLS_RATE,
    async (
      _e,
      input: {
        skillId: string
        rating: 'up' | 'down'
        comment?: string
        autoEvolve?: boolean
      }
    ) => {
      requireProject()
      const rated = rateSkill({
        skillId: input.skillId,
        rating: input.rating,
        comment: input.comment
      })
      if (rated.ok && rated.shouldEvolve && input.autoEvolve !== false && input.rating === 'down') {
        const evolved = await evolveSkill({
          skillId: input.skillId,
          reason: input.comment?.trim() || '用户点踩，自动进化规程'
        })
        return {
          ...evolved,
          message: `${rated.message}\n${evolved.message}`,
          shouldEvolve: true,
          filesChanged: [...(rated.filesChanged ?? []), ...(evolved.filesChanged ?? [])]
        }
      }
      return rated
    }
  )
  ipcMain.handle(IPC.SKILLS_ROLLBACK, async (_e, id: string, toVersion?: number) => {
    requireProject()
    return rollbackSkill(id, toVersion)
  })
  ipcMain.handle(
    IPC.SKILLS_UPGRADE_STALE,
    async (_e, opts?: { max?: number; reason?: string }) => {
      requireProject()
      return upgradeStaleSkills(opts)
    }
  )
  ipcMain.handle(IPC.SKILLS_HISTORY, async (_e, id: string) => {
    if (!getCurrentProject()) return []
    return listSkillHistory(id)
  })
  ipcMain.handle(IPC.SKILLS_DUPLICATE, async (_e, id: string, newId?: string) => {
    requireProject()
    return duplicateSkill(id, newId)
  })
  ipcMain.handle(IPC.SKILLS_EXPORT_PACK, async (_e, ids?: string[]) => {
    requireProject()
    return exportSkillPack(ids)
  })
  ipcMain.handle(
    IPC.SKILLS_IMPORT_PACK,
    async (_e, input: { pack?: SkillPack; text?: string; overwrite?: boolean }) => {
      requireProject()
      return importSkillPack(input)
    }
  )
  ipcMain.handle(IPC.SKILLS_SET_STATUS, async (_e, id: string, status: SkillStatus) => {
    requireProject()
    return setSkillStatus(id, status)
  })

  // —— 热梗库（state/meme_bank.yaml）——
  ipcMain.handle(
    IPC.MEME_LIST,
    async (_e, filter?: { status?: MemeStatus | 'all'; query?: string }) => {
      if (!getCurrentProject()) {
        return {
          bank: { version: 1 as const, updatedAt: '', memes: [] },
          memes: [],
          counts: { all: 0, candidate: 0, approved: 0, used: 0, rejected: 0, stale: 0 }
        }
      }
      return getMemeBankView(filter)
    }
  )
  ipcMain.handle(
    IPC.MEME_FETCH,
    async (_e, input?: { query?: string; maxResults?: number; genreHint?: string }) => {
      requireProject()
      return trendFetch(input)
    }
  )
  ipcMain.handle(
    IPC.MEME_ADD,
    async (
      _e,
      input: {
        tag: string
        summary: string
        fuseHint?: string
        tags?: string[]
        score?: number
        status?: MemeStatus
      }
    ) => {
      requireProject()
      return addMeme(input)
    }
  )
  ipcMain.handle(
    IPC.MEME_UPDATE,
    async (
      _e,
      input: {
        id: string
        status: MemeStatus
        score?: number
        fuseHint?: string
        usedAtChapter?: string
        notes?: string
        tag?: string
        summary?: string
      }
    ) => {
      requireProject()
      const { id, status, ...extra } = input
      return updateMemeStatus(id, status, extra)
    }
  )
  ipcMain.handle(IPC.MEME_REMOVE, async (_e, id: string) => {
    requireProject()
    return removeMeme(id)
  })
  ipcMain.handle(IPC.MEME_REMOVE_MANY, async (_e, ids: string[]) => {
    requireProject()
    return removeMemes(ids)
  })
  ipcMain.handle(
    IPC.MEME_PICK,
    async (
      _e,
      input?: { n?: number; queryHints?: string; chapterId?: string; includeUsed?: boolean }
    ) => {
      requireProject()
      return pickMemes(input)
    }
  )

  ipcMain.handle(IPC.DIALOG_OPEN_DIR, async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.DIALOG_SAVE_DIR, async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  ipcMain.handle(
    IPC.DIALOG_OPEN_FILE,
    async (_e, filters?: Array<{ name: string; extensions: string[] }>) => {
      const res = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: filters ?? [
          { name: '文本', extensions: ['txt', 'md', 'text'] },
          { name: '全部', extensions: ['*'] }
        ]
      })
      return res.canceled ? null : (res.filePaths[0] ?? null)
    }
  )
}

app.whenReady().then(() => {
  // 必须在任何 service 读配置/路径之前注入
  setPlatform(createElectronPlatform())
  // 注入共享 IO 后端，让 shared/services 纯逻辑可在桌面运行
  setProjectIO(new NodeProjectIO())
  // Continuity / Skills 宿主（config + LLM + 门禁扩展）
  injectDesktopSharedHosts()
  // 桌面用 node:crypto 做同步 sha256，比纯 JS 快约 50 倍
  setSha256Impl((data) => require('crypto').createHash('sha256').update(data).digest('hex'))
  // 桌面优先 Electron net.fetch（系统代理），不注入则 webFetch 走全局 fetch
  try {
    const { net } = require('electron')
    setHttpFetchOverride((url, init) => net.fetch(url, init))
  } catch {
    /* 非 Electron 环境 */
  }
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.xxs.novel-agent')
  }
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // 退出前 abort 所有活跃 run，释放锁，避免半途脏文件残留
  abortAllRuns()
  if (process.platform !== 'darwin') app.quit()
})

// —— 进程级守卫：吞掉 IPC 回写管道断开时 Electron 自己产生的 EPIPE 噪声 ——
// 触发链：ipcMain.handle 抛异常 → Electron replyWithError 序列化回 renderer →
// renderer 端管道已断（HMR 重载 / 窗口关闭瞬间）→ console.error 再写同一管道 → EPIPE
// 该错误不影响业务， renderer 侧 ipcRenderer.invoke 会正常 reject，无需崩溃弹窗。
function isEpipe(e: unknown): boolean {
  if (!(e instanceof Error)) return false
  return /EPIPE/i.test(e.message) || (e as NodeJS.ErrnoException).code === 'EPIPE'
}
process.on('uncaughtException', (e) => {
  if (isEpipe(e)) return
  // 非 EPIPE：仍照 Electron 默认行为冒泡，避免掩盖真实 bug
  throw e
})
process.on('unhandledRejection', (e) => {
  if (isEpipe(e)) return
  // 其余未处理 rejection 仅记录，不崩主进程
  console.error('[unhandledRejection]', e)
})