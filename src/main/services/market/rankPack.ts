/**
 * 顶尖网文榜单能力蒸馏（融合包）
 *
 * 来源综合：
 * - oh-story-claudecode：扫榜→拆文→公式/钩子/商业方法
 * - harnessNovel：核心玩法 + 长短线 + 舞台路线图 + 叙事模式仿写（非硬换皮）
 * - Sudowrite/NovelCrafter 类：Story Bible / framing / 卖点承诺
 *
 * 原则：
 * - 只提供结构化「可执行知识 + 落盘工具」，不绕过 commit/门禁
 * - 榜单知识为离线蒸馏 + 可选联网增强；联网失败降级本地库
 * - 禁止照搬热搜/对标书正文；只迁移冲突核/情绪核/结构位
 */

import {
  writeProjectFile,
  writeYaml,
  readYaml,
  getCurrentProject
} from '../projectService'
import { webSearch } from '../web'
import {
  loadStoryBible,
  saveStoryBible,
  type StoryBible
} from '../continuity/memory'

export const RANK_LAST_PATH = 'settings/research/rank-last.yaml'
export const CORE_PLAY_PATH = 'state/core_play.yaml'
export const STAGE_ROADMAP_PATH = 'outlines/stage_roadmap.md'

// ── 题材目录（榜单常见品类）────────────────────────────────

export type GenreProfile = {
  id: string
  name: string
  channel: 'male' | 'female' | 'both'
  platforms: string[]
  /** 核心情绪（读者为什么追） */
  coreEmotion: string
  /** 核心梗 / 玩法一句话 */
  coreHook: string
  /** 留存支柱：升级|资源|目标|解密 */
  retainPillars: string[]
  /** 前 3 章必做 */
  first3: string[]
  /** 章节奏提示 */
  pacing: string
  /** 禁忌（易崩盘） */
  bans: string[]
  /** 卖点关键词 */
  sellKeywords: string[]
}

