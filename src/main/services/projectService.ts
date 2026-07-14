import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
  copyFileSync
} from 'fs'
import { dirname, join, relative, resolve } from 'path'
import { v4 as uuid } from 'uuid'
import { getPlatform } from '../platform'
import YAML from 'yaml'
import {
  NOVEL_DIRS,
  type FileTreeNode,
  type NovelProgress,
  type NovelProjectMeta
} from '@shared/types'
import { getConfigInternal, pushRecentProject, removeRecentProject } from './configService'

let currentProject: NovelProjectMeta | null = null

/** 单文件读写上限，防 IPC/内存炸裂 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024

function assertProject(): NovelProjectMeta {
  if (!currentProject) throw new Error('尚未打开小说项目')
  return currentProject
}

function normalizeForCompare(p: string): string {
  const resolved = resolve(p)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Resolve relative path inside project root; throw on escape */
export function resolveProjectPath(relPath: string): string {
  const proj = assertProject()
  if (!relPath || typeof relPath !== 'string') {
    throw new Error('路径无效')
  }
  if (/^[a-zA-Z]:[\\/]/.test(relPath) || relPath.startsWith('/') || relPath.startsWith('\\')) {
    throw new Error(`禁止绝对路径: ${relPath}`)
  }
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (cleaned.split('/').some((seg) => seg === '..')) {
    throw new Error(`路径越界: ${relPath}`)
  }
  const abs = resolve(proj.rootPath, cleaned)
  const root = resolve(proj.rootPath)
  const absN = normalizeForCompare(abs)
  const rootN = normalizeForCompare(root)
  const prefix =
    rootN.endsWith('\\') || rootN.endsWith('/')
      ? rootN
      : rootN + (process.platform === 'win32' ? '\\' : '/')
  if (absN !== rootN && !absN.startsWith(prefix)) {
    throw new Error(`路径越界: ${relPath}`)
  }
  const rel = relative(root, abs)
  if (rel.startsWith('..') || rel === '..') {
    throw new Error(`路径越界: ${relPath}`)
  }
  return abs
}

export function getCurrentProject(): NovelProjectMeta | null {
  return currentProject
}

/** 关闭当前项目（回到书架时调用） */
export function closeProject(): void {
  currentProject = null
}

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
  external?: boolean
}

function countChapters(root: string): number {
  try {
    const dir = join(root, 'chapters')
    if (!existsSync(dir)) return 0
    return readdirSync(dir).filter((f) => f.endsWith('.md')).length
  } catch {
    return 0
  }
}

function countSessions(root: string): number {
  try {
    const dir = join(root, 'agent', 'sessions')
    if (!existsSync(dir)) return 0
    return readdirSync(dir).filter((f) => f.endsWith('.json')).length
  } catch {
    return 0
  }
}

function isUnderNovelsRoot(dirPath: string): boolean {
  try {
    const abs = resolve(dirPath)
    const root = resolve(getNovelsRoot())
    const absN = process.platform === 'win32' ? abs.toLowerCase() : abs
    const rootN = process.platform === 'win32' ? root.toLowerCase() : root
    if (absN === rootN) return false
    const sep = process.platform === 'win32' ? '\\' : '/'
    return absN.startsWith(rootN + sep)
  } catch {
    return false
  }
}

function readShelfMeta(dirPath: string): NovelShelfItem | null {
  try {
    if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) return null
    const metaPath = join(dirPath, 'project.json')
    const folderName = dirPath.split(/[/\\]/).filter(Boolean).pop() || '未命名'
    let meta: Partial<NovelProjectMeta> = {}
    if (existsSync(metaPath)) {
      meta = JSON.parse(readFileSync(metaPath, 'utf8')) as NovelProjectMeta
    }
    const st = statSync(dirPath)
    const name = (meta.name || folderName).trim() || folderName
    return {
      id: meta.id || folderName,
      name,
      genre: meta.genre || '未分类',
      rootPath: dirPath,
      createdAt: meta.createdAt || st.birthtime?.toISOString?.() || st.mtime.toISOString(),
      updatedAt: meta.updatedAt || st.mtime.toISOString(),
      currentChapter: meta.currentChapter,
      chapterCount: countChapters(dirPath),
      sessionCount: countSessions(dirPath),
      external: !isUnderNovelsRoot(dirPath)
    }
  } catch {
    return null
  }
}

/**
 * 书架列表：novels 根目录下的项目 + 最近列表中仍存在的路径（去重）。
 */
