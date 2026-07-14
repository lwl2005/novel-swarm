/**
 * 角色工具 ACL：硬边界防多智能体互相改设定跑偏。
 * orchestrator 默认放行（仍受 spawn 工具限制）。
 * 无条目的工具 = 全角色可读/可用（多为只读）。
 */

import type { AgentRole } from '@shared/types'

/** 工具名 → 允许的专家角色（不含 orchestrator，orch 始终可用） */
export const TOOL_ROLE_ACL: Record<string, AgentRole[]> = {
  // 大纲 / 架构
  write_outline: ['architect', 'outline', 'editor'],
  // 设定 / 圣经
  upsert_setting: ['architect', 'lore', 'continuity'],
  update_story_bible: ['architect', 'lore', 'continuity'],
  suggest_titles: ['architect', 'lore', 'outline'],
  update_global_summary: ['architect', 'lore', 'continuity'],
  // 角色
  upsert_character: ['character', 'lore', 'architect'],
  update_character_state: ['character', 'continuity', 'writer', 'editor'],
  // 正文闭环
  write_chapter: ['writer', 'editor'],
  commit_chapter: ['writer', 'editor'],
  validate_chapter: ['writer', 'editor', 'continuity'],
  update_chapter_hooks: ['writer', 'editor', 'continuity'],
  // 候选 / 版本 / 返工
  save_chapter_candidate: ['writer', 'editor'],
  list_chapter_candidates: ['writer', 'editor', 'continuity'],
  rank_chapter_candidates: ['writer', 'editor', 'continuity'],
  pick_chapter_candidate: ['writer', 'editor'],
  list_chapter_versions: ['writer', 'editor', 'continuity'],
  restore_chapter_version: ['writer', 'editor', 'continuity'],
  get_rewrite_queue: ['writer', 'editor', 'continuity', 'architect'],
  enqueue_rewrite: ['writer', 'editor', 'continuity', 'architect'],
  // 世界 tick / 预算
  simulate_world_tick: ['writer', 'lore', 'continuity', 'architect'],
  get_llm_usage: ['architect', 'continuity'],
  backup_project: ['architect', 'continuity'],
  // 榜单级选题 / 核心玩法 / 舞台路线
  scan_rank_board: ['architect', 'lore', 'outline'],
  design_core_play: ['architect', 'lore', 'outline'],
  apply_core_play: ['architect', 'lore', 'continuity'],
  get_genre_formula: ['architect', 'lore', 'outline', 'writer', 'editor'],
  get_core_play: ['architect', 'lore', 'outline', 'writer', 'editor', 'continuity'],
  // 工艺：钩子/爽点/黄金三章/高潮（辅助，不绕门禁）
  pick_chapter_hook: ['writer', 'editor', 'outline', 'architect'],
  rotate_payoff: ['writer', 'editor', 'outline', 'architect'],
  design_opening: ['architect', 'outline', 'lore', 'writer'],
  plan_climax_beats: ['architect', 'outline', 'writer', 'editor'],
  get_craft_brief: [
    'architect',
    'outline',
    'lore',
    'writer',
    'editor',
    'continuity'
  ],
  // 技法 R3：反转/对白/情绪/悬念/质检（辅助，不绕门禁）
  pick_reversal: ['writer', 'editor', 'outline', 'architect'],
  pick_dialogue_mode: ['writer', 'editor', 'character', 'outline'],
  design_emotion_beat: ['writer', 'editor', 'outline', 'architect', 'character'],
  assess_suspense: ['writer', 'editor', 'outline', 'architect'],
  run_quality_checklist: ['writer', 'editor', 'continuity'],
  get_technique_brief: [
    'architect',
    'outline',
    'lore',
    'writer',
    'editor',
    'continuity',
    'character'
  ],
  audit_write_pipeline: [
    'architect',
    'outline',
    'writer',
    'editor',
    'continuity'
  ],
  // 真相旁路（勿给 writer 随意改）
  apply_chapter_changes: ['continuity', 'editor'],
  update_plot_threads: ['continuity', 'lore', 'outline'],
  // 族谱
  upsert_relation: ['genealogy', 'character', 'continuity', 'lore'],
  export_genealogy_md: ['genealogy', 'continuity'],
  // 记忆 / 导出
  remember: [
    'architect',
    'outline',
    'lore',
    'character',
    'genealogy',
    'writer',
    'editor',
    'continuity'
  ],
  export_book: ['architect', 'continuity'],
  // 参考 / 仿写
  import_reference_text: ['architect', 'lore', 'editor'],
  analyze_reference: ['architect', 'lore', 'editor'],
  imitate_draft: ['writer', 'editor', 'lore'],
  // 抽卡：灵感可写；system 会写 settings
  draw_gacha: [
    'architect',
    'outline',
    'lore',
    'character',
    'writer',
    'editor',
    'continuity'
  ],
  // 技能进化：专家可用，writer 可 rate/invoke（invoke 无 ACL）
  create_skill: ['architect', 'lore', 'editor', 'continuity', 'writer'],
  update_skill: ['architect', 'lore', 'editor', 'continuity'],
  evolve_skill: ['architect', 'lore', 'editor', 'continuity', 'writer'],
  rate_skill: [
    'architect',
    'outline',
    'lore',
    'character',
    'writer',
    'editor',
    'continuity'
  ],
  rollback_skill: ['architect', 'continuity', 'editor'],
  upgrade_stale_skills: ['architect', 'continuity', 'editor'],
  // 连写状态：编排与 writer/continuity
  plan_batch_write: ['writer', 'continuity', 'architect'],
  run_batch_write: ['writer', 'continuity', 'architect'],
  pause_batch_write: ['writer', 'continuity', 'architect'],
  resume_batch_write: ['writer', 'continuity', 'architect'],
  batch_mark_done: ['writer', 'continuity', 'architect'],
  batch_mark_failed: ['writer', 'continuity', 'architect'],
  // 全书写书：仅编排（spawn 集合另限）
  auto_write_book: [],
  pause_book_run: [],
  resume_book_run: []
  // write_file：走路径 ACL，不在此表（见 canRoleWritePath）
}

