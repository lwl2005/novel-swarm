/**
 * 热梗管线（shared 异步版）：采集 → 入库 → 筛选 → pack 注入。
 *
 * 与桌面 main/services/trend/index.ts 行为对齐，所有 IO 走 getProjectIO()。
 * - webSearch / webSearchEnabled 走 ITrendHost 注入（桌面注入 main/web + configService；
 *   移动注入 mobile WebFetch + Preferences）
 * - loadStoryBible 直接 import shared/continuity/memory 异步版
 *
 * 失败降级：联网失败/库为空 → 返回已有库 + 错误说明，不抛异常崩写章。
 */
import { getProjectIO } from './projectIO'
import { getTrendHost, hasTrendHost } from './trendHost'
import { loadStoryBible } from '@shared/continuity/memory'

export const MEME_BANK_PATH = 'state/meme_bank.yaml'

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

function nowIso(): string {
  return new Date().toISOString()
}

function emptyBank(): MemeBank {
  return { version: 1, updatedAt: nowIso(), memes: [] }
}

function safeId(s: string): string {
  return s.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 48) || `m-${Date.now()}`
}

// ── 纯逻辑（无 IO，给两端共用） ──────────────────────────────────────

/** 文章/榜单噪音：整条当梗 = 错 */
const ARTICLE_NOISE =
  /盘点|新书|白金|起点|番茄|晋江|榜单|排行|签约|推荐票|字数|作者|完结|连载|章节|简介|下载APP|登录|注册|招聘|广告|百科|词条列表|合集|汇总|报告|年度|月榜|周榜/i

/** 口语/弹幕常见梗种子（联网失败兜底；可故事内改写） */
const SLANG_SEED: Array<{ tag: string; summary: string; score: number }> = [
  { tag: '666', summary: '夸人厉害/操作秀，弹幕口癖', score: 72 },
  { tag: '绝了', summary: '夸张赞叹或反讽，口语短促', score: 68 },
  { tag: '笑死', summary: '被逗到/无语到笑，轻松吐槽', score: 66 },
  { tag: '离谱', summary: '超出常理、荒唐，语气重', score: 70 },
  { tag: '家人们', summary: '直播/短视频亲切称呼听众', score: 64 },
  { tag: '谁懂啊', summary: '求共鸣、吐槽开头', score: 65 },
  { tag: '真的会谢', summary: '反讽无语（不是真感谢）', score: 67 },
  { tag: '蚌埠住了', summary: '绷不住了谐音，忍笑/破防', score: 63 },
  { tag: '杀疯了', summary: '表现极强、状态拉满', score: 66 },
  { tag: '拿捏', summary: '完全掌控局面/对方', score: 68 },
  { tag: '破防', summary: '心态被戳穿、情绪崩溃边缘', score: 69 },
  { tag: '上头', summary: '沉迷/情绪被点燃', score: 65 },
  { tag: '遥遥领先', summary: '碾压式领先（可反讽）', score: 62 },
  { tag: '泰裤辣', summary: '太酷啦谐音，夸赞', score: 60 },
  { tag: '尊嘟假嘟', summary: '真的假的软萌质疑', score: 61 },
  { tag: '典', summary: '经典操作/又来了，短评', score: 64 },
  { tag: '栓Q', summary: 'thank you 谐音，阴阳或敷衍谢', score: 58 },
  { tag: 'yyds', summary: '永远的神，极端吹', score: 63 },
  { tag: '退退退', summary: '驱邪/搞笑驱赶，网感口令', score: 57 },
  { tag: '无语子', summary: '无语的撒娇说法', score: 60 }
]

function defaultSlangQueries(genreHint?: string): string[] {
  const year = new Date().getFullYear()
  const g = (genreHint || '').trim()
  return [
    `${year} 网络流行语 口头禅 热梗 盘点`,
    `${year} 弹幕用语 网络梗 666 绝了`,
    `抖音 热梗 流行语 谁懂啊 真的会谢`,
    g ? `${g} 网感 口头禅 流行语（不要新书榜）` : `中文互联网 流行语 梗 短句`
  ].filter(Boolean)
}

