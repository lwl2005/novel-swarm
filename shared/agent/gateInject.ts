/**
 * 门禁错误的「活动注入」生命周期 — 异步 IO 版（shared）。
 * - 未通过：写入 agent/active_gate_inject.md，pack / 写章上下文自动带上
 * - 已通过：清空注入文件
 */
import type { GateReport } from '../continuity/types'
import { formatGateReport, serializeGateIssues } from '../continuity/gates'
import { getProjectIO } from '../services/projectIO'
import type { LlmChatMessage } from '../types'

export const ACTIVE_GATE_INJECT_PATH = 'agent/active_gate_inject.md'
const CLEARED_MARK = '<!-- gate_inject:cleared -->'

export function formatGateInjectBody(chapterId: string, report: GateReport): string {
  const id = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
  const errors = report.issues.filter((i) => i.level === 'error')
  const warnings = report.issues.filter((i) => i.level === 'warning')
  return [
    `# 当前门禁未通过 · ${id}`,
    `时间: ${new Date().toISOString()}`,
    '',
    '【自动注入】改稿时必须对照下列 issues 修订正文/CHANGES 后再次 commit_chapter。禁止 force。',
    '门禁通过并落地后，本文件会被清空，不再进入 pack 上下文。',
    '',
    formatGateReport(report),
    '',
    '## error（必须处理）',
    errors
      .map((i) => `- [${i.code}] ${i.message}${i.hint ? ` → ${i.hint}` : ''}`)
      .join('\n') || '（无 error）',
    '',
    '## warning',
    warnings
      .map((i) => `- [${i.code}] ${i.message}${i.hint ? ` → ${i.hint}` : ''}`)
      .join('\n') || '（无 warning）',
    report.unknownEntities?.length
      ? `\n未知实体候选: ${report.unknownEntities.join('、')}`
      : '',
    '',
    '## issues JSON',
    '```json',
    serializeGateIssues(report),
    '```'
  ]
    .filter((x) => x !== '')
    .join('\n')
}

export async function activateGateInject(
  chapterId: string,
  report: GateReport
): Promise<string[]> {
  const files: string[] = []
  try {
    const io = getProjectIO()
    await io.writeFile(ACTIVE_GATE_INJECT_PATH, formatGateInjectBody(chapterId, report))
    files.push(ACTIVE_GATE_INJECT_PATH)
  } catch {
    /* optional */
  }
  return files
}

export async function clearGateInject(chapterId?: string): Promise<string[]> {
  const files: string[] = []
  const io = getProjectIO()
  try {
    const id = chapterId ? chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') : ''
    await io.writeFile(
      ACTIVE_GATE_INJECT_PATH,
      [
        CLEARED_MARK,
        id ? `# 门禁已通过 · ${id}` : '# 门禁已通过',
        `时间: ${new Date().toISOString()}`,
        '',
        '（无活动错误；本文件不注入写章上下文。）'
      ].join('\n')
    )
    files.push(ACTIVE_GATE_INJECT_PATH)
  } catch {
    /* optional */
  }
  try {
    const id = chapterId ? chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') : ''
    await io.writeFile(
      'agent/book_run_last_gate.md',
      [`# 最近门禁 ${id || ''}`.trim(), '', '✅ 已通过并落地（错误摘要已清除）'].join('\n')
    )
    files.push('agent/book_run_last_gate.md')
  } catch {
    /* optional */
  }
  return files
}

export async function readActiveGateInjectForPack(): Promise<string | null> {
  try {
    const io = getProjectIO()
    const raw = await io.readFile(ACTIVE_GATE_INJECT_PATH)
    if (!raw.trim()) return null
    if (raw.includes(CLEARED_MARK)) return null
    if (/门禁已通过/.test(raw) && !/未通过/.test(raw.slice(0, 80))) return null
    return raw.length > 12_000 ? raw.slice(0, 12_000) + '\n…（截断）' : raw
  } catch {
    return null
  }
}

function toolNameFromAssistant(messages: LlmChatMessage[], toolCallId: string): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'assistant' || !m.tool_calls?.length) continue
    const hit = m.tool_calls.find((t) => t.id === toolCallId)
    if (hit) return hit.function?.name || 'tool'
  }
  return 'tool'
}

function isGateFailContent(text: string): boolean {
  return (
    /门禁拦截|gate blocked|gate fail|拒绝 force|FORCE_FORBIDDEN|未落地/.test(text) &&
    !/已通过并落地|committed\s+ch-/i.test(text.slice(0, 120))
  )
}

function isGatePassContent(text: string): boolean {
  return (
    /committed\s+[\w-]+|已落地|gate ok|门禁通过|✅/.test(text) &&
    !/门禁拦截|gate blocked/.test(text.slice(0, 200))
  )
}

/** 本轮内：后续已有成功 commit 时，折叠更早的门禁失败 tool 结果 */
export function scrubResolvedGateToolMessages(messages: LlmChatMessage[]): void {
  let lastPassIdx = -1
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role !== 'tool') continue
    const name = toolNameFromAssistant(messages, m.tool_call_id || '')
    if (name === 'commit_chapter' && isGatePassContent(m.content || '')) {
      lastPassIdx = i
    }
  }
  if (lastPassIdx < 0) return
  for (let i = 0; i < lastPassIdx; i++) {
    const m = messages[i]
    if (m.role !== 'tool') continue
    const name = toolNameFromAssistant(messages, m.tool_call_id || '')
    if (name !== 'commit_chapter') continue
    if (!isGateFailContent(m.content || '')) continue
    m.content =
      '[门禁失败记录已折叠：后续 commit 已通过。详见 state/gates 与历史备份，勿再据此整章重写。]'
  }
}