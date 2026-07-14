/**
 * 只读联网（shared 异步版）：搜索 + 抓取正文。
 *
 * 与桌面 main/services/web/index.ts 行为对齐：
 * - HTTP 走 IPlatform.httpFetch（桌面 net.fetch + 回退；移动 fetch）
 * - 配置走 IConfigHost（webSearchEnabled / provider / apiKey）
 * - 文件写入走 IProjectIO.writeFile（saveResearchNote）
 *
 * 失败降级：Bing → Baidu → DDG 顺序自动降级；Tavily 可选；不抛异常崩写章。
 * 联网关闭时 webSearch 直接抛错（调用方各自降级处理）。
 *
 * Node Buffer.from → atob + TextDecoder，两端通用。
 */
import { getProjectIO } from './projectIO'
import { getPlatform } from './platform/IPlatform'
import { getConfigHost } from './configHost'

export type SearchHit = {
  title: string
  url: string
  snippet: string
}

const FETCH_TIMEOUT = 15_000
const MAX_BODY = 12_000

function assertWebEnabled(): void {
  if (getConfigHost()?.getConfig().webSearchEnabled === false) {
    throw new Error('联网已关闭（设置中开启 webSearchEnabled）')
  }
}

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
    return `网络不可达（fetch failed，常见原因：墙/代理/DDG 被拦）。目标: ${
      new URL(url).hostname
    }`
  }
  return msg || '未知网络错误'
}

/** 宿主 httpFetch 优先，失败再 global fetch */
async function httpGet(
  url: string,
  opts?: { timeoutMs?: number; headers?: Record<string, string> }
): Promise<{ status: number; text: string; finalUrl: string }> {
  if (isBlockedUrl(url)) throw new Error(`禁止访问的 URL: ${url}`)
  const timeoutMs = opts?.timeoutMs ?? FETCH_TIMEOUT
  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    ...opts?.headers
  }

  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    let res: Response
    try {
      res = await getPlatform().httpFetch(url, {
        method: 'GET',
        headers,
        signal: ac.signal,
        redirect: 'follow'
      })
    } catch {
      res = await fetch(url, {
        method: 'GET',
        headers,
        signal: ac.signal,
        redirect: 'follow'
      })
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = await res.arrayBuffer()
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: false }).decode(buf)
    } catch {
      text = new TextDecoder('utf-8').decode(buf)
    }
    if (text.length > MAX_BODY * 2) text = text.slice(0, MAX_BODY * 2)
    return {
      status: res.status,
      text,
      finalUrl: res.url || url
    }
  } catch (e) {
    throw new Error(explainFetchError(e, url))
  } finally {
    clearTimeout(timer)
  }
}

