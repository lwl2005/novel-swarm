/**
 * 任务 DAG 执行器 + checkpoint — 异步 IO 版（shared）。
 *
 * 磁盘：agent/plan_state.yaml（与 last_plan.json 配套）
 *
 * - dependsOn 就绪检查（硬）
 * - 写章阶段门（可配置 chapterPhaseGates）
 * - run_plan：按波次 spawn 就绪节点
 *
 * 所有 IO 经 IProjectIO 注入；handoff 查询经 shared/agent/handoff async。
 */

import type {
  AgentRole,
  PlanTask,
  SpawnInput,
  SpawnOutput,
  TaskPlan
} from '@shared/types'
import { getProjectIO } from '../services/projectIO'
import { loadHandoff } from './handoff'

export const PLAN_STATE_PATH = 'agent/plan_state.yaml'
export const LAST_PLAN_PATH = 'agent/last_plan.json'

export type PlanTaskStatus =
  | 'pending'
  | 'ready'
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped'

export type PlanNodeState = {
  id: string
  role: string
  goal: string
  dependsOn: string[]
  parallelGroup?: string
  phase?: string
  contextPaths?: string[]
  status: PlanTaskStatus
  attempts: number
  lastError?: string
  handoffPath?: string
  doneAt?: string
}

export type PlanRunStatus =
  | 'idle'
  | 'planned'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'

export type PlanState = {
  version: 1
  status: PlanRunStatus
  runId?: string
  intent: string
  isChapterWork: boolean
  notes?: string
  nodes: PlanNodeState[]
  createdAt: string
  updatedAt: string
  lastMessage?: string
  /** 是否启用写章阶段硬门（注册时从配置抄入） */
  chapterPhaseGates?: boolean
}

/** 写章流水线角色顺序（同层可并行） */
export const CHAPTER_PHASE_ORDER: AgentRole[][] = [
  ['architect', 'outline'],
  ['lore', 'character', 'genealogy'],
  ['writer'],
  ['editor'],
  ['continuity']
]

function nowIso(): string {
  return new Date().toISOString()
}

function emptyPlan(): PlanState {
  return {
    version: 1,
    status: 'idle',
    intent: '',
    isChapterWork: false,
    nodes: [],
    createdAt: nowIso(),
    updatedAt: nowIso()
  }
}

// ── IO 层 ────────────────────────────────────────────────────────

export async function loadPlanState(): Promise<PlanState> {
  const io = getProjectIO()
  try {
    const raw = await io.readYaml<Partial<PlanState>>(PLAN_STATE_PATH)
    if (!raw || !Array.isArray(raw.nodes)) return emptyPlan()
    return {
      version: 1,
      status: (raw.status as PlanRunStatus) || 'idle',
      runId: raw.runId,
      intent: String(raw.intent ?? ''),
      isChapterWork: Boolean(raw.isChapterWork),
      notes: raw.notes,
      nodes: raw.nodes.map((n) => ({
        id: String(n.id),
        role: String(n.role),
        goal: String(n.goal ?? ''),
        dependsOn: Array.isArray(n.dependsOn) ? n.dependsOn.map(String) : [],
        parallelGroup: n.parallelGroup,
        phase: n.phase,
        contextPaths: n.contextPaths,
        status: (n.status as PlanTaskStatus) || 'pending',
        attempts: Number(n.attempts) || 0,
        lastError: n.lastError,
        handoffPath: n.handoffPath,
        doneAt: n.doneAt
      })),
      createdAt: String(raw.createdAt ?? nowIso()),
      updatedAt: String(raw.updatedAt ?? nowIso()),
      lastMessage: raw.lastMessage,
      chapterPhaseGates: raw.chapterPhaseGates
    }
  } catch {
    return emptyPlan()
  }
}

export async function savePlanState(state: PlanState): Promise<string> {
  const io = getProjectIO()
  const next: PlanState = { ...state, version: 1, updatedAt: nowIso() }
  await io.writeYaml(PLAN_STATE_PATH, next)
  return PLAN_STATE_PATH
}

// ── 纯逻辑（内存） ─────────────────────────────────────────────

/** 仅看内存中 node.status，不查磁盘 handoff */
function nodeDoneOk(state: PlanState, taskId: string): boolean {
  const n = state.nodes.find((x) => x.id === taskId)
  return n?.status === 'done'
}

function recomputeReady(state: PlanState): void {
  for (const n of state.nodes) {
    if (n.status !== 'pending') continue
    const allOk = n.dependsOn.every((d) => nodeDoneOk(state, d))
    n.status = allOk ? 'ready' : 'pending'
  }
}

