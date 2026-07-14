/**
 * U1 registry polish — normalize CRLF before match
 */
const fs = require('fs')
const path = require('path')

const p = path.join(__dirname, '../src/main/services/agent/tools/registry.ts')
const raw = fs.readFileSync(p, 'utf8')
const eol = raw.includes('\r\n') ? '\r\n' : '\n'
let s = raw.replace(/\r\n/g, '\n')
let n = 0

function patch(label, oldStr, newStr) {
  if (s.includes(newStr.slice(0, Math.min(40, newStr.length))) && !s.includes(oldStr)) {
    console.log(label + ': already')
    return
  }
  if (!s.includes(oldStr)) {
    console.error(label + ': FAIL missing old')
    const key = oldStr.slice(0, 50)
    const i = s.indexOf(key.split('\n')[0])
    console.error('near:', JSON.stringify(s.slice(Math.max(0, i), Math.max(0, i) + 200)))
    process.exit(1)
  }
  s = s.replace(oldStr, newStr)
  n++
  console.log(label + ': ok')
}

// 1) applyScoreMetrics
patch(
  'applyScore',
  '    const s = scoreChapterText(content, { chapterId, persist: true })',
  `    // 评分 bodySha 绑定落盘 md（与 isChapterLanded / gate 一致）
    const safeId = chapterId.replace(/[^\\w\\u4e00-\\u9fa5-]+/g, '_')
    let scoreBody = content
    try {
      scoreBody = readProjectFile(\`chapters/\${safeId}.md\`)
    } catch {
      /* 无盘文件时退回入参 */
    }
    const s = scoreChapterText(scoreBody, { chapterId, persist: true })`
)

// 2) commit force
patch(
  'commitForce',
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
      })`,
  `      const cfg = getConfigInternal()
      // book_run 进行中永久禁 force（无视 forbidForceCommit=false 配置后门）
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
            ? 'book_run 进行中：force 永久禁止。请按 state/gates 报告修订正文/CHANGES 后重提 commit_chapter。'
            : 'forbidForceCommit/autoMode：禁止 force。请按 state/gates 报告修订正文/CHANGES 后重提 commit_chapter。'
        )
      }
      // force 仅在：非 auto、非 book_run、且显式关闭 forbidForce 时可能为 true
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
)

// 3) resume
patch(
  'resume',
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
    }`,
  `        name: 'resume_book_run',
        description:
          '从 pause 恢复全书写书；默认保留 repair 计数（防无限重试）。reset_repair=true 才清零。需再调 auto_write_book 继续推进',
        parameters: {
          type: 'object',
          properties: {
            reset_repair: {
              type: 'boolean',
              description: 'true 时清零 repairAttempt/scoreRepairDone；默认 false 保留'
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
)

// 4) force desc
patch(
  'forceDesc',
  "description: '默认禁止；仅 forbidForceCommit=false 时可用'",
  "description: '默认禁止；book_run/autoMode/forbidForce 下永久拒绝'"
)

if (eol === '\r\n') s = s.replace(/\n/g, '\r\n')
fs.writeFileSync(p, s)
console.log('written patches=', n)