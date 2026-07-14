/**
 * 手机版热梗库：state/meme_bank.json（项目内）。
 * 规则：口语/弹幕流行语；写章只允许「故事内改写」，禁止硬贴。
 */
import type {
  MemeBank,
  MemeBankView,
  MemeEntry,
  MemeStatus
} from '@shared/electron-api'
import { mfsExists, mfsJoin, mfsMkdir, mfsReadText, mfsWriteText } from './fs'

const MEME_PATH = 'state/meme_bank.json'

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
  { tag: '典', summary: '经典操作/又来了，短评', score: 64 }
]

function nowIso(): string {
  return new Date().toISOString()
}

function emptyBank(): MemeBank {
  return { version: 1, updatedAt: nowIso(), memes: [] }
}

function projectPath(rootName: string, rel: string): string {
  return mfsJoin('novels', rootName, rel)
}

function safeId(s: string): string {
  return s.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 48) || `m-${Date.now()}`
}

function countsOf(memes: MemeEntry[]): Record<string, number> {
  const c: Record<string, number> = {}
  for (const m of memes) {
    c[m.status] = (c[m.status] || 0) + 1
  }
  c.all = memes.length
  return c
}

export async function mobileMemeLoad(rootName: string): Promise<MemeBank> {
  const path = projectPath(rootName, MEME_PATH)
  try {
    if (!(await mfsExists(path))) return emptyBank()
    const raw = JSON.parse(await mfsReadText(path)) as Partial<MemeBank>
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

async function saveBank(rootName: string, bank: MemeBank): Promise<string> {
  const next: MemeBank = {
    ...bank,
    version: 1,
    updatedAt: nowIso(),
    memes: bank.memes.slice(-200)
  }
  const path = projectPath(rootName, MEME_PATH)
  await mfsMkdir(projectPath(rootName, 'state'))
  await mfsWriteText(path, JSON.stringify(next, null, 2))
  return MEME_PATH
}

async function ensureSeed(rootName: string): Promise<MemeBank> {
  let bank = await mobileMemeLoad(rootName)
  if (bank.memes.length > 0) return bank
  const now = nowIso()
  bank = {
    version: 1,
    updatedAt: now,
    memes: SLANG_SEED.map((s) => ({
      id: safeId(s.tag),
      tag: s.tag,
      summary: s.summary,
      fuseHint: '改写成角色口语，禁止原样硬贴',
      tags: ['口语', '弹幕'],
      status: 'approved' as MemeStatus,
      score: s.score,
      fetchedAt: now,
      source: 'seed'
    }))
  }
  await saveBank(rootName, bank)
  return bank
}

export async function mobileMemeList(
  rootName: string,
  filter?: { status?: MemeStatus | 'all'; query?: string }
): Promise<MemeBankView> {
  const bank = await ensureSeed(rootName)
  let memes = bank.memes
  if (filter?.status && filter.status !== 'all') {
    memes = memes.filter((m) => m.status === filter.status)
  }
  if (filter?.query) {
    const q = filter.query.toLowerCase()
    memes = memes.filter(
      (m) =>
        m.tag.toLowerCase().includes(q) ||
        m.summary.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q))
    )
  }
  return { bank, memes, counts: countsOf(bank.memes) }
}

export async function mobileMemeAdd(
  rootName: string,
  input: {
    tag: string
    summary: string
    fuseHint?: string
    tags?: string[]
    score?: number
    status?: MemeStatus
  }
): Promise<{ bank: MemeBank; entry: MemeEntry; filesChanged: string[] }> {
  const bank = await ensureSeed(rootName)
  const entry: MemeEntry = {
    id: safeId(`${input.tag}-${Date.now()}`),
    tag: input.tag.trim(),
    summary: input.summary.trim(),
    fuseHint: input.fuseHint || '故事内改写，勿硬贴热搜原文',
    tags: input.tags || ['口语'],
    status: input.status || 'approved',
    score: input.score ?? 60,
    fetchedAt: nowIso(),
    source: 'manual'
  }
  bank.memes.unshift(entry)
  const path = await saveBank(rootName, bank)
  return { bank, entry, filesChanged: [path] }
}

export async function mobileMemeUpdate(
  rootName: string,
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
): Promise<{ ok: boolean; message: string; filesChanged: string[]; entry?: MemeEntry }> {
  const bank = await ensureSeed(rootName)
  const idx = bank.memes.findIndex((m) => m.id === input.id)
  if (idx < 0) return { ok: false, message: '梗不存在', filesChanged: [] }
  const cur = bank.memes[idx]
  bank.memes[idx] = {
    ...cur,
    status: input.status,
    score: input.score ?? cur.score,
    fuseHint: input.fuseHint ?? cur.fuseHint,
    usedAtChapter: input.usedAtChapter ?? cur.usedAtChapter,
    notes: input.notes ?? cur.notes,
    tag: input.tag ?? cur.tag,
    summary: input.summary ?? cur.summary
  }
  const path = await saveBank(rootName, bank)
  return {
    ok: true,
    message: '已更新',
    filesChanged: [path],
    entry: bank.memes[idx]
  }
}