/**
 * 依赖就绪检查（async — 需要 fall back 到磁盘 handoff）。
 * @returns null = 通过；string = 拒绝原因
 */
export async function checkDependsReady(
  dependsOn: string[] | undefined,
  runId: string,
  planState?: PlanState
): Promise<string | null> {
  if (!dependsOn?.length) return null
  // 先查内存
  const missing: string[] = []
  const failed: string[] = []
  const needDiskCheck: string[] = []
  for (const id of dependsOn) {
    const fromPlan = planState?.nodes.find((n) => n.id === id)
    if (fromPlan?.status === 'failed') {
      failed.push(id)
      continue
    }
    if (fromPlan?.status === 'done') continue
    needDiskCheck.push(id)
  }
  // 内存未命中的 fall back 到磁盘 handoff
  for (const id of needDiskCheck) {
    const h = await loadHandoff(runId, id)
    if (h?.ok) continue
    if (h && !h.ok) {
      failed.push(id)
      continue
    }
    missing.push(id)
  }
  if (failed.length) return `上游任务失败，禁止 spawn：${failed.join(', ')}`
  if (missing.length)
    return `依赖未完成，禁止 spawn：${missing.join(', ')}（请先完成上游或 run_plan）`
  return null
}

/**
 * 写章阶段硬门：role 所在阶段的前序阶段须至少有一个任务 done。
 * 纯函数，无 IO。
 */
export function checkChapterPhaseGate(
  role: AgentRole | string,
  planState: PlanState | null | undefined
): string | null {
  if (!planState?.isChapterWork || !planState.chapterPhaseGates) return null
  if (!planState.nodes.length) return null

  const roleStr = String(role)
  let myBand = -1
  for (let i = 0; i < CHAPTER_PHASE_ORDER.length; i++) {
    if (CHAPTER_PHASE_ORDER[i].includes(roleStr as AgentRole)) {
      myBand = i
      break
    }
  }
  if (myBand <= 0) return null

  for (let b = 0; b < myBand; b++) {
    const bandRoles = CHAPTER_PHASE_ORDER[b]
    const bandNodes = planState.nodes.filter((n) =>
      bandRoles.includes(n.role as AgentRole)
    )
    if (!bandNodes.length) continue
    const anyDone = bandNodes.some((n) => n.status === 'done')
    if (!anyDone) {
      return (
        `写章阶段门：角色 ${roleStr} 须等前序阶段完成（${bandRoles.join('|')} 至少一项 done）。` +
        `当前前序: ${bandNodes.map((n) => `${n.id}:${n.status}`).join(', ')}`
      )
    }
  }
  return null
}

// ── 状态标记 ────────────────────────────────────────────────────

export async function registerPlanCheckpoint(
  plan: TaskPlan,
  opts?: { runId?: string; chapterPhaseGates?: boolean }
): Promise<PlanState> {
  const ts = nowIso()
  const state: PlanState = {
    version: 1,
    status: 'planned',
    runId: opts?.runId,
    intent: plan.intent,
    isChapterWork: plan.isChapterWork,
    notes: plan.notes,
    chapterPhaseGates: opts?.chapterPhaseGates,
    nodes: plan.tasks.map((t) => ({
      id: t.id,
      role: String(t.role),
      goal: t.goal,
      dependsOn: t.dependsOn ?? [],
      parallelGroup: t.parallelGroup,
      phase: t.phase,
      contextPaths: t.contextPaths,
      status: 'pending' as PlanTaskStatus,
      attempts: 0
    })),
    createdAt: ts,
    updatedAt: ts
  }
  recomputeReady(state)
  await savePlanState(state)
  // 同步 last_plan.json
  const io = getProjectIO()
  try {
    await io.writeFile(LAST_PLAN_PATH, JSON.stringify(plan, null, 2))
  } catch {
    /* optional */
  }
  return state
}

export async function markPlanTaskRunning(
  taskId: string,
  runId?: string
): Promise<PlanState> {
  const state = await loadPlanState()
  if (runId) state.runId = runId
  const n = state.nodes.find((x) => x.id === taskId)
  if (n) {
    n.status = 'running'
    n.attempts += 1
  }
  state.status = 'running'
  await savePlanState(state)
  return state
}