export function listNovels(): NovelShelfItem[] {
  const map = new Map<string, NovelShelfItem>()
  const norm = (p: string) =>
    process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p)

  const add = (dir: string) => {
    const item = readShelfMeta(dir)
    if (!item) return
    map.set(norm(item.rootPath), item)
  }

  try {
    const root = getNovelsRoot()
    for (const name of readdirSync(root)) {
      if (name.startsWith('.')) continue
      add(join(root, name))
    }
  } catch {
    /* */
  }

  try {
    const recent = getConfigInternal().recentProjects ?? []
    for (const p of recent) add(p)
  } catch {
    /* */
  }

  return [...map.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/**
 * 删除小说项目目录；若为当前打开项目则先关闭。
 * 仅允许 novels 根内项目，或 recent 中的已登记路径（仍须存在 project.json 或 novels 下）。
 */
export function deleteNovelProject(dirPath: string): { ok: true; path: string; message: string } {
  const abs = resolve((dirPath ?? '').trim())
  if (!abs || !existsSync(abs)) throw new Error('项目路径不存在')
  if (!statSync(abs).isDirectory()) throw new Error('路径不是文件夹')

  const novelsRoot = resolve(getNovelsRoot())
  const absN = process.platform === 'win32' ? abs.toLowerCase() : abs
  const rootN = process.platform === 'win32' ? novelsRoot.toLowerCase() : novelsRoot
  const underNovels =
    absN === rootN
      ? false
      : absN.startsWith(rootN + (process.platform === 'win32' ? '\\' : '/'))

  const recent = getConfigInternal().recentProjects ?? []
  const inRecent = recent.some((p) => {
    const n = process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p)
    return n === absN
  })

  if (!underNovels && !inRecent) {
    throw new Error('只能删除 novels 目录或最近打开列表中的书稿')
  }
  if (absN === rootN) throw new Error('不能删除 novels 根目录')

  // 有 project.json 更安全；无则要求必须在 novels 下且像书稿目录
  const hasMeta = existsSync(join(abs, 'project.json'))
  const hasChapters = existsSync(join(abs, 'chapters'))
  if (!hasMeta && !hasChapters && !underNovels) {
    throw new Error('未识别为小说项目，拒绝删除')
  }

  if (currentProject && resolve(currentProject.rootPath) === abs) {
    currentProject = null
  }

  rmSync(abs, { recursive: true, force: true })
  removeRecentProject(abs)

  return {
    ok: true,
    path: abs,
    message: `已删除书稿：${abs.split(/[/\\]/).filter(Boolean).pop() || abs}`
  }
}

/** 小说默认存放根：config.novelsRoot 或 userData/novels */
export function getNovelsRoot(): string {
  const cfg = getConfigInternal()
  const custom = (cfg.novelsRoot ?? '').trim()
  if (custom) {
    mkdirSync(custom, { recursive: true })
    return custom
  }
  const root = join(getPlatform().userDataPath(), 'novels')
  mkdirSync(root, { recursive: true })
  return root
}

