/**
 * Trend 服务宿主回调 —— 把不能静态依赖的能力拿进来。
 *
 * 桌面 main 注入器把 main 的 `getConfigInternal()` 和 `webSearch` 包装进这里。
 * 移动注入器把 mobile/api.ts 的 config + WebFetch 包装进这里。
 *
 * 只暴露 trend 真正用到的最小子集，避免意图扩散。
 *   - getConfig(): 拿到可读的 webSearchEnabled 字段（同步，复用现有 main 同步访问路径）
 *   - webSearch(q, limit): 走 web 服务（异步，复用 main 的 webSearch 实现）
 *
 * shared/trend 不再静态 import main/configService 或 main/web。
 */
import type { AppConfig } from '@shared/types'

export interface ITrendHost {
  /** 同步获取当前配置（用于 webSearchEnabled 等开关判断） */
  getConfig(): Pick<AppConfig, 'webSearchEnabled'>
  /** 联网搜索：交给 main/web 或移动 web 实现 */
  webSearch(
    query: string,
    maxHits?: number
  ): Promise<Array<{ title: string; url: string; snippet: string }>>
}

let _host: ITrendHost | null = null

export function setTrendHost(host: ITrendHost): void {
  _host = host
}

export function getTrendHost(): ITrendHost {
  if (!_host) {
    throw new Error('ITrendHost 未注入：请在宿主入口调 setTrendHost()')
  }
  return _host
}

export function hasTrendHost(): boolean {
  return _host !== null
}