/**
 * write_file 路径前缀权限。
 * 返回 true=允许；false=拒绝。orchestrator 始终 true。
 */
export function canRoleWritePath(role: AgentRole, relPath: string): boolean {
  if (role === 'orchestrator') return true
  const p = relPath.replace(/\\/g, '/').replace(/^\.\//, '')

  const allow = (prefixes: string[]) =>
    prefixes.some((pre) => p === pre || p.startsWith(pre.endsWith('/') ? pre : pre + '/'))

  // 公共：agent 会话外记忆 / handoff / 草稿
  const common = ['agent/memory.md', 'agent/handoffs/', 'drafts/']

  switch (role) {
    case 'architect':
      return allow([
        ...common,
        'outlines/',
        'settings/',
        'premise.md',
        'state/story_bible.yaml',
        'state/core_play.yaml',
        'state/payoff_rotation.yaml',
        'state/global_summary.yaml',
        'state/title_candidates.md',
        'exports/',
        'references/craft/',
        'state/quality/',
        'settings/research/'
      ])
    case 'outline':
      return allow([
        ...common,
        'outlines/',
        'state/payoff_rotation.yaml',
        'references/craft/'
      ])
    case 'lore':
      return allow([
        ...common,
        'settings/',
        'state/story_bible.yaml',
        'state/core_play.yaml',
        'state/global_summary.yaml',
        'references/craft/'
      ])
    case 'character':
      return allow([...common, 'characters/', 'state/character_state.yaml', 'outlines/craft/'])
    case 'genealogy':
      return allow([
        ...common,
        'state/relation_graph.yaml',
        'state/relation_graph.md'
      ])
    case 'writer':
      // 正文走 commit_chapter；工艺轮换表可写；禁止直写 settings 圣经
      return allow([
        ...common,
        'chapters/',
        'outlines/blueprints/',
        'outlines/chapters/',
        'outlines/craft/',
        'state/payoff_rotation.yaml',
        'state/quality/',
        'settings/research/quality-last.yaml'
      ])
    case 'editor':
      return allow([
        ...common,
        'chapters/',
        'outlines/',
        'drafts/',
        'state/progress.yaml',
        'state/changes/',
        'state/payoff_rotation.yaml',
        'state/quality/',
        'settings/research/',
        'references/craft/'
      ])
    case 'continuity':
      return allow([...common, 'state/', 'settings/hard_rules.md', 'settings/'])
    default:
      return false
  }
}

export function roleMayUseTool(role: AgentRole, toolName: string): boolean {
  if (role === 'orchestrator') return true
  if (toolName === 'write_file') {
    // 调用时再检路径；定义层允许暴露工具
    return true
  }
  const acl = TOOL_ROLE_ACL[toolName]
  if (!acl) return true
  return acl.includes(role)
}

export function denyToolMessage(role: AgentRole, toolName: string): string {
  return (
    `角色 ${role} 无权调用工具 ${toolName}（防跑偏 ACL）。` +
    `请委派对应专家，或由 orchestrator 执行；writer 请用 pack/commit，勿直接改 story_bible/settings。`
  )
}

export function denyPathMessage(role: AgentRole, path: string): string {
  return (
    `角色 ${role} 不可写入路径 ${path}（路径 ACL）。` +
    `writer 请用 commit_chapter 落章；设定请 lore/character/genealogy。`
  )
}