/** 从 brief 提取安全文件夹名/书名 */
export function deriveNovelTitle(brief: string, preferred?: string): string {
  const raw = (preferred ?? '').trim() || extractTitleFromBrief(brief)
  let name = raw
    .replace(/[<>:"|?*\\/]/g, '')
    .replace(/\s+/g, '')
    .slice(0, 24)
  if (!name) name = `未命名小说_${new Date().toISOString().slice(0, 10)}`
  return name
}

function extractTitleFromBrief(brief: string): string {
  const text = brief.trim()
  if (!text) return ''
  // 「书名：xxx」「《xxx》」优先
  const m1 = text.match(/[《「]([^》」]{1,20})[》」]/)
  if (m1?.[1]) return m1[1]
  const m2 = text.match(/(?:书名|标题|叫)\s*[：:]\s*([^\n，。,.]{1,20})/)
  if (m2?.[1]) return m2[1].trim()
  // 取前若干汉字/词
  const firstLine = text.split(/\r?\n/)[0].replace(/[，。！？、,.!?;；]/g, ' ').trim()
  const chars = firstLine.replace(/\s+/g, '').slice(0, 12)
  return chars || '新小说'
}

function uniqueProjectDir(parent: string, baseName: string): string {
  let name = baseName
  let n = 2
  while (existsSync(join(parent, name))) {
    name = `${baseName}_${n}`
    n += 1
    if (n > 99) {
      name = `${baseName}_${Date.now()}`
      break
    }
  }
  return name
}

export function createProject(parentDir: string, name: string, genre = '未分类'): NovelProjectMeta {
  const safeName = name.trim().replace(/[<>:"|?*]/g, '_')
  if (!safeName) throw new Error('项目名无效')
  const rootPath = join(parentDir, safeName)
  if (existsSync(rootPath)) throw new Error(`目录已存在: ${rootPath}`)
  mkdirSync(rootPath, { recursive: true })

  for (const d of NOVEL_DIRS) {
    mkdirSync(join(rootPath, d), { recursive: true })
  }

  const now = new Date().toISOString()
  const meta: NovelProjectMeta = {
    id: uuid(),
    name: safeName,
    genre,
    rootPath,
    createdAt: now,
    updatedAt: now
  }

  writeFileSync(join(rootPath, 'project.json'), JSON.stringify(meta, null, 2), 'utf8')
  writeFileSync(
    join(rootPath, 'premise.md'),
    `# ${safeName}\n\n> 类型：${genre}\n\n## 一句话卖点\n\n（待填写）\n\n## 核心冲突\n\n（待填写）\n`,
    'utf8'
  )
  writeFileSync(join(rootPath, 'state', 'character_state.yaml'), 'characters: {}\n', 'utf8')
  writeFileSync(join(rootPath, 'state', 'plot_threads.yaml'), 'threads: []\n', 'utf8')
  writeFileSync(
    join(rootPath, 'state', 'continuity.yaml'),
    'timeline: []\nlocations: []\nrelations: []\n',
    'utf8'
  )
  writeFileSync(
    join(rootPath, 'state', 'fact_snapshot.yaml'),
    YAML.stringify({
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
    }),
    'utf8'
  )
  writeFileSync(
    join(rootPath, 'settings', 'hard_rules.md'),
    `# 世界观硬约束（五大规则精简）

> 写章门禁会读取本文件。每条一行，尽量可判定。

## 世界观
- （例：凡人不可无媒介飞行）

## 角色
- （例：主角不无故背叛同伴）

## 势力 / 地点 / 剧情
- （待填写）
`,
    'utf8'
  )
  writeFileSync(
    join(rootPath, 'state', 'progress.yaml'),
    YAML.stringify({
      currentChapter: '',
      lastEnding: '',
      chapterHook: '',
      nextOpening: '',
      nextCoreSuspense: '',
      updatedAt: now
    } satisfies NovelProgress),
    'utf8'
  )
  writeFileSync(
    join(rootPath, 'state', 'global_summary.yaml'),
    YAML.stringify({
      version: 1,
      chapterCount: 0,
      rolling: '',
      logline: '',
      mainFocus: '',
      redLines: []
    }),
    'utf8'
  )
  writeFileSync(
    join(rootPath, 'state', 'story_bible.yaml'),
    YAML.stringify({
      version: 1,
      premise: '',
      genre,
      protagonistArc: '',
      ironLaws: [],
      bans: [],
      pacingNotes: '前期立人设与主线钩子；中期多弧并行勿爆坑；后期收束战略伏笔。',
      targetChapters: 0,
      arcs: []
    }),
    'utf8'
  )
  mkdirSync(join(rootPath, 'state', 'summaries', 'chapters'), { recursive: true })
  mkdirSync(join(rootPath, 'state', 'summaries', 'volumes'), { recursive: true })
  writeFileSync(join(rootPath, 'agent', 'memory.md'), '# 项目记忆\n\n', 'utf8')
  writeFileSync(
    join(rootPath, 'state', 'relation_graph.yaml'),
    YAML.stringify({ version: 1, nodes: {}, edges: [] }),
    'utf8'
  )

  currentProject = meta
  pushRecentProject(rootPath)

  // 技能库种子（依赖 currentProject）
  try {
    // 延迟 require 避免循环：projectService ← skills ← projectService
    const { initProjectSkills } = require('./agent/skills') as typeof import('./agent/skills')
    initProjectSkills()
  } catch {
    /* skills 可选 */
  }

  return meta
}

/**
 * 一句话开书：无需用户选文件夹。
 * 自动起名 → 落盘到 novels 根目录 → 写入 brief。
 */
export function createNovelFromBrief(opts: {
  brief: string
  genre?: string
  title?: string
}): NovelProjectMeta {
  const brief = (opts.brief ?? '').trim()
  if (!brief) throw new Error('请先描述小说大概内容')
  const parent = getNovelsRoot()
  const baseTitle = deriveNovelTitle(brief, opts.title)
  const name = uniqueProjectDir(parent, baseTitle)
  const genre = (opts.genre ?? '').trim() || guessGenre(brief)
  const meta = createProject(parent, name, genre)

  const premise = `# ${meta.name}

> 类型：${genre}

## 用户原始想法

${brief}

## 一句话卖点

（由 Agent 根据想法提炼）

## 核心冲突

（待填写）
`
  writeFileSync(join(meta.rootPath, 'premise.md'), premise, 'utf8')
  writeFileSync(
    join(meta.rootPath, 'agent', 'memory.md'),
    `# 项目记忆\n\n- 开书想法：${brief.slice(0, 500)}\n`,
    'utf8'
  )
  writeFileSync(
    join(meta.rootPath, 'state', 'story_bible.yaml'),
    YAML.stringify({
      version: 1,
      premise: brief.slice(0, 800),
      genre,
      protagonistArc: '',
      ironLaws: [],
      bans: [],
      pacingNotes: '前期立人设与主线钩子；中期多弧并行勿爆坑；后期收束战略伏笔。',
      targetChapters: 0,
      // 开书 framing（可被 architect 精炼；不阻塞主链）
      sellPoints: [
        brief.slice(0, 80).replace(/\s+/g, ' ').trim() || '核心冲突待提炼',
        genre ? `${genre}向阅读快感` : '类型爽点待定'
      ],
      first30Promise: `前 30 章：立住主角与主冲突，兑现「${brief.slice(0, 40).replace(/\s+/g, ' ').trim()}…」的读者期待；每章有钩子，勿堆设定。`,
      readerFeel: '追更欲 + 人物代入 + 主线清晰',
      titleCandidates: [],
      arcs: [
        {
          id: 'main',
          title: '主线',
          kind: 'main',
          status: 'active',
          priority: 1,
          summary: brief.slice(0, 300)
        }
      ]
    }),
    'utf8'
  )
  writeFileSync(
    join(meta.rootPath, 'state', 'global_summary.yaml'),
    YAML.stringify({
      version: 1,
      chapterCount: 0,
      rolling: '',
      logline: brief.slice(0, 200),
      mainFocus: brief.slice(0, 200),
      redLines: []
    }),
    'utf8'
  )
  return meta
}

function guessGenre(brief: string): string {
  const map: Array<[RegExp, string]> = [
    [/都市|异能|重生|职场/, '都市'],
    [/玄幻|修仙|仙侠|灵气/, '玄幻'],
    [/科幻|星际|赛博|未来/, '科幻'],
    [/悬疑|推理|犯罪|密室/, '悬疑'],
    [/言情|甜宠|虐恋|豪门/, '言情'],
    [/历史|架空王朝|穿越古代/, '历史'],
    [/游戏|副本|系统|升级/, '游戏']
  ]
  for (const [re, g] of map) {
    if (re.test(brief)) return g
  }
  return '未分类'
}

export function openProject(dirPath: string): NovelProjectMeta {
  const metaPath = join(dirPath, 'project.json')
  if (!existsSync(metaPath)) {
    const now = new Date().toISOString()
    const name = dirPath.split(/[/\\]/).filter(Boolean).pop() || '未命名'
    for (const d of NOVEL_DIRS) {
      mkdirSync(join(dirPath, d), { recursive: true })
    }
    const meta: NovelProjectMeta = {
      id: uuid(),
      name,
      genre: '未分类',
      rootPath: dirPath,
      createdAt: now,
      updatedAt: now
    }
    writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8')
    if (!existsSync(join(dirPath, 'premise.md'))) {
      writeFileSync(join(dirPath, 'premise.md'), `# ${name}\n\n`, 'utf8')
    }
    ensureProgressFile(dirPath)
    currentProject = meta
    pushRecentProject(dirPath)
    try {
      const { ensureSkillsBootstrap } = require('./agent/skills') as typeof import('./agent/skills')
      ensureSkillsBootstrap()
    } catch {
      /* optional */
    }
    return meta
  }

  const raw = JSON.parse(readFileSync(metaPath, 'utf8')) as NovelProjectMeta
  const meta: NovelProjectMeta = { ...raw, rootPath: dirPath }
  ensureProgressFile(dirPath)
  currentProject = meta
  pushRecentProject(dirPath)
  try {
    const { ensureSkillsBootstrap } = require('./agent/skills') as typeof import('./agent/skills')
    ensureSkillsBootstrap()
  } catch {
    /* optional */
  }
  return meta
}

function ensureProgressFile(root: string): void {
  const stateDir = join(root, 'state')
  if (!existsSync(stateDir)) mkdirSync(stateDir, { recursive: true })
  mkdirSync(join(stateDir, 'changes'), { recursive: true })
  mkdirSync(join(root, 'outlines', 'blueprints'), { recursive: true })
  const p = join(stateDir, 'progress.yaml')
  if (!existsSync(p)) {
    writeFileSync(
      p,
      YAML.stringify({
        currentChapter: '',
        lastEnding: '',
        chapterHook: '',
        nextOpening: '',
        nextCoreSuspense: '',
        updatedAt: new Date().toISOString()
      }),
      'utf8'
    )
  }
  const snap = join(stateDir, 'fact_snapshot.yaml')
  if (!existsSync(snap)) {
    writeFileSync(
      snap,
      YAML.stringify({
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
      }),
      'utf8'
    )
  }
  const rules = join(root, 'settings', 'hard_rules.md')
  if (!existsSync(join(root, 'settings'))) mkdirSync(join(root, 'settings'), { recursive: true })
  if (!existsSync(rules)) {
    writeFileSync(
      rules,
      `# 世界观硬约束\n\n- （待填写）\n`,
      'utf8'
    )
  }
  mkdirSync(join(stateDir, 'summaries', 'chapters'), { recursive: true })
  mkdirSync(join(stateDir, 'summaries', 'volumes'), { recursive: true })
  const globalSum = join(stateDir, 'global_summary.yaml')
  if (!existsSync(globalSum)) {
    writeFileSync(
      globalSum,
      YAML.stringify({
        version: 1,
        chapterCount: 0,
        rolling: '',
        mainFocus: '',
        redLines: []
      }),
      'utf8'
    )
  }
  const bible = join(stateDir, 'story_bible.yaml')
  if (!existsSync(bible)) {
    writeFileSync(
      bible,
      YAML.stringify({
        version: 1,
        premise: '',
        ironLaws: [],
        bans: [],
        targetChapters: 0,
        arcs: []
      }),
      'utf8'
    )
  }
  const relGraph = join(stateDir, 'relation_graph.yaml')
  if (!existsSync(relGraph)) {
    writeFileSync(
      relGraph,
      YAML.stringify({ version: 1, nodes: {}, edges: [] }),
      'utf8'
    )
  }
  for (const d of [
    join(root, 'agent', 'skills'),
    join(root, 'agent', 'skills', 'library'),
    join(root, 'agent', 'skills', 'feedback')
  ]) {
    if (!existsSync(d)) mkdirSync(d, { recursive: true })
  }
}

function buildTree(absDir: string, root: string, depth = 0): FileTreeNode[] {
  if (depth > 8) return []
  const entries = readdirSync(absDir, { withFileTypes: true })
  const nodes: FileTreeNode[] = []
  for (const ent of entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
    return a.name.localeCompare(b.name, 'zh')
  })) {
    if (ent.name.startsWith('.')) continue
    const abs = join(absDir, ent.name)
    const rel = relative(root, abs).replace(/\\/g, '/')
    if (ent.isDirectory()) {
      nodes.push({
        name: ent.name,
        path: rel,
        type: 'dir',
        children: buildTree(abs, root, depth + 1)
      })
    } else {
      nodes.push({ name: ent.name, path: rel, type: 'file' })
    }
  }
  return nodes
}

export function getProjectTree(): FileTreeNode[] {
  const proj = assertProject()
  return buildTree(proj.rootPath, proj.rootPath)
}

export function readProjectFile(relPath: string): string {
  const abs = resolveProjectPath(relPath)
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    throw new Error(`文件不存在: ${relPath}`)
  }
  const st = statSync(abs)
  if (st.size > MAX_FILE_BYTES) {
    throw new Error(`文件过大 (>${MAX_FILE_BYTES} bytes): ${relPath}`)
  }
  return readFileSync(abs, 'utf8')
}

export function writeProjectFile(relPath: string, content: string): void {
  if (typeof content !== 'string') throw new Error('content 必须是字符串')
  const byteLen = Buffer.byteLength(content, 'utf8')
  if (byteLen > MAX_FILE_BYTES) {
    throw new Error(`写入内容过大 (>${MAX_FILE_BYTES} bytes)`)
  }
  const abs = resolveProjectPath(relPath)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content, 'utf8')
  if (currentProject) {
    currentProject.updatedAt = new Date().toISOString()
    writeFileSync(
      join(currentProject.rootPath, 'project.json'),
      JSON.stringify(currentProject, null, 2),
      'utf8'
    )
  }
}

