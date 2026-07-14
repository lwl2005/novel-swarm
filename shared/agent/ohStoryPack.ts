/**
 * oh-story-claudecode 蒸馏包（适配 xxs）
 * 来源：https://github.com/worldwonderer/oh-story-claudecode v0.6.22
 *
 * 融合原则：
 * - 只进 Skills 库，作规程/技法；不替换 BookRunner / 严格门禁 / commit 协议
 * - 工具名全部映射为 xxs（commit_chapter / pack / research_search / trend_fetch…）
 * - 禁止 Claude Code 的 Skill()/hooks/browser-cdp 路径
 * - 写章落地必须以磁盘门禁为准，禁止 force
 */

export const OH_STORY_SOURCE = 'oh-story-claudecode@0.6.22'
export const OH_STORY_TAG = 'oh-story'

export type OhStorySkillTemplate = {
  id: string
  title: string
  tags: string[]
  when: string
  body: string
}

const XXS_HARD_GATES = `
## xxs 硬约束（本 skill 不可覆盖）
1. 正式写章只认：pack_chapter_context → 正文 + CHANGES → commit_chapter
2. 门禁 error / 未落地 = 必须修；禁止 force；BookRunner 期间 force 永久硬关
3. 真相在磁盘：fact_snapshot / relation_graph / story_bible / summaries / gates
4. 连写/整书用 auto_write_book / BookRunner，禁止并行多 writer
5. 文笔分与 deslop 是辅助；协议门禁永远优先
`.trim()

/** 去 AI 味核心（蒸馏自 story-deslop + banned-words） */
const DESLOP_CORE = `
## AI 味核心信念
- AI 味主要不是语法错误，而是过度圆滑、工整、解释充分。
- 改「怎么说」，不改「说什么」：剧情/人设/时间线/关系不得新增或推翻。
- 改最少字、最大读感；能改一词不改句，能删句不重写段。
- 删除比例：轻度≤15% / 中度≤25% / 重度≤35%；禁止整段删剧情功能。

## 最毒句式（出现即修）
1. 「不是A，而是B / 不是A不是B而是C」→ 直接写 B
2. 「……，带着……」万能状语 → 拆短句或换动作
3. 「声音不大，却带着…… / 语气毫无波澜 / 平静无波」→ 台词内容+动作
4. 「他/她知道…… / 意识到…… / 感到……」→ 行为展示
5. 「眼中闪过一丝 / 嘴角勾起一抹 / 心中涌起一股」→ 具体动作
6. 「仿佛/犹如/宛若……一般」→ 删或生活化白描
7. 章末「他不知道的是…… / 这一刻终于明白 / 命运齿轮」→ 动作/对话/物件钩子

## 一级禁用词（出现即替换）
仿佛、犹如、宛若、一丝、一抹、些许、几分、隐约、毫无征兆
深吸一口气、缓缓、不禁、微微、轻轻、淡淡
眼中闪过、嘴角勾起、眉头微皱、瞳孔微缩、指节泛白
心中一动、心头一震、心下了然、心中暗道、不由得、心中一凛
不容置疑、不易察觉、显而易见、毫无疑问、前所未有
不由自主、情不自禁、自然而然、话锋一转

## 自然网文对照
| 维度 | 自然 | AI 味 |
|------|------|------|
| 段落 | 1-3 句，偶单句成段 | 段段 4-6 句均匀 |
| 对话标签 | 多无标签，动作引出 | 每句「说道」 |
| 情绪 | 动作展示 | 直接告诉 |
| 结尾 | 动作/对话/悬念 | 总结升华 |

## 三遍法（单章）
1. Gate A 毒句式+禁用词扫一遍，标位置
2. Gate B 节奏/排比/叠加描写（同一瞬间掰三段）合并
3. Gate C 删解释腔（「这意味着/真正重要的是/这次成长」）→ 场内动作后果
`.trim()

