import OpenAI from 'openai'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import type { LlmChatMessage, ToolDefinition } from '@shared/types'
import {
  buildEndpointCandidates,
  FALLBACK_PROBE_MODELS,
  parseModelsPayload,
  pickPreferredModel
} from '@shared/llm/endpointProbe'
import { getAgentLlmOptions, getConfigInternal } from '../configService'
import { appendUsage } from './usage'

export type StreamHandlers = {
  onTextDelta?: (text: string) => void
  signal?: AbortSignal
  /** 可选：写入 usage 账本 */
  runId?: string
  chapterId?: string
}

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

function toOpenAIMessages(messages: LlmChatMessage[]): ChatCompletionMessageParam[] {
  return messages.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'tool' as const,
        content: m.content ?? '',
        tool_call_id: m.tool_call_id ?? ''
      }
    }
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return {
        role: 'assistant' as const,
        content: m.content,
        tool_calls: m.tool_calls
      }
    }
    return {
      role: m.role as 'system' | 'user' | 'assistant',
      content: m.content ?? ''
    }
  })
}

function createClient(
  baseUrl: string,
  apiKey: string,
  timeoutMs: number,
  maxRetries: number
): OpenAI {
  return new OpenAI({
    apiKey: apiKey || 'no-key',
    baseURL: baseUrl.replace(/\/$/, ''),
    timeout: timeoutMs,
    maxRetries: Math.max(0, maxRetries)
  })
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('已取消'))
      return
    }
    const t = setTimeout(resolve, ms)
    const onAbort = (): void => {
      clearTimeout(t)
      reject(new Error('已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function isRetryable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { status?: number; code?: string; message?: string }
  if (e.status === 429 || e.status === 500 || e.status === 502 || e.status === 503) return true
  if (e.code === 'ECONNRESET' || e.code === 'ETIMEDOUT') return true
  const msg = (e.message ?? '').toLowerCase()
  return msg.includes('timeout') || msg.includes('network') || msg.includes('fetch failed')
}

async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number,
  signal?: AbortSignal
): Promise<T> {
  let last: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) throw new Error('已取消')
    try {
      return await fn()
    } catch (e) {
      last = e
      if (attempt >= maxRetries || !isRetryable(e) || signal?.aborted) throw e
      const delay = Math.min(8000, 500 * 2 ** attempt)
      await sleep(delay, signal)
    }
  }
  throw last
}

/** 无 usage 时按字符粗估（中英混合约 2 字/token） */
function estimateTokensFromMessages(
  messages: LlmChatMessage[],
  content: string
): { promptTokens: number; completionTokens: number } {
  const promptChars = messages.reduce((a, m) => a + String(m.content ?? '').length, 0)
  return {
    promptTokens: Math.max(1, Math.ceil(promptChars / 2)),
    completionTokens: Math.max(0, Math.ceil(String(content ?? '').length / 2))
  }
}

function recordUsage(opts: {
  role: string
  model: string
  promptTokens: number
  completionTokens: number
  runId?: string
  chapterId?: string
}): void {
  try {
    appendUsage({
      model: opts.model,
      role: opts.role,
      promptTokens: opts.promptTokens,
      completionTokens: opts.completionTokens,
      runId: opts.runId,
      chapterId: opts.chapterId
    })
  } catch {
    /* usage 失败不阻断对话 */
  }
}

