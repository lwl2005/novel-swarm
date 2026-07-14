/**
 * 上下文预算：会话历史窗口 + 本轮工具结果折叠。
 *
 * 设计（对齐天命「不靠聊天窗口、靠磁盘状态」）：
 * - 跨轮：只保留最近若干轮 user/assistant 文本，过长气泡截断
 * - 本轮：工具完整结果只保留最近 K 次，更早的折叠为摘要桩
 * - 子代理：调用方传入 history:[]，本模块不参与
 */

import type { ChatMessage, LlmChatMessage } from '@shared/types'

/** 会话历史最多保留的 user↔assistant 轮数（成对近似） */
export const DEFAULT_HISTORY_MAX_TURNS = 12
/** 单条历史气泡最大字符 */
export const DEFAULT_HISTORY_MSG_MAX_CHARS = 4_000
/** 会话历史总字符软上限 */
export const DEFAULT_HISTORY_TOTAL_MAX_CHARS = 24_000

/** 本轮完整保留的最近 tool 结果条数（其余折叠） */
export const DEFAULT_TOOL_KEEP_RECENT = 6
/** 单条 tool 结果完整保留上限；超过也截断 */
export const DEFAULT_TOOL_RESULT_MAX_CHARS = 12_000
/** 折叠桩摘要上限 */
export const COLLAPSED_TOOL_SUMMARY_CHARS = 400

/** 大体积工具：即使在「最近 K 条」里也优先截断/折叠 */
const HEAVY_TOOL_NAMES = new Set([
  'pack_chapter_context',
  'pack_memory_only',
  'retrieve_story_memory',
  'summarize_recent_chapters',
  'get_fact_snapshot',
  'get_relation_graph',
  'read_file',
  'list_project',
  'invoke_skill',
  'match_skills',
  'research_search',
  'trend_fetch',
  'export_genealogy_md'
])

export type HistoryBudget = {
  maxTurns?: number
  msgMaxChars?: number
  totalMaxChars?: number
}

export type ToolBudget = {
  keepRecent?: number
  resultMaxChars?: number
}

function clip(s: string, max: number, label = '截断'): string {
  if (s.length <= max) return s
  return s.slice(0, max) + `\n…（已${label}，原文 ${s.length} 字）`
}

/**
 * 会话消息 → LLM 历史（跨轮）。
 * - 不包含 tool 消息（会话落盘本身也不存 tool 全文）
 * - 只保留最近 maxTurns 轮，并做单条/总量截断
 * - assistant 若仅有 toolCalls 无正文，写入短桩，避免空轮丢失
 */
export function toCompactLlmHistory(
  messages: ChatMessage[],
  budget: HistoryBudget = {}
): LlmChatMessage[] {
  const maxTurns = Math.max(2, budget.maxTurns ?? DEFAULT_HISTORY_MAX_TURNS)
  const msgMax = budget.msgMaxChars ?? DEFAULT_HISTORY_MSG_MAX_CHARS
  const totalMax = budget.totalMaxChars ?? DEFAULT_HISTORY_TOTAL_MAX_CHARS

  const raw: LlmChatMessage[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      raw.push({ role: 'user', content: m.content })
    } else if (m.role === 'assistant') {
      let text = (m.content || '').trim()
      if (!text) {
        const nTools = m.toolCalls?.length ?? 0
        const nAgents = m.subAgents?.length ?? 0
        if (nTools || nAgents) {
          const toolNames = (m.toolCalls ?? [])
            .map((t) => t.name)
            .filter(Boolean)
            .slice(0, 8)
          const agentBits = (m.subAgents ?? [])
            .map((a) => `${a.role}:${a.status}`)
            .slice(0, 6)
          text = [
            '（本轮以工具/子代理完成，正文摘要已折叠）',
            toolNames.length ? `工具: ${toolNames.join(', ')}` : '',
            agentBits.length ? `协作: ${agentBits.join(', ')}` : '',
            m.toolCalls
              ?.filter((t) => t.resultSummary)
              .slice(0, 4)
              .map((t) => `- ${t.name}: ${String(t.resultSummary).slice(0, 120)}`)
              .join('\n') || ''
          ]
            .filter(Boolean)
            .join('\n')
        }
      }
      if (text) raw.push({ role: 'assistant', content: text })
    } else if (m.role === 'system') {
      raw.push({ role: 'system', content: m.content })
    }
  }

  // 按「从尾往头」保留约 maxTurns 条 user 消息所覆盖的窗口
  let userCount = 0
  let start = 0
  for (let i = raw.length - 1; i >= 0; i--) {
    if (raw[i].role === 'user') {
      userCount++
      if (userCount >= maxTurns) {
        start = i
        break
      }
    }
  }
  let windowed = raw.slice(start)

  // 单条截断
  windowed = windowed.map((m) => ({
    ...m,
    content: m.content != null ? clip(String(m.content), msgMax) : m.content
  }))

  // 总量：从最旧开始丢，始终保留最后一条 user（若有）
  let total = windowed.reduce((n, m) => n + (m.content?.length ?? 0), 0)
  while (windowed.length > 2 && total > totalMax) {
    const dropped = windowed.shift()
    total -= dropped?.content?.length ?? 0
  }
  if (total > totalMax && windowed.length) {
    const last = windowed[windowed.length - 1]
    if (last.content) {
      const room = Math.max(500, totalMax - (total - last.content.length))
      last.content = clip(String(last.content), room)
    }
  }

  if (start > 0 || raw.length > windowed.length) {
    windowed = [
      {
        role: 'system',
        content:
          '[上下文预算] 更早的聊天轮次已折叠。长篇真相在磁盘：fact_snapshot / story_bible / global_summary / summaries；写章用 pack_chapter_context，勿依赖被折叠的闲聊。'
      },
      ...windowed
    ]
  }

  return windowed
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

