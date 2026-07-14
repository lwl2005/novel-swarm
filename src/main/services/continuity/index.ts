import { writeProjectFile, readYaml } from '../projectService'
import { getConfigInternal } from '../configService'
import { formatGateReport, runChapterGates, serializeGateIssues } from './gates'
import {
  afterChapterMemoryUpdate,
  ensureLongformStateFiles
} from './memory'
import { packChapterContext } from './pack'
import {
  applyRelationChanges,
  ensureRelationGraphFile,
  loadRelationGraph,
  projectRelationsToSnapshot,
  saveRelationGraph
} from './relations'
import {
  applyChanges,
  ensureFactSnapshotFile,
  formatSnapshotBrief,
  loadFactSnapshot,
  saveFactSnapshot
} from './snapshot'
import type { ChapterBlueprint, ChapterChanges, GateReport } from './types'
import {
  backupChapterBeforeOverwrite,
  bodySha256
} from '../agent/chapterHistory'
import { markRewriteDone, enqueueRewrite } from '../agent/rewriteQueue'
import { activateGateInject, clearGateInject } from '../agent/gateInject'

export * from './types'
export {
  applyChanges,
  ensureFactSnapshotFile,
  formatSnapshotBrief,
  loadFactSnapshot,
  saveFactSnapshot
}
export { packChapterContext }
export { formatGateReport, runChapterGates, serializeGateIssues }
export {
  afterChapterMemoryUpdate,
  buildBatchWritePlan,
  ensureLongformStateFiles,
  formatChapterId,
  getNextChapterId,
  getOpenThreadsReport,
  loadGlobalSummary,
  loadStoryBible,
  packLongformMemory,
  retrieveStoryContext,
  saveGlobalSummary,
  saveStoryBible,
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
  RELATION_GRAPH_PATH
} from './relations'
export type { RelationEdge, RelationGraph, RelationKind, RelationNode } from './relations'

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

