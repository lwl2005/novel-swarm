/**
 * 技法包 Round-3（对白/情绪/反转/悬念/质检）
 *
 * 来源：oh-story dialogue-mastery / emotional-methods /
 *       reversal-toolkit / hooks-suspense / quality-checklist / outline-rhythm
 *
 * 原则：辅助写法；不替代 commit/门禁；不写 CHANGES 事实
 */

import {
  writeProjectFile,
  writeYaml,
  getCurrentProject,
  readProjectFile
} from '../projectService'

export const QUALITY_LAST_PATH = 'settings/research/quality-last.yaml'
export const REVERSAL_LEDGER_PATH = 'state/reversal_ledger.yaml'

// ── 反转类型 ────────────────────────────────────────────────

export type ReversalType = {
  id: string
  name: string
  when: string
  setup: string
  reveal: string
  ban: string
}

export const REVERSAL_TYPES: ReversalType[] = [
  {
    id: 'identity',
    name: '身份反转',
    when: '角色不是你以为的人',
    setup: '表面身份+隐藏身份；回看至少埋 3 处行为暗示（禁叙述者直说）',
    reveal: '场景同时揭示身份与动机；忌「其实我是XX」自报',
    ban: '揭示前零暗示；或揭示后仍无行为证据'
  },
  {
    id: 'pov',
    name: '视角反转',
    when: '真相从另一角度完全不同',
    setup: '叙述皆真但不全；叙述者真诚相信自己的片面',
    reveal: '另一角色证词/未见场景/证据破认知',
    ban: '叙述者明知真相却故意骗读者'
  },
  {
    id: 'motive',
    name: '动机反转',
    when: '做某事的原因不是读者以为的',
    setup: '合理表面动机 + 微小行为矛盾',
    reveal: '高压二选一：表面动机选 A，角色选 B',
    ban: '矛盾过大过早穿帮；或无压力自揭'
  },
  {
    id: 'timeline',
    name: '时间线反转',
    when: '实际时间顺序与读者理解不同',
    setup: '不撒谎只调叙述顺序；用时态/季节/物件新旧',
    reveal: '不可能的时间矛盾或「尚未发生」的提及',
    ban: '无时间图自查；与 fact_snapshot.timeline 硬冲突且无 CHANGES'
  },
  {
    id: 'info',
    name: '信息反转',
    when: '读者掌握了错误信息',
    setup: '可信旧「事实」+ 可追溯信息源',
    reveal: '新证据直接否定旧事实',
    ban: '凭空新证据；无来源的全知修正'
  },
  {
    id: 'cognition',
    name: '认知反转',
    when: '对角色/关系的理解被整体颠覆',
    setup: '全程感情色彩铺垫，结尾翻转色彩',
    reveal: '一次事件改写关系定义',
    ban: '无铺垫的态度突变'
  },
  {
    id: 'none',
    name: '无反转',
    when: '甜宠/喜剧/报应型本就无反转',
    setup: '报应兑现或甜度递进',
    reveal: '不硬塞反转',
    ban: '强行嵌套反转破坏调性'
  }
]

// ── 对白模式 ────────────────────────────────────────────────

export type DialogueMode = {
  id: string
  name: string
  structure: string
  rule: string
  example: string
}

