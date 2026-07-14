import type {
  AgentRole,
  PlanTask,
  SpawnInput,
  SpawnOutput,
  TaskPlan,
  ToolDefinition,
  ToolHandlerResult,
  NovelProgress
} from '@shared/types'
import { SPECIALIST_ROLES as SPECIALISTS } from '@shared/types'
import { getConfigInternal } from '../../configService'
import {
  exportBook,
  getProjectContextSummary,
  getProjectTree,
  listDir,
  readPrevChapterEnding,
  readProjectFile,
  searchProject,
  summarizeRecentChapters,
  updateChapterHooks,
  writeProjectFile,
  writeYaml,
  backupProject,
  exportBookByVolumes
} from '../../projectService'
import {
  applyChanges,
  commitChapter,
  ensureFactSnapshotFile,
  formatGateReport,
  formatSnapshotBrief,
  loadFactSnapshot,
  packChapterContext,
  runChapterGates,
  saveFactSnapshot,
  ensureLongformStateFiles,
  getNextChapterId,
  getOpenThreadsReport,
  loadGlobalSummary,
  loadStoryBible,
  packLongformMemory,
  retrieveStoryContext,
  saveGlobalSummary,
  saveStoryBible,
  ensureRelationGraphFile,
  loadRelationGraph,
  saveRelationGraph,
  upsertRelationEdge,
  packRelationSlice,
  exportGenealogyMd,
  formatGenealogyMd,
  applyRelationChanges,
  projectRelationsToSnapshot,
  type RelationKind,
  type StoryArc,
  type StoryBible
} from '../../continuity'
import {
  analyzeReference,
  getStyleProfile,
  importReferenceText,
  writeImitateDraft
} from '../../reference'
import { drawGacha } from '../../gacha'
import { fetchUrlText, saveResearchNote, webSearch } from '../../web'
import {
  addMeme,
  ensureMemeBank,
  loadMemeBank,
  MEME_BANK_PATH,
  pickMemes,
  trendFetch,
  updateMemeStatus
} from '../../trend'
import {
  applyCorePlay,
  designCorePlay,
  formatGenreProfile,
  GENRE_PROFILES,
  listGenreCatalog,
  loadCorePlay,
  matchGenreProfiles,
  scanRankBoard
} from '../../market/rankPack'
import {
  designOpening,
  ensureCraftReferenceFiles,
  formatHookPicks,
  getCraftBrief,
  listHookCatalog,
  pickChapterHook,
  planClimaxBeats,
  rotatePayoff
} from '../../market/craftPack'
import {
  assessSuspense,
  auditWritePipeline,
  designEmotionBeat,
  ensureTechniqueReferenceFiles,
  getTechniqueBrief,
  pickDialogueMode,
  pickReversal,
  runQualityChecklist
} from '../../market/techniquePack'
import { appendMemory, trackSessionSkill, getSessionActiveSkills } from '../session'
import {
  createSkill,
  ensureSkillsBootstrap,
  evolveSkill,
  formatSkillsBrief,
  invokeSkill,
  listSkills,
  matchSkills,
  rateSkill,
  recordSkillGateOutcome,
  recordSkillScoreDelta,
  rollbackSkill,
  updateSkill,
  upgradeStaleSkills
} from '../skills'
import {
  formatBatchState,
  getCurrentBatchChapter,
  loadBatchState,
  markBatchChapterDone,
  markBatchChapterFailed,
  markBatchChapterRunning,
  pauseBatchRun,
  planBatchRun,
  resumeBatchRun
} from '../batch'
import { formatScore, listRecentScores, scoreChapterText, evaluateScorePolicy } from '../../score'
import {
  canRoleWritePath,
  denyPathMessage,
  denyToolMessage,
  roleMayUseTool
} from '../roleAcl'
import {
  formatPlanState,
  loadPlanState,
  pausePlan,
  PLAN_STATE_PATH,
  registerPlanCheckpoint,
  resumePlan,
  runPlanToCompletion,
  runPlanWave
} from '../planRunner'
import {
  BOOK_RUN_PATH,
  formatBookRun,
  loadBookRun,
  pauseBookRun,
  resumeBookRun,
  runBookLoop,
  startBookRun
} from '../bookRunner'
import {
  formatCandidatesBrief,
  listChapterCandidates,
  pickChapterCandidate,
  rankCandidates,
  saveChapterCandidate
} from '../candidates'
import {
  formatChapterVersions,
  listChapterVersions,
  restoreChapterVersion
} from '../chapterHistory'
import {
  enqueueRewrite,
  formatRewriteQueue,
  loadRewriteQueue,
  peekRewriteHead
} from '../rewriteQueue'
import { formatUsageReport, checkBudget } from '../../llm/usage'
import { simulateWorldTick } from '../../world/tick'

const ROLE_ENUM = [
  'architect',
  'outline',
  'lore',
  'character',
  'genealogy',
  'writer',
  'editor',
  'continuity'
] as const

export type ToolContext = {
  role: AgentRole
  sessionId?: string
  runId?: string
  onFileChanged?: (path: string) => void
  onAskUser?: (question: string) => void
  onPlan?: (plan: TaskPlan) => void
  spawnAgent?: (input: SpawnInput) => Promise<SpawnOutput>
  spawnSwarm?: (tasks: SpawnInput[], maxConcurrency?: number) => Promise<SpawnOutput[]>
  signal?: AbortSignal
  /** BookRunner / 全自动写书：强制 strict + 禁 force */
  autoMode?: boolean
  /** 每章开始时由 BookRunner 重置子代理计数 */
  resetSubAgentBudget?: () => void
  budget?: {
    hasPlan: boolean
    plan: TaskPlan | null
    subAgentCount: number
    maxSubAgents: number
  }
}

type ToolImpl = {
  def: ToolDefinition
  roles?: AgentRole[]
  isWrite?: boolean
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolHandlerResult>
}

function ok(
  content: string,
  summary?: string,
  filesChanged?: string[],
  extra?: Partial<ToolHandlerResult>
): ToolHandlerResult {
  return {
    ok: true,
    content,
    summary: summary ?? content.slice(0, 120),
    filesChanged,
    ...extra
  }
}

function fail(message: string): ToolHandlerResult {
  return { ok: false, content: message, summary: message }
}


function resolveSkillIds(ctx: ToolContext, explicit?: unknown): string[] {
  const fromArgs = Array.isArray(explicit)
    ? (explicit as unknown[]).map(String).filter(Boolean)
    : []
  if (fromArgs.length) return [...new Set(fromArgs)]
  if (ctx.sessionId) return getSessionActiveSkills(ctx.sessionId)
  return []
}

function applyGateMetrics(
  ctx: ToolContext,
  passed: boolean,
  chapterId: string,
  files: string[]
): string {
  const skillIds = resolveSkillIds(ctx)
  if (!skillIds.length) return ''
  try {
    const rec = recordSkillGateOutcome({ skillIds, passed, chapterId })
    for (const f of rec.filesChanged) {
      files.push(f)
      ctx.onFileChanged?.(f)
    }
    return rec.updated.length
      ? `\n[skill-metrics] gate → ${rec.updated.join(', ')}`
      : ''
  } catch {
    return ''
  }
}

function applyScoreMetrics(
  ctx: ToolContext,
  content: string,
  chapterId: string,
  files: string[],
  forcePersist: boolean
): string {
  const cfg = getConfigInternal()
  const shouldScore = forcePersist || cfg.autoScoreOnCommit !== false
  if (!shouldScore) return ''
  try {
    const recent = listRecentScores(8)
    const baseline =
      recent.length > 0
        ? recent.reduce((a, b) => a + b.total, 0) / recent.length
        : undefined
    // 评分 bodySha 绑定落盘 md（与 isChapterLanded / gate 一致）
    const safeId = chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    let scoreBody = content
    try {
      scoreBody = readProjectFile(`chapters/${safeId}.md`)
    } catch {
      /* 无盘文件时退回入参 */
    }
    const s = scoreChapterText(scoreBody, { chapterId, persist: true })
    const scorePath = `state/scores/${chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.json`
    files.push(scorePath)
    ctx.onFileChanged?.(scorePath)
    const skillIds = resolveSkillIds(ctx)
    let skillNote = ''
    if (skillIds.length) {
      const rec = recordSkillScoreDelta({
        skillIds,
        scoreTotal: s.total,
        baselineTotal: baseline,
        chapterId
      })
      for (const f of rec.filesChanged) {
        files.push(f)
        ctx.onFileChanged?.(f)
      }
      if (rec.updated.length) {
        skillNote = `\n[skill-metrics] scoreDelta → ${rec.updated.join(', ')}`
      }
    }
    const policy = evaluateScorePolicy(s.total, {
      min: cfg.minScoreToAdvance ?? 60,
      policy: cfg.scoreFailPolicy ?? 'warn'
    })
    const policyNote = policy.message
      ? `\n[score-policy|${policy.action}] ${policy.message}`
      : ''
    return `\n\n--- score ---\n${formatScore(s)}${skillNote}${policyNote}`
  } catch (e) {
    return `\n\n[score-skip] ${e instanceof Error ? e.message : String(e)}`
  }
}


function flattenTree(nodes: ReturnType<typeof getProjectTree>, prefix = ''): string[] {
  const lines: string[] = []
  for (const n of nodes) {
    const p = prefix ? `${prefix}/${n.name}` : n.name
    lines.push(n.type === 'dir' ? `${p}/` : p)
    if (n.children) lines.push(...flattenTree(n.children, p))
  }
  return lines
}

function guardWrite(args: Record<string, unknown>): ToolHandlerResult | null {
  const mode = getConfigInternal().writeMode
  if (mode !== 'confirm') return null
  const reason = String(args.reason ?? args.write_reason ?? '').trim()
  if (!reason) {
    return fail(
      'writeMode=confirm：写操作必须带 reason 字段说明写入原因（用户已在对话中授权或明确要求时）。'
    )
  }
  return null
}

