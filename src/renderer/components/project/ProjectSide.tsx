import { useEffect, useState, type MouseEvent } from 'react'
import type { AgentEvent, FileTreeNode } from '@shared/types'
import { useAppStore } from '../../stores/appStore'

function TreeNode({ node, depth }: { node: FileTreeNode; depth: number }) {
  const openFile = useAppStore((s) => s.openFile)
  const previewPath = useAppStore((s) => s.previewPath)
  const [open, setOpen] = useState(depth < 1)
  const isActive = previewPath === node.path

  if (node.type === 'dir') {
    return (
      <div>
        <button
          type="button"
          className="flex w-full items-center gap-1 rounded-md px-2 py-1 text-left text-[12.5px] text-ink-300 hover:bg-white/[0.04] hover:text-ink-100"
          style={{ paddingLeft: 8 + depth * 10 }}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="w-3 shrink-0 text-[10px] text-ink-500">{open ? '▾' : '▸'}</span>
          <span className="truncate">{node.name}</span>
        </button>
        {open &&
          node.children?.map((c) => <TreeNode key={c.path} node={c} depth={depth + 1} />)}
      </div>
    )
  }

  return (
    <button
      type="button"
      className={`flex w-full truncate rounded-md px-2 py-1 text-left text-[12.5px] hover:bg-white/[0.04] ${
        isActive ? 'bg-accent/12 text-accent-soft' : 'text-ink-100'
      }`}
      style={{ paddingLeft: 8 + depth * 10 + 12 }}
      onClick={() => void openFile(node.path)}
    >
      {node.name}
    </button>
  )
}

export function ProjectTree() {
  const tree = useAppStore((s) => s.tree)
  const project = useAppStore((s) => s.project)

  if (!project) {
    return <div className="p-3 text-[12px] text-ink-400">尚未打开书稿</div>
  }

  return (
    <div className="flex h-full flex-col">
      <div className="panel-title border-b border-paper-line">书稿文件</div>
      <div className="flex-1 overflow-auto py-1">
        {tree.map((n) => (
          <TreeNode key={n.path} node={n} depth={0} />
        ))}
      </div>
    </div>
  )
}

