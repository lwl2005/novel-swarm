/**
 * 可进化 Skill 引擎 — 异步 IO 版（shared）。
 *
 * 磁盘读写全部经 IProjectIO（注入）；LLM 调用经 SkillHost.chatComplete 注入。
 * 桌面端和手机端共享同一份业务逻辑。
 *
 * 磁盘布局（与桌面同步版完全一致）：
 *   agent/skills/catalog.yaml        — 索引
 *   agent/skills/library/{id}/SKILL.md   — 技能正文
 *   agent/skills/library/{id}/meta.yaml  — 元数据
 *   agent/skills/library/{id}/history/   — 版本快照
 *   agent/skills/feedback/               — 评价/门禁反馈
 *
 * 注意：桌面端用 YAML，手机端用 JSON。IProjectIO.readYaml/writeYaml 已抽象此差异。
 */

import type {
  SkillCatalogEntry,
  SkillHistoryEntry,
  SkillMeta,
  SkillPack,
  SkillRecordView,
  SkillStatus,
  SkillMetrics,
  SkillOpResult
} from '@shared/electron-api'
import { getProjectIO } from '../services/projectIO'
import {
  getSkillHost,
  type BuiltinSkillTemplate,
  type SkillMatchBoost
} from './skillsHost'

// ── 常量 ────────────────────────────────────────────────────────

export const SKILLS_ROOT = 'agent/skills'
export const SKILLS_CATALOG = `${SKILLS_ROOT}/catalog.yaml`
export const SKILLS_LIBRARY = `${SKILLS_ROOT}/library`
export const SKILLS_FEEDBACK = `${SKILLS_ROOT}/feedback`

const MAX_SKILL_BODY = 12_000
const MAX_EVOLVE_BODY = 8000

// ── 内部类型 ────────────────────────────────────────────────────

export type SkillCatalog = {
  version: 1
  updatedAt?: string
  skills: SkillCatalogEntry[]
}

export type SkillRecord = {
  meta: SkillMeta
  body: string
  dir: string
}

// ── 纯函数 ───────────────────────────────────────────────────────

function nowIso(): string {
  return new Date().toISOString()
}

function safeId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

function skillDir(id: string): string {
  return `${SKILLS_LIBRARY}/${id}`
}

function skillMdPath(id: string): string {
  return `${skillDir(id)}/SKILL.md`
}

function skillMetaPath(id: string): string {
  return `${skillDir(id)}/meta.yaml`
}

function emptyMetrics(): SkillMetrics {
  return { invokeCount: 0, userThumbsDown: 0, userThumbsUp: 0 }
}

function emptyCatalog(): SkillCatalog {
  return { version: 1, skills: [] }
}

function normalizeMeta(raw: Partial<SkillMeta>, id: string): SkillMeta {
  const m = raw.metrics ?? emptyMetrics()
  return {
    id,
    title: String(raw.title ?? id),
    version: Number(raw.version) || 1,
    status: (raw.status as SkillStatus) || 'active',
    createdAt: String(raw.createdAt ?? nowIso()),
    updatedAt: String(raw.updatedAt ?? nowIso()),
    source: (raw.source as SkillMeta['source']) || 'user',
    parentVersion: raw.parentVersion != null ? Number(raw.parentVersion) : undefined,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    when: String(raw.when ?? ''),
    metrics: {
      invokeCount: Number(m.invokeCount) || 0,
      lastInvokedAt: m.lastInvokedAt,
      avgScoreDelta: m.avgScoreDelta != null ? Number(m.avgScoreDelta) : undefined,
      gateFailRate: m.gateFailRate != null ? Number(m.gateFailRate) : undefined,
      userThumbsDown: Number(m.userThumbsDown) || 0,
      userThumbsUp: Number(m.userThumbsUp) || 0
    },
    staleness: {
      lastEvolvedChapter: raw.staleness?.lastEvolvedChapter,
      maxIdleChapters: Number(raw.staleness?.maxIdleChapters) || 100
    }
  }
}

function validateSkillBody(body: string): string | null {
  const t = body.trim()
  if (t.length < 80) return 'SKILL 正文过短（至少约 80 字可执行规程）'
  if (t.length > MAX_SKILL_BODY) return `SKILL 正文过长（>${MAX_SKILL_BODY}）`
  const steps = (t.match(/^\s*[-*\d.]+\s+/gm) ?? []).length
  if (steps < 3) return 'SKILL 须含至少 3 条可执行步骤（列表项）'
  return null
}

