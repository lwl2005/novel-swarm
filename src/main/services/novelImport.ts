/**
 * 上传/拖入小说正文 → 按章拆分写入 chapters/ch-XXXX.md
 * 不伪造 gate 证据；续写仍须 commit_chapter / 从下一章新写。
 */

import { existsSync, readFileSync } from 'fs'
import { basename } from 'path'
import YAML from 'yaml'
import {
  createNovelFromBrief,
  getCurrentProject,
  listDir,
  writeProjectFile,
  writeYaml,
  readYaml
} from './projectService'
import { formatChapterId, listChapterIds } from './continuity/memory'
import type { NovelProjectMeta } from '@shared/types'

export type NovelImportChapter = {
  id: string
  title: string
  chars: number
  path: string
}

export type NovelImportResult = {
  title: string
  chapterCount: number
  totalChars: number
  chapters: NovelImportChapter[]
  files: string[]
  reportPath: string
  message: string
  /** 若自动新建了项目 */
  project?: NovelProjectMeta
  /** 未能识别章标题时，整篇作为 ch-0001 */
  singleFileFallback?: boolean
}

const MAX_IMPORT_BYTES = 80 * 1024 * 1024
const MAX_CHAPTERS = 5000

/** 章标题行：第X章 / 第X节 / Chapter N / 楔子/序章 等 */
const CHAPTER_HEAD_RE =
  /^(?:#{1,3}\s*)?(?:第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回卷部]|[Cc]hapter\s*\d+|楔子|序章|引子|前言|序言|尾声|后记|番外(?:\s*\d+)?)\s*[：:\s\-—|｜]*.{0,80}$/

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/^#{1,3}\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

/**
 * 按章标题切分；失败则返回 null（调用方整篇落一章）。
 */
export function splitNovelChapters(
  text: string
): Array<{ title: string; body: string }> | null {
  const src = stripBom(normalizeNewlines(text)).trim()
  if (!src) return null

  const lines = src.split('\n')
  const heads: Array<{ line: number; title: string }> = []

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (!t || t.length > 100) continue
    if (CHAPTER_HEAD_RE.test(t)) {
      heads.push({ line: i, title: cleanTitle(t) })
    }
  }

  // 至少 2 个标题才算「多章」；1 个也可切（标题后全文）
  if (heads.length === 0) return null

  // 过滤紧邻重复空切
  const chapters: Array<{ title: string; body: string }> = []
  for (let h = 0; h < heads.length; h++) {
    const start = heads[h].line
    const end = h + 1 < heads.length ? heads[h + 1].line : lines.length
    const bodyLines = lines.slice(start + 1, end)
    // 去掉标题行本身后的正文；若标题行含「第x章 标题」已在 title
    let body = bodyLines.join('\n').trim()
    // 正文过短且下一段才是真章：仍保留
    chapters.push({
      title: heads[h].title || `第${h + 1}章`,
      body
    })
  }

  // 丢弃几乎空的尾部碎片
  const filtered = chapters.filter((c, i) => {
    if (c.body.length >= 20) return true
    // 最后一章允许稍短
    return i === chapters.length - 1 && c.body.length > 0
  })

  if (!filtered.length) return null
  if (filtered.length > MAX_CHAPTERS) {
    throw new Error(`章节过多（>${MAX_CHAPTERS}），请先手工分卷`)
  }
  return filtered
}