export async function chatCompletion(opts: {
  role: string
  messages: LlmChatMessage[]
  tools?: ToolDefinition[]
  stream?: boolean
  handlers?: StreamHandlers
}): Promise<ChatCompletionResult> {
  const { provider, model, temperature } = getAgentLlmOptions(opts.role)
  if (!provider.apiKey) {
    throw new Error('未配置 API Key，请先在设置中填写')
  }

  const maxRetries = provider.maxRetries ?? 0
  const client = createClient(
    provider.baseUrl,
    provider.apiKey,
    provider.timeoutMs,
    0 // 我们自己做指数退避，避免 SDK 与外层双重重试
  )
  const messages = toOpenAIMessages(opts.messages)
  const tools = opts.tools
  const signal = opts.handlers?.signal

  if (opts.stream) {
    // 流式重试会向 UI 重复发送 delta（旧 delta 已渲染无法回滚）。
    // 流式根调用本就只有一次（depth=0），重试代价 > 价值 —— 直接禁重试，失败抛回上层。
    return withRetry(
      async () => {
        // stream_options 部分兼容网关不支持时会忽略
        const stream = await client.chat.completions.create(
          {
            model,
            temperature,
            messages,
            tools: tools?.length ? tools : undefined,
            stream: true
          },
          { signal }
        )

        let content = ''
        const toolMap = new Map<number, { id: string; name: string; arguments: string }>()
        let finishReason: string | null = null

        for await (const chunk of stream) {
          if (signal?.aborted) throw new Error('已取消')
          const choice = chunk.choices[0]
          if (!choice) continue
          finishReason = choice.finish_reason ?? finishReason
          const delta = choice.delta
          if (delta?.content) {
            content += delta.content
            opts.handlers?.onTextDelta?.(delta.content)
          }
          if (delta?.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0
              const prev = toolMap.get(idx) ?? { id: '', name: '', arguments: '' }
              if (tc.id) prev.id = tc.id
              if (tc.function?.name) prev.name += tc.function.name
              if (tc.function?.arguments) prev.arguments += tc.function.arguments
              toolMap.set(idx, prev)
            }
          }
        }

        const toolCalls = [...toolMap.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, v]) => v)
          .filter((v) => v.name)

        const est = estimateTokensFromMessages(opts.messages, content)
        const usageAcc = {
          promptTokens: est.promptTokens,
          completionTokens: est.completionTokens,
          totalTokens: est.promptTokens + est.completionTokens
        }
        recordUsage({
          role: opts.role,
          model,
          promptTokens: usageAcc.promptTokens,
          completionTokens: usageAcc.completionTokens,
          runId: opts.handlers?.runId,
          chapterId: opts.handlers?.chapterId
        })

        return { content, toolCalls, finishReason, usage: usageAcc }
      },
      0, // 流式禁重试：旧 delta 已渲染无法回滚，重试会重复发送
      signal
    )
  }

  return withRetry(
    async () => {
      const res = await client.chat.completions.create(
        {
          model,
          temperature,
          messages,
          tools: tools?.length ? tools : undefined,
          stream: false
        },
        { signal }
      )

      const msg = res.choices[0]?.message
      const toolCalls =
        msg?.tool_calls?.map((tc) => ({
          id: tc.id,
          name: tc.function.name,
          arguments: tc.function.arguments
        })) ?? []

      const content = msg?.content ?? ''
      let usageAcc: {
        promptTokens: number
        completionTokens: number
        totalTokens: number
      }
      if (res.usage) {
        usageAcc = {
          promptTokens: res.usage.prompt_tokens ?? 0,
          completionTokens: res.usage.completion_tokens ?? 0,
          totalTokens: res.usage.total_tokens ?? 0
        }
      } else {
        const est = estimateTokensFromMessages(opts.messages, content)
        usageAcc = {
          promptTokens: est.promptTokens,
          completionTokens: est.completionTokens,
          totalTokens: est.promptTokens + est.completionTokens
        }
      }
      recordUsage({
        role: opts.role,
        model,
        promptTokens: usageAcc.promptTokens,
        completionTokens: usageAcc.completionTokens,
        runId: opts.handlers?.runId,
        chapterId: opts.handlers?.chapterId
      })

      return {
        content,
        toolCalls,
        finishReason: res.choices[0]?.finish_reason ?? null,
        usage: usageAcc
      }
    },
    maxRetries,
    signal
  )
}

export async function testConnection(): Promise<{
  ok: boolean
  message: string
  toolsSupported?: boolean
}> {
  try {
    const { provider, model } = getAgentLlmOptions('orchestrator')
    if (!provider.apiKey) return { ok: false, message: 'API Key 为空' }
    const client = createClient(
      provider.baseUrl,
      provider.apiKey,
      Math.min(provider.timeoutMs, 30_000),
      0
    )

    // 1) 基础连通
    const res = await client.chat.completions.create({
      model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 5
    })
    const text = res.choices[0]?.message?.content ?? ''

    // 2) tools 支持探测
    let toolsSupported = false
    try {
      const toolRes = await client.chat.completions.create({
        model,
        messages: [
          {
            role: 'user',
            content: 'Call the tool ping_tool with message hi. Do not answer otherwise.'
          }
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'ping_tool',
              description: 'connectivity probe',
              parameters: {
                type: 'object',
                properties: { message: { type: 'string' } },
                required: ['message']
              }
            }
          }
        ],
        tool_choice: 'auto',
        max_tokens: 64
      })
      const tcs = toolRes.choices[0]?.message?.tool_calls
      toolsSupported = Array.isArray(tcs) && tcs.length > 0
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return {
        ok: true,
        toolsSupported: false,
        message: `基础连通成功 (${model}): ${text.slice(0, 40) || 'ok'}；tools 探测失败: ${msg}`
      }
    }

    return {
      ok: true,
      toolsSupported,
      message: toolsSupported
        ? `连通成功且支持 tools (${model}): ${text.slice(0, 40) || 'ok'}`
        : `连通成功但未返回 tool_calls (${model})。写书 Agent 可能无法调工具，请换支持 function calling 的模型。`
    }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
}

/** 供写盘确认等使用 */
export function getWriteMode(): 'auto' | 'confirm' {
  return getConfigInternal().writeMode
}

/**
 * 拉取当前 Provider 的 /models 列表。
 * 失败时返回空数组与原因，UI 仍允许手输——对应「自动获取模型」按钮。
 */