function extractEvolvedBody(raw: string): string {
  let t = raw.trim()
  const fence = t.match(/```(?:markdown|md)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  return t
}

// ── IO 层（异步） ────────────────────────────────────────────────
// 磁盘布局：优先 yaml（桌面标准）；兼容手机旧版 catalog.json / meta.json

const SKILLS_CATALOG_JSON = `${SKILLS_ROOT}/catalog.json`

function skillMetaJsonPath(id: string): string {
  return `${skillDir(id)}/meta.json`
}

export async function loadCatalog(): Promise<SkillCatalog> {
  const io = getProjectIO()
  // 1) yaml 主路径 2) 手机旧 json
  for (const path of [SKILLS_CATALOG, SKILLS_CATALOG_JSON]) {
    try {
      if (!(await io.exists(path))) continue
      const raw = await io.readYaml<Partial<SkillCatalog>>(path)
      if (raw && Array.isArray(raw.skills)) {
        return {
          version: 1,
          updatedAt: raw.updatedAt,
          skills: raw.skills.filter((s) => s && s.id) as SkillCatalogEntry[]
        }
      }
    } catch {
      /* try next */
    }
  }
  return emptyCatalog()
}

export async function saveCatalog(cat: SkillCatalog): Promise<string> {
  const io = getProjectIO()
  const next: SkillCatalog = {
    version: 1,
    updatedAt: nowIso(),
    skills: cat.skills
  }
  // 统一写 yaml；若存在旧 json 则同步一份，避免半迁移状态
  await io.writeYaml(SKILLS_CATALOG, next)
  try {
    if (await io.exists(SKILLS_CATALOG_JSON)) {
      await io.writeFile(SKILLS_CATALOG_JSON, JSON.stringify(next, null, 2))
    }
  } catch {
    /* optional mirror */
  }
  return SKILLS_CATALOG
}

async function syncCatalogEntry(meta: SkillMeta): Promise<void> {
  const cat = await loadCatalog()
  const entry: SkillCatalogEntry = {
    id: meta.id,
    version: meta.version,
    status: meta.status,
    tags: meta.tags,
    path: skillDir(meta.id),
    title: meta.title,
    when: meta.when,
    source: meta.source,
    metrics: {
      invokeCount: meta.metrics.invokeCount,
      lastInvokedAt: meta.metrics.lastInvokedAt,
      gateFailRate: meta.metrics.gateFailRate,
      avgScoreDelta: meta.metrics.avgScoreDelta,
      userThumbsDown: meta.metrics.userThumbsDown,
      userThumbsUp: meta.metrics.userThumbsUp
    }
  }
  const others = cat.skills.filter((s) => s.id !== meta.id)
  await saveCatalog({ version: 1, skills: [...others, entry] })
}

export async function loadSkillMeta(id: string): Promise<SkillMeta | null> {
  const io = getProjectIO()
  const sid = safeId(id)
  if (!sid) return null
  for (const path of [skillMetaPath(sid), skillMetaJsonPath(sid)]) {
    try {
      if (!(await io.exists(path))) continue
      const raw = await io.readYaml<Partial<SkillMeta>>(path)
      if (!raw) continue
      // json 旧文件可能缺 id 字段，用路径 id 兜底
      return normalizeMeta({ ...raw, id: raw.id || sid }, sid)
    } catch {
      /* try next */
    }
  }
  return null
}

export async function saveSkillMeta(meta: SkillMeta): Promise<string> {
  const io = getProjectIO()
  const path = skillMetaPath(meta.id)
  await io.writeYaml(path, meta)
  // 旧 json 存在时同步镜像，避免双源分叉
  try {
    const jsonPath = skillMetaJsonPath(meta.id)
    if (await io.exists(jsonPath)) {
      await io.writeFile(jsonPath, JSON.stringify(meta, null, 2))
    }
  } catch {
    /* optional */
  }
  await syncCatalogEntry(meta)
  return path
}

export async function readSkillBody(id: string): Promise<string> {
  const io = getProjectIO()
  const sid = safeId(id)
  try {
    return await io.readFile(skillMdPath(sid))
  } catch {
    return ''
  }
}

export async function writeSkillBody(id: string, body: string): Promise<string> {
  const io = getProjectIO()
  const sid = safeId(id)
  const path = skillMdPath(sid)
  await io.writeFile(path, body)
  return path
}

export async function getSkill(id: string): Promise<SkillRecord | null> {
  const meta = await loadSkillMeta(id)
  if (!meta) return null
  const body = await readSkillBody(meta.id)
  return { meta, body, dir: skillDir(meta.id) }
}

// ── 列表 / 搜索 ──────────────────────────────────────────────────

export async function listSkills(filter?: {
  status?: SkillStatus | SkillStatus[]
  tag?: string
  query?: string
}): Promise<SkillCatalogEntry[]> {
  await ensureSkillsBootstrap()
  let list = (await loadCatalog()).skills
  if (filter?.status) {
    const set = new Set(Array.isArray(filter.status) ? filter.status : [filter.status])
    list = list.filter((s) => set.has(s.status))
  }
  if (filter?.tag) {
    const t = filter.tag.toLowerCase()
    list = list.filter((s) => (s.tags ?? []).some((x) => x.toLowerCase() === t))
  }
  if (filter?.query) {
    const q = filter.query.toLowerCase()
    list = list.filter(
      (s) =>
        s.id.includes(q) ||
        (s.title ?? '').toLowerCase().includes(q) ||
        (s.when ?? '').toLowerCase().includes(q) ||
        (s.tags ?? []).some((t) => t.toLowerCase().includes(q))
    )
  }
  return list.sort((a, b) => a.id.localeCompare(b.id, 'zh'))
}

// ── 意图匹配（纯逻辑 + IO 混合） ──────────────────────────────────

export async function matchSkills(
  intent: string,
  topK = 3
): Promise<Array<SkillCatalogEntry & { score: number }>> {
  await ensureSkillsBootstrap()
  const host = getSkillHost()
  const boosts: SkillMatchBoost[] = host.getMatchBoosts()
  const q = intent.toLowerCase()
  const tokens = q.split(/[\s,，、/|]+/).filter((t) => t.length >= 2)
  const active = await listSkills({ status: 'active' })
  const scored = active.map((s) => {
    let score = 0
    const hay = `${s.id} ${s.title ?? ''} ${s.when ?? ''} ${(s.tags ?? []).join(' ')}`.toLowerCase()
    if (hay.includes(q)) score += 5
    for (const t of tokens) {
      if (hay.includes(t)) score += 2
      if ((s.tags ?? []).some((tag) => tag.toLowerCase().includes(t))) score += 3
    }
    // id 硬编码加权（桌面核心技能）
    if (s.id === 'chapter-cycle' && /写章|单章|commit|闭环/.test(q)) score += 4
    if (s.id === 'continuous-write' && /连写|多章|batch/.test(q)) score += 4
    if (s.id === 'relation-genealogy' && /关系|族谱|genealogy|血缘/.test(q)) score += 4
    if (s.id === 'foreshadow-ledger' && /伏笔|回收|开放线/.test(q)) score += 4
    if (s.id === 'style-hook' && /钩子|衔接|开头|章末/.test(q)) score += 4
    if (s.id === 'checkpoint-resume' && /断点|恢复|续写/.test(q)) score += 4
    if (s.id === 'timeline-spine' && /时间线|年表|时间|纪年|timeline/.test(q)) score += 4
    if (s.id === 'dialogue-voice' && /对白|对话|口吻|声线|人设说话/.test(q)) score += 4
    if (s.id === 'tension-pacing' && /节奏|张力|爽点|拖沓|高潮/.test(q)) score += 4
    if (s.id === 'character-arc' && /人物弧|成长|性格变化|角色弧/.test(q)) score += 4
    if (s.id === 'world-rule-lock' && /世界观|铁律|力量体系|设定锁/.test(q)) score += 4
    if (s.id === 'scene-beats' && /场次|节拍|场景|分场/.test(q)) score += 4
    if (s.id === 'anti-ai-style' && /降AI|去AI|机器感|模板句|水字|AI味/.test(q)) score += 4
    if (s.id === 'meme-fusion' && /热梗|融梗|梗|热搜|蹭热/.test(q)) score += 4
    if (s.id === 'rank-scan-open' && /扫榜|选题|什么火|排行榜|题材公式|开书卖点/.test(q))
      score += 5
    if (s.id === 'core-play-stage' && /核心玩法|舞台路线|商业卖点|前30章|stage_roadmap|core_play/.test(q))
      score += 5
    if (s.id === 'craft-hooks' && /钩子|章末|章首|悬念收尾|hook/.test(q)) score += 5
    if (s.id === 'golden-three' && /黄金三章|开篇设计|前三章|开书检查/.test(q)) score += 5
    if (s.id === 'payoff-rotate' && /爽点|打脸轮换|装逼节奏|payoff/.test(q)) score += 5
    if (s.id === 'climax-five' && /高潮五步|假胜|单元高潮|蓄能崩解/.test(q)) score += 5
    if (s.id === 'craft-dialogue' && /对白模式|压制对白|心死|台词|对话模式/.test(q)) score += 5
    if (s.id === 'craft-reversal' && /反转|身份反转|视角反转|动机反转/.test(q)) score += 5
    if (s.id === 'craft-emotion' && /情绪三板斧|羁绊|虐心|余韵|情感撕裂/.test(q)) score += 5
    if (s.id === 'craft-suspense' && /悬念分级|悬念强度|大悬念/.test(q)) score += 5
    if (s.id === 'craft-quality' && /写前质检|质量清单|质检/.test(q)) score += 5
    if (s.id === 'pipeline-audit' && /流程冲突|冲突审计|工具打架|融合检查/.test(q)) score += 6
    // 宿主加权（oh-story 蒸馏包等）
    for (const b of boosts) {
      if (s.id === b.id && b.re.test(q)) score += b.score
    }
    return { ...s, score }
  })
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, topK))
}

// ── invoke ────────────────────────────────────────────────────────

export async function invokeSkill(
  id: string,
  opts?: { maxChars?: number }
): Promise<{ ok: boolean; content: string; meta?: SkillMeta; filesChanged?: string[] }> {
  await ensureSkillsBootstrap()
  const rec = await getSkill(id)
  if (!rec) return { ok: false, content: `技能不存在: ${id}` }
  if (rec.meta.status === 'archived') {
    return { ok: false, content: `技能已归档: ${id}` }
  }
  const max = opts?.maxChars ?? 6000
  const body = rec.body.length > max ? rec.body.slice(0, max) + '\n…(截断)' : rec.body
  const meta: SkillMeta = {
    ...rec.meta,
    metrics: {
      ...rec.meta.metrics,
      invokeCount: rec.meta.metrics.invokeCount + 1,
      lastInvokedAt: nowIso()
    },
    updatedAt: nowIso()
  }
  const p = await saveSkillMeta(meta)
  return {
    ok: true,
    content: [
      `# Skill: ${meta.title} (${meta.id})`,
      `version: ${meta.version} | status: ${meta.status} | tags: ${meta.tags.join(', ')}`,
      `when: ${meta.when}`,
      '',
      body
    ].join('\n'),
    meta,
    filesChanged: [p, SKILLS_CATALOG]
  }
}