/** 离线蒸馏：番茄/起点/晋江常见爆款骨架（非实时榜数据） */
export const GENRE_PROFILES: GenreProfile[] = [
  {
    id: 'xuanhuan-rebirth',
    name: '玄幻重生逆袭',
    channel: 'male',
    platforms: ['番茄', '起点'],
    coreEmotion: '爽感释放 + 先知碾压',
    coreHook: '重生带回关键信息/机缘，按节点打脸升级',
    retainPillars: ['升级', '资源', '目标', '解密'],
    first3: [
      '开局致命危机或奇耻大辱（必须立刻回应）',
      '重生/穿越锚点 + 第一个可验证的先知优势',
      '小目标兑现 + 更大危机/机缘入口'
    ],
    pacing: '章章有状态变化；低压章也要追读线（未闭合目标）',
    bans: ['无代价开挂', '连三章纯赶路', '推翻已落地先知设定'],
    sellKeywords: ['重生', '逆袭', '打脸', '机缘', '宗门']
  },
  {
    id: 'urban-system',
    name: '都市系统逆袭',
    channel: 'male',
    platforms: ['番茄', '起点'],
    coreEmotion: '打脸爽 + 资源跃迁',
    coreHook: '系统任务驱动短循环，现实打脸与能力展示交替',
    retainPillars: ['升级', '资源', '目标'],
    first3: [
      '中年/社畜绝境（够惨）',
      '系统激活 + 可吐槽面板 + 新手礼包立刻见效',
      '第一场公开小打脸 + 更大盘口伏笔'
    ],
    pacing: '每章系统奖励或任务节点；展示威力后引入更大危机',
    bans: ['系统数值前后矛盾', '只刷任务无现实冲突', '金手指无上限无代价'],
    sellKeywords: ['系统', '神豪', '签到', '打脸', '都市']
  },
  {
    id: 'xianxia-face',
    name: '仙侠装逼打脸',
    channel: 'male',
    platforms: ['起点', '番茄'],
    coreEmotion: '身份反差 + 装逼兑现',
    coreHook: '隐藏身份/实力 → 被轻视 → 名场面碾压 → 新地图',
    retainPillars: ['升级', '资源', '解密'],
    first3: ['被欺压的具体场景', '隐藏底牌暗示', '第一次装逼成功但引来更强视线'],
    pacing: '小装逼→中装逼→大装逼循环；换地图前结账',
    bans: ['连续装逼无新信息', '战力通货膨胀失控'],
    sellKeywords: ['仙侠', '装逼', '身份', '宗门', '秘境']
  },
  {
    id: 'revenge-modern',
    name: '现代复仇打脸',
    channel: 'both',
    platforms: ['番茄', '起点', '晋江'],
    coreEmotion: '愤怒→爽→更爽',
    coreHook: '当众背叛 → 冷静取证 → 逐层碾压 → 终局加冕',
    retainPillars: ['目标', '解密'],
    first3: ['当众羞辱/背叛开场', '主角冷静到可怕的第一反击', '反派反扑被证据打脸'],
    pacing: '压抑与释放交替；先让反派得意再翻转',
    bans: ['主角无脑失态泄愤当主线', '证据凭空出现'],
    sellKeywords: ['复仇', '打脸', '证据', '逆袭']
  },
  {
    id: 'house-fight',
    name: '宅斗宫斗身份反转',
    channel: 'female',
    platforms: ['晋江', '番茄'],
    coreEmotion: '压抑×N → 身份释放',
    coreHook: '被弃/被替 → 后院交锋 → 信物/身份分步揭露 → 碾压',
    retainPillars: ['目标', '解密', '资源'],
    first3: ['回归羞辱', '妹妹/侧室陷害', '关键人物注意到信物'],
    pacing: '压抑 2～3 节释放 1 节；身份分步揭露',
    bans: ['一夜顿悟变心机', '父母纯坏脸谱无偏心层次'],
    sellKeywords: ['宅斗', '宫斗', '嫡女', '身份', '反转']
  },
  {
    id: 'chase-wife',
    name: '追妻火葬场',
    channel: 'female',
    platforms: ['晋江', '番茄', '盐选'],
    coreEmotion: '意难平 + 后悔爽',
    coreHook: '女主决绝离开 → 男主逐步失去 → 追而不得/有限原谅',
    retainPillars: ['目标', '解密'],
    first3: ['感情破裂的具体事件', '女主边界清晰的离开', '男主第一次尝到失去'],
    pacing: '女主事业线与男主后悔线并行；禁止无代价复合',
    bans: ['女主无故原谅', '男主无成长硬宠'],
    sellKeywords: ['追妻', '火葬场', '后悔', '离婚', '白月光']
  },
  {
    id: 'ceo-romance',
    name: '总裁豪门甜宠/虐恋',
    channel: 'female',
    platforms: ['番茄', '晋江'],
    coreEmotion: '甜宠拉扯或虐后甜',
    coreHook: '身份差 + 契约/联姻 → 误会与真心拉锯 → 危机绑定',
    retainPillars: ['目标', '资源'],
    first3: ['身份差碰撞', '契约/强制绑定', '第一次心动或第一次伤害'],
    pacing: '甜虐交替；每 2～3 章一个关系状态变化',
    bans: ['无沟通反复误会灌水', '霸总纯单方面碾压无女主能动'],
    sellKeywords: ['总裁', '豪门', '契约', '联姻', '甜宠']
  },
  {
    id: 'suspense',
    name: '悬疑推理/超自然',
    channel: 'both',
    platforms: ['起点', '番茄', '晋江'],
    coreEmotion: '紧张 + 好奇',
    coreHook: '案件/异象冰山一角 → 线索投放 → 误导 → 真相翻转',
    retainPillars: ['解密', '目标'],
    first3: ['非常规死亡/异象', '主角特殊视角或职业优势', '第一个错误结论'],
    pacing: '信息投放严格配额；章末信息差钩子',
    bans: ['无铺垫神推理', '线索只在脑内不在场'],
    sellKeywords: ['悬疑', '推理', '案件', '惊悚', '真相']
  },
  {
    id: 'history-farm',
    name: '历史种田/经商',
    channel: 'both',
    platforms: ['起点', '番茄'],
    coreEmotion: '经营成长 + 权谋暗流',
    coreHook: '小人物资源困境 → 技术/信息优势 → 扩地盘 → 朝堂/商战',
    retainPillars: ['升级', '资源', '目标'],
    first3: ['生存危机', '第一个可变现技能/情报', '小成功引来注意'],
    pacing: '经营节点清晰；政治线渐进不突兀',
    bans: ['现代制度硬塞无代价', '一夜暴富无过程'],
    sellKeywords: ['种田', '经商', '历史', '权谋', '穿越']
  },
  {
    id: 'game-infinite',
    name: '游戏无限流/诸天',
    channel: 'male',
    platforms: ['起点', '番茄'],
    coreEmotion: '副本爽 + 成长收集',
    coreHook: '副本规则清晰 → 破局 → 结算奖励 → 更大副本',
    retainPillars: ['升级', '资源', '目标', '解密'],
    first3: ['卷入规则世界', '第一次死局破法', '结算与队伍关系'],
    pacing: '副本内高压，副本间整备；禁止无规则开挂',
    bans: ['规则前后矛盾', '数值由模型随口改'],
    sellKeywords: ['无限流', '诸天', '副本', '系统', '团队']
  }
]

