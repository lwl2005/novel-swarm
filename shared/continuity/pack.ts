/**
 * 章节任务包打包 — 异步 IO 版（shared）。
 *
 * 富裕层（热梗/离屏/工艺/技法/门禁注入）经 ContinuityHost.packEnrichment 注入；
 * 手机端未注入时对应段降级为「（无）」，不阻塞核心写章流程。
 */

import { getProjectIO } from '../services/projectIO'
import { getContinuityHost, DEFAULT_CONTINUITY_CONFIG } from './host'
import { ensureLongformStateFiles, packLongformMemory } from './memory'
import { formatSnapshotBrief, listRegisteredCharacterIds, loadFactSnapshot } from './snapshot'
import { packRelationSlice } from './relations'
import type { ChapterBlueprint, FactSnapshot } from './types'

async function tryRead(rel: string, max = 4000): Promise<string | null> {
  const io = getProjectIO()
  try {
    const t = await io.readFile(rel)
    return t.length > max ? t.slice(0, max) + '\n…(截断)' : t
  } catch {
    return null
  }
}

async function loadBlueprint(chapterId: string): Promise<{ path?: string; blueprint: ChapterBlueprint | null; raw?: string }> {
  const io = getProjectIO()
  const candidates = [
    `outlines/blueprints/${chapterId}.md`,
    `outlines/blueprints/${chapterId}.yaml`,
    `outlines/chapters/${chapterId}.md`
  ]
  for (const p of candidates) {
    try {
      const exists = await io.exists(p)
      if (!exists) continue
      const raw = await io.readFile(p)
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

async function recentChapterEnding(n = 1, maxChars = 800): Promise<string> {
  const io = getProjectIO()
  try {
    const files = (await io.listDir('chapters'))
      .filter((f) => f.endsWith('.md'))
      .sort()
    const recent = files.slice(-n)
    const parts: string[] = []
    for (const f of recent) {
      const body = await io.readFile(`chapters/${f}`)
      const tail = body.slice(-maxChars)
      parts.push(`### chapters/${f} 尾段\n${tail}`)
    }
    return parts.join('\n\n') || '（无前章）'
  } catch {
    return '（无前章）'
  }
}

export async function packChapterContext(
  chapterId: string,
  options?: { recentSummaries?: number; queryHints?: string }
): Promise<{
  text: string
  blueprint: ChapterBlueprint | null
  blueprintPath?: string
  snapshot: FactSnapshot
}> {
  await ensureLongformStateFiles()
  const snap = await loadFactSnapshot()
  const n = options?.recentSummaries ?? 5
  const bp = await loadBlueprint(chapterId)

  let longform = ''
  try {
    longform = await packLongformMemory({
      chapterId,
      queryHints: options?.queryHints,
      recentSummaries: n
    })
  } catch {
    longform = '（长篇记忆包暂不可用，请依赖事实快照）'
  }

  let cfg = DEFAULT_CONTINUITY_CONFIG
  try {
    cfg = getContinuityHost().getConfig()
  } catch {
    /* 未注入时用默认配置 */
  }

  const enrichment = (() => {
    try {
      return getContinuityHost().packEnrichment
    } catch {
      return undefined
    }
  })()

  // 异步段先 await 到局部变量（避免把 Promise 塞进 sections 数组）
  const minW = Math.max(80, Number(cfg.chapterWordsMin) || 1500)
  const maxW = Math.max(0, Number(cfg.chapterWordsMax) || 0)
  const cn = Math.max(1, Number(cfg.chapterCandidateCount) || 1)
  const contractLine = `5. 字数合同：${minW}${maxW > 0 ? `–${maxW}` : '+'} 字；候选数=${cn}（>1 时先 drafts/candidates 再 pick）。`

  const gateInject = enrichment?.readActiveGateInject?.() ?? null
  const gateInjectText = gateInject
    ? [
        '## ⚠️ 当前门禁未通过（自动注入·改通后消失）',
        '必须按下列 issues 修订后再次 commit_chapter。通过后本段不再出现。',
        '',
        gateInject,
        ''
      ].join('\n')
    : ''

  let relationSlice = '## 关系族谱切片\n（暂不可用）'
  try {
    const focus = [
      ...(bp.blueprint?.cast ?? []),
      bp.blueprint?.pov,
      ...(bp.blueprint?.factions ?? [])
    ].filter(Boolean) as string[]
    relationSlice = focus.length
      ? await packRelationSlice({ focusIds: focus, maxEdges: 36 })
      : '## 关系族谱切片\n（无蓝图焦点）'
  } catch {
    /* fallback already set */
  }

  const recentEnding = await recentChapterEnding(1, 900)
  const summaryLines = snap.chapterSummaries
    .slice(-n)
    .map((s) => `- ${s.chapterId}: ${s.summary}`)
    .join('\n') || '（无）'
  const milestoneLines = snap.milestones
    .slice(-12)
    .map((m) => `- [${m.chapterId ?? '?'}] ${m.title}: ${m.summary ?? ''}`)
    .join('\n') || '（无）'
  const snapshotBrief = formatSnapshotBrief(snap, 6000)

  let memeText = '## 本期可用梗\n（无）'
  try {
    const r = enrichment?.packMeme?.({ chapterId, queryHints: options?.queryHints, n: 2 })
    memeText = r instanceof Promise ? await r : (r as string)
  } catch {
    /* fallback */
  }

  let worldTickText = '## 离屏世界\n（无）'
  try {
    const r = enrichment?.packWorldTick?.(chapterId)
    worldTickText = r instanceof Promise ? await r : (r as string)
  } catch {
    /* fallback */
  }

  let craftText = '## 本期工艺提示\n（无）'
  try {
    const r = enrichment?.packCraft?.(chapterId)
    craftText = r instanceof Promise ? await r : (r as string)
  } catch {
    /* fallback */
  }

  let techniqueText = '## 技法提示 R3\n（无）'
  try {
    const r = enrichment?.packTechnique?.(chapterId)
    techniqueText = r instanceof Promise ? await r : (r as string)
  } catch {
    /* fallback */
  }

  const styleProfile = await tryRead('references/style_profile.md', 2200)
  const craftNotes = await tryRead('references/craft_notes.md', 1200)
  const styleSection = [styleProfile, craftNotes ? '---\n' + craftNotes : '']
    .filter(Boolean)
    .join('\n') || '（无 style_profile；可用 import_reference + analyze_reference 建立）'
  const systemPanel = (await tryRead('settings/system_panel.md', 1500)) ?? '（无）'

  let volumeOutline = '（无）'
  try {
    const io = getProjectIO()
    const vols = (await io.listDir('outlines/volumes')).filter((f) => f.endsWith('.md'))
    if (vols.length) {
      const latest = vols.sort().at(-1)!
      volumeOutline = (await tryRead(`outlines/volumes/${latest}`, 2500)) ?? '（无）'
    }
  } catch {
    /* fallback */
  }

  const premise = (await tryRead('premise.md', 1500)) ?? '（无）'
  const hardRules = (await tryRead('settings/hard_rules.md', 2000)) ?? '（无，可用快照 hardRules）'

  const sections: string[] = [
    `# 章节任务包：${chapterId}`,
    `生成时间: ${new Date().toISOString()}`,
    '',
    '## 使用说明',
    '1. 严格服从硬约束与角色状态，不得无 CHANGES 私改设定。',
    '2. 正文完成后必须交付 12 类 CHANGES（可用空数组，但结构要完整意识）。',
    '3. 使用 commit_chapter 落地：会跑 6 门门禁，失败不写盘。',
    '4. 长篇防跑偏：优先服从「分层记忆包」中的铁律/全局摘要/开放线，勿凭模型记忆编造早期剧情。',
    contractLine,
    '',
    gateInjectText,
    longform,
    '',
    relationSlice,
    '',
    '## 事实快照（15 维，近期真相）',
    snapshotBrief,
    '',
    '## 前章摘要链（快照近章）',
    summaryLines,
    '',
    '## 历史里程碑',
    milestoneLines,
    '',
    '## 前章尾段（衔接）',
    recentEnding,
    '',
    memeText,
    '',
    worldTickText,
    '',
    craftText,
    '',
    techniqueText,
    '',
    '## 文风 / 技法（参考书拆解，有则服从）',
    styleSection,
    '',
    '## 系统面板（若有抽卡生成）',
    systemPanel,
    '',
    '## 章纲 / 蓝图',
    bp.raw ?? '（无 outlines/blueprints 或 outlines/chapters 对应文件）',
    '',
    '## 卷纲（若有）',
    volumeOutline,
    '',
    '## premise',
    premise,
    '',
    '## 硬规则文件 settings/hard_rules.md',
    hardRules,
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