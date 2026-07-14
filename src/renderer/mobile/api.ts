/**
 * Android/Capacitor 侧 window.api 实现。
 * 与桌面 Electron preload 同构；数据落在应用私有 Directory.Data。
 * Agent：OpenAI 兼容 chat + 本地文件/技能/热梗工具；章节提交走共享完整门禁。
 * 连写：持久化状态下串行写 N 章，后续由共享 BookRunner 接管完整恢复。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { Dialog } from '@capacitor/dialog'
import YAML from 'yaml'
import type {
  BookRunView,
  BookStartResult,
  ElectronAPI,
  NovelSourceMeta,
  OpenBookCard,
  SeedAnalysis,
  SeedAnalyzeResult,
  SeedIndexResult
} from '@shared/electron-api'
import type {
  AgentEvent,
  AppConfig,
  ChatMessage,
  FileTreeNode,
  NovelProjectMeta,
  NovelShelfItem,
  ProviderConfig,
  SessionData,
  SessionMeta
} from '@shared/types'
import { DEFAULT_APP_CONFIG } from '@shared/types'
import {
  mfsExists,
  mfsJoin,
  mfsMkdir,
  mfsReadText,
  mfsReaddir,
  mfsRm,
  mfsStat,
  mfsWriteDocuments,
  mfsWriteText,
  clearDirCache
} from './fs'
import {
  getPicked,
  isMobilePickPath,
  pickProjectPackage,
  pickTextFile,
  pickTextFolder,
  releasePicked,
  shareOrDownloadBytes,
  shareOrDownloadText,
  base64ToBytes
} from './pickFile'
import {
  extractChapterBodies,
  formatChapterId,
  guessTitleFromText,
  indexNovelText,
  normalizeNovelText,
  splitNovelChapters
} from './novelText'
import {
  memeHintsForPrompt,
  mobileMemeAdd,
  mobileMemeFetch,
  mobileMemeList,
  mobileMemePick,
  mobileMemeRemove,
  mobileMemeRemoveMany,
  mobileMemeUpdate
} from './memeStore'
import { setProjectIO, getProjectIO } from '@shared/services/projectIO'
import { commitChapter, hydrateSharedContinuity } from '@shared/continuity'
import type { ChapterBlueprint } from '@shared/continuity'
import {
  createProjectPackage,
  importProjectPackage,
  parseProjectPackage,
  PROJECT_PACKAGE_EXTENSION
} from '@shared/projectPackage'
import { MfsProjectIO } from './mfsProjectIO'
import {
  injectMobileSharedHosts,
  refreshMobileStyleHints,
  clearMobileStyleHints
} from './injectHosts'
import {
  listSkills as sharedListSkills,
  getSkill as sharedGetSkill,
  createSkill as sharedCreateSkill,
  updateSkill as sharedUpdateSkill,
  evolveSkill as sharedEvolveSkill,
  rateSkill as sharedRateSkill,
  rollbackSkill as sharedRollbackSkill,
  upgradeStaleSkills as sharedUpgradeStaleSkills,
  listSkillHistory as sharedListSkillHistory,
  duplicateSkill as sharedDuplicateSkill,
  exportSkillPack as sharedExportSkillPack,
  importSkillPack as sharedImportSkillPack,
  setSkillStatus as sharedSetSkillStatus,
  matchSkills as sharedMatchSkills,
  initProjectSkills as sharedInitProjectSkills,
  resetSkillsBootstrap
} from '@shared/agent/skills'
import {
  MAX_AGENT_STEPS,
  MOBILE_AGENT_FETCH_TIMEOUT_MS,
  MOBILE_JSON_FETCH_TIMEOUT_MS,
  BOOK_TURN_WAIT_MS,
  BOOK_POLL_TICK_MS
} from '@shared/core/constants'
import {
  buildEndpointCandidates,
  FALLBACK_PROBE_MODELS,
  parseModelsPayload,
  pickPreferredModel
} from '@shared/llm/endpointProbe'

const CONFIG_KEY = 'app-config-v1'
const SECRETS_KEY = 'secrets-v1'
const NOVELS = 'novels'

type SecretMap = Record<string, string>
type Emit = (e: AgentEvent) => void

let current: NovelProjectMeta | null = null
const listeners = new Set<Emit>()
const abortByRun = new Map<string, AbortController>()

/** 手机连写状态（内存 + 可选落盘 book_run.json） */
type MobileBookState = {
  status: BookRunView['status']
  currentChapterId: string
  targetChapters: number
  written: number
  repairAttempt: number
  maxRepairPerChapter: number
  lastMessage?: string
  lastError?: string
  runId?: string
  agentBusy: boolean
  agentRunId: string | null
  sessionId?: string
  maxChaptersThisCall: number
  pauseRequested: boolean
  stopRequested: boolean
  updatedAt: string
}

let bookState: MobileBookState = {
  status: 'idle',
  currentChapterId: '',
  targetChapters: 0,
  written: 0,
  repairAttempt: 0,
  maxRepairPerChapter: 2,
  agentBusy: false,
  agentRunId: null,
  maxChaptersThisCall: 5,
  pauseRequested: false,
  stopRequested: false,
  updatedAt: new Date().toISOString()
}

function emit(e: AgentEvent): void {
  for (const l of listeners) {
    try {
      l(e)
    } catch {
      /* ignore */
    }
  }
}

function uid(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

function safeName(raw: string): string {
  let name = raw
    .replace(/[<>:"|?*\\/]/g, '')
    .replace(/\s+/g, '')
    .slice(0, 24)
  if (!name) name = `未命名小说_${new Date().toISOString().slice(0, 10)}`
  return name
}

async function loadSecrets(): Promise<SecretMap> {
  const { value } = await Preferences.get({ key: SECRETS_KEY })
  if (!value) return {}
  try {
    return JSON.parse(value) as SecretMap
  } catch {
    return {}
  }
}

async function saveSecrets(s: SecretMap): Promise<void> {
  await Preferences.set({ key: SECRETS_KEY, value: JSON.stringify(s) })
}

async function loadConfigRaw(): Promise<AppConfig> {
  const { value } = await Preferences.get({ key: CONFIG_KEY })
  if (!value) return structuredClone(DEFAULT_APP_CONFIG)
  try {
    const parsed = JSON.parse(value) as AppConfig
    // 保留用户 providers；空则回退默认空白槽（不再自动塞预设）
    const providers =
      parsed.providers?.length
        ? parsed.providers
        : structuredClone(DEFAULT_APP_CONFIG.providers)
    return {
      ...DEFAULT_APP_CONFIG,
      ...parsed,
      providers,
      agents: { ...DEFAULT_APP_CONFIG.agents, ...parsed.agents }
    }
  } catch {
    return structuredClone(DEFAULT_APP_CONFIG)
  }
}

async function saveConfigRaw(cfg: AppConfig): Promise<void> {
  const toSave: AppConfig = {
    ...cfg,
    providers: cfg.providers.map((p) => ({ ...p, apiKey: '' })),
    webSearchApiKey: ''
  }
  await Preferences.set({ key: CONFIG_KEY, value: JSON.stringify(toSave) })
}

async function getConfigMasked(): Promise<AppConfig> {
  const cfg = await loadConfigRaw()
  const secrets = await loadSecrets()
  return {
    ...cfg,
    providers: cfg.providers.map((p) => ({
      ...p,
      apiKey: secrets[p.id] ? '***' : ''
    })),
    webSearchApiKey: secrets['webSearchApiKey'] ? '***' : ''
  }
}

async function getConfigInternal(): Promise<AppConfig> {
  const cfg = await loadConfigRaw()
  const secrets = await loadSecrets()
  return {
    ...cfg,
    providers: cfg.providers.map((p) => ({
      ...p,
      apiKey: secrets[p.id] ?? ''
    })),
    webSearchApiKey: secrets['webSearchApiKey'] ?? cfg.webSearchApiKey ?? ''
  }
}

async function setConfig(patch: Partial<AppConfig>): Promise<AppConfig> {
  const currentCfg = await loadConfigRaw()
  const secrets = await loadSecrets()
  let providers = currentCfg.providers
  if (patch.providers) {
    providers = patch.providers.map((p) => {
      if (p.apiKey && p.apiKey !== '***') secrets[p.id] = p.apiKey
      return { ...p, apiKey: '' }
    })
  }
  if (patch.webSearchApiKey && patch.webSearchApiKey !== '***') {
    secrets['webSearchApiKey'] = patch.webSearchApiKey
  }
  const next: AppConfig = {
    ...currentCfg,
    ...patch,
    providers,
    agents: patch.agents ? { ...currentCfg.agents, ...patch.agents } : currentCfg.agents,
    recentProjects: patch.recentProjects ?? currentCfg.recentProjects,
    webSearchApiKey: ''
  }
  await saveSecrets(secrets)
  await saveConfigRaw(next)
  return getConfigMasked()
}

function explainFetchFailure(baseUrl: string, err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  const lower = raw.toLowerCase()
  const host = (() => {
    try {
      return new URL(baseUrl).hostname
    } catch {
      return ''
    }
  })()
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return (
      'Failed to fetch：Base URL 指向手机本机（localhost），' +
      '手机上的「本机」不是你的电脑。请改成电脑局域网 IP，例如 http://192.168.x.x:端口/v1'
    )
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('cleartext')) {
    return (
      `${raw}。常见原因：① API 地址不可达（局域网 IP/端口/防火墙）；` +
      `② 用了电脑上的 localhost；③ 仅 HTTP 时需允许明文流量（本包已开启）。` +
      `请确认手机浏览器能打开同一 Base URL。`
    )
  }
  return raw
}

async function testConnection(): Promise<{ ok: boolean; message: string }> {
  try {
    const cfg = await getConfigInternal()
    const p = cfg.providers.find((x) => x.id === cfg.activeProviderId) ?? cfg.providers[0]
    if (!p?.baseUrl) return { ok: false, message: '未配置 Base URL' }
    if (!p.apiKey) return { ok: false, message: '未配置 API Key' }
    // 与桌面一致：走 chat/completions 探活（/models 部分中转不实现）
    const url = `${p.baseUrl.replace(/\/$/, '')}/chat/completions`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${p.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: p.defaultModel,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 5
      }),
      signal: AbortSignal.timeout(p.timeoutMs || 15000)
    })
    if (!res.ok) {
      const t = await res.text().catch(() => '')
      return { ok: false, message: `HTTP ${res.status}${t ? `: ${t.slice(0, 120)}` : ''}` }
    }
    return { ok: true, message: `${p.name} · ${p.defaultModel}` }
  } catch (e) {
    const cfg = await getConfigInternal().catch(() => null)
    const p = cfg?.providers.find((x) => x.id === cfg.activeProviderId) ?? cfg?.providers[0]
    return {
      ok: false,
      message: explainFetchFailure(p?.baseUrl || '', e)
    }
  }
}