export function listDir(relPath = ''): string[] {
  const abs = relPath ? resolveProjectPath(relPath) : assertProject().rootPath
  if (!existsSync(abs)) return []
  return readdirSync(abs)
}

export function searchProject(
  query: string,
  maxHits = 30
): Array<{ path: string; line: number; text: string }> {
  const proj = assertProject()
  const hits: Array<{ path: string; line: number; text: string }> = []
  const q = query.toLowerCase()

  function walk(dir: string): void {
    if (hits.length >= maxHits) return
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.') || ent.name === 'agent') continue
      const abs = join(dir, ent.name)
      if (ent.isDirectory()) {
        walk(abs)
      } else if (/\.(md|ya?ml|json|txt)$/i.test(ent.name)) {
        try {
          if (statSync(abs).size > MAX_FILE_BYTES) continue
          const text = readFileSync(abs, 'utf8')
          const lines = text.split(/\r?\n/)
          lines.forEach((line, i) => {
            if (hits.length >= maxHits) return
            if (line.toLowerCase().includes(q)) {
              hits.push({
                path: relative(proj.rootPath, abs).replace(/\\/g, '/'),
                line: i + 1,
                text: line.trim().slice(0, 200)
              })
            }
          })
        } catch {
          /* skip */
        }
      }
    }
  }
  walk(proj.rootPath)
  return hits
}

