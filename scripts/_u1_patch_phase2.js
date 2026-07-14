const fs = require('fs')
const path = require('path')
const root = process.cwd()

function patchFile(rel, mutator) {
  const p = path.join(root, rel)
  let s = fs.readFileSync(p, 'utf8')
  const next = mutator(s)
  if (next === s) console.log('NO CHANGE', rel)
  else {
    fs.writeFileSync(p, next)
    console.log('PATCHED', rel)
  }
}

// ── bookRunner.ts ──
patchFile('src/main/services/agent/bookRunner.ts', (s) => {
  // imports
  if (!s.includes('contentBodySha')) {
    s = s.replace(
      `import {
  evaluateScorePolicy,
  formatScore,
  loadChapterScore,
  isScoreFreshForBody,
  type ScorePolicyResult
} from '../score'`,
      `import {
  evaluateScorePolicy,
  formatScore,
  loadChapterScore,
  isScoreFreshForBody,
  contentBodySha,
  type ScorePolicyResult
} from '../score'`
    )
  }
  if (!s.includes('markRewriteDone') || !s.includes('markRewriteFailed')) {
    s = s.replace(
      "import { peekRewriteHead, markRewriteInProgress, formatRewriteQueue, hasPendingRewrite, enqueueRewrite } from './rewriteQueue'",
      "import { peekRewriteHead, markRewriteInProgress, markRewriteDone, markRewriteFailed, formatRewriteQueue, hasPendingRewrite, enqueueRewrite } from './rewriteQueue'"
    )
  }

  // isChapterLanded
  const oldLanded =
    `/**
 * 判断某章是否已在磁盘落地（chapters + changes）
 * BookRunner 用其决定是否推进（比「spawn ok」更硬）
 */
export function isChapterLanded(chapterId: string): boolean {
  try {
    const id = chapterId.replace(/[^\\w\\u4e00-\\u9fa5-]+/g, '_')
    const body = readProjectFile(\`chapters/\${id}.md\`)
    if (!body || body.trim().length < 80) return false
    try {
      readProjectFile(\`state/changes/\${id}.json\`)
    } catch {
      return false
    }
    return true
  } catch {
    return false
  }
}`

  const newLanded =
    `/**
 * 判断某章是否已合法落地：chapters + changes + gate ok + bodySha 一致
 * 仅有正文文件不算落地（防假推进）
 */
export function isChapterLanded(chapterId: string): boolean {
  try {
    const id = chapterId.replace(/[^\\w\\u4e00-\\u9fa5-]+/g, '_')
    const body = readProjectFile(\`chapters/\${id}.md\`)
    if (!body || body.trim().length < 80) return false
    try {
      readProjectFile(\`state/changes/\${id}.json\`)
    } catch {
      return false
    }
    // commit 证据：gate.ok + bodySha 与当前正文一致
    try {
      const raw = readProjectFile(\`state/gates/\${id}.json\`)
      const g = JSON.parse(raw) as { ok?: boolean; bodySha256?: string }
      if (!g.ok) return false
      if (g.bodySha256) {
        const sha = contentBodySha(body)
        if (g.bodySha256 !== sha) return false
      }
      // 无 bodySha 的旧 gate：仅 ok 不够严，但仍要求 ok===true
      return true
    } catch {
      return false
    }
  } catch {
    return false
  }
}`

  if (s.includes(oldLanded)) s = s.replace(oldLanded, newLanded)
  else if (!s.includes('gate.ok + bodySha')) {
    console.error('isChapterLanded block not found')
  }

  // evaluateLandedChapterScore — requireScore
  const oldEval =
    `/**
 * 读盘评分并套 scoreFailPolicy。
 * 无分文件时不阻塞推进（避免假 pause）。
 */
export function evaluateLandedChapterScore(chapterId: string): ScorePolicyResult & {
  summary: string
} {
  const cfg = getConfigInternal()
  const min = cfg.minScoreToAdvance ?? 60
  const policy = cfg.scoreFailPolicy ?? 'warn'
  if (cfg.autoScoreOnCommit === false || !min || min <= 0) {
    return {
      total: 100,
      min: 0,
      below: false,
      action: 'pass',
      message: '',
      summary: '（评分关闭或阈值=0，跳过）'
    }
  }
  const s = loadChapterScore(chapterId)
  if (!s) {
    return {
      total: -1,
      min,
      below: false,
      action: 'pass',
      message: '无 state/scores 记录，跳过文笔闸',
      summary: '无评分记录'
    }
  }`

  const newEval =
    `/**
 * 读盘评分并套 scoreFailPolicy。
 * requireScoreOnAdvance（默认 true）时：无分 / bodySha 过期 → pause，禁止 silent 推进。
 */
export function evaluateLandedChapterScore(chapterId: string): ScorePolicyResult & {
  summary: string
} {
  const cfg = getConfigInternal()
  const min = cfg.minScoreToAdvance ?? 60
  const policy = cfg.scoreFailPolicy ?? 'warn'
  const requireScore = cfg.requireScoreOnAdvance !== false
  // 阈值=0 明确关闭文笔闸；autoScore 关但仍可 requireScore（须手动 score_chapter）
  if (!min || min <= 0) {
    return {
      total: 100,
      min: 0,
      below: false,
      action: 'pass',
      message: '',
      summary: '（文笔阈值=0，跳过）'
    }
  }
  const s = loadChapterScore(chapterId)
  if (!s) {
    if (requireScore) {
      return {
        total: -1,
        min,
        below: true,
        action: 'pause',
        message:
          'requireScoreOnAdvance：无 state/scores 记录，禁止推进。请 score_chapter(persist) 或开启 autoScoreOnCommit 后重 commit。',
        summary: '无评分记录（requireScore）'
      }
    }
    return {
      total: -1,
      min,
      below: false,
      action: 'pass',
      message: '无 state/scores 记录，跳过文笔闸',
      summary: '无评分记录'
    }
  }`

  if (s.includes(oldEval)) s = s.replace(oldEval, newEval)
  else if (!s.includes('requireScoreOnAdvance')) {
    console.error('evaluateLandedChapterScore header not found')
  }

  // bodySha stale: when requireScore, force pause (not warn pass-through)
  const oldStale =
    `    if (!isScoreFreshForBody(s, body)) {
      return {
        total: -1,
        min,
        below: true,
        action: policy === 'pause' ? 'pause' : policy === 'editor_once' ? 'need_editor' : 'warn',
        message: '评分 bodySha 与当前正文不一致（改稿后须重 score_chapter / commit）',
        summary: '评分过期（bodySha 不匹配）'
      }
    }`
  const newStale =
    `    if (!isScoreFreshForBody(s, body)) {
      // requireScore 时过期分一律 pause，避免 stale score silent 推进
      const staleAction = requireScore
        ? 'pause'
        : policy === 'pause'
          ? 'pause'
          : policy === 'editor_once'
            ? 'need_editor'
            : 'warn'
      return {
        total: -1,
        min,
        below: true,
        action: staleAction,
        message: '评分 bodySha 与当前正文不一致（改稿后须重 score_chapter / commit）',
        summary: '评分过期（bodySha 不匹配）'
      }
    }`
  if (s.includes(oldStale)) s = s.replace(oldStale, newStale)
  else console.error('stale score block not found')

  // resumeBookRun: keep repair counters
  const oldResume =
    `export function resumeBookRun(): BookRunState {
  const s = loadBookRun()
  if (s.status === 'completed') return s
  if (!s.currentChapterId) {
    s.currentChapterId = s.startId || getNextChapterId()
  }
  // 从 pause 恢复：允许重新计修复次数与文笔修
  s.repairAttempt = 0
  s.scoreRepairDone = false
  s.status = 'running'
  s.lastMessage = \`恢复写书，当前 \${s.currentChapterId}\`
  s.lastError = undefined
  saveBookRun(s)
  try {
    markBatchChapterRunning(s.currentChapterId)
  } catch {
    /* optional */
  }
  return s
}`

  const newResume =
    `export function resumeBookRun(opts?: { resetRepair?: boolean }): BookRunState {
  const s = loadBookRun()
  if (s.status === 'completed') return s
  if (!s.currentChapterId) {
    s.currentChapterId = s.startId || getNextChapterId()
  }
  // 默认保留 repair / scoreRepair 计数，防止 resume 无限重试绕过
  if (opts?.resetRepair) {
    s.repairAttempt = 0
    s.scoreRepairDone = false
  }
  s.status = 'running'
  s.lastMessage =
    \`恢复写书，当前 \${s.currentChapterId}\` +
    (opts?.resetRepair
      ? '（已清零 repair）'
      : \`（保留 repair \${s.repairAttempt}/\${s.maxRepairPerChapter}）\`)
  s.lastError = undefined
  saveBookRun(s)
  try {
    markBatchChapterRunning(s.currentChapterId)
  } catch {
    /* optional */
  }
  return s
}`

  if (s.includes(oldResume)) s = s.replace(oldResume, newResume)
  else if (!s.includes('resetRepair')) {
    console.error('resumeBookRun not found')
  }

  // rewrite head: inject brief into repair path via lastMessage already; improve by storing rewriteBrief
  // On success advance: markRewriteDone
  if (!s.includes('markRewriteDone(chapterId)')) {
    // in resolveScoreGate before advanceToNextChapter
    const advMarker =
      `  // warn / pass / editor 已修完：推进\n` +
      `  const scoreNote =\n`
    const inject =
      `  // rewrite 闭环：协议+文笔允许推进时，清掉该章返工项\n` +
      `  try {\n` +
      `    markRewriteDone(chapterId)\n` +
      `    files.push('agent/rewrite_queue.yaml')\n` +
      `  } catch {\n` +
      `    /* optional */\n` +
      `  }\n\n` +
      `  // warn / pass / editor 已修完：推进\n` +
      `  const scoreNote =\n`
    if (s.includes(advMarker)) s = s.replace(advMarker, inject)
    else console.error('advance marker not found')
  }

  // On repair exhausted: markRewriteFailed stay pending with reason
  if (!s.includes('markRewriteFailed(')) {
    const exh =
      `  try {\n` +
      `    enqueueRewrite({\n` +
      `      chapterId,\n` +
      `      reason: state.lastError || 'repair exhausted',\n` +
      `      brief: state.lastGateSummary?.slice(0, 1500),\n` +
      `      kind: 'gate'\n` +
      `    })\n` +
      `    files.push('agent/rewrite_queue.yaml')\n` +
      `  } catch {\n` +
      `    /* optional */\n` +
      `  }\n` +
      `  state.status = 'paused'\n` +
      `  state.lastMessage = \`章 \${chapterId} 修复次数用尽（\${maxRepair}），已 pause。见 \${BOOK_RUN_LAST_GATE}；rewrite 队列已保留\``

    const exh2 =
      `  try {\n` +
      `    enqueueRewrite({\n` +
      `      chapterId,\n` +
      `      reason: state.lastError || 'repair exhausted',\n` +
      `      brief: state.lastGateSummary?.slice(0, 1500),\n` +
      `      kind: 'gate'\n` +
      `    })\n` +
      `    // 避免永久 in_progress：退回 pending，便于下次队首再消化\n` +
      `    markRewriteFailed(chapterId, {\n` +
      `      reason: state.lastError || 'repair exhausted'\n` +
      `    })\n` +
      `    files.push('agent/rewrite_queue.yaml')\n` +
      `  } catch {\n` +
      `    /* optional */\n` +
      `  }\n` +
      `  state.status = 'paused'\n` +
      `  state.lastMessage = \`章 \${chapterId} 修复次数用尽（\${maxRepair}），已 pause。见 \${BOOK_RUN_LAST_GATE}；rewrite 队列已保留\``

    if (s.includes(exh)) s = s.replace(exh, exh2)
    else console.error('exhaust rewrite block not found')
  }

  // rewrite head: inject brief into buildChapterPlan repair goals
  // When draining rewrite head, if repairAttempt===0 force at least attempt path with brief
  const oldHead =
    `  // 返工队列优先：队首章打断「下一章」推进目标\n` +
    `  try {\n` +
    `    const head = peekRewriteHead()\n` +
    `    if (head && head.chapterId) {\n` +
    `      if (state.currentChapterId !== head.chapterId) {\n` +
    `        state.currentChapterId = head.chapterId\n` +
    `        state.repairAttempt = Math.max(state.repairAttempt, 1)\n` +
    `        state.lastMessage = \`优先返工 \${head.chapterId}: \${head.reason}\`\n` +
    `        saveBookRun(state)\n` +
    `        files.push(BOOK_RUN_PATH)\n` +
    `      }\n` +
    `      markRewriteInProgress(head.id)\n` +
    `      files.push('agent/rewrite_queue.yaml')\n` +
    `    }\n` +
    `  } catch {\n` +
    `    /* optional */\n` +
    `  }`

  const newHead =
    `  // 返工队列优先：队首章打断「下一章」推进目标；brief 注入 lastGateSummary 供 repair\n` +
    `  try {\n` +
    `    const head = peekRewriteHead()\n` +
    `    if (head && head.chapterId) {\n` +
    `      if (state.currentChapterId !== head.chapterId) {\n` +
    `        state.currentChapterId = head.chapterId\n` +
    `        state.repairAttempt = Math.max(state.repairAttempt, 1)\n` +
    `        state.lastMessage = \`优先返工 \${head.chapterId}: \${head.reason}\`\n` +
    `        saveBookRun(state)\n` +
    `        files.push(BOOK_RUN_PATH)\n` +
    `      } else if (state.repairAttempt === 0) {\n` +
    `        // 同章但尚未进入 repair：至少标 1 次，避免当「已落地」直接跳过返工 brief\n` +
    `        state.repairAttempt = Math.max(state.repairAttempt, 1)\n` +
    `      }\n` +
    `      if (head.brief) {\n` +
    `        state.lastGateSummary = [\n` +
    `          \`【返工 brief \${head.kind ?? '?'}】\${head.reason}\`,\n` +
    `          head.brief\n` +
    `        ].join('\\n')\n` +
    `      }\n` +
    `      markRewriteInProgress(head.id)\n` +
    `      files.push('agent/rewrite_queue.yaml')\n` +
    `    }\n` +
    `  } catch {\n` +
    `    /* optional */\n` +
    `  }`

  if (s.includes(oldHead)) s = s.replace(oldHead, newHead)
  else if (!s.includes('返工 brief')) console.error('rewrite head block not found')

  // formatBookRun note about requireScore
  s = s.replace(
    `    '推进条件: 协议门禁 ok 且文笔策略允许（warn 低分可进；editor_once 先改一版；pause 低分停）'`,
    `    '推进条件: gate.ok+bodySha 落地证据；文笔 requireScore + scoreFailPolicy；force 禁止'`
  )

  return s
})

