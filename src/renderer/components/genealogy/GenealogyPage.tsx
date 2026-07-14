import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react'
import YAML from 'yaml'
import type { AgentEvent } from '@shared/types'
import { useAppStore } from '../../stores/appStore'
import { useIsMobile } from '../../hooks/useIsMobile'

/** 与 continuity/relations 对齐的只读视图模型 */
type RelEdge = {
  id?: string
  from: string
  to: string
  kind: string
  label?: string
  strength?: number
  status?: string
  sinceChapter?: string
  notes?: string
}

type RelNode = { type?: string; name?: string }

type RelGraph = {
  updatedAt?: string
  nodes: Record<string, RelNode>
  edges: RelEdge[]
}

/** 主关系：骨架（血缘/婚姻/师徒/情感/敌对/势力） */
const PRIMARY_KINDS = new Set([
  'blood',
  'marriage',
  'master_disciple',
  'lover',
  'enemy',
  'faction'
])

/** 辅关系：支线纽带 */
const AUX_KINDS = new Set(['ally', 'owed', 'secret_tie', 'other'])

const KIND_LABEL: Record<string, string> = {
  blood: '血缘',
  marriage: '婚姻',
  master_disciple: '师徒',
  ally: '同盟',
  enemy: '敌对',
  faction: '势力',
  lover: '情感',
  owed: '债务/人情',
  secret_tie: '隐秘纽带',
  other: '其他'
}

const KIND_COLOR: Record<string, string> = {
  blood: '#c47a6a',
  marriage: '#c9a227',
  master_disciple: '#7a9e7e',
  ally: '#6a8fad',
  enemy: '#b85c5c',
  faction: '#8b7aad',
  lover: '#c48a9a',
  owed: '#9a8b6a',
  secret_tie: '#6a7a8a',
  other: '#8a8578'
}

const STATUS_LABEL: Record<string, string> = {
  active: '生效',
  broken: '已断',
  hidden: '隐藏',
  revealed: '已揭'
}

type LayerMode = 'primary' | 'aux' | 'all'
type StatusFilter = 'active_only' | 'all'

type SimNode = {
  id: string
  label: string
  type: string
  x: number
  y: number
  vx: number
  vy: number
}

function isPrimaryKind(kind: string): boolean {
  const k = kind || 'other'
  if (PRIMARY_KINDS.has(k)) return true
  if (AUX_KINDS.has(k)) return false
  // 未知 kind 归辅，避免污染主层
  return false
}

function parseRelationGraph(raw: string): RelGraph {
  try {
    const data = YAML.parse(raw) as Partial<RelGraph> | null
    if (!data || typeof data !== 'object') return { nodes: {}, edges: [] }
    return {
      updatedAt: data.updatedAt,
      nodes: data.nodes && typeof data.nodes === 'object' ? data.nodes : {},
      edges: Array.isArray(data.edges) ? data.edges : []
    }
  } catch {
    return { nodes: {}, edges: [] }
  }
}

function collectGraphIds(graph: RelGraph, edges: RelEdge[], includeIsolated: boolean): string[] {
  const set = new Set<string>()
  for (const e of edges) {
    if (e.from) set.add(e.from)
    if (e.to) set.add(e.to)
  }
  // 仅「全部/主层」补孤立已登记点；筛选结果为空时不把整图节点倒进来
  if (includeIsolated) {
    for (const id of Object.keys(graph.nodes)) set.add(id)
  }
  return [...set]
}

function labelOf(graph: RelGraph, id: string): string {
  const n = graph.nodes[id]
  if (n?.name?.trim()) return n.name.trim()
  return id
}

function filterEdges(
  edges: RelEdge[],
  layer: LayerMode,
  statusFilter: StatusFilter,
  kindFilter: Set<string> | null
): RelEdge[] {
  return edges.filter((e) => {
    if (!e.from || !e.to) return false
    const kind = e.kind || 'other'
    if (layer === 'primary' && !isPrimaryKind(kind)) return false
    if (layer === 'aux' && isPrimaryKind(kind)) return false
    if (kindFilter && kindFilter.size > 0 && !kindFilter.has(kind)) return false
    if (statusFilter === 'active_only') {
      const st = e.status || 'active'
      if (st === 'broken' || st === 'hidden') return false
    }
    return true
  })
}

