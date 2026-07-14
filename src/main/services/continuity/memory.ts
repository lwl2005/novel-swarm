/**
 * 长篇分层记忆（对齐 AI_NovelGenerator / SuperNovel 思路）
 * - 章摘要落盘 state/summaries/chapters/
 * - 每 VOLUME_SIZE 章滚成卷摘要
 * - 全书滚动 global_summary
 * - 词法检索（无向量依赖，本地可离线）
 *
 * 支撑 1→5000 章：上下文永远只带「近 N 章 + 相关检索 + 卷摘要 + 全局」，不塞全文。
 */

import { listDir, readProjectFile, writeProjectFile, readYaml, writeYaml } from '../projectService'
import type { FactSnapshot } from './types'
import { loadFactSnapshot, saveFactSnapshot } from './snapshot'
import {
  distillGlobalRolling,
  distillVolumeText,
  GLOBAL_REFRESH_EVERY as POLICY_GLOBAL_REFRESH,
  isForeshadowOverdue,
  foreshadowAge,
  OPEN_THREADS_REPORT_MAX,
  SNAPSHOT_SUMMARY_KEEP as POLICY_SNAPSHOT_SUMMARY_KEEP
} from './policy'

export const VOLUME_SIZE = 50
/** 快照内仅保留近章摘要条数（完整在磁盘）；单一真相：policy */
export const SNAPSHOT_SUMMARY_KEEP = POLICY_SNAPSHOT_SUMMARY_KEEP
/** 每多少章蒸馏 global_summary.rolling（单一真相：policy） */
export const GLOBAL_REFRESH_EVERY = POLICY_GLOBAL_REFRESH
/** 词法检索：近章摘要文件窗口（完整早期靠卷摘要 + 均匀抽样） */
export const RETRIEVE_RECENT_SUMMARY_FILES = 200
/** 在近窗外均匀再采早期章摘要，避免 ch-0001 在 5000 章时完全不可达 */
export const RETRIEVE_EARLY_SAMPLE = 40
/** 角色/伏笔进检索 docs 的上限 */
export const RETRIEVE_CHAR_CAP = 80
export const RETRIEVE_FORESHADOW_CAP = 60

export type GlobalSummary = {
  version: 1
  updatedAt?: string
  lastChapterId?: string
  chapterCount: number
  /** 全书一句话 */
  logline?: string
  /** 滚动全局摘要（压缩后的主线） */
  rolling: string
  /** 当前主线焦点 */
  mainFocus?: string
  /** 禁止跑偏的红线 */
  redLines?: string[]
  /** 最近重大转折 */
  majorTurns?: Array<{ chapterId: string; text: string }>
}

export type VolumeSummary = {
  volumeId: string
  fromChapter: string
  toChapter: string
  chapterRange: [number, number]
  summary: string
  keyEvents?: string[]
  openThreads?: string[]
  updatedAt?: string
}

export type StoryArc = {
  id: string
  title: string
  /** main | sub | romance | mystery | … */
  kind?: string
  status: 'planned' | 'active' | 'climax' | 'resolved' | 'abandoned'
  priority?: number
  summary?: string
  /** 计划回收章号（数字，如 120） */
  dueByChapter?: number
  setupChapter?: string
  resolveChapter?: string
  beats?: Array<{ chapterId?: string; text: string }>
}

export type StoryBible = {
  version: 1
  updatedAt?: string
  /** 核心卖点 / 主题 */
  premise?: string
  genre?: string
  /** 主角弧光一句话 */
  protagonistArc?: string
  /** 世界观三条铁律 */
  ironLaws?: string[]
  /** 禁用套路 / 禁止事项 */
  bans?: string[]
  /** 节奏模板：前期/中期/后期占比描述 */
  pacingNotes?: string
  /** 目标总章数（默认 0=不限，可设 5000） */
  targetChapters?: number
  /** 开书 framing：卖点列表 */
  sellPoints?: string[]
  /** 前 30 章对读者的承诺（钩子/主线预期） */
  first30Promise?: string
  /** 目标读者情绪 / 阅读体验 */
  readerFeel?: string
  /** 标题候选（不阻塞主链） */
  titleCandidates?: string[]
  arcs: StoryArc[]
}

