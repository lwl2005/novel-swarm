/**
 * 抽卡（shared 异步版）：灵感池 + 系统面板生成。
 *
 * 与桌面 main/services/gacha/index.ts 行为对齐：
 * - 自定义卡池读取走 getProjectIO().readFile('agent/gacha/{pool}.json')（异步）
 * - 系统面板持久化走 getProjectIO().writeFile('settings/system_panel.md')（异步）
 * - 纯逻辑（BUILTIN 池 / mulberry32 / hashSeed / 属性技能模板）原样保留，两端共用
 *
 * 失败降级：自定义卡池读取失败返回空数组，不影响抽卡流程。
 */
import { getProjectIO } from './projectIO'

export type GachaMode = 'inspiration' | 'system'
export type InspirationPool = 'hook' | 'twist' | 'cast' | 'scene' | 'title' | 'all'
export type Rarity = 'N' | 'R' | 'SR' | 'SSR'

type Card = { id: string; text: string; tags?: string[] }

const BUILTIN: Record<Exclude<InspirationPool, 'all'>, Card[]> = {
  hook: [
    { id: 'h1', text: '开篇第一句抛出死亡/破产/失败倒计时', tags: ['开篇'] },
    { id: 'h2', text: '主角刚醒就收到「不该存在」的系统提示', tags: ['系统'] },
    { id: 'h3', text: '葬礼/同事当众羞辱，主角却微笑接招', tags: ['打脸铺垫'] },
    { id: 'h4', text: '一份遗嘱/密信在葬礼上拆开', tags: ['秘密'] },
    { id: 'h5', text: '都市夜晚，路灯下人影与监控画面不一致', tags: ['悬疑'] }
  ],
  twist: [
    { id: 't1', text: '盟友其实是对立阵营的观察员', tags: ['反转'] },
    { id: 't2', text: '胜利条件被系统悄悄改写', tags: ['系统'] },
    { id: 't3', text: '「弱者」才是上一局的最终赢家', tags: ['身份'] },
    { id: 't4', text: '记忆片段来自平行时间线的自己', tags: ['科幻'] },
    { id: 't5', text: '打脸对象背后站着真正的金主', tags: ['升级'] }
  ],
  cast: [
    { id: 'c1', text: '冷静毒舌的女军师，嘴硬心软', tags: ['女主'] },
    { id: 'c2', text: '表面纨绔、实则情报网主人的少爷', tags: ['配角'] },
    { id: 'c3', text: '退役杀手开的早餐店老板', tags: ['隐藏大佬'] },
    { id: 'c4', text: '只会说半句话的预言型少年', tags: ['谜语人'] },
    { id: 'c5', text: '把系统当邪神供奉的狂热信徒', tags: ['反派'] }
  ],
  scene: [
    { id: 's1', text: '暴雨天的地下停车场谈判', tags: ['场景'] },
    { id: 's2', text: '高考出分夜的天台', tags: ['青春'] },
    { id: 's3', text: '凌晨四点的便利店与自动门', tags: ['日常异样'] },
    { id: 's4', text: '封闭的电梯里三十层只停两层', tags: ['压迫'] },
    { id: 's5', text: '拍卖会暗标，灯光只照价牌', tags: ['商战'] }
  ],
  title: [
    { id: 'ti1', text: '《从今天起我有条命用来作死》', tags: ['书名'] },
    { id: 'ti2', text: '《系统让我装怂，我偏要装》', tags: ['书名'] },
    { id: 'ti3', text: '《重生后我专治各种不服》', tags: ['书名'] },
    { id: 'ti4', text: '《全城追杀开始前的五分钟》', tags: ['书名'] },
    { id: 'ti5', text: '《假继承者的真剧本》', tags: ['书名'] }
  ]
}

// ── 纯逻辑（无 IO，两端共用） ──────────────────────────────────────

