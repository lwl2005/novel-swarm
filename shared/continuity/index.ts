/**
 * 连贯性栈统一出口 + commitChapter — 异步 IO 版（shared）。
 *
 * commitChapter 整合 gates/memory/snapshot/relations + 可注入扩展点：
 * - GateInject（门禁失败注入 / 通过清除）经 host.packEnrichment.readActiveGateInject / activate / clear
 * - RewriteQueue（门禁失败入队 / 通过清队）经 host.rewriteQueue
 * - bookRun 状态检查经 host.readBookRunStatus
 *
 * 未注入宿主时降级为对应 noop，commitChapter 核心流程仍可用。
 */

export * from './types'
export {
  applyChanges,
  ensureFactSnapshotFile,
  formatSnapshotBrief,
  loadFactSnapshot,
  saveFactSnapshot,
  listRegisteredCharacterIds,
  listRegisteredSettingIds
} from './snapshot'
export {
  formatGateReport,
  runChapterGates,
  serializeGateIssues,
  extractCandidateEntities
} from './gates'
export {
  afterChapterMemoryUpdate,
  buildBatchWritePlan,
  ensureLongformStateFiles,
  formatChapterId,
  getNextChapterId,
  getOpenThreadsReport,
  listChapterIds,
  loadGlobalSummary,
  loadStoryBible,
  loadVolumeSummary,
  listVolumeSummaries,
  packLongformMemory,
  retrieveStoryContext,
  saveGlobalSummary,
  saveStoryBible,
  saveVolumeSummary,
  readChapterSummaryFile,
  saveChapterSummaryFile,
  GLOBAL_REFRESH_EVERY,
  VOLUME_SIZE
} from './memory'
export type {
  GlobalSummary,
  StoryArc,
  StoryBible,
  VolumeSummary,
  RetrievalHit,
  RetrieveCoverage
} from './memory'
export {
  FORESHADOW_OVERDUE_AGE,
  GLOBAL_REFRESH_EVERY as POLICY_GLOBAL_REFRESH_EVERY,
  isForeshadowOverdue,
  markOverdueForeshadows,
  distillGlobalRolling,
  distillVolumeText
} from './policy'
export {
  applyRelationChanges,
  ensureRelationGraphFile,
  exportGenealogyMd,
  formatGenealogyMd,
  loadRelationGraph,
  packRelationSlice,
  projectRelationsToSnapshot,
  saveRelationGraph,
  upsertRelationEdge,
  validateRelationGraph,
  migrateFromSnapshot,
  bindLoadFactSnapshot,
  RELATION_GRAPH_PATH
} from './relations'
export type { RelationEdge, RelationGraph, RelationKind, RelationNode } from './relations'
export { packChapterContext } from './pack'

import { getProjectIO } from '../services/projectIO'
import { getContinuityHost, DEFAULT_CONTINUITY_CONFIG } from './host'
import { ensureRelationGraphFile, loadRelationGraph, applyRelationChanges, saveRelationGraph, projectRelationsToSnapshot } from './relations'
import { ensureFactSnapshotFile, loadFactSnapshot, saveFactSnapshot, applyChanges } from './snapshot'
import { ensureLongformStateFiles, afterChapterMemoryUpdate } from './memory'
import { runChapterGates, formatGateReport, serializeGateIssues } from './gates'
import type { ChapterBlueprint, ChapterChanges, FactSnapshot, GateReport } from './types'

// 循环绑定 snapshot ↔ memory ↔ relations：由入口在注入 host 后显式调用 hydrateSharedContinuity
import { bindSnapshotFns } from './memory'
import { bindLoadFactSnapshot } from './relations'
// loadFactSnapshot / saveFactSnapshot / ensureFactSnapshotFile 已在上方 import，此处复用

export type CommitChapterInput = {
  id: string
  title?: string
  content: string
  changes: unknown
  blueprint?: ChapterBlueprint | null
  force?: boolean
  allowNewCharacters?: boolean
}

export type CommitChapterResult = {
  ok: boolean
  path?: string
  report: GateReport
  filesChanged: string[]
  message: string
}

