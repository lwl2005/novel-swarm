/**
 * 桌面/手机共享的核心内置 Skill 模板（不含 oh-story 蒸馏包）。
 * 来源：原 main/services/agent/skills.ts getBuiltinSkillTemplates 的 core 段。
 */

import type { BuiltinSkillTemplate } from './skillsHost'

export function getCoreSkillTemplates(): BuiltinSkillTemplate[] {
  return [
    {
      id: 'chapter-cycle',
      title: '单章正式写闭环',
      tags: ['write', 'continuity'],
      when: '正式写一章正文并落地',
      body: `# 单章正式写闭环

## 何时用
- 用户要求写第 N 章 / 下一章正式正文。

## 步骤
1. get_next_chapter_id 或确认章 id。
2. pack_chapter_context(章id) — 必读分层记忆 + 关系族谱切片 + 快照 + 本期可用梗。
3. read_prev_chapter_ending（非首章）。
4. 可选：match_skills / invoke_skill（style-hook、relation-genealogy、meme-fusion、story-deslop 写后自检）。
5. 写正文：承接上章结尾，章末留钩子；服从铁律与角色状态；梗只故事内改写。
6. 构造 CHANGES（含 chapter_summary；关系变动填 relation_change）。
7. commit_chapter；门禁失败则修订再提交，勿滥用 force。
8. update_chapter_hooks 写清章末悬念与下一章承接。

## 检查
- 门禁无 error。
- 事实快照 / 族谱与正文一致。
- 未无 CHANGES 私改设定。

## 禁忌
- 禁止并行写多章。
- 禁止跳过 pack / commit 直接 write_chapter（strict 时禁用）。
`
    },
    {
      id: 'continuous-write',
      title: '多章串行连写',
      tags: ['write', 'batch'],
      when: '连续写多章',
      body: `# 多章串行连写

## 步骤
1. plan_batch_write(count) 生成章 id 列表。
2. 严格按章序：每章完整 chapter-cycle。
3. 上一章 commit 成功后再开下一章。
4. 每 5 章 get_open_threads，优先推进逾期坑。
5. 可选每 20 章 upgrade_stale_skills（max=3）。

## 禁忌
- 禁止 spawn 多个 writer 并行写不同章。
- 禁止攒多章一次性改快照。
`
    },
    {
      id: 'checkpoint-resume',
      title: '断点恢复',
      tags: ['resume'],
      when: '中断后继续写',
      body: `# 断点恢复

## 步骤
1. 读 state/progress.yaml、get_next_chapter_id。
2. get_open_threads + get_story_bible 确认主线焦点。
3. pack_chapter_context(下一章) 与 read_prev_chapter_ending。
4. 若上一章未 commit 完整：先补 CHANGES / 门禁，再往下写。
5. 按 chapter-cycle 续写。

## 禁忌
- 不凭聊天记忆臆造已写内容；以磁盘为准。
`
    },
    {
      id: 'relation-genealogy',
      title: '关系族谱辅助',
      tags: ['relation', 'genealogy', 'continuity'],
      when: '涉及人物关系、血缘、敌友、势力绑定时',
      body: `# 关系族谱辅助

## 步骤
1. get_relation_graph 或 pack_relation_slice(焦点角色)。
2. 写章前确认敌友/血缘/师徒不可无声明反转。
3. 关系变化写入 CHANGES.relation_change 或 upsert_relation。
4. 复杂世系可 export_genealogy_md 给人读。
5. genealogy 角色可维护边与节点，不写正文。

## 禁忌
- 不可突然改血缘父母向。
- broken 关系须 action=break。
`
    },
    {
      id: 'foreshadow-ledger',
      title: '伏笔账本',
      tags: ['foreshadow', 'continuity'],
      when: '埋伏笔 / 回收 / 连写查坑',
      body: `# 伏笔账本

## 步骤
1. get_open_threads 查看活跃与逾期坑。
2. 单章新 setup ≤ 2～3；优先 advance/payoff 逾期项。
3. CHANGES.foreshadowing 登记 setup|advance|payoff。
4. 回收后检查是否与 story_bible 铁律冲突。

## 禁忌
- 禁止推翻已 payoff 的伏笔。
- 禁止无限延期 dueByChapter 的主线坑。
`
    },
    {
      id: 'style-hook',
      title: '开篇衔接与章末钩子',
      tags: ['style', 'hook', 'write', 'craft'],
      when: '写开头/结尾、防重复收尾',
      body: `# 开篇衔接与章末钩子

## 步骤
1. 读上一章最后有效动作/对话/悬念。
2. 本章开头必须接住该动作，禁止无故「第二天早上」跳切（除非明确时间推进并写入 time_advance）。
3. pick_chapter_hook(kind=both, chapter_id) 选类型；连续两章勿同型。
4. 章末选择功能型收尾：悬念 / 反转 / 提问 / 中断 / 对话；约 100 字点到即止。
5. 检查近章是否复用「叹了口气」「管他呢」等收尾词，有则改写。
6. update_chapter_hooks 写清三件：本章结尾悬念、下一章开头承接、下一章核心悬念。

## 禁忌
- 禁止连续多章同一收尾模式。
- 禁止章末「他不知道的是/命运齿轮/这一刻终于明白」式升华预告。
`
    },
    {
      id: 'timeline-spine',
      title: '全书时间线脊柱',
      tags: ['timeline', 'continuity', 'longform'],
      when: '涉及时间跨度、年表、并行线、倒叙、回忆',
      body: `# 全书时间线脊柱

## 何时用
- 写章前/后核对「书内时间」；出现闪回、跨城、修行闭关、战争拉锯等。

## 步骤
1. 读 state 中时间相关字段（progress / fact_snapshot 的时间维度）。
2. 本章必须标注：相对上一章的 time_advance（即时 / 数小时 / 数日 / 数月 / 数年 / 不明）。
3. 并行线：先写清「此刻故事时钟」再切视角，禁止无声明时间回跳。
4. 回忆/倒叙：进入与退出各用明确锚点（物、话、伤）。
5. 长跨度后复核角色年龄、势力版图、伏笔 due 是否逾期。
6. CHANGES 写入时间推进；冲突铁律时先改设定或改时间，勿硬写。

## 检查
- 章内事件顺序可复述成一条单向时间轴。
- 无「昨天刚死、今天无事发生」类断层。

## 禁忌
- 禁止用「不知过了多久」掩盖关键剧情跨度。
- 禁止同一章内无标记的双重时间流。
`
    },
    {
      id: 'dialogue-voice',
      title: '角色对白声线',
      tags: ['dialogue', 'character', 'style', 'craft'],
      when: '多角色对白、立人设、防串味',
      body: `# 角色对白声线

## 步骤
1. 读角色卡与 character_state：身份、教育、立场、情绪。
2. pick_dialogue_mode(scene) 选压制/反转/心死/日常/弹幕/信息嵌入/情绪拉扯。
3. 每人至少 1 个可辨声线标记（口头禅、句长、敬语、脏口、隐喻源）。
4. 信息差：知情者不全说；冲突对白优先目的（索取/掩饰/试探/施压）。
5. 写完抽 3 句遮名自测：能否猜出说话人。

## 禁忌
- 禁止全员同一套「网络文青腔」。
- 禁止用旁白替角色讲完本该对话完成的信息。
`
    },
    {
      id: 'tension-pacing',
      title: '张力与节奏控场',
      tags: ['pacing', 'style', 'write'],
      when: '章拖沓、缺爽点、平铺直叙、连写疲软',
      body: `# 张力与节奏控场

## 步骤
1. 本章只保一个主冲突（欲望 vs 阻碍）。
2. 结构建议：钩 → 加压 → 小爆发/反转 → 新阻碍；忌全程匀速。
3. 信息投放：每 800～1500 字至少一次「状态变化」（局势/关系/认知）。
4. 爽点类型轮换：rotate_payoff 或 打脸/揭秘/逆转/情感兑现/能力展示，近章不重复同型。
5. 水字清理：删无功能景物、重复情绪、同义复述。
6. 章末张力不归零：留下未闭合的选择或危险；pick_chapter_hook 辅助选型。

## 检查
- 删掉任意 1 段后剧情是否仍成立；若是则该段可能水。

## 禁忌
- 禁止连续三章「赶路+闲聊」无状态变化。
- 禁止用大段世界观说明顶替冲突推进。
`
    },
    {
      id: 'character-arc',
      title: '人物弧光维护',
      tags: ['character', 'arc', 'continuity'],
      when: '角色成长、黑化、洗白、立场转向',
      body: `# 人物弧光维护

## 步骤
1. 明确本章角色的「欲」与「伤」；动作必须服务其一。
2. 对照 story_bible / 角色状态：性格突变须有触发事件，写入 CHANGES。
3. 弧光分段：否认 → 代价 → 选择 → 新常态；单章只推进一小格。
4. 配角也要功能：镜像 / 阻力 / 诱惑 / 见证，禁止纯路人注水。
5. 关系边（族谱）与内心弧同步：背叛、结盟须双边可感知。

## 禁忌
- 禁止无事件的「一夜顿悟」。
- 禁止主角开挂解决本该由弧光完成的成长课题。
`
    },
    {
      id: 'world-rule-lock',
      title: '世界观铁律锁定',
      tags: ['world', 'lore', 'continuity'],
      when: '力量体系、代价、地理政治、设定冲突',
      body: `# 世界观铁律锁定

## 步骤
1. 写涉设定情节前读 story_bible 铁律与 lore 相关文件。
2. 任何「破例」必须同时写清：代价、见证者、后续影响。
3. 新设定只加在本章必要处，并记入 CHANGES / lore，禁止一次性倾倒百科。
4. 体系自洽三问：谁受益？谁受限？为何现在才出现？
5. 与事实快照冲突时：先修正文或走正式修订，不静默覆盖。

## 禁忌
- 禁止为爽点临时发明无代价神技。
- 禁止前后章同一规则两种解释。
`
    },
    {
      id: 'scene-beats',
      title: '场次节拍拆解',
      tags: ['scene', 'structure', 'write'],
      when: '单章结构散、场次粘连、不知从哪起笔',
      body: `# 场次节拍拆解

## 步骤
1. 将本章拆成 2～5 个场次，每场写：地点、在场人、目标、转折、离场状态。
2. 场与场之间用「状态差」连接，不靠无意义转场词堆砌。
3. 每场只服务一个小问题；大问题跨场递进。
4. 高潮场加长动作/对白密度；过渡场压缩。
5. 落盘前对照：是否每场都改变了某人的处境或认知。

## 禁忌
- 禁止一场戏同时塞入三条主线且无优先级。
- 禁止用「蒙太奇流水账」代替场次转折。
`
    },
    {
      id: 'anti-ai-style',
      title: '降 AI 腔与水字',
      tags: ['style', 'anti-ai', 'edit', 'oh-story'],
      when: '读起来像模板、空话多、情绪假大空、去AI味快速自检',
      body: `# 降 AI 腔与水字

> 完整去 AI 味规程见 invoke_skill(story-deslop)（oh-story 蒸馏）。

## 步骤
1. 删模板开场：夜色/冷风/不知道为什么/就在这时（无具体触发时）。
2. 毒句式优先：不是A而是B；带着……；眼中闪过/嘴角勾起；他知道/感到/意识到。
3. 抽象情绪 → 具体身体反应或物件细节（一次只留有效的 1～2 处）。
4. 破平行句与排比堆砌；优先短句动作；合并「同一瞬间掰三段」描写。
5. 删解释腔尾巴：「这意味着/真正重要的是/这次成长」。
6. 复读检测：近 3 章开头/结尾句式是否撞车。
7. 编辑轮：标出可删 20% 而不损剧情的句子并删除；改完若已连载须 re-commit。

## 禁忌
- 禁止「命运的齿轮」「无法言说的感觉」等空心升华句充数。
- 禁止用形容词叠罗汉代替事件。
- 禁止新增情节来「显得自然」。
`
    },
    {
      id: 'meme-fusion',
      title: '热梗故事内融合',
      tags: ['meme', 'trend', 'write', 'style'],
      when: '融热梗/流行话题/网文热门结构，或 pack 出现「本期可用梗」',
      body: `# 热梗故事内融合

## 何时用
- pack_chapter_context 含「本期可用梗」；或用户要求蹭热度/融梗。

## 步骤
1. pick_memes 或读任务包中的梗候选；可选 trend_fetch 补库。
2. 对每条梗只抽取：**冲突核 / 情绪核 / 结构反转**（一句内说清）。
3. 映射到本书：换成书内角色、势力、地点、因果；禁止现实商标与真人全名。
4. 单章最多自然融入 **1～2** 个；其余丢弃或 mark rejected。
5. 写成情节动作或对白潜台词，**禁止**照搬热搜标题当正文。
6. 融梗**不**写入 CHANGES 协议字段；若导致 OOC/龙套爆炸仍过门禁。
7. 用过后 update_meme(id, status=used, used_at_chapter)。

## 检查
- 删掉梗来源后，情节是否仍自洽？若否，说明硬贴失败。
- 读者能否无「热搜知识」仍读懂？

## 禁忌
- 禁止硬贴热搜原文 / 网络烂梗口号堆砌。
- 禁止为蹭梗推翻铁律或已落地事实。
`
    }
  ]
}
