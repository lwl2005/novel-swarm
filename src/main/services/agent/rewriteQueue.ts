/**
 * 返工队列：gate/score 失败入队；BookRunner 优先消化队首，不新开下一章。
 */

import { readYaml, writeYaml } from '../projectService'

export const REWRITE_QUEUE_PATH = 'agent/rewrite_queue.yaml'

export type RewriteItem = {
  id: string
  chapterId: string
  reason: string
  sourceSha?: string
  brief?: string
  status: 'pending' | 'in_progress' | 'done' | 'cancelled'
  createdAt: string
  updatedAt: string
  kind?: 'gate' | 'score' | 'manual'
}

export type RewriteQueue = {
  version: 1
  updatedAt: string
  items: RewriteItem[]
}

function nowIso(): string {
  return new Date().toISOString()
}

function empty(): RewriteQueue {
  return { version: 1, updatedAt: nowIso(), items: [] }
}

export function loadRewriteQueue(): RewriteQueue {
  try {
    const raw = readYaml<Partial<RewriteQueue>>(REWRITE_QUEUE_PATH)
    if (!raw || raw.version !== 1) return empty()
    return {
      version: 1,
      updatedAt: String(raw.updatedAt ?? nowIso()),
      items: Array.isArray(raw.items) ? (raw.items as RewriteItem[]) : []
    }
  } catch {
    return empty()
  }
}

export function saveRewriteQueue(q: RewriteQueue): string {
  const next: RewriteQueue = {
    version: 1,
    updatedAt: nowIso(),
    items: q.items
  }
  writeYaml(REWRITE_QUEUE_PATH, next)
  return REWRITE_QUEUE_PATH
}

export function enqueueRewrite(input: {
  chapterId: string
  reason: string
  sourceSha?: string
  brief?: string
  kind?: RewriteItem['kind']
}): { queue: RewriteQueue; item: RewriteItem; filesChanged: string[] } {
  const q = loadRewriteQueue()
  // 同章 pending 合并
  const existing = q.items.find(
    (i) =>
      i.chapterId === input.chapterId &&
      (i.status === 'pending' || i.status === 'in_progress')
  )
  if (existing) {
    existing.reason = input.reason
    existing.brief = input.brief ?? existing.brief
    existing.sourceSha = input.sourceSha ?? existing.sourceSha
    existing.updatedAt = nowIso()
    existing.kind = input.kind ?? existing.kind
    saveRewriteQueue(q)
    return { queue: q, item: existing, filesChanged: [REWRITE_QUEUE_PATH] }
  }
  const item: RewriteItem = {
    id: `rw-${Date.now().toString(36)}`,
    chapterId: input.chapterId,
    reason: input.reason,
    sourceSha: input.sourceSha,
    brief: input.brief,
    status: 'pending',
    createdAt: nowIso(),
    updatedAt: nowIso(),
    kind: input.kind ?? 'manual'
  }
  q.items.push(item)
  saveRewriteQueue(q)
  return { queue: q, item, filesChanged: [REWRITE_QUEUE_PATH] }
}

export function peekRewriteHead(): RewriteItem | null {
  const q = loadRewriteQueue()
  return (
    q.items.find((i) => i.status === 'in_progress') ||
    q.items.find((i) => i.status === 'pending') ||
    null
  )
}

export function markRewriteInProgress(id: string): RewriteQueue {
  const q = loadRewriteQueue()
  for (const i of q.items) {
    if (i.id === id) {
      i.status = 'in_progress'
      i.updatedAt = nowIso()
    }
  }
  saveRewriteQueue(q)
  return q
}

export function markRewriteDone(chapterId: string): RewriteQueue {
  const q = loadRewriteQueue()
  for (const i of q.items) {
    if (
      i.chapterId === chapterId &&
      (i.status === 'pending' || i.status === 'in_progress')
    ) {
      i.status = 'done'
      i.updatedAt = nowIso()
    }
  }
  saveRewriteQueue(q)
  return q
}

export function cancelRewrite(id: string): RewriteQueue {
  const q = loadRewriteQueue()
  for (const i of q.items) {
    if (i.id === id) {
      i.status = 'cancelled'
      i.updatedAt = nowIso()
    }
  }
  saveRewriteQueue(q)
  return q
}

/** 超次/失败：从 in_progress 退回 pending 或标 cancelled，避免永久卡死 */
export function markRewriteFailed(
  chapterId: string,
  opts?: { cancel?: boolean; reason?: string }
): RewriteQueue {
  const q = loadRewriteQueue()
  for (const i of q.items) {
    if (
      i.chapterId === chapterId &&
      (i.status === 'pending' || i.status === 'in_progress')
    ) {
      i.status = opts?.cancel ? 'cancelled' : 'pending'
      if (opts?.reason) i.reason = opts.reason
      i.updatedAt = nowIso()
    }
  }
  saveRewriteQueue(q)
  return q
}

export function formatRewriteQueue(q?: RewriteQueue): string {
  const queue = q ?? loadRewriteQueue()
  const pending = queue.items.filter(
    (i) => i.status === 'pending' || i.status === 'in_progress'
  )
  const lines = [
    `# 返工队列 (${pending.length} 待处理 / ${queue.items.length} 总)`,
    `updated: ${queue.updatedAt}`,
    '',
    ...queue.items.slice(-20).map(
      (i) =>
        `- [${i.status}] ${i.id} ${i.chapterId} (${i.kind ?? '?'}) ${i.reason.slice(0, 80)}`
    )
  ]
  if (!queue.items.length) lines.push('（空）')
  return lines.join('\n')
}

/** 有待处理返工时，BookRunner 应优先处理该章 */
export function hasPendingRewrite(): boolean {
  return peekRewriteHead() != null
}