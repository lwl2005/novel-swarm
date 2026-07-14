/**
 * 参考书导入 + 文风/技法拆解 —— shared 异步版。
 *
 * 桌面 / 手机共享一份业务逻辑：
 * - 所有项目内文件 IO 经 getProjectIO()
 * - 外部文件读取（桌面 importReferenceFile 读绝对路径）经 IPlatform.readExternalFile
 *   （桌面用 node:fs.readFileSync；手机用 Capacitor FilePicker URI + fetch）
 * - loadStyleHints 拆成「读 + 解析」两步：readStyleProfile 异步读、parseStyleHintsFromProfile 纯同步。
 *   后者给 ContinuityHost.loadStyleHints 复用：宿主注入器可同步持有 style_profile 内容缓存，
 *   或直接在 host 内部 await readStyleProfile 后存于闭包。
 *
 * 与桌面端 main/services/reference/index.ts 行为对齐，后者异步化后退役。
 */
import { NET_CLICHES } from '@shared/style/netCliches'
import { parseStyleHintsFromProfile } from '@shared/style/parseStyleHints'
import type { StyleHints } from '@shared/continuity/host'
import { getProjectIO } from './projectIO'
import { getPlatform } from './platform/IPlatform'

export type { StyleHints }

export type ReferenceMeta = {
  title: string
  source: string
  importedAt: string
  totalChars: number
  parts: string[]
}

/** 单分片上限：留 4KB 余量给 meta 数据 */
const CHUNK = 1_800_000

const HOOK_MARKERS = [
  '却',
  '突然',
  '忽然',
  '竟然',
  '没想到',
  '谁知',
  '岂料',
  '？',
  '！',
  '……',
  '系统',
  '提示',
  '任务'
]

// ── 纯逻辑（无 IO，给两端共用） ──────────────────────────────────────

function splitChunks(text: string): string[] {
  if (text.length <= CHUNK) return [text]
  const parts: string[] = []
  let i = 0
  while (i < text.length) {
    let end = Math.min(i + CHUNK, text.length)
    if (end < text.length) {
      const nl = text.lastIndexOf('\n', end)
      if (nl > i + CHUNK * 0.5) end = nl + 1
    }
    parts.push(text.slice(i, end))
    i = end
  }
  return parts
}

function sampleWindows(text: string): { head: string; mid: string; tail: string } {
  const n = text.length
  const win = Math.min(8000, Math.floor(n / 3) || n)
  const head = text.slice(0, win)
  const midStart = Math.max(0, Math.floor(n / 2) - Math.floor(win / 2))
  const mid = text.slice(midStart, midStart + win)
  const tail = text.slice(Math.max(0, n - win))
  return { head, mid, tail }
}

function avgSentenceLen(text: string): number {
  const sents = text.split(/[。！？!?]+/).filter((s) => s.trim().length > 1)
  if (!sents.length) return 0
  const sum = sents.reduce((a, s) => a + s.trim().length, 0)
  return Math.round((sum / sents.length) * 10) / 10
}

function dialogRatio(text: string): number {
  const lines = text.split(/\r?\n/)
  if (!lines.length) return 0
  const dialog = lines.filter(
    (l) => /["「"']/.test(l) || /说道|问道|喝道|笑道/.test(l)
  )
  return Math.round((dialog.length / lines.length) * 1000) / 10
}

function topNgrams(text: string, n = 2, limit = 12): string[] {
  const cleaned = text.replace(/\s+/g, '')
  const map = new Map<string, number>()
  for (let i = 0; i + n <= cleaned.length; i++) {
    const g = cleaned.slice(i, i + n)
    if (!/[\u4e00-\u9fff]{2}/.test(g)) continue
    map.set(g, (map.get(g) ?? 0) + 1)
  }
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k, v]) => `${k}×${v}`)
}

function detectClichés(text: string): string[] {
  return NET_CLICHES.filter((c) => text.includes(c))
}