export function readYaml<T = unknown>(relPath: string): T {
  try {
    const abs = resolveProjectPath(relPath)
    if (!existsSync(abs)) return {} as T
    const text = readProjectFile(relPath)
    return (text ? YAML.parse(text) : {}) as T
  } catch {
    return {} as T
  }
}

export function writeYaml(relPath: string, data: unknown): void {
  writeProjectFile(relPath, YAML.stringify(data))
}

export function getProjectContextSummary(): string {
  const proj = assertProject()
  const parts: string[] = [`项目: ${proj.name}`, `类型: ${proj.genre}`, `路径: ${proj.rootPath}`]
  try {
    parts.push('--- premise.md ---\n' + readProjectFile('premise.md').slice(0, 2000))
  } catch {
    /* empty */
  }
  try {
    const chars = listDir('characters').filter((f) => f.endsWith('.md'))
    parts.push(`角色文件: ${chars.join(', ') || '无'}`)
  } catch {
    /* empty */
  }
  try {
    const chs = listDir('chapters').filter((f) => f.endsWith('.md'))
    parts.push(`已有章节数: ${chs.length} | 近章: ${chs.slice(-8).join(', ') || '无'}`)
  } catch {
    /* empty */
  }
  try {
    parts.push(
      '--- story_bible ---\n' + readProjectFile('state/story_bible.yaml').slice(0, 1200)
    )
  } catch {
    /* empty */
  }
  try {
    parts.push(
      '--- global_summary ---\n' + readProjectFile('state/global_summary.yaml').slice(0, 1200)
    )
  } catch {
    /* empty */
  }
  try {
    parts.push(
      '--- character_state ---\n' + readProjectFile('state/character_state.yaml').slice(0, 1200)
    )
  } catch {
    /* empty */
  }
  try {
    parts.push(
      '--- fact_snapshot(节选) ---\n' +
        readProjectFile('state/fact_snapshot.yaml').slice(0, 1800)
    )
  } catch {
    /* empty */
  }
  try {
    parts.push('--- progress ---\n' + readProjectFile('state/progress.yaml').slice(0, 800))
  } catch {
    /* empty */
  }
  try {
    parts.push('--- memory ---\n' + readProjectFile('agent/memory.md').slice(0, 1200))
  } catch {
    /* empty */
  }
  try {
    const meta = readProjectFile('references/meta.json')
    parts.push('--- 参考书 meta ---\n' + meta.slice(0, 400))
  } catch {
    /* empty */
  }
  try {
    parts.push(
      '--- style_profile(节选) ---\n' +
        readProjectFile('references/style_profile.md').slice(0, 1000)
    )
  } catch {
    /* empty */
  }
  parts.push(
    '--- 长篇提示 ---\n写章用 pack_chapter_context + commit_chapter；族谱 get_relation_graph；技能 list_skills/invoke_skill/create_skill/evolve_skill；参考书 import/analyze；抽卡 draw_gacha；打分 score_chapter；联网 research_search。'
  )
  return parts.join('\n\n')
}

