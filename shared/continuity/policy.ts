/**
 * 长篇连贯策略常量（单一真相源）
 * - 伏笔逾期：snapshot 标记 / gates 拦截 / open_threads 展示共用
 * - 记忆刷新节奏：卷边界 + 全局蒸馏周期
 */

import type { ForeshadowFact } from './types'

/** 按 tier 未 payoff 超过该「章龄」→ overdue */
export const FORESHADOW_OVERDUE_AGE: Record<1 | 2 | 3, number> = {
  /** 战略坑：可跨卷 */
  1: 300,
  /** 战役坑 */
  2: 100,
  /** 战术坑：须较快回收 */
  3: 40
}

/** 无 tier 时按战役坑处理 */
export const FORESHADOW_DEFAULT_TIER: 1 | 2 | 3 = 2

/** 每卷章数（与 memory.VOLUME_SIZE 对齐，避免循环 import 时用常量） */
export const VOLUME_SIZE_DEFAULT = 50

/** 每 N 章蒸馏一次 global_summary.rolling */
export const GLOBAL_REFRESH_EVERY = 20

/** 快照内保留近章摘要条数（完整章摘要在 state/summaries/chapters） */
export const SNAPSHOT_SUMMARY_KEEP = 30

/**
 * 5000 章级：plotNodes / timeline / milestones 只保留近窗，
 * 远距靠卷摘要 + 词法检索 + 开放线，禁止事实快照无限膨胀。
 */
export const SNAPSHOT_PLOT_NODES_KEEP = 200
export const SNAPSHOT_TIMELINE_KEEP = 120
export const SNAPSHOT_MILESTONES_KEEP = 80

/** 开放线报告：最多展示条数，避免 pack 上下文被坑账本淹没 */
export const OPEN_THREADS_REPORT_MAX = 40

/** 单章新埋伏笔 warning / error 阈值 */
export const NEW_SETUP_WARN = 2
export const NEW_SETUP_ERROR = 4

/** 逾期未推进数量 → error（须至少 advance/payoff 部分） */
export const OVERDUE_IGNORE_ERROR_AT = 3

export function foreshadowTier(f: Pick<ForeshadowFact, 'tier'>): 1 | 2 | 3 {
  const t = f.tier
  if (t === 1 || t === 2 || t === 3) return t
  return FORESHADOW_DEFAULT_TIER
}

export function foreshadowAge(f: Pick<ForeshadowFact, 'chapterSetup'>, curN: number): number {
  if (!curN || !f.chapterSetup) return 0
  const m = String(f.chapterSetup).match(/(\d+)/)
  const setupN = m ? parseInt(m[1], 10) : 0
  if (!setupN) return 0
  return Math.max(0, curN - setupN)
}

export function isForeshadowOverdue(
  f: Pick<ForeshadowFact, 'status' | 'tier' | 'chapterSetup'>,
  curN: number
): boolean {
  if (f.status === 'payoff') return false
  if (f.status === 'overdue') return true
  const age = foreshadowAge(f, curN)
  if (!age) return false
  const tier = foreshadowTier(f)
  return age > FORESHADOW_OVERDUE_AGE[tier]
}

/** 就地标记 overdue（不写盘） */
export function markOverdueForeshadows(
  foreshadowing: Record<string, ForeshadowFact>,
  curN: number
): string[] {
  const marked: string[] = []
  if (curN <= 0) return marked
  for (const f of Object.values(foreshadowing)) {
    if (f.status === 'payoff') continue
    const age = foreshadowAge(f, curN)
    if (!age) continue
    const tier = foreshadowTier(f)
    if (age > FORESHADOW_OVERDUE_AGE[tier] && f.status !== 'overdue') {
      f.status = 'overdue'
      marked.push(f.id)
    }
  }
  return marked
}

/**
 * 卷摘要蒸馏：从章摘要片段抽「一行要点」，避免 50 段拼接不可读。
 */
export function distillVolumeText(
  pieces: string[],
  range: { from: number; to: number; volumeId: string }
): { summary: string; keyEvents: string[] } {
  const keyEvents: string[] = []
  for (const p of pieces) {
    const line = p
      .replace(/^#+\s*/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140)
    if (line) keyEvents.push(line)
  }
  const head = keyEvents.slice(0, 6)
  const mid =
    keyEvents.length > 12
      ? keyEvents.slice(Math.floor(keyEvents.length / 2) - 2, Math.floor(keyEvents.length / 2) + 2)
      : []
  const tail = keyEvents.slice(-8)
  const uniq = [...new Set([...head, ...mid, ...tail])]
  const summary = [
    `【${range.volumeId}】第 ${range.from}–${range.to} 章卷摘要（蒸馏 ${pieces.length} 条章记）`,
    ...uniq.map((e, i) => `${i + 1}. ${e}`)
  ]
    .join('\n')
    .slice(0, 6000)
  return { summary, keyEvents: uniq.slice(0, 24) }
}

/**
 * 全局 rolling 蒸馏：头（早期设定）+ 重大转折 + 近章尾。
 * 替代盲目 head3000+tail8000 拼接。
 */
export function distillGlobalRolling(input: {
  rolling: string
  majorTurns?: Array<{ chapterId: string; text: string }>
  logline?: string
  mainFocus?: string
  lastChapterId?: string
}): string {
  const lines = (input.rolling || '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)

  const early = lines.slice(0, 12)
  const recent = lines.slice(-25)
  const turns = (input.majorTurns ?? []).slice(-15).map((t) => `◆${t.chapterId}: ${t.text.slice(0, 120)}`)

  const midPool = lines.slice(12, Math.max(12, lines.length - 25))
  // 中段采样：均匀取至多 10 条
  const mid: string[] = []
  if (midPool.length) {
    const step = Math.max(1, Math.floor(midPool.length / 10))
    for (let i = 0; i < midPool.length && mid.length < 10; i += step) {
      mid.push(midPool[i])
    }
  }

  const parts = [
    input.logline ? `logline: ${input.logline}` : '',
    input.mainFocus ? `主线焦点: ${input.mainFocus}` : '',
    input.lastChapterId ? `截至: ${input.lastChapterId}` : '',
    '',
    '## 早期',
    ...early,
    '',
    '## 中段采样',
    ...(mid.length ? mid : ['（中段已由卷摘要承担）']),
    '',
    '## 重大转折',
    ...(turns.length ? turns : ['（无）']),
    '',
    '## 近况',
    ...recent
  ].filter((x) => x !== undefined)

  let out = parts.join('\n')
  if (out.length > 10000) {
    out = out.slice(0, 2500) + '\n…(全局蒸馏截断，详卷摘要)…\n' + out.slice(-7000)
  }
  return out
}