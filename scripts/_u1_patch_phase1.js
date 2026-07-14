const fs = require('fs')
const path = require('path')
const root = process.cwd()

function patchFile(rel, mutator) {
  const p = path.join(root, rel)
  let s = fs.readFileSync(p, 'utf8')
  const next = mutator(s)
  if (next === s) {
    console.log('NO CHANGE', rel)
  } else {
    fs.writeFileSync(p, next)
    console.log('PATCHED', rel)
  }
}

// ── continuity/index.ts ──
patchFile('src/main/services/continuity/index.ts', (s) => {
  if (!s.includes("from '../agent/bookRunner'")) {
    s = s.replace(
      "import { markRewriteDone, enqueueRewrite } from '../agent/rewriteQueue'",
      "import { markRewriteDone, enqueueRewrite } from '../agent/rewriteQueue'\nimport { loadBookRun } from '../agent/bookRunner'"
    )
  }

  if (!s.includes('bookRunActive')) {
    const oldForce =
      "  // 严格模式：禁止 force 绕过门禁\n" +
      "  const forceRequested = Boolean(input.force)\n" +
      "  const forbidForce = cfg.forbidForceCommit !== false\n" +
      "  if (forceRequested && forbidForce) {\n" +
      "    const report: GateReport = {\n" +
      "      ok: false,\n" +
      "      issues: [\n" +
      "        {\n" +
      "          gate: 1,\n" +
      "          level: 'error',\n" +
      "          code: 'FORCE_FORBIDDEN',\n" +
      "          message: 'forbidForceCommit=true：禁止 force 绕过门禁。请按门禁报告改稿后重提。',\n" +
      "          hint: '阅读 state/gates/{id}.json 与 format 报告，修订正文/CHANGES 后再次 commit_chapter（勿带 force）'\n" +
      "        }\n" +
      "      ],\n" +
      "      unknownEntities: []\n" +
      "    }\n" +
      "    const gateFiles = writeGateArtifacts(input.id, report)\n" +
      "    return {\n" +
      "      ok: false,\n" +
      "      report,\n" +
      "      filesChanged: gateFiles,\n" +
      "      message: `拒绝 force：\\n${formatGateReport(report)}`\n" +
      "    }\n" +
      "  }"

    const newForce =
      "  // force 硬关：forbidForce 默认开；book_run 连写期间永久拒绝（无视配置后门）\n" +
      "  const forceRequested = Boolean(input.force)\n" +
      "  let bookRunActive = false\n" +
      "  try {\n" +
      "    const br = loadBookRun()\n" +
      "    bookRunActive = br.status === 'running' || br.status === 'paused'\n" +
      "  } catch {\n" +
      "    bookRunActive = false\n" +
      "  }\n" +
      "  const forbidForce = cfg.forbidForceCommit !== false || bookRunActive\n" +
      "  if (forceRequested && forbidForce) {\n" +
      "    const report: GateReport = {\n" +
      "      ok: false,\n" +
      "      issues: [\n" +
      "        {\n" +
      "          gate: 1,\n" +
      "          level: 'error',\n" +
      "          code: 'FORCE_FORBIDDEN',\n" +
      "          message: bookRunActive\n" +
      "            ? 'book_run 进行中：force 永久禁止，请按门禁报告改稿后重提。'\n" +
      "            : 'forbidForceCommit=true：禁止 force 绕过门禁。请按门禁报告改稿后重提。',\n" +
      "          hint: '阅读 state/gates/{id}.json 与 format 报告，修订正文/CHANGES 后再次 commit_chapter（勿带 force）'\n" +
      "        }\n" +
      "      ],\n" +
      "      unknownEntities: []\n" +
      "    }\n" +
      "    const gateFiles = writeGateArtifacts(input.id, report)\n" +
      "    return {\n" +
      "      ok: false,\n" +
      "      report,\n" +
      "      filesChanged: gateFiles,\n" +
      "      message: `拒绝 force：\\n${formatGateReport(report)}`\n" +
      "    }\n" +
      "  }"

    if (!s.includes(oldForce)) {
      console.error('continuity: force block not found')
    } else {
      s = s.replace(oldForce, newForce)
    }
  }

  if (!s.includes('const landedSha = bodySha256(md)')) {
    const a =
      "  const hist = backupChapterBeforeOverwrite(id, md)\n" +
      "  writeProjectFile(path, md)"
    const b =
      "  const hist = backupChapterBeforeOverwrite(id, md)\n" +
      "  writeProjectFile(path, md)\n" +
      "  // 落盘证据：gate bodySha 绑定实际写入的 md（含可能补上的标题）\n" +
      "  const landedSha = bodySha256(md)\n" +
      "  const gateFilesLanded = writeGateArtifacts(id, report, {\n" +
      "    bodySha256: landedSha,\n" +
      "    bodyChars: md.trim().length\n" +
      "  })"
    if (!s.includes(a)) console.error('continuity: write block not found')
    else s = s.replace(a, b)

    const c =
      "    ...gateFilesAlways,\n" +
      "    ...hist.filesChanged\n" +
      "  ]\n" +
      "  return {\n" +
      "    ok: true,\n" +
      "    path,\n" +
      "    report,\n" +
      "    filesChanged: [...new Set(filesChanged)],\n" +
      "    message: [\n" +
      "      `正文已落地 ${path}`,\n" +
      "      `bodySha256=${bodyHash.slice(0, 16)}… (${bodyChars}字)`,"
    const d =
      "    ...gateFilesAlways,\n" +
      "    ...gateFilesLanded,\n" +
      "    ...hist.filesChanged\n" +
      "  ]\n" +
      "  return {\n" +
      "    ok: true,\n" +
      "    path,\n" +
      "    report,\n" +
      "    filesChanged: [...new Set(filesChanged)],\n" +
      "    message: [\n" +
      "      `正文已落地 ${path}`,\n" +
      "      `bodySha256=${landedSha.slice(0, 16)}… (${md.trim().length}字)`,"
    if (!s.includes(c)) console.error('continuity: filesChanged block not found')
    else s = s.replace(c, d)
  }
  return s
})

