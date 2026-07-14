/**
 * 全书无人值守写书状态机 + 严格门禁修复环
 * 磁盘：agent/book_run.yaml
 *
 * 硬规则：
 * - force 禁止（由 commit 层 forbidForceCommit）
 * - 门禁未 ok → 本章不算完成、不推进
 * - 失败注入 repair goal，用尽 maxRepair → pause
 * - 协议通过后文笔分：minScoreToAdvance + scoreFailPolicy（不替代门禁、不撤销已落盘正文）
 * - 正文仍串行；每章可重置子代理预算
 */

import { writeProjectFile, writeYaml, readYaml, readProjectFile } from '../projectService'
import {
  formatChapterId,
  getNextChapterId,
  loadStoryBible,
  ensureLongformStateFiles
} from '../continuity/memory'
import { getConfigInternal } from '../configService'
import type { GateReport } from '../continuity/types'
import { formatGateReport, serializeGateIssues } from '../continuity/gates'
import {
  evaluateScorePolicy,
  formatScore,
  loadChapterScore,
  isScoreFreshForBody,
  contentBodySha,
  type ScorePolicyResult
} from '../score'
import { checkBudget } from '../llm/usage'
import { peekRewriteHead, markRewriteInProgress, markRewriteDone, markRewriteFailed, formatRewriteQueue, hasPendingRewrite, enqueueRewrite } from './rewriteQueue'
import type { SpawnInput, SpawnOutput, TaskPlan } from '@shared/types'
import {
  registerPlanCheckpoint,
  runPlanToCompletion
} from './planRunner'
import {
  planBatchRun,
  markBatchChapterDone,
  markBatchChapterFailed,
  markBatchChapterRunning,
  loadBatchState
} from './batch'
import { BOOK_LOOP_WALL_MS } from '@shared/core/constants'

export const BOOK_RUN_PATH = 'agent/book_run.yaml'
export const BOOK_RUN_LAST_GATE = 'agent/book_run_last_gate.md'
export const BOOK_RUN_LAST_SCORE = 'agent/book_run_last_score.md'

export type BookRunStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'

