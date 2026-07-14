/**
 * 跨平台 HTTP 工具：搜索 + 抓取正文。
 *
 * 桌面端：Electron net.fetch（系统代理），失败回退 global fetch。
 * 手机端：全局 fetch（Capacitor CapacitorHttp 已桥接原生 HTTP，绕 CORS）。
 *
 * 不依赖 projectService / configService / platform — 由 registry 调用方注入开关判断。
 */

export type SearchHit = {
  title: string
  url: string
  snippet: string
}

const FETCH_TIMEOUT = 15_000
const MAX_BODY = 12_000

function isBlockedUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (!['http:', 'https:'].includes(u.protocol)) return true
    const host = u.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host === '0.0.0.0' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host.startsWith('172.16.') ||
      host.startsWith('172.17.') ||
      host.startsWith('172.18.') ||
      host.startsWith('172.19.') ||
      host.startsWith('172.2') ||
      host.startsWith('172.30.') ||
      host.startsWith('172.31.')
    ) {
      return true
    }
    return false
  } catch {
    return true
  }
}

function explainFetchError(e: unknown, url: string): string {
  const msg = e instanceof Error ? e.message : String(e)
  const name = e instanceof Error ? e.name : ''
  if (name === 'AbortError' || /aborted|timeout/i.test(msg)) {
    return `请求超时: ${url}`
  }
  if (/ENOTFOUND|getaddrinfo|DNS/i.test(msg)) {
    return `DNS 解析失败（检查网络/代理）: ${url}`
  }
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|certificate|SSL|TLS|UNABLE_TO/i.test(msg)) {
    return `连接失败: ${msg}`
  }
  if (/fetch failed/i.test(msg)) {
    return `网络不可达（fetch failed）: ${url}`
  }
  return `请求失败: ${msg}`
}

/**
 * 跨平台 HTTP GET。
 * 桌面注入 httpFetchOverride（Electron net.fetch）；不注入走全局 fetch。
 */
let _httpFetchOverride: ((url: string, init?: RequestInit) => Promise<Response>) | null = null

export function setHttpFetchOverride(fn: (url: string, init?: RequestInit) => Promise<Response>): void {
  _httpFetchOverride = fn
}

export async function httpGet(
  url: string,
  opts?: { headers?: Record<string, string>; timeoutMs?: number }
): Promise<{ status: number; text: string; finalUrl: string }> {
  if (isBlockedUrl(url)) throw new Error(`禁止访问的 URL: ${url}`)
  const timeoutMs = opts?.timeoutMs ?? FETCH_TIMEOUT
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  const headers = {
    'User-Agent': 'xxs-novel-agent/1.0 (research; +local)',
    ...(opts?.headers ?? {})
  }
  try {
    let res: Response
    if (_httpFetchOverride) {
      try {
        res = await _httpFetchOverride(url, {
          method: 'GET',
          headers,
          signal: ac.signal,
          redirect: 'follow'
        })
      } catch {
        res = await fetch(url, { method: 'GET', headers, signal: ac.signal, redirect: 'follow' })
      }
    } else {
      res = await fetch(url, { method: 'GET', headers, signal: ac.signal, redirect: 'follow' })
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = await res.arrayBuffer()
    if (buf.byteLength > 2.5 * 1024 * 1024) throw new Error('响应体过大')
    const text = new TextDecoder('utf-8').decode(buf)
    return { status: res.status, text, finalUrl: res.url || url }
  } catch (e) {
    throw new Error(explainFetchError(e, url))
  } finally {
    clearTimeout(timer)
  }
}

export async function httpPostJson(
  url: string,
  body: unknown,
  timeoutMs = FETCH_TIMEOUT
): Promise<unknown> {
  if (isBlockedUrl(url)) throw new Error(`禁止访问的 URL: ${url}`)
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'xxs-novel-agent/1.0 (research; +local)'
  }
  try {
    let res: Response
    if (_httpFetchOverride) {
      try {
        res = await _httpFetchOverride(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: ac.signal
        })
      } catch {
        res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: ac.signal
        })
      }
    } else {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: ac.signal
      })
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } catch (e) {
    throw new Error(explainFetchError(e, url))
  } finally {
    clearTimeout(timer)
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&/gi, '&')
    .replace(/</gi, '<')
    .replace(/>/gi, '>')
    .replace(/"/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export async function fetchUrlText(url: string): Promise<{ title: string; text: string; finalUrl: string }> {
  const { text, finalUrl } = await httpGet(url)
  const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = titleMatch ? titleMatch[1].trim().slice(0, 200) : ''
  return { title, text: stripHtml(text).slice(0, MAX_BODY), finalUrl }
}

export async function webSearch(query: string, maxHits = 8): Promise<SearchHit[]> {
  const hits: SearchHit[] = []
  // DuckDuckGo HTML
  try {
    const r = await httpGet(`https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`)
    const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
    let m: RegExpExecArray | null
    let count = 0
    while ((m = re.exec(r.text)) && count < maxHits) {
      let href = m[1]
      if (href.startsWith('//duckduckgo.com/l/?uddg=')) {
        href = decodeURIComponent(href.replace(/^\/\/duckduckgo\.com\/l\/\?uddg=/, ''))
      }
      const title = stripHtml(m[2]).slice(0, 120)
      hits.push({ title, url: href, snippet: '' })
      count++
    }
  } catch {
    /* DDG unreachable */
  }
  if (hits.length >= 3) return hits
  // Bing
  try {
    const r = await httpGet(`https://www.bing.com/search?q=${encodeURIComponent(query)}`)
    const re = /<li class="b_algo">\s*<h2><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(r.text)) && hits.length < maxHits) {
      hits.push({ title: stripHtml(m[2]).slice(0, 120), url: m[1], snippet: '' })
    }
  } catch {
    /* Bing unreachable */
  }
  return hits
}