/** 绑定 snapshot ↔ memory ↔ relations 的循环引用；宿主注入完后必须调一次 */
export function hydrateSharedContinuity(): void {
  bindSnapshotFns(loadFactSnapshot, saveFactSnapshot, ensureFactSnapshotFile)
  bindLoadFactSnapshot(loadFactSnapshot)
}

/** 写门禁证据到磁盘（json + md + book_run_last_gate + active_gate_inject） */
async function writeGateArtifacts(
  id: string,
  report: GateReport,
  extra?: { bodySha256?: string; bodyChars?: number }
): Promise<string[]> {
  const io = getProjectIO()
  const files: string[] = []
  try {
    const jsonPath = `state/gates/${id}.json`
    await io.writeFile(
      jsonPath,
      JSON.stringify(
        {
          chapterId: id,
          ok: report.ok,
          at: new Date().toISOString(),
          bodySha256: extra?.bodySha256,
          bodyChars: extra?.bodyChars,
          issues: report.issues,
          unknownEntities: report.unknownEntities
        },
        null,
        2
      )
    )
    files.push(jsonPath)
  } catch {
    /* optional */
  }
  try {
    const mdPath = `state/gates/${id}-last.md`
    await io.writeFile(
      mdPath,
      [
        `# 门禁 ${id}`,
        extra?.bodySha256 ? `bodySha256: ${extra.bodySha256}` : '',
        formatGateReport(report),
        '',
        '```json',
        serializeGateIssues(report),
        '```'
      ]
        .filter(Boolean)
        .join('\n')
    )
    files.push(mdPath)
  } catch {
    /* optional */
  }
  try {
    await io.writeFile(
      'agent/book_run_last_gate.md',
      report.ok
        ? `# 最近门禁 ${id}\n\n✅ 已通过并落地（错误摘要已清除）`
        : `# 最近门禁 ${id}\n\n` + formatGateReport(report)
    )
    files.push('agent/book_run_last_gate.md')
  } catch {
    /* optional */
  }
  return files
}

// 向后兼容本地入口触发 hydration