/**
 * 手机版拉取 /models：裸 fetch GET {baseUrl}/models。
 * 失败返回空数组与原因，UI 仍允许手输——对应「自动获取模型」按钮。
 */
async function listModelsMobile(): Promise<{
  ok: boolean
  models: string[]
  message: string
}> {
  try {
    const cfg = await getConfigInternal()
    const p = cfg.providers.find((x) => x.id === cfg.activeProviderId) ?? cfg.providers[0]
    if (!p?.baseUrl) return { ok: false, models: [], message: '未配置 Base URL' }
    if (!p.apiKey) return { ok: false, models: [], message: '未配置 API Key' }
    const url = `${p.baseUrl.replace(/\/$/, '')}/models`
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${p.apiKey}`,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(Math.min(p.timeoutMs || 15000, 15000))
    })
    if (!res.ok) {
      const t = await res.text().catch(() => '')
      return { ok: false, models: [], message: `HTTP ${res.status}${t ? `: ${t.slice(0, 120)}` : ''}` }
    }
    const data = (await res.json()) as { data?: Array<{ id?: string }> }
    const ids = Array.isArray(data?.data)
      ? data.data.map((m) => m.id).filter((x): x is string => typeof x === 'string' && !!x)
      : []
    if (!ids.length) return { ok: false, models: [], message: 'Provider 返回空列表' }
    ids.sort()
    return { ok: true, models: ids, message: `已获取 ${ids.length} 个模型` }
  } catch (e) {
    return {
      ok: false,
      models: [],
      message: e instanceof Error ? e.message : String(e)
    }
  }
}

async function probeEndpointMobile(input: {
  baseUrl: string
  apiKey?: string
  previousModel?: string
  testChat?: boolean
}): Promise<{
  ok: boolean
  message: string
  baseUrl?: string
  models?: string[]
  preferredModel?: string
  modelsFromList?: boolean
  chatOk?: boolean
  chatMessage?: string
  tried?: Array<{ baseUrl: string; error: string }>
}> {
  const doChat = input.testChat !== false
  let candidates
  try {
    candidates = buildEndpointCandidates(input.baseUrl)
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }

  let apiKey = (input.apiKey ?? '').trim()
  if (!apiKey || apiKey === '***') {
    try {
      const cfg = await getConfigInternal()
      const p = cfg.providers.find((x) => x.id === cfg.activeProviderId) ?? cfg.providers[0]
      if (p?.apiKey) apiKey = p.apiKey
    } catch {
      /* ignore */
    }
  }
  if (!apiKey) return { ok: false, message: '请先填 API Key，再自动探测' }

  const tried: Array<{ baseUrl: string; error: string }> = []
  const timeoutMs = 12_000

  for (const c of candidates) {
    try {
      let models: string[] = []
      let modelsFromList = false
      try {
        const res = await fetch(`${c.baseUrl.replace(/\/$/, '')}/models`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          signal: AbortSignal.timeout(timeoutMs)
        })
        if (res.ok) {
          const json = await res.json()
          models = parseModelsPayload(json)
          modelsFromList = models.length > 0
        } else {
          const t = await res.text().catch(() => '')
          if (!doChat) {
            tried.push({
              baseUrl: c.baseUrl,
              error: `models HTTP ${res.status}${t ? `: ${t.slice(0, 60)}` : ''}`
            })
            continue
          }
        }
      } catch (e) {
        if (!doChat) {
          tried.push({
            baseUrl: c.baseUrl,
            error: e instanceof Error ? e.message : String(e)
          })
          continue
        }
      }

      const preferred = pickPreferredModel(models, input.previousModel)
      const probeModels = preferred
        ? [preferred, ...FALLBACK_PROBE_MODELS.filter((m) => m !== preferred)]
        : [...FALLBACK_PROBE_MODELS]

      if (!doChat) {
        if (!models.length) {
          tried.push({ baseUrl: c.baseUrl, error: '无 models' })
          continue
        }
        return {
          ok: true,
          message: `可用端点 ${c.baseUrl}（${c.reason}）· ${models.length} 个模型 · 优选 ${preferred}`,
          baseUrl: c.baseUrl,
          models,
          preferredModel: preferred,
          modelsFromList
        }
      }

      let chatOk = false
      let chatMessage = ''
      let usedModel = preferred
      for (const m of probeModels.slice(0, models.length ? 3 : FALLBACK_PROBE_MODELS.length)) {
        try {
          const res = await fetch(`${c.baseUrl.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              model: m,
              messages: [{ role: 'user', content: 'ping' }],
              max_tokens: 5
            }),
            signal: AbortSignal.timeout(timeoutMs)
          })
          if (!res.ok) {
            const t = await res.text().catch(() => '')
            chatMessage = `HTTP ${res.status}${t ? `: ${t.slice(0, 80)}` : ''}`
            continue
          }
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>
          }
          const text = data.choices?.[0]?.message?.content ?? ''
          chatOk = true
          usedModel = m
          chatMessage = text.slice(0, 40) || 'ok'
          break
        } catch (e) {
          chatMessage = explainFetchFailure(c.baseUrl, e)
        }
      }

      if (!chatOk && !models.length) {
        tried.push({ baseUrl: c.baseUrl, error: chatMessage || 'chat 失败' })
        continue
      }

      const finalModel = models.includes(usedModel) ? usedModel : preferred || usedModel
      const finalModels = models.length > 0 ? models : finalModel ? [finalModel] : []

      return {
        ok: true,
        message: [
          `可用端点 ${c.baseUrl}（${c.reason}）`,
          modelsFromList ? `${models.length} 个模型` : '无 /models，已用 chat 探活',
          `模型 ${finalModel}`,
          chatOk ? `连通 ${chatMessage}` : `chat 未通：${chatMessage}`
        ].join(' · '),
        baseUrl: c.baseUrl,
        models: finalModels,
        preferredModel: finalModel,
        modelsFromList,
        chatOk,
        chatMessage
      }
    } catch (e) {
      tried.push({
        baseUrl: c.baseUrl,
        error: explainFetchFailure(c.baseUrl, e)
      })
    }
  }

  const detail = tried
    .slice(0, 4)
    .map((t) => `${t.baseUrl}: ${t.error.slice(0, 80)}`)
    .join(' | ')
  return {
    ok: false,
    message: `未能探测到可用端点。${detail || '请检查 URL / Key / 网络'}`,
    tried
  }
}

function requireProject(): NovelProjectMeta {
  if (!current) throw new Error('请先打开小说项目')
  return current
}

async function projectPath(...segs: string[]): Promise<string> {
  const proj = requireProject()
  return mfsJoin(NOVELS, proj.name, ...segs)
}

async function writeMeta(meta: NovelProjectMeta): Promise<void> {
  await mfsWriteText(mfsJoin(NOVELS, meta.name, 'project.json'), JSON.stringify(meta, null, 2))
}

