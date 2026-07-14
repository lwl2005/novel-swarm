/**
 * 手机端 IProjectIO 实现：基于 Capacitor Filesystem 虚拟 FS。
 *
 * 所有 relPath 为项目内相对路径，内部映射到 novels/{projectName}/...
 * 项目名通过注入的回调获取（与 api.ts 的 requireProject 解耦）。
 */
import type { IProjectIO } from '@shared/services/projectIO'
import { safeYamlParse, yamlStringify, YAML_PARSE_FAILED } from '@shared/services/projectIO'
import {
  mfsExists,
  mfsJoin,
  mfsMkdir,
  mfsReadText,
  mfsReaddir,
  mfsRm,
  mfsStat,
  mfsWriteText,
  mfsDirname
} from './fs'

const NOVELS = 'novels'

type ProjectNameGetter = () => string

export class MfsProjectIO implements IProjectIO {
  private getProjectName: ProjectNameGetter

  constructor(opts: { getProjectName: ProjectNameGetter }) {
    this.getProjectName = opts.getProjectName
  }

  /** relPath → mfs 全路径：novels/{projectName}/{relPath} */
  private toMfsPath(relPath: string): string {
    const name = this.getProjectName()
    return mfsJoin(NOVELS, name, relPath)
  }

  async readFile(relPath: string): Promise<string> {
    const p = this.toMfsPath(relPath)
    return mfsReadText(p)
  }

  async exists(relPath: string): Promise<boolean> {
    return mfsExists(this.toMfsPath(relPath))
  }

  async writeFile(relPath: string, content: string): Promise<void> {
    const p = this.toMfsPath(relPath)
    await mfsWriteText(p, content)
  }

  async listDir(relPath?: string): Promise<string[]> {
    const p = this.toMfsPath(relPath ?? '')
    return mfsReaddir(p)
  }

  async search(
    query: string,
    maxHits?: number
  ): Promise<Array<{ path: string; line: number; text: string }>> {
    const q = query.toLowerCase()
    const limit = maxHits ?? 30
    const hits: Array<{ path: string; line: number; text: string }> = []
    const name = this.getProjectName()

    const walk = async (relDir: string): Promise<void> => {
      if (hits.length >= limit) return
      const names = await mfsReaddir(this.toMfsPath(relDir))
      for (const fn of names) {
        if (hits.length >= limit) return
        if (fn.startsWith('.')) continue
        const rel = relDir ? `${relDir}/${fn}` : fn
        const st = await mfsStat(this.toMfsPath(rel))
        if (!st) continue
        if (st.type === 'directory') {
          if (fn === 'agent') continue
          await walk(rel)
        } else if (/\.(md|ya?ml|json|txt)$/i.test(fn)) {
          try {
            const text = await this.readFile(rel)
            const lines = text.split(/\r?\n/)
            for (let i = 0; i < lines.length; i++) {
              if (hits.length >= limit) return
              if (lines[i].toLowerCase().includes(q)) {
                hits.push({ path: rel, line: i + 1, text: lines[i].trim().slice(0, 200) })
              }
            }
          } catch {
            /* skip unreadable */
          }
        }
      }
    }

    await walk('')
    return hits
  }

  async readYaml<T = unknown>(relPath: string): Promise<T> {
    try {
      const text = await this.readFile(relPath)
      const parsed = safeYamlParse<T>(text)
      return parsed === YAML_PARSE_FAILED ? ({} as T) : parsed
    } catch {
      return {} as T
    }
  }

  async writeYaml<T = unknown>(relPath: string, data: T): Promise<void> {
    await this.writeFile(relPath, yamlStringify(data))
  }

  async remove(relPath: string, recursive = true): Promise<void> {
    await mfsRm(this.toMfsPath(relPath), recursive)
  }

  async stat(
    relPath: string
  ): Promise<{ type: 'file' | 'directory'; size: number; mtime: number } | null> {
    return mfsStat(this.toMfsPath(relPath))
  }
}