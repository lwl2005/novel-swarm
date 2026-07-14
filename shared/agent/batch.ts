/**
 * 多章连写状态机：plan → run/pause/resume — 异步 IO 版（shared）。
 *
 * 磁盘：agent/batch_state.yaml
 * 不自动 LLM 写章；只维护章列表与进度，供 Agent 工具与 UI 驱动。
 *
 * 所有 IO 经 IProjectIO 注入；getNextChapterId/buildBatchWritePlan 来自 shared/continuity/memory。
 */

import { getProjectIO } from '../services/projectIO'
import {
  buildBatchWritePlan,
  getNextChapterId
} from '../continuity/memory'

export const BATCH_STATE_PATH = 'agent/batch_state.yaml'

export type BatchChapterStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export type BatchChapterItem = {
  id: string
  status: BatchChapterStatus
  attempts: number
  lastError?: string
  doneAt?: string
}

export type BatchRunStatus = 'idle' | 'planned' | 'running' | 'paused' | 'completed' | 'failed'

export type BatchState = {
  version: 1
  status: BatchRunStatus
  createdAt: string
  updatedAt: string
  count: number
  startId: string
  cursor: number
  chapters: BatchChapterItem[]
  notes?: string
  lastMessage?: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function emptyBatch(): BatchState {
  return {
    version: 1,
    status: 'idle',
    createdAt: nowIso(),
    updatedAt: nowIso(),
    count: 0,
    startId: '',
    cursor: 0,
    chapters: []
  }
}

export async function loadBatchState(): Promise<BatchState> {
  const io = getProjectIO()
  try {
    const raw = await io.readYaml<Partial<BatchState>>(BATCH_STATE_PATH)
    if (!raw || !Array.isArray(raw.chapters)) return emptyBatch()
    return {
      version: 1,
      status: (raw.status as BatchRunStatus) || 'idle',
      createdAt: String(raw.createdAt ?? nowIso()),
      updatedAt: String(raw.updatedAt ?? nowIso()),
      count: Number(raw.count) || raw.chapters.length,
      startId: String(raw.startId ?? ''),
      cursor: Number(raw.cursor) || 0,
      chapters: raw.chapters.map((c) => ({
        id: String(c.id),
        status: (c.status as BatchChapterStatus) || 'pending',
        attempts: Number(c.attempts) || 0,
        lastError: c.lastError,
        doneAt: c.doneAt
      })),
      notes: raw.notes,
      lastMessage: raw.lastMessage
    }
  } catch {
    return emptyBatch()
  }
}

export async function saveBatchState(state: BatchState): Promise<string> {
  const io = getProjectIO()
  const next: BatchState = { ...state, version: 1, updatedAt: nowIso() }
  await io.writeYaml(BATCH_STATE_PATH, next)
  return BATCH_STATE_PATH
}

/** 创建/覆盖连写计划 */
export async function planBatchRun(input: {
  count: number
  startId?: string
  notes?: string
}): Promise<{ state: BatchState; planText: string; filesChanged: string[] }> {
  const io = getProjectIO()
  const count = Math.min(50, Math.max(1, Number(input.count) || 1))
  const startId = input.startId?.trim() || (await getNextChapterId())
  const { chapters, planText } = await buildBatchWritePlan(count, startId)
  const ts = nowIso()
  const state: BatchState = {
    version: 1,
    status: 'planned',
    createdAt: ts,
    updatedAt: ts,
    count: chapters.length,
    startId: chapters[0] ?? startId,
    cursor: 0,
    chapters: chapters.map((id) => ({ id, status: 'pending', attempts: 0 })),
    notes: input.notes,
    lastMessage: `已计划 ${chapters.length} 章：${chapters[0]} → ${chapters[chapters.length - 1]}`
  }
  const files = [await saveBatchState(state)]
  try {
    await io.writeFile('agent/batch_write_plan.md', planText)
    files.push('agent/batch_write_plan.md')
  } catch {
    /* optional */
  }
  return { state, planText, filesChanged: files }
}

export async function getCurrentBatchChapter(
  state?: BatchState
): Promise<BatchChapterItem | null> {
  const s = state ?? (await loadBatchState())
  if (!s.chapters.length) return null
  const idx = Math.min(Math.max(0, s.cursor), s.chapters.length - 1)
  return s.chapters[idx] ?? null
}

/** 标记开始跑当前 cursor 章 */
export async function markBatchChapterRunning(
  chapterId?: string
): Promise<BatchState> {
  const s = await loadBatchState()
  if (!s.chapters.length) return s
  let idx = s.cursor
  if (chapterId) {
    const found = s.chapters.findIndex((c) => c.id === chapterId)
    if (found >= 0) idx = found
  }
  s.cursor = idx
  const ch = s.chapters[idx]
  if (!ch) return s
  ch.status = 'running'
  ch.attempts = (ch.attempts || 0) + 1
  s.status = 'running'
  s.lastMessage = `正在写 ${ch.id}（第 ${idx + 1}/${s.chapters.length}）`
  await saveBatchState(s)
  return s
}

export async function markBatchChapterDone(chapterId: string): Promise<BatchState> {
  const s = await loadBatchState()
  const idx = s.chapters.findIndex((c) => c.id === chapterId)
  if (idx < 0) return s
  s.chapters[idx].status = 'done'
  s.chapters[idx].doneAt = nowIso()
  s.chapters[idx].lastError = undefined
  // 推进到下一 pending
  let next = idx + 1
  while (next < s.chapters.length && s.chapters[next].status === 'done') next++
  s.cursor = Math.min(next, s.chapters.length - 1)
  const allDone = s.chapters.every((c) => c.status === 'done' || c.status === 'skipped')
  if (allDone) {
    s.status = 'completed'
    s.lastMessage = `连写完成 ${s.chapters.length} 章`
  } else {
    s.status = s.status === 'paused' ? 'paused' : 'running'
    s.lastMessage = `已完成 ${chapterId}，下一章 ${s.chapters[s.cursor]?.id ?? '?'}`
  }
  await saveBatchState(s)
  return s
}

export async function markBatchChapterFailed(
  chapterId: string,
  error: string
): Promise<BatchState> {
  const s = await loadBatchState()
  const idx = s.chapters.findIndex((c) => c.id === chapterId)
  if (idx < 0) return s
  s.chapters[idx].status = 'failed'
  s.chapters[idx].lastError = error.slice(0, 500)
  s.status = 'paused'
  s.cursor = idx
  s.lastMessage = `章 ${chapterId} 失败，已暂停：${error.slice(0, 120)}`
  await saveBatchState(s)
  return s
}

export async function pauseBatchRun(reason?: string): Promise<BatchState> {
  const s = await loadBatchState()
  if (s.status === 'completed' || s.status === 'idle') return s
  s.status = 'paused'
  s.lastMessage = reason?.trim() || '用户暂停连写'
  await saveBatchState(s)
  return s
}

export async function resumeBatchRun(): Promise<BatchState> {
  const s = await loadBatchState()
  if (!s.chapters.length) return s
  if (s.status === 'completed') return s
  // 从第一个非 done 章恢复
  let idx = s.chapters.findIndex((c) => c.status !== 'done' && c.status !== 'skipped')
  if (idx < 0) {
    s.status = 'completed'
    s.lastMessage = '无剩余章节'
    await saveBatchState(s)
    return s
  }
  // failed 重试 → pending
  if (s.chapters[idx].status === 'failed') {
    s.chapters[idx].status = 'pending'
  }
  s.cursor = idx
  s.status = 'running'
  s.lastMessage = `恢复连写，当前 ${s.chapters[idx].id}`
  await saveBatchState(s)
  return s
}

export async function formatBatchState(state?: BatchState): Promise<string> {
  const s = state ?? (await loadBatchState())
  if (!s.chapters.length)
    return '（无连写计划。用 plan_batch_write 或 run_batch_write 创建）'
  const done = s.chapters.filter((c) => c.status === 'done').length
  const lines = [
    `# 连写状态: ${s.status}`,
    `进度: ${done}/${s.chapters.length}  cursor=${s.cursor}  start=${s.startId}`,
    s.lastMessage ? `消息: ${s.lastMessage}` : '',
    '',
    '章节:',
    ...s.chapters.map(
      (c, i) =>
        `${i === s.cursor ? '→' : ' '} ${i + 1}. ${c.id} [${c.status}] attempts=${c.attempts}${
          c.lastError ? ` err=${c.lastError.slice(0, 40)}` : ''
        }`
    ),
    '',
    'Agent 指令:',
    '- status=running/planned：对 cursor 章执行 chapter-cycle，commit 成功后 batch_mark_done',
    '- 门禁失败：修订重试；多次失败 batch_mark_failed 后 pause',
    '- 用户要停：pause_batch_write；继续：resume_batch_write'
  ]
  return lines.filter(Boolean).join('\n')
}