function chapterNum(id: string): number {
  const m = id.match(/(\d+)/)
  return m ? parseInt(m[1], 10) : 0
}

export function formatChapterId(n: number): string {
  return `ch-${String(Math.max(1, n)).padStart(4, '0')}`
}

export function listChapterIds(): string[] {
  try {
    return listDir('chapters')
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.replace(/\.md$/i, ''))
      .sort((a, b) => chapterNum(a) - chapterNum(b))
  } catch {
    return []
  }
}

export function getNextChapterId(): string {
  const ids = listChapterIds()
  if (!ids.length) return formatChapterId(1)
  const max = Math.max(...ids.map(chapterNum))
  return formatChapterId(max + 1)
}

export function loadGlobalSummary(): GlobalSummary {
  try {
    const raw = readYaml<GlobalSummary>('state/global_summary.yaml')
    if (raw && typeof raw === 'object' && raw.version === 1) return raw
  } catch {
    /* empty */
  }
  return {
    version: 1,
    chapterCount: listChapterIds().length,
    rolling: ''
  }
}

export function saveGlobalSummary(g: GlobalSummary): string {
  const next = { ...g, version: 1 as const, updatedAt: new Date().toISOString() }
  writeYaml('state/global_summary.yaml', next)
  return 'state/global_summary.yaml'
}

export function loadStoryBible(): StoryBible {
  try {
    const raw = readYaml<Partial<StoryBible>>('state/story_bible.yaml')
    if (raw && typeof raw === 'object') {
      return {
        version: 1,
        updatedAt: raw.updatedAt,
        premise: raw.premise,
        genre: raw.genre,
        protagonistArc: raw.protagonistArc,
        ironLaws: raw.ironLaws,
        bans: raw.bans,
        pacingNotes: raw.pacingNotes,
        targetChapters: raw.targetChapters ?? 0,
        sellPoints: Array.isArray(raw.sellPoints) ? raw.sellPoints.map(String) : undefined,
        first30Promise: raw.first30Promise,
        readerFeel: raw.readerFeel,
        titleCandidates: Array.isArray(raw.titleCandidates)
          ? raw.titleCandidates.map(String)
          : undefined,
        arcs: Array.isArray(raw.arcs) ? raw.arcs : []
      }
    }
  } catch {
    /* empty */
  }
  return { version: 1, arcs: [], targetChapters: 0 }
}

export function saveStoryBible(b: StoryBible): string {
  const next = { ...b, version: 1 as const, updatedAt: new Date().toISOString() }
  writeYaml('state/story_bible.yaml', next)
  return 'state/story_bible.yaml'
}

export function volumeIdForChapter(n: number): string {
  const vol = Math.max(1, Math.ceil(n / VOLUME_SIZE))
  return `vol-${String(vol).padStart(3, '0')}`
}

export function loadVolumeSummary(volumeId: string): VolumeSummary | null {
  try {
    return readYaml<VolumeSummary>(`state/summaries/volumes/${volumeId}.yaml`)
  } catch {
    return null
  }
}

export function saveVolumeSummary(v: VolumeSummary): string {
  const path = `state/summaries/volumes/${v.volumeId}.yaml`
  writeYaml(path, { ...v, updatedAt: new Date().toISOString() })
  return path
}

export function listVolumeSummaries(): VolumeSummary[] {
  try {
    return listDir('state/summaries/volumes')
      .filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'))
      .map((f) => f.replace(/\.ya?ml$/i, ''))
      .sort()
      .map((id) => loadVolumeSummary(id))
      .filter((x): x is VolumeSummary => Boolean(x))
  } catch {
    return []
  }
}

export function saveChapterSummaryFile(
  chapterId: string,
  summary: string,
  extra?: { title?: string; endingSnippet?: string; keywords?: string[] }
): string {
  const path = `state/summaries/chapters/${chapterId}.md`
  const body = [
    `# ${chapterId}${extra?.title ? ` ${extra.title}` : ''}`,
    '',
    '## 摘要',
    summary,
    '',
    extra?.keywords?.length ? `## 关键词\n${extra.keywords.join('、')}\n` : '',
    extra?.endingSnippet ? `## 结尾\n${extra.endingSnippet}\n` : ''
  ]
    .filter(Boolean)
    .join('\n')
  writeProjectFile(path, body)
  return path
}

