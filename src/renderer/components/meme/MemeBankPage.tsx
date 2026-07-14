import { useCallback, useEffect, useState } from 'react'
import type { MemeEntry, MemeStatus } from '@shared/electron-api'
import { useAppStore } from '../../stores/appStore'
import { useIsMobile } from '../../hooks/useIsMobile'

const STATUS_OPTS: Array<{ id: MemeStatus | 'all'; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'candidate', label: '候选' },
  { id: 'approved', label: '可用' },
  { id: 'used', label: '已用' },
  { id: 'rejected', label: '拒绝' },
  { id: 'stale', label: '过期' }
]

const STATUS_LABEL: Record<MemeStatus, string> = {
  candidate: '候选',
  approved: '可用',
  used: '已用',
  rejected: '拒绝',
  stale: '过期'
}

function StatusPill({ status }: { status: MemeStatus }) {
  const tone =
    status === 'approved'
      ? 'bg-emerald-500/15 text-emerald-200/90'
      : status === 'candidate'
        ? 'bg-sky-500/15 text-sky-100/90'
        : status === 'used'
          ? 'bg-violet-500/15 text-violet-100/90'
          : status === 'rejected'
            ? 'bg-rose-500/15 text-rose-100/90'
            : 'bg-amber-500/15 text-amber-100/90'
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] ${tone}`}>{STATUS_LABEL[status]}</span>
  )
}

export function MemeBankPage() {
  const project = useAppStore((s) => s.project)
  const isMobile = useIsMobile()
  const [mobileShowDetail, setMobileShowDetail] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [memes, setMemes] = useState<MemeEntry[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<MemeStatus | 'all'>('all')
  const [query, setQuery] = useState('')
  const [fetchQuery, setFetchQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [meta, setMeta] = useState<{
    updatedAt?: string
    lastFetchAt?: string
    lastFetchQuery?: string
    lastError?: string
  }>({})

  // 编辑 / 新建
  const [editTag, setEditTag] = useState('')
  const [editSummary, setEditSummary] = useState('')
  const [editFuse, setEditFuse] = useState('')
  const [editScore, setEditScore] = useState(70)
  const [editStatus, setEditStatus] = useState<MemeStatus>('approved')
  const [editNotes, setEditNotes] = useState('')
  const [creating, setCreating] = useState(false)
  const [pickN, setPickN] = useState(2)
  const [pickHints, setPickHints] = useState('')

  const selected = memes.find((m) => m.id === selectedId) ?? null

  const loadList = useCallback(async () => {
    if (!project) {
      setMemes([])
      setCounts({})
      return
    }
    try {
      const view = await window.api.meme.list({
        status: statusFilter,
        query: query.trim() || undefined
      })
      setMemes(view.memes)
      setCounts(view.counts ?? {})
      setMeta({
        updatedAt: view.bank.updatedAt,
        lastFetchAt: view.bank.lastFetchAt,
        lastFetchQuery: view.bank.lastFetchQuery,
        lastError: view.bank.lastError
      })
      if (selectedId && !view.memes.some((m: MemeEntry) => m.id === selectedId)) {
        setSelectedId(view.memes[0]?.id ?? null)
        if (isMobile) setMobileShowDetail(false)
      } else if (!selectedId && view.memes[0] && !isMobile) {
        setSelectedId(view.memes[0].id)
      }
      setChecked((prev) => {
        const next = new Set<string>()
        for (const id of prev) {
          if (view.memes.some((m: MemeEntry) => m.id === id)) next.add(id)
        }
        return next
      })
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    }
  }, [project, statusFilter, query, selectedId, isMobile])

  useEffect(() => {
    void loadList()
  }, [loadList])

  useEffect(() => {
    if (!selected || creating) return
    setEditTag(selected.tag)
    setEditSummary(selected.summary)
    setEditFuse(selected.fuseHint ?? '')
    setEditScore(selected.score)
    setEditStatus(selected.status)
    setEditNotes(selected.notes ?? '')
  }, [selected, creating])

  // 手机：返回先关详情
  useEffect(() => {
    if (!isMobile) return
    const onBack = (e: Event) => {
      if (mobileShowDetail || creating) {
        e.preventDefault()
        if (creating) setCreating(false)
        else setMobileShowDetail(false)
      }
    }
    window.addEventListener('xxs-android-back', onBack)
    return () => window.removeEventListener('xxs-android-back', onBack)
  }, [isMobile, mobileShowDetail, creating])

  const withBusy = async (fn: () => Promise<void>) => {
    if (busy) return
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

  const onFetch = () =>
    void withBusy(async () => {
      const res = await window.api.meme.fetch({
        query: fetchQuery.trim() || undefined,
        maxResults: 8
      })
      setMsg(res.message)
      await loadList()
    })

  const onSaveEdit = () =>
    void withBusy(async () => {
      if (!selected) return
      const res = await window.api.meme.update({
        id: selected.id,
        status: editStatus,
        tag: editTag.trim(),
        summary: editSummary.trim(),
        fuseHint: editFuse.trim() || undefined,
        score: editScore,
        notes: editNotes.trim() || undefined
      })
      setMsg(res.message)
      if (res.ok) await loadList()
    })

  const onSetStatus = (status: MemeStatus) =>
    void withBusy(async () => {
      if (!selected) return
      const res = await window.api.meme.update({ id: selected.id, status })
      setMsg(res.message)
      if (res.ok) {
        setEditStatus(status)
        await loadList()
      }
    })

  const onRemove = () =>
    void withBusy(async () => {
      if (!selected) return
      if (!confirm(`删除热梗「${selected.tag}」？`)) return
      const res = await window.api.meme.remove(selected.id)
      setMsg(res.message)
      if (res.ok) {
        setSelectedId(null)
        setMobileShowDetail(false)
        await loadList()
      }
    })

  const onBatchRemove = () =>
    void withBusy(async () => {
      const ids = [...checked]
      if (!ids.length) {
        setMsg('请先勾选要删除的梗')
        return
      }
      if (!confirm(`批量删除 ${ids.length} 条热梗？`)) return
      const res = await window.api.meme.removeMany(ids)
      setMsg(res.message)
      if (res.ok) {
        setChecked(new Set())
        if (selectedId && ids.includes(selectedId)) {
          setSelectedId(null)
          setMobileShowDetail(false)
        }
        await loadList()
      }
    })

  const toggleCheck = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const onCreate = () =>
    void withBusy(async () => {
      const tag = editTag.trim()
      const summary = editSummary.trim()
      if (!tag || !summary) {
        setMsg('标签与摘要必填')
        return
      }
      const res = await window.api.meme.add({
        tag,
        summary,
        fuseHint: editFuse.trim() || undefined,
        score: editScore,
        status: editStatus
      })
      setMsg(`已添加 ${res.entry.tag}`)
      setCreating(false)
      setSelectedId(res.entry.id)
      await loadList()
    })

  const onPick = () =>
    void withBusy(async () => {
      const res = await window.api.meme.pick({
        n: pickN,
        queryHints: pickHints.trim() || undefined
      })
      setMsg(
        res.picked.length
          ? `已挑选 ${res.picked.length} 条 → state/meme_pick_current.md\n${res.picked.map((m: MemeEntry) => m.tag).join('、')}`
          : '无可选梗（请先联网采集或手工添加，并标记为候选/可用）'
      )
    })

  const startCreate = () => {
    setCreating(true)
    setSelectedId(null)
    setMobileShowDetail(true)
    setEditTag('')
    setEditSummary('')
    setEditFuse('故事内改写：抽情绪/结构/冲突核，禁止照搬热搜原文')
    setEditScore(70)
    setEditStatus('approved')
    setEditNotes('')
  }

  if (!project) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-ink-400">
        请先打开一本书
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ink-950">
      {/* 顶栏：联网搜索 + 规则提示 */}
      <div className="shrink-0 border-b border-paper-line bg-paper px-4 py-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h1 className="text-sm font-medium text-ink-50">热梗库</h1>
          <span className="text-[11px] text-ink-400">
            磁盘 · state/meme_bank.yaml · 写章时改写融入，不进 CHANGES
          </span>
          {counts.all != null && (
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-ink-300">
              共 {counts.all} 条
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="field min-w-[200px] flex-1 text-sm"
            placeholder="空=搜口语热梗（666/绝了/流行语）；勿填「新书盘点」"
            value={fetchQuery}
            onChange={(e) => setFetchQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onFetch()}
          />
          <button type="button" className="btn-primary text-xs" disabled={busy} onClick={onFetch}>
            {busy ? '…' : '联网搜梗'}
          </button>
          <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={startCreate}>
            手工添加
          </button>
          <button
            type="button"
            className="btn-ghost text-xs"
            disabled={busy}
            onClick={() => void loadList()}
          >
            刷新
          </button>
        </div>
        {(meta.lastFetchQuery || meta.lastError) && (
          <p className="mt-1.5 text-[11px] text-ink-400">
            {meta.lastFetchAt && <span>上次 {meta.lastFetchAt.slice(0, 19)} · </span>}
            {meta.lastFetchQuery && <span>q={meta.lastFetchQuery}</span>}
            {meta.lastError && (
              <span className="ml-2 text-amber-200/80">警告: {meta.lastError}</span>
            )}
          </p>
        )}
        {msg && (
          <pre className="mt-2 max-h-20 overflow-auto whitespace-pre-wrap rounded bg-ink-950/60 px-2 py-1.5 text-[11px] text-ink-200">
            {msg}
          </pre>
        )}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(260px,34%)_minmax(0,1fr)]">
        {/* 列表 */}
        <aside
          className={`flex min-h-0 flex-col border-r border-paper-line bg-paper ${
            isMobile && (mobileShowDetail || creating) ? 'hidden' : ''
          }`}
        >
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-paper-line p-2">
            {STATUS_OPTS.map((o) => (
              <button
                key={o.id}
                type="button"
                className={
                  statusFilter === o.id
                    ? 'min-h-9 rounded bg-white/[0.08] px-2 py-1 text-[11px] text-ink-50'
                    : 'min-h-9 rounded px-2 py-1 text-[11px] text-ink-400 hover:bg-white/[0.04]'
                }
                onClick={() => setStatusFilter(o.id)}
              >
                {o.label}
                {o.id !== 'all' && counts[o.id] != null ? ` ${counts[o.id]}` : ''}
              </button>
            ))}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-paper-line p-2">
            <input
              className="field min-w-0 flex-1 text-xs"
              placeholder="筛选标签/摘要…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {checked.size > 0 && (
              <button
                type="button"
                className="btn-danger min-h-10 shrink-0 text-xs"
                disabled={busy}
                onClick={() => void onBatchRemove()}
              >
                删 {checked.size}
              </button>
            )}
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {memes.length === 0 && (
              <li className="px-3 py-8 text-center text-xs text-ink-400">
                库空。点「联网搜梗」或「手工添加」。
              </li>
            )}
            {memes.map((m) => (
              <li key={m.id} className="flex items-stretch border-b border-paper-line/60">
                <button
                  type="button"
                  className="flex min-h-11 w-10 shrink-0 items-center justify-center text-ink-400"
                  aria-label="勾选"
                  onClick={(e) => toggleCheck(m.id, e)}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded border ${
                      checked.has(m.id)
                        ? 'border-accent bg-accent/80'
                        : 'border-paper-line bg-transparent'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  className={`flex min-h-11 min-w-0 flex-1 flex-col gap-0.5 px-2 py-2 text-left transition ${
                    selectedId === m.id && !creating
                      ? 'bg-accent/10'
                      : 'hover:bg-white/[0.03]'
                  }`}
                  onClick={() => {
                    setCreating(false)
                    setSelectedId(m.id)
                    if (isMobile) setMobileShowDetail(true)
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <StatusPill status={m.status} />
                    <span className="truncate text-xs font-medium text-ink-100">{m.tag}</span>
                    <span className="ml-auto shrink-0 text-[10px] text-ink-500">{m.score}</span>
                  </div>
                  <p className="line-clamp-2 text-[11px] text-ink-400">{m.summary}</p>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        {/* 详情 / 编辑 */}
        <main
          className={`flex min-h-0 flex-col overflow-y-auto bg-ink-950 p-4 ${
            isMobile && !mobileShowDetail && !creating ? 'hidden md:flex' : ''
          }`}
        >
          {isMobile && (mobileShowDetail || creating) && (
            <div className="mb-3 flex min-h-11 shrink-0 items-center gap-2">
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
          {!selected && !creating ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-ink-400">
              <p>{isMobile ? '点选梗进入详情' : '选左侧条目，或联网搜梗 / 手工添加'}</p>
              <div className="max-w-md rounded-lg border border-paper-line bg-paper/40 p-3 text-[11px] leading-relaxed text-ink-300">
                <p className="mb-1 font-medium text-ink-200">使用约定</p>
                <ul className="list-inside list-disc space-y-0.5">
                  <li>联网入库为「候选」；点「可用」后优先被 pick / pack 注入</li>
                  <li>写章只抽冲突核/情绪核做故事内改写，禁止硬贴热搜原文</li>
                  <li>梗不进 CHANGES；OOC/实体门禁仍由现有 gate 负责</li>
                </ul>
              </div>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-2xl space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-medium text-ink-50">
                  {creating ? '手工添加热梗' : '编辑热梗'}
                </h2>
                {!creating && selected && (
                  <span className="text-[10px] text-ink-500">{selected.id}</span>
                )}
              </div>

              <label className="block text-[11px] text-ink-400">
                标签 / 标题
                <input
                  className="field mt-0.5 w-full text-sm"
                  value={editTag}
                  onChange={(e) => setEditTag(e.target.value)}
                  maxLength={80}
                />
              </label>
              <label className="block text-[11px] text-ink-400">
                摘要
                <textarea
                  className="field mt-0.5 min-h-[80px] w-full resize-y text-sm"
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  maxLength={400}
                />
              </label>
              <label className="block text-[11px] text-ink-400">
                融合提示（故事内怎么改写）
                <textarea
                  className="field mt-0.5 min-h-[56px] w-full resize-y text-sm"
                  value={editFuse}
                  onChange={(e) => setEditFuse(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-3">
                <label className="text-[11px] text-ink-400">
                  状态
                  <select
                    className="field ml-1 text-xs"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as MemeStatus)}
                  >
                    {(Object.keys(STATUS_LABEL) as MemeStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[11px] text-ink-400">
                  分数
                  <input
                    type="number"
                    className="field ml-1 w-16 text-xs"
                    min={0}
                    max={100}
                    value={editScore}
                    onChange={(e) => setEditScore(Number(e.target.value) || 0)}
                  />
                </label>
              </div>
              <label className="block text-[11px] text-ink-400">
                备注
                <input
                  className="field mt-0.5 w-full text-sm"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                />
              </label>

              {!creating && selected?.url && (
                <p className="break-all text-[11px] text-ink-500">
                  源：
                  <a
                    className="text-accent-soft underline"
                    href={selected.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {selected.url}
                  </a>
                </p>
              )}
              {!creating && selected && (
                <p className="text-[11px] text-ink-500">
                  入库 {selected.fetchedAt?.slice(0, 19)}
                  {selected.source ? ` · ${selected.source}` : ''}
                  {selected.usedAtChapter ? ` · 用于 ${selected.usedAtChapter}` : ''}
                </p>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {creating ? (
                  <>
                    <button
                      type="button"
                      className="btn-primary text-xs"
                      disabled={busy}
                      onClick={onCreate}
                    >
                      保存到库
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-xs"
                      onClick={() => setCreating(false)}
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-primary text-xs"
                      disabled={busy}
                      onClick={onSaveEdit}
                    >
                      保存修改
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-xs"
                      disabled={busy}
                      onClick={() => onSetStatus('approved')}
                    >
                      标为可用
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-xs"
                      disabled={busy}
                      onClick={() => onSetStatus('rejected')}
                    >
                      拒绝
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-xs"
                      disabled={busy}
                      onClick={() => onSetStatus('stale')}
                    >
                      过期
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-xs text-rose-200/80"
                      disabled={busy}
                      onClick={onRemove}
                    >
                      删除
                    </button>
                  </>
                )}
              </div>

              {/* 本期挑选 */}
              {!creating && (
                <div className="mt-4 rounded-lg border border-paper-line bg-paper/50 p-3">
                  <p className="mb-2 text-xs font-medium text-ink-100">本期可用梗</p>
                  <p className="mb-2 text-[11px] text-ink-400">
                    从候选/可用中挑高分条目，写入 state/meme_pick_current.md，pack
                    写章时会注入。
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-[11px] text-ink-400">
                      条数
                      <input
                        type="number"
                        className="field ml-1 w-12 text-xs"
                        min={1}
                        max={5}
                        value={pickN}
                        onChange={(e) => setPickN(Math.min(5, Math.max(1, Number(e.target.value) || 2)))}
                      />
                    </label>
                    <input
                      className="field min-w-[140px] flex-1 text-xs"
                      placeholder="关键词提示（可选）"
                      value={pickHints}
                      onChange={(e) => setPickHints(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-primary text-xs"
                      disabled={busy}
                      onClick={onPick}
                    >
                      挑选写入
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  )
}