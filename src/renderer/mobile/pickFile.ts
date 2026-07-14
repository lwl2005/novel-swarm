/**
 * 手机选文件 — 绝对闭环版
 *
 * 根因（选了系统文件却像没选/打不开）：
 * 1. 插件返回 content://；旧实现先 copyFile，失败后再二次弹窗，用户取消 → 像“打不开”。
 * 2. Capacitor 已支持 convertFileSrc(content://) → /_capacitor_content_，应优先用 fetch 读。
 * 3. base64 用 atob 不当 UTF-8 → 中文网文损坏。
 *
 * 闭环策略：
 * - 原生：ACTION_GET_CONTENT → content:// → convertFileSrc/fetch → 失败再 copy 到 Cache
 * - 取消：识别 reject 文案，返回 null，禁止再开第二次选择器
 * - 读失败：明确错误，不二次弹窗
 * - 异常：状态可恢复（pickInFlight 必清）
 */

import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { FilePicker } from '@capawesome/capacitor-file-picker'

export type PickedFile = {
  name: string
  text: string
  base64?: string
  pickedAt: number
  members?: string[]
}

const cache = new Map<string, PickedFile>()

let pickInFlight = false
let pickSeq = 0

/** 单文件约 40MB 上限，防 OOM（网文一般远小于此） */
const MAX_BYTES = 40 * 1024 * 1024

export function isFilePickInFlight(): boolean {
  return pickInFlight
}

function setInFlight(on: boolean): void {
  pickInFlight = on
}

/**
 * 打开系统选择器前上锁：挡 Android 回窗鬼点击关掉开书面板。
 * HTML input 路径不会自动走 runPick，必须由 UI 显式 arm。
 * 正常路径：onChange 里 releaseFilePickGuard；取消依赖超时 + 回前台延迟兜底。
 */
export function armFilePickGuard(ms = 180_000): void {
  const seq = ++pickSeq
  setInFlight(true)
  window.setTimeout(() => {
    if (seq === pickSeq) setInFlight(false)
  }, ms)

  // 取消时多数 WebView 不发 cancel；回前台后若 2.5s 内仍无 onChange/release，再解锁
  // （不能太短：change 可能晚于 focus）
  const tryUnlockIfStillArmed = () => {
    window.setTimeout(() => {
      if (seq === pickSeq && pickInFlight) setInFlight(false)
    }, 2500)
  }
  window.addEventListener('focus', tryUnlockIfStillArmed, { once: true })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'visible') tryUnlockIfStillArmed()
    },
    { once: true }
  )
}

/** 选完/取消/失败后延迟解锁，继续挡回窗点击 */
export function releaseFilePickGuard(delayMs = 800): void {
  const seq = ++pickSeq
  window.setTimeout(() => {
    if (seq === pickSeq) setInFlight(false)
  }, delayMs)
}

/** 立刻把 FileList 快照成数组 —— FileList 是 live 的，清 input.value 会同步变空 */
export function snapshotFileList(list: FileList | File[] | null | undefined): File[] {
  if (!list) return []
  return Array.isArray(list) ? list.slice() : Array.from(list)
}

