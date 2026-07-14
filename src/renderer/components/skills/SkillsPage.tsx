import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  SkillCatalogEntry,
  SkillHistoryEntry,
  SkillMeta,
  SkillStatus
} from '@shared/electron-api'
import { useAppStore } from '../../stores/appStore'
import { useIsMobile } from '../../hooks/useIsMobile'

const STATUS_OPTS: Array<{ id: SkillStatus | 'all'; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '启用' },
  { id: 'draft', label: '草稿' },
  { id: 'stale', label: '落后' },
  { id: 'archived', label: '归档' }
]

const STATUS_LABEL: Record<SkillStatus, string> = {
  active: '启用',
  draft: '草稿',
  stale: '落后',
  archived: '归档'
}

const SOURCE_LABEL: Record<string, string> = {
  builtin: '内置',
  user: '自建',
  evolved: '进化'
}

const BLANK_BODY = `# 新技能

## 何时用
- 描述触发场景

## 步骤
1. 第一步（可执行）
2. 第二步
3. 第三步

## 检查
- 验收条件

## 禁忌
- 禁止事项
`

function StatusPill({ status }: { status: SkillStatus }) {
  const tone =
    status === 'active'
      ? 'bg-emerald-500/15 text-emerald-200/90'
      : status === 'stale'
        ? 'bg-amber-500/15 text-amber-100/90'
        : status === 'draft'
          ? 'bg-sky-500/15 text-sky-100/90'
          : 'bg-white/[0.06] text-ink-300'
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] ${tone}`}>{STATUS_LABEL[status]}</span>
  )
}

function SourcePill({ source }: { source?: string }) {
  const s = source ?? ''
  const tone =
    s === 'evolved'
      ? 'bg-violet-500/15 text-violet-100/90'
      : s === 'user'
        ? 'bg-white/[0.06] text-ink-200'
        : 'bg-white/[0.04] text-ink-400'
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] ${tone}`}>
      {SOURCE_LABEL[s] ?? (s || '未知')}
    </span>
  )
}