export const DIALOGUE_MODES: DialogueMode[] = [
  {
    id: 'suppress',
    name: '压制模式',
    structure: '对方长篇大论(3-5行) → 主角一字/短句回应',
    rule: '掌控者 ≤10 字冷静；被动者 ≥20 字可加动作',
    example: '「这个家轮不到你说话！」→「滚。」'
  },
  {
    id: 'flip',
    name: '反转模式',
    structure: '对方嚣张 → 主角一行事实底牌 → 对方沉默',
    rule: '底牌必须是可验证事实，非骂战',
    example: '「你有什么资格？」→「你妈存折密码是我生日。」'
  },
  {
    id: 'heart-death',
    name: '心死模式',
    structure: '对话越回越短：辩解 → 嗯 → 随意',
    rule: '禁止用旁白解释「心死」；用句长与拒绝承接',
    example: '「你听我解释」→「嗯」→「随意」'
  },
  {
    id: 'daily',
    name: '日常立人设',
    structure: '他人参与冲突；禁主角独白灌设定',
    rule: '每句至少：推进/期待/人设 之一',
    example: '配角插嘴制造信息差，主角用动作回应'
  },
  {
    id: 'barrage',
    name: '弹幕/震惊',
    structure: '普通人震惊 → 专业人士分析 → 特殊身份者反应',
    rule: '震惊者须有分量；路人甲不够',
    example: '围观→老人识破→宗门长老变色'
  },
  {
    id: 'info-embed',
    name: '信息嵌入',
    structure: '用角色语气包裹设定，非说明书',
    rule: '信息跟着冲突走；一章新概念 ≤3',
    example: '吵架中顺口带出宗门禁令'
  },
  {
    id: 'emotion-pull',
    name: '情绪拉扯',
    structure: '上行下行交替；每句回应对方上一句情绪',
    rule: '承接/偏转/升级/退缩；禁轮流播报',
    example: '质问→回避→戳伤→示弱→更重一击'
  }
]

// ── 情绪三板斧 ──────────────────────────────────────────────

export const EMOTION_AXES = [
  {
    id: 'bond',
    name: '羁绊铺设',
    phase: '前 1/3',
    do: '用具体数字/物件/重复动作建立关系质感',
    ban: '「他们很相爱」式抽象'
  },
  {
    id: 'tear',
    name: '情感撕裂',
    phase: '中后段',
    do: '反差/错位/延迟真相；撕裂力度=铺垫厚度',
    ban: '无羁绊硬虐'
  },
  {
    id: 'afterglow',
    name: '余韵钝痛',
    phase: '结尾',
    do: '安静细节/物件/「不」字留白，忌大哭堆砌',
    ban: '口号式升华收尾'
  }
] as const

export const EMOTION_MODULES = [
  {
    id: 'hero-save',
    name: '英雄救美(关系质变)',
    formula: '关系平/恶 + 危机 + 化解 + 关系质变'
  },
  {
    id: 'face-show',
    name: '装逼兑现',
    formula: '低估 → 展示 → 有分量者震惊 → 新麻烦'
  },
  {
    id: 'regret',
    name: '追悔莫及',
    formula: '伤害/错过 → 真相 → 挽回窗口关闭'
  },
  {
    id: 'protect-wrong',
    name: '错位保护',
    formula: '以为在保护 → 实际在伤害 → 揭穿'
  },
  {
    id: 'pay-debt',
    name: '报恩/还债',
    formula: '旧债具象 → 偿还代价 → 关系重估'
  }
] as const

// ── 悬念强度 ────────────────────────────────────────────────

export const SUSPENSE_LEVELS = [
  { level: 1, name: '微悬念', effect: '好奇', minFor: '过渡章' },
  { level: 2, name: '小悬念', effect: '想看下一段', minFor: '正文章' },
  { level: 3, name: '中悬念', effect: '想看下一章', minFor: '关键章' },
  { level: 4, name: '大悬念', effect: '放不下书', minFor: '爆发章' },
  { level: 5, name: '极悬念', effect: '睡不着', minFor: '卷末高潮' }
] as const

export const SUSPENSE_TEMPLATES = [
  { id: 'plain', name: '直白', structure: '疑问 → 答案' },
  { id: 'explore', name: '探索', structure: '疑问 → 正常提示 → 答案' },
  { id: 'twist', name: '意外', structure: '疑问 → 虚假提示 → 答案' },
  { id: 'double-twist', name: '意外+反转', structure: '疑问 → 假提示1 → 假对立2 → 答案' }
] as const

