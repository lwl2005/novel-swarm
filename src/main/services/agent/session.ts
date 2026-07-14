import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { v4 as uuid } from 'uuid'
import type { ChatMessage, SessionData, SessionMeta } from '@shared/types'
import { getCurrentProject, resolveProjectPath, writeProjectFile } from '../projectService'

function sessionsDir(): string {
  const proj = getCurrentProject()
  if (!proj) throw new Error('尚未打开项目')
  const dir = join(proj.rootPath, 'agent', 'sessions')
  mkdirSync(dir, { recursive: true })
  return dir
}

function sessionPath(id: string): string {
  return join(sessionsDir(), `${id}.json`)
}

export function listSessions(): SessionMeta[] {
  if (!getCurrentProject()) return []
  const dir = sessionsDir()
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'))
  const list: SessionMeta[] = []
  for (const f of files) {
    try {
      const data = JSON.parse(readFileSync(join(dir, f), 'utf8')) as SessionData
      list.push({
        id: data.id,
        title: data.title,
        projectPath: data.projectPath,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt
      })
    } catch {
      /* skip broken */
    }
  }
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function createSession(title = '新对话'): SessionData {
  const proj = getCurrentProject()
  if (!proj) throw new Error('尚未打开项目')
  const now = new Date().toISOString()
  const data: SessionData = {
    id: uuid(),
    title,
    projectPath: proj.rootPath,
    createdAt: now,
    updatedAt: now,
    messages: []
  }
  writeFileSync(sessionPath(data.id), JSON.stringify(data, null, 2), 'utf8')
  return data
}

export function deleteSession(sessionId: string): { ok: true; id: string } {
  const id = (sessionId ?? '').trim()
  if (!id) throw new Error('会话 id 无效')
  const p = sessionPath(id)
  if (!existsSync(p)) throw new Error('会话不存在')
  unlinkSync(p)
  return { ok: true, id }
}

export function getSession(sessionId: string): SessionData | null {
  const p = sessionPath(sessionId)
  if (!existsSync(p)) return null
  return JSON.parse(readFileSync(p, 'utf8')) as SessionData
}

export function saveSession(data: SessionData): void {
  data.updatedAt = new Date().toISOString()
  writeFileSync(sessionPath(data.id), JSON.stringify(data, null, 2), 'utf8')
}

export function appendMessage(sessionId: string, message: ChatMessage): SessionData {
  const data = getSession(sessionId)
  if (!data) throw new Error('会话不存在')
  data.messages.push(message)
  if (data.title === '新对话' && message.role === 'user') {
    data.title = message.content.slice(0, 30) || '新对话'
  }
  saveSession(data)
  return data
}

export function updateLastAssistant(
  sessionId: string,
  patch: Partial<ChatMessage>
): SessionData {
  const data = getSession(sessionId)
  if (!data) throw new Error('会话不存在')
  for (let i = data.messages.length - 1; i >= 0; i--) {
    if (data.messages[i].role === 'assistant') {
      data.messages[i] = { ...data.messages[i], ...patch }
      break
    }
  }
  saveSession(data)
  return data
}

export function appendMemory(note: string): void {
  const existing = (() => {
    try {
      return readFileSync(resolveProjectPath('agent/memory.md'), 'utf8')
    } catch {
      return '# 项目记忆\n\n'
    }
  })()
  const line = `- [${new Date().toISOString()}] ${note.trim()}\n`
  writeProjectFile('agent/memory.md', existing.trimEnd() + '\n' + line)
}

const MAX_ACTIVE_SKILLS = 12

/** 记录本会话 invoke 的 skill，供 commit/score 回写指标 */
export function trackSessionSkill(sessionId: string, skillId: string): void {
  const id = skillId.trim()
  if (!id || !sessionId) return
  const data = getSession(sessionId)
  if (!data) return
  const prev = data.activeSkills ?? []
  const next = [id, ...prev.filter((x) => x !== id)].slice(0, MAX_ACTIVE_SKILLS)
  data.activeSkills = next
  saveSession(data)
}

export function getSessionActiveSkills(sessionId: string): string[] {
  const data = getSession(sessionId)
  return data?.activeSkills ?? []
}

/** 可选：落章回写后保留最近若干，不清空（便于同会话连写） */
export function peekSessionActiveSkills(sessionId: string): string[] {
  return getSessionActiveSkills(sessionId)
}