export function readChapterSummaryFile(chapterId: string): string | null {
  try {
    return readProjectFile(`state/summaries/chapters/${chapterId}.md`)
  } catch {
    return null
  }
}

/** 简易中文分词：字 bigram + 空格英文 */
function tokenize(text: string): string[] {
  const t = text.toLowerCase()
  const tokens: string[] = []
  const en = t.match(/[a-z0-9_]+/g) ?? []
  tokens.push(...en)
  const zh = t.replace(/[^\u4e00-\u9fff]/g, '')
  for (let i = 0; i < zh.length; i++) {
    tokens.push(zh[i])
    if (i + 1 < zh.length) tokens.push(zh[i] + zh[i + 1])
  }
  return tokens.filter(Boolean)
}

export type RetrievalHit = {
  source: string
  score: number
  text: string
  channel?: 'facts' | 'craft' | 'benchmark'
}

export type RetrieveChannel = 'facts' | 'craft' | 'benchmark' | 'all'

export type RetrieveCoverage = {
  /** 人类可读：扫描了哪些层，避免模型误以为读过全书 */
  scannedRange: string
  recentSummaryFiles: number
  earlySampleFiles: number
  volumeCount: number
  plotNodesScanned: number
  totalDocs: number
}

/**
 * 从已排序文件列表取：近窗全部 + 早期均匀抽样（不重复）。
 */
function pickSummaryFilesWithEarlySample(
  filesSorted: string[],
  recentN: number,
  earlyN: number
): { recent: string[]; early: string[] } {
  if (!filesSorted.length) return { recent: [], early: [] }
  const recent = filesSorted.slice(-recentN)
  const recentSet = new Set(recent)
  const older = filesSorted.filter((f) => !recentSet.has(f))
  if (!older.length || earlyN <= 0) return { recent, early: [] }
  const early: string[] = []
  if (older.length <= earlyN) {
    return { recent, early: older }
  }
  const step = Math.max(1, Math.floor(older.length / earlyN))
  for (let i = 0; i < older.length && early.length < earlyN; i += step) {
    early.push(older[i])
  }
  // 始终保留最早 3 个文件（开书锚点）
  for (let i = 0; i < Math.min(3, older.length); i++) {
    if (!early.includes(older[i])) early.unshift(older[i])
  }
  return { recent, early: early.slice(0, earlyN + 3) }
}

/**
 * 分通道词法检索：facts=现状；craft=写法；benchmark=参考结构（禁抄原文）
 * 无需 embedding API；5000 章：近 200 摘要 + 早期抽样 + 全卷摘要 + 快照近窗。
 */