// ── metrics 回写 ──────────────────────────────────────────────────

export async function recordSkillGateOutcome(input: {
  skillIds: string[]
  passed: boolean
  chapterId?: string
}): Promise<{ filesChanged: string[]; updated: string[] }> {
  await ensureSkillsBootstrap()
  const io = getProjectIO()
  const ids = [...new Set(input.skillIds.map((x) => safeId(x)).filter(Boolean))]
  if (!ids.length) return { filesChanged: [], updated: [] }
  const files: string[] = []
  const updated: string[] = []
  const alpha = 0.25
  for (const id of ids) {
    const meta = await loadSkillMeta(id)
    if (!meta) continue
    const prev = meta.metrics.gateFailRate
    const sample = input.passed ? 0 : 1
    const next =
      prev == null || Number.isNaN(prev) ? sample : prev * (1 - alpha) + sample * alpha
    meta.metrics.gateFailRate = Math.round(next * 1000) / 1000
    meta.updatedAt = nowIso()
    files.push(await saveSkillMeta(meta))
    updated.push(id)
    try {
      const fbPath = `${SKILLS_FEEDBACK}/${id}-gate-${Date.now()}.json`
      await io.writeFile(
        fbPath,
        JSON.stringify(
          {
            skillId: id,
            kind: 'gate',
            passed: input.passed,
            chapterId: input.chapterId,
            gateFailRate: meta.metrics.gateFailRate,
            at: nowIso()
          },
          null,
          2
        )
      )
      files.push(fbPath)
    } catch {
      /* optional audit */
    }
  }
  if (updated.length) files.push(SKILLS_CATALOG)
  return { filesChanged: [...new Set(files)], updated }
}