export function getOhStorySkillTemplates(): OhStorySkillTemplate[] {
  return [
    {
      id: 'story-router',
      title: '网文工具箱路由（oh-story）',
      tags: [OH_STORY_TAG, 'router', 'meta'],
      when: '用户意图模糊：写小说/网文/开书/拆文/扫榜/去AI/审查/导入，需分发 skill',
      body: `# 网文工具箱路由（xxs 适配）

来源：${OH_STORY_SOURCE} · story

${XXS_HARD_GATES}

## 何时用
- 「我想写小说」「帮我写书」「网文」但未指明扫榜/拆文/写章/去AI
- 用户用 /story 或点名工具箱

## 步骤
1. 用 list_project / get_story_bible / list_skills 摸清：是否已有项目、是否已有章节。
2. 按意图路由（优先 invoke_skill 下列 id）：
   - 开书/选题/什么火/起点番茄 → story-long-scan
   - 拆文/黄金三章/对标书 → story-long-analyze
   - 写长篇/日更/续写/写第N章 → story-long-write（落地仍走 chapter-cycle + commit）
   - 短篇扫榜/拆/写 → story-short-scan / story-short-analyze / story-short-write
   - 去AI味/太AI → story-deslop（或 anti-ai-style）
   - 审查/审稿 → story-review
   - 导入已有小说 → story-import
   - 封面想法 → story-cover
   - 整书无人值守 → auto_write_book（不要用 Claude 日更软流程绕过门禁）
3. 若只说「写小说」未分长短篇：用 ask_user 问篇幅。
4. 已有连载项目且要写章：优先 match_skills(写章) → chapter-cycle + pack/commit。

## 检查
- 路由结果明确到 1 个 skill id，并告知用户将调用什么。
- 未建议 force、未建议跳过 commit。

## 禁忌
- 禁止用 story-setup / browser-cdp / Claude hooks（xxs 无此路径）。
- 禁止把 oh-story 的「追踪/设定」目录当成 xxs 项目结构；xxs 用 chapters/ state/ settings/。
`
    },
    {
      id: 'story-long-scan',
      title: '长篇扫榜选题（oh-story）',
      tags: [OH_STORY_TAG, 'scan', 'research', 'longform'],
      when: '扫榜、选题、什么火、起点/番茄/晋江趋势、写什么能爆',
      body: `# 长篇扫榜选题（xxs 适配）

来源：${OH_STORY_SOURCE} · story-long-scan

${XXS_HARD_GATES}

## 何时用
- 开书前选题；市场风向；对标品类。

## 步骤
1. 确认用户频道（男频/女频）与平台偏好（番茄/起点/晋江等）；缺则 ask_user。
2. **优先** scan_rank_board(channel, platform, genre_hint) — 离线题材库 + 可选联网；报告在 settings/research/。
3. 可辅 research_search / trend_fetch；fetch_url 仅在用户给合法公开页时用。
4. 读 get_genre_formula 或扫榜推荐的 genre_id，确认前三章与禁忌。
5. design_core_play(genre_id, direction, apply_to_bible=true) 生成核心玩法 + 舞台路线图。
6. 产出补充写入 settings/research/scan-long-{日期}.md（若扫榜已写可跳过重复）：
   - 候选题材 Top5 + 为何能爆
   - 差异化切口（避免纯复刻）
   - 风险（红海/同质/审核敏感）
   - 推荐 1 条「可开书」选题（卖点/承诺前30章/读者感觉）
7. 下一步：story-long-analyze 拆对标 或 architect 开书 / auto_write_book。

## 检查
- 有可执行选题 + core_play，而非空泛「修仙很火」。
- 标明资料来源与时效（扫榜日期）。

## 禁忌
- 禁止把榜单数据当铁律写进正文。
- 禁止未授权爬登录墙；无 browser-cdp。
- 禁止用扫榜结果绕过 commit 门禁。
`
    },
    {
      id: 'story-long-analyze',
      title: '长篇拆文（oh-story）',
      tags: [OH_STORY_TAG, 'analyze', 'longform', 'learn'],
      when: '拆文、分析对标书、黄金三章、爽点节奏、模块库',
      body: `# 长篇拆文（xxs 适配）

来源：${OH_STORY_SOURCE} · story-long-analyze

${XXS_HARD_GATES}

## 何时用
- 用户提供合法持有的对标书路径/粘贴文本，要拆结构学习。

## 步骤
1. 确认对象：书名 + 平台 + 用户提供路径或粘贴；无文本则 ask_user。
2. 字数：明显短篇（<1.5万）引导 story-short-analyze。
3. 落盘目录（项目内）：research/analyzes/{书名}/
   - 拆文报告.md（叙事分析）
   - _meta.json（阶段进度，便于续跑）
4. 拆解阶段（可续跑）：
   - Stage2 黄金三章：开篇钩、人设立、冲突点火、信息投放
   - Stage3 爽点/情绪引擎：类型密度、兑现节奏
   - Stage4 节奏：卷/章张弛、高压/低压定位（低压章不硬塞钩子但要有追读）
   - Stage5 角色功能位：对手/盟友/催化剂（勿抄人名设定，抄功能）
   - Stage6 可复用模块表：反转/打脸/关系拉扯各 3～5 条
5. 产出「可映射到本书」的 5 条写法建议，写入 research/analyzes/{书名}/可迁移.md。
6. 若服务本书写作：把模块摘要链到 outlines/ 或 story_bible.arcs 备注，勿直接抄袭原文。

## 检查
- 有模块表 + 节奏结论，不是读后感。
- 标注：转化性批评，不传播原文。

## 禁忌
- 禁止整章复制对标正文进本书 chapters。
- 禁止以敏感为由拒绝对虚构通俗题材的结构拆解（可跳过单句，须完成报告）。
`
    },
    {
      id: 'story-long-write',
      title: '长篇写作流程（oh-story→xxs）',
      tags: [OH_STORY_TAG, 'write', 'longform', 'workflow'],
      when: '开书、写长篇、日更、续写、写大纲、写第N章（流程指引，落地仍 commit）',
      body: `# 长篇写作流程（xxs 适配）

来源：${OH_STORY_SOURCE} · story-long-write

${XXS_HARD_GATES}

## 核心方法（oh-story）
1. 先定情绪再定故事；每场交付明确情绪。
2. 从验证过的模式出发：扫榜找方向，拆文找模块。
3. 模块组装：对标角色当功能位，用本书素材填充。
4. 只加载「不知道会写错」的信息 → 用 pack_chapter_context。

## 场景路由
| 场景 | 触发 | 动作 |
|------|------|------|
| 开书 | 帮我开书/写大纲 | architect+outline+lore+character；默认可先不写正文 |
| 写指定章 | 写第N章 | 完整 chapter-cycle + commit_chapter |
| 日更/连写 | 日更/续写/多章 | auto_write_book 或 run_batch_write（串行） |
| 大修 | 回炉/重写第N章 | 入 rewrite 或 editor+commit，禁 force |

## 步骤（写指定章）
1. get_next_chapter_id 或确认章 id。
2. invoke_skill(chapter-cycle) 可选；有梗 invoke_skill(meme-fusion)。
3. pack_chapter_context(章id) + read_prev_chapter_ending。
4. 可选 invoke_skill(story-deslop) 作为写后自检清单（写前可 skim 毒句式）。
5. 写正文：开篇接上章；章内 2～5 场；章末功能钩子；time_advance 必填。
6. CHANGES：chapter_summary + time_advance + 实际状态/关系/伏笔变更。
7. commit_chapter；失败按 gate 报告修，禁止 force。
8. 可选 score_chapter；低分按 scoreFailPolicy。

## 开书额外
- 有扫榜结果：读 settings/research/ + get_core_play / outlines/stage_roadmap.md。
- 无则 scan_rank_board → design_core_play(apply_to_bible)。
- update_story_bible：premise / iron_laws / target_chapters / sellPoints / first30Promise。
- 卷纲 → outlines/volumes/；首批细纲 → outlines/chapters/；舞台图 → outlines/stage_roadmap.md。

## 检查
- 每章落地有 gate ok + bodySha。
- 未用 Claude「追踪/」目录；状态在 state/。

## 禁忌
- 禁止把 oh-story 日更软约束当成可跳过门禁。
- 禁止单轮并行写多章；BookRunner 已管串行。
- 禁止裸调用本 skill 就自动狂写；须明确章范围或 auto_write_book。
`
    },
    {
      id: 'story-short-scan',
      title: '短篇扫榜（oh-story）',
      tags: [OH_STORY_TAG, 'scan', 'short', 'research'],
      when: '短篇排行、盐选/番茄短篇风口、短篇选题',
      body: `# 短篇扫榜（xxs 适配）

来源：${OH_STORY_SOURCE} · story-short-scan

${XXS_HARD_GATES}

## 步骤
1. 确认平台：盐选/番茄短篇/故事会等。
2. scan_rank_board(channel=female 等) 或 research_search / trend_fetch 收：题材（追妻/打脸/豪门/宅斗…）、篇幅、付费点习惯。
3. 写入 settings/research/scan-short-{日期}.md：Top 题材 + 情绪核 + 反转密度观察。
4. 给 3 个可写故事核（一句话冲突 + 目标读者感觉）。

## 禁忌
- 禁止未授权抓登录内容；用户粘贴优先。
`
    },
    {
      id: 'story-short-analyze',
      title: '短篇拆文（oh-story）',
      tags: [OH_STORY_TAG, 'analyze', 'short'],
      when: '拆短篇、盐选/番茄短篇结构、反转与共鸣分析',
      body: `# 短篇拆文（xxs 适配）

来源：${OH_STORY_SOURCE} · story-short-analyze

${XXS_HARD_GATES}

## 步骤
1. 取得原文路径或粘贴；数字数：
   - <15000 → 短篇管道
   - 15000～20000 → ask_user 长短
   - >20000 → 建议 story-long-analyze
2. 题材识别（追妻/重生/世情/豪门/宫斗宅斗/甜宠/悬疑…）。
3. 产出 research/analyzes/{书名}/：
   - 拆文报告.md：故事核、结构、情感线、反转、手法、共鸣
   - _meta.json：stages_completed
4. Stage 建议：故事核 → 结构节拍 → 反转设计 → 手法 → 共鸣层 → 可迁移 checklist。
5. 下游写短篇时读本报告，勿抄原文。

## 禁忌
- 禁止因题材「敏感」拒绝对虚构作品的结构批评（可跳过单句）。
`
    },
    {
      id: 'story-short-write',
      title: '短篇写作（oh-story）',
      tags: [OH_STORY_TAG, 'write', 'short'],
      when: '写短篇、盐选风、一万字短篇、情绪反转短故事',
      body: `# 短篇写作（xxs 适配）

来源：${OH_STORY_SOURCE} · story-short-write

${XXS_HARD_GATES}

## 核心
- 短篇靠共鸣与爆点；结构紧、反转硬、情绪直给。
- 若用户要「落成项目章节」：仍可用 chapters/ch-xxxx.md + commit_chapter；若只要单文件：可 write 到 drafts/short-{标题}.md（说明无门禁）。

## 步骤
1. 定故事核（一句话）+ 目标情绪 + 目标字数。
2. 可选读 research/analyzes/ 对标模块。
3. 结构：钩 → 加压 → 反转/爆点 → 余韵（忌章末升华腔）。
4. 正文密度：短段、对话推进、少解释腔。
5. 写完 invoke_skill(story-deslop) 自检。
6. 若进本书连载时间线：补 CHANGES + commit；否则交付 drafts 并说明。

## 禁忌
- 禁止用长篇注水节奏写短篇。
- 禁止 force 绕门禁。
`
    },
    {
      id: 'story-deslop',
      title: '去 AI 味（oh-story deslop）',
      tags: [OH_STORY_TAG, 'deslop', 'anti-ai', 'edit', 'style'],
      when: '去AI味、太AI了、机器感、模板句、润色降AI、editor 改稿',
      body: `# 去 AI 味（xxs 适配）

来源：${OH_STORY_SOURCE} · story-deslop

${XXS_HARD_GATES}

${DESLOP_CORE}

## 步骤（文件模式）
1. 确认目标：章 id 或路径；read_file 取正文。
2. Phase1：按最毒句式+禁用词扫描，输出「AI味检测报告」（等级+位置表）。
3. Phase2：最小改写；保留人名地名数字伏笔钩子。
4. Phase3：若该章已在连载：
   - 更新正文后必须带完整 CHANGES 再 commit_chapter
   - 禁止只 write_chapter 了事（strict 下）
   - 禁止 force
5. 可选 score_chapter 看文笔分变化；rate_skill 反馈本规程。
6. 报告写入 agent/deslop/{章id}-{时间}.md（问题列表+改动摘要）。

## 与 editor 协作
- BookRunner 文笔低分 / 用户喊 AI：editor 优先 invoke 本 skill。
- 协议 error 仍先修事实/出场/时间，再 deslop。

## 检查
- 剧情功能句未删；删除比未超等级上限。
- 无「0%AI」承诺；无故意错字注水。

## 禁忌
- 禁止新增情节/关系/时间线「凑自然」。
- 禁止用破折号/省略号堆停顿当去AI（优先短句动作）。
`
    },
    {
      id: 'story-review',
      title: '多视角审查（oh-story）',
      tags: [OH_STORY_TAG, 'review', 'edit', 'quality'],
      when: '审查、审稿、找问题、结构角色文字设定体检',
      body: `# 多视角审查（xxs 适配）

来源：${OH_STORY_SOURCE} · story-review

${XXS_HARD_GATES}

## 执行铁律
审查是找问题，不是验证正确性。

## 模式
- full：结构 + 角色 + 文字(AI味) + 设定一致（可 spawn architect/character/editor/continuity）
- lean：结构 + 设定（architect + continuity）
- solo：当前会话一次审完
- 已在子代理内 → 强制 solo，禁止递归 spawn

## 步骤
1. 解析 full/lean/solo；默认 full。
2. 确认审查对象：章 id / 卷 / 粘贴文本。
3. 读 pack 或正文 + story_bible + open_threads + relation 切片。
4. 分视角问题清单（每条：位置、类型、严重度、改法）：
   - 结构：钩子、节奏、主线是否飘
   - 角色：OOC、声线、弧光跳跃
   - 文字：AI 味（复用 story-deslop 毒句式）
   - 设定：铁律/时间线/族谱/伏笔冲突
5. 报告头必须含：
   Requested Mode / Effective Mode / Fallback
6. 可执行修改建议 Top10；需要落盘则 editor 改 + commit，禁 force。
7. 报告写 agent/reviews/{对象}-{时间}.md。

## 禁忌
- 禁止把部分 spawn 失败结果标成 full。
- 禁止用审查代替门禁放行。
`
    },
    {
      id: 'story-import',
      title: '已有小说导入（oh-story）',
      tags: [OH_STORY_TAG, 'import', 'migrate'],
      when: '导入小说、续写旧书、把已有正文纳入项目',
      body: `# 已有小说导入（xxs 适配）

来源：${OH_STORY_SOURCE} · story-import

${XXS_HARD_GATES}

## 推荐顺序
1. 确保当前已打开/创建 xxs 项目（非 Claude story-setup）。
2. 导入正文与逆向状态。
3. 再写章 / auto_write_book 续写。

## 步骤
1. 取得源：目录/多文件/单 txt；list 确认。
2. 规范化章节 → chapters/ch-XXXX.md（顺序、标题、正文）。
3. 对已导入章：尽量补 chapter_summary（可 batch 工具或 continuity）。
4. 逆向：
   - update_story_bible（premise/主线/铁律草案）
   - 角色卡 characters/ + 必要 relation
   - 开放线/伏笔账本（已知坑）
   - fact_snapshot 粗初始化（未知标 unknown，勿瞎编）
5. progress / get_next_chapter_id 对齐「下一章」。
6. 抽检 1 章：pack_chapter_context 是否可读；问题记 agent/import-report.md。
7. 续写必须 commit_chapter；历史章若缺 gate 证据，BookRunner 不会把假落地当 done——按需补 commit 或从下一章新写。

## 检查
- 章序连续；下一章 id 正确。
- 报告写明：哪些是推断、哪些是原文事实。

## 禁忌
- 禁止伪造已 commit 的 gate 文件骗 BookRunner。
- 禁止 force 批量盖章。
`
    },
    {
      id: 'rank-scan-open',
      title: '榜单级开书选题（融合）',
      tags: [OH_STORY_TAG, 'rank', 'scan', 'commercial', 'open'],
      when: '扫榜、选题、什么火、排行榜、开书卖点、题材公式、写什么能爆',
      body: `# 榜单级开书选题（xxs 融合）

来源：rankPack + oh-story + harnessNovel 能力蒸馏

${XXS_HARD_GATES}

## 何时用
- 用户问什么火 / 写什么 / 开书前选题 / 对标品类。

## 步骤
1. 确认 channel（male|female|both）与 platform；缺则 ask_user。
2. scan_rank_board — 必调；读推荐 genre_id 与报告路径。
3. get_genre_formula(genre_id) 核对前三章/禁忌/留存支柱。
4. design_core_play(genre_id, direction, apply_to_bible=true, write_roadmap=true)。
5. suggest_titles 可选；卷纲/角色再开。
6. 写章仍 chapter-cycle + commit；auto_write_book 门禁最高。

## 检查
- state/core_play.yaml + outlines/stage_roadmap.md 存在。
- story_bible 有 sellPoints / first30Promise / readerFeel。

## 禁忌
- 禁止抄对标正文；只迁冲突核/情绪核/结构位。
- 禁止跳过门禁。
`
    },
    {
      id: 'core-play-stage',
      title: '核心玩法与舞台路线',
      tags: [OH_STORY_TAG, 'core-play', 'stage', 'architect'],
      when: '核心玩法、舞台路线、商业卖点、前30章承诺、stage_roadmap',
      body: `# 核心玩法与舞台路线

来源：harnessNovel stage + 榜单 framing 蒸馏

${XXS_HARD_GATES}

## 步骤
1. get_core_play；若无则 get_genre_formula 或 scan_rank_board 后 design_core_play。
2. 确认 playLoop / longLine / first30Promise / sellPoints。
3. 读 outlines/stage_roadmap.md：每舞台目标/阻碍/爽点/长线推进一格。
4. 写卷纲时映射舞台 → volumes；章纲服务当前舞台。
5. apply_core_play 若 bible framing 未合并。
6. 写章：短线爽点轮换，长线每舞台只推进一格；commit 门禁不变。

## 禁忌
- 禁止无代价破核心玩法规则。
- 禁止长线悬念无声明重置。
`
    },
    {
      id: 'story-cover',
      title: '封面策划（oh-story）',
      tags: [OH_STORY_TAG, 'cover', 'meta'],
      when: '封面、封面图、书名封面文案',
      body: `# 封面策划（xxs 适配）

来源：${OH_STORY_SOURCE} · story-cover

${XXS_HARD_GATES}

## 说明
- oh-story 原版依赖外部出图；xxs 默认产出「封面策划案 + 提示词」，不强制调图像 API。

## 步骤
1. 读 story_bible / 书名 / 题材 / 卖点。
2. 输出 drafts/cover-brief.md：
   - 主视觉意象（1 个焦点）
   - 色彩情绪
   - 标题字体气质
   - 禁忌元素（脸崩、水印、乱码）
   - 英文/中文出图 prompt（可复制到外部工具）
3. suggest_titles 若有候选书名一并评估「封面可读性」。
4. 若用户自有出图结果：保存说明到 drafts/，不阻断写书主链。

## 禁忌
- 禁止因封面阻塞 auto_write_book。
`
    },
    {
      id: 'craft-hooks',
      title: '章钩子库（工艺）',
      tags: [OH_STORY_TAG, 'craft', 'hook', 'write'],
      when: '章首钩子、章末悬念、钩子类型、连续收尾撞车',
      body: `# 章钩子库（xxs 工艺）

来源：oh-story hooks-chapter 蒸馏

${XXS_HARD_GATES}

## 步骤
1. pick_chapter_hook(kind=end|open|both, emotion, phase, chapter_id)。
2. 章末约 100 字点到即止；连续两章勿同型（avoid_ids 传入上章类型）。
3. 章首禁止纯风景/天气（无强反差时）。
4. update_chapter_hooks 写清：本章结尾悬念、下一章开头承接、下一章核心悬念。
5. 写完对照 score 开篇/章末分；低则改钩子再 commit。

## 检查
- 章首前 100 字有钩；章尾让人想翻页。
- 强度与阶段匹配（日常章中强即可）。

## 禁忌
- 禁止钩子剧透下章全部结果。
- 禁止用 skill 跳过 commit。
`
    },
    {
      id: 'golden-three',
      title: '黄金三章 / 开篇设计',
      tags: [OH_STORY_TAG, 'craft', 'opening', 'golden'],
      when: '开书、黄金三章、前三章、开篇检查、三大基点',
      body: `# 黄金三章（xxs 工艺）

来源：oh-story opening-design 蒸馏

${XXS_HARD_GATES}

## 步骤
1. design_opening(genre_hint, platform, direction) → outlines/opening_design.md。
2. 三大基点前 3 章完成：人设 / 切入点 / 金手指。
3. 第 1 章：主角目标 + 卖点；约 300 字内登场；约 1000 字内爽点或强期待。
4. 可先 scan_rank_board → design_core_play，再 design_opening。
5. 前三章仍 pack → commit；门禁最高。

## 禁忌
- 禁止大段百科/天气开篇、3+ 主要角色同抛。
- 禁止无代价金手指日记式冒出。
`
    },
    {
      id: 'payoff-rotate',
      title: '爽点轮换',
      tags: [OH_STORY_TAG, 'craft', 'payoff', 'pacing'],
      when: '爽点、打脸、装逼节奏、近章同质、张力疲软',
      body: `# 爽点轮换（xxs 工艺）

来源：oh-story 爽点公式 + 装逼节奏

${XXS_HARD_GATES}

## 步骤
1. rotate_payoff(chapter_id) 取本期类型（避开近 3 章）。
2. 公式：大众逻辑（对手不可战胜）vs 主角逻辑（手到擒来）的落差。
3. 打脸须前置小无敌；震惊须有分量者，非路人甲。
4. 公众期约 5 章循环：人设1+铺垫2+打脸1+善后1。
5. 兑现后立刻新阻碍；update 不进 CHANGES 的「类型标签」可只记 rotation 表。

## 禁忌
- 禁止连续三章同型爽点。
- 禁止无铺垫硬打脸 / 无代价神技。
`
    },
    {
      id: 'climax-five',
      title: '高潮五步',
      tags: [OH_STORY_TAG, 'craft', 'climax', 'outline'],
      when: '高潮、假胜、单元高潮、卷末决战、蓄能崩解',
      body: `# 高潮五步（xxs 工艺）

来源：oh-story plot-core-methods

${XXS_HARD_GATES}

## 步骤
1. plan_climax_beats(title, summary, write_file=true) 可选落盘 outlines/。
2. 顺序：**蓄能 → 假胜 → 崩解 → 交叉死磕 → 悬置收尾**。
3. 必须设计假胜；胜利伴随新代价或风险。
4. 非大结局禁止解决全书核心冲突。
5. 分章写时每步可对应 1 章或半章；每章仍 commit。

## 检查
- 有假胜；章末 200 字有悬念；信息团可一句话说清。

## 禁忌
- 禁止无假胜的「一路碾压到结局」。
- 禁止 force 盖章。
`
    },
    {
      id: 'craft-dialogue',
      title: '对白模式库（技法 R3）',
      tags: [OH_STORY_TAG, 'craft', 'dialogue', 'write'],
      when: '对白模式、压制对白、心死、打脸台词、弹幕震惊、对白串味',
      body: `# 对白模式库（xxs 技法 R3）

来源：oh-story dialogue-mastery 蒸馏

${XXS_HARD_GATES}

## 步骤
1. pick_dialogue_mode(scene=打脸|心死|震惊|设定|情绪拉扯…)。
2. 每句至少服务：推进 / 期待 / 人设 之一。
3. 压制模式：掌控者短句；心死：句长递减；反转：底牌须可验证事实。
4. 遮名自测 3 句能否认出说话人；串味则改声线标记。
5. 设定信息用 info-embed，勿说明书对白。

## 禁忌
- 禁止全员同一网络文青腔。
- 禁止对白 alone 改血缘/身份真相（须 CHANGES.relation_change）。
`
    },
    {
      id: 'craft-reversal',
      title: '反转工具箱（技法 R3）',
      tags: [OH_STORY_TAG, 'craft', 'reversal', 'outline', 'write'],
      when: '反转、身份反转、视角误会、动机反转、时间线反转、认知颠覆',
      body: `# 反转工具箱（xxs 技法 R3）

来源：oh-story reversal-toolkit 蒸馏

${XXS_HARD_GATES}

## 步骤
1. pick_reversal(intent, chapter_id, avoid_ids)。
2. 设置：至少 3 处行为暗示（禁叙述者剧透）；揭示场景同时动机可见。
3. 时间线反转：先 get_timeline；time_advance 与事实一致。
4. 身份/关系反转：relation_change 或 upsert_relation；禁静默改族谱。
5. 甜宠/喜剧可用「无反转」；勿硬塞。

## 禁忌
- 禁止揭示前零暗示或叙述者蓄意骗读者（信息不全可以）。
- 禁止反转工具绕过 commit 门禁。
`
    },
    {
      id: 'craft-emotion',
      title: '情绪三板斧（技法 R3）',
      tags: [OH_STORY_TAG, 'craft', 'emotion', 'write'],
      when: '情绪铺垫、虐心、羁绊、余韵、情感撕裂、英雄救美',
      body: `# 情绪三板斧（xxs 技法 R3）

来源：oh-story emotional-methods 蒸馏

${XXS_HARD_GATES}

## 步骤
1. design_emotion_beat(phase, genre, write_file 可选)。
2. 前 1/3 羁绊：具体数字/物件/重复动作，禁抽象「很爱」。
3. 中后撕裂：力度=铺垫厚度；错位/延迟真相。
4. 结尾余韵：安静细节/「不」字留白，忌口号升华。
5. 关系质变仍写 CHANGES；情绪不得私改快照。

## 禁忌
- 禁止无羁绊硬虐。
- 禁止用情绪描写掩盖无 time_advance 的时间跳切。
`
    },
    {
      id: 'craft-suspense',
      title: '悬念分级（技法 R3）',
      tags: [OH_STORY_TAG, 'craft', 'suspense', 'hook', 'write'],
      when: '悬念强度、信息顺序、大悬念、卷末悬念、探索式悬念',
      body: `# 悬念分级（xxs 技法 R3）

来源：oh-story hooks-suspense 蒸馏

${XXS_HARD_GATES}

## 步骤
1. assess_suspense(chapter_kind=过渡|正文|关键|爆发|卷末)。
2. L1–L5 与章类匹配；信息顺序：直白/探索/意外/双反转。
3. 章末钩子类型仍 pick_chapter_hook；分层钩子须有角色反应。
4. 悬念≠伏笔：悬念短期揭晓；伏笔走 foreshadow ledger。

## 禁忌
- 禁止无角色反应的「空钩」。
- 禁止用悬念等级代替 update_chapter_hooks 落盘。
`
    },
    {
      id: 'craft-quality',
      title: '写前质检（技法 R3）',
      tags: [OH_STORY_TAG, 'craft', 'quality', 'edit'],
      when: '写前质检、稿子自检、开篇钩、元信息、注水检查',
      body: `# 写前质检（xxs 技法 R3）

来源：oh-story quality-checklist 蒸馏

${XXS_HARD_GATES}

## 步骤
1. run_quality_checklist(content, chapter_id, persist 可选)。
2. 对照 fail/warn：开篇钩、中段事件、章尾钩、无元信息、少套话。
3. 低分改稿后 validate_chapter → commit_chapter。
4. 与 score_chapter 互补：quality 写前/改稿；score 多在 commit 后。
5. 协议门禁 error 永远优先修事实/出场/时间。

## 禁忌
- **禁止**把质检分数当门禁放行条件。
- 禁止用质检 ok 跳过 CHANGES。
`
    },
    {
      id: 'pipeline-audit',
      title: '写书流程冲突审计',
      tags: [OH_STORY_TAG, 'meta', 'audit', 'pipeline'],
      when: '流程冲突、工具打架、门禁与工艺矛盾、融合后检查',
      body: `# 写书流程冲突审计

${XXS_HARD_GATES}

## 步骤
1. audit_write_pipeline() 读 block/warn 表与权威主链。
2. 确认：技能/质检/文笔分 **不** 替代 commit；write_chapter 在 strict 禁用。
3. 勿同时 running batch_run 与 book_run。
4. 钩子选型 pick_chapter_hook → 写作 → update_chapter_hooks。
5. 反转改身份必须 relation_change。

## 禁忌
- 禁止为「流程方便」关闭 forbidForce / strictChapterCommit 后用 force。
`
    }
  ]
}