async function readBrowserFileText(f: File): Promise<string> {
  // 1) 标准 File.text
  try {
    const t = await f.text()
    if (t?.trim()) return t
  } catch {
    /* 部分 WebView 对 content 来源 File.text 会抛错 */
  }
  // 2) arrayBuffer + UTF-8
  try {
    const buf = await f.arrayBuffer()
    if (buf.byteLength > 0) {
      const t = new TextDecoder('utf-8', { fatal: false }).decode(buf)
      if (t?.trim()) return t
    }
  } catch {
    /* */
  }
  // 3) FileReader 兜底
  const viaReader = await new Promise<string>((resolve, reject) => {
    try {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ''))
      reader.onerror = () =>
        reject(reader.error ?? new Error(`无法读取「${f.name || '文件'}」`))
      reader.readAsText(f)
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
  return viaReader
}

function makeKey(): string {
  return `mobile-pick://${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
}

function storePicked(name: string, text: string, members?: string[]): string {
  const key = makeKey()
  cache.set(key, { name, text, pickedAt: Date.now(), members })
  return key
}

function storePickedBinary(name: string, base64: string): string {
  const key = makeKey()
  cache.set(key, { name, text: '', base64, pickedAt: Date.now() })
  return key
}

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform()
  } catch {
    return false
  }
}

function isTextLikeName(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.text') ||
    lower.endsWith('.markdown') ||
    lower.endsWith('.nfo') ||
    !lower.includes('.')
  )
}

function isBinaryLikeMime(mimeType?: string): boolean {
  if (!mimeType) return false
  return /^(image|video|audio)\//i.test(mimeType)
}

/** 插件取消：不得当失败、不得降级 HTML */
function isPickerCanceled(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? '')
  return /cancel/i.test(msg)
}

/** base64 → UTF-8 正文（中文网文必须） */
function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s/g, '')
  const bin = atob(clean)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

function safeFileName(name: string): string {
  return (name || 'novel.txt').replace(/[<>:"|?*\\/\u0000-\u001f]/g, '_').slice(0, 80)
}

type RawPicked = {
  name: string
  path?: string
  data?: string
  blob?: Blob
  size?: number
  mimeType?: string
}

async function fetchUriAsArrayBuffer(path: string): Promise<ArrayBuffer | null> {
  try {
    const url = Capacitor.convertFileSrc(path)
    const res = await fetch(url)
    if (!res.ok) return null
    return await res.arrayBuffer()
  } catch {
    return null
  }
}

async function fetchUriAsText(path: string): Promise<string | null> {
  const buf = await fetchUriAsArrayBuffer(path)
  if (!buf || buf.byteLength === 0) return null
  return new TextDecoder('utf-8', { fatal: false }).decode(buf)
}

/**
 * 确保 Cache 里有可写目标文件，再交给 FilePicker.copyFile。
 * 部分 ROM 对「尚不存在的 FileProvider 路径」openOutputStream 会失败。
 */
async function ensureCacheTarget(cacheName: string): Promise<string> {
  try {
    await Filesystem.writeFile({
      path: cacheName,
      directory: Directory.Cache,
      data: ' ',
      encoding: Encoding.UTF8
    })
  } catch {
    /* 已存在或可被 overwrite 覆盖 */
  }
  const { uri } = await Filesystem.getUri({
    path: cacheName,
    directory: Directory.Cache
  })
  return uri
}

/**
 * content:// / file:// 读取闭环：
 * 1) 插件已给 data/blob
 * 2) Capacitor convertFileSrc + fetch（含 content://）
 * 3) 预建 Cache 文件 → copyFile → Filesystem 读
 */
async function readRawPicked(f: RawPicked): Promise<string> {
  if (f.blob) {
    const t = await f.blob.text()
    if (t?.trim()) return t
  }
  if (f.data) {
    const t = base64ToUtf8(f.data)
    if (t?.trim()) return t
  }

  const path = f.path
  if (!path) throw new Error('系统未返回文件路径')

  // Capacitor WebView 可映射 content:// → /_capacitor_content_
  const fetched = await fetchUriAsText(path)
  if (fetched?.trim()) return fetched

  // 部分机型 Filesystem 可直接读 content:// 全文
  try {
    const direct = await Filesystem.readFile({ path, encoding: Encoding.UTF8 })
    if (typeof direct.data === 'string' && direct.data.trim()) return direct.data
  } catch {
    /* 继续 copy 兜底 */
  }

  // 回退：预建缓存 → copy → 读
  const cacheName = `pick_${Date.now().toString(36)}_${safeFileName(f.name)}`
  let copied = false
  try {
    const destUri = await ensureCacheTarget(cacheName)
    await FilePicker.copyFile({
      from: path,
      to: destUri,
      overwrite: true
    })
    copied = true
    const res = await Filesystem.readFile({
      path: cacheName,
      directory: Directory.Cache,
      encoding: Encoding.UTF8
    })
    const data = res.data
    const text = typeof data === 'string' ? data : ''
    if (!text.trim()) throw new Error('文件内容为空')
    return text
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error(
      `读取所选文件失败：${msg}。请改用系统「文件/下载」中的 .txt/.md，不要从相册入口选。`
    )
  } finally {
    if (copied) {
      try {
        await Filesystem.deleteFile({ path: cacheName, directory: Directory.Cache })
      } catch {
        /* 缓存泄漏可接受，系统可清 */
      }
    }
  }
}

async function readRawPickedBinary(f: RawPicked): Promise<string> {
  if (f.data?.trim()) return f.data.replace(/\s/g, '')
  if (f.blob) {
    return bytesToBase64(new Uint8Array(await f.blob.arrayBuffer()))
  }
  const path = f.path
  if (!path) throw new Error('系统未返回文件路径')

  const buf = await fetchUriAsArrayBuffer(path)
  if (buf && buf.byteLength > 0) {
    return bytesToBase64(new Uint8Array(buf))
  }

  try {
    const direct = await Filesystem.readFile({ path })
    if (typeof direct.data === 'string' && direct.data.trim()) {
      return direct.data.replace(/\s/g, '')
    }
  } catch {
    /* 继续 copy 兜底 */
  }

  const cacheName = `pkg_${Date.now().toString(36)}_${safeFileName(f.name)}`
  let copied = false
  try {
    const destUri = await ensureCacheTarget(cacheName)
    await FilePicker.copyFile({
      from: path,
      to: destUri,
      overwrite: true
    })
    copied = true
    const res = await Filesystem.readFile({
      path: cacheName,
      directory: Directory.Cache
    })
    const data = res.data
    if (typeof data !== 'string' || !data) {
      throw new Error('项目包内容为空')
    }
    return data.replace(/\s/g, '')
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error(`读取项目包失败：${msg}`)
  } finally {
    if (copied) {
      try {
        await Filesystem.deleteFile({ path: cacheName, directory: Directory.Cache })
      } catch {
        /* ignore */
      }
    }
  }
}

function mergeItems(items: { name: string; text: string }[]): {
  name: string
  text: string
  members?: string[]
} {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  if (sorted.length === 1) return { name: sorted[0].name, text: sorted[0].text }
  const text = sorted
    .map((it, i) => {
      const base = it.name.split(/[/\\]/).pop() || `第${i + 1}章`
      const title = base.replace(/\.(txt|md|text|markdown)$/i, '')
      return `第${i + 1}章 ${title}\n\n${it.text.trim()}\n`
    })
    .join('\n')
  return { name: '多文件导入.md', text, members: sorted.map((i) => i.name) }
}

/**
 * 打开系统文件管理器（SAF / GET_CONTENT）。
 * limit 1 单选；0 多选。
 *
 * 策略：先不读 data（省内存）→ 本地读 content://；
 * 若插件/ROM 读路径失败且体积较小，再弹一次带 readData 的选择（仅插件级失败时）。
 */
async function pickWithNative(limit: 0 | 1): Promise<RawPicked[] | null> {
  const result = await FilePicker.pickFiles({
    limit,
    readData: false
  })
  const files = result.files ?? []
  if (!files.length) return null

  const out: RawPicked[] = []
  for (const f of files) {
    const name = f.name || 'novel.txt'
    const size = typeof f.size === 'number' ? f.size : 0
    if (size > MAX_BYTES) {
      throw new Error(
        `「${name}」约 ${(size / 1024 / 1024).toFixed(1)}MB，超过 ${MAX_BYTES / 1024 / 1024}MB 上限，请拆分或换较小文件`
      )
    }
    // 只跳过明确的音视频图片；系统文件管理器里的 txt 常标成 octet-stream
    if (isBinaryLikeMime(f.mimeType) && !isTextLikeName(name)) {
      continue
    }
    out.push({
      name,
      path: f.path,
      data: f.data,
      blob: f.blob,
      size,
      mimeType: f.mimeType
    })
  }
  return out.length ? out : null
}

async function rawListToKey(raws: RawPicked[]): Promise<string | null> {
  const items: { name: string; text: string }[] = []
  const errors: string[] = []
  for (const r of raws) {
    try {
      // 小文件：若尚无 data，优先靠 convertFileSrc；失败信息汇总
      const text = await readRawPicked(r)
      if (text.trim()) items.push({ name: r.name, text })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  if (!items.length) {
    throw new Error(
      errors[0] ||
        '未能读取所选文件正文。请选 .txt/.md，或在系统文件管理器中选「文件/下载/文档」而非相册。'
    )
  }
  const merged = mergeItems(items)
  return storePicked(merged.name, merged.text, merged.members)
}

/** 同步手势内 HTML 选择器（仅非原生或原生插件彻底不可用时） */
function openHtmlPickerSync(opts: {
  multiple?: boolean
  accept?: string
}): Promise<FileList | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept =
      opts.accept || '.txt,.md,.text,.markdown,text/plain,text/markdown,application/octet-stream,*/*'
    if (opts.multiple) input.multiple = true
    // 覆盖可视区域，便于部分 ROM 把 click 当真实触摸
    input.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;opacity:0.01;z-index:2147483647;pointer-events:auto'
    let settled = false
    const finish = (list: FileList | null) => {
      if (settled) return
      settled = true
      try {
        input.remove()
      } catch {
        /* */
      }
      resolve(list)
    }
    input.addEventListener('change', () => finish(input.files?.length ? input.files : null))
    input.addEventListener('cancel', () => finish(null))
    document.body.appendChild(input)
    try {
      input.click()
    } catch {
      finish(null)
      return
    }
    // 用户在系统里选文件可能较久
    window.setTimeout(() => finish(input.files?.length ? input.files : null), 120000)
  })
}

async function fileListToKey(list: FileList | File[]): Promise<string | null> {
  const items: { name: string; text: string }[] = []
  const arr = snapshotFileList(list)
  for (const f of arr) {
    try {
      if (f.size > MAX_BYTES) {
        throw new Error(`「${f.name}」过大（>${MAX_BYTES / 1024 / 1024}MB）`)
      }
      const text = await readBrowserFileText(f)
      if (text?.trim()) items.push({ name: f.name || 'novel.txt', text })
    } catch {
      /* skip unreadable item */
    }
  }
  if (!items.length) return null
  const merged = mergeItems(items)
  return storePicked(merged.name, merged.text, merged.members)
}

/**
 * 供 UI 真 input onChange 直接入库（手势闭环，不经过 dialog API）。
 * 调用方必须先 snapshotFileList，再清 input.value，再传快照进来。
 */
export async function ingestBrowserFiles(list: FileList | File[] | null): Promise<string | null> {
  const arr = snapshotFileList(list)
  if (!arr.length) return null
  return fileListToKey(arr)
}

/**
 * 原生选文件主路径。
 * 注意：选中后的读取失败不得再次弹窗；仅「打开选择器本身失败」才明确报错。
 */
async function runPick(multiple: boolean): Promise<string | null> {
  const seq = ++pickSeq
  setInFlight(true)
  try {
    if (isNative()) {
      try {
        const raws = await pickWithNative(multiple ? 0 : 1)
        if (seq !== pickSeq) return null
        if (!raws?.length) return null
        return await rawListToKey(raws)
      } catch (e) {
        if (isPickerCanceled(e)) return null
        const msg = e instanceof Error ? e.message : String(e)
        // 插件未注册/Activity 起不来：不再静默降级二次 HTML（手势已断，只会更糟）
        throw new Error(
          `无法打开系统文件管理器或读取文件。\n${msg}\n请确认已安装最新版（顶栏版本号），并在系统文件管理器中选择「文件/下载」里的 .txt/.md。`
        )
      }
    }

    // Web / 非原生：HTML input
    const list = await openHtmlPickerSync({ multiple })
    if (!list?.length) return null
    return await fileListToKey(list)
  } finally {
    // 延迟清 inFlight，挡回窗鬼点击
    window.setTimeout(() => {
      if (seq === pickSeq) setInFlight(false)
    }, 500)
  }
}

/** 单文件 — 开书「选择小说文件」 */
export async function pickTextFile(_opts?: { accept?: string }): Promise<string | null> {
  return runPick(false)
}

/** 多选文件 — 「多选/文件夹」 */
export async function pickTextFolder(): Promise<string | null> {
  return runPick(true)
}

export async function pickTextFiles(): Promise<string | null> {
  return runPick(true)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export async function pickProjectPackage(): Promise<string | null> {
  if (!isNative()) {
    const list = await openHtmlPickerSync({
      multiple: false,
      accept: '.xxsbook,application/zip,application/octet-stream,*/*'
    })
    const file = list?.[0]
    if (!file) return null
    if (file.size > MAX_BYTES) throw new Error('项目包超过 40MB 移动端导入上限')
    return storePickedBinary(file.name, bytesToBase64(new Uint8Array(await file.arrayBuffer())))
  }

  setInFlight(true)
  try {
    // 先不内联大包，避免 OOM；优先 content:// → convertFileSrc → copy 兜底
    const result = await FilePicker.pickFiles({ limit: 1, readData: false })
    const file = result.files?.[0]
    if (!file) return null
    if ((file.size ?? 0) > MAX_BYTES) throw new Error('项目包超过 40MB 移动端导入上限')

    // 小包可直接 readData 重选代价高；统一走 URI 读取闭环
    const base64 = await readRawPickedBinary({
      name: file.name || 'project.xxsbook',
      path: file.path,
      data: file.data,
      blob: file.blob,
      size: file.size,
      mimeType: file.mimeType
    })
    if (!base64) throw new Error('系统未返回项目包内容，请换用本地文件管理器重试')
    return storePickedBinary(file.name || 'project.xxsbook', base64)
  } catch (error) {
    if (isPickerCanceled(error)) return null
    throw error
  } finally {
    window.setTimeout(() => setInFlight(false), 500)
  }
}

export function getPicked(path: string): PickedFile | null {
  if (!path.startsWith('mobile-pick://')) return null
  return cache.get(path) ?? null
}

export function releasePicked(path: string): void {
  cache.delete(path)
}

export function isMobilePickPath(path: string | undefined | null): boolean {
  return Boolean(path && path.startsWith('mobile-pick://'))
}

export async function shareOrDownloadText(
  filename: string,
  content: string
): Promise<'share' | 'download' | 'none'> {
  const safe = filename.replace(/[<>:"|?*\\/]/g, '_').slice(0, 80) || 'export.md'
  const file = new File([content], safe, { type: 'text/markdown;charset=utf-8' })
  try {
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean
      share?: (data: ShareData) => Promise<void>
    }
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      await nav.share({ files: [file], title: safe, text: safe })
      return 'share'
    }
  } catch (e) {
    if (e instanceof Error && /abort|cancel/i.test(e.message)) return 'share'
  }
  try {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = safe
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    setTimeout(() => {
      URL.revokeObjectURL(url)
      a.remove()
    }, 2000)
    return 'download'
  } catch {
    return 'none'
  }
}

export async function shareOrDownloadBytes(
  filename: string,
  bytes: Uint8Array,
  mimeType = 'application/zip'
): Promise<'share' | 'download' | 'none'> {
  const safe = filename.replace(/[<>:"|?*\\/]/g, '_').slice(0, 80) || 'project.xxsbook'
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType })
  const file = new File([blob], safe, { type: mimeType })
  try {
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean
      share?: (data: ShareData) => Promise<void>
    }
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      await nav.share({ files: [file], title: safe, text: '小说台完整项目包' })
      return 'share'
    }
  } catch (error) {
    if (error instanceof Error && /abort|cancel/i.test(error.message)) return 'share'
  }
  try {
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = safe
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    window.setTimeout(() => {
      URL.revokeObjectURL(url)
      anchor.remove()
    }, 2000)
    return 'download'
  } catch {
    return 'none'
  }
}