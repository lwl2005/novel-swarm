/**
 * BookRunner UI 控制面：状态 DTO + 错误可操作 CTA
 * 不依赖 renderer；仅读盘 + pause/resume 写盘
 */

import {
  loadBookRun,
  pauseBookRun,
  resumeBookRun,
  formatBookRun,
  BOOK_RUN_LAST_GATE,
  BOOK_RUN_LAST_SCORE,
  type BookRunState,
  type BookRunStatus
} from './agent/bookRunner'
import { getActiveRunId } from './agent/runtime'
import { getCurrentProject } from './projectService'

export type BookCtaAction =
  | { id: 'open_gate'; label: string; path: string }
  | { id: 'open_score'; label: string; path: string }
  | { id: 'open_settings'; label: string; focus?: string }
  | { id: 'inject_fix'; label: string; text: string }
  | { id: 'resume'; label: string }
  | { id: 'resume_reset_repair'; label: string }
  | { id: 'pause'; label: string }
  | { id: 'stop'; label: string }

export type BookRunView = {
  status: BookRunStatus
  currentChapterId: string
  targetChapters: number
  written: number
  repairAttempt: number
  maxRepairPerChapter: number
  lastMessage?: string
  lastError?: string
  lastGateSummary?: string
  lastScoreSummary?: string
  runId?: string
  /** 主进程是否有 agent run 占用本项目 */
  agentBusy: boolean
  agentRunId: string | null
  formatted: string
  ctas: BookCtaAction[]
  updatedAt: string
}

function buildCtas(state: BookRunState, agentBusy: boolean): BookCtaAction[] {
  const ctas: BookCtaAction[] = []
  const err = (state.lastError || state.lastMessage || '').trim()
  const paused = state.status === 'paused'
  const running = state.status === 'running'
  const idle = state.status === 'idle' || state.status === 'completed' || state.status === 'failed'

  if (running || (paused && agentBusy)) {
    ctas.push({ id: 'pause', label: '暂停写书' })
    ctas.push({ id: 'stop', label: '停止' })
  }

  if (paused) {
    ctas.push({ id: 'resume', label: '继续写书' })
    if (state.repairAttempt >= state.maxRepairPerChapter) {
      ctas.push({
        id: 'resume_reset_repair',
        label: '清零修复计数并继续'
      })
    }
  }

  // 门禁 / 文笔 / 预算类 pause → 打开报告
  if (
    paused ||
    /门禁|gate|repair|文笔|score|预算|budget|requireScore/i.test(err)
  ) {
    if (/门禁|gate|repair|未落地|NOT_LANDED/i.test(err + (state.lastGateSummary || ''))) {
      ctas.push({
        id: 'open_gate',
        label: '打开门禁报告',
        path: BOOK_RUN_LAST_GATE
      })
    }
    if (/文笔|score|requireScore/i.test(err + (state.lastScoreSummary || ''))) {
      ctas.push({
        id: 'open_score',
        label: '打开文笔评分',
        path: BOOK_RUN_LAST_SCORE
      })
    }
    if (/预算|budget|USD|hardStop/i.test(err)) {
      ctas.push({
        id: 'open_settings',
        label: '调整预算阈值',
        focus: 'budget'
      })
    }
    if (/score|文笔|minScore/i.test(err)) {
      ctas.push({
        id: 'open_settings',
        label: '调整文笔阈值',
        focus: 'score'
      })
    }
  }

  if (paused && err) {
    const gateDump = (state.lastGateSummary || '').slice(0, 8000)
    const scoreDump = (state.lastScoreSummary || '').slice(0, 2000)
    const fixHint = [
      `【修复说明·请按此继续】`,
      `当前章: ${state.currentChapterId || '—'}`,
      `状态: ${state.status} · repair ${state.repairAttempt}/${state.maxRepairPerChapter}`,
      err,
      gateDump ? `\n## 门禁全量（含 error/warning/样本，误报也列出）\n${gateDump}` : '',
      scoreDump ? `\n## 文笔摘要\n${scoreDump}` : '',
      '',
      '要求：按上述**全部** issues 修订正文与 CHANGES 后 commit_chapter；禁止 force。',
      '若刚「清零修复计数」，重生时也必须对照门禁，勿当空白首写。修好后继续 auto_write_book。'
    ]
      .filter(Boolean)
      .join('\n')
    ctas.push({ id: 'inject_fix', label: '把修复说明塞进对话', text: fixHint })
  }

  // 去重 id+label
  const seen = new Set<string>()
  return ctas.filter((c) => {
    const k = `${c.id}:${c.label}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function getBookRunView(): BookRunView {
  const proj = getCurrentProject()
  const state = loadBookRun()
  const agentRunId = proj ? getActiveRunId(proj.rootPath) : null
  const agentBusy = Boolean(agentRunId)
  return {
    status: state.status,
    currentChapterId: state.currentChapterId,
    targetChapters: state.targetChapters,
    written: state.written,
    repairAttempt: state.repairAttempt,
    maxRepairPerChapter: state.maxRepairPerChapter,
    lastMessage: state.lastMessage,
    lastError: state.lastError,
    lastGateSummary: state.lastGateSummary,
    lastScoreSummary: state.lastScoreSummary,
    runId: state.runId,
    agentBusy,
    agentRunId,
    formatted: formatBookRun(state),
    ctas: buildCtas(state, agentBusy),
    updatedAt: state.updatedAt
  }
}

export function pauseBookFromUi(reason?: string): BookRunView {
  pauseBookRun(reason?.trim() || '用户从控制条暂停')
  return getBookRunView()
}

export function resumeBookFromUi(opts?: { resetRepair?: boolean }): BookRunView {
  resumeBookRun({ resetRepair: opts?.resetRepair })
  return getBookRunView()
}

/** 组装启动/继续写书的 agent 指令（薄封装，不绕门禁） */
export function buildAutoWritePrompt(opts: {
  targetChapters?: number
  maxChaptersThisCall?: number
  resume?: boolean
  resetRepair?: boolean
}): string {
  const target = opts.targetChapters != null && opts.targetChapters > 0 ? opts.targetChapters : 0
  const maxThis = Math.min(50, Math.max(1, opts.maxChaptersThisCall ?? 5))
  const lines = [
    '【整书无人值守·控制条】',
    opts.resume
      ? opts.resetRepair
        ? '请先 resume_book_run(reset_repair=true)，再调用 auto_write_book 继续推进。重置后须把 state/gates 先前门禁全量注入写章 goal 再重生，禁止当空白首写。'
        : '请先 resume_book_run（保留 repair 计数），再调用 auto_write_book 继续推进。'
      : '请立即调用 auto_write_book 启动/继续全书写书。',
    target ? `target_chapters=${target}` : 'target_chapters 用 story_bible 或沿用当前 book_run',
    `max_chapters_this_call=${maxThis}`,
    '严格门禁；失败自动 repair；禁止 force；不要先长篇解释，直接调工具。',
    target >= 500
      ? '长篇提示：单次 tool 最多 50 章；pause/预算/门禁后用控制条「继续」多次续写直至 target。'
      : ''
  ]
  return lines.filter(Boolean).join('\n')
}