export async function listModels(): Promise<{
  ok: boolean
  models: string[]
  message: string
}> {
  try {
    const { provider } = getAgentLlmOptions('orchestrator')
    if (!provider.apiKey) return { ok: false, models: [], message: 'API Key 为空' }
    const client = createClient(
      provider.baseUrl,
      provider.apiKey,
      Math.min(provider.timeoutMs, 15_000),
      0
    )
    const page = await client.models.list()
    const ids = page.data.map((m) => m.id).filter(Boolean).sort()
    if (!ids.length) return { ok: false, models: [], message: 'Provider 返回空列表' }
    return { ok: true, models: ids, message: `已获取 ${ids.length} 个模型` }
  } catch (e) {
    return {
      ok: false,
      models: [],
      message: e instanceof Error ? e.message : String(e)
    }
  }
}

export type ProbeEndpointResult = {
  ok: boolean
  message: string
  baseUrl?: string
  models?: string[]
  preferredModel?: string
  modelsFromList?: boolean
  chatOk?: boolean
  chatMessage?: string
  tried?: Array<{ baseUrl: string; error: string }>
}

/**
 * 粘贴 URL + Key → 试多种 base 形态 → 拉 /models → 选模型 → 可选 chat 探活。
 * 不写盘；调用方写 draft。
 */
export async function probeEndpoint(input: {
  baseUrl: string
  apiKey?: string
  previousModel?: string
  testChat?: boolean
}): Promise<ProbeEndpointResult> {
  const doChat = input.testChat !== false
  let candidates
  try {
    candidates = buildEndpointCandidates(input.baseUrl)
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }

  // Key：入参优先；否则用当前 active provider 已存 key
  let apiKey = (input.apiKey ?? '').trim()
  if (!apiKey || apiKey === '***') {
    try {
      const { provider } = getAgentLlmOptions('orchestrator')
      if (provider.apiKey) apiKey = provider.apiKey
    } catch {
      /* ignore */
    }
  }
  if (!apiKey) {
    return { ok: false, message: '请先填 API Key，再自动探测' }
  }

  const tried: Array<{ baseUrl: string; error: string }> = []
  const timeoutMs = 12_000

  for (const c of candidates) {
    try {
      const client = createClient(c.baseUrl, apiKey, timeoutMs, 0)
      let models: string[] = []
      let modelsFromList = false
      try {
        const page = await client.models.list()
        models = parseModelsPayload(page)
        modelsFromList = models.length > 0
      } catch (e) {
        // /models 失败不立刻放弃：部分中转只开 chat
        const msg = e instanceof Error ? e.message : String(e)
        if (!doChat) {
          tried.push({ baseUrl: c.baseUrl, error: `models: ${msg}` })
          continue
        }
      }

      const preferred = pickPreferredModel(models, input.previousModel)
      const probeModels = preferred
        ? [preferred, ...FALLBACK_PROBE_MODELS.filter((m) => m !== preferred)]
        : [...FALLBACK_PROBE_MODELS]

      if (!doChat) {
        if (!models.length) {
          tried.push({ baseUrl: c.baseUrl, error: '无 models 且未探活' })
          continue
        }
        return {
          ok: true,
          message: `可用端点 ${c.baseUrl}（${c.reason}）· ${models.length} 个模型 · 优选 ${preferred}`,
          baseUrl: c.baseUrl,
          models,
          preferredModel: preferred,
          modelsFromList,
          chatOk: undefined
        }
      }

      let chatOk = false
      let chatMessage = ''
      let usedModel = preferred
      for (const m of probeModels.slice(0, models.length ? 3 : FALLBACK_PROBE_MODELS.length)) {
        try {
          const res = await client.chat.completions.create({
            model: m,
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 5
          })
          const text = res.choices[0]?.message?.content ?? ''
          chatOk = true
          usedModel = m
          chatMessage = text.slice(0, 40) || 'ok'
          break
        } catch (e) {
          chatMessage = e instanceof Error ? e.message : String(e)
        }
      }

      if (!chatOk && !models.length) {
        tried.push({ baseUrl: c.baseUrl, error: chatMessage || 'chat 失败' })
        continue
      }

      const finalModel = models.includes(usedModel)
        ? usedModel
        : preferred || usedModel
      const finalModels =
        models.length > 0
          ? models
          : finalModel
            ? [finalModel]
            : []

      return {
        ok: true,
        message: [
          `可用端点 ${c.baseUrl}（${c.reason}）`,
          modelsFromList ? `${models.length} 个模型` : '无 /models，已用 chat 探活',
          `模型 ${finalModel}`,
          chatOk ? `连通 ${chatMessage}` : `chat 未通：${chatMessage}`
        ].join(' · '),
        baseUrl: c.baseUrl,
        models: finalModels,
        preferredModel: finalModel,
        modelsFromList,
        chatOk,
        chatMessage
      }
    } catch (e) {
      tried.push({
        baseUrl: c.baseUrl,
        error: e instanceof Error ? e.message : String(e)
      })
    }
  }

  const detail = tried
    .slice(0, 4)
    .map((t) => `${t.baseUrl}: ${t.error.slice(0, 80)}`)
    .join(' | ')
  return {
    ok: false,
    message: `未能探测到可用端点。${detail || '请检查 URL / Key / 网络'}`,
    tried
  }
}