// ── 核心玩法（harnessNovel 风格）────────────────────────────

export type CorePlay = {
  version: 1
  updatedAt: string
  genreId?: string
  genreName?: string
  /** 一句话核心玩法循环 */
  playLoop: string
  /** 全书长线悬念 */
  longLine: string
  /** 主角成长轴 */
  growthAxis: string
  /** 金手指/机制（可 none） */
  powerSystem: string
  /** 情绪交付目标 */
  emotionGoal: string
  /** 前 30 章承诺 */
  first30Promise: string
  /** 卖点 3 条 */
  sellPoints: string[]
  /** 读者感觉 */
  readerFeel: string
  /** 差异化（相对同质红海） */
  differentiation: string
  source?: string
}

export type StageBeat = {
  id: number
  title: string
  /** 舞台目标 */
  goal: string
  /** 主要对手/阻碍 */
  obstacle: string
  /** 阶段性爽点 */
  payoff: string
  /** 长线推进 */
  longLinePush: string
  /** 约章数 */
  chaptersApprox: string
}

function nowIso(): string {
  return new Date().toISOString()
}

export function matchGenreProfiles(input: {
  genre?: string
  query?: string
  channel?: 'male' | 'female' | 'both'
  topK?: number
}): Array<GenreProfile & { score: number }> {
  const q = `${input.genre ?? ''} ${input.query ?? ''}`.toLowerCase()
  const tokens = q.split(/[\s,，、/|]+/).filter((t) => t.length >= 1)
  const scored = GENRE_PROFILES.map((g) => {
    let score = 0
    const hay = `${g.id} ${g.name} ${g.coreHook} ${g.sellKeywords.join(' ')} ${g.coreEmotion}`.toLowerCase()
    if (input.channel && input.channel !== 'both' && g.channel !== 'both') {
      if (g.channel !== input.channel) score -= 3
      else score += 2
    }
    for (const t of tokens) {
      if (!t) continue
      if (hay.includes(t)) score += 3
      if (g.sellKeywords.some((k) => k.includes(t) || t.includes(k))) score += 4
      if (g.name.includes(t) || t.includes(g.name.slice(0, 2))) score += 5
    }
    if (!tokens.length) score += 1
    return { ...g, score }
  })
  const topK = Math.min(8, Math.max(1, input.topK ?? 5))
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
}

