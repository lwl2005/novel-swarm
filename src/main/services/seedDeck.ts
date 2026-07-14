/**
 * 开书抽卡：本地小说 → 章索引 → 用户选章 → 抽样拆书 → 开书方向卡
 * 不落原文章节进 chapters（那是「上传小说」路径）；只做灵感/骨架迁移。
 * 硬规则：禁止整本喂 LLM；默认黄金三章 + 随机抽查；规程融合 craft 黄金三章 / 长篇拆文。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { basename, extname, join } from 'path'
import { createNovelFromBrief, writeProjectFile } from './projectService'
import type { NovelProjectMeta } from '@shared/types'
import { chatCompletion } from './llm/client'
import { GOLDEN_THREE_BANS, GOLDEN_THREE_CHECKS } from './market/craftPack'

const MAX_READ_BYTES = 80 * 1024 * 1024
const TEXT_EXTS = new Set(['.txt', '.md', '.text', '.markdown'])
/** 单次分析最多选中章数 */
export const MAX_SELECT_CHAPTERS = 12
/** 每章正文截断字数 */
const BODY_CAP = 1600
/** 书名最长（番茄可稍长；仍禁止散文诗） */
const TITLE_MAX = 28

/** 通用停用词：不当作「原书表面词」 */
const FORBIDDEN_STOP = new Set([
  '一个',
  '我们',
  '他们',
  '自己',
  '什么',
  '没有',
  '可以',
  '已经',
  '因为',
  '所以',
  '但是',
  '如果',
  '还是',
  '这个',
  '那个',
  '就是',
  '不是',
  '知道',
  '开始',
  '之后',
  '之前',
  '突然',
  '只是',
  '还是',
  '觉得',
  '看见',
  '听到',
  '出来',
  '进去',
  '起来',
  '下来',
  '东西',
  '地方',
  '时候',
  '现在',
  '然后',
  '于是',
  '只见',
  '只是',
  '第章',
  '章节',
  '小说',
  '作者',
  '简介',
  '正文',
  '主角',
  '世界',
  '能力',
  '系统',
  '重生',
  '开局'
])

/**
 * 从抽样章抽出「表面词」禁表：开书卡 title/logline/brief 不得出现
 * 目的：逼模型换容器，而不是「树→枯树」「妹妹→妹妹」改写同人
 */
function extractForbiddenSurfaceTokens(
  src: NovelSourceMeta,
  samples: Array<{ title: string; body: string }>
): string[] {
  const bag = [
    src.title,
    src.blurb.slice(0, 200),
    ...samples.map((s) => `${s.title}\n${s.body.slice(0, 900)}`)
  ].join('\n')

  const out = new Set<string>()

  // 1) 硬提示：正文出现才禁（名场面/独特道具）
  const hardHints = [
    '盆栽',
    '枯树',
    '变树',
    '成树',
    '妹妹',
    '电网',
    '变电',
    '变压器',
    '一鞭',
    '烟花',
    '根丝',
    '发射井',
    '导弹',
    '军区',
    '军方',
    '直播',
    '吸能',
    '浇水',
    '树苗',
    '大树',
    '成精',
    '巨兽',
    '异兽',
    '变树人',
    '成盆栽',
    '首级',
    '飞巨鲨',
    '保码头'
  ]
  for (const h of hardHints) {
    if (bag.includes(h)) out.add(h)
  }

  // 2) 书名里的实义词（去掉类型壳）
  for (const part of src.title.split(/[\s·：:：\-—_|｜]+/)) {
    const t = part.replace(/[《》]/g, '').trim()
    if (t.length >= 2 && t.length <= 8 && !FORBIDDEN_STOP.has(t)) out.add(t)
  }

  // 3) 3～4 字高频中文块（比 2 字滑动窗更少噪声）
  const hits = new Map<string, number>()
  const pure = bag.replace(/[^\u4e00-\u9fff]/g, ' ')
  for (const chunk of pure.split(/\s+/)) {
    if (chunk.length < 3) continue
    for (let n = 3; n <= 4; n++) {
      for (let i = 0; i + n <= chunk.length; i++) {
        const w = chunk.slice(i, i + n)
        if (FORBIDDEN_STOP.has(w)) continue
        if (/^[\d零一二三四五六七八九十百千万第]+$/.test(w)) continue
        hits.set(w, (hits.get(w) ?? 0) + 1)
      }
    }
  }
  for (const [w, n] of hits) {
    if (n >= 3) out.add(w)
  }

  // 树相关一刀切：正文出现「树/盆栽」则禁整族表面词
  if (/树|盆栽/.test(bag)) {
    for (const w of ['树', '盆栽', '枯树', '变树', '成树', '树苗', '大树', '浇水', '根丝']) {
      out.add(w)
    }
  }
  if (bag.includes('妹妹') || bag.includes('妹妹')) {
    out.add('妹妹')
  }

  return [...out].filter((w) => w.length >= 1 && w.length <= 8).slice(0, 40)
}

function cardSurfaceText(c: OpenBookCard): string {
  return [
    c.title,
    c.logline,
    c.protagonist,
    c.world,
    c.conflict,
    c.first30,
    c.brief,
    c.angle,
    ...(c.hooks || []),
    ...(c.sellPoints || [])
  ].join('\n')
}

/** 卡面是否泄漏原书表面词（命中硬名场面词，或命中 ≥2 个禁词则脏） */
function cardCloneLeakScore(card: OpenBookCard, forbidden: string[]): { dirty: boolean; hits: string[] } {
  if (!forbidden.length) return { dirty: false, hits: [] }
  const text = cardSurfaceText(card)
  const hits: string[] = []
  for (const w of forbidden) {
    if (!w) continue
    // 单字只对「树」等极强标识生效，避免过杀
    if (w.length === 1 && w !== '树') continue
    if (text.includes(w)) hits.push(w)
  }
  const hardHit = hits.some(
    (h) =>
      h === '树' ||
      h.includes('树') ||
      h.includes('盆栽') ||
      h.includes('妹妹') ||
      h.includes('电网') ||
      h.includes('一鞭') ||
      h.includes('烟花') ||
      h.includes('发射井') ||
      h.includes('根丝')
  )
  const dirty = hardHit || hits.length >= 2
  return { dirty, hits: hits.slice(0, 8) }
}

/**
 * 题材锁定：从 meta + 抽样推断「必须守住的赛道」，禁止抽卡漂到赛博/星际等
 */
