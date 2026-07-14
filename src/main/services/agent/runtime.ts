import { v4 as uuid } from 'uuid'
import type {
  AgentEvent,
  AgentRole,
  ChatMessage,
  LlmChatMessage,
  SpawnInput,
  SpawnOutput,
  SubAgentRecord,
  SubAgentResult,
  TaskPlan,
  ToolCallRecord
} from '@shared/types'
import { SPECIALIST_ROLES as SPECIALISTS } from '@shared/types'
import { getConfigInternal } from '../configService'
import { buildShardedContext, getProjectContextSummary, readProjectFile } from '../projectService'
import { chatCompletion } from '../llm/client'
import { buildSystemPrompt } from './prompts'
import { appendMessage, getSession, trackSessionSkill, updateLastAssistant } from './session'
import { executeTool, getToolDefinitions } from './tools/registry'
import { autoInvokeSkillsForIntent } from './skills'
import { packHandoffsByTaskIds, packRecentHandoffs, persistSpawnHandoff } from './handoff'
import {
  checkChapterPhaseGate,
  checkDependsReady,
  loadPlanState,
  markPlanTaskDone,
  markPlanTaskFailed,
  markPlanTaskRunning
} from './planRunner'
import {
  chapterIsolationPreamble,
  compactInTurnToolMessages,
  extractChapterIdFromGoal,
  isWriteChapterIntent,
  toCompactLlmHistory
} from './contextBudget'
import { scrubResolvedGateToolMessages } from './gateInject'
import {
  DEFAULT_RUN_TIMEOUT_MS,
  MAX_CONCURRENCY,
  MENTION_FILE_MAX_CHARS,
  MENTION_TOTAL_MAX_CHARS
} from '@shared/core/constants'

type Emit = (event: AgentEvent) => void

const activeRuns = new Map<string, AbortController>()
/** projectKey → runId currently holding the lock */
const projectLocks = new Map<string, string>()

/** chapters 写锁：同一时刻只允许一个写正文的子任务 */
const chapterWriteLocks = new Map<string, string>()

/** 最多 @ 几个文件 */
const MENTION_MAX_FILES = 12

/**
 * 把用户 @ 的项目文件读入本轮 goal（不写进会话气泡长文）。
 * 失败项写入说明，不阻断发送。
 */
