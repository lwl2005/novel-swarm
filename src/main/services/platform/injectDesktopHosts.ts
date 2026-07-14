/**
 * 桌面端 Continuity / Skills 宿主注入。
 * 在 app.whenReady 且 setProjectIO 之后调用一次。
 */
import {
  setContinuityHost,
  DEFAULT_CONTINUITY_CONFIG,
  type ContinuityHost
} from '@shared/continuity/host'
import { setSkillHost, type SkillHost } from '@shared/agent/skillsHost'
import {
  getBuiltinSkillTemplates,
  getBuiltinMatchBoosts
} from '@shared/agent/builtinSkills'
import {
  activateGateInject,
  clearGateInject,
  readActiveGateInjectForPack
} from '@shared/agent/gateInject'
import { backupChapterBeforeOverwrite } from '@shared/agent/chapterHistory'
import { enqueueRewrite, markRewriteDone } from '@shared/agent/rewriteQueue'
import { getConfigInternal } from '../configService'
import { loadStyleHints } from '../reference'
import { chatCompletion } from '../llm/client'

export function injectDesktopSharedHosts(): void {
  const continuityHost: ContinuityHost = {
    getConfig: () => {
      const cfg = getConfigInternal()
      return {
        chapterWordsMin: cfg.chapterWordsMin ?? DEFAULT_CONTINUITY_CONFIG.chapterWordsMin,
        chapterWordsMax: cfg.chapterWordsMax ?? DEFAULT_CONTINUITY_CONFIG.chapterWordsMax,
        chapterCandidateCount:
          cfg.chapterCandidateCount ?? DEFAULT_CONTINUITY_CONFIG.chapterCandidateCount,
        strictTimelineGate:
          cfg.strictTimelineGate ?? DEFAULT_CONTINUITY_CONFIG.strictTimelineGate,
        forbidForceCommit: cfg.forbidForceCommit ?? DEFAULT_CONTINUITY_CONFIG.forbidForceCommit
      }
    },
    loadStyleHints: () => loadStyleHints(),
    packEnrichment: {
      // 桌面富裕层仍可由 tools/registry 直接调；shared pack 只挂门禁注入
      readActiveGateInject: () => readActiveGateInjectForPack()
    },
    rewriteQueue: {
      enqueueRewrite: (input) =>
        void enqueueRewrite({
          chapterId: input.chapterId,
          reason: input.reason,
          sourceSha: input.sourceSha,
          brief: input.brief,
          kind: input.kind as 'gate' | 'score' | 'manual' | undefined
        }),
      markDone: (id) => void markRewriteDone(id)
    },
    gateInject: {
      activate: (id, report) => activateGateInject(id, report),
      clear: (id) => clearGateInject(id)
    },
    chapterHistory: {
      backup: (id, content) => backupChapterBeforeOverwrite(id, content)
    }
  }
  setContinuityHost(continuityHost)

  const skillHost: SkillHost = {
    getConfig: () => {
      const cfg = getConfigInternal()
      return {
        skillAutoEvolve: cfg.skillAutoEvolve !== false,
        skillAutoEvolveOnMetrics: cfg.skillAutoEvolveOnMetrics === true
      }
    },
    chatComplete: async ({ system, user, signal }) => {
      const res = await chatCompletion({
        role: 'main',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        stream: false,
        handlers: { signal }
      })
      return res.content ?? ''
    },
    getBuiltinTemplates: () => getBuiltinSkillTemplates(),
    getMatchBoosts: () => getBuiltinMatchBoosts()
  }
  setSkillHost(skillHost)
}