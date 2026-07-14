/**
 * 平台无关的项目文件 IO 契约。
 *
 * 桌面端注入 NodeProjectIO（内部同步 fs 包 Promise）；
 * 手机端注入 MfsProjectIO（Capacitor Filesystem 异步）。
 *
 * 纯逻辑 service（continuity / skills / gates 等）只依赖此接口，
 * 不直接 import node:fs 或 mobile/fs，实现桌面与手机共享一份业务代码。
 *
 * 路径语义：所有 relPath 均为项目内相对路径（正斜杠，无 .. / 无绝对路径）。
 * 路径越界检查由各端注入时自行处理。
 */
import YAML from 'yaml'

export const YAML_PARSE_FAILED = Symbol('yaml-parse-failed')

export interface IProjectIO {
  /** 读取项目内文件；不存在抛错 */
  readFile(relPath: string): Promise<string>

  /** 文件是否存在 */
  exists(relPath: string): Promise<boolean>

  /** 写入文件（自动建父目录） */
  writeFile(relPath: string, content: string): Promise<void>

  /** 列出目录下文件名（不含子目录路径前缀）；不存在返回空数组 */
  listDir(relPath?: string): Promise<string[]>

  /** 递归搜索项目文本文件中包含 query 的行 */
  search(
    query: string,
    maxHits?: number
  ): Promise<Array<{ path: string; line: number; text: string }>>

  /** 读取并解析 YAML；不存在或解析失败返回空对象 */
  readYaml<T = unknown>(relPath: string): Promise<T>

  /** 序列化为 YAML 并写入 */
  writeYaml<T = unknown>(relPath: string, data: T): Promise<void>

  /** 删除文件或目录（recursive） */
  remove(relPath: string, recursive?: boolean): Promise<void>

  /** 获取文件/目录状态 */
  stat(
    relPath: string
  ): Promise<{ type: 'file' | 'directory'; size: number; mtime: number } | null>
}

/**
 * 模块级注入点：纯逻辑 service 通过此引用获取 IO。
 *
 * 桌面端在进程启动时调 setProjectIO(new NodeProjectIO())；
 * 手机端在 createMobileApi 时调 setProjectIO(new MfsProjectIO(...))。
 *
 * 未注入时抛错——避免静默写错位置。
 */
let _io: IProjectIO | null = null

export function setProjectIO(io: IProjectIO): void {
  _io = io
}

export function getProjectIO(): IProjectIO {
  if (!_io) {
    throw new Error('ProjectIO 未注入：请在宿主入口调 setProjectIO()')
  }
  return _io
}

export function hasProjectIO(): boolean {
  return _io !== null
}

// ── YAML 便捷工具（给 backend 实现复用） ──────────────────────────

/**
 * 安全 YAML.parse：解析失败返回 YAML_PARSE_FAILED 哨兵。
 * 各 backend 的 readYaml 实现可调此函数。
 * 也兼容纯 JSON 文本（手机旧布局 catalog.json / meta.json）。
 */
export function safeYamlParse<T = unknown>(text: string): T | typeof YAML_PARSE_FAILED {
  if (!text || !text.trim()) return {} as T
  try {
    const parsed = YAML.parse(text)
    return (parsed ?? {}) as T
  } catch {
    try {
      return JSON.parse(text) as T
    } catch {
      return YAML_PARSE_FAILED
    }
  }
}

export function yamlStringify<T = unknown>(data: T): string {
  return YAML.stringify(data, { lineWidth: 0 })
}