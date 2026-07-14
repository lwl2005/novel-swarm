/**
 * 关系族谱图 — 异步 IO 版（shared）。
 * 权威在 state/relation_graph.yaml，characters.relations 为弱投影。
 */

import { getProjectIO } from '../services/projectIO'
import type { ChapterChanges, FactSnapshot } from './types'

// 避免循环 import：loadFactSnapshot 在运行时按需 await
let _loadFactSnapshot: (() => Promise<FactSnapshot>) | null = null

export function bindLoadFactSnapshot(fn: () => Promise<FactSnapshot>): void {
  _loadFactSnapshot = fn
}

export const RELATION_GRAPH_PATH = 'state/relation_graph.yaml'

export type RelationKind =
  | 'blood'
  | 'marriage'
  | 'master_disciple'
  | 'ally'
  | 'enemy'
  | 'faction'
  | 'lover'
  | 'owed'
  | 'secret_tie'
  | 'other'

export type RelationEdge = {
  id: string
  from: string
  to: string
  kind: RelationKind
  label?: string
  strength?: number
  status: 'active' | 'broken' | 'hidden' | 'revealed'
  sinceChapter?: string
  untilChapter?: string
  notes?: string
}

export type RelationNode = {
  type: 'character' | 'faction' | 'force' | 'other'
  name?: string
}

export type RelationGraph = {
  version: 1
  updatedAt?: string
  nodes: Record<string, RelationNode>
  edges: RelationEdge[]
  lineages?: Array<{ root: string; path: string[]; label?: string }>
}

export function emptyRelationGraph(): RelationGraph {
  return { version: 1, nodes: {}, edges: [] }
}

export async function loadRelationGraph(): Promise<RelationGraph> {
  const io = getProjectIO()
  try {
    const raw = await io.readYaml<Partial<RelationGraph>>(RELATION_GRAPH_PATH)
    if (raw && typeof raw === 'object') {
      return {
        version: 1,
        updatedAt: raw.updatedAt,
        nodes: raw.nodes && typeof raw.nodes === 'object' ? raw.nodes : {},
        edges: Array.isArray(raw.edges) ? raw.edges : [],
        lineages: Array.isArray(raw.lineages) ? raw.lineages : undefined
      }
    }
  } catch {
    /* empty */
  }
  return emptyRelationGraph()
}

export async function saveRelationGraph(g: RelationGraph): Promise<string> {
  const io = getProjectIO()
  const next: RelationGraph = {
    ...g,
    version: 1,
    updatedAt: new Date().toISOString()
  }
  await io.writeYaml(RELATION_GRAPH_PATH, next)
  return RELATION_GRAPH_PATH
}

export async function ensureRelationGraphFile(): Promise<void> {
  const g = await loadRelationGraph()
  if (!g.edges.length && !Object.keys(g.nodes).length) {
    // 尝试从快照弱关系迁移
    if (_loadFactSnapshot) {
      try {
        const snap = await _loadFactSnapshot()
        const migrated = migrateFromSnapshot(snap)
        if (Object.keys(migrated.nodes).length || migrated.edges.length) {
          await saveRelationGraph(migrated)
          return
        }
      } catch {
        /* empty */
      }
    }
    await saveRelationGraph(emptyRelationGraph())
  }
}

function edgeId(from: string, to: string, kind: string): string {
  return `${from}__${kind}__${to}`.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
}

export function migrateFromSnapshot(snap: FactSnapshot): RelationGraph {
  const g = emptyRelationGraph()
  for (const [id, c] of Object.entries(snap.characters)) {
    g.nodes[id] = { type: 'character', name: c.name ?? id }
    const rel = c.relations ?? {}
    for (const [other, val] of Object.entries(rel)) {
      if (!g.nodes[other]) g.nodes[other] = { type: 'character', name: other }
      const num = typeof val === 'number' ? val : undefined
      const label = typeof val === 'string' ? val : undefined
      const kind: RelationKind =
        num != null && num < 0 ? 'enemy' : num != null && num > 50 ? 'ally' : 'other'
      const idE = edgeId(id, other, kind)
      if (!g.edges.some((e) => e.id === idE)) {
        g.edges.push({
          id: idE,
          from: id,
          to: other,
          kind,
          label,
          strength: num,
          status: 'active'
        })
      }
    }
  }
  for (const [id, f] of Object.entries(snap.factions)) {
    g.nodes[id] = { type: 'faction', name: f.name ?? id }
  }
  return g
}

export function upsertRelationEdge(
  g: RelationGraph,
  edge: Partial<RelationEdge> & { from: string; to: string; kind: RelationKind }
): RelationGraph {
  const next = JSON.parse(JSON.stringify(g)) as RelationGraph
  if (!next.nodes[edge.from]) next.nodes[edge.from] = { type: 'character', name: edge.from }
  if (!next.nodes[edge.to]) next.nodes[edge.to] = { type: 'character', name: edge.to }
  const id = edge.id ?? edgeId(edge.from, edge.to, edge.kind)
  const prev = next.edges.find((e) => e.id === id)
  const merged: RelationEdge = {
    id,
    from: edge.from,
    to: edge.to,
    kind: edge.kind,
    label: edge.label ?? prev?.label,
    strength: edge.strength ?? prev?.strength,
    status: edge.status ?? prev?.status ?? 'active',
    sinceChapter: edge.sinceChapter ?? prev?.sinceChapter,
    untilChapter: edge.untilChapter ?? prev?.untilChapter,
    notes: edge.notes ?? prev?.notes
  }
  next.edges = [...next.edges.filter((e) => e.id !== id), merged]
  return next
}