export function formatGenreProfile(g: GenreProfile): string {
  return [
    `# ${g.name} (${g.id})`,
    `频道: ${g.channel} | 平台: ${g.platforms.join('/')}`,
    `核心情绪: ${g.coreEmotion}`,
    `核心玩法: ${g.coreHook}`,
    `留存支柱: ${g.retainPillars.join(' · ')}`,
    '',
    '## 前三章必做',
    ...g.first3.map((x, i) => `${i + 1}. ${x}`),
    '',
    `## 节奏\n${g.pacing}`,
    '',
    '## 禁忌',
    ...g.bans.map((b) => `- ${b}`),
    '',
    `卖点词: ${g.sellKeywords.join('、')}`
  ].join('\n')
}

/** 默认 5 舞台路线（可按目标章数缩放说明） */
export function defaultStages(genre: GenreProfile, targetChapters?: number): StageBeat[] {
  const t = targetChapters && targetChapters > 0 ? targetChapters : 500
  const slice = (a: number, b: number) => {
    const s = Math.max(1, Math.floor((t * a) / 100))
    const e = Math.max(s + 1, Math.floor((t * b) / 100))
    return `约 ch ${s}–${e}`
  }
  return [
    {
      id: 1,
      title: '破局舞台',
      goal: `兑现「${genre.first3[0]}」，立住主角与核心冲突`,
      obstacle: '开局压迫者/规则锁死',
      payoff: '第一次小逆转或金手指可见收益',
      longLinePush: '埋下全书最大谜/敌人冰山一角',
      chaptersApprox: slice(0, 8)
    },
    {
      id: 2,
      title: '立身舞台',
      goal: '资源/地位/队伍第一阶段成型',
      obstacle: '同阶竞争 + 信息差',
      payoff: '公开小成名场面',
      longLinePush: '触及中层势力或更大规则',
      chaptersApprox: slice(8, 25)
    },
    {
      id: 3,
      title: '扩张舞台',
      goal: '换地图或升维冲突，核心玩法进入完整循环',
      obstacle: '新规则 + 旧仇联动',
      payoff: '中型高潮与阶段性清算',
      longLinePush: '长线真相推进一格',
      chaptersApprox: slice(25, 55)
    },
    {
      id: 4,
      title: '高压舞台',
      goal: '全书危机峰值，主角付出实质代价',
      obstacle: '最终对手体系正面碾压',
      payoff: '惨胜/惨败后的不可逆变化',
      longLinePush: '长线答案接近揭晓',
      chaptersApprox: slice(55, 85)
    },
    {
      id: 5,
      title: '收束舞台',
      goal: '主线兑付 + 人物弧收束 + 余韵钩子（可续）',
      obstacle: '代价与选择的最终压力',
      payoff: '情绪顶峰与世界观落点',
      longLinePush: '关闭或升级主悬念',
      chaptersApprox: slice(85, 100)
    }
  ]
}

export function formatStageRoadmap(
  stages: StageBeat[],
  meta: { title?: string; genreName?: string; playLoop?: string }
): string {
  const lines = [
    `# 舞台路线图`,
    meta.title ? `> 书: ${meta.title}` : '',
    meta.genreName ? `> 题材: ${meta.genreName}` : '',
    meta.playLoop ? `> 核心玩法: ${meta.playLoop}` : '',
    '',
    '说明：舞台 ≈ harnessNovel stage；每舞台内用短线爽点，长线只推进一格。写章仍走 pack→commit 门禁。',
    ''
  ]
  for (const s of stages) {
    lines.push(
      `## 舞台 ${s.id} · ${s.title}`,
      `- 章幅: ${s.chaptersApprox}`,
      `- 目标: ${s.goal}`,
      `- 阻碍: ${s.obstacle}`,
      `- 阶段性爽点: ${s.payoff}`,
      `- 长线推进: ${s.longLinePush}`,
      ''
    )
  }
  return lines.filter(Boolean).join('\n')
}