/** 子代理上下文分片：只给 goal 相关路径 + 进度摘要 */
export function buildShardedContext(contextPaths?: string[]): string {
  const proj = assertProject()
  const parts: string[] = [
    `项目: ${proj.name} | 类型: ${proj.genre}`,
    '规则：只用相对路径写文件；完成后用自然语言写清变更与关键事实。'
  ]
  try {
    parts.push('--- progress ---\n' + readProjectFile('state/progress.yaml').slice(0, 600))
  } catch {
    /* empty */
  }
  if (contextPaths?.length) {
    for (const p of contextPaths.slice(0, 12)) {
      try {
        parts.push(`### ${p}\n${readProjectFile(p).slice(0, 6000)}`)
      } catch {
        parts.push(`### ${p}\n(无法读取)`)
      }
    }
  } else {
    try {
      parts.push('--- premise(节选) ---\n' + readProjectFile('premise.md').slice(0, 1200))
    } catch {
      /* empty */
    }
  }
  return parts.join('\n\n')
}

export function summarizeRecentChapters(n = 3, maxCharsPer = 1500): string {
  let files: string[] = []
  try {
    files = listDir('chapters')
      .filter((f) => f.endsWith('.md'))
      .sort()
  } catch {
    return '无章节'
  }
  const recent = files.slice(-Math.max(1, n))
  const parts: string[] = []
  for (const f of recent) {
    try {
      const body = readProjectFile(`chapters/${f}`)
      parts.push(`### chapters/${f}\n${body.slice(0, maxCharsPer)}`)
    } catch {
      parts.push(`### chapters/${f}\n(无法读取)`)
    }
  }
  return parts.join('\n\n') || '无章节'
}

