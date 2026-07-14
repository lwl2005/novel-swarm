/**
 * 门禁错误的「活动注入」生命周期：
 * - 未通过：写入 agent/active_gate_inject.md，pack / 写章上下文自动带上
 * - 已通过：清空注入文件；本轮 messages 里历史 gate 失败 tool 结果折叠为短桩
 *
 * 避免「改过了还带着旧门禁全文」撑爆上下文。
 */

import { readProjectFile, writeProjectFile } from '../projectService'
import type { GateReport } from '../continuity/types'
import { formatGateReport, serializeGateIssues } from '../continuity/gates'
import type { LlmChatMessage } from '@shared/types'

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

/** 门禁失败：写入活动注入（pack 会自动带上） */
export function activateGateInject(chapterId: string, report: GateReport): string[] {
  const files: string[] = []
  try {
    writeProjectFile(ACTIVE_GATE_INJECT_PATH, formatGateInjectBody(chapterId, report))
    files.push(ACTIVE_GATE_INJECT_PATH)
  } catch {
    /* optional */
  }
  return files
}

/** 门禁通过：清空注入，下一轮 pack 不再带错误 */
export function clearGateInject(chapterId?: string): string[] {
  const files: string[] = []
  try {
    const id = chapterId
      ? chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
      : ''
    writeProjectFile(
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
  // 同步缩短 book_run 最近门禁，避免被当错误全文再读
  try {
    const id = chapterId
      ? chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
      : ''
    writeProjectFile(
      'agent/book_run_last_gate.md',
      [`# 最近门禁 ${id || ''}`.trim(), '', '✅ 已通过并落地（错误摘要已清除）'].join('\n')
    )
    files.push('agent/book_run_last_gate.md')
  } catch {
    /* optional */
  }
  return files
}

/** 供 pack 读取：仅在未通过时返回全文 */
export function readActiveGateInjectForPack(): string | null {
  try {
    const raw = readProjectFile(ACTIVE_GATE_INJECT_PATH)
    if (!raw.trim()) return null
    if (raw.includes(CLEARED_MARK)) return null
    if (/门禁已通过/.test(raw) && !/未通过/.test(raw.slice(0, 80))) return null
    return raw.length > 12_000 ? raw.slice(0, 12_000) + '\n…（截断）' : raw
  } catch {
    return null
  }
}

function toolNameFromAssistant(
  messages: LlmChatMessage[],
  toolCallId: string
): string {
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

/**
 * 本轮内：若后续已有成功的 commit_chapter，则把更早的门禁失败 tool 结果折叠掉。
 * 通过后错误不再占上下文。
 */
export function scrubResolvedGateToolMessages(messages: LlmChatMessage[]): void {
  // 找到最后一次成功 commit 的 tool 下标
  let lastPassIdx = -1
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role !== 'tool' || m.content == null) continue
    const name = toolNameFromAssistant(messages, m.tool_call_id || '')
    if (name !== 'commit_chapter' && name !== 'validate_chapter') continue
    if (isGatePassContent(String(m.content))) lastPassIdx = i
  }
  if (lastPassIdx < 0) return

  for (let i = 0; i < lastPassIdx; i++) {
    const m = messages[i]
    if (m.role !== 'tool' || m.content == null) continue
    const name = toolNameFromAssistant(messages, m.tool_call_id || '')
    if (name !== 'commit_chapter' && name !== 'validate_chapter') continue
    const body = String(m.content)
    if (body.startsWith('[门禁已通过·')) continue
    if (!isGateFailContent(body)) continue
    messages[i] = {
      ...m,
      content:
        '[门禁已通过·历史拦截已移出上下文]\n' +
        '旧错误全文已移除，避免干扰后续步骤。若需细节请读盘（仅当仍失败时才有 active_gate_inject）。'
    }
  }

  // 成功 commit 本身若带超长成功报告也截短
  for (let i = 0; i <= lastPassIdx; i++) {
    const m = messages[i]
    if (m.role !== 'tool' || m.content == null) continue
    const name = toolNameFromAssistant(messages, m.tool_call_id || '')
    if (name !== 'commit_chapter') continue
    const body = String(m.content)
    if (isGatePassContent(body) && body.length > 800) {
      messages[i] = {
        ...m,
        content:
          body.slice(0, 600).replace(/\n\[issues\][\s\S]*$/, '') +
          '\n…（成功摘要已截短；错误块已从上下文策略移除）'
      }
    }
  }
}