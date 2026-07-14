import { useEffect, useState, type MouseEvent } from 'react'
import type { NovelShelfItem } from '@shared/types'
import { useAppStore } from '../stores/appStore'

function formatDate(iso: string): string {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  } catch {
    return iso.slice(0, 10)
  }
}

/** 启动页：格子书架 */
export function ShelfPage() {
  const openProject = useAppStore((s) => s.openProject)
  const deleteNovel = useAppStore((s) => s.deleteNovel)
  const setPage = useAppStore((s) => s.setPage)
  const loadShelf = useAppStore((s) => s.loadShelf)
  const shelf = useAppStore((s) => s.shelf)
  const shelfLoading = useAppStore((s) => s.shelfLoading)

  const [busyCount, setBusyCount] = useState(0)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    void loadShelf()
  }, [loadShelf])

  const onOpen = async (item: NovelShelfItem) => {
    setBusyCount((c) => c + 1)
    setErr(null)
    try {
      await openProject(item.rootPath)
      setPage('workspace')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyCount((c) => Math.max(0, c - 1))
    }
  }

  const onDelete = async (item: NovelShelfItem, e: MouseEvent) => {
    e.stopPropagation()
    const ok = window.confirm(
      `确定删除《${item.name}》？\n将永久删除本地文件夹及全部对话、章节，不可恢复。\n\n${item.rootPath}`
    )
    if (!ok) return
    setBusyCount((c) => c + 1)
    setErr(null)
    try {
      await deleteNovel(item.rootPath)
    } catch (err) {
      setErr(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyCount((c) => Math.max(0, c - 1))
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ink-950">
      <div className="mx-auto w-full max-w-6xl flex-1 overflow-auto px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-wide text-ink-50">我的书架</h1>
            <p className="mt-1 text-[12px] text-ink-400">
              点进一本书再进入工作台。删除会整夹移除（含对话）。
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost text-[12px]"
            disabled={shelfLoading}
            onClick={() => void loadShelf()}
          >
            {shelfLoading ? '刷新中…' : '刷新'}
          </button>
        </div>

        {err && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-950/40 px-3 py-2 text-[12px] text-red-200">
            {err}
          </div>
        )}

        {shelfLoading && shelf.length === 0 ? (
          <div className="py-20 text-center text-[13px] text-ink-400">加载书架…</div>
        ) : shelf.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-paper-line bg-paper/40 px-6 py-16 text-center">
            <p className="text-[15px] text-ink-100">还没有书稿</p>
            <p className="mt-2 max-w-sm text-[12px] leading-relaxed text-ink-400">
              点顶栏「开书」创建；手机可用「开书 → 导入抽卡 → 选择小说文件」，或「更多 → 多选文件导入 / 上传小说」。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {shelf.map((item) => {
              const busy = busyCount > 0
              return (
                <div
                  key={item.rootPath}
                  className="group relative flex flex-col overflow-hidden rounded-xl border border-paper-line bg-paper shadow-sm transition hover:border-accent/40 hover:shadow-md"
                >
                  <button
                    type="button"
                    disabled={busy}
                    className="flex flex-1 flex-col p-3 text-left disabled:opacity-60"
                    onClick={() => void onOpen(item)}
                  >
                    {/* 封面色块 */}
                    <div className="mb-3 flex aspect-[3/4] w-full items-end rounded-lg bg-gradient-to-br from-ink-800 via-ink-900 to-ink-950 p-2.5 ring-1 ring-white/5">
                      <span className="line-clamp-3 text-[13px] font-semibold leading-snug text-ink-50">
                        {item.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <div className="truncate text-[12px] font-medium text-ink-100">{item.name}</div>
                      {item.external && (
                        <span className="shrink-0 rounded bg-amber-500/15 px-1 py-0.5 text-[9px] text-amber-100/90">
                          外部
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-ink-400" title={item.rootPath}>
                      {item.genre || '未分类'}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-ink-500">
                      <span>{item.chapterCount} 章</span>
                      <span>{item.sessionCount} 对话</span>
                      <span>{formatDate(item.updatedAt)}</span>
                    </div>
                  </button>
                  <div className="flex items-center justify-end gap-1 border-t border-paper-line px-2 py-1.5">
                    <button
                      type="button"
                      className="min-h-10 rounded-md px-3 py-2 text-[12px] text-ink-300 hover:bg-white/[0.06] hover:text-ink-100"
                      disabled={busy}
                      title={item.rootPath}
                      onClick={(e) => {
                        e.stopPropagation()
                        // 桌面：打开资源管理器；手机：导出并分享
                        void window.api.project.openInFolder(item.rootPath)
                      }}
                    >
                      导出
                    </button>
                    <button
                      type="button"
                      className="min-h-10 rounded-md px-3 py-2 text-[12px] text-red-300/80 hover:bg-red-950/50 hover:text-red-200"
                      disabled={busy}
                      onClick={(e) => void onDelete(item, e)}
                    >
                      删除
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}