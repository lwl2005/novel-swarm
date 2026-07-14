/**
 * 手机端 Continuity / Skills 宿主注入。
 *
 * shared 纯逻辑只经 host + ProjectIO；本模块把 Preferences 配置、
 * 文风档案、门禁扩展、LLM chatComplete 接到 shared 注入点。
 */
import {
  setContinuityHost,
  DEFAULT_CONTINUITY_CONFIG,
  type ContinuityConfig,
  type ContinuityHost,
  type StyleHints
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
import { parseStyleHintsFromProfile } from '@shared/style/parseStyleHints'
import type { AppConfig } from '@shared/types'
import { getProjectIO } from '@shared/services/projectIO'

export type MobileHostDeps = {
  /** 含真实 apiKey 的内部配置 */
  getConfigInternal: () => Promise<AppConfig>
  /** evolve 等最小 LLM 调用 */
  chatComplete: (input: {
    system: string
    user: string
    signal?: AbortSignal
  }) => Promise<string>
}

let cfgCache: AppConfig | null = null
let styleHintsCache: StyleHints = { hasProfile: false, clichés: [] }

function continuityConfigFrom(cfg: AppConfig | null): ContinuityConfig {
  if (!cfg) return { ...DEFAULT_CONTINUITY_CONFIG }
  return {
    chapterWordsMin: cfg.chapterWordsMin ?? DEFAULT_CONTINUITY_CONFIG.chapterWordsMin,
    chapterWordsMax: cfg.chapterWordsMax ?? DEFAULT_CONTINUITY_CONFIG.chapterWordsMax,
    chapterCandidateCount:
      cfg.chapterCandidateCount ?? DEFAULT_CONTINUITY_CONFIG.chapterCandidateCount,
    strictTimelineGate: cfg.strictTimelineGate ?? DEFAULT_CONTINUITY_CONFIG.strictTimelineGate,
    forbidForceCommit: cfg.forbidForceCommit ?? DEFAULT_CONTINUITY_CONFIG.forbidForceCommit
  }
}

/**
 * 在 createMobileApi 里、setProjectIO 之后调用一次。
 * getConfig 同步读缓存 + 后台刷新，避免 gates 阻塞 Preferences。
 */
export function injectMobileSharedHosts(deps: MobileHostDeps): void {
  const refreshConfig = (): void => {
    void deps.getConfigInternal().then((c) => {
      cfgCache = c
    })
  }
  refreshConfig()

  const continuityHost: ContinuityHost = {
    getConfig: () => {
      refreshConfig()
      return continuityConfigFrom(cfgCache)
    },
    loadStyleHints: () => styleHintsCache,
    packEnrichment: {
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
      backup: (id, newContent) => backupChapterBeforeOverwrite(id, newContent)
    }
  }
  setContinuityHost(continuityHost)

  const skillHost: SkillHost = {
    getConfig: () => {
      refreshConfig()
      return {
        skillAutoEvolve: cfgCache?.skillAutoEvolve !== false,
        skillAutoEvolveOnMetrics: cfgCache?.skillAutoEvolveOnMetrics === true
      }
    },
    chatComplete: deps.chatComplete,
    getBuiltinTemplates: () => getBuiltinSkillTemplates(),
    getMatchBoosts: () => getBuiltinMatchBoosts()
  }
  setSkillHost(skillHost)
}

/** 打开/切换项目后调用：刷新 style_profile 缓存 */
export async function refreshMobileStyleHints(): Promise<void> {
  try {
    const io = getProjectIO()
    const text = await io.readFile('references/style_profile.md')
    styleHintsCache = parseStyleHintsFromProfile(text)
  } catch {
    styleHintsCache = { hasProfile: false, clichés: [] }
  }
}

/** 项目关闭时清空文风缓存 */
export function clearMobileStyleHints(): void {
  styleHintsCache = { hasProfile: false, clichés: [] }
}