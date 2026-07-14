/**
 * 宿主无关平台能力。services 只依赖此接口，不直接 import electron。
 * Electron / 未来 Android 各自注入实现。
 */
export type PlatformHttpInit = {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
  redirect?: RequestRedirect
}

export type Platform = {
  /** 应用数据根（配置、密钥、默认 novels） */
  userDataPath(): string
  /** 密钥是否可用系统级加密 */
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(buf: Buffer): string
  /**
   * HTTP：Electron 优先 net.fetch（系统代理），其它宿主用 global fetch。
   * 返回与 fetch Response 兼容的最小面。
   */
  httpFetch(url: string, init?: PlatformHttpInit): Promise<Response>
}