export function retrieveStoryContext(
  query: string,
  options?: {
    topK?: number
    maxChars?: number
    channel?: RetrieveChannel
  }
): { hits: RetrievalHit[]; packed: string; coverage: RetrieveCoverage } {
  const topK = options?.topK ?? 8
  const maxChars = options?.maxChars ?? 6000
  const channel: RetrieveChannel = options?.channel ?? 'all'
  const qTokens = new Set(tokenize(query))
  const emptyCoverage = (): RetrieveCoverage => ({
    scannedRange: '（检索词为空，未扫）',
    recentSummaryFiles: 0,
    earlySampleFiles: 0,
    volumeCount: 0,
    plotNodesScanned: 0,
    totalDocs: 0
  })
  if (!qTokens.size) {
    return { hits: [], packed: '（检索词为空）', coverage: emptyCoverage() }
  }

  const docs: Array<{ source: string; text: string; channel: 'facts' | 'craft' | 'benchmark' }> =
    []
  const snap = loadFactSnapshot()
  const wantFacts = channel === 'all' || channel === 'facts'
  const wantCraft = channel === 'all' || channel === 'craft'
  const wantBench = channel === 'all' || channel === 'benchmark'

  let recentSummaryFiles = 0
  let earlySampleFiles = 0
  let volumeCount = 0
  let plotNodesScanned = 0

  if (wantFacts) {
    for (const s of snap.chapterSummaries) {
      docs.push({
        source: `snap-summary:${s.chapterId}`,
        text: `${s.chapterId} ${s.title ?? ''} ${s.summary} ${s.endingSnippet ?? ''}`,
        channel: 'facts'
      })
    }
    for (const m of snap.milestones) {
      docs.push({
        source: `milestone:${m.title}`,
        text: `${m.title} ${m.summary ?? ''} ${m.chapterId ?? ''}`,
        channel: 'facts'
      })
    }
    const foresEntries = Object.entries(snap.foreshadowing).filter(
      ([, f]) => f.status !== 'payoff'
    )
    // 逾期优先进检索
    foresEntries.sort((a, b) => {
      const cur = snap.lastChapterId ? chapterNum(snap.lastChapterId) : 0
      const oa = isForeshadowOverdue(a[1], cur) ? 1 : 0
      const ob = isForeshadowOverdue(b[1], cur) ? 1 : 0
      return ob - oa
    })
    for (const [id, f] of foresEntries.slice(0, RETRIEVE_FORESHADOW_CAP)) {
      docs.push({
        source: `foreshadow:${id}`,
        text: `${f.title ?? id} ${f.summary ?? ''} ${f.status} setup=${f.chapterSetup ?? ''} tier=${f.tier ?? ''}`,
        channel: 'facts'
      })
    }
    const plotSlice = snap.plotNodes.slice(-200)
    plotNodesScanned = plotSlice.length
    for (const n of plotSlice) {
      docs.push({
        source: `plot:${n.storyline ?? n.chapterId ?? 'node'}`,
        text: `${n.storyline ?? ''} ${n.summary ?? ''} ${(n.keywords ?? []).join(' ')} ${n.chapterId ?? ''}`,
        channel: 'facts'
      })
    }
    const charEntries = Object.entries(snap.characters)
    const charPick =
      charEntries.length <= RETRIEVE_CHAR_CAP
        ? charEntries
        : charEntries
            .filter(([, c]) => c.lastEvent || c.realm)
            .slice(-RETRIEVE_CHAR_CAP)
    for (const [id, c] of charPick) {
      docs.push({
        source: `char:${id}`,
        text: `${c.name ?? id} ${c.realm ?? ''} ${c.psychology ?? ''} ${c.location ?? ''} ${c.lastEvent ?? ''}`,
        channel: 'facts'
      })
    }

    try {
      const files = listDir('state/summaries/chapters')
        .filter((f) => f.endsWith('.md'))
        .sort()
      const { recent, early } = pickSummaryFilesWithEarlySample(
        files,
        RETRIEVE_RECENT_SUMMARY_FILES,
        RETRIEVE_EARLY_SAMPLE
      )
      recentSummaryFiles = recent.length
      earlySampleFiles = early.length
      for (const f of [...early, ...recent]) {
        try {
          const id = f.replace(/\.md$/i, '')
          const text = readProjectFile(`state/summaries/chapters/${f}`).slice(0, 800)
          const tag = early.includes(f) ? 'early' : 'recent'
          docs.push({ source: `file-summary:${tag}:${id}`, text, channel: 'facts' })
        } catch {
          /* skip */
        }
      }
    } catch {
      /* empty */
    }

    const vols = listVolumeSummaries()
    volumeCount = vols.length
    for (const v of vols) {
      docs.push({
        source: `volume:${v.volumeId}`,
        text: `${v.volumeId} ${v.fromChapter}~${v.toChapter} ${v.summary} ${(v.keyEvents ?? []).join(' ')}`,
        channel: 'facts'
      })
    }

    const g = loadGlobalSummary()
    if (g.rolling) {
      docs.push({
        source: 'global_summary',
        text: g.rolling + ' ' + (g.mainFocus ?? ''),
        channel: 'facts'
      })
    }

    const bible = loadStoryBible()
    if (bible.premise || bible.protagonistArc) {
      docs.push({
        source: 'story_bible',
        text: `${bible.premise ?? ''} ${bible.protagonistArc ?? ''} ${(bible.ironLaws ?? []).join(' ')}`,
        channel: 'facts'
      })
    }
    for (const a of bible.arcs.filter((x) => x.status === 'active' || x.status === 'climax')) {
      docs.push({
        source: `arc:${a.id}`,
        text: `${a.title} ${a.kind ?? ''} ${a.summary ?? ''} ${a.status}`,
        channel: 'facts'
      })
    }
  }

  if (wantCraft) {
    for (const p of [
      'references/craft_notes.md',
      'references/style_profile.md',
      'references/craft/pacing.md',
      'references/craft/dialogue.md',
      'references/craft/hooks.md'
    ]) {
      try {
        const t = readProjectFile(p).slice(0, 2500)
        if (t.trim()) docs.push({ source: `craft:${p}`, text: t, channel: 'craft' })
      } catch {
        /* skip */
      }
    }
    try {
      const craftFiles = listDir('references/craft').filter((f) => f.endsWith('.md'))
      for (const f of craftFiles.slice(0, 20)) {
        try {
          const t = readProjectFile(`references/craft/${f}`).slice(0, 2000)
          docs.push({ source: `craft:references/craft/${f}`, text: t, channel: 'craft' })
        } catch {
          /* skip */
        }
      }
    } catch {
      /* empty */
    }
  }

  if (wantBench) {
    try {
      const sk = listDir('references/chapter_skeletons').filter((f) => f.endsWith('.md'))
      for (const f of sk.slice(0, 30)) {
        try {
          const t = readProjectFile(`references/chapter_skeletons/${f}`).slice(0, 1200)
          docs.push({
            source: `benchmark:skeleton/${f}`,
            text: `[结构参考·禁抄原文] ${t}`,
            channel: 'benchmark'
          })
        } catch {
          /* skip */
        }
      }
    } catch {
      /* empty */
    }
    try {
      const meta = readProjectFile('references/meta.json').slice(0, 1500)
      docs.push({
        source: 'benchmark:meta',
        text: `[参考书元信息·禁抄] ${meta}`,
        channel: 'benchmark'
      })
    } catch {
      /* skip */
    }
  }

  const scored: RetrievalHit[] = []
  for (const d of docs) {
    const tokens = tokenize(d.text)
    if (!tokens.length) continue
    let score = 0
    for (const t of tokens) {
      if (qTokens.has(t)) score += t.length >= 2 ? 2 : 1
    }
    let covered = 0
    for (const qt of qTokens) {
      if (tokens.includes(qt)) covered++
    }
    score += covered * 3
    // 早期抽样略加权，避免永远被近章淹没
    if (d.source.includes(':early:')) score += 1
    if (score > 0) {
      scored.push({
        source: d.source,
        score,
        text: d.text.slice(0, 400),
        channel: d.channel
      })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  const hits = scored.slice(0, topK)
  const coverage: RetrieveCoverage = {
    scannedRange: [
      `近${recentSummaryFiles}章摘要文件`,
      earlySampleFiles > 0 ? `早期均匀抽样${earlySampleFiles}章` : null,
      volumeCount > 0 ? `全${volumeCount}卷摘要` : '卷摘要(若有)',
      `plot近${plotNodesScanned}`,
      'global+bible+开放伏笔',
      '非全书正文'
    ]
      .filter(Boolean)
      .join(' · '),
    recentSummaryFiles,
    earlySampleFiles,
    volumeCount,
    plotNodesScanned,
    totalDocs: docs.length
  }
  let packed =
    `【检索覆盖】${coverage.scannedRange}（docs=${coverage.totalDocs}）\n\n` +
    hits
      .map((h) => `### ${h.source} [${h.channel ?? '?'}] (score=${h.score})\n${h.text}`)
      .join('\n\n')
  if (packed.length > maxChars) packed = packed.slice(0, maxChars) + '\n…(截断)'
  if (!hits.length) {
    packed =
      `【检索覆盖】${coverage.scannedRange}\n（无高相关记忆命中，请依赖事实快照与近章摘要）`
  }
  return { hits, packed, coverage }
}

/**
 * 章落地后维护分层记忆：写章摘要文件、截断快照链、必要时滚卷、刷新 global 标记
 */
export function afterChapterMemoryUpdate(input: {
  chapterId: string
  summary: string
  title?: string
  endingSnippet?: string
  keywords?: string[]
  openThreadHints?: string[]
}): { files: string[]; snap: FactSnapshot } {
  const files: string[] = []
  files.push(
    saveChapterSummaryFile(input.chapterId, input.summary, {
      title: input.title,
      endingSnippet: input.endingSnippet,
      keywords: input.keywords
    })
  )

  let snap = loadFactSnapshot()
  // 截断快照内摘要，完整在磁盘
  snap.chapterSummaries = snap.chapterSummaries
    .filter((x) => x.chapterId !== input.chapterId)
    .concat([
      {
        chapterId: input.chapterId,
        title: input.title,
        summary: input.summary,
        endingSnippet: input.endingSnippet
      }
    ])
    .slice(-SNAPSHOT_SUMMARY_KEEP)

  const n = chapterNum(input.chapterId)
  // 卷边界：每 VOLUME_SIZE 章或满卷时滚卷（蒸馏，非原文拼接）
  if (n > 0 && n % VOLUME_SIZE === 0) {
    const volId = volumeIdForChapter(n)
    const from = n - VOLUME_SIZE + 1
    const chapterIds: string[] = []
    for (let i = from; i <= n; i++) chapterIds.push(formatChapterId(i))
    const pieces: string[] = []
    for (const id of chapterIds) {
      const f = readChapterSummaryFile(id)
      if (f) pieces.push(f.slice(0, 500))
      else {
        const s = snap.chapterSummaries.find((x) => x.chapterId === id)
        if (s) pieces.push(`${id}: ${s.summary}`)
      }
    }
    const distilled = distillVolumeText(pieces, { from, to: n, volumeId: volId })
    const volPath = saveVolumeSummary({
      volumeId: volId,
      fromChapter: formatChapterId(from),
      toChapter: formatChapterId(n),
      chapterRange: [from, n],
      summary: distilled.summary || `第 ${from}-${n} 章`,
      keyEvents: distilled.keyEvents.length
        ? distilled.keyEvents
        : pieces.slice(0, 8).map((p) => p.slice(0, 120)),
      openThreads: input.openThreadHints
    })
    files.push(volPath)
  }

  // global summary：每章追加一行；每 GLOBAL_REFRESH_EVERY 章做真蒸馏
  const g = loadGlobalSummary()
  const ids = listChapterIds()
  g.chapterCount = ids.length
  g.lastChapterId = input.chapterId
  const add = `【${input.chapterId}】${input.summary}`
  let rolling = (g.rolling ? g.rolling + '\n' : '') + add
  if (!g.majorTurns) g.majorTurns = []
  // 简单启发：摘要含「死|破|揭|背叛|觉醒」记转折
  if (/死亡|身死|揭开|背叛|觉醒|突破|灭门|真相/.test(input.summary)) {
    g.majorTurns = [
      ...g.majorTurns.filter((t) => t.chapterId !== input.chapterId),
      { chapterId: input.chapterId, text: input.summary.slice(0, 200) }
    ].slice(-40)
  }
  const shouldDistill =
    n > 0 && (n % GLOBAL_REFRESH_EVERY === 0 || rolling.length > 12000)
  if (shouldDistill) {
    rolling = distillGlobalRolling({
      rolling,
      majorTurns: g.majorTurns,
      logline: g.logline,
      mainFocus: g.mainFocus,
      lastChapterId: input.chapterId
    })
  } else if (rolling.length > 14000) {
    // 非蒸馏周期的硬上限：头+尾，避免失控
    rolling = rolling.slice(0, 2500) + '\n…(待蒸馏)…\n' + rolling.slice(-9000)
  }
  g.rolling = rolling
  files.push(saveGlobalSummary(g))

  files.push(...saveFactSnapshot(snap))
  return { files, snap }
}

/** 未回收且过期的伏笔/弧线 */
export function getOpenThreadsReport(currentChapterNum?: number): string {
  const snap = loadFactSnapshot()
  const bible = loadStoryBible()
  const cur =
    currentChapterNum ??
    (snap.lastChapterId ? chapterNum(snap.lastChapterId) : listChapterIds().length)

  const lines: string[] = [`# 开放剧情线 / 伏笔账本（当前约第 ${cur} 章）`, '']

  lines.push('## 活跃伏笔')
  const fores = Object.values(snap.foreshadowing).filter((f) => f.status !== 'payoff')
  if (!fores.length) lines.push('- （无）')
  // 逾期优先；总条数封顶，避免 5000 章时 pack 被坑账本撑爆
  const sorted = [...fores].sort((a, b) => {
    const oa = isForeshadowOverdue(a, cur) ? 1 : 0
    const ob = isForeshadowOverdue(b, cur) ? 1 : 0
    if (ob !== oa) return ob - oa
    return foreshadowAge(b, cur) - foreshadowAge(a, cur)
  })
  const show = sorted.slice(0, OPEN_THREADS_REPORT_MAX)
  for (const f of show) {
    const age = foreshadowAge(f, cur)
    const overdue = isForeshadowOverdue(f, cur)
    lines.push(
      `- ${overdue ? '⚠️' : '·'} [${f.tier ?? '?'}] ${f.id} ${f.title ?? ''} status=${f.status} setup=${f.chapterSetup ?? '?'} age=${age}章 ${f.summary ?? ''}`
    )
  }
  if (fores.length > show.length) {
    lines.push(
      `- …另有 ${fores.length - show.length} 条未展示（共 ${fores.length} 活跃）；用 retrieve_story_context 或 state/plot_threads 查全量`
    )
  }

  lines.push('', '## 故事弧线')
  const arcs = bible.arcs.filter((a) => a.status !== 'resolved' && a.status !== 'abandoned')
  if (!arcs.length) lines.push('- （bible 中无活跃弧，可用 update_story_bible 登记）')
  for (const a of arcs.slice(0, 24)) {
    const due = a.dueByChapter != null ? ` due≤${a.dueByChapter}` : ''
    const late = a.dueByChapter != null && cur > a.dueByChapter
    lines.push(
      `- ${late ? '⚠️逾期' : '·'} ${a.id} ${a.title} [${a.status}] ${a.kind ?? ''}${due} ${a.summary ?? ''}`
    )
  }
  if (arcs.length > 24) lines.push(`- …另有 ${arcs.length - 24} 条弧`)

  lines.push('', '## 活跃冲突')
  const conflicts = Object.entries(snap.conflicts).filter(
    ([, c]) => c.status !== 'resolved' && c.status !== '结束'
  )
  for (const [id, c] of conflicts.slice(0, 20)) {
    lines.push(`- ${id}: ${c.status ?? '—'} ${c.progress ?? ''} ${c.lastEvent ?? ''}`)
  }
  if (!conflicts.length) lines.push('- （无）')
  else if (conflicts.length > 20) lines.push(`- …另有 ${conflicts.length - 20} 冲突`)

  lines.push('', '## 截止约束')
  const dls = Object.entries(snap.deadlines).filter(
    ([, d]) => d.status !== 'done' && d.status !== 'resolved'
  )
  for (const [id, d] of dls.slice(0, 16)) {
    lines.push(`- ${id}: ${d.deadline ?? '—'} ${d.title ?? ''} ${d.status ?? ''}`)
  }
  if (!dls.length) lines.push('- （无）')

  return lines.join('\n')
}

/**
 * 写章前「5000 章安全上下文」：全局 + 近卷 + 近章 + 开放线 + 检索
 */
export function packLongformMemory(input: {
  chapterId: string
  queryHints?: string
  recentSummaries?: number
}): string {
  const n = chapterNum(input.chapterId) || listChapterIds().length + 1
  const g = loadGlobalSummary()
  const bible = loadStoryBible()
  const vols = listVolumeSummaries()
  const recentVol = vols.slice(-2)
  const snap = loadFactSnapshot()
  const recentN = input.recentSummaries ?? 5

  const q =
    input.queryHints ||
    [
      g.mainFocus ?? '',
      bible.protagonistArc ?? '',
      ...bible.arcs
        .filter((a) => a.status === 'active' || a.status === 'climax')
        .slice(0, 3)
        .map((a) => a.title + ' ' + (a.summary ?? '')),
      ...snap.chapterSummaries.slice(-3).map((s) => s.summary)
    ]
      .filter(Boolean)
      .join(' ')

  const { packed: retrieved } = retrieveStoryContext(q, { topK: 6, maxChars: 3500 })

  const target =
    bible.targetChapters && bible.targetChapters > 0
      ? `目标总章数 ${bible.targetChapters}，当前进度约 ${g.chapterCount}/${bible.targetChapters}`
      : `当前已写 ${g.chapterCount} 章（可目标 5000 章级）`

  return [
    '# 长篇分层记忆包（防跑偏）',
    target,
    `下一/本章: ${input.chapterId}（卷 ${volumeIdForChapter(n)}）`,
    '',
    '## 故事圣经（铁律）',
    bible.premise ? `premise: ${bible.premise}` : 'premise: （无）',
    bible.protagonistArc ? `主角弧: ${bible.protagonistArc}` : '',
    (bible.ironLaws ?? []).map((x) => `- 铁律: ${x}`).join('\n') || '- （无铁律）',
    (bible.bans ?? []).map((x) => `- 禁止: ${x}`).join('\n'),
    '',
    '## 全局滚动摘要',
    g.rolling ? g.rolling.slice(-4000) : '（尚无，将在 commit 后累积）',
    g.mainFocus ? `主线焦点: ${g.mainFocus}` : '',
    '',
    '## 近卷摘要',
    recentVol.map((v) => `### ${v.volumeId} (${v.fromChapter}~${v.toChapter})\n${v.summary.slice(0, 1500)}`).join('\n\n') ||
      '（未满卷或尚未滚卷）',
    '',
    '## 近章摘要链',
    snap.chapterSummaries
      .slice(-recentN)
      .map((s) => `- ${s.chapterId}: ${s.summary}`)
      .join('\n') || '（无）',
    '',
    '## 开放剧情线',
    getOpenThreadsReport(n),
    '',
    '## 全书时间线（近 12 条）',
    snap.timeline.slice(-12).length
      ? snap.timeline
          .slice(-12)
          .map((t) => {
            const span = [t.period, t.elapsed].filter(Boolean).join(' / ') || '未标'
            return `- ${t.chapterId ?? '?'}: [${span}] ${t.event ?? ''}`
          })
          .join('\n')
      : '（尚无 time_advance 记录；commit 时请每章填写）',
    '',
    '## 相关记忆检索',
    retrieved,
    '',
    '## 防跑偏指令',
    '1. 不得推翻 ironLaws / hardRules / 已 payoff 的事实。',
    '2. 新开支线必须在 CHANGES.plot_nodes 或 story_bible.arcs 登记。',
    '3. 逾期伏笔优先在本章推进或 payoff，禁止无限堆新坑。',
    '4. 正文只服务本章蓝图 + 主线焦点，禁止无故时间跳跃跨卷。'
  ]
    .filter(Boolean)
    .join('\n')
}

/** 批量连写检查清单（给 orchestrator，非自动 LLM 循环） */
export function buildBatchWritePlan(count: number, startId?: string): {
  chapters: string[]
  planText: string
} {
  const start = startId ?? getNextChapterId()
  const startN = chapterNum(start) || 1
  const chapters: string[] = []
  for (let i = 0; i < Math.min(Math.max(1, count), 50); i++) {
    chapters.push(formatChapterId(startN + i))
  }
  const bible = loadStoryBible()
  const planText = [
    `# 批量连写计划（串行 ${chapters.length} 章）`,
    `起始: ${chapters[0]} → 结束: ${chapters[chapters.length - 1]}`,
    bible.targetChapters
      ? `全书目标: ${bible.targetChapters} 章`
      : '全书目标: 未设（可用 update_story_bible 设 targetChapters=5000）',
    '',
    '每章强制流水线（禁止并行写多章）:',
    '1. pack_chapter_context(id)  — 含长篇记忆',
    '2. outline/blueprint 若缺则先写',
    '3. writer: 正文 + CHANGES + commit_chapter',
    '4. 若门禁失败：修订后重试，禁止跳章',
    '5. get_open_threads 每 5 章检查一次逾期坑',
    '',
    '章节列表:',
    ...chapters.map((c, i) => `${i + 1}. ${c}`)
  ].join('\n')
  return { chapters, planText }
}

export function ensureLongformStateFiles(): void {
  try {
    listDir('state/summaries/chapters')
  } catch {
    writeProjectFile('state/summaries/chapters/.gitkeep', '')
  }
  try {
    listDir('state/summaries/volumes')
  } catch {
    writeProjectFile('state/summaries/volumes/.gitkeep', '')
  }
  if (!loadGlobalSummary().rolling && listChapterIds().length === 0) {
    saveGlobalSummary({ version: 1, chapterCount: 0, rolling: '' })
  }
  const b = loadStoryBible()
  if (!b.arcs) saveStoryBible({ version: 1, arcs: [], targetChapters: b.targetChapters ?? 0 })
}