function detectPerson(text: string): string {
  const first = (text.match(/我/g) ?? []).length
  const third = (text.match(/他|她|它/g) ?? []).length
  if (first > third * 1.2) return '偏第一人称'
  if (third > first) return '偏第三人称'
  return '人称混用或中性'
}

function extractSampleParagraphs(text: string, count = 4): string[] {
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 40 && p.length <= 400)
  const out: string[] = []
  const step = Math.max(1, Math.floor(paras.length / count))
  for (let i = 0; i < paras.length && out.length < count; i += step) {
    out.push(paras[i].slice(0, 280))
  }
  return out
}

function craftFromSamples(head: string, mid: string, tail: string): string {
  const ends = [head, mid, tail].map((t) => t.slice(-200))
  const hookHits = ends.flatMap((e) => HOOK_MARKERS.filter((m) => e.includes(m)))
  const uniqueHooks = [...new Set(hookHits)].slice(0, 10)
  return `# 技法笔记 craft_notes

> 由参考书采样自动提炼，供仿写时遵循「写法」而非抄情节。

## 开篇特征
- 开头 500 字信息密度：${head.slice(0, 500).length >= 400 ? '较高' : '中等'}
- 是否快速抛冲突/异常：${/突然|忽然|却|系统|死|血|秘密|穿越|重生/.test(head.slice(0, 800)) ? '是' : '弱/未检出'}

## 章末钩子倾向
- 样本尾部钩子信号：${uniqueHooks.join('、') || '未明显检出'}
- 建议：每章结尾保留「未完成动作 / 信息差 / 危机临门」至少一种

## 冲突与节奏
- 中段是否出现对抗/反转词：${/打|杀|怒|冷|嘲|啪|轰|赢|败|升级/.test(mid) ? '有' : '偏平'}
- 节奏建议：短段推进 + 关键节点放慢描写

## 人设与对话
- 对话占比（全样）：见 style_profile
- 对话功能：信息传递 / 冲突 / 人设（仿写时避免纯闲聊）

## 仿写禁忌
- 不要照搬原著名场面与专有名词
- 只迁移：句长、对话密度、钩子习惯、节奏骨架
`
}

// ── 异步 IO 路径 ────────────────────────────────────────────────────

/**
 * 导入参考文本（分片写盘）。
 * 文件已存在会被同 part 名覆盖；先 remove 再写以避免旧分片残留。
 */
export async function importReferenceText(opts: {
  text: string
  title?: string
  source?: string
}): Promise<{ meta: ReferenceMeta; files: string[] }> {
  const io = getProjectIO()
  const text = opts.text ?? ''
  if (!text.trim()) throw new Error('参考文本为空')

  const title =
    (opts.title ?? '').trim() ||
    text.match(/[《「]([^》」]{1,30})[》」]/)?.[1] ||
    '参考书'

  // 先清旧 raw 分片（避免 100 分片的书被 30 分片的新书覆盖后还剩 70 个旧分片）
  try {
    const old = await io.listDir('references/raw')
    await Promise.all(
      old.filter((f) => f.startsWith('part-')).map((f) =>
        io.remove(`references/raw/${f}`)
      )
    )
  } catch {
    /* 目录不存在属正常 */
  }

  const chunks = splitChunks(text)
  const parts: string[] = []
  const files: string[] = []
  for (let idx = 0; idx < chunks.length; idx++) {
    const name = `part-${String(idx + 1).padStart(3, '0')}.md`
    const rel = `references/raw/${name}`
    await io.writeFile(rel, chunks[idx] as string)
    parts.push(name)
    files.push(rel)
  }

  const meta: ReferenceMeta = {
    title,
    source: opts.source ?? 'paste',
    importedAt: new Date().toISOString(),
    totalChars: text.length,
    parts
  }
  await io.writeFile('references/meta.json', JSON.stringify(meta, null, 2))
  files.push('references/meta.json')
  return { meta, files }
}