export async function recordSkillScoreDelta(input: {
  skillIds: string[]
  scoreTotal: number
  baselineTotal?: number
  chapterId?: string
}): Promise<{ filesChanged: string[]; updated: string[] }> {
  await ensureSkillsBootstrap()
  const ids = [...new Set(input.skillIds.map((x) => safeId(x)).filter(Boolean))]
  if (!ids.length) return { filesChanged: [], updated: [] }
  const baseline =
    input.baselineTotal != null && Number.isFinite(input.baselineTotal)
      ? input.baselineTotal
      : input.scoreTotal
  const delta = input.scoreTotal - baseline
  const files: string[] = []
  const updated: string[] = []
  const alpha = 0.3
  for (const id of ids) {
    const meta = await loadSkillMeta(id)
    if (!meta) continue
    const prev = meta.metrics.avgScoreDelta
    const next =
      prev == null || Number.isNaN(prev) ? delta : prev * (1 - alpha) + delta * alpha
    meta.metrics.avgScoreDelta = Math.round(next * 100) / 100
    meta.updatedAt = nowIso()
    files.push(await saveSkillMeta(meta))
    updated.push(id)
  }
  if (updated.length) files.push(SKILLS_CATALOG)
  return { filesChanged: [...new Set(files)], updated }
}

export async function autoInvokeSkillsForIntent(
  intent: string,
  opts?: { topK?: number; maxCharsEach?: number; excludeIds?: string[] }
): Promise<{
  skillIds: string[]
  packText: string
  filesChanged: string[]
}> {
  await ensureSkillsBootstrap()
  const topK = Math.min(3, Math.max(1, opts?.topK ?? 2))
  const hits = await matchSkills(intent, topK + 2)
  const exclude = new Set((opts?.excludeIds ?? []).map((x) => safeId(x)))
  const chosen = hits.filter((h) => !exclude.has(h.id)).slice(0, topK)
  if (!chosen.length) {
    return { skillIds: [], packText: '', filesChanged: [] }
  }
  const parts: string[] = []
  const files: string[] = []
  const skillIds: string[] = []
  const maxEach = opts?.maxCharsEach ?? 3500
  for (const h of chosen) {
    const res = await invokeSkill(h.id, { maxChars: maxEach })
    if (!res.ok) continue
    skillIds.push(h.id)
    files.push(...(res.filesChanged ?? []))
    parts.push(res.content)
  }
  if (!parts.length) return { skillIds: [], packText: '', filesChanged: [] }
  return {
    skillIds,
    packText: [
      '## 自动加载技能规程（系统）',
      '以下技能因本轮写章意图自动 invoke，请遵守步骤与禁忌：',
      '',
      ...parts
    ].join('\n\n'),
    filesChanged: [...new Set(files)]
  }
}

// ── create / update ───────────────────────────────────────────────

export async function createSkill(input: {
  id: string
  title?: string
  tags?: string[]
  when?: string
  body: string
  status?: SkillStatus
  source?: SkillMeta['source']
}): Promise<{ ok: boolean; message: string; filesChanged: string[]; meta?: SkillMeta }> {
  await ensureSkillsBootstrap()
  const io = getProjectIO()
  const id = safeId(input.id)
  if (!id) return { ok: false, message: 'id 无效', filesChanged: [] }
  if (await loadSkillMeta(id)) {
    return { ok: false, message: `技能已存在: ${id}，请用 update_skill 或 evolve_skill`, filesChanged: [] }
  }
  const err = validateSkillBody(input.body)
  if (err) return { ok: false, message: err, filesChanged: [] }

  const ts = nowIso()
  const meta: SkillMeta = {
    id,
    title: input.title?.trim() || id,
    version: 1,
    status: input.status ?? 'active',
    createdAt: ts,
    updatedAt: ts,
    source: input.source ?? 'user',
    tags: input.tags?.length ? input.tags.map(String) : ['custom'],
    when: input.when?.trim() || '按需调用',
    metrics: emptyMetrics(),
    staleness: { maxIdleChapters: 100 }
  }

  const files: string[] = []
  files.push(await writeSkillBody(id, input.body.trim()))
  const hist = `${skillDir(id)}/history/v1.md`
  await io.writeFile(hist, input.body.trim())
  files.push(hist)
  files.push(await saveSkillMeta(meta))
  files.push(SKILLS_CATALOG)
  return { ok: true, message: `已创建技能 ${id} v1`, filesChanged: files, meta }
}

