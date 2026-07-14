/**
 * 网文工艺蒸馏包（Round-2）
 *
 * 来源：oh-story hooks-chapter / opening-design / plot-core-methods
 *  + 第一轮 rankPack 商业骨架
 *
 * 原则：
 * - 只提供结构化可执行知识 + 落盘，不绕过 commit/门禁
 * - 钩子/爽点/高潮为写作辅助，不替代 CHANGES / gates
 * - 禁止照搬对标正文
 */

import {
  writeProjectFile,
  writeYaml,
  readYaml,
  getCurrentProject,
  readProjectFile
} from '../projectService'

export const CRAFT_HINTS_PATH = 'references/craft/hooks.md'
export const OPENING_DESIGN_PATH = 'outlines/opening_design.md'
export const PAYOFF_ROTATION_PATH = 'state/payoff_rotation.yaml'
export const CRAFT_LAST_PATH = 'settings/research/craft-last.yaml'

// ── 章末钩子 13 式 ──────────────────────────────────────────

export type HookCard = {
  id: string
  name: string
  formula: string
  when: string
  example: string
}

export const CHAPTER_END_HOOKS: HookCard[] = [
  {
    id: 'reveal',
    name: '突然揭示',
    formula: '抛出改变全局的信息',
    when: '悬念/未知',
    example: '信上的日期，是他死后第七天。'
  },
  {
    id: 'crisis',
    name: '紧急危机',
    formula: '下章必须回应的紧迫威胁',
    when: '紧迫/危机',
    example: '裂缝在扩大，灵石还差三块。'
  },
  {
    id: 'cut-action',
    name: '未完成动作',
    formula: '动作被新变量打断',
    when: '行动中段',
    example: "他刚伸手，手腕忽然被人扣住。'别动。'"
  },
  {
    id: 'identity-flip',
    name: '身份反转',
    formula: '身份真相偏离读者预期',
    when: '反转/真相',
    example: '她叫林小月。但档案上写的是：林小月，已故。'
  },
  {
    id: 'dilemma',
    name: '两难抉择',
    formula: '被迫在两个坏选项中选一个',
    when: '情感/关系',
    example: '签了这份文件，公司保住了，但他得进去。'
  },
  {
    id: 'mystery-item',
    name: '神秘物品',
    formula: '重要但含义未知的物件',
    when: '悬念/解密',
    example: "包裹里是一把钥匙，附了张纸条：'你欠我的。'"
  },
  {
    id: 'countdown',
    name: '倒计时',
    formula: '时间不够用',
    when: '紧迫',
    example: '医生说还有三个月。那是两个月前的事了。'
  },
  {
    id: 'threat-promise',
    name: '承诺/威胁',
    formula: '有人宣布了行动意图',
    when: '对抗',
    example: '今晚十二点之前，我会告诉所有人你做了什么。'
  },
  {
    id: 'vanish',
    name: '离奇消失',
    formula: '不可能的消失',
    when: '悬疑/氛围',
    example: '手铐还在，人没了。整个房间只有一个门。'
  },
  {
    id: 'hidden-meaning',
    name: '隐藏含义',
    formula: '表面正常，实际暗藏信息',
    when: '信息差',
    example: "他说：'你和妹妹真像。'可她是独生女。"
  },
  {
    id: 'image-shift',
    name: '意象变化',
    formula: '反复出现的意象发生变化',
    when: '氛围/日常',
    example: '窗台上枯了一个月的茉莉，突然冒出了花苞。'
  },
  {
    id: 'echo',
    name: '回声呼应',
    formula: '章尾句呼应开头，关键细节变了',
    when: '情感收束',
    example: '开头「永不原谅」→ 结尾同句但手攥得更紧。'
  },
  {
    id: 'blank',
    name: '留白反应',
    formula: '只展示反应，不揭示发生了什么',
    when: '强悬念',
    example: '他看了信。脸色变了。什么也没说，把信叠好。'
  }
]

// ── 章首钩子 7 式 ──────────────────────────────────────────