/**
 * 从项目外部绝对路径读文件并导入。
 * 走 IPlatform.readExternalFile —— 桌面注入器用 node:fs，
 * 手机注入器用 Capacitor FilePicker URI + fetch。
 */
export async function importReferenceFile(
  absPath: string,
  title?: string
): Promise<{ meta: ReferenceMeta; files: string[] }> {
  const platform = getPlatform()
  const buf = await platform.readExternalFile(absPath)
  if (buf.byteLength > 50 * 1024 * 1024) {
    throw new Error('参考文件过大（>50MB）')
  }
  const text = new TextDecoder('utf8').decode(buf)
  const base = absPath.replace(/[\\/]/g, '/').split('/').pop() ?? absPath
  const stem = base.replace(/\.[^.]+$/, '')
  return importReferenceText({
    text,
    title: title || stem,
    source: absPath
  })
}

async function loadAllRaw(maxChars = 120_000): Promise<string> {
  const io = getProjectIO()
  try {
    const parts = (await io.listDir('references/raw'))
      .filter((f) => f.endsWith('.md') || f.endsWith('.txt'))
      .sort()
    let out = ''
    for (const p of parts) {
      if (out.length >= maxChars) break
      try {
        const t = await io.readFile(`references/raw/${p}`)
        out += t.slice(0, maxChars - out.length)
      } catch {
        /* skip */
      }
    }
    return out
  } catch {
    return ''
  }
}

export async function analyzeReference(): Promise<{
  stylePath: string
  craftPath: string
  files: string[]
  brief: string
}> {
  const io = getProjectIO()
  const raw = await loadAllRaw(150_000)
  if (!raw.trim()) throw new Error('references/raw 为空，请先导入参考书')

  const { head, mid, tail } = sampleWindows(raw)
  const sample = head + '\n' + mid + '\n' + tail
  const avg = avgSentenceLen(sample)
  const dialog = dialogRatio(sample)
  const person = detectPerson(sample)
  const clichés = detectClichés(sample)
  const bigrams = topNgrams(sample, 2, 15)
  const paras = extractSampleParagraphs(sample, 4)

  let metaTitle = '参考书'
  try {
    const metaJson = await io.readFile('references/meta.json')
    const meta = JSON.parse(metaJson) as ReferenceMeta
    metaTitle = meta.title || metaTitle
  } catch {
    /* */
  }

  const style = `# 文风档案 style_profile

> 参考：${metaTitle}
> 生成：${new Date().toISOString()}
> **用途**：写正文时服从下列约束；禁止抄袭原书情节与人名。

## 量化指纹
- 平均句长：约 ${avg} 字
- 对话行占比：约 ${dialog}%
- 人称倾向：${person}
- 采样总字数：${sample.length}

## 高频用字/双字（仅作语感，勿堆砌）
${bigrams.map((x) => `- ${x}`).join('\n')}

## 参考中出现的网文套话（仿写时控制频率）
${clichés.length ? clichés.map((c) => `- ${c}`).join('\n') : '- （未检出常见套话）'}

## 可执行约束（DOS）
- 句长目标：多数句子在 ${Math.max(8, Math.round(avg * 0.7))}–${Math.round(avg * 1.4)} 字
- 对话：保持约 ${Math.max(10, Math.min(55, Math.round(dialog)))}% 对话行，对话要推进冲突或信息
- 段落：短段为主，关键动作可单句成段
- 章末：保留悬念或未完成动作
- 信息：每 800–1200 字至少一次小反转/新信息

## 禁止（DON'TS）
- 禁止大段说明文式旁白
- 禁止无冲突的纯风景/纯回忆超过 400 字
- 禁止照搬原书专名与名场面
${clichés.length ? `- 控制套话：${clichés.slice(0, 6).join('、')}` : ''}

## 范句（迁移语感，改写后使用）
${paras.map((p, i) => `### 范句 ${i + 1}\n${p}`).join('\n\n')}
`

  const craft = craftFromSamples(head, mid, tail)

  await io.writeFile('references/style_profile.md', style)
  await io.writeFile('references/craft_notes.md', craft)

  // 简易骨架：按「第x章」或空行切前几段
  const skel = head
    .split(/(?=第[零一二三四五六七八九十百千\d]+章)/)
    .filter((s) => s.trim().length > 80)
    .slice(0, 5)

  const skelFiles: string[] = []
  for (let i = 0; i < skel.length; i++) {
    const summary = skel[i]!.replace(/\s+/g, ' ').slice(0, 280)
    const rel = `references/chapter_skeletons/sk-${String(i + 1).padStart(2, '0')}.md`
    await io.writeFile(rel, `# 骨架 ${i + 1}\n\n${summary}\n`)
    skelFiles.push(rel)
  }

  const files = ['references/style_profile.md', 'references/craft_notes.md', ...skelFiles]
  const brief = [
    `已拆解参考书「${metaTitle}」`,
    `句长≈${avg} 对话≈${dialog}% ${person}`,
    `套话 ${clichés.length} 条 | 范句 ${paras.length} 段`,
    `输出: style_profile.md + craft_notes.md`
  ].join('\n')

  return {
    stylePath: 'references/style_profile.md',
    craftPath: 'references/craft_notes.md',
    files,
    brief
  }
}

