import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { sha256 } from './core/hash'
import type { IProjectIO } from './services/projectIO'

export const PROJECT_PACKAGE_EXTENSION = '.xxsbook'
export const PROJECT_PACKAGE_FORMAT = 'xxs-project-package'
export const PROJECT_PACKAGE_VERSION = 1

const MANIFEST_PATH = 'manifest.json'
const PROJECT_PREFIX = 'project/'
const MAX_FILES = 20_000
const MAX_FILE_BYTES = 10 * 1024 * 1024
const MAX_TOTAL_BYTES = 300 * 1024 * 1024
const EXCLUDED_PREFIXES = [
  '.xxsbook-import/',
  '.xxsbook-backup/',
  'backups/',
  'exports/',
  'cache/',
  'tmp/'
]

export type ProjectPackageFile = {
  path: string
  size: number
  sha256: string
}

export type ProjectPackageManifest = {
  format: typeof PROJECT_PACKAGE_FORMAT
  version: typeof PROJECT_PACKAGE_VERSION
  projectId: string
  projectName: string
  exportedAt: string
  files: ProjectPackageFile[]
}

export type ParsedProjectPackage = {
  manifest: ProjectPackageManifest
  files: Map<string, string>
}

export type ProjectPackageImportResult = {
  projectId: string
  projectName: string
  imported: number
  unchanged: number
  conflicts: string[]
  backupRoot: string | null
}

function normalizeRelativePath(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  if (
    !normalized ||
    normalized.includes('\u0000') ||
    normalized.split('/').some((part) => !part || part === '.' || part === '..') ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    throw new Error(`项目包包含非法路径: ${path}`)
  }
  return normalized
}

function shouldExclude(path: string): boolean {
  return EXCLUDED_PREFIXES.some((prefix) => path === prefix.slice(0, -1) || path.startsWith(prefix))
}

async function collectFiles(io: IProjectIO, dir = ''): Promise<string[]> {
  const names = await io.listDir(dir)
  const files: string[] = []
  for (const name of names.sort()) {
    const path = normalizeRelativePath(dir ? `${dir}/${name}` : name)
    if (shouldExclude(path)) continue
    const stat = await io.stat(path)
    if (!stat) continue
    if (stat.type === 'directory') {
      files.push(...(await collectFiles(io, path)))
    } else {
      files.push(path)
      if (files.length > MAX_FILES) throw new Error(`项目文件超过 ${MAX_FILES} 个，拒绝打包`)
    }
  }
  return files
}

export async function createProjectPackage(
  io: IProjectIO,
  project: { id: string; name: string }
): Promise<{ manifest: ProjectPackageManifest; data: Uint8Array }> {
  const paths = await collectFiles(io)
  const entries: Record<string, Uint8Array> = {}
  const files: ProjectPackageFile[] = []
  let totalBytes = 0

  for (const path of paths) {
    const content = await io.readFile(path)
    const bytes = strToU8(content)
    if (bytes.byteLength > MAX_FILE_BYTES) {
      throw new Error(`文件过大，无法打包: ${path}`)
    }
    totalBytes += bytes.byteLength
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error('项目包内容超过 300MB，拒绝打包')
    entries[`${PROJECT_PREFIX}${path}`] = bytes
    files.push({ path, size: bytes.byteLength, sha256: sha256(content) })
  }

  const manifest: ProjectPackageManifest = {
    format: PROJECT_PACKAGE_FORMAT,
    version: PROJECT_PACKAGE_VERSION,
    projectId: project.id,
    projectName: project.name,
    exportedAt: new Date().toISOString(),
    files
  }
  entries[MANIFEST_PATH] = strToU8(JSON.stringify(manifest, null, 2))
  return { manifest, data: zipSync(entries, { level: 6 }) }
}

function parseManifest(value: unknown): ProjectPackageManifest {
  const manifest = value as Partial<ProjectPackageManifest>
  if (manifest.format !== PROJECT_PACKAGE_FORMAT || manifest.version !== PROJECT_PACKAGE_VERSION) {
    throw new Error('不是受支持的 .xxsbook 项目包')
  }
  if (!manifest.projectId || !manifest.projectName || !Array.isArray(manifest.files)) {
    throw new Error('项目包清单不完整')
  }
  if (manifest.files.length > MAX_FILES) throw new Error(`项目包文件超过 ${MAX_FILES} 个`)
  return manifest as ProjectPackageManifest
}

