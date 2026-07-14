/**
 * Skills 引擎宿主注入点。
 *
 * 桌面端：注入 configService.getInternal + llm.chatCompletion + ohStoryPack 模板；
 * 手机端：注入手机侧等价实现（或降级为空值/占位）。
 *
 * shared/agent/skills 仅通过此模块获取宿主能力，
 * 不直接 import 桌面 configService / llm/client / ohStoryPack，实现两端共享。
 */

import type { SkillMeta } from '@shared/electron-api'

/** 技能进化所需的最小配置切片 */
export interface SkillConfig {
  /** 点踩后是否自动 evolve（默认 true） */
  skillAutoEvolve?: boolean
  /** 是否允许对用户源 skill 强制自动升级（默认 false） */
  skillAutoEvolveOnMetrics?: boolean
}

/** LLM 调用回调签名 — evolveSkill 唯一入口 */
export type SkillChatComplete = (input: {
  system: string
  user: string
  signal?: AbortSignal
}) => Promise<string>

/** 内置技能模板（纯数据，由各端提供） */
export interface BuiltinSkillTemplate {
  id: string
  title: string
  tags: string[]
  when: string
  body: string
}

/** matchSkills 意图加权（纯数据，由各端提供） */
export interface SkillMatchBoost {
  id: string
  re: RegExp
  score: number
}

export interface SkillHost {
  /** 读取技能相关配置 */
  getConfig(): SkillConfig
  /** LLM 调用（用于 evolveSkill）；手机端可注入 null 表示不可用 */
  chatComplete?: SkillChatComplete
  /** 内置技能模板列表 */
  getBuiltinTemplates(): BuiltinSkillTemplate[]
  /** matchSkills 意图加权列表 */
  getMatchBoosts(): SkillMatchBoost[]
}

// ── 默认降级实现（未注入时使用） ────────────────────────────────

const DEFAULT_CONFIG: SkillConfig = {
  skillAutoEvolve: true,
  skillAutoEvolveOnMetrics: false
}

const FALLBACK_HOST: SkillHost = {
  getConfig: () => DEFAULT_CONFIG,
  chatComplete: undefined,
  getBuiltinTemplates: () => [],
  getMatchBoosts: () => []
}

let _host: SkillHost = FALLBACK_HOST

export function setSkillHost(host: SkillHost): void {
  _host = host
}

export function getSkillHost(): SkillHost {
  return _host
}

export function hasSkillHost(): boolean {
  return _host !== FALLBACK_HOST
}