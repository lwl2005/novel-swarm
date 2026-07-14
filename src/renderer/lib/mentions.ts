import type { FileTreeNode } from '@shared/types'

/** 可 @ 的项目文件项 */
export type MentionItem = {
  path: string
  name: string
  /** 分组标签：章节 / 大纲 / 角色 … */
  group: string
  groupOrder: number
}

const TEXT_EXT = /\.(md|txt|json|ya?ml|csv)$/i

/** 不进入 @ 列表的路径前缀（会话/备份/历史噪声） */
const EXCLUDE_PREFIXES = [
  'agent/sessions/',
  'backups/',
  'chapters/.history/',
  'state/rag/',
  'state/llm_usage'
]

const GROUP_RULES: Array<{ re: RegExp; group: string; order: number }> = [
  { re: /^chapters\//, group: '章节', order: 0 },
  { re: /^drafts\//, group: '草稿', order: 1 },
  { re: /^outlines\//, group: '大纲', order: 2 },
  { re: /^characters\//, group: '角色', order: 3 },
  { re: /^settings\//, group: '设定', order: 4 },
  { re: /^state\//, group: '状态', order: 5 },
  { re: /^references\//, group: '参考', order: 6 },
  { re: /^premise/, group: '设定', order: 4 },
  { re: /^project\.json$/, group: '其他', order: 9 }
]

function groupOf(path: string): { group: string; order: number } {
  for (const r of GROUP_RULES) {
    if (r.re.test(path)) return { group: r.group, order: r.order }
  }
  return { group: '其他', order: 9 }
}

function isExcluded(path: string): boolean {
  const p = path.replace(/\\/g, '/')
  if (EXCLUDE_PREFIXES.some((x) => p === x.slice(0, -1) || p.startsWith(x))) return true
  if (p.includes('/.history/')) return true
  return false
}

function isMentionableFile(path: string): boolean {
  const p = path.replace(/\\/g, '/')
  if (isExcluded(p)) return false
  // 根级常见文本文档也允许
  if (!p.includes('/') && TEXT_EXT.test(p)) return true
  if (!TEXT_EXT.test(p)) return false
  return true
}

/** 将项目树压平为可 @ 文件列表 */
export function flattenMentionItems(nodes: FileTreeNode[]): MentionItem[] {
  const out: MentionItem[] = []

  const walk = (list: FileTreeNode[]): void => {
    for (const n of list) {
      if (n.type === 'dir') {
        if (n.children?.length) walk(n.children)
        continue
      }
      const path = n.path.replace(/\\/g, '/')
      if (!isMentionableFile(path)) continue
      const { group, order } = groupOf(path)
      out.push({ path, name: n.name, group, groupOrder: order })
    }
  }

  walk(nodes)
  out.sort((a, b) => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder
    return a.path.localeCompare(b.path, 'zh')
  })
  return out
}

/** 过滤：路径 / 文件名 / 分组 */
export function filterMentionItems(items: MentionItem[], query: string): MentionItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  return items.filter(
    (it) =>
      it.path.toLowerCase().includes(q) ||
      it.name.toLowerCase().includes(q) ||
      it.group.includes(query.trim())
  )
}

/**
 * 从 textarea 光标位置解析正在输入的 @ 查询。
 * 返回 null 表示未处于 @ 触发态。
 */
export function parseAtQuery(
  value: string,
  caret: number
): { start: number; query: string } | null {
  if (caret < 0 || caret > value.length) return null
  const before = value.slice(0, caret)
  // 从光标往前找最近的 @，中间不能有空白或换行
  const m = before.match(/@([^\s@]*)$/)
  if (!m || m.index === undefined) return null
  return { start: m.index, query: m[1] ?? '' }
}

/** 选择后：去掉 @query，并可选在文末补一个空格 */
export function applyMentionPick(
  value: string,
  caret: number,
  atStart: number
): { value: string; caret: number } {
  const before = value.slice(0, atStart)
  const after = value.slice(caret)
  const next = before + after
  return { value: next, caret: before.length }
}