function inferGenreLock(
  src: NovelSourceMeta,
  samples: Array<{ title: string; body: string }>
): {
  lockLabel: string
  mustKeep: string[]
  forbidLanes: string[]
} {
  const bag = [
    src.genre,
    src.tags.join(' '),
    src.title,
    src.blurb.slice(0, 300),
    ...samples.map((s) => `${s.title} ${s.body.slice(0, 400)}`)
  ].join(' ')

  const mustKeep: string[] = []
  const push = (k: string, re: RegExp) => {
    if (re.test(bag) && !mustKeep.includes(k)) mustKeep.push(k)
  }

  push('都市', /都市|现实|职场|工厂|工地|劳动|打工|上班|城中|街道/)
  push('穿越/平行世界', /穿越|平行|异世界|另一个世界|重生到|穿到/)
  push('劳动/基建', /劳动|打工|工地|工厂|搬砖|送外卖|环卫|水电|基建|种田|车间|流水线/)
  push('异能', /异能|觉醒|超能力|灵气|斩神|妖魔|诡异/)
  push('系统', /系统|面板|签到|任务/)
  push('重生', /重生|再活|回到/)
  push('玄幻仙侠', /修仙|宗门|灵根|飞升|仙侠|玄幻/)
  push('末世', /末世|丧尸|废土/)
  push('历史/年代', /穿越到.*朝|古代|民国|年代|清穿/)
  push('言情', /霸总|甜宠|豪门|离婚|追妻/)

  if (!mustKeep.length) {
    const g = (src.genre || '都市').trim()
    mustKeep.push(g || '都市')
  }

  // 原书没有的赛道一律禁（写小说题材不该乱跳）
  const allLanes = [
    { k: '赛博朋克', re: /赛博|义体|黑客|元宇宙|赛博朋克/ },
    { k: '星际科幻', re: /星际|飞船|太空|银河|宇宙舰队/ },
    { k: '机甲', re: /机甲|高达|驾驶员舱/ },
    { k: '深海科幻', re: /深海勘探|海底都市|深潜舰/ },
    { k: '电竞', re: /电竞|职业联赛|打职业/ },
    { k: '仙侠宗门', re: /修仙|宗门|灵根|仙门/ },
    { k: '末世丧尸', re: /末世|丧尸|废土/ },
    { k: '西幻魔法', re: /魔法|龙与|骑士团|魔导/ }
  ]
  const forbidLanes = allLanes.filter((x) => !x.re.test(bag)).map((x) => x.k)

  const lockLabel = mustKeep.slice(0, 4).join(' · ')
  return { lockLabel, mustKeep, forbidLanes }
}

/** 卡面是否漂出题材（出现原书没有的赛道词） */
function cardGenreDriftScore(
  card: OpenBookCard,
  forbidLanes: string[]
): { dirty: boolean; hits: string[] } {
  const text = cardSurfaceText(card)
  const laneWords: Record<string, string[]> = {
    赛博朋克: ['赛博', '义体', '黑客帝国', '元宇宙', '赛博朋克'],
    星际科幻: ['星际', '飞船', '太空站', '银河', '宇宙舰队'],
    机甲: ['机甲', '高达'],
    深海科幻: ['深海勘探', '海底都市', '深潜'],
    电竞: ['电竞联盟', '打职业联赛'],
    仙侠宗门: ['宗门大比', '灵根测试', '飞升仙界'],
    末世丧尸: ['丧尸潮', '废土求生'],
    西幻魔法: ['魔导院', '龙与地下城']
  }
  const hits: string[] = []
  for (const lane of forbidLanes) {
    for (const w of laneWords[lane] || [lane]) {
      if (text.includes(w)) hits.push(w)
    }
  }
  // 硬禁：即使用户源书也极少在番茄劳动文里用这些
  for (const w of ['赛博', '义体', '星际航线', '元宇宙', '机甲师']) {
    if (text.includes(w) && !hits.includes(w)) hits.push(w)
  }
  return { dirty: hits.length > 0, hits: hits.slice(0, 6) }
}

function sanitizeCardsAgainstSource(
  cards: OpenBookCard[],
  forbidden: string[],
  fallback: OpenBookCard[],
  forbidLanes: string[] = []
): OpenBookCard[] {
  const clean = cards.filter((c) => {
    if (cardCloneLeakScore(c, forbidden).dirty) return false
    if (cardGenreDriftScore(c, forbidLanes).dirty) return false
    return true
  })
  if (clean.length >= 3) return clean.slice(0, Math.max(cards.length, 3))
  if (clean.length === 0) return fallback
  const need = Math.max(3, Math.min(5, cards.length))
  const out = [...clean]
  for (const f of fallback) {
    if (out.length >= need) break
    if (!out.some((c) => c.title === f.title)) out.push(f)
  }
  return out.slice(0, need)
}

/**
 * 融合开源网文 skill 的起名/拆书要点（压缩进 prompt，不整包抄）
 * - chinese-webnovel-skills: title / deconstruct / idea / title-library
 * - oh-story-claudecode: opening-design（书名简介正文一致）、publishing-guide 简介、genre-trends 命名公式
 */
const OPEN_SOURCE_TITLE_CRAFT = `## 书名硬规则（专治抽象/AI味）
宁可土爽，不要文艺空。网文书名是广告，不是诗。
反 AI 三要素（每张卡的 title 必须同时满足）：
1. 题材关键词：系统/重生/读心/斩神/精神病院/赘婿/宗门/末世…（让读者+算法一眼认题材）
2. 爽点或钩子：打脸/倒计时/开局/跪求/全家/无敌/退婚…（一眼看出爽在哪）
3. 具体意象，禁用抽象形容词：恐怖屋/地契/卷宗 ＞ 惊魂/宿命/浮世/微光

禁用（出现即重写）：
- 《浮世清欢》《岁月如歌》《暗夜微光》类抽象文艺
- 《重生之路》《逆袭人生》《命运转折》类烂大街壳
- 「同源异写」「换舞台重开」「反视角重开」「体系升级重开」等工艺标签当书名
- 只改原书两字、或「原书名·某某」拼接

命名公式（每张卡换一种，互不雷同）：
- 男频：我+反差设定｜开局+爽点｜低身份+隐藏强｜题材词+极致化
- 女频：穿成X后我Y｜关系+反转｜我靠X系统Y
- 长篇高频词可嵌：系统/开局/离婚后/反派/秒杀（别堆砌）
- 短篇公式参考：[极端事件]+[被逼/死亡]+[反击]

长度：${TITLE_MAX} 字内；可带数字/口语「我」；像番茄/起点上架名。

## 一句话卖点 / 简介（logline + brief）
结构：主角处境 → 金手指能干嘛 → 第一个爽点预览。写成广告，不写设定说明书。
禁止：「且看主角如何…」空话｜东一句西一句无核心｜创意名但内容普通系统。
书名 / logline / brief / first30 三位一体：书名写「苟」正文不能张扬；书名写「斩神」卡里必须有对应卖点。

## 拆书→开书（六维结构，学结构不抄字）
从抽样章只提炼结构零件：开篇钩类型｜金手指上线方式｜爽点密度与升级链｜主角记忆点｜章尾钩规律｜成功三要素。
再抽象成可复用模板，套进**同一题材内**的全新专名/场景/职业；差异化只做「同赛道微调」，禁止换题材赛道。
禁止复述原文、照搬名场面、复用原书角色组织名。

## 题材锁定 + 轻差异（最高优先级）
目标：**同一题材/频道/时代感**下的原创变体，不是跨题材乱换皮。

允许（应保留）：
- 原书大类与气质：如都市 / 穿越 / 平行世界 / 劳动文 / 基建 / 重生 / 系统…（以 meta+抽样为准）
- 同类爽点母题：打脸、资源置换、能力可视化、考核黑箱…（功能位可同）
- 四张卡彼此只有**少量**差异：切口职业、主角身份、金手指包装、前三章事件不同即可
- 读者应一眼觉得「还是这口书」，而不是换了品类

禁止（偏移即作废）：
- 把都市劳动/平行世界改成赛博朋克、星际航线、深海机甲、纯仙侠宗门、电竞联盟等**原书没有的赛道**
- 原书没有末世就不要写末世；没有玄幻修仙就不要硬上飞剑宗门
- 同一条名场面剧情链只改几个词（树/盆栽/妹妹/一鞭…）——禁的是**名场面表面词**，不是禁同题材

差异化正确做法（同题材内）：
- 都市劳动 → 换工种（工地/厂区/物流/外卖/环卫/水电），仍是劳动与资源
- 平行世界 → 仍是穿越/平行，只换落点城市或岗位，不换科幻赛博壳
- 异能都市 → 仍是都市异能，只换能力规则包装与代价

自检：
1. 题材是否与原书同一频道？否 = 重写
2. 是否出现赛博/星际/机甲等原书未有的品类词？是 = 重写
3. 原书读者能否凭「独特道具/亲属名场面」认出原作？能 = 只 scrub 表面词，不要换题材`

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