async function createNovelFromBrief(input: {
  brief: string
  genre?: string
  title?: string
}): Promise<NovelProjectMeta> {
  await mfsMkdir(NOVELS)
  const name = safeName(input.title || input.brief.slice(0, 20))
  let final = name
  let i = 0
  while (await mfsExists(mfsJoin(NOVELS, final))) {
    i += 1
    final = `${name}_${i}`
  }
  const root = mfsJoin(NOVELS, final)
  for (const d of [
    '',
    'chapters',
    'outline',
    'characters',
    'world',
    'lore',
    'continuity',
    'state',
    'bible',
    'agent',
    'agent/sessions',
    'agent/skills',
    'agent/skills/library',
    'references',
    'references/raw',
    'export'
  ]) {
    await mfsMkdir(d ? mfsJoin(root, d) : root)
  }
  const meta: NovelProjectMeta = {
    id: uid(),
    name: final,
    rootPath: root,
    genre: input.genre || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
  await writeMeta(meta)
  await mfsWriteText(
    mfsJoin(root, 'bible', 'premise.md'),
    `# 前提\n\n${input.brief}\n\n类型：${input.genre || '未定'}\n`
  )
  await mfsWriteText(
    mfsJoin(root, 'agent', 'README.md'),
    '# 手机版 Agent\n\n数据在应用私有目录。与桌面版同一 UI，Agent 在本机 WebView 内调用 LLM。\n'
  )
  current = meta
  // 切换项目后 skills bootstrap 需重跑；写内置技能库
  resetSkillsBootstrap()
  try {
    await sharedInitProjectSkills()
  } catch {
    /* bootstrap 失败不阻断开书 */
  }
  void refreshMobileStyleHints()
  return meta
}

async function listNovels(): Promise<NovelShelfItem[]> {
  await mfsMkdir(NOVELS)
  const names = await mfsReaddir(NOVELS)
  const out: NovelShelfItem[] = []
  for (const name of names) {
    const root = mfsJoin(NOVELS, name)
    const st = await mfsStat(root)
    if (!st || st.type !== 'directory') continue
    let title = name
    let updatedAt = new Date(st.mtime).toISOString()
    let genre = ''
    let chapterCount = 0
    let sessionCount = 0
    try {
      const raw = await mfsReadText(mfsJoin(root, 'project.json'))
      const meta = JSON.parse(raw) as NovelProjectMeta
      title = meta.name || name
      updatedAt = meta.updatedAt || updatedAt
      genre = meta.genre || ''
    } catch {
      /* ignore */
    }
    try {
      const chs = await mfsReaddir(mfsJoin(root, 'chapters'))
      chapterCount = chs.filter((f) => f.endsWith('.md')).length
    } catch {
      chapterCount = 0
    }
    try {
      const sess = await mfsReaddir(mfsJoin(root, 'agent', 'sessions'))
      sessionCount = sess.filter((f) => f.endsWith('.json')).length
    } catch {
      sessionCount = 0
    }
    out.push({
      id: root,
      name: title,
      genre,
      rootPath: root,
      createdAt: updatedAt,
      updatedAt,
      chapterCount,
      sessionCount,
      external: false
    })
  }
  out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  return out
}

async function openProject(dirPath: string): Promise<NovelProjectMeta> {
  const root = dirPath.replace(/\\/g, '/')
  const name = root.split('/').filter(Boolean).pop() || root
  let meta: NovelProjectMeta
  try {
    const raw = await mfsReadText(mfsJoin(root, 'project.json'))
    meta = JSON.parse(raw) as NovelProjectMeta
    meta.rootPath = root
    meta.name = meta.name || name
  } catch {
    meta = {
      id: uid(),
      name,
      rootPath: root,
      genre: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
    await writeMeta(meta)
  }
  current = meta
  resetSkillsBootstrap()
  try {
    await sharedInitProjectSkills()
  } catch {
    /* ignore */
  }
  void refreshMobileStyleHints()
  return meta
}

async function buildTree(rel: string, depth = 0): Promise<FileTreeNode[]> {
  if (depth > 6) return []
  const names = await mfsReaddir(rel)
  const nodes: FileTreeNode[] = []
  for (const name of names.sort()) {
    if (name.startsWith('.')) continue
    const full = mfsJoin(rel, name)
    const st = await mfsStat(full)
    if (!st) continue
    if (st.type === 'directory') {
      nodes.push({
        name,
        path: full.startsWith(mfsJoin(NOVELS, requireProject().name))
          ? full.slice(mfsJoin(NOVELS, requireProject().name).length + 1)
          : name,
        type: 'dir',
        children: await buildTree(full, depth + 1)
      })
    } else {
      const projRoot = mfsJoin(NOVELS, requireProject().name)
      const relPath = full.startsWith(projRoot + '/') ? full.slice(projRoot.length + 1) : name
      nodes.push({ name, path: relPath, type: 'file' })
    }
  }
  return nodes
}

async function getProjectTree(): Promise<FileTreeNode[]> {
  const proj = requireProject()
  return buildTree(mfsJoin(NOVELS, proj.name))
}

async function readProjectFile(relPath: string): Promise<string> {
  const p = await projectPath(relPath)
  return mfsReadText(p)
}

async function writeProjectFile(relPath: string, content: string): Promise<void> {
  const p = await projectPath(relPath)
  const parent = relPath.includes('/')
    ? relPath.slice(0, relPath.lastIndexOf('/'))
    : ''
  if (parent) await mfsMkdir(await projectPath(parent))
  await mfsWriteText(p, content)
}

async function listChapterIds(): Promise<string[]> {
  try {
    const names = await mfsReaddir(await projectPath('chapters'))
    return names
      .filter((n) => /^ch-\d+\.md$/i.test(n))
      .map((n) => n.replace(/\.md$/i, ''))
      .sort()
  } catch {
    return []
  }
}

function resolveImportText(input: {
  text?: string
  filePath?: string
}): { text: string; source: string; fileName?: string } {
  if (input.text?.trim()) {
    return { text: normalizeNovelText(input.text), source: 'paste' }
  }
  if (input.filePath && isMobilePickPath(input.filePath)) {
    const picked = getPicked(input.filePath)
    if (!picked) throw new Error('所选文件已失效，请重新选择')
    return {
      text: normalizeNovelText(picked.text),
      source: picked.name,
      fileName: picked.name
    }
  }
  if (input.filePath) {
    throw new Error('手机版请用「选择文件」或粘贴正文（不支持电脑磁盘路径）')
  }
  throw new Error('请选择文件或粘贴小说正文')
}

async function importNovelMobile(input: {
  text?: string
  filePath?: string
  title?: string
  genre?: string
  createIfMissing?: boolean
}): Promise<{
  title: string
  chapterCount: number
  totalChars: number
  message: string
  reportPath: string
  files: string[]
  singleFileFallback?: boolean
  project?: NovelProjectMeta
}> {
  const { text, source, fileName } = resolveImportText(input)
  if (!text.trim()) throw new Error('小说正文为空')

  let created: NovelProjectMeta | undefined
  const title =
    (input.title ?? '').trim() || guessTitleFromText(text, fileName)

  if (!current) {
    if (input.createIfMissing === false) throw new Error('请先打开小说项目')
    created = await createNovelFromBrief({
      brief: `导入已有小说「${title}」。原文已拆章落入 chapters/。`,
      title,
      genre: input.genre
    })
  }

  const existing = await listChapterIds()
  let startN = 1
  if (existing.length) {
    const max = Math.max(
      ...existing.map((id) => {
        const m = id.match(/(\d+)/)
        return m ? parseInt(m[1], 10) : 0
      })
    )
    startN = max + 1
  }

  const split = splitNovelChapters(text)
  const singleFileFallback = !split
  const pieces =
    split ??
    ([
      {
        title: title || '正文',
        body: text
      }
    ] as Array<{ title: string; body: string }>)

  const files: string[] = []
  const chapters: Array<{ id: string; title: string; chars: number; path: string }> = []
  let totalChars = 0

  for (let i = 0; i < pieces.length; i++) {
    const id = formatChapterId(startN + i)
    const chapTitle = pieces[i].title || `第${startN + i}章`
    const body = pieces[i].body.trim()
    const hasH1 = /^#\s+/m.test(body)
    const md = hasH1 ? body : `# ${chapTitle}\n\n${body}\n`
    const path = `chapters/${id}.md`
    await writeProjectFile(path, md)
    const chars = body.replace(/\s+/g, '').length
    totalChars += chars
    chapters.push({ id, title: chapTitle, chars, path })
    files.push(path)
  }

  const last = chapters[chapters.length - 1]
  const reportPath = 'agent/import-report.md'
  await writeProjectFile(
    reportPath,
    [
      '# 小说导入报告',
      '',
      `- 时间: ${new Date().toISOString()}`,
      `- 书名: ${title}`,
      `- 来源: ${source}`,
      `- 章数: ${chapters.length}`,
      `- 总字: ${totalChars}`,
      singleFileFallback
        ? '- 模式: **未识别章标题**，整篇写入单章'
        : '- 模式: 按「第x章 / Chapter」拆分',
      '',
      '## 章节清单',
      ...chapters.map((c, i) => `${i + 1}. ${c.id} · ${c.title} · ${c.chars} 字`)
    ].join('\n')
  )
  files.push(reportPath)

  if (input.filePath && isMobilePickPath(input.filePath)) {
    releasePicked(input.filePath)
  }

  const message = [
    `已导入「${title}」${chapters.length} 章（约 ${totalChars} 字）`,
    singleFileFallback
      ? '未识别到「第x章」标题，整篇写入单章'
      : `章 id：${chapters[0].id} → ${last.id}`,
    existing.length ? `（项目原有 ${existing.length} 章，已追加编号）` : '',
    `报告：${reportPath}`
  ]
    .filter(Boolean)
    .join(' · ')

  return {
    title,
    chapterCount: chapters.length,
    totalChars,
    message,
    reportPath,
    files,
    singleFileFallback,
    project: created ?? current ?? undefined
  }
}

async function seedIndexMobile(path: string): Promise<SeedIndexResult> {
  if (!path?.trim()) throw new Error('未选择文件')
  let text: string
  let fileName: string
  try {
    const r = resolveImportText({ filePath: path })
    text = r.text
    fileName = r.fileName || 'novel.txt'
  } catch (e) {
    throw new Error(
      e instanceof Error
        ? e.message
        : '读取所选文件失败，请重新选择 .txt/.md'
    )
  }
  if (!text.trim()) throw new Error('文件内容为空，请换一本小说文本再试')
  const idx = indexNovelText(text, fileName)
  if (!idx.chapters.length) {
    throw new Error('未能建立章节目录（内容过短？）')
  }
  const picked = getPicked(path)
  const members =
    picked?.members?.length && picked.members.length > 1
      ? `（合并 ${picked.members.length} 个文件）`
      : ''
  const unit = idx.virtualChapters ? '片段' : '章'
  const modeHint = idx.virtualChapters
    ? '未识别到「第x章」类标题，已按篇幅切成可勾选片段（整本已读入，不是只导入了一段正文）'
    : '已按章标题建立目录（整本已读入）'
  const defaultN = idx.defaultSelected.length || 1
  return {
    sourcePath: path,
    fileName,
    title: idx.title,
    author: '',
    genre: '都市异能',
    tags: [],
    blurb: '',
    status: '',
    chapterCount: idx.chapters.length,
    volumeTitles: idx.volumeTitles,
    totalChars: idx.totalChars,
    chapters: idx.chapters,
    defaultSelected: idx.defaultSelected.length
      ? idx.defaultSelected
      : [1],
    virtualChapters: idx.virtualChapters,
    message: [
      `整本已读入「${idx.title}」${members}`,
      `约 ${idx.totalChars.toLocaleString()} 字`,
      `${modeHint}`,
      `目录 ${idx.chapters.length} ${unit}`,
      `默认勾选 ${defaultN} ${unit} 供抽样拆书（不整本喂模型）`,
      '请点底部「开始拆书」'
    ].join(' · ')
  }
}

function localSeedCards(
  title: string,
  genre: string,
  essences: string[],
  count: number
): OpenBookCard[] {
  const angles = ['同题材错位开局', '人设反差强化', '节奏前置卖点', '世界观切口']
  const n = Math.min(Math.max(count, 1), 4)
  const cards: OpenBookCard[] = []
  for (let i = 0; i < n; i++) {
    const angle = angles[i % angles.length]
    cards.push({
      id: `card-${i + 1}-${Date.now().toString(36).slice(-4)}`,
      title: `${title}·变体${i + 1}`,
      genre,
      logline: `以「${title}」同类型重开：${angle}。核心卖点前置，避免照搬原名场面。`,
      protagonist: '待定主角（勿克隆原名）',
      world: '同类型舞台，换一套规则细节',
      conflict: '开篇即冲突，三章内兑现主卖点',
      hooks: ['第一章末钩子', '身份/能力反转', '强关系拉扯'],
      sellPoints: essences.slice(0, 3).map((e) => e.slice(0, 40)) || [angle],
      first30: `开篇：${essences[0]?.slice(0, 80) || '快节奏进冲突'}…`,
      angle,
      brief: `基于导入抽样写「${title}」同题材原创。角度：${angle}。禁止照搬原作名场面道具与专有名。`,
      styleNotes: essences.slice(0, 5).join('；').slice(0, 400),
      bans: ['照搬原作书名/角色名', '名场面表面道具堆砌', '软绕过门禁']
    })
  }
  return cards
}

async function chatJsonOnce(system: string, user: string, signal?: AbortSignal): Promise<string> {
  const cfg = await getConfigInternal()
  const p = cfg.providers.find((x) => x.id === cfg.activeProviderId) ?? cfg.providers[0]
  if (!p?.apiKey) throw new Error('请先配置 API Key')
  const timeout = AbortSignal.timeout(p.timeoutMs || MOBILE_JSON_FETCH_TIMEOUT_MS)
  const combined =
    signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, timeout])
      : signal ?? timeout
  const res = await fetch(`${p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${p.apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: p.defaultModel,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      temperature: 0.7,
      stream: false
    }),
    signal: combined
  })
  if (!res.ok) {
    const t = await res.text().catch(() => '')
    throw new Error(`LLM HTTP ${res.status}: ${t.slice(0, 180)}`)
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  return data.choices?.[0]?.message?.content?.trim() || ''
}

/** 写章前匹配 topK 技能正文，注入 system（shared matchSkills） */
async function matchSkillsForPrompt(goal: string, topK = 3): Promise<string> {
  try {
    const picked = await sharedMatchSkills(goal, topK)
    if (!picked.length) return ''
    const chunks: string[] = []
    for (const s of picked) {
      const rec = await sharedGetSkill(s.id)
      if (!rec) continue
      chunks.push(`### ${rec.meta.title} (${rec.meta.id})\n${rec.body.slice(0, 1500)}`)
    }
    if (!chunks.length) return ''
    return `\n\n【可用技能（改写入文，勿原文堆砌）】\n${chunks.join('\n\n')}`
  } catch {
    return ''
  }
}

