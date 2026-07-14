/**
 * 章节版本历史 + body SHA（commit 前备份旧正文）
 */

import { createHash } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from 'fs'
import { join, dirname } from 'path'
import {
  readProjectFile,
  writeProjectFile,
  resolveProjectPath,
  listDir
} from '../projectService'

export function bodySha256(content: string): string {
  // 与 score.contentBodySha / gate 落地证据统一：trim 后再哈希
  return createHash('sha256').update(String(content ?? '').trim(), 'utf8').digest('hex')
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
export function backupChapterBeforeOverwrite(
  chapterId: string,
  newContent: string
): { filesChanged: string[]; previousSha?: string; version?: number } {
  const id = safeId(chapterId)
  const chapterPath = `chapters/${id}.md`
  const files: string[] = []
  let previousSha: string | undefined
  let version: number | undefined
  try {
    const old = readProjectFile(chapterPath)
    if (!old?.trim()) return { filesChanged: [] }
    previousSha = bodySha256(old)
    const sha8 = previousSha.slice(0, 8)
    const dir = historyDir(id)
    let nextV = 1
    try {
      const names = listDir(dir)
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
    writeProjectFile(rel, old)
    files.push(rel)
    // 索引
    const idxPath = `${dir}/index.json`
    let idx: ChapterVersionEntry[] = []
    try {
      idx = JSON.parse(readProjectFile(idxPath)) as ChapterVersionEntry[]
    } catch {
      idx = []
    }
    idx.push({
      version: nextV,
      sha8,
      sha256: previousSha,
      path: rel,
      at: new Date().toISOString(),
      chars: old.trim().length
    })
    writeProjectFile(idxPath, JSON.stringify(idx, null, 2))
    files.push(idxPath)
  } catch {
    // 无旧章
  }
  void newContent
  return { filesChanged: files, previousSha, version }
}

export function listChapterVersions(chapterId: string): ChapterVersionEntry[] {
  const id = safeId(chapterId)
  try {
    const raw = readProjectFile(`${historyDir(id)}/index.json`)
    const arr = JSON.parse(raw) as ChapterVersionEntry[]
    return Array.isArray(arr) ? arr.sort((a, b) => b.version - a.version) : []
  } catch {
    // 扫描目录
    try {
      const files = listDir(historyDir(id)).filter((f) => /^v\d+-/i.test(f) && f.endsWith('.md'))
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
 * 恢复历史版到 chapters/ —— 不更新事实快照；须重新 commit 才合法。
 */
export function restoreChapterVersion(
  chapterId: string,
  version: number
): { ok: boolean; message: string; filesChanged: string[] } {
  const id = safeId(chapterId)
  const entries = listChapterVersions(id)
  const hit = entries.find((e) => e.version === version)
  if (!hit) {
    return { ok: false, message: `无版本 v${version}`, filesChanged: [] }
  }
  try {
    const body = readProjectFile(hit.path)
    // 先备份当前
    const bak = backupChapterBeforeOverwrite(id, body)
    const path = `chapters/${id}.md`
    writeProjectFile(path, body)
    return {
      ok: true,
      message: [
        `已恢复 ${id} ← v${version}（${hit.sha8}）`,
        '警告：事实快照/CHANGES 未自动回滚；请按正文补 CHANGES 并 commit_chapter 对齐真相',
        '禁止 force。'
      ].join('\n'),
      filesChanged: [...bak.filesChanged, path]
    }
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : String(e),
      filesChanged: []
    }
  }
}

export function formatChapterVersions(chapterId: string): string {
  const list = listChapterVersions(chapterId)
  if (!list.length) return `（${chapterId} 无历史版本）`
  return [
    `# 章节版本 ${chapterId}`,
    ...list.map(
      (e) =>
        `- v${e.version} ${e.sha8 || e.sha256.slice(0, 8)} ${e.chars || '?'}字 ${e.at || ''} ${e.path}`
    )
  ].join('\n')
}