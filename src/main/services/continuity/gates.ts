import {
  listRegisteredCharacterIds,
  listRegisteredSettingIds
} from './snapshot'
import type {
  ChapterBlueprint,
  ChapterChanges,
  FactSnapshot,
  GateIssue,
  GateReport
} from './types'
import { loadStyleHints } from '../reference'
import {
  isForeshadowOverdue,
  NEW_SETUP_ERROR,
  NEW_SETUP_WARN,
  OVERDUE_IGNORE_ERROR_AT
} from './policy'
import { getConfigInternal } from '../configService'

/**
 * 门控 4：人名优先抽取。
 * 禁止全文 2～4 字切块；禁止把百家姓长串用 {1,2} 正则切碎
 * （会把「车/路/别/有/能」等误判为姓 → 「车已近」「路尽头」）。
 *
 * 策略：高频单姓/复姓锚定 + 名部拒动作字；优先「姓+2」合法否则「姓+1」。
 */
const COMPOUND_SURNAMES = [
  '万俟', '司马', '上官', '欧阳', '夏侯', '诸葛', '闻人', '东方', '赫连', '皇甫',
  '尉迟', '公羊', '澹台', '公冶', '宗政', '濮阳', '淳于', '单于', '太叔', '申屠',
  '公孙', '仲孙', '轩辕', '令狐', '钟离', '宇文', '长孙', '慕容', '鲜于', '闾丘',
  '司徒', '司空', '端木', '巫马', '公西', '漆雕', '乐正', '壤驷', '公良', '拓跋',
  '夹谷', '宰父', '谷梁', '段干', '百里', '东郭', '南门', '呼延', '羊舌', '微生',
  '梁丘', '左丘', '东门', '西门', '南宫', '第五'
] as const

/** 高频单姓；运行时再剔除叙事碰撞字 */
const SINGLE_SURNAMES =
  '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华魏陶姜戚谢邹喻柏窦章苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝常于傅皮齐康伍余元卜顾孟平黄穆萧尹姚邵湛汪祁毛禹狄米贝计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾娄危江童颜郭梅盛林刁钟徐邱骆夏蔡田樊胡凌霍虞万支柯管卢莫经房裘缪解应宗丁宣贲邓郁单杭洪包诸石崔吉钮龚程嵇邢滑裴陆荣翁荀羊惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗侯宓蓬班仰秋仲伊宫宁仇栾暴甘厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰鄂索咸籍赖卓蔺屠蒙池乔阴郁胥翟谭贡劳逄姬申扶堵冉宰郦雍桑桂濮牛寿通边扈燕冀浦尚农温庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙欧沃利蔚越夔隆师巩聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓岳帅缑亢况琴商牟佘佴伯赏墨哈谯笪年爱阳佟言福'

const SINGLE_SURNAME_SET = new Set(
  SINGLE_SURNAMES.split('').filter((c) => /[\u4e00-\u9fff]/.test(c))
)
for (const c of [
  '安','高','和','时','明','红','空','后','那','年','成','方','于','终','单','温','余','池',
  '简','管','强','容','沙','阳','经','费','宿','边','冷','权','盖','连','何','向','左','右',
  '东','西','南','北','中','金','白','黑','青','黄','文','国','平','新','大','小','长','双',
  '全','有','别','能','从','谷','车','路','山','水','火','风','云'
]) {
  SINGLE_SURNAME_SET.delete(c)
}