function parseJsonLoose(raw: string): unknown {
  const t = raw.trim()
  try {
    return JSON.parse(t)
  } catch {
    /* */
  }
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (m) {
    try {
      return JSON.parse(m[1].trim())
    } catch {
      /* */
    }
  }
  const i = t.indexOf('{')
  const j = t.lastIndexOf('}')
  if (i >= 0 && j > i) {
    try {
      return JSON.parse(t.slice(i, j + 1))
    } catch {
      /* */
    }
  }
  return null
}

async function seedAnalyzeMobile(input: {
  path: string
  chapterIndexes: number[]
  cardCount?: number
  preferLlm?: boolean
}): Promise<SeedAnalyzeResult> {
  const { text, fileName } = resolveImportText({ filePath: input.path })
  const idx = indexNovelText(text, fileName || 'novel.txt')
  const selected = [...new Set(input.chapterIndexes.map((x) => Math.floor(Number(x))))]
    .filter((i) => i >= 1 && i <= idx.chapters.length)
    .sort((a, b) => a - b)
  if (!selected.length) throw new Error('请至少选择 1 章')
  if (selected.length > 12) throw new Error('一次最多选 12 章')

  const bodies = extractChapterBodies(text, selected, 3500)
  const selectedTitles = bodies.map((b) => b.title)
  // 本地兜底：只写结构位，禁止把原文塞进摘要 UI
  const essences = bodies.map(
    (b) => `${b.title}：结构节拍待提炼（功能位，非原文复述）`
  )

  let analysis: SeedAnalysis = {
    goldenThree: essences.filter((_, i) => selected[i] <= 3).join('\n') || essences[0] || '',
    chapterEssences: essences,
    transferable: ['开篇快冲突', '三章内亮卖点', '章末钩子', '人设反差'],
    overall: `已读入整本并抽样 ${selected.length} 段（${selectedTitles.join('、')}）。仅用选中片段拆书，不会把全书当项目章节灌入。`,
    selectedTitles
  }

  let cards = localSeedCards(idx.title, '都市异能', essences, input.cardCount ?? 4)
  let llmUsed = false
  let genre = '都市异能'

  const wantLlm = input.preferLlm !== false
  if (wantLlm) {
    try {
      const sample = bodies
        .map((b, i) => `### 选章${selected[i]} ${b.title}\n${b.body.slice(0, 2200)}`)
        .join('\n\n')
        .slice(0, 14000)
      const nCards = Math.min(Math.max(input.cardCount ?? 4, 1), 4)
      const raw = await chatJsonOnce(
        `你是网文开书策划。根据抽样章节输出 JSON（不要 markdown 围栏）：
{
  "genre": "题材",
  "analysis": {
    "goldenThree": "黄金三章可迁移点",
    "chapterEssences": ["每章精华短句"],
    "transferable": ["可迁移技法"],
    "overall": "总评",
    "selectedTitles": ["标题"]
  },
  "cards": [
    {
      "title": "网文书名公式书名",
      "genre": "题材",
      "logline": "一句话卖点",
      "protagonist": "主角设定（勿用原作名）",
      "world": "舞台",
      "conflict": "核心冲突",
      "hooks": ["钩子"],
      "sellPoints": ["卖点"],
      "first30": "前30章方向",
      "angle": "差异化角度",
      "brief": "开书 brief",
      "styleNotes": "文风要点",
      "bans": ["禁止项"]
    }
  ]
}
硬规则：同题材小变体；禁止照搬原作专有名与名场面表面道具；cards 恰好 ${nCards} 张。`,
        `原书参考名（仅题材参考，勿作新书名照搬）：${idx.title}\n\n${sample}`
      )
      const parsed = parseJsonLoose(raw) as {
        genre?: string
        analysis?: Partial<SeedAnalysis>
        cards?: Array<Partial<OpenBookCard>>
      } | null
      if (parsed?.cards?.length) {
        llmUsed = true
        genre = String(parsed.genre || genre)
        if (parsed.analysis) {
          analysis = {
            goldenThree: String(parsed.analysis.goldenThree || analysis.goldenThree),
            chapterEssences: Array.isArray(parsed.analysis.chapterEssences)
              ? parsed.analysis.chapterEssences.map(String)
              : analysis.chapterEssences,
            transferable: Array.isArray(parsed.analysis.transferable)
              ? parsed.analysis.transferable.map(String)
              : analysis.transferable,
            overall: String(parsed.analysis.overall || analysis.overall),
            selectedTitles: Array.isArray(parsed.analysis.selectedTitles)
              ? parsed.analysis.selectedTitles.map(String)
              : selectedTitles
          }
        }
        cards = parsed.cards.slice(0, nCards).map((c, i) => ({
          id: `card-llm-${i + 1}-${Date.now().toString(36).slice(-4)}`,
          title: String(c.title || `${idx.title}·变体${i + 1}`),
          genre: String(c.genre || genre),
          logline: String(c.logline || ''),
          protagonist: String(c.protagonist || '待定主角'),
          world: String(c.world || ''),
          conflict: String(c.conflict || ''),
          hooks: Array.isArray(c.hooks) ? c.hooks.map(String) : ['章末钩子'],
          sellPoints: Array.isArray(c.sellPoints) ? c.sellPoints.map(String) : [],
          first30: String(c.first30 || ''),
          angle: String(c.angle || `变体${i + 1}`),
          brief: String(c.brief || c.logline || ''),
          styleNotes: String(c.styleNotes || analysis.overall),
          bans: Array.isArray(c.bans)
            ? c.bans.map(String)
            : ['照搬原作名', '名场面道具堆砌', '软绕过门禁']
        }))
      }
    } catch {
      llmUsed = false
    }
  }

  const source: NovelSourceMeta = {
    title: idx.title,
    author: '',
    genre,
    tags: [],
    blurb: '',
    status: '',
    chapterCount: idx.chapters.length,
    volumeTitles: idx.volumeTitles,
    chapterTitles: idx.chapters.map((c) => c.title),
    earlyBeats: essences.slice(0, 2),
    midBeats: essences.slice(2, 4),
    lateBeats: essences.slice(-1),
    sampleHead: bodies[0]?.body.slice(0, 800) || '',
    sampleMid: bodies[1]?.body.slice(0, 600) || '',
    sourcePath: input.path,
    fileName: fileName || 'novel.txt',
    totalChars: idx.totalChars
  }

  return {
    source,
    cards,
    llmUsed,
    message: llmUsed
      ? `已根据选中 ${selected.length} 章 LLM 拆书并生成 ${cards.length} 张开书卡`
      : `已根据选中 ${selected.length} 章生成 ${cards.length} 张开书卡（本地模板；配置 API 后将自动走 LLM）`,
    analysis,
    selectedIndexes: selected
  }
}

async function listSessions(): Promise<SessionMeta[]> {
  const dir = await projectPath('agent', 'sessions')
  await mfsMkdir(dir)
  const files = await mfsReaddir(dir)
  const metas: SessionMeta[] = []
  for (const f of files) {
    if (!f.endsWith('.json')) continue
    try {
      const raw = await mfsReadText(mfsJoin(dir, f))
      const s = JSON.parse(raw) as SessionData
      metas.push({
        id: s.id,
        title: s.title,
        projectPath: requireProject().rootPath,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
      })
    } catch {
      /* ignore */
    }
  }
  metas.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  return metas
}

async function getSession(sessionId: string): Promise<SessionData | null> {
  try {
    const raw = await readProjectFile(`agent/sessions/${sessionId}.json`)
    return JSON.parse(raw) as SessionData
  } catch {
    return null
  }
}

async function saveSession(s: SessionData): Promise<void> {
  await writeProjectFile(`agent/sessions/${s.id}.json`, JSON.stringify(s, null, 2))
}

async function createSession(title?: string): Promise<SessionData> {
  requireProject()
  const s: SessionData = {
    id: uid(),
    title: title || '新对话',
    projectPath: requireProject().rootPath,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: []
  }
  await saveSession(s)
  return s
}

async function deleteSession(sessionId: string): Promise<void> {
  await mfsRm(await projectPath('agent', 'sessions', `${sessionId}.json`), false)
}

async function countWrittenChapters(projName: string): Promise<number> {
  try {
    const names = await mfsReaddir(mfsJoin(NOVELS, projName, 'chapters'))
    return names.filter((f) => f.endsWith('.md') && !f.endsWith('.draft.md')).length
  } catch {
    return 0
  }
}

async function nextChapterId(projName: string): Promise<string> {
  const n = (await countWrittenChapters(projName)) + 1
  return formatChapterId(n)
}

async function exportMobileProjectPackage(): Promise<{
  path: string
  files: number
  bytes: number
  message: string
}> {
  const project = requireProject()
  const { manifest, data } = await createProjectPackage(getProjectIO(), project)
  const filename = `${safeName(project.name)}-${new Date().toISOString().slice(0, 10)}${PROJECT_PACKAGE_EXTENSION}`
  const delivery = await shareOrDownloadBytes(filename, data)
  if (delivery === 'none') throw new Error('项目包已生成，但系统分享和下载均不可用')
  return {
    path: filename,
    files: manifest.files.length,
    bytes: data.byteLength,
    message: `已生成完整项目包：${filename}`
  }
}

async function importMobileProjectPackage(input: {
  filePath: string
  allowDifferentProject?: boolean
}): Promise<{
  projectId: string
  projectName: string
  imported: number
  unchanged: number
  conflicts: string[]
  backupRoot: string | null
  message: string
}> {
  const picked = getPicked(input.filePath)
  if (!picked?.base64) throw new Error('未读取到 .xxsbook 项目包，请重新选择')
  try {
    const parsed = parseProjectPackage(base64ToBytes(picked.base64))
    const imported = await importProjectPackage(getProjectIO(), parsed, {
      allowDifferentProject: input.allowDifferentProject
    })
    try {
      const meta = JSON.parse(await readProjectFile('project.json')) as NovelProjectMeta
      current = { ...meta, rootPath: requireProject().rootPath }
    } catch {
      // 项目内容已经校验并导入；元数据刷新失败不撤销正文。
    }
    await refreshMobileStyleHints()
    return {
      ...imported,
      message: imported.conflicts.length
        ? `已导入 ${imported.imported} 个文件；${imported.conflicts.length} 个冲突原稿已备份到 ${imported.backupRoot}`
        : `已导入 ${imported.imported} 个文件，${imported.unchanged} 个文件未变化`
    }
  } finally {
    releasePicked(input.filePath)
  }
}

