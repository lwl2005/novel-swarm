/**
 * 桌面端 IProjectIO 实现：包装现有 projectService 同步函数为 async。
 *
 * 内部仍是同步 fs，但签名是 Promise，让 shared 纯逻辑层可以无差别调用。
 * 不改动 projectService.ts 的一行代码——零风险兼容现有桌面行为。
 */
import type { IProjectIO } from '@shared/services/projectIO'
import {
  readProjectFile,
  writeProjectFile,
  listDir,
  searchProject,
  readYaml,
  writeYaml
} from '../projectService'
import {
  existsSync,
  statSync
} from 'fs'
import { resolveProjectPath } from '../projectService'
import { rmSync } from 'fs'
import { dirname } from 'path'
import { mkdirSync } from 'fs'

export class NodeProjectIO implements IProjectIO {
  async readFile(relPath: string): Promise<string> {
    return readProjectFile(relPath)
  }

  async exists(relPath: string): Promise<boolean> {
    try {
      const abs = resolveProjectPath(relPath)
      return existsSync(abs)
    } catch {
      return false
    }
  }

  async writeFile(relPath: string, content: string): Promise<void> {
    writeProjectFile(relPath, content)
  }

  async listDir(relPath?: string): Promise<string[]> {
    return listDir(relPath ?? '')
  }

  async search(
    query: string,
    maxHits?: number
  ): Promise<Array<{ path: string; line: number; text: string }>> {
    return searchProject(query, maxHits ?? 30)
  }

  async readYaml<T = unknown>(relPath: string): Promise<T> {
    return readYaml<T>(relPath)
  }

  async writeYaml<T = unknown>(relPath: string, data: T): Promise<void> {
    writeYaml(relPath, data)
  }

  async remove(relPath: string, recursive = true): Promise<void> {
    const abs = resolveProjectPath(relPath)
    rmSync(abs, { recursive, force: true })
  }

  async stat(
    relPath: string
  ): Promise<{ type: 'file' | 'directory'; size: number; mtime: number } | null> {
    try {
      const abs = resolveProjectPath(relPath)
      const st = statSync(abs)
      return {
        type: st.isDirectory() ? 'directory' : 'file',
        size: st.size,
        mtime: st.mtimeMs
      }
    } catch {
      return null
    }
  }
}