/** 简易力导向：斥力 + 弹簧 */
function layoutForce(
  ids: string[],
  edges: RelEdge[],
  width: number,
  height: number,
  seed = 1
): Map<string, { x: number; y: number }> {
  const cx = width / 2
  const cy = height / 2
  const nodes: SimNode[] = ids.map((id, i) => {
    const a = (i / Math.max(ids.length, 1)) * Math.PI * 2 + seed * 0.3
    const r = Math.min(width, height) * 0.28
    return {
      id,
      label: id,
      type: 'character',
      x: cx + Math.cos(a) * r + ((i * 17) % 13) - 6,
      y: cy + Math.sin(a) * r + ((i * 31) % 11) - 5,
      vx: 0,
      vy: 0
    }
  })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const links = edges
    .filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to)
    .map((e) => ({ from: e.from, to: e.to }))

  const n = Math.max(nodes.length, 1)
  const iterations = Math.min(220, 80 + n * 8)
  const kRep = 2800
  const kSpring = 0.035
  const rest = Math.max(70, Math.min(140, 420 / Math.sqrt(n)))

  for (let it = 0; it < iterations; it++) {
    const alpha = 1 - it / iterations
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]
        const b = nodes[j]
        let dx = b.x - a.x
        let dy = b.y - a.y
        let dist2 = dx * dx + dy * dy
        if (dist2 < 1) {
          dx = (Math.random() - 0.5) * 2
          dy = (Math.random() - 0.5) * 2
          dist2 = dx * dx + dy * dy
        }
        const dist = Math.sqrt(dist2)
        const f = (kRep / dist2) * alpha
        const fx = (dx / dist) * f
        const fy = (dy / dist) * f
        a.vx -= fx
        a.vy -= fy
        b.vx += fx
        b.vy += fy
      }
    }
    for (const l of links) {
      const a = byId.get(l.from)!
      const b = byId.get(l.to)!
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dist = Math.sqrt(dx * dx + dy * dy) || 1
      const f = (dist - rest) * kSpring * alpha
      const fx = (dx / dist) * f
      const fy = (dy / dist) * f
      a.vx += fx
      a.vy += fy
      b.vx -= fx
      b.vy -= fy
    }
    for (const node of nodes) {
      node.vx += (cx - node.x) * 0.004 * alpha
      node.vy += (cy - node.y) * 0.004 * alpha
      node.vx *= 0.82
      node.vy *= 0.82
      node.x += node.vx
      node.y += node.vy
      const pad = 36
      node.x = Math.max(pad, Math.min(width - pad, node.x))
      node.y = Math.max(pad, Math.min(height - pad, node.y))
    }
  }

  return new Map(nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
}

const ZOOM_MIN = 0.25
const ZOOM_MAX = 4
const ZOOM_STEP = 1.2

function clampZoom(z: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
}

/** SVG 屏幕坐标 → 图内逻辑坐标（含 pan/zoom） */
function clientToGraph(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  pan: { x: number; y: number },
  zoom: number
): { x: number; y: number } | null {
  const pt = svg.createSVGPoint()
  pt.x = clientX
  pt.y = clientY
  const ctm = svg.getScreenCTM()
  if (!ctm) return null
  const sp = pt.matrixTransform(ctm.inverse())
  return {
    x: (sp.x - pan.x) / zoom,
    y: (sp.y - pan.y) / zoom
  }
}