export type SeedDeckResult = {
  source: NovelSourceMeta
  cards: OpenBookCard[]
  llmUsed: boolean
  message: string
  analysis?: SeedAnalysis
  selectedIndexes?: number[]
}

/** UI 章目录项（1-based index） */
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
  /** 建议默认勾选（黄金三章 + 随机中后段） */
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

type ChapterHead = {
  line: number
  title: string
  approxChars: number
  /** 虚拟分片时直接带正文，bodyAt 优先用它 */
  body?: string
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function readTextFile(absPath: string): string {
  if (!existsSync(absPath)) throw new Error(`文件不存在: ${absPath}`)
  const st = statSync(absPath)
  if (st.size > MAX_READ_BYTES) {
    throw new Error(`文件过大（>${MAX_READ_BYTES / 1024 / 1024}MB）`)
  }
  const buf = readFileSync(absPath)
  let text = buf.toString('utf8')
  if (text.includes('\uFFFD') && buf.length > 200) {
    throw new Error('文件编码可能不是 UTF-8，请先另存为 UTF-8')
  }
  return stripBom(normalizeNewlines(text))
}

/** 文件夹：取最大的文本小说；文件：直接读 */
export function resolveNovelPath(pathOrDir: string): string {
  const p = (pathOrDir ?? '').trim()
  if (!p || !existsSync(p)) throw new Error('路径不存在')
  const st = statSync(p)
  if (st.isFile()) {
    const ext = extname(p).toLowerCase()
    if (ext && !TEXT_EXTS.has(ext)) {
      throw new Error('请选择 .txt / .md 小说文件，或包含文本的文件夹')
    }
    return p
  }
  if (!st.isDirectory()) throw new Error('无效路径')

  const candidates: Array<{ path: string; size: number }> = []
  const walk = (dir: string, depth: number) => {
    if (depth > 3) return
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      if (name.startsWith('.')) continue
      const full = join(dir, name)
      let s
      try {
        s = statSync(full)
      } catch {
        continue
      }
      if (s.isDirectory()) {
        walk(full, depth + 1)
      } else if (s.isFile() && TEXT_EXTS.has(extname(name).toLowerCase()) && s.size > 5_000) {
        candidates.push({ path: full, size: s.size })
      }
    }
  }
  walk(p, 0)
  if (!candidates.length) {
    throw new Error('文件夹内未找到可用的 .txt / .md 小说（>5KB）')
  }
  candidates.sort((a, b) => b.size - a.size)
  return candidates[0].path
}

function field(text: string, key: string): string {
  const re = new RegExp(`^${key}[：:]\\s*(.+)$`, 'm')
  const m = text.match(re)
  return (m?.[1] ?? '').trim()
}

function parseHeaderMeta(text: string): {
  title: string
  author: string
  genre: string
  tags: string[]
  blurb: string
  status: string
} {
  const head = text.slice(0, 4000)
  const title =
    field(head, '书名') ||
    head.match(/[《「]([^》」]{2,40})[》」]/)?.[1] ||
    ''
  const author = field(head, '作者')
  const genre = field(head, '分类') || field(head, '类型')
  const tagRaw = field(head, '标签')
  const tags = tagRaw
    ? tagRaw.split(/[|｜,，、]/).map((s) => s.trim()).filter(Boolean)
    : []
  const status = field(head, '状态')
  let blurb = ''
  const bi = head.search(/^简介[：:]?\s*$/m)
  if (bi >= 0) {
    const after = head.slice(bi).replace(/^简介[：:]?\s*\n?/, '')
    const end = after.search(/\n={5,}|\n【第/)
    blurb = (end > 0 ? after.slice(0, end) : after.slice(0, 600))
      .replace(/\s+/g, ' ')
      .trim()
  }
  if (!blurb) {
    blurb = head
      .split('\n')
      .filter((l) => l.trim().length > 20 && !/^[书作状评字章分标在]/.test(l.trim()))
      .slice(0, 4)
      .join(' ')
      .slice(0, 400)
  }
  return { title, author, genre, tags, blurb, status }
}

function extractVolumeTitles(text: string): string[] {
  const lines = text.split('\n')
  const vols: string[] = []
  for (const line of lines) {
    const t = line.trim()
    if (/^【第.+卷/.test(t) || /^第[零一二三四五六七八九十百千\d]+卷/.test(t)) {
      vols.push(t.replace(/[【】]/g, '').slice(0, 40))
      if (vols.length >= 20) break
    }
  }
  return vols
}

function beatFromChapter(title: string, body: string): string {
  const clean = body.replace(/\s+/g, ' ').trim().slice(0, 120)
  return `${title}｜${clean}${clean.length >= 120 ? '…' : ''}`
}

