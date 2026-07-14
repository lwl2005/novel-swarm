/**
 * 15 维事实快照 — 异步 IO 版（shared）。
 *
 * 所有磁盘读写经 IProjectIO（注入），桌面/手机共享。
 * 原同步版在 src/main/services/continuity/snapshot.ts（桌面 registry 现仍用之，零改动）。
 */

import { emptyFactSnapshot, type ChapterChanges, type FactSnapshot } from './types'
import { getProjectIO } from '../services/projectIO'
import {
  markOverdueForeshadows,
  SNAPSHOT_MILESTONES_KEEP,
  SNAPSHOT_PLOT_NODES_KEEP,
  SNAPSHOT_SUMMARY_KEEP,
  SNAPSHOT_TIMELINE_KEEP
} from './policy'

export const FACT_SNAPSHOT_PATH = 'state/fact_snapshot.yaml'
export const HARD_RULES_PATH = 'settings/hard_rules.md'

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** 规范化读盘：缺字段补默认，兼容旧项目 */
export function normalizeSnapshot(raw: unknown): FactSnapshot {
  const base = emptyFactSnapshot()
  const r = asRecord(raw)
  return {
    version: 1,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : undefined,
    lastChapterId: typeof r.lastChapterId === 'string' ? r.lastChapterId : undefined,
    characters: asRecord(r.characters) as FactSnapshot['characters'],
    conflicts: asRecord(r.conflicts) as FactSnapshot['conflicts'],
    foreshadowing: asRecord(r.foreshadowing) as FactSnapshot['foreshadowing'],
    plotNodes: Array.isArray(r.plotNodes) ? (r.plotNodes as FactSnapshot['plotNodes']) : [],
    locations: asRecord(r.locations) as FactSnapshot['locations'],
    factions: asRecord(r.factions) as FactSnapshot['factions'],
    timeline: Array.isArray(r.timeline) ? (r.timeline as FactSnapshot['timeline']) : [],
    items: asRecord(r.items) as FactSnapshot['items'],
    hardRules: Array.isArray(r.hardRules) ? (r.hardRules as string[]) : [],
    locationTraits: asRecord(r.locationTraits) as FactSnapshot['locationTraits'],
    secrets: asRecord(r.secrets) as FactSnapshot['secrets'],
    oaths: asRecord(r.oaths) as FactSnapshot['oaths'],
    deadlines: asRecord(r.deadlines) as FactSnapshot['deadlines'],
    milestones: Array.isArray(r.milestones) ? (r.milestones as FactSnapshot['milestones']) : [],
    chapterSummaries: Array.isArray(r.chapterSummaries)
      ? (r.chapterSummaries as FactSnapshot['chapterSummaries'])
      : []
  }
}

export async function loadFactSnapshot(): Promise<FactSnapshot> {
  const io = getProjectIO()
  try {
    const raw = await io.readYaml<unknown>(FACT_SNAPSHOT_PATH)
    if (raw && typeof raw === 'object' && Object.keys(asRecord(raw)).length > 0) {
      return normalizeSnapshot(raw)
    }
  } catch {
    /* migrate below */
  }
  return migrateFromLegacyState()
}

async function migrateFromLegacyState(): Promise<FactSnapshot> {
  const io = getProjectIO()
  const snap = emptyFactSnapshot()
  try {
    const cs = await io.readYaml<{ characters?: Record<string, unknown> }>('state/character_state.yaml')
    if (cs.characters) {
      for (const [id, v] of Object.entries(cs.characters)) {
        const o = asRecord(v)
        snap.characters[id] = {
          name: String(o.name ?? id),
          realm: o.realm != null ? String(o.realm) : o.level != null ? String(o.level) : undefined,
          psychology: o.psychology != null ? String(o.psychology) : o.status != null ? String(o.status) : undefined,
          location: o.location != null ? String(o.location) : undefined,
          lastEvent: o.lastEvent != null ? String(o.lastEvent) : undefined,
          ...o
        }
      }
    }
  } catch {
    /* empty */
  }
  try {
    const pt = await io.readYaml<{ threads?: Array<Record<string, unknown>> }>('state/plot_threads.yaml')
    const threads = Array.isArray(pt.threads) ? pt.threads : []
    for (const t of threads) {
      const id = String(t.id ?? t.name ?? `thread-${Object.keys(snap.foreshadowing).length + 1}`)
      const st = String(t.status ?? 'active').toLowerCase()
      snap.foreshadowing[id] = {
        id,
        title: String(t.title ?? t.name ?? id),
        status:
          st.includes('pay') || st.includes('收')
            ? 'payoff'
            : st.includes('setup') || st.includes('埋')
              ? 'setup'
              : 'active',
        summary: t.summary != null ? String(t.summary) : t.desc != null ? String(t.desc) : undefined,
        tier: (t.tier as 1 | 2 | 3) || 2
      }
    }
  } catch {
    /* empty */
  }
  try {
    const cont = await io.readYaml<{
      timeline?: FactSnapshot['timeline']
      locations?: unknown
      relations?: unknown
    }>('state/continuity.yaml')
    if (Array.isArray(cont.timeline)) snap.timeline = cont.timeline
  } catch {
    /* empty */
  }
  try {
    const rules = await io.readFile(HARD_RULES_PATH)
    snap.hardRules = rules
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*#\s\d.]+/, '').trim())
      .filter((l) => l.length > 2 && !l.startsWith('>'))
  } catch {
    /* empty */
  }
  return snap
}

