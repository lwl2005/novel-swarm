import { useCallback, useEffect, useRef, useState } from 'react'
import type { BookCtaAction, BookRunView } from '@shared/electron-api'
import { useAppStore } from '../stores/appStore'
import { useIsMobile } from '../hooks/useIsMobile'

const STATUS_LABEL: Record<string, string> = {
  idle: '空闲',
  running: '写书中',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败'
}

function statusTone(status: string): string {
  if (status === 'running') return 'bg-accent/15 text-accent-soft'
  if (status === 'paused') return 'bg-amber-500/15 text-amber-100'
  if (status === 'completed') return 'bg-emerald-500/15 text-emerald-100'
  if (status === 'failed') return 'bg-red-500/15 text-red-200'
  return 'bg-ink-900 text-ink-300'
}

function getBookApi(): Window['api']['book'] | null {
  try {
    const book = window.api?.book
    if (book && typeof book.start === 'function' && typeof book.status === 'function') {
      return book
    }
  } catch {
    /* preload 未注入 */
  }
  return null
}

/**
 * 工作台写书控制条：启停 + 进度 + 错误 CTA
 * 数据源 agent/book_run.yaml（经 book IPC）
 */
export function BookControlBar() {
  const project = useAppStore((s) => s.project)
  const running = useAppStore((s) => s.running)
  const setPage = useAppStore((s) => s.setPage)
  const openFile = useAppStore((s) => s.openFile)
  const sendMessage = useAppStore((s) => s.sendMessage)
  const session = useAppStore((s) => s.session)
  const isMobile = useIsMobile()

  const [view, setView] = useState<BookRunView | null>(null)
  const [target, setTarget] = useState('100')
  const [busy, setBusy] = useState(false)
  const [localMsg, setLocalMsg] = useState<string | null>(null)
  const [apiReady, setApiReady] = useState(() => Boolean(getBookApi()))

  const refresh = useCallback(async () => {
    if (!project) {
      setView(null)
      return
    }
    const book = getBookApi()
    setApiReady(Boolean(book))
    if (!book) {
      setView(null)
      return
    }
    try {
      const v = await book.status()
      setView(v)
      if (v.targetChapters > 0) setTarget(String(v.targetChapters))
    } catch {
      setView(null)
    }
  }, [project])

  // 持有最新 refresh 引用，避免轮询 effect 因 refresh 重建而频繁 teardown
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh

  useEffect(() => {
    void refreshRef.current()
  }, [project?.rootPath, running])

  // 写书中轮询磁盘状态——依赖收敛为稳定值
  useEffect(() => {
    if (!project) return
    const needPoll =
      running || view?.status === 'running' || view?.status === 'paused'
    if (!needPoll) return
    const t = window.setInterval(() => {
      void refreshRef.current()
    }, 2500)
    return () => window.clearInterval(t)
  }, [project, running, view?.status])

  if (!project) return null

  const missingApiMsg =
    '写书控制 API 未加载。桌面请完全退出 Electron 后重建；手机请更新 APK。'

  const onStart = async () => {
    setBusy(true)
    setLocalMsg(null)
    try {
      const book = getBookApi()
      if (!book) {
        setApiReady(false)
        setLocalMsg(missingApiMsg)
        return
      }
      const n = Math.max(0, Math.floor(Number(target) || 0))
      const res = await book.start({
        targetChapters: n || undefined,
        maxChaptersThisCall: 5,
        sessionId: session?.id
      })
      setView(res.status)
      setLocalMsg(res.message)
      void refresh()
    } catch (e) {
      setLocalMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const onPause = async () => {
    setBusy(true)
    try {
      const book = getBookApi()
      if (!book) {
        setLocalMsg(missingApiMsg)
        return
      }
      const v = await book.pause()
      setView(v)
      setLocalMsg('已暂停')
    } catch (e) {
      setLocalMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const onResume = async (resetRepair?: boolean) => {
    setBusy(true)
    try {
      const book = getBookApi()
      if (!book) {
        setLocalMsg(missingApiMsg)
        return
      }
      const res = await book.resume({
        resetRepair,
        continueRun: true,
        maxChaptersThisCall: 5,
        sessionId: session?.id
      })
      if ('status' in res && res.status && typeof res === 'object' && 'runId' in res) {
        setView(res.status as BookRunView)
        setLocalMsg(String((res as { message?: string }).message ?? '已继续'))
      } else {
        setView(res as BookRunView)
        setLocalMsg('已 resume')
      }
      void refresh()
    } catch (e) {
      setLocalMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const onStop = async () => {
    setBusy(true)
    try {
      const book = getBookApi()
      if (!book) {
        setLocalMsg(missingApiMsg)
        return
      }
      const v = await book.stop()
      setView(v)
      setLocalMsg('已停止')
    } catch (e) {
      setLocalMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const runCta = async (cta: BookCtaAction) => {
    switch (cta.id) {
      case 'open_gate':
      case 'open_score':
        try {
          await openFile(cta.path)
        } catch (e) {
          setLocalMsg(e instanceof Error ? e.message : String(e))
        }
        break
      case 'open_settings':
        setPage('settings')
        break
      case 'inject_fix':
        await sendMessage(cta.text)
        break
      case 'pause':
        await onPause()
        break
      case 'stop':
        await onStop()
        break
      case 'resume':
        await onResume(false)
        break
      case 'resume_reset_repair':
        await onResume(true)
        break
      default:
        break
    }
  }

  const st = view?.status ?? 'idle'
  const showError =
    st === 'paused' && Boolean(view?.lastError || view?.lastMessage)
  const progress =
    view && view.targetChapters > 0
      ? `${view.written}/${view.targetChapters}`
      : view
        ? `${view.written}`
        : '—'

  return (
    <div className="shrink-0 border-b border-paper-line bg-paper px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium text-ink-300">写书</span>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] ${statusTone(st)}`}
        >
          {STATUS_LABEL[st] ?? st}
        </span>
        <span className="font-mono text-[11px] text-ink-200">
          {view?.currentChapterId || '—'}
        </span>
        <span className="text-[11px] text-ink-400">
          落地 {progress}
          {view && view.repairAttempt > 0
            ? ` · 修 ${view.repairAttempt}/${view.maxRepairPerChapter}`
            : ''}
        </span>

        <span className="mx-1 h-3 w-px bg-paper-line" />

        <label className="flex items-center gap-1 text-[11px] text-ink-400">
          目标章
          <input
            className="field w-16 py-0.5 text-center font-mono text-[12px]"
            value={target}
            onChange={(e) => setTarget(e.target.value.replace(/[^\d]/g, ''))}
            disabled={busy || st === 'running' || !apiReady}
            title="全书目标章数；0 或空用 story_bible"
          />
        </label>

        {(st === 'idle' || st === 'completed' || st === 'failed') && (
          <button
            type="button"
            className="btn-primary min-h-10 px-3 py-2 text-[12px]"
            disabled={busy || running || !apiReady}
            onClick={() => void onStart()}
          >
            开始写书
          </button>
        )}
        {st === 'paused' && (
          <button
            type="button"
            className="btn-primary min-h-10 px-3 py-2 text-[12px]"
            disabled={busy || running || !apiReady}
            onClick={() => void onResume(false)}
          >
            继续
          </button>
        )}
        {(st === 'running' || (st === 'paused' && running)) && (
          <button
            type="button"
            className="btn-soft min-h-10 px-3 py-2 text-[12px]"
            disabled={busy || !apiReady}
            onClick={() => void onPause()}
          >
            暂停
          </button>
        )}
        {(st === 'running' || st === 'paused' || running) && (
          <button
            type="button"
            className="btn-danger min-h-10 px-3 py-2 text-[12px]"
            disabled={busy || !apiReady}
            onClick={() => void onStop()}
          >
            停止
          </button>
        )}

        <button
          type="button"
          className="btn-ghost min-h-10 px-2 py-2 text-[11px]"
          title="刷新 book_run"
          onClick={() => void refresh()}
        >
          ↻
        </button>
      </div>

      {!apiReady && (
        <div className="mt-1.5 rounded-md border border-red-500/30 bg-red-500/[0.08] px-2.5 py-1.5 text-[11px] leading-relaxed text-red-100/95">
          {missingApiMsg}
        </div>
      )}

      {(showError || localMsg) && apiReady && (
        <div className="mt-1.5 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-2.5 py-1.5">
          <p className="text-[11px] leading-relaxed text-amber-50/95">
            {localMsg || view?.lastError || view?.lastMessage}
          </p>
          {view && view.ctas.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {view.ctas
                .filter((c) =>
                  // 手机端隐藏「打开门禁 / 打开评分」——手机无外部编辑器，点击只 readFile 到预览面板，
                  // 用户体验弱且易误以为「打不开」；门禁/评分状态已在状态行展示
                  isMobile ? c.id !== 'open_gate' && c.id !== 'open_score' : true
                )
                .map((c) => (
                <button
                  key={`${c.id}-${c.label}`}
                  type="button"
                  className="rounded border border-paper-line bg-paper-raised px-2 py-0.5 text-[11px] text-ink-100 hover:bg-white/[0.06]"
                  disabled={busy}
                  onClick={() => void runCta(c)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}