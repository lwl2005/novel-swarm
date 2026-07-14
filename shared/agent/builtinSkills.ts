/**
 * 内置技能模板（core + oh-story），桌面/手机共用。
 */
import { getCoreSkillTemplates } from './coreSkillTemplates'
import { getOhStorySkillTemplates, OH_STORY_MATCH_BOOSTS } from './ohStoryPack'
import type { BuiltinSkillTemplate, SkillMatchBoost } from './skillsHost'

export function getBuiltinSkillTemplates(): BuiltinSkillTemplate[] {
  return [...getCoreSkillTemplates(), ...getOhStorySkillTemplates()]
}

/** matchSkills 宿主加权（oh-story 等） */
export function getBuiltinMatchBoosts(): SkillMatchBoost[] {
  return OH_STORY_MATCH_BOOSTS.map((b) => ({ id: b.id, re: b.re, score: b.score }))
}