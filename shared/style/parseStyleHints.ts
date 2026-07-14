/**
 * 从 style_profile.md 文本解析文风提示（纯函数，两端共用）。
 */
import { NET_CLICHES } from './netCliches'
import type { StyleHints } from '../continuity/host'

export function parseStyleHintsFromProfile(text: string | null | undefined): StyleHints {
  if (!text?.trim()) {
    return { hasProfile: false, clichés: [] }
  }
  const clichés = NET_CLICHES.filter((c) => text.includes(c))
  const m = text.match(/平均句长：约\s*([\d.]+)/)
  return {
    hasProfile: true,
    clichés,
    avgSentenceHint: m ? Number(m[1]) : undefined
  }
}