export const CHAPTER_OPEN_HOOKS: HookCard[] = [
  {
    id: 'dialog-hook',
    name: '悬念对话开局',
    formula: '直接从意味深长的对话开始',
    when: '制造好奇',
    example: "'你确定要这么做？' / '确定。' / '那你就别后悔。'"
  },
  {
    id: 'flash-forward',
    name: '闪前碎片',
    formula: '先给结果碎片，再回正常叙事',
    when: '制造好奇',
    example: '后来他才知道，那个电话改变了所有事。此刻他还一无所知。'
  },
  {
    id: 'countdown-open',
    name: '倒计时开局',
    formula: '开头就建立紧迫感',
    when: '直接冲击',
    example: '距离合同到期还有 72 小时。'
  },
  {
    id: 'mystery-voice',
    name: '神秘独白',
    formula: '第一人称诡异内心独白',
    when: '悬疑/氛围',
    example: '我一直在想，那天如果我没有回头，一切会不会不一样。'
  },
  {
    id: 'contrast',
    name: '反差场景',
    formula: '两个截然不同的场景并列',
    when: '对比冲击',
    example: '一边是婚礼香槟塔，另一边医院走廊的灯在闪。'
  },
  {
    id: 'mid-action',
    name: '未完成动作开局',
    formula: '动作进行中被截断',
    when: '直接冲击',
    example: '他刚把钥匙插进锁孔，门里传来一声轻响。'
  },
  {
    id: 'omen-image',
    name: '意象预示',
    formula: '用环境意象暗示即将发生的事',
    when: '氛围',
    example: '天边烧得通红，像是什么东西在着。她抬头看了一眼，继续走。'
  }
]

// ── 爽点类型轮换 ────────────────────────────────────────────

export type PayoffType = {
  id: string
  name: string
  formula: string
  needPrep: string
}

export const PAYOFF_TYPES: PayoffType[] = [
  {
    id: 'face-slap',
    name: '打脸',
    formula: '对手嚣张 → 主角低调 → 碾压 → 有分量者震惊',
    needPrep: '前置小无敌（道具/实力/证据）必须到位'
  },
  {
    id: 'reveal',
    name: '揭秘',
    formula: '信息差闭合：读者/角色之一先知道 → 当众兑现',
    needPrep: '至少提前 1 章埋线索，忌凭空'
  },
  {
    id: 'reversal',
    name: '逆转',
    formula: '假胜/假败 → 崩解 → 新变量翻盘',
    needPrep: '必须有假胜或假败，否则缺情绪落差'
  },
  {
    id: 'emotion',
    name: '情感兑现',
    formula: '关系线承诺/背叛/相认的实质推进',
    needPrep: '前章有拉扯；禁止无事件一夜顿悟'
  },
  {
    id: 'power-show',
    name: '能力展示',
    formula: '新能力/规则在冲突中首次可见收益',
    needPrep: '展示后立刻引入更大危机或代价'
  },
  {
    id: 'resource',
    name: '资源跃迁',
    formula: '钱/地位/人脉/地盘质变，改变行动空间',
    needPrep: '跃迁须可追溯因果，忌天降'
  },
  {
    id: 'identity-gap',
    name: '身份反差',
    formula: '隐藏身份/实力被部分目击 → 认知刷新',
    needPrep: '装逼对象层级决定爽感层级'
  }
]

// ── 高潮五步 ────────────────────────────────────────────────

export const CLIMAX_FIVE_STEPS = [
  {
    step: 1,
    name: '蓄能',
    do: '牺牲+焦灼打底，让读者从看客变参与者'
  },
  {
    step: 2,
    name: '假胜',
    do: '先给希望再击碎（情绪落差=反转冲击力）；无假胜则高潮疲软'
  },
  {
    step: 3,
    name: '崩解',
    do: '伏笔一次引爆 + 推入单人绝境（帮手全失）'
  },
  {
    step: 4,
    name: '交叉死磕',
    do: '对抗线+绝境线来回切换，每切一次紧张感+1'
  },
  {
    step: 5,
    name: '悬置收尾',
    do: '余劲不散，胜负不立刻揭晓；衔接下单元期待'
  }
] as const

// ── 黄金三章 ────────────────────────────────────────────────

export type GoldenThreeCheck = {
  id: string
  label: string
  must: boolean
}