// ── 质检清单（规则向，非门禁） ──────────────────────────────

export type QualityItem = {
  id: string
  group: string
  label: string
  /** 启发式：正文匹配则可能 fail */
  failIf?: RegExp
  /** 启发式：正文匹配则 pass 加分 */
  passIf?: RegExp
  weight: number
}

export const QUALITY_ITEMS: QualityItem[] = [
  {
    id: 'open_hook',
    group: '开篇',
    label: '开头有钩子（非纯天气/风景）',
    failIf: /^(#.*\n+)?[^\n]{0,40}(阳光|微风|夜色|月光|清晨|天气)/m,
    passIf: /[？！]|突然|却|系统|死|杀|滚|倒计时/,
    weight: 2
  },
  {
    id: 'mid_event',
    group: '推进',
    label: '中段有事件/局势变化',
    passIf: /却|但是|忽然|决定|发现|证据|任务|危机/,
    weight: 2
  },
  {
    id: 'end_hook',
    group: '章尾',
    label: '结尾有危机/决定/发现/反转之一',
    passIf: /[？！…]|却|未|将|忽然|门|杀|逃|倒计时/,
    weight: 2
  },
  {
    id: 'no_meta',
    group: '语言',
    label: '正文无写作元信息（本章/读者/细纲等）',
    failIf: /本章|上一章|下章|细纲|读者会|伏笔在此|写作提示/,
    weight: 3
  },
  {
    id: 'dialog_voice',
    group: '对白',
    label: '有对白标记',
    passIf: /[「“"]/,
    weight: 1
  },
  {
    id: 'anti_water',
    group: '注水',
    label: '少套话堆砌',
    failIf: /(不由得|深吸一口气|目光深邃|说不出的|难以言喻).{0,80}(不由得|深吸一口气|目光深邃)/,
    weight: 2
  },
  {
    id: 'state_change',
    group: '推进',
    label: '有状态变化词（局势/关系/认知）',
    passIf: /终于|从此|再也不|第一次|原来|竟然|原来是/,
    weight: 1
  }
]

// ── 升级感三步（细纲） ──────────────────────────────────────

export const UPGRADE_FEEL_STEPS = [
  { step: 1, name: '列起点', do: '身份/阶层/资源/地位现状' },
  { step: 2, name: '列终点', do: '本阶段收获与提升' },
  { step: 3, name: '反铺缺口', do: '获得什么就先写「求而不得/待遇差/他人态度」' }
] as const

function nowIso(): string {
  return new Date().toISOString()
}

function hashPick<T>(items: T[], seed: string): T {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return items[h % Math.max(1, items.length)]
}

// ── API ─────────────────────────────────────────────────────

export function pickReversal(input?: {
  intent?: string
  chapterId?: string
  avoidIds?: string[]
}): { ok: boolean; message: string; pick: ReversalType; alts: ReversalType[] } {
  const intent = (input?.intent ?? '').toLowerCase()
  const avoid = new Set((input?.avoidIds ?? []).map(String))
  let pool = REVERSAL_TYPES.filter((r) => r.id !== 'none' && !avoid.has(r.id))
  if (/甜|宠|喜剧|无反/.test(intent)) {
    const n = REVERSAL_TYPES.find((r) => r.id === 'none')!
    return {
      ok: true,
      message: '调性适合无反转；走报应/甜度递进，勿硬塞',
      pick: n,
      alts: pool.slice(0, 2)
    }
  }
  const scored = pool.map((r) => {
    let s = 1
    if (intent && (r.name.includes(intent) || r.when.includes(intent) || intent.includes(r.name.slice(0, 2))))
      s += 5
    if (/身份|卧底|伪装/.test(intent) && r.id === 'identity') s += 6
    if (/视角|误会|第三者/.test(intent) && r.id === 'pov') s += 6
    if (/动机|为什么|其实想/.test(intent) && r.id === 'motive') s += 6
    if (/时间|重生|循环|闪回/.test(intent) && r.id === 'timeline') s += 6
    if (/证据|假消息|情报/.test(intent) && r.id === 'info') s += 6
    if (/关系|认知|原来TA/.test(intent) && r.id === 'cognition') s += 6
    return { r, s }
  })
  scored.sort((a, b) => b.s - a.s)
  const pick =
    scored[0]?.r ??
    hashPick(pool, `${input?.chapterId ?? ''}|${intent}`)
  const alts = scored
    .filter((x) => x.r.id !== pick.id)
    .slice(0, 2)
    .map((x) => x.r)
  return {
    ok: true,
    message: [
      `反转: ${pick.name} (${pick.id})`,
      `设置: ${pick.setup}`,
      `揭示: ${pick.reveal}`,
      `禁忌: ${pick.ban}`,
      '时间线反转须与 get_timeline / time_advance 一致；门禁最高'
    ].join('\n'),
    pick,
    alts
  }
}

export function pickDialogueMode(input?: {
  scene?: string
  chapterId?: string
}): { ok: boolean; message: string; mode: DialogueMode } {
  const scene = (input?.scene ?? '').toLowerCase()
  let mode = DIALOGUE_MODES[0]
  if (/打脸|碾压|压制|怼/.test(scene)) mode = DIALOGUE_MODES.find((m) => m.id === 'suppress')!
  else if (/亮底|反转|揭穿|底牌/.test(scene)) mode = DIALOGUE_MODES.find((m) => m.id === 'flip')!
  else if (/心死|分手|决裂|冷/.test(scene)) mode = DIALOGUE_MODES.find((m) => m.id === 'heart-death')!
  else if (/震惊|围观|弹幕|装逼后/.test(scene)) mode = DIALOGUE_MODES.find((m) => m.id === 'barrage')!
  else if (/设定|世界观|解释/.test(scene)) mode = DIALOGUE_MODES.find((m) => m.id === 'info-embed')!
  else if (/虐|拉扯|情/.test(scene)) mode = DIALOGUE_MODES.find((m) => m.id === 'emotion-pull')!
  else if (/日常|闲聊|立人设/.test(scene)) mode = DIALOGUE_MODES.find((m) => m.id === 'daily')!
  else mode = hashPick(DIALOGUE_MODES, `${input?.chapterId ?? ''}|${scene}`)

  return {
    ok: true,
    message: [
      `对白模式: ${mode.name} (${mode.id})`,
      `结构: ${mode.structure}`,
      `规则: ${mode.rule}`,
      `例: ${mode.example}`,
      '每句须：推进剧情 / 期待 / 人设 至少一；禁全员同腔'
    ].join('\n'),
    mode
  }
}

export function designEmotionBeat(input?: {
  phase?: string
  genre?: string
  writeFile?: boolean
  title?: string
}): {
  ok: boolean
  message: string
  axes: typeof EMOTION_AXES
  module: (typeof EMOTION_MODULES)[number]
  filesChanged: string[]
} {
  const phase = (input?.phase ?? '').toLowerCase()
  const genre = (input?.genre ?? '').toLowerCase()
  let module: (typeof EMOTION_MODULES)[number] = EMOTION_MODULES[0]
  if (/虐|情|亲情|追悔/.test(genre + phase))
    module = EMOTION_MODULES.find((m) => m.id === 'regret') ?? module
  else if (/装逼|打脸|爽/.test(genre + phase))
    module = EMOTION_MODULES.find((m) => m.id === 'face-show') ?? module
  else if (/救|羁绊|关系/.test(genre + phase))
    module = EMOTION_MODULES.find((m) => m.id === 'hero-save') ?? module
  else if (/错位|保护/.test(genre + phase))
    module = EMOTION_MODULES.find((m) => m.id === 'protect-wrong') ?? module

  const focus =
    /尾|余韵|收束/.test(phase)
      ? EMOTION_AXES[2]
      : /撕|虐|中/.test(phase)
        ? EMOTION_AXES[1]
        : EMOTION_AXES[0]

  const md = [
    `# 情绪节拍：${input?.title ?? '本章'}`,
    `> 主斧: ${focus.name} | 模块: ${module.name}`,
    '',
    '## 三板斧',
    ...EMOTION_AXES.map(
      (a) =>
        `### ${a.name}（${a.phase}）${a.id === focus.id ? ' ← 本期重点' : ''}\n- ${a.do}\n- 禁: ${a.ban}`
    ),
    '',
    `## 情绪模块: ${module.name}`,
    module.formula,
    '',
    '## 拉扯原则',
    '- 每 3～5 小节一次情绪转向；转向须有触发事件',
    '- 爽文可快反弹；虐文需更长铺垫',
    '',
    '写章仍 pack→commit；情绪不得无 CHANGES 私改关系真相',
    `生成: ${nowIso()}`
  ].join('\n')

  const files: string[] = []
  if (input?.writeFile && getCurrentProject()) {
    const safe = (input.title ?? 'emotion').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 32)
    const path = `outlines/craft/emotion_${safe}.md`
    writeProjectFile(path, md)
    files.push(path)
  }

  return {
    ok: true,
    message: [
      `情绪重点: ${focus.name}`,
      `模块: ${module.name} — ${module.formula}`,
      files[0] ? `落盘: ${files[0]}` : '未落盘（write_file=true 可写 outlines/craft/）'
    ].join('\n'),
    axes: EMOTION_AXES,
    module,
    filesChanged: files
  }
}

export function assessSuspense(input?: {
  chapterKind?: string
  level?: number
}): {
  ok: boolean
  message: string
  target: (typeof SUSPENSE_LEVELS)[number]
  template: (typeof SUSPENSE_TEMPLATES)[number]
} {
  const kind = (input?.chapterKind ?? '正文').toLowerCase()
  let min = 2
  if (/过渡|日|平/.test(kind)) min = 1
  else if (/关键|转折/.test(kind)) min = 3
  else if (/爆发|高潮前/.test(kind)) min = 4
  else if (/卷末|大结局|终/.test(kind)) min = 5
  const level = Math.min(5, Math.max(1, Number(input?.level) || min))
  const target = SUSPENSE_LEVELS.find((s) => s.level === level) ?? SUSPENSE_LEVELS[1]
  const template =
    level >= 4
      ? SUSPENSE_TEMPLATES[3]
      : level >= 3
        ? SUSPENSE_TEMPLATES[2]
        : level >= 2
          ? SUSPENSE_TEMPLATES[1]
          : SUSPENSE_TEMPLATES[0]

  return {
    ok: true,
    message: [
      `目标悬念: L${target.level} ${target.name}（${target.effect}）`,
      `适用: ${target.minFor}`,
      `信息顺序模板: ${template.name} — ${template.structure}`,
      '悬念≠伏笔：悬念短期揭晓；伏笔长期+震惊',
      '分层钩子须有角色反应验证力度；无反应=落空',
      '章末钩子选型仍可用 pick_chapter_hook'
    ].join('\n'),
    target,
    template
  }
}

export function runQualityChecklist(input: {
  content: string
  chapterId?: string
  persist?: boolean
}): {
  ok: boolean
  message: string
  score: number
  items: Array<{ id: string; label: string; status: 'pass' | 'fail' | 'warn'; note: string }>
  filesChanged: string[]
} {
  const text = input.content ?? ''
  const head = text.slice(0, 400)
  const tail = text.slice(Math.max(0, text.length - 400))
  const items: Array<{ id: string; label: string; status: 'pass' | 'fail' | 'warn'; note: string }> =
    []
  let points = 0
  let max = 0

  for (const q of QUALITY_ITEMS) {
    max += q.weight
    const region =
      q.group === '开篇' ? head : q.group === '章尾' ? tail : text
    let status: 'pass' | 'fail' | 'warn' = 'warn'
    let note = '启发式未判定'

    if (q.failIf && q.failIf.test(region)) {
      status = 'fail'
      note = '命中风险模式'
    } else if (q.passIf && q.passIf.test(region)) {
      status = 'pass'
      note = '命中正向信号'
      points += q.weight
    } else if (q.failIf && !q.failIf.test(region)) {
      status = 'pass'
      note = '未命中风险'
      points += q.weight * 0.7
    } else {
      status = 'warn'
      note = '信号弱，请人工确认'
      points += q.weight * 0.4
    }
    items.push({ id: q.id, label: q.label, status, note })
  }

  // 字数启发
  const len = text.replace(/\s/g, '').length
  max += 1
  if (len < 200) {
    items.push({
      id: 'length',
      label: '篇幅可检',
      status: 'fail',
      note: `过短 ${len} 字`
    })
  } else {
    items.push({
      id: 'length',
      label: '篇幅可检',
      status: 'pass',
      note: `${len} 字`
    })
    points += 1
  }

  const score = Math.round((points / Math.max(1, max)) * 100)
  const fails = items.filter((i) => i.status === 'fail')
  const msg = [
    `# 写前/写后质检（规则启发，**非门禁**）`,
    `总分启发: ${score}/100`,
    `fail ${fails.length} · warn ${items.filter((i) => i.status === 'warn').length}`,
    '',
    ...items.map(
      (i) => `- [${i.status}] ${i.label} — ${i.note}`
    ),
    '',
    '协议门禁 / commit 仍最高；本清单不挡落盘。',
    '低分：改开篇钩子、补局势变化、去元信息与套话后 validate_chapter → commit。'
  ].join('\n')

  const files: string[] = []
  if (input.persist && getCurrentProject()) {
    const id = (input.chapterId ?? 'draft').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
    writeYaml(QUALITY_LAST_PATH, {
      version: 1,
      at: nowIso(),
      chapterId: id,
      score,
      fails: fails.map((f) => f.id)
    })
    files.push(QUALITY_LAST_PATH)
    try {
      writeProjectFile(
        `state/quality/${id}.md`,
        msg
      )
      files.push(`state/quality/${id}.md`)
    } catch {
      /* optional */
    }
  }

  return {
    ok: fails.length === 0,
    message: msg,
    score,
    items,
    filesChanged: files
  }
}

export function getTechniqueBrief(topic?: string): string {
  const t = (topic ?? 'all').toLowerCase()
  const parts = ['# 技法简报 Round-3', '']
  if (t === 'all' || t === 'reversal' || t === '反转') {
    parts.push(
      '## 反转',
      ...REVERSAL_TYPES.map((r) => `- **${r.name}** (\`${r.id}\`): ${r.when}`),
      ''
    )
  }
  if (t === 'all' || t === 'dialogue' || t === '对白') {
    parts.push(
      '## 对白模式',
      ...DIALOGUE_MODES.map((m) => `- **${m.name}**: ${m.structure}`),
      ''
    )
  }
  if (t === 'all' || t === 'emotion' || t === '情绪') {
    parts.push(
      '## 情绪三板斧',
      ...EMOTION_AXES.map((a) => `- **${a.name}**: ${a.do}`),
      '## 情绪模块',
      ...EMOTION_MODULES.map((m) => `- ${m.name}: ${m.formula}`),
      ''
    )
  }
  if (t === 'all' || t === 'suspense' || t === '悬念') {
    parts.push(
      '## 悬念等级',
      ...SUSPENSE_LEVELS.map((s) => `- L${s.level} ${s.name}: ${s.effect}`),
      ''
    )
  }
  if (t === 'all' || t === 'upgrade' || t === '升级') {
    parts.push(
      '## 升级感三步',
      ...UPGRADE_FEEL_STEPS.map((s) => `${s.step}. ${s.name}: ${s.do}`),
      ''
    )
  }
  parts.push(
    '工具: pick_reversal / pick_dialogue_mode / design_emotion_beat / assess_suspense / run_quality_checklist',
    '**不**替代门禁'
  )
  return parts.join('\n')
}

export function packTechniqueChapterHint(chapterId: string): string {
  const lines = [
    '## 技法提示 R3（辅助）',
    '- 对白场景: pick_dialogue_mode(scene=…)',
    '- 有反转意图: pick_reversal；时间线反转对 get_timeline',
    '- 情绪重章: design_emotion_beat',
    '- 写完可 run_quality_checklist（非门禁）',
    `- 章: ${chapterId}`
  ]
  return lines.join('\n')
}

/**
 * 写书流程冲突审计（静态知识 + 职责边界）
 * 不执行写盘；供 agent/用户核对融合后是否打架
 */
export function auditWritePipeline(): {
  ok: boolean
  message: string
  conflicts: Array<{ severity: 'info' | 'warn' | 'block'; id: string; detail: string; resolve: string }>
  canonicalFlow: string
} {
  const conflicts: Array<{
    severity: 'info' | 'warn' | 'block'
    id: string
    detail: string
    resolve: string
  }> = [
    {
      severity: 'block',
      id: 'gate-supreme',
      detail: '任何 skill/工艺/质检/文笔分 不得绕过 commit_chapter 门禁',
      resolve: 'error 必须修 CHANGES/正文；force 在 book_run/strict 永久禁'
    },
    {
      severity: 'block',
      id: 'write-vs-commit',
      detail: 'write_chapter 无门禁；strictChapterCommit 时禁用',
      resolve: '正式连写只用 commit_chapter；drafts/ 草稿可 write_file'
    },
    {
      severity: 'warn',
      id: 'dual-runner',
      detail: 'batch_write 与 book_run 双状态机并存，可能不同步',
      resolve: '整书无人值守优先 auto_write_book；batch 仅短批。勿同时 running'
    },
    {
      severity: 'warn',
      id: 'score-vs-quality',
      detail: 'score_chapter 与 run_quality_checklist 都是网文感启发，维度重叠',
      resolve: 'quality=写前/改稿自检；score=commit 后策略。低分以 scoreFailPolicy 为准，quality 不挡盘'
    },
    {
      severity: 'warn',
      id: 'hook-overlap',
      detail: 'style-hook skill / craft-hooks / pick_chapter_hook / update_chapter_hooks 职责易混',
      resolve:
        '选型 pick_chapter_hook → 写作 → 落盘钩子 update_chapter_hooks；skill 只给规程不重复造库'
    },
    {
      severity: 'warn',
      id: 'payoff-vs-tension',
      detail: 'rotate_payoff 与 tension-pacing skill 都谈爽点轮换',
      resolve: '轮换状态以 state/payoff_rotation.yaml 为准；skill 解释「如何写」'
    },
    {
      severity: 'warn',
      id: 'climax-vs-plan',
      detail: 'plan_climax_beats 与卷纲/stage_roadmap 可能抢「高潮位置」',
      resolve: '舞台路线定长线；climax 五步服务当前单元；不重置 core_play.longLine'
    },
    {
      severity: 'warn',
      id: 'opening-vs-rank',
      detail: 'design_opening 与 design_core_play / first3 题材公式重叠',
      resolve: '先 scan/design_core_play 定卖点，再 design_opening 落前三章步骤'
    },
    {
      severity: 'warn',
      id: 'meme-vs-changes',
      detail: '热梗不得写入 CHANGES 协议字段',
      resolve: '梗只故事内改写；OOC 仍过门禁'
    },
    {
      severity: 'warn',
      id: 'technique-vs-truth',
      detail: '反转/情绪技法可能诱惑模型静默改血缘/身份',
      resolve: '身份/关系变必须 relation_change 或 upsert_relation；否则 continuity 门禁'
    },
    {
      severity: 'info',
      id: 'skill-auto-flood',
      detail: '意图过宽时 auto invoke 可能塞满上下文',
      resolve: 'skillAutoInvokeOnWrite 可关；match 限 topK=2；工艺工具按需调用勿全开'
    },
    {
      severity: 'info',
      id: 'imitate-vs-original',
      detail: 'imitate_draft / craft benchmark 禁抄正文',
      resolve: '只迁结构位与文风指纹；对标不进 chapters 当原文'
    },
    {
      severity: 'info',
      id: 'apply-changes-bypass',
      detail: 'apply_chapter_changes 可旁路写快照不写正文',
      resolve: 'book_run 期间应避免；优先 commit 闭环（U3 旁路审计待加强）'
    }
  ]

  const canonicalFlow = `
## 权威主链（融合后唯一硬顺序）

### A. 开书（一次）
1. scan_rank_board（可选联网）
2. get_genre_formula / design_core_play → apply_core_play
3. design_opening（黄金三章）
4. update_story_bible / 卷纲 outlines/volumes
5. （可选）design_emotion_beat 全书情绪曲线草案

### B. 单章（每章）
1. get_next_chapter_id
2. pack_chapter_context  ← 含记忆/族谱/梗/**工艺提示**（辅助）
3. 可选技法：rotate_payoff | pick_chapter_hook | pick_dialogue_mode | pick_reversal | assess_suspense
4. 写正文 + CHANGES（含 time_advance / chapter_summary）
5. （可选）run_quality_checklist — **不挡盘**
6. validate_chapter 预检（可选）
7. **commit_chapter** — 门禁硬拦；失败修稿，禁止 force
8. update_chapter_hooks
9. score 自动（策略 warn/editor/pause，不撤盘）

### C. 整书
- auto_write_book / BookRunner：串行 B；gate fail → repair → rewrite 队首
- 文笔低分：scoreFailPolicy，**次于**协议门禁
- pause/resume 默认保留 repair 计数

### D. 禁止并行
- 多 writer 同章/多章并行
- batch_run 与 book_run 同时 running
- skill 流程替代 commit
`.trim()

  const blocks = conflicts.filter((c) => c.severity === 'block')
  const warns = conflicts.filter((c) => c.severity === 'warn')
  const message = [
    '# 写书流程冲突审计',
    '',
    `block 级: ${blocks.length} · warn: ${warns.length} · info: ${conflicts.length - blocks.length - warns.length}`,
    '',
    '## 冲突表',
    ...conflicts.map(
      (c) =>
        `### [${c.severity}] ${c.id}\n- 现象: ${c.detail}\n- 消解: ${c.resolve}`
    ),
    '',
    canonicalFlow,
    '',
    '结论: 融合包均为**可选旁路辅助**；与主链冲突时以 commit/BookRunner/ACL 为准。'
  ].join('\n')

  return {
    ok: blocks.every((b) => b.id === 'gate-supreme' || b.id === 'write-vs-commit'),
    message,
    conflicts,
    canonicalFlow
  }
}

export function ensureTechniqueReferenceFiles(): string[] {
  if (!getCurrentProject()) return []
  const files: string[] = []
  for (const [rel, topic] of [
    ['references/craft/reversal.md', 'reversal'],
    ['references/craft/dialogue.md', 'dialogue'],
    ['references/craft/emotion.md', 'emotion'],
    ['references/craft/suspense.md', 'suspense']
  ] as const) {
    try {
      try {
        readProjectFile(rel)
      } catch {
        writeProjectFile(rel, getTechniqueBrief(topic))
        files.push(rel)
      }
    } catch {
      /* no project */
    }
  }
  return files
}