export async function getStyleProfile(maxChars = 6000): Promise<string> {
  const io = getProjectIO()
  try {
    const t = await io.readFile('references/style_profile.md')
    let craft = ''
    try {
      craft = '\n\n---\n' + (await io.readFile('references/craft_notes.md')).slice(0, 2500)
    } catch {
      /* craft 不存在属正常 */
    }
    const all = t + craft
    return all.length > maxChars ? all.slice(0, maxChars) + '\n…(截断)' : all
  } catch {
    return '（尚无 style_profile，请先 import 参考书并 analyze_reference）'
  }
}

export async function writeImitateDraft(opts: {
  id: string
  title?: string
  content: string
  notes?: string
}): Promise<{ path: string }> {
  const io = getProjectIO()
  const id = opts.id.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'draft'
  const title = opts.title ?? id
  const path = `drafts/imitate-${id}.md`

  let styleHint = '（无 style_profile）'
  try {
    styleHint = (await io.readFile('references/style_profile.md')).slice(0, 1200)
  } catch {
    /* 无 profile 属正常 */
  }

  const body = opts.content.trim()
  const md = `# ${title}

> 仿写草稿（非正式章节）。勿抄袭参考书情节。
${opts.notes ? `\n## 备注\n${opts.notes}\n` : ''}
## 文风约束摘要
${styleHint}

---

${body.startsWith('#') ? body : body}
`
  await io.writeFile(path, md)
  return { path }
}

// ── loadStyleHints：拆分「读 + 解析」 ───────────────────────────────

/**
 * 异步读 style_profile.md 文本（不存在返回空串，不抛错）。
 * 给 host 注入器 / 手机端使用。
 */
export async function readStyleProfileText(): Promise<string> {
  const io = getProjectIO()
  try {
    return await io.readFile('references/style_profile.md')
  } catch {
    return ''
  }
}

/**
 * 纯同步解析：从 style_profile 文本提取 clichés / avgSentenceHint。
 * 给 ContinuityHost.loadStyleHints 使用 —— host 注入器可先 await
 * readStyleProfileText() 再调 parseStyleHints()，或直接同步持有缓存文本。
 */
export function parseStyleHints(
  text: string | null | undefined
): StyleHints {
  return parseStyleHintsFromProfile(text)
}

/**
 * 兼容旧 main 签名：read + parse 一把梭，异步。
 * 仅供非 host 路径调用（如 tools registry 的诊断工具）。
 * host 路径用 parseStyleHints(readStyleProfileText cached) 同步口。
 */
export async function loadStyleHints(): Promise<StyleHints> {
  const text = await readStyleProfileText()
  return parseStyleHints(text)
}