export async function mobileMemeRemove(
  rootName: string,
  id: string
): Promise<{ ok: boolean; message: string; filesChanged: string[] }> {
  const bank = await ensureSeed(rootName)
  const before = bank.memes.length
  bank.memes = bank.memes.filter((m) => m.id !== id)
  if (bank.memes.length === before) {
    return { ok: false, message: '梗不存在', filesChanged: [] }
  }
  const path = await saveBank(rootName, bank)
  return { ok: true, message: '已删除', filesChanged: [path] }
}

export async function mobileMemeRemoveMany(
  rootName: string,
  ids: string[]
): Promise<{ ok: boolean; removed: number; message: string; filesChanged: string[] }> {
  const set = new Set(ids.filter(Boolean))
  if (!set.size) {
    return { ok: false, removed: 0, message: '未选择条目', filesChanged: [] }
  }
  const bank = await ensureSeed(rootName)
  const before = bank.memes.length
  bank.memes = bank.memes.filter((m) => !set.has(m.id) && !set.has(m.tag))
  const removed = before - bank.memes.length
  if (!removed) {
    return { ok: false, removed: 0, message: '无匹配条目', filesChanged: [] }
  }
  const path = await saveBank(rootName, bank)
  return { ok: true, removed, message: `已删除 ${removed} 条`, filesChanged: [path] }
}

/** 手机：联网抓梗改为「补充口语种子 + 可选 query 标记」，不假扮全网抓取 */
export async function mobileMemeFetch(
  rootName: string,
  input?: { query?: string; maxResults?: number }
): Promise<{ bank: MemeBank; added: number; message: string; filesChanged: string[] }> {
  const bank = await ensureSeed(rootName)
  const existing = new Set(bank.memes.map((m) => m.tag))
  let added = 0
  const max = Math.min(input?.maxResults ?? 8, 20)
  const now = nowIso()
  for (const s of SLANG_SEED) {
    if (added >= max) break
    if (existing.has(s.tag)) continue
    if (input?.query && !s.tag.includes(input.query) && !s.summary.includes(input.query)) {
      continue
    }
    bank.memes.push({
      id: safeId(`${s.tag}-${Date.now()}-${added}`),
      tag: s.tag,
      summary: s.summary,
      fuseHint: '改写成角色口语，禁止原样硬贴',
      tags: ['口语', '弹幕'],
      status: 'candidate',
      score: s.score,
      fetchedAt: now,
      source: 'mobile-seed'
    })
    existing.add(s.tag)
    added += 1
  }
  bank.lastFetchAt = now
  bank.lastFetchQuery = input?.query
  bank.lastError =
    added === 0
      ? '无新口语种子可补；可手动添加，或用电脑版联网抓取'
      : undefined
  const path = await saveBank(rootName, bank)
  return {
    bank,
    added,
    message:
      added > 0
        ? `已补充 ${added} 条口语种子（手机无桌面级联网抓榜；请故事内改写）`
        : bank.lastError || '无新增',
    filesChanged: [path]
  }
}

export async function mobileMemePick(
  rootName: string,
  input?: { n?: number; queryHints?: string; chapterId?: string; includeUsed?: boolean }
): Promise<{ picked: MemeEntry[]; text: string; filesChanged: string[] }> {
  const bank = await ensureSeed(rootName)
  const n = Math.min(Math.max(input?.n ?? 3, 1), 10)
  let pool = bank.memes.filter((m) => m.status === 'approved' || m.status === 'candidate')
  if (!input?.includeUsed) {
    pool = pool.filter((m) => m.status !== 'used')
  }
  if (input?.queryHints) {
    const q = input.queryHints.toLowerCase()
    pool = pool
      .map((m) => ({
        m,
        sc:
          (m.tag.toLowerCase().includes(q) ? 5 : 0) +
          (m.summary.toLowerCase().includes(q) ? 3 : 0) +
          m.score / 100
      }))
      .sort((a, b) => b.sc - a.sc)
      .map((x) => x.m)
  } else {
    pool = [...pool].sort((a, b) => b.score - a.score)
  }
  const picked = pool.slice(0, n)
  if (input?.chapterId) {
    for (const p of picked) {
      const idx = bank.memes.findIndex((m) => m.id === p.id)
      if (idx >= 0) {
        bank.memes[idx] = {
          ...bank.memes[idx],
          status: 'used',
          usedAtChapter: input.chapterId
        }
      }
    }
    await saveBank(rootName, bank)
  }
  const text = picked
    .map(
      (m) =>
        `- ${m.tag}：${m.summary}${m.fuseHint ? `｜改写提示：${m.fuseHint}` : ''}（禁止硬贴）`
    )
    .join('\n')
  return {
    picked,
    text: text || '（暂无可用梗，请在热梗页添加）',
    filesChanged: input?.chapterId ? [MEME_PATH] : []
  }
}

export async function memeHintsForPrompt(rootName: string, n = 3): Promise<string> {
  try {
    const { text } = await mobileMemePick(rootName, { n, includeUsed: false })
    if (!text || text.startsWith('（')) return ''
    return `\n\n【本期口语素材（必须故事内改写，禁止原词硬贴热搜）】\n${text}`
  } catch {
    return ''
  }
}