export async function updateSkill(input: {
  id: string
  body?: string
  title?: string
  tags?: string[]
  when?: string
  status?: SkillStatus
  bumpVersion?: boolean
}): Promise<{ ok: boolean; message: string; filesChanged: string[]; meta?: SkillMeta }> {
  await ensureSkillsBootstrap()
  const io = getProjectIO()
  const rec = await getSkill(input.id)
  if (!rec) return { ok: false, message: `技能不存在: ${input.id}`, filesChanged: [] }

  let body = rec.body
  const files: string[] = []
  if (input.body != null) {
    const err = validateSkillBody(input.body)
    if (err) return { ok: false, message: err, filesChanged: [] }
    body = input.body.trim()
  }

  const bump = input.bumpVersion !== false && input.body != null
  const nextVersion = bump ? rec.meta.version + 1 : rec.meta.version
  if (bump) {
    const hist = `${skillDir(rec.meta.id)}/history/v${rec.meta.version}.md`
    await io.writeFile(hist, rec.body)
    files.push(hist)
  }

  files.push(await writeSkillBody(rec.meta.id, body))
  const meta: SkillMeta = {
    ...rec.meta,
    title: input.title?.trim() || rec.meta.title,
    tags: input.tags ?? rec.meta.tags,
    when: input.when?.trim() || rec.meta.when,
    status: input.status ?? rec.meta.status,
    version: nextVersion,
    parentVersion: bump ? rec.meta.version : rec.meta.parentVersion,
    source: rec.meta.source === 'builtin' && input.body != null ? 'user' : rec.meta.source,
    updatedAt: nowIso()
  }
  files.push(await saveSkillMeta(meta))
  files.push(SKILLS_CATALOG)
  return {
    ok: true,
    message: `已更新 ${meta.id} → v${meta.version}`,
    filesChanged: files,
    meta
  }
}

// ── rate ──────────────────────────────────────────────────────────

export async function rateSkill(input: {
  skillId: string
  rating: 'up' | 'down'
  comment?: string
  chapterId?: string
}): Promise<{
  ok: boolean
  message: string
  filesChanged: string[]
  shouldEvolve: boolean
  meta?: SkillMeta
}> {
  await ensureSkillsBootstrap()
  const io = getProjectIO()
  const rec = await getSkill(input.skillId)
  if (!rec) {
    return { ok: false, message: `技能不存在: ${input.skillId}`, filesChanged: [], shouldEvolve: false }
  }
  const meta: SkillMeta = {
    ...rec.meta,
    metrics: {
      ...rec.meta.metrics,
      userThumbsUp: rec.meta.metrics.userThumbsUp + (input.rating === 'up' ? 1 : 0),
      userThumbsDown: rec.meta.metrics.userThumbsDown + (input.rating === 'down' ? 1 : 0)
    },
    updatedAt: nowIso()
  }
  const files: string[] = []
  const fbPath = `${SKILLS_FEEDBACK}/${meta.id}-${Date.now()}.json`
  await io.writeFile(
    fbPath,
    JSON.stringify(
      {
        skillId: meta.id,
        version: meta.version,
        rating: input.rating,
        comment: input.comment ?? '',
        chapterId: input.chapterId,
        at: nowIso()
      },
      null,
      2
    )
  )
  files.push(fbPath)
  files.push(await saveSkillMeta(meta))
  files.push(SKILLS_CATALOG)

  const cfg = getSkillHost().getConfig()
  const shouldEvolve = input.rating === 'down' && cfg.skillAutoEvolve !== false
  return {
    ok: true,
    message: `已记录评价 ${input.rating}${shouldEvolve ? '；将自动 evolve' : ''}`,
    filesChanged: files,
    shouldEvolve,
    meta
  }
}

// ── evolve（LLM 驱动） ───────────────────────────────────────────

export async function evolveSkill(input: {
  skillId: string
  reason: string
  chapterId?: string
  extraContext?: string
  signal?: AbortSignal
}): Promise<{ ok: boolean; message: string; filesChanged: string[]; meta?: SkillMeta }> {
  await ensureSkillsBootstrap()
  const io = getProjectIO()
  const host = getSkillHost()
  const rec = await getSkill(input.skillId)
  if (!rec) return { ok: false, message: `技能不存在: ${input.skillId}`, filesChanged: [] }
  const reason = (input.reason ?? '').trim()
  if (!reason) return { ok: false, message: 'reason 必填', filesChanged: [] }

  if (!host.chatComplete) {
    return { ok: false, message: '宿主未注入 LLM 调用能力，无法 evolve', filesChanged: [] }
  }

  const prompt = [
    '你是小说写作 Agent 的技能工匠。根据反馈改写 SKILL 规程。',
    '要求：',
    '1. 输出完整可执行的 SKILL.md 正文（中文），不要寒暄。',
    '2. 至少 3 条列表步骤；可含「何时用 / 步骤 / 检查 / 禁忌」。',
    '3. 保留原技能核心目标，针对反馈修复薄弱点。',
    `4. 长度控制在 ${MAX_EVOLVE_BODY} 字以内。`,
    '5. 不要写空话，不要只道歉。',
    '',
    `## 技能 id: ${rec.meta.id}`,
    `## 标题: ${rec.meta.title}`,
    `## when: ${rec.meta.when}`,
    `## tags: ${rec.meta.tags.join(', ')}`,
    `## 当前版本: v${rec.meta.version}`,
    '',
    '## 当前 SKILL.md',
    rec.body.slice(0, 6000),
    '',
    '## 进化原因 / 反馈',
    reason,
    input.extraContext ? `\n## 附加上下文\n${input.extraContext.slice(0, 3000)}` : ''
  ]
    .filter(Boolean)
    .join('\n')

  let generated = ''
  try {
    generated = await host.chatComplete({
      system: '你只输出 SKILL 正文，不要解释。',
      user: prompt,
      signal: input.signal
    })
    generated = extractEvolvedBody(generated)
  } catch (e) {
    return {
      ok: false,
      message: `进化调用 LLM 失败: ${e instanceof Error ? e.message : String(e)}`,
      filesChanged: []
    }
  }

  if (generated.length > MAX_EVOLVE_BODY) {
    generated = generated.slice(0, MAX_EVOLVE_BODY)
  }
  const err = validateSkillBody(generated)
  if (err) {
    return {
      ok: false,
      message: `进化结果未通过校验（现网未改动）: ${err}`,
      filesChanged: []
    }
  }

  const files: string[] = []
  // 备份当前版
  const hist = `${skillDir(rec.meta.id)}/history/v${rec.meta.version}.md`
  await io.writeFile(hist, rec.body)
  files.push(hist)
  files.push(await writeSkillBody(rec.meta.id, generated))

  const chapterNum = input.chapterId
    ? parseInt(String(input.chapterId).match(/(\d+)/)?.[1] ?? '0', 10)
    : undefined

  const meta: SkillMeta = {
    ...rec.meta,
    version: rec.meta.version + 1,
    parentVersion: rec.meta.version,
    source: 'evolved',
    status: 'active',
    updatedAt: nowIso(),
    staleness: {
      ...rec.meta.staleness,
      lastEvolvedChapter: chapterNum ?? rec.meta.staleness.lastEvolvedChapter
    }
  }
  files.push(await saveSkillMeta(meta))
  files.push(SKILLS_CATALOG)

  const fbPath = `${SKILLS_FEEDBACK}/${meta.id}-evolve-${Date.now()}.json`
  await io.writeFile(
    fbPath,
    JSON.stringify(
      {
        skillId: meta.id,
        fromVersion: rec.meta.version,
        toVersion: meta.version,
        reason,
        at: nowIso()
      },
      null,
      2
    )
  )
  files.push(fbPath)

  return {
    ok: true,
    message: `已进化 ${meta.id}: v${rec.meta.version} → v${meta.version}`,
    filesChanged: files,
    meta
  }
}

