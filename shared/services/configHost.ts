/**
 * 配置访问宿主回调 —— 把"读当前 AppConfig"从平台注入。
 *
 * 桌面 main 注入器包装 `getConfigInternal()` 同步访问。
 * 移动注入器包装 Preferences 读取（异步结果在内部 await 并缓存）。
 *
 * shared 下所有需要读配置的 service（web/trend/gacha 等）都走此接口，
 * 不直接静态 import main/configService 或 mobile/Preferences。
 *
 * 当前暴露已知的 web/trend 用到的字段；后续需要更多时再扩张。
 * 只挑字段而不是返回全 AppConfig：避免在 service 层暴露未知配置。
 */
import type { AppConfig } from '@shared/types'

export type ReadOnlyConfig = Pick<
  AppConfig,
  'webSearchEnabled' | 'webSearchProvider' | 'webSearchApiKey'
>

export interface IConfigHost {
  /** 同步获取只读配置视图；未注入实现应返回 {} 让调用方各自取默认值 */
  getConfig(): ReadOnlyConfig
}

let _host: IConfigHost | null = null

export function setConfigHost(host: IConfigHost): void {
  _host = host
}

export function getConfigHost(): IConfigHost | null {
  return _host
}

/** 有 host 用 host，没 host 时认为联网默认开启 */
export function isWebSearchEnabled(): boolean {
  return _host?.getConfig().webSearchEnabled !== false
}