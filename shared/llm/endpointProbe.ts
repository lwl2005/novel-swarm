/**
 * OpenAI 兼容端点归一化与候选生成（纯函数，桌面/手机共用）。
 * 用户只贴一个 URL，系统尝试多种常见 base 形态，避免手填 /v1、模型名、预设堆。
 *
 * 支持常见形态：
 * - https://api.xxx.com
 * - https://api.xxx.com/v1
 * - https://openrouter.ai/api/v1
 * - …/v1/chat/completions（误贴完整路径）
 * - 局域网 http://192.168.x.x:port
 */

export type EndpointCandidate = {
  baseUrl: string
  reason: string
}

/** 去掉误贴的 API 路径尾巴，得到可拼 /models 的 base */
export function stripApiTail(url: string): string {
  let u = url.trim().replace(/\/+$/, '')
  // 完整路径误贴
  u = u.replace(/\/(?:v1\/)?chat\/completions$/i, '')
  u = u.replace(/\/(?:v1\/)?completions$/i, '')
  u = u.replace(/\/(?:v1\/)?messages$/i, '')
  u = u.replace(/\/models$/i, '')
  u = u.replace(/\/+$/, '')
  return u
}

/** 规范化用户粘贴的 URL；非法则抛错 */
export function normalizePastedBaseUrl(raw: string): string {
  const t = raw.trim()
  if (!t) throw new Error('请粘贴 Base URL')
  let withScheme = t
  if (!/^https?:\/\//i.test(withScheme)) {
    // 局域网 IP 默认 http；其余默认 https
    withScheme = /^(localhost|127\.0\.0\.1|\[?::1\]?|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(
      withScheme
    )
      ? `http://${withScheme}`
      : `https://${withScheme}`
  }
  let u: URL
  try {
    u = new URL(withScheme)
  } catch {
    throw new Error('Base URL 格式无效')
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('仅支持 http/https')
  }
  // 去掉 hash/query 噪声
  u.hash = ''
  u.search = ''
  return stripApiTail(u.toString())
}

/**
 * 由一个粘贴 URL 生成探测候选（去重、有序）。
 * 优先「原样 / 已有 v1」再补常见后缀。
 */
export function buildEndpointCandidates(raw: string): EndpointCandidate[] {
  const base = normalizePastedBaseUrl(raw)
  const out: EndpointCandidate[] = []
  const seen = new Set<string>()
  const push = (url: string, reason: string) => {
    const k = url.replace(/\/+$/, '')
    if (!k || seen.has(k)) return
    seen.add(k)
    out.push({ baseUrl: k, reason })
  }

  push(base, '原样')

  // 若已带 /v1 或 /api/v1，保留；否则补
  if (!/\/v1$/i.test(base) && !/\/api\/v1$/i.test(base)) {
    if (/\/api$/i.test(base)) {
      push(`${base}/v1`, '补 /v1')
    } else {
      push(`${base}/v1`, '补 /v1')
      push(`${base}/api/v1`, '补 /api/v1')
    }
  }

  // 去掉末尾 /v1 再试（有的网关 root 就行）
  if (/\/v1$/i.test(base)) {
    const parent = base.replace(/\/v1$/i, '')
    if (parent && parent !== base) push(parent, '去掉 /v1')
  }
  if (/\/api\/v1$/i.test(base)) {
    const parent = base.replace(/\/api\/v1$/i, '')
    if (parent) {
      push(parent, '去掉 /api/v1')
      push(`${parent}/v1`, '改为 /v1')
    }
  }

  return out
}

/** 从 /models 响应里抽 id 列表（兼容 data[] / models[] / 纯数组） */
export function parseModelsPayload(json: unknown): string[] {
  if (!json || typeof json !== 'object') return []
  const o = json as Record<string, unknown>
  const arr = Array.isArray(o.data)
    ? o.data
    : Array.isArray(o.models)
      ? o.models
      : Array.isArray(json)
        ? (json as unknown[])
        : null
  if (!arr) return []
  const ids: string[] = []
  for (const item of arr) {
    if (typeof item === 'string' && item.trim()) ids.push(item.trim())
    else if (item && typeof item === 'object') {
      const id = (item as { id?: unknown }).id
      if (typeof id === 'string' && id.trim()) ids.push(id.trim())
    }
  }
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b))
}

/**
 * 自动选一个「写书优先」模型：Claude > GPT-4o/5 > DeepSeek > Qwen > 列表第一。
 */
export function pickPreferredModel(models: string[], previous?: string): string {
  if (previous && models.includes(previous)) return previous
  if (!models.length) return previous?.trim() || ''

  const rank = (id: string): number => {
    const s = id.toLowerCase()
    if (/claude.*sonnet|sonnet.*claude/.test(s)) return 100
    if (/claude.*opus|opus.*claude/.test(s)) return 95
    if (/claude/.test(s)) return 90
    if (/gpt-4o|gpt-5|o3|o4-mini/.test(s)) return 80
    if (/gpt-4\.1|gpt-4-turbo/.test(s)) return 75
    if (/deepseek-chat|deepseek-v3|deepseek-reasoner/.test(s)) return 70
    if (/qwen.*plus|qwen.*max|qwen2\.5/.test(s)) return 65
    if (/gemini.*pro|gemini-2/.test(s)) return 60
    // 排除明显 embedding / tts / image
    if (/embed|tts|whisper|dall-e|image|moderation|rerank/.test(s)) return -50
    return 10
  }

  let best = models[0]!
  let bestScore = rank(best)
  for (const m of models) {
    const sc = rank(m)
    if (sc > bestScore) {
      best = m
      bestScore = sc
    }
  }
  return best
}

/** 无 models 列表时的探活兜底模型名（按常见中转） */
export const FALLBACK_PROBE_MODELS = [
  'gpt-4o-mini',
  'gpt-4o',
  'claude-sonnet-4-20250514',
  'claude-3-5-sonnet-20241022',
  'deepseek-chat',
  'qwen-plus'
] as const

export type ProbeStepResult =
  | {
      ok: true
      baseUrl: string
      models: string[]
      preferredModel: string
      modelsFromList: boolean
      candidateReason: string
    }
  | {
      ok: false
      tried: Array<{ baseUrl: string; error: string }>
      message: string
    }