// ── rewriteQueue.ts ──
patchFile('src/main/services/agent/rewriteQueue.ts', (s) => {
  if (s.includes('markRewriteFailed')) return s
  const anchor =
    "export function cancelRewrite(id: string): RewriteQueue {\n" +
    "  const q = loadRewriteQueue()\n" +
    "  for (const i of q.items) {\n" +
    "    if (i.id === id) {\n" +
    "      i.status = 'cancelled'\n" +
    "      i.updatedAt = nowIso()\n" +
    "    }\n" +
    "  }\n" +
    "  saveRewriteQueue(q)\n" +
    "  return q\n" +
    "}"
  const add =
    anchor +
    "\n\n" +
    "/** 超次/失败：从 in_progress 退回 pending 或标 cancelled，避免永久卡死 */\n" +
    "export function markRewriteFailed(\n" +
    "  chapterId: string,\n" +
    "  opts?: { cancel?: boolean; reason?: string }\n" +
    "): RewriteQueue {\n" +
    "  const q = loadRewriteQueue()\n" +
    "  for (const i of q.items) {\n" +
    "    if (\n" +
    "      i.chapterId === chapterId &&\n" +
    "      (i.status === 'pending' || i.status === 'in_progress')\n" +
    "    ) {\n" +
    "      i.status = opts?.cancel ? 'cancelled' : 'pending'\n" +
    "      if (opts?.reason) i.reason = opts.reason\n" +
    "      i.updatedAt = nowIso()\n" +
    "    }\n" +
    "  }\n" +
    "  saveRewriteQueue(q)\n" +
    "  return q\n" +
    "}"
  if (!s.includes(anchor)) {
    console.error('rewriteQueue: cancel not found')
    return s
  }
  return s.replace(anchor, add)
})

console.log('phase1 done')