function buildMentionContextBlock(paths: string[] | undefined): string {
  if (!paths?.length) return ''
  const seen = new Set<string>()
  const chunks: string[] = []
  let total = 0
  let n = 0

  for (const raw of paths) {
    if (n >= MENTION_MAX_FILES) break
    const rel = String(raw || '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .trim()
    if (!rel || seen.has(rel)) continue
    if (rel.includes('..')) {
      chunks.push(`### ${rel}\n（已拒绝：非法路径）`)
      continue
    }
    seen.add(rel)
    n++
    try {
      let body = readProjectFile(rel)
      if (body.length > MENTION_FILE_MAX_CHARS) {
        body =
          body.slice(0, MENTION_FILE_MAX_CHARS) +
          `\n\n…（已截断，原文 ${body.length} 字，仅注入前 ${MENTION_FILE_MAX_CHARS} 字）`
      }
      if (total + body.length > MENTION_TOTAL_MAX_CHARS) {
        const remain = Math.max(0, MENTION_TOTAL_MAX_CHARS - total)
        if (remain < 200) {
          chunks.push(`### ${rel}\n（已跳过：本轮 @ 注入总量已达上限）`)
          break
        }
        body =
          body.slice(0, remain) +
          `\n\n…（已截断，本轮 @ 注入总量上限 ${MENTION_TOTAL_MAX_CHARS} 字）`
      }
      total += body.length
      chunks.push(`### ${rel}\n${body}`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      chunks.push(`### ${rel}\n（读取失败：${msg}）`)
    }
  }

  if (!chunks.length) return ''
  return [
    '## 用户 @ 注入的项目文件（本轮强制参考，优先于模糊记忆）',
    ...chunks
  ].join('\n\n')
}

const WIDE_GOAL_RE = /整本|全书|全部章节|所有章节|一百章|写完这本书|从第一章写到/
const WRITE_INTENT_RE =
  /写章|写一章|写下一章|下一章|连写|commit_chapter|正式写|续写|开始写|chapter-cycle|ch-\d{3,}/i
/** oh-story 网文包：扫榜/拆文/去AI/审查等也自动 match skill */
const SKILL_INTENT_RE =
  /扫榜|选题|拆文|去\s*AI|去AI|AI味|审查|审稿|导入小说|封面|开书|写长篇|写短篇|日更|网文|盐选|核心玩法|舞台路线|题材公式|排行榜|什么火|黄金三章|开篇|章末钩子|章钩子|爽点|高潮五步|工艺|对白模式|反转工具|情绪三板斧|悬念分级|写前质检|流程冲突|story-deslop|story-long|story-short|story-review|story-import|rank-scan|core-play|craft-hooks|golden-three|payoff-rotate|craft-dialogue|craft-reversal|craft-emotion|craft-suspense|craft-quality/i

type RunBudget = {
  subAgentCount: number
  maxSubAgents: number
  maxConcurrency: number
  projectKey: string
  hasPlan: boolean
  plan: TaskPlan | null
  sessionId?: string
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return s
  }
}

function validateGoal(goal: string, role: AgentRole): string | null {
  if (!goal.trim()) return 'goal 不能为空'
  if (WIDE_GOAL_RE.test(goal) && role !== 'architect') {
    return 'goal 过宽（疑似整书/全部章节）。请拆成单章或单阶段任务，先 plan_tasks。'
  }
  return null
}

function parseStructuredFromText(text: string, filesChanged: string[]): SpawnOutput {
  // 尝试从回复中抠 JSON
  const m = text.match(/\{[\s\S]*"summary"[\s\S]*\}/)
  if (m) {
    try {
      const j = JSON.parse(m[0]) as Partial<SubAgentResult>
      return {
        ok: true,
        summary: String(j.summary ?? text).slice(0, 800),
        artifacts: Array.isArray(j.artifacts) ? j.artifacts.map(String) : filesChanged,
        facts: Array.isArray(j.facts) ? j.facts.map(String) : [],
        risks: Array.isArray(j.risks) ? j.risks.map(String) : [],
        next_hooks: Array.isArray(j.next_hooks) ? j.next_hooks.map(String) : undefined,
        filesChanged
      }
    } catch {
      /* fallthrough */
    }
  }
  return {
    ok: true,
    summary: text.slice(0, 800),
    artifacts: filesChanged,
    facts: [],
    risks: [],
    filesChanged
  }
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return results
}

async function runAgentLoop(opts: {
  runId: string
  role: AgentRole
  goalMessage: string
  history: LlmChatMessage[]
  emit: Emit
  signal: AbortSignal
  parentAgentId?: string
  depth: number
  budget: RunBudget
  /** 子代理用分片上下文，主编排用全量 */
  shardedContext?: string
  maxStepsOverride?: number
  sessionId?: string
}): Promise<{ content: string; filesChanged: string[]; stoppedForUser?: boolean }> {
  const cfg = getConfigInternal()
  const roleSteps =
    opts.role === 'writer'
      ? cfg.writerMaxSteps ?? 32
      : opts.depth > 0
        ? cfg.subAgentMaxSteps ?? 16
        : cfg.maxToolSteps || 40
  const maxSteps = opts.maxStepsOverride ?? roleSteps
  const filesChanged = new Set<string>()
  const projectContext =
    opts.shardedContext ??
    (opts.depth === 0 ? getProjectContextSummary() : buildShardedContext())
  const system = buildSystemPrompt(opts.role, projectContext, {
    sharded: opts.depth > 0 || Boolean(opts.shardedContext)
  })

  // 写章 / oh-story 网文意图：自动 match/invoke 技能规程注入本轮（可配置关闭）
  let goalMessage = opts.goalMessage
  if (
    opts.depth === 0 &&
    cfg.skillAutoInvokeOnWrite !== false &&
    (WRITE_INTENT_RE.test(opts.goalMessage) || SKILL_INTENT_RE.test(opts.goalMessage))
  ) {
    try {
      const auto = autoInvokeSkillsForIntent(opts.goalMessage, { topK: 2, maxCharsEach: 3200 })
      if (auto.skillIds.length && auto.packText) {
        for (const f of auto.filesChanged) filesChanged.add(f)
        if (opts.sessionId) {
          for (const sid of auto.skillIds) trackSessionSkill(opts.sessionId, sid)
        }
        goalMessage =
          opts.goalMessage +
          '\n\n' +
          auto.packText +
          `\n\n[系统] 已自动 invoke: ${auto.skillIds.join(', ')}（可在设置关闭 skillAutoInvokeOnWrite）`
      }
    } catch {
      /* auto skill optional */
    }
  }

  const messages: LlmChatMessage[] = [
    { role: 'system', content: system },
    ...opts.history,
    { role: 'user', content: goalMessage }
  ]

  const tools = getToolDefinitions(opts.role)
  let finalContent = ''
  let stoppedForUser = false

  const spawnOne = async (input: SpawnInput): Promise<SpawnOutput> => {
    const err = validateGoal(input.goal, input.role)
    if (err) {
      return {
        ok: false,
        summary: err,
        artifacts: [],
        facts: [],
        risks: [err],
        filesChanged: []
      }
    }
    if (opts.budget.subAgentCount >= opts.budget.maxSubAgents) {
      return {
        ok: false,
        summary: `已达本轮子代理上限 ${opts.budget.maxSubAgents}`,
        artifacts: [],
        facts: [],
        risks: ['预算耗尽'],
        filesChanged: []
      }
    }
    if (!SPECIALISTS.includes(input.role as (typeof SPECIALISTS)[number])) {
      return {
        ok: false,
        summary: `非法 role: ${input.role}`,
        artifacts: [],
        facts: [],
        risks: [],
        filesChanged: []
      }
    }

    // 从 plan 补全 taskId / dependsOn（若 orchestrator 未显式传入）
    let taskId = input.taskId?.trim() || undefined
    let dependsOn = input.dependsOn?.length ? [...input.dependsOn] : undefined
    const plan = opts.budget.plan
    if (plan?.tasks?.length) {
      const match =
        (taskId ? plan.tasks.find((t) => t.id === taskId) : undefined) ??
        plan.tasks.find(
          (t) =>
            t.role === input.role &&
            (t.goal === input.goal ||
              t.goal.slice(0, 40) === input.goal.slice(0, 40) ||
              input.goal.includes(t.goal.slice(0, 24)))
        )
      if (match) {
        if (!taskId) taskId = match.id
        if (!dependsOn?.length && match.dependsOn?.length) {
          dependsOn = [...match.dependsOn]
        }
        if (!input.contextPaths?.length && match.contextPaths?.length) {
          input = { ...input, contextPaths: match.contextPaths }
        }
      }
    }

    // L4：dependsOn 硬门 + 写章阶段门
    let planState = null as ReturnType<typeof loadPlanState> | null
    try {
      planState = loadPlanState()
    } catch {
      planState = null
    }
    const depBlock = checkDependsReady(dependsOn, opts.runId, planState ?? undefined)
    if (depBlock) {
      return {
        ok: false,
        summary: depBlock,
        artifacts: [],
        facts: [],
        risks: [depBlock],
        filesChanged: [],
        taskId
      }
    }
    const phaseBlock = checkChapterPhaseGate(input.role, planState)
    if (phaseBlock) {
      return {
        ok: false,
        summary: phaseBlock,
        artifacts: [],
        facts: [],
        risks: [phaseBlock],
        filesChanged: [],
        taskId
      }
    }

    // 正文写锁：writer 角色独占（在标记 running 之前，避免锁冲突后节点卡 running）
    const needsChapterLock = input.role === 'writer'
    if (needsChapterLock) {
      const holder = chapterWriteLocks.get(opts.budget.projectKey)
      if (holder) {
        return {
          ok: false,
          summary: '已有 writer 在写章节，禁止并行写正文',
          artifacts: [],
          facts: [],
          risks: ['chapter write lock'],
          filesChanged: [],
          taskId
        }
      }
      chapterWriteLocks.set(opts.budget.projectKey, opts.runId)
    }

    if (taskId && planState?.nodes.some((n) => n.id === taskId)) {
      try {
        markPlanTaskRunning(taskId, opts.runId)
      } catch (e) {
        console.warn(`[runtime] markPlanTaskRunning(${taskId}) 失败：${e instanceof Error ? e.message : e}`)
      }
    }

    opts.budget.subAgentCount += 1
    const agentId = uuid()
    opts.emit({
      type: 'agent_spawn',
      runId: opts.runId,
      agentId,
      role: input.role,
      goal: input.goal,
      phase: input.phase,
      parallelGroup: input.parallelGroup,
      taskId,
      dependsOn
    })

    try {
      // L3 handoff：注入上游 facts（dependsOn 优先，否则本 run 最近若干条）
      let handoffPack = ''
      try {
        handoffPack = dependsOn?.length
          ? packHandoffsByTaskIds(opts.runId, dependsOn)
          : packRecentHandoffs(opts.runId, 4)
      } catch (e) {
        console.warn(`[runtime] handoff pack 失败：${e instanceof Error ? e.message : e}`)
        handoffPack = ''
      }

      const chapterId =
        extractChapterIdFromGoal(input.goal) ||
        (taskId?.match(/ch-\d{3,}/i)?.[0]?.toLowerCase())

      const defaultPaths =
        input.contextPaths?.length
          ? input.contextPaths
          : input.role === 'writer' || input.role === 'editor'
            ? [
                'state/fact_snapshot.yaml',
                'state/story_bible.yaml',
                'state/global_summary.yaml',
                'settings/hard_rules.md',
                'agent/last_plan.json'
              ]
            : ['agent/last_plan.json', 'state/story_bible.yaml', 'state/fact_snapshot.yaml']
      // 若能从 goal 抠出章 id，补上蓝图路径（存在与否由 buildShardedContext 容错）
      const pathsForShard = [...defaultPaths]
      if (chapterId) {
        const bp = `outlines/blueprints/${chapterId}.md`
        if (!pathsForShard.includes(bp)) pathsForShard.push(bp)
      }
      const shard = buildShardedContext(pathsForShard.slice(0, 12))

      const isolationRoles = new Set([
        'writer',
        'editor',
        'outline',
        'lore',
        'character',
        'genealogy',
        'continuity'
      ])
      const isolationHead = isolationRoles.has(input.role)
        ? chapterIsolationPreamble(input.role, chapterId)
        : ''

      const goalMessage = [
        isolationHead,
        input.goal,
        handoffPack ? `\n${handoffPack}` : '',
        taskId ? `\n[taskId=${taskId}]` : '',
        chapterId
          ? `\n[提示] 写/改正文前请 pack_chapter_context("${chapterId}")；勿依赖父会话闲聊。`
          : '',
        '\n\n完成后请用简洁中文总结；若可能，附上 JSON：{"summary","artifacts","facts","risks","next_hooks"}',
        '\n（facts 为下游必须服从的短事实；artifacts 为落盘路径）'
      ]
        .filter(Boolean)
        .join('')

      // 子代理强制 history:[] — 每章/每角色隔离，上下文只来自 shardedContext + goal + handoff
      const sub = await runAgentLoop({
        runId: opts.runId,
        role: input.role,
        goalMessage,
        history: [],
        emit: opts.emit,
        signal: opts.signal,
        parentAgentId: agentId,
        depth: opts.depth + 1,
        budget: opts.budget,
        shardedContext: shard,
        maxStepsOverride:
          input.role === 'writer'
            ? cfg.writerMaxSteps ?? 32
            : cfg.subAgentMaxSteps ?? 16,
        sessionId: opts.sessionId ?? opts.budget.sessionId
      })
      for (const f of sub.filesChanged) filesChanged.add(f)
      const structured = parseStructuredFromText(sub.content, sub.filesChanged)

      // 落盘 handoff 黑板
      let handoffPath: string | undefined
      try {
        const saved = persistSpawnHandoff({
          runId: opts.runId,
          taskId,
          agentId,
          role: input.role,
          goal: input.goal,
          result: { ...structured, ok: true, filesChanged: sub.filesChanged }
        })
        handoffPath = saved.path
        taskId = saved.record.taskId
        filesChanged.add(handoffPath)
      } catch {
        /* handoff optional if no project */
      }

      if (taskId) {
        try {
          markPlanTaskDone(taskId, { handoffPath, runId: opts.runId })
        } catch {
          /* optional */
        }
      }

      opts.emit({
        type: 'agent_done',
        runId: opts.runId,
        agentId,
        role: input.role,
        summary: structured.summary.slice(0, 500),
        phase: input.phase,
        parallelGroup: input.parallelGroup,
        taskId,
        handoffPath,
        facts: structured.facts,
        artifacts: structured.artifacts,
        risks: structured.risks,
        next_hooks: structured.next_hooks,
        ok: true
      })
      return {
        ...structured,
        ok: true,
        filesChanged: sub.filesChanged,
        handoffPath,
        taskId
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      let handoffPath: string | undefined
      try {
        const saved = persistSpawnHandoff({
          runId: opts.runId,
          taskId,
          agentId,
          role: input.role,
          goal: input.goal,
          result: {
            ok: false,
            summary: `子代理 ${input.role} 失败: ${msg}`,
            artifacts: [],
            facts: [],
            risks: [msg],
            filesChanged: []
          }
        })
        handoffPath = saved.path
        taskId = saved.record.taskId
        filesChanged.add(handoffPath)
      } catch {
        /* optional */
      }
      if (taskId) {
        try {
          markPlanTaskFailed(taskId, msg, opts.runId)
        } catch {
          /* optional */
        }
      }
      opts.emit({
        type: 'agent_done',
        runId: opts.runId,
        agentId,
        role: input.role,
        summary: `失败: ${msg}`,
        phase: input.phase,
        parallelGroup: input.parallelGroup,
        taskId,
        handoffPath,
        facts: [],
        artifacts: [],
        risks: [msg],
        ok: false
      })
      return {
        ok: false,
        summary: `子代理 ${input.role} 失败: ${msg}`,
        artifacts: [],
        facts: [],
        risks: [msg],
        filesChanged: [],
        handoffPath,
        taskId
      }
    } finally {
      if (needsChapterLock) {
        if (chapterWriteLocks.get(opts.budget.projectKey) === opts.runId) {
          chapterWriteLocks.delete(opts.budget.projectKey)
        }
      }
    }
  }

  const spawnSwarm = async (
    tasks: SpawnInput[],
    maxConcurrency?: number
  ): Promise<SpawnOutput[]> => {
    const conc = Math.max(
      1,
      Math.min(
        maxConcurrency ?? opts.budget.maxConcurrency,
        opts.budget.maxConcurrency,
        8
      )
    )
    // writer 不可与其他 writer 并行；若多个 writer 强制串行
    const writers = tasks.filter((t) => t.role === 'writer')
    if (writers.length > 1) {
      const rest = tasks.filter((t) => t.role !== 'writer')
      const writerResults: SpawnOutput[] = []
      for (const w of writers) {
        writerResults.push(await spawnOne(w))
      }
      const restResults = await mapPool(rest, conc, (t) => spawnOne(t))
      return [...writerResults, ...restResults]
    }
    return mapPool(tasks, conc, (t) => spawnOne(t))
  }

  for (let step = 0; step < maxSteps; step++) {
    if (opts.signal.aborted) throw new Error('已取消')

    // 本轮旧工具结果折叠：完整结果只保留最近 K 条，避免 pack/读盘反复撑爆窗口
    compactInTurnToolMessages(messages, {
      keepRecent: cfg.inTurnToolKeepRecent ?? 6,
      resultMaxChars: cfg.inTurnToolResultMaxChars ?? 12_000
    })
    // 门禁已通过：历史失败 tool 全文移出本轮上下文
    scrubResolvedGateToolMessages(messages)

    const isRoot = opts.depth === 0
    const result = await chatCompletion({
      role: opts.role,
      messages,
      tools,
      stream: isRoot,
      handlers: {
        signal: opts.signal,
        onTextDelta: isRoot
          ? (text) => opts.emit({ type: 'text_delta', runId: opts.runId, text })
          : undefined
      }
    })

    if (result.toolCalls.length === 0) {
      finalContent = result.content
      break
    }

    const normalizedCalls = result.toolCalls.map((tc) => ({
      id: tc.id || uuid(),
      name: tc.name,
      arguments: tc.arguments
    }))

    messages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: normalizedCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments }
      }))
    })

    let shouldStopAfterTools = false

    // 同一步多个 spawn_agent 可并行
    const spawnIndices: number[] = []
    const otherCalls = normalizedCalls.map((tc, i) => ({ tc, i }))
    for (const { tc, i } of otherCalls) {
      if (tc.name === 'spawn_agent' || tc.name === 'spawn_swarm') spawnIndices.push(i)
    }

    const runTool = async (tc: (typeof normalizedCalls)[0]): Promise<{
      tc: (typeof normalizedCalls)[0]
      toolResult: Awaited<ReturnType<typeof executeTool>>
    }> => {
      opts.emit({
        type: 'tool_start',
        runId: opts.runId,
        id: tc.id,
        name: tc.name,
        args: safeParse(tc.arguments),
        parentAgentId: opts.parentAgentId
      })

      const toolResult = await executeTool(tc.name, tc.arguments, {
        role: opts.role,
        sessionId: opts.sessionId ?? opts.budget.sessionId,
        runId: opts.runId,
        signal: opts.signal,
        budget: opts.budget,
        // 全自动/严格：禁 force；BookRunner 内每章可重置预算
        autoMode:
          cfg.forbidForceCommit !== false ||
          cfg.strictChapterCommit !== false ||
          /auto_write_book|book_run|无人值守|整书写/.test(opts.goalMessage),
        resetSubAgentBudget: () => {
          opts.budget.subAgentCount = 0
        },
        onFileChanged: (path) => {
          filesChanged.add(path)
          opts.emit({ type: 'file_changed', runId: opts.runId, path })
        },
        onAskUser: (question) => {
          opts.emit({ type: 'ask_user', runId: opts.runId, question })
          if (!finalContent.includes(question)) {
            finalContent = (finalContent ? finalContent + '\n\n' : '') + question
          }
          shouldStopAfterTools = true
          stoppedForUser = true
        },
        onPlan: (plan) => {
          opts.budget.hasPlan = true
          opts.budget.plan = plan
        },
        spawnAgent:
          opts.role === 'orchestrator' && opts.depth < 2
            ? async (input) => {
                const out = await spawnOne(input)
                return out
              }
            : undefined,
        spawnSwarm:
          opts.role === 'orchestrator' && opts.depth < 2
            ? async (tasks, maxC) => spawnSwarm(tasks, maxC)
            : undefined
      })

      // 写章任务未 plan 时给模型轻量提示（不拦截）
      let contentOut = toolResult.content
      if (
        (tc.name === 'spawn_agent' || tc.name === 'spawn_swarm') &&
        !opts.budget.hasPlan &&
        opts.role === 'orchestrator'
      ) {
        const goalHint = tc.arguments + (toolResult.summary ?? '')
        if (/写章|commit_chapter|第.+章|ch-\d+/i.test(goalHint)) {
          contentOut =
            toolResult.content +
            '\n\n[系统提示] 写章类任务建议先 plan_tasks 再 spawn，便于依赖与并行组管理。'
        }
      }

      opts.emit({
        type: 'tool_result',
        runId: opts.runId,
        id: tc.id,
        name: tc.name,
        ok: toolResult.ok,
        summary: toolResult.summary,
        parentAgentId: opts.parentAgentId
      })

      for (const f of toolResult.filesChanged ?? []) {
        filesChanged.add(f)
        opts.emit({ type: 'file_changed', runId: opts.runId, path: f })
      }

      return { tc, toolResult: { ...toolResult, content: contentOut } }
    }

    // 并行执行 spawn_*，其它工具仍按序（避免写冲突）
    const resultsByIndex: Array<{
      tc: (typeof normalizedCalls)[0]
      toolResult: Awaited<ReturnType<typeof executeTool>>
    } | null> = new Array(normalizedCalls.length).fill(null)

    const spawnCalls = normalizedCalls.filter(
      (tc) => tc.name === 'spawn_agent' || tc.name === 'spawn_swarm'
    )
    const nonSpawnCalls = normalizedCalls.filter(
      (tc) => tc.name !== 'spawn_agent' && tc.name !== 'spawn_swarm'
    )

    if (spawnCalls.length > 1) {
      const spawnResults = await mapPool(
        spawnCalls,
        opts.budget.maxConcurrency,
        async (tc) => runTool(tc)
      )
      let si = 0
      for (let i = 0; i < normalizedCalls.length; i++) {
        if (
          normalizedCalls[i].name === 'spawn_agent' ||
          normalizedCalls[i].name === 'spawn_swarm'
        ) {
          resultsByIndex[i] = spawnResults[si++]
        }
      }
    } else if (spawnCalls.length === 1) {
      const only = spawnCalls[0]
      const idx = normalizedCalls.indexOf(only)
      resultsByIndex[idx] = await runTool(only)
    }

    for (const tc of nonSpawnCalls) {
      if (opts.signal.aborted) throw new Error('已取消')
      const idx = normalizedCalls.indexOf(tc)
      resultsByIndex[idx] = await runTool(tc)
    }

    // 按原始顺序回灌 tool messages
    for (let i = 0; i < normalizedCalls.length; i++) {
      const item = resultsByIndex[i]
      if (!item) continue
      const { tc, toolResult } = item
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: toolResult.content
      })
      if (toolResult.halt) {
        shouldStopAfterTools = true
        stoppedForUser = true
        if (toolResult.userQuestion) {
          const q = toolResult.userQuestion
          if (!finalContent.includes(q)) {
            finalContent = (finalContent ? finalContent + '\n\n' : '') + q
          }
        }
      }
    }

    if (shouldStopAfterTools) {
      if (isRoot && finalContent) {
        opts.emit({ type: 'text_delta', runId: opts.runId, text: finalContent })
      }
      break
    }
  }

  if (!finalContent && !stoppedForUser) {
    finalContent = '（达到工具步数上限，已停止。可继续发消息让我接着做。）'
    if (opts.depth === 0) {
      opts.emit({ type: 'text_delta', runId: opts.runId, text: finalContent })
    }
  }

  return { content: finalContent, filesChanged: [...filesChanged], stoppedForUser }
}

