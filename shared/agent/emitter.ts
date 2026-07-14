/**
 * 平台无关的 Agent 事件发射/订阅接口。
 *
 * 桌面 main runtime 拿到的是 IpcAgentEmitter —— emit 走 webContents.send，订阅侧由 preload 的 ipcRenderer.on 负责；
 * 移动 runtime 拿到的是 InMemoryAgentEmitter —— emit 直接遍历 listeners Set，订阅/取消订阅就在同一进程。
 *
 * shared 下的 BookRunner / tools registry / runtime 主循环统一调 IAgentEmitter.emit(event)，
 * 不关心事件最终走 IPC 还是内存广播。
 *
 * 资源闭环红线：
 * - subscribe 必须返回 unsubscribe，避免组件卸载后 listener 累积
 * - emit 遍历期间对单个 listener 抛错不能中断其他 listener（已有 try/catch 包裹）
 */
import type { AgentEvent } from '@shared/types'

/**
 * emit 侧：把一个 AgentEvent 推给所有订阅者。
 * 桌面实现等价于 webContents.send(IPC.AGENT_EVENT, event)；
 * 移动实现等价于 for (l of listeners) l(event)。
 */
export type AgentEmit = (event: AgentEvent) => void

/**
 * 订阅侧：注册一个 listener，返回取消订阅函数。
 * 桌面此函数挂在 window.api.agent.onEvent（preload 实现）；
 * 移动此函数由 mobile/api.ts 的 listeners Set 实现。
 */
export type AgentSubscribe = (handler: (event: AgentEvent) => void) => () => void

/**
 * 完整 emitter：既有 emit 又有 subscribe。
 *
 * shared 里 runtime/runner 只用 emit；宿主入口（createMobileApi / preload）用 subscribe 挂接 UI。
 * 把两者放进同一接口是为了让 ToolContext 能拿到一个完整的 emitter 注入，
 * 而不是两个散落参数 —— 简化 runtime 的参数表。
 */
export interface IAgentEmitter {
  /** 向所有订阅者推送一个事件 */
  emit: AgentEmit
  /** 订阅事件流，返回 unsubscribe */
  subscribe: AgentSubscribe
}

// ─── 注入点（模块级单例） ──────────────────────────────────────────────

let _emitter: IAgentEmitter | null = null

export function setAgentEmitter(emitter: IAgentEmitter): void {
  _emitter = emitter
}

export function getAgentEmitter(): IAgentEmitter {
  if (!_emitter) {
    throw new Error('IAgentEmitter 未注入：请在宿主入口调 setAgentEmitter()')
  }
  return _emitter
}

export function hasAgentEmitter(): boolean {
  return _emitter !== null
}