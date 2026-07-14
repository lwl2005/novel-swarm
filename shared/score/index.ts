/**
 * 网文感本地打分（规则向，不替代门禁） — 异步 IO 版（shared）。
 *
 * 与桌面端 src/main/services/score/index.ts 功能对齐：
 * - 所有文件 IO 经 getProjectIO()（桌面 NodeProjectIO / 手机 MfsProjectIO）
 * - loadStyleHints 经 getContinuityHost().loadStyleHints()（桌面注入 reference.loadStyleHints）
 * - contentBodySha 用 shared/core/hash 的 sha256（桌面注入 node:crypto，手机纯 JS）
 *
 * 桌面端与手机端共享此模块，不再各自维护一份。
 */

import { getProjectIO } from '../services/projectIO'
import { getContinuityHost, DEFAULT_CONTINUITY_CONFIG } from '../continuity/host'
import { sha256 } from '../core/hash'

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
  const d = lines.filter((l) => /[「""]/.test(l) || /说道|问道|喝道/.test(l)).length
  return d / lines.length
}

function avgSent(text: string): number {
  const s = text.split(/[。！？!?]+/).filter((x) => x.trim().length > 1)
  if (!s.length) return 0
  return s.reduce((a, x) => a + x.trim().length, 0) / s.length
}

/** 内容指纹：与 chapterHistory.bodySha256 / gate bodySha256 同一算法 */
export function contentBodySha(content: string): string {
  return sha256(String(content ?? '').trim())
}

/**
 * 评分一章正文（规则向）。
 *
 * opts.persist + opts.chapterId 时将分数 JSON 写盘 state/scores/{id}.json。
 * 桌面端原同步版此处改为 async（writeFile 异步）。
 */
export async function scoreChapterText(
  content: string,
  opts?: { chapterId?: string; persist?: boolean; bodySha256?: string }
): Promise<ScoreBreakdown> {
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
  if (/[「""]/.test(head.slice(0, 120))) hookOpen += 10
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

  // 文风（经 ContinuityHost 注入；未注入时降级为默认值）
  let styleAlign = 55
  try {
    const host = getContinuityHost()
    const hints = host.loadStyleHints?.() ?? null
    const cliches = hints?.clichés ?? []
    if (cliches.length) {
      let hit = 0
      for (const h of cliches.slice(0, 12)) {
        if (h.length >= 2 && text.includes(h)) hit++
      }
      // 命中套话越多，文风分越低；有 profile 则底分略高
      styleAlign = clamp((hints?.hasProfile ? 60 : 45) + Math.max(0, 8 - hit) * 5)
      if (hit >= 3) notes.push('文风套话偏多')
    } else if (hints?.hasProfile) {
      styleAlign = 65
    }
  } catch {
    /* ContinuityHost 未注入或 loadStyleHints 失败：用默认 styleAlign */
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
    const io = getProjectIO()
    await io.writeFile(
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

/** 从盘上读取某章评分 JSON；不存在或无效返回 null */
export async function loadChapterScore(chapterId: string): Promise<(ScoreBreakdown & {
  bodySha256?: string
  at?: string
}) | null> {
  try {
    const id = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    const io = getProjectIO()
    const raw = await io.readFile(`state/scores/${id}.json`)
    const j = JSON.parse(raw) as ScoreBreakdown & {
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
 * 无 bodySha 的旧分软路径兼容（requireScore 由调用方单独拦截）。
 */
export function isScoreFreshForBody(
  score: { bodySha256?: string } | null | undefined,
  body: string
): boolean {
  if (!score) return false
  if (!score.bodySha256) return true
  return score.bodySha256 === contentBodySha(body)
}

/** 列出最近 N 条评分摘要（按文件名排序取末尾） */
export async function listRecentScores(max = 10): Promise<Array<{
  chapterId: string
  total: number
  at?: string
}>> {
  try {
    const io = getProjectIO()
    const files = (await io.listDir('state/scores'))
      .filter((f) => f.endsWith('.json'))
      .sort()
      .slice(-max)
    const rows: Array<{ chapterId: string; total: number; at?: string }> = []
    for (const f of files) {
      try {
        const raw = await io.readFile(`state/scores/${f}`)
        const j = JSON.parse(raw) as {
          chapterId?: string
          total?: number
          at?: string
        }
        rows.push({
          chapterId: j.chapterId ?? f.replace(/\.json$/, ''),
          total: j.total ?? 0,
          at: j.at
        })
      } catch {
        rows.push({ chapterId: f, total: 0 })
      }
    }
    return rows
  } catch {
    return []
  }
}

export async function formatRecentScores(max = 10): Promise<string> {
  const rows = await listRecentScores(max)
  if (!rows.length) return '（无评分记录）'
  return rows.map((r) => `- ${r.chapterId}: ${r.total}分`).join('\n')
}