/** 上一章结尾（接章用） */
export function readPrevChapterEnding(maxChars = 800): {
  path: string | null
  ending: string
  progress: NovelProgress
} {
  const progress = readYaml<NovelProgress>('state/progress.yaml')
  let files: string[] = []
  try {
    files = listDir('chapters')
      .filter((f) => f.endsWith('.md'))
      .sort()
  } catch {
    return { path: null, ending: '', progress }
  }
  if (!files.length) {
    return {
      path: null,
      ending: progress.lastEnding || '（尚无上一章，可自由开篇）',
      progress
    }
  }
  const last = files[files.length - 1]
  const path = `chapters/${last}`
  try {
    const body = readProjectFile(path)
    const ending = body.slice(Math.max(0, body.length - maxChars))
    return { path, ending, progress }
  } catch {
    return { path, ending: progress.lastEnding || '', progress }
  }
}

export function updateChapterHooks(patch: Partial<NovelProgress>): NovelProgress {
  const cur = readYaml<NovelProgress>('state/progress.yaml')
  const next: NovelProgress = {
    ...cur,
    ...patch,
    updatedAt: new Date().toISOString()
  }
  writeYaml('state/progress.yaml', next)
  return next
}

export function exportBook(): { path: string; chapterCount: number } {
  const proj = assertProject()
  const chapters = listDir('chapters')
    .filter((f) => f.endsWith('.md'))
    .sort()
  const chunks: string[] = [`# ${proj.name}\n`, `> 类型：${proj.genre}\n`]
  try {
    chunks.push(readProjectFile('premise.md'), '\n---\n')
  } catch {
    /* skip */
  }
  for (const f of chapters) {
    try {
      chunks.push(readProjectFile(`chapters/${f}`), '\n\n')
    } catch {
      /* skip */
    }
  }
  const outPath = `exports/${proj.name}-full.md`
  // 全书导出可能超过单文件 2MB 上限；直接写盘，不走 writeProjectFile 限流
  const abs = resolveProjectPath(outPath)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, chunks.join('\n'), 'utf8')
  if (currentProject) {
    currentProject.updatedAt = new Date().toISOString()
    writeFileSync(
      join(currentProject.rootPath, 'project.json'),
      JSON.stringify(currentProject, null, 2),
      'utf8'
    )
  }
  return { path: outPath, chapterCount: chapters.length }
}