// ── rollback ──────────────────────────────────────────────────────

export async function rollbackSkill(
  id: string,
  toVersion?: number
): Promise<{ ok: boolean; message: string; filesChanged: string[]; meta?: SkillMeta }> {
  await ensureSkillsBootstrap()
  const io = getProjectIO()
  const rec = await getSkill(id)
  if (!rec) return { ok: false, message: `技能不存在: ${id}`, filesChanged: [] }

  let target = toVersion
  if (target == null) {
    target = rec.meta.parentVersion ?? rec.meta.version - 1
  }
  if (target < 1 || target >= rec.meta.version) {
    return {
      ok: false,
      message: `无效回滚版本: ${target}（当前 v${rec.meta.version}）`,
      filesChanged: []
    }
  }

  let histBody = ''
  try {
    histBody = await io.readFile(`${skillDir(rec.meta.id)}/history/v${target}.md`)
  } catch {
    return { ok: false, message: `找不到 history/v${target}.md`, filesChanged: [] }
  }
  const err = validateSkillBody(histBody)
  if (err) return { ok: false, message: `历史版本损坏: ${err}`, filesChanged: [] }

  const files: string[] = []
  const backup = `${skillDir(rec.meta.id)}/history/v${rec.meta.version}-before-rollback.md`
  await io.writeFile(backup, rec.body)
  files.push(backup)
  files.push(await writeSkillBody(rec.meta.id, histBody.trim()))

  const meta: SkillMeta = {
    ...rec.meta,
    version: rec.meta.version + 1,
    parentVersion: rec.meta.version,
    source: 'user',
    status: 'active',
    updatedAt: nowIso()
  }
  files.push(await saveSkillMeta(meta))
  files.push(SKILLS_CATALOG)
  return {
    ok: true,
    message: `已回滚正文到 v${target} 内容，新版本号 v${meta.version}`,
    filesChanged: files,
    meta
  }
}

// ── stale 标记 / 批量升级 ──────────────────────────────────────────

export async function markStaleSkills(currentChapterNum?: number): Promise<{
  marked: string[]
  filesChanged: string[]
}> {
  await ensureSkillsBootstrap()
  const marked: string[] = []
  const files: string[] = []
  for (const e of await listSkills({ status: 'active' })) {
    const meta = await loadSkillMeta(e.id)
    if (!meta) continue
    const last = meta.staleness.lastEvolvedChapter ?? 0
    const maxIdle = meta.staleness.maxIdleChapters || 100
    const ch = currentChapterNum ?? 0
    const idle = ch > 0 && last > 0 ? ch - last : 0
    const highFail =
      (meta.metrics.gateFailRate ?? 0) >= 0.4 && meta.metrics.invokeCount >= 5
    if ((idle > maxIdle && ch > 0) || highFail) {
      meta.status = 'stale'
      meta.updatedAt = nowIso()
      files.push(await saveSkillMeta(meta))
      marked.push(meta.id)
    }
  }
  if (marked.length) files.push(SKILLS_CATALOG)
  return { marked, filesChanged: files }
}

export async function upgradeStaleSkills(opts?: {
  max?: number
  currentChapterNum?: number
  reason?: string
  signal?: AbortSignal
}): Promise<{
  ok: boolean
  message: string
  upgraded: string[]
  filesChanged: string[]
}> {
  await ensureSkillsBootstrap()
  const host = getSkillHost()
  const cfg = host.getConfig()
  const max = Math.min(3, Math.max(1, opts?.max ?? 3))
  const { marked, filesChanged: markFiles } = await markStaleSkills(opts?.currentChapterNum)
  const stale = (await listSkills({ status: 'stale' })).slice(0, max)
  const upgraded: string[] = []
  const files = [...markFiles]
  const reason =
    opts?.reason ||
    `落后升级：章节进度约 ${opts?.currentChapterNum ?? '?'}，自动改进规程以适应后期长篇。`

  for (const s of stale) {
    const meta = await loadSkillMeta(s.id)
    // 用户源 skill 默认不强制自动升级
    if (meta?.source === 'user' && cfg.skillAutoEvolveOnMetrics !== true) {
      continue
    }
    const res = await evolveSkill({
      skillId: s.id,
      reason,
      signal: opts?.signal
    })
    files.push(...res.filesChanged)
    if (res.ok) upgraded.push(s.id)
  }

  return {
    ok: true,
    message: [
      marked.length ? `标记 stale: ${marked.join(', ')}` : '无新 stale',
      upgraded.length ? `已升级: ${upgraded.join(', ')}` : '本轮无升级（或无可升级 stale）'
    ].join('\n'),
    upgraded,
    filesChanged: [...new Set(files)]
  }
}

