/**
 * 连贯性栈宿主配置注入点。
 *
 * 桌面端：向 setContinuityHost 注入 configService.getInternal + reference.loadStyleHints 等；
 * 手机端：注入手机侧等价实现（或降级为空值）。
 *
 * shared/continuity 下的 gates / pack 仅通过此模块获取宿主配置，
 * 不直接 import 桌面 configService / reference，实现两端共享。
 */

import type { ChapterBlueprint, FactSnapshot } from './types'

/** Gates 所需的字数合同/时间线严格度等配置 */
export interface ContinuityConfig {
  /** 章节正文字数下限（默认 1500） */
  chapterWordsMin: number
  /** 章节正文字数上限（0=不限） */
  chapterWordsMax: number
  /** 候选章节数（>1 时 draft 多候选再 pick） */
  chapterCandidateCount: number
  /** 时间线门禁严格度（默认 true：缺 time_advance 升 error） */
  strictTimelineGate: boolean
  /** 禁止 force 绕过门禁（默认 true） */
  forbidForceCommit: boolean
}

export interface StyleHints {
  hasProfile: boolean
  avgSentenceHint?: number
  clichés: string[]
}

/** Pack 富裕层钩子（均为可选；未注入时 pack 章对应段降级为「（无）」） */
export interface PackEnrichment {
  /** 热梗上下文（packMemeContext 等价） */
  packMeme?(input: { chapterId: string; queryHints?: string; n?: number }): Promise<string> | string
  /** 离屏世界 tick（packWorldTickContext 等价） */
  packWorldTick?(chapterId: string): Promise<string> | string
  /** 工艺提示（packCraftChapterHint 等价） */
  packCraft?(chapterId: string): Promise<string> | string
  /** 技法提示（packTechniqueChapterHint 等价） */
  packTechnique?(chapterId: string): Promise<string> | string
  /** 活动门禁注入文本（readActiveGateInjectForPack 等价；可 async） */
  readActiveGateInject?(): string | null | Promise<string | null>
}

/** commit 失败/成功时的可选扩展（异步） */
export interface ContinuityHostExtensions {
  rewriteQueue?: {
    enqueueRewrite(input: {
      chapterId: string
      reason: string
      sourceSha: string
      brief: string
      kind: string
    }): void | Promise<void>
    markDone(id: string): void | Promise<void>
  }
  gateInject?: {
    activate(id: string, report: import('./types').GateReport): string[] | Promise<string[]>
    clear(id: string): string[] | Promise<string[]>
  }
  chapterHistory?: {
    backup(
      id: string,
      newContent: string
    ): Promise<{ filesChanged: string[]; version?: number }>
  }
}

/** 宿主注入的能力集合 */
export interface ContinuityHost extends ContinuityHostExtensions {
  /** 当前项目配置（gates 字数合同/时间线严格度用） */
  getConfig(): ContinuityConfig
  /** 文风档案（Gate 7 文风偏离检测用；手机侧可返回空） */
  loadStyleHints?(): StyleHints
  /** Pack 富裕层钩子（手机端可全空，pack 段降级为「（无）」） */
  packEnrichment?: PackEnrichment
}

let _host: ContinuityHost | null = null

export function setContinuityHost(host: ContinuityHost): void {
  _host = host
}

export function getContinuityHost(): ContinuityHost {
  if (!_host) {
    throw new Error('ContinuityHost 未注入：请在宿主入口调 setContinuityHost()')
  }
  return _host
}

export function hasContinuityHost(): boolean {
  return _host !== null
}

/** 默认配置（未注入时降级行为） */
export const DEFAULT_CONTINUITY_CONFIG: ContinuityConfig = {
  chapterWordsMin: 1500,
  chapterWordsMax: 0,
  chapterCandidateCount: 1,
  strictTimelineGate: true,
  forbidForceCommit: true
}

export const EMPTY_STYLE_HINTS: StyleHints = {
  hasProfile: false,
  clichés: []
}