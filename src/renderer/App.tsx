import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { Capacitor } from '@capacitor/core'
import {
  armFilePickGuard,
  ingestBrowserFiles,
  isFilePickInFlight,
  releaseFilePickGuard,
  snapshotFileList
} from './mobile/pickFile'
import { StateBoard } from './components/project/ProjectSide'
import { GenealogyPage } from './components/genealogy/GenealogyPage'
import { SkillsPage } from './components/skills/SkillsPage'
import { MemeBankPage } from './components/meme/MemeBankPage'
import { SettingsPage } from './components/SettingsPage'
import { ShelfPage } from './components/ShelfPage'
import { MobileBottomNav } from './components/layout/MobileBottomNav'
import { MobileMorePage } from './components/layout/MobileMorePage'
import { WorkspaceLayout } from './components/layout/WorkspaceLayout'
import { useIsMobile } from './hooks/useIsMobile'
import { useAppStore } from './stores/appStore'
import { formatAppVersion } from '@shared/app-version'
import type {
  ChapterIndexItem,
  NovelSourceMeta,
  OpenBookCard,
  SeedAnalysis,
  SeedIndexResult
} from '@shared/electron-api'

function shortPath(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.length <= 2) return p
  return `…/${parts.slice(-2).join('/')}`
}

/** Electron 拖入的 File 常带 path；浏览器侧无 path 则读文本 */
function fileDiskPath(f: File): string | undefined {
  const p = (f as File & { path?: string }).path
  return typeof p === 'string' && p.trim() ? p : undefined
}

const NOVEL_DROP_EXTS = new Set(['txt', 'md', 'text', 'markdown'])

function isNovelDropFile(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return !ext || NOVEL_DROP_EXTS.has(ext)
}