/** 门禁 → 写正文 → CHANGES → 15 维快照 + 关系族谱 + 分层记忆 */
export async function commitChapter(input: CommitChapterInput): Promise<CommitChapterResult> {
  await ensureFactSnapshotFile()
  await ensureLongformStateFiles()
  await ensureRelationGraphFile()

  let cfg = DEFAULT_CONTINUITY_CONFIG
  try {
    cfg = getContinuityHost().getConfig()
  } catch {
    /* 默认配置 */
  }

  const snap = await loadFactSnapshot()
  const id = input.id.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
  const title = input.title ?? id
  const body = input.content.trim()

  // force 硬关：forbidForce 默认开；book_run 连写期间永久拒绝
  let bookRunActive = false
  try {
    const io = getProjectIO()
    const br = await io.readYaml<{ status?: string }>('agent/book_run.yaml')
    bookRunActive = br?.status === 'running' || br?.status === 'paused'
  } catch {
    bookRunActive = false
  }
  const forbidForce = cfg.forbidForceCommit !== false || bookRunActive
  const forceRequested = Boolean(input.force)

  if (forceRequested && forbidForce) {
    const report: GateReport = {
      ok: false,
      issues: [
        {
          gate: 1,
          level: 'error',
          code: 'FORCE_FORBIDDEN',
          message: bookRunActive
            ? 'book_run 进行中：force 永久禁止，请按门禁报告改稿后重提。'
            : 'forbidForceCommit=true：禁止 force 绕过门禁。请按门禁报告改稿后重提。',
          hint: '阅读 state/gates/{id}.json 与 format 报告，修订正文/CHANGES 后再次 commit_chapter（勿带 force）'
        }
      ],
      unknownEntities: []
    }
    const gateFiles = await writeGateArtifacts(id, report)
    return {
      ok: false,
      report,
      filesChanged: gateFiles,
      message: `拒绝 force：\n${formatGateReport(report)}`
    }
  }

  const report = await runChapterGates({
    body: input.content,
    changesInput: input.changes,
    blueprint: input.blueprint,
    snapshot: snap,
    allowNewCharacters: input.allowNewCharacters,
    chapterId: id
  })
  const gateFilesAlways = await writeGateArtifacts(id, report)

  if (!report.ok && !input.force) {
    // RewriteQueue 注入（可选扩展；支持 sync/async）
    try {
      const host = getContinuityHost()
      await host.rewriteQueue?.enqueueRewrite({
        chapterId: id,
        reason: report.issues.filter((i) => i.level === 'error').map((i) => i.code).slice(0, 6).join(','),
        sourceSha: '',
        brief: [formatGateReport(report), '', '[issues]', serializeGateIssues(report)].join('\n').slice(0, 8000),
        kind: 'gate'
      })
    } catch {
      /* optional */
    }
    // GateInject 失败注入（activate 可为 async）
    try {
      const host = getContinuityHost()
      const injectFiles = (await host.gateInject?.activate(id, report)) ?? []
      gateFilesAlways.push(...injectFiles)
    } catch {
      /* optional */
    }
    return {
      ok: false,
      report,
      filesChanged: gateFilesAlways,
      message: `门禁拦截，正文未落地：\n${formatGateReport(report)}\n\n[issues]\n${serializeGateIssues(report)}`
    }
  }

  const changes = report.parsedChanges ?? ({} as ChapterChanges)
  const path = `chapters/${id}.md`
  const md = body.startsWith('#') ? body : `# ${title}\n\n${body}`
  // 版本备份由宿主注入的 chapterHistory 负责；核心版只做正写
  let histFiles: string[] = []
  let histVersion: number | undefined
  try {
    const host = getContinuityHost()
    if (host.chapterHistory) {
      const h = await host.chapterHistory.backup(id, md)
      histFiles = h.filesChanged
      histVersion = h.version
    }
  } catch {
    /* optional */
  }

  const io = getProjectIO()
  await io.writeFile(path, md)

  if (!changes.chapter_summary) {
    changes.chapter_summary = body.replace(/\s+/g, ' ').slice(0, 200)
  }

  let next = applyChanges(snap, changes, id)
  const last = next.chapterSummaries.find((s) => s.chapterId === id)
  if (last) {
    last.title = title
    last.endingSnippet = body.slice(-500)
  }

  // 关系族谱
  const relFiles: string[] = []
  try {
    let g = await loadRelationGraph()
    if (changes.relation_change?.length) {
      g = applyRelationChanges(g, changes.relation_change, id)
      relFiles.push(await saveRelationGraph(g))
      next = projectRelationsToSnapshot(next, g)
    }
  } catch {
    /* 族谱写入失败不阻断正文落地 */
  }

  const stateFiles = await saveFactSnapshot(next)
  const changesPath = `state/changes/${id}.json`
  await io.writeFile(changesPath, JSON.stringify(changes, null, 2))

  const mem = await afterChapterMemoryUpdate({
    chapterId: id,
    summary: changes.chapter_summary,
    title,
    endingSnippet: body.slice(-500),
    keywords: (changes.plot_nodes ?? []).flatMap((n) => n.keywords ?? []).slice(0, 12)
  })

  // RewriteQueue 清队
  try {
    const host = getContinuityHost()
    await host.rewriteQueue?.markDone(id)
  } catch {
    /* optional */
  }
  // GateInject 通过清除
  try {
    const host = getContinuityHost()
    const clearFiles = (await host.gateInject?.clear(id)) ?? []
    gateFilesAlways.push(...clearFiles)
  } catch {
    /* optional */
  }

  const nMatch = id.match(/(\d+)/)
  const n = nMatch ? parseInt(nMatch[1], 10) : 0
  const filesChanged = [
    path,
    changesPath,
    ...stateFiles,
    ...relFiles,
    ...mem.files,
    ...gateFilesAlways,
    ...histFiles
  ]
  return {
    ok: true,
    path,
    report,
    filesChanged: [...new Set(filesChanged)],
    message: [
      `正文已落地 ${path}`,
      histVersion ? `旧版已备份 v${histVersion}` : '',
      input.force && !report.ok ? '（警告：force 绕过，仅在 forbidForceCommit=false 时可能）' : '',
      formatGateReport(report),
      `快照已更新 lastChapterId=${id}`,
      relFiles.length ? `关系族谱已更新` : '',
      `分层记忆已更新${n > 0 && n % 50 === 0 ? '（含卷摘要）' : ''}`
    ]
      .filter(Boolean)
      .join('\n')
  }
}