export async function markPlanTaskDone(
  taskId: string,
  opts?: { handoffPath?: string; runId?: string }
): Promise<PlanState> {
  const state = await loadPlanState()
  if (opts?.runId) state.runId = opts.runId
  const n = state.nodes.find((x) => x.id === taskId)
  if (n) {
    n.status = 'done'
    n.doneAt = nowIso()
    n.handoffPath = opts?.handoffPath
    n.lastError = undefined
  }
  recomputeReady(state)
  const allDone = state.nodes.every(
    (x) => x.status === 'done' || x.status === 'skipped'
  )
  const anyFail = state.nodes.some((x) => x.status === 'failed')
  if (allDone) {
    state.status = 'completed'
    state.lastMessage = '计划全部完成'
  } else if (
    anyFail &&
    !state.nodes.some((x) => x.status === 'ready' || x.status === 'running')
  ) {
    state.status = 'failed'
  } else {
    state.status = 'running'
  }
  await savePlanState(state)
  return state
}

export async function markPlanTaskFailed(
  taskId: string,
  error: string,
  runId?: string
): Promise<PlanState> {
  const state = await loadPlanState()
  if (runId) state.runId = runId
  const n = state.nodes.find((x) => x.id === taskId)
  if (n) {
    n.status = 'failed'
    n.lastError = error.slice(0, 400)
  }
  state.status = 'paused'
  state.lastMessage = `任务 ${taskId} 失败，计划已 pause`
  recomputeReady(state)
  await savePlanState(state)
  return state
}

export async function pausePlan(reason?: string): Promise<PlanState> {
  const state = await loadPlanState()
  state.status = 'paused'
  state.lastMessage = reason || '计划已暂停'
  await savePlanState(state)
  return state
}

export async function resumePlan(): Promise<PlanState> {
  const state = await loadPlanState()
  if (state.status === 'paused' || state.status === 'failed') {
    for (const n of state.nodes) {
      if (n.status === 'running') n.status = 'pending'
    }
    recomputeReady(state)
    state.status = state.nodes.some((n) => n.status === 'ready')
      ? 'running'
      : 'planned'
    state.lastMessage = '计划已恢复'
    await savePlanState(state)
  }
  return state
}

export async function getReadyNodes(
  state?: PlanState
): Promise<PlanNodeState[]> {
  const s = state ?? (await loadPlanState())
  recomputeReady(s)
  return s.nodes.filter((n) => n.status === 'ready')
}

export function nodeToSpawnInput(n: PlanNodeState): SpawnInput {
  return {
    role: n.role as AgentRole,
    goal: n.goal,
    contextPaths: n.contextPaths,
    phase: n.phase,
    parallelGroup: n.parallelGroup,
    taskId: n.id,
    dependsOn: n.dependsOn.length ? n.dependsOn : undefined
  }
}

export async function formatPlanState(state?: PlanState): Promise<string> {
  const s = state ?? (await loadPlanState())
  recomputeReady(s)
  const lines = [
    `# 计划状态 ${s.status}`,
    `intent: ${s.intent || '—'}`,
    `写章: ${s.isChapterWork}`,
    `阶段门: ${s.chapterPhaseGates !== false && s.isChapterWork ? 'on' : 'off'}`,
    s.lastMessage ? `msg: ${s.lastMessage}` : '',
    '',
    ...s.nodes.map(
      (n) =>
        `- [${n.id}] ${n.role} ${n.status}` +
        (n.dependsOn.length ? ` ←${n.dependsOn.join(',')}` : '') +
        (n.lastError ? ` err=${n.lastError.slice(0, 60)}` : '') +
        (n.handoffPath ? ` handoff=${n.handoffPath}` : '')
    )
  ]
  return lines.filter(Boolean).join('\n')
}

// ── 波次执行 ────────────────────────────────────────────────────