export function SessionList() {
  const sessions = useAppStore((s) => s.sessions)
  const session = useAppStore((s) => s.session)
  const selectSession = useAppStore((s) => s.selectSession)
  const newSession = useAppStore((s) => s.newSession)
  const deleteSession = useAppStore((s) => s.deleteSession)
  const running = useAppStore((s) => s.running)

  const onDelete = (id: string, title: string, e: MouseEvent) => {
    e.stopPropagation()
    if (!window.confirm(`删除对话「${title}」？消息不可恢复。`)) return
    void deleteSession(id)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-paper-line px-3 py-2">
        <span className="text-[11px] font-medium tracking-wide text-ink-300">对话</span>
        <button
          type="button"
          className="rounded px-1.5 py-0.5 text-[11px] text-ink-300 hover:bg-white/[0.06] hover:text-ink-50 disabled:opacity-40"
          disabled={running}
          onClick={() => void newSession()}
        >
          + 新建
        </button>
      </div>
      <div className="flex-1 overflow-auto py-1">
        {sessions.length === 0 && (
          <div className="px-3 py-2 text-[12px] text-ink-500">暂无会话</div>
        )}
        {sessions.map((s) => (
          <div
            key={s.id}
            className={`group flex items-center gap-0.5 px-1 ${
              session?.id === s.id ? 'bg-white/[0.06]' : ''
            }`}
          >
            <button
              type="button"
              className={`min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-white/[0.04] ${
                session?.id === s.id ? 'text-ink-50' : 'text-ink-200'
              }`}
              onClick={() => void selectSession(s.id)}
            >
              {s.title}
            </button>
            <button
              type="button"
              className="shrink-0 rounded px-1.5 py-1 text-[11px] text-ink-500 opacity-0 hover:bg-red-950/40 hover:text-red-300 group-hover:opacity-100"
              title="删除对话"
              disabled={running}
              onClick={(e) => onDelete(s.id, s.title, e)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

export function FilePreview() {
  const path = useAppStore((s) => s.previewPath)
  const content = useAppStore((s) => s.previewContent)
  const dirty = useAppStore((s) => s.previewDirty)
  const pendingDisk = useAppStore((s) => s.pendingDiskContent)
  const setPreviewDraft = useAppStore((s) => s.setPreviewDraft)
  const savePreview = useAppStore((s) => s.savePreview)
  const reloadDiskPreview = useAppStore((s) => s.reloadDiskPreview)

  if (!path) {
    return (
      <div className="flex h-full flex-col">
        <div className="panel-title border-b border-paper-line">预览</div>
        <div className="flex flex-1 items-center justify-center px-6 text-center text-[12.5px] leading-relaxed text-ink-400">
          左侧点开章节或设定文件
          <br />
          正文会出现在这里
        </div>
      </div>
    )
  }

  const name = path.split('/').pop() ?? path

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 items-center justify-between gap-2 border-b border-paper-line px-3">
        <div className="min-w-0">
          <div className="truncate text-[12.5px] text-ink-100">
            {name}
            {dirty ? <span className="ml-1.5 text-accent-soft">· 未保存</span> : null}
          </div>
          <div className="truncate font-mono text-[10px] text-ink-500">{path}</div>
        </div>
        <button
          type="button"
          disabled={!dirty}
          className="btn-primary shrink-0"
          onClick={() => void savePreview(content)}
        >
          保存
        </button>
      </div>
      {pendingDisk != null && dirty && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/[0.08] px-3 py-2 text-[11px] text-amber-100/95">
          <span>磁盘已更新，你有未保存草稿</span>
          <div className="flex gap-1">
            <button
              type="button"
              className="rounded border border-white/15 px-2 py-0.5 hover:bg-white/10"
              onClick={() => void reloadDiskPreview()}
            >
              用磁盘版
            </button>
            <button
              type="button"
              className="rounded border border-white/15 px-2 py-0.5 hover:bg-white/10"
              onClick={() => useAppStore.setState({ pendingDiskContent: null })}
            >
              保留草稿
            </button>
          </div>
        </div>
      )}
      <textarea
        className="prose-preview flex-1 resize-none bg-transparent px-4 py-3 outline-none"
        value={content}
        onChange={(e) => setPreviewDraft(e.target.value)}
        spellCheck={false}
      />
    </div>
  )
}

export function StateBoard() {
  const project = useAppStore((s) => s.project)
  const page = useAppStore((s) => s.page)
  const [fact, setFact] = useState('')
  const [chars, setChars] = useState('')
  const [threads, setThreads] = useState('')
  const [cont, setCont] = useState('')
  const [scores, setScores] = useState('')
  const [style, setStyle] = useState('')
  const [bible, setBible] = useState('')
  const [globalSum, setGlobalSum] = useState('')
  const [bookRun, setBookRun] = useState('')
  const [rewriteQ, setRewriteQ] = useState('')
  const [usage, setUsage] = useState('')
  const [lastGate, setLastGate] = useState('')
  const [lastScore, setLastScore] = useState('')
  const [openThreads, setOpenThreads] = useState('')
  const [summary, setSummary] = useState<BoardSummary>(emptySummary)
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  /** 三组默认：运行展开，故事/设定收起，避免一屏堆满 */
  const [openGroups, setOpenGroups] = useState<Record<BoardGroupId, boolean>>({
    run: true,
    story: false,
    lore: false
  })
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({})

  const safeRead = async (path: string, empty: string): Promise<string> => {
    try {
      return await window.api.project.readFile(path)
    } catch {
      return empty
    }
  }

  /** 从 jsonl 尾部粗聚合（只读，不依赖主进程） */
  const summarizeUsageFile = (
    raw: string
  ): { text: string; dayCalls: number; dayUsd: number } => {
    const lines = raw.split(/\r?\n/).filter(Boolean).slice(-3000)
    let calls = 0
    let tokens = 0
    let usd = 0
    let dayCalls = 0
    let dayUsd = 0
    const dayCut = Date.now() - 24 * 3600 * 1000
    for (const line of lines) {
      try {
        const j = JSON.parse(line) as {
          ts?: string
          totalTokens?: number
          promptTokens?: number
          completionTokens?: number
          estUsd?: number
        }
        calls++
        const tok = j.totalTokens ?? (j.promptTokens || 0) + (j.completionTokens || 0)
        tokens += tok
        usd += j.estUsd || 0
        const t = j.ts ? Date.parse(j.ts) : 0
        if (t >= dayCut) {
          dayCalls++
          dayUsd += j.estUsd || 0
        }
      } catch {
        /* skip */
      }
    }
    return {
      dayCalls,
      dayUsd,
      text: [
        '# LLM 用量（盘文件聚合）',
        `近24h: ${dayCalls} 次 / ≈$${dayUsd.toFixed(4)}`,
        `样本累计(近${lines.length}条): ${calls} 次 / ${tokens} tokens / ≈$${usd.toFixed(4)}`,
        '源: state/llm_usage.jsonl'
      ].join('\n')
    }
  }

  const reload = async () => {
    if (!project) return
    try {
      const [
        bookRunRaw,
        rewriteRaw,
        factRaw,
        charsRaw,
        threadsRaw,
        contRaw,
        bibleRaw,
        globalRaw,
        styleRaw,
        gateRaw,
        scoreRaw
      ] = await Promise.all([
        safeRead('agent/book_run.yaml', '（无 book_run，尚未 auto_write_book）'),
        safeRead('agent/rewrite_queue.yaml', '（返工队列空）'),
        safeRead('state/fact_snapshot.yaml', '（尚无 fact_snapshot）'),
        safeRead('state/character_state.yaml', '（空）'),
        safeRead('state/plot_threads.yaml', '（空）'),
        safeRead('state/continuity.yaml', '（空）'),
        safeRead('state/story_bible.yaml', '（无 story_bible）'),
        safeRead('state/global_summary.yaml', '（无 global_summary）'),
        safeRead('references/style_profile.md', '（无 style_profile）'),
        safeRead('agent/book_run_last_gate.md', '（无最近门禁）'),
        safeRead('agent/book_run_last_score.md', '（无最近文笔分）')
      ])

      setBookRun(bookRunRaw)
      setRewriteQ(rewriteRaw)
      setFact(factRaw)
      setChars(charsRaw)
      setThreads(threadsRaw)
      setCont(contRaw)
      setBible(bibleRaw)
      setGlobalSum(globalRaw)
      setStyle(styleRaw)
      setLastGate(gateRaw)
      setLastScore(scoreRaw)

      const overdueHints: string[] = []
      if (factRaw.includes('overdue') || factRaw.includes('status: overdue')) {
        overdueHints.push('快照中含 overdue 伏笔，请 Agent get_open_threads 详查')
      }
      const fi = factRaw.indexOf('foreshadowing')
      setOpenThreads(
        [
          '# 伏笔 / 开放线（只读聚合）',
          overdueHints.length
            ? overdueHints.join('\n')
            : '（无 overdue 关键字；详查用 get_open_threads）',
          '',
          '## plot_threads',
          threadsRaw.slice(0, 2500) || '（空）',
          '',
          '## fact foreshadowing 节选',
          fi >= 0
            ? factRaw.slice(Math.max(0, fi - 20), Math.max(0, fi - 20) + 1800)
            : '（快照无 foreshadowing）'
        ].join('\n')
      )

      let usageText = '（无 llm_usage.jsonl）'
      let dayCalls = 0
      let dayUsd = 0
      try {
        const usageRaw = await window.api.project.readFile('state/llm_usage.jsonl')
        const u = summarizeUsageFile(usageRaw)
        usageText = u.text
        dayCalls = u.dayCalls
        dayUsd = u.dayUsd
      } catch {
        /* keep empty */
      }
      setUsage(usageText)

      let scoresText = '（无评分记录）'
      let latestScoreLabel = '—'
      try {
        const tree = await window.api.project.tree()
        const scoreDir = findDir(tree, 'state/scores') || findDir(tree, 'scores')
        const files =
          scoreDir?.children
            ?.filter((c) => c.type === 'file' && c.name.endsWith('.json'))
            .slice(-12) ?? []
        if (files.length) {
          const lines: string[] = []
          for (const f of files) {
            try {
              const raw = await window.api.project.readFile(f.path)
              const j = JSON.parse(raw) as {
                chapterId?: string
                total?: number
                at?: string
                bodySha256?: string
              }
              const atPart = j.at ? ` @ ${j.at}` : ''
              const shaPart = j.bodySha256 ? ` sha=${j.bodySha256.slice(0, 8)}` : ''
              lines.push(`${j.chapterId ?? f.name}: ${j.total ?? '?'} 分${atPart}${shaPart}`)
            } catch {
              lines.push(`${f.name}: (坏文件)`)
            }
          }
          scoresText = lines.join('\n')
          const last = lines[lines.length - 1]
          if (last) latestScoreLabel = last.split('@')[0]?.trim() || last
        }
      } catch {
        scoresText = '（无法读取评分）'
      }
      setScores(scoresText)

      const runMeta = parseBookRunMeta(bookRunRaw)
      const rewritePending = countRewritePending(rewriteRaw)
      const gateLine = firstMeaningfulLine(gateRaw)
      const scoreLine = firstMeaningfulLine(scoreRaw)
      setSummary({
        status: runMeta.status,
        chapter: runMeta.chapter,
        written: runMeta.written,
        repair: runMeta.repair,
        target: runMeta.target,
        rewritePending,
        usageDay:
          dayCalls > 0 || dayUsd > 0 ? `${dayCalls}次 · $${dayUsd.toFixed(3)}` : '—',
        gateHint: gateLine.slice(0, 48) || '—',
        scoreHint: (scoreLine || latestScoreLabel).slice(0, 48) || '—',
        overdue: overdueHints.length > 0,
        message: runMeta.message
      })

      setErr(null)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  useEffect(() => {
    void reload()
  }, [project, page, tick])

  useEffect(() => {
    if (page !== 'board') return
    const off = window.api.agent.onEvent((ev: AgentEvent) => {
      if (ev.type === 'file_changed' || ev.type === 'done') setTick((t) => t + 1)
    })
    return off
  }, [page])

  if (!project) {
    return <div className="p-8 text-[13px] text-ink-300">请先打开书稿</div>
  }

  const groups: BoardGroup[] = [
    {
      id: 'run',
      title: '运行',
      hint: 'book_run · 返工 · 用量 · 门禁/评分',
      cards: [
        { key: 'book_run', title: 'book_run', body: bookRun, wide: true },
        { key: 'rewrite', title: '返工队列', body: rewriteQ },
        { key: 'usage', title: 'LLM 用量', body: usage, wide: true },
        { key: 'gate', title: '最近门禁', body: lastGate },
        { key: 'score_last', title: '最近文笔分', body: lastScore }
      ]
    },
    {
      id: 'story',
      title: '故事',
      hint: '圣经 · 摘要 · 伏笔',
      cards: [
        { key: 'bible', title: '故事圣经', body: bible },
        { key: 'global', title: '全局摘要', body: globalSum },
        { key: 'open_threads', title: '开放伏笔', body: openThreads },
        { key: 'threads', title: '伏笔线头', body: threads }
      ]
    },
    {
      id: 'lore',
      title: '设定',
      hint: '快照 · 角色 · 文风 · 连贯 · 评分',
      cards: [
        { key: 'fact', title: '事实快照', body: fact },
        { key: 'chars', title: '角色状态', body: chars },
        { key: 'style', title: '文风档案', body: style },
        { key: 'cont', title: '连贯性', body: cont },
        { key: 'scores', title: '网文感评分', body: scores, wide: true }
      ]
    }
  ]

  const toggleGroup = (id: BoardGroupId) => {
    setOpenGroups((g) => ({ ...g, [id]: !g[id] }))
  }

  const toggleCard = (key: string) => {
    setExpandedCards((m) => ({ ...m, [key]: !m[key] }))
  }

  return (
    <div className="h-full overflow-auto bg-ink-950">
      <div className="mx-auto max-w-5xl space-y-4 p-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-50">状态 · 运行看板</h2>
            <p className="mt-0.5 text-[12px] text-ink-400">
              按运行 / 故事 / 设定分组。族谱见顶栏「族谱」。
            </p>
          </div>
          <button type="button" className="btn-soft" onClick={() => setTick((t) => t + 1)}>
            刷新
          </button>
        </div>

        {err && <p className="text-[13px] text-red-300">{err}</p>}

        {/* 顶部摘要条：一眼看进度，不必展开全文 */}
        <div className="rounded-lg border border-paper-line bg-paper px-3 py-3 shadow-panel">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={summary.status} />
            <MetricChip label="当前章" value={summary.chapter || '—'} />
            <MetricChip
              label="已落地"
              value={
                summary.target && summary.target !== '0'
                  ? `${summary.written || '0'} / ${summary.target}`
                  : summary.written || '0'
              }
            />
            <MetricChip label="修复" value={summary.repair || '—'} />
            <MetricChip
              label="返工"
              value={summary.rewritePending > 0 ? `${summary.rewritePending} 待处理` : '空'}
              tone={summary.rewritePending > 0 ? 'warn' : 'muted'}
            />
            <MetricChip label="24h 用量" value={summary.usageDay} />
            {summary.overdue && <MetricChip label="伏笔" value="有 overdue" tone="warn" />}
          </div>
          {(summary.message || summary.gateHint !== '—' || summary.scoreHint !== '—') && (
            <div className="mt-2.5 grid gap-1 border-t border-paper-line pt-2.5 text-[11px] text-ink-400 sm:grid-cols-3">
              <div className="truncate" title={summary.message}>
                <span className="text-ink-500">消息 </span>
                {summary.message || '—'}
              </div>
              <div className="truncate" title={summary.gateHint}>
                <span className="text-ink-500">门禁 </span>
                {summary.gateHint}
              </div>
              <div className="truncate" title={summary.scoreHint}>
                <span className="text-ink-500">文笔 </span>
                {summary.scoreHint}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-3">
          {groups.map((group) => {
            const open = openGroups[group.id]
            return (
              <section
                key={group.id}
                className="overflow-hidden rounded-lg border border-paper-line bg-paper shadow-panel"
              >
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-white/[0.02]"
                  onClick={() => toggleGroup(group.id)}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="w-3 shrink-0 text-[10px] text-ink-500">
                        {open ? '▾' : '▸'}
                      </span>
                      <span className="text-[13px] font-medium text-ink-100">{group.title}</span>
                      <span className="rounded bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-ink-500">
                        {group.cards.length}
                      </span>
                    </div>
                    <p className="mt-0.5 pl-5 text-[11px] text-ink-500">{group.hint}</p>
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-500">
                    {open ? '收起' : '展开'}
                  </span>
                </button>

                {open && (
                  <div className="border-t border-paper-line bg-ink-950/25 p-3">
                    <div className="grid gap-2.5 md:grid-cols-2">
                      {group.cards.map((card) => {
                        const expanded = Boolean(expandedCards[card.key])
                        const isEmpty = !card.body || isPlaceholderBody(card.body)
                        return (
                          <article
                            key={card.key}
                            className={`overflow-hidden rounded-md border border-paper-line bg-paper ${
                              card.wide || expanded ? 'md:col-span-2' : ''
                            }`}
                          >
                            <button
                              type="button"
                              className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-white/[0.02]"
                              onClick={() => toggleCard(card.key)}
                            >
                              <h3 className="text-[11px] font-medium tracking-wide text-ink-300">
                                {card.title}
                              </h3>
                              <span className="text-[10px] text-ink-500">
                                {isEmpty ? '空' : expanded ? '收起' : '全文'}
                              </span>
                            </button>
                            <pre
                              className={`overflow-auto whitespace-pre-wrap border-t border-paper-line px-3 py-2 font-mono text-[11.5px] leading-relaxed text-ink-200 ${
                                expanded ? 'max-h-[52vh]' : 'max-h-[11rem]'
                              }`}
                            >
                              {card.body || '（空）'}
                            </pre>
                          </article>
                        )
                      })}
                    </div>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}

type BoardGroupId = 'run' | 'story' | 'lore'

type BoardCard = {
  key: string
  title: string
  body: string
  /** 宽卡：占满一行 */
  wide?: boolean
}

type BoardGroup = {
  id: BoardGroupId
  title: string
  hint: string
  cards: BoardCard[]
}

type BoardSummary = {
  status: string
  chapter: string
  written: string
  repair: string
  target: string
  rewritePending: number
  usageDay: string
  gateHint: string
  scoreHint: string
  overdue: boolean
  message: string
}

function emptySummary(): BoardSummary {
  return {
    status: 'idle',
    chapter: '',
    written: '',
    repair: '',
    target: '',
    rewritePending: 0,
    usageDay: '—',
    gateHint: '—',
    scoreHint: '—',
    overdue: false,
    message: ''
  }
}

function parseBookRunMeta(raw: string): {
  status: string
  chapter: string
  written: string
  repair: string
  target: string
  message: string
} {
  const pick = (key: string): string => {
    const re = new RegExp(`(?:^|\\n)${key}:\\s*([^\\n#]+)`, 'i')
    const m = raw.match(re)
    return m?.[1]?.trim() ?? ''
  }
  // 兼容 formatBookRun 文本与 yaml 落盘
  const statusFromTitle = raw.match(/全书写书状态:\s*(\S+)/)?.[1]
  const status = statusFromTitle || pick('status') || 'idle'
  const chapter =
    pick('currentChapterId') ||
    raw.match(/当前章:\s*(\S+)/)?.[1]?.replace(/已落地.*/, '').trim() ||
    ''
  const written = pick('written') || raw.match(/已落地:\s*(\d+)/)?.[1] || ''
  const repair =
    pick('repairAttempt') && pick('maxRepairPerChapter')
      ? `${pick('repairAttempt')}/${pick('maxRepairPerChapter')}`
      : raw.match(/修复:\s*(\S+)/)?.[1] || ''
  const target =
    pick('targetChapters') ||
    raw.match(/目标章数:\s*([^\n]+)/)?.[1]?.replace(/[（(].*/, '').trim() ||
    ''
  const message =
    pick('lastMessage') ||
    raw.match(/消息:\s*([^\n]+)/)?.[1]?.trim() ||
    pick('lastError') ||
    ''
  return { status, chapter, written, repair, target, message }
}

function countRewritePending(raw: string): number {
  if (!raw || raw.includes('返工队列空') || raw.includes('（返工队列空）')) return 0
  const pending = (raw.match(/status:\s*(?:pending|queued|open|waiting)/gi) || []).length
  if (pending > 0) return pending
  const items = raw.match(/^\s*-\s+id:/gm)
  if (items?.length) return items.length
  if (/items:\s*\[\s*\]/.test(raw)) return 0
  return (raw.match(/^\s*-\s+/gm) || []).length
}

function firstMeaningfulLine(raw: string): string {
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#') || t.startsWith('```')) continue
    if (t.startsWith('时间:') || t.startsWith('源:')) continue
    return t
  }
  return ''
}

function isPlaceholderBody(body: string): boolean {
  const t = body.trim()
  return (
    !t ||
    t.startsWith('（') ||
    t === '(空)' ||
    t.includes('尚无') ||
    t.includes('无 book_run') ||
    t.includes('返工队列空')
  )
}

function StatusPill({ status }: { status: string }) {
  const s = (status || 'idle').toLowerCase()
  const tone =
    s === 'running'
      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-100'
      : s === 'paused' || s === 'failed'
        ? 'border-amber-500/35 bg-amber-500/12 text-amber-100'
        : s === 'completed'
          ? 'border-sky-500/30 bg-sky-500/10 text-sky-100'
          : 'border-paper-line bg-white/[0.04] text-ink-300'
  const label =
    s === 'running'
      ? '运行中'
      : s === 'paused'
        ? '已暂停'
        : s === 'completed'
          ? '已完成'
          : s === 'failed'
            ? '失败'
            : s === 'idle'
              ? '空闲'
              : status
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${tone}`}
    >
      {label}
    </span>
  )
}

function MetricChip({
  label,
  value,
  tone = 'default'
}: {
  label: string
  value: string
  tone?: 'default' | 'warn' | 'muted'
}) {
  const valueCls =
    tone === 'warn' ? 'text-amber-100' : tone === 'muted' ? 'text-ink-400' : 'text-ink-100'
  return (
    <div className="rounded-md border border-paper-line bg-ink-950/40 px-2.5 py-1">
      <div className="text-[10px] tracking-wide text-ink-500">{label}</div>
      <div className={`max-w-[10rem] truncate text-[12px] font-medium ${valueCls}`} title={value}>
        {value}
      </div>
    </div>
  )
}

function findDir(
  nodes: import('@shared/types').FileTreeNode[],
  rel: string
): import('@shared/types').FileTreeNode | null {
  const parts = rel.split('/').filter(Boolean)
  let cur: import('@shared/types').FileTreeNode[] = nodes
  let found: import('@shared/types').FileTreeNode | null = null
  for (const p of parts) {
    found = cur.find((n) => n.name === p && n.type === 'dir') ?? null
    if (!found) return null
    cur = found.children ?? []
  }
  return found
}