export function SkillsPage() {
  const project = useAppStore((s) => s.project)
  const isMobile = useIsMobile()
  /** 手机 master-detail：列表全屏，点进详情 */
  const [mobileShowDetail, setMobileShowDetail] = useState(false)
  const [list, setList] = useState<SkillCatalogEntry[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [meta, setMeta] = useState<SkillMeta | null>(null)
  const [body, setBody] = useState('')
  const [title, setTitle] = useState('')
  const [when, setWhen] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [statusFilter, setStatusFilter] = useState<SkillStatus | 'all'>('all')
  const [query, setQuery] = useState('')
  const [history, setHistory] = useState<SkillHistoryEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [evolveReason, setEvolveReason] = useState('')
  const [creating, setCreating] = useState(false)
  const [newId, setNewId] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importOverwrite, setImportOverwrite] = useState(false)
  const [dirty, setDirty] = useState(false)
  /** 手机详情：正文 / 智能编辑 分栏，避免一屏堆操作 */
  const [mobileDetailTab, setMobileDetailTab] = useState<'body' | 'smart'>('body')

  const loadList = useCallback(async () => {
    if (!project) {
      setList([])
      return
    }
    try {
      const rows: SkillCatalogEntry[] = await window.api.skills.list({
        status: statusFilter === 'all' ? undefined : statusFilter,
        query: query.trim() || undefined
      })
      setList(rows)
      if (selectedId && !rows.some((r: SkillCatalogEntry) => r.id === selectedId)) {
        setSelectedId(rows[0]?.id ?? null)
        if (isMobile) setMobileShowDetail(false)
      } else if (!selectedId && rows[0] && !isMobile) {
        // 桌面默认选中第一项；手机保持列表全屏
        setSelectedId(rows[0].id)
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    }
  }, [project, statusFilter, query, selectedId, isMobile])

  const loadDetail = useCallback(async (id: string) => {
    try {
      const rec = await window.api.skills.get(id)
      if (!rec) {
        setMeta(null)
        setBody('')
        return
      }
      setMeta(rec.meta)
      setBody(rec.body)
      setTitle(rec.meta.title)
      setWhen(rec.meta.when)
      setTagsText(rec.meta.tags.join(', '))
      setDirty(false)
      const hist = await window.api.skills.history(id)
      setHistory(hist)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void loadList()
  }, [loadList])

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId)
  }, [selectedId, loadDetail])

  // 手机：系统返回先退出详情
  useEffect(() => {
    if (!isMobile) return
    const onBack = (e: Event) => {
      if (mobileShowDetail || creating || importOpen) {
        e.preventDefault()
        if (importOpen) setImportOpen(false)
        else if (creating) setCreating(false)
        else setMobileShowDetail(false)
      }
    }
    window.addEventListener('xxs-android-back', onBack)
    return () => window.removeEventListener('xxs-android-back', onBack)
  }, [isMobile, mobileShowDetail, creating, importOpen])

  const stats = useMemo(() => {
    const all = list
    return {
      total: all.length,
      active: all.filter((s) => s.status === 'active').length,
      stale: all.filter((s) => s.status === 'stale').length,
      draft: all.filter((s) => s.status === 'draft').length,
      evolved: all.filter((s) => s.source === 'evolved').length
    }
  }, [list])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const onSave = () =>
    run(async () => {
      if (!selectedId) return
      const tags = tagsText
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean)
      const res = await window.api.skills.update({
        id: selectedId,
        body,
        title,
        when,
        tags,
        bumpVersion: true
      })
      setMsg(res.message)
      if (res.ok) {
        setDirty(false)
        await loadList()
        await loadDetail(selectedId)
      }
    })

  const onEvolve = () =>
    run(async () => {
      if (!selectedId) return
      const reason = evolveReason.trim() || '用户在技能页要求提升规程'
      const res = await window.api.skills.evolve({ skillId: selectedId, reason })
      setMsg(res.message)
      if (res.ok) {
        setEvolveReason('')
        await loadList()
        await loadDetail(selectedId)
      }
    })

  const onRate = (rating: 'up' | 'down') =>
    run(async () => {
      if (!selectedId) return
      const res = await window.api.skills.rate({
        skillId: selectedId,
        rating,
        comment: rating === 'down' ? evolveReason.trim() || '页面点踩' : undefined,
        autoEvolve: rating === 'down'
      })
      setMsg(res.message)
      await loadList()
      await loadDetail(selectedId)
    })

  const onRollback = (ver?: number) =>
    run(async () => {
      if (!selectedId) return
      const res = await window.api.skills.rollback(selectedId, ver)
      setMsg(res.message)
      if (res.ok) {
        await loadList()
        await loadDetail(selectedId)
      }
    })

  const onSetStatus = (status: SkillStatus) =>
    run(async () => {
      if (!selectedId) return
      const res = await window.api.skills.setStatus(selectedId, status)
      setMsg(res.message)
      await loadList()
      await loadDetail(selectedId)
    })

  const onDuplicate = () =>
    run(async () => {
      if (!selectedId) return
      const res = await window.api.skills.duplicate(selectedId)
      setMsg(res.message)
      if (res.ok && res.meta) {
        await loadList()
        setSelectedId(res.meta.id)
      }
    })

  const onCreate = () =>
    run(async () => {
      const id = newId.trim()
      if (!id) {
        setMsg('请填写技能 id')
        return
      }
      const res = await window.api.skills.create({
        id,
        title: id,
        when: '按需调用',
        tags: ['custom'],
        body: BLANK_BODY,
        status: 'draft'
      })
      setMsg(res.message)
      if (res.ok) {
        setCreating(false)
        setNewId('')
        await loadList()
        setSelectedId(res.meta?.id ?? id)
        if (isMobile) {
          setMobileShowDetail(true)
          setMobileDetailTab('body')
        }
      }
    })

  const onExport = () =>
    run(async () => {
      const res = await window.api.skills.exportPack()
      setMsg(res.message + (res.path ? `（${res.path}）` : ''))
    })

  const onImport = () =>
    run(async () => {
      const res = await window.api.skills.importPack({
        text: importText,
        overwrite: importOverwrite
      })
      setMsg(res.message)
      if (res.ok) {
        setImportOpen(false)
        setImportText('')
        await loadList()
      }
    })

  const onUpgradeStale = () =>
    run(async () => {
      const res = await window.api.skills.upgradeStale({ max: 3 })
      setMsg(res.message)
      await loadList()
      if (selectedId) await loadDetail(selectedId)
    })

  if (!project) {
    return (
      <div className="flex flex-1 items-center justify-center text-[13px] text-ink-300">
        请先打开或创建小说项目，再管理技能库。
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ink-950">
      {/* 顶栏工具 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-paper-line bg-paper px-3 py-2">
        <div className="text-[13px] font-medium text-ink-50">技能库</div>
        <span className="text-[11px] text-ink-400">
          {stats.total} 项 · 启用 {stats.active}
          {stats.stale > 0 ? ` · 落后 ${stats.stale}` : ''}
          {stats.evolved > 0 ? ` · 进化 ${stats.evolved}` : ''}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" className="btn-soft" disabled={busy} onClick={() => void loadList()}>
            刷新
          </button>
          <button
            type="button"
            className="btn-soft"
            disabled={busy}
            onClick={() => {
              setCreating(true)
              if (isMobile) setMobileShowDetail(true)
            }}
          >
            新建
          </button>
          {!isMobile && (
            <>
              <button type="button" className="btn-soft" disabled={busy} onClick={() => void onExport()}>
                导出包
              </button>
              <button
                type="button"
                className="btn-soft"
                disabled={busy}
                onClick={() => setImportOpen(true)}
              >
                导入包
              </button>
            </>
          )}
          <button
            type="button"
            className="btn-soft"
            disabled={busy || stats.stale === 0}
            title={stats.stale === 0 ? '没有落后技能' : '升级最多 3 个落后技能'}
            onClick={() => void onUpgradeStale()}
          >
            {isMobile ? `升级落后${stats.stale ? ` ${stats.stale}` : ''}` : '升级落后'}
          </button>
          {isMobile && (
            <button
              type="button"
              className="btn-ghost text-[11px]"
              disabled={busy}
              onClick={() => setImportOpen(true)}
            >
              导入
            </button>
          )}
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(240px,28%)_minmax(0,1fr)]">
        {/* 左：列表 — 手机详情打开时隐藏 */}
        <aside
          className={`flex min-h-0 flex-col border-r border-paper-line bg-paper ${
            isMobile && mobileShowDetail ? 'hidden' : ''
          }`}
        >
          <div className="space-y-2 border-b border-paper-line p-2">
            <input
              className="field py-1.5 text-[12px]"
              placeholder="搜索 id / 标题 / 标签…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="flex flex-wrap gap-1">
              {STATUS_OPTS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className={
                    statusFilter === o.id
                      ? 'rounded bg-white/[0.08] px-2 py-1 text-[11px] text-ink-50'
                      : 'rounded px-2 py-1 text-[11px] text-ink-300 hover:bg-white/[0.04]'
                  }
                  onClick={() => setStatusFilter(o.id)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.length === 0 && (
              <div className="p-4 text-[12px] text-ink-400">暂无技能，可新建或等项目初始化内置包。</div>
            )}
            {list.map((s) => (
              <button
                key={s.id}
                type="button"
                className={
                  selectedId === s.id
                    ? 'flex w-full flex-col gap-1 border-b border-paper-line bg-white/[0.05] px-3 py-3 text-left active:bg-white/[0.08]'
                    : 'flex w-full flex-col gap-1 border-b border-paper-line px-3 py-3 text-left hover:bg-white/[0.03] active:bg-white/[0.06]'
                }
                onClick={() => {
                  if (dirty && !confirm('有未保存修改，切换将丢失，继续？')) return
                  setSelectedId(s.id)
                  setMobileDetailTab('body')
                  if (isMobile) setMobileShowDetail(true)
                }}
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-50">
                    {s.title || s.id}
                  </span>
                  <StatusPill status={s.status} />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-ink-400">
                  <span className="font-mono">{s.id}</span>
                  <span>v{s.version}</span>
                  <SourcePill source={s.source} />
                  {(s.metrics?.invokeCount ?? 0) > 0 && (
                    <span>调用 {s.metrics?.invokeCount}</span>
                  )}
                </div>
                {s.when && (
                  <div className="line-clamp-2 text-[11px] leading-snug text-ink-300">{s.when}</div>
                )}
              </button>
            ))}
          </div>
        </aside>

        {/* 右：详情 — 手机列表态隐藏 */}
        <main
          className={`flex min-h-0 flex-col ${
            isMobile && !mobileShowDetail && !creating ? 'hidden md:flex' : ''
          }`}
        >
          {isMobile && (mobileShowDetail || creating) && (
            <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-paper-line bg-paper px-2">
              <button
                type="button"
                className="btn-ghost min-h-10 px-3"
                onClick={() => {
                  if (creating) setCreating(false)
                  else setMobileShowDetail(false)
                }}
              >
                ← 返回列表
              </button>
            </div>
          )}
          {!selectedId || !meta ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-ink-400">
              {isMobile ? '点选技能进入详情' : '选择左侧技能查看与编辑'}
            </div>
          ) : (
            <>
              <div className="border-b border-paper-line bg-paper px-4 py-3">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <input
                      className="field border-transparent bg-transparent px-0 text-[16px] font-semibold"
                      value={title}
                      onChange={(e) => {
                        setTitle(e.target.value)
                        setDirty(true)
                      }}
                    />
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-400">
                      <span className="font-mono text-ink-200">{meta.id}</span>
                      <span>v{meta.version}</span>
                      <StatusPill status={meta.status} />
                      <SourcePill source={meta.source} />
                      <span>
                        ↑{meta.metrics.userThumbsUp} ↓{meta.metrics.userThumbsDown} · 调用{' '}
                        {meta.metrics.invokeCount}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy || !dirty}
                      onClick={() => void onSave()}
                    >
                      保存升版
                    </button>
                    {!isMobile && (
                      <>
                        <button
                          type="button"
                          className="btn-soft"
                          disabled={busy}
                          onClick={() => void onRate('up')}
                        >
                          好用
                        </button>
                        <button
                          type="button"
                          className="btn-soft"
                          disabled={busy}
                          onClick={() => void onRate('down')}
                        >
                          点踩进化
                        </button>
                        <button
                          type="button"
                          className="btn-soft"
                          disabled={busy}
                          onClick={() => void onDuplicate()}
                        >
                          复制
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <label className="block text-[11px] text-ink-400">
                    何时用
                    <input
                      className="field mt-1 py-1.5 text-[12px]"
                      value={when}
                      onChange={(e) => {
                        setWhen(e.target.value)
                        setDirty(true)
                      }}
                    />
                  </label>
                  <label className="block text-[11px] text-ink-400">
                    标签（逗号分隔）
                    <input
                      className="field mt-1 py-1.5 text-[12px]"
                      value={tagsText}
                      onChange={(e) => {
                        setTagsText(e.target.value)
                        setDirty(true)
                      }}
                    />
                  </label>
                </div>

                <div className="mt-2 flex flex-wrap gap-1">
                  {(['active', 'draft', 'stale', 'archived'] as SkillStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={
                        meta.status === st
                          ? 'rounded bg-accent/20 px-2 py-1 text-[11px] text-accent-soft'
                          : 'rounded px-2 py-1 text-[11px] text-ink-300 hover:bg-white/[0.04]'
                      }
                      disabled={busy}
                      onClick={() => void onSetStatus(st)}
                    >
                      {STATUS_LABEL[st]}
                    </button>
                  ))}
                </div>

                {/* 手机：正文 / 智能编辑 切换 */}
                {isMobile && (
                  <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-ink-950/50 p-1">
                    <button
                      type="button"
                      className={
                        mobileDetailTab === 'body'
                          ? 'rounded-md bg-white/[0.08] py-2 text-[12px] text-ink-50'
                          : 'rounded-md py-2 text-[12px] text-ink-400'
                      }
                      onClick={() => setMobileDetailTab('body')}
                    >
                      规程正文
                    </button>
                    <button
                      type="button"
                      className={
                        mobileDetailTab === 'smart'
                          ? 'rounded-md bg-white/[0.08] py-2 text-[12px] text-ink-50'
                          : 'rounded-md py-2 text-[12px] text-ink-400'
                      }
                      onClick={() => setMobileDetailTab('smart')}
                    >
                      智能编辑
                    </button>
                  </div>
                )}
              </div>

              <div
                className={`grid min-h-0 flex-1 ${
                  isMobile ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-[minmax(0,1fr)_220px]'
                }`}
              >
                {/* 正文：桌面常显；手机在 body 页 */}
                {(!isMobile || mobileDetailTab === 'body') && (
                  <div className="flex min-h-0 flex-col border-r border-paper-line">
                    <div className="panel-title flex items-center justify-between">
                      <span>SKILL.md 规程</span>
                      {dirty && <span className="text-amber-200/80">未保存</span>}
                    </div>
                    <textarea
                      className="field min-h-0 flex-1 resize-none rounded-none border-0 bg-ink-950/40 font-mono text-[12.5px] leading-relaxed"
                      value={body}
                      onChange={(e) => {
                        setBody(e.target.value)
                        setDirty(true)
                      }}
                      spellCheck={false}
                    />
                    {!isMobile && (
                      <div className="space-y-2 border-t border-paper-line bg-paper p-3">
                        <div className="text-[11px] text-ink-400">
                          AI 进化原因（点踩或手动进化时使用）
                        </div>
                        <textarea
                          className="field min-h-[64px] resize-none text-[12px]"
                          placeholder="例：连写时章末钩子重复、对白串味、时间线跳跃不标注…"
                          value={evolveReason}
                          onChange={(e) => setEvolveReason(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={busy}
                          onClick={() => void onEvolve()}
                        >
                          {busy ? '处理中…' : 'AI 进化此技能'}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* 智能编辑：桌面右侧历史；手机独立页 */}
                {(!isMobile || mobileDetailTab === 'smart') && (
                  <aside className="flex min-h-0 flex-col overflow-y-auto bg-paper">
                    {isMobile && (
                      <div className="space-y-3 border-b border-paper-line p-3">
                        <div>
                          <div className="text-[12px] font-medium text-ink-100">智能编辑</div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-400">
                            写明问题 → AI 改规程；点踩会带原因自动进化。来源「进化」表示已 AI 改过。
                          </p>
                        </div>
                        <textarea
                          className="field min-h-[88px] resize-none text-[12px]"
                          placeholder="例：连写时章末钩子重复、对白串味、时间线跳跃不标注…"
                          value={evolveReason}
                          onChange={(e) => setEvolveReason(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn-primary w-full"
                          disabled={busy}
                          onClick={() => void onEvolve()}
                        >
                          {busy ? '处理中…' : 'AI 进化此技能'}
                        </button>
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            className="btn-soft"
                            disabled={busy}
                            onClick={() => void onRate('up')}
                          >
                            好用
                          </button>
                          <button
                            type="button"
                            className="btn-soft"
                            disabled={busy}
                            onClick={() => void onRate('down')}
                          >
                            点踩进化
                          </button>
                          <button
                            type="button"
                            className="btn-soft"
                            disabled={busy}
                            onClick={() => void onDuplicate()}
                          >
                            复制
                          </button>
                        </div>
                        {meta.status === 'stale' && (
                          <button
                            type="button"
                            className="btn-soft w-full border-amber-500/30 text-amber-100/90"
                            disabled={busy}
                            onClick={() => void onUpgradeStale()}
                          >
                            升级落后技能（批量）
                          </button>
                        )}
                      </div>
                    )}
                    <div className="panel-title">版本历史</div>
                    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                      <div className="mb-2 rounded border border-paper-line bg-ink-950/40 px-2 py-1.5 text-[11px] text-ink-300">
                        当前生效 v{meta.version}
                        {meta.parentVersion != null && (
                          <span className="text-ink-400"> · 源自 v{meta.parentVersion}</span>
                        )}
                        {meta.source === 'evolved' && (
                          <span className="ml-1 text-violet-200/80">· 进化产物</span>
                        )}
                      </div>
                      {history.length === 0 && (
                        <div className="px-1 text-[11px] text-ink-400">尚无历史快照</div>
                      )}
                      {history.map((h) => (
                        <div
                          key={h.path}
                          className="mb-1 flex items-center gap-1 rounded px-1.5 py-1.5 hover:bg-white/[0.03]"
                        >
                          <span className="min-w-0 flex-1 truncate text-[11px] text-ink-200">
                            {h.label}
                          </span>
                          <button
                            type="button"
                            className="shrink-0 text-[10px] text-accent-soft hover:underline"
                            disabled={busy || h.version >= meta.version}
                            onClick={() => void onRollback(h.version)}
                          >
                            回滚
                          </button>
                        </div>
                      ))}
                      {meta.version > 1 && (
                        <button
                          type="button"
                          className="btn-ghost mt-2 w-full text-[11px]"
                          disabled={busy}
                          onClick={() => void onRollback()}
                        >
                          回滚到上一版
                        </button>
                      )}
                    </div>
                    <div className="border-t border-paper-line p-2 text-[10px] leading-relaxed text-ink-400">
                      磁盘：agent/skills/library/{meta.id}/
                      <br />
                      评价与进化写入 feedback/；导出包在 exports/
                    </div>
                  </aside>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {msg && (
        <div className="border-t border-paper-line bg-paper px-3 py-2 text-[12px] text-ink-200">
          <div className="flex items-start gap-2">
            <span className="flex-1 whitespace-pre-wrap">{msg}</span>
            <button type="button" className="text-ink-400 hover:text-ink-100" onClick={() => setMsg(null)}>
              ✕
            </button>
          </div>
        </div>
      )}

      {/* 新建 */}
      {creating && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setCreating(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-paper-line bg-paper-raised p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold text-ink-50">新建技能</h3>
            <p className="mt-1 text-[12px] text-ink-300">id 用英文/中文短横线，创建为草稿后可编辑正文。</p>
            <input
              className="field mt-3"
              placeholder="例：my-fight-scene"
              value={newId}
              onChange={(e) => setNewId(e.target.value)}
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setCreating(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={busy || !newId.trim()}
                onClick={() => void onCreate()}
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 导入 */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setImportOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-paper-line bg-paper-raised p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold text-ink-50">导入技能包</h3>
            <p className="mt-1 text-[12px] text-ink-300">
              粘贴 exportPack 导出的 JSON（含 skills[]）。可与其它项目/社区包互换。
            </p>
            <textarea
              className="field mt-3 min-h-[180px] resize-none font-mono text-[11px]"
              placeholder='{"version":1,"skills":[...]}'
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <label className="mt-2 flex items-center gap-2 text-[12px] text-ink-300">
              <input
                type="checkbox"
                checked={importOverwrite}
                onChange={(e) => setImportOverwrite(e.target.checked)}
              />
              覆盖已存在的同 id 技能（升版）
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setImportOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={busy || !importText.trim()}
                onClick={() => void onImport()}
              >
                导入
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}