/** 项目备份到 backups/{name}-{ts}/（排除 agent/sessions 与超大 cache） */
export function backupProject(): { path: string; files: number; message: string } {
  const proj = assertProject()
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const relRoot = `backups/${proj.name}-${ts}`
  const absRoot = resolveProjectPath(relRoot)
  mkdirSync(absRoot, { recursive: true })

  const skipDir = (name: string): boolean =>
    name === 'node_modules' ||
    name === '.git' ||
    name === 'backups' ||
    name === 'sessions'

  let count = 0
  const walk = (fromAbs: string, toAbs: string, depth: number): void => {
    if (depth > 12) return
    if (!existsSync(fromAbs)) return
    mkdirSync(toAbs, { recursive: true })
    for (const ent of readdirSync(fromAbs, { withFileTypes: true })) {
      if (ent.name.startsWith('.') && ent.name !== '.history') continue
      if (ent.isDirectory() && skipDir(ent.name)) continue
      const src = join(fromAbs, ent.name)
      const dst = join(toAbs, ent.name)
      if (ent.isDirectory()) {
        // agent/sessions 体积可能很大
        if (ent.name === 'sessions' && fromAbs.replace(/\\/g, '/').includes('/agent')) continue
        walk(src, dst, depth + 1)
      } else {
        try {
          const st = statSync(src)
          if (st.size > 20 * 1024 * 1024) continue // 跳过 >20MB
          copyFileSync(src, dst)
          count++
        } catch {
          /* skip */
        }
      }
    }
  }

  walk(proj.rootPath, absRoot, 0)
  // 写清单
  const manifest = {
    at: new Date().toISOString(),
    from: proj.rootPath,
    files: count,
    name: proj.name
  }
  writeFileSync(join(absRoot, '_backup_manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  return {
    path: relRoot,
    files: count,
    message: `已备份 ${count} 个文件 → ${relRoot}`
  }
}

/** 按卷导出：exports/{书名}/vol-xx.md + full 可选 */
export function exportBookByVolumes(opts?: {
  volumeSize?: number
  alsoFull?: boolean
}): { paths: string[]; chapterCount: number; message: string } {
  const proj = assertProject()
  const volSize = Math.max(10, Math.min(200, opts?.volumeSize ?? 50))
  const chapters = listDir('chapters')
    .filter((f) => f.endsWith('.md'))
    .sort()
  const paths: string[] = []
  let premise = ''
  try {
    premise = readProjectFile('premise.md')
  } catch {
    premise = ''
  }

  const exportDir = `exports/${proj.name}`
  const absDir = resolveProjectPath(exportDir)
  mkdirSync(absDir, { recursive: true })

  // 目录
  const toc: string[] = [`# ${proj.name} 目录`, `> 类型：${proj.genre}`, `共 ${chapters.length} 章`, '']
  for (let i = 0; i < chapters.length; i++) {
    const vol = Math.floor(i / volSize) + 1
    toc.push(`- [第${i + 1}章 ${chapters[i]}](vol-${String(vol).padStart(2, '0')}.md)`)
  }
  const tocPath = `${exportDir}/README.md`
  writeFileSync(join(absDir, 'README.md'), toc.join('\n'), 'utf8')
  paths.push(tocPath)

  for (let v = 0; v * volSize < chapters.length; v++) {
    const slice = chapters.slice(v * volSize, (v + 1) * volSize)
    const chunks: string[] = [
      `# ${proj.name} · 第 ${v + 1} 卷`,
      `> 章节 ${v * volSize + 1}–${v * volSize + slice.length}`,
      '',
      premise ? premise.slice(0, 2000) + '\n\n---\n' : ''
    ]
    for (const f of slice) {
      try {
        chunks.push(readProjectFile(`chapters/${f}`), '\n\n')
      } catch {
        /* skip */
      }
    }
    const name = `vol-${String(v + 1).padStart(2, '0')}.md`
    writeFileSync(join(absDir, name), chunks.join('\n'), 'utf8')
    paths.push(`${exportDir}/${name}`)
  }

  if (opts?.alsoFull !== false) {
    try {
      const full = exportBook()
      paths.push(full.path)
    } catch {
      /* optional */
    }
  }

  // plain txt 合集（无 markdown 标题层次时可给阅读器）
  try {
    const plain: string[] = [`${proj.name}\n`, `${proj.genre}\n\n`]
    for (const f of chapters) {
      try {
        plain.push(readProjectFile(`chapters/${f}`).replace(/^#+\s*/gm, ''), '\n\n')
      } catch {
        /* skip */
      }
    }
    const txtRel = `exports/${proj.name}-full.txt`
    const txtAbs = resolveProjectPath(txtRel)
    mkdirSync(dirname(txtAbs), { recursive: true })
    writeFileSync(txtAbs, plain.join(''), 'utf8')
    paths.push(txtRel)
  } catch {
    /* optional */
  }

  return {
    paths,
    chapterCount: chapters.length,
    message: `分卷导出 ${paths.length} 个文件，共 ${chapters.length} 章`
  }
}