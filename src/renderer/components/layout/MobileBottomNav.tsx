import { useAppStore } from '../../stores/appStore'

type TabId = 'shelf' | 'workspace' | 'board' | 'more'

/**
 * 手机底栏：一屏一事。更多页承载设置/族谱/技能/热梗入口（由父级 more 页处理）。
 */
export function MobileBottomNav(props: {
  moreActive: boolean
  onMore: () => void
}) {
  const page = useAppStore((s) => s.page)
  const project = useAppStore((s) => s.project)
  const setPage = useAppStore((s) => s.setPage)
  const closeToShelf = useAppStore((s) => s.closeToShelf)

  const active: TabId = props.moreActive
    ? 'more'
    : page === 'shelf' || !project
      ? 'shelf'
      : page === 'board'
        ? 'board'
        : page === 'workspace'
          ? 'workspace'
          : 'more'

  const item = (
    id: TabId,
    label: string,
    disabled: boolean,
    onClick: () => void
  ) => (
    <button
      type="button"
      disabled={disabled}
      className={`flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors disabled:opacity-35 ${
        active === id ? 'text-accent-soft' : 'text-ink-400'
      }`}
      onClick={onClick}
    >
      <span className="font-medium">{label}</span>
    </button>
  )

  return (
    <nav
      className="flex shrink-0 border-t border-paper-line bg-paper pb-[env(safe-area-inset-bottom,0px)] md:hidden"
      aria-label="主导航"
    >
      {item('shelf', '书架', false, () => void closeToShelf())}
      {item('workspace', '工作台', !project, () => {
        if (project) setPage('workspace')
      })}
      {item('board', '状态', !project, () => {
        if (project) setPage('board')
      })}
      {item('more', '更多', false, props.onMore)}
    </nav>
  )
}