export async function runPlanWave(opts: {
  runId: string
  spawnOne: (input: SpawnInput) => Promise<SpawnOutput>
  spawnSwarm: (tasks: SpawnInput[], maxC?: number) => Promise<SpawnOutput[]>
  maxConcurrency?: number
  signal?: AbortSignal
}): Promise<{
  state: PlanState
  results: SpawnOutput[]
  message: string
  filesChanged: string[]
}> {
  let state = await loadPlanState()
  if (state.status === 'paused') {
    return {
      state,
      results: [],
      message: '计划已 pause，请 resume_plan 后继续',
      filesChanged: []
    }
  }
  if (!state.nodes.length) {
    return {
      state,
      results: [],
      message: '无计划节点。请先 plan_tasks。',
      filesChanged: []
    }
  }
  state.runId = opts.runId
  recomputeReady(state)
  const ready = state.nodes.filter((n) => n.status === 'ready')
  if (!ready.length) {
    const pending = state.nodes.filter((n) => n.status === 'pending')
    if (pending.length) {
      return {
        state,
        results: [],
        message: `无就绪节点（${pending.length} 个仍 pending，可能依赖失败）。\n${await formatPlanState(state)}`,
        filesChanged: [PLAN_STATE_PATH]
      }
    }
    const allDone = state.nodes.every(
      (n) => n.status === 'done' || n.status === 'skipped'
    )
    state.status = allDone ? 'completed' : state.status
    await savePlanState(state)
    return {
      state,
      results: [],
      message: allDone ? '计划已全部完成' : await formatPlanState(state),
      filesChanged: [PLAN_STATE_PATH]
    }
  }

  state.status = 'running'
  state.runId = opts.runId
  await savePlanState(state)

  const inputs = ready.map(nodeToSpawnInput)
  const writers = inputs.filter((t) => t.role === 'writer')
  const rest = inputs.filter((t) => t.role !== 'writer')
  const results: SpawnOutput[] = []
  const files: string[] = [PLAN_STATE_PATH]

  // 非 writer 并行
  if (rest.length) {
    const rr = await opts.spawnSwarm(rest, opts.maxConcurrency)
    results.push(...rr)
  }
  // writer 串行
  for (const w of writers) {
    if (opts.signal?.aborted) break
    results.push(await opts.spawnOne(w))
  }

  // 兜底仍为 running 的节点
  for (const r of results) {
    const tid = r.taskId
    if (!tid) continue
    if (r.handoffPath) files.push(r.handoffPath)
    files.push(...(r.filesChanged ?? []))
    try {
      const cur = (await loadPlanState()).nodes.find((n) => n.id === tid)
      if (cur?.status === 'running') {
        if (r.ok)
          await markPlanTaskDone(tid, {
            handoffPath: r.handoffPath,
            runId: opts.runId
          })
        else await markPlanTaskFailed(tid, r.summary, opts.runId)
      }
    } catch {
      /* optional */
    }
  }
  state = await loadPlanState()
  recomputeReady(state)
  const allDone = state.nodes.every(
    (x) => x.status === 'done' || x.status === 'skipped'
  )
  const anyFail = state.nodes.some((x) => x.status === 'failed')
  const anyReady = state.nodes.some(
    (x) => x.status === 'ready' || x.status === 'running'
  )
  if (allDone) {
    state.status = 'completed'
    state.lastMessage = '计划全部完成'
  } else if (anyFail && !anyReady) {
    state.status = 'paused'
    state.lastMessage = '有任务失败，计划已 pause'
  } else {
    state.status = 'running'
  }
  await savePlanState(state)

  return {
    state,
    results,
    message:
      `本波执行 ${ready.length} 个任务\n` +
      results
        .map((r) => `- ${r.taskId ?? '?'} ${r.ok ? 'ok' : 'FAIL'}: ${r.summary.slice(0, 80)}`)
        .join('\n') +
      '\n\n' +
      (await formatPlanState(state)),
    filesChanged: [...new Set(files)]
  }
}

export async function runPlanToCompletion(opts: {
  runId: string
  spawnOne: (input: SpawnInput) => Promise<SpawnOutput>
  spawnSwarm: (tasks: SpawnInput[], maxC?: number) => Promise<SpawnOutput[]>
  maxConcurrency?: number
  signal?: AbortSignal
  maxWaves?: number
}): Promise<{ state: PlanState; message: string; filesChanged: string[] }> {
  const maxWaves = opts.maxWaves ?? 16
  const files: string[] = []
  const messages: string[] = []
  for (let w = 0; w < maxWaves; w++) {
    if (opts.signal?.aborted) break
    const wave = await runPlanWave(opts)
    files.push(...wave.filesChanged)
    messages.push(wave.message)
    if (wave.state.status === 'paused' || wave.state.status === 'failed') break
    if (wave.state.status === 'completed') break
    if (!wave.results.length) break
  }
  const state = await loadPlanState()
  return {
    state,
    message: messages.join('\n---\n'),
    filesChanged: [...new Set(files)]
  }
}

export function planTaskFromState(n: PlanNodeState): PlanTask {
  return {
    id: n.id,
    role: n.role,
    goal: n.goal,
    dependsOn: n.dependsOn,
    parallelGroup: n.parallelGroup,
    phase: n.phase,
    contextPaths: n.contextPaths
  }
}