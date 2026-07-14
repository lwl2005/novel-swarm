/**
 * 网文感本地打分（规则向，不替代门禁）
 */

import { writeProjectFile, readProjectFile, listDir } from '../projectService'
import { loadStyleHints } from '../reference'
import { createHash } from 'crypto'

export type ScoreBreakdown = {
  hookOpen: number
  hookEnd: number
  conflict: number
  dialogDensity: number
  antiWater: number
  styleAlign: number
  total: number
  notes: string[]
  /** 与评分正文绑定的指纹；改稿后旧分失效 */
  bodySha256?: string
  at?: string
  chapterId?: string
}

const WATER = [
  '不由得',
  '深吸一口气',
  '心中暗道',
  '目光深邃',
  '说不出的',
  '难以言喻',
  '仿佛',
  '似乎',
  '不禁',
  '嘴角勾起'
]

const CONFLICT = [
  '却',
  '怒',
  '冷',
  '嘲',
  '打',
  '杀',
  '威胁',
  '不对',
  '危险',
  '系统',
  '任务',
  '失败',
  '死'
]

function clamp(n: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, Math.round(n)))
}

function dialogRatio(text: string): number {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return 0
  const d = lines.filter((l) => /[「“"]/.test(l) || /说道|问道|喝道/.test(l)).length
  return d / lines.length
}

function avgSent(text: string): number {
  const s = text.split(/[。！？!?]+/).filter((x) => x.trim().length > 1)
  if (!s.length) return 0
  return s.reduce((a, x) => a + x.trim().length, 0) / s.length
}

export function contentBodySha(content: string): string {
  // 与 chapterHistory.bodySha256 / gate bodySha256 同一算法
  return createHash('sha256').update(String(content ?? '').trim(), 'utf8').digest('hex')
}

export function scoreChapterText(
  content: string,
  opts?: { chapterId?: string; persist?: boolean; bodySha256?: string }
): ScoreBreakdown {
  const text = content ?? ''
  const notes: string[] = []
  const head = text.slice(0, Math.min(400, text.length))
  const tail = text.slice(Math.max(0, text.length - 400))
  const bodyHash = opts?.bodySha256 ?? contentBodySha(text)

  // 开篇钩子
  let hookOpen = 40
  if (/[？！]|突然|忽然|却|死|系统|破产|倒计时|追杀/.test(head)) hookOpen += 30
  if (head.length < 80) {
    hookOpen -= 20
    notes.push('开篇过短')
  }
  if (/[「“"]/.test(head.slice(0, 120))) hookOpen += 10
  hookOpen = clamp(hookOpen)

  // 章末钩子
  let hookEnd = 35
  if (/[？！…]|却|未|将|忽然|系统|倒计时|门|杀|逃/.test(tail)) hookEnd += 35
  if (tail.length < 40) {
    hookEnd -= 15
    notes.push('章末过短')
  }
  hookEnd = clamp(hookEnd)

  // 冲突
  let conflict = 30
  let cHits = 0
  for (const w of CONFLICT) {
    if (text.includes(w)) cHits++
  }
  conflict = clamp(30 + cHits * 8)
  if (cHits < 2) notes.push('冲突词偏少')

  // 对话
  const dr = dialogRatio(text)
  let dialogDensity = clamp(dr * 120)
  if (dr < 0.08) notes.push('对话偏少')
  if (dr > 0.55) notes.push('对话可能过多')

  // 反注水
  let waterHits = 0
  for (const w of WATER) {
    const re = new RegExp(w, 'g')
    const m = text.match(re)
    if (m) waterHits += m.length
  }
  const waterPerK = text.length > 0 ? (waterHits / text.length) * 1000 : 0
  let antiWater = clamp(100 - waterPerK * 25)
  if (waterHits >= 6) notes.push(`套话偏多(${waterHits})`)
  const as = avgSent(text)
  if (as > 55) {
    antiWater = clamp(antiWater - 10)
    notes.push('长句偏多')
  }

  // 文风
  let styleAlign = 55
  try {
    const hints = loadStyleHints()
    const cliches = hints?.clichés ?? []
    if (cliches.length) {
      let hit = 0
      for (const h of cliches.slice(0, 12)) {
        if (h.length >= 2 && text.includes(h)) hit++
      }
      // 命中套话越多，文风分越低；有 profile 则底分略高
      styleAlign = clamp((hints.hasProfile ? 60 : 45) + Math.max(0, 8 - hit) * 5)
      if (hit >= 3) notes.push('文风套话偏多')
    } else if (hints?.hasProfile) {
      styleAlign = 65
    }
  } catch {
    /* no style */
  }

  const total = clamp(
    hookOpen * 0.18 +
      hookEnd * 0.18 +
      conflict * 0.2 +
      dialogDensity * 0.14 +
      antiWater * 0.18 +
      styleAlign * 0.12
  )

  const result: ScoreBreakdown = {
    hookOpen,
    hookEnd,
    conflict,
    dialogDensity,
    antiWater,
    styleAlign,
    total,
    notes,
    bodySha256: bodyHash
  }

  if (opts?.persist && opts.chapterId) {
    const id = opts.chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    const path = `state/scores/${id}.json`
    writeProjectFile(
      path,
      JSON.stringify(
        {
          chapterId: id,
          ...result,
          at: new Date().toISOString()
        },
        null,
        2
      )
    )
  }

  return result
}

export function formatScore(s: ScoreBreakdown): string {
  return [
    `网文感总分: ${s.total}/100`,
    `- 开篇钩子 ${s.hookOpen}`,
    `- 章末钩子 ${s.hookEnd}`,
    `- 冲突推进 ${s.conflict}`,
    `- 对话密度 ${s.dialogDensity}`,
    `- 反注水   ${s.antiWater}`,
    `- 文风对齐 ${s.styleAlign}`,
    s.bodySha256 ? `- bodySha ${s.bodySha256.slice(0, 12)}…` : '',
    s.notes.length ? `备注:\n${s.notes.map((n) => `  · ${n}`).join('\n')}` : '备注: 无'
  ]
    .filter(Boolean)
    .join('\n')
}

export type ScorePolicyAction = 'pass' | 'warn' | 'need_editor' | 'pause'

export type ScorePolicyResult = {
  total: number
  min: number
  below: boolean
  action: ScorePolicyAction
  message: string
}

/** 协议门禁之外的文笔阈值策略（不撤销已落地正文） */
export function evaluateScorePolicy(
  total: number,
  opts?: { min?: number; policy?: 'warn' | 'editor_once' | 'pause' }
): ScorePolicyResult {
  const min = opts?.min ?? 60
  const policy = opts?.policy ?? 'warn'
  if (!min || min <= 0) {
    return {
      total,
      min: 0,
      below: false,
      action: 'pass',
      message: ''
    }
  }
  if (total >= min) {
    return {
      total,
      min,
      below: false,
      action: 'pass',
      message: `文笔分 ${total} ≥ 阈值 ${min}`
    }
  }
  if (policy === 'pause') {
    return {
      total,
      min,
      below: true,
      action: 'pause',
      message: `文笔分 ${total} < ${min}（scoreFailPolicy=pause）：请 editor 改稿后 resume；协议门禁已通过，正文仍在盘`
    }
  }
  if (policy === 'editor_once') {
    return {
      total,
      min,
      below: true,
      action: 'need_editor',
      message: `文笔分 ${total} < ${min}：须 editor 按开篇/章末钩子/冲突/注水改一版再 commit_chapter（非 force）`
    }
  }
  return {
    total,
    min,
    below: true,
    action: 'warn',
    message: `文笔分 ${total} < ${min}（warn）：建议改稿，不挡推进`
  }
}

export function loadChapterScore(chapterId: string): (ScoreBreakdown & {
  bodySha256?: string
  at?: string
}) | null {
  try {
    const id = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    const j = JSON.parse(readProjectFile(`state/scores/${id}.json`)) as ScoreBreakdown & {
      total?: number
      bodySha256?: string
      at?: string
    }
    if (typeof j.total !== 'number') return null
    return j as ScoreBreakdown & { bodySha256?: string; at?: string }
  } catch {
    return null
  }
}

/**
 * 评分是否对应当前正文：有 bodySha 则必须一致，否则视为过期。
 */
export function isScoreFreshForBody(
  score: { bodySha256?: string } | null | undefined,
  body: string
): boolean {
  if (!score) return false
  // 无 hash 的旧分：软路径兼容；requireScore 由 evaluateLandedChapterScore 单独拦
  if (!score.bodySha256) return true
  return score.bodySha256 === contentBodySha(body)
}

export function listRecentScores(max = 10): Array<{
  chapterId: string
  total: number
  at?: string
}> {
  try {
    const files = listDir('state/scores')
      .filter((f) => f.endsWith('.json'))
      .sort()
      .slice(-max)
    return files.map((f) => {
      try {
        const j = JSON.parse(readProjectFile(`state/scores/${f}`)) as {
          chapterId?: string
          total?: number
          at?: string
        }
        return {
          chapterId: j.chapterId ?? f.replace(/\.json$/, ''),
          total: j.total ?? 0,
          at: j.at
        }
      } catch {
        return { chapterId: f, total: 0 }
      }
    })
  } catch {
    return []
  }
}

export function formatRecentScores(max = 10): string {
  const rows = listRecentScores(max)
  if (!rows.length) return '（无评分记录）'
  return rows.map((r) => `- ${r.chapterId}: ${r.total}分`).join('\n')
}