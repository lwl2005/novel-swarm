import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChatMessage, SubAgentRecord, ToolCallRecord } from '@shared/types'
import {
  applyMentionPick,
  filterMentionItems,
  flattenMentionItems,
  parseAtQuery,
  type MentionItem
} from '../../lib/mentions'
import { useAppStore } from '../../stores/appStore'

function ToolCards({ tools }: { tools: ToolCallRecord[] }) {
  if (!tools.length) return null
  return (
    <div className="mt-2.5 space-y-1 border-t border-paper-line/80 pt-2">
      {tools.map((t) => (
        <div key={t.id} className="flex items-start gap-2 text-[11px] leading-snug">
          <span
            className={
              t.status === 'running'
                ? 'text-accent-soft'
                : t.ok === false
                  ? 'text-red-400/90'
                  : 'text-emerald-500/80'
            }
          >
            {t.status === 'running' ? '·' : t.ok === false ? '!' : '·'}
          </span>
          <div className="min-w-0">
            <span className="font-mono text-ink-200">{t.name}</span>
            {t.resultSummary && (
              <span className="ml-1.5 text-ink-400">{t.resultSummary}</span>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

function SubAgentCards({ agents }: { agents: SubAgentRecord[] }) {
  if (!agents.length) return null
  const running = agents.filter((a) => a.status === 'running').length
  const done = agents.filter((a) => a.status === 'done').length
  const err = agents.filter((a) => a.status === 'error').length

  return (
    <div className="mt-2.5 space-y-1.5 border-t border-paper-line/80 pt-2">
      <div className="text-[11px] text-ink-400">
        协作 {agents.length}
        {running ? ` · 进行中 ${running}` : ''}
        {done ? ` · 完成 ${done}` : ''}
        {err ? ` · 失败 ${err}` : ''}
      </div>
      {agents.map((a) => (
        <HandoffCard key={a.id} agent={a} />
      ))}
    </div>
  )
}

/** 子代理交接卡片：facts / artifacts / risks 可展开 */
function HandoffCard({ agent: a }: { agent: SubAgentRecord }) {
  const [open, setOpen] = useState(false)
  const hasDetail =
    Boolean(a.facts?.length) ||
    Boolean(a.artifacts?.length) ||
    Boolean(a.risks?.length) ||
    Boolean(a.next_hooks?.length) ||
    Boolean(a.handoffPath)

  return (
    <div className="rounded-md border border-paper-line/50 bg-ink-950/40 px-2.5 py-1.5 text-[11px]">
      <button
        type="button"
        className="flex w-full items-center gap-2 text-left"
        onClick={() => hasDetail && setOpen((v) => !v)}
        disabled={!hasDetail}
      >
        <span className="font-medium text-ink-100">{a.role}</span>
        {a.taskId ? (
          <span className="font-mono text-[10px] text-ink-500">#{a.taskId}</span>
        ) : null}
        <span
          className={
            a.status === 'running'
              ? 'text-accent-soft'
              : a.status === 'error'
                ? 'text-red-400/90'
                : 'text-emerald-500/80'
          }
        >
          {a.status === 'running' ? '撰写中' : a.status === 'error' ? '失败' : '完成'}
        </span>
        {hasDetail ? (
          <span className="ml-auto text-[10px] text-ink-500">{open ? '收起' : '交接'}</span>
        ) : null}
      </button>
      <div className="mt-0.5 text-ink-300 line-clamp-2">{a.goal}</div>
      {a.summary ? <div className="mt-0.5 text-ink-400 line-clamp-3">{a.summary}</div> : null}
      {open && hasDetail ? (
        <div className="mt-1.5 space-y-1 border-t border-paper-line/40 pt-1.5 text-ink-300">
          {a.facts?.length ? (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-ink-500">事实</div>
              <ul className="list-inside list-disc">
                {a.facts.slice(0, 12).map((f, i) => (
                  <li key={i} className="text-ink-200">
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {a.artifacts?.length ? (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-ink-500">产出</div>
              <div className="font-mono text-[10px] text-accent-soft/90">
                {a.artifacts.slice(0, 10).join(' · ')}
              </div>
            </div>
          ) : null}
          {a.risks?.length ? (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-ink-500">风险</div>
              <div className="text-amber-500/80">{a.risks.slice(0, 8).join('；')}</div>
            </div>
          ) : null}
          {a.next_hooks?.length ? (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-ink-500">钩子</div>
              <div>{a.next_hooks.slice(0, 6).join(' | ')}</div>
            </div>
          ) : null}
          {a.handoffPath ? (
            <div className="font-mono text-[10px] text-ink-500">{a.handoffPath}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** 文档流消息：弱化聊天气泡感 */
function MessageRow({ msg }: { msg: ChatMessage }) {
  const isUser = msg.role === 'user'
  return (
    <div className={`group ${isUser ? 'pl-8' : 'pr-4'}`}>
      <div className="mb-1 flex items-baseline gap-2">
        <span className="text-[11px] font-medium tracking-wide text-ink-400">
          {isUser ? '你' : '笔'}
        </span>
        {!isUser && msg.toolCalls?.length ? (
          <span className="text-[10px] text-ink-500">{msg.toolCalls.length} 步</span>
        ) : null}
      </div>
      <div
        className={
          isUser
            ? 'rounded-md border border-paper-line/60 bg-white/[0.03] px-3.5 py-2.5 text-[13.5px] leading-[1.7] text-ink-50'
            : 'text-[13.5px] leading-[1.75] text-ink-100'
        }
      >
        <div className="whitespace-pre-wrap break-words">{msg.content}</div>
        {!isUser && <ToolCards tools={msg.toolCalls ?? []} />}
        {!isUser && <SubAgentCards agents={msg.subAgents ?? []} />}
      </div>
    </div>
  )
}

const QUICK_CHIPS = [
  { label: '拆文风', text: '请对 references 中的参考书执行 analyze_reference，并总结文风约束' },
  { label: '仿写开篇', text: '按 style_profile 写一个开篇大概内容，用 imitate_draft 落草稿' },
  { label: '抽灵感', text: '用 draw_gacha mode=inspiration 抽 3 张钩子/反转灵感' },
  { label: '写第一章', text: '按流水线写 ch-0001：pack → 正文 → CHANGES → commit_chapter' },
  {
    label: '维护族谱',
    text: '请用 get_relation_graph 看现状，补齐主要人物关系（upsert_relation），必要时 export_genealogy_md'
  },
  { label: '导出全书', text: '请 export_book 导出 premise 与全部章节' }
]

export function ChatPanel() {
  const session = useAppStore((s) => s.session)
  const running = useAppStore((s) => s.running)
  const streamBuffer = useAppStore((s) => s.streamBuffer)
  const liveToolCalls = useAppStore((s) => s.liveToolCalls)
  const liveSubAgents = useAppStore((s) => s.liveSubAgents)
  const sendMessage = useAppStore((s) => s.sendMessage)
  const cancelRun = useAppStore((s) => s.cancelRun)
  const createFromBrief = useAppStore((s) => s.createFromBrief)
  const error = useAppStore((s) => s.error)
  const project = useAppStore((s) => s.project)
  const tree = useAppStore((s) => s.tree)
  const loadTree = useAppStore((s) => s.loadTree)
  const pendingAsk = useAppStore((s) => s.pendingAsk)
  const clearPendingAsk = useAppStore((s) => s.clearPendingAsk)
  const config = useAppStore((s) => s.config)
  const saveConfig = useAppStore((s) => s.saveConfig)
  const [input, setInput] = useState('')
  const [bootBrief, setBootBrief] = useState('')
  /** 已选中的 @ 文件（发送时注入正文） */
  const [mentions, setMentions] = useState<MentionItem[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [atQuery, setAtQuery] = useState('')
  const [atStart, setAtStart] = useState<number | null>(null)
  const [highlight, setHighlight] = useState(0)
  const [webBusy, setWebBusy] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const askPrefillRef = useRef<string | null>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const blurTimerRef = useRef<number | null>(null)

  const webSearchOn = config?.webSearchEnabled !== false

  const allMentions = useMemo(() => flattenMentionItems(tree), [tree])
  const filteredMentions = useMemo(
    () => filterMentionItems(allMentions, atQuery).slice(0, 80),
    [allMentions, atQuery]
  )

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [session?.messages, streamBuffer, liveToolCalls, liveSubAgents])

  useEffect(() => {
    if (pendingAsk && askPrefillRef.current !== pendingAsk) {
      askPrefillRef.current = pendingAsk
      setInput('')
    }
  }, [pendingAsk])

  // 打开项目或树为空时刷新，保证 @ 列表是最新生成内容
  useEffect(() => {
    if (project) void loadTree()
  }, [project?.rootPath])

  useEffect(() => {
    setHighlight(0)
  }, [atQuery, pickerOpen])

  // 卸载时清理 blur timer，防止 setState on unmounted
  useEffect(() => {
    return () => {
      if (blurTimerRef.current != null) window.clearTimeout(blurTimerRef.current)
    }
  }, [])

  const syncAtFromInput = (value: string, caret: number) => {
    const hit = parseAtQuery(value, caret)
    if (!hit) {
      setPickerOpen(false)
      setAtStart(null)
      setAtQuery('')
      return
    }
    setPickerOpen(true)
    setAtStart(hit.start)
    setAtQuery(hit.query)
    // 打开时尽量用最新树
    if (tree.length === 0) void loadTree()
  }

  const pickMention = (item: MentionItem) => {
    setMentions((prev) => (prev.some((m) => m.path === item.path) ? prev : [...prev, item]))
    if (atStart != null && taRef.current) {
      const caret = taRef.current.selectionStart ?? input.length
      const next = applyMentionPick(input, caret, atStart)
      setInput(next.value)
      requestAnimationFrame(() => {
        taRef.current?.focus()
        taRef.current?.setSelectionRange(next.caret, next.caret)
      })
    }
    setPickerOpen(false)
    setAtStart(null)
    setAtQuery('')
  }

  const removeMention = (path: string) => {
    setMentions((prev) => prev.filter((m) => m.path !== path))
  }

  const onSend = () => {
    if (running) return
    const text = input.trim()
    if (!text && mentions.length === 0) return
    const paths = mentions.map((m) => m.path)
    setInput('')
    setMentions([])
    setPickerOpen(false)
    clearPendingAsk()
    void sendMessage(text, paths)
  }

  const toggleWebSearch = () => {
    if (webBusy || running) return
    setWebBusy(true)
    void saveConfig({ webSearchEnabled: !webSearchOn })
      .catch(() => {
        /* store 会 set error */
      })
      .finally(() => setWebBusy(false))
  }

  const openMentionPicker = () => {
    void loadTree()
    setAtQuery('')
    setAtStart(null)
    setPickerOpen((v) => !v)
    taRef.current?.focus()
  }

  if (!project) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-8">
        <div className="w-full max-w-md">
          <p className="text-[11px] tracking-[0.16em] text-ink-400">NOVEL DESK</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-ink-50">从一句起笔</h2>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-300">
            写清故事大概。自动起名、建目录，之后在对话里推进设定与章节。
          </p>
          <textarea
            className="field mt-5 min-h-[120px] resize-none"
            placeholder="例：末世废土，女主觉醒植物系异能，带着弟弟在废墟里找安全区…"
            value={bootBrief}
            onChange={(e) => setBootBrief(e.target.value)}
          />
          <div className="mt-3 flex items-center gap-3">
            <button
              type="button"
              className="btn-primary px-5"
              disabled={!bootBrief.trim()}
              onClick={() => void createFromBrief(bootBrief.trim())}
            >
              创建书稿
            </button>
            <span className="text-[12px] text-ink-400">或用顶栏「打开」加载已有项目</span>
          </div>
        </div>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-ink-400">
        加载会话…
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-paper-line px-4">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink-50">{session.title}</div>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-ink-400">
          <span
            className={
              webSearchOn ? 'text-emerald-400/80' : 'text-ink-500'
            }
            title={webSearchOn ? '联网检索已开启' : '联网检索已关闭'}
          >
            {webSearchOn ? '联网开' : '联网关'}
          </span>
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-auto px-5 py-5">
        {session.messages.length === 0 && !running && (
          <div className="rounded-lg border border-dashed border-paper-line px-4 py-4">
            <p className="text-[12px] text-ink-300">从这些事开始，或直接在下方下指令：</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {QUICK_CHIPS.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  className="rounded-md border border-paper-line bg-white/[0.02] px-2.5 py-1 text-[12px] text-ink-200 hover:border-accent/35 hover:text-accent-soft"
                  onClick={() => setInput(c.text)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {session.messages.map((m) => (
          <MessageRow key={m.id} msg={m} />
        ))}
        {running && (
          <div className="pr-4">
            <div className="mb-1 flex items-center gap-2">
              <span className="text-[11px] font-medium tracking-wide text-ink-400">笔</span>
              <span className="text-[11px] text-accent-soft">撰写中…</span>
            </div>
            <div className="text-[13.5px] leading-[1.75] text-ink-100">
              <div className="whitespace-pre-wrap break-words">
                {streamBuffer || '思考中…'}
              </div>
              <ToolCards tools={liveToolCalls} />
              <SubAgentCards agents={liveSubAgents} />
            </div>
          </div>
        )}
        {error && (
          <div className="rounded-md border border-red-500/30 bg-red-500/8 px-3 py-2 text-[13px] text-red-200/95">
            {error}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="relative shrink-0 border-t border-paper-line bg-ink-900/80 px-3 pb-3 pt-2.5 backdrop-blur-sm">
        {pendingAsk && (
          <div className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-50/95">
            <div className="font-medium text-amber-100/95">需要你补充</div>
            <div className="mt-1 whitespace-pre-wrap leading-relaxed text-amber-50/80">
              {pendingAsk}
            </div>
          </div>
        )}

        {/* 一体式 composer：工具栏 + 输入 + 发送 */}
        <div
          className={`relative rounded-xl border bg-ink-950 shadow-panel transition-colors ${
            pendingAsk
              ? 'border-amber-500/40'
              : pickerOpen
                ? 'border-accent/35'
                : 'border-paper-line focus-within:border-accent/40'
          }`}
        >
          {/* @ 弹出列表：贴在 composer 上方，不透明 */}
          {pickerOpen && (
            <div
              className="absolute bottom-[calc(100%+6px)] left-0 right-0 z-30 max-h-60 overflow-auto rounded-xl border border-paper-line shadow-xl shadow-black/50"
              role="listbox"
              style={{ backgroundColor: 'var(--panel-2, #221f1b)' }}
            >
              <div
                className="sticky top-0 z-10 flex items-center justify-between border-b border-paper-line px-3 py-2 text-[11px] text-ink-400"
                style={{ backgroundColor: 'var(--panel-2, #221f1b)' }}
              >
                <span className="truncate">
                  引用文件
                  {atQuery ? ` · ${atQuery}` : ''}
                  <span className="ml-1 text-ink-500">
                    {filteredMentions.length}/{allMentions.length}
                  </span>
                </span>
                <button
                  type="button"
                  className="shrink-0 rounded px-1.5 py-0.5 text-ink-500 hover:bg-white/[0.06] hover:text-ink-200"
                  onClick={() => setPickerOpen(false)}
                >
                  Esc
                </button>
              </div>
              {filteredMentions.length === 0 ? (
                <div className="px-3 py-5 text-center text-[12px] text-ink-400">
                  {allMentions.length === 0
                    ? '暂无可引用文件（章节 / 大纲 / 角色 / 设定）'
                    : '无匹配，换个关键词'}
                </div>
              ) : (
                <ul className="py-1">
                  {filteredMentions.map((item, idx) => {
                    const selected = mentions.some((m) => m.path === item.path)
                    const active = idx === highlight
                    const showGroup =
                      idx === 0 || filteredMentions[idx - 1]?.group !== item.group
                    return (
                      <li key={item.path}>
                        {showGroup ? (
                          <div className="px-3 pb-0.5 pt-2 text-[10px] font-medium tracking-wider text-ink-500">
                            {item.group}
                          </div>
                        ) : null}
                        <button
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] ${
                            active
                              ? 'bg-accent/20 text-ink-50'
                              : 'text-ink-200 hover:bg-ink-800/80'
                          } ${selected ? 'opacity-70' : ''}`}
                          onMouseEnter={() => setHighlight(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault()
                            pickMention(item)
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                            {item.path}
                          </span>
                          {selected ? (
                            <span className="shrink-0 text-[10px] text-emerald-400/90">已选</span>
                          ) : (
                            <span className="shrink-0 font-mono text-[10px] text-ink-500">
                              @{item.group}
                            </span>
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}

          {/* 已选 @ 芯片 */}
          {mentions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-b border-paper-line/70 px-2.5 pt-2.5 pb-2">
              {mentions.map((m) => (
                <span
                  key={m.path}
                  className="inline-flex max-w-[min(100%,14rem)] items-center gap-1 rounded-full border border-accent/25 bg-accent/10 pl-2.5 pr-1 py-0.5 text-[11px] text-accent-soft"
                  title={m.path}
                >
                  <span className="truncate">@{m.name}</span>
                  <button
                    type="button"
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ink-400 hover:bg-white/10 hover:text-ink-50"
                    disabled={running}
                    onClick={() => removeMention(m.path)}
                    aria-label={`移除 ${m.path}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            ref={taRef}
            className="block w-full resize-none border-0 bg-transparent px-3.5 pt-3 pb-1.5 text-[13.5px] leading-relaxed text-ink-50 outline-none placeholder:text-ink-500 disabled:opacity-50"
            rows={2}
            placeholder={
              pendingAsk
                ? '在此回答…'
                : '写下一章、完善角色、导出全书… 输入 @ 引用'
            }
            value={input}
            disabled={running}
            onChange={(e) => {
              const v = e.target.value
              setInput(v)
              syncAtFromInput(v, e.target.selectionStart ?? v.length)
            }}
            onClick={(e) => {
              const t = e.currentTarget
              syncAtFromInput(t.value, t.selectionStart ?? t.value.length)
            }}
            onKeyDown={(e) => {
              if (pickerOpen && filteredMentions.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setHighlight((h) => (h + 1) % filteredMentions.length)
                  return
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setHighlight(
                    (h) => (h - 1 + filteredMentions.length) % filteredMentions.length
                  )
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  const item = filteredMentions[highlight]
                  if (item) pickMention(item)
                  return
                }
                if (e.key === 'Tab') {
                  e.preventDefault()
                  const item = filteredMentions[highlight]
                  if (item) pickMention(item)
                  return
                }
              }
              if (e.key === 'Escape' && pickerOpen) {
                e.preventDefault()
                setPickerOpen(false)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                onSend()
              }
            }}
            onBlur={() => {
              if (blurTimerRef.current != null) window.clearTimeout(blurTimerRef.current)
              blurTimerRef.current = window.setTimeout(() => {
                if (document.activeElement !== taRef.current) setPickerOpen(false)
              }, 180)
            }}
          />

          {/* 底栏：工具 + 发送 */}
          <div className="flex items-center gap-1 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] pt-0.5 md:pb-2">
            <button
              type="button"
              className={`inline-flex h-10 min-h-10 items-center gap-1 rounded-lg px-2.5 text-[12px] transition-colors disabled:opacity-40 ${
                pickerOpen
                  ? 'bg-accent/15 text-accent-soft'
                  : 'text-ink-300 hover:bg-white/[0.06] hover:text-ink-50'
              }`}
              disabled={running}
              title="引用项目文件到本轮上下文"
              onClick={openMentionPicker}
            >
              <span className="font-semibold text-accent-soft">@</span>
              <span className="hidden sm:inline">引用</span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={webSearchOn}
              disabled={webBusy}
              title={
                webSearchOn
                  ? '联网已开：Agent 可用 research_search / 扫榜等（点击关闭）'
                  : '联网已关：禁止外网检索（点击开启）'
              }
              onClick={toggleWebSearch}
              className={`inline-flex h-10 min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-[12px] transition-colors disabled:opacity-40 ${
                webSearchOn
                  ? 'bg-emerald-500/12 text-emerald-300/95 hover:bg-emerald-500/18'
                  : 'text-ink-400 hover:bg-white/[0.06] hover:text-ink-200'
              }`}
            >
              <span
                className={`relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full transition-colors ${
                  webSearchOn ? 'bg-emerald-500/80' : 'bg-ink-600'
                }`}
              >
                <span
                  className={`absolute h-2.5 w-2.5 rounded-full bg-white shadow transition-transform ${
                    webSearchOn ? 'translate-x-[11px]' : 'translate-x-[2px]'
                  }`}
                />
              </span>
              <span>联网</span>
            </button>

            <span className="ml-1 hidden text-[11px] text-ink-500 md:inline">
              Enter 发送 · Shift+Enter 换行
            </span>

            <div className="ml-auto flex items-center gap-1.5">
              {running ? (
                <button
                  type="button"
                  className="btn-danger h-10 min-h-10 px-3.5 text-[12px]"
                  onClick={() => void cancelRun()}
                >
                  停止
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary h-10 min-h-10 min-w-[4.25rem] px-4 text-[12px]"
                  disabled={!input.trim() && mentions.length === 0}
                  onClick={onSend}
                >
                  发送
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}