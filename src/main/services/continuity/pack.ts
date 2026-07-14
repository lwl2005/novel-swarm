import { existsSync, readFileSync } from 'fs'
import { listDir, readProjectFile, resolveProjectPath } from '../projectService'
import { getConfigInternal } from '../configService'
import { formatSnapshotBrief, loadFactSnapshot } from './snapshot'
import { ensureLongformStateFiles, packLongformMemory } from './memory'
import { packRelationSlice } from './relations'
import { packMemeContext } from '../trend'
import { packWorldTickContext } from '../world/tick'
import { packCraftChapterHint } from '../market/craftPack'
import { packTechniqueChapterHint } from '../market/techniquePack'
import { readActiveGateInjectForPack } from '../agent/gateInject'
import type { ChapterBlueprint, FactSnapshot } from './types'

function tryRead(rel: string, max = 4000): string | null {
  try {
    const t = readProjectFile(rel)
    return t.length > max ? t.slice(0, max) + '\n…(截断)' : t
  } catch {
    return null
  }
}

function loadBlueprint(chapterId: string): { path?: string; blueprint: ChapterBlueprint | null; raw?: string } {
  const candidates = [
    `outlines/blueprints/${chapterId}.md`,
    `outlines/blueprints/${chapterId}.yaml`,
    `outlines/chapters/${chapterId}.md`
  ]
  for (const p of candidates) {
    try {
      const abs = resolveProjectPath(p)
      if (!existsSync(abs)) continue
      const raw = readFileSync(abs, 'utf8')
      // 简单解析 frontmatter 风格列表
      const cast =
        raw
          .match(/(?:出场|cast|角色)[：:]\s*(.+)/i)?.[1]
          ?.split(/[,，、]/)
          .map((s) => s.trim())
          .filter(Boolean) ?? []
      const pov = raw.match(/(?:视角|pov)[：:]\s*(\S+)/i)?.[1]
      const locations =
        raw
          .match(/(?:地点|locations?)[：:]\s*(.+)/i)?.[1]
          ?.split(/[,，、]/)
          .map((s) => s.trim())
          .filter(Boolean) ?? []
      const factions =
        raw
          .match(/(?:势力|factions?)[：:]\s*(.+)/i)?.[1]
          ?.split(/[,，、]/)
          .map((s) => s.trim())
          .filter(Boolean) ?? []
      return {
        path: p,
        raw: raw.slice(0, 3000),
        blueprint: {
          title: raw.match(/^#\s+(.+)$/m)?.[1],
          pov,
          cast,
          locations,
          factions,
          raw: raw.slice(0, 2000)
        }
      }
    } catch {
      /* next */
    }
  }
  return { blueprint: null }
}

function recentChapterEnding(n = 1, maxChars = 800): string {
  try {
    const files = listDir('chapters')
      .filter((f) => f.endsWith('.md'))
      .sort()
    const recent = files.slice(-n)
    const parts: string[] = []
    for (const f of recent) {
      const body = readProjectFile(`chapters/${f}`)
      const tail = body.slice(-maxChars)
      parts.push(`### chapters/${f} 尾段\n${tail}`)
    }
    return parts.join('\n\n') || '（无前章）'
  } catch {
    return '（无前章）'
  }
}

/**
 * 数据中心打包：写章前组装「本章任务包」
 * 分层记忆 + 15维快照 + 蓝图 + 文风 + CHANGES 格式
 */
export function packChapterContext(
  chapterId: string,
  options?: { recentSummaries?: number; queryHints?: string }
): {
  text: string
  blueprint: ChapterBlueprint | null
  blueprintPath?: string
  snapshot: FactSnapshot
} {
  ensureLongformStateFiles()
  const snap = loadFactSnapshot()
  const n = options?.recentSummaries ?? 5
  const bp = loadBlueprint(chapterId)

  let longform = ''
  try {
    longform = packLongformMemory({
      chapterId,
      queryHints: options?.queryHints,
      recentSummaries: n
    })
  } catch {
    longform = '（长篇记忆包暂不可用，请依赖事实快照）'
  }

  const sections: string[] = [
    `# 章节任务包：${chapterId}`,
    `生成时间: ${new Date().toISOString()}`,
    '',
    '## 使用说明',
    '1. 严格服从硬约束与角色状态，不得无 CHANGES 私改设定。',
    '2. 正文完成后必须交付 12 类 CHANGES（可用空数组，但结构要完整意识）。',
    '3. 使用 commit_chapter 落地：会跑 6 门门禁，失败不写盘。',
    '4. 长篇防跑偏：优先服从「分层记忆包」中的铁律/全局摘要/开放线，勿凭模型记忆编造早期剧情。',
    (() => {
      const cfg = getConfigInternal()
      const minW = Math.max(80, Number(cfg.chapterWordsMin) || 1500)
      const maxW = Math.max(0, Number(cfg.chapterWordsMax) || 0)
      const n = Math.max(1, Number(cfg.chapterCandidateCount) || 1)
      return `5. 字数合同：${minW}${maxW > 0 ? `–${maxW}` : '+'} 字；候选数=${n}（>1 时先 drafts/candidates 再 pick）。`
    })(),
    '',
    // 仅当本章/当前活动门禁未通过时注入；通过后文件清空，此处为 null
    (() => {
      const gateInject = readActiveGateInjectForPack()
      if (!gateInject) return ''
      return [
        '## ⚠️ 当前门禁未通过（自动注入·改通后消失）',
        '必须按下列 issues 修订后再次 commit_chapter。通过后本段不再出现。',
        '',
        gateInject,
        ''
      ].join('\n')
    })(),
    longform,
    '',
    (() => {
      try {
        const focus = [
          ...(bp.blueprint?.cast ?? []),
          bp.blueprint?.pov,
          ...(bp.blueprint?.factions ?? [])
        ].filter(Boolean) as string[]
        return packRelationSlice({ focusIds: focus, maxEdges: 36 })
      } catch {
        return '## 关系族谱切片\n（暂不可用）'
      }
    })(),
    '',
    '## 事实快照（15 维，近期真相）',
    formatSnapshotBrief(snap, 6000),
    '',
    '## 前章摘要链（快照近章）',
    snap.chapterSummaries
      .slice(-n)
      .map((s) => `- ${s.chapterId}: ${s.summary}`)
      .join('\n') || '（无）',
    '',
    '## 历史里程碑',
    snap.milestones
      .slice(-12)
      .map((m) => `- [${m.chapterId ?? '?'}] ${m.title}: ${m.summary ?? ''}`)
      .join('\n') || '（无）',
    '',
    '## 前章尾段（衔接）',
    recentChapterEnding(1, 900),
    '',
    (() => {
      try {
        return packMemeContext({
          chapterId,
          queryHints: options?.queryHints,
          n: 2
        })
      } catch {
        return '## 本期可用梗\n（无）'
      }
    })(),
    '',
    (() => {
      try {
        return packWorldTickContext(chapterId)
      } catch {
        return '## 离屏世界\n（无）'
      }
    })(),
    '',
    (() => {
      try {
        return packCraftChapterHint(chapterId)
      } catch {
        return '## 本期工艺提示\n（无）'
      }
    })(),
    '',
    (() => {
      try {
        return packTechniqueChapterHint(chapterId)
      } catch {
        return '## 技法提示 R3\n（无）'
      }
    })(),
    '',
    '## 文风 / 技法（参考书拆解，有则服从）',
    (() => {
      const style = tryRead('references/style_profile.md', 2200)
      const craft = tryRead('references/craft_notes.md', 1200)
      if (!style && !craft) return '（无 style_profile；可用 import_reference + analyze_reference 建立）'
      return [style, craft ? '---\n' + craft : ''].filter(Boolean).join('\n')
    })(),
    '',
    '## 系统面板（若有抽卡生成）',
    tryRead('settings/system_panel.md', 1500) ?? '（无）',
    '',
    '## 章纲 / 蓝图',
    bp.raw ?? '（无 outlines/blueprints 或 outlines/chapters 对应文件）',
    '',
    '## 卷纲（若有）',
    (() => {
      try {
        const vols = listDir('outlines/volumes').filter((f) => f.endsWith('.md'))
        if (!vols.length) return '（无）'
        return tryRead(`outlines/volumes/${vols.sort().at(-1)}`, 2500) ?? '（无）'
      } catch {
        return '（无）'
      }
    })(),
    '',
    '## premise',
    tryRead('premise.md', 1500) ?? '（无）',
    '',
    '## 硬规则文件 settings/hard_rules.md',
    tryRead('settings/hard_rules.md', 2000) ?? '（无，可用快照 hardRules）',
    '',
    '## CHANGES 交付格式（JSON）',
    '```json',
    JSON.stringify(
      {
        character_state: [
          {
            id: '角色id',
            realm: '可选',
            add_abilities: [],
            remove_abilities: [],
            psychology: '',
            last_event: '',
            relations: {},
            appearance: { hair: '', eyes: '' }
          }
        ],
        conflict_progress: [{ id: '', status: '', event: '' }],
        plot_nodes: [{ keywords: [], summary: '', characters: [], storyline: '主线' }],
        foreshadowing: [{ id: '', action: 'setup', title: '', tier: 2, summary: '' }],
        location_state: [{ id: '', status: '', event: '' }],
        faction_state: [{ id: '', status: '', event: '' }],
        time_advance: {
          period: '即时|数小时|数日|数月|数年|不明',
          elapsed: '相对上章的具体跨度',
          event: '本时段关键事件'
        },
        character_move: [{ id: '', from: '', to: '' }],
        item_transfer: [{ name: '', from: '', to: '', status: 'active' }],
        secret_reveal: [{ id: '', new_knowers: [], method: '', status: '' }],
        oath_change: [{ id: '', action: '', terms: '', consequence: '', status: '' }],
        deadline_change: [{ id: '', action: '', deadline: '', status: '' }],
        relation_change: [
          { action: 'add', from: '甲', to: '乙', kind: 'blood', label: '父女' }
        ],
        chapter_summary: '本章 1-3 句摘要',
        milestone: null
      },
      null,
      2
    ),
    '```'
  ]

  return {
    text: sections.join('\n'),
    blueprint: bp.blueprint,
    blueprintPath: bp.path,
    snapshot: snap
  }
}