const ENTITY_STOP = new Set([
  '我们','他们','你们','自己','什么','怎么','一个','没有','已经','可以','因为','所以','但是','然后',
  '这里','那里','时候','东西','事情','忽然','突然','只是','还是','如果','虽然','不过','于是','开始',
  '继续','看到','听到','说道','问道','心想','此时','此刻','当天','次日','终于','立刻','马上','几乎',
  '似乎','好像','知道','觉得','感觉','出现','离开','进入','回来','过去','现在','之前','之后','之间',
  '面前','身后','身上','心中','手中','无法','不能','不会','不是','就是','而是','或者','以及','还有',
  '而且','并且','不仅','安全屋','一室一厅','城西青年','产业见习','项目助理','环境检测','简易屏蔽',
  '加密路由','消防通道','应急灯','防盗门','屏蔽贴片','宿主','系统','冷却','召唤','余波','温感',
  '标签','威胁','红点','小时','沙发','呼吸','入口','调度','边缘','主卧','周边','冷汗','冷笑','安慰','冷静'
])

const GIVEN_BAD_CHARS = new Set(
  '的了吗呢吧啊呀着过地得见听说看问想知感走进开关亮灭给用布刷丢压扫近远已灭警空定启刷痕测效衰辅尽速灯片由消道寓梯廊帘箱匙屉禁案行像机告境列久剑目理业习架门急盗厅置租权净晚壳袋骨温落燥气廓装膜贴擎层沉声头视起关剩条叠拆台外说能会要让被把从向往在是有没不可应该将已正刚先再也都就还很最更点头环靠递站睁转替补跳到出回'
)

function looksLikeNarrativePhrase(w: string): boolean {
  if (w.length < 2) return true
  if (ENTITY_STOP.has(w)) return true
  if (/[的了吗呢吧啊呀着过地得]$/.test(w)) return true
  if (
    /^(别|先|再|也|都|就|还|很|最|更|会|能|要|让|被|把|从|向|往|在|是|有|没|不|可|应|该|将|已|正|刚|走|进|出|开|关|亮|灭|给|用|布|刷|丢|压|扫|看|听|说|问|想|知|感|似|像|到|过|回|来|去|那|这|哪|谁|何|怎|多|少|几|半|双|两)/.test(
      w
    )
  ) {
    return true
  }
  if (
    /(已近|尽头|车速|大灯|贴片|路由|消防|通道|公寓|电梯|走廊|阳台|窗帘|冰箱|茶几|钥匙|抽屉|门禁|备案|通行|摄像|无人|警告|环境|检测|阵列|耐久|明面|产业|见习|助理|青年|城西|高架|铁门|应急|防盗|玄关|空置|待租|产权|干净|启用|刷新|生效|叠加|衰减|方向|亮起|又灭|只剩|空着|严实|留痕|过明|侧门|一关|灯昏|上有|定了|给林|给苏|屏蔽|冷却|召唤|宿主|余波|温感|标签|威胁|红点|小时|沙发|呼吸|入口|调度|边缘|主卧|周边|冷汗|冷笑|安慰|冷静|容易|终于|何时|完成|均匀|坐下)/.test(
      w
    )
  ) {
    return true
  }
  return false
}

function matchSurnameAt(run: string, i: number): string | null {
  for (const cs of COMPOUND_SURNAMES) {
    if (run.startsWith(cs, i)) return cs
  }
  const c = run[i]
  if (c && SINGLE_SURNAME_SET.has(c)) return c
  return null
}

function isPlausibleGiven(given: string): boolean {
  if (given.length < 1 || given.length > 2) return false
  if (ENTITY_STOP.has(given)) return false
  for (const ch of given) {
    if (GIVEN_BAD_CHARS.has(ch)) return false
    if (/[一二三四五六七八九十百千万半]/.test(ch)) return false
  }
  return true
}

function isPlausiblePersonName(w: string): boolean {
  if (w.length < 2 || w.length > 4) return false
  if (looksLikeNarrativePhrase(w)) return false
  for (const cs of COMPOUND_SURNAMES) {
    if (w.startsWith(cs) && w.length > cs.length) {
      return isPlausibleGiven(w.slice(cs.length))
    }
  }
  if (SINGLE_SURNAME_SET.has(w[0]!)) {
    return isPlausibleGiven(w.slice(1))
  }
  if (/^[小老阿][\u4e00-\u9fff]$/.test(w)) {
    return !GIVEN_BAD_CHARS.has(w[1]!)
  }
  if (/^[\u4e00-\u9fff][哥姐叔伯姨总]$/.test(w)) return true
  return false
}

