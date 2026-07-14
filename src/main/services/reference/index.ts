/**
 * 参考书导入 + 文风/技法拆解（本地启发式，不依赖向量库）
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import { NET_CLICHES } from '@shared/style/netCliches'
import { parseStyleHintsFromProfile } from '@shared/style/parseStyleHints'
import {
  getCurrentProject,
  listDir,
  MAX_FILE_BYTES,
  readProjectFile,
  resolveProjectPath,
  writeProjectFile
} from '../projectService'

export type ReferenceMeta = {
  title: string
  source: string
  importedAt: string
  totalChars: number
  parts: string[]
}

const CHUNK = Math.min(MAX_FILE_BYTES - 4096, 1_800_000)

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

function ensureRefDirs(): void {
  for (const d of [
    'references',
    'references/raw',
    'references/chapter_skeletons',
    'drafts',
    'settings/research',
    'state/scores',
    'agent/gacha'
  ]) {
    try {
      const abs = resolveProjectPath(d)
      mkdirSync(abs, { recursive: true })
    } catch {
      /* no project */
    }
  }
}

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

export function importReferenceText(opts: {
  text: string
  title?: string
  source?: string
}): { meta: ReferenceMeta; files: string[] } {
  const proj = getCurrentProject()
  if (!proj) throw new Error('尚未打开小说项目')
  const text = opts.text ?? ''
  if (!text.trim()) throw new Error('参考文本为空')
  ensureRefDirs()

  // 清空旧 raw 部件名冲突：覆盖 meta 并写新 parts
  const title =
    (opts.title ?? '').trim() ||
    text.match(/[《「]([^》」]{1,30})[》」]/)?.[1] ||
    '参考书'
  const chunks = splitChunks(text)
  const parts: string[] = []
  const files: string[] = []
  chunks.forEach((c, idx) => {
    const name = `part-${String(idx + 1).padStart(3, '0')}.md`
    const rel = `references/raw/${name}`
    writeProjectFile(rel, c)
    parts.push(name)
    files.push(rel)
  })

  const meta: ReferenceMeta = {
    title,
    source: opts.source ?? 'paste',
    importedAt: new Date().toISOString(),
    totalChars: text.length,
    parts
  }
  writeProjectFile('references/meta.json', JSON.stringify(meta, null, 2))
  files.push('references/meta.json')
  return { meta, files }
}

export function importReferenceFile(absPath: string, title?: string): {
  meta: ReferenceMeta
  files: string[]
} {
  if (!existsSync(absPath)) throw new Error(`文件不存在: ${absPath}`)
  const buf = readFileSync(absPath)
  if (buf.length > 50 * 1024 * 1024) throw new Error('参考文件过大（>50MB）')
  const text = buf.toString('utf8')
  const base = basename(absPath).replace(/\.[^.]+$/, '')
  return importReferenceText({
    text,
    title: title || base,
    source: absPath
  })
}

function loadAllRaw(maxChars = 120_000): string {
  try {
    const parts = listDir('references/raw')
      .filter((f) => f.endsWith('.md') || f.endsWith('.txt'))
      .sort()
    let out = ''
    for (const p of parts) {
      if (out.length >= maxChars) break
      try {
        const t = readProjectFile(`references/raw/${p}`)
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
  const dialog = lines.filter((l) => /[「“"]/.test(l) || /说道|问道|喝道|笑道/.test(l))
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

export function analyzeReference(): {
  stylePath: string
  craftPath: string
  files: string[]
  brief: string
} {
  ensureRefDirs()
  const raw = loadAllRaw(150_000)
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
    const meta = JSON.parse(readProjectFile('references/meta.json')) as ReferenceMeta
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

  writeProjectFile('references/style_profile.md', style)
  writeProjectFile('references/craft_notes.md', craft)

  // 简易骨架：按「第x章」或空行切前几段
  const skel = head
    .split(/(?=第[零一二三四五六七八九十百千\d]+章)/)
    .filter((s) => s.trim().length > 80)
    .slice(0, 5)
  skel.forEach((s, i) => {
    const summary = s.replace(/\s+/g, ' ').slice(0, 280)
    writeProjectFile(
      `references/chapter_skeletons/sk-${String(i + 1).padStart(2, '0')}.md`,
      `# 骨架 ${i + 1}\n\n${summary}\n`
    )
  })

  const files = [
    'references/style_profile.md',
    'references/craft_notes.md',
    ...skel.map((_, i) => `references/chapter_skeletons/sk-${String(i + 1).padStart(2, '0')}.md`)
  ]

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

export function getStyleProfile(maxChars = 6000): string {
  try {
    const t = readProjectFile('references/style_profile.md')
    const craft = (() => {
      try {
        return '\n\n---\n' + readProjectFile('references/craft_notes.md').slice(0, 2500)
      } catch {
        return ''
      }
    })()
    const all = t + craft
    return all.length > maxChars ? all.slice(0, maxChars) + '\n…(截断)' : all
  } catch {
    return '（尚无 style_profile，请先 import 参考书并 analyze_reference）'
  }
}

export function writeImitateDraft(opts: {
  id: string
  title?: string
  content: string
  notes?: string
}): { path: string } {
  ensureRefDirs()
  const id = opts.id.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'draft'
  const title = opts.title ?? id
  const path = `drafts/imitate-${id}.md`
  const styleHint = (() => {
    try {
      return readProjectFile('references/style_profile.md').slice(0, 1200)
    } catch {
      return '（无 style_profile）'
    }
  })()
  const body = opts.content.trim()
  const md = `# ${title}

> 仿写草稿（非正式章节）。勿抄袭参考书情节。
${opts.notes ? `\n## 备注\n${opts.notes}\n` : ''}
## 文风约束摘要
${styleHint}

---

${body.startsWith('#') ? body : body}
`
  writeProjectFile(path, md)
  return { path }
}

/** 供门禁/打分：解析 style_profile 中的套话与句长目标 */
export function loadStyleHints(): {
  clichés: string[]
  avgSentenceHint?: number
  hasProfile: boolean
} {
  try {
    const t = readProjectFile('references/style_profile.md')
    return parseStyleHintsFromProfile(t)
  } catch {
    return { hasProfile: false, clichés: [] }
  }
}