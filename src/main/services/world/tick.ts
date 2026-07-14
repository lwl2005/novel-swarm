/**
 * 轻量世界 tick：离屏事件 + 主角可见投影
 * 不做完整 OCEAN / 信息传播图。
 */

import { readYaml, writeYaml, writeProjectFile } from '../projectService'
import { loadFactSnapshot } from '../continuity/snapshot'

export const WORLD_TICK_PATH = 'state/world_tick.yaml'

export type WorldEvent = {
  id: string
  text: string
  visibility: 'visible' | 'hidden'
  actors?: string[]
  place?: string
}

export type WorldTickState = {
  version: 1
  updatedAt: string
  clock?: string
  lastChapterId?: string
  factions?: Record<string, string>
  places?: Record<string, string>
  offstage?: Record<string, string>
  lastDelta?: WorldEvent[]
  protagonistVisible?: string[]
  hidden?: string[]
}

function nowIso(): string {
  return new Date().toISOString()
}

function empty(): WorldTickState {
  return {
    version: 1,
    updatedAt: nowIso(),
    factions: {},
    places: {},
    offstage: {},
    lastDelta: [],
    protagonistVisible: [],
    hidden: []
  }
}

export function loadWorldTick(): WorldTickState {
  try {
    const raw = readYaml<Partial<WorldTickState>>(WORLD_TICK_PATH)
    if (!raw || raw.version !== 1) return empty()
    return {
      ...empty(),
      ...raw,
      version: 1,
      updatedAt: String(raw.updatedAt ?? nowIso())
    }
  } catch {
    return empty()
  }
}

export function saveWorldTick(s: WorldTickState): string {
  const next = { ...s, version: 1 as const, updatedAt: nowIso() }
  writeYaml(WORLD_TICK_PATH, next)
  return WORLD_TICK_PATH
}

/**
 * 规则向 tick：从快照抽势力/地点/未出场角色，生成 3～8 条离屏事件。
 * optionalLlmEvents 可并入（由 agent 生成后传入）。
 */
export function simulateWorldTick(input: {
  chapterId: string
  llmEvents?: Array<{ text: string; visibility?: 'visible' | 'hidden'; actors?: string[] }>
}): { state: WorldTickState; filesChanged: string[]; text: string } {
  const snap = loadFactSnapshot()
  const prev = loadWorldTick()
  const chapterId = input.chapterId
  const events: WorldEvent[] = []
  let n = 0
  const push = (text: string, visibility: 'visible' | 'hidden', actors?: string[], place?: string) => {
    if (events.length >= 8) return
    n++
    events.push({
      id: `e${n}`,
      text,
      visibility,
      actors,
      place
    })
  }

  // 势力暗流
  const factions = Object.entries(snap.factions ?? {}).slice(0, 6)
  for (const [id, f] of factions) {
    const st = typeof f === 'object' && f && 'status' in f ? String((f as { status?: string }).status ?? '') : ''
    push(
      `势力「${id}」离屏推进：${st || '布局/集结/试探'}（本章主角未必立刻知情）`,
      Math.random() > 0.45 ? 'hidden' : 'visible',
      [id]
    )
    if (events.length >= 5) break
  }

  // 地点
  const locs = Object.entries(snap.locations ?? {}).slice(0, 4)
  for (const [id] of locs) {
    push(`地点「${id}」氛围变化：人流/戒备/流言之一有变`, 'visible', undefined, id)
    if (events.length >= 6) break
  }

  // 未在近章摘要点名的角色
  const recentText = snap.chapterSummaries
    .slice(-3)
    .map((s) => s.summary)
    .join(' ')
  for (const [id, c] of Object.entries(snap.characters).slice(0, 20)) {
    const name = c.name ?? id
    if (recentText.includes(name) || recentText.includes(id)) continue
    push(
      `角色「${name}」在场外：${c.lastEvent || c.location || '行踪不明'}，目标压力上升`,
      'hidden',
      [id]
    )
    if (events.length >= 8) break
  }

  // LLM 补充
  for (const e of input.llmEvents ?? []) {
    if (events.length >= 8) break
    n++
    events.push({
      id: `e${n}`,
      text: e.text,
      visibility: e.visibility === 'visible' ? 'visible' : 'hidden',
      actors: e.actors
    })
  }

  if (!events.length) {
    push('世界时钟空转：无明显离屏大事件，日常张力维持', 'visible')
  }

  const visible = events.filter((e) => e.visibility === 'visible').map((e) => e.text)
  const hidden = events.filter((e) => e.visibility === 'hidden').map((e) => e.text)

  const state: WorldTickState = {
    version: 1,
    updatedAt: nowIso(),
    clock: prev.clock || snap.timeline?.at(-1)?.period || '故事内时间',
    lastChapterId: chapterId,
    factions: { ...prev.factions },
    places: { ...prev.places },
    offstage: { ...prev.offstage },
    lastDelta: events,
    protagonistVisible: visible,
    hidden
  }

  // 回写简单状态行
  for (const [id, f] of factions) {
    state.factions![id] = `updated@${chapterId}`
    void f
  }

  const path = saveWorldTick(state)
  const packPath = 'state/world_tick_current.md'
  const md = [
    `# 世界 tick @ ${chapterId}`,
    `clock: ${state.clock}`,
    '',
    '## 主角可见（可写进正文/旁白）',
    ...visible.map((t) => `- ${t}`),
    '',
    '## 隐藏（禁止主角心理/旁白剧透，除非合法传播）',
    ...hidden.map((t) => `- ${t}`),
    '',
    '规则：正文只能用可见事实；隐藏事件只影响后续世界，不得提前泄露。'
  ].join('\n')
  writeProjectFile(packPath, md)

  return {
    state,
    filesChanged: [path, packPath],
    text: md
  }
}

export function packWorldTickContext(chapterId?: string): string {
  const s = loadWorldTick()
  if (!s.lastDelta?.length && !s.protagonistVisible?.length) {
    return '## 离屏世界\n（尚未 simulate_world_tick；可选开启）'
  }
  return [
    `## 离屏世界 tick${chapterId ? `（本章 ${chapterId}）` : ''}`,
    `clock: ${s.clock ?? '—'} last: ${s.lastChapterId ?? '—'}`,
    '### 主角可见',
    ...(s.protagonistVisible?.length
      ? s.protagonistVisible.map((t) => `- ${t}`)
      : ['- （无）']),
    '### 隐藏（禁剧透）',
    ...(s.hidden?.length ? s.hidden.map((t) => `- ${t}`) : ['- （无）'])
  ].join('\n')
}