export const GOLDEN_THREE_CHECKS: GoldenThreeCheck[] = [
  { id: 'start_hot', label: '从最有冲突/最精彩处起笔', must: true },
  { id: 'hero_state', label: '主角三态选一：危机 / 令人羡慕 / 陌生环境', must: true },
  { id: 'hero_300', label: '约 300 字内主角登场', must: true },
  { id: 'payoff_1000', label: '约 1000 字内出现爽点或强期待点', must: true },
  { id: 'base_char', label: '人设基点：前 3 章立住核心性格与处境', must: true },
  { id: 'base_inciting', label: '切入点基点：第 1 章优先完成主线相关冲突/机遇', must: true },
  { id: 'base_power', label: '金手指基点：前 3 章展示独特优势（可暗示）', must: true },
  { id: 'stakes', label: '第一冲突点明解决的好处与不解决的坏处', must: true },
  { id: 'sell', label: '第 1 章说清主角目标 + 本文卖点', must: true },
  { id: 'no_weather', label: '禁止大段天气/风景/百科开头（无强反差时）', must: true },
  { id: 'no_cast_dump', label: '禁止开篇同时抛 3 个以上主要角色', must: true },
  { id: 'no_world_dump', label: '禁止开篇世界观详细解说', must: true }
]

export const GOLDEN_THREE_BANS = [
  '大段背景介绍当开篇',
  '天气/风景开头（除非反差极大）',
  '出场 3 个以上主要角色',
  '冗长序章/楔子与第一章脱节',
  '插叙/切视角/回忆梦境堆砌（正叙优先）',
  '世界观详细解说抢在第一个冲突前'
]

/** 开篇模板族 */
export type OpeningTemplate = {
  id: string
  name: string
  channel: 'male' | 'female' | 'both'
  steps: string[]
  platformTip: string
}

export const OPENING_TEMPLATES: OpeningTemplate[] = [
  {
    id: 'crisis-system',
    name: '危机+系统',
    channel: 'male',
    steps: [
      '绝境/奇耻大辱（具体场景，非抽象惨）',
      '系统/机制激活（可吐槽面板 + 新手收益立刻可见）',
      '第一场小兑现 + 更大盘口伏笔',
      '章末强钩（危机升级或选择未决）'
    ],
    platformTip: '番茄：强情绪+强噱头；起点：可稍铺人设但冲突不晚'
  },
  {
    id: 'forced-extreme',
    name: '被迫+极端处境',
    channel: 'female',
    steps: [
      '极端/异境地点 + 2～3 个感官细节',
      '被迫契约/身份锁死',
      '对位男主/势力登场制造信息差',
      '第一情感拉扯 + 章末两难'
    ],
    platformTip: '晋江：人设先立；番茄女频：节奏仍要快'
  },
  {
    id: 'harm-return',
    name: '被害+回归反差',
    channel: 'female',
    steps: [
      'N 年前被害/被弃（伤人台词）',
      'N 年后隐藏实力/身份回归',
      '当众身份或能力反差',
      '旧仇新债钩子'
    ],
    platformTip: '宅斗/重生：前三章完成「认人→小反杀」'
  },
  {
    id: 'event-hook',
    name: '事件噱头直切',
    channel: 'both',
    steps: [
      '书名级事件立刻发生（不先解释穿越/金手指）',
      '嫁接主线目标',
      '拆分门槛/阶段小目标',
      '阶段性爽点循环启动'
    ],
    platformTip: '事件写法和金手指写法勿混用开篇'
  },
  {
    id: 'advantage-expose',
    name: '优势低估→暴露',
    channel: 'both',
    steps: [
      '主角已有优势但被低估/隐藏',
      '场景中意外暴露',
      '有分量者震惊（非路人甲）',
      '暴露引来更大麻烦/关注'
    ],
    platformTip: '装逼打脸：铺垫比打脸更重要'
  }
]