function TopBar() {
  const project = useAppStore((s) => s.project)
  const page = useAppStore((s) => s.page)
  const setPage = useAppStore((s) => s.setPage)
  const openProject = useAppStore((s) => s.openProject)
  const createFromBrief = useAppStore((s) => s.createFromBrief)
  const createFromCard = useAppStore((s) => s.createFromCard)
  const importReference = useAppStore((s) => s.importReference)
  const importNovel = useAppStore((s) => s.importNovel)
  const closeToShelf = useAppStore((s) => s.closeToShelf)
  const running = useAppStore((s) => s.running)
  const cancelRun = useAppStore((s) => s.cancelRun)
  const loadTree = useAppStore((s) => s.loadTree)

  const [creating, setCreating] = useState(false)
  /** brief | seed */
  const [createTab, setCreateTab] = useState<'brief' | 'seed'>('brief')
  const [brief, setBrief] = useState('')
  const [genre, setGenre] = useState('')
  const [seedBusy, setSeedBusy] = useState(false)
  const [seedMsg, setSeedMsg] = useState<string | null>(null)
  /** idle | select | cards */
  const [seedPhase, setSeedPhase] = useState<'idle' | 'select' | 'cards'>('idle')
  const [seedIndex, setSeedIndex] = useState<SeedIndexResult | null>(null)
  const [seedChapters, setSeedChapters] = useState<ChapterIndexItem[]>([])
  const [seedSelected, setSeedSelected] = useState<number[]>([])
  const [seedRangeFrom, setSeedRangeFrom] = useState(1)
  const [seedRangeTo, setSeedRangeTo] = useState(3)
  const [seedSource, setSeedSource] = useState<NovelSourceMeta | null>(null)
  const [seedCards, setSeedCards] = useState<OpenBookCard[]>([])
  const [seedAnalysis, setSeedAnalysis] = useState<SeedAnalysis | null>(null)
  /** 拆完默认收起，需要时再点展开 */
  const [seedAnalysisOpen, setSeedAnalysisOpen] = useState(false)
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null)
  const [createBusy, setCreateBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importTitle, setImportTitle] = useState('')
  const [importText, setImportText] = useState('')
  const [importBusy, setImportBusy] = useState(false)
  const [importMsg, setImportMsg] = useState<string | null>(null)
  /** 上传小说（chapters/）与导入参考书（references/）分流 */
  const [novelImportOpen, setNovelImportOpen] = useState(false)
  const [novelTitle, setNovelTitle] = useState('')
  const [novelGenre, setNovelGenre] = useState('')
  const [novelText, setNovelText] = useState('')
  const [novelBusy, setNovelBusy] = useState(false)
  const [novelMsg, setNovelMsg] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const dragDepth = useRef(0)
  /** 选文件回窗后短时忽略遮罩关闭（Android 常见鬼点击） */
  const ignoreBackdropUntil = useRef(0)
  const [moreOpen, setMoreOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const isMobile = useIsMobile()

  const markBackdropGuard = useCallback((ms = 1200) => {
    ignoreBackdropUntil.current = Date.now() + ms
  }, [])

  /** 真 input：先快照 FileList，再清 value，再 ingest（防 live FileList 被清空） */
  const takeInputFiles = useCallback((input: HTMLInputElement | null): File[] => {
    const files = snapshotFileList(input?.files)
    if (input) input.value = ''
    return files
  }, [])

  const openNovelImport = useCallback(() => {
    setMoreOpen(false)
    setNovelImportOpen(true)
    setNovelMsg(null)
  }, [])

  /** 手机：多选 txt/md 合并导入成新书；桌面：打开真实目录 */
  const onOpen = async () => {
    setToast(isMobile ? '请选择小说文本（可多选）…' : '请选择文件夹…')
    try {
      const dir = await window.api.dialog.openDir()
      if (!dir) {
        setToast(
          isMobile
            ? '未选择文件。手机请多选 .txt/.md；若系统无目录选择，会自动改为多选文件。'
            : '未选择文件夹（可改用「上传小说 → 选择文件」）'
        )
        return
      }
      await openProject(dir)
      setToast(isMobile ? '已从文件导入并打开' : '已打开 / 导入文件夹')
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e))
    }
  }

  const onExportBook = async () => {
    if (!project) return
    setMoreOpen(false)
    try {
      const res = await window.api.project.exportBook()
      setToast(`已导出 ${res.chapterCount} 章 · ${res.path}`)
      await loadTree()
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e))
    }
  }

  // 手机「更多」页快捷入口
  useEffect(() => {
    const onImport = () => openNovelImport()
    const onFolder = () => {
      void onOpen()
    }
    const onExport = () => {
      void onExportBook()
    }
    window.addEventListener('xxs-open-novel-import', onImport)
    window.addEventListener('xxs-open-folder-import', onFolder)
    window.addEventListener('xxs-export-book', onExport)
    return () => {
      window.removeEventListener('xxs-open-novel-import', onImport)
      window.removeEventListener('xxs-open-folder-import', onFolder)
      window.removeEventListener('xxs-export-book', onExport)
    }
  }, [openNovelImport, project])

  const onExportVolumes = async () => {
    if (!project) return
    setMoreOpen(false)
    try {
      const res = await window.api.project.exportVolumes({ alsoFull: true })
      setToast(res.message)
      await loadTree()
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e))
    }
  }

  const onBackup = async () => {
    if (!project) return
    setMoreOpen(false)
    try {
      const res = await window.api.project.backup()
      setToast(res.message)
      await loadTree()
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e))
    }
  }

  const onOpenInFolder = async (path?: string) => {
    setMoreOpen(false)
    try {
      await window.api.project.openInFolder(path)
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e))
    }
  }

  const onSubmitCreate = async () => {
    if (!brief.trim() || createBusy) return
    setCreateBusy(true)
    try {
      await createFromBrief(brief.trim(), genre.trim() || undefined)
      setCreating(false)
      setBrief('')
      setGenre('')
      resetSeed()
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e))
    } finally {
      setCreateBusy(false)
    }
  }

  const resetSeed = () => {
    setSeedCards([])
    setSeedSource(null)
    setSelectedCardId(null)
    setSeedMsg(null)
    setSeedPhase('idle')
    setSeedIndex(null)
    setSeedChapters([])
    setSeedSelected([])
    setSeedAnalysis(null)
    setSeedAnalysisOpen(false)
    setSeedRangeFrom(1)
    setSeedRangeTo(3)
  }

  const runSeedIndex = async (path: string) => {
    // 选文件返回后可能误触遮罩；强制保持开书面板
    markBackdropGuard(1500)
    setCreating(true)
    setCreateTab('seed')
    setSeedBusy(true)
    setSeedMsg('正在拆章节目录…')
    setSeedCards([])
    setSelectedCardId(null)
    setSeedSource(null)
    setSeedAnalysis(null)
    setSeedPhase('idle')
    try {
      const res = await window.api.project.seedIndex(path)
      setSeedIndex(res)
      setSeedChapters(res.chapters)
      setSeedSelected(res.defaultSelected)
      setSeedRangeFrom(1)
      setSeedRangeTo(Math.min(3, res.chapterCount || 1))
      setSeedPhase('select')
      setSeedMsg(res.message || `已拆出 ${res.chapterCount} 章，请勾选后点「开始拆书」`)
      setCreateTab('seed')
      setCreating(true)
      markBackdropGuard(800)
    } catch (e) {
      setSeedMsg(e instanceof Error ? e.message : String(e))
      setCreating(true)
      setCreateTab('seed')
      markBackdropGuard(800)
    } finally {
      setSeedBusy(false)
    }
  }

  const toggleSeedChapter = (index: number) => {
    setSeedSelected((prev) => {
      if (prev.includes(index)) return prev.filter((x) => x !== index)
      if (prev.length >= 12) {
        setSeedMsg('一次最多选 12 章')
        return prev
      }
      return [...prev, index].sort((a, b) => a - b)
    })
  }

  const applyGoldenThree = () => {
    const n = seedIndex?.chapterCount ?? 0
    const next: number[] = []
    for (let i = 1; i <= Math.min(3, n); i++) next.push(i)
    setSeedSelected(next)
  }

  const applyRandomPick = () => {
    const n = seedIndex?.chapterCount ?? 0
    if (n <= 0) return
    const set = new Set<number>()
    for (let i = 1; i <= Math.min(3, n); i++) set.add(i)
    let s = Date.now() >>> 0
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0
      return s / 0x100000000
    }
    const pool: number[] = []
    for (let i = 4; i <= n; i++) pool.push(i)
    for (let k = 0; k < 3 && pool.length; k++) {
      const j = Math.floor(rnd() * pool.length)
      set.add(pool.splice(j, 1)[0])
    }
    setSeedSelected([...set].sort((a, b) => a - b))
  }

  const applyRangeSelect = () => {
    const n = seedIndex?.chapterCount ?? 0
    const from = Math.max(1, Math.min(seedRangeFrom, n))
    const to = Math.max(from, Math.min(seedRangeTo, n))
    const next: number[] = []
    for (let i = from; i <= to && next.length < 12; i++) next.push(i)
    setSeedSelected(next)
  }

  const runSeedAnalyze = async () => {
    if (!seedIndex?.sourcePath || seedSelected.length === 0) {
      setSeedMsg('请先勾选要拆的章节')
      return
    }
    setSeedBusy(true)
    setSeedMsg(
      `正在抽样拆书：${seedSelected.map((i) => `第${i}章`).join('、')}（共 ${seedSelected.length} 章）…`
    )
    setSeedCards([])
    setSelectedCardId(null)
    try {
      const res = await window.api.project.seedAnalyze({
        path: seedIndex.sourcePath,
        chapterIndexes: seedSelected,
        cardCount: 4,
        preferLlm: true
      })
      setSeedSource(res.source)
      setSeedCards(res.cards)
      setSeedAnalysis(res.analysis)
      setSelectedCardId(res.cards[0]?.id ?? null)
      setSeedPhase('cards')
      setSeedMsg(res.message)
      setSeedAnalysisOpen(false)
    } catch (e) {
      setSeedMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setSeedBusy(false)
    }
  }

  /**
   * 手机：优先真 <input type=file>（同步手势 → Capacitor onShowFileChooser）。
   * 桌面 / 原生 dialog 失败时再走 FilePicker 桥。
   */
  const onSeedPickFile = async () => {
    setCreating(true)
    setCreateTab('seed')
    setSeedMsg(isMobile ? '正在打开系统文件管理器…' : '正在打开文件选择…')
    try {
      const fp = await window.api.dialog.openFile([
        { name: '小说文本', extensions: ['txt', 'md', 'text', 'markdown'] },
        { name: '全部', extensions: ['*'] }
      ])
      if (!fp) {
        setSeedMsg(
          isMobile
            ? '未选择文件。请点按钮后在系统文件管理器中选 .txt/.md；若仍无弹窗，请确认已装最新版（顶栏版本号）。'
            : '未选择文件。'
        )
        setCreating(true)
        setCreateTab('seed')
        return
      }
      await runSeedIndex(fp)
    } catch (e) {
      setSeedMsg(e instanceof Error ? e.message : String(e))
      setCreating(true)
      setCreateTab('seed')
    }
  }

  const onSeedPickDir = async () => {
    setCreating(true)
    setCreateTab('seed')
    setSeedMsg(
      isMobile
        ? '正在打开系统文件管理器（可多选多个章文件）…'
        : '请选择小说文件夹…'
    )
    try {
      const dir = await window.api.dialog.openDir()
      if (!dir) {
        setSeedMsg(
          isMobile
            ? '未选择。请多选 .txt/.md 章文件；单本全书请用「选择小说文件」。'
            : '未选择文件夹'
        )
        setCreating(true)
        setCreateTab('seed')
        return
      }
      await runSeedIndex(dir)
    } catch (e) {
      setSeedMsg(e instanceof Error ? e.message : String(e))
      setCreating(true)
      setCreateTab('seed')
    }
  }

  /** 手机：真 input 选中后入库（不丢用户手势） */
  const onSeedMobileInput = async (files: FileList | File[] | null, multiple: boolean) => {
    markBackdropGuard(2000)
    setCreating(true)
    setCreateTab('seed')
    setSeedBusy(true)
    setSeedMsg(multiple ? '正在读取所选文件…' : '正在读取小说文件…')
    let handedToIndex = false
    try {
      const key = await ingestBrowserFiles(files)
      if (!key) {
        setSeedMsg(
          multiple
            ? '未读到文本。请多选 .txt/.md，或改用「选择小说文件」。'
            : '未读到文本。请选择 .txt/.md 小说正文。'
        )
        setCreating(true)
        setCreateTab('seed')
        return
      }
      setSeedMsg('已读入，正在拆章节目录…')
      // runSeedIndex 接管 seedBusy；此处勿先清，防遮罩鬼点击
      handedToIndex = true
      await runSeedIndex(key)
      markBackdropGuard(800)
    } catch (e) {
      setSeedMsg(e instanceof Error ? e.message : String(e))
      setCreating(true)
      setCreateTab('seed')
      markBackdropGuard(800)
    } finally {
      releaseFilePickGuard(800)
      if (!handedToIndex) setSeedBusy(false)
    }
  }

  /** 手机：参考书 / 上传小说 的真 input 入口 */
  const onMobileReferenceInput = async (files: FileList | File[] | null) => {
    markBackdropGuard(1500)
    setImportBusy(true)
    setImportMsg(null)
    try {
      const key = await ingestBrowserFiles(files)
      if (!key) {
        setImportMsg('未读到文本。请选择 .txt/.md')
        return
      }
      const res = await importReference({ filePath: key, title: importTitle || undefined })
      setImportMsg(`已导入「${res.title}」${res.totalChars} 字 / ${res.parts} 片`)
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : String(e))
    } finally {
      releaseFilePickGuard(600)
      setImportBusy(false)
    }
  }

  const onMobileNovelInput = async (files: FileList | File[] | null) => {
    markBackdropGuard(1500)
    setNovelMsg('正在读取小说文件…')
    try {
      const key = await ingestBrowserFiles(files)
      if (!key) {
        setNovelMsg('未读到文本。请选择 .txt/.md 小说正文。')
        return
      }
      await runNovelImport({
        filePath: key,
        title: novelTitle || undefined,
        genre: novelGenre || undefined
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setNovelMsg(msg)
      setToast(msg)
    } finally {
      releaseFilePickGuard(600)
    }
  }

  const onMobileOpenDirInput = async (files: FileList | File[] | null) => {
    markBackdropGuard(1500)
    setToast('正在读取所选文件…')
    try {
      const key = await ingestBrowserFiles(files)
      if (!key) {
        setToast('未读到文本。手机请多选 .txt/.md。')
        return
      }
      await openProject(key)
      setToast('已从文件导入并打开')
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e))
    } finally {
      releaseFilePickGuard(600)
    }
  }

  const onSubmitCard = async () => {
    const card = seedCards.find((c) => c.id === selectedCardId)
    if (!card || createBusy) return
    setCreateBusy(true)
    try {
      await createFromCard({
        card,
        source: seedSource ?? undefined,
        analysis: seedAnalysis ?? undefined,
        selectedIndexes: seedSelected.length ? seedSelected : undefined
      })
      setCreating(false)
      setBrief('')
      setGenre('')
      resetSeed()
      setToast(`已用卡片「${card.title}」开书`)
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e))
    } finally {
      setCreateBusy(false)
    }
  }

  const onImportFile = async () => {
    const fp = await window.api.dialog.openFile([
      { name: '文本', extensions: ['txt', 'md', 'text'] },
      { name: '全部', extensions: ['*'] }
    ])
    if (!fp) return
    setImportBusy(true)
    setImportMsg(null)
    try {
      const res = await importReference({ filePath: fp, title: importTitle || undefined })
      setImportMsg(`已导入「${res.title}」${res.totalChars} 字 / ${res.parts} 片`)
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setImportBusy(false)
    }
  }

  const onImportPaste = async () => {
    if (!importText.trim()) return
    setImportBusy(true)
    setImportMsg(null)
    try {
      const res = await importReference({
        text: importText,
        title: importTitle || undefined
      })
      setImportMsg(`已导入「${res.title}」${res.totalChars} 字 / ${res.parts} 片`)
      setImportText('')
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setImportBusy(false)
    }
  }

  const runNovelImport = async (input: {
    text?: string
    filePath?: string
    title?: string
    genre?: string
  }) => {
    setNovelBusy(true)
    setNovelMsg(null)
    try {
      const res = await importNovel({
        ...input,
        createIfMissing: true
      })
      setNovelMsg(res.message)
      setToast(res.message)
      setNovelText('')
      await loadTree()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setNovelMsg(msg)
      setToast(msg)
    } finally {
      setNovelBusy(false)
    }
  }

  const onNovelFile = async () => {
    const fp = await window.api.dialog.openFile([
      { name: '小说文本', extensions: ['txt', 'md', 'text', 'markdown'] },
      { name: '全部', extensions: ['*'] }
    ])
    if (!fp) {
      setNovelMsg('未选择文件（若点了选择却无反应，请更新 APK 或改用下方粘贴导入）')
      return
    }
    await runNovelImport({
      filePath: fp,
      title: novelTitle || undefined,
      genre: novelGenre || undefined
    })
  }

  const onNovelPaste = async () => {
    if (!novelText.trim()) return
    await runNovelImport({
      text: novelText,
      title: novelTitle || undefined,
      genre: novelGenre || undefined
    })
  }

  const importDroppedFile = async (file: File) => {
    if (!isNovelDropFile(file.name)) {
      setToast('请拖入 .txt / .md 小说文本')
      return
    }
    const disk = fileDiskPath(file)
    setNovelImportOpen(true)
    if (disk) {
      await runNovelImport({
        filePath: disk,
        title: novelTitle || file.name.replace(/\.[^.]+$/, '') || undefined,
        genre: novelGenre || undefined
      })
      return
    }
    // 无磁盘路径：读入文本再导入
    const text = await file.text()
    await runNovelImport({
      text,
      title: novelTitle || file.name.replace(/\.[^.]+$/, '') || undefined,
      genre: novelGenre || undefined
    })
  }

  // 始终指向最新 importDroppedFile，避免 window 监听闭包陈旧
  const importDroppedFileRef = useRef(importDroppedFile)
  importDroppedFileRef.current = importDroppedFile

  // 窗口级拖拽：任意页面可丢 .txt/.md 进「上传小说」
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return
      e.preventDefault()
      dragDepth.current += 1
      setDragOver(true)
    }
    const onDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return
      e.preventDefault()
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragOver(false)
    }
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files?.length) return
      e.preventDefault()
      dragDepth.current = 0
      setDragOver(false)
      // 弹窗内的 drop 由弹窗自己处理，避免双次导入
      const t = e.target as HTMLElement | null
      if (t?.closest?.('[data-novel-import-drop]')) return
      const file = e.dataTransfer.files[0]
      if (file) void importDroppedFileRef.current(file)
    }
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  return (
    <>
      {/* 全窗拖入提示 */}
      {dragOver && (
        <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-ink-950/75 backdrop-blur-[2px]">
          <div className="rounded-2xl border-2 border-dashed border-accent/70 bg-paper-raised/95 px-10 py-8 text-center shadow-2xl">
            <p className="text-[16px] font-semibold text-ink-50">松开以上传小说</p>
            <p className="mt-2 text-[12px] text-ink-300">
              按「第x章」拆分写入 chapters/ · 支持 .txt / .md
            </p>
          </div>
        </div>
      )}

      <header className="flex min-h-11 shrink-0 items-center gap-2 border-b border-paper-line bg-paper px-2 pt-[env(safe-area-inset-top,0px)] pb-0 sm:gap-3 sm:px-3 md:min-h-11">
        {/* 左：品牌 + 书名 */}
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
          <span className="flex shrink-0 items-baseline gap-1.5">
            <span className="text-[13px] font-semibold tracking-wide text-ink-50">小说台</span>
            <span
              className="text-[10px] tabular-nums text-ink-500"
              title={`应用版本 ${formatAppVersion()} · 与安装包 versionName/versionCode 一致`}
            >
              v{formatAppVersion()}
            </span>
          </span>
          <span className="hidden h-3 w-px shrink-0 bg-paper-line sm:block" />
          {project ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-ink-400 hover:bg-white/[0.06] hover:text-ink-100"
                title="返回书架"
                onClick={() => void closeToShelf()}
              >
                ← 书架
              </button>
              <button
                type="button"
                className="min-w-0 truncate text-left text-[12px] text-ink-200 hover:text-ink-50"
                title={project.rootPath}
                onClick={() => void onOpenInFolder(project.rootPath)}
              >
                <span className="text-ink-50">{project.name}</span>
                <span className="ml-1.5 hidden text-ink-400 md:inline">
                  {shortPath(project.rootPath)}
                </span>
              </button>
            </div>
          ) : (
            <span className="text-[12px] text-ink-400">书架</span>
          )}
          {running && (
            <span className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent-soft">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
              撰写中
            </span>
          )}
        </div>

        {/* 中：主视图切换 — 手机改用底栏，隐藏顶栏导航 */}
        <nav className="hidden shrink-0 items-center gap-0.5 rounded-lg bg-ink-950/50 p-0.5 md:flex">
          <button
            type="button"
            className={page === 'shelf' ? 'nav-tab-active' : 'nav-tab'}
            onClick={() => void closeToShelf()}
          >
            书架
          </button>
          <button
            type="button"
            className={page === 'workspace' ? 'nav-tab-active' : 'nav-tab'}
            disabled={!project}
            onClick={() => project && setPage('workspace')}
          >
            工作台
          </button>
          <button
            type="button"
            className={page === 'genealogy' ? 'nav-tab-active' : 'nav-tab'}
            disabled={!project}
            onClick={() => project && setPage('genealogy')}
          >
            族谱
          </button>
          <button
            type="button"
            className={page === 'skills' ? 'nav-tab-active' : 'nav-tab'}
            disabled={!project}
            onClick={() => project && setPage('skills')}
          >
            技能
          </button>
          <button
            type="button"
            className={page === 'memes' ? 'nav-tab-active' : 'nav-tab'}
            disabled={!project}
            onClick={() => project && setPage('memes')}
          >
            热梗
          </button>
          <button
            type="button"
            className={page === 'board' ? 'nav-tab-active' : 'nav-tab'}
            disabled={!project}
            onClick={() => project && setPage('board')}
          >
            状态
          </button>
          <button
            type="button"
            className={page === 'settings' ? 'nav-tab-active' : 'nav-tab'}
            onClick={() => setPage('settings')}
          >
            设置
          </button>
        </nav>

        {/* 右：主操作 + 更多 */}
        <div className="flex shrink-0 items-center gap-1">
          {running && (
            <button type="button" className="btn-danger" onClick={() => void cancelRun()}>
              停止
            </button>
          )}
          <button type="button" className="btn-primary min-h-9 px-3" onClick={() => setCreating(true)}>
            开书
          </button>
          <button
            type="button"
            className="btn-soft hidden min-h-9 sm:inline-flex"
            title="上传小说到 chapters/，也可直接拖文件进窗口"
            onClick={openNovelImport}
          >
            上传小说
          </button>
          <button
            type="button"
            className="btn-soft hidden min-h-9 md:inline-flex"
            title="打开书稿文件夹（会进入书架）"
            onClick={() => void onOpen()}
          >
            打开
          </button>

          <div className="relative">
            <button
              type="button"
              className="btn-ghost min-h-9"
              onClick={() => {
                setMoreOpen((v) => !v)
              }}
            >
              更多
            </button>
            {moreOpen && (
              <div className="absolute right-0 z-40 mt-1.5 w-48 overflow-hidden rounded-lg border border-paper-line bg-paper-raised py-1 shadow-xl">
                {isMobile && (
                  <label className="relative block w-full cursor-pointer overflow-hidden px-3 py-2.5 text-left text-[12px] text-ink-100 hover:bg-white/[0.05]">
                    多选文件导入成书
                    <input
                      type="file"
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      accept=".txt,.md,.text,.markdown,text/plain,text/markdown,application/octet-stream,*/*"
                      multiple
                      onClick={() => armFilePickGuard()}
                      onChange={(e) => {
                        const files = takeInputFiles(e.target)
                        setMoreOpen(false)
                        if (!files.length) {
                          releaseFilePickGuard(400)
                          return
                        }
                        void onMobileOpenDirInput(files)
                      }}
                    />
                  </label>
                )}
                {/* 全局唯一「上传小说」入口（勿再加 isMobile 副本） */}
                <button
                  type="button"
                  className="block w-full px-3 py-2.5 text-left text-[12px] text-ink-100 hover:bg-white/[0.05]"
                  onClick={openNovelImport}
                >
                  上传小说（选文件）
                </button>
                {project && (
                  <>
                    <div className="my-1 border-t border-paper-line" />
                    {!isMobile && (
                      <button
                        type="button"
                        className="block w-full px-3 py-2.5 text-left text-[12px] text-ink-100 hover:bg-white/[0.05]"
                        onClick={() => void onOpenInFolder(project.rootPath)}
                      >
                        打开文件夹
                      </button>
                    )}
                    <button
                      type="button"
                      className="block w-full px-3 py-2.5 text-left text-[12px] text-ink-100 hover:bg-white/[0.05]"
                      onClick={() => void onExportBook()}
                    >
                      {isMobile ? '导出小说（分享/保存）' : '导出全书'}
                    </button>
                    <button
                      type="button"
                      className="block w-full px-3 py-2.5 text-left text-[12px] text-ink-100 hover:bg-white/[0.05]"
                      onClick={() => void onExportVolumes()}
                    >
                      分卷导出
                    </button>
                    <button
                      type="button"
                      className="block w-full px-3 py-2.5 text-left text-[12px] text-ink-100 hover:bg-white/[0.05]"
                      onClick={() => void onBackup()}
                    >
                      备份项目
                    </button>
                    <button
                      type="button"
                      className="block w-full px-3 py-2.5 text-left text-[12px] text-ink-100 hover:bg-white/[0.05]"
                      onClick={() => {
                        setMoreOpen(false)
                        setImportOpen(true)
                        setImportMsg(null)
                      }}
                    >
                      导入参考书
                    </button>
                  </>
                )}
                <div className="my-1 border-t border-paper-line" />
                <button
                  type="button"
                  className="block w-full px-3 py-2.5 text-left text-[12px] text-ink-100 hover:bg-white/[0.05]"
                  onClick={() => {
                    setMoreOpen(false)
                    setPage('settings')
                  }}
                >
                  API / 模型
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* 开书：一句话 | 导入拆解抽卡 */}
      {creating && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => {
            // 选文件过程中 / 拆书中 / 回窗后短窗 禁止点遮罩关闭（Android 回窗常有鬼点击）
            if (
              seedBusy ||
              createBusy ||
              isFilePickInFlight() ||
              Date.now() < ignoreBackdropUntil.current
            ) {
              return
            }
            setCreating(false)
            resetSeed()
          }}
        >
          <div
            className="flex max-h-[100dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-xl border border-paper-line bg-paper-raised shadow-2xl sm:max-h-[90vh] sm:rounded-xl"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 border-b border-paper-line px-5 pt-4 pb-3">
              <h3 className="text-[15px] font-semibold text-ink-50">开书</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-300">
                一句话开书，或导入本地小说/文件夹 → 自动拆解 → 抽卡选方向再开写（不落原文章节）。
              </p>
              <div className="mt-3 flex gap-1 rounded-lg bg-ink-950/50 p-0.5">
                <button
                  type="button"
                  className={createTab === 'brief' ? 'nav-tab-active flex-1' : 'nav-tab flex-1'}
                  onClick={() => setCreateTab('brief')}
                >
                  一句话
                </button>
                <button
                  type="button"
                  className={createTab === 'seed' ? 'nav-tab-active flex-1' : 'nav-tab flex-1'}
                  onClick={() => setCreateTab('seed')}
                >
                  导入抽卡
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {createTab === 'brief' ? (
                <>
                  <textarea
                    className="field min-h-[110px] resize-none"
                    placeholder="例：都市重生，男主带着未来十年记忆回到高考前…"
                    value={brief}
                    onChange={(e) => setBrief(e.target.value)}
                    autoFocus
                  />
                  <input
                    className="field mt-2"
                    placeholder="类型（可选）都市 / 玄幻 / 末日…"
                    value={genre}
                    onChange={(e) => setGenre(e.target.value)}
                  />
                </>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    {/**
                      手机：label+真实 input，同步手势触发系统文件管理器
                      （Capacitor BridgeWebChromeClient.onShowFileChooser）。
                      桌面：button → Electron dialog。
                    */}
                    {isMobile ? (
                      <>
                        <label
                          className={`btn-soft relative inline-flex min-h-10 cursor-pointer items-center justify-center overflow-hidden px-3 ${
                            seedBusy ? 'pointer-events-none opacity-50' : ''
                          }`}
                        >
                          {seedBusy && seedPhase === 'idle' ? '拆章中…' : '选择小说文件'}
                          <input
                            type="file"
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                            accept=".txt,.md,.text,.markdown,text/plain,text/markdown,application/octet-stream,*/*"
                            disabled={seedBusy}
                            onClick={(e) => {
                              e.stopPropagation()
                              armFilePickGuard()
                              markBackdropGuard(120_000)
                            }}
                            onChange={(e) => {
                              e.stopPropagation()
                              const files = takeInputFiles(e.target)
                              if (!files.length) {
                                releaseFilePickGuard(400)
                                return
                              }
                              void onSeedMobileInput(files, false)
                            }}
                          />
                        </label>
                        <label
                          className={`btn-soft relative inline-flex min-h-10 cursor-pointer items-center justify-center overflow-hidden px-3 ${
                            seedBusy ? 'pointer-events-none opacity-50' : ''
                          }`}
                          title="多选多个 .txt/.md 章文件"
                        >
                          多选/文件夹
                          <input
                            type="file"
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                            accept=".txt,.md,.text,.markdown,text/plain,text/markdown,application/octet-stream,*/*"
                            multiple
                            disabled={seedBusy}
                            onClick={(e) => {
                              e.stopPropagation()
                              armFilePickGuard()
                              markBackdropGuard(120_000)
                            }}
                            onChange={(e) => {
                              e.stopPropagation()
                              const files = takeInputFiles(e.target)
                              if (!files.length) {
                                releaseFilePickGuard(400)
                                return
                              }
                              void onSeedMobileInput(files, true)
                            }}
                          />
                        </label>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn-soft min-h-10"
                          disabled={seedBusy}
                          onClick={(e) => {
                            e.stopPropagation()
                            void onSeedPickFile()
                          }}
                        >
                          {seedBusy && seedPhase === 'idle' ? '拆章中…' : '选择小说文件'}
                        </button>
                        <button
                          type="button"
                          className="btn-soft min-h-10"
                          disabled={seedBusy}
                          title="选择含 txt/md 的文件夹"
                          onClick={(e) => {
                            e.stopPropagation()
                            void onSeedPickDir()
                          }}
                        >
                          选择文件夹
                        </button>
                      </>
                    )}
                    {seedPhase === 'cards' && seedIndex && (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={seedBusy}
                        onClick={() => {
                          setSeedPhase('select')
                          setSeedCards([])
                          setSelectedCardId(null)
                          setSeedMsg('可改选章节后重新拆书')
                        }}
                      >
                        返回改选章
                      </button>
                    )}
                  </div>
                  <p className="mt-2 text-[11px] text-ink-400">
                    流程：导入<strong className="font-medium text-ink-300">整本</strong>
                    文本 → 拆目录（有「第x章」按章；没有则按篇幅切片段）→ 勾选抽样 → 只喂选中段拆书+开书卡。
                    不整本喂模型，也不把原作灌进 chapters。
                    {isMobile
                      ? ' 手机：点按钮选 .txt/.md；多选章文件会合并成一本再拆。'
                      : ''}
                  </p>
                  {seedMsg && (
                    <p
                      className={`mt-2 whitespace-pre-wrap text-[12px] ${
                        /未选择|失败|错误|请|无法|失效/i.test(seedMsg)
                          ? 'text-amber-200/90'
                          : 'text-emerald-200/90'
                      }`}
                    >
                      {seedMsg}
                    </p>
                  )}

                  {seedIndex && (
                    <div className="mt-3 rounded-lg border border-paper-line bg-ink-950/40 px-3 py-2 text-[12px] text-ink-200">
                      <div className="font-medium text-ink-50">
                        {seedIndex.title}
                        {seedIndex.author ? ` · ${seedIndex.author}` : ''}
                      </div>
                      <div className="mt-1 text-ink-300">
                        {seedIndex.genre || '未分类'}
                        {seedIndex.tags.length ? ` · ${seedIndex.tags.join('/')}` : ''}
                        {' · '}
                        {seedIndex.chapterCount} 章
                        {seedIndex.volumeTitles.length
                          ? ` · ${seedIndex.volumeTitles.length} 卷`
                          : ''}
                      </div>
                      {seedIndex.blurb && (
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-ink-400">
                          {seedIndex.blurb}
                        </p>
                      )}
                    </div>
                  )}

                  {/* 选章阶段 */}
                  {seedPhase === 'select' && seedIndex && (
                    <div className="mt-3 space-y-2">
                      {seedIndex.virtualChapters && (
                        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-100/90">
                          整本已读入（约 {seedIndex.totalChars.toLocaleString()} 字），但未识别到「第x章」类标题。
                          下面列表是<strong className="font-medium">按篇幅切的抽样片段</strong>
                          ，不是只导入了一段正文。可勾选后「开始拆书」。
                        </div>
                      )}
                      {!seedIndex.virtualChapters && (
                        <div className="rounded-md border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-1.5 text-[11px] leading-relaxed text-ink-300">
                          整本已读入 · 目录 {seedIndex.chapterCount} 章 · 约{' '}
                          {seedIndex.totalChars.toLocaleString()} 字 · 拆书只喂勾选章
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          className="btn-soft text-[11px]"
                          disabled={seedBusy}
                          onClick={applyGoldenThree}
                        >
                          黄金三章
                        </button>
                        <button
                          type="button"
                          className="btn-soft text-[11px]"
                          disabled={seedBusy}
                          onClick={applyRandomPick}
                        >
                          随机抽查
                        </button>
                        <button
                          type="button"
                          className="btn-ghost text-[11px]"
                          disabled={seedBusy}
                          onClick={() => setSeedSelected([])}
                        >
                          全不选
                        </button>
                        <span className="mx-1 text-[11px] text-ink-500">范围</span>
                        <input
                          type="number"
                          className="field w-14 py-1 text-[11px]"
                          min={1}
                          max={seedIndex.chapterCount}
                          value={seedRangeFrom}
                          onChange={(e) => setSeedRangeFrom(Number(e.target.value) || 1)}
                        />
                        <span className="text-[11px] text-ink-400">–</span>
                        <input
                          type="number"
                          className="field w-14 py-1 text-[11px]"
                          min={1}
                          max={seedIndex.chapterCount}
                          value={seedRangeTo}
                          onChange={(e) => setSeedRangeTo(Number(e.target.value) || 1)}
                        />
                        <button
                          type="button"
                          className="btn-soft text-[11px]"
                          disabled={seedBusy}
                          onClick={applyRangeSelect}
                        >
                          勾选范围
                        </button>
                        <span className="ml-auto text-[11px] text-ink-400">
                          已选 {seedSelected.length}/12
                        </span>
                      </div>
                      <div className="max-h-52 overflow-y-auto rounded-lg border border-paper-line bg-ink-950/30">
                        {seedChapters.length === 0 ? (
                          <div className="px-3 py-6 text-center text-[11px] text-ink-400">
                            未识别到章节标题
                          </div>
                        ) : (
                          seedChapters.map((ch) => {
                            const on = seedSelected.includes(ch.index)
                            const label = seedIndex.virtualChapters ? '片段' : '章'
                            return (
                              <label
                                key={ch.index}
                                className={`flex cursor-pointer items-start gap-2 border-b border-paper-line/50 px-3 py-1.5 text-[11px] hover:bg-white/[0.03] ${
                                  on ? 'bg-accent/10' : ''
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  className="mt-0.5"
                                  checked={on}
                                  disabled={seedBusy}
                                  onChange={() => toggleSeedChapter(ch.index)}
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="font-medium text-ink-100">
                                    {label}
                                    {ch.index}
                                  </span>{' '}
                                  <span className="text-ink-200">{ch.title}</span>
                                  <span className="ml-1 text-ink-500">
                                    （约 {ch.approxChars.toLocaleString()} 字）
                                  </span>
                                </span>
                              </label>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )}

                  {/* 拆书摘要 + 卡片 */}
                  {seedPhase === 'cards' && (
                    <div className="mt-3 space-y-3">
                      {seedAnalysis && (
                        <div className="rounded-lg border border-paper-line bg-ink-950/40">
                          <button
                            type="button"
                            className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] text-ink-100"
                            onClick={() => setSeedAnalysisOpen((v) => !v)}
                          >
                            <span className="font-medium">拆书摘要</span>
                            <span className="text-[11px] text-ink-400">
                              {seedAnalysisOpen ? '收起' : '展开'}
                            </span>
                          </button>
                          {seedAnalysisOpen && (
                            <div className="space-y-2 border-t border-paper-line px-3 py-2 text-[11px] leading-relaxed text-ink-300">
                              <p className="text-ink-200">{seedAnalysis.overall}</p>
                              <div>
                                <div className="mb-0.5 text-ink-400">黄金三章</div>
                                <pre className="max-h-28 overflow-auto whitespace-pre-wrap font-sans text-ink-300">
                                  {seedAnalysis.goldenThree}
                                </pre>
                              </div>
                              {seedAnalysis.chapterEssences.length > 0 && (
                                <div>
                                  <div className="mb-0.5 text-ink-400">章精华</div>
                                  <ul className="list-inside list-disc space-y-0.5">
                                    {seedAnalysis.chapterEssences.map((e, i) => (
                                      <li key={i}>{e}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {seedAnalysis.transferable.length > 0 && (
                                <div>
                                  <div className="mb-0.5 text-ink-400">可迁移</div>
                                  <ul className="list-inside list-disc space-y-0.5">
                                    {seedAnalysis.transferable.map((t, i) => (
                                      <li key={i}>{t}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      {seedCards.length > 0 && (
                        <>
                          {/* 等高校览：详情不塞进格子，避免标题被 angle 挤成竖排 */}
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {seedCards.map((c) => {
                              const on = c.id === selectedCardId
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => setSelectedCardId(c.id)}
                                  className={`flex min-h-[7.5rem] flex-col rounded-lg border p-3 text-left transition ${
                                    on
                                      ? 'border-accent/60 bg-accent/10 shadow-sm ring-1 ring-accent/30'
                                      : 'border-paper-line bg-ink-950/30 hover:border-ink-400/40'
                                  }`}
                                >
                                  <div className="text-[13px] font-semibold leading-snug text-ink-50 line-clamp-2">
                                    {c.title}
                                  </div>
                                  {c.angle && (
                                    <div className="mt-1 truncate text-[10px] text-ink-400" title={c.angle}>
                                      {c.angle}
                                    </div>
                                  )}
                                  <p className="mt-1.5 line-clamp-3 flex-1 text-[11px] leading-relaxed text-ink-200">
                                    {c.logline}
                                  </p>
                                  {on && (
                                    <div className="mt-2 text-[10px] text-accent-soft/90">已选 · 详见下方</div>
                                  )}
                                </button>
                              )
                            })}
                          </div>
                          {(() => {
                            const picked = seedCards.find((c) => c.id === selectedCardId)
                            if (!picked) return null
                            return (
                              <div className="rounded-lg border border-accent/30 bg-ink-950/50 px-3 py-2.5 text-[11px] leading-relaxed text-ink-300">
                                <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                  <span className="text-[13px] font-semibold text-ink-50">{picked.title}</span>
                                  {picked.angle && (
                                    <span className="text-[10px] text-ink-400">{picked.angle}</span>
                                  )}
                                </div>
                                <p className="text-ink-200">{picked.logline}</p>
                                <div className="mt-2 grid gap-1 border-t border-paper-line pt-2 sm:grid-cols-2">
                                  <div>
                                    <span className="text-ink-500">主角 · </span>
                                    {picked.protagonist || '—'}
                                  </div>
                                  <div>
                                    <span className="text-ink-500">冲突 · </span>
                                    {picked.conflict || '—'}
                                  </div>
                                  {picked.hooks[0] && (
                                    <div className="sm:col-span-2 text-accent-soft/90">
                                      <span className="text-ink-500">钩子 · </span>
                                      {picked.hooks[0]}
                                    </div>
                                  )}
                                  <div className="sm:col-span-2">
                                    <span className="text-ink-500">世界 · </span>
                                    {picked.world || '—'}
                                  </div>
                                  <div className="sm:col-span-2">
                                    <span className="text-ink-500">前30章 · </span>
                                    {picked.first30 || '—'}
                                  </div>
                                  {picked.sellPoints.length > 0 && (
                                    <div className="sm:col-span-2">
                                      <span className="text-ink-500">卖点 · </span>
                                      {picked.sellPoints.join(' · ')}
                                    </div>
                                  )}
                                  {picked.bans[0] && (
                                    <div className="sm:col-span-2 text-ink-400">
                                      <span className="text-ink-500">禁 · </span>
                                      {picked.bans[0]}
                                    </div>
                                  )}
                                </div>
                              </div>
                            )
                          })()}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex shrink-0 justify-end gap-2 border-t border-paper-line px-5 py-3">
              <button
                type="button"
                className="btn-ghost min-h-10"
                disabled={seedBusy || createBusy || isFilePickInFlight()}
                onClick={() => {
                  setCreating(false)
                  resetSeed()
                }}
              >
                取消
              </button>
              {createTab === 'brief' ? (
                <button
                  type="button"
                  className="btn-primary min-h-10 px-4"
                  disabled={!brief.trim() || createBusy}
                  onClick={() => void onSubmitCreate()}
                >
                  {createBusy ? '创建中…' : '创建并开始'}
                </button>
              ) : seedPhase === 'select' ? (
                <button
                  type="button"
                  className="btn-primary min-h-10 px-4"
                  disabled={seedBusy || seedSelected.length === 0 || isFilePickInFlight()}
                  onClick={() => void runSeedAnalyze()}
                >
                  {seedBusy
                    ? '拆书中…'
                    : `开始拆书（已选 ${seedSelected.length} 章）`}
                </button>
              ) : seedPhase === 'idle' ? (
                isMobile ? (
                  <label
                    className={`btn-primary relative inline-flex min-h-10 cursor-pointer items-center justify-center overflow-hidden px-4 ${
                      seedBusy || isFilePickInFlight() ? 'pointer-events-none opacity-50' : ''
                    }`}
                  >
                    {seedBusy ? '处理中…' : '先选小说文件'}
                    <input
                      type="file"
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      accept=".txt,.md,.text,.markdown,text/plain,text/markdown,application/octet-stream,*/*"
                      disabled={seedBusy || isFilePickInFlight()}
                      onClick={() => {
                        armFilePickGuard()
                        markBackdropGuard(120_000)
                      }}
                      onChange={(e) => {
                        const files = takeInputFiles(e.target)
                        if (!files.length) {
                          releaseFilePickGuard(400)
                          return
                        }
                        void onSeedMobileInput(files, false)
                      }}
                    />
                  </label>
                ) : (
                  <button
                    type="button"
                    className="btn-primary min-h-10 px-4"
                    disabled={seedBusy || isFilePickInFlight()}
                    onClick={() => void onSeedPickFile()}
                  >
                    {seedBusy ? '处理中…' : '先选小说文件'}
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className="btn-primary min-h-10 px-4"
                  disabled={!selectedCardId || createBusy || seedBusy}
                  onClick={() => void onSubmitCard()}
                >
                  {createBusy ? '开书中…' : '选用此卡开书'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 导入参考 */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setImportOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-paper-line bg-paper-raised p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold text-ink-50">导入参考书</h3>
            <p className="mt-1 text-[12px] text-ink-300">
              写入 references/raw。导入后可在对话里说「拆一下文风」。
            </p>
            <input
              className="field mt-4"
              placeholder="书名（可选）"
              value={importTitle}
              onChange={(e) => setImportTitle(e.target.value)}
            />
            <textarea
              className="field mt-2 min-h-[130px] resize-none"
              placeholder="或在此粘贴全文…"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            {importMsg && <p className="mt-2 text-[12px] text-emerald-200/90">{importMsg}</p>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setImportOpen(false)}>
                关闭
              </button>
              {isMobile ? (
                <label
                  className={`btn-soft relative inline-flex min-h-10 cursor-pointer items-center justify-center overflow-hidden px-3 ${
                    importBusy ? 'pointer-events-none opacity-50' : ''
                  }`}
                >
                  选择文件
                  <input
                    type="file"
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    accept=".txt,.md,.text,.markdown,text/plain,text/markdown,application/octet-stream,*/*"
                    disabled={importBusy}
                    onClick={() => armFilePickGuard()}
                    onChange={(e) => {
                      const files = takeInputFiles(e.target)
                      if (!files.length) {
                        releaseFilePickGuard(400)
                        return
                      }
                      void onMobileReferenceInput(files)
                    }}
                  />
                </label>
              ) : (
                <button
                  type="button"
                  disabled={importBusy}
                  className="btn-soft"
                  onClick={() => void onImportFile()}
                >
                  选择文件
                </button>
              )}
              <button
                type="button"
                disabled={importBusy || !importText.trim()}
                className="btn-primary px-4"
                onClick={() => void onImportPaste()}
              >
                粘贴导入
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 上传小说 → chapters/ */}
      {novelImportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => !novelBusy && setNovelImportOpen(false)}
        >
          <div
            data-novel-import-drop
            className="w-full max-w-md rounded-xl border border-paper-line bg-paper-raised p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            onDragOver={(e) => {
              e.preventDefault()
              e.stopPropagation()
            }}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              const file = e.dataTransfer.files?.[0]
              if (file) void importDroppedFile(file)
            }}
          >
            <h3 className="text-[15px] font-semibold text-ink-50">上传小说</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-300">
              按「第x章 / Chapter」拆分写入 <code className="text-ink-100">chapters/</code>
              。未识别标题则整篇作一章。不伪造门禁；续写从下一章正规 commit。无项目时自动建稿。
            </p>
            <div
              className="mt-4 rounded-lg border border-dashed border-paper-line bg-ink-950/40 px-3 py-6 text-center text-[12px] text-ink-300"
              onDragOver={(e) => {
                e.preventDefault()
                e.stopPropagation()
              }}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const file = e.dataTransfer.files?.[0]
                if (file) void importDroppedFile(file)
              }}
            >
              拖拽 .txt / .md 到此处，或点下方「选择文件」
            </div>
            <input
              className="field mt-3"
              placeholder="书名（可选，默认用文件名）"
              value={novelTitle}
              onChange={(e) => setNovelTitle(e.target.value)}
              disabled={novelBusy}
            />
            <input
              className="field mt-2"
              placeholder="类型（可选，无项目建稿时用）"
              value={novelGenre}
              onChange={(e) => setNovelGenre(e.target.value)}
              disabled={novelBusy}
            />
            <textarea
              className="field mt-2 min-h-[120px] resize-none"
              placeholder="或在此粘贴全文…"
              value={novelText}
              onChange={(e) => setNovelText(e.target.value)}
              disabled={novelBusy}
            />
            {novelMsg && (
              <p className="mt-2 text-[12px] leading-relaxed text-emerald-200/90">{novelMsg}</p>
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="btn-ghost"
                disabled={novelBusy}
                onClick={() => setNovelImportOpen(false)}
              >
                关闭
              </button>
              {isMobile ? (
                <label
                  className={`btn-soft relative inline-flex min-h-10 cursor-pointer items-center justify-center overflow-hidden px-3 ${
                    novelBusy ? 'pointer-events-none opacity-50' : ''
                  }`}
                >
                  {novelBusy ? '导入中…' : '选择文件'}
                  <input
                    type="file"
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    accept=".txt,.md,.text,.markdown,text/plain,text/markdown,application/octet-stream,*/*"
                    disabled={novelBusy}
                    onClick={() => armFilePickGuard()}
                    onChange={(e) => {
                      const files = takeInputFiles(e.target)
                      if (!files.length) {
                        releaseFilePickGuard(400)
                        return
                      }
                      void onMobileNovelInput(files)
                    }}
                  />
                </label>
              ) : (
                <button
                  type="button"
                  disabled={novelBusy}
                  className="btn-soft"
                  onClick={() => void onNovelFile()}
                >
                  {novelBusy ? '导入中…' : '选择文件'}
                </button>
              )}
              <button
                type="button"
                disabled={novelBusy || !novelText.trim()}
                className="btn-primary px-4"
                onClick={() => void onNovelPaste()}
              >
                粘贴导入
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] right-3 left-3 z-50 mx-auto max-w-sm rounded-lg border border-paper-line bg-paper-raised px-3.5 py-2.5 text-[12px] text-ink-100 shadow-xl sm:bottom-5 sm:right-5 sm:left-auto">
          <div className="flex items-start gap-2">
            <span className="flex-1 break-all leading-relaxed">{toast}</span>
            <button
              type="button"
              className="shrink-0 text-ink-400 hover:text-ink-100"
              onClick={() => setToast(null)}
            >
              ✕
            </button>
          </div>
          {project && toast && (toast.includes('导出') || toast.includes('备份')) && (
            <button
              type="button"
              className="mt-1.5 text-[11px] text-accent-soft hover:underline"
              onClick={() => void onOpenInFolder(project.rootPath)}
            >
              {isMobile ? '再次分享导出' : '打开项目文件夹'}
            </button>
          )}
        </div>
      )}
    </>
  )
}

export default function App() {
  const page = useAppStore((s) => s.page)
  const project = useAppStore((s) => s.project)
  const handleAgentEvent = useAppStore((s) => s.handleAgentEvent)
  const refreshProject = useAppStore((s) => s.refreshProject)
  const loadConfig = useAppStore((s) => s.loadConfig)
  const isMobile = useIsMobile()
  /** 手机底栏「更多」列表页（与 settings 等子页区分） */
  const [mobileMore, setMobileMore] = useState(false)

  useEffect(() => {
    void refreshProject()
    void loadConfig()
    const off = window.api.agent.onEvent(handleAgentEvent)
    return () => {
      off()
      const { runId } = useAppStore.getState()
      if (runId) void window.api.agent.cancel(runId)
    }
  }, [handleAgentEvent, refreshProject, loadConfig])

  // 进入具体页时收起「更多」列表
  useEffect(() => {
    if (
      page === 'settings' ||
      page === 'genealogy' ||
      page === 'skills' ||
      page === 'memes' ||
      page === 'workspace' ||
      page === 'board' ||
      page === 'shelf'
    ) {
      setMobileMore(false)
    }
  }, [page])

  // 系统返回键：更多 → 子页 → 工作台 → 书架（不直接杀进程）
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !isMobile) return
    let cancelled = false
    let remove: (() => void) | undefined
    void import('@capacitor/app').then(({ App }) => {
      const h = App.addListener('backButton', () => {
        // 页面内 master-detail 可先消费
        if (typeof window !== 'undefined') {
          const custom = new CustomEvent('xxs-android-back', { cancelable: true })
          const kept = !window.dispatchEvent(custom)
          if (kept) return
        }
        const st = useAppStore.getState()
        if (mobileMore) {
          setMobileMore(false)
          return
        }
        if (
          st.page === 'settings' ||
          st.page === 'genealogy' ||
          st.page === 'skills' ||
          st.page === 'memes' ||
          st.page === 'board'
        ) {
          st.setPage(st.project ? 'workspace' : 'shelf')
          return
        }
        if (st.page === 'workspace' && st.project) {
          st.setPage('shelf')
          return
        }
        // 书架：交给系统（可能退出）
      })
      void h.then((handle) => {
        // cleanup 已先执行则立即 remove，否则保存 remove 引用
        if (cancelled) {
          void handle.remove()
        } else {
          remove = () => {
            void handle.remove()
          }
        }
      })
    })
    return () => {
      cancelled = true
      remove?.()
    }
  }, [isMobile, mobileMore])

  const showBottomNav = isMobile

  let body: ReactElement
  if (isMobile && mobileMore) {
    body = <MobileMorePage />
  } else if (page === 'settings') {
    body = <SettingsPage />
  } else if (page === 'shelf' || !project) {
    body = <ShelfPage />
  } else if (page === 'genealogy') {
    body = <GenealogyPage />
  } else if (page === 'skills') {
    body = <SkillsPage />
  } else if (page === 'memes') {
    body = <MemeBankPage />
  } else if (page === 'board') {
    body = <StateBoard />
  } else {
    body = <WorkspaceLayout />
  }

  return (
    <div className="flex h-full flex-col bg-ink-950">
      <TopBar />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{body}</div>
      {showBottomNav && (
        <MobileBottomNav moreActive={mobileMore} onMore={() => setMobileMore(true)} />
      )}
    </div>
  )
}