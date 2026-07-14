import type { Platform } from './types'

let platform: Platform | null = null

/** 进程启动时注入一次；未注入则抛错，避免静默写错路径 */
export function setPlatform(p: Platform): void {
  platform = p
}

export function getPlatform(): Platform {
  if (!platform) {
    throw new Error('Platform 未初始化：请在宿主入口调用 setPlatform()')
  }
  return platform
}

export function hasPlatform(): boolean {
  return platform !== null
}