/** 剧情循环模式 */
export const LOOP_MODES = [
  {
    id: 'pig-tiger',
    name: '扮猪吃虎',
    fuel: '读者-角色信息差',
    cycle: '默默发育→挑衅→碾压→震惊→继续发育'
  },
  {
    id: 'resource-spiral',
    name: '资源螺旋',
    fuel: '螺旋上升',
    cycle: '资源→技能→实力→新地图→新资源'
  },
  {
    id: 'case-chain',
    name: '案件串',
    fuel: '信息差+推理',
    cycle: '案件→解谜→部分真相→更大谜团→新案件'
  },
  {
    id: 'drama-flip',
    name: '戏剧反转',
    fuel: '不依赖数值膨胀',
    cycle: '吃亏→反转赚更多→更大赌注→再反转'
  },
  {
    id: 'hub-org',
    name: '组织枢纽',
    fuel: '信息交换+多线',
    cycle: '各自冒险→信息汇聚→衍生新剧情'
  },
  {
    id: 'road',
    name: '公路片',
    fuel: '人物塑造力',
    cycle: '走一段→遇一人→又走→又遇'
  }
] as const

/** 装逼打脸节奏（章） */
export const FACE_SLAP_RHYTHM = {
  free: { setup: 1, pad: 2, slap: 1, after: 1, note: '公众期约 5 章一循环' },
  vip: { setup: 1, pad: 5, slap: 2, after: 1, note: 'VIP 期铺垫更长' }
} as const

