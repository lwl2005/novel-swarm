/**
 * LLM 用量账本 + USD 估算预算保险丝
 * 落盘：项目内 state/llm_usage.jsonl
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { getConfigInternal } from '../configService'
import { resolveProjectPath, getCurrentProject } from '../projectService'

export type UsageRecord = {
  ts: string
  model: string
  role: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
  estUsd: number
  runId?: string
  chapterId?: string
}

/** 粗算：按常见中文 API 均价（$/1M tokens），可后续按模型细分 */
const DEFAULT_IN_PER_M = 0.15
const DEFAULT_OUT_PER_M = 0.6

export function estimateUsd(
  promptTokens: number,
  completionTokens: number,
  model?: string
): number {
  let inRate = DEFAULT_IN_PER_M
  let outRate = DEFAULT_OUT_PER_M
  const m = (model ?? '').toLowerCase()
  if (m.includes('gpt-4o') && !m.includes('mini')) {
    inRate = 2.5
    outRate = 10
  } else if (m.includes('mini') || m.includes('flash') || m.includes('haiku')) {
    inRate = 0.15
    outRate = 0.6
  } else if (m.includes('deepseek')) {
    inRate = 0.27
    outRate = 1.1
  } else if (m.includes('claude')) {
    inRate = 3
    outRate = 15
  }
  return (promptTokens / 1e6) * inRate + (completionTokens / 1e6) * outRate
}

function usagePath(): string | null {
  try {
    // 相对项目
    return resolveProjectPath('state/llm_usage.jsonl')
  } catch {
    return null
  }
}

export function appendUsage(rec: Omit<UsageRecord, 'ts' | 'estUsd' | 'totalTokens'> & {
  estUsd?: number
  totalTokens?: number
}): void {
  const full: UsageRecord = {
    ts: new Date().toISOString(),
    model: rec.model,
    role: rec.role,
    promptTokens: rec.promptTokens || 0,
    completionTokens: rec.completionTokens || 0,
    totalTokens:
      rec.totalTokens ?? (rec.promptTokens || 0) + (rec.completionTokens || 0),
    estUsd:
      rec.estUsd ??
      estimateUsd(rec.promptTokens || 0, rec.completionTokens || 0, rec.model),
    runId: rec.runId,
    chapterId: rec.chapterId
  }
  const abs = usagePath()
  if (!abs) return
  try {
    mkdirSync(dirname(abs), { recursive: true })
    appendFileSync(abs, JSON.stringify(full) + '\n', 'utf8')
  } catch {
    /* 无项目或写失败时静默 */
  }
}

export function readUsageRecords(maxLines = 5000): UsageRecord[] {
  const abs = usagePath()
  if (!abs || !existsSync(abs)) return []
  try {
    const text = readFileSync(abs, 'utf8')
    const lines = text.split(/\r?\n/).filter(Boolean)
    const slice = lines.slice(-maxLines)
    const out: UsageRecord[] = []
    for (const line of slice) {
      try {
        out.push(JSON.parse(line) as UsageRecord)
      } catch {
        /* skip */
      }
    }
    return out
  } catch {
    return []
  }
}

export function aggregateUsage(opts?: { sinceMs?: number }): {
  calls: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  estUsd: number
  byModel: Record<string, { calls: number; estUsd: number; tokens: number }>
} {
  const since = opts?.sinceMs ?? 0
  const recs = readUsageRecords()
  const byModel: Record<string, { calls: number; estUsd: number; tokens: number }> = {}
  let promptTokens = 0
  let completionTokens = 0
  let estUsd = 0
  let calls = 0
  for (const r of recs) {
    if (since > 0) {
      const t = Date.parse(r.ts)
      if (!Number.isFinite(t) || t < since) continue
    }
    calls++
    promptTokens += r.promptTokens || 0
    completionTokens += r.completionTokens || 0
    estUsd += r.estUsd || 0
    const m = r.model || '?'
    if (!byModel[m]) byModel[m] = { calls: 0, estUsd: 0, tokens: 0 }
    byModel[m].calls++
    byModel[m].estUsd += r.estUsd || 0
    byModel[m].tokens += r.totalTokens || 0
  }
  return {
    calls,
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    estUsd,
    byModel
  }
}

export function formatUsageReport(): string {
  const all = aggregateUsage()
  const day = aggregateUsage({ sinceMs: Date.now() - 24 * 3600 * 1000 })
  const cfg = getConfigInternal()
  const lines = [
    '# LLM 用量',
    `近24h: ${day.calls} 次 / ${day.totalTokens} tokens / ≈$${day.estUsd.toFixed(4)}`,
    `本书累计: ${all.calls} 次 / ${all.totalTokens} tokens / ≈$${all.estUsd.toFixed(4)}`,
    `预算: warn=$${cfg.budgetUsdWarn ?? 0} hardStop=$${cfg.budgetUsdHardStop ?? 0}`,
    '',
    '## 按模型',
    ...Object.entries(all.byModel).map(
      ([m, v]) => `- ${m}: ${v.calls}次 ${v.tokens}tok ≈$${v.estUsd.toFixed(4)}`
    )
  ]
  return lines.join('\n')
}

export type BudgetCheck = {
  ok: boolean
  warn: boolean
  hardStop: boolean
  totalUsd: number
  message: string
}

export function checkBudget(): BudgetCheck {
  const cfg = getConfigInternal()
  const warnAt = Number(cfg.budgetUsdWarn) || 0
  const hardAt = Number(cfg.budgetUsdHardStop) || 0
  const { estUsd } = aggregateUsage()
  if (hardAt > 0 && estUsd >= hardAt) {
    return {
      ok: false,
      warn: true,
      hardStop: true,
      totalUsd: estUsd,
      message: `预算硬停：累计 ≈$${estUsd.toFixed(4)} ≥ hardStop $${hardAt}。请调高 budgetUsdHardStop 或 pause 后确认再 resume。`
    }
  }
  if (warnAt > 0 && estUsd >= warnAt) {
    return {
      ok: true,
      warn: true,
      hardStop: false,
      totalUsd: estUsd,
      message: `预算告警：累计 ≈$${estUsd.toFixed(4)} ≥ warn $${warnAt}`
    }
  }
  return {
    ok: true,
    warn: false,
    hardStop: false,
    totalUsd: estUsd,
    message: `预算正常 ≈$${estUsd.toFixed(4)}`
  }
}

// silence unused import if tree-shaken
void getCurrentProject
void writeFileSync
void join