/** 章标题行：放宽常见网文格式（与手机 novelText 对齐） */
const CHAPTER_HEAD_RES: RegExp[] = [
  /^(?:#{1,3}\s*)?(?:第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回卷部集话篇])(?:\s*[：:\-—|｜.\.、]?\s*.{0,60})?$/,
  /^(?:#{1,3}\s*)?(?:[Cc]hapter|[Ss]ection|[Ee]pisode)\s*[\d零〇一二三四五六七八九十百千万]+(?:\s*[：:\-—|｜.]?\s*.{0,60})?$/,
  /^(?:#{1,3}\s*)?(?:Ch|CH|Ep|EP|Vol)\.?\s*\d{1,4}(?:\s*[：:\-—|｜.]?\s*.{0,60})?$/,
  /^(?:#{1,3}\s*)?(?:楔子|序章|引子|前言|序言|序|尾声|后记|终章|大结局|番外(?:\s*[零〇一二三四五六七八九十百千万两\d]+)?)(?:\s*[：:\-—|｜.]?\s*.{0,60})?$/,
  /^【\s*第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回卷部集话篇]\s*】(?:\s*.{0,50})?$/,
  /^[（(]\s*第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回卷部集话篇]\s*[）)](?:\s*.{0,50})?$/,
  /^(?:#{1,3}\s*)?\d{1,4}\s*[.、．]\s*\S.{0,50}$/
]

const VIRTUAL_CHUNK_CHARS = 3500
const VIRTUAL_CHUNK_MAX = 80

function isChapterHeadLine(line: string): boolean {
  const t = line.trim()
  if (!t || t.length > 100) return false
  if (t.length > 60 && !/第|Chapter|Ch\.|EP|番外|楔子|序章|尾声/i.test(t)) return false
  if (t.length > 40 && /[。！？…]$/.test(t) && !/第.+[章节回]/.test(t)) return false
  return CHAPTER_HEAD_RES.some((re) => re.test(t))
}

function virtualHeadsFromText(text: string): ChapterHead[] {
  const plain = text.trim()
  if (!plain) return []
  const totalChars = plain.replace(/\s/g, '').length
  if (totalChars <= VIRTUAL_CHUNK_CHARS + 800) {
    return [{ line: 0, title: '全文（未识别章标题）', approxChars: totalChars, body: plain }]
  }
  const paras = plain.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const units =
    paras.length >= 3 ? paras : plain.split('\n').map((l) => l.trim()).filter(Boolean)
  const chunks: Array<{ title: string; body: string }> = []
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
    if (bufChars > 0 && bufChars + c > VIRTUAL_CHUNK_CHARS) flush()
    buf.push(u)
    bufChars += c
    if (bufChars >= VIRTUAL_CHUNK_CHARS) flush()
  }
  flush()
  let list = chunks
  if (list.length > VIRTUAL_CHUNK_MAX) {
    const merged: Array<{ title: string; body: string }> = []
    const step = Math.ceil(list.length / VIRTUAL_CHUNK_MAX)
    for (let i = 0; i < list.length; i += step) {
      const part = list.slice(i, i + step)
      const body = part.map((p) => p.body).join('\n\n')
      const n = merged.length + 1
      const head = body.replace(/\s+/g, ' ').slice(0, 18)
      merged.push({
        title: `片段${n} · ${head}${head.length >= 18 ? '…' : ''}`,
        body
      })
    }
    list = merged
  }
  return list.map((c, i) => ({
    line: i,
    title: c.title,
    approxChars: c.body.replace(/\s/g, '').length,
    body: c.body
  }))
}

function scanChapterHeads(lines: string[]): ChapterHead[] {
  const heads: Array<{ line: number; title: string }> = []
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (!t || t.length > 100) continue
    if (isChapterHeadLine(t)) {
      heads.push({
        line: i,
        title: t
          .replace(/^#{1,3}\s*/, '')
          .replace(/^【|】$/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80)
      })
    }
  }
  if (!heads.length) {
    // 交给 indexNovelSource 做虚拟分片（需全文）；此处返回空由上层处理
    return []
  }
  return heads.map((h, idx) => {
    const start = h.line + 1
    const end = idx + 1 < heads.length ? heads[idx + 1].line : lines.length
    const body = lines.slice(start, end).join('\n')
    const approxChars = body.replace(/\s/g, '').length
    return { line: h.line, title: h.title, approxChars }
  })
}

function bodyAt(
  lines: string[],
  heads: ChapterHead[],
  idx0: number,
  max = BODY_CAP
): string {
  if (idx0 < 0 || idx0 >= heads.length) return ''
  if (heads[idx0].body != null) {
    return heads[idx0].body!.trim().slice(0, max)
  }
  const start = heads[idx0].line + 1
  const end =
    idx0 + 1 < heads.length
      ? heads[idx0 + 1].line
      : Math.min(lines.length, start + 120)
  return lines.slice(start, end).join('\n').trim().slice(0, max)
}

/** 默认：黄金三章(1-3) + 中段 2 + 后段 1（确定性） */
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

/** 随机抽查（可换 seed） */
export function randomChapterSelection(
  chapterCount: number,
  seed = Date.now()
): number[] {
  const n = Math.max(0, chapterCount)
  if (n <= 0) return []
  const set = new Set<number>()
  for (let i = 1; i <= Math.min(3, n); i++) set.add(i)
  let s = seed >>> 0
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
  const pool: number[] = []
  for (let i = 4; i <= n; i++) pool.push(i)
  const need = Math.min(3, pool.length)
  for (let k = 0; k < need; k++) {
    if (!pool.length) break
    const j = Math.floor(rnd() * pool.length)
    set.add(pool.splice(j, 1)[0])
  }
  return [...set].sort((a, b) => a - b)
}

function clampSelected(indexes: number[], chapterCount: number): number[] {
  const set = new Set<number>()
  for (const raw of indexes) {
    const i = Math.floor(Number(raw))
    if (i >= 1 && i <= chapterCount) set.add(i)
  }
  const list = [...set].sort((a, b) => a - b)
  if (list.length > MAX_SELECT_CHAPTERS) {
    throw new Error(`一次最多选 ${MAX_SELECT_CHAPTERS} 章，当前 ${list.length} 章`)
  }
  if (!list.length) throw new Error('请至少选择 1 章')
  return list
}

/**
 * 阶段 1：只建章目录，不调 LLM
 */
export function indexNovelSource(pathOrDir: string): SeedIndexResult {
  const filePath = resolveNovelPath(pathOrDir)
  const text = readTextFile(filePath)
  const meta = parseHeaderMeta(text)
  const fileBase = basename(filePath).replace(/\.[^.]+$/, '')
  const title = meta.title || fileBase
  const lines = text.split('\n')
  let heads = scanChapterHeads(lines)
  let virtualChapters = false
  const totalChars = Math.max(0, text.length - (text.match(/\s/g)?.length ?? 0))
  if (!heads.length || (heads.length <= 1 && totalChars > VIRTUAL_CHUNK_CHARS * 2)) {
    heads = virtualHeadsFromText(text)
    virtualChapters = true
  }
  const volumeTitles = extractVolumeTitles(text)
  const chapters: ChapterIndexItem[] = heads.map((h, i) => ({
    index: i + 1,
    title: h.title,
    approxChars: h.approxChars
  }))
  const defaultSelected = defaultChapterSelection(chapters.length)
  const unit = virtualChapters ? '片段' : '章'
  const modeHint = virtualChapters
    ? '未识别标准章标题，已按篇幅切成可勾选片段（整本已读入）'
    : '已按章标题建立目录（整本已读入）'

  return {
    sourcePath: filePath,
    fileName: basename(filePath),
    title,
    author: meta.author,
    genre: meta.genre || '都市异能',
    tags: meta.tags,
    blurb: meta.blurb,
    status: meta.status,
    chapterCount: chapters.length,
    volumeTitles,
    totalChars,
    chapters,
    defaultSelected,
    virtualChapters,
    message: [
      `整本已读入「${title}」`,
      `约 ${totalChars.toLocaleString()} 字`,
      modeHint,
      `目录 ${chapters.length} ${unit}`,
      `默认勾选 ${defaultSelected.length} ${unit} 供抽样拆书（不整本喂模型）`
    ].join(' · ')
  }
}

function buildSourceFromIndex(
  idx: SeedIndexResult,
  lines: string[],
  heads: ChapterHead[],
  selected: number[]
): NovelSourceMeta {
  const bodyAtI = (i0: number, max = 400) => bodyAt(lines, heads, i0, max)
  const pickBeats = (idxs: number[]) =>
    idxs
      .filter((i) => i >= 0 && i < heads.length)
      .map((i) => beatFromChapter(heads[i].title, bodyAtI(i, 400)))

  const early = selected.filter((i) => i <= 3).map((i) => i - 1)
  const mid = selected.filter((i) => i > 3 && i < heads.length - 1).map((i) => i - 1)
  const late = selected.filter((i) => i >= heads.length - 1 || i > heads.length * 0.8).map((i) => i - 1)

  const sampleHead = early
    .slice(0, 2)
    .map((i) => `## ${heads[i]?.title}\n${bodyAtI(i, 800)}`)
    .join('\n\n')
    .slice(0, 2500)

  return {
    title: idx.title,
    author: idx.author,
    genre: idx.genre,
    tags: idx.tags,
    blurb: idx.blurb,
    status: idx.status,
    chapterCount: idx.chapterCount,
    volumeTitles: idx.volumeTitles,
    chapterTitles: idx.chapters.map((c) => c.title).slice(0, 5000),
    earlyBeats: pickBeats(early.length ? early : [0, 1, 2].filter((i) => i < heads.length)),
    midBeats: pickBeats(mid.length ? mid : [Math.floor(heads.length / 2)].filter((i) => i < heads.length)),
    lateBeats: pickBeats(
      late.length ? late : [Math.max(0, heads.length - 1)].filter((i) => i < heads.length)
    ),
    sampleHead,
    sampleMid: mid[0] != null ? `## ${heads[mid[0]]?.title}\n${bodyAtI(mid[0], 800)}`.slice(0, 1200) : '',
    sourcePath: idx.sourcePath,
    fileName: idx.fileName,
    totalChars: idx.totalChars
  }
}

/** 兼容旧路径：analyzeNovelSource */
export function analyzeNovelSource(absPath: string): NovelSourceMeta {
  const idx = indexNovelSource(absPath)
  const text = readTextFile(idx.sourcePath)
  const lines = text.split('\n')
  let heads = scanChapterHeads(lines)
  if (!heads.length || idx.virtualChapters) {
    heads = virtualHeadsFromText(text)
  }
  return buildSourceFromIndex(idx, lines, heads, idx.defaultSelected)
}

function slugId(i: number): string {
  return `card-${i + 1}-${Date.now().toString(36).slice(-4)}`
}

function emptyAnalysis(selectedTitles: string[]): SeedAnalysis {
  return {
    goldenThree: '（启发式摘要，未调用 LLM）',
    chapterEssences: selectedTitles.map((t) => `${t}：结构节拍待 LLM 提炼`),
    transferable: ['开篇快冲突', '三章内亮卖点', '章末钩子'],
    overall: '本地模板开书卡',
    selectedTitles
  }
}

function localHeuristicAnalysis(
  src: NovelSourceMeta,
  samples: Array<{ index: number; title: string; body: string }>
): SeedAnalysis {
  const titles = samples.map((s) => s.title)
  const essences = samples.map((s) => {
    // 不把原文片段塞进摘要，避免 UI/二次 prompt 继续锚定盆栽树妹妹
    return `第${s.index}章 ${s.title}：结构节拍待提炼（功能位，非原文复述）`
  })
  const golden = [
    '三大基点（对照选中前三章抽样）：',
    ...GOLDEN_THREE_CHECKS.filter((c) => c.must)
      .slice(0, 6)
      .map((c) => `- ${c.label}`),
    `参考书开篇气质：${src.earlyBeats.slice(0, 2).join('；') || '见抽样'}`
  ].join('\n')
  return {
    goldenThree: golden,
    chapterEssences: essences,
    transferable: [
      '冲突前置，少世界观灌',
      '人设用动作立住，不用说明书',
      '章末留不可解释异常/选择',
      '爽点与代价成对',
      '禁抄专名与名场面'
    ],
    overall: `从《${src.title}》抽 ${samples.length} 章结构学习，迁移气质不迁专名。`,
    selectedTitles: titles
  }
}

/** 从标签/类型抽 1～2 个可上书名的题材词（启发式） */
function genreKeywords(src: NovelSourceMeta): string[] {
  const bag = [src.genre, ...src.tags, src.title, src.blurb.slice(0, 80)].join(' ')
  const pool = [
    '精神病院',
    '斩神',
    '读心',
    '侧写',
    '系统',
    '重生',
    '末世',
    '丧尸',
    '赘婿',
    '战神',
    '神医',
    '宗门',
    '修仙',
    '高武',
    '种田',
    '悬案',
    '灵异',
    '穿书',
    '退婚',
    '都市',
    '异能'
  ]
  const hit = pool.filter((k) => bag.includes(k))
  if (hit.length) return hit.slice(0, 3)
  const g = (src.genre || '都市').replace(/小说|网文/g, '').trim()
  return [g.slice(0, 4) || '都市', '异能'].filter(Boolean)
}

/** 本地可点击书名（禁止工艺标签当书名） */
function localSellableTitles(src: NovelSourceMeta): string[] {
  const kw = genreKeywords(src)
  const a = kw[0] || '都市'
  const b = kw[1] || kw[0] || '异能'
  const candidates = [
    `我在${a}里学${b}`,
    `开局被推进${a}，我靠${b}杀穿`,
    `${a}实习生死簿：误签的是${b}`,
    `退婚当晚，${a}编制找上门`,
    `考核失效那夜，${b}名额只剩一个`,
    `从${a}底层卷到${b}顶点`
  ]
  return candidates.map((t) => t.slice(0, TITLE_MAX))
}

/** 本地确定性抽卡（无 API）——始终锁在原书题材内，仅小幅变体 */
function localDrawCards(
  src: NovelSourceMeta,
  count: number,
  analysis?: SeedAnalysis,
  genreLock?: { lockLabel: string; mustKeep: string[] }
): OpenBookCard[] {
  const g = src.genre || genreLock?.lockLabel || '都市'
  const tags = src.tags.length ? src.tags.join('、') : g
  const core = src.blurb.slice(0, 120) || `${src.title} 的核心矛盾`
  const vol = src.volumeTitles[0] || '第一卷'
  const analysisNote = analysis?.overall ? `拆书总评：${analysis.overall}` : ''
  const sellTitles = localSellableTitles(src)
  const kw = genreKeywords(src).join('、')
  const lock = genreLock?.lockLabel || g
  const keep = genreLock?.mustKeep?.join('、') || tags || kw

  const templates: Array<Omit<OpenBookCard, 'id' | 'brief'> & { briefExtra: string }> = [
    {
      title: sellTitles[0],
      genre: g,
      angle: '同题材 · 切口微调',
      logline: `仍在「${keep}」赛道：普通人带着可感知的代价能力，在熟悉的生活/工作场里先活过第一波压迫，再摸清规则是谁定的。`,
      protagonist: '同题材下的新主角：身份与代价不同，频道气质不变',
      world: `与原书同一频道（${lock}），现代/平行/都市表层规则；全新专名，不换科幻赛博壳`,
      conflict: '生存/劳动/资源 vs 压人的规矩；两难选择要贴题材',
      hooks: ['开篇即冲突（同题材场景）', '三章内亮能力或代价', '章末留下不可解释异常'],
      sellPoints: ['题材不漂移', '快节奏开篇', '能力有代价'],
      first30: `前 30 章：立住同题材规则与代价；完成 ${vol} 级小闭环。`,
      styleNotes: '只迁节奏与爽点母题；禁止跨题材；禁止原书名场面表面词。',
      bans: [
        `禁止使用原书《${src.title}》专名、角色名、名场面`,
        '禁止漂移到赛博/星际/机甲等原书没有的赛道'
      ],
      briefExtra: [
        `题材锁定：${lock}`,
        `参考：约 ${src.chapterCount} 章。`,
        analysisNote
      ]
        .filter(Boolean)
        .join('\n')
    },
    {
      title: sellTitles[1],
      genre: g,
      angle: '同题材 · 换岗位/工种',
      logline: `同一大类里换岗位重开：仍是劳动/都市/平行那一套压迫与资源置换，只是工种与第一现场不同。`,
      protagonist: '一线岗位上的普通人（工种可变，频道不变）',
      world: `同题材生活场 + 暗线规矩（${keep}）`,
      conflict: '干活求活 vs 被规则收割',
      hooks: ['第一章岗位现场出岔子', '三章内摸到隐藏门道', '用工单/合同/编制制造信息差'],
      sellPoints: ['劳动/都市感', '信息差', '小闭环'],
      first30: '前 30 章：三起岗位事件 → 拼出暗线规矩 → 主角拿到第一张入场券。',
      styleNotes: '场面优先；对话带工种与上下级压迫感。',
      bans: [`禁止照搬《${src.title}》角色与章节情节`, '禁止换成仙侠/星际/赛博'],
      briefExtra: `标签：${tags}。中段气质：${src.midBeats[0] || '同题材推进'}`
    },
    {
      title: sellTitles[2],
      genre: g,
      angle: '同题材 · 换视角',
      logline: `仍在同一世界规则下，换边缘视角重开：知道一点内幕但不够自保，必须用劳动/交易/人情换活路。`,
      protagonist: '规则边缘人：知情不多、筹码很少',
      world: `同题材规则，视角边缘化，专名全新`,
      conflict: '隐瞒/护送/还债 vs 被组织盯上',
      hooks: ['开篇被迫站队', '三章半揭护送/债务对象', '旧关系逼宫'],
      sellPoints: ['同世界新鲜感', '压迫感', '人情债'],
      first30: '前 30 章：脱身 → 第一次暴露 → 进入地下规矩（仍属原题材）。',
      styleNotes: '动作短句；不换品类词。',
      bans: [`禁止复用原书结局与关键名场面`],
      briefExtra: `卷气质：${src.volumeTitles.slice(0, 3).join(' → ') || '单卷'}`
    },
    {
      title: sellTitles[3],
      genre: g,
      angle: '同题材 · 规则包装微调',
      logline: `金手指仍服务同一爽点，只换包装：考核/工分/编制/清单，能保命也要付代价；黑箱在同题材机构里。`,
      protagonist: '刚入门的普通人',
      world: `同题材等级/编制/工分制（${lock}）`,
      conflict: '考核求活 vs 规则被人改',
      hooks: ['第一章规则突然改口', '手册/任务缺页', '同期失踪或被清退'],
      sellPoints: ['升级清晰', '代价成对', '黑箱'],
      first30: '前 30 章：入门三考 → 第一次外勤/外派 → 发现规则被人动过。',
      styleNotes: '信息密度适中；禁止跨题材词。',
      bans: ['禁止无代价无敌', '禁止原书专名', '禁止赛博/星际'],
      briefExtra: analysis?.transferable?.slice(0, 3).join('；') || core.slice(0, 80)
    }
  ]

  const n = Math.min(Math.max(count, 3), 5)
  return templates.slice(0, n).map((t, i) => {
    const brief = [
      `【开书卡片 · ${t.angle}】`,
      `书名倾向：${t.title}`,
      `类型：${t.genre}`,
      `一句话：${t.logline}`,
      `主角：${t.protagonist}`,
      `世界：${t.world}`,
      `核心冲突：${t.conflict}`,
      `开篇钩子：${t.hooks.join('；')}`,
      `卖点：${t.sellPoints.join('；')}`,
      `前30章：${t.first30}`,
      `文风：${t.styleNotes}`,
      `禁区：${t.bans.join('；')}`,
      ``,
      `【参考来源 · 仅骨架】`,
      `书名：${src.title} 作者：${src.author || '未知'}`,
      `简介摘录：${src.blurb.slice(0, 200)}`,
      t.briefExtra,
      analysis
        ? [
            ``,
            `【选章拆书摘要】`,
            analysis.overall,
            analysis.goldenThree.slice(0, 400),
            `可迁移：${analysis.transferable.join('；')}`
          ].join('\n')
        : '',
      ``,
      `要求：据此原创长篇；严禁抄袭原书正文、人名、组织名与名场面。`
    ]
      .filter(Boolean)
      .join('\n')
    return {
      id: slugId(i),
      title: t.title,
      genre: t.genre,
      logline: t.logline,
      protagonist: t.protagonist,
      world: t.world,
      conflict: t.conflict,
      hooks: t.hooks,
      sellPoints: t.sellPoints,
      first30: t.first30,
      angle: t.angle,
      brief,
      styleNotes: t.styleNotes,
      bans: t.bans
    }
  })
}

function tryParseCardsJson(raw: string): OpenBookCard[] | null {
  const m = raw.match(/\[[\s\S]*\]/)
  if (!m) return null
  try {
    const arr = JSON.parse(m[0]) as unknown
    if (!Array.isArray(arr) || !arr.length) return null
    return arr
      .slice(0, 5)
      .map((item, i) => {
        const o = item as Record<string, unknown>
        const title = String(o.title ?? o.name ?? `方案${i + 1}`)
          .replace(/[《》]/g, '')
          .trim()
          .slice(0, TITLE_MAX)
        const genre = String(o.genre ?? '都市异能').slice(0, 30)
        const logline = String(o.logline ?? o.hook ?? '').slice(0, 200)
        const protagonist = String(o.protagonist ?? '').slice(0, 120)
        const world = String(o.world ?? '').slice(0, 200)
        const conflict = String(o.conflict ?? '').slice(0, 200)
        const hooks = Array.isArray(o.hooks)
          ? o.hooks.map((x) => String(x).slice(0, 100)).slice(0, 5)
          : [logline].filter(Boolean)
        const sellPoints = Array.isArray(o.sellPoints)
          ? o.sellPoints.map((x) => String(x).slice(0, 80)).slice(0, 5)
          : []
        const first30 = String(o.first30 ?? '').slice(0, 300)
        const angle = String(o.angle ?? 'LLM 变体').slice(0, 40)
        const styleNotes = String(o.styleNotes ?? '').slice(0, 200)
        const bans = Array.isArray(o.bans)
          ? o.bans.map((x) => String(x).slice(0, 100)).slice(0, 6)
          : ['禁止抄袭原书专名与名场面']
        const brief =
          String(o.brief ?? '').trim() ||
          [
            `【${angle}】${title}`,
            logline,
            `主角：${protagonist}`,
            `世界：${world}`,
            `冲突：${conflict}`,
            `钩子：${hooks.join('；')}`,
            `前30章：${first30}`,
            `禁区：${bans.join('；')}`
          ].join('\n')
        return {
          id: slugId(i),
          title,
          genre,
          logline: logline || title,
          protagonist,
          world,
          conflict,
          hooks,
          sellPoints,
          first30,
          angle,
          brief,
          styleNotes,
          bans
        } satisfies OpenBookCard
      })
      .filter((c) => c.title && c.logline)
  } catch {
    return null
  }
}

function tryParseAnalyzeJson(raw: string): {
  analysis: SeedAnalysis
  cards: OpenBookCard[]
} | null {
  const m = raw.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const o = JSON.parse(m[0]) as Record<string, unknown>
    const a = (o.analysis ?? o) as Record<string, unknown>
    const goldenThree = String(a.goldenThree ?? a.golden_three ?? '').slice(0, 2000)
    const chapterEssences = Array.isArray(a.chapterEssences)
      ? a.chapterEssences.map((x) => String(x).slice(0, 300)).slice(0, 16)
      : Array.isArray(a.essences)
        ? a.essences.map((x) => String(x).slice(0, 300)).slice(0, 16)
        : []
    const transferable = Array.isArray(a.transferable)
      ? a.transferable.map((x) => String(x).slice(0, 120)).slice(0, 8)
      : []
    const overall = String(a.overall ?? a.summary ?? '').slice(0, 500)
    const selectedTitles = Array.isArray(a.selectedTitles)
      ? a.selectedTitles.map((x) => String(x).slice(0, 80))
      : []
    if (!goldenThree && !overall && !chapterEssences.length) return null

    let cards: OpenBookCard[] = []
    if (Array.isArray(o.cards)) {
      cards = tryParseCardsJson(JSON.stringify(o.cards)) ?? []
    }
    return {
      analysis: {
        goldenThree: goldenThree || overall,
        chapterEssences,
        transferable,
        overall: overall || goldenThree.slice(0, 200),
        selectedTitles
      },
      cards
    }
  } catch {
    return null
  }
}

function buildDistillPrompt(
  src: NovelSourceMeta,
  samples: Array<{ index: number; title: string; body: string }>,
  count: number,
  forbidden: string[],
  genreLock: { lockLabel: string; mustKeep: string[]; forbidLanes: string[] }
): string {
  const checks = GOLDEN_THREE_CHECKS.filter((c) => c.must)
    .map((c) => `- ${c.label}`)
    .join('\n')
  const bans = GOLDEN_THREE_BANS.map((b) => `- ${b}`).join('\n')
  const sampleBlock = samples
    .map(
      (s) =>
        `### 第${s.index}章 ${s.title}\n${s.body.slice(0, BODY_CAP)}${s.body.length >= BODY_CAP ? '\n…(截断)' : ''}`
    )
    .join('\n\n')
  const forbidLine =
    forbidden.length > 0
      ? forbidden.slice(0, 28).join('、')
      : '（独特道具/亲属/名场面词；无则只禁明显专名）'
  const keepLine = genreLock.mustKeep.join('、') || genreLock.lockLabel
  const driftLine =
    genreLock.forbidLanes.slice(0, 12).join('、') || '赛博、星际、机甲、元宇宙（原书无则禁）'

  return `你是网文拆书+开书策划。用户只提供「抽样章节」，禁止假设读过全书。

${OPEN_SOURCE_TITLE_CRAFT}

## 题材锁定（不可偏移）
- 锁定赛道：${genreLock.lockLabel}
- 必须保留的气质标签：${keepLine}
- 禁止漂移到这些赛道（原书未出现）：${driftLine}
- 示例：原书是「穿越平行世界 + 都市劳动」，四张卡都必须仍是都市/平行/劳动相关，**绝不能**写成赛博朋克、星际、机甲。
- 四张卡之间只允许**少量**差异（岗位/身份/金手指包装/开篇事件），整体读感应「同一题材的不同开书方案」。

## 拆书规程（黄金三章 + 结构拆文）
1. 黄金三章三大基点：人设基点、切入点基点、金手指基点（前 3 章必达）。
2. 检查清单：
${checks}
3. 开篇禁忌：
${bans}
4. 对每章抽样写「结构精华」：功能位（钩子/冲突点火/信息投放/章末钩）；少写独特道具名。
5. 产出 3～5 条「可迁移」模块：功能位可同题材复用；表面词不可复用。
6. 再生成 ${count} 张**同题材**原创开书卡；title 必须是可上架网文书名。
7. 卡间差异要小：换切口不换品类；禁止为了「新」而跨题材。

## 禁迁词表（名场面表面词：title/logline/world/brief 等禁止）
${forbidLine}
注意：禁的是「盆栽/树/妹妹」这类名场面词，不是禁「都市/劳动/穿越」题材词。
同题材替换例：若原书是劳动异能，可换成其他工种+新能力包装，不要换成「故障服务器/赛博义体」。

## 硬性
- 题材锁定优先于一切「求新」
- 禁止原书角色名/组织名/名场面表面词
- 可保留同题材母题与爽点结构
- 不要复述大段原文
- title 自检：关键词+爽点+具体意象；且不漂题材

## 参考书 meta
- 书名：${src.title}
- 作者：${src.author}
- 类型：${src.genre} 标签：${src.tags.join('|')}
- 简介：${src.blurb.slice(0, 400)}
- 总章数：${src.chapterCount}（仅 meta，未读全书）
- 卷：${src.volumeTitles.join('、')}

## 用户选中的抽样章节（拆结构用；cards 勿照搬表面词）
${sampleBlock}

## 只输出一个 JSON 对象（不要 markdown 围栏）
{
  "analysis": {
    "goldenThree": "对照黄金三章的结构化结论（中文，可分点）",
    "chapterEssences": ["第N章：功能位精华…", "..."],
    "transferable": ["可迁移模块1（同题材功能位）", "..."],
    "overall": "一句话总评（点明题材锁定）",
    "selectedTitles": ["..."]
  },
  "cards": [
    {
      "title": "可上架书名：关键词+爽点+钩子，≤${TITLE_MAX}字，同题材",
      "genre": "必须贴近：${keepLine}",
      "logline": "处境→能力→第一个爽点（同题材广告体）",
      "protagonist": "",
      "world": "同题材世界，禁止赛博/星际等漂移",
      "conflict": "",
      "hooks": [],
      "sellPoints": [],
      "first30": "",
      "angle": "同题材内的小切口标签（禁止当 title）",
      "brief": "200-500字可开书；题材锁定；禁名场面表面词",
      "styleNotes": "",
      "bans": []
    }
  ]
}
cards 必须 ${count} 张；彼此小差异；全部同题材；brief 可开书。`
}

async function llmAnalyzeAndDraw(
  src: NovelSourceMeta,
  samples: Array<{ index: number; title: string; body: string }>,
  count: number,
  forbidden: string[],
  genreLock: { lockLabel: string; mustKeep: string[]; forbidLanes: string[] }
): Promise<{ analysis: SeedAnalysis; cards: OpenBookCard[] } | null> {
  const prompt = buildDistillPrompt(src, samples, count, forbidden, genreLock)
  try {
    const res = await chatCompletion({
      role: 'architect',
      messages: [
        {
          role: 'system',
          content: `你是网文拆书编辑+开书起名。题材必须锁定在「${genreLock.lockLabel}」，四张卡只做同题材小差异，禁止漂到赛博/星际/机甲等。可保留同题材爽点母题；禁止原书名场面表面词进书名简介。书名要关键词+爽点。只输出合法 JSON，不要 markdown 围栏。`
        },
        { role: 'user', content: prompt }
      ],
      stream: false
    })
    const parsed = tryParseAnalyzeJson(res.content || '')
    if (parsed) {
      if (!parsed.analysis.selectedTitles.length) {
        parsed.analysis.selectedTitles = samples.map((s) => s.title)
      }
      if (!parsed.cards.length) {
        const onlyCards = tryParseCardsJson(res.content || '')
        if (onlyCards?.length) parsed.cards = onlyCards
      }
      return parsed
    }
    const cardsOnly = tryParseCardsJson(res.content || '')
    if (cardsOnly?.length) {
      return {
        analysis: localHeuristicAnalysis(src, samples),
        cards: cardsOnly
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * 阶段 2：仅对选中章截断正文做拆书 + 抽卡
 */
export async function analyzeSelectedChapters(opts: {
  path: string
  chapterIndexes: number[]
  cardCount?: number
  preferLlm?: boolean
}): Promise<SeedAnalyzeResult> {
  const filePath = resolveNovelPath(opts.path)
  const text = readTextFile(filePath)
  const lines = text.split('\n')
  let heads = scanChapterHeads(lines)
  const totalChars = Math.max(0, text.length - (text.match(/\s/g)?.length ?? 0))
  let virtualChapters = false
  if (!heads.length || (heads.length <= 1 && totalChars > VIRTUAL_CHUNK_CHARS * 2)) {
    heads = virtualHeadsFromText(text)
    virtualChapters = true
  }
  const meta = parseHeaderMeta(text)
  const fileBase = basename(filePath).replace(/\.[^.]+$/, '')
  const idx: SeedIndexResult = {
    sourcePath: filePath,
    fileName: basename(filePath),
    title: meta.title || fileBase,
    author: meta.author,
    genre: meta.genre || '都市异能',
    tags: meta.tags,
    blurb: meta.blurb,
    status: meta.status,
    chapterCount: heads.length,
    volumeTitles: extractVolumeTitles(text),
    totalChars,
    chapters: heads.map((h, i) => ({
      index: i + 1,
      title: h.title,
      approxChars: h.approxChars
    })),
    defaultSelected: defaultChapterSelection(heads.length),
    virtualChapters,
    message: ''
  }

  const selected = clampSelected(opts.chapterIndexes, heads.length)
  const samples = selected.map((i) => ({
    index: i,
    title: heads[i - 1].title,
    body: bodyAt(lines, heads, i - 1, BODY_CAP)
  }))

  const source = buildSourceFromIndex(idx, lines, heads, selected)
  const count = Math.min(5, Math.max(3, opts.cardCount ?? 4))
  const forbidden = extractForbiddenSurfaceTokens(source, samples)
  const genreLock = inferGenreLock(source, samples)

  let analysis = localHeuristicAnalysis(source, samples)
  let cards: OpenBookCard[] | null = null
  let llmUsed = false

  if (opts.preferLlm !== false) {
    const llm = await llmAnalyzeAndDraw(source, samples, count, forbidden, genreLock)
    if (llm) {
      analysis = llm.analysis
      if (llm.cards.length) {
        cards = llm.cards
        llmUsed = true
      }
    }
  }
  const localCards = localDrawCards(source, count, analysis, genreLock)
  if (!cards?.length) {
    cards = localCards
  } else {
    cards = sanitizeCardsAgainstSource(cards, forbidden, localCards, genreLock.forbidLanes)
    if (cards.every((c) => localCards.some((l) => l.title === c.title))) {
      llmUsed = false
    }
  }

  cards = cards.map((c) => ({
    ...c,
    genre: c.genre || source.genre || genreLock.lockLabel,
    bans: [
      ...(c.bans || []),
      `题材锁定：${genreLock.lockLabel}`,
      forbidden.length
        ? `禁迁名场面词：${forbidden.slice(0, 10).join('、')}`
        : '禁止复用原书独特名场面',
      genreLock.forbidLanes.length
        ? `禁止漂移：${genreLock.forbidLanes.slice(0, 6).join('、')}`
        : '禁止赛博/星际等跨题材'
    ].slice(0, 8)
  }))

  return {
    source,
    cards,
    analysis,
    selectedIndexes: selected,
    llmUsed,
    message: [
      `已拆解「${source.title}」`,
      `选中 ${selected.length} 章：${selected.map((i) => `第${i}章`).join('、')}`,
      llmUsed ? 'LLM 拆书+抽卡' : '本地启发式',
      `共 ${cards.length} 张开书卡`,
      '未落原文章节'
    ].join(' · ')
  }
}

/** 兼容旧 IPC：默认选章后直接分析 */
export async function drawOpenBookCards(opts: {
  path: string
  cardCount?: number
  preferLlm?: boolean
  chapterIndexes?: number[]
}): Promise<SeedDeckResult> {
  if (opts.chapterIndexes?.length) {
    return analyzeSelectedChapters({
      path: opts.path,
      chapterIndexes: opts.chapterIndexes,
      cardCount: opts.cardCount,
      preferLlm: opts.preferLlm
    })
  }
  const index = indexNovelSource(opts.path)
  return analyzeSelectedChapters({
    path: index.sourcePath,
    chapterIndexes: index.defaultSelected,
    cardCount: opts.cardCount,
    preferLlm: opts.preferLlm
  })
}

export function createProjectFromCard(opts: {
  card: OpenBookCard
  source?: NovelSourceMeta
  analysis?: SeedAnalysis
  selectedIndexes?: number[]
  /** 把参考拆解写入新项目（不写 chapters） */
  attachSourceNotes?: boolean
}): NovelProjectMeta {
  const card = opts.card
  if (!card?.brief?.trim() && !card?.logline?.trim()) {
    throw new Error('卡片内容为空')
  }
  const brief = (card.brief || card.logline).trim()
  const meta = createNovelFromBrief({
    brief,
    genre: card.genre,
    title: card.title
  })

  if (opts.attachSourceNotes !== false) {
    try {
      const src = opts.source
      const analysis = opts.analysis
      const md = [
        `# 开书抽卡选用`,
        ``,
        `- 卡片：${card.title}`,
        `- 角度：${card.angle}`,
        `- 时间：${new Date().toISOString()}`,
        opts.selectedIndexes?.length
          ? `- 抽样章：${opts.selectedIndexes.map((i) => `第${i}章`).join('、')}`
          : '',
        ``,
        `## 卡片详情`,
        `- 一句话：${card.logline}`,
        `- 主角：${card.protagonist}`,
        `- 世界：${card.world}`,
        `- 冲突：${card.conflict}`,
        `- 钩子：${card.hooks.join('；')}`,
        `- 前30章：${card.first30}`,
        `- 文风：${card.styleNotes}`,
        `- 禁区：${card.bans.join('；')}`,
        ``,
        analysis
          ? [
              `## 拆书报告（抽样）`,
              ``,
              `### 总评`,
              analysis.overall,
              ``,
              `### 黄金三章`,
              analysis.goldenThree,
              ``,
              `### 章精华`,
              ...analysis.chapterEssences.map((e) => `- ${e}`),
              ``,
              `### 可迁移`,
              ...analysis.transferable.map((t) => `- ${t}`)
            ].join('\n')
          : '',
        ``,
        src
          ? [
              `## 参考来源（骨架 only）`,
              `- 文件：${src.fileName}`,
              `- 书名：${src.title} / ${src.author}`,
              `- 类型：${src.genre}`,
              `- 章数：${src.chapterCount}`,
              `- 卷：${src.volumeTitles.join('、')}`,
              `- 简介：${src.blurb.slice(0, 500)}`,
              ``,
              `### 早期节拍`,
              ...src.earlyBeats.map((b) => `- ${b}`),
              ``,
              `### 中段节拍`,
              ...src.midBeats.map((b) => `- ${b}`),
              ``,
              `### 后期节拍`,
              ...src.lateBeats.map((b) => `- ${b}`)
            ].join('\n')
          : '',
        ``,
        `## 执行纪律`,
        `- 原创正文；禁止抄袭参考书`,
        `- 写章仍走 commit_chapter + 门禁`,
        `- 可对话：「按卡片完善故事圣经与角色」`
      ]
        .filter(Boolean)
        .join('\n')
      writeProjectFile('agent/open_card.md', md)
      if (analysis) {
        writeProjectFile(
          'agent/seed_analysis.md',
          [
            `# 选章拆书报告`,
            ``,
            analysis.overall,
            ``,
            `## 黄金三章`,
            analysis.goldenThree,
            ``,
            `## 章精华`,
            ...analysis.chapterEssences.map((e) => `- ${e}`),
            ``,
            `## 可迁移`,
            ...analysis.transferable.map((t) => `- ${t}`)
          ].join('\n')
        )
      }
      writeProjectFile(
        'agent/open_card.json',
        JSON.stringify(
          {
            card,
            analysis: analysis ?? null,
            selectedIndexes: opts.selectedIndexes ?? null,
            source: src
              ? { ...src, sampleHead: undefined, sampleMid: undefined }
              : null
          },
          null,
          2
        )
      )
    } catch {
      /* 非关键 */
    }
  }

  return meta
}