function RelationGraphCanvas({
  graph,
  edges,
  markerPrefix,
  includeIsolated
}: {
  graph: RelGraph
  edges: RelEdge[]
  markerPrefix: string
  /** 主层/全部：展示无连边的已登记人物 */
  includeIsolated?: boolean
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ w: 900, h: 520 })
  const [positions, setPositions] = useState<Map<string, { x: number; y: number }>>(
    () => new Map()
  )
  const [selected, setSelected] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const dragRef = useRef<{ id: string; ox: number; oy: number } | null>(null)
  const panDragRef = useRef<{
    sx: number
    sy: number
    px: number
    py: number
  } | null>(null)
  const [layoutKey, setLayoutKey] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  // 闭包最新值供 wheel / 节点拖拽
  const viewRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } })
  viewRef.current = { zoom, pan }

  const ids = useMemo(
    () => collectGraphIds(graph, edges, Boolean(includeIsolated)),
    [graph, edges, includeIsolated]
  )
  const idSig = useMemo(() => ids.join('|'), [ids])
  const edgeSig = useMemo(
    () => edges.map((e) => `${e.from}>${e.to}:${e.kind}:${e.status ?? ''}`).join('|'),
    [edges]
  )

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect
      if (!r) return
      setSize({
        w: Math.max(320, Math.floor(r.width)),
        h: Math.max(280, Math.floor(r.height))
      })
    })
    ro.observe(el)
    setSize({
      w: Math.max(320, el.clientWidth),
      h: Math.max(280, el.clientHeight)
    })
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!ids.length) {
      setPositions(new Map())
      return
    }
    setPositions(layoutForce(ids, edges, size.w, size.h, layoutKey + 1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idSig, edgeSig, size.w, size.h, layoutKey, graph.updatedAt])

  // 图层切换时清选中，避免点到不可见关系
  useEffect(() => {
    setSelected(null)
    setHover(null)
  }, [edgeSig])

  // 布局/图数据变时复位视角，避免旧 pan/zoom 对不上
  useEffect(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [idSig, edgeSig, layoutKey])

  const zoomAt = useCallback(
    (nextZoom: number, pivotClient?: { x: number; y: number }) => {
      const z0 = viewRef.current.zoom
      const p0 = viewRef.current.pan
      const z1 = clampZoom(nextZoom)
      if (Math.abs(z1 - z0) < 1e-6) return
      const svg = svgRef.current
      if (svg && pivotClient) {
        const pt = svg.createSVGPoint()
        pt.x = pivotClient.x
        pt.y = pivotClient.y
        const ctm = svg.getScreenCTM()
        if (ctm) {
          const sp = pt.matrixTransform(ctm.inverse())
          // 保持光标下图点不动：sp = pan + graph * zoom
          const gx = (sp.x - p0.x) / z0
          const gy = (sp.y - p0.y) / z0
          setPan({ x: sp.x - gx * z1, y: sp.y - gy * z1 })
          setZoom(z1)
          return
        }
      }
      // 无光标：以画布中心为锚
      const cx = size.w / 2
      const cy = size.h / 2
      const gx = (cx - p0.x) / z0
      const gy = (cy - p0.y) / z0
      setPan({ x: cx - gx * z1, y: cy - gy * z1 })
      setZoom(z1)
    },
    [size.w, size.h]
  )

  const resetView = useCallback(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [])

  // 非 passive wheel：才能 preventDefault 防页面滚动
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const z0 = viewRef.current.zoom
      // 触控板/滚轮：deltaY 缩小，deltaY 负放大；Ctrl 时步进更大
      const base = e.ctrlKey || e.metaKey ? 1.15 : 1.08
      const factor = e.deltaY > 0 ? 1 / base : base
      zoomAt(z0 * factor, { x: e.clientX, y: e.clientY })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  const onNodePointerDown = useCallback(
    (id: string, e: ReactPointerEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const p = positions.get(id)
      if (!p) return
      const svg = svgRef.current
      if (!svg) return
      const { zoom: z, pan: pn } = viewRef.current
      const g = clientToGraph(svg, e.clientX, e.clientY, pn, z)
      if (!g) return
      dragRef.current = { id, ox: g.x - p.x, oy: g.y - p.y }
      panDragRef.current = null
      setSelected(id)
      ;(e.target as Element).setPointerCapture?.(e.pointerId)
    },
    [positions]
  )

  const onSvgPointerDown = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    // 空白处：平移画布（不抢节点）
    if ((e.target as Element).closest('[data-node="1"]')) return
    e.preventDefault()
    panDragRef.current = {
      sx: e.clientX,
      sy: e.clientY,
      px: viewRef.current.pan.x,
      py: viewRef.current.pan.y
    }
    dragRef.current = null
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }, [])

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const panD = panDragRef.current
      if (panD) {
        const svg = e.currentTarget
        const ctm = svg.getScreenCTM()
        if (!ctm) return
        // 屏幕像素差 → viewBox 单位差（scale 为 a 分量近似）
        const scale = ctm.a || 1
        const dx = (e.clientX - panD.sx) / scale
        const dy = (e.clientY - panD.sy) / scale
        setPan({ x: panD.px + dx, y: panD.py + dy })
        return
      }
      const d = dragRef.current
      if (!d) return
      const svg = e.currentTarget
      const { zoom: z, pan: pn } = viewRef.current
      const g = clientToGraph(svg, e.clientX, e.clientY, pn, z)
      if (!g) return
      // 逻辑坐标不硬夹在视口内，便于放大后拖到外围
      const x = Math.max(-size.w, Math.min(size.w * 2, g.x - d.ox))
      const y = Math.max(-size.h, Math.min(size.h * 2, g.y - d.oy))
      setPositions((prev) => {
        const next = new Map(prev)
        next.set(d.id, { x, y })
        return next
      })
    },
    [size.w, size.h]
  )

  const onPointerUp = useCallback(() => {
    dragRef.current = null
    panDragRef.current = null
  }, [])

  const focusId = hover ?? selected
  const related = useMemo(() => {
    if (!focusId) return new Set<string>()
    const s = new Set<string>([focusId])
    for (const e of edges) {
      if (e.from === focusId) s.add(e.to)
      if (e.to === focusId) s.add(e.from)
    }
    return s
  }, [focusId, edges])

  if (!ids.length) {
    return (
      <div className="flex h-full min-h-[280px] items-center justify-center text-[12.5px] text-ink-400">
        当前筛选下无节点
      </div>
    )
  }

  const zoomPct = Math.round(zoom * 100)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={wrapRef}
        className="relative min-h-0 flex-1 overflow-hidden bg-[#141210]"
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, rgba(212,196,160,0.07) 1px, transparent 0)',
            backgroundSize: '18px 18px'
          }}
        />
        {/* 浮动缩放控件 */}
        <div className="absolute right-2 top-2 z-10 flex items-center gap-0.5 rounded-lg border border-paper-line/80 bg-paper/90 p-0.5 shadow-sm backdrop-blur-sm">
          <button
            type="button"
            className="btn-ghost min-h-10 min-w-10 px-0 text-[16px] leading-none"
            title="缩小"
            onClick={() => zoomAt(zoom / ZOOM_STEP)}
          >
            −
          </button>
          <button
            type="button"
            className="min-h-10 min-w-[3rem] rounded px-1 font-mono text-[11px] text-ink-200 hover:bg-white/[0.06]"
            title="点击复位 100%"
            onClick={resetView}
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            className="btn-ghost min-h-10 min-w-10 px-0 text-[16px] leading-none"
            title="放大"
            onClick={() => zoomAt(zoom * ZOOM_STEP)}
          >
            +
          </button>
        </div>
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          viewBox={`0 0 ${size.w} ${size.h}`}
          className="absolute inset-0 touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={onSvgPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
          onClick={() => {
            if (!dragRef.current && !panDragRef.current) setSelected(null)
          }}
        >
          <defs>
            {Object.entries(KIND_COLOR).map(([k, c]) => (
              <marker
                key={k}
                id={`${markerPrefix}-arrow-${k}`}
                viewBox="0 0 10 10"
                refX="18"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill={c} opacity="0.85" />
              </marker>
            ))}
          </defs>

          <g transform={`translate(${pan.x},${pan.y}) scale(${zoom})`}>
            {edges.map((e, i) => {
              const a = positions.get(e.from)
              const b = positions.get(e.to)
              if (!a || !b) return null
              const kind = e.kind || 'other'
              const color = KIND_COLOR[kind] ?? KIND_COLOR.other
              const dim = focusId != null && e.from !== focusId && e.to !== focusId
              const broken = e.status === 'broken'
              const mx = (a.x + b.x) / 2
              const my = (a.y + b.y) / 2
              const dx = b.x - a.x
              const dy = b.y - a.y
              const len = Math.sqrt(dx * dx + dy * dy) || 1
              const ox = (-dy / len) * (10 + (i % 3) * 4)
              const oy = (dx / len) * (10 + (i % 3) * 4)
              const cx = mx + ox
              const cy = my + oy
              const edgeLabel = e.label || KIND_LABEL[kind] || kind
              const arrowKind = KIND_COLOR[kind] ? kind : 'other'
              // 线宽随缩放略收，避免放大后过粗
              const sw = (broken ? 1 : 1.75) / Math.sqrt(Math.max(zoom, 0.5))
              return (
                <g key={e.id ?? `${e.from}-${e.to}-${i}`} opacity={dim ? 0.18 : 0.95}>
                  <path
                    d={`M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`}
                    fill="none"
                    stroke={color}
                    strokeWidth={sw}
                    strokeDasharray={
                      broken ? '4 4' : e.status === 'hidden' ? '2 3' : undefined
                    }
                    markerEnd={`url(#${markerPrefix}-arrow-${arrowKind})`}
                  />
                  {!dim && (
                    <text
                      x={cx}
                      y={cy - 4}
                      textAnchor="middle"
                      className="select-none"
                      fill={color}
                      fontSize={10}
                      opacity={0.9}
                    >
                      {edgeLabel}
                    </text>
                  )}
                </g>
              )
            })}

            {ids.map((id) => {
              const p = positions.get(id)
              if (!p) return null
              const label = labelOf(graph, id)
              const type = graph.nodes[id]?.type ?? 'character'
              const isFocus = focusId === id
              const isRel = !focusId || related.has(id)
              const r = isFocus ? 16 : 13
              const fill =
                type === 'faction' || type === 'force'
                  ? '#2a3140'
                  : type === 'other'
                    ? '#2a2824'
                    : '#2c261c'
              const stroke = isFocus ? '#d4bc78' : isRel ? '#a89f8c' : '#4a453c'
              return (
                <g
                  key={id}
                  data-node="1"
                  transform={`translate(${p.x},${p.y})`}
                  className="cursor-grab active:cursor-grabbing"
                  opacity={isRel ? 1 : 0.2}
                  onPointerDown={(e) => onNodePointerDown(id, e)}
                  onPointerEnter={() => setHover(id)}
                  onPointerLeave={() => setHover((h) => (h === id ? null : h))}
                  onClick={(e) => {
                    e.stopPropagation()
                    setSelected(id)
                  }}
                >
                  <circle r={r + 4} fill={isFocus ? 'rgba(184,149,61,0.18)' : 'transparent'} />
                  <circle r={r} fill={fill} stroke={stroke} strokeWidth={isFocus ? 2.2 : 1.4} />
                  <circle r={3.2} fill={isFocus ? '#e8d48b' : '#cfc6b4'} opacity={0.95} />
                  <text
                    y={r + 14}
                    textAnchor="middle"
                    fill="#efe9dc"
                    fontSize={11}
                    fontWeight={isFocus ? 600 : 500}
                    className="select-none"
                    style={{ paintOrder: 'stroke', stroke: '#141210', strokeWidth: 3 }}
                  >
                    {label.length > 8 ? label.slice(0, 8) + '…' : label}
                  </text>
                </g>
              )
            })}
          </g>
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-paper-line px-3 py-2">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-ink-400">
          {Object.entries(KIND_LABEL).map(([k, lab]) => {
            if (!edges.some((e) => (e.kind || 'other') === k)) return null
            return (
              <span key={k} className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-0.5 w-3 rounded"
                  style={{ background: KIND_COLOR[k] }}
                />
                {lab}
              </span>
            )
          })}
          <span className="text-ink-500">滚轮缩放 · 空白拖移 · 节点可拖</span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-ink-400">
          {selected && (
            <span className="text-ink-200">
              选中：{labelOf(graph, selected)}
              <span className="ml-1 font-mono text-ink-500">{selected}</span>
            </span>
          )}
          <button
            type="button"
            className="btn-ghost h-7 px-2"
            title="复位缩放与平移"
            onClick={resetView}
          >
            复位视图
          </button>
          <button
            type="button"
            className="btn-ghost h-7 px-2"
            onClick={() => setLayoutKey((k) => k + 1)}
          >
            重新排布
          </button>
        </div>
      </div>

      {selected && (
        <div className="max-h-28 overflow-auto border-t border-paper-line px-3 py-2 text-[11px] text-ink-300">
          <div className="mb-1 text-ink-400">与「{labelOf(graph, selected)}」相关（当前层）</div>
          <ul className="space-y-0.5">
            {edges
              .filter((e) => e.from === selected || e.to === selected)
              .map((e, i) => {
                const other = e.from === selected ? e.to : e.from
                const dir = e.from === selected ? '→' : '←'
                const primary = isPrimaryKind(e.kind || 'other')
                return (
                  <li key={e.id ?? i}>
                    <button
                      type="button"
                      className="hover:text-accent-soft"
                      onClick={() => setSelected(other)}
                    >
                      <span
                        className={`mr-1 rounded px-1 text-[10px] ${
                          primary
                            ? 'bg-accent/15 text-accent-soft'
                            : 'bg-white/[0.06] text-ink-400'
                        }`}
                      >
                        {primary ? '主' : '辅'}
                      </span>
                      {dir} {labelOf(graph, other)}
                      <span className="ml-1.5 text-ink-500">
                        {e.label || KIND_LABEL[e.kind] || e.kind}
                        {e.status && e.status !== 'active'
                          ? ` · ${STATUS_LABEL[e.status] ?? e.status}`
                          : ''}
                      </span>
                    </button>
                  </li>
                )
              })}
            {!edges.some((e) => e.from === selected || e.to === selected) && (
              <li className="text-ink-500">无连边（孤立点）</li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}

function EdgeListPanel({
  graph,
  edges,
  title
}: {
  graph: RelGraph
  edges: RelEdge[]
  title: string
}) {
  // 按 kind 分组，方便扫（hooks 必须在 early return 前）
  const groups = useMemo(() => {
    const m = new Map<string, RelEdge[]>()
    for (const e of edges) {
      const k = e.kind || 'other'
      const list = m.get(k) ?? []
      list.push(e)
      m.set(k, list)
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [edges])

  if (!edges.length) {
    return (
      <div className="rounded-lg border border-paper-line bg-paper px-3 py-4 text-center text-[12px] text-ink-500">
        {title}：暂无
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-lg border border-paper-line bg-paper">
      <div className="border-b border-paper-line px-3 py-2 text-[11px] font-medium tracking-wide text-ink-300">
        {title}
        <span className="ml-1.5 font-normal text-ink-500">{edges.length}</span>
      </div>
      <div className="max-h-[42vh] overflow-auto px-2 py-1.5">
        {groups.map(([kind, list]) => (
          <div key={kind} className="mb-2">
            <div className="sticky top-0 z-[1] flex items-center gap-1.5 bg-paper px-1 py-1 text-[10px] text-ink-400">
              <span
                className="inline-block h-0.5 w-3 rounded"
                style={{ background: KIND_COLOR[kind] ?? KIND_COLOR.other }}
              />
              {KIND_LABEL[kind] ?? kind}
              <span className="text-ink-500">({list.length})</span>
            </div>
            <ul className="space-y-0.5">
              {list.map((e, i) => (
                <li
                  key={e.id ?? `${e.from}-${e.to}-${i}`}
                  className="rounded px-1.5 py-1 text-[11.5px] text-ink-200 hover:bg-white/[0.03]"
                >
                  <span className="text-ink-100">{labelOf(graph, e.from)}</span>
                  <span className="mx-1 text-ink-500">→</span>
                  <span className="text-ink-100">{labelOf(graph, e.to)}</span>
                  {e.label && e.label !== KIND_LABEL[kind] && (
                    <span className="ml-1.5 text-ink-500">{e.label}</span>
                  )}
                  {e.status && e.status !== 'active' && (
                    <span className="ml-1.5 text-ink-500">
                      {STATUS_LABEL[e.status] ?? e.status}
                    </span>
                  )}
                  {e.sinceChapter && (
                    <span className="ml-1.5 font-mono text-[10px] text-ink-500">
                      @{e.sinceChapter}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}

export function GenealogyPage() {
  const project = useAppStore((s) => s.project)
  const page = useAppStore((s) => s.page)
  const openFile = useAppStore((s) => s.openFile)
  const setPage = useAppStore((s) => s.setPage)
  const isMobile = useIsMobile()
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false)

  const [relYaml, setRelYaml] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  // 默认全书：主+辅+含历史断/隐，不默认切片
  const [layer, setLayer] = useState<LayerMode>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  /** null = 不限 kind；非空 = 仅这些 kind */
  const [kindFilter, setKindFilter] = useState<Set<string> | null>(null)
  const [viewMode, setViewMode] = useState<'graph' | 'list'>('graph')

  const graph = useMemo(() => parseRelationGraph(relYaml), [relYaml])

  const reload = async () => {
    if (!project) return
    try {
      try {
        setRelYaml(await window.api.project.readFile('state/relation_graph.yaml'))
      } catch {
        setRelYaml('')
      }
      setErr(null)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  useEffect(() => {
    void reload()
  }, [project, page, tick])

  useEffect(() => {
    if (page !== 'genealogy') return
    const off = window.api.agent.onEvent((ev: AgentEvent) => {
      if (ev.type === 'file_changed' || ev.type === 'done') setTick((t) => t + 1)
    })
    return off
  }, [page])

  useEffect(() => {
    if (!isMobile) return
    const onBack = (e: Event) => {
      if (mobilePanelOpen) {
        e.preventDefault()
        setMobilePanelOpen(false)
      }
    }
    window.addEventListener('xxs-android-back', onBack)
    return () => window.removeEventListener('xxs-android-back', onBack)
  }, [isMobile, mobilePanelOpen])

  const allEdges = useMemo(
    () => (Array.isArray(graph.edges) ? graph.edges : []).filter((e) => e.from && e.to),
    [graph.edges]
  )

  const primaryEdges = useMemo(
    () => allEdges.filter((e) => isPrimaryKind(e.kind || 'other')),
    [allEdges]
  )
  const auxEdges = useMemo(
    () => allEdges.filter((e) => !isPrimaryKind(e.kind || 'other')),
    [allEdges]
  )

  const visibleEdges = useMemo(
    () => filterEdges(allEdges, layer, statusFilter, kindFilter),
    [allEdges, layer, statusFilter, kindFilter]
  )

  const nodeCount = useMemo(() => {
    const ids = new Set<string>(Object.keys(graph.nodes))
    for (const e of allEdges) {
      if (e.from) ids.add(e.from)
      if (e.to) ids.add(e.to)
    }
    return ids.size
  }, [graph.nodes, allEdges])

  const isFullBookView =
    layer === 'all' && statusFilter === 'all' && !kindFilter

  const kindsInLayer = useMemo(() => {
    const base =
      layer === 'primary' ? primaryEdges : layer === 'aux' ? auxEdges : allEdges
    const set = new Set<string>()
    for (const e of base) set.add(e.kind || 'other')
    return [...set].sort()
  }, [layer, primaryEdges, auxEdges, allEdges])

  const toggleKind = (k: string) => {
    setKindFilter((prev) => {
      if (!prev || prev.size === 0) {
        // 从「全部」→ 只留这一种
        return new Set([k])
      }
      const next = new Set(prev)
      if (next.has(k)) {
        next.delete(k)
        return next.size === 0 ? null : next
      }
      next.add(k)
      // 若已选满当前层全部 kind，视为「不限」
      if (next.size >= kindsInLayer.length && kindsInLayer.every((x) => next.has(x))) {
        return null
      }
      return next
    })
  }

  // 切主/辅层时清 kind 筛选，避免残留空集
  useEffect(() => {
    setKindFilter(null)
  }, [layer])

  if (!project) {
    return <div className="p-8 text-[13px] text-ink-300">请先打开书稿</div>
  }

  const empty = !Object.keys(graph.nodes).length && !allEdges.length
  const yamlMissing = !relYaml || relYaml.startsWith('（')

  return (
    <div className="flex h-full min-h-0 flex-col bg-ink-950">
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-paper-line bg-paper px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-ink-50">全书关系网</h2>
          <p className="mt-0.5 text-[11px] text-ink-400">
            权威源 state/relation_graph.yaml · 全书累计节点与边（非单章切片）
            {graph.updatedAt
              ? ` · ${graph.updatedAt.slice(0, 19).replace('T', ' ')}`
              : ''}
            {` · ${nodeCount} 人/势力 · ${allEdges.length} 条关系（主 ${primaryEdges.length} / 辅 ${auxEdges.length}）`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {isMobile && !empty && (
            <button
              type="button"
              className="btn-soft min-h-10"
              onClick={() => setMobilePanelOpen(true)}
            >
              关系速查
            </button>
          )}
          <button type="button" className="btn-soft min-h-10" onClick={() => setTick((t) => t + 1)}>
            刷新
          </button>
          <button
            type="button"
            className="btn-soft min-h-10"
            disabled={yamlMissing}
            onClick={() => {
              setPage('workspace')
              void openFile('state/relation_graph.yaml')
            }}
          >
            打开 YAML
          </button>
        </div>
      </div>

      {err && <p className="px-4 py-2 text-[13px] text-red-300">{err}</p>}

      {empty ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-[12.5px] leading-relaxed text-ink-300">
          <div className="mb-3 flex max-w-[200px] items-center justify-center gap-6 opacity-50">
            <span className="h-3 w-3 rounded-full bg-ink-300" />
            <span className="h-px w-16 bg-ink-400" />
            <span className="h-3 w-3 rounded-full bg-ink-300" />
          </div>
          <p>还没有节点和连线。</p>
          <p className="mt-1.5 text-ink-400">
            对话说「登记男女主为恋人」或让 Agent 用 upsert_relation / CHANGES.relation_change
            写入。
          </p>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px]">
          {/* 主画布 */}
          <div className="flex min-h-0 flex-col border-r border-paper-line">
            {/* 图层 + 筛选 */}
            <div className="flex flex-wrap items-center gap-2 border-b border-paper-line bg-paper/80 px-3 py-2">
              <div className="flex items-center gap-0.5 rounded-lg bg-ink-950/50 p-0.5">
                {(
                  [
                    ['all', '全书', allEdges.length],
                    ['primary', '主关系', primaryEdges.length],
                    ['aux', '辅关系', auxEdges.length]
                  ] as const
                ).map(([id, lab, n]) => (
                  <button
                    key={id}
                    type="button"
                    className={layer === id ? 'nav-tab-active' : 'nav-tab'}
                    onClick={() => setLayer(id)}
                  >
                    {lab}
                    <span className="ml-1 opacity-60">{n}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-0.5 rounded-lg bg-ink-950/50 p-0.5">
                <button
                  type="button"
                  className={viewMode === 'graph' ? 'nav-tab-active' : 'nav-tab'}
                  onClick={() => setViewMode('graph')}
                >
                  图
                </button>
                <button
                  type="button"
                  className={viewMode === 'list' ? 'nav-tab-active' : 'nav-tab'}
                  onClick={() => setViewMode('list')}
                >
                  列表
                </button>
              </div>

              <button
                type="button"
                className={`h-7 rounded-md px-2 text-[11px] ${
                  statusFilter === 'all'
                    ? 'bg-accent/15 text-accent-soft'
                    : 'text-ink-400 hover:bg-white/[0.05]'
                }`}
                onClick={() =>
                  setStatusFilter((s) => (s === 'all' ? 'active_only' : 'all'))
                }
                title="全书视图默认含已断/隐藏；可切到仅当前生效"
              >
                {statusFilter === 'all' ? '含断/隐（全书）' : '仅当前生效'}
              </button>

              {!isFullBookView && (
                <button
                  type="button"
                  className="h-7 rounded-md px-2 text-[11px] text-accent-soft hover:bg-accent/10"
                  onClick={() => {
                    setLayer('all')
                    setStatusFilter('all')
                    setKindFilter(null)
                  }}
                >
                  还原全书
                </button>
              )}

              <span className="text-[11px] text-ink-500">
                {isFullBookView
                  ? `全书 ${allEdges.length} 线 · ${nodeCount} 点`
                  : `筛选后 ${visibleEdges.length} 线 / 全书 ${allEdges.length}`}
              </span>
            </div>

            {/* kind chips：只显示当前层有的类型 */}
            {kindsInLayer.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-b border-paper-line px-3 py-2">
                <button
                  type="button"
                  className={`rounded-full px-2 py-0.5 text-[11px] ${
                    !kindFilter
                      ? 'bg-accent/15 text-accent-soft'
                      : 'bg-white/[0.04] text-ink-400 hover:text-ink-100'
                  }`}
                  onClick={() => setKindFilter(null)}
                >
                  全部类型
                </button>
                {kindsInLayer.map((k) => {
                  const on = !kindFilter || kindFilter.has(k)
                  const exclusive = kindFilter != null && kindFilter.has(k)
                  return (
                    <button
                      key={k}
                      type="button"
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
                        exclusive || (!kindFilter && on)
                          ? 'bg-white/[0.08] text-ink-100'
                          : kindFilter && !kindFilter.has(k)
                            ? 'bg-white/[0.02] text-ink-500'
                            : 'bg-white/[0.04] text-ink-300'
                      }`}
                      onClick={() => toggleKind(k)}
                    >
                      <span
                        className="inline-block h-1.5 w-1.5 rounded-full"
                        style={{ background: KIND_COLOR[k] ?? KIND_COLOR.other }}
                      />
                      {KIND_LABEL[k] ?? k}
                    </button>
                  )
                })}
              </div>
            )}

            <div className="min-h-0 flex-1">
              {viewMode === 'graph' ? (
                <RelationGraphCanvas
                  graph={graph}
                  edges={visibleEdges}
                  markerPrefix={`g-${layer}`}
                  // 全书视图始终挂上已登记但暂无边的人物
                  includeIsolated={layer === 'all' || (layer === 'primary' && !kindFilter)}
                />
              ) : (
                <div className="h-full overflow-auto p-3">
                  <EdgeListPanel
                    graph={graph}
                    edges={visibleEdges}
                    title={
                      layer === 'all'
                        ? '全书关系列表'
                        : layer === 'primary'
                          ? '主关系列表'
                          : '辅关系列表'
                    }
                  />
                </div>
              )}
            </div>
          </div>

          {/* 右侧：主辅分列速查；图默认是全书。手机用 bottom sheet */}
          <aside
            className={`flex min-h-0 flex-col gap-3 overflow-auto bg-ink-950/40 p-3 ${
              isMobile
                ? mobilePanelOpen
                  ? 'fixed inset-x-0 bottom-0 z-40 max-h-[70vh] rounded-t-2xl border-t border-paper-line shadow-2xl'
                  : 'hidden'
                : ''
            }`}
          >
            {isMobile && (
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-ink-100">关系速查</span>
                <button
                  type="button"
                  className="btn-ghost min-h-10 px-3"
                  onClick={() => setMobilePanelOpen(false)}
                >
                  关闭
                </button>
              </div>
            )}
            <div className="rounded-lg border border-accent/20 bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-300">
              <div className="font-medium text-ink-100">全书网</div>
              <div className="mt-0.5 text-ink-400">
                {nodeCount} 节点 · {allEdges.length} 边 · 主 {primaryEdges.length} · 辅{' '}
                {auxEdges.length}
              </div>
              <div className="mt-1 text-[10px] text-ink-500">
                写章 pack 只给 Agent 切片；本页读完整 yaml，随 commit 累积整本书。
              </div>
            </div>
            <EdgeListPanel graph={graph} edges={primaryEdges} title="主关系速查" />
            <EdgeListPanel graph={graph} edges={auxEdges} title="辅关系速查" />
            <p className="px-1 text-[10px] leading-relaxed text-ink-500">
              默认显示全书。主/辅只是筛选，不会丢掉磁盘上的其它关系。
            </p>
          </aside>
          {isMobile && mobilePanelOpen && (
            <button
              type="button"
              className="fixed inset-0 z-30 bg-black/40"
              aria-label="关闭速查"
              onClick={() => setMobilePanelOpen(false)}
            />
          )}
        </div>
      )}
    </div>
  )
}