function writeGateArtifacts(
  chapterId: string,
  report: GateReport,
  extra?: { bodySha256?: string; bodyChars?: number }
): string[] {
  const id = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
  const files: string[] = []
  try {
    const jsonPath = `state/gates/${id}.json`
    writeProjectFile(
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
    writeProjectFile(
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
    writeProjectFile(
      'agent/book_run_last_gate.md',
      report.ok
        ? `# 最近门禁 ${id}\n\n✅ 已通过并落地（错误摘要已清除）`
        : `# 最近门禁 ${id}\n\n` + formatGateReport(report)
    )
    files.push('agent/book_run_last_gate.md')
  } catch {
    /* optional */
  }

  // 活动注入：失败写入全文，通过清空 —— pack 只在失败时带错误
  try {
    if (report.ok) {
      files.push(...clearGateInject(id))
    } else {
      files.push(...activateGateInject(id, report))
    }
  } catch {
    /* optional */
  }
  return files
}

/** 门禁 → 写正文 → CHANGES → 15 维快照 + 关系族谱 + 分层记忆 */
export function commitChapter(input: CommitChapterInput): CommitChapterResult {
  ensureFactSnapshotFile()
  ensureLongformStateFiles()
  ensureRelationGraphFile()
  const cfg = getConfigInternal()
  const snap = loadFactSnapshot()
  const packed = packChapterContext(input.id)
  const blueprint = input.blueprint ?? packed.blueprint

  // force 硬关：forbidForce 默认开；book_run 连写期间永久拒绝（无视配置后门）
  // 注意：只读 book_run.yaml，避免 continuity ↔ bookRunner 循环依赖
  const forceRequested = Boolean(input.force)
  let bookRunActive = false
  try {
    const br = readYaml<{ status?: string }>('agent/book_run.yaml')
    bookRunActive = br?.status === 'running' || br?.status === 'paused'
  } catch {
    bookRunActive = false
  }
  const forbidForce = cfg.forbidForceCommit !== false || bookRunActive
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
    const gateFiles = writeGateArtifacts(input.id, report)
    return {
      ok: false,
      report,
      filesChanged: gateFiles,
      message: `拒绝 force：\n${formatGateReport(report)}`
    }
  }

  const report = runChapterGates({
    body: input.content,
    changesInput: input.changes,
    blueprint,
    snapshot: snap,
    allowNewCharacters: input.allowNewCharacters,
    chapterId: input.id
  })

  const bodyHash = bodySha256(input.content.trim())
  const bodyChars = input.content.trim().length
  const gateFilesAlways = writeGateArtifacts(input.id, report, {
    bodySha256: bodyHash,
    bodyChars
  })

  if (!report.ok && !input.force) {
    try {
      enqueueRewrite({
        chapterId: input.id.replace(/[^\w\u4e00-\u9fa5-]+/g, '_'),
        reason: report.issues
          .filter((i) => i.level === 'error')
          .map((i) => i.code)
          .slice(0, 6)
          .join(','),
        sourceSha: bodyHash,
        brief: [
          formatGateReport(report),
          '',
          '[issues]',
          serializeGateIssues(report)
        ]
          .join('\n')
          .slice(0, 8000),
        kind: 'gate'
      })
    } catch {
      /* optional */
    }
    return {
      ok: false,
      report,
      filesChanged: gateFilesAlways,
      message: `门禁拦截，正文未落地（错误已自动注入 agent/active_gate_inject.md，通过后会从上下文移除）：\n${formatGateReport(report)}\n\n[issues]\n${serializeGateIssues(report)}`
    }
  }

  const changes = report.parsedChanges ?? ({} as ChapterChanges)
  const id = input.id.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
  const title = input.title ?? id
  const path = `chapters/${id}.md`
  const body = input.content.trim()
  const md = body.startsWith('#') ? body : `# ${title}\n\n${body}`
  // 版本备份（覆盖前）
  const hist = backupChapterBeforeOverwrite(id, md)
  writeProjectFile(path, md)
  // 落盘证据：gate bodySha 绑定实际写入的 md（含可能补上的标题）
  const landedSha = bodySha256(md)
  const gateFilesLanded = writeGateArtifacts(id, report, {
    bodySha256: landedSha,
    bodyChars: md.trim().length
  })

  if (!changes.chapter_summary) {
    changes.chapter_summary = body.replace(/\s+/g, ' ').slice(0, 200)
  }

  let next = applyChanges(snap, changes, id)
  const last = next.chapterSummaries.find((s) => s.chapterId === id)
  if (last) {
    last.title = title
    last.endingSnippet = body.slice(-500)
  }

  // 关系族谱：CHANGES.relation_change → graph → 弱投影回角色 relations
  const relFiles: string[] = []
  try {
    let g = loadRelationGraph()
    if (changes.relation_change?.length) {
      g = applyRelationChanges(g, changes.relation_change, id)
      relFiles.push(saveRelationGraph(g))
      next = projectRelationsToSnapshot(next, g)
    }
  } catch {
    /* 族谱写入失败不阻断正文落地 */
  }

  const stateFiles = saveFactSnapshot(next)
  const changesPath = `state/changes/${id}.json`
  writeProjectFile(changesPath, JSON.stringify(changes, null, 2))

  const mem = afterChapterMemoryUpdate({
    chapterId: id,
    summary: changes.chapter_summary,
    title,
    endingSnippet: body.slice(-500),
    keywords: (changes.plot_nodes ?? []).flatMap((n) => n.keywords ?? []).slice(0, 12)
  })

  try {
    markRewriteDone(id)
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
    ...gateFilesLanded,
    ...hist.filesChanged
  ]
  return {
    ok: true,
    path,
    report,
    filesChanged: [...new Set(filesChanged)],
    message: [
      `正文已落地 ${path}`,
      `bodySha256=${landedSha.slice(0, 16)}… (${md.trim().length}字)`,
      hist.version ? `旧版已备份 v${hist.version}` : '',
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