export async function saveFactSnapshot(snap: FactSnapshot): Promise<string[]> {
  const io = getProjectIO()
  const next: FactSnapshot = {
    ...snap,
    version: 1,
    updatedAt: new Date().toISOString()
  }
  await io.writeYaml(FACT_SNAPSHOT_PATH, next)

  // 兼容旧看板：同步精简视图
  const characters: Record<string, unknown> = {}
  for (const [id, c] of Object.entries(next.characters)) {
    characters[id] = {
      name: c.name ?? id,
      realm: c.realm,
      location: c.location,
      psychology: c.psychology,
      abilities: c.abilities,
      lastEvent: c.lastEvent
    }
  }
  await io.writeYaml('state/character_state.yaml', { characters })

  const threads = Object.values(next.foreshadowing).map((f) => ({
    id: f.id,
    title: f.title,
    status: f.status,
    tier: f.tier,
    summary: f.summary,
    chapterSetup: f.chapterSetup,
    chapterPayoff: f.chapterPayoff
  }))
  await io.writeYaml('state/plot_threads.yaml', { threads })

  await io.writeYaml('state/continuity.yaml', {
    timeline: next.timeline,
    locations: Object.keys(next.locations),
    lastChapterId: next.lastChapterId,
    updatedAt: next.updatedAt
  })

  return [
    FACT_SNAPSHOT_PATH,
    'state/character_state.yaml',
    'state/plot_threads.yaml',
    'state/continuity.yaml'
  ]
}

export async function ensureFactSnapshotFile(): Promise<void> {
  const io = getProjectIO()
  try {
    await io.readFile(FACT_SNAPSHOT_PATH)
  } catch {
    const migrated = await migrateFromLegacyState()
    await saveFactSnapshot(migrated)
  }
}

