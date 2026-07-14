import { useEffect } from 'react'
import { ChatPanel } from '../chat/ChatPanel'
import { BookControlBar } from '../BookControlBar'
import {
  FilePreview,
  ProjectTree,
  SessionList
} from '../project/ProjectSide'
import { useAppStore } from '../../stores/appStore'
import { useIsMobile } from '../../hooks/useIsMobile'

type MobilePane = 'chat' | 'files' | 'preview'

/** 宽屏三栏；窄屏默认只聊天，文件/预览全屏叠层 */
export function WorkspaceLayout() {
  const isMobile = useIsMobile()
  const pane = useAppStore((s) => s.mobilePane)
  const setPane = useAppStore((s) => s.setMobilePane)

  const closeOverlay = () => setPane('chat')

  // 系统返回：先关文件/正文叠层
  useEffect(() => {
    if (!isMobile) return
    const onBack = (e: Event) => {
      if (pane === 'files' || pane === 'preview') {
        e.preventDefault()
        setPane('chat')
      }
    }
    window.addEventListener('xxs-android-back', onBack)
    return () => window.removeEventListener('xxs-android-back', onBack)
  }, [isMobile, pane, setPane])

  if (!isMobile) {
    return (
      <div className="grid min-h-0 flex-1 grid-cols-[220px_minmax(0,1fr)_minmax(280px,34%)]">
        <aside className="flex min-h-0 flex-col border-r border-paper-line bg-paper">
          <div className="min-h-0 flex-[1.35] overflow-hidden">
            <ProjectTree />
          </div>
          <div className="min-h-0 flex-1 overflow-hidden border-t border-paper-line">
            <SessionList />
          </div>
        </aside>
        <main className="flex min-h-0 min-w-0 flex-col border-r border-paper-line bg-ink-950">
          <BookControlBar />
          <div className="min-h-0 flex-1">
            <ChatPanel />
          </div>
        </main>
        <aside className="min-h-0 bg-paper">
          <FilePreview />
        </aside>
      </div>
    )
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-ink-950">
      <div className="flex shrink-0 items-center gap-1 border-b border-paper-line bg-paper px-2 py-1.5">
        <button
          type="button"
          className={`min-h-10 flex-1 rounded-md text-[12px] ${
            pane === 'files' ? 'bg-white/[0.08] text-ink-50' : 'text-ink-300'
          }`}
          onClick={() => setPane(pane === 'files' ? 'chat' : 'files')}
        >
          文件
        </button>
        <button
          type="button"
          className={`min-h-10 flex-1 rounded-md text-[12px] ${
            pane === 'chat' ? 'bg-white/[0.08] text-ink-50' : 'text-ink-300'
          }`}
          onClick={() => setPane('chat')}
        >
          聊天
        </button>
        <button
          type="button"
          className={`min-h-10 flex-1 rounded-md text-[12px] ${
            pane === 'preview' ? 'bg-white/[0.08] text-ink-50' : 'text-ink-300'
          }`}
          onClick={() => setPane(pane === 'preview' ? 'chat' : 'preview')}
        >
          正文
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <BookControlBar />
        <div className="min-h-0 flex-1">
          <ChatPanel />
        </div>
      </div>

      {pane === 'files' && (
        <div className="absolute inset-0 z-30 flex flex-col bg-paper">
          <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-paper-line px-2">
            <button
              type="button"
              className="btn-ghost min-h-10 px-3"
              onClick={closeOverlay}
            >
              ← 返回
            </button>
            <span className="text-[13px] font-medium text-ink-100">文件与会话</span>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-[1.35] overflow-hidden">
              <ProjectTree />
            </div>
            <div className="min-h-0 flex-1 overflow-hidden border-t border-paper-line">
              <SessionList />
            </div>
          </div>
        </div>
      )}

      {pane === 'preview' && (
        <div className="absolute inset-0 z-30 flex flex-col bg-paper">
          <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-paper-line px-2">
            <button
              type="button"
              className="btn-ghost min-h-10 px-3"
              onClick={closeOverlay}
            >
              ← 返回
            </button>
            <span className="text-[13px] font-medium text-ink-100">正文预览</span>
          </div>
          <div className="min-h-0 flex-1">
            <FilePreview />
          </div>
        </div>
      )}
    </div>
  )
}