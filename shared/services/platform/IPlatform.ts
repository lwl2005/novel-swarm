/**
 * 平台无关的宿主能力原语。
 *
 * 桌面注入 Electron 实现（net.fetch / safeStorage / app.getPath）；
 * 移动注入 Capacitor 实现（fetch / Preferences / Data directory）。
 *
 * shared 下的所有 service 只依赖此接口 —— 不允许直接 import
 * node:fs / electron / @capacitor。这是"加新工具两端自动生效"的红线。
 */
export type PlatformHttpInit = {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
  redirect?: RequestRedirect
}

/**
 * 平台加密与系统级能力的最小契约。
 *
 * 加密用 Uint8Array 而不是 Buffer —— 两端通用，避免移动端引入 Node 类型。
 */
export interface IPlatform {
  /** 应用数据根（配置、密钥、默认 novels 根等） */
  userDataPath(): string

  /** 密钥是否可用系统级加密（Electron safeStorage / 移动端 Preferences） */
  isEncryptionAvailable(): boolean

  /** 加密敏感字符串；返回两端原生的二进制（Uint8Array 通用） */
  encryptString(plain: string): Uint8Array

  /** 解密由 encryptString 产出的二进制 */
  decryptString(buf: Uint8Array): string

  /**
   * HTTP：Electron 优先 net.fetch（系统代理），移动用 global fetch。
   * 返回与 fetch Response 兼容的最小面 —— 两端都返回标准 Response。
   */
  httpFetch(url: string, init?: PlatformHttpInit): Promise<Response>

  /**
   * 读取项目外部文件（绝对路径 / FilePicker URI）。
   *
   * 桌面实现用 node:fs.readFileSync(absPath)；返回 Uint8Array。
   * 移动实现用 Capacitor FilePicker/convertFileSrc，把 content:// URI 转成 fetch-able URL 后取 ArrayBuffer。
   *
   * 用于 reference.importReferenceFile 这种"从用户选择的外部文件读入项目"的场景。
   * 项目内文件一律走 IProjectIO，不走此处。
   */
  readExternalFile(path: string): Promise<Uint8Array>

  /**
   * 是否具备多进程子代理能力。
   * 桌面 true（main 可 fork worker / 用 utilityProcess）；
   * 移动 false（WebView 内无多进程）—— 用于 runtime 过滤 spawn 工具。
   */
  canSpawnProcess(): boolean
}

// 注入点（模块级单例）

let _platform: IPlatform | null = null

export function setPlatform(p: IPlatform): void {
  _platform = p
}

export function getPlatform(): IPlatform {
  if (!_platform) {
    throw new Error('IPlatform 未注入：请在宿主入口调 setPlatform()')
  }
  return _platform
}

export function hasPlatform(): boolean {
  return _platform !== null
}