/**
 * 手机/桌面共用的轻量写章门禁（纯函数，无 Node）。
 * 完整 15 维仍在 main/continuity；此处禁止 force、拦明显空壳。
 */
export type LiteGateIssue = { code: string; message: string; level: 'error' | 'warn' }

export type LiteGateResult = {
  ok: boolean
  errors: string[]
  warnings: string[]
  chars: number
  issues: LiteGateIssue[]
}

const FORCE_RE = /TODO|待写|此处省略|force\s*commit|强制提交|略过门禁|跳过门禁/i

/** 从 premise/设定里抽可能的角色名线索（极简） */
export function extractNameHints(text: string): string[] {
  const names = new Set<string>()
  const re = /[「『]([^」』]{1,8})[」』]|主角[：:]\s*([\u4e00-\u9fff]{1,4})|([\u4e00-\u9fff]{2,3})(?=是|为|的)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const n = (m[1] || m[2] || m[3] || '').trim()
    if (n.length >= 2 && n.length <= 4) names.add(n)
  }
  return [...names].slice(0, 20)
}

export function commitChapterLiteCheck(
  body: string,
  opts?: {
    minWords?: number
    premise?: string
    prevChapterTail?: string
  }
): LiteGateResult {
  const minWords = opts?.minWords ?? 800
  const floor = Math.min(minWords, 200)
  const plain = body.replace(/\s+/g, '')
  const chars = plain.length
  const issues: LiteGateIssue[] = []

  if (chars < floor) {
    issues.push({
      code: 'too_short',
      level: 'error',
      message: `正文过短（${chars} 字，至少约 ${floor}）`
    })
  }
  if (FORCE_RE.test(body)) {
    issues.push({
      code: 'force_forbidden',
      level: 'error',
      message: '禁止占位/强制提交/跳过门禁文案'
    })
  }
  const paras = body
    .trim()
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (chars > 0 && paras.length < 2 && chars < floor * 2) {
    issues.push({
      code: 'structure_thin',
      level: 'error',
      message: '结构过碎：请写完整段落'
    })
  }
  // 全角空格/重复标点刷字
  if ((body.match(/　/g) || []).length > 20) {
    issues.push({
      code: 'padding_space',
      level: 'error',
      message: '疑似用全角空格刷字'
    })
  }
  if (/(.)\1{15,}/.test(body)) {
    issues.push({
      code: 'repeat_char',
      level: 'error',
      message: '疑似重复字符刷字'
    })
  }

  const premise = opts?.premise || ''
  if (premise && chars >= floor) {
    const hints = extractNameHints(premise)
    if (hints.length >= 2) {
      const hit = hints.filter((n) => body.includes(n)).length
      if (hit === 0) {
        issues.push({
          code: 'no_premise_name',
          level: 'warn',
          message: `正文未出现 premise 中的人名线索（如 ${hints.slice(0, 3).join('、')}），请核对是否写偏`
        })
      }
    }
  }

  const prev = opts?.prevChapterTail || ''
  if (prev && chars >= floor) {
    const prevTail = prev.replace(/\s+/g, '').slice(-80)
    const head = plain.slice(0, 80)
    if (prevTail.length > 40 && head === prevTail) {
      issues.push({
        code: 'copy_prev',
        level: 'error',
        message: '本章开头与上章结尾高度重复'
      })
    }
  }

  const errors = issues.filter((i) => i.level === 'error').map((i) => i.message)
  const warnings = issues.filter((i) => i.level === 'warn').map((i) => i.message)
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    chars,
    issues
  }
}