/**
 * 粗粒度中文人名抽取（门控 4）。
 * 仅：姓+名 / 称呼缀 / 引号内短称呼；不再全文 n-gram。
 */
export function extractCandidateEntities(text: string): string[] {
  const hits = new Set<string>()
  const zhRuns = text.match(/[\u4e00-\u9fff]{2,24}/g) ?? []
  for (const run of zhRuns) {
    let i = 0
    while (i < run.length) {
      const sur = matchSurnameAt(run, i)
      if (sur) {
        // 优先「姓+2 名」合法则取之，否则「姓+1」（避免 林辰看 / 赵浩来）
        let matched: string | null = null
        const end2 = i + sur.length + 2
        const end1 = i + sur.length + 1
        if (end2 <= run.length) {
          const w2 = run.slice(i, end2)
          if (isPlausiblePersonName(w2)) matched = w2
        }
        if (!matched && end1 <= run.length) {
          const w1 = run.slice(i, end1)
          if (isPlausiblePersonName(w1)) matched = w1
        }
        if (matched) {
          hits.add(matched)
          i += matched.length
        } else {
          i += 1
        }
      } else {
        const two = run.slice(i, i + 2)
        if (two.length === 2 && isPlausiblePersonName(two)) {
          hits.add(two)
          i += 2
        } else {
          i += 1
        }
      }
    }
  }
  for (const m of text.matchAll(/[「『]([\u4e00-\u9fff]{2,4})[」』]/g)) {
    const w = m[1]
    if (w && isPlausiblePersonName(w)) hits.add(w)
  }
  return [...hits]
}

function parseChangesFromMixed(input: unknown): { changes?: ChapterChanges; error?: string } {
  if (input == null) return { error: '缺少 CHANGES' }
  if (typeof input === 'object' && !Array.isArray(input)) {
    return { changes: input as ChapterChanges }
  }
  if (typeof input !== 'string') return { error: 'CHANGES 类型无效' }
  let raw = input.trim()
  const sep = raw.indexOf('---CHANGES---')
  if (sep >= 0) {
    raw = raw.slice(sep + '---CHANGES---'.length).trim()
  }
  // 去掉可能的 markdown fence
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  try {
    const obj = JSON.parse(raw) as ChapterChanges
    return { changes: obj }
  } catch (e) {
    return { error: `CHANGES JSON 解析失败: ${e instanceof Error ? e.message : String(e)}` }
  }
}

function hasAnyChange(c: ChapterChanges): boolean {
  return Boolean(
    (c.character_state && c.character_state.length) ||
      (c.conflict_progress && c.conflict_progress.length) ||
      (c.plot_nodes && c.plot_nodes.length) ||
      (c.foreshadowing && c.foreshadowing.length) ||
      (c.location_state && c.location_state.length) ||
      (c.faction_state && c.faction_state.length) ||
      c.time_advance ||
      (c.character_move && c.character_move.length) ||
      (c.item_transfer && c.item_transfer.length) ||
      (c.secret_reveal && c.secret_reveal.length) ||
      (c.oath_change && c.oath_change.length) ||
      (c.deadline_change && c.deadline_change.length) ||
      (c.relation_change && c.relation_change.length) ||
      c.chapter_summary
  )
}

/**
 * 六道生成门禁（对齐天命 README 语义，实现为可落地的启发式 + 硬校验）
 * 1 协议解析 2 引用校验 3 一致性 4 未知实体 5 描写一致性 6 蓝图出场
 */