function toBookView(): BookRunView {
  return {
    status: bookState.status,
    currentChapterId: bookState.currentChapterId,
    targetChapters: bookState.targetChapters,
    written: bookState.written,
    repairAttempt: bookState.repairAttempt,
    maxRepairPerChapter: bookState.maxRepairPerChapter,
    lastMessage: bookState.lastMessage,
    lastError: bookState.lastError,
    agentBusy: bookState.agentBusy,
    agentRunId: bookState.agentRunId,
    formatted:
      bookState.status === 'running'
        ? `手机连写中 ${bookState.written}/${bookState.targetChapters || '∞'}`
        : bookState.status === 'paused'
          ? `已暂停 · ${bookState.lastError || bookState.lastMessage || ''}`
          : '手机版：会话内连写 N 章（非桌面全量 BookRunner）',
    ctas: [],
    updatedAt: bookState.updatedAt,
    runId: bookState.runId
  }
}

/** 简化 Agent：流式 chat + 读写/技能/热梗/简化门禁 */
async function runAgentTurn(
  sessionId: string,
  content: string,
  opts?: { silentUser?: boolean }
): Promise<{ runId: string }> {
  const proj = requireProject()
  const runId = uid()
  const ac = new AbortController()
  abortByRun.set(runId, ac)

  const session = (await getSession(sessionId)) ?? (await createSession())
  if (!opts?.silentUser) {
    const userMsg: ChatMessage = {
      id: uid(),
      role: 'user',
      content,
      createdAt: new Date().toISOString()
    }
    session.messages.push(userMsg)
    session.updatedAt = new Date().toISOString()
    await saveSession(session)
  }

  emit({ type: 'run_start', runId, sessionId })

  void (async () => {
    try {
      const cfg = await getConfigInternal()
      const p = cfg.providers.find((x) => x.id === cfg.activeProviderId) ?? cfg.providers[0]
      if (!p?.apiKey) throw new Error('请先在设置中配置 API Key')

      const skillHint = await matchSkillsForPrompt(content, 3)
      const memeHint = await memeHintsForPrompt(proj.name, 3)

      const tools = [
        {
          type: 'function' as const,
          function: {
            name: 'list_files',
            description: '列出项目内相对路径目录',
            parameters: {
              type: 'object',
              properties: { path: { type: 'string', description: '相对路径，空为根' } }
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'read_file',
            description: '读取项目内文本文件',
            parameters: {
              type: 'object',
              properties: { path: { type: 'string' } },
              required: ['path']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'write_file',
            description: '写入项目内文本文件（设定/大纲等）',
            parameters: {
              type: 'object',
              properties: { path: { type: 'string' }, content: { type: 'string' } },
              required: ['path', 'content']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'list_chapters',
            description: '列出已落盘章节文件名',
            parameters: { type: 'object', properties: {} }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'get_chapter',
            description: '读取某一章正文',
            parameters: {
              type: 'object',
              properties: { chapterId: { type: 'string' } },
              required: ['chapterId']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'read_premise',
            description: '读取 bible/premise.md',
            parameters: { type: 'object', properties: {} }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'update_premise',
            description: '更新前提 premise',
            parameters: {
              type: 'object',
              properties: { content: { type: 'string' } },
              required: ['content']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'write_character',
            description: '写入角色卡 characters/{name}.md',
            parameters: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                content: { type: 'string' }
              },
              required: ['name', 'content']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'write_lore',
            description: '写入设定 lore/{name}.md',
            parameters: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                content: { type: 'string' }
              },
              required: ['name', 'content']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'write_chapter',
            description: '草稿写入章节；须再 commit_chapter 才算通过完整门禁',
            parameters: {
              type: 'object',
              properties: {
                chapterId: { type: 'string', description: '如 ch-0001' },
                title: { type: 'string' },
                body: { type: 'string' }
              },
              required: ['chapterId', 'body']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'commit_chapter',
            description:
              '执行完整门禁并提交章节：通过后才正式落盘，同时更新15维快照、关系图和分层记忆；失败必须修订后重试',
            parameters: {
              type: 'object',
              properties: {
                chapterId: { type: 'string' },
                title: { type: 'string' },
                body: { type: 'string' },
                changes: {
                  type: 'object',
                  description: '本章事实变化，字段须符合 ChapterChanges；无变化时传空对象'
                },
                blueprint: {
                  type: 'object',
                  description: '可选章节蓝图，用于完整门禁核对'
                },
                allowNewCharacters: { type: 'boolean' }
              },
              required: ['chapterId', 'body', 'changes']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'search_in_project',
            description: '在常见文本文件中搜索关键词（前若干文件）',
            parameters: {
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'apply_skill',
            description: '读取某技能全文以便本轮遵循',
            parameters: {
              type: 'object',
              properties: { skillId: { type: 'string' } },
              required: ['skillId']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'pick_meme',
            description: '挑选口语梗（仅故事内改写）',
            parameters: {
              type: 'object',
              properties: { n: { type: 'number' }, query: { type: 'string' } }
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'extract_meme',
            description:
              '读完近章后，由你（Agent）分析当前叙述的自然口语/梗气息，提炼成一条口语梗存入 meme_bank。不靠外网搜索——从正文人物对白、情节冲突、读者情绪共鸣点提炼。每条只给：一句 tag（≤8字）、一句 summary（是什么/怎么用）、fuseHint（故事内怎么改写不硬贴）。',
            parameters: {
              type: 'object',
              properties: {
                tag: { type: 'string', description: '口语梗标签，≤8字，如「蚌埠住了」「绝了」' },
                summary: {
                  type: 'string',
                  description: '一句话讲清是什么/适用场景，如「夸张赞叹或反讽，口语短促」'
                },
                fuseHint: {
                  type: 'string',
                  description: '故事内改写提示，避免硬贴热搜原文'
                },
                tags: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '分类标签，如 [「口语」「弹幕」]'
                },
                score: {
                  type: 'number',
                  description: '热度 0-100，默认 60；越贴合正文情境越高'
                }
              },
              required: ['tag', 'summary']
            }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'read_relation_graph',
            description: '读取 relation_graph.yaml 或 state/relations.md',
            parameters: { type: 'object', properties: {} }
          }
        },
        {
          type: 'function' as const,
          function: {
            name: 'upsert_relation',
            description: '追加一条人物关系笔记到 state/relations.md',
            parameters: {
              type: 'object',
              properties: {
                from: { type: 'string' },
                to: { type: 'string' },
                relation: { type: 'string' },
                note: { type: 'string' }
              },
              required: ['from', 'to', 'relation']
            }
          }
        }
      ]

      type Msg = {
        role: string
        content?: string | null
        tool_calls?: Array<{
          id: string
          type: 'function'
          function: { name: string; arguments: string }
        }>
        tool_call_id?: string
      }

      const history: Msg[] = [
        {
          role: 'system',
          content: `你是小说台手机版写作助手。当前书：《${proj.name}》。
规则：
1. 用工具读写项目；写正文用 write_chapter 草稿后必须 commit_chapter，并提交结构化 changes。
2. 门禁失败必须修改重试，禁止 force/跳过。
3. 热梗只能故事内改写，禁止硬贴流行语原文当叙事。
4. 回复用中文。${skillHint}${memeHint}`
        },
        ...session.messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .slice(-20)
          .map((m) => ({ role: m.role, content: m.content })),
        ...(opts?.silentUser
          ? [{ role: 'user', content }]
          : [])
      ]

      let assistantText = ''
      const maxSteps = MAX_AGENT_STEPS
      for (let step = 0; step < maxSteps; step++) {
        if (ac.signal.aborted) throw new Error('已取消')
        const res = await fetch(`${p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${p.apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: p.defaultModel,
            messages: history,
            tools,
            temperature: 0.7,
            stream: false
          }),
          signal: AbortSignal.any([
            ac.signal,
            AbortSignal.timeout(p.timeoutMs || MOBILE_AGENT_FETCH_TIMEOUT_MS)
          ])
        })
        if (!res.ok) {
          const t = await res.text().catch(() => '')
          throw new Error(`LLM HTTP ${res.status}: ${t.slice(0, 200)}`)
        }
        const data = (await res.json()) as {
          choices?: Array<{
            message?: Msg
            finish_reason?: string
          }>
        }
        const msg = data.choices?.[0]?.message
        if (!msg) throw new Error('模型无返回')
        history.push(msg)

        if (msg.content) {
          assistantText += msg.content
          emit({ type: 'text_delta', runId, text: msg.content })
        }

        const calls = msg.tool_calls
        if (!calls?.length) break

        for (const tc of calls) {
          const name = tc.function.name
          let args: Record<string, unknown> = {}
          try {
            args = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>
          } catch {
            args = {}
          }
          emit({
            type: 'tool_start',
            runId,
            id: tc.id,
            name,
            args
          })
          let result = ''
          try {
            if (name === 'list_files') {
              const rel = String(args.path || '')
              const full = rel ? await projectPath(rel) : mfsJoin(NOVELS, proj.name)
              const names = await mfsReaddir(full)
              result = JSON.stringify(names)
            } else if (name === 'read_file') {
              result = await readProjectFile(String(args.path || ''))
              if (result.length > 12000) result = result.slice(0, 12000) + '\n…(截断)'
            } else if (name === 'write_file') {
              await writeProjectFile(String(args.path || ''), String(args.content ?? ''))
              result = JSON.stringify({ ok: true, path: args.path })
            } else if (name === 'list_chapters') {
              const names = await mfsReaddir(await projectPath('chapters'))
              result = JSON.stringify(names.filter((f) => f.endsWith('.md')).sort())
            } else if (name === 'get_chapter') {
              const id = String(args.chapterId || '').replace(/\.md$/i, '')
              result = await readProjectFile(`chapters/${id}.md`)
              if (result.length > 12000) result = result.slice(0, 12000) + '\n…(截断)'
            } else if (name === 'read_premise') {
              try {
                result = await readProjectFile('bible/premise.md')
              } catch {
                result = '（尚无 premise）'
              }
            } else if (name === 'update_premise') {
              await writeProjectFile('bible/premise.md', String(args.content ?? ''))
              result = JSON.stringify({ ok: true, path: 'bible/premise.md' })
            } else if (name === 'write_character') {
              const n = safeName(String(args.name || '角色'))
              const rel = `characters/${n}.md`
              await writeProjectFile(rel, String(args.content ?? ''))
              result = JSON.stringify({ ok: true, path: rel })
            } else if (name === 'write_lore') {
              const n = safeName(String(args.name || '设定'))
              const rel = `lore/${n}.md`
              await mfsMkdir(await projectPath('lore'))
              await writeProjectFile(rel, String(args.content ?? ''))
              result = JSON.stringify({ ok: true, path: rel })
            } else if (name === 'write_chapter') {
              const chapterId = String(args.chapterId || 'ch-0001').replace(/\.md$/i, '')
              const title = String(args.title || chapterId)
              const body = String(args.body || '')
              const md = `# ${title}\n\n${body}\n`
              // 草稿落 .draft.md，未过门禁不计入 list_chapters；门禁通过后才 rename
              await writeProjectFile(`chapters/${chapterId}.draft.md`, md)
              result = JSON.stringify({
                ok: true,
                draft: true,
                path: `chapters/${chapterId}.draft.md`,
                chars: body.replace(/\s+/g, '').length,
                next: '请调用 commit_chapter 做完整门禁确认'
              })
            } else if (name === 'commit_chapter') {
              const chapterId = String(args.chapterId || 'ch-0001').replace(/\.md$/i, '')
              const title = String(args.title || chapterId)
              let body = String(args.body || '')
              if (!body) {
                try {
                  const draft = await readProjectFile(`chapters/${chapterId}.draft.md`)
                  body = draft.replace(/^#.*\n+/, '')
                } catch {
                  body = ''
                }
              }
              if (!body.trim()) {
                result = JSON.stringify({
                  ok: false,
                  message: '章节正文为空，无法提交',
                  hint: '请先 write_chapter，再调用 commit_chapter'
                })
              } else {
                const committed = await commitChapter({
                  id: chapterId,
                  title,
                  content: body,
                  changes: args.changes ?? {},
                  blueprint: (args.blueprint as ChapterBlueprint | undefined) ?? null,
                  allowNewCharacters: args.allowNewCharacters === true,
                  force: false
                })
                if (committed.ok) {
                  try {
                    await mfsRm(
                      mfsJoin(await projectPath('chapters'), `${chapterId}.draft.md`),
                      false
                    )
                  } catch {
                    /* 草稿可能不存在；正式提交已经完成 */
                  }
                }
                result = JSON.stringify({
                  ...committed,
                  gate: 'full',
                  hint: committed.ok
                    ? undefined
                    : '完整门禁未通过；按 report.issues 修订正文或 changes 后再次提交，禁止 force/跳过'
                })
              }
            } else if (name === 'search_in_project') {
              const q = String(args.query || '').trim()
              const hits: string[] = []
              const roots = ['bible', 'outline', 'characters', 'lore', 'chapters', 'state']
              for (const r of roots) {
                let names: string[] = []
                try {
                  names = await mfsReaddir(await projectPath(r))
                } catch {
                  continue
                }
                for (const f of names.slice(0, 30)) {
                  if (!/\.(md|txt|json)$/i.test(f)) continue
                  try {
                    const t = await readProjectFile(`${r}/${f}`)
                    if (t.includes(q)) hits.push(`${r}/${f}`)
                  } catch {
                    /* */
                  }
                  if (hits.length >= 20) break
                }
                if (hits.length >= 20) break
              }
              result = JSON.stringify({ query: q, hits })
            } else if (name === 'apply_skill') {
              const rec = await sharedGetSkill(String(args.skillId || ''))
              result = rec
                ? `# ${rec.meta.title}\nwhen: ${rec.meta.when}\n\n${rec.body}`
                : JSON.stringify({ error: '技能不存在' })
            } else if (name === 'pick_meme') {
              const pick = await mobileMemePick(proj.name, {
                n: Number(args.n) || 3,
                queryHints: args.query ? String(args.query) : undefined
              })
              result = pick.text
            } else if (name === 'extract_meme') {
              // Agent 在读完近章 / 分析叙述后，自主提炼口语梗并入库。
              // 工具只负责存储；"分析理解"由 LLM 在参数里完成——对应"不靠搜索"的诉求。
              const tag = String(args.tag || '').trim()
              const summary = String(args.summary || '').trim()
              if (!tag || !summary) {
                result = JSON.stringify({ error: 'tag 与 summary 必填' })
              } else {
                const added = await mobileMemeAdd(proj.name, {
                  tag,
                  summary,
                  fuseHint: args.fuseHint ? String(args.fuseHint) : undefined,
                  tags: Array.isArray(args.tags)
                    ? args.tags.map((t: unknown) => String(t))
                    : undefined,
                  score: typeof args.score === 'number' ? args.score : undefined,
                  status: 'approved'
                })
                result = `已入库：${added.entry.tag} — ${added.entry.summary}\nfuseHint: ${added.entry.fuseHint}\n当前梗库 ${added.bank.memes.length} 条`
              }
            } else if (name === 'read_relation_graph') {
              try {
                result = await readProjectFile('state/relation_graph.yaml')
              } catch {
                try {
                  result = await readProjectFile('relation_graph.yaml')
                } catch {
                  try {
                    result = await readProjectFile('state/relations.md')
                  } catch {
                    result = '（尚无关系图，可用 upsert_relation 添加）'
                  }
                }
              }
            } else if (name === 'upsert_relation') {
              const from = String(args.from || '').trim()
              const to = String(args.to || '').trim()
              const relation = String(args.relation || 'other').trim() || 'other'
              const note = args.note ? String(args.note) : ''
              if (!from || !to) {
                result = JSON.stringify({ error: 'from/to 必填' })
              } else {
                // 同步 YAML（族谱页权威源）+ 可读笔记
                type YNode = { type?: string; name?: string }
                type YEdge = {
                  id?: string
                  from: string
                  to: string
                  kind: string
                  label?: string
                  strength?: number
                  status?: string
                  notes?: string
                }
                type YGraph = {
                  updatedAt?: string
                  nodes: Record<string, YNode>
                  edges: YEdge[]
                }
                let g: YGraph = { nodes: {}, edges: [] }
                try {
                  const raw = await readProjectFile('state/relation_graph.yaml')
                  const parsed = YAML.parse(raw) as Partial<YGraph> | null
                  if (parsed && typeof parsed === 'object') {
                    g = {
                      updatedAt: parsed.updatedAt,
                      nodes:
                        parsed.nodes && typeof parsed.nodes === 'object'
                          ? (parsed.nodes as Record<string, YNode>)
                          : {},
                      edges: Array.isArray(parsed.edges) ? (parsed.edges as YEdge[]) : []
                    }
                  }
                } catch {
                  /* 新建 */
                }
                if (!g.nodes[from]) g.nodes[from] = { type: 'character', name: from }
                if (!g.nodes[to]) g.nodes[to] = { type: 'character', name: to }
                const kindMap: Record<string, string> = {
                  恋人: 'lover',
                  情侣: 'lover',
                  夫妻: 'marriage',
                  婚姻: 'marriage',
                  血缘: 'blood',
                  父子: 'blood',
                  母女: 'blood',
                  兄妹: 'blood',
                  师徒: 'master_disciple',
                  师父: 'master_disciple',
                  敌对: 'enemy',
                  仇人: 'enemy',
                  同盟: 'ally',
                  盟友: 'ally',
                  势力: 'faction'
                }
                const kind = kindMap[relation] || relation || 'other'
                const edgeId = `e-${from}-${to}-${kind}`.slice(0, 64)
                const exist = g.edges.findIndex(
                  (e) => e.from === from && e.to === to && (e.kind || 'other') === kind
                )
                const edge: YEdge = {
                  id: edgeId,
                  from,
                  to,
                  kind,
                  label: relation,
                  status: 'active',
                  notes: note || undefined
                }
                if (exist >= 0) g.edges[exist] = { ...g.edges[exist], ...edge }
                else g.edges.push(edge)
                g.updatedAt = new Date().toISOString()
                await mfsMkdir(await projectPath('state'))
                await writeProjectFile(
                  'state/relation_graph.yaml',
                  YAML.stringify(g, { lineWidth: 0 })
                )
                const line = `- ${from} → ${to}：${relation}${note ? `（${note}）` : ''}\n`
                let prev = ''
                try {
                  prev = await readProjectFile('state/relations.md')
                } catch {
                  prev = '# 人物关系\n\n'
                }
                await writeProjectFile('state/relations.md', prev + line)
                result = JSON.stringify({
                  ok: true,
                  path: 'state/relation_graph.yaml',
                  edge
                })
              }
            } else {
              result = JSON.stringify({ error: `未知工具 ${name}` })
            }
            emit({
              type: 'tool_result',
              runId,
              id: tc.id,
              name,
              ok: true,
              summary: result.slice(0, 120)
            })
          } catch (err) {
            result = JSON.stringify({
              error: err instanceof Error ? err.message : String(err)
            })
            emit({
              type: 'tool_result',
              runId,
              id: tc.id,
              name,
              ok: false,
              summary: result.slice(0, 120)
            })
          }
          history.push({ role: 'tool', tool_call_id: tc.id, content: result })
        }
      }

      const asst: ChatMessage = {
        id: uid(),
        role: 'assistant',
        content: assistantText || '（本轮无文本回复，可能已通过工具完成）',
        createdAt: new Date().toISOString()
      }
      const latest = (await getSession(sessionId)) ?? session
      latest.messages.push(asst)
      latest.updatedAt = new Date().toISOString()
      await saveSession(latest)
      emit({ type: 'done', runId, sessionId })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      emit({ type: 'error', runId, message: msg })
      emit({ type: 'done', runId, sessionId })
    } finally {
      abortByRun.delete(runId)
    }
  })()

  return { runId }
}

/** 手机连写：会话内串行触发「写下一章」 */
async function startMobileBookRun(opts?: {
  targetChapters?: number
  maxChaptersThisCall?: number
  sessionId?: string
}): Promise<BookStartResult> {
  const proj = requireProject()
  const written = await countWrittenChapters(proj.name)
  const target = Math.max(0, Math.floor(opts?.targetChapters || 0))
  const maxCall = Math.min(Math.max(opts?.maxChaptersThisCall || 5, 1), 20)
  let sessionId = opts?.sessionId
  if (!sessionId) {
    const s = await createSession('手机连写')
    sessionId = s.id
  }
  const runId = uid()
  bookState = {
    status: 'running',
    currentChapterId: await nextChapterId(proj.name),
    targetChapters: target || written + maxCall,
    written,
    repairAttempt: 0,
    maxRepairPerChapter: 2,
    lastMessage: '手机连写已开始',
    lastError: undefined,
    runId,
    agentBusy: true,
    agentRunId: null,
    sessionId,
    maxChaptersThisCall: maxCall,
    pauseRequested: false,
    stopRequested: false,
    updatedAt: new Date().toISOString()
  }

  void (async () => {
    let done = 0
    try {
      // 前置校验 API key：无 key 直接 paused，不空耗轮询重试
      const cfg = await getConfigInternal()
      const provider = cfg.providers.find((x) => x.id === cfg.activeProviderId) ?? cfg.providers[0]
      if (!provider?.apiKey) {
        bookState.status = 'paused'
        bookState.lastError = '未配置 API Key，请在设置中配置后再连写'
        bookState.agentBusy = false
        bookState.stopRequested = true
        bookState.updatedAt = new Date().toISOString()
        return
      }
      while (done < maxCall) {
        if (bookState.stopRequested) {
          bookState.status = 'idle'
          bookState.lastMessage = '已停止'
          break
        }
        if (bookState.pauseRequested) {
          bookState.status = 'paused'
          bookState.lastMessage = '已暂停'
          break
        }
        bookState.written = await countWrittenChapters(proj.name)
        if (bookState.targetChapters > 0 && bookState.written >= bookState.targetChapters) {
          bookState.status = 'completed'
          bookState.lastMessage = '已达目标章数'
          break
        }
        const chId = await nextChapterId(proj.name)
        bookState.currentChapterId = chId
        bookState.updatedAt = new Date().toISOString()
        const prompt = `请写下一章（章节 id 建议 ${chId}）。先 read_premise 与 list_chapters，再 write_chapter + commit_chapter。commit_chapter 必须提供与正文一致的结构化 changes，保证与前文连续，中文正文。`
        const { runId: turnId } = await runAgentTurn(sessionId!, prompt, { silentUser: true })
        bookState.agentRunId = turnId
        // 等待本轮结束
        let turnTimedOut = false
        await new Promise<void>((resolve) => {
          const t0 = Date.now()
          const tick = () => {
            if (!abortByRun.has(turnId)) {
              resolve()
              return
            }
            if (Date.now() - t0 > BOOK_TURN_WAIT_MS) {
              turnTimedOut = true
              resolve()
              return
            }
            window.setTimeout(tick, BOOK_POLL_TICK_MS)
          }
          tick()
        })
        if (turnTimedOut) {
          // 超时标失败，不静默 resolve
          bookState.repairAttempt += 1
          bookState.lastError = `章 ${chId} 本轮超时未落盘（${BOOK_TURN_WAIT_MS / 1000}s）`
          if (bookState.repairAttempt >= bookState.maxRepairPerChapter) {
            bookState.status = 'paused'
            bookState.lastError = '连续超时未落盘，已暂停。请检查 API 或在对话中手动写章。'
            break
          }
          continue
        }
        const after = await countWrittenChapters(proj.name)
        if (after > bookState.written) {
          bookState.written = after
          done += 1
          bookState.repairAttempt = 0
          bookState.lastMessage = `已落地第 ${after} 章`
        } else {
          bookState.repairAttempt += 1
          bookState.lastError = `章 ${chId} 可能未过门禁，重试 ${bookState.repairAttempt}`
          if (bookState.repairAttempt >= bookState.maxRepairPerChapter) {
            bookState.status = 'paused'
            bookState.lastError = `连续未落盘，已暂停。请检查 API 或在对话中手动写章。`
            break
          }
        }
      }
      if (bookState.status === 'running') {
        bookState.status =
          bookState.targetChapters > 0 && bookState.written >= bookState.targetChapters
            ? 'completed'
            : 'paused'
        bookState.lastMessage =
          bookState.status === 'completed' ? '本批连写完成' : '本批调用次数用尽，可点继续'
      }
    } catch (e) {
      bookState.status = 'failed'
      bookState.lastError = e instanceof Error ? e.message : String(e)
    } finally {
      bookState.agentBusy = false
      bookState.agentRunId = null
      bookState.updatedAt = new Date().toISOString()
    }
  })()

  return {
    runId,
    status: toBookView(),
    message: `手机连写已启动：本批最多 ${maxCall} 章（会话内串行，非桌面 BookRunner）`
  }
}

export function isNativeMobile(): boolean {
  return Capacitor.isNativePlatform()
}

// 监听器 handle 保存，用于 destroyMobileApi 清理；幂等守卫防多次调用累积
let mobileApiInstance: ElectronAPI | null = null
let mobileListeners: Array<() => void> = []

export function destroyMobileApi(): void {
  for (const off of mobileListeners) {
    try { off() } catch { /* ignore */ }
  }
  mobileListeners = []
  mobileApiInstance = null
}

export async function createMobileApi(): Promise<ElectronAPI> {
  if (mobileApiInstance) return mobileApiInstance
  await mfsMkdir(NOVELS)

  // 注入共享 IO 后端，让 shared/services 纯逻辑可在手机运行
  setProjectIO(
    new MfsProjectIO({
      getProjectName: () => {
        if (!current) throw new Error('请先打开小说项目')
        return current.name
      }
    })
  )
  hydrateSharedContinuity()
  // Continuity / Skills 宿主（配置 + LLM + 门禁扩展）
  injectMobileSharedHosts({
    getConfigInternal,
    chatComplete: ({ system, user, signal }) => chatJsonOnce(system, user, signal)
  })

  // 系统返回键 + 切后台暂停连写（只绑一次）
  try {
    const { App } = await import('@capacitor/app')
    const h1 = await App.addListener('backButton', ({ canGoBack }) => {
      // UI 层会优先处理；此处仅作兜底：若连写中则暂停
      if (bookState.status === 'running') {
        bookState.pauseRequested = true
        bookState.status = 'paused'
        bookState.lastMessage = '系统返回：已暂停连写'
        bookState.updatedAt = new Date().toISOString()
        return
      }
      if (canGoBack && typeof window !== 'undefined' && window.history.length > 1) {
        window.history.back()
      }
    })
    mobileListeners.push(() => { void h1.remove() })

    const h2 = await App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive && bookState.status === 'running') {
        bookState.pauseRequested = true
        bookState.status = 'paused'
        bookState.lastMessage = '进入后台：已自动暂停连写'
        bookState.updatedAt = new Date().toISOString()
        if (bookState.agentRunId) {
          abortByRun.get(bookState.agentRunId)?.abort()
        }
      }
      // 从后台恢复时清目录缓存，防止外部清数据后 mkdir 被跳过
      if (isActive) clearDirCache()
    })
    mobileListeners.push(() => { void h2.remove() })
  } catch {
    /* 非原生或插件不可用 */
  }

  const api: ElectronAPI = {
    project: {
      create: async (input) => {
        return createNovelFromBrief({
          brief: input.name,
          genre: input.genre,
          title: input.name
        })
      },
      createFromBrief: (input) => createNovelFromBrief(input),
      seedDeck: async (input) => {
        const idx = await seedIndexMobile(input.path)
        return seedAnalyzeMobile({
          path: input.path,
          chapterIndexes: input.chapterIndexes?.length
            ? input.chapterIndexes
            : idx.defaultSelected,
          cardCount: input.cardCount,
          preferLlm: input.preferLlm
        })
      },
      seedIndex: (path) => seedIndexMobile(path),
      seedAnalyze: (input) => seedAnalyzeMobile(input),
      createFromCard: async (input) => {
        const meta = await createNovelFromBrief({
          brief: input.card.brief || input.card.logline,
          genre: input.card.genre,
          title: input.card.title
        })
        // 对齐桌面：落开书卡与拆书笔记，便于后续 Agent 读取
        try {
          await writeProjectFile(
            'bible/open_card.json',
            JSON.stringify(input.card, null, 2)
          )
          if (input.analysis) {
            await writeProjectFile(
              'bible/seed_analysis.md',
              [
                '# 拆书精华',
                '',
                '## 总评',
                input.analysis.overall || '',
                '',
                '## 黄金三章',
                input.analysis.goldenThree || '',
                '',
                '## 章精华',
                ...(input.analysis.chapterEssences || []).map((e, i) => `${i + 1}. ${e}`),
                '',
                '## 可迁移',
                ...(input.analysis.transferable || []).map((t) => `- ${t}`),
                '',
                '## 选中章',
                ...(input.analysis.selectedTitles || []).map((t) => `- ${t}`)
              ].join('\n')
            )
          }
          if (input.attachSourceNotes !== false && input.source) {
            await writeProjectFile(
              'bible/source_notes.md',
              [
                '# 参考源笔记（禁止照搬名场面道具）',
                '',
                `- 参考题名：${input.source.title}`,
                `- 题材：${input.source.genre}`,
                `- 章数：${input.source.chapterCount}`,
                '',
                '## 样本头',
                (input.source.sampleHead || '').slice(0, 1200),
                '',
                '## 早期节拍',
                ...(input.source.earlyBeats || []).map((b) => `- ${b}`)
              ].join('\n')
            )
          }
          await writeProjectFile(
            'bible/premise.md',
            [
              `# 前提`,
              '',
              input.card.brief || input.card.logline,
              '',
              `类型：${input.card.genre || ''}`,
              `主角：${input.card.protagonist || ''}`,
              `冲突：${input.card.conflict || ''}`,
              `角度：${input.card.angle || ''}`,
              '',
              '## 卖点',
              ...(input.card.sellPoints || []).map((s) => `- ${s}`),
              '',
              '## 禁忌',
              ...(input.card.bans || []).map((b) => `- ${b}`)
            ].join('\n')
          )
        } catch {
          /* 非致命 */
        }
        return meta
      },
      open: async (dirPath) => {
        // 手机选文件夹会返回 mobile-pick://：按导入小说处理并建/打开项目
        if (isMobilePickPath(dirPath)) {
          const res = await importNovelMobile({
            filePath: dirPath,
            createIfMissing: true
          })
          if (!current && res.project) current = res.project
          if (!current) throw new Error('导入后未能打开项目')
          resetSkillsBootstrap()
          try {
            await sharedInitProjectSkills()
          } catch {
            /* ignore */
          }
          void refreshMobileStyleHints()
          return current
        }
        return openProject(dirPath)
      },
      close: async () => {
        current = null
        resetSkillsBootstrap()
        clearMobileStyleHints()
        return { ok: true as const }
      },
      get: async () => current,
      tree: () => getProjectTree(),
      readFile: (rel) => readProjectFile(rel),
      writeFile: async (rel, content) => {
        await writeProjectFile(rel, content)
      },
      listRecent: async () => (await getConfigMasked()).recentProjects,
      listNovels: () => listNovels(),
      deleteNovel: async (dirPath) => {
        await mfsRm(dirPath.replace(/\\/g, '/'), true)
        if (current?.rootPath === dirPath || current?.rootPath.replace(/\\/g, '/') === dirPath) {
          current = null
          resetSkillsBootstrap()
          clearMobileStyleHints()
        }
        return { ok: true as const, path: dirPath, message: '已删除' }
      },
      importReference: async (input) => {
        const { text, fileName } = resolveImportText(input)
        if (!current) throw new Error('请先打开或创建小说项目')
        const title =
          (input.title ?? '').trim() ||
          guessTitleFromText(text, fileName) ||
          '参考书'
        const chunk = 120_000
        const parts: string[] = []
        for (let i = 0; i < text.length; i += chunk) {
          parts.push(text.slice(i, i + chunk))
        }
        if (!parts.length) parts.push(text)
        const files: string[] = []
        await mfsMkdir(await projectPath('references', 'raw'))
        for (let i = 0; i < parts.length; i++) {
          const rel = `references/raw/${safeName(title)}-p${String(i + 1).padStart(2, '0')}.md`
          await writeProjectFile(rel, `# ${title} · 分片 ${i + 1}\n\n${parts[i]}`)
          files.push(rel)
        }
        if (input.filePath && isMobilePickPath(input.filePath)) {
          releasePicked(input.filePath)
        }
        return {
          title,
          totalChars: text.replace(/\s/g, '').length,
          parts: parts.length,
          files
        }
      },
      importNovel: (input) => importNovelMobile(input),
      exportBook: async () => {
        const proj = requireProject()
        let tree: string[] = []
        try {
          tree = await mfsReaddir(await projectPath('chapters'))
        } catch {
          tree = []
        }
        const parts: string[] = []
        for (const f of tree.sort()) {
          if (!f.endsWith('.md')) continue
          parts.push(await readProjectFile(`chapters/${f}`))
        }
        if (!parts.length) throw new Error('暂无章节可导出，请先写章或导入小说')
        const body = parts.join('\n\n---\n\n')
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
        const baseName = `${safeName(proj.name)}-${stamp}.md`
        const path = `export/${baseName}`
        await writeProjectFile(path, body)

        // 同步到系统文档目录，用户可在「文件」App 中找到
        let docsPath = ''
        try {
          docsPath = await mfsWriteDocuments(`小说台导出/${baseName}`, body)
        } catch {
          /* 部分机型 Documents 不可写，仍可分享 */
        }

        const shareMode = await shareOrDownloadText(baseName, body)
        const where =
          shareMode === 'share'
            ? '已调起系统分享（微信/网盘/文件等）'
            : shareMode === 'download'
              ? '已触发下载/保存'
              : docsPath
                ? `已写入文档/小说台导出/${baseName}`
                : `已写入应用内 ${path}`

        return {
          path: docsPath ? `文档/小说台导出/${baseName}` : path,
          chapterCount: parts.length,
          // App toast 主要看 path；把说明塞进 path 可读串
          ...( { message: `${where} · ${parts.length} 章` } as { message?: string })
        }
      },
      exportVolumes: async (opts) => {
        const proj = requireProject()
        const volSize = Math.max(10, Math.min(opts?.volumeSize || 50, 200))
        let names: string[] = []
        try {
          names = (await mfsReaddir(await projectPath('chapters')))
            .filter((f) => f.endsWith('.md'))
            .sort()
        } catch {
          names = []
        }
        if (!names.length) throw new Error('暂无章节可导出')
        const paths: string[] = []
        for (let i = 0; i < names.length; i += volSize) {
          const slice = names.slice(i, i + volSize)
          const parts: string[] = []
          for (const f of slice) {
            parts.push(await readProjectFile(`chapters/${f}`))
          }
          const vol = Math.floor(i / volSize) + 1
          const baseName = `${safeName(proj.name)}-卷${vol}-${slice.length}章.md`
          const body = parts.join('\n\n---\n\n')
          const rel = `export/${baseName}`
          await writeProjectFile(rel, body)
          try {
            await mfsWriteDocuments(`小说台导出/${baseName}`, body)
          } catch {
            /* */
          }
          paths.push(rel)
        }
        if (opts?.alsoFull !== false) {
          const full = await api.project.exportBook()
          paths.push(full.path)
        }
        return {
          paths,
          chapterCount: names.length,
          message: `已分 ${paths.length} 个文件导出（每卷约 ${volSize} 章）`
        }
      },
      backup: async () => {
        const r = await api.project.exportBook()
        return {
          path: r.path,
          files: r.chapterCount,
          message: `已备份/导出到 ${r.path}`
        }
      },
      exportPackage: () => exportMobileProjectPackage(),
      importPackage: (input) => importMobileProjectPackage(input),
      openInFolder: async (dirPath?: string) => {
        // 手机无法像桌面一样打开应用私有目录；改为：导出全书并分享
        try {
          if (dirPath && (!current || current.rootPath !== dirPath)) {
            // 书架点「导出」时可能尚未 open 该书
            if (!isMobilePickPath(dirPath)) {
              await openProject(dirPath)
            }
          }
          if (!current) {
            await Dialog.alert({
              title: '手机版',
              message:
                '请先打开一本书，再用「导出小说」分享到微信/网盘/下载目录。'
            })
            return { ok: true as const, path: dirPath || NOVELS }
          }
          const r = await api.project.exportBook()
          await Dialog.alert({
            title: '已导出小说',
            message: `共 ${r.chapterCount} 章。\n${r.path}\n\n若弹出系统分享面板，可选微信/文件管理器保存到任意文件夹。`
          })
          return { ok: true as const, path: r.path }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          await Dialog.alert({ title: '导出失败', message: msg })
          return { ok: true as const, path: dirPath || current?.rootPath || NOVELS }
        }
      }
    },
    config: {
      get: () => getConfigMasked(),
      set: (patch) => setConfig(patch),
      test: () => testConnection(),
      listModels: () => listModelsMobile(),
      probeEndpoint: (input) => probeEndpointMobile(input)
    },
    agent: {
      listSessions: () => listSessions(),
      createSession: (title) => createSession(title),
      getSession: (id) => getSession(id),
      deleteSession: async (id) => {
        await deleteSession(id)
        return { ok: true as const, id }
      },
      send: (sessionId, content, _mentions?) => runAgentTurn(sessionId, content),
      cancel: async (runId) => {
        abortByRun.get(runId)?.abort()
        abortByRun.delete(runId)
      },
      onEvent: (handler) => {
        listeners.add(handler)
        return () => listeners.delete(handler)
      }
    },
    book: {
      status: async () => {
        if (current) {
          bookState.written = await countWrittenChapters(current.name)
        }
        return toBookView()
      },
      start: (opts) => startMobileBookRun(opts),
      pause: async (reason?: string) => {
        bookState.pauseRequested = true
        if (bookState.status === 'running') {
          bookState.status = 'paused'
          bookState.lastMessage = reason || '已暂停'
          bookState.updatedAt = new Date().toISOString()
        }
        return toBookView()
      },
      resume: async (opts) => {
        if (bookState.status === 'paused' || bookState.status === 'failed') {
          return startMobileBookRun({
            targetChapters: bookState.targetChapters || opts?.maxChaptersThisCall,
            maxChaptersThisCall: opts?.maxChaptersThisCall,
            sessionId: opts?.sessionId || bookState.sessionId
          })
        }
        return startMobileBookRun({
          maxChaptersThisCall: opts?.maxChaptersThisCall,
          sessionId: opts?.sessionId
        })
      },
      stop: async () => {
        bookState.stopRequested = true
        bookState.pauseRequested = true
        if (bookState.agentRunId) {
          abortByRun.get(bookState.agentRunId)?.abort()
        }
        bookState.status = 'idle'
        bookState.agentBusy = false
        bookState.lastMessage = '已停止'
        bookState.updatedAt = new Date().toISOString()
        return toBookView()
      }
    },
    skills: {
      list: async (filter) => {
        requireProject()
        return sharedListSkills(filter)
      },
      get: async (id) => {
        requireProject()
        return sharedGetSkill(id)
      },
      create: async (input) => {
        requireProject()
        return sharedCreateSkill(input)
      },
      update: async (input) => {
        requireProject()
        return sharedUpdateSkill(input)
      },
      evolve: async (input) => {
        requireProject()
        return sharedEvolveSkill(input)
      },
      rate: async (input) => {
        requireProject()
        return sharedRateSkill(input)
      },
      rollback: async (id, toVersion) => {
        requireProject()
        return sharedRollbackSkill(id, toVersion)
      },
      upgradeStale: async () => {
        requireProject()
        return sharedUpgradeStaleSkills()
      },
      history: async (id) => {
        requireProject()
        return sharedListSkillHistory(id)
      },
      duplicate: async (id, newId) => {
        requireProject()
        return sharedDuplicateSkill(id, newId)
      },
      exportPack: async (ids) => {
        requireProject()
        return sharedExportSkillPack(ids)
      },
      importPack: async (input) => {
        requireProject()
        return sharedImportSkillPack(input)
      },
      setStatus: async (id, status) => {
        requireProject()
        return sharedSetSkillStatus(id, status)
      }
    },
    meme: {
      list: async (filter) => {
        const proj = requireProject()
        return mobileMemeList(proj.name, filter)
      },
      fetch: async (input) => {
        const proj = requireProject()
        return mobileMemeFetch(proj.name, input)
      },
      add: async (input) => {
        const proj = requireProject()
        return mobileMemeAdd(proj.name, input)
      },
      update: async (input) => {
        const proj = requireProject()
        return mobileMemeUpdate(proj.name, input)
      },
      remove: async (id) => {
        const proj = requireProject()
        return mobileMemeRemove(proj.name, id)
      },
      removeMany: async (ids) => {
        const proj = requireProject()
        return mobileMemeRemoveMany(proj.name, ids)
      },
      pick: async (input) => {
        const proj = requireProject()
        return mobileMemePick(proj.name, input)
      }
    },
    dialog: {
      openDir: async () => {
        // 原生 SAF 多选；返回 mobile-pick://，由 project.open / seedIndex 消费
        try {
          return await pickTextFolder()
        } catch (e) {
          throw new Error(
            e instanceof Error
              ? e.message
              : '无法打开系统文件管理器，请改用「选择小说文件」或重启应用后再试'
          )
        }
      },
      saveDir: async () => null,
      openFile: async (filters) => {
        try {
          const wantsProjectPackage = filters?.some((filter) =>
            filter.extensions.some((extension) => extension.toLowerCase().replace(/^\./, '') === 'xxsbook')
          )
          if (wantsProjectPackage) return await pickProjectPackage()
          return await pickTextFile({
            accept: '.txt,.md,.text,.markdown,text/plain,text/markdown,*/*'
          })
        } catch (e) {
          throw new Error(
            e instanceof Error
              ? e.message
              : '无法打开系统文件管理器，请重启应用后再试'
          )
        }
      }
    }
  }

  mobileApiInstance = api
  return api
}