/** 应用 12 类 CHANGES → 新快照（纯函数，同步） */
export function applyChanges(
  prev: FactSnapshot,
  changes: ChapterChanges,
  chapterId: string
): FactSnapshot {
  const snap: FactSnapshot = JSON.parse(JSON.stringify(prev)) as FactSnapshot
  snap.lastChapterId = chapterId

  for (const ch of changes.character_state ?? []) {
    const id = ch.id
    const cur = snap.characters[id] ?? { name: ch.name ?? id }
    const abilities = new Set(cur.abilities ?? [])
    for (const a of ch.add_abilities ?? []) abilities.add(a)
    for (const a of ch.remove_abilities ?? []) abilities.delete(a)
    snap.characters[id] = {
      ...cur,
      name: ch.name ?? cur.name ?? id,
      realm: ch.realm ?? cur.realm,
      psychology: ch.psychology ?? cur.psychology,
      lastEvent: ch.last_event ?? cur.lastEvent,
      abilities: [...abilities],
      relations: { ...(cur.relations ?? {}), ...(ch.relations ?? {}) },
      appearance: ch.appearance ? { ...(cur.appearance ?? {}), ...ch.appearance } : cur.appearance,
      traits: ch.traits ?? cur.traits
    }
  }

  for (const c of changes.conflict_progress ?? []) {
    const cur = snap.conflicts[c.id] ?? { id: c.id }
    snap.conflicts[c.id] = {
      ...cur,
      id: c.id,
      title: c.title ?? cur.title,
      status: c.status ?? cur.status,
      progress: c.progress ?? cur.progress,
      lastEvent: c.event ?? cur.lastEvent
    }
  }

  for (const n of changes.plot_nodes ?? []) {
    snap.plotNodes.push({ ...n, chapterId: n.chapterId ?? chapterId })
  }

  for (const f of changes.foreshadowing ?? []) {
    const cur = snap.foreshadowing[f.id] ?? { id: f.id, status: 'setup' as const }
    if (f.action === 'setup') {
      snap.foreshadowing[f.id] = {
        ...cur,
        id: f.id,
        title: f.title ?? cur.title,
        tier: f.tier ?? cur.tier ?? 2,
        status: 'setup',
        chapterSetup: chapterId,
        summary: f.summary ?? cur.summary
      }
    } else if (f.action === 'payoff') {
      snap.foreshadowing[f.id] = {
        ...cur,
        id: f.id,
        title: f.title ?? cur.title,
        status: 'payoff',
        chapterPayoff: chapterId,
        summary: f.summary ?? cur.summary
      }
    } else {
      snap.foreshadowing[f.id] = {
        ...cur,
        id: f.id,
        title: f.title ?? cur.title,
        status: 'active',
        summary: f.summary ?? cur.summary
      }
    }
  }

  for (const loc of changes.location_state ?? []) {
    const cur = snap.locations[loc.id] ?? {}
    snap.locations[loc.id] = {
      ...cur,
      name: loc.name ?? cur.name ?? loc.id,
      status: loc.status ?? cur.status,
      lastEvent: loc.event ?? cur.lastEvent
    }
  }

  for (const fac of changes.faction_state ?? []) {
    const cur = snap.factions[fac.id] ?? {}
    snap.factions[fac.id] = {
      ...cur,
      name: fac.name ?? cur.name ?? fac.id,
      status: fac.status ?? cur.status,
      lastEvent: fac.event ?? cur.lastEvent
    }
  }

  if (changes.time_advance) {
    snap.timeline.push({
      chapterId,
      period: changes.time_advance.period,
      elapsed: changes.time_advance.elapsed,
      event: changes.time_advance.event
    })
  }

  for (const m of changes.character_move ?? []) {
    const cur = snap.characters[m.id] ?? { name: m.id }
    snap.characters[m.id] = { ...cur, location: m.to }
  }

  for (const it of changes.item_transfer ?? []) {
    const id = it.id ?? it.name
    const cur = snap.items[id] ?? { name: it.name }
    snap.items[id] = {
      ...cur,
      name: it.name ?? cur.name,
      holder: it.to ?? cur.holder,
      status: it.status ?? cur.status
    }
  }

  for (const s of changes.secret_reveal ?? []) {
    const cur = snap.secrets[s.id] ?? { id: s.id, knownBy: [] }
    const known = new Set([...(cur.knownBy ?? []), ...(s.new_knowers ?? [])])
    snap.secrets[s.id] = {
      ...cur,
      id: s.id,
      title: s.title ?? cur.title,
      knownBy: [...known],
      status: s.status ?? cur.status ?? 'partially_revealed'
    }
  }

  for (const o of changes.oath_change ?? []) {
    const cur = snap.oaths[o.id] ?? { id: o.id }
    snap.oaths[o.id] = {
      ...cur,
      id: o.id,
      parties: o.parties ?? cur.parties,
      terms: o.terms ?? cur.terms,
      consequence: o.consequence ?? cur.consequence,
      status: o.status ?? o.action ?? cur.status
    }
  }

  for (const d of changes.deadline_change ?? []) {
    const cur = snap.deadlines[d.id] ?? { id: d.id }
    snap.deadlines[d.id] = {
      ...cur,
      id: d.id,
      title: d.title ?? cur.title,
      trigger: d.trigger ?? cur.trigger,
      deadline: d.deadline ?? cur.deadline,
      status: d.status ?? d.action ?? cur.status
    }
  }

  const summary =
    changes.chapter_summary?.trim() ||
    `第 ${chapterId} 章状态已回写（${(changes.character_state ?? []).length} 角色变更）`
  snap.chapterSummaries = [
    ...snap.chapterSummaries.filter((x) => x.chapterId !== chapterId),
    { chapterId, summary }
  ].slice(-SNAPSHOT_SUMMARY_KEEP)

  if (changes.milestone?.title) {
    snap.milestones.push({
      chapterId,
      title: changes.milestone.title,
      summary: changes.milestone.summary,
      tags: changes.milestone.tags
    })
  }

  // 5000 章级：截断增长型数组，完整历史在章摘要/卷摘要磁盘层
  snap.plotNodes = (snap.plotNodes ?? []).slice(-SNAPSHOT_PLOT_NODES_KEEP)
  snap.timeline = (snap.timeline ?? []).slice(-SNAPSHOT_TIMELINE_KEEP)
  snap.milestones = (snap.milestones ?? []).slice(-SNAPSHOT_MILESTONES_KEEP)

  // 伏笔超时标记：统一阈值见 policy.ts
  const curN = (() => {
    const m = chapterId.match(/(\d+)/)
    return m ? parseInt(m[1], 10) : 0
  })()
  if (curN > 0) {
    markOverdueForeshadows(snap.foreshadowing, curN)
  }

  return snap
}