function isArticleTitle(s: string): boolean {
  if (ARTICLE_NOISE.test(s)) return true
  if (s.length > 28) return true
  if (/^\d{4}年/.test(s) || /本大神|白金新书/.test(s)) return true
  return false
}

function cleanPhrase(raw: string): string {
  return raw
    .replace(/[《》【\[\]（）()「」『』""''：:|｜·•]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 从搜索结果里抽短梗：666 / 绝了 / 谁懂啊。
 * 不要整篇「起点14本大神白金新书盘点…」当 tag。
 */
function extractSlangPhrases(hit: { title: string; url: string; snippet: string }): string[] {
  const title = cleanPhrase(hit.title || '')
  const snippet = cleanPhrase(hit.snippet || '')
  const bag = `${title} ${snippet}`
  if (/登录|注册|下载APP|招聘/i.test(bag)) return []

  const out: string[] = []
  const push = (p: string) => {
    const t = cleanPhrase(p)
    if (t.length < 1 || t.length > 16) return
    if (isArticleTitle(t)) return
    if (/^https?:/i.test(t)) return
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t)
  }

  const quoted =
    bag.match(/[「『"'']([^」』"']{1,16})[」』"'']/g) ||
    bag.match(/[【[]([^】]]{1,16})[】\]]/g)
  if (quoted) {
    for (const q of quoted) {
      push(q.replace(/^[「『"'【[]|[」』"'】\]]$/g, ''))
    }
  }
  for (const m of bag.matchAll(/《([^》]{1,16})》/g)) push(m[1] as string)
  for (const m of bag.matchAll(/[A-Za-z]{2,12}|\d{2,6}|[\u4e00-\u9fff]{1,8}/g)) {
    const t = m[0]
    if (/^(the|and|for|with|from|this|that|http|www|com|html|pdf)$/i.test(t)) continue
    if (/^[\u4e00-\u9fff]+$/.test(t) && t.length === 1) continue
    if (/年|月|日|本|第|章|卷|榜|票|字/.test(t) && t.length <= 2) continue
    push(t)
  }
  if (title && !isArticleTitle(title) && title.length <= 16) push(title)

  return out
    .sort((a, b) => {
      const score = (s: string) =>
        (/\d/.test(s) ? 3 : 0) +
        (/[A-Za-z]/.test(s) ? 2 : 0) +
        (s.length <= 6 ? 2 : 0) +
        (s.length < 4 ? 1 : 0)
      return score(b) - score(a)
    })
    .slice(0, 6)
}

function phraseToMeme(
  tag: string,
  meta: { summary?: string; url?: string; score?: number; source?: string },
  idx: number
): MemeEntry {
  const id = safeId(`m-${Date.now().toString(36)}-${idx}-${tag.slice(0, 12)}`)
  return {
    id,
    tag: tag.slice(0, 24),
    summary: (meta.summary || `网络口语/弹幕向：${tag}；写章时改写成角色语气，勿硬贴`).slice(0, 280),
    source: meta.source || 'web',
    url: meta.url,
    tags: ['slang', 'oral', 'hot'],
    status: 'candidate',
    score: meta.score ?? 55,
    fetchedAt: nowIso(),
    fuseHint: '故事内改写：抽语气与情绪（夸/嘲/破防），变成角色会说的话；禁止照搬商标与整段热搜'
  }
}

function hitToMemes(
  hit: { title: string; url: string; snippet: string },
  idxBase: number
): MemeEntry[] {
  const phrases = extractSlangPhrases(hit)
  if (!phrases.length) return []
  return phrases.map((tag, i) =>
    phraseToMeme(
      tag,
      {
        summary: `来源摘录：${(hit.title || '').slice(0, 60)}；用法参考：${(hit.snippet || '').slice(0, 100)}`,
        url: hit.url,
        score: 50 + Math.max(0, 10 - tag.length)
      },
      idxBase + i
    )
  )
}

// ── 异步 IO 路径 ────────────────────────────────────────────────────

export async function loadMemeBank(): Promise<MemeBank> {
  const io = getProjectIO()
  try {
    const raw = await io.readYaml<Partial<MemeBank>>(MEME_BANK_PATH)
    if (!raw || raw.version !== 1) return emptyBank()
    return {
      version: 1,
      updatedAt: String(raw.updatedAt ?? nowIso()),
      memes: Array.isArray(raw.memes) ? (raw.memes as MemeEntry[]) : [],
      lastFetchAt: raw.lastFetchAt,
      lastFetchQuery: raw.lastFetchQuery,
      lastError: raw.lastError
    }
  } catch {
    return emptyBank()
  }
}

export async function saveMemeBank(bank: MemeBank): Promise<string> {
  const io = getProjectIO()
  const next: MemeBank = {
    ...bank,
    version: 1,
    updatedAt: nowIso(),
    memes: bank.memes.slice(-200)
  }
  await io.writeYaml(MEME_BANK_PATH, next)
  return MEME_BANK_PATH
}

export async function ensureMemeBank(): Promise<MemeBank> {
  const b = await loadMemeBank()
  try {
    await saveMemeBank(b)
  } catch {
    /* optional until project open */
  }
  return b
}

export async function trendFetch(input?: {
  query?: string
  maxResults?: number
  genreHint?: string
}): Promise<{
  bank: MemeBank
  added: number
  message: string
  filesChanged: string[]
}> {
  const io = getProjectIO()
  const bank = await loadMemeBank()

  // loadStoryBible 失败降级为 null（不阻断 trend 流程）
  let genre = input?.genreHint ?? ''
  try {
    const bible = await loadStoryBible()
    genre = genre || bible.genre || ''
  } catch {
    /* story bible 不可用时用空字符串 */
  }

  const userQ = input?.query?.trim()
  const queries = userQ ? [userQ] : defaultSlangQueries(genre)
  const qLabel = queries.join(' | ')

  bank.lastFetchQuery = qLabel
  bank.lastFetchAt = nowIso()

  // 联网开关：通过 ITrendHost 读 config.webSearchEnabled
  let webEnabled = true
  if (hasTrendHost()) {
    try {
      webEnabled = getTrendHost().getConfig().webSearchEnabled !== false
    } catch {
      /* host 未注入或失败：默认允许联网 */
    }
  }

  if (!webEnabled) {
    let seeded = 0
    const existingTags = new Set(bank.memes.map((m) => m.tag.toLowerCase()))
    for (let i = 0; i < SLANG_SEED.length; i++) {
      const s = SLANG_SEED[i]!
      if (existingTags.has(s.tag.toLowerCase())) continue
      bank.memes.push(
        phraseToMeme(s.tag, { summary: s.summary, score: s.score, source: 'seed' }, i)
      )
      existingTags.add(s.tag.toLowerCase())
      seeded++
    }
    bank.lastError = 'webSearchEnabled=false（已写入口语种子梗，可手工改）'
    await saveMemeBank(bank)
    return {
      bank,
      added: seeded,
      message: '联网已关闭：未搜网，已补充内置口语梗（666/绝了/离谱…）；可开联网或手工添加',
      filesChanged: [MEME_BANK_PATH]
    }
  }

  // ITrendHost 未注入：只能降级到内建种子，没法真联网
  if (!hasTrendHost()) {
    let seeded = 0
    const existingTags = new Set(bank.memes.map((m) => m.tag.toLowerCase()))
    for (let i = 0; i < SLANG_SEED.length; i++) {
      const s = SLANG_SEED[i]!
      if (existingTags.has(s.tag.toLowerCase())) continue
      bank.memes.push(
        phraseToMeme(s.tag, { summary: s.summary, score: s.score, source: 'seed' }, i)
      )
      existingTags.add(s.tag.toLowerCase())
      seeded++
    }
    bank.lastError = 'ITrendHost 未注入（移动端待接入）'
    await saveMemeBank(bank)
    return {
      bank,
      added: seeded,
      message: '宿主未注入 webSearch 能力：已写入口语种子梗；可在桌面端使用完整联网',
      filesChanged: [MEME_BANK_PATH]
    }
  }

  const host = getTrendHost()
  try {
    const perQuery = Math.min(8, Math.max(4, input?.maxResults ?? 6))
    const allHits: Array<{ title: string; url: string; snippet: string }> = []
    const errors: string[] = []
    for (const q of queries.slice(0, 3)) {
      try {
        const res = await host.webSearch(q, perQuery)
        for (const h of res) {
          if (!allHits.some((x) => x.url && h.url && x.url === h.url)) allHits.push(h)
        }
      } catch (e) {
        errors.push(`${q.slice(0, 24)}…: ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    if (!allHits.length && errors.length) {
      bank.lastError = errors[0]
      let seeded = 0
      const existingTags = new Set(bank.memes.map((m) => m.tag.toLowerCase()))
      for (let i = 0; i < SLANG_SEED.length; i++) {
        const s = SLANG_SEED[i]!
        if (existingTags.has(s.tag.toLowerCase())) continue
        bank.memes.push(
          phraseToMeme(s.tag, { summary: s.summary, score: s.score, source: 'seed' }, i)
        )
        existingTags.add(s.tag.toLowerCase())
        seeded++
      }
      await saveMemeBank(bank)
      return {
        bank,
        added: seeded,
        message: [
          `搜索失败: ${errors[0]}`,
          seeded ? `已降级写入 ${seeded} 条口语种子梗` : '',
          '建议：设置 → 搜索 Provider 选「自动/Bing」；或搜索框输入「网络流行语 口头禅」'
        ]
          .filter(Boolean)
          .join('\n'),
        filesChanged: [MEME_BANK_PATH]
      }
    }

    let added = 0
    const existingTags = new Set(bank.memes.map((m) => m.tag.toLowerCase()))
    let idx = 0
    for (const hit of allHits) {
      const memes = hitToMemes(hit, idx)
      idx += memes.length + 1
      for (const m of memes) {
        if (existingTags.has(m.tag.toLowerCase())) continue
        if (isArticleTitle(m.tag)) continue
        bank.memes.push(m)
        existingTags.add(m.tag.toLowerCase())
        added++
        if (added >= 24) break
      }
      if (added >= 24) break
    }

    let seeded = 0
    if (added < 4) {
      for (let i = 0; i < SLANG_SEED.length; i++) {
        const s = SLANG_SEED[i]!
        if (existingTags.has(s.tag.toLowerCase())) continue
        bank.memes.push(
          phraseToMeme(s.tag, { summary: s.summary, score: s.score, source: 'seed' }, 900 + i)
        )
        existingTags.add(s.tag.toLowerCase())
        seeded++
        added++
        if (seeded >= 8) break
      }
    }

    bank.lastError = errors[0]
    await saveMemeBank(bank)

    const mdPath = 'state/meme_bank_latest.md'
    try {
      await io.writeFile(
        mdPath,
        [
          `# 热梗库快照（口语/弹幕向）`,
          `query: ${qLabel}`,
          `短梗入库 +${added}${seeded ? `（含种子 ${seeded}）` : ''} · 网页命中 ${allHits.length}`,
          '',
          ...bank.memes
            .slice(-16)
            .map(
              (m) => `- [${m.status}] **${m.tag}** (score=${m.score}) ${m.summary.slice(0, 100)}`
            )
        ].join('\n')
      )
    } catch {
      /* optional */
    }

    return {
      bank,
      added,
      message: [
        `trend_fetch ok: +${added} 条口语/短梗（hits ${allHits.length}${seeded ? `, seed ${seeded}` : ''}）`,
        '目标是「666 / 绝了 / 离谱」类口头禅，不是新书盘点标题',
        errors[0] ? `warning: ${errors[0]}` : '',
        `库总量: ${bank.memes.length}`
      ]
        .filter(Boolean)
        .join('\n'),
      filesChanged: [MEME_BANK_PATH, mdPath]
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    bank.lastError = msg
    await saveMemeBank(bank)
    return {
      bank,
      added: 0,
      message: `trend_fetch 异常: ${msg}`,
      filesChanged: [MEME_BANK_PATH]
    }
  }
}

export async function addMeme(input: {
  tag: string
  summary: string
  fuseHint?: string
  tags?: string[]
  score?: number
  status?: MemeStatus
}): Promise<{ bank: MemeBank; entry: MemeEntry; filesChanged: string[] }> {
  const bank = await loadMemeBank()
  const tag = input.tag.trim()
  const entry: MemeEntry = {
    id: safeId(`m-user-${tag}-${Date.now().toString(36)}`),
    tag,
    summary: input.summary.trim().slice(0, 400),
    fuseHint: input.fuseHint?.trim() || '故事内改写，禁止硬贴',
    tags: input.tags?.length ? input.tags : ['manual'],
    status: input.status || 'approved',
    score: input.score ?? 70,
    fetchedAt: nowIso(),
    source: 'manual'
  }
  bank.memes.push(entry)
  await saveMemeBank(bank)
  return { bank, entry, filesChanged: [MEME_BANK_PATH] }
}

export async function updateMemeStatus(
  id: string,
  status: MemeStatus,
  extra?: {
    score?: number
    fuseHint?: string
    usedAtChapter?: string
    notes?: string
    tag?: string
    summary?: string
  }
): Promise<{ ok: boolean; message: string; filesChanged: string[]; entry?: MemeEntry }> {
  const bank = await loadMemeBank()
  const m = bank.memes.find((x) => x.id === id || x.tag === id)
  if (!m) return { ok: false, message: `梗不存在: ${id}`, filesChanged: [] }
  m.status = status
  if (extra?.score != null) m.score = extra.score
  if (extra?.fuseHint) m.fuseHint = extra.fuseHint
  if (extra?.usedAtChapter) m.usedAtChapter = extra.usedAtChapter
  if (extra?.notes) m.notes = extra.notes
  if (extra?.tag?.trim()) m.tag = extra.tag.trim().slice(0, 80)
  if (extra?.summary?.trim()) m.summary = extra.summary.trim().slice(0, 400)
  await saveMemeBank(bank)
  return {
    ok: true,
    message: `已更新 ${m.id} → ${status}`,
    filesChanged: [MEME_BANK_PATH],
    entry: m
  }
}

export async function removeMeme(id: string): Promise<{
  ok: boolean
  message: string
  filesChanged: string[]
}> {
  const key = (id ?? '').trim()
  if (!key) return { ok: false, message: 'id 为空', filesChanged: [] }
  const bank = await loadMemeBank()
  const before = bank.memes.length
  bank.memes = bank.memes.filter((x) => x.id !== key && x.tag !== key)
  if (bank.memes.length === before) {
    return { ok: false, message: `梗不存在: ${key}`, filesChanged: [] }
  }
  await saveMemeBank(bank)
  return {
    ok: true,
    message: `已删除 ${key}`,
    filesChanged: [MEME_BANK_PATH]
  }
}

export async function removeMemes(ids: string[]): Promise<{
  ok: boolean
  removed: number
  message: string
  filesChanged: string[]
}> {
  const set = new Set((ids ?? []).map((x) => String(x ?? '').trim()).filter(Boolean))
  if (!set.size) {
    return { ok: false, removed: 0, message: '未选择条目', filesChanged: [] }
  }
  const bank = await loadMemeBank()
  const before = bank.memes.length
  bank.memes = bank.memes.filter((x) => !set.has(x.id) && !set.has(x.tag))
  const removed = before - bank.memes.length
  if (!removed) {
    return { ok: false, removed: 0, message: '无匹配条目', filesChanged: [] }
  }
  await saveMemeBank(bank)
  return {
    ok: true,
    removed,
    message: `已删除 ${removed} 条`,
    filesChanged: [MEME_BANK_PATH]
  }
}

export async function getMemeBankView(filter?: {
  status?: MemeStatus | 'all'
  query?: string
}): Promise<{
  bank: MemeBank
  memes: MemeEntry[]
  counts: Record<string, number>
}> {
  await ensureMemeBank()
  const bank = await loadMemeBank()
  const counts: Record<string, number> = {
    all: bank.memes.length,
    candidate: 0,
    approved: 0,
    used: 0,
    rejected: 0,
    stale: 0
  }
  for (const m of bank.memes) {
    counts[m.status] = (counts[m.status] ?? 0) + 1
  }
  let list = [...bank.memes]
  const st = filter?.status
  if (st && st !== 'all') {
    list = list.filter((m) => m.status === st)
  }
  const q = (filter?.query ?? '').trim().toLowerCase()
  if (q) {
    list = list.filter((m) =>
      `${m.tag} ${m.summary} ${m.tags.join(' ')} ${m.notes ?? ''} ${m.url ?? ''}`
        .toLowerCase()
        .includes(q)
    )
  }
  list.sort((a, b) => (b.fetchedAt || '').localeCompare(a.fetchedAt || ''))
  return { bank, memes: list, counts }
}

export async function pickMemes(input?: {
  n?: number
  queryHints?: string
  chapterId?: string
  includeUsed?: boolean
}): Promise<{
  picked: MemeEntry[]
  text: string
  filesChanged: string[]
}> {
  const io = getProjectIO()
  const bank = await loadMemeBank()
  const n = Math.min(5, Math.max(1, input?.n ?? 2))
  const hints = (input?.queryHints || '')
    .toLowerCase()
    .split(/[\s,，、]+/)
    .filter(Boolean)

  const pool = bank.memes.filter((m) => {
    if (m.status === 'rejected' || m.status === 'stale') return false
    if (!input?.includeUsed && m.status === 'used') return false
    return m.status === 'approved' || m.status === 'candidate'
  })

  const scored = pool.map((m) => {
    let s = m.score
    if (m.status === 'approved') s += 15
    const blob = `${m.tag} ${m.summary} ${m.tags.join(' ')}`.toLowerCase()
    for (const h of hints) {
      if (h && blob.includes(h)) s += 10
    }
    try {
      const age = Date.now() - new Date(m.fetchedAt).getTime()
      if (age < 7 * 86400_000) s += 5
    } catch {
      /* */
    }
    return { m, s }
  })
  scored.sort((a, b) => b.s - a.s)
  const picked = scored.slice(0, n).map((x) => x.m)

  const pickPath = 'state/meme_pick_current.md'
  const text = formatMemePackSection(picked, input?.chapterId)
  try {
    await io.writeFile(pickPath, text)
  } catch {
    /* optional */
  }

  return {
    picked,
    text,
    filesChanged: picked.length ? [pickPath] : []
  }
}

export function formatMemePackSection(memes: MemeEntry[], chapterId?: string): string {
  if (!memes.length) {
    return [
      '## 本期可用梗（热梗融合）',
      '（库空或未挑选。可用 trend_fetch / pick_memes / add_meme）',
      '规则：故事内改写，禁止硬贴热搜原文；梗不进 CHANGES 协议字段。'
    ].join('\n')
  }
  const lines = [
    `## 本期可用梗（热梗融合）${chapterId ? ` · ${chapterId}` : ''}`,
    '规则：',
    '1. 只抽取冲突核 / 情绪核 / 结构反转，**改写成书内事件**。',
    '2. 禁止照搬热搜标题、现实商标、真人全名。',
    '3. 单章最多自然融入 1～2 个；勿堆梗。',
    '4. 梗**不**写入 CHANGES 协议字段；若融梗导致 OOC/实体爆炸仍过门禁。',
    '',
    '### 候选'
  ]
  for (const m of memes) {
    lines.push(
      `- **${m.tag}** [${m.status}] score=${m.score}`,
      `  - 摘要: ${m.summary}`,
      m.fuseHint ? `  - 融合: ${m.fuseHint}` : '  - 融合: 抽核改写',
      m.url ? `  - 源: ${m.url}` : ''
    )
  }
  lines.push('', '建议: invoke_skill(meme-fusion) 再动笔。')
  return lines.filter((l) => l !== undefined).join('\n')
}

export async function packMemeContext(options?: {
  chapterId?: string
  queryHints?: string
  n?: number
}): Promise<string> {
  const io = getProjectIO()
  try {
    try {
      const cur = await io.readFile('state/meme_pick_current.md')
      if (cur && cur.trim().length > 40) {
        return cur.length > 2500 ? cur.slice(0, 2500) + '\n…(截断)' : cur
      }
    } catch {
      /* no current pick */
    }
    const { text } = await pickMemes({
      n: options?.n ?? 2,
      queryHints: options?.queryHints,
      chapterId: options?.chapterId
    })
    return text.length > 2500 ? text.slice(0, 2500) + '\n…(截断)' : text
  } catch {
    return '## 本期可用梗\n（meme 管线暂不可用）'
  }
}