export function parseProjectPackage(data: Uint8Array): ParsedProjectPackage {
  let archive: Record<string, Uint8Array>
  try {
    archive = unzipSync(data)
  } catch (error) {
    throw new Error(`项目包解压失败: ${error instanceof Error ? error.message : String(error)}`)
  }
  const manifestBytes = archive[MANIFEST_PATH]
  if (!manifestBytes) throw new Error('项目包缺少 manifest.json')

  let manifest: ProjectPackageManifest
  try {
    manifest = parseManifest(JSON.parse(strFromU8(manifestBytes)) as unknown)
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('项目包清单 JSON 已损坏')
    throw error
  }

  const files = new Map<string, string>()
  let totalBytes = 0
  const declared = new Set<string>()
  for (const item of manifest.files) {
    const path = normalizeRelativePath(item.path)
    if (shouldExclude(path) || declared.has(path)) throw new Error(`项目包清单路径冲突: ${path}`)
    declared.add(path)
    const bytes = archive[`${PROJECT_PREFIX}${path}`]
    if (!bytes) throw new Error(`项目包缺少文件: ${path}`)
    if (bytes.byteLength !== item.size || bytes.byteLength > MAX_FILE_BYTES) {
      throw new Error(`项目包文件大小校验失败: ${path}`)
    }
    totalBytes += bytes.byteLength
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error('项目包解压内容超过 300MB')
    const content = strFromU8(bytes)
    if (sha256(content) !== item.sha256) throw new Error(`项目包文件哈希校验失败: ${path}`)
    files.set(path, content)
  }
  return { manifest, files }
}

export async function importProjectPackage(
  io: IProjectIO,
  parsed: ParsedProjectPackage,
  options?: { allowDifferentProject?: boolean }
): Promise<ProjectPackageImportResult> {
  let localMeta: { id?: string } = {}
  try {
    localMeta = JSON.parse(await io.readFile('project.json')) as { id?: string }
  } catch {
    localMeta = {}
  }
  if (
    localMeta.id &&
    localMeta.id !== parsed.manifest.projectId &&
    options?.allowDifferentProject !== true
  ) {
    throw new Error('项目 ID 不一致，拒绝覆盖当前书稿；请先新建或打开对应项目')
  }

  const changed: Array<{ path: string; previous: string | null; next: string }> = []
  const conflicts: string[] = []
  let unchanged = 0
  for (const [path, next] of parsed.files) {
    let previous: string | null = null
    try {
      previous = await io.readFile(path)
    } catch {
      previous = null
    }
    if (previous === next) {
      unchanged += 1
      continue
    }
    if (previous !== null) conflicts.push(path)
    changed.push({ path, previous, next })
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupRoot = conflicts.length ? `.xxsbook-backup/${stamp}` : null
  const applied: typeof changed = []
  try {
    if (backupRoot) {
      for (const item of changed) {
        if (item.previous !== null) await io.writeFile(`${backupRoot}/${item.path}`, item.previous)
      }
      await io.writeFile(
        `${backupRoot}/import.json`,
        JSON.stringify(
          {
            projectId: parsed.manifest.projectId,
            importedAt: new Date().toISOString(),
            conflicts
          },
          null,
          2
        )
      )
    }
    for (const item of changed) {
      await io.writeFile(item.path, item.next)
      applied.push(item)
    }
  } catch (error) {
    for (const item of applied.reverse()) {
      try {
        if (item.previous === null) await io.remove(item.path)
        else await io.writeFile(item.path, item.previous)
      } catch {
        // 保留原错误；backupRoot 中仍有可人工恢复的副本。
      }
    }
    throw new Error(`项目包导入失败，已尝试回滚: ${error instanceof Error ? error.message : String(error)}`)
  }

  return {
    projectId: parsed.manifest.projectId,
    projectName: parsed.manifest.projectName,
    imported: changed.length,
    unchanged,
    conflicts,
    backupRoot
  }
}