function hashSeed(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(a: number): () => number {
  return () => {
    let t = (a += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pickN(cards: Card[], n: number, rng: () => number): Card[] {
  const arr = [...cards]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr.slice(0, Math.min(n, arr.length))
}

const ATTRS = ['力量', '敏捷', '智力', '魅力', '运气', '精神']
const SKILLS = [
  '读心碎片',
  '危险预知',
  '微操加速',
  '谎言嗅觉',
  '交易增幅',
  '伤口催化',
  '记忆锚定',
  '存在感降低'
]
const TASKS = [
  '在 24 小时内获得某人真心信任',
  '公开场合完成一次「不可能」的证明',
  '保护关键 NPC 存活至黎明',
  '让敌对势力主动退让一步',
  '发现并利用一条隐藏规则'
]
const PENALTIES = ['属性-1 天', '系统静默 6 小时', '强制暴露破绽一次', '随机遗忘一段记忆']

// ── 异步 IO 路径 ────────────────────────────────────────────────────

/** 读取项目自定义卡池；不存在或解析失败返回空数组，不阻断抽卡 */
async function loadProjectPool(pool: string): Promise<Card[]> {
  const io = getProjectIO()
  try {
    const rel = `agent/gacha/${pool}.json`
    if (!(await io.exists(rel))) return []
    const raw = JSON.parse(await io.readFile(rel)) as Card[]
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

async function poolCards(pool: InspirationPool): Promise<Card[]> {
  if (pool === 'all') {
    return Object.values(BUILTIN).flat()
  }
  return [...BUILTIN[pool], ...(await loadProjectPool(pool))]
}

export async function drawGacha(opts: {
  mode: GachaMode
  pool?: InspirationPool
  n?: number
  seed?: string
  genre?: string
  rarity?: Rarity
  saveSystem?: boolean
}): Promise<{ text: string; filesChanged: string[] }> {
  const seed = opts.seed ?? `${Date.now()}-${Math.random()}`
  const rng = mulberry32(hashSeed(seed))
  const files: string[] = []

  if (opts.mode === 'inspiration') {
    const pool = opts.pool ?? 'all'
    const n = Math.min(8, Math.max(1, opts.n ?? 3))
    const cards = pickN(await poolCards(pool), n, rng)
    const lines = [
      `# 灵感抽卡 ×${n}`,
      `seed: ${seed}`,
      `pool: ${pool}`,
      '',
      ...cards.map(
        (c, i) => `${i + 1}. [${c.id}] ${c.text}${c.tags?.length ? `  #${c.tags.join('#')}` : ''}`
      ),
      '',
      '采用建议：把选中条目写进章纲/蓝图或 remember。'
    ]
    return { text: lines.join('\n'), filesChanged: files }
  }

  // system panel
  const rarity =
    opts.rarity ?? (['N', 'R', 'SR', 'SSR'] as Rarity[])[Math.floor(rng() * 4)]
  const mult = rarity === 'SSR' ? 1.4 : rarity === 'SR' ? 1.2 : rarity === 'R' ? 1.05 : 1
  const attrs = ATTRS.map((name) => ({
    name,
    value: Math.round((5 + rng() * 10) * mult)
  }))
  const skillCount = rarity === 'SSR' ? 3 : rarity === 'SR' ? 2 : 1
  const skills = pickN(
    SKILLS.map((t, i) => ({ id: `sk${i}`, text: t })),
    skillCount,
    rng
  ).map((s) => s.text)
  const task = TASKS[Math.floor(rng() * TASKS.length)]!
  const penalty = PENALTIES[Math.floor(rng() * PENALTIES.length)]!
  const genre = opts.genre ?? '都市异能'

  const panel = `# 系统面板（抽卡生成）

- 题材：${genre}
- 稀有度：${rarity}
- seed：${seed}

## 属性
${attrs.map((a) => `- ${a.name}: ${a.value}`).join('\n')}

## 技能
${skills.map((s) => `- ${s}`).join('\n')}

## 当前任务
- ${task}
- 失败惩罚：${penalty}

## 使用说明
写入角色卡或 settings 后，写章时通过 CHANGES 更新任务进度与属性变化。
`

  if (opts.saveSystem !== false) {
    const io = getProjectIO()
    await io.writeFile('settings/system_panel.md', panel)
    files.push('settings/system_panel.md')
  }

  return { text: panel, filesChanged: files }
}