export function runChapterGates(input: {
  body: string
  changesInput: unknown
  blueprint?: ChapterBlueprint | null
  snapshot: FactSnapshot
  allowNewCharacters?: boolean
  chapterId?: string
  /** 缺省读 AppConfig.strictTimelineGate */
  strictTimelineGate?: boolean
}): GateReport {
  const issues: GateIssue[] = []
  const body = input.body ?? ''

  // Gate 1 — 协议解析
  const parsed = parseChangesFromMixed(input.changesInput)
  if (parsed.error || !parsed.changes) {
    issues.push({
      gate: 1,
      level: 'error',
      code: 'PROTOCOL_PARSE',
      message: parsed.error ?? 'CHANGES 为空',
      hint: defaultGateHint('PROTOCOL_PARSE')
    })
    return { ok: false, issues, unknownEntities: [] }
  }
  const changes = parsed.changes
  if (!hasAnyChange(changes)) {
    issues.push({
      gate: 1,
      level: 'error',
      code: 'PROTOCOL_EMPTY',
      message: 'CHANGES 至少包含一类变更或 chapter_summary'
    })
  }
  if (!body.trim() || body.trim().length < 80) {
    issues.push({
      gate: 1,
      level: 'error',
      code: 'BODY_TOO_SHORT',
      message: '正文过短（至少约 80 字），拒绝落地'
    })
  } else {
    // 字数硬合同：读配置；min 不低于 80，max=0 不限
    const cfgWords = getConfigInternal()
    const minW = Math.max(80, Number(cfgWords.chapterWordsMin) || 1500)
    const maxW = Math.max(0, Number(cfgWords.chapterWordsMax) || 0)
    const nChars = body.trim().length
    if (nChars < minW) {
      issues.push({
        gate: 1,
        level: 'error',
        code: 'BODY_TOO_SHORT',
        message: `正文 ${nChars} 字 < 合同下限 ${minW} 字，拒绝落地`,
        hint: `扩写至至少 ${minW} 字（可 Settings.chapterWordsMin 调整）；补冲突/对话/感官细节，勿注水`
      })
    } else if (maxW > 0 && nChars > maxW) {
      issues.push({
        gate: 1,
        level: 'error',
        code: 'BODY_TOO_LONG',
        message: `正文 ${nChars} 字 > 合同上限 ${maxW} 字，拒绝落地`,
        hint: '局部删改压缩（edit），勿反复整章重抽；可调 Settings.chapterWordsMax，0=不限'
      })
    }
  }
  if (!changes.chapter_summary?.trim()) {
    issues.push({
      gate: 1,
      level: 'warning',
      code: 'MISSING_CHAPTER_SUMMARY',
      message: '建议填写 chapter_summary，便于 5000 章级分层记忆'
    })
  }

  // Gate 2 — 引用校验（角色类 id 应在卡/快照中，或明确为新角色）
  const registered = new Set([
    ...listRegisteredCharacterIds(),
    ...Object.keys(input.snapshot.characters)
  ])
  const settings = new Set([
    ...listRegisteredSettingIds(),
    ...Object.keys(input.snapshot.locations),
    ...Object.keys(input.snapshot.factions),
    ...Object.keys(input.snapshot.locationTraits)
  ])
  for (const ch of changes.character_state ?? []) {
    if (!registered.has(ch.id) && !input.allowNewCharacters) {
      issues.push({
        gate: 2,
        level: 'warning',
        code: 'UNKNOWN_CHARACTER_REF',
        message: `CHANGES 引用未登记角色 id=${ch.id}（建议先 upsert_character）`
      })
    }
  }
  for (const m of changes.character_move ?? []) {
    if (!registered.has(m.id) && !input.snapshot.characters[m.id]) {
      issues.push({
        gate: 2,
        level: 'warning',
        code: 'UNKNOWN_MOVE_REF',
        message: `角色移动引用未知 id=${m.id}`
      })
    }
  }
  for (const loc of changes.location_state ?? []) {
    if (!settings.has(loc.id) && !input.snapshot.locations[loc.id]) {
      issues.push({
        gate: 2,
        level: 'warning',
        code: 'UNKNOWN_LOCATION_REF',
        message: `地点状态引用未登记 id=${loc.id}`
      })
    }
  }

  // Gate 3 — 一致性：硬约束关键词冲突 + 伏笔 payoff 需已存在
  for (const rule of input.snapshot.hardRules) {
    const key = rule.replace(/[「」""]/g, '').slice(0, 24)
    // 若 CHANGES 明确 add_abilities 命中「不可」类硬约束，报 warning
    if (/不可|禁止|不能|严禁/.test(rule)) {
      for (const ch of changes.character_state ?? []) {
        for (const ab of ch.add_abilities ?? []) {
          if (rule.includes(ab) || ab.includes(key.slice(0, 6))) {
            issues.push({
              gate: 3,
              level: 'error',
              code: 'HARD_RULE_CONFLICT',
              message: `能力「${ab}」可能违反硬约束：${rule}`
            })
          }
        }
      }
    }
  }
  for (const f of changes.foreshadowing ?? []) {
    if (f.action === 'payoff' && !input.snapshot.foreshadowing[f.id]) {
      issues.push({
        gate: 3,
        level: 'warning',
        code: 'PAYOFF_WITHOUT_SETUP',
        message: `伏笔 payoff 但快照中无 id=${f.id}（可同章 setup+payoff 则忽略）`
      })
    }
  }

  // Gate 3b — 长篇防爆坑：逾期伏笔未处理 + 单章新开过多（阈值见 policy）
  const curN = (() => {
    const id = input.chapterId ?? input.snapshot.lastChapterId ?? ''
    const m = id.match(/(\d+)/)
    return m ? parseInt(m[1], 10) : 0
  })()
  if (curN > 0) {
    const overdue = Object.values(input.snapshot.foreshadowing).filter((f) =>
      isForeshadowOverdue(f, curN)
    )
    const handled = new Set(
      (changes.foreshadowing ?? [])
        .filter((x) => x.action === 'payoff' || x.action === 'advance')
        .map((x) => x.id)
    )
    const ignored = overdue.filter((f) => !handled.has(f.id))
    if (ignored.length >= OVERDUE_IGNORE_ERROR_AT) {
      issues.push({
        gate: 3,
        level: 'error',
        code: 'TOO_MANY_OVERDUE_PITS',
        message: `逾期未推进伏笔≥${OVERDUE_IGNORE_ERROR_AT}（${ignored
          .slice(0, 5)
          .map((f) => f.id)
          .join('、')}）。本章 CHANGES.foreshadowing 须 advance/payoff 至少部分逾期坑`
      })
    } else if (ignored.length > 0) {
      issues.push({
        gate: 3,
        level: 'warning',
        code: 'OVERDUE_FORESHADOW',
        message: `存在逾期伏笔：${ignored.map((f) => f.id).join('、')}，建议本章推进或回收`
      })
    }
  }
  const newSetups = (changes.foreshadowing ?? []).filter((f) => f.action === 'setup').length
  if (newSetups > NEW_SETUP_ERROR) {
    issues.push({
      gate: 3,
      level: 'error',
      code: 'TOO_MANY_NEW_PITS',
      message: `单章新埋伏笔 ${newSetups}>${NEW_SETUP_ERROR}，长篇易爆坑跑偏；请合并或延后`
    })
  } else if (newSetups > NEW_SETUP_WARN) {
    issues.push({
      gate: 3,
      level: 'warning',
      code: 'MANY_NEW_PITS',
      message: `单章新埋伏笔 ${newSetups} 个，注意与主线焦点一致`
    })
  }

  // Gate 3c — 时间线：strictTimelineGate 时缺 time_advance 升为 error
  {
    const strictTl =
      input.strictTimelineGate !== undefined
        ? Boolean(input.strictTimelineGate)
        : getConfigInternal().strictTimelineGate !== false
    const ta = changes.time_advance
    const hasAny =
      ta &&
      Boolean(
        (ta.period && String(ta.period).trim()) ||
          (ta.elapsed && String(ta.elapsed).trim()) ||
          (ta.event && String(ta.event).trim())
      )
    if (!hasAny) {
      issues.push({
        gate: 3,
        level: strictTl ? 'error' : 'warning',
        code: 'MISSING_TIME_ADVANCE',
        message:
          'CHANGES 缺少 time_advance（period/elapsed/event 至少一项）。全书时间线需每章标注，可用「即时/数小时/数日…」',
        hint: '在 CHANGES 中补 time_advance，例如 { period: "数日", elapsed: "约三天", event: "本章关键事件一句话" }，无需重写全文'
      })
    } else if (ta && !String(ta.period ?? '').trim() && !String(ta.elapsed ?? '').trim()) {
      issues.push({
        gate: 3,
        level: strictTl ? 'error' : 'warning',
        code: 'TIME_ADVANCE_NO_SPAN',
        message: 'time_advance 仅有 event、未标时间跨度（period 或 elapsed），年表难串联',
        hint: '补 period 或 elapsed 之一（即时/数小时/数日/数月…）'
      })
    }
  }

  // Gate 3d — 关系族谱：血缘冲突（若有 relation 模块）
  try {
    // 延迟 require 避免循环；用动态 import 同步侧用已导出函数
    const { loadRelationGraph, applyRelationChanges, validateRelationGraph } =
      require('./relations') as typeof import('./relations')
    let g = loadRelationGraph()
    if (changes.relation_change?.length) {
      g = applyRelationChanges(g, changes.relation_change, input.chapterId ?? 'draft')
    }
    for (const msg of validateRelationGraph(g)) {
      issues.push({
        gate: 3,
        level: 'error',
        code: 'RELATION_BLOOD_CONFLICT',
        message: msg
      })
    }
  } catch {
    /* relations 不可用时跳过 */
  }

  // Gate 4 — 未知实体（正文候选名 vs 已登记）
  const knownNames = new Set<string>()
  for (const id of registered) {
    knownNames.add(id)
    const c = input.snapshot.characters[id]
    if (c?.name) knownNames.add(c.name)
  }
  for (const [id, c] of Object.entries(input.snapshot.characters)) {
    knownNames.add(id)
    if (c.name) knownNames.add(c.name)
  }
  // 本章 CHANGES 中声明的角色视为已登记
  for (const ch of changes.character_state ?? []) {
    knownNames.add(ch.id)
    if (ch.name) knownNames.add(ch.name)
  }
  const candidates = extractCandidateEntities(body)
  const unknown = candidates.filter((n) => {
    if (knownNames.has(n)) return false
    // 若某 known 是子串或相等
    for (const k of knownNames) {
      if (k.length >= 2 && (n.includes(k) || k.includes(n))) return false
    }
    return true
  })
  // 限制未知列表长度
  const unknownTop = unknown.slice(0, 40)
  const noChangeRecord = unknownTop.filter((n) => {
    // 无 CHANGES 记录的视为龙套
    const inChanges = (changes.character_state ?? []).some(
      (c) => c.id === n || c.name === n || (c.last_event ?? '').includes(n)
    )
    return !inChanges
  })
  if (unknownTop.length > 5) {
    issues.push({
      gate: 4,
      level: 'error',
      code: 'TOO_MANY_UNKNOWN_ENTITIES',
      message: `正文疑似未登记实体过多(${unknownTop.length}>5)：${unknownTop.slice(0, 8).join('、')}…`
    })
  } else if (noChangeRecord.length > 3) {
    issues.push({
      gate: 4,
      level: 'error',
      code: 'TOO_MANY_EXTRAS',
      message: `无 CHANGES 记录的龙套过多(${noChangeRecord.length}>3)：${noChangeRecord.slice(0, 6).join('、')}`
    })
  } else if (unknownTop.length > 0) {
    issues.push({
      gate: 4,
      level: 'warning',
      code: 'UNKNOWN_ENTITIES',
      message: `疑似未登记实体：${unknownTop.join('、')}`
    })
  }

  // Gate 5 — 描写一致性（发色/瞳色）
  for (const [id, c] of Object.entries(input.snapshot.characters)) {
    const name = c.name ?? id
    if (!body.includes(name) && !body.includes(id)) continue
    const hair = c.appearance?.hair
    const eyes = c.appearance?.eyes
    if (hair && /发|头发|银发|黑发|白发|金发|红发|蓝发/.test(body)) {
      // 正文提到发色词但未出现档案发色，且出现了其它典型色
      const colors = ['黑', '白', '银', '金', '红', '蓝', '绿', '紫', '棕', '灰']
      const other = colors.find((col) => body.includes(col + '发') && !hair.includes(col))
      if (other && !body.includes(hair)) {
        issues.push({
          gate: 5,
          level: 'warning',
          code: 'HAIR_MISMATCH',
          message: `角色 ${name} 档案发色「${hair}」，正文疑似写到「${other}发」`
        })
      }
    }
    if (eyes && /瞳|眼眸|眸子|眼睛/.test(body)) {
      const colors = ['黑', '白', '银', '金', '红', '蓝', '绿', '紫', '棕', '灰']
      const other = colors.find(
        (col) =>
          (body.includes(col + '瞳') || body.includes(col + '眸') || body.includes(col + '眼')) &&
          !eyes.includes(col)
      )
      if (other && !body.includes(eyes)) {
        issues.push({
          gate: 5,
          level: 'warning',
          code: 'EYES_MISMATCH',
          message: `角色 ${name} 档案瞳色「${eyes}」，正文疑似冲突色「${other}」`
        })
      }
    }
  }

  // Gate 6 — 蓝图出场
  const bp = input.blueprint
  if (bp) {
    const must = [...(bp.cast ?? []), ...(bp.factions ?? []), ...(bp.locations ?? [])].filter(Boolean)
    const missing: string[] = []
    for (const ent of must) {
      if (!body.includes(ent)) {
        // 尝试快照 name
        const char = input.snapshot.characters[ent]
        if (char?.name && body.includes(char.name)) continue
        missing.push(ent)
      }
    }
    if (missing.length > 0) {
      const ratio = missing.length / Math.max(must.length, 1)
      issues.push({
        gate: 6,
        level: ratio > 0.5 ? 'error' : 'warning',
        code: 'BLUEPRINT_CAST_MISSING',
        message: `蓝图指定实体未在正文出现：${missing.join('、')}`
      })
    }
    if (bp.pov) {
      const povName = input.snapshot.characters[bp.pov]?.name ?? bp.pov
      const re = new RegExp(povName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')
      const count = (body.match(re) ?? []).length
      if (count <= 1) {
        issues.push({
          gate: 6,
          level: 'warning',
          code: 'POV_WEAK',
          message: `视角角色「${povName}」仅出现 ${count} 次，叙事力度可能不足`
        })
      }
    }
  }

  // Gate 7 — 文风偏离（仅 warning，不挡落地）
  try {
    const hints = loadStyleHints()
    if (hints.hasProfile) {
      if (hints.avgSentenceHint) {
        const sents = body.split(/[。！？!?]+/).filter((x) => x.trim().length > 1)
        if (sents.length >= 5) {
          const avg = sents.reduce((a, x) => a + x.trim().length, 0) / sents.length
          const diff = Math.abs(avg - hints.avgSentenceHint)
          if (diff > 14) {
            issues.push({
              gate: 5,
              level: 'warning',
              code: 'STYLE_SENTENCE_LEN',
              message: `平均句长≈${avg.toFixed(1)}，文风目标≈${hints.avgSentenceHint}，偏离较大`
            })
          }
        }
      }
      const overused = hints.clichés.filter((c) => {
        const esc = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return (body.match(new RegExp(esc, 'g')) ?? []).length > 2
      })
      if (overused.length) {
        issues.push({
          gate: 5,
          level: 'warning',
          code: 'STYLE_CLICHE',
          message: `文风忌词过频：${overused.slice(0, 5).join('、')}`
        })
      }
    }
  } catch {
    /* style 不可用时跳过 */
  }

  // 为无 hint 的 issue 补默认修复提示（repair 环用）
  for (const i of issues) {
    if (i.hint) continue
    i.hint = defaultGateHint(i.code)
  }

  const hasError = issues.some((i) => i.level === 'error')
  return {
    ok: !hasError,
    issues,
    unknownEntities: unknownTop,
    parsedChanges: changes
  }
}

function defaultGateHint(code: string): string | undefined {
  const map: Record<string, string> = {
    PROTOCOL_PARSE: '修正 CHANGES 为合法 JSON（可先输出 ---CHANGES--- 再跟 JSON 对象）',
    PROTOCOL_EMPTY: 'CHANGES 至少填 chapter_summary，或任一类状态变更',
    BODY_TOO_SHORT: '正文扩写至 Settings.chapterWordsMin（默认 1500；底线 80）',
    BODY_TOO_LONG: '压缩正文至 chapterWordsMax 以内，优先局部 edit',
    MISSING_CHAPTER_SUMMARY: '补 CHANGES.chapter_summary（2～4 句）',
    UNKNOWN_CHARACTER_REF: '先 upsert_character 登记 id，或 allow_new_characters + character_state 声明',
    HARD_RULE_CONFLICT: '删除/改写违规能力描写，或先经 lore 修订 hard_rules（禁止静默推翻）',
    TOO_MANY_OVERDUE_PITS: '对本批逾期 id 在 foreshadowing 中 action=advance 或 payoff',
    TOO_MANY_NEW_PITS: '减少 setup，合并伏笔或延后到后续章',
    RELATION_BLOOD_CONFLICT: '用 genealogy upsert_relation 修正冲突边，或改 relation_change',
    TOO_MANY_UNKNOWN_ENTITIES: '删减龙套名 / 用已有角色名 / 在 character_state 登记本章新人',
    TOO_MANY_EXTRAS: '龙套写入 character_state 或改为称呼泛化（「那名侍卫」）',
    BLUEPRINT_CAST_MISSING: '正文补出场蓝图实体，或修订蓝图 cast（勿 force）',
    HAIR_MISMATCH: '统一为角色卡发色，或更新 character appearance 后再写',
    EYES_MISMATCH: '统一为角色卡瞳色'
  }
  return map[code]
}

export function formatGateReport(report: GateReport): string {
  const lines = [
    report.ok ? '✅ 门禁通过' : '❌ 门禁未通过（存在 error）',
    `问题数: ${report.issues.length}`,
    ...report.issues.map((i) => {
      const base = `- [门${i.gate}|${i.level}] ${i.code}: ${i.message}`
      return i.hint ? `${base}\n  → 修法: ${i.hint}` : base
    })
  ]
  if (report.unknownEntities.length) {
    lines.push(`未知实体候选: ${report.unknownEntities.join('、')}`)
  }
  return lines.join('\n')
}

/** 结构化 issues 供 BookRunner repair 注入 */
export function serializeGateIssues(report: GateReport): string {
  return JSON.stringify(
    {
      ok: report.ok,
      issues: report.issues.map((i) => ({
        gate: i.gate,
        level: i.level,
        code: i.code,
        message: i.message,
        hint: i.hint
      })),
      unknownEntities: report.unknownEntities
    },
    null,
    2
  )
}