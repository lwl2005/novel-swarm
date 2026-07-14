/**
 * Capacitor 手机端：本地虚拟文件系统（应用私有目录 novels/ 与 config）。
 * 同步语义用内存缓存 + 写穿，尽量贴近 Node fs 调用习惯。
 */
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'

const ROOT = '' // Data 根

function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
}

function parentOf(p: string): string {
  const n = norm(p)
  const i = n.lastIndexOf('/')
  return i <= 0 ? '' : n.slice(0, i)
}

function baseOf(p: string): string {
  const n = norm(p)
  const i = n.lastIndexOf('/')
  return i < 0 ? n : n.slice(i + 1)
}

/** 目录存在性缓存 */
const dirKnown = new Set<string>()

/** 清空目录缓存——用于 app resume / 外部清数据后强制重建感知 */
export function clearDirCache(): void {
  dirKnown.clear()
}

async function ensureDir(rel: string): Promise<void> {
  const n = norm(rel)
  if (!n || dirKnown.has(n)) return
  const parts = n.split('/').filter(Boolean)
  let cur = ''
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part
    if (dirKnown.has(cur)) continue
    try {
      await Filesystem.mkdir({
        path: cur,
        directory: Directory.Data,
        recursive: true
      })
    } catch (e) {
      // 区分"已存在"与其他错误：mkdir recursive 报已存在属正常，其余需留痕
      const msg = e instanceof Error ? e.message : String(e)
      if (!/exist|already|exists/i.test(msg)) {
        console.warn(`[fs] mkdir ${cur} 失败：${msg}`)
      }
    }
    dirKnown.add(cur)
  }
}

export async function mfsReadText(rel: string): Promise<string> {
  const path = norm(rel)
  const res = await Filesystem.readFile({
    path,
    directory: Directory.Data,
    encoding: Encoding.UTF8
  })
  return typeof res.data === 'string' ? res.data : String(res.data)
}

export async function mfsWriteText(rel: string, content: string): Promise<void> {
  const path = norm(rel)
  await ensureDir(parentOf(path))
  await Filesystem.writeFile({
    path,
    directory: Directory.Data,
    data: content,
    encoding: Encoding.UTF8,
    recursive: true
  })
}

/** 写到系统「文档」目录（用户可在文件管理器看到，便于导出） */
export async function mfsWriteDocuments(rel: string, content: string): Promise<string> {
  const path = norm(rel)
  const parent = parentOf(path)
  if (parent) {
    try {
      await Filesystem.mkdir({
        path: parent,
        directory: Directory.Documents,
        recursive: true
      })
    } catch {
      /* exists */
    }
  }
  await Filesystem.writeFile({
    path,
    directory: Directory.Documents,
    data: content,
    encoding: Encoding.UTF8,
    recursive: true
  })
  return path
}

export async function mfsExists(rel: string): Promise<boolean> {
  try {
    await Filesystem.stat({ path: norm(rel), directory: Directory.Data })
    return true
  } catch {
    return false
  }
}

export async function mfsMkdir(rel: string): Promise<void> {
  await ensureDir(norm(rel))
}

export async function mfsReaddir(rel: string): Promise<string[]> {
  const path = norm(rel)
  try {
    const res = await Filesystem.readdir({ path: path || ROOT, directory: Directory.Data })
    return (res.files ?? []).map((f) => f.name)
  } catch {
    return []
  }
}

export async function mfsRm(rel: string, recursive = true): Promise<void> {
  const path = norm(rel)
  try {
    await Filesystem.rmdir({
      path,
      directory: Directory.Data,
      recursive
    })
  } catch {
    try {
      await Filesystem.deleteFile({ path, directory: Directory.Data })
    } catch {
      /* ignore */
    }
  }
}

export async function mfsStat(
  rel: string
): Promise<{ type: 'file' | 'directory'; size: number; mtime: number } | null> {
  try {
    const s = await Filesystem.stat({ path: norm(rel), directory: Directory.Data })
    const type = s.type === 'directory' ? 'directory' : 'file'
    return {
      type,
      size: Number(s.size ?? 0),
      mtime: s.mtime ? Number(s.mtime) : Date.now()
    }
  } catch {
    return null
  }
}

export function mfsJoin(...parts: string[]): string {
  return parts
    .map((p) => norm(p))
    .filter(Boolean)
    .join('/')
    .replace(/\/+/g, '/')
}

export { baseOf as mfsBasename, parentOf as mfsDirname, norm as mfsNorm }