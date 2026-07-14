const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const src = path.join(root, 'src/main/services/agent/skills.ts')
const c = fs.readFileSync(src, 'utf8')
const m = c.match(
  /export function getBuiltinSkillTemplates[\s\S]*?const core = (\[[\s\S]*?\n  \])\n  \/\/ oh-story/
)
if (!m) {
  console.error('NOMATCH')
  process.exit(1)
}
const out =
  `/**
 * 桌面/手机共享的核心内置 Skill 模板（不含 oh-story 蒸馏包）。
 * 来源：原 main/services/agent/skills.ts getBuiltinSkillTemplates 的 core 段。
 */

import type { BuiltinSkillTemplate } from './skillsHost'

export function getCoreSkillTemplates(): BuiltinSkillTemplate[] {
  return ${m[1]}
}
`
fs.writeFileSync(path.join(root, 'shared/agent/coreSkillTemplates.ts'), out, 'utf8')
console.log('ok', out.length)