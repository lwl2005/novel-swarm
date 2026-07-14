import { mkdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import {
  createProjectPackage,
  importProjectPackage,
  parseProjectPackage,
  PROJECT_PACKAGE_EXTENSION,
  type ProjectPackageImportResult
} from '@shared/projectPackage'
import { getProjectIO } from '@shared/services/projectIO'
import { getCurrentProject, resolveProjectPath } from './projectService'

const MAX_ARCHIVE_BYTES = 120 * 1024 * 1024

export async function exportCurrentProjectPackage(): Promise<{
  path: string
  files: number
  bytes: number
  message: string
}> {
  const project = getCurrentProject()
  if (!project) throw new Error('请先打开小说项目')
  const { manifest, data } = await createProjectPackage(getProjectIO(), project)
  const stamp = new Date().toISOString().slice(0, 10)
  const path = `exports/${project.name}-${stamp}${PROJECT_PACKAGE_EXTENSION}`
  const absolute = resolveProjectPath(path)
  mkdirSync(dirname(absolute), { recursive: true })
  writeFileSync(absolute, data)
  return {
    path,
    files: manifest.files.length,
    bytes: data.byteLength,
    message: `已导出完整项目包：${path}`
  }
}

export async function importCurrentProjectPackage(input: {
  filePath: string
  allowDifferentProject?: boolean
}): Promise<ProjectPackageImportResult & { message: string }> {
  const filePath = String(input.filePath || '').trim()
  if (!filePath) throw new Error('未选择 .xxsbook 项目包')
  const size = statSync(filePath).size
  if (size <= 0 || size > MAX_ARCHIVE_BYTES) throw new Error('项目包为空或超过 120MB 上限')
  const parsed = parseProjectPackage(new Uint8Array(readFileSync(filePath)))
  const result = await importProjectPackage(getProjectIO(), parsed, {
    allowDifferentProject: input.allowDifferentProject
  })
  return {
    ...result,
    message: result.conflicts.length
      ? `已导入 ${result.imported} 个文件；${result.conflicts.length} 个原文件已备份到 ${result.backupRoot}`
      : `已导入 ${result.imported} 个文件，${result.unchanged} 个文件未变化`
  }
}