function guessTitleFromText(text: string, fileBase?: string): string {
  const m =
    text.match(/[《「]([^》」]{1,40})[》」]/) ||
    text.match(/^#\s+(.+)$/m)
  if (m?.[1]) return m[1].trim()
  if (fileBase?.trim()) return fileBase.trim().slice(0, 40)
  return '导入小说'
}

function writeChapterMd(id: string, title: string, body: string): string {
  const path = `chapters/${id}.md`
  const cleanBody = body.trim()
  const hasH1 = /^#\s+/m.test(cleanBody)
  const md = hasH1
    ? cleanBody
    : `# ${title}\n\n${cleanBody}\n`
  // 超大章可能超 writeProjectFile 2MB 上限 → 分片写不合适，直接走 writeProjectFile 前截断保护
  if (Buffer.byteLength(md, 'utf8') > 1.9 * 1024 * 1024) {
    throw new Error(`${id} 单章过大（>1.9MB），请先拆分源文件`)
  }
  writeProjectFile(path, md)
  return path
}

function updateProgressAfterImport(lastId: string, lastEnding: string): string {
  const cur = readYaml<Record<string, unknown>>('state/progress.yaml')
  writeYaml('state/progress.yaml', {
    ...cur,
    currentChapter: lastId,
    lastEnding: lastEnding.slice(-800),
    chapterHook: '',
    nextOpening: '',
    nextCoreSuspense: '',
    updatedAt: new Date().toISOString()
  })
  return 'state/progress.yaml'
}

function touchStoryBible(title: string, chapterCount: number, sample: string): string {
  try {
    const raw = readYaml<Record<string, unknown>>('state/story_bible.yaml')
    const next = {
      ...raw,
      version: 1,
      premise:
        (typeof raw.premise === 'string' && raw.premise.trim()) ||
        `自「${title}」导入 ${chapterCount} 章；待 Agent 逆向提炼。`,
      targetChapters: Math.max(
        Number(raw.targetChapters) || 0,
        chapterCount
      ),
      updatedAt: new Date().toISOString()
    }
    writeYaml('state/story_bible.yaml', next)
  } catch {
    writeYaml('state/story_bible.yaml', {
      version: 1,
      premise: `导入「${title}」${chapterCount} 章`,
      targetChapters: chapterCount,
      ironLaws: [],
      bans: [],
      arcs: []
    })
  }
  void sample
  return 'state/story_bible.yaml'
}

function writeImportReport(input: {
  title: string
  chapterCount: number
  totalChars: number
  chapters: NovelImportChapter[]
  source: string
  singleFileFallback?: boolean
}): string {
  const path = 'agent/import-report.md'
  const lines = [
    `# 小说导入报告`,
    '',
    `- 时间: ${new Date().toISOString()}`,
    `- 书名: ${input.title}`,
    `- 来源: ${input.source}`,
    `- 章数: ${input.chapterCount}`,
    `- 总字: ${input.totalChars}`,
    input.singleFileFallback
      ? '- 模式: **未识别章标题**，整篇写入 ch-0001'
      : '- 模式: 按「第x章 / Chapter」等标题拆分',
    '',
    '## 说明',
    '- 正文已写入 `chapters/`；**未**伪造 `state/gates` 落地证据。',
    '- BookRunner 不会把无 gate 的章当作「已合法落地」；续写请从下一章 `commit_chapter`，或对历史章按需补 commit。',
    '- 逆向设定：可对话说「按导入内容更新角色与故事圣经」。',
    '',
    '## 章节清单',
    ...input.chapters.map(
      (c, i) =>
        `${i + 1}. ${c.id} · ${c.title} · ${c.chars} 字 · ${c.path}`
    )
  ]
  writeProjectFile(path, lines.join('\n'))
  return path
}

export function importNovelText(opts: {
  text: string
  title?: string
  source?: string
  /** 无打开项目时自动建项目 */
  createIfMissing?: boolean
  genre?: string
}): NovelImportResult {
  const text = stripBom(normalizeNewlines(opts.text ?? ''))
  if (!text.trim()) throw new Error('小说正文为空')

  let project = getCurrentProject()
  let created: NovelProjectMeta | undefined
  const title =
    (opts.title ?? '').trim() ||
    guessTitleFromText(text, undefined)

  if (!project) {
    if (opts.createIfMissing === false) {
      throw new Error('尚未打开小说项目')
    }
    created = createNovelFromBrief({
      brief: `导入已有小说「${title}」。原文将拆章落入 chapters/，请逆向提炼设定后继续写。`,
      title,
      genre: opts.genre
    })
    project = created
  }

  // 已有章节时追加编号，不覆盖
  const existing = listChapterIds()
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
  const chapters: NovelImportChapter[] = []
  let totalChars = 0

  pieces.forEach((p, i) => {
    const id = formatChapterId(startN + i)
    const chapTitle = p.title || `第${startN + i}章`
    const path = writeChapterMd(id, chapTitle, p.body)
    const chars = p.body.replace(/\s+/g, '').length
    totalChars += chars
    chapters.push({ id, title: chapTitle, chars, path })
    files.push(path)
  })

  const last = chapters[chapters.length - 1]
  files.push(updateProgressAfterImport(last.id, pieces[pieces.length - 1].body))
  files.push(touchStoryBible(title, chapters.length + existing.length, text.slice(0, 500)))

  // global_summary 粗记
  try {
    const g = readYaml<Record<string, unknown>>('state/global_summary.yaml')
    writeYaml('state/global_summary.yaml', {
      ...g,
      version: 1,
      chapterCount: listChapterIds().length,
      lastChapterId: last.id,
      rolling:
        (typeof g.rolling === 'string' && g.rolling
          ? g.rolling + '\n'
          : '') +
        `【导入】${title} 新增 ${chapters.length} 章 → ${last.id}`,
      logline:
        (typeof g.logline === 'string' && g.logline.trim()) ||
        `导入小说「${title}」`,
      updatedAt: new Date().toISOString()
    })
    files.push('state/global_summary.yaml')
  } catch {
    /* optional */
  }

  const reportPath = writeImportReport({
    title,
    chapterCount: chapters.length,
    totalChars,
    chapters,
    source: opts.source ?? 'paste',
    singleFileFallback
  })
  files.push(reportPath)

  // 元信息
  writeProjectFile(
    'agent/import-meta.json',
    JSON.stringify(
      {
        title,
        at: new Date().toISOString(),
        source: opts.source ?? 'paste',
        chapterCount: chapters.length,
        totalChars,
        singleFileFallback: Boolean(singleFileFallback),
        chapterIds: chapters.map((c) => c.id)
      },
      null,
      2
    )
  )
  files.push('agent/import-meta.json')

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
    chapters,
    files: [...new Set(files)],
    reportPath,
    message,
    project: created,
    singleFileFallback: Boolean(singleFileFallback)
  }
}

export function importNovelFile(
  absPath: string,
  opts?: { title?: string; createIfMissing?: boolean; genre?: string }
): NovelImportResult {
  if (!existsSync(absPath)) throw new Error(`文件不存在: ${absPath}`)
  const buf = readFileSync(absPath)
  if (buf.length > MAX_IMPORT_BYTES) {
    throw new Error(`文件过大（>${MAX_IMPORT_BYTES / 1024 / 1024}MB）`)
  }
  // 简单编码：优先 utf8；若大量替换符可再试
  let text = buf.toString('utf8')
  if (text.includes('\uFFFD') && buf.length > 100) {
    // 仍用 utf8；GBK 需额外依赖，暂提示
    throw new Error('文件编码可能不是 UTF-8，请先另存为 UTF-8 后再导入')
  }
  const base = basename(absPath).replace(/\.[^.]+$/, '')
  return importNovelText({
    text,
    title: opts?.title || base,
    source: absPath,
    createIfMissing: opts?.createIfMissing,
    genre: opts?.genre
  })
}

/** Agent 工具：列出当前 chapters 数（轻量） */
export function countImportedChapters(): number {
  try {
    return listDir('chapters').filter((f) => f.endsWith('.md')).length
  } catch {
    return 0
  }
}