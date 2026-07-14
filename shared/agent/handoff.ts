/**
 * 子代理交接黑板（Blackboard）— 异步 IO 版（shared）。
 *
 * 磁盘：agent/handoffs/{runId}/{taskId}.json
 * 子↔子不直连；通过 handoff 文件 + 父 spawn 注入上游 facts。
 *
 * 所有 IO 经 IProjectIO 注入，桌面/手机共享。
 */

import type { AgentRole, SpawnOutput } from '@shared/types'
import { getProjectIO } from '../services/projectIO'

export const HANDOFFS_ROOT = 'agent/handoffs'

export type HandoffRecord = {
  version: 1
  runId: string
  taskId: string
  agentId?: string
  role: string
  ok: boolean
  summary: string
  facts: string[]
  artifacts: string[]
  risks: string[]
  next_hooks?: string[]
  filesChanged: string[]
  createdAt: string
  goalSnippet?: string
}

function safeSeg(s: string): string {
  return String(s || 'x')
    .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')
    .slice(0, 80)
}

export function handoffPath(runId: string, taskId: string): string {
  return `${HANDOFFS_ROOT}/${safeSeg(runId)}/${safeSeg(taskId)}.json`
}

export async function saveHandoff(rec: HandoffRecord): Promise<string> {
  const io = getProjectIO()
  const path = handoffPath(rec.runId, rec.taskId)
  await io.writeFile(path, JSON.stringify({ ...rec, version: 1 }, null, 2))
  return path
}

export async function loadHandoff(
  runId: string,
  taskId: string
): Promise<HandoffRecord | null> {
  const io = getProjectIO()
  try {
    const raw = await io.readFile(handoffPath(runId, taskId))
    return JSON.parse(raw) as HandoffRecord
  } catch {
    return null
  }
}

export async function listHandoffs(runId: string): Promise<HandoffRecord[]> {
  const io = getProjectIO()
  const dir = `${HANDOFFS_ROOT}/${safeSeg(runId)}`
  let names: string[] = []
  try {
    names = (await io.listDir(dir)).filter((f) => f.endsWith('.json'))
  } catch {
    return []
  }
  const out: HandoffRecord[] = []
  for (const n of names) {
    try {
      const j = JSON.parse(await io.readFile(`${dir}/${n}`)) as HandoffRecord
      out.push(j)
    } catch {
      /* skip */
    }
  }
  return out.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
}

/** 从 SpawnOutput 构造并落盘 */
export async function persistSpawnHandoff(input: {
  runId: string
  taskId?: string
  agentId?: string
  role: AgentRole | string
  goal?: string
  result: SpawnOutput
}): Promise<{ path: string; record: HandoffRecord }> {
  const taskId =
    input.taskId?.trim() ||
    `${input.role}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const record: HandoffRecord = {
    version: 1,
    runId: input.runId,
    taskId,
    agentId: input.agentId,
    role: String(input.role),
    ok: input.result.ok,
    summary: (input.result.summary || '').slice(0, 1200),
    facts: (input.result.facts ?? []).map(String).slice(0, 40),
    artifacts: (input.result.artifacts ?? input.result.filesChanged ?? [])
      .map(String)
      .slice(0, 40),
    risks: (input.result.risks ?? []).map(String).slice(0, 20),
    next_hooks: input.result.next_hooks?.map(String).slice(0, 20),
    filesChanged: (input.result.filesChanged ?? []).map(String).slice(0, 60),
    createdAt: new Date().toISOString(),
    goalSnippet: input.goal?.slice(0, 400)
  }
  const path = await saveHandoff(record)
  return { path, record }
}

/**
 * 打包上游 handoff 文本，注入子代理 goal。
 * 纯函数，无 IO。
 */
export function formatHandoffPack(
  records: HandoffRecord[],
  opts?: { maxChars?: number; title?: string }
): string {
  if (!records.length) return ''
  const max = opts?.maxChars ?? 4500
  const lines = [
    opts?.title ?? '## 上游子代理交接（黑板 handoff，请服从 facts / 勿推翻）',
    ''
  ]
  for (const r of records) {
    lines.push(`### [${r.taskId}] ${r.role} ${r.ok ? 'ok' : 'FAIL'}`)
    lines.push(`摘要: ${r.summary}`)
    if (r.facts.length) lines.push(`事实:\n${r.facts.map((f) => `- ${f}`).join('\n')}`)
    if (r.artifacts.length) lines.push(`产出: ${r.artifacts.join(', ')}`)
    if (r.risks.length) lines.push(`风险: ${r.risks.join('; ')}`)
    if (r.next_hooks?.length) lines.push(`钩子: ${r.next_hooks.join(' | ')}`)
    lines.push('')
  }
  let t = lines.join('\n')
  if (t.length > max) t = t.slice(0, max) + '\n…(handoff 截断)'
  return t
}

/** 取本 run 最近 N 条 handoff 作下游上下文 */
export async function packRecentHandoffs(
  runId: string,
  limit = 6
): Promise<string> {
  const all = await listHandoffs(runId)
  return formatHandoffPack(all.slice(-limit))
}

/**
 * 按 taskId 列表取依赖 handoff（dependsOn）。
 * 缺失的 id 会标注。
 */
export async function packHandoffsByTaskIds(
  runId: string,
  taskIds: string[],
  opts?: { maxChars?: number }
): Promise<string> {
  if (!taskIds.length) return packRecentHandoffs(runId, 4)
  const found: HandoffRecord[] = []
  const missing: string[] = []
  for (const id of taskIds) {
    const h = await loadHandoff(runId, id)
    if (h) found.push(h)
    else missing.push(id)
  }
  let pack = formatHandoffPack(found, opts)
  if (missing.length) {
    pack += `\n\n（未找到 handoff: ${missing.join(', ')} — 依赖可能尚未完成）`
  }
  return pack
}