export function buildCorePlayFromGenre(
  genre: GenreProfile,
  opts?: { direction?: string; targetChapters?: number }
): CorePlay {
  const dir = (opts?.direction ?? '').trim()
  return {
    version: 1,
    updatedAt: nowIso(),
    genreId: genre.id,
    genreName: genre.name,
    playLoop: genre.coreHook,
    longLine: dir
      ? `围绕「${dir.slice(0, 80)}」的长线悬念：真相/对手/终极目标分阶段揭露`
      : `围绕${genre.coreEmotion}的长线：表层打脸循环下埋深层解密`,
    growthAxis: '能力/地位/认知三维递进；每舞台只升一维主进度',
    powerSystem:
      genre.id.includes('system') || genre.id.includes('game')
        ? '显式机制层：面板/任务/结算由规则约束，模型不得随意改数值'
        : '轻量状态：实力/资源/关系用 fact_snapshot 追踪，禁止无代价破例',
    emotionGoal: genre.coreEmotion,
    first30Promise: [
      `前 30 章：${genre.first3.join('；')}`,
      `读者应稳定感到：${genre.coreEmotion}`
    ].join('。'),
    sellPoints: [
      genre.coreHook,
      `${genre.sellKeywords.slice(0, 3).join('·')} 向情绪交付`,
      genre.retainPillars.map((p) => `${p}驱动追读`).join(' + ')
    ],
    readerFeel: genre.coreEmotion,
    differentiation: dir
      ? `差异化切口：${dir.slice(0, 120)}（功能位可参考爆款，素材必须本书化）`
      : `在「${genre.name}」红海中，用独特人设冲突核 + 不可复制信息差做差异化`,
    source: 'rank-pack@genre-distill'
  }
}

export function saveCorePlay(play: CorePlay): string {
  writeYaml(CORE_PLAY_PATH, play)
  return CORE_PLAY_PATH
}

export function loadCorePlay(): CorePlay | null {
  try {
    const raw = readYaml<Partial<CorePlay>>(CORE_PLAY_PATH)
    if (!raw || raw.version !== 1) return null
    return raw as CorePlay
  } catch {
    return null
  }
}

export function applyCorePlayToBible(play: CorePlay): { path: string; bible: StoryBible } {
  const bible = loadStoryBible()
  const next: StoryBible = {
    ...bible,
    version: 1,
    genre: play.genreName || bible.genre,
    premise: play.playLoop || bible.premise,
    sellPoints: play.sellPoints?.length ? play.sellPoints : bible.sellPoints,
    first30Promise: play.first30Promise || bible.first30Promise,
    readerFeel: play.readerFeel || bible.readerFeel,
    pacingNotes: [
      bible.pacingNotes,
      `【核心玩法】${play.playLoop}`,
      `【长线】${play.longLine}`,
      `【成长轴】${play.growthAxis}`,
      `【机制】${play.powerSystem}`
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 4000),
    ironLaws: Array.from(
      new Set([
        ...(bible.ironLaws ?? []),
        '禁止无代价破核心玩法规则',
        '长线悬念不得无声明重置',
        ...(play.genreId
          ? GENRE_PROFILES.find((g) => g.id === play.genreId)?.bans ?? []
          : [])
      ])
    ).slice(0, 24)
  }
  const path = saveStoryBible(next)
  return { path, bible: next }
}

// ── 扫榜（本地蒸馏 + 可选联网）────────────────────────────

export type RankScanResult = {
  ok: boolean
  message: string
  channel: string
  platform: string
  genres: Array<GenreProfile & { score: number }>
  webHits: Array<{ title: string; url: string; snippet: string }>
  recommendations: Array<{
    rank: number
    genreId: string
    title: string
    why: string
    first30: string
    risk: string
  }>
  reportPath?: string
  filesChanged: string[]
}