// ── registry.ts force hard when book_run ──
patchFile('src/main/services/agent/tools/registry.ts', (s) => {
  // ensure loadBookRun import if not — already imported from bookRunner
  if (!s.includes('loadBookRun')) {
    console.error('registry missing loadBookRun import')
  }

  const oldForce =
    `      const cfg = getConfigInternal()
      // auto / 严格：禁 force
      if (Boolean(args.force) && (ctx.autoMode || cfg.forbidForceCommit !== false)) {
        return fail(
          'forbidForceCommit/autoMode：禁止 force。请按 state/gates 报告修订正文/CHANGES 后重提 commit_chapter。'
        )
      }
      // auto 时强制旁路关闭语义（write_chapter 已由 strictChapterCommit 拦）
      const result = commitChapter({
        id,
        title: args.title != null ? String(args.title) : undefined,
        content,
        changes: args.changes,
        force: Boolean(args.force) && cfg.forbidForceCommit === false && !ctx.autoMode,
        allowNewCharacters: Boolean(args.allow_new_characters)
      })`

  const newForce =
    `      const cfg = getConfigInternal()
      // force 硬关：autoMode / forbidForce / book_run 进行中一律拒绝
      let bookRunActive = false
      try {
        const br = loadBookRun()
        bookRunActive = br.status === 'running' || br.status === 'paused'
      } catch {
        bookRunActive = false
      }
      if (
        Boolean(args.force) &&
        (ctx.autoMode || cfg.forbidForceCommit !== false || bookRunActive)
      ) {
        return fail(
          bookRunActive
            ? 'book_run 进行中：force 永久禁止。请按 state/gates 报告改稿后重提 commit_chapter。'
            : 'forbidForceCommit/autoMode：禁止 force。请按 state/gates 报告修订正文/CHANGES 后重提 commit_chapter。'
        )
      }
      const result = commitChapter({
        id,
        title: args.title != null ? String(args.title) : undefined,
        content,
        changes: args.changes,
        force:
          Boolean(args.force) &&
          cfg.forbidForceCommit === false &&
          !ctx.autoMode &&
          !bookRunActive,
        allowNewCharacters: Boolean(args.allow_new_characters)
      })`

  if (s.includes(oldForce)) s = s.replace(oldForce, newForce)
  else if (!s.includes('bookRunActive')) {
    console.error('registry force block not found')
  }

  // resume_book_run: optional reset_repair
  const oldResTool =
    `        name: 'resume_book_run',
        description: '从 pause 恢复全书写书；需再调 auto_write_book 继续推进',
        parameters: { type: 'object', properties: {} }
      }
    },
    roles: ORCH_ONLY,
    run: async (_args, ctx) => {
      const state = resumeBookRun()
      ctx.onFileChanged?.(BOOK_RUN_PATH)
      return ok(
        formatBookRun(state) + '\\n\\nTip: 调用 auto_write_book 继续写章',
        \`book_run \${state.status}\`,
        [BOOK_RUN_PATH]
      )
    }`

  const newResTool =
    `        name: 'resume_book_run',
        description:
          '从 pause 恢复全书写书；默认保留 repair 计数。reset_repair=true 才清零。需再调 auto_write_book 继续推进。',
        parameters: {
          type: 'object',
          properties: {
            reset_repair: {
              type: 'boolean',
              description: 'true 时清零 repairAttempt/scoreRepairDone（默认 false）'
            }
          }
        }
      }
    },
    roles: ORCH_ONLY,
    run: async (args, ctx) => {
      const state = resumeBookRun({
        resetRepair: Boolean(args.reset_repair)
      })
      ctx.onFileChanged?.(BOOK_RUN_PATH)
      return ok(
        formatBookRun(state) + '\\n\\nTip: 调用 auto_write_book 继续写章',
        \`book_run \${state.status}\`,
        [BOOK_RUN_PATH]
      )
    }`

  if (s.includes(oldResTool)) s = s.replace(oldResTool, newResTool)
  else if (!s.includes('reset_repair')) console.error('resume_book_run tool not found')

  return s
})

// ── SettingsPage: requireScore checkbox ──
patchFile('src/renderer/components/SettingsPage.tsx', (s) => {
  if (s.includes('requireScoreOnAdvance')) return s
  const needle =
    `            <label className="flex items-center gap-2 text-[12px] text-ink-300">
              <input
                type="checkbox"
                checked={draft.autoScoreOnCommit !== false}
                onChange={(e) =>
                  setDraft({ ...draft, autoScoreOnCommit: e.target.checked })
                }
              />
              commit 后自动评分
            </label>`
  const insert =
    needle +
    `
            <label className="flex items-center gap-2 text-[12px] text-ink-300">
              <input
                type="checkbox"
                checked={draft.requireScoreOnAdvance !== false}
                onChange={(e) =>
                  setDraft({ ...draft, requireScoreOnAdvance: e.target.checked })
                }
              />
              推进前必须有评分（无分/过期分不盲过）
            </label>`
  if (!s.includes(needle)) {
    console.error('settings autoScore label not found')
    return s
  }
  return s.replace(needle, insert)
})

// verify types
const types = fs.readFileSync(path.join(root, 'shared/types.ts'), 'utf8')
console.log('requireScore in types:', types.includes('requireScoreOnAdvance'))

console.log('phase2 done')