export type BookRunState = {
  version: 1
  status: BookRunStatus
  createdAt: string
  updatedAt: string
  /** 全书目标章数（0=仅写 targetBatch 或无限直到 pause） */
  targetChapters: number
  /** 起始章 id */
  startId: string
  /** 当前处理章 */
  currentChapterId: string
  /** 已成功落地章数（本 run） */
  written: number
  /** 本章已用修复次数 */
  repairAttempt: number
  maxRepairPerChapter: number
  strictGates: true
  forbidForce: true
  /**
   * editor_once：本章是否已做过文笔强制改稿（每章最多一次，防死循环）
   */
  scoreRepairDone?: boolean
  lastGateSummary?: string
  lastScoreSummary?: string
  lastError?: string
  lastMessage?: string
  runId?: string
  notes?: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function emptyBookRun(): BookRunState {
  const cfg = getConfigInternal()
  return {
    version: 1,
    status: 'idle',
    createdAt: nowIso(),
    updatedAt: nowIso(),
    targetChapters: 0,
    startId: '',
    currentChapterId: '',
    written: 0,
    repairAttempt: 0,
    maxRepairPerChapter: cfg.maxRepairPerChapter ?? 3,
    strictGates: true,
    forbidForce: true,
    scoreRepairDone: false
  }
}

export function loadBookRun(): BookRunState {
  try {
    const raw = readYaml<Partial<BookRunState>>(BOOK_RUN_PATH)
    if (!raw || raw.version !== 1) {
      // 版本身份漂移：原文件仍盘上但 schema 不匹配，会被静默 reset —— 留痕供事后排查
      try {
        const text = readProjectFile(BOOK_RUN_PATH)
        console.warn(
          `[bookRunner] loadBookRun 版本不匹配被重置，原内容长度=${text.length}`
        )
      } catch {
        /* 文件不存在或读失败：无需 warn，本就是初始状态 */
      }
      return emptyBookRun()
    }
    const base = emptyBookRun()
    return {
      ...base,
      ...raw,
      version: 1,
      status: (raw.status as BookRunStatus) || 'idle',
      strictGates: true,
      forbidForce: true,
      maxRepairPerChapter:
        Number(raw.maxRepairPerChapter) || base.maxRepairPerChapter,
      written: Number(raw.written) || 0,
      repairAttempt: Number(raw.repairAttempt) || 0,
      targetChapters: Number(raw.targetChapters) || 0,
      startId: String(raw.startId ?? ''),
      currentChapterId: String(raw.currentChapterId ?? ''),
      scoreRepairDone: Boolean(raw.scoreRepairDone),
      createdAt: String(raw.createdAt ?? nowIso()),
      updatedAt: String(raw.updatedAt ?? nowIso())
    }
  } catch (e) {
    // 解析中途抛错（schema 完全不可读）：reset 前留痕
    console.warn(
      `[bookRunner] loadBookRun 解析失败被重置：${e instanceof Error ? e.message : e}`
    )
    return emptyBookRun()
  }
}

export function saveBookRun(state: BookRunState): string {
  const next: BookRunState = {
    ...state,
    version: 1,
    strictGates: true,
    forbidForce: true,
    updatedAt: nowIso()
  }
  // 写新状态前先备份上一份到 .prev.yaml，避免坏数据无法回滚。
  // N=1 单份滚动：每次 save 都覆盖同一份 .prev，不堆积。
  try {
    const prev = readProjectFile(BOOK_RUN_PATH)
    if (prev && prev.length > 0) {
      writeProjectFile(`${BOOK_RUN_PATH}.prev.yaml`, prev)
    }
  } catch {
    /* 首次保存或读失败：无前一份可备份，正常 */
  }
  writeYaml(BOOK_RUN_PATH, next)
  return BOOK_RUN_PATH
}

export function formatBookRun(state?: BookRunState): string {
  const s = state ?? loadBookRun()
  const cfg = getConfigInternal()
  const lines = [
    `# 全书写书状态: ${s.status}`,
    `目标章数: ${s.targetChapters || '（未设，按 batch/下一章推进）'}`,
    `当前章: ${s.currentChapterId || '—'}  已落地: ${s.written}`,
    `修复: ${s.repairAttempt}/${s.maxRepairPerChapter}`,
    `严格门禁: on | force: 禁止`,
    `文笔阈值: min=${cfg.minScoreToAdvance ?? 60} policy=${cfg.scoreFailPolicy ?? 'warn'}` +
      (s.scoreRepairDone ? ' | 本章已 editor 文笔修' : ''),
    `字数合同: ${cfg.chapterWordsMin ?? 1500}–${cfg.chapterWordsMax || '∞'} | 候选N=${cfg.chapterCandidateCount ?? 1}`,
    hasPendingRewrite() ? `返工队列: 有待处理\n${formatRewriteQueue().split('\n').slice(0, 6).join('\n')}` : '返工队列: 空',
    (() => {
      try {
        const b = checkBudget()
        return `预算: ${b.message}`
      } catch {
        return ''
      }
    })(),
    s.lastMessage ? `消息: ${s.lastMessage}` : '',
    s.lastError ? `错误: ${s.lastError}` : '',
    s.lastGateSummary ? `最近门禁:\n${s.lastGateSummary}` : '',
    s.lastScoreSummary ? `最近评分:\n${s.lastScoreSummary}` : '',
    '',
    '工具: auto_write_book / pause_book_run / resume_book_run / get_book_run_status',
    '推进条件: gate.ok+bodySha 落地证据；文笔 requireScore + scoreFailPolicy；force 禁止'
  ]
  return lines.filter(Boolean).join('\n')
}

/** 解析章号数字 */
export function chapterNum(id: string): number {
  const m = String(id).match(/(\d+)/)
  return m ? parseInt(m[1], 10) : 0
}

/**
 * 读盘评分并套 scoreFailPolicy。
 * requireScoreOnAdvance（默认 true）时：无分 / bodySha 过期 → pause，禁止 silent 推进。
 */
export function evaluateLandedChapterScore(chapterId: string): ScorePolicyResult & {
  summary: string
} {
  const cfg = getConfigInternal()
  const min = cfg.minScoreToAdvance ?? 60
  const policy = cfg.scoreFailPolicy ?? 'warn'
  const requireScore = cfg.requireScoreOnAdvance !== false
  // 阈值=0 明确关闭文笔闸；autoScore 关但仍可 requireScore（须手动 score_chapter）
  if (!min || min <= 0) {
    return {
      total: 100,
      min: 0,
      below: false,
      action: 'pass',
      message: '',
      summary: '（文笔阈值=0，跳过）'
    }
  }
  const s = loadChapterScore(chapterId)
  if (!s) {
    if (requireScore) {
      return {
        total: -1,
        min,
        below: true,
        action: 'pause',
        message:
          'requireScoreOnAdvance：无 state/scores 记录，禁止推进。请 score_chapter(persist) 或开启 autoScoreOnCommit 后重 commit。',
        summary: '无评分记录（requireScore）'
      }
    }
    return {
      total: -1,
      min,
      below: false,
      action: 'pass',
      message: '无 state/scores 记录，跳过文笔闸',
      summary: '无评分记录'
    }
  }
  // 无 bodySha 的旧分：requireScore 时视为未绑定，禁止 silent 推进
  if (!s.bodySha256 && requireScore) {
    return {
      total: -1,
      min,
      below: true,
      action: 'pause',
      message:
        'requireScoreOnAdvance：评分无 bodySha 绑定（旧分），须 score_chapter(persist) 重评当前正文。',
      summary: '评分无 bodySha（requireScore）'
    }
  }
  // bodySha 绑定：正文已改则旧分失效
  try {
    const id = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    const body = readProjectFile(`chapters/${id}.md`)
    if (!isScoreFreshForBody(s, body)) {
      // requireScore 时过期分一律 pause，避免 stale score silent 推进
      const staleAction = requireScore
        ? 'pause'
        : policy === 'pause'
          ? 'pause'
          : policy === 'editor_once'
            ? 'need_editor'
            : 'warn'
      return {
        total: -1,
        min,
        below: true,
        action: staleAction,
        message: '评分 bodySha 与当前正文不一致（改稿后须重 score_chapter / commit）',
        summary: '评分过期（bodySha 不匹配）'
      }
    }
  } catch {
    /* 无正文则仅用分数文件 */
  }
  const pol = evaluateScorePolicy(s.total, { min, policy })
  return {
    ...pol,
    summary: formatScore(s) + (pol.message ? `\n${pol.message}` : '')
  }
}

function persistScoreNote(chapterId: string, summary: string): string[] {
  const files: string[] = []
  try {
    const md = [
      `# 文笔评分 ${chapterId}`,
      `时间: ${nowIso()}`,
      '',
      summary
    ].join('\n')
    writeProjectFile(BOOK_RUN_LAST_SCORE, md)
    files.push(BOOK_RUN_LAST_SCORE)
  } catch {
    /* optional */
  }
  return files
}

/** 文笔阈值强制 editor 改稿计划（协议已通过，正文在盘） */
export function buildScoreRepairPlan(
  chapterId: string,
  score: ScorePolicyResult
): TaskPlan {
  const safeId = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
  const scorePath = `state/scores/${safeId}.json`
  return {
    intent: `score repair ${chapterId}`,
    isChapterWork: true,
    notes: 'score editor_once — gates already ok; force forbidden',
    tasks: [
      {
        id: `score-edit-${chapterId}`,
        role: 'editor',
        goal: [
          `【文笔阈值修复 editor_once】章 ${chapterId}`,
          `协议门禁已通过，正文已在盘；文笔分 ${score.total} < 阈值 ${score.min}。`,
          '禁止 force；禁止 write_file 直写 chapters/*。',
          '',
          '## 流程',
          `1. 读 ${scorePath} 与 notes（开篇/章末钩子、冲突、注水、对话）`,
          '2. 读当前 chapters 正文，按 notes 改一版（加强开篇冲突/章末悬念/减套话）',
          '3. 带完整 CHANGES 再 commit_chapter',
          '4. 可用 score_chapter 自检；禁止跳过 commit',
          '',
          score.message || ''
        ]
          .filter(Boolean)
          .join('\n'),
        phase: 'edit',
        contextPaths: [
          scorePath,
          BOOK_RUN_LAST_SCORE,
          `chapters/${safeId}.md`,
          'state/fact_snapshot.yaml'
        ]
      }
    ]
  }
}

export function persistGateReport(
  chapterId: string,
  report: GateReport
): string[] {
  const id = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
  const jsonPath = `state/gates/${id}.json`
  const files: string[] = []
  // 失败重写时保留既有 bodySha256，避免抹掉 commit 证据
  let prevSha: string | undefined
  let prevChars: number | undefined
  try {
    const prev = JSON.parse(readProjectFile(jsonPath)) as {
      bodySha256?: string
      bodyChars?: number
    }
    prevSha = prev.bodySha256
    prevChars = prev.bodyChars
  } catch {
    /* no prev */
  }
  try {
    writeProjectFile(
      jsonPath,
      JSON.stringify(
        {
          chapterId: id,
          ok: report.ok,
          at: nowIso(),
          bodySha256: prevSha,
          bodyChars: prevChars,
          issues: report.issues,
          unknownEntities: report.unknownEntities
        },
        null,
        2
      )
    )
    files.push(jsonPath)
  } catch {
    /* optional */
  }
  try {
    const md = [
      `# 门禁报告 ${id}`,
      `时间: ${nowIso()}`,
      prevSha ? `bodySha256: ${prevSha}` : '',
      '',
      formatGateReport(report),
      '',
      '## issues JSON',
      '```json',
      serializeGateIssues(report),
      '```'
    ]
      .filter(Boolean)
      .join('\n')
    writeProjectFile(BOOK_RUN_LAST_GATE, md)
    files.push(BOOK_RUN_LAST_GATE)
    writeProjectFile(`state/gates/${id}-last.md`, md)
    files.push(`state/gates/${id}-last.md`)
  } catch {
    /* optional */
  }
  return files
}

/** 从磁盘读门禁报告（失败/重置重生时注入提示词） */
export function loadStoredGateReport(chapterId: string): GateReport | null {
  try {
    const id = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    const raw = readProjectFile(`state/gates/${id}.json`)
    const j = JSON.parse(raw) as {
      ok?: boolean
      issues?: GateReport['issues']
      unknownEntities?: string[]
    }
    return {
      ok: Boolean(j.ok),
      issues: Array.isArray(j.issues) ? j.issues : [],
      unknownEntities: Array.isArray(j.unknownEntities) ? j.unknownEntities : []
    }
  } catch {
    return null
  }
}

/** 完整门禁文本：error + warning + 未知实体 + 结构化 JSON（重置/重生全量注入） */
export function formatFullGateForPrompt(report: GateReport): string {
  const errors = report.issues.filter((i) => i.level === 'error')
  const warnings = report.issues.filter((i) => i.level === 'warning')
  const errLines = errors
    .map((i) => `- [${i.code}] ${i.message}${i.hint ? ` → ${i.hint}` : ''}`)
    .join('\n')
  const warnLines = warnings
    .map((i) => `- [${i.code}] ${i.message}${i.hint ? ` → ${i.hint}` : ''}`)
    .join('\n')
  return [
    formatGateReport(report),
    '',
    '## error（必须处理）',
    errLines || '（无 error）',
    '',
    '## warning / 其它 issues（一并对照，含可能误报；勿忽略样本）',
    warnLines || '（无 warning）',
    report.unknownEntities?.length
      ? `\n未知实体候选: ${report.unknownEntities.join('、')}`
      : '',
    '',
    '## 结构化 issues（完整 JSON）',
    serializeGateIssues(report)
  ]
    .filter((x) => x !== '')
    .join('\n')
}

/** 根据门禁 issues 构造 repair goal（全量 issues，含 warning/疑似误报） */
export function buildRepairGoal(
  chapterId: string,
  report: GateReport,
  attempt: number,
  maxRepair: number
): { role: 'writer' | 'editor' | 'character' | 'lore'; goal: string } {
  const errors = report.issues.filter((i) => i.level === 'error')
  const codes = new Set(errors.map((e) => e.code))
  const needEntity =
    codes.has('TOO_MANY_UNKNOWN_ENTITIES') ||
    codes.has('TOO_MANY_EXTRAS') ||
    codes.has('UNKNOWN_CHARACTER_REF')
  const needRelation = codes.has('RELATION_BLOOD_CONFLICT')
  const needLore = codes.has('HARD_RULE_CONFLICT')

  let role: 'writer' | 'editor' | 'character' | 'lore' = 'writer'
  if (attempt >= 2) role = 'editor'
  if (needEntity && attempt === 1) role = 'character'
  if ((needRelation || needLore) && attempt === 1) role = needLore ? 'lore' : 'character'

  const goal = [
    `【门禁修复 ${attempt}/${maxRepair}】章 ${chapterId}`,
    '禁止 force；禁止 write_chapter / 直写 chapters/*。',
    '必须：按下列**全部** issues 修订后再次 commit_chapter（带完整 CHANGES）。',
    '说明：下列含 error、warning 及实体样本；即使某条像误报，也须对照正文/角色卡处理或规避。',
    '通过后系统会自动清空活动门禁注入，错误不会继续占上下文。',
    '',
    formatFullGateForPrompt(report),
    '',
    '## 流程',
    '1. pack_chapter_context（会自动带上当前未通过的门禁错误）/ 读 agent/active_gate_inject.md',
    role === 'character'
      ? '2. upsert_character 登记缺失角色，或指导 writer 删龙套/改称呼'
      : role === 'lore'
        ? '2. 核对 hard_rules，给出可写边界（勿默许推翻铁律）'
        : role === 'editor'
          ? '2. 按全部 issues 改相关点，再 commit_chapter'
          : '2. 改正文与 CHANGES 后 commit_chapter',
    '3. 成功后在 summary 写 clear：committed + 章 id'
  ].join('\n')

  return { role, goal }
}

/**
 * 标准单章 DAG 计划。
 * - repair：单任务修复环
 * - priorGate：重置/重生时把完整门禁注入 writer/editor（不走窄 repair）
 */
export function buildChapterPlan(
  chapterId: string,
  repair?: {
    report: GateReport
    attempt: number
    maxRepair: number
  },
  priorGate?: GateReport | null
): TaskPlan {
  if (repair) {
    const { role, goal } = buildRepairGoal(
      chapterId,
      repair.report,
      repair.attempt,
      repair.maxRepair
    )
    return {
      intent: `repair ${chapterId} attempt ${repair.attempt}`,
      isChapterWork: true,
      notes: 'gate repair — force forbidden; full issues injected',
      tasks: [
        {
          id: `repair-${chapterId}-${repair.attempt}`,
          role,
          goal,
          phase: role === 'editor' ? 'edit' : 'write',
          contextPaths: [
            `state/gates/${chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.json`,
            'agent/active_gate_inject.md',
            BOOK_RUN_LAST_GATE,
            'state/fact_snapshot.yaml',
            `outlines/blueprints/${chapterId}.md`
          ]
        }
      ]
    }
  }

  const cfg = getConfigInternal()
  const minScore = cfg.minScoreToAdvance ?? 60
  const scoreHint =
    cfg.autoScoreOnCommit !== false && minScore > 0
      ? `文笔目标：网文感 ≥ ${minScore}（开篇/章末钩子、冲突、对话、反注水）；commit 后会评分。`
      : ''
  const minW = Math.max(80, Number(cfg.chapterWordsMin) || 1500)
  const maxW = Math.max(0, Number(cfg.chapterWordsMax) || 0)
  const candN = Math.max(1, Math.min(5, Number(cfg.chapterCandidateCount) || 1))
  const wordsHint = `字数合同：${minW}${maxW > 0 ? `–${maxW}` : '+'} 字（中文按字符）。`
  const candHint =
    candN > 1
      ? `多候选：先写 ${candN} 稿到 drafts/candidates（save_chapter_candidate 或 write_file），rank/pick_chapter_candidate 后再 commit_chapter。`
      : ''

  // 重置/清零 repair 后重生：全量门禁进 writer/editor，避免「当空白首写」
  const regenBlock =
    priorGate && !priorGate.ok
      ? [
          '',
          '【重置后重生·先前门禁全量】',
          '本章曾未落地；下列含 error/warning/实体样本（含可能误报），重生时必须对照处理。',
          '禁止 force；commit 时带完整 CHANGES。',
          formatFullGateForPrompt(priorGate)
        ].join('\n')
      : ''

  const gatePaths =
    priorGate && !priorGate.ok
      ? [
          `state/gates/${chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.json`,
          BOOK_RUN_LAST_GATE
        ]
      : []

  return {
    intent: priorGate && !priorGate.ok
      ? `regenerate chapter ${chapterId} with prior gate`
      : `write chapter ${chapterId}`,
    isChapterWork: true,
    notes: priorGate && !priorGate.ok
      ? 'BookRunner regenerate after reset — full gate issues in goals'
      : 'BookRunner chapter cycle — strict gates',
    tasks: [
      {
        id: `outline-${chapterId}`,
        role: 'outline',
        goal: `为 ${chapterId} 写章纲 outlines/chapters/${chapterId}.md 与蓝图 outlines/blueprints/${chapterId}.md（视角/出场/地点/势力/目标/钩子）。服从 story_bible 与 open_threads。${
          regenBlock
            ? '\n若先前门禁点名未知角色/蓝图 cast，纲/蓝图一并修正。'
            : ''
        }`,
        phase: 'outline',
        contextPaths: [
          'state/story_bible.yaml',
          'state/fact_snapshot.yaml',
          'state/global_summary.yaml',
          ...gatePaths
        ]
      },
      {
        id: `lore-${chapterId}`,
        role: 'lore',
        goal: `核对 ${chapterId} 所需设定与 hard_rules；缺则补 settings/，facts 写出硬约束。`,
        dependsOn: [`outline-${chapterId}`],
        parallelGroup: `prep-${chapterId}`,
        phase: 'prep',
        contextPaths: ['settings/hard_rules.md', 'state/story_bible.yaml', ...gatePaths]
      },
      {
        id: `char-${chapterId}`,
        role: 'character',
        goal: [
          `核对 ${chapterId} 出场角色卡与外貌；缺则 upsert_character。`,
          regenBlock
            ? '若门禁含 TOO_MANY_UNKNOWN_ENTITIES / UNKNOWN_CHARACTER_REF，先登记或指导删龙套。'
            : ''
        ]
          .filter(Boolean)
          .join('\n'),
        dependsOn: [`outline-${chapterId}`],
        parallelGroup: `prep-${chapterId}`,
        phase: 'prep',
        contextPaths: gatePaths.length ? gatePaths : undefined
      },
      {
        id: `gene-${chapterId}`,
        role: 'genealogy',
        goal: `按蓝图更新关系族谱切片；冲突必须修正。`,
        dependsOn: [`outline-${chapterId}`],
        parallelGroup: `prep-${chapterId}`,
        phase: 'prep'
      },
      {
        id: `write-${chapterId}`,
        role: 'writer',
        goal: [
          `正式写 ${chapterId}：`,
          '1. pack_chapter_context（含本期可用梗/字数合同/离屏世界）',
          cfg.worldTickBeforeWrite
            ? '1b. 可选 simulate_world_tick（仅用主角可见事件）'
            : '',
          '2. 可选 pick_memes / invoke_skill(meme-fusion)：梗只故事内改写',
          candHint || '3. 正文 + 完整 CHANGES（必含 time_advance + chapter_summary）',
          candN > 1
            ? '4. pick 后 commit_chapter（禁止 force）'
            : '4. commit_chapter（禁止 force）',
          wordsHint,
          '门禁失败按报告改，勿跳过。',
          scoreHint,
          regenBlock
        ]
          .filter(Boolean)
          .join('\n'),
        dependsOn: [
          `lore-${chapterId}`,
          `char-${chapterId}`,
          `gene-${chapterId}`
        ],
        phase: 'write',
        contextPaths: [
          `outlines/blueprints/${chapterId}.md`,
          'state/fact_snapshot.yaml',
          ...gatePaths
        ]
      },
      {
        id: `edit-${chapterId}`,
        role: 'editor',
        goal: [
          `审校 ${chapterId}：门禁 warning、节奏、钩子、注水、AI 味；`,
          '必要时 invoke_skill(story-deslop) 最小去AI改写，再 commit_chapter（禁止 force）。',
          '可 score_chapter；低于阈值时按 notes 修开篇/章末/冲突。',
          regenBlock
        ]
          .filter(Boolean)
          .join(''),
        dependsOn: [`write-${chapterId}`],
        phase: 'edit',
        contextPaths: gatePaths.length ? gatePaths : undefined
      }
    ]
  }
}

/**
 * 判断某章是否已合法落地：chapters + changes + gate ok + bodySha 一致
 * 仅有正文文件不算落地（防假推进）
 */
export function isChapterLanded(chapterId: string): boolean {
  try {
    const id = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    const body = readProjectFile(`chapters/${id}.md`)
    if (!body || body.trim().length < 80) return false
    try {
      readProjectFile(`state/changes/${id}.json`)
    } catch {
      return false
    }
    // commit 证据：gate.ok + bodySha256 与当前盘上正文一致（无 sha 的旧 gate 不算落地）
    try {
      const raw = readProjectFile(`state/gates/${id}.json`)
      const g = JSON.parse(raw) as { ok?: boolean; bodySha256?: string }
      if (!g.ok) return false
      if (!g.bodySha256) return false
      return g.bodySha256 === contentBodySha(body)
    } catch {
      return false
    }
  } catch {
    return false
  }
}

export function startBookRun(input: {
  targetChapters?: number
  startId?: string
  maxRepairPerChapter?: number
  notes?: string
  runId?: string
}): { state: BookRunState; filesChanged: string[] } {
  ensureLongformStateFiles()
  const cfg = getConfigInternal()
  const bible = loadStoryBible()
  const startId = input.startId?.trim() || getNextChapterId()
  let target =
    input.targetChapters != null && input.targetChapters > 0
      ? Math.floor(input.targetChapters)
      : bible.targetChapters && bible.targetChapters > 0
        ? bible.targetChapters
        : 0

  // 同步一段 batch 便于 commit 钩子（最多 50 章窗口）
  const window = target > 0
    ? Math.min(50, Math.max(1, target - chapterNum(startId) + 1))
    : 50
  const batch = planBatchRun({
    count: window,
    startId,
    notes: 'BookRunner window'
  })
  markBatchChapterRunning(startId)

  const state: BookRunState = {
    version: 1,
    status: 'running',
    createdAt: nowIso(),
    updatedAt: nowIso(),
    targetChapters: target,
    startId,
    currentChapterId: startId,
    written: 0,
    repairAttempt: 0,
    maxRepairPerChapter:
      input.maxRepairPerChapter ?? cfg.maxRepairPerChapter ?? 3,
    strictGates: true,
    forbidForce: true,
    scoreRepairDone: false,
    runId: input.runId,
    notes: input.notes,
    lastMessage: `开始全书写书：${startId}` + (target ? ` → 目标 ${target} 章` : '')
  }
  const files = [saveBookRun(state), ...batch.filesChanged, 'agent/batch_state.yaml']
  return { state, filesChanged: [...new Set(files)] }
}

export function pauseBookRun(reason?: string): BookRunState {
  const s = loadBookRun()
  if (s.status === 'completed' || s.status === 'idle') return s
  s.status = 'paused'
  s.lastMessage = reason?.trim() || '用户暂停全书写书'
  s.lastError = reason?.trim() || s.lastError
  saveBookRun(s)
  return s
}

export function resumeBookRun(opts?: { resetRepair?: boolean }): BookRunState {
  const s = loadBookRun()
  if (s.status === 'completed') return s
  if (!s.currentChapterId) {
    s.currentChapterId = s.startId || getNextChapterId()
  }
  // 默认保留 repair / scoreRepair 计数，防止 resume 无限重试绕过
  if (opts?.resetRepair) {
    s.repairAttempt = 0
    s.scoreRepairDone = false
    // 清零后仍保留磁盘门禁摘要，供重生 goal 注入（勿当空白首写）
    if (!s.lastGateSummary?.trim() && s.currentChapterId) {
      const stored = loadStoredGateReport(s.currentChapterId)
      if (stored && !stored.ok) {
        s.lastGateSummary = formatFullGateForPrompt(stored)
      }
    }
  }
  s.status = 'running'
  s.lastMessage =
    `恢复写书，当前 ${s.currentChapterId}` +
    (opts?.resetRepair
      ? '（已清零 repair；重生将注入先前门禁全量）'
      : `（保留 repair ${s.repairAttempt}/${s.maxRepairPerChapter}）`)
  s.lastError = undefined
  saveBookRun(s)
  try {
    markBatchChapterRunning(s.currentChapterId)
  } catch {
    /* optional */
  }
  return s
}

function advanceToNextChapter(state: BookRunState): BookRunState {
  const curN = chapterNum(state.currentChapterId)
  const nextId = formatChapterId(curN + 1)
  state.written += 1
  state.repairAttempt = 0
  state.scoreRepairDone = false
  state.lastGateSummary = undefined
  state.lastScoreSummary = undefined
  state.lastError = undefined

  if (state.targetChapters > 0 && curN >= state.targetChapters) {
    state.status = 'completed'
    state.lastMessage = `全书目标达成：已写至 ${state.currentChapterId}（target=${state.targetChapters}）`
    saveBookRun(state)
    return state
  }

  // batch 窗口用尽则续 50 章
  try {
    const bs = loadBatchState()
    const allDone = bs.chapters.length > 0 && bs.chapters.every(
      (c) => c.status === 'done' || c.status === 'skipped'
    )
    if (allDone || !bs.chapters.some((c) => c.id === nextId)) {
      const remain =
        state.targetChapters > 0
          ? Math.min(50, state.targetChapters - curN)
          : 50
      if (remain > 0) {
        planBatchRun({ count: remain, startId: nextId, notes: 'BookRunner continue' })
      }
    }
  } catch {
    /* optional */
  }

  state.currentChapterId = nextId
  state.lastMessage = `已推进，下一章 ${nextId}（本 run 落地 ${state.written}）`
  try {
    markBatchChapterDone(formatChapterId(curN))
    markBatchChapterRunning(nextId)
  } catch {
    /* optional */
  }
  saveBookRun(state)
  return state
}

export type ChapterCycleResult = {
  ok: boolean
  advanced: boolean
  paused: boolean
  chapterId: string
  message: string
  filesChanged: string[]
  state: BookRunState
}

/**
 * 协议已落地后的文笔闸：可 editor_once / pause / warn 推进
 * 不撤销已落盘正文。
 */
async function resolveScoreGate(opts: {
  chapterId: string
  state: BookRunState
  runId: string
  spawnOne: (input: SpawnInput) => Promise<SpawnOutput>
  spawnSwarm: (tasks: SpawnInput[], maxC?: number) => Promise<SpawnOutput[]>
  signal?: AbortSignal
  maxConcurrency?: number
  files: string[]
}): Promise<{
  state: BookRunState
  advanced: boolean
  paused: boolean
  message: string
  filesChanged: string[]
}> {
  let { state } = opts
  const { chapterId, files } = opts
  let score = evaluateLandedChapterScore(chapterId)
  state.lastScoreSummary = score.summary
  files.push(...persistScoreNote(chapterId, score.summary))

  // editor_once：最多强制改一版
  if (score.action === 'need_editor' && !state.scoreRepairDone) {
    state.scoreRepairDone = true
    state.lastMessage = `文笔分 ${score.total} < ${score.min} → editor_once`
    state.lastError = state.lastMessage
    saveBookRun(state)
    files.push(BOOK_RUN_PATH)

    if (opts.signal?.aborted) {
      state = pauseBookRun('已取消')
      return {
        state,
        advanced: false,
        paused: true,
        message: '已取消',
        filesChanged: files
      }
    }

    const plan = buildScoreRepairPlan(chapterId, score)
    try {
      registerPlanCheckpoint(plan, {
        runId: opts.runId,
        chapterPhaseGates: true
      })
      files.push('agent/plan_state.yaml', 'agent/last_plan.json')
    } catch {
      /* optional */
    }

    const planResult = await runPlanToCompletion({
      runId: opts.runId,
      spawnOne: opts.spawnOne,
      spawnSwarm: opts.spawnSwarm,
      maxConcurrency: opts.maxConcurrency,
      signal: opts.signal,
      maxWaves: 8
    })
    files.push(...planResult.filesChanged)

    score = evaluateLandedChapterScore(chapterId)
    state.lastScoreSummary = score.summary
    files.push(...persistScoreNote(chapterId, score.summary))
    state.lastMessage = `editor_once 完成：分 ${score.total}（阈值 ${score.min}）`
    saveBookRun(state)
    files.push(BOOK_RUN_PATH)
  }

  // pause：低分且策略要求停
  if (score.action === 'pause') {
    try {
      markBatchChapterFailed(chapterId, score.message || 'score below min')
      files.push('agent/batch_state.yaml')
    } catch {
      /* optional */
    }
    try {
      enqueueRewrite({
        chapterId,
        reason: score.message || `score ${score.total}<${score.min}`,
        brief: score.summary?.slice(0, 4000),
        kind: 'score'
      })
      files.push('agent/rewrite_queue.yaml')
    } catch {
      /* optional */
    }
    state.status = 'paused'
    state.lastError = score.message
    state.lastMessage = `章 ${chapterId} 文笔分 ${score.total} < ${score.min}，scoreFailPolicy=pause。见 ${BOOK_RUN_LAST_SCORE}`
    state.lastScoreSummary = score.summary
    saveBookRun(state)
    files.push(BOOK_RUN_PATH)
    return {
      state,
      advanced: false,
      paused: true,
      message: state.lastMessage + '\n' + score.summary,
      filesChanged: files
    }
  }

  // rewrite 闭环：协议+文笔允许推进时，清掉该章返工项
  try {
    markRewriteDone(chapterId)
    files.push('agent/rewrite_queue.yaml')
  } catch {
    /* optional */
  }

  // warn / pass / editor 已修完：推进
  const scoreNote =
    score.below
      ? `（文笔 ${score.total}<${score.min} ${score.action}，仍推进）`
      : score.total >= 0
        ? `（文笔 ${score.total}）`
        : ''
  state.lastGateSummary = '✅ 门禁通过并已落地'
  state.lastScoreSummary = score.summary
  state.lastError = undefined
  state = advanceToNextChapter(state)
  files.push(BOOK_RUN_PATH)
  return {
    state,
    advanced: true,
    paused: state.status === 'completed',
    message: `章 ${chapterId} 落地并推进${scoreNote}`,
    filesChanged: files
  }
}

/**
 * 跑一章：DAG 写章 → 检查落地 → 失败 repair → 用尽 pause → 文笔闸
 */
export async function runOneChapterCycle(opts: {
  runId: string
  spawnOne: (input: SpawnInput) => Promise<SpawnOutput>
  spawnSwarm: (tasks: SpawnInput[], maxC?: number) => Promise<SpawnOutput[]>
  signal?: AbortSignal
  maxConcurrency?: number
  /** 外部注入的最近一次 gate 失败报告（commit 拦截时由工具侧写入磁盘，此处再读） */
  lastGateReport?: GateReport | null
}): Promise<ChapterCycleResult> {
  let state = loadBookRun()
  const files: string[] = [BOOK_RUN_PATH]
  if (state.status === 'paused') {
    return {
      ok: false,
      advanced: false,
      paused: true,
      chapterId: state.currentChapterId,
      message: 'book_run 已 pause，请 resume_book_run',
      filesChanged: files,
      state
    }
  }
  if (state.status === 'completed' || state.status === 'idle') {
    return {
      ok: false,
      advanced: false,
      paused: false,
      chapterId: state.currentChapterId,
      message: `book_run 状态为 ${state.status}，请 auto_write_book 启动`,
      filesChanged: files,
      state
    }
  }

  // 预算硬停
  try {
    const budget = checkBudget()
    if (budget.hardStop) {
      state = pauseBookRun(budget.message)
      files.push(BOOK_RUN_PATH)
      return {
        ok: false,
        advanced: false,
        paused: true,
        chapterId: state.currentChapterId,
        message: budget.message,
        filesChanged: files,
        state
      }
    }
  } catch {
    /* optional */
  }

  // 返工队列优先：队首章打断「下一章」推进目标；brief 注入 lastGateSummary 供 repair/重生
  try {
    const head = peekRewriteHead()
    if (head && head.chapterId) {
      if (state.currentChapterId !== head.chapterId) {
        state.currentChapterId = head.chapterId
        // 有 brief/门禁报告时至少进入「需对照」态；reset 后仍可能为 0，见下方 priorGate
        if (state.repairAttempt === 0 && !head.brief) {
          state.repairAttempt = Math.max(state.repairAttempt, 1)
        }
        state.lastMessage = `优先返工 ${head.chapterId}: ${head.reason}`
        saveBookRun(state)
        files.push(BOOK_RUN_PATH)
      } else if (state.repairAttempt === 0 && !head.brief) {
        state.repairAttempt = Math.max(state.repairAttempt, 1)
      }
      if (head.brief) {
        state.lastGateSummary = [
          `【返工 brief ${head.kind ?? '?'}】${head.reason}`,
          head.brief
        ].join('\n')
      }
      markRewriteInProgress(head.id)
      files.push('agent/rewrite_queue.yaml')
    }
  } catch {
    /* optional */
  }

  const chapterId = state.currentChapterId || getNextChapterId()
  state.currentChapterId = chapterId
  state.runId = opts.runId
  state.status = 'running'
  saveBookRun(state)

  // 磁盘门禁：reset/重生与 repair 共用（含 warning + 疑似误报样本）
  let diskGate = loadStoredGateReport(chapterId)
  if (diskGate && !diskGate.ok) {
    const full = formatFullGateForPrompt(diskGate)
    if (!state.lastGateSummary || state.lastGateSummary.length < full.length / 2) {
      state.lastGateSummary = full
      saveBookRun(state)
    }
  }

  // 若已落地：走文笔闸再推进（避免跳过 score 策略）
  if (isChapterLanded(chapterId) && state.repairAttempt === 0) {
    const scored = await resolveScoreGate({
      chapterId,
      state,
      runId: opts.runId,
      spawnOne: opts.spawnOne,
      spawnSwarm: opts.spawnSwarm,
      signal: opts.signal,
      maxConcurrency: opts.maxConcurrency,
      files
    })
    return {
      ok: scored.advanced || scored.state.status === 'completed',
      advanced: scored.advanced,
      paused: scored.paused,
      chapterId,
      message: scored.message,
      filesChanged: [...new Set(scored.filesChanged)],
      state: scored.state
    }
  }

  const maxRepair = state.maxRepairPerChapter
  let lastReport: GateReport | null =
    opts.lastGateReport ??
    (diskGate && !diskGate.ok ? diskGate : null)

  // 尝试：首写 / 重置重生 / repair
  while (state.repairAttempt <= maxRepair) {
    if (opts.signal?.aborted) {
      state = pauseBookRun('已取消')
      return {
        ok: false,
        advanced: false,
        paused: true,
        chapterId,
        message: '已取消',
        filesChanged: files,
        state
      }
    }

    // repairAttempt>0 且有失败报告 → 窄 repair 任务
    // repairAttempt===0 但盘上有失败门禁（reset_repair）→ 全 DAG + priorGate 全量注入
    const isRepair =
      state.repairAttempt > 0 && lastReport != null && !lastReport.ok
    const priorGate =
      !isRepair && lastReport != null && !lastReport.ok ? lastReport : null

    const plan = buildChapterPlan(
      chapterId,
      isRepair && lastReport
        ? {
            report: lastReport,
            attempt: state.repairAttempt,
            maxRepair
          }
        : undefined,
      priorGate
    )

    try {
      registerPlanCheckpoint(plan, {
        runId: opts.runId,
        chapterPhaseGates: true
      })
      files.push('agent/plan_state.yaml', 'agent/last_plan.json')
    } catch (e) {
      state.lastError = e instanceof Error ? e.message : String(e)
      saveBookRun(state)
    }

    const planResult = await runPlanToCompletion({
      runId: opts.runId,
      spawnOne: opts.spawnOne,
      spawnSwarm: opts.spawnSwarm,
      maxConcurrency: opts.maxConcurrency,
      signal: opts.signal,
      maxWaves: 16
    })
    files.push(...planResult.filesChanged)

    const landed = isChapterLanded(chapterId)
    if (landed) {
      // 协议 ok → 文笔闸 → 推进
      const scored = await resolveScoreGate({
        chapterId,
        state,
        runId: opts.runId,
        spawnOne: opts.spawnOne,
        spawnSwarm: opts.spawnSwarm,
        signal: opts.signal,
        maxConcurrency: opts.maxConcurrency,
        files
      })
      return {
        ok: scored.advanced || scored.state.status === 'completed',
        advanced: scored.advanced,
        paused: scored.paused,
        chapterId,
        message:
          scored.message +
          (planResult.message ? `\n${planResult.message.slice(0, 400)}` : ''),
        filesChanged: [...new Set(scored.filesChanged)],
        state: scored.state
      }
    }

    // 未落地：进入 repair
    state.repairAttempt += 1
    // 读磁盘门禁报告（全量）
    diskGate = loadStoredGateReport(chapterId)
    if (diskGate) {
      lastReport = diskGate
      state.lastGateSummary = formatFullGateForPrompt(lastReport)
      files.push(...persistGateReport(chapterId, lastReport))
    } else {
      lastReport = {
        ok: false,
        issues: [
          {
            gate: 1,
            level: 'error',
            code: 'NOT_LANDED',
            message: '计划执行后章节未落地（可能未 commit 或门禁拦截）',
            hint: 'writer 必须 commit_chapter；按门禁报告改 CHANGES/正文，禁止 force'
          }
        ],
        unknownEntities: []
      }
      state.lastGateSummary = formatFullGateForPrompt(lastReport)
      files.push(...persistGateReport(chapterId, lastReport))
    }

    state.lastError = `门禁/未落地 repair ${state.repairAttempt}/${maxRepair}`
    state.lastMessage = state.lastError
    saveBookRun(state)
    files.push(BOOK_RUN_PATH)

    if (state.repairAttempt > maxRepair) {
      break
    }
  }

  // 用尽 repair → pause，禁止推进；保留 rewrite 队列
  try {
    markBatchChapterFailed(chapterId, state.lastError || 'gate repair exhausted')
    files.push('agent/batch_state.yaml')
  } catch {
    /* optional */
  }
  try {
    // brief 尽量全量门禁（上限放宽，避免只剩截断摘要）
    const fullBrief =
      (lastReport ? formatFullGateForPrompt(lastReport) : state.lastGateSummary) ||
      ''
    enqueueRewrite({
      chapterId,
      reason: state.lastError || 'repair exhausted',
      brief: fullBrief.slice(0, 8000),
      kind: 'gate'
    })
    // 避免永久 in_progress：退回 pending，便于下次队首再消化
    markRewriteFailed(chapterId, {
      reason: state.lastError || 'repair exhausted'
    })
    files.push('agent/rewrite_queue.yaml')
  } catch {
    /* optional */
  }
  state.status = 'paused'
  state.lastMessage = `章 ${chapterId} 修复次数用尽（${maxRepair}），已 pause。见 ${BOOK_RUN_LAST_GATE}；rewrite 队列已保留`
  saveBookRun(state)
  files.push(BOOK_RUN_PATH)

  return {
    ok: false,
    advanced: false,
    paused: true,
    chapterId,
    message: state.lastMessage + '\n' + (state.lastGateSummary || ''),
    filesChanged: [...new Set(files)],
    state
  }
}

/**
 * 连续写多章（单次 tool 调用内）。每章重置 repair；门禁/文笔 pause 即停。
 */
export async function runBookLoop(opts: {
  runId: string
  spawnOne: (input: SpawnInput) => Promise<SpawnOutput>
  spawnSwarm: (tasks: SpawnInput[], maxC?: number) => Promise<SpawnOutput[]>
  signal?: AbortSignal
  maxConcurrency?: number
  /** 本轮最多新写几章（默认 1；全自动可调大） */
  maxChaptersThisCall?: number
  /** 每章开始时回调（用于重置子代理预算） */
  onChapterStart?: () => void
}): Promise<{
  state: BookRunState
  message: string
  filesChanged: string[]
}> {
  const maxCh = Math.max(1, Math.min(50, opts.maxChaptersThisCall ?? 1))
  const files: string[] = []
  const messages: string[] = []
  // 墙钟上限：防 LLM 死循环 / 子代理 hang 住导致 runBookLoop 永不返回。
  // 超限则 pause 并落盘原因，用户可 resume 续写，杜绝静默空耗时。
  const wallStart = Date.now()
  let state = loadBookRun()

  for (let i = 0; i < maxCh; i++) {
    if (opts.signal?.aborted) break
    state = loadBookRun()
    if (state.status !== 'running') break

    // wall-clock 断路器：每章开始前判一次（章内 LLM 已有 signal 透传到 fetch）
    if (Date.now() - wallStart > BOOK_LOOP_WALL_MS) {
      state = pauseBookRun(
        `本轮墙钟超时 ${BOOK_LOOP_WALL_MS / 1000}s，自动暂停以防死循环`
      )
      files.push(BOOK_RUN_PATH)
      messages.push(`[wall-clock] 超 ${BOOK_LOOP_WALL_MS / 1000}s 强制 pause`)
      break
    }

    // 每章重置子代理计数（近无限辅助按章预算，不跨章累计）
    try {
      opts.onChapterStart?.()
    } catch {
      /* optional */
    }
    const r = await runOneChapterCycle({
      runId: opts.runId,
      spawnOne: opts.spawnOne,
      spawnSwarm: opts.spawnSwarm,
      signal: opts.signal,
      maxConcurrency: opts.maxConcurrency
    })
    files.push(...r.filesChanged)
    messages.push(r.message)
    if (r.paused || !r.ok) break
    if (r.state.status === 'completed') break
  }

  state = loadBookRun()
  return {
    state,
    message: messages.join('\n---\n') + '\n\n' + formatBookRun(state),
    filesChanged: [...new Set(files)]
  }
}