import { app, net, safeStorage } from 'electron'
import type { Platform, PlatformHttpInit } from './types'
import { DEFAULT_FETCH_TIMEOUT_MS } from '../../../shared/core/constants'

/** Electron 宿主实现：userData / safeStorage / net.fetch */
export function createElectronPlatform(): Platform {
  return {
    userDataPath(): string {
      return app.getPath('userData')
    },
    isEncryptionAvailable(): boolean {
      return safeStorage.isEncryptionAvailable()
    },
    encryptString(plain: string): Buffer {
      return safeStorage.encryptString(plain)
    },
    decryptString(buf: Buffer): string {
      return safeStorage.decryptString(buf)
    },
    async httpFetch(url: string, init?: PlatformHttpInit): Promise<Response> {
      // 统一超时：用户 signal 与默认 timeout 合并，避免任一分支裸挂
      const timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
      const timeoutSignal = AbortSignal.timeout(timeoutMs)
      const signal = init?.signal
        ? AbortSignal.any([init.signal, timeoutSignal])
        : timeoutSignal
      try {
        const res = await net.fetch(url, {
          method: init?.method ?? 'GET',
          headers: init?.headers,
          body: init?.body,
          signal,
          redirect: init?.redirect ?? 'follow'
        })
        return res as unknown as Response
      } catch (e) {
        // 回退 global fetch 时必须留痕，禁止空吞
        const reason = e instanceof Error ? e.message : String(e)
        console.warn(`[platform] net.fetch 回退 global fetch：${url} → ${reason}`)
        return fetch(url, {
          method: init?.method ?? 'GET',
          headers: init?.headers,
          body: init?.body,
          signal,
          redirect: init?.redirect ?? 'follow'
        })
      }
    }
  }
}