export async function scanRankBoard(input?: {
  channel?: 'male' | 'female' | 'both'
  platform?: string
  query?: string
  genreHint?: string
  online?: boolean
  topK?: number
}): Promise<RankScanResult> {
  const channel = input?.channel ?? 'both'
  const platform = (input?.platform ?? '番茄/起点/晋江').trim()
  const topK = Math.min(8, Math.max(3, input?.topK ?? 5))
  const genres = matchGenreProfiles({
    genre: input?.genreHint,
    query: input?.query || input?.genreHint,
    channel,
    topK
  })
  // 无匹配时给全库热门切片
  const list =
    genres.length > 0
      ? genres
      : GENRE_PROFILES.filter(
          (g) => channel === 'both' || g.channel === 'both' || g.channel === channel
        )
          .slice(0, topK)
          .map((g) => ({ ...g, score: 1 }))

  let webHits: RankScanResult['webHits'] = []
  let webNote = ''
  if (input?.online !== false) {
    try {
      const q =
        input?.query?.trim() ||
        `${platform} 网文 排行榜 热门题材 ${input?.genreHint ?? ''} ${channel === 'female' ? '女频' : channel === 'male' ? '男频' : ''} 2026`.trim()
      const res = await webSearch(q, 6)
      webHits = res.hits.map((h) => ({
        title: h.title,
        url: h.url,
        snippet: h.snippet
      }))
      if (res.error) webNote = `联网提示: ${res.error}（已用离线题材库）`
      else if (!webHits.length) webNote = '联网无结果，已用离线题材库'
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      // webSearchEnabled=false 等：不崩，纯离线
      webNote = `联网不可用: ${msg}（已用离线题材库）`
    }
  } else {
    webNote = 'offline：仅离线题材蒸馏库'
  }

  const recommendations = list.slice(0, 5).map((g, i) => ({
    rank: i + 1,
    genreId: g.id,
    title: g.name,
    why: `${g.coreEmotion}；玩法「${g.coreHook}」；适 ${g.platforms.join('/')} `,
    first30: g.first3.join(' → '),
    risk: g.bans[0] ?? '同质化'
  }))

  const date = new Date().toISOString().slice(0, 10)
  const reportMd = [
    `# 榜单选题报告 ${date}`,
    '',
    `频道: ${channel} | 平台偏好: ${platform}`,
    webNote ? `> ${webNote}` : '',
    '',
    '## 推荐选题（离线蒸馏 + 可选联网）',
    ...recommendations.map(
      (r) =>
        `### ${r.rank}. ${r.title} (\`${r.genreId}\`)\n- 为什么能追: ${r.why}\n- 前30章: ${r.first30}\n- 风险: ${r.risk}`
    ),
    '',
    '## 联网参考（勿当铁律）',
    webHits.length
      ? webHits.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`).join('\n')
      : '（无）',
    '',
    '## 下一步（xxs）',
    '1. design_core_play(genre_id=…) 生成核心玩法+舞台图',
    '2. apply_core_play 写入 story_bible framing',
    '3. 开书后 auto_write_book / chapter-cycle；门禁最高',
    '',
    '来源: market/rankPack · oh-story · harnessNovel 能力蒸馏'
  ]
    .filter(Boolean)
    .join('\n')

  const files: string[] = []
  if (getCurrentProject()) {
    const reportPath = `settings/research/scan-rank-${date}.md`
    writeProjectFile(reportPath, reportMd)
    files.push(reportPath)
    const yamlPath = RANK_LAST_PATH
    writeYaml(yamlPath, {
      version: 1,
      at: nowIso(),
      channel,
      platform,
      recommendations,
      genreIds: list.map((g) => g.id),
      webHitCount: webHits.length,
      note: webNote
    })
    files.push(yamlPath)
  }

  return {
    ok: true,
    message: [
      `扫榜完成：${recommendations.length} 个推荐题材`,
      webNote,
      files[0] ? `报告: ${files[0]}` : ''
    ]
      .filter(Boolean)
      .join('\n'),
    channel,
    platform,
    genres: list,
    webHits,
    recommendations,
    reportPath: files[0],
    filesChanged: files
  }
}

export function designCorePlay(input: {
  genreId?: string
  genreHint?: string
  direction?: string
  targetChapters?: number
  applyToBible?: boolean
  writeRoadmap?: boolean
}): {
  ok: boolean
  message: string
  play?: CorePlay
  stages?: StageBeat[]
  filesChanged: string[]
} {
  if (!getCurrentProject()) {
    return { ok: false, message: '无打开项目', filesChanged: [] }
  }
  let genre =
    (input.genreId
      ? GENRE_PROFILES.find((g) => g.id === input.genreId)
      : undefined) ??
    matchGenreProfiles({
      genre: input.genreHint,
      query: input.direction,
      topK: 1
    })[0]

  if (!genre) {
    genre = GENRE_PROFILES[0]
  }

  const play = buildCorePlayFromGenre(genre, {
    direction: input.direction,
    targetChapters: input.targetChapters
  })
  const stages = defaultStages(genre, input.targetChapters)
  const files: string[] = [saveCorePlay(play)]

  if (input.writeRoadmap !== false) {
    const md = formatStageRoadmap(stages, {
      genreName: genre.name,
      playLoop: play.playLoop
    })
    writeProjectFile(STAGE_ROADMAP_PATH, md)
    files.push(STAGE_ROADMAP_PATH)
  }

  if (input.applyToBible) {
    const { path } = applyCorePlayToBible(play)
    files.push(path)
  }

  return {
    ok: true,
    message: [
      `已设计核心玩法: ${genre.name}`,
      `playLoop: ${play.playLoop}`,
      `落盘: ${files.join(', ')}`,
      input.applyToBible ? '已合并 story_bible framing' : '未改 bible（可 apply_core_play）'
    ].join('\n'),
    play,
    stages,
    filesChanged: files
  }
}

export function applyCorePlay(opts?: { alsoRoadmap?: boolean }): {
  ok: boolean
  message: string
  filesChanged: string[]
} {
  const play = loadCorePlay()
  if (!play) {
    return {
      ok: false,
      message: '无 state/core_play.yaml，请先 design_core_play 或 scan_rank_board',
      filesChanged: []
    }
  }
  const files: string[] = []
  const { path } = applyCorePlayToBible(play)
  files.push(path)
  if (opts?.alsoRoadmap !== false) {
    const g =
      GENRE_PROFILES.find((x) => x.id === play.genreId) ??
      matchGenreProfiles({ genre: play.genreName, topK: 1 })[0]
    if (g) {
      // 优先 bible / play 上的目标章数，避免 5000 章书仍生成「按 500 章」的舞台图
      let target = 0
      try {
        const bible = loadStoryBible()
        target = Number(bible.targetChapters) || 0
      } catch {
        target = 0
      }
      const stages = defaultStages(g, target > 0 ? target : undefined)
      writeProjectFile(
        STAGE_ROADMAP_PATH,
        formatStageRoadmap(stages, {
          genreName: g.name,
          playLoop: play.playLoop
        })
      )
      files.push(STAGE_ROADMAP_PATH)
    }
  }
  return {
    ok: true,
    message: `已将核心玩法写入 story_bible（sellPoints/first30/readerFeel/pacing/ironLaws）\n${files.join('\n')}`,
    filesChanged: files
  }
}

export function listGenreCatalog(): string {
  return GENRE_PROFILES.map(
    (g) =>
      `- ${g.id}\t${g.name}\t[${g.channel}]\t${g.platforms.join('/')}\t${g.coreEmotion}`
  ).join('\n')
}

export const RETAIN_PILLARS = ['升级', '资源困境', '目标（大小假）', '解密'] as const

/** @deprecated 完整钩子库见 market/craftPack CHAPTER_END_HOOKS */
export { CHAPTER_END_HOOK_NAMES as CHAPTER_END_HOOKS } from './craftPack'