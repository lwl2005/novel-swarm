/**
 * 章候选草稿：只写 drafts/candidates，不写事实快照。
 * pick 后由 commit_chapter 走门禁。
 */

import {
  listDir,
  readProjectFile,
  writeProjectFile,
  writeYaml,
  readYaml
} from '../projectService'
import { getConfigInternal } from '../configService'
import { scoreChapterText, type ScoreBreakdown } from '../score'
import { createHash } from 'crypto'

export type CandidateMeta = {
  version: 1
  chapterId: string
  updatedAt: string
  planFingerprint?: string
  candidates: Array<{
    id: string
    path: string
    chars: number
    scoreTotal?: number
    notes?: string[]
  }>
  pickedId?: string
  pickedPath?: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function safeId(id: string): string {
  return id.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
}

export function candidateDir(chapterId: string): string {
  return `drafts/candidates/${safeId(chapterId)}`
}

export function candidateMetaPath(chapterId: string): string {
  return `${candidateDir(chapterId)}/meta.yaml`
}

export function countBodyChars(text: string): number {
  return String(text ?? '')
    .replace(/^#.*\n+/, '')
    .trim().length
}

export function fingerprintPlan(text: string): string {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 16)
}

export function saveChapterCandidate(input: {
  chapterId: string
  body: string
  index?: number
  planFingerprint?: string
  notes?: string
}): { path: string; id: string; meta: CandidateMeta; filesChanged: string[] } {
  const chapterId = safeId(input.chapterId)
  const dir = candidateDir(chapterId)
  let idx = input.index
  if (idx == null) {
    try {
      const existing = listDir(dir).filter((f) => /^c\d+\.md$/i.test(f))
      idx = existing.length + 1
    } catch {
      idx = 1
    }
  }
  const id = `c${idx}`
  const path = `${dir}/${id}.md`
  const body = String(input.body ?? '').trim()
  const md = body.startsWith('#') ? body : `# ${chapterId} ${id}\n\n${body}`
  writeProjectFile(path, md)

  const score = scoreChapterText(body, { chapterId: `${chapterId}-${id}`, persist: false })
  const entry = {
    id,
    path,
    chars: countBodyChars(body),
    scoreTotal: score.total,
    notes: score.notes.slice(0, 6)
  }

  let meta: CandidateMeta
  try {
    const prev = readYaml<Partial<CandidateMeta>>(candidateMetaPath(chapterId))
    const list = Array.isArray(prev?.candidates) ? [...prev!.candidates!] : []
    const without = list.filter((c) => c.id !== id)
    meta = {
      version: 1,
      chapterId,
      updatedAt: nowIso(),
      planFingerprint: input.planFingerprint ?? prev?.planFingerprint,
      candidates: [...without, entry],
      pickedId: prev?.pickedId,
      pickedPath: prev?.pickedPath
    }
  } catch {
    meta = {
      version: 1,
      chapterId,
      updatedAt: nowIso(),
      planFingerprint: input.planFingerprint,
      candidates: [entry]
    }
  }
  if (input.notes) {
    const c = meta.candidates.find((x) => x.id === id)
    if (c) c.notes = [...(c.notes ?? []), input.notes].slice(0, 8)
  }
  writeYaml(candidateMetaPath(chapterId), meta)
  return {
    path,
    id,
    meta,
    filesChanged: [path, candidateMetaPath(chapterId)]
  }
}

export function loadCandidateMeta(chapterId: string): CandidateMeta | null {
  try {
    const raw = readYaml<CandidateMeta>(candidateMetaPath(chapterId))
    if (!raw || raw.version !== 1) return null
    return raw
  } catch {
    return null
  }
}

export function listChapterCandidates(chapterId: string): CandidateMeta | null {
  return loadCandidateMeta(chapterId)
}

/** 规则初筛：字数合同 + 网文感分；返回排序后的 id 列表 */
export function rankCandidates(chapterId: string): {
  ranked: Array<{ id: string; path: string; chars: number; score: ScoreBreakdown; inWordRange: boolean }>
  message: string
} {
  const cfg = getConfigInternal()
  const minW = Math.max(80, Number(cfg.chapterWordsMin) || 1500)
  const maxW = Math.max(0, Number(cfg.chapterWordsMax) || 0)
  const meta = loadCandidateMeta(chapterId)
  if (!meta?.candidates?.length) {
    return { ranked: [], message: '无候选草稿' }
  }
  const ranked = meta.candidates.map((c) => {
    let body = ''
    try {
      body = readProjectFile(c.path)
    } catch {
      body = ''
    }
    const chars = countBodyChars(body)
    const score = scoreChapterText(body, { chapterId: `${chapterId}-${c.id}`, persist: false })
    const inWordRange = chars >= minW && (maxW <= 0 || chars <= maxW)
    return { id: c.id, path: c.path, chars, score, inWordRange }
  })
  ranked.sort((a, b) => {
    if (a.inWordRange !== b.inWordRange) return a.inWordRange ? -1 : 1
    return b.score.total - a.score.total
  })
  const lines = ranked.map(
    (r) =>
      `- ${r.id}: ${r.chars}字 score=${r.score.total} ${r.inWordRange ? '字数OK' : '字数不合'} path=${r.path}`
  )
  return {
    ranked,
    message: [`# 候选排序 ${chapterId}`, `字数合同: ${minW}–${maxW || '∞'}`, ...lines].join('\n')
  }
}

export function pickChapterCandidate(input: {
  chapterId: string
  candidateId?: string
  /** 默认取 rank 第一 */
  auto?: boolean
}): {
  ok: boolean
  message: string
  body?: string
  path?: string
  filesChanged: string[]
} {
  const chapterId = safeId(input.chapterId)
  const { ranked, message } = rankCandidates(chapterId)
  if (!ranked.length) {
    return { ok: false, message: '无候选可挑选', filesChanged: [] }
  }
  let chosen = ranked[0]
  if (input.candidateId) {
    const hit = ranked.find((r) => r.id === input.candidateId)
    if (!hit) {
      return {
        ok: false,
        message: `未找到候选 ${input.candidateId}\n${message}`,
        filesChanged: []
      }
    }
    chosen = hit
  }
  let body = ''
  try {
    body = readProjectFile(chosen.path)
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : String(e),
      filesChanged: []
    }
  }
  // 写入 draft 胜出版本，便于 commit 前审阅
  const pickPath = `${candidateDir(chapterId)}/picked.md`
  writeProjectFile(pickPath, body)
  const meta = loadCandidateMeta(chapterId) ?? {
    version: 1 as const,
    chapterId,
    updatedAt: nowIso(),
    candidates: []
  }
  meta.pickedId = chosen.id
  meta.pickedPath = pickPath
  meta.updatedAt = nowIso()
  writeYaml(candidateMetaPath(chapterId), meta)
  return {
    ok: true,
    message: [
      `已选 ${chosen.id}（score=${chosen.score.total} ${chosen.chars}字）`,
      `胜出稿: ${pickPath}`,
      '下一步：带 CHANGES 调用 commit_chapter（候选本身不过门禁）',
      message
    ].join('\n'),
    body,
    path: pickPath,
    filesChanged: [pickPath, candidateMetaPath(chapterId)]
  }
}

export function formatCandidatesBrief(chapterId: string): string {
  const { message } = rankCandidates(chapterId)
  return message
}