async function httpPostJson(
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
    try {
      res = await getPlatform().httpFetch(url, {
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
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 解码 Bing 重定向 URL：/ck/a?...&u=a1<base64> 或标准 http(s)://。
 *
 * Buffer.from(raw.slice(2), 'base64').toString('utf8') 的跨平台替代：
 * 用 atob + TextDecoder。atob 在主进程和 WebView Worker 中都通用。
 */
function decodeBingUrl(href: string): string {
  try {
    if (href.startsWith('http')) return href
    const u = href.match(/[?&]u=([^&]+)/)?.[1]
    if (!u) return href.startsWith('//') ? `https:${href}` : href
    const raw = decodeURIComponent(u)
    if (raw.startsWith('a1')) {
      try {
        // atob → binary string → Uint8Array → TextDecoder
        const bin = atob(raw.slice(2))
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        return new TextDecoder('utf-8').decode(bytes)
      } catch {
        return raw
      }
    }
    if (raw.startsWith('http')) return raw
    return href
  } catch {
    return href
  }
}

/** Bing HTML（国内可达性通常好于 DDG） */
async function searchBing(query: string, max = 5): Promise<SearchHit[]> {
  const q = encodeURIComponent(query)
  const { text: html } = await httpGet(`https://www.bing.com/search?q=${q}&setlang=zh-CN`)
  const hits: SearchHit[] = []
  const re =
    /<li class="b_algo"[\s\S]*?<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<p[^>]*>([\s\S]*?)<\/p>|<div class="b_caption"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>)/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) && hits.length < max) {
    const url = decodeBingUrl(m[1] as string)
    const title = stripHtml(m[2] as string)
    const snippet = stripHtml((m[3] ?? m[4] ?? '') as string)
    if (url && title && !isBlockedUrl(url)) hits.push({ title, url, snippet })
  }
  return hits
}

/** 百度 HTML */
async function searchBaidu(query: string, max = 5): Promise<SearchHit[]> {
  const q = encodeURIComponent(query)
  const { text: html } = await httpGet(`https://www.baidu.com/s?wd=${q}`)
  const hits: SearchHit[] = []
  const re =
    /<h3[^>]*class="[^"]*(?:c-title|t)[^"]*"[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  let m: RegExpExecArray | null
  const seen = new Set<string>()
  while ((m = re.exec(html)) && hits.length < max) {
    let url = m[1] as string
    const title = stripHtml(m[2] as string)
    if (!title || title.length < 2) continue
    if (url.startsWith('//')) url = 'https:' + url
    if (seen.has(title)) continue
    seen.add(title)
    hits.push({
      title,
      url: url.startsWith('http') ? url : `https://www.baidu.com${url}`,
      snippet: ''
    })
  }
  if (hits.length) {
    const abs = [...html.matchAll(/class="c-abstract"[^>]*>([\s\S]*?)<\/(?:span|div)/gi)]
    hits.forEach((h, i) => {
      if (abs[i]) h.snippet = stripHtml(abs[i][1] as string).slice(0, 300)
    })
  }
  return hits
}

/** DuckDuckGo HTML（海外/代理环境） */
async function searchDuckDuckGo(query: string, max = 5): Promise<SearchHit[]> {
  const q = encodeURIComponent(query)
  const { text: html } = await httpGet(`https://html.duckduckgo.com/html/?q=${q}`)
  const hits: SearchHit[] = []
  const re =
    /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/)/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) && hits.length < max) {
    let url = m[1] as string
    try {
      const uddg = url.match(/uddg=([^&]+)/)?.[1]
      if (uddg) url = decodeURIComponent(uddg)
    } catch {
      /* keep */
    }
    const title = stripHtml(m[2] as string)
    const snippet = stripHtml((m[3] ?? '') as string)
    if (url && title && !isBlockedUrl(url)) hits.push({ title, url, snippet })
  }
  if (!hits.length) {
    const re2 = /uddg=([^&"]+)/g
    const titles = [...html.matchAll(/class="result__a"[^>]*>([\s\S]*?)<\/a>/gi)]
    let i = 0
    let um: RegExpExecArray | null
    while ((um = re2.exec(html)) && hits.length < max) {
      try {
        const url = decodeURIComponent(um[1] as string)
        const title = stripHtml((titles[i]?.[1] ?? url) as string)
        i++
        if (!isBlockedUrl(url)) hits.push({ title, url, snippet: '' })
      } catch {
        /* skip */
      }
    }
  }
  return hits
}

async function searchTavily(
  query: string,
  apiKey: string,
  max = 5
): Promise<SearchHit[]> {
  const data = (await httpPostJson('https://api.tavily.com/search', {
    api_key: apiKey,
    query,
    max_results: max,
    include_answer: false
  })) as {
    results?: Array<{ title?: string; url?: string; content?: string }>
  }
  return (data.results ?? [])
    .filter((r): r is { title: string; url: string; content: string } =>
      Boolean(r.url && r.title)
    )
    .slice(0, max)
    .map((r) => ({
      title: r.title,
      url: r.url,
      snippet: (r.content ?? '').slice(0, 300)
    }))
}

type ProviderFn = (q: string, m: number) => Promise<SearchHit[]>

export async function webSearch(
  query: string,
  maxResults = 5
): Promise<{ hits: SearchHit[]; provider: string; error?: string }> {
  assertWebEnabled()
  const q = query.trim()
  if (!q) throw new Error('query 必填')
  const cfg = getConfigHost()?.getConfig() ?? {}
  const max = Math.min(10, Math.max(1, maxResults))

  const chain: Array<{ name: string; run: ProviderFn }> = []

  if (cfg.webSearchProvider === 'tavily' && cfg.webSearchApiKey) {
    chain.push({
      name: 'tavily',
      run: (qq, m) => searchTavily(qq, cfg.webSearchApiKey as string, m)
    })
  }

  // 国内优先 Bing/百度，DDG 垫底（DDG 在国内常直接 fetch failed）
  const preferred = cfg.webSearchProvider ?? 'auto'
  if (preferred === 'duckduckgo') {
    chain.push(
      { name: 'duckduckgo', run: searchDuckDuckGo },
      { name: 'bing', run: searchBing },
      { name: 'baidu', run: searchBaidu }
    )
  } else if (preferred === 'baidu') {
    chain.push(
      { name: 'baidu', run: searchBaidu },
      { name: 'bing', run: searchBing },
      { name: 'duckduckgo', run: searchDuckDuckGo }
    )
  } else if (preferred === 'bing') {
    chain.push(
      { name: 'bing', run: searchBing },
      { name: 'baidu', run: searchBaidu },
      { name: 'duckduckgo', run: searchDuckDuckGo }
    )
  } else {
    // auto / tavily 后续 / 未知：国内友好顺序
    chain.push(
      { name: 'bing', run: searchBing },
      { name: 'baidu', run: searchBaidu },
      { name: 'duckduckgo', run: searchDuckDuckGo }
    )
  }

  // 去重同名 provider
  const seen = new Set<string>()
  const providers = chain.filter((p) => {
    if (seen.has(p.name)) return false
    seen.add(p.name)
    return true
  })

  const errors: string[] = []
  for (const p of providers) {
    try {
      const hits = await p.run(q, max)
      if (hits.length) {
        return {
          hits,
          provider: p.name,
          error: errors.length ? `前置源失败: ${errors.join('; ')}` : undefined
        }
      }
      errors.push(`${p.name}: 无结果`)
    } catch (e) {
      errors.push(`${p.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return {
    hits: [],
    provider: 'none',
    error: `搜索失败（已试 ${providers.map((p) => p.name).join('→')}）: ${errors.join('；')}`
  }
}

export async function fetchUrlText(url: string): Promise<{ text: string; url: string }> {
  assertWebEnabled()
  const { text: html, finalUrl } = await httpGet(url)
  let text = stripHtml(html)
  if (text.length > MAX_BODY) text = text.slice(0, MAX_BODY) + '\n…(截断)'
  return { text, url: finalUrl }
}

export async function saveResearchNote(topic: string, body: string): Promise<string> {
  const io = getProjectIO()
  const id = topic.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 40) || 'note'
  const path = `settings/research/${id}.md`
  await io.writeFile(
    path,
    `# 调研：${topic}\n\n> ${new Date().toISOString()}\n\n${body}\n`
  )
  return path
}