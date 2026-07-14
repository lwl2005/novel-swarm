/**
 * 手机端小说文本拆章 / 章目录（不依赖 Node fs）。
 * 规则与桌面 novelImport / seedDeck 对齐，并放宽常见网文标题格式。
 *
 * 关键点：导入抽卡读的是整本，只在「拆书」时抽样喂模型。
 * 若识别不到「第x章」类标题，禁止整本塌成一条「正文」——改按篇幅虚拟分片。
 */

export type SplitChapter = { title: string; body: string }

export type ChapterIndexItem = {
  index: number
  title: string
  approxChars: number
}

/** 常见章标题（整行匹配，避免正文句中误命中） */
const CHAPTER_HEAD_RES: RegExp[] = [
  // # 第1章 标题 / 第一章 / 第1节 / 第一回
  /^(?:#{1,3}\s*)?(?:第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回卷部集话篇])(?:\s*[：:\-—|｜.\.、]?\s*.{0,60})?$/,
  // Chapter 1 / CHAPTER 12: Title
  /^(?:#{1,3}\s*)?(?:[Cc]hapter|[Ss]ection|[Ee]pisode)\s*[\d零〇一二三四五六七八九十百千万]+(?:\s*[：:\-—|｜.]?\s*.{0,60})?$/,
  // Ch.1 / EP01
  /^(?:#{1,3}\s*)?(?:Ch|CH|Ep|EP|Vol)\.?\s*\d{1,4}(?:\s*[：:\-—|｜.]?\s*.{0,60})?$/,
  // 楔子/序章/尾声/番外
  /^(?:#{1,3}\s*)?(?:楔子|序章|引子|前言|序言|序|尾声|后记|终章|大结局|番外(?:\s*[零〇一二三四五六七八九十百千万两\d]+)?)(?:\s*[：:\-—|｜.]?\s*.{0,60})?$/,
  // 【第一章】标题
  /^【\s*第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回卷部集话篇]\s*】(?:\s*.{0,50})?$/,
  // （第1章）标题
  /^[（(]\s*第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回卷部集话篇]\s*[）)](?:\s*.{0,50})?$/,
  // 纯数字章号：1. 标题 / 01、标题 / 1、标题（短行）
  /^(?:#{1,3}\s*)?\d{1,4}\s*[.、．]\s*\S.{0,50}$/,
  // 卷内短标：卷一 第一章（整行）
  /^(?:#{1,3}\s*)?第\s*[零〇一二三四五六七八九十百千万两\d]+\s*卷\s*(?:第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回])?(?:\s*.{0,40})?$/
]

const MAX_CHAPTERS = 5000
const MAX_IMPORT_CHARS = 40 * 1024 * 1024
/** 无标题时虚拟分片目标字数（去空白后） */
const VIRTUAL_CHUNK_CHARS = 3500
const VIRTUAL_CHUNK_MIN = 800
const VIRTUAL_CHUNK_MAX = 80

export function normalizeNovelText(text: string): string {
  let t = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1)
  // 全角空格等统一，便于标题匹配
  t = t.replace(/\u00a0/g, ' ').replace(/\u3000/g, ' ')
  return t
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/^#{1,3}\s*/, '')
    .replace(/^【|】$/g, '')
    .replace(/^[（(]|[）)]$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

function isChapterHeadLine(line: string): boolean {
  const t = line.trim()
  if (!t || t.length > 100) return false
  // 正文长句排除：过长且无章号特征
  if (t.length > 60 && !/第|Chapter|Ch\.|EP|番外|楔子|序章|尾声/i.test(t)) return false
  // 对话/叙述句：句号感叹号结尾且很长，不像标题
  if (t.length > 40 && /[。！？…]$/.test(t) && !/第.+[章节回]/.test(t)) return false
  return CHAPTER_HEAD_RES.some((re) => re.test(t))
}

function scanChapterHeads(lines: string[]): Array<{ line: number; title: string }> {
  const heads: Array<{ line: number; title: string }> = []
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (!t) continue
    if (isChapterHeadLine(t)) {
      heads.push({ line: i, title: cleanTitle(t) })
    }
  }
  // 过滤「连续同标题」噪声
  const dedup: Array<{ line: number; title: string }> = []
  for (const h of heads) {
    const prev = dedup[dedup.length - 1]
    if (prev && prev.title === h.title && h.line - prev.line <= 2) continue
    dedup.push(h)
  }
  return dedup
}

/**
 * 无章标题：按段落边界虚拟分片，保证整本可勾选抽样，而不是塌成一条「正文」。
 */
function virtualSplitBySize(src: string): SplitChapter[] {
  const plain = src.trim()
  if (!plain) return []

  const totalChars = plain.replace(/\s/g, '').length
  if (totalChars <= VIRTUAL_CHUNK_CHARS + VIRTUAL_CHUNK_MIN) {
    return [{ title: '全文（未识别章标题）', body: plain }]
  }

  // 先按空行分段，再按目标字数打包
  const paras = plain.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const units = paras.length >= 3 ? paras : plain.split('\n').map((l) => l.trim()).filter(Boolean)

  const chunks: SplitChapter[] = []
  let buf: string[] = []
  let bufChars = 0

  const flush = () => {
    if (!buf.length) return
    const body = buf.join('\n\n').trim()
    if (!body) return
    const n = chunks.length + 1
    const head = body.replace(/\s+/g, ' ').slice(0, 18)
    chunks.push({
      title: `片段${n} · ${head}${head.length >= 18 ? '…' : ''}`,
      body
    })
    buf = []
    bufChars = 0
  }

  for (const u of units) {
    const c = u.replace(/\s/g, '').length
    if (bufChars > 0 && bufChars + c > VIRTUAL_CHUNK_CHARS) {
      flush()
    }
    buf.push(u)
    bufChars += c
    if (bufChars >= VIRTUAL_CHUNK_CHARS) flush()
  }
  flush()

  // 过碎则合并到合理数量
  if (chunks.length > VIRTUAL_CHUNK_MAX) {
    const merged: SplitChapter[] = []
    const step = Math.ceil(chunks.length / VIRTUAL_CHUNK_MAX)
    for (let i = 0; i < chunks.length; i += step) {
      const part = chunks.slice(i, i + step)
      const body = part.map((p) => p.body).join('\n\n')
      const n = merged.length + 1
      const head = body.replace(/\s+/g, ' ').slice(0, 18)
      merged.push({
        title: `片段${n} · ${head}${head.length >= 18 ? '…' : ''}`,
        body
      })
    }
    return merged
  }

  return chunks.length ? chunks : [{ title: '全文（未识别章标题）', body: plain }]
}

function piecesFromHeads(
  lines: string[],
  heads: Array<{ line: number; title: string }>
): SplitChapter[] {
  const chapters: SplitChapter[] = []
  for (let h = 0; h < heads.length; h++) {
    const start = heads[h].line
    const end = h + 1 < heads.length ? heads[h + 1].line : lines.length
    const body = lines.slice(start + 1, end).join('\n').trim()
    chapters.push({
      title: heads[h].title || `第${h + 1}章`,
      body
    })
  }
  return chapters.filter((c, i) => {
    if (c.body.length >= 20) return true
    return i === chapters.length - 1 && c.body.length > 0
  })
}

/** 按章标题切分；失败则虚拟分片（不再返回 null 导致整本塌成「正文」） */
export function splitNovelChapters(text: string): SplitChapter[] | null {
  const src = normalizeNovelText(text).trim()
  if (!src) return null
  if (src.length > MAX_IMPORT_CHARS) {
    throw new Error(`文本过大（>${Math.floor(MAX_IMPORT_CHARS / 1024 / 1024)}MB），请先拆分`)
  }

  const lines = src.split('\n')
  const heads = scanChapterHeads(lines)
  let chapters: SplitChapter[]
  if (heads.length === 0) {
    chapters = virtualSplitBySize(src)
  } else {
    chapters = piecesFromHeads(lines, heads)
    // 只命中 1 个伪标题且正文极短：改走虚拟分片
    if (chapters.length <= 1 && src.replace(/\s/g, '').length > VIRTUAL_CHUNK_CHARS * 2) {
      const only = chapters[0]
      if (!only || only.body.replace(/\s/g, '').length < src.replace(/\s/g, '').length * 0.5) {
        chapters = virtualSplitBySize(src)
      }
    }
  }

  if (!chapters.length) return null
  if (chapters.length > MAX_CHAPTERS) {
    throw new Error(`章节过多（>${MAX_CHAPTERS}），请先手工分卷`)
  }
  return chapters
}

export function formatChapterId(n: number): string {
  return `ch-${String(n).padStart(4, '0')}`
}

export function guessTitleFromText(text: string, fileBase?: string): string {
  const m =
    text.match(/[《「]([^》」]{1,40})[》」]/) ||
    text.match(/^#\s+(.+)$/m) ||
    text.match(/书名[：:]\s*(.+)$/m)
  if (m?.[1]) return m[1].trim().slice(0, 40)
  if (fileBase?.trim()) return fileBase.trim().replace(/\.[^.]+$/, '').slice(0, 40)
  return '导入小说'
}

export function defaultChapterSelection(chapterCount: number): number[] {
  const n = Math.max(0, chapterCount)
  if (n <= 0) return []
  const set = new Set<number>()
  for (let i = 1; i <= Math.min(3, n); i++) set.add(i)
  if (n > 5) {
    set.add(Math.max(4, Math.floor(n * 0.35)))
    set.add(Math.max(4, Math.floor(n * 0.55)))
    set.add(Math.max(4, Math.floor(n * 0.85)))
  } else if (n > 3) {
    set.add(n)
  }
  return [...set].filter((i) => i >= 1 && i <= n).sort((a, b) => a - b)
}

function countChars(s: string): number {
  return s.replace(/\s/g, '').length
}

/** 建章目录（导入抽卡阶段 1）——始终基于整本，可能是真章标题或虚拟片段 */
export function indexNovelText(
  text: string,
  fileName: string
): {
  title: string
  chapters: ChapterIndexItem[]
  totalChars: number
  volumeTitles: string[]
  defaultSelected: number[]
  /** true = 未识别标准章标题，用了虚拟分片 */
  virtualChapters: boolean
} {
  const src = normalizeNovelText(text)
  const lines = src.split('\n')
  const heads = scanChapterHeads(lines)
  const title = guessTitleFromText(src, fileName)
  const totalChars = countChars(src)

  let chapters: ChapterIndexItem[]
  let virtualChapters = false

  if (!heads.length) {
    virtualChapters = true
    const pieces = virtualSplitBySize(src)
    chapters = pieces.map((p, i) => ({
      index: i + 1,
      title: p.title,
      approxChars: countChars(p.body)
    }))
  } else {
    const pieces = piecesFromHeads(lines, heads)
    if (
      pieces.length <= 1 &&
      totalChars > VIRTUAL_CHUNK_CHARS * 2
    ) {
      virtualChapters = true
      const v = virtualSplitBySize(src)
      chapters = v.map((p, i) => ({
        index: i + 1,
        title: p.title,
        approxChars: countChars(p.body)
      }))
    } else {
      chapters = pieces.map((p, i) => ({
        index: i + 1,
        title: p.title,
        approxChars: countChars(p.body)
      }))
    }
  }

  if (!chapters.length) {
    virtualChapters = true
    chapters = [{ index: 1, title: '全文（未识别章标题）', approxChars: totalChars }]
  }

  const volumeTitles: string[] = []
  for (const line of lines) {
    const t = line.trim()
    if (/^【第.+卷/.test(t) || /^第[零一二三四五六七八九十百千\d]+卷/.test(t)) {
      volumeTitles.push(t.replace(/[【】]/g, '').slice(0, 40))
      if (volumeTitles.length >= 20) break
    }
  }

  return {
    title,
    chapters,
    totalChars,
    volumeTitles,
    defaultSelected: defaultChapterSelection(chapters.length),
    virtualChapters
  }
}

/** 取选中章/片段正文（1-based），与 indexNovelText 切分策略一致 */
export function extractChapterBodies(
  text: string,
  indexes: number[],
  maxPerChapter = 4000
): Array<{ index: number; title: string; body: string }> {
  const src = normalizeNovelText(text)
  const list = splitNovelChapters(src) ?? [{ title: '全文（未识别章标题）', body: src }]
  const out: Array<{ index: number; title: string; body: string }> = []
  for (const raw of indexes) {
    const i = Math.floor(Number(raw))
    if (i < 1 || i > list.length) continue
    const p = list[i - 1]
    out.push({
      index: i,
      title: p.title,
      body: p.body.slice(0, maxPerChapter)
    })
  }
  return out
}