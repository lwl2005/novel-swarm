/**
 * 章节版本历史 + body SHA — 异步 IO 版（shared）。
 *
 * bodySha256 用 shared/core/hash 跨平台同步 sha256；
 * 磁盘读写全部经 IProjectIO（注入），桌面/手机共享。
 */

import { sha256 } from '../core/hash'
import { getProjectIO } from '../services/projectIO'

export function bodySha256(content: string): string {
  // 与 score.contentBodySha / gate 落地证据统一：trim 后再哈希
  return sha256(String(content ?? '').trim())
}

function safeId(id: string): string {
  return id.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
}

export function historyDir(chapterId: string): string {
  return `chapters/.history/${safeId(chapterId)}`
}

export type ChapterVersionEntry = {
  version: number
  sha8: string
  sha256: string
  path: string
  at: string
  chars: number
}

/** commit 成功前：若已有正文则备份 */
export async function backupChapterBeforeOverwrite(
  chapterId: string,
  newContent: string
): Promise<{ filesChanged: string[]; previousSha?: string; version?: number }> {
  const io = getProjectIO()
  const id = safeId(chapterId)
  const chapterPath = `chapters/${id}.md`
  const files: string[] = []
  let previousSha: string | undefined
  let version: number | undefined
  try {
    const old = await io.readFile(chapterPath)
    if (!old?.trim()) return { filesChanged: [] }
    previousSha = bodySha256(old)
    const sha8 = previousSha.slice(0, 8)
    const dir = historyDir(id)
    let nextV = 1
    try {
      const names = await io.listDir(dir)
      const nums = names
        .map((n) => {
          const m = n.match(/^v(\d+)-/i)
          return m ? parseInt(m[1], 10) : 0
        })
        .filter((n) => n > 0)
      if (nums.length) nextV = Math.max(...nums) + 1
    } catch {
      nextV = 1
    }
    version = nextV
    const rel = `${dir}/v${nextV}-${sha8}.md`
    await io.writeFile(rel, old)
    files.push(rel)
    // 索引
    const idxPath = `${dir}/index.json`
    let idx: ChapterVersionEntry[] = []
    try {
      const raw = await io.readFile(idxPath)
      idx = JSON.parse(raw) as ChapterVersionEntry[]
      if (!Array.isArray(idx)) idx = []
    } catch {
      idx = []
    }
    idx = idx.filter((e) => e.version !== nextV)
    idx.push({
      version: nextV,
      sha8,
      sha256: previousSha,
      path: rel,
      at: new Date().toISOString(),
      chars: old.trim().length
    })
    idx.sort((a, b) => b.version - a.version)
    await io.writeFile(idxPath, JSON.stringify(idx, null, 2))
    files.push(idxPath)
  } catch {
    // 无旧章
  }
  void newContent
  return { filesChanged: files, previousSha, version }
}

export async function listChapterVersions(chapterId: string): Promise<ChapterVersionEntry[]> {
  const io = getProjectIO()
  const id = safeId(chapterId)
  try {
    const raw = await io.readFile(`${historyDir(id)}/index.json`)
    const arr = JSON.parse(raw) as ChapterVersionEntry[]
    return Array.isArray(arr) ? arr.sort((a, b) => b.version - a.version) : []
  } catch {
    // 扫描目录
    try {
      const files = (await io.listDir(historyDir(id))).filter(
        (f) => /^v\d+-/i.test(f) && f.endsWith('.md')
      )
      return files
        .map((f) => {
          const m = f.match(/^v(\d+)-([a-f0-9]+)\.md$/i)
          return {
            version: m ? parseInt(m[1], 10) : 0,
            sha8: m?.[2] ?? '',
            sha256: '',
            path: `${historyDir(id)}/${f}`,
            at: '',
            chars: 0
          }
        })
        .filter((x) => x.version > 0)
        .sort((a, b) => b.version - a.version)
    } catch {
      return []
    }
  }
}

/**
 * 恢复历史版到 chapters/ — 不更新事实快照；须重新 commit 才合法。
 */
export async function restoreChapterVersion(
  chapterId: string,
  version: number
): Promise<{ ok: boolean; message: string; filesChanged: string[] }> {
  const io = getProjectIO()
  const id = safeId(chapterId)
  const entries = await listChapterVersions(id)
  const hit = entries.find((e) => e.version === version)
  if (!hit) {
    return { ok: false, message: `无版本 v${version}`, filesChanged: [] }
  }
  try {
    const body = await io.readFile(hit.path)
    // 先备份当前
    const bak = await backupChapterBeforeOverwrite(id, body)
    const path = `chapters/${id}.md`
    await io.writeFile(path, body)
    return {
      ok: true,
      message: [
        `已恢复 ${id} ← v${version}（${hit.sha8}）`,
        '警告：事实快照/CHANGES 未自动回滚；请按正文补 CHANGES 并 commit_chapter 对齐真相',
        bak.version ? `当前版已备份为 v${bak.version}` : ''
      ]
        .filter(Boolean)
        .join('\n'),
      filesChanged: [path, ...bak.filesChanged]
    }
  } catch (e) {
    return {
      ok: false,
      message: `恢复失败: ${e instanceof Error ? e.message : String(e)}`,
      filesChanged: []
    }
  }
}