function makeCollapsedStub(toolName: string, full: string): string {
  const head = full.replace(/\s+/g, ' ').trim().slice(0, COLLAPSED_TOOL_SUMMARY_CHARS)
  return [
    `[已折叠·${toolName}] 完整结果已从上下文移除以控 token。`,
    '需要细节请再次调用该工具（数据在磁盘，可重复读取）。',
    head ? `摘要: ${head}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * 本轮 messages 就地折叠：
 * 1. 距尾部超过 keepRecent 的 tool 消息 → 摘要桩
 * 2. 最近 keepRecent 内超长或 HEAVY 工具 → 截断
 *
 * 保留 tool_call_id / assistant.tool_calls 结构，避免 API 协议断裂。
 */
export function compactInTurnToolMessages(
  messages: LlmChatMessage[],
  budget: ToolBudget = {}
): void {
  const keepRecent = Math.max(2, budget.keepRecent ?? DEFAULT_TOOL_KEEP_RECENT)
  const resultMax = budget.resultMaxChars ?? DEFAULT_TOOL_RESULT_MAX_CHARS

  const toolIndices: number[] = []
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === 'tool') toolIndices.push(i)
  }
  if (!toolIndices.length) return

  const fullKeep = new Set(toolIndices.slice(-keepRecent))

  for (const idx of toolIndices) {
    const m = messages[idx]
    if (m.role !== 'tool' || m.content == null) continue
    const name = toolNameFromAssistant(messages, m.tool_call_id || '')
    const body = String(m.content)

    // 已是折叠桩则跳过
    if (body.startsWith('[已折叠·')) continue

    if (!fullKeep.has(idx)) {
      messages[idx] = {
        ...m,
        content: makeCollapsedStub(name, body)
      }
      continue
    }

    // 最近窗口：重工具用更严上限
    const cap = HEAVY_TOOL_NAMES.has(name)
      ? Math.min(resultMax, 6_000)
      : resultMax
    if (body.length > cap) {
      messages[idx] = {
        ...m,
        content:
          clip(body, cap, '截断') +
          (HEAVY_TOOL_NAMES.has(name)
            ? '\n（大体积工具：完整包在磁盘/可再 pack；勿要求模型复述全文）'
            : '')
      }
    }
  }
}

/** 写章意图：主编排应少堆会话、多 spawn 隔离 */
export function isWriteChapterIntent(text: string): boolean {
  return /写章|写一章|写下一章|下一章|连写|commit_chapter|正式写|续写|chapter-cycle|ch-\d{3,}|auto_write_book|run_batch|整书|写第一章|第一章/i.test(
    text
  )
}

/**
 * 子代理 goal 前缀：强调隔离（history 为空是设计，不是 bug）
 */
export function chapterIsolationPreamble(role: string, chapterHint?: string): string {
  const ch = chapterHint ? `本章目标 id：${chapterHint}` : '本章 id 以 goal / get_next_chapter_id 为准'
  return [
    '【章节隔离上下文】',
    '- 你没有父会话聊天记录；这是故意的，防止上下文爆炸与串章。',
    '- 真相只在磁盘：pack_chapter_context / fact_snapshot / story_bible / handoff facts。',
    '- 不要假设「聊天里说过什么」；缺信息就用工具读盘。',
    `- 角色=${role}；${ch}`,
    ''
  ].join('\n')
}

/** 从 goal 里抠 ch-xxxx */
export function extractChapterIdFromGoal(goal: string): string | undefined {
  const m = goal.match(/ch-\d{3,}/i)
  return m ? m[0].toLowerCase() : undefined
}