export type PayoffRotationState = {
  version: 1
  updatedAt: string
  recent: Array<{ chapterId?: string; typeId: string; at: string }>
  /** 建议下一章类型 id */
  nextSuggest?: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function chapterNum(id?: string): number {
  if (!id) return 0
  const m = String(id).match(/(\d+)/)
  return m ? parseInt(m[1], 10) : 0
}

function hashPick<T>(items: T[], seed: string): T {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return items[h % items.length]
}

// ── 选钩子 ──────────────────────────────────────────────────

export function pickChapterHook(input?: {
  kind?: 'open' | 'end' | 'both'
  emotion?: string
  phase?: string
  chapterId?: string
  avoidIds?: string[]
  count?: number
}): {
  ok: boolean
  message: string
  picks: Array<HookCard & { kind: 'open' | 'end' }>
} {
  const kind = input?.kind ?? 'end'
  const count = Math.min(5, Math.max(1, input?.count ?? 2))
  const avoid = new Set((input?.avoidIds ?? []).map(String))
  const emo = (input?.emotion ?? '').toLowerCase()
  const phase = (input?.phase ?? '').toLowerCase()
  const seed = `${input?.chapterId ?? ''}|${emo}|${phase}|${Date.now().toString(36)}`

  const scoreEnd = (h: HookCard): number => {
    let s = 1
    if (emo) {
      if (/悬|谜|未知/.test(emo) && /揭示|留白|神秘|隐藏/.test(h.name + h.when)) s += 4
      if (/危|紧|杀|死/.test(emo) && /危机|倒计时|未完成/.test(h.name + h.when)) s += 4
      if (/反|真|身份/.test(emo) && /身份|隐藏|回声/.test(h.name)) s += 4
      if (/情|爱|关系/.test(emo) && /两难|承诺|回声|留白/.test(h.name)) s += 4
    }
    if (phase) {
      if (/开|1|黄金|前三/.test(phase) && /危机|倒计时|揭示|选择/.test(h.name)) s += 3
      if (/高|决|终/.test(phase) && /危机|身份|两难/.test(h.name)) s += 3
      if (/日|平|过渡/.test(phase) && /意象|隐藏|对话|留白/.test(h.name + h.when)) s += 2
    }
    if (avoid.has(h.id)) s -= 10
    return s
  }

  const scoreOpen = (h: HookCard): number => {
    let s = 1
    if (emo && /危|紧/.test(emo) && /倒计时|未完成/.test(h.name)) s += 4
    if (emo && /悬|谜/.test(emo) && /对话|闪前|独白/.test(h.name)) s += 4
    if (phase && /开|1/.test(phase) && /倒计时|未完成|对话/.test(h.name)) s += 3
    if (avoid.has(h.id)) s -= 10
    return s
  }

  const picks: Array<HookCard & { kind: 'open' | 'end' }> = []

  if (kind === 'end' || kind === 'both') {
    const ranked = [...CHAPTER_END_HOOKS]
      .map((h) => ({ h, s: scoreEnd(h) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
    for (const x of ranked.slice(0, count)) {
      picks.push({ ...x.h, kind: 'end' })
    }
    if (!picks.filter((p) => p.kind === 'end').length) {
      picks.push({ ...hashPick(CHAPTER_END_HOOKS, seed + 'e'), kind: 'end' })
    }
  }

  if (kind === 'open' || kind === 'both') {
    const ranked = [...CHAPTER_OPEN_HOOKS]
      .map((h) => ({ h, s: scoreOpen(h) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
    const n = kind === 'both' ? Math.min(2, count) : count
    for (const x of ranked.slice(0, n)) {
      picks.push({ ...x.h, kind: 'open' })
    }
  }

  // 去重同 id
  const seen = new Set<string>()
  const unique = picks.filter((p) => {
    const k = `${p.kind}:${p.id}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })

  const msg = [
    `推荐钩子 ${unique.length} 个（kind=${kind}）`,
    input?.chapterId ? `章: ${input.chapterId}` : '',
    '写入：update_chapter_hooks；连续两章勿同型',
    '门禁/commit 不变'
  ]
    .filter(Boolean)
    .join(' · ')

  return { ok: true, message: msg, picks: unique }
}

export function formatHookPicks(
  picks: Array<HookCard & { kind: 'open' | 'end' }>
): string {
  return picks
    .map(
      (p, i) =>
        `### ${i + 1}. [${p.kind === 'open' ? '章首' : '章末'}] ${p.name} (\`${p.id}\`)\n` +
        `- 公式: ${p.formula}\n` +
        `- 适用: ${p.when}\n` +
        `- 例: ${p.example}`
    )
    .join('\n\n')
}

// ── 爽点轮换 ────────────────────────────────────────────────

export function loadPayoffRotation(): PayoffRotationState {
  try {
    const raw = readYaml<Partial<PayoffRotationState>>(PAYOFF_ROTATION_PATH)
    if (raw?.version === 1 && Array.isArray(raw.recent)) {
      return {
        version: 1,
        updatedAt: raw.updatedAt || nowIso(),
        recent: raw.recent as PayoffRotationState['recent'],
        nextSuggest: raw.nextSuggest
      }
    }
  } catch {
    /* empty */
  }
  return { version: 1, updatedAt: nowIso(), recent: [] }
}

export function savePayoffRotation(state: PayoffRotationState): string {
  writeYaml(PAYOFF_ROTATION_PATH, state)
  return PAYOFF_ROTATION_PATH
}

export function rotatePayoff(input?: {
  chapterId?: string
  prefer?: string
  record?: boolean
  /** 近 N 次避免重复 */
  window?: number
}): {
  ok: boolean
  message: string
  pick: PayoffType
  avoided: string[]
  filesChanged: string[]
} {
  const window = Math.min(8, Math.max(2, input?.window ?? 3))
  const state = loadPayoffRotation()
  const recentIds = state.recent.slice(-window).map((r) => r.typeId)
  const avoided = [...new Set(recentIds)]

  let pool = PAYOFF_TYPES.filter((t) => !avoided.includes(t.id))
  if (!pool.length) pool = [...PAYOFF_TYPES]

  let pick =
    (input?.prefer
      ? PAYOFF_TYPES.find(
          (t) =>
            t.id === input.prefer ||
            t.name.includes(String(input.prefer)) ||
            String(input.prefer).includes(t.name)
        )
      : undefined) ?? hashPick(pool, `${input?.chapterId ?? ''}|${state.recent.length}`)

  // prefer 若在 avoided 内仍可用，但提示
  const files: string[] = []
  if (input?.record !== false && getCurrentProject()) {
    const next: PayoffRotationState = {
      version: 1,
      updatedAt: nowIso(),
      recent: [
        ...state.recent,
        { chapterId: input?.chapterId, typeId: pick.id, at: nowIso() }
      ].slice(-40),
      nextSuggest: undefined
    }
    // 预计算下一建议
    const nextAvoid = next.recent.slice(-window).map((r) => r.typeId)
    const nextPool = PAYOFF_TYPES.filter((t) => !nextAvoid.includes(t.id))
    next.nextSuggest = (nextPool[0] ?? PAYOFF_TYPES[0]).id
    files.push(savePayoffRotation(next))
  }

  return {
    ok: true,
    message: [
      `本期爽点: ${pick.name} (${pick.id})`,
      `公式: ${pick.formula}`,
      `铺垫: ${pick.needPrep}`,
      avoided.length ? `近章已用勿复: ${avoided.join(', ')}` : '近章无轮换记录',
      '爽点须写入情节动作，不得无 CHANGES 私改设定；门禁最高'
    ].join('\n'),
    pick,
    avoided,
    filesChanged: files
  }
}

// ── 黄金三章 / 开篇设计 ─────────────────────────────────────

export function designOpening(input?: {
  genreHint?: string
  platform?: string
  strategy?: string
  direction?: string
  writeFile?: boolean
}): {
  ok: boolean
  message: string
  template: OpeningTemplate
  checks: GoldenThreeCheck[]
  filesChanged: string[]
} {
  if (!getCurrentProject() && input?.writeFile) {
    return {
      ok: false,
      message: '无打开项目，无法落盘',
      template: OPENING_TEMPLATES[0],
      checks: GOLDEN_THREE_CHECKS,
      filesChanged: []
    }
  }

  const hint = `${input?.genreHint ?? ''} ${input?.strategy ?? ''} ${input?.direction ?? ''}`.toLowerCase()
  let template = OPENING_TEMPLATES[0]
  if (/宅|宫|回归|重生女|被害/.test(hint)) {
    template = OPENING_TEMPLATES.find((t) => t.id === 'harm-return') ?? template
  } else if (/总裁|豪门|契约|女频言情/.test(hint)) {
    template = OPENING_TEMPLATES.find((t) => t.id === 'forced-extreme') ?? template
  } else if (/系统|都市|绝境|社畜|打脸男/.test(hint)) {
    template = OPENING_TEMPLATES.find((t) => t.id === 'crisis-system') ?? template
  } else if (/事件|噱头|直切/.test(hint)) {
    template = OPENING_TEMPLATES.find((t) => t.id === 'event-hook') ?? template
  } else if (/装逼|隐藏|身份|低估/.test(hint)) {
    template = OPENING_TEMPLATES.find((t) => t.id === 'advantage-expose') ?? template
  } else if (/女/.test(hint)) {
    template = OPENING_TEMPLATES.find((t) => t.channel !== 'male') ?? template
  }

  const platform = input?.platform?.trim() || '综合'
  const dir = (input?.direction ?? '').trim()

  const md = [
    `# 开篇 / 黄金三章设计`,
    '',
    `> 平台: ${platform} | 模板: ${template.name} (\`${template.id}\`)`,
    dir ? `> 方向: ${dir.slice(0, 120)}` : '',
    `> ${template.platformTip}`,
    '',
    '## 三大基点（前 3 章必须完成）',
    '1. **人设基点** — 核心性格与处境（共情入口）',
    '2. **切入点基点** — 第一个与主线相关的冲突/机遇（最好第 1 章）',
    '3. **金手指基点** — 独特优势可见（危机触发，忌日记式冒出）',
    '',
    '## 推荐开篇步骤',
    ...template.steps.map((s, i) => `${i + 1}. ${s}`),
    '',
    '## 黄金三章检查清单',
    ...GOLDEN_THREE_CHECKS.map((c) => `- [${c.must ? '必达' : '建议'}] ${c.label}`),
    '',
    '## 绝对禁止',
    ...GOLDEN_THREE_BANS.map((b) => `- ${b}`),
    '',
    '## 高潮五步（卷末/单元高潮时用）',
    ...CLIMAX_FIVE_STEPS.map((s) => `${s.step}. **${s.name}** — ${s.do}`),
    '',
    '## 爽点公式',
    '爽点 = 大众逻辑（对手不可战胜）与主角逻辑（手到擒来）的落差。',
    '看点 = 吊期待；爽点 = 满足期待。铺垫与兑现一一对应。',
    '',
    '## xxs 落地',
    '1. design_core_play / apply_core_play 定卖点与舞台',
    '2. 前三章写完仍走 pack → commit 门禁',
    '3. pick_chapter_hook / rotate_payoff 辅助钩子与爽点轮换',
    '4. **禁止** force；**禁止** skill 绕门禁',
    '',
    `生成于: ${nowIso()}`
  ]
    .filter(Boolean)
    .join('\n')

  const files: string[] = []
  if (input?.writeFile !== false && getCurrentProject()) {
    writeProjectFile(OPENING_DESIGN_PATH, md)
    files.push(OPENING_DESIGN_PATH)
    writeYaml(CRAFT_LAST_PATH, {
      version: 1,
      at: nowIso(),
      kind: 'opening',
      templateId: template.id,
      platform,
      path: OPENING_DESIGN_PATH
    })
    files.push(CRAFT_LAST_PATH)
  }

  return {
    ok: true,
    message: [
      `开篇设计: ${template.name}`,
      files[0] ? `落盘: ${files[0]}` : '未落盘',
      '对照 GOLDEN_THREE 写前三章；门禁最高'
    ].join('\n'),
    template,
    checks: GOLDEN_THREE_CHECKS,
    filesChanged: files
  }
}

// ── 高潮五步计划 ────────────────────────────────────────────

export function planClimaxBeats(input?: {
  title?: string
  summary?: string
  writeFile?: boolean
}): {
  ok: boolean
  message: string
  beats: typeof CLIMAX_FIVE_STEPS
  filesChanged: string[]
} {
  const title = (input?.title ?? '单元高潮').trim()
  const summary = (input?.summary ?? '').trim()
  const lines = [
    `# 高潮五步：${title}`,
    summary ? `\n> 场景摘要: ${summary.slice(0, 300)}` : '',
    '',
    '按顺序执行；**必须设计假胜**。',
    '',
    ...CLIMAX_FIVE_STEPS.map(
      (s) =>
        `## ${s.step}. ${s.name}\n- 操作: ${s.do}\n- 本章交付: （填写）\n- 状态变化: （局势/关系/认知）`
    ),
    '',
    '## 收束检查',
    '- [ ] 有假胜',
    '- [ ] 胜利伴随新代价或风险',
    '- [ ] 章末 200 字内有悬念',
    '- [ ] 未解决全书核心冲突（非大结局）',
    '',
    '写章: pack_chapter_context → 正文 → CHANGES → commit_chapter',
    `生成: ${nowIso()}`
  ]
    .filter(Boolean)
    .join('\n')

  const files: string[] = []
  if (input?.writeFile && getCurrentProject()) {
    const safe = title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 40)
    const path = `outlines/climax_${safe || 'unit'}.md`
    writeProjectFile(path, lines)
    files.push(path)
  }

  return {
    ok: true,
    message: `高潮五步已生成${files[0] ? ` → ${files[0]}` : '（未落盘，传 write_file=true 写入 outlines/）'}`,
    beats: CLIMAX_FIVE_STEPS,
    filesChanged: files
  }
}

// ── 工艺总览 / 写盘 craft 笔记 ──────────────────────────────

export function getCraftBrief(topic?: string): string {
  const t = (topic ?? 'all').toLowerCase()
  const parts: string[] = ['# 网文工艺简报（蒸馏）', '']

  if (t === 'all' || t === 'hooks' || t === 'hook') {
    parts.push(
      '## 章末钩子 13 式',
      ...CHAPTER_END_HOOKS.map((h) => `- **${h.name}** (\`${h.id}\`): ${h.formula}`),
      '',
      '## 章首钩子 7 式',
      ...CHAPTER_OPEN_HOOKS.map((h) => `- **${h.name}** (\`${h.id}\`): ${h.formula}`),
      '',
      '规则: 连续两章不同型；章末约 100 字点到即止。',
      ''
    )
  }

  if (t === 'all' || t === 'payoff' || t === '爽点') {
    parts.push(
      '## 爽点类型',
      ...PAYOFF_TYPES.map((p) => `- **${p.name}** (\`${p.id}\`): ${p.formula}`),
      '',
      '轮换: rotate_payoff；近 3 章勿同型。',
      `装逼节奏(公众期): 人设${FACE_SLAP_RHYTHM.free.setup}+铺垫${FACE_SLAP_RHYTHM.free.pad}+打脸${FACE_SLAP_RHYTHM.free.slap}+善后${FACE_SLAP_RHYTHM.free.after} 章`,
      ''
    )
  }

  if (t === 'all' || t === 'opening' || t === '黄金' || t === 'golden') {
    parts.push(
      '## 黄金三章必达',
      ...GOLDEN_THREE_CHECKS.filter((c) => c.must).map((c) => `- ${c.label}`),
      '',
      '## 开篇模板',
      ...OPENING_TEMPLATES.map((o) => `- **${o.name}** (\`${o.id}\`): ${o.steps[0]}…`),
      ''
    )
  }

  if (t === 'all' || t === 'climax' || t === '高潮') {
    parts.push(
      '## 高潮五步',
      ...CLIMAX_FIVE_STEPS.map((s) => `${s.step}. ${s.name}: ${s.do}`),
      ''
    )
  }

  if (t === 'all' || t === 'loop' || t === '循环') {
    parts.push(
      '## 循环模式',
      ...LOOP_MODES.map((l) => `- **${l.name}**: ${l.cycle}（燃料: ${l.fuel}）`),
      ''
    )
  }

  parts.push(
    '## xxs',
    '- 工具: pick_chapter_hook / rotate_payoff / design_opening / plan_climax_beats / get_craft_brief',
    '- **不**替代门禁；commit_chapter 仍硬拦'
  )
  return parts.join('\n')
}

/** 确保 references/craft/hooks.md 存在（检索 channel=craft 可读） */
export function ensureCraftReferenceFiles(): string[] {
  if (!getCurrentProject()) return []
  const files: string[] = []
  try {
    const existing = (() => {
      try {
        return readProjectFile(CRAFT_HINTS_PATH)
      } catch {
        return ''
      }
    })()
    if (!existing || existing.length < 80) {
      writeProjectFile(
        CRAFT_HINTS_PATH,
        getCraftBrief('hooks') + '\n\n' + getCraftBrief('payoff').replace(/^# .+\n/, '')
      )
      files.push(CRAFT_HINTS_PATH)
    }
    for (const [rel, topic] of [
      ['references/craft/opening.md', 'opening'],
      ['references/craft/climax.md', 'climax'],
      ['references/craft/loops.md', 'loop']
    ] as const) {
      try {
        readProjectFile(rel)
      } catch {
        writeProjectFile(rel, getCraftBrief(topic))
        files.push(rel)
      }
    }
  } catch {
    /* optional */
  }
  return files
}

/**
 * 注入 pack_chapter_context 的轻量工艺提示（不替代门禁）
 */
export function packCraftChapterHint(chapterId: string): string {
  const n = chapterNum(chapterId)
  const lines: string[] = ['## 本期工艺提示（辅助，非门禁）']

  if (n > 0 && n <= 3) {
    lines.push(
      '### 黄金三章窗口',
      ...GOLDEN_THREE_CHECKS.slice(0, 6).map((c) => `- ${c.label}`),
      '- 工具: design_opening / get_craft_brief(topic=opening)'
    )
  }

  const rot = loadPayoffRotation()
  if (rot.recent.length) {
    const last = rot.recent.slice(-3).map((r) => r.typeId)
    lines.push(
      '### 爽点轮换',
      `- 近章类型: ${last.join(' → ') || '无'}`,
      rot.nextSuggest
        ? `- 建议下一型: ${rot.nextSuggest}（rotate_payoff 可锁定）`
        : '- 调用 rotate_payoff 取本期爽点'
    )
  } else {
    lines.push('### 爽点', '- 未建轮换表；写冲突章前可 rotate_payoff')
  }

  const endPick = pickChapterHook({
    kind: 'end',
    chapterId,
    phase: n <= 3 ? '开篇' : n % 50 > 40 ? '高潮' : '中期',
    count: 2,
    avoidIds: []
  })
  if (endPick.picks.length) {
    lines.push(
      '### 章末钩子候选',
      ...endPick.picks.map((p) => `- ${p.name}: ${p.formula}`),
      '- 连续两章勿同型；update_chapter_hooks 写清悬念'
    )
  }

  lines.push(
    '',
    '完整库: get_craft_brief / pick_chapter_hook / plan_climax_beats。**commit 门禁最高**。'
  )
  return lines.join('\n')
}

export function listHookCatalog(): string {
  return [
    '# 章末',
    ...CHAPTER_END_HOOKS.map((h) => `- ${h.id}\t${h.name}\t${h.when}`),
    '# 章首',
    ...CHAPTER_OPEN_HOOKS.map((h) => `- ${h.id}\t${h.name}\t${h.when}`)
  ].join('\n')
}

// 兼容 rankPack 旧导出名
export const CHAPTER_END_HOOK_NAMES = CHAPTER_END_HOOKS.map((h) => h.name)