function formatSpawnOutput(role: string, r: SpawnOutput): string {
  return [
    `子代理 ${role} ${r.ok ? '完成' : '失败'}`,
    r.taskId ? `taskId: ${r.taskId}` : '',
    r.handoffPath ? `handoff: ${r.handoffPath}` : '',
    `摘要: ${r.summary}`,
    `关键事实: ${(r.facts ?? []).join('; ') || '无'}`,
    `风险: ${(r.risks ?? []).join('; ') || '无'}`,
    `产出: ${(r.artifacts ?? r.filesChanged).join(', ') || '无'}`,
    r.next_hooks?.length ? `钩子: ${r.next_hooks.join(' | ')}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

function parseTasks(raw: unknown): PlanTask[] {
  if (!Array.isArray(raw)) return []
  return raw.map((t, i) => {
    const o = (t ?? {}) as Record<string, unknown>
    return {
      id: String(o.id ?? `t${i + 1}`),
      role: String(o.role ?? 'writer'),
      goal: String(o.goal ?? ''),
      dependsOn: Array.isArray(o.dependsOn)
        ? o.dependsOn.map(String)
        : Array.isArray(o.depends_on)
          ? (o.depends_on as unknown[]).map(String)
          : undefined,
      parallelGroup: o.parallelGroup
        ? String(o.parallelGroup)
        : o.parallel_group
          ? String(o.parallel_group)
          : undefined,
      phase: o.phase ? String(o.phase) : undefined,
      contextPaths: Array.isArray(o.context_paths)
        ? (o.context_paths as unknown[]).map(String)
        : Array.isArray(o.contextPaths)
          ? (o.contextPaths as unknown[]).map(String)
          : undefined
    }
  })
}

const ORCH_ONLY = ['orchestrator'] as AgentRole[]

const tools: ToolImpl[] = [
  {
    def: {
      type: 'function',
      function: {
        name: 'list_project',
        description: '列出小说项目文件树（相对路径）',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '子目录相对路径，可空' }
          }
        }
      }
    },
    run: async (args) => {
      const sub = String(args.path ?? '')
      if (sub) {
        const files = listDir(sub)
        return ok(JSON.stringify(files, null, 2), `列出 ${sub}: ${files.length} 项`)
      }
      const tree = getProjectTree()
      const lines = flattenTree(tree)
      return ok(lines.join('\n'), `项目文件 ${lines.length} 项`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'read_file',
        description: '读取项目内文件',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '相对路径' }
          },
          required: ['path']
        }
      }
    },
    run: async (args) => {
      const path = String(args.path ?? '')
      if (!path) return fail('path 必填')
      try {
        const text = readProjectFile(path)
        const clipped = text.length > 30_000 ? text.slice(0, 30_000) + '\n…(截断)' : text
        return ok(clipped, `读取 ${path} (${text.length} 字)`)
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'write_file',
        description: '写入/覆盖项目内文件。writeMode=confirm 时必须提供 reason。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            content: { type: 'string' },
            reason: { type: 'string', description: 'confirm 模式下的写入原因' }
          },
          required: ['path', 'content']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const path = String(args.path ?? '')
      const content = String(args.content ?? '')
      if (!path) return fail('path 必填')
      if (!canRoleWritePath(ctx.role, path)) {
        return fail(denyPathMessage(ctx.role, path))
      }
      // strict：禁止裸写 chapters/* 正文（草稿请用 drafts/ 或 commit_chapter）
      if (getConfigInternal().strictChapterCommit) {
        const norm = path.replace(/\\/g, '/')
        if (
          (norm.startsWith('chapters/') || norm === 'chapters') &&
          /\.md$/i.test(norm)
        ) {
          return fail(
            'strictChapterCommit=true：禁止 write_file 直写 chapters/*，请用 commit_chapter（正文+CHANGES+门禁）'
          )
        }
      }
      try {
        writeProjectFile(path, content)
        ctx.onFileChanged?.(path)
        return ok(`已写入 ${path}`, `写入 ${path}`, [path])
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'search_project',
        description: '在项目文本中搜索关键词',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            max_hits: { type: 'number' }
          },
          required: ['query']
        }
      }
    },
    run: async (args) => {
      const query = String(args.query ?? '')
      if (!query) return fail('query 必填')
      const hits = searchProject(query, Number(args.max_hits) || 30)
      return ok(JSON.stringify(hits, null, 2), `命中 ${hits.length} 条`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'plan_tasks',
        description:
          '注册本轮任务计划（DAG）。大任务/写章前必调。tasks[].role 为专家角色；parallelGroup 相同可并行；写章流水线: outline→lore/character/genealogy→writer→editor→continuity',
        parameters: {
          type: 'object',
          properties: {
            intent: { type: 'string', description: '用户意图摘要' },
            is_chapter_work: {
              type: 'boolean',
              description: '是否写章类任务（强制串行写正文）'
            },
            notes: { type: 'string' },
            auto_run: {
              type: 'boolean',
              description: 'true 时登记后立即 run_plan 执行 DAG（写章推荐）'
            },
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  role: {
                    type: 'string',
                    enum: [...ROLE_ENUM]
                  },
                  goal: { type: 'string' },
                  depends_on: { type: 'array', items: { type: 'string' } },
                  parallel_group: { type: 'string' },
                  phase: { type: 'string' },
                  context_paths: { type: 'array', items: { type: 'string' } }
                },
                required: ['id', 'role', 'goal']
              }
            }
          },
          required: ['intent', 'tasks']
        }
      }
    },
    roles: ORCH_ONLY,
    run: async (args, ctx) => {
      const tasks = parseTasks(args.tasks)
      if (!tasks.length) return fail('tasks 不能为空')
      for (const t of tasks) {
        if (!t.goal.trim()) return fail(`任务 ${t.id} 的 goal 为空`)
        if (!SPECIALISTS.includes(t.role as AgentRole)) {
          return fail(`任务 ${t.id} 非法 role: ${t.role}`)
        }
      }
      // 防伪并行：写章时多个 writer 必须不同 depends / 不可同 parallel
      const writers = tasks.filter((t) => t.role === 'writer')
      if (writers.length > 1) {
        const groups = new Set(writers.map((w) => w.parallelGroup || '_solo'))
        if (groups.size < writers.length && writers.some((w) => w.parallelGroup)) {
          return fail('多个 writer 不可放入同一 parallel_group（禁止并行写多章）')
        }
      }
      const plan: TaskPlan = {
        intent: String(args.intent ?? ''),
        isChapterWork: Boolean(args.is_chapter_work),
        tasks,
        notes: args.notes ? String(args.notes) : undefined
      }
      ctx.onPlan?.(plan)
      const cfg = getConfigInternal()
      const phaseGates =
        plan.isChapterWork && cfg.chapterPhaseGates !== false
      let planStatePath = PLAN_STATE_PATH
      try {
        const state = registerPlanCheckpoint(plan, {
          runId: ctx.runId,
          chapterPhaseGates: phaseGates
        })
        planStatePath = PLAN_STATE_PATH
        ctx.onFileChanged?.(PLAN_STATE_PATH)
        ctx.onFileChanged?.('agent/last_plan.json')
        const lines = tasks.map(
          (t) =>
            `- [${t.id}] ${t.role}: ${t.goal.slice(0, 80)}${t.parallelGroup ? ` ∥${t.parallelGroup}` : ''}${t.dependsOn?.length ? ` ←${t.dependsOn.join(',')}` : ''}`
        )
        const ready = state.nodes.filter((n) => n.status === 'ready').map((n) => n.id)
        let body = [
            `计划已登记（${tasks.length} 步）→ agent/last_plan.json + ${PLAN_STATE_PATH}`,
            `意图: ${plan.intent}`,
            `写章: ${plan.isChapterWork} | 阶段门: ${phaseGates ? 'on' : 'off'}`,
            lines.join('\n'),
            '',
            `就绪节点: ${ready.join(', ') || '（无）'}`,
            '执行方式：',
            '  1) run_plan（推荐：按 dependsOn 波次自动 spawn）',
            '  2) 或手动 spawn_agent(task_id, depends_on) — 依赖未完成会被硬拦'
          ].join('\n')
        const filesOut = [PLAN_STATE_PATH, 'agent/last_plan.json']
        const wantAuto =
          args.auto_run === true ||
          (args.auto_run == null && plan.isChapterWork)
        if (wantAuto && ctx.spawnAgent && ctx.spawnSwarm && ctx.runId) {
          try {
            const exec = await runPlanToCompletion({
              runId: ctx.runId,
              spawnOne: ctx.spawnAgent,
              spawnSwarm: ctx.spawnSwarm,
              maxConcurrency: Number(args.max_concurrency) || undefined,
              signal: ctx.signal,
              maxWaves: Number(args.max_waves) || 16
            })
            filesOut.push(...exec.filesChanged)
            body += '\n\n--- auto_run ---\n' + exec.message
            for (const f of exec.filesChanged) ctx.onFileChanged?.(f)
          } catch (e) {
            body +=
              '\n\nauto_run 失败: ' + (e instanceof Error ? e.message : String(e))
          }
        }
        return ok(body, `计划 ${tasks.length} 步`, filesOut)
      } catch (e) {
        // 无项目时仍登记内存 plan
        const lines = tasks.map(
          (t) =>
            `- [${t.id}] ${t.role}: ${t.goal.slice(0, 80)}${t.dependsOn?.length ? ` ←${t.dependsOn.join(',')}` : ''}`
        )
        return ok(
          `计划已登记（内存，未落盘）\n${lines.join('\n')}\n错误: ${e instanceof Error ? e.message : String(e)}`,
          `计划 ${tasks.length} 步`
        )
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'run_plan',
        description:
          '按 plan_tasks 的 DAG 执行：就绪节点自动 spawn（非 writer 可并行，writer 串行）。until_done=true 时多波直到完成/失败 pause。',
        parameters: {
          type: 'object',
          properties: {
            until_done: {
              type: 'boolean',
              description: '默认 true：循环波次直到无 ready；false 只跑一波'
            },
            max_waves: { type: 'number', description: '最多波次数，默认 16' },
            max_concurrency: { type: 'number' }
          }
        }
      }
    },
    roles: ORCH_ONLY,
    run: async (args, ctx) => {
      if (!ctx.spawnAgent || !ctx.spawnSwarm) {
        return fail('当前上下文不可 spawn，无法 run_plan')
      }
      const runId = ctx.runId
      if (!runId) return fail('缺少 runId，无法执行计划')
      const untilDone = args.until_done !== false
      try {
        const result = untilDone
          ? await runPlanToCompletion({
              runId,
              spawnOne: ctx.spawnAgent,
              spawnSwarm: ctx.spawnSwarm,
              maxConcurrency: Number(args.max_concurrency) || undefined,
              signal: ctx.signal,
              maxWaves: Number(args.max_waves) || 16
            })
          : await runPlanWave({
              runId,
              spawnOne: ctx.spawnAgent,
              spawnSwarm: ctx.spawnSwarm,
              maxConcurrency: Number(args.max_concurrency) || undefined,
              signal: ctx.signal
            })
        for (const f of result.filesChanged) ctx.onFileChanged?.(f)
        return {
          ok: result.state.status !== 'failed' && result.state.status !== 'paused',
          content: result.message,
          summary: `plan ${result.state.status}`,
          filesChanged: result.filesChanged
        }
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_plan_status',
        description: '读取 agent/plan_state.yaml：节点状态、就绪列表、阶段门开关',
        parameters: { type: 'object', properties: {} }
      }
    },
    roles: ORCH_ONLY,
    run: async () => {
      const state = loadPlanState()
      return ok(formatPlanState(state), `plan ${state.status}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pause_plan',
        description: '暂停当前 DAG 计划（失败节点保留）',
        parameters: {
          type: 'object',
          properties: { reason: { type: 'string' } }
        }
      }
    },
    roles: ORCH_ONLY,
    run: async (args, ctx) => {
      const state = pausePlan(args.reason != null ? String(args.reason) : undefined)
      ctx.onFileChanged?.(PLAN_STATE_PATH)
      return ok(formatPlanState(state), 'plan paused', [PLAN_STATE_PATH])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'resume_plan',
        description: '从 pause/failed 恢复计划（失败节点保持 failed，其余重算 ready）',
        parameters: { type: 'object', properties: {} }
      }
    },
    roles: ORCH_ONLY,
    run: async (_args, ctx) => {
      const state = resumePlan()
      ctx.onFileChanged?.(PLAN_STATE_PATH)
      return ok(
        formatPlanState(state) + '\n\nTip: 调用 run_plan 继续执行就绪节点',
        `plan ${state.status}`,
        [PLAN_STATE_PATH]
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'upsert_character',
        description: '创建或更新角色卡 characters/{id}.md',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            content: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['id', 'content']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const id = String(args.id ?? '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
      const name = String(args.name ?? id)
      const body = String(args.content ?? '')
      const path = `characters/${id}.md`
      const md = body.startsWith('#') ? body : `# ${name}\n\n${body}`
      writeProjectFile(path, md)
      ctx.onFileChanged?.(path)
      return ok(`角色已写入 ${path}`, `角色 ${name}`, [path])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'upsert_setting',
        description: '创建或更新设定 settings/{id}.md',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            content: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['id', 'content']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const id = String(args.id ?? '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
      const title = String(args.title ?? id)
      const body = String(args.content ?? '')
      const path = `settings/${id}.md`
      const md = body.startsWith('#') ? body : `# ${title}\n\n${body}`
      writeProjectFile(path, md)
      ctx.onFileChanged?.(path)
      return ok(`设定已写入 ${path}`, `设定 ${title}`, [path])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'write_outline',
        description: '写卷纲、章纲或章节蓝图（blueprint 供门禁出场检查）',
        parameters: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['volume', 'chapter', 'blueprint'] },
            id: { type: 'string' },
            content: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['kind', 'id', 'content']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const kind = String(args.kind ?? 'chapter')
      const id = String(args.id ?? '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
      const content = String(args.content ?? '')
      const path =
        kind === 'volume'
          ? `outlines/volumes/${id}.md`
          : kind === 'blueprint'
            ? `outlines/blueprints/${id}.md`
            : `outlines/chapters/${id}.md`
      writeProjectFile(path, content)
      ctx.onFileChanged?.(path)
      return ok(`大纲已写入 ${path}`, `大纲 ${id}`, [path])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'write_chapter',
        description:
          '【简易写章】直接写 chapters/，不跑门禁、不回写事实快照。正式闭环请用 commit_chapter（正文+12类CHANGES+6门禁）。',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            content: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['id', 'content']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      if (getConfigInternal().strictChapterCommit) {
        return fail(
          'strictChapterCommit=true：请使用 commit_chapter（正文+CHANGES+门禁），禁止 write_chapter'
        )
      }
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const id = String(args.id ?? '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
      const title = String(args.title ?? id)
      const content = String(args.content ?? '')
      const path = `chapters/${id}.md`
      const md = content.startsWith('#') ? content : `# ${title}\n\n${content}`
      writeProjectFile(path, md)
      ctx.onFileChanged?.(path)
      return ok(
        `正文已写入 ${path}（未跑门禁；正式写章请用 commit_chapter）`,
        `章节 ${title}`,
        [path]
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'read_prev_chapter_ending',
        description: '读取上一章结尾与 progress 钩子，写新章前必调',
        parameters: {
          type: 'object',
          properties: {
            max_chars: { type: 'number', description: '结尾截取字数，默认 800' }
          }
        }
      }
    },
    run: async (args) => {
      const res = readPrevChapterEnding(Number(args.max_chars) || 800)
      const body = JSON.stringify(
        {
          prevPath: res.path,
          ending: res.ending,
          progress: res.progress
        },
        null,
        2
      )
      return ok(body, res.path ? `上一章 ${res.path}` : '无上一章')
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'update_chapter_hooks',
        description:
          '更新 state/progress.yaml：章末钩子、下一章开头承接、核心悬念（写章后必调）',
        parameters: {
          type: 'object',
          properties: {
            current_chapter: { type: 'string' },
            last_ending: { type: 'string', description: '本章最后有效段落摘要' },
            chapter_hook: { type: 'string', description: '本章结尾悬念' },
            next_opening: { type: 'string', description: '下一章开头承接点' },
            next_core_suspense: { type: 'string', description: '下一章核心悬念' },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const patch: Partial<NovelProgress> = {}
      if (args.current_chapter != null) patch.currentChapter = String(args.current_chapter)
      if (args.last_ending != null) patch.lastEnding = String(args.last_ending)
      if (args.chapter_hook != null) patch.chapterHook = String(args.chapter_hook)
      if (args.next_opening != null) patch.nextOpening = String(args.next_opening)
      if (args.next_core_suspense != null)
        patch.nextCoreSuspense = String(args.next_core_suspense)
      const next = updateChapterHooks(patch)
      ctx.onFileChanged?.('state/progress.yaml')
      return ok(JSON.stringify(next, null, 2), '已更新章钩子', ['state/progress.yaml'])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'assert_continuity_checklist',
        description: '输出连贯性自检清单（含 15 维事实快照），不写文件',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      ensureFactSnapshotFile()
      const parts: string[] = [formatSnapshotBrief(loadFactSnapshot(), 4000)]
      for (const f of [
        'state/progress.yaml',
        'state/plot_threads.yaml',
        'state/character_state.yaml',
        'state/continuity.yaml'
      ]) {
        try {
          parts.push(`## ${f}\n${readProjectFile(f).slice(0, 2000)}`)
        } catch {
          parts.push(`## ${f}\n(空)`)
        }
      }
      parts.push(
        '\n## 检查项（请在回复中逐项回答）\n- 上一章结尾是否被承接？\n- 人设是否 OOC？\n- 伏笔是否自相矛盾？\n- 时间线/地点是否跳变？\n- 章末钩子是否可执行？\n- 事实快照与正文是否一致？'
      )
      return ok(parts.join('\n\n'), '连贯性清单')
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pack_chapter_context',
        description:
          '写章前打包本章任务包：分层记忆(全局/卷/开放线/检索) + 15维事实快照 + 章纲/蓝图 + 前章尾段 + CHANGES 格式。5000章级防跑偏必调。',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string', description: '如 ch-0001' },
            query_hints: {
              type: 'string',
              description: '可选检索提示（本章关键词/人物/地点），提升相关记忆召回'
            },
            recent_summaries: { type: 'number', description: '近章摘要条数，默认 5' }
          },
          required: ['chapter_id']
        }
      }
    },
    run: async (args) => {
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      ensureFactSnapshotFile()
      ensureLongformStateFiles()
      const packed = packChapterContext(chapterId, {
        queryHints: args.query_hints != null ? String(args.query_hints) : undefined,
        recentSummaries: Number(args.recent_summaries) || 5
      })
      return ok(packed.text, `任务包 ${chapterId}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'retrieve_story_memory',
        description:
          '分通道检索分层记忆。channel=facts|craft|benchmark|all。近200章摘要+早期抽样+卷摘要；输出含 scannedRange，勿假设读过全书正文。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            top_k: { type: 'number' },
            max_chars: { type: 'number' },
            channel: {
              type: 'string',
              enum: ['facts', 'craft', 'benchmark', 'all'],
              description: 'facts=现状；craft=写法；benchmark=参考结构（禁抄）'
            }
          },
          required: ['query']
        }
      }
    },
    run: async (args) => {
      ensureLongformStateFiles()
      const query = String(args.query ?? '').trim()
      if (!query) return fail('query 必填')
      const ch = String(args.channel ?? 'all') as
        | 'facts'
        | 'craft'
        | 'benchmark'
        | 'all'
      const res = retrieveStoryContext(query, {
        topK: Number(args.top_k) || 8,
        maxChars: Number(args.max_chars) || 6000,
        channel: ch
      })
      return ok(
        res.packed,
        `检索 ${res.hits.length} 条 · ${res.coverage.scannedRange.slice(0, 80)}`
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_open_threads',
        description:
          '开放剧情线/伏笔账本：活跃伏笔、逾期坑、故事弧线、冲突、截止约束。连写时每 5 章必查。',
        parameters: {
          type: 'object',
          properties: {
            current_chapter_num: { type: 'number', description: '当前章号数字，可空' }
          }
        }
      }
    },
    run: async (args) => {
      ensureLongformStateFiles()
      const n =
        args.current_chapter_num != null ? Number(args.current_chapter_num) : undefined
      return ok(getOpenThreadsReport(Number.isFinite(n) ? n : undefined), '开放剧情线')
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_timeline',
        description:
          '读取全书时间线（fact_snapshot.timeline）。每条应有章 id + 跨度(period/elapsed) + 事件。写并行线/闪回前必查。',
        parameters: {
          type: 'object',
          properties: {
            max_entries: { type: 'number', description: '最多返回条数，默认 80' },
            from_chapter: { type: 'string', description: '可选：仅该章及之后' }
          }
        }
      }
    },
    run: async (args) => {
      ensureFactSnapshotFile()
      const snap = loadFactSnapshot()
      let rows = snap.timeline ?? []
      const from = args.from_chapter != null ? String(args.from_chapter).trim() : ''
      if (from) {
        const fromN = parseInt(from.match(/(\d+)/)?.[1] ?? '0', 10)
        if (fromN > 0) {
          rows = rows.filter((t) => {
            const n = parseInt(String(t.chapterId ?? '').match(/(\d+)/)?.[1] ?? '0', 10)
            return !n || n >= fromN
          })
        }
      }
      const max = Math.min(500, Math.max(1, Number(args.max_entries) || 80))
      const slice = rows.slice(-max)
      const lines = [
        `# 全书时间线（${slice.length}/${rows.length} 条，近端）`,
        '格式: 章 | 跨度 | 事件',
        ...slice.map((t) => {
          const span = [t.period, t.elapsed].filter(Boolean).join(' / ') || '（未标）'
          return `- ${t.chapterId ?? '?'}\t[${span}]\t${t.event ?? ''}`
        }),
        '',
        '说明: commit 时 CHANGES.time_advance 必填；strictTimelineGate 下缺失为 error 挡落地；period 建议 即时|数小时|数日|数月|数年|不明'
      ]
      return ok(lines.join('\n'), `时间线 ${slice.length}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_story_bible',
        description: '读取故事圣经 state/story_bible.yaml（premise/铁律/弧线/目标章数）',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      ensureLongformStateFiles()
      return ok(JSON.stringify(loadStoryBible(), null, 2), '故事圣经')
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'suggest_titles',
        description:
          '根据 premise/brief 生成 3～5 个书名候选，写入 story_bible.titleCandidates（旁路，不阻塞写书）。可传入 titles 手填。',
        parameters: {
          type: 'object',
          properties: {
            titles: {
              type: 'array',
              items: { type: 'string' },
              description: '若提供则直接采用；否则从 premise 启发式生成'
            },
            brief: { type: 'string', description: '可选覆盖 premise 的一句话' },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      ensureLongformStateFiles()
      const bible = loadStoryBible()
      const seed =
        (args.brief != null ? String(args.brief) : '') ||
        bible.premise ||
        ''
      let titles: string[] = Array.isArray(args.titles)
        ? (args.titles as unknown[]).map(String).map((s) => s.trim()).filter(Boolean)
        : []
      if (!titles.length) {
        const g = (bible.genre || '都市').replace(/小说|网文/g, '').trim() || '都市'
        // 取 premise 里更像「钩子词」的片段，避免整句切片成抽象残句
        const raw = seed.replace(/[\s，。！？、：；“”"'《》【】\[\]()（）]+/g, ' ').trim()
        const tokens = raw.split(/\s+/).filter((t) => t.length >= 2 && t.length <= 8)
        const hook =
          tokens.find((t) => /系统|重生|开局|斩|神|退婚|精神病院|读心|宗门|末世|战神|神医/.test(t)) ||
          tokens[0]?.slice(0, 6) ||
          '逆袭'
        // 网文起名：关键词+爽点+钩子（零成本规则；architect 可再精修）
        titles = [
          `我在${g}里靠${hook}杀穿`,
          `开局${hook}，全场跪求`,
          `${g}${hook}：退婚当晚编制找上门`,
          `考核失效夜，${hook}名额只剩一个`,
          `从${hook}底层卷到${g}顶点`
        ]
          .map((x) => x.slice(0, 28))
          .filter((v, i, a) => a.indexOf(v) === i)
          .slice(0, 5)
      }
      bible.titleCandidates = titles.slice(0, 8)
      const path = saveStoryBible(bible)
      ctx.onFileChanged?.(path)
      try {
        const side = [
          '# 标题候选',
          '',
          ...titles.map((t, i) => `${i + 1}. ${t}`),
          '',
          `生成于: ${new Date().toISOString()}`,
          seed ? `依据: ${seed.slice(0, 200)}` : ''
        ]
          .filter(Boolean)
          .join('\n')
        writeProjectFile('state/title_candidates.md', side)
        ctx.onFileChanged?.('state/title_candidates.md')
      } catch {
        /* optional */
      }
      return ok(
        JSON.stringify({ titleCandidates: bible.titleCandidates }, null, 2),
        `titles ${titles.length}`,
        [path, 'state/title_candidates.md']
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'update_story_bible',
        description:
          '更新故事圣经（长篇主线锚点）。建议 targetChapters=5000。可合并 arcs。防跑偏铁律写 iron_laws。',
        parameters: {
          type: 'object',
          properties: {
            premise: { type: 'string' },
            genre: { type: 'string' },
            protagonist_arc: { type: 'string' },
            iron_laws: { type: 'array', items: { type: 'string' } },
            bans: { type: 'array', items: { type: 'string' } },
            pacing_notes: { type: 'string' },
            target_chapters: { type: 'number', description: '如 5000' },
            sell_points: { type: 'array', items: { type: 'string' }, description: '核心卖点列表' },
            first30_promise: { type: 'string', description: '前30章读者承诺' },
            reader_feel: { type: 'string', description: '目标阅读体验' },
            title_candidates: { type: 'array', items: { type: 'string' }, description: '书名候选' },
            arcs: {
              type: 'array',
              description: '完整替换 arcs 时传入；元素含 id/title/status/kind/summary/dueByChapter',
              items: { type: 'object' }
            },
            upsert_arc: {
              type: 'object',
              description: '合并单条弧线（按 id）',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                kind: { type: 'string' },
                status: {
                  type: 'string',
                  enum: ['planned', 'active', 'climax', 'resolved', 'abandoned']
                },
                priority: { type: 'number' },
                summary: { type: 'string' },
                dueByChapter: { type: 'number' },
                setupChapter: { type: 'string' },
                resolveChapter: { type: 'string' }
              }
            },
            main_focus: { type: 'string', description: '同步写入 global_summary.mainFocus' },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      ensureLongformStateFiles()
      const cur = loadStoryBible()
      const next: StoryBible = {
        ...cur,
        version: 1,
        premise: args.premise != null ? String(args.premise) : cur.premise,
        genre: args.genre != null ? String(args.genre) : cur.genre,
        protagonistArc:
          args.protagonist_arc != null ? String(args.protagonist_arc) : cur.protagonistArc,
        ironLaws: Array.isArray(args.iron_laws)
          ? (args.iron_laws as unknown[]).map(String)
          : cur.ironLaws,
        bans: Array.isArray(args.bans) ? (args.bans as unknown[]).map(String) : cur.bans,
        pacingNotes: args.pacing_notes != null ? String(args.pacing_notes) : cur.pacingNotes,
        targetChapters:
          args.target_chapters != null ? Number(args.target_chapters) : cur.targetChapters,
        sellPoints: Array.isArray(args.sell_points)
          ? (args.sell_points as unknown[]).map(String)
          : cur.sellPoints,
        first30Promise:
          args.first30_promise != null ? String(args.first30_promise) : cur.first30Promise,
        readerFeel: args.reader_feel != null ? String(args.reader_feel) : cur.readerFeel,
        titleCandidates: Array.isArray(args.title_candidates)
          ? (args.title_candidates as unknown[]).map(String)
          : cur.titleCandidates,
        arcs: cur.arcs
      }
      if (Array.isArray(args.arcs)) {
        next.arcs = (args.arcs as Array<Record<string, unknown>>).map((a, i) => ({
          id: String(a.id ?? `arc-${i + 1}`),
          title: String(a.title ?? a.id ?? `弧线${i + 1}`),
          kind: a.kind != null ? String(a.kind) : undefined,
          status: (String(a.status ?? 'active') as StoryArc['status']) || 'active',
          priority: a.priority != null ? Number(a.priority) : undefined,
          summary: a.summary != null ? String(a.summary) : undefined,
          dueByChapter: a.dueByChapter != null ? Number(a.dueByChapter) : undefined,
          setupChapter: a.setupChapter != null ? String(a.setupChapter) : undefined,
          resolveChapter: a.resolveChapter != null ? String(a.resolveChapter) : undefined
        }))
      }
      if (args.upsert_arc && typeof args.upsert_arc === 'object') {
        const u = args.upsert_arc as Record<string, unknown>
        const id = String(u.id ?? '').trim()
        if (!id) return fail('upsert_arc.id 必填')
        const prev = next.arcs.find((a) => a.id === id)
        const arc: StoryArc = {
          id,
          title: String(u.title ?? prev?.title ?? id),
          kind: u.kind != null ? String(u.kind) : prev?.kind,
          status: (String(u.status ?? prev?.status ?? 'active') as StoryArc['status']) || 'active',
          priority: u.priority != null ? Number(u.priority) : prev?.priority,
          summary: u.summary != null ? String(u.summary) : prev?.summary,
          dueByChapter:
            u.dueByChapter != null ? Number(u.dueByChapter) : prev?.dueByChapter,
          setupChapter:
            u.setupChapter != null ? String(u.setupChapter) : prev?.setupChapter,
          resolveChapter:
            u.resolveChapter != null ? String(u.resolveChapter) : prev?.resolveChapter,
          beats: prev?.beats
        }
        next.arcs = [...next.arcs.filter((a) => a.id !== id), arc]
      }
      const files = [saveStoryBible(next)]
      if (args.main_focus != null) {
        const g = loadGlobalSummary()
        g.mainFocus = String(args.main_focus)
        files.push(saveGlobalSummary(g))
      }
      for (const f of files) ctx.onFileChanged?.(f)
      return ok(JSON.stringify(next, null, 2), '已更新故事圣经', files)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_global_summary',
        description: '读取全书滚动摘要 state/global_summary.yaml',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      ensureLongformStateFiles()
      return ok(JSON.stringify(loadGlobalSummary(), null, 2), '全局摘要')
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'update_global_summary',
        description: '更新全局主线焦点 / logline / redLines（滚动正文由 commit_chapter 自动累积）',
        parameters: {
          type: 'object',
          properties: {
            logline: { type: 'string' },
            main_focus: { type: 'string' },
            red_lines: { type: 'array', items: { type: 'string' } },
            rolling_append: { type: 'string', description: '手动追加一段滚动摘要' },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      ensureLongformStateFiles()
      const g = loadGlobalSummary()
      if (args.logline != null) g.logline = String(args.logline)
      if (args.main_focus != null) g.mainFocus = String(args.main_focus)
      if (Array.isArray(args.red_lines)) g.redLines = (args.red_lines as unknown[]).map(String)
      if (args.rolling_append != null) {
        const add = String(args.rolling_append).trim()
        if (add) {
          let rolling = (g.rolling ? g.rolling + '\n' : '') + add
          if (rolling.length > 12000) {
            rolling =
              rolling.slice(0, 3000) + '\n…(中段已压缩，见卷摘要)…\n' + rolling.slice(-8000)
          }
          g.rolling = rolling
        }
      }
      const path = saveGlobalSummary(g)
      ctx.onFileChanged?.(path)
      return ok(JSON.stringify(g, null, 2), '已更新全局摘要', [path])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'plan_batch_write',
        description:
          '生成 N 章串行连写计划（最多 50 章/批）。返回章节 id 列表与强制流水线说明。禁止并行写多章。',
        parameters: {
          type: 'object',
          properties: {
            count: { type: 'number', description: '章数 1-50' },
            start_id: { type: 'string', description: '起始章 id，默认下一章' }
          },
          required: ['count']
        }
      }
    },
    run: async (args, ctx) => {
      ensureLongformStateFiles()
      const count = Math.min(50, Math.max(1, Number(args.count) || 1))
      const startId = args.start_id != null ? String(args.start_id) : undefined
      const { state, planText, filesChanged } = planBatchRun({
        count,
        startId,
        notes: args.notes != null ? String(args.notes) : undefined
      })
      for (const f of filesChanged) ctx.onFileChanged?.(f)
      return ok(
        planText +
          `\n\nnext: ${getNextChapterId()}` +
          `\n\n` +
          formatBatchState(state) +
          '\n\nTip: run_batch_write to start; commit auto mark done.',
        `batch plan ${state.chapters.length}`,
        filesChanged
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_next_chapter_id',
        description: '根据已有 chapters/ 计算下一章 id（ch-0001 格式）',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      ensureLongformStateFiles()
      const id = getNextChapterId()
      return ok(id, `下一章 ${id}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'run_batch_write',
        description:
          'Start batch write state machine (agent/batch_state.yaml). Plans if empty. Returns current chapter id. Does not auto-write body.',
        parameters: {
          type: 'object',
          properties: {
            count: { type: 'number', description: 'chapters 1-50 if no plan' },
            start_id: { type: 'string' },
            notes: { type: 'string' }
          }
        }
      }
    },
    run: async (args, ctx) => {
      ensureLongformStateFiles()
      let state = loadBatchState()
      const files: string[] = []
      if (!state.chapters.length || state.status === 'idle' || state.status === 'completed') {
        const count = Math.min(50, Math.max(1, Number(args.count) || state.count || 5))
        const planned = planBatchRun({
          count,
          startId: args.start_id != null ? String(args.start_id) : undefined,
          notes: args.notes != null ? String(args.notes) : undefined
        })
        state = planned.state
        files.push(...planned.filesChanged)
      }
      state = markBatchChapterRunning()
      files.push('agent/batch_state.yaml')
      for (const f of [...new Set(files)]) ctx.onFileChanged?.(f)
      const cur = getCurrentBatchChapter(state)
      const guide = [
        formatBatchState(state),
        '',
        cur
          ? `CURRENT: ${cur.id} — pack → body+CHANGES → commit_chapter`
          : 'no current chapter',
        'commit success auto mark done; fail pauses batch.'
      ].join('\n')
      return ok(guide, cur ? `batch ${cur.id}` : 'batch empty', [...new Set(files)])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_batch_status',
        description: 'Read batch state machine agent/batch_state.yaml',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      const state = loadBatchState()
      return ok(formatBatchState(state), `batch ${state.status}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pause_batch_write',
        description: 'Pause batch write state machine',
        parameters: {
          type: 'object',
          properties: { reason: { type: 'string' } }
        }
      }
    },
    run: async (args, ctx) => {
      const state = pauseBatchRun(args.reason != null ? String(args.reason) : undefined)
      ctx.onFileChanged?.('agent/batch_state.yaml')
      return ok(formatBatchState(state), 'batch paused', ['agent/batch_state.yaml'])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'resume_batch_write',
        description: 'Resume batch from pause/failed',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async (_args, ctx) => {
      resumeBatchRun()
      markBatchChapterRunning()
      const next = loadBatchState()
      ctx.onFileChanged?.('agent/batch_state.yaml')
      const cur = getCurrentBatchChapter(next)
      return ok(
        formatBatchState(next) + (cur ? `\n\ncontinue ${cur.id}` : ''),
        cur ? `resume ${cur.id}` : 'resume batch',
        ['agent/batch_state.yaml']
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'batch_mark_done',
        description: 'Manually mark a batch chapter done (commit usually auto-marks)',
        parameters: {
          type: 'object',
          properties: { chapter_id: { type: 'string' } },
          required: ['chapter_id']
        }
      }
    },
    run: async (args, ctx) => {
      const id = String(args.chapter_id ?? '').trim()
      if (!id) return fail('chapter_id required')
      const state = markBatchChapterDone(id)
      ctx.onFileChanged?.('agent/batch_state.yaml')
      return ok(formatBatchState(state), `done ${id}`, ['agent/batch_state.yaml'])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'batch_mark_failed',
        description: 'Mark batch chapter failed and pause',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            error: { type: 'string' }
          },
          required: ['chapter_id']
        }
      }
    },
    run: async (args, ctx) => {
      const id = String(args.chapter_id ?? '').trim()
      if (!id) return fail('chapter_id required')
      const state = markBatchChapterFailed(id, String(args.error ?? 'failed'))
      ctx.onFileChanged?.('agent/batch_state.yaml')
      return ok(formatBatchState(state), `failed ${id}`, ['agent/batch_state.yaml'])
    }
  },

  {
    def: {
      type: 'function',
      function: {
        name: 'auto_write_book',
        description:
          '【整书无人值守】启动/继续 BookRunner：按章 DAG（outline→prep→writer commit→editor），严格门禁；失败自动 repair，用尽则 pause。force 禁止。max_chapters_this_call 控制本轮写几章。',
        parameters: {
          type: 'object',
          properties: {
            target_chapters: {
              type: 'number',
              description: '全书目标章数；0 则用 story_bible.targetChapters'
            },
            start_id: { type: 'string' },
            max_chapters_this_call: {
              type: 'number',
              description:
                '本工具调用内最多推进章数，默认 1，上限 50。5000 章全书需多次调用/控制条续写，非单次写完'
            },
            max_repair_per_chapter: { type: 'number' },
            notes: { type: 'string' },
            reason: { type: 'string' }
          }
        }
      }
    },
    roles: ORCH_ONLY,
    run: async (args, ctx) => {
      if (!ctx.spawnAgent || !ctx.spawnSwarm) {
        return fail('当前上下文不可 spawn，无法 auto_write_book')
      }
      const runId = ctx.runId
      if (!runId) return fail('缺少 runId')
      ensureLongformStateFiles()
      const files: string[] = []
      let state = loadBookRun()
      if (state.status === 'idle' || state.status === 'completed' || !state.currentChapterId) {
        const started = startBookRun({
          targetChapters:
            args.target_chapters != null ? Number(args.target_chapters) : undefined,
          startId: args.start_id != null ? String(args.start_id) : undefined,
          maxRepairPerChapter:
            args.max_repair_per_chapter != null
              ? Number(args.max_repair_per_chapter)
              : undefined,
          notes: args.notes != null ? String(args.notes) : undefined,
          runId
        })
        state = started.state
        files.push(...started.filesChanged)
      } else if (state.status === 'paused' || state.status === 'failed') {
        state = resumeBookRun()
        files.push(BOOK_RUN_PATH)
      }
      // 每轮 book 调用前重置一次；按章重置在 runBookLoop 入口
      ctx.resetSubAgentBudget?.()
      // 单次 tool 上限 50（与 runBookLoop 一致）；默认 1。5000 章靠多次 resume/auto_write_book 串接，非一次 tool 写完
      const maxThis = Math.min(
        50,
        Math.max(1, Number(args.max_chapters_this_call) || 1)
      )
      const loop = await runBookLoop({
        runId,
        spawnOne: ctx.spawnAgent!,
        spawnSwarm: ctx.spawnSwarm,
        signal: ctx.signal,
        maxConcurrency: getConfigInternal().maxSwarmConcurrency || 6,
        maxChaptersThisCall: maxThis,
        onChapterStart: () => ctx.resetSubAgentBudget?.()
      })
      files.push(...loop.filesChanged)
      for (const f of [...new Set(files)]) ctx.onFileChanged?.(f)
      return {
        ok: loop.state.status === 'completed' || loop.state.status === 'running',
        content: loop.message,
        summary: `book_run ${loop.state.status} ch=${loop.state.currentChapterId}`,
        filesChanged: [...new Set(files)]
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_book_run_status',
        description: '读取 agent/book_run.yaml 全书写书状态与最近门禁摘要',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      const state = loadBookRun()
      return ok(formatBookRun(state), `book_run ${state.status}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pause_book_run',
        description: '暂停全书写书（门禁失败用尽时也会自动 pause）',
        parameters: {
          type: 'object',
          properties: { reason: { type: 'string' } }
        }
      }
    },
    roles: ORCH_ONLY,
    run: async (args, ctx) => {
      const state = pauseBookRun(
        args.reason != null ? String(args.reason) : undefined
      )
      ctx.onFileChanged?.(BOOK_RUN_PATH)
      return ok(formatBookRun(state), 'book_run paused', [BOOK_RUN_PATH])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'resume_book_run',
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
        formatBookRun(state) + '\n\nTip: 调用 auto_write_book 继续写章',
        `book_run ${state.status}`,
        [BOOK_RUN_PATH]
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pack_longform_memory',
        description: '仅打包分层记忆（不含完整快照），用于控 token 的轻量上下文',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            query_hints: { type: 'string' }
          },
          required: ['chapter_id']
        }
      }
    },
    run: async (args) => {
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      ensureLongformStateFiles()
      return ok(
        packLongformMemory({
          chapterId,
          queryHints: args.query_hints != null ? String(args.query_hints) : undefined
        }),
        `长篇记忆 ${chapterId}`
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_fact_snapshot',
        description: '读取 15 维事实快照精简视图',
        parameters: {
          type: 'object',
          properties: { max_chars: { type: 'number' } }
        }
      }
    },
    run: async (args) => {
      ensureFactSnapshotFile()
      return ok(
        formatSnapshotBrief(loadFactSnapshot(), Number(args.max_chars) || 8000),
        '事实快照'
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'validate_chapter',
        description:
          '对正文 + CHANGES 跑 6 门门禁（不写盘）。changes 为 JSON 对象或含 ---CHANGES--- 的字符串',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            content: { type: 'string' },
            changes: {},
            allow_new_characters: { type: 'boolean' }
          },
          required: ['content', 'changes']
        }
      }
    },
    run: async (args, ctx) => {
      ensureFactSnapshotFile()
      ensureLongformStateFiles()
      const content = String(args.content ?? '')
      const chapterId = String(args.chapter_id ?? 'draft')
      const packed = packChapterContext(chapterId)
      const report = runChapterGates({
        body: content,
        changesInput: args.changes,
        blueprint: packed.blueprint,
        snapshot: loadFactSnapshot(),
        allowNewCharacters: Boolean(args.allow_new_characters),
        chapterId
      })
      const extraFiles: string[] = []
      // 预检也同步活动注入：失败写入，通过清空（与 commit 一致）
      try {
        const { activateGateInject, clearGateInject } = await import('../gateInject')
        if (report.ok) {
          extraFiles.push(...clearGateInject(chapterId))
        } else {
          extraFiles.push(...activateGateInject(chapterId, report))
        }
      } catch {
        /* optional */
      }
      const metricNote = applyGateMetrics(ctx, report.ok, chapterId, extraFiles)
      for (const f of extraFiles) ctx.onFileChanged?.(f)
      return {
        ok: report.ok,
        content:
          (report.ok
            ? formatGateReport(report)
            : `门禁预检未通过（已自动注入 agent/active_gate_inject.md，改通后会移除）：\n${formatGateReport(report)}`) +
          metricNote,
        summary: report.ok ? 'gate ok' : 'gate fail',
        filesChanged: extraFiles.length ? extraFiles : undefined
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'commit_chapter',
        description:
          '【正式写章闭环】正文 + 12类CHANGES → 6门门禁 → 落地 chapters/ → 回写 15 维事实快照。error 不写盘。forbidForceCommit/autoMode 下 force 永久拒绝；按门禁报告改稿。',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            content: { type: 'string' },
            changes: {
              description:
                'ChapterChanges：含 relation_change 与 12 类状态变更 + chapter_summary'
            },
            force: {
              type: 'boolean',
              description: '默认禁止；book_run/autoMode/forbidForce 下永久拒绝'
            },
            allow_new_characters: { type: 'boolean' },
            reason: { type: 'string' }
          },
          required: ['id', 'content', 'changes']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const id = String(args.id ?? '').trim()
      if (!id) return fail('id required')
      const content = String(args.content ?? '')
      if (!content.trim()) return fail('content required')
      if (args.changes == null) return fail('changes required')
      const cfg = getConfigInternal()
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
      })
      const files = [...result.filesChanged]
      for (const f of files) ctx.onFileChanged?.(f)

      let extraMsg = applyGateMetrics(ctx, result.report.ok, id, files)

      if (result.ok) {
        try {
          updateChapterHooks({
            currentChapter: id,
            lastEnding: content.slice(-800)
          })
          files.push('state/progress.yaml')
          ctx.onFileChanged?.('state/progress.yaml')
        } catch {
          /* optional */
        }
        extraMsg += applyScoreMetrics(ctx, content, id, files, false)
        try {
          const bs = loadBatchState()
          const cur = getCurrentBatchChapter(bs)
          if (
            cur &&
            cur.id === id &&
            (bs.status === 'running' || bs.status === 'planned' || cur.status === 'running')
          ) {
            const next = markBatchChapterDone(id)
            files.push('agent/batch_state.yaml')
            ctx.onFileChanged?.('agent/batch_state.yaml')
            extraMsg += `\n[batch] done ${id}; status=${next.status}`
          }
        } catch {
          /* batch optional */
        }
      } else {
        try {
          const bs = loadBatchState()
          const cur = getCurrentBatchChapter(bs)
          if (cur && cur.id === id && bs.status === 'running') {
            markBatchChapterFailed(id, result.message.slice(0, 200))
            files.push('agent/batch_state.yaml')
            ctx.onFileChanged?.('agent/batch_state.yaml')
            extraMsg += '\n[batch] gate fail → paused'
          }
        } catch {
          /* optional */
        }
      }
      return {
        ok: result.ok,
        content: result.message + extraMsg,
        summary: result.ok ? `committed ${id}` : `gate blocked ${id}`,
        filesChanged: [...new Set(files)]
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'apply_chapter_changes',
        description: '仅将 12 类 CHANGES 合并进事实快照（不写正文）',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            changes: {},
            reason: { type: 'string' }
          },
          required: ['chapter_id', 'changes']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      ensureFactSnapshotFile()
      ensureRelationGraphFile()
      const changes = args.changes as { relation_change?: never[] }
      let next = applyChanges(loadFactSnapshot(), changes as never, chapterId)
      const files: string[] = []
      if (Array.isArray(changes?.relation_change) && changes.relation_change.length) {
        let g = loadRelationGraph()
        g = applyRelationChanges(g, changes.relation_change as never, chapterId)
        files.push(saveRelationGraph(g))
        next = projectRelationsToSnapshot(next, g)
      }
      files.push(...saveFactSnapshot(next))
      for (const f of files) ctx.onFileChanged?.(f)
      return ok(formatSnapshotBrief(next, 4000), '已应用 CHANGES', files)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_continuity',
        description: '读取连贯性：15 维事实快照 + state 文件',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      ensureFactSnapshotFile()
      const parts: string[] = [formatSnapshotBrief(loadFactSnapshot(), 6000)]
      const files = [
        'state/character_state.yaml',
        'state/plot_threads.yaml',
        'state/continuity.yaml',
        'state/progress.yaml'
      ]
      for (const f of files) {
        try {
          parts.push(`## ${f}\n${readProjectFile(f)}`)
        } catch {
          parts.push(`## ${f}\n(空)`)
        }
      }
      return ok(parts.join('\n\n'), '已读取 state')
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'update_character_state',
        description: '合并更新角色状态（写入 fact_snapshot 并同步 character_state.yaml）',
        parameters: {
          type: 'object',
          properties: {
            patch: { type: 'object' },
            reason: { type: 'string' }
          },
          required: ['patch']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      ensureFactSnapshotFile()
      const snap = loadFactSnapshot()
      const patch = (args.patch ?? {}) as Record<string, unknown>
      for (const [k, v] of Object.entries(patch)) {
        const prev = snap.characters[k] ?? { name: k }
        snap.characters[k] =
          typeof v === 'object' && v && !Array.isArray(v)
            ? { ...prev, ...(v as object) }
            : prev
      }
      const files = saveFactSnapshot(snap)
      for (const f of files) ctx.onFileChanged?.(f)
      return ok(JSON.stringify(snap.characters, null, 2), '已更新角色状态', files)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'update_plot_threads',
        description: '写入伏笔列表（同步 fact_snapshot.foreshadowing）',
        parameters: {
          type: 'object',
          properties: {
            threads: { type: 'array' },
            reason: { type: 'string' }
          },
          required: ['threads']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      ensureFactSnapshotFile()
      const snap = loadFactSnapshot()
      const threads = (Array.isArray(args.threads) ? args.threads : []) as Array<
        Record<string, unknown>
      >
      snap.foreshadowing = {}
      for (const t of threads) {
        const id = String(t.id ?? t.name ?? `f-${Object.keys(snap.foreshadowing).length + 1}`)
        const st = String(t.status ?? 'active').toLowerCase()
        snap.foreshadowing[id] = {
          id,
          title: String(t.title ?? t.name ?? id),
          status:
            st.includes('pay') || st.includes('收')
              ? 'payoff'
              : st.includes('setup') || st.includes('埋')
                ? 'setup'
                : st.includes('over')
                  ? 'overdue'
                  : 'active',
          tier: (t.tier as 1 | 2 | 3) || 2,
          summary: t.summary != null ? String(t.summary) : undefined
        }
      }
      const files = saveFactSnapshot(snap)
      for (const f of files) ctx.onFileChanged?.(f)
      return ok(JSON.stringify(threads, null, 2), '已更新伏笔', files)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'summarize_recent_chapters',
        description: '截断读取最近 N 章正文，用于控 token 的上文摘要',
        parameters: {
          type: 'object',
          properties: {
            n: { type: 'number', description: '章数，默认 3' },
            max_chars: { type: 'number', description: '每章最大字符，默认 1500' }
          }
        }
      }
    },
    run: async (args) => {
      const text = summarizeRecentChapters(
        Number(args.n) || 3,
        Number(args.max_chars) || 1500
      )
      return ok(text, '最近章节摘要')
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'export_book',
        description:
          '导出全书。format=full（默认 md 合订）| volumes（分卷+目录+txt）。',
        parameters: {
          type: 'object',
          properties: {
            format: {
              type: 'string',
              enum: ['full', 'volumes'],
              description: 'full=exports/*-full.md；volumes=分卷+README+txt'
            },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      try {
        const fmt = String(args.format ?? 'full')
        if (fmt === 'volumes') {
          const res = exportBookByVolumes({ alsoFull: true })
          for (const p of res.paths) ctx.onFileChanged?.(p)
          return ok(res.message + '\n' + res.paths.join('\n'), `导出 ${res.chapterCount} 章`, res.paths)
        }
        const res = exportBook()
        ctx.onFileChanged?.(res.path)
        return ok(
          `已导出 ${res.path}，共 ${res.chapterCount} 章`,
          `导出 ${res.chapterCount} 章`,
          [res.path]
        )
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'backup_project',
        description: '将当前小说项目复制到 backups/{名}-{时间}/（排除超大文件与 sessions）',
        parameters: {
          type: 'object',
          properties: { reason: { type: 'string' } }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      try {
        const res = backupProject()
        ctx.onFileChanged?.(res.path)
        return ok(res.message, `backup ${res.files}`, [res.path])
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'save_chapter_candidate',
        description:
          '保存章候选草稿到 drafts/candidates/{id}/cN.md（不写事实）。多候选写章时用。',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            content: { type: 'string' },
            index: { type: 'number' },
            notes: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['chapter_id', 'content']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      const res = saveChapterCandidate({
        chapterId,
        body: String(args.content ?? ''),
        index: args.index != null ? Number(args.index) : undefined,
        notes: args.notes != null ? String(args.notes) : undefined
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return ok(
        `候选 ${res.id} → ${res.path}\n${formatCandidatesBrief(chapterId)}`,
        `candidate ${res.id}`,
        res.filesChanged
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'list_chapter_candidates',
        description: '列出某章候选草稿与分数',
        parameters: {
          type: 'object',
          properties: { chapter_id: { type: 'string' } },
          required: ['chapter_id']
        }
      }
    },
    run: async (args) => {
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      const meta = listChapterCandidates(chapterId)
      return ok(
        meta ? JSON.stringify(meta, null, 2) + '\n\n' + formatCandidatesBrief(chapterId) : '无候选',
        meta ? `candidates ${meta.candidates.length}` : '无候选'
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'rank_chapter_candidates',
        description: '按字数合同+网文感分排序候选',
        parameters: {
          type: 'object',
          properties: { chapter_id: { type: 'string' } },
          required: ['chapter_id']
        }
      }
    },
    run: async (args) => {
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      const { message, ranked } = rankCandidates(chapterId)
      return ok(message, `rank ${ranked.length}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pick_chapter_candidate',
        description:
          '选出胜出候选写入 picked.md；再带 CHANGES 调用 commit_chapter（候选本身不过门禁）。',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            candidate_id: { type: 'string', description: '如 c1；空则取 rank 第一' },
            reason: { type: 'string' }
          },
          required: ['chapter_id']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      const res = pickChapterCandidate({
        chapterId,
        candidateId: args.candidate_id != null ? String(args.candidate_id) : undefined,
        auto: !args.candidate_id
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.ok ? `picked ${chapterId}` : res.message.slice(0, 80),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'list_chapter_versions',
        description: '列出 chapters/.history 中的正文版本',
        parameters: {
          type: 'object',
          properties: { chapter_id: { type: 'string' } },
          required: ['chapter_id']
        }
      }
    },
    run: async (args) => {
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      return ok(formatChapterVersions(chapterId), `versions ${listChapterVersions(chapterId).length}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'restore_chapter_version',
        description:
          '恢复历史版到 chapters/（不自动改快照）；须重新 commit_chapter 对齐真相。禁止 force。',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            version: { type: 'number' },
            reason: { type: 'string' }
          },
          required: ['chapter_id', 'version']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const chapterId = String(args.chapter_id ?? '').trim()
      const version = Number(args.version)
      if (!chapterId || !version) return fail('chapter_id + version 必填')
      const res = restoreChapterVersion(chapterId, version)
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message.slice(0, 100),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_rewrite_queue',
        description: '读取返工队列 agent/rewrite_queue.yaml',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      const q = loadRewriteQueue()
      const head = peekRewriteHead()
      return ok(
        formatRewriteQueue(q) + (head ? `\n\n队首: ${head.chapterId} ${head.reason}` : ''),
        `rewrite ${q.items.length}`
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'enqueue_rewrite',
        description: '手动将一章加入返工队列（gate/score 失败也会自动入队）',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            reason: { type: 'string' },
            brief: { type: 'string' },
            kind: { type: 'string', enum: ['gate', 'score', 'manual'] },
            reason_write: { type: 'string' }
          },
          required: ['chapter_id', 'reason']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite({ ...args, reason: args.reason ?? args.reason_write })
      if (blocked) return blocked
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      const res = enqueueRewrite({
        chapterId,
        reason: String(args.reason ?? ''),
        brief: args.brief != null ? String(args.brief) : undefined,
        kind: (args.kind as 'gate' | 'score' | 'manual') || 'manual'
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return ok(formatRewriteQueue(res.queue), `enqueued ${chapterId}`, res.filesChanged)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'simulate_world_tick',
        description:
          '轻量世界 tick：生成离屏可见/隐藏事件 → state/world_tick.yaml。正文只用可见事件。',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['chapter_id']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const chapterId = String(args.chapter_id ?? '').trim()
      if (!chapterId) return fail('chapter_id 必填')
      const res = simulateWorldTick({ chapterId })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return ok(res.text, `world_tick ${chapterId}`, res.filesChanged)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_llm_usage',
        description: '读取 state/llm_usage.jsonl 聚合：近24h/本书累计/预算状态',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      const report = formatUsageReport()
      const budget = checkBudget()
      return ok(report + '\n\n' + budget.message, budget.hardStop ? 'budget hardStop' : 'usage')
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'remember',
        description: '写入项目长期记忆 agent/memory.md 一条短事实',
        parameters: {
          type: 'object',
          properties: {
            note: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['note']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const note = String(args.note ?? '')
      if (!note) return fail('note 必填')
      appendMemory(note)
      ctx.onFileChanged?.('agent/memory.md')
      return ok(`已记忆: ${note}`, '已写入记忆', ['agent/memory.md'])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'ask_user',
        description:
          '向用户提问以获取缺失信息。调用后本轮立即结束，等待用户下一条消息回答。',
        parameters: {
          type: 'object',
          properties: {
            question: { type: 'string' }
          },
          required: ['question']
        }
      }
    },
    run: async (args, ctx) => {
      const question = String(args.question ?? '').trim()
      if (!question) return fail('question 必填')
      ctx.onAskUser?.(question)
      return {
        ok: true,
        content: `已向用户提问，本轮结束，等待回答:\n${question}`,
        summary: '等待用户回答',
        halt: true,
        userQuestion: question
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'spawn_agent',
        description:
          '委派单个专家子代理（串行）。role: architect|outline|lore|character|genealogy|writer|editor|continuity。大任务建议先 plan_tasks。可传 task_id / depends_on 以衔接 handoff 黑板。',
        parameters: {
          type: 'object',
          properties: {
            role: {
              type: 'string',
              enum: [...ROLE_ENUM]
            },
            goal: { type: 'string' },
            context_paths: {
              type: 'array',
              items: { type: 'string' }
            },
            phase: { type: 'string' },
            parallel_group: { type: 'string' },
            task_id: {
              type: 'string',
              description: '计划任务 id（与 plan_tasks 的 id 对齐），用于 handoff 落盘'
            },
            depends_on: {
              type: 'array',
              items: { type: 'string' },
              description: '上游 task_id；将注入其 handoff facts'
            }
          },
          required: ['role', 'goal']
        }
      }
    },
    roles: ORCH_ONLY,
    run: async (args, ctx) => {
      if (!ctx.spawnAgent) return fail('当前上下文不可委派子代理')
      const role = String(args.role ?? '') as AgentRole
      const goal = String(args.goal ?? '')
      const contextPaths = Array.isArray(args.context_paths)
        ? (args.context_paths as string[])
        : []
      if (!goal) return fail('goal 必填')
      if (!SPECIALISTS.includes(role)) return fail(`非法 role: ${role}`)
      const dependsOn = Array.isArray(args.depends_on)
        ? (args.depends_on as unknown[]).map(String)
        : Array.isArray(args.dependsOn)
          ? (args.dependsOn as unknown[]).map(String)
          : undefined
      const taskId =
        args.task_id != null
          ? String(args.task_id)
          : args.taskId != null
            ? String(args.taskId)
            : undefined
      const result = await ctx.spawnAgent({
        role,
        goal,
        contextPaths,
        phase: args.phase ? String(args.phase) : undefined,
        parallelGroup: args.parallel_group ? String(args.parallel_group) : undefined,
        taskId,
        dependsOn
      })
      const files = [...(result.filesChanged ?? [])]
      if (result.handoffPath) files.push(result.handoffPath)
      return {
        ok: result.ok,
        content: formatSpawnOutput(role, result),
        summary: result.ok ? `${role} 完成` : `${role} 失败`,
        filesChanged: [...new Set(files)]
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'spawn_swarm',
        description:
          '并行委派多个专家（Kimi Swarm 风格）。适合 lore∥character∥genealogy、多视角审稿。禁止多个 writer 并行写不同章。max_concurrency 默认 3。',
        parameters: {
          type: 'object',
          properties: {
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  role: {
                    type: 'string',
                    enum: [...ROLE_ENUM]
                  },
                  goal: { type: 'string' },
                  context_paths: { type: 'array', items: { type: 'string' } },
                  phase: { type: 'string' },
                  parallel_group: { type: 'string' },
                  task_id: { type: 'string' },
                  depends_on: { type: 'array', items: { type: 'string' } }
                },
                required: ['role', 'goal']
              }
            },
            max_concurrency: { type: 'number' }
          },
          required: ['tasks']
        }
      }
    },
    roles: ORCH_ONLY,
    run: async (args, ctx) => {
      if (!ctx.spawnSwarm) return fail('当前上下文不可并行委派')
      const raw = Array.isArray(args.tasks) ? args.tasks : []
      if (!raw.length) return fail('tasks 不能为空')
      if (raw.length > 8) return fail('单次 swarm 最多 8 个子任务')
      const tasks: SpawnInput[] = []
      for (const t of raw) {
        const o = t as Record<string, unknown>
        const role = String(o.role ?? '') as AgentRole
        const goal = String(o.goal ?? '')
        if (!SPECIALISTS.includes(role)) return fail(`非法 role: ${role}`)
        if (!goal) return fail('每个 task 需要 goal')
        tasks.push({
          role,
          goal,
          contextPaths: Array.isArray(o.context_paths)
            ? (o.context_paths as string[])
            : undefined,
          phase: o.phase ? String(o.phase) : undefined,
          parallelGroup: o.parallel_group
            ? String(o.parallel_group)
            : String(args.parallel_group ?? 'swarm'),
          taskId:
            o.task_id != null
              ? String(o.task_id)
              : o.taskId != null
                ? String(o.taskId)
                : undefined,
          dependsOn: Array.isArray(o.depends_on)
            ? (o.depends_on as unknown[]).map(String)
            : Array.isArray(o.dependsOn)
              ? (o.dependsOn as unknown[]).map(String)
              : undefined
        })
      }
      const writers = tasks.filter((t) => t.role === 'writer')
      if (writers.length > 1) {
        return fail('spawn_swarm 禁止多个 writer（并行写正文会破坏状态机）')
      }
      const results = await ctx.spawnSwarm(tasks, Number(args.max_concurrency) || undefined)
      const allFiles = results.flatMap((r) => [
        ...(r.filesChanged ?? []),
        ...(r.handoffPath ? [r.handoffPath] : [])
      ])
      const body = results
        .map((r, i) => `### ${tasks[i].role}\n${formatSpawnOutput(tasks[i].role, r)}`)
        .join('\n\n')
      const anyFail = results.some((r) => !r.ok)
      return {
        ok: !anyFail,
        content: `蜂群完成 ${results.length} 个任务\n\n${body}`,
        summary: anyFail ? `swarm 部分失败 ${results.length}` : `swarm ${results.length} 完成`,
        filesChanged: [...new Set(allFiles)]
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'project_snapshot',
        description: '获取项目上下文摘要',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => ok(getProjectContextSummary(), '项目快照')
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'import_reference_text',
        description: '将参考小说全文/长文本导入 references/raw（自动切片）',
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            title: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['text']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      try {
        const res = importReferenceText({
          text: String(args.text ?? ''),
          title: args.title != null ? String(args.title) : undefined,
          source: 'agent'
        })
        for (const f of res.files) ctx.onFileChanged?.(f)
        return ok(
          `已导入「${res.meta.title}」共 ${res.meta.totalChars} 字，${res.meta.parts.length} 个分片。下一步请 analyze_reference。`,
          `导入参考书 ${res.meta.parts.length} 片`,
          res.files
        )
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'analyze_reference',
        description:
          '拆解 references/raw：生成 style_profile.md + craft_notes.md（文风指纹与技法）',
        parameters: {
          type: 'object',
          properties: { reason: { type: 'string' } }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      try {
        const res = analyzeReference()
        for (const f of res.files) ctx.onFileChanged?.(f)
        return ok(res.brief + '\n\n' + getStyleProfile(3500), '已拆解参考书', res.files)
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_style_profile',
        description: '读取文风档案 + 技法笔记',
        parameters: {
          type: 'object',
          properties: { max_chars: { type: 'number' } }
        }
      }
    },
    run: async (args) =>
      ok(getStyleProfile(Number(args.max_chars) || 6000), '文风档案')
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'imitate_draft',
        description:
          '按 style_profile 写「大概内容」草稿到 drafts/（非正式章节、不跑门禁）。content 为正文。',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            content: { type: 'string' },
            notes: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['id', 'content']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      try {
        const res = writeImitateDraft({
          id: String(args.id ?? 'draft'),
          title: args.title != null ? String(args.title) : undefined,
          content: String(args.content ?? ''),
          notes: args.notes != null ? String(args.notes) : undefined
        })
        ctx.onFileChanged?.(res.path)
        return ok(
          `仿写草稿已写入 ${res.path}。确认后可用 commit_chapter 正式落章。`,
          `草稿 ${res.path}`,
          [res.path]
        )
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'draw_gacha',
        description:
          '抽卡。mode=inspiration：灵感池(hook/twist/cast/scene/title/all)；mode=system：网文系统面板（属性/技能/任务）',
        parameters: {
          type: 'object',
          properties: {
            mode: { type: 'string', enum: ['inspiration', 'system'] },
            pool: {
              type: 'string',
              enum: ['hook', 'twist', 'cast', 'scene', 'title', 'all']
            },
            n: { type: 'number' },
            seed: { type: 'string' },
            genre: { type: 'string' },
            rarity: { type: 'string', enum: ['N', 'R', 'SR', 'SSR'] },
            save_system: { type: 'boolean' },
            reason: { type: 'string' }
          },
          required: ['mode']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const mode = String(args.mode ?? '') as 'inspiration' | 'system'
      if (mode !== 'inspiration' && mode !== 'system') return fail('mode 须为 inspiration|system')
      // system 会写 settings/system_panel.md — 仅 lore/architect/continuity
      if (mode === 'system') {
        if (!['orchestrator', 'lore', 'architect', 'continuity'].includes(ctx.role)) {
          return fail(
            denyToolMessage(ctx.role, 'draw_gacha(system)') +
              ' 灵感抽卡请用 mode=inspiration。'
          )
        }
        const blocked = guardWrite(args)
        if (blocked) return blocked
      }
      const res = drawGacha({
        mode,
        pool: (args.pool as never) || 'all',
        n: Number(args.n) || 3,
        seed: args.seed != null ? String(args.seed) : undefined,
        genre: args.genre != null ? String(args.genre) : undefined,
        rarity: args.rarity as never,
        saveSystem: mode === 'system' && args.save_system !== false
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return ok(res.text, mode === 'system' ? '系统面板' : '灵感抽卡', res.filesChanged)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'score_chapter',
        description:
          '网文感打分（开篇/章末钩子、冲突、对话、反注水、文风对齐）。可对正文 content 或已有章节 path 评分。',
        parameters: {
          type: 'object',
          properties: {
            content: { type: 'string' },
            path: { type: 'string', description: '如 chapters/ch-0001.md' },
            chapter_id: { type: 'string' },
            persist: { type: 'boolean', description: '是否写入 state/scores/' }
          }
        }
      }
    },
    run: async (args, ctx) => {
      let content = String(args.content ?? '')
      if (!content && args.path) {
        try {
          content = readProjectFile(String(args.path))
        } catch (e) {
          return fail(e instanceof Error ? e.message : String(e))
        }
      }
      if (!content.trim()) return fail('content or path required')
      const chapterId =
        String(args.chapter_id ?? '').trim() ||
        (args.path ? String(args.path).replace(/^chapters\//, '').replace(/\.md$/, '') : 'draft')
      const persist = Boolean(args.persist)
      const recent = listRecentScores(8)
      const baseline =
        recent.length > 0
          ? recent.reduce((a, b) => a + b.total, 0) / recent.length
          : undefined
      const s = scoreChapterText(content, { chapterId, persist })
      const files: string[] = []
      if (persist) {
        const p = `state/scores/${chapterId.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.json`
        files.push(p)
        ctx.onFileChanged?.(p)
      }
      let note = ''
      const skillIds = resolveSkillIds(ctx)
      if (skillIds.length) {
        const rec = recordSkillScoreDelta({
          skillIds,
          scoreTotal: s.total,
          baselineTotal: baseline,
          chapterId
        })
        for (const f of rec.filesChanged) {
          files.push(f)
          ctx.onFileChanged?.(f)
        }
        if (rec.updated.length) note = `\n[skill-metrics] scoreDelta → ${rec.updated.join(', ')}`
      }
      return ok(
        formatScore(s) + note,
        `score ${s.total}`,
        files.length ? [...new Set(files)] : undefined
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'trend_fetch',
        description:
          '【热梗】联网采集口语/弹幕流行语（666、绝了、离谱…）→ meme_bank；不是新书盘点标题。失败则口语种子降级。写章须故事内改写。',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: '自定义检索；默认「网络流行语/口头禅/弹幕用语」，勿用新书榜词'
            },
            max_results: { type: 'number' },
            genre_hint: { type: 'string' }
          }
        }
      }
    },
    run: async (args, ctx) => {
      ensureMemeBank()
      const res = await trendFetch({
        query: args.query != null ? String(args.query) : undefined,
        maxResults: Number(args.max_results) || 6,
        genreHint: args.genre_hint != null ? String(args.genre_hint) : undefined
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.added > 0 || !res.message.includes('失败'),
        content: res.message + '\n\n' + JSON.stringify(res.bank.memes.slice(-8), null, 2),
        summary: `+${res.added} memes`,
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pick_memes',
        description:
          '从 meme_bank 筛选本期可用梗（默认 2 条），写入 state/meme_pick_current.md；pack_chapter_context 会注入。',
        parameters: {
          type: 'object',
          properties: {
            n: { type: 'number' },
            query_hints: { type: 'string' },
            chapter_id: { type: 'string' },
            include_used: { type: 'boolean' }
          }
        }
      }
    },
    run: async (args, ctx) => {
      ensureMemeBank()
      const res = pickMemes({
        n: Number(args.n) || 2,
        queryHints: args.query_hints != null ? String(args.query_hints) : undefined,
        chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined,
        includeUsed: Boolean(args.include_used)
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return ok(res.text, `pick ${res.picked.length}`, res.filesChanged)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'add_meme',
        description: '手工向 meme_bank 添加梗（默认 approved）',
        parameters: {
          type: 'object',
          properties: {
            tag: { type: 'string' },
            summary: { type: 'string' },
            fuse_hint: { type: 'string' },
            score: { type: 'number' },
            reason: { type: 'string' }
          },
          required: ['tag', 'summary']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      ensureMemeBank()
      const res = addMeme({
        tag: String(args.tag ?? ''),
        summary: String(args.summary ?? ''),
        fuseHint: args.fuse_hint != null ? String(args.fuse_hint) : undefined,
        score: args.score != null ? Number(args.score) : undefined
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return ok(JSON.stringify(res.entry, null, 2), `add ${res.entry.tag}`, res.filesChanged)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'update_meme',
        description:
          '更新梗状态：approved|used|rejected|stale|candidate。写章用过后可 mark used。',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'meme id 或 tag' },
            status: {
              type: 'string',
              enum: ['candidate', 'approved', 'used', 'rejected', 'stale']
            },
            score: { type: 'number' },
            fuse_hint: { type: 'string' },
            used_at_chapter: { type: 'string' },
            notes: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['id', 'status']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = updateMemeStatus(String(args.id ?? ''), String(args.status ?? '') as never, {
        score: args.score != null ? Number(args.score) : undefined,
        fuseHint: args.fuse_hint != null ? String(args.fuse_hint) : undefined,
        usedAtChapter:
          args.used_at_chapter != null ? String(args.used_at_chapter) : undefined,
        notes: args.notes != null ? String(args.notes) : undefined
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message,
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_meme_bank',
        description: '读取 state/meme_bank.yaml 梗库摘要',
        parameters: {
          type: 'object',
          properties: {
            max: { type: 'number' },
            status: { type: 'string' }
          }
        }
      }
    },
    run: async (args) => {
      ensureMemeBank()
      const bank = loadMemeBank()
      let list = bank.memes
      if (args.status) {
        const st = String(args.status)
        list = list.filter((m) => m.status === st)
      }
      const max = Math.min(50, Math.max(1, Number(args.max) || 20))
      const slice = list.slice(-max)
      return ok(
        [
          `# meme_bank (${bank.memes.length})`,
          `updated: ${bank.updatedAt}`,
          bank.lastFetchQuery ? `last_query: ${bank.lastFetchQuery}` : '',
          bank.lastError ? `last_error: ${bank.lastError}` : '',
          '',
          ...slice.map(
            (m) =>
              `- ${m.id} [${m.status}] ${m.tag} score=${m.score}\n  ${m.summary.slice(0, 120)}`
          )
        ]
          .filter(Boolean)
          .join('\n'),
        `meme ${slice.length}/${bank.memes.length}`,
        [MEME_BANK_PATH]
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'remove_meme',
        description: '从 meme_bank 删除一条梗（id 或 tag）',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'meme id 或 tag' },
            reason: { type: 'string' }
          },
          required: ['id']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const { removeMeme } = await import('../../trend')
      const res = removeMeme(String(args.id ?? ''))
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message,
        filesChanged: res.filesChanged
      }
    }
  },
  // ── 榜单级商业包（题材公式 / 核心玩法 / 扫榜）──
  {
    def: {
      type: 'function',
      function: {
        name: 'scan_rank_board',
        description:
          '【榜单选题】离线题材蒸馏库 + 可选联网。输出推荐题材/卖点/前30章路径，写入 settings/research/。失败降级离线。不写正文、不绕门禁。',
        parameters: {
          type: 'object',
          properties: {
            channel: {
              type: 'string',
              enum: ['male', 'female', 'both'],
              description: '男频/女频/不限'
            },
            platform: {
              type: 'string',
              description: '番茄/起点/晋江等，默认综合'
            },
            query: { type: 'string', description: '自定义检索词' },
            genre_hint: { type: 'string', description: '题材提示，如 重生 系统 宅斗' },
            online: {
              type: 'boolean',
              description: '默认 true 尝试联网；false 仅离线库'
            },
            top_k: { type: 'number' }
          }
        }
      }
    },
    run: async (args, ctx) => {
      const res = await scanRankBoard({
        channel: (args.channel as 'male' | 'female' | 'both') || 'both',
        platform: args.platform != null ? String(args.platform) : undefined,
        query: args.query != null ? String(args.query) : undefined,
        genreHint: args.genre_hint != null ? String(args.genre_hint) : undefined,
        online: args.online !== false,
        topK: Number(args.top_k) || 5
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      const body = [
        res.message,
        '',
        '## 推荐',
        ...res.recommendations.map(
          (r) =>
            `${r.rank}. ${r.title} (${r.genreId})\n   为何: ${r.why}\n   前30: ${r.first30}\n   风险: ${r.risk}`
        ),
        res.webHits.length
          ? '\n## 联网参考\n' +
            res.webHits
              .map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`)
              .join('\n')
          : '',
        '',
        '下一步: design_core_play(genre_id=…) → apply_core_play → 开书/auto_write_book'
      ]
        .filter(Boolean)
        .join('\n')
      return {
        ok: res.ok,
        content: body,
        summary: res.message.slice(0, 120),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'design_core_play',
        description:
          '【核心玩法+舞台路线】按题材生成 state/core_play.yaml 与 outlines/stage_roadmap.md。可选 apply_to_bible 合并 framing。',
        parameters: {
          type: 'object',
          properties: {
            genre_id: {
              type: 'string',
              description: '如 xuanhuan-rebirth / urban-system / house-fight'
            },
            genre_hint: { type: 'string', description: '无 id 时用关键词匹配' },
            direction: { type: 'string', description: '差异化方向/一句话设定' },
            target_chapters: { type: 'number' },
            apply_to_bible: {
              type: 'boolean',
              description: 'true 则立刻写入 story_bible sellPoints/first30 等'
            },
            write_roadmap: {
              type: 'boolean',
              description: '默认 true 写舞台路线图'
            },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = designCorePlay({
        genreId: args.genre_id != null ? String(args.genre_id) : undefined,
        genreHint: args.genre_hint != null ? String(args.genre_hint) : undefined,
        direction: args.direction != null ? String(args.direction) : undefined,
        targetChapters:
          args.target_chapters != null ? Number(args.target_chapters) : undefined,
        applyToBible: Boolean(args.apply_to_bible),
        writeRoadmap: args.write_roadmap !== false
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      const playJson = res.play ? JSON.stringify(res.play, null, 2) : ''
      return {
        ok: res.ok,
        content: res.message + (playJson ? `\n\n${playJson}` : ''),
        summary: res.message.slice(0, 120),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'apply_core_play',
        description:
          '将 state/core_play.yaml 合并进 story_bible（sellPoints/first30/readerFeel/pacing/ironLaws），可选刷新舞台路线图',
        parameters: {
          type: 'object',
          properties: {
            also_roadmap: { type: 'boolean', description: '默认 true' },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = applyCorePlay({
        alsoRoadmap: args.also_roadmap !== false
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message.slice(0, 120),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_genre_formula',
        description:
          '读取离线题材公式（核心情绪/前三章/节奏/禁忌）。不写盘。genre_id 或 query 二选一。',
        parameters: {
          type: 'object',
          properties: {
            genre_id: { type: 'string' },
            query: { type: 'string' },
            channel: { type: 'string', enum: ['male', 'female', 'both'] },
            list_all: {
              type: 'boolean',
              description: 'true 时仅列目录'
            }
          }
        }
      }
    },
    run: async (args) => {
      if (args.list_all) {
        return ok(listGenreCatalog(), `题材 ${GENRE_PROFILES.length}`)
      }
      if (args.genre_id) {
        const g = GENRE_PROFILES.find((x) => x.id === String(args.genre_id))
        if (!g) {
          return fail(
            `未知 genre_id: ${args.genre_id}\n可用:\n${listGenreCatalog()}`
          )
        }
        return ok(formatGenreProfile(g), g.name)
      }
      const hits = matchGenreProfiles({
        query: args.query != null ? String(args.query) : undefined,
        channel: (args.channel as 'male' | 'female' | 'both') || undefined,
        topK: 5
      })
      if (!hits.length) {
        return ok(
          '无匹配。目录：\n' + listGenreCatalog(),
          '无匹配'
        )
      }
      return ok(
        hits.map((g) => formatGenreProfile(g)).join('\n\n---\n\n'),
        `公式 ${hits.length}`
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_core_play',
        description: '读取 state/core_play.yaml 当前核心玩法（只读）',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      const play = loadCorePlay()
      if (!play) {
        return ok(
          '（尚无 core_play。请 scan_rank_board → design_core_play）',
          '无 core_play'
        )
      }
      return ok(JSON.stringify(play, null, 2), play.genreName || 'core_play')
    }
  },
  // ── 工艺包（钩子 / 爽点 / 黄金三章 / 高潮五步）──
  {
    def: {
      type: 'function',
      function: {
        name: 'pick_chapter_hook',
        description:
          '【章钩子库】按情绪/阶段推荐章首7式或章末13式。只读建议；落地仍 update_chapter_hooks + commit。连续两章勿同型。',
        parameters: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['open', 'end', 'both'],
              description: '默认 end'
            },
            emotion: {
              type: 'string',
              description: '本章情绪：悬念/危机/反转/情感/日常'
            },
            phase: {
              type: 'string',
              description: '阶段：开篇/黄金三章/中期/高潮/结局'
            },
            chapter_id: { type: 'string' },
            avoid_ids: {
              type: 'array',
              items: { type: 'string' },
              description: '避免的钩子 id'
            },
            count: { type: 'number' },
            list_all: {
              type: 'boolean',
              description: 'true 时仅列目录'
            }
          }
        }
      }
    },
    run: async (args) => {
      if (args.list_all) {
        return ok(listHookCatalog(), '钩子目录')
      }
      const res = pickChapterHook({
        kind: (args.kind as 'open' | 'end' | 'both') || 'end',
        emotion: args.emotion != null ? String(args.emotion) : undefined,
        phase: args.phase != null ? String(args.phase) : undefined,
        chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined,
        avoidIds: Array.isArray(args.avoid_ids)
          ? (args.avoid_ids as unknown[]).map(String)
          : undefined,
        count: Number(args.count) || 2
      })
      return ok(
        res.message + '\n\n' + formatHookPicks(res.picks),
        `钩子 ${res.picks.length}`
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'rotate_payoff',
        description:
          '【爽点轮换】从打脸/揭秘/逆转/情感/能力/资源/身份中取本期类型，避开近章重复。写入 state/payoff_rotation.yaml。不替代门禁。',
        parameters: {
          type: 'object',
          properties: {
            chapter_id: { type: 'string' },
            prefer: {
              type: 'string',
              description: '偏好类型 id 或中文名'
            },
            record: {
              type: 'boolean',
              description: '默认 true 记入轮换表'
            },
            window: {
              type: 'number',
              description: '近 N 次避免重复，默认 3'
            }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = rotatePayoff({
        chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined,
        prefer: args.prefer != null ? String(args.prefer) : undefined,
        record: args.record !== false,
        window: args.window != null ? Number(args.window) : undefined
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.pick.name,
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'design_opening',
        description:
          '【黄金三章/开篇】按题材生成开篇步骤+必达清单，默认写 outlines/opening_design.md。不写正文、不绕门禁。',
        parameters: {
          type: 'object',
          properties: {
            genre_hint: { type: 'string' },
            platform: { type: 'string', description: '番茄/起点/晋江' },
            strategy: { type: 'string', description: '危机/悬疑/反转等' },
            direction: { type: 'string' },
            write_file: {
              type: 'boolean',
              description: '默认 true 落盘'
            },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = designOpening({
        genreHint: args.genre_hint != null ? String(args.genre_hint) : undefined,
        platform: args.platform != null ? String(args.platform) : undefined,
        strategy: args.strategy != null ? String(args.strategy) : undefined,
        direction: args.direction != null ? String(args.direction) : undefined,
        writeFile: args.write_file !== false
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      const body = [
        res.message,
        '',
        `模板: ${res.template.name} (${res.template.id})`,
        ...res.template.steps.map((s, i) => `${i + 1}. ${s}`),
        '',
        '## 必达',
        ...res.checks.filter((c) => c.must).map((c) => `- ${c.label}`)
      ].join('\n')
      return {
        ok: res.ok,
        content: body,
        summary: res.message.slice(0, 120),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'plan_climax_beats',
        description:
          '【高潮五步】蓄能→假胜→崩解→交叉死磕→悬置。可选写入 outlines/climax_*.md。辅助大纲，不落正文。',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            summary: { type: 'string' },
            write_file: {
              type: 'boolean',
              description: 'true 时写入 outlines/'
            },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      if (args.write_file) {
        const blocked = guardWrite(args)
        if (blocked) return blocked
      }
      const res = planClimaxBeats({
        title: args.title != null ? String(args.title) : undefined,
        summary: args.summary != null ? String(args.summary) : undefined,
        writeFile: Boolean(args.write_file)
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      const body = [
        res.message,
        '',
        ...res.beats.map((b) => `${b.step}. **${b.name}** — ${b.do}`)
      ].join('\n')
      return {
        ok: res.ok,
        content: body,
        summary: res.message.slice(0, 100),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_craft_brief',
        description:
          '读取工艺蒸馏简报：hooks|payoff|opening|climax|loop|all。可 ensure 写入 references/craft/。只读为主。',
        parameters: {
          type: 'object',
          properties: {
            topic: {
              type: 'string',
              description: 'hooks|payoff|opening|climax|loop|all'
            },
            ensure_files: {
              type: 'boolean',
              description: 'true 时补齐 references/craft/*.md'
            }
          }
        }
      }
    },
    run: async (args, ctx) => {
      const files: string[] = []
      if (args.ensure_files) {
        const f = ensureCraftReferenceFiles()
        files.push(...f)
        for (const p of f) ctx.onFileChanged?.(p)
      }
      const topic = args.topic != null ? String(args.topic) : 'all'
      return ok(getCraftBrief(topic), `craft ${topic}`, files.length ? files : undefined)
    }
  },
  // ── 技法包 R3（反转 / 对白 / 情绪 / 悬念 / 质检 / 冲突审计）──
  {
    def: {
      type: 'function',
      function: {
        name: 'pick_reversal',
        description:
          '【反转工具箱】身份/视角/动机/时间线/信息/认知/无反转。只读建议；时间线反转须与 get_timeline 一致；身份真相变须 relation_change。不替代门禁。',
        parameters: {
          type: 'object',
          properties: {
            intent: {
              type: 'string',
              description: '反转意图：身份/误会/证据/时间/关系/甜宠无反转…'
            },
            chapter_id: { type: 'string' },
            avoid_ids: {
              type: 'array',
              items: { type: 'string' }
            }
          }
        }
      }
    },
    run: async (args) => {
      const res = pickReversal({
        intent: args.intent != null ? String(args.intent) : undefined,
        chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined,
        avoidIds: Array.isArray(args.avoid_ids)
          ? (args.avoid_ids as unknown[]).map(String)
          : undefined
      })
      const alts = res.alts.map((a) => `- ${a.name}(${a.id})`).join('\n')
      return ok(
        res.message + (alts ? `\n\n备选:\n${alts}` : ''),
        `反转 ${res.pick.name}`
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pick_dialogue_mode',
        description:
          '【对白模式】压制/反转底牌/心死/日常/弹幕震惊/信息嵌入/情绪拉扯。辅助写法，不挡 commit。',
        parameters: {
          type: 'object',
          properties: {
            scene: {
              type: 'string',
              description: '场景：打脸/心死/震惊/设定解释/情绪拉扯…'
            },
            chapter_id: { type: 'string' }
          }
        }
      }
    },
    run: async (args) => {
      const res = pickDialogueMode({
        scene: args.scene != null ? String(args.scene) : undefined,
        chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined
      })
      return ok(res.message, `对白 ${res.mode.name}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'design_emotion_beat',
        description:
          '【情绪三板斧】羁绊→撕裂→余韵 + 情绪模块。可选写 outlines/emotion_*.md。关系真相变须 CHANGES，不绕门禁。',
        parameters: {
          type: 'object',
          properties: {
            phase: { type: 'string', description: '前段/中虐/余韵' },
            genre: { type: 'string' },
            title: { type: 'string' },
            write_file: { type: 'boolean', description: 'true 时落盘 outlines/' },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      if (args.write_file) {
        const blocked = guardWrite(args)
        if (blocked) return blocked
      }
      const res = designEmotionBeat({
        phase: args.phase != null ? String(args.phase) : undefined,
        genre: args.genre != null ? String(args.genre) : undefined,
        title: args.title != null ? String(args.title) : undefined,
        writeFile: Boolean(args.write_file)
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message.slice(0, 100),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'assess_suspense',
        description:
          '【悬念分级】L1–L5 + 信息顺序模板。与 pick_chapter_hook 互补；不替代 update_chapter_hooks。',
        parameters: {
          type: 'object',
          properties: {
            chapter_kind: {
              type: 'string',
              description: '过渡/正文/关键/爆发/卷末'
            },
            level: { type: 'number', description: '强制 L1–5' }
          }
        }
      }
    },
    run: async (args) => {
      const res = assessSuspense({
        chapterKind:
          args.chapter_kind != null ? String(args.chapter_kind) : undefined,
        level: args.level != null ? Number(args.level) : undefined
      })
      return ok(res.message, `悬念 L${res.target.level}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'run_quality_checklist',
        description:
          '【写前/写后质检】开篇钩/推进/章尾/元信息/套话等启发式。**非门禁、不挡落盘**；与 score_chapter 互补。persist 可写 state/quality/。',
        parameters: {
          type: 'object',
          properties: {
            content: { type: 'string', description: '待检正文' },
            chapter_id: { type: 'string' },
            persist: { type: 'boolean', description: 'true 时落盘质检报告' },
            reason: { type: 'string' }
          },
          required: ['content']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      if (args.persist) {
        const blocked = guardWrite(args)
        if (blocked) return blocked
      }
      const content = String(args.content ?? '')
      if (!content.trim()) return fail('content 必填')
      const res = runQualityChecklist({
        content,
        chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined,
        persist: Boolean(args.persist)
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: true,
        content: res.message,
        summary: `质检 ${res.score}/100`,
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'get_technique_brief',
        description:
          '技法简报 R3：reversal|dialogue|emotion|suspense|upgrade|all。ensure_files 写 references/craft/。',
        parameters: {
          type: 'object',
          properties: {
            topic: { type: 'string' },
            ensure_files: { type: 'boolean' }
          }
        }
      }
    },
    run: async (args, ctx) => {
      const files: string[] = []
      if (args.ensure_files) {
        const f = ensureTechniqueReferenceFiles()
        files.push(...f)
        for (const p of f) ctx.onFileChanged?.(p)
      }
      const topic = args.topic != null ? String(args.topic) : 'all'
      return ok(
        getTechniqueBrief(topic),
        `technique ${topic}`,
        files.length ? files : undefined
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'audit_write_pipeline',
        description:
          '【流程冲突审计】输出融合后权威主链与 block/warn 冲突表（门禁/双runner/工艺重叠等）。只读，不改盘。',
        parameters: { type: 'object', properties: {} }
      }
    },
    run: async () => {
      const res = auditWritePipeline()
      return ok(res.message, `审计 block+warn`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'research_search',
        description:
          '联网搜索调研资料（项目内工具，勿与平台内置 web_search 混淆）。需设置 webSearchEnabled。结果可写入 settings/research/。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            max_results: { type: 'number' },
            save_topic: { type: 'string', description: '若填写则写入 settings/research/{topic}.md' }
          },
          required: ['query']
        }
      }
    },
    run: async (args, ctx) => {
      try {
        const res = await webSearch(String(args.query ?? ''), Number(args.max_results) || 5)
        const body = [
          `provider: ${res.provider}`,
          res.error ? `warning: ${res.error}` : '',
          ...res.hits.map(
            (h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`
          )
        ]
          .filter(Boolean)
          .join('\n')
        const files: string[] = []
        if (args.save_topic && res.hits.length) {
          const p = saveResearchNote(String(args.save_topic), body)
          files.push(p)
          ctx.onFileChanged?.(p)
        }
        if (!res.hits.length && res.error) {
          return { ok: false, content: body || res.error, summary: '搜索失败', filesChanged: files }
        }
        return ok(body || '无结果', `搜索 ${res.hits.length} 条`, files)
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'fetch_url',
        description: '抓取网页正文纯文本（截断），只读。禁止内网地址。',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string' },
            save_topic: { type: 'string' }
          },
          required: ['url']
        }
      }
    },
    run: async (args, ctx) => {
      try {
        const res = await fetchUrlText(String(args.url ?? ''))
        const files: string[] = []
        if (args.save_topic) {
          const p = saveResearchNote(String(args.save_topic), `来源: ${res.url}\n\n${res.text}`)
          files.push(p)
          ctx.onFileChanged?.(p)
        }
        return ok(`URL: ${res.url}\n\n${res.text}`, '已抓取页面', files)
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  },
  // ── 关系族谱 ──
  {
    def: {
      type: 'function',
      function: {
        name: 'get_relation_graph',
        description: '读取关系族谱图 state/relation_graph.yaml（节点+边），可 max_edges 截断',
        parameters: {
          type: 'object',
          properties: {
            max_edges: { type: 'number' },
            as_md: { type: 'boolean', description: 'true 时输出可读 markdown' }
          }
        }
      }
    },
    run: async (args) => {
      ensureRelationGraphFile()
      const g = loadRelationGraph()
      if (args.as_md) return ok(formatGenealogyMd(g), '族谱 MD')
      const max = Number(args.max_edges) || 80
      const slim = {
        ...g,
        edges: g.edges.slice(0, max)
      }
      return ok(JSON.stringify(slim, null, 2), `族谱 边${g.edges.length}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'upsert_relation',
        description:
          '创建/更新一条关系边。kind: blood|marriage|master_disciple|ally|enemy|faction|lover|owed|secret_tie|other',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string' },
            to: { type: 'string' },
            kind: { type: 'string' },
            label: { type: 'string' },
            strength: { type: 'number' },
            status: {
              type: 'string',
              enum: ['active', 'broken', 'hidden', 'revealed']
            },
            since_chapter: { type: 'string' },
            notes: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['from', 'to', 'kind']
        }
      }
    },
    isWrite: true,
    roles: ['genealogy', 'character', 'continuity', 'lore'] as AgentRole[],
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      ensureRelationGraphFile()
      const from = String(args.from ?? '').trim()
      const to = String(args.to ?? '').trim()
      const kind = String(args.kind ?? 'other') as RelationKind
      if (!from || !to) return fail('from/to 必填')
      let g = loadRelationGraph()
      g = upsertRelationEdge(g, {
        from,
        to,
        kind,
        label: args.label != null ? String(args.label) : undefined,
        strength: args.strength != null ? Number(args.strength) : undefined,
        status: (args.status as never) || 'active',
        sinceChapter: args.since_chapter != null ? String(args.since_chapter) : undefined,
        notes: args.notes != null ? String(args.notes) : undefined
      })
      const path = saveRelationGraph(g)
      ctx.onFileChanged?.(path)
      return ok(JSON.stringify(g.edges.slice(-5), null, 2), `关系 ${from}→${to}`, [path])
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'pack_relation_slice',
        description: '打包焦点角色/势力的关系切片（写章前辅助）',
        parameters: {
          type: 'object',
          properties: {
            focus_ids: { type: 'array', items: { type: 'string' } },
            max_edges: { type: 'number' }
          }
        }
      }
    },
    run: async (args) => {
      const focus = Array.isArray(args.focus_ids)
        ? (args.focus_ids as unknown[]).map(String)
        : []
      return ok(
        packRelationSlice({
          focusIds: focus,
          maxEdges: Number(args.max_edges) || 40
        }),
        '关系切片'
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'export_genealogy_md',
        description: '导出可读族谱到 state/relation_graph.md',
        parameters: {
          type: 'object',
          properties: { reason: { type: 'string' } }
        }
      }
    },
    isWrite: true,
    roles: ['genealogy', 'continuity'] as AgentRole[],
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      ensureRelationGraphFile()
      const path = exportGenealogyMd()
      ctx.onFileChanged?.(path)
      return ok(`已导出 ${path}\n\n` + formatGenealogyMd().slice(0, 4000), '导出族谱', [path])
    }
  },
  // ── 可进化 Skill ──
  {
    def: {
      type: 'function',
      function: {
        name: 'list_skills',
        description: '列出项目技能库（agent/skills）。可按 status/tag/query 过滤',
        parameters: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['draft', 'active', 'stale', 'archived'] },
            tag: { type: 'string' },
            query: { type: 'string' }
          }
        }
      }
    },
    run: async (args) => {
      ensureSkillsBootstrap()
      const list = listSkills({
        status: args.status != null ? (String(args.status) as never) : undefined,
        tag: args.tag != null ? String(args.tag) : undefined,
        query: args.query != null ? String(args.query) : undefined
      })
      return ok(
        formatSkillsBrief() +
          (list.length
            ? '\n\n' + JSON.stringify(list, null, 2)
            : '\n（无匹配）'),
        `技能 ${list.length}`
      )
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'match_skills',
        description: '按意图推荐 1～3 个 active skill',
        parameters: {
          type: 'object',
          properties: {
            intent: { type: 'string' },
            top_k: { type: 'number' }
          },
          required: ['intent']
        }
      }
    },
    run: async (args) => {
      const intent = String(args.intent ?? '').trim()
      if (!intent) return fail('intent 必填')
      const hits = matchSkills(intent, Number(args.top_k) || 3)
      return ok(JSON.stringify(hits, null, 2), `推荐 ${hits.length}`)
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'invoke_skill',
        description: '加载技能当前版正文（可执行规程），并记 invoke 指标',
        parameters: {
          type: 'object',
          properties: {
            skill_id: { type: 'string' },
            max_chars: { type: 'number' }
          },
          required: ['skill_id']
        }
      }
    },
    run: async (args, ctx) => {
      const sid = String(args.skill_id ?? '')
      const res = invokeSkill(sid, {
        maxChars: Number(args.max_chars) || 6000
      })
      for (const f of res.filesChanged ?? []) ctx.onFileChanged?.(f)
      if (res.ok && ctx.sessionId) {
        try {
          trackSessionSkill(ctx.sessionId, sid)
        } catch {
          /* session optional */
        }
      }
      return {
        ok: res.ok,
        content: res.content,
        summary: res.ok ? `invoke ${sid}` : res.content.slice(0, 80),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'create_skill',
        description: '创造新技能：id + body（可执行规程，至少 3 步列表）',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
            when: { type: 'string' },
            body: { type: 'string' },
            status: { type: 'string', enum: ['draft', 'active'] },
            reason: { type: 'string' }
          },
          required: ['id', 'body']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = createSkill({
        id: String(args.id ?? ''),
        title: args.title != null ? String(args.title) : undefined,
        tags: Array.isArray(args.tags) ? (args.tags as unknown[]).map(String) : undefined,
        when: args.when != null ? String(args.when) : undefined,
        body: String(args.body ?? ''),
        status: (args.status as never) || 'active',
        source: 'user'
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message + (res.meta ? `\n${JSON.stringify(res.meta, null, 2)}` : ''),
        summary: res.message,
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'update_skill',
        description: '直接改技能正文/元数据（升小版本，旧版进 history）',
        parameters: {
          type: 'object',
          properties: {
            skill_id: { type: 'string' },
            body: { type: 'string' },
            title: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
            when: { type: 'string' },
            status: { type: 'string', enum: ['draft', 'active', 'stale', 'archived'] },
            reason: { type: 'string' }
          },
          required: ['skill_id']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = updateSkill({
        id: String(args.skill_id ?? ''),
        body: args.body != null ? String(args.body) : undefined,
        title: args.title != null ? String(args.title) : undefined,
        tags: Array.isArray(args.tags) ? (args.tags as unknown[]).map(String) : undefined,
        when: args.when != null ? String(args.when) : undefined,
        status: args.status != null ? (String(args.status) as never) : undefined
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message,
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'evolve_skill',
        description:
          '【提升】根据 reason 用 LLM 改写 skill 为 v+1；失败不破坏现网。用户抱怨套路/衔接差时调用。',
        parameters: {
          type: 'object',
          properties: {
            skill_id: { type: 'string' },
            reason: { type: 'string' },
            chapter_id: { type: 'string' },
            extra_context: { type: 'string' },
            reason_write: { type: 'string', description: 'confirm 模式可写 reason' }
          },
          required: ['skill_id', 'reason']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      if (!args.reason && args.reason_write) args.reason = args.reason_write
      const blocked = guardWrite({ ...args, reason: args.reason ?? args.reason_write })
      if (blocked) return blocked
      const res = await evolveSkill({
        skillId: String(args.skill_id ?? ''),
        reason: String(args.reason ?? ''),
        chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined,
        extraContext: args.extra_context != null ? String(args.extra_context) : undefined,
        signal: ctx.signal
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message.slice(0, 120),
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'rate_skill',
        description:
          '评价 skill：up/down。down 且 skillAutoEvolve=true 时自动 evolve',
        parameters: {
          type: 'object',
          properties: {
            skill_id: { type: 'string' },
            rating: { type: 'string', enum: ['up', 'down'] },
            comment: { type: 'string' },
            chapter_id: { type: 'string' },
            reason: { type: 'string' }
          },
          required: ['skill_id', 'rating']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const rating = String(args.rating ?? '') as 'up' | 'down'
      if (rating !== 'up' && rating !== 'down') return fail('rating 须为 up|down')
      const res = rateSkill({
        skillId: String(args.skill_id ?? ''),
        rating,
        comment: args.comment != null ? String(args.comment) : undefined,
        chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined
      })
      const files = [...res.filesChanged]
      let msg = res.message
      if (res.shouldEvolve) {
        const ev = await evolveSkill({
          skillId: String(args.skill_id ?? ''),
          reason: args.comment
            ? String(args.comment)
            : '用户 thumbs_down，请针对反馈改进可执行规程',
          chapterId: args.chapter_id != null ? String(args.chapter_id) : undefined,
          signal: ctx.signal
        })
        files.push(...ev.filesChanged)
        msg += `\n${ev.message}`
      }
      for (const f of files) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: msg,
        summary: msg.slice(0, 120),
        filesChanged: [...new Set(files)]
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'rollback_skill',
        description: '回滚技能正文到 history 某版本（进化翻车保险）',
        parameters: {
          type: 'object',
          properties: {
            skill_id: { type: 'string' },
            to_version: { type: 'number' },
            reason: { type: 'string' }
          },
          required: ['skill_id']
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = rollbackSkill(
        String(args.skill_id ?? ''),
        args.to_version != null ? Number(args.to_version) : undefined
      )
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message,
        filesChanged: res.filesChanged
      }
    }
  },
  {
    def: {
      type: 'function',
      function: {
        name: 'upgrade_stale_skills',
        description:
          '扫描 stale/idle 技能并批量进化（默认最多 3 个）。连写中后期可调。',
        parameters: {
          type: 'object',
          properties: {
            max: { type: 'number' },
            current_chapter_num: { type: 'number' },
            reason: { type: 'string' }
          }
        }
      }
    },
    isWrite: true,
    run: async (args, ctx) => {
      const blocked = guardWrite(args)
      if (blocked) return blocked
      const res = await upgradeStaleSkills({
        max: Number(args.max) || 3,
        currentChapterNum:
          args.current_chapter_num != null ? Number(args.current_chapter_num) : undefined,
        reason: args.reason != null ? String(args.reason) : undefined,
        signal: ctx.signal
      })
      for (const f of res.filesChanged) ctx.onFileChanged?.(f)
      return {
        ok: res.ok,
        content: res.message,
        summary: res.message.slice(0, 120),
        filesChanged: res.filesChanged
      }
    }
  }
]

const ORCH_SPAWN_TOOLS = new Set([
  'spawn_agent',
  'spawn_swarm',
  'plan_tasks',
  'run_plan',
  'get_plan_status',
  'pause_plan',
  'resume_plan',
  'auto_write_book',
  'pause_book_run',
  'resume_book_run'
])

export function getToolDefinitions(role: AgentRole): ToolDefinition[] {
  const list = tools
    .filter((t) => {
      const name = t.def.function.name
      if (ORCH_SPAWN_TOOLS.has(name)) return role === 'orchestrator'
      // L2 角色 ACL：硬裁剪工具可见性
      if (!roleMayUseTool(role, name)) return false
      if (!t.roles) return true
      return t.roles.includes(role) || role === 'orchestrator'
    })
    .map((t) => t.def)

  // 防重复名（源码重复 或 与网关内置工具同名时由调用方改名）；保证请求体唯一
  const seen = new Set<string>()
  const unique: ToolDefinition[] = []
  for (const d of list) {
    const n = d.function.name
    if (seen.has(n)) continue
    seen.add(n)
    unique.push(d)
  }
  return unique
}

export async function executeTool(
  name: string,
  argsJson: string,
  ctx: ToolContext
): Promise<ToolHandlerResult> {
  // 兼容旧名 / 模型误用平台同名
  const resolved = name === 'web_search' ? 'research_search' : name
  const impl = tools.find((t) => t.def.function.name === resolved)
  if (!impl) return fail(`未知工具: ${name}`)

  if (ORCH_SPAWN_TOOLS.has(resolved) && ctx.role !== 'orchestrator') {
    return fail(`仅主编排可调用 ${resolved}`)
  }
  if (!roleMayUseTool(ctx.role, resolved)) {
    return fail(denyToolMessage(ctx.role, resolved))
  }
  if (impl.roles && !impl.roles.includes(ctx.role) && ctx.role !== 'orchestrator') {
    return fail(`角色 ${ctx.role} 无权调用工具 ${resolved}`)
  }

  let args: Record<string, unknown> = {}
  try {
    args = argsJson ? (JSON.parse(argsJson) as Record<string, unknown>) : {}
  } catch {
    return fail(`工具参数 JSON 无效: ${argsJson.slice(0, 200)}`)
  }

  try {
    return await impl.run(args, ctx)
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
}

// silence unused
void 0 as unknown as PlanTask