/** 从 characters/ 扫描已登记角色 id */
export async function listRegisteredCharacterIds(): Promise<string[]> {
  const io = getProjectIO()
  try {
    const list = await io.listDir('characters')
    return list
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.replace(/\.md$/i, ''))
  } catch {
    return []
  }
}

export async function listRegisteredSettingIds(): Promise<string[]> {
  const io = getProjectIO()
  try {
    const list = await io.listDir('settings')
    return list
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.replace(/\.md$/i, ''))
  } catch {
    return []
  }
}

export function formatSnapshotBrief(snap: FactSnapshot, maxChars = 6000): string {
  // 与桌面版完全一致（纯函数）
  const foresActive = Object.values(snap.foreshadowing).filter((f) => f.status !== 'payoff')
  const foresPayoff = Object.values(snap.foreshadowing)
    .filter((f) => f.status === 'payoff')
    .slice(-8)
  const foresShow = [...foresActive.slice(0, 36), ...foresPayoff]
  const charEntries = Object.entries(snap.characters)
  const charShow =
    charEntries.length <= 48
      ? charEntries
      : [
          ...charEntries
            .filter(([, c]) => c.lastEvent || c.realm || c.location)
            .slice(-40),
          ...charEntries.slice(-8)
        ]
          .filter((row, i, arr) => arr.findIndex((x) => x[0] === row[0]) === i)
          .slice(0, 48)

  const lines: string[] = [
    `# 事实快照 v${snap.version}`,
    `更新: ${snap.updatedAt ?? '—'} | 上章: ${snap.lastChapterId ?? '无'}`,
    charEntries.length > charShow.length
      ? `角色展示 ${charShow.length}/${charEntries.length}（完整见 state/fact_snapshot.yaml）`
      : '',
    '',
    '## 角色',
    ...charShow.map(([id, c]) => {
      const ab = (c.abilities ?? []).join('、') || '—'
      return `- ${id}(${c.name ?? id}): 境界=${c.realm ?? '—'} 位置=${c.location ?? '—'} 心境=${c.psychology ?? '—'} 能力=${ab}`
    }),
    '',
    '## 伏笔',
    ...(foresShow.length
      ? foresShow.map(
          (f) =>
            `- [${f.tier ?? '?'}] ${f.id} ${f.title ?? ''} status=${f.status} ${f.summary ?? ''}`
        )
      : ['- （无）']),
    foresActive.length > 36
      ? `- …另有 ${foresActive.length - 36} 条活跃伏笔未展示，用 get_open_threads / retrieve`
      : '',
    '',
    '## 冲突',
    ...Object.entries(snap.conflicts)
      .filter(([, c]) => c.status !== 'resolved' && c.status !== '结束')
      .slice(0, 24)
      .map(
        ([id, c]) => `- ${id}: ${c.status ?? '—'} ${c.progress ?? ''} ${c.lastEvent ?? ''}`
      ),
    '',
    '## 硬约束',
    ...(snap.hardRules.length ? snap.hardRules.map((r) => `- ${r}`) : ['- （无）']),
    '',
    '## 时间线(近)',
    ...snap.timeline.slice(-20).map((t) => {
      const span = [t.period, t.elapsed].filter(Boolean).join(' / ') || '（未标跨度）'
      return `- ${t.chapterId ?? '?'}: [${span}] ${t.event ?? ''}`
    }),
    '',
    '## 物品',
    ...Object.entries(snap.items)
      .slice(-30)
      .map(([id, it]) => `- ${id}: 持有=${it.holder ?? '—'} 状态=${it.status ?? '—'}`),
    '',
    '## 秘密/誓约/截止',
    ...Object.entries(snap.secrets)
      .slice(-20)
      .map(
        ([id, s]) =>
          `- 密 ${id}: ${s.status ?? 'hidden'} 知情人=${(s.knownBy ?? []).join(',') || '无'}`
      ),
    ...Object.entries(snap.oaths)
      .slice(-16)
      .map(([id, o]) => `- 誓 ${id}: ${o.status ?? '—'} ${o.terms ?? ''}`),
    ...Object.entries(snap.deadlines)
      .filter(([, d]) => d.status !== 'done' && d.status !== 'resolved')
      .slice(0, 16)
      .map(([id, d]) => `- 截 ${id}: ${d.deadline ?? '—'} ${d.status ?? '—'}`)
  ]
  const text = lines.filter(Boolean).join('\n')
  return text.length > maxChars ? text.slice(0, maxChars) + '\n…(截断)' : text
}