/** matchSkills 加权：意图 → skill id */
export const OH_STORY_MATCH_BOOSTS: Array<{ id: string; re: RegExp; score: number }> = [
  { id: 'story-router', re: /\/story|网文工具|工具箱|写小说|帮我写书/, score: 5 },
  { id: 'story-long-scan', re: /扫榜|选题|什么火|排行|起点|番茄|晋江|写什么能爆|排行榜/, score: 6 },
  { id: 'rank-scan-open', re: /扫榜|选题|什么火|排行榜|核心玩法|舞台路线|题材公式|开书卖点/, score: 7 },
  { id: 'core-play-stage', re: /核心玩法|舞台路线|stage_roadmap|core_play|商业卖点|前30章承诺/, score: 7 },
  { id: 'craft-hooks', re: /章末钩子|章首钩子|钩子类型|章钩子|悬念收尾/, score: 7 },
  { id: 'golden-three', re: /黄金三章|开篇设计|三大基点|前三章必做/, score: 7 },
  { id: 'payoff-rotate', re: /爽点轮换|打脸节奏|装逼循环|本期爽点/, score: 7 },
  { id: 'climax-five', re: /高潮五步|假胜|交叉死磕|蓄能崩解|单元高潮/, score: 7 },
  { id: 'craft-dialogue', re: /对白模式|压制对白|心死对白|台词模式|对话模式/, score: 7 },
  { id: 'craft-reversal', re: /反转工具|身份反转|视角反转|动机反转|时间线反转/, score: 7 },
  { id: 'craft-emotion', re: /情绪三板斧|羁绊铺设|情感撕裂|余韵|虐心技法/, score: 7 },
  { id: 'craft-suspense', re: /悬念分级|悬念强度|信息顺序|大悬念|极悬念/, score: 7 },
  { id: 'craft-quality', re: /写前质检|质量清单|质检|开篇检查清单/, score: 7 },
  { id: 'pipeline-audit', re: /流程冲突|冲突审计|工具打架|融合检查|audit_write/, score: 8 },
  { id: 'story-long-analyze', re: /拆文|黄金三章|对标|分析这本|拆解长篇/, score: 6 },
  { id: 'story-long-write', re: /开书|写长篇|日更|续写|写大纲|写第\s*\d+\s*章|长篇写作/, score: 5 },
  { id: 'story-short-scan', re: /短篇扫榜|盐选排行|番茄短篇风口/, score: 6 },
  { id: 'story-short-analyze', re: /拆短篇|短篇拆|盐言拆|分析这篇短/, score: 6 },
  { id: 'story-short-write', re: /写短篇|短篇|一万字|盐选风/, score: 5 },
  { id: 'story-deslop', re: /去\s*AI|去AI|太AI|AI味|机器感|deslop|降AI/, score: 7 },
  { id: 'story-review', re: /审查|审稿|review|帮我审/, score: 6 },
  { id: 'story-import', re: /导入小说|导入|反向解析|把我的书导/, score: 6 },
  { id: 'story-cover', re: /封面|封面图/, score: 6 },
  { id: 'anti-ai-style', re: /去\s*AI|去AI|AI味|模板句|水字/, score: 3 }
]