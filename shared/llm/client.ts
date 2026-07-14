/**
 * 平台无关的 LLM 客户端接口。
 *
 * 桌面注入 OpenAiClient（openai npm 包，含流式 / usage / 重试）；
 * 移动注入 FetchClient（裸 fetch，非流式内部切片模拟）。
 *
 * shared 下所有调用 LLM 的地方（tools/registry / bookRunner / skills evolve 等）
 * 一律走此接口，不直接 import openai —— 这样"加新工具、两端自动有"。
 *
 * 兼容 SkillChatComplete 的极简形式（system+user → string），
 * 见下方 chatSimple 便捷方法。
 */
import type { LlmChatMessage, ToolDefinition } from '@shared/types'

export type LlmRole = string

export type ChatCompletionResult = {
  content: string
  toolCalls: Array<{ id: string; name: string; arguments: string }>
  finishReason: string | null
  usage?: {
    promptTokens: number
    completionTokens: number
    totalTokens: number
  }
}

/**
 * 流式与取消控制。
 *
 * onTextDelta 用于流式 token 推送；signal 用于上层取消（BookRunner 暂停 / run timeout）。
 * 两端实现都要支持 AbortSignal —— 移动 fetch 也走 AbortController。
 */
export type StreamHandlers = {
  onTextDelta?: (text: string) => void
  signal?: AbortSignal
  /** 写入 usage 账本（仅桌面有此账本，移动端为空实现） */
  runId?: string
  chapterId?: string
}

export type ChatOptions = {
  role: LlmRole
  messages: LlmChatMessage[]
  tools?: ToolDefinition[]
  stream?: boolean
  handlers?: StreamHandlers
}

/**
 * LLM 客户端最小面。
 *
 * chat()  是主入口，完整签名 覆盖桌面/移动所有场景。
 * chatSimple() 是 SkillChatComplete 兼容口，给 skills evolve 之类只需 system+user 的纯文本调用。
 */
export interface ILlmClient {
  /** 完整 LLM 调用：含 tools / stream / usage / 重试 */
  chat(opts: ChatOptions): Promise<ChatCompletionResult>

  /** 极简口：(system, user) → result.content */
  chatSimple(input: { system: string; user: string; signal?: AbortSignal }): Promise<string>

  /** 列出当前 provider 可用模型 —— SettingsPage 自动获取按钮两端共用 */
  listModels(): Promise<{ ok: boolean; models: string[]; message: string }>

  /** 探活连接 —— SettingsPage 测试按钮两端共用 */
  testConnection(): Promise<{ ok: boolean; message: string; toolsSupported?: boolean }>
}

// 注入点（模块级单例）

let _client: ILlmClient | null = null

export function setLlmClient(client: ILlmClient): void {
  _client = client
}

export function getLlmClient(): ILlmClient {
  if (!_client) {
    throw new Error('ILlmClient 未注入：请在宿主入口调 setLlmClient()')
  }
  return _client
}

export function hasLlmClient(): boolean {
  return _client !== null
}