export function applyRelationChanges(
  g: RelationGraph,
  changes: ChapterChanges['relation_change'],
  chapterId: string
): RelationGraph {
  if (!changes?.length) return g
  let next = g
  for (const ch of changes) {
    const kind = (ch.kind as RelationKind) || 'other'
    if (ch.action === 'break') {
      next = upsertRelationEdge(next, {
        from: ch.from,
        to: ch.to,
        kind,
        label: ch.label,
        strength: ch.strength,
        status: 'broken',
        untilChapter: chapterId
      })
    } else if (ch.action === 'reveal') {
      next = upsertRelationEdge(next, {
        from: ch.from,
        to: ch.to,
        kind,
        label: ch.label,
        strength: ch.strength,
        status: 'revealed',
        sinceChapter: chapterId
      })
    } else {
      next = upsertRelationEdge(next, {
        from: ch.from,
        to: ch.to,
        kind,
        label: ch.label,
        strength: ch.strength,
        status: 'active',
        sinceChapter: chapterId
      })
    }
  }
  return next
}

/** 与角色快照弱同步：把 active 边投影到 characters.relations */
export function projectRelationsToSnapshot(snap: FactSnapshot, g: RelationGraph): FactSnapshot {
  const next = JSON.parse(JSON.stringify(snap)) as FactSnapshot
  for (const e of g.edges) {
    if (e.status === 'broken' || e.status === 'hidden') continue
    if (!next.characters[e.from]) {
      next.characters[e.from] = { name: g.nodes[e.from]?.name ?? e.from }
    }
    const cur = next.characters[e.from]
    cur.relations = {
      ...(cur.relations ?? {}),
      [e.to]: e.label ?? e.strength ?? e.kind
    }
  }
  return next
}

export async function packRelationSlice(input: {
  focusIds?: string[]
  maxEdges?: number
}): Promise<string> {
  await ensureRelationGraphFile()
  const g = await loadRelationGraph()
  const focus = new Set((input.focusIds ?? []).filter(Boolean))
  const maxEdges = input.maxEdges ?? 40

  let edges = g.edges.filter((e) => e.status !== 'broken')
  if (focus.size) {
    edges = edges.filter((e) => focus.has(e.from) || focus.has(e.to))
    // 一跳扩展
    const near = new Set<string>()
    for (const e of edges) {
      near.add(e.from)
      near.add(e.to)
    }
    edges = g.edges.filter(
      (e) =>
        e.status !== 'broken' &&
        (near.has(e.from) || near.has(e.to) || focus.has(e.from) || focus.has(e.to))
    )
  }

  edges = edges.slice(0, maxEdges)
  const lines = [
    '# 关系族谱切片（防跑偏）',
    focus.size ? `焦点: ${[...focus].join('、')}` : '焦点: 全图精简',
    `边数: ${edges.length}/${g.edges.length}`,
    '',
    '## 边',
    ...edges.map(
      (e) =>
        `- [${e.status}] ${e.from} --${e.kind}${e.label ? `(${e.label})` : ''}--> ${e.to}` +
        (e.strength != null ? ` str=${e.strength}` : '') +
        (e.sinceChapter ? ` since=${e.sinceChapter}` : '')
    ),
    '',
    '## 禁忌',
    '- 不可无 relation_change 突然反转敌友/血缘。',
    '- 断绝关系用 action=break；揭露隐藏关系用 reveal。',
    '- 新角色进场应 upsert 节点边或 CHANGES.relation_change。'
  ]
  if (!edges.length) lines.push('', '（暂无关系边，可用 upsert_relation 或 CHANGES.relation_change 登记）')
  return lines.join('\n')
}

export async function formatGenealogyMd(g?: RelationGraph): Promise<string> {
  const graph = g ?? (await loadRelationGraph())
  const lines = [
    `# 关系族谱`,
    `更新: ${graph.updatedAt ?? '—'}`,
    '',
    '## 节点',
    ...Object.entries(graph.nodes).map(
      ([id, n]) => `- ${id} (${n.type}) ${n.name ?? ''}`
    ),
    '',
    '## 关系边',
    ...graph.edges.map(
      (e) =>
        `- \`${e.id}\` [${e.status}] ${e.from} --${e.kind}${e.label ? '/' + e.label : ''}--> ${e.to}`
    )
  ]
  return lines.join('\n')
}

export async function exportGenealogyMd(): Promise<string> {
  const io = getProjectIO()
  const path = 'state/relation_graph.md'
  await io.writeFile(path, await formatGenealogyMd())
  return path
}

/** 血缘冲突：互为对方「父/母」类标签双向冲突粗检 */
export function validateRelationGraph(g: RelationGraph): string[] {
  const issues: string[] = []
  const blood = g.edges.filter((e) => e.kind === 'blood' && e.status === 'active')
  for (const a of blood) {
    for (const b of blood) {
      if (a.id === b.id) continue
      if (a.from === b.to && a.to === b.from) {
        const la = (a.label ?? '').toLowerCase()
        const lb = (b.label ?? '').toLowerCase()
        if (
          (/父|母|爹|娘/.test(la) && /父|母|爹|娘/.test(lb)) ||
          (la.includes('parent') && lb.includes('parent'))
        ) {
          issues.push(`血缘冲突: ${a.from}<->${a.to} 双方均标父母向`)
        }
      }
    }
  }
  return issues
}