// ── 杂项操作 ──────────────────────────────────────────────────────

export async function setSkillStatus(
  id: string,
  status: SkillStatus
): Promise<{ ok: boolean; message: string; filesChanged: string[]; meta?: SkillMeta }> {
  await ensureSkillsBootstrap()
  const rec = await getSkill(id)
  if (!rec) return { ok: false, message: `技能不存在: ${id}`, filesChanged: [] }
  const meta: SkillMeta = { ...rec.meta, status, updatedAt: nowIso() }
  const p = await saveSkillMeta(meta)
  return {
    ok: true,
    message: `已将 ${meta.id} 状态设为 ${status}`,
    filesChanged: [p, SKILLS_CATALOG],
    meta
  }
}

export async function duplicateSkill(
  id: string,
  newId?: string
): Promise<{ ok: boolean; message: string; filesChanged: string[]; meta?: SkillMeta }> {
  await ensureSkillsBootstrap()
  const rec = await getSkill(id)
  if (!rec) return { ok: false, message: `技能不存在: ${id}`, filesChanged: [] }
  const nid = safeId(newId?.trim() || `${rec.meta.id}-copy`)
  if (!nid) return { ok: false, message: '新 id 无效', filesChanged: [] }
  if (await loadSkillMeta(nid)) {
    return { ok: false, message: `目标 id 已存在: ${nid}`, filesChanged: [] }
  }
  return createSkill({
    id: nid,
    title: `${rec.meta.title}（副本）`,
    tags: [...rec.meta.tags],
    when: rec.meta.when,
    body: rec.body,
    status: 'draft',
    source: 'user'
  })
}

export async function listSkillHistory(id: string): Promise<SkillHistoryEntry[]> {
  await ensureSkillsBootstrap()
  const io = getProjectIO()
  const sid = safeId(id)
  if (!sid) return []
  const histDir = `${skillDir(sid)}/history`
  let names: string[] = []
  try {
    names = await io.listDir(histDir)
  } catch {
    return []
  }
  const out: SkillHistoryEntry[] = []
  for (const name of names) {
    const m = name.match(/^v(\d+)(?:-before-rollback)?\.md$/i)
    if (!m) continue
    const version = parseInt(m[1], 10)
    out.push({
      version,
      path: `${histDir}/${name}`,
      label: name.includes('before-rollback') ? `v${version}（回滚前备份）` : `v${version}`
    })
  }
  const byVer = new Map<number, SkillHistoryEntry>()
  for (const e of out.sort((a, b) => a.version - b.version || a.label.length - b.label.length)) {
    if (!byVer.has(e.version) || !e.label.includes('备份')) byVer.set(e.version, e)
  }
  return [...byVer.values()].sort((a, b) => b.version - a.version)
}

// ── 导出 / 导入 ───────────────────────────────────────────────────

export async function exportSkillPack(ids?: string[]): Promise<{
  ok: boolean
  message: string
  pack?: SkillPack
  path?: string
  filesChanged: string[]
}> {
  await ensureSkillsBootstrap()
  const io = getProjectIO()
  const list = ids?.length
    ? (await Promise.all(ids.map((id) => getSkill(id)))).filter((x): x is SkillRecord => !!x)
    : (await Promise.all(
        (await listSkills()).map((e) => getSkill(e.id))
      )).filter((x): x is SkillRecord => !!x)

  if (!list.length) {
    return { ok: false, message: '没有可导出的技能', filesChanged: [] }
  }

  const pack: SkillPack = {
    version: 1,
    exportedAt: nowIso(),
    skills: list.map((r) => ({
      id: r.meta.id,
      title: r.meta.title,
      tags: r.meta.tags,
      when: r.meta.when,
      status: r.meta.status === 'archived' ? 'archived' : 'active',
      body: r.body,
      source: r.meta.source
    }))
  }

  const path = `${SKILLS_ROOT}/exports/skill-pack-${Date.now()}.json`
  await io.writeFile(path, JSON.stringify(pack, null, 2))
  return {
    ok: true,
    message: `已导出 ${pack.skills.length} 个技能 → ${path}`,
    pack,
    path,
    filesChanged: [path]
  }
}