export function cancelRun(runId: string): void {
  const c = activeRuns.get(runId)
  if (c) c.abort()
}

/** cancel whatever holds a project lock */
export function cancelProjectRuns(projectKey: string): void {
  const runId = projectLocks.get(projectKey)
  if (runId) cancelRun(runId)
}

export function getActiveRunId(projectKey: string): string | null {
  return projectLocks.get(projectKey) ?? null
}

export async function startChatTurn(opts: {
  sessionId: string
  userText: string
  projectKey: string
  /** @ 选中的项目相对路径；正文只注入本轮 goal，会话历史只保留路径标签 */
  mentions?: string[]
  emit: Emit
}): Promise<{ runId: string }> {
  const runId = uuid()
  const ac = new AbortController()
  activeRuns.set(runId, ac)

  if (projectLocks.has(opts.projectKey)) {
    opts.emit({ type: 'error', runId, message: '当前项目已有任务在运行，请等待或取消' })
    opts.emit({ type: 'done', runId, sessionId: opts.sessionId })
    activeRuns.delete(runId)
    return { runId }
  }
  projectLocks.set(opts.projectKey, runId)

  const cfg = getConfigInternal()
  const provider = cfg.providers.find((p) => p.id === cfg.activeProviderId) ?? cfg.providers[0]
  const runTimeoutMs =
    cfg.runTimeoutMs && cfg.runTimeoutMs > 0
      ? cfg.runTimeoutMs
      : Math.min(
          DEFAULT_RUN_TIMEOUT_MS,
          Math.max(provider?.timeoutMs ?? 120_000, (cfg.maxToolSteps || 40) * 30_000)
        )
  const deadlineTimer = setTimeout(() => {
    if (!ac.signal.aborted) {
      ac.abort()
      opts.emit({ type: 'error', runId, message: `任务超时（${Math.round(runTimeoutMs / 1000)}s）` })
    }
  }, runTimeoutMs)

  const mentionPaths = (opts.mentions ?? [])
    .map((p) => String(p || '').replace(/\\/g, '/').trim())
    .filter(Boolean)
  const uniqueMentions = [...new Set(mentionPaths)].slice(0, MENTION_MAX_FILES)

  // 会话气泡：保留用户原文 + @路径标签，不塞全文
  const displayText =
    uniqueMentions.length > 0
      ? `${opts.userText.trim()}${opts.userText.trim() ? '\n\n' : ''}@引用 ${uniqueMentions.map((p) => `@${p}`).join(' ')}`
      : opts.userText

  const userMsg: ChatMessage = {
    id: uuid(),
    role: 'user',
    content: displayText,
    createdAt: new Date().toISOString()
  }
  appendMessage(opts.sessionId, userMsg)

  const mentionBlock = buildMentionContextBlock(uniqueMentions)
  const goalMessage = mentionBlock
    ? `${opts.userText.trim()}\n\n${mentionBlock}`
    : opts.userText

  const assistantId = uuid()
  const assistantMsg: ChatMessage = {
    id: assistantId,
    role: 'assistant',
    content: '',
    createdAt: new Date().toISOString(),
    toolCalls: [],
    subAgents: []
  }
  appendMessage(opts.sessionId, assistantMsg)

  opts.emit({ type: 'run_start', runId, sessionId: opts.sessionId })

  void (async () => {
    const toolCalls: ToolCallRecord[] = []
    const subAgents: SubAgentRecord[] = []
    let content = ''

    const wrappedEmit: Emit = (ev) => {
      if (ev.type === 'text_delta') content += ev.text
      if (ev.type === 'tool_start') {
        toolCalls.push({
          id: ev.id,
          name: ev.name,
          args: ev.args,
          status: 'running'
        })
      }
      if (ev.type === 'tool_result') {
        const t = toolCalls.find((x) => x.id === ev.id)
        if (t) {
          t.status = ev.ok ? 'done' : 'error'
          t.resultSummary = ev.summary
          t.ok = ev.ok
        }
      }
      if (ev.type === 'agent_spawn') {
        subAgents.push({
          id: ev.agentId,
          role: ev.role,
          goal: ev.goal,
          status: 'running',
          phase: ev.phase,
          parallelGroup: ev.parallelGroup,
          taskId: ev.taskId
        })
      }
      if (ev.type === 'agent_done') {
        const s = subAgents.find((x) => x.id === ev.agentId)
        if (s) {
          s.status = ev.ok === false || ev.summary.startsWith('失败') ? 'error' : 'done'
          s.summary = ev.summary
          s.phase = ev.phase ?? s.phase
          s.parallelGroup = ev.parallelGroup ?? s.parallelGroup
          s.taskId = ev.taskId ?? s.taskId
          s.handoffPath = ev.handoffPath
          s.facts = ev.facts
          s.artifacts = ev.artifacts
          s.risks = ev.risks
          s.next_hooks = ev.next_hooks
        }
      }
      if (ev.type === 'ask_user' && !content.includes(ev.question)) {
        content = (content ? content + '\n\n' : '') + ev.question
      }
      opts.emit(ev)
    }

    try {
      const session = getSession(opts.sessionId)
      if (!session) throw new Error('会话不存在')
      const historyMsgs = session.messages.filter(
        (m) => m.id !== assistantId && m.id !== userMsg.id
      )

      // 跨轮上下文预算：不丢「磁盘真相」，只折叠闲聊堆叠
      // 写章意图 + chapterWriteIsolateChat：更短窗口，逼主编排走 spawn 隔离
      const writeIntent =
        (cfg.chapterWriteIsolateChat !== false) && isWriteChapterIntent(opts.userText)
      const history = toCompactLlmHistory(historyMsgs, {
        maxTurns: writeIntent
          ? Math.min(4, cfg.chatHistoryMaxTurns ?? 12)
          : cfg.chatHistoryMaxTurns === 0
            ? 999
            : cfg.chatHistoryMaxTurns ?? 12,
        msgMaxChars: cfg.chatHistoryMsgMaxChars ?? 4000,
        totalMaxChars: writeIntent
          ? Math.min(12_000, cfg.chatHistoryTotalMaxChars ?? 24_000)
          : cfg.chatHistoryTotalMaxChars ?? 24_000
      })

      const budget: RunBudget = {
        subAgentCount: 0,
        maxSubAgents: cfg.maxSubAgentsPerRun || 200,
        maxConcurrency: Math.min(MAX_CONCURRENCY, cfg.maxSwarmConcurrency || 6),
        projectKey: opts.projectKey,
        hasPlan: false,
        plan: null,
        sessionId: opts.sessionId
      }

      // 写章：在 goal 前附加编排提示，强制子代理隔离写章（第一章起同样隔离）
      let loopGoal = goalMessage
      if (writeIntent) {
        loopGoal =
          [
            '【写章编排·上下文隔离】',
            '1. 正文与正式 commit 必须在 spawn_agent(role=writer|editor|…) 子代理内完成；子代理 history 为空。',
            '2. 每章用 plan_tasks(is_chapter_work=true) → run_plan，或 buildChapterPlan 同构 DAG：outline→prep→writer→editor。',
            '3. 子代理只靠 pack_chapter_context + fact_snapshot + handoff facts；不要把全书正文塞进本会话。',
            '4. 上一章已 commit 的状态在磁盘；本会话更早闲聊可能已被折叠，勿依赖。',
            '',
            goalMessage
          ].join('\n')
      }

      const result = await runAgentLoop({
        runId,
        role: 'orchestrator',
        goalMessage: loopGoal,
        history,
        emit: wrappedEmit,
        signal: ac.signal,
        depth: 0,
        budget,
        sessionId: opts.sessionId
      })
      content = result.content || content
      updateLastAssistant(opts.sessionId, {
        content,
        toolCalls,
        subAgents
      })
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const isAbort = message === '已取消' || ac.signal.aborted
      if (!content) content = isAbort ? '（已取消）' : `出错了：${message}`
      if (!isAbort) {
        opts.emit({ type: 'error', runId, message })
      }
      updateLastAssistant(opts.sessionId, {
        content,
        toolCalls,
        subAgents
      })
    } finally {
      clearTimeout(deadlineTimer)
      if (projectLocks.get(opts.projectKey) === runId) {
        projectLocks.delete(opts.projectKey)
      }
      if (chapterWriteLocks.get(opts.projectKey) === runId) {
        chapterWriteLocks.delete(opts.projectKey)
      }
      activeRuns.delete(runId)
      opts.emit({ type: 'done', runId, sessionId: opts.sessionId })
    }
  })()

  return { runId }
}

/**
 * 进程退出前调用：abort 所有活跃 run，释放锁，避免半途脏文件残留。
 */
export function abortAllRuns(): void {
  for (const ac of activeRuns.values()) {
    try { ac.abort() } catch { /* already aborted */ }
  }
  activeRuns.clear()
  projectLocks.clear()
  chapterWriteLocks.clear()
}