export async function importSkillPack(input: {
  pack?: SkillPack
  text?: string
  overwrite?: boolean
}): Promise<{
  ok: boolean
  message: string
  imported: string[]
  skipped: string[]
  filesChanged: string[]
}> {
  await ensureSkillsBootstrap()
  let pack: SkillPack | null = input.pack ?? null
  if (!pack && input.text) {
    try {
      pack = JSON.parse(input.text) as SkillPack
    } catch {
      return {
        ok: false,
        message: 'JSON 解析失败',
        imported: [],
        skipped: [],
        filesChanged: []
      }
    }
  }
  if (!pack || !Array.isArray(pack.skills)) {
    return {
      ok: false,
      message: '无效 skill pack',
      imported: [],
      skipped: [],
      filesChanged: []
    }
  }

  const imported: string[] = []
  const skipped: string[] = []
  const files: string[] = []

  for (const s of pack.skills) {
    if (!s?.id || !s?.body) {
      skipped.push(String(s?.id ?? '?'))
      continue
    }
    const id = safeId(s.id)
    const exists = !!(await loadSkillMeta(id))
    if (exists && !input.overwrite) {
      skipped.push(id)
      continue
    }
    if (exists && input.overwrite) {
      const res = await updateSkill({
        id,
        body: s.body,
        title: s.title,
        tags: s.tags,
        when: s.when,
        status: s.status ?? 'active',
        bumpVersion: true
      })
      files.push(...res.filesChanged)
      if (res.ok) imported.push(id)
      else skipped.push(id)
    } else {
      const res = await createSkill({
        id,
        title: s.title,
        tags: s.tags,
        when: s.when,
        body: s.body,
        status: s.status ?? 'active',
        source: 'user'
      })
      files.push(...res.filesChanged)
      if (res.ok) imported.push(id)
      else skipped.push(id)
    }
  }

  return {
    ok: imported.length > 0,
    message: `导入成功 ${imported.length}，跳过 ${skipped.length}`,
    imported,
    skipped,
    filesChanged: [...new Set(files)]
  }
}

// ── 格式化 ────────────────────────────────────────────────────────

export async function formatSkillsBrief(max = 40): Promise<string> {
  await ensureSkillsBootstrap()
  const list = (await listSkills()).slice(0, max)
  if (!list.length) return '（无技能）'
  return list
    .map(
      (s) =>
        `- ${s.id} v${s.version} [${s.status}] ${s.title ?? ''} tags=${(s.tags ?? []).join(',')}`
    )
    .join('\n')
}

// ── bootstrap ─────────────────────────────────────────────────────

let bootstrapDone = false

export async function ensureSkillsBootstrap(): Promise<void> {
  if (bootstrapDone) return
  const io = getProjectIO()
  const host = getSkillHost()
  try {
    // 目录
    for (const d of [SKILLS_ROOT, SKILLS_LIBRARY, SKILLS_FEEDBACK]) {
      const exists = await io.exists(d)
      if (!exists) {
        // writeFile 会自动建父目录，但 listDir 需要目录存在
        // 用 writeYaml 写一个占位文件来间接建目录
        try {
          await io.writeFile(`${d}/.gitkeep`, '')
        } catch {
          /* ignore */
        }
      }
    }

    const cat = await loadCatalog()
    const have = new Set(cat.skills.map((s) => s.id))
    const templates: BuiltinSkillTemplate[] = host.getBuiltinTemplates()
    let changed = false

    for (const t of templates) {
      const existingMeta = await loadSkillMeta(t.id)
      const existingBody = existingMeta ? await readSkillBody(t.id) : ''

      // oh-story / craft 蒸馏包：旧项目缺「xxs 硬约束」时刷新 builtin 正文
      const isDistilledPack =
        t.id.startsWith('story-') ||
        t.id.startsWith('craft-') ||
        t.id === 'golden-three' ||
        t.id === 'payoff-rotate' ||
        t.id === 'climax-five' ||
        t.id === 'rank-scan-open' ||
        t.id === 'core-play-stage' ||
        t.id === 'pipeline-audit' ||
        (t.tags.includes('oh-story') && !t.tags.includes('edit'))
      const needOhStoryRefresh =
        Boolean(existingMeta) &&
        existingMeta!.source === 'builtin' &&
        isDistilledPack &&
        !existingBody.includes('xxs 硬约束')

      if (existingMeta && have.has(t.id) && !needOhStoryRefresh) continue

      if (existingMeta && needOhStoryRefresh) {
        await writeSkillBody(t.id, t.body)
        await io.writeFile(
          `${skillDir(t.id)}/history/v1-oh-story-refresh.md`,
          existingBody || t.body
        )
        const meta: SkillMeta = {
          ...existingMeta,
          title: t.title,
          tags: t.tags,
          when: t.when,
          updatedAt: nowIso()
        }
        await saveSkillMeta(meta)
        changed = true
        continue
      }

      // 已有 meta 则只补 catalog
      if (existingMeta) {
        await syncCatalogEntry(existingMeta)
        changed = true
        continue
      }
      const ts = nowIso()
      const meta: SkillMeta = {
        id: t.id,
        title: t.title,
        version: 1,
        status: 'active',
        createdAt: ts,
        updatedAt: ts,
        source: 'builtin',
        tags: t.tags,
        when: t.when,
        metrics: emptyMetrics(),
        staleness: { maxIdleChapters: 100, lastEvolvedChapter: 0 }
      }
      await writeSkillBody(t.id, t.body)
      await io.writeFile(`${skillDir(t.id)}/history/v1.md`, t.body)
      await saveSkillMeta(meta)
      changed = true
    }

    // 扫描 library 补 catalog 孤儿
    try {
      const dirs = await io.listDir(SKILLS_LIBRARY)
      for (const name of dirs) {
        if (have.has(name)) continue
        const m = await loadSkillMeta(name)
        if (m) {
          await syncCatalogEntry(m)
          changed = true
        }
      }
    } catch {
      /* empty library */
    }

    if (changed || !(await loadCatalog()).skills.length) {
      if (!(await loadCatalog()).skills.length) {
        await saveCatalog(emptyCatalog())
      }
    }
    bootstrapDone = true
  } catch {
    bootstrapDone = false
  }
}

/** 开书时调用：确保技能库 */
export async function initProjectSkills(): Promise<string[]> {
  await ensureSkillsBootstrap()
  return [SKILLS_CATALOG, SKILLS_LIBRARY]
}

/** 重置 bootstrap 缓存（测试/切换项目时调用） */
export function resetSkillsBootstrap(): void {
  bootstrapDone = false
}