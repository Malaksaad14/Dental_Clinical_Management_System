import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react'
import '../imagingWorkspace.css'
import VoiceDictationButton from '../../components/VoiceDictationButton'
import { api, messageFromError } from '../../api/client'
import { applyFilters, applyWindow, hasFilters, NO_FILTERS, type FilterSettings } from './imageFilters'
import { fetchPixelImage, type PixelImage } from './pixelApi'
import {
  annotationLabel, DEFAULT_VIEW, makeTransform, sameView,
  type AnnotationKind, type Transform, type ViewState,
} from './viewMath'

export interface Overlay {
  id: number | string
  bbox: number[]            // [x1, y1, x2, y2] in image pixels
  color: string
  label?: string
}

export interface Annotation {
  id: number
  study_id: number
  kind: AnnotationKind
  data: Record<string, number>
  text: string | null
  created_at: string
}

type Tool = 'select' | 'wl' | 'pan' | 'zoom' | 'length' | 'rect' | 'ellipse' | 'arrow' | 'text'
type ShapeKind = 'length' | 'rect' | 'ellipse' | 'arrow'

interface Draft { kind: ShapeKind; x1: number; y1: number; x2: number; y2: number }
interface DragState { tool: Tool; sx: number; sy: number; view0: ViewState; wc0: number; ww0: number }

interface Props {
  studyId: number
  canAnnotate: boolean
  enableVoice?: boolean
  overlays?: Overlay[]
  selectedOverlay?: number | string | null
  onSelectOverlay?: (id: number | string) => void
  externalView?: ViewState | null
  onViewChange?: (view: ViewState) => void
  onSnapshotSaved?: () => void
  height?: number
}

const SHAPE_TOOLS: ShapeKind[] = ['length', 'rect', 'ellipse', 'arrow']
const COLORS: Record<string, string> = { length: '#facc15', rect: '#22d3ee', ellipse: '#a78bfa', arrow: '#f472b6', text: '#ffffff' }

const btn = (active = false): CSSProperties => ({
  padding: '7px 10px', borderRadius: 7, cursor: 'pointer', fontSize: 12,
  border: `1px solid ${active ? '#0f9086' : '#d9e7eb'}`,
  background: active ? '#0f9086' : '#fff', color: active ? '#fff' : '#355667',
})


const TOOL_META: Record<Tool, { label: string; hint: string }> = {
  wl: { label: 'Window / level', hint: 'Drag on the image to adjust brightness and contrast.' },
  pan: { label: 'Pan', hint: 'Drag the image to reposition it inside the viewport.' },
  zoom: { label: 'Zoom', hint: 'Drag vertically or use the mouse wheel to zoom in and out.' },
  select: { label: 'Select finding', hint: 'Click a highlighted overlay to focus that finding.' },
  length: { label: 'Measure', hint: 'Draw a measurement line directly over the image.' },
  rect: { label: 'Rectangle', hint: 'Draw a rectangular annotation around an area of interest.' },
  ellipse: { label: 'Ellipse', hint: 'Draw an elliptical annotation around an area of interest.' },
  arrow: { label: 'Arrow', hint: 'Place an arrow to point at a notable structure.' },
  text: { label: 'Text', hint: 'Click the image and type a short text annotation.' },
}

function ViewerIcon({ name }: { name: string }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (name) {
    case 'wl':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19V5" {...common} /><path d="M19 19V5" {...common} /><path d="M9 17V7" {...common} /><path d="M15 15V9" {...common} /></svg>
    case 'pan':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M3 12h18" {...common} /><path d="m12 3-2 2m2-2 2 2m0 14-2 2m2-2 2 2M3 12l2-2m-2 2 2 2m14 0 2-2m-2 2 2 2" {...common} /></svg>
    case 'zoom':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="5.5" {...common} /><path d="M14.5 14.5 20 20" {...common} /><path d="M10 7.5v5M7.5 10h5" {...common} /></svg>
    case 'select':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6M4 4v6M20 4h-6M20 4v6M4 20h6M4 20v-6M20 20h-6M20 20v-6" {...common} /></svg>
    case 'length':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 18 19 6" {...common} /><path d="m5 15-2 3 3 2M16 5l3-2 2 3" {...common} /></svg>
    case 'rect':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="6" width="14" height="12" rx="1.5" {...common} /></svg>
    case 'ellipse':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="12" rx="7" ry="5" {...common} /></svg>
    case 'arrow':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 17 18 7" {...common} /><path d="M12 7h6v6" {...common} /></svg>
    case 'text':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14M12 6v12" {...common} /><path d="M9 18h6" {...common} /></svg>
    case 'rotateLeft':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7H4V3" {...common} /><path d="M5 8a8 8 0 1 1-1 8" {...common} /></svg>
    case 'rotateRight':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 7h4V3" {...common} /><path d="M19 8a8 8 0 1 0 1 8" {...common} /></svg>
    case 'flipH':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16" {...common} /><path d="M9 7 5 12l4 5V7Zm6 0v10l4-5-4-5Z" {...common} /></svg>
    case 'flipV':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16" {...common} /><path d="m7 9 5-4 5 4H7Zm0 6h10l-5 4-5-4Z" {...common} /></svg>
    case 'invert':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18V3Z" {...common} /><path d="M12 3a9 9 0 0 1 0 18" {...common} /></svg>
    case 'reset':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2-4.9" {...common} /><path d="M5 4v4h4" {...common} /></svg>
    default:
      return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6" {...common} /></svg>
  }
}

function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  ctx.font = '13px sans-serif'
  const w = ctx.measureText(text).width + 8
  ctx.fillStyle = 'rgba(0,0,0,0.7)'
  ctx.fillRect(x, y - 15, w, 20)
  ctx.fillStyle = color
  ctx.fillText(text, x + 4, y)
}

function drawShape(
  ctx: CanvasRenderingContext2D, tf: Transform, kind: AnnotationKind, d: Record<string, number>,
  text: string | null, spacing: number[] | null, color: string, lineWidth: number,
) {
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  if (kind === 'text') {
    const [sx, sy] = tf.toScreen(d.x, d.y)
    drawLabel(ctx, text ?? '', sx, sy, color)
    return
  }
  if (kind === 'note') return
  const [ax, ay] = tf.toScreen(d.x1, d.y1)
  const [bx, by] = tf.toScreen(d.x2, d.y2)
  if (kind === 'length' || kind === 'arrow') {
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke()
    const ang = Math.atan2(by - ay, bx - ax)
    if (kind === 'arrow') {
      for (const s of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(bx, by)
        ctx.lineTo(bx - 14 * Math.cos(ang + s * 0.45), by - 14 * Math.sin(ang + s * 0.45)); ctx.stroke()
      }
    } else {
      for (const [px, py] of [[ax, ay], [bx, by]]) {
        ctx.beginPath()
        ctx.moveTo(px - 5 * Math.sin(ang), py + 5 * Math.cos(ang))
        ctx.lineTo(px + 5 * Math.sin(ang), py - 5 * Math.cos(ang)); ctx.stroke()
      }
      drawLabel(ctx, annotationLabel('length', d, null, spacing), (ax + bx) / 2 + 6, (ay + by) / 2 - 6, color)
    }
    return
  }
  ctx.beginPath()
  if (kind === 'rect') {
    const pts = [tf.toScreen(d.x1, d.y1), tf.toScreen(d.x2, d.y1), tf.toScreen(d.x2, d.y2), tf.toScreen(d.x1, d.y2)]
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
    ctx.closePath()
  } else {
    const cx = (d.x1 + d.x2) / 2, cy = (d.y1 + d.y2) / 2
    const rx = Math.abs(d.x2 - d.x1) / 2, ry = Math.abs(d.y2 - d.y1) / 2
    for (let i = 0; i <= 48; i++) {
      const t = (i / 48) * Math.PI * 2
      const [x, y] = tf.toScreen(cx + rx * Math.cos(t), cy + ry * Math.sin(t))
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
    }
  }
  ctx.stroke()
  drawLabel(ctx, annotationLabel(kind, d, null, spacing), ax + 4, ay - 6, color)
}

export default function ImageViewer({
  studyId, canAnnotate, enableVoice = false, overlays = [], selectedOverlay = null, onSelectOverlay,
  externalView = null, onViewChange, onSnapshotSaved, height = 560,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const baseRef = useRef<HTMLCanvasElement | null>(null)
  const dragRef = useRef<DragState | null>(null)

  const [size, setSize] = useState({ w: 800, h: height })
  const [pix, setPix] = useState<PixelImage | null>(null)
  const [error, setError] = useState('')
  const [wc, setWc] = useState(127)
  const [ww, setWw] = useState(255)
  const [invert, setInvert] = useState(false)
  const [filters, setFilters] = useState<FilterSettings>(NO_FILTERS)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const [view, setView] = useState<ViewState>(DEFAULT_VIEW)
  const [tool, setTool] = useState<Tool>(canAnnotate ? 'select' : 'wl')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [anns, setAnns] = useState<Annotation[]>([])
  const [selectedAnn, setSelectedAnn] = useState<number | null>(null)
  const [textPos, setTextPos] = useState<{ sx: number; sy: number; ix: number; iy: number; value: string } | null>(null)
  const [note, setNote] = useState('')
  const [snapNote, setSnapNote] = useState('')
  const [message, setMessage] = useState('')
  const [cursor, setCursor] = useState('')

  const spacing = pix?.meta.pixel_spacing ?? null

  // ---------- load ----------
  useEffect(() => {
    let cancelled = false
    setPix(null); setError(''); setDraft(null); setSelectedAnn(null)
    fetchPixelImage(studyId).then((p) => {
      if (cancelled) return
      setPix(p)
      setWc(p.meta.window_center); setWw(p.meta.window_width)
      setView(DEFAULT_VIEW); setInvert(false); setFilters(NO_FILTERS)
    }).catch((e) => { if (!cancelled) setError(messageFromError(e)) })
    return () => { cancelled = true }
  }, [studyId])

  useEffect(() => {
    if (!canAnnotate) { setAnns([]); return }
    let cancelled = false
    api.get<Annotation[]>(`/api/v1/imaging/studies/${studyId}/annotations`)
      .then(({ data }) => { if (!cancelled) setAnns(data) })
      .catch((e) => { if (!cancelled) setError(messageFromError(e)) })
    return () => { cancelled = true }
  }, [studyId, canAnnotate])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: Math.max(300, Math.floor(el.clientWidth)), h: height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [height])

  // keep two viewers in step when comparison mode asks for it
  useEffect(() => {
    if (externalView && !sameView(externalView, view)) setView(externalView)
  }, [externalView]) // eslint-disable-line react-hooks/exhaustive-deps

  function updateView(next: ViewState) {
    setView(next)
    onViewChange?.(next)
  }

  // ---------- window / level + filters -> base canvas ----------
  useEffect(() => {
    if (!pix) return
    const filtered = hasFilters(filters)
    setBusy(filtered)
    const timer = window.setTimeout(() => {
      const { width: w, height: h } = pix.meta
      const gray = applyWindow(pix.data, pix.meta.offset, wc, ww, invert)
      const out = filtered ? applyFilters(gray, w, h, filters) : gray
      let base = baseRef.current
      if (!base) { base = document.createElement('canvas'); baseRef.current = base }
      base.width = w; base.height = h
      const bctx = base.getContext('2d')
      if (!bctx) return
      const img = bctx.createImageData(w, h)
      const d = img.data
      for (let i = 0, j = 0; i < out.length; i++, j += 4) {
        const v = out[i]
        d[j] = v; d[j + 1] = v; d[j + 2] = v; d[j + 3] = 255
      }
      bctx.putImageData(img, 0, 0)
      setBusy(false)
      setVersion((n) => n + 1)
    }, filtered ? 150 : 0)
    return () => window.clearTimeout(timer)
  }, [pix, wc, ww, invert, filters])

  const tf = useMemo(
    () => (pix ? makeTransform(view, size.w, size.h, pix.meta.width, pix.meta.height) : null),
    [view, size, pix],
  )

  // ---------- draw ----------
  useEffect(() => {
    const canvas = canvasRef.current
    const base = baseRef.current
    if (!canvas || !tf || !pix || !base || version === 0) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.save()
    ctx.translate(size.w / 2 + view.panX, size.h / 2 + view.panY)
    ctx.rotate(tf.theta)
    ctx.scale(tf.fx * tf.scale, tf.fy * tf.scale)
    ctx.translate(-pix.meta.width / 2, -pix.meta.height / 2)
    ctx.imageSmoothingEnabled = tf.scale < 3
    ctx.drawImage(base, 0, 0)
    ctx.restore()

    for (const o of overlays) {
      const [x1, y1, x2, y2] = o.bbox
      const pts = [tf.toScreen(x1, y1), tf.toScreen(x2, y1), tf.toScreen(x2, y2), tf.toScreen(x1, y2)]
      ctx.strokeStyle = o.color
      ctx.lineWidth = o.id === selectedOverlay ? 3.5 : 2
      ctx.beginPath()
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
      ctx.closePath(); ctx.stroke()
      if (o.label) drawLabel(ctx, o.label, pts[0][0], pts[0][1] - 4, o.color)
    }
    if (canAnnotate) {
      for (const a of anns) {
        if (a.kind === 'note') continue
        drawShape(ctx, tf, a.kind, a.data, a.text, spacing, COLORS[a.kind] ?? '#fff', a.id === selectedAnn ? 4 : 2)
      }
      if (draft) drawShape(ctx, tf, draft.kind, draft as unknown as Record<string, number>, null, spacing, COLORS[draft.kind], 2)
    }
  }, [version, tf, size, view, overlays, selectedOverlay, anns, selectedAnn, draft, canAnnotate, spacing, pix])

  // wheel zoom around the cursor (needs a non-passive listener)
  useEffect(() => {
    const el = canvasRef.current
    if (!el || !pix) return
    const handler = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const mx = e.clientX - r.left
      const my = e.clientY - r.top
      const cur = makeTransform(view, size.w, size.h, pix.meta.width, pix.meta.height)
      const [ix, iy] = cur.toImage(mx, my)
      const zoom = Math.min(40, Math.max(0.2, view.zoom * Math.exp(-e.deltaY * 0.0015)))
      const t0 = makeTransform({ ...view, zoom, panX: 0, panY: 0 }, size.w, size.h, pix.meta.width, pix.meta.height)
      const [sx0, sy0] = t0.toScreen(ix, iy)
      updateView({ ...view, zoom, panX: mx - sx0, panY: my - sy0 })
    }
    el.addEventListener('wheel', handler, { passive: false })
    return () => el.removeEventListener('wheel', handler)
  }) // re-attached every render so it always sees the latest view

  // ---------- pointer interaction ----------
  function local(e: RPointerEvent<HTMLCanvasElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }

  function pickOverlay(ix: number, iy: number) {
    let best: Overlay | null = null
    let bestArea = Infinity
    for (const o of overlays) {
      const [x1, y1, x2, y2] = o.bbox
      if (ix >= x1 && ix <= x2 && iy >= y1 && iy <= y2) {
        const area = (x2 - x1) * (y2 - y1)
        if (area < bestArea) { best = o; bestArea = area }
      }
    }
    if (best) onSelectOverlay?.(best.id)
  }

  function onDown(e: RPointerEvent<HTMLCanvasElement>) {
    if (!pix || !tf || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const [sx, sy] = local(e)
    const [ix, iy] = tf.toImage(sx, sy)
    if (tool === 'select') { pickOverlay(ix, iy); return }
    if (tool === 'text') { setTextPos({ sx, sy, ix, iy, value: '' }); return }
    dragRef.current = { tool, sx, sy, view0: view, wc0: wc, ww0: ww }
    if ((SHAPE_TOOLS as string[]).includes(tool)) setDraft({ kind: tool as ShapeKind, x1: ix, y1: iy, x2: ix, y2: iy })
  }

  function onMove(e: RPointerEvent<HTMLCanvasElement>) {
    if (!pix || !tf) return
    const [sx, sy] = local(e)
    const drag = dragRef.current
    if (!drag) {
      const [ix, iy] = tf.toImage(sx, sy)
      const x = Math.floor(ix), y = Math.floor(iy)
      if (x >= 0 && y >= 0 && x < pix.meta.width && y < pix.meta.height) {
        setCursor(`x ${x}, y ${y}, value ${pix.data[y * pix.meta.width + x] + pix.meta.offset}`)
      } else setCursor('')
      return
    }
    const dx = sx - drag.sx
    const dy = sy - drag.sy
    if (drag.tool === 'pan') {
      updateView({ ...drag.view0, panX: drag.view0.panX + dx, panY: drag.view0.panY + dy })
    } else if (drag.tool === 'zoom') {
      updateView({ ...drag.view0, zoom: Math.min(40, Math.max(0.2, drag.view0.zoom * Math.exp(-dy * 0.01))) })
    } else if (drag.tool === 'wl') {
      const sens = Math.max(0.5, (pix.meta.vmax - pix.meta.vmin) / 512)
      setWw(Math.max(1, drag.ww0 + dx * sens))
      setWc(drag.wc0 + dy * sens)
    } else {
      const [ix, iy] = tf.toImage(sx, sy)
      setDraft((d) => (d ? { ...d, x2: ix, y2: iy } : d))
    }
  }

  async function onUp(e: RPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag || !tf) return
    if (!(SHAPE_TOOLS as string[]).includes(drag.tool) || !draft) return
    const [sx, sy] = local(e)
    const done = draft
    setDraft(null)
    if (Math.hypot(sx - drag.sx, sy - drag.sy) < 5) return
    await createAnnotation(done.kind, { x1: done.x1, y1: done.y1, x2: done.x2, y2: done.y2 }, null)
  }

  async function createAnnotation(kind: AnnotationKind, data: Record<string, number>, text: string | null) {
    try {
      const { data: created } = await api.post<Annotation>(`/api/v1/imaging/studies/${studyId}/annotations`, { kind, data, text })
      setAnns((list) => [...list, created])
      setSelectedAnn(created.id)
      setError('')
    } catch (err) { setError(messageFromError(err)) }
  }

  async function removeAnnotation(id: number) {
    try {
      await api.delete(`/api/v1/imaging/annotations/${id}`)
      setAnns((list) => list.filter((a) => a.id !== id))
    } catch (err) { setError(messageFromError(err)) }
  }

  async function submitText() {
    if (!textPos || !textPos.value.trim()) { setTextPos(null); return }
    const p = textPos
    setTextPos(null)
    await createAnnotation('text', { x: p.ix, y: p.iy }, p.value.trim())
  }

  async function addNote() {
    if (!note.trim()) return
    await createAnnotation('note', {}, note.trim())
    setNote('')
  }

  async function saveSnapshot() {
    const canvas = canvasRef.current
    if (!canvas) return
    setMessage('')
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) { setError('Could not capture the image.'); return }
    const form = new FormData()
    form.append('file', blob, 'snapshot.png')
    form.append('note', snapNote)
    try {
      await api.post(`/api/v1/imaging/studies/${studyId}/snapshots`, form, { timeout: 60000 })
      setMessage('Annotated image saved to the patient record.')
      setSnapNote('')
      onSnapshotSaved?.()
    } catch (err) { setError(messageFromError(err)) }
  }

  // ---------- window presets ----------
  const meta = pix?.meta
  const presets: { name: string; c: number; w: number }[] = []
  if (meta) {
    presets.push({ name: 'Auto', c: meta.window_center, w: meta.window_width })
    presets.push({ name: 'Full range', c: (meta.vmin + meta.vmax) / 2, w: Math.max(meta.vmax - meta.vmin, 1) })
    if (meta.vmin <= -200) {
      presets.push({ name: 'Bone', c: 400, w: 1800 }, { name: 'Soft tissue', c: 40, w: 400 }, { name: 'Lung', c: -600, w: 1500 })
    }
  }

  const slider = (label: string, key: keyof FilterSettings) => (
    <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
      {label}
      <input type="range" min={0} max={3} step={key === 'denoise' ? 1 : 0.25} value={filters[key]}
        onChange={(e) => setFilters({ ...filters, [key]: Number(e.target.value) })} />
      <span style={{ width: 24 }}>{filters[key]}</span>
    </label>
  )

  const toolBtn = (t: Tool) => (
    <button
      key={t}
      type="button"
      className={`dc-icon-tool ${tool === t ? 'is-active' : ''}`}
      title={TOOL_META[t].label}
      aria-label={TOOL_META[t].label}
      onClick={() => { setTool(t); setTextPos(null) }}
    >
      <ViewerIcon name={t} />
      <span className="dc-sr-only">{TOOL_META[t].label}</span>
    </button>
  )

  const actionBtn = (name: string, label: string, active = false, onClick: () => void) => (
    <button
      type="button"
      className={`dc-icon-tool ${active ? 'is-active' : ''}`}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <ViewerIcon name={name} />
      <span className="dc-sr-only">{label}</span>
    </button>
  )

  const currentTool = TOOL_META[tool]

  return <div>
    <div className="dc-viewer-workspace">
      <aside className="dc-control-rail" aria-label="Viewer controls">
        <div className="dc-control-card">
          <div className="dc-control-group">
            <div className="dc-control-group-title">Navigate</div>
            <div className="dc-icon-grid">{toolBtn('wl')}{toolBtn('pan')}{toolBtn('zoom')}{overlays.length > 0 && toolBtn('select')}</div>
          </div>
          {canAnnotate && <div className="dc-control-group">
            <div className="dc-control-group-title">Annotate</div>
            <div className="dc-icon-grid">{toolBtn('length')}{toolBtn('rect')}{toolBtn('ellipse')}{toolBtn('arrow')}{toolBtn('text')}</div>
          </div>}
          <div className="dc-control-group">
            <div className="dc-control-group-title">View</div>
            <div className="dc-icon-grid">
              {actionBtn('rotateLeft', 'Rotate left', false, () => updateView({ ...view, rotation: (view.rotation + 270) % 360 }))}
              {actionBtn('rotateRight', 'Rotate right', false, () => updateView({ ...view, rotation: (view.rotation + 90) % 360 }))}
              {actionBtn('flipH', 'Flip horizontal', view.flipH, () => updateView({ ...view, flipH: !view.flipH }))}
              {actionBtn('flipV', 'Flip vertical', view.flipV, () => updateView({ ...view, flipV: !view.flipV }))}
              {actionBtn('invert', 'Invert colors', invert, () => setInvert(!invert))}
              {actionBtn('reset', 'Reset view', false, () => updateView(DEFAULT_VIEW))}
            </div>
          </div>
        </div>

        <div className="dc-active-tool-card">
          <div className="dc-active-tool-top">
            <span className="dc-active-tool-icon"><ViewerIcon name={tool} /></span>
            <div>
              <small>Current tool</small>
              <strong>{currentTool.label}</strong>
            </div>
          </div>
          <p>{currentTool.hint}</p>
        </div>
      </aside>

      <div className="dc-stage-column">
        <div ref={wrapRef} className="dc-canvas-stage" style={{ height }}>
          <span className="dc-canvas-label">DICOM VIEWER <span>•</span> GRAYSCALE</span>
          <div className="dc-stage-chip-row">
            <span className="dc-stage-chip">Wheel = zoom</span>
            <span className="dc-stage-chip">Drag = interact</span>
          </div>
          {!pix && !error && <p style={{ color: '#fff', padding: 24 }}>Loading image...</p>}
          <canvas ref={canvasRef} width={size.w} height={size.h}
            style={{ display: 'block', touchAction: 'none', cursor: tool === 'pan' ? 'grab' : tool === 'select' ? 'pointer' : 'crosshair' }}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
            onPointerLeave={() => setCursor('')} />
          {textPos && <div style={{ position: 'absolute', left: Math.max(8, Math.min(textPos.sx, size.w - 260)), top: Math.max(8, textPos.sy - 14), zIndex: 3, width: 250, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <input autoFocus value={textPos.value} placeholder="Type text, press Enter"
              onChange={(e) => setTextPos((prev) => prev ? { ...prev, value: e.target.value } : null)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submitText(); if (e.key === 'Escape') setTextPos(null) }}
              onBlur={(event) => { if (!enableVoice || !event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) void submitText() }}
              style={{ width: '100%', padding: '5px 7px', borderRadius: 6 }} />
            {enableVoice && <>
              <VoiceDictationButton label="DICOM text annotation" onAppend={(text) => setTextPos((prev) => prev ? { ...prev, value: [prev.value, text].filter(Boolean).join(' ') } : null)} />
              <button type="button" style={btn(true)} onClick={() => void submitText()}>Add annotation</button>
            </>}
          </div>}
        </div>

        <div className="dc-stage-footer">
          <div className="dc-canvas-meta">
            {meta ? `${meta.width} x ${meta.height} px` : ''} {meta?.modality ? `· ${meta.modality}` : ''} · zoom {Math.round(view.zoom * 100)}%
            · window {Math.round(wc)} / {Math.round(ww)} {cursor ? `· ${cursor}` : ''} {busy ? '· applying filters...' : ''}
            {!spacing && meta ? ' · no pixel spacing, measurements are in pixels' : ''}
          </div>
        </div>
      </div>
    </div>

    {error && <p className="error" role="alert">{error}</p>}

    <details className="dc-adjustment-panel">
      <summary>Image adjustments <span>Window presets, level, width & filters</span></summary>
      {meta && <div className="dc-adjustments-row">
      <span style={{ fontSize: 12 }}>Window presets:</span>
      {presets.map((p) => <button key={p.name} type="button" style={btn()} onClick={() => { setWc(p.c); setWw(p.w) }}>{p.name}</button>)}
      <label style={{ fontSize: 12 }}>Level
        <input type="range" min={meta.vmin} max={meta.vmax} value={Math.min(meta.vmax, Math.max(meta.vmin, wc))} onChange={(e) => setWc(Number(e.target.value))} />
      </label>
      <label style={{ fontSize: 12 }}>Width
        <input type="range" min={1} max={Math.max(meta.vmax - meta.vmin, 2)} value={Math.min(Math.max(meta.vmax - meta.vmin, 2), ww)} onChange={(e) => setWw(Number(e.target.value))} />
      </label>
    </div>}

    <div className="dc-adjustments-row">
      <span style={{ fontSize: 12 }}>Filters:</span>
      {slider('Sharpen', 'sharpen')}{slider('Smooth', 'smooth')}{slider('Noise reduction', 'denoise')}
      <button type="button" style={btn()} onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>
    </div>
    </details>

    {canAnnotate && <details className="dc-annotations-panel">
      <summary>Annotations, measurements & saved image <span>{anns.length} saved</span></summary>
      <div className="dc-annotations-body">
      {anns.length === 0 && <p style={{ fontSize: 13, opacity: 0.7 }}>Nothing yet. Pick a tool and draw on the image, or write a note below.</p>}
      {anns.map((a) => <div key={a.id} onClick={() => setSelectedAnn(a.id)} style={{
        display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, padding: '4px 6px', marginTop: 4,
        borderRadius: 6, background: a.id === selectedAnn ? '#ecfeff' : 'transparent', cursor: 'pointer' }}>
        <span><b>{a.kind}</b> {annotationLabel(a.kind, a.data, a.text, spacing)}</span>
        <button type="button" style={btn()} onClick={(e) => { e.stopPropagation(); void removeAnnotation(a.id) }}>Delete</button>
      </div>)}
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note about this study"
          style={{ flex: 1, padding: '4px 8px' }} />
        {enableVoice && <VoiceDictationButton label="DICOM study note" onAppend={(text) => setNote((prev) => [prev, text].filter(Boolean).join(' '))} />}
        <button type="button" style={btn()} onClick={() => void addNote()}>Add note</button>
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <input value={snapNote} onChange={(e) => setSnapNote(e.target.value)} placeholder="Comment for the saved image (optional)"
          style={{ flex: 1, padding: '4px 8px' }} />
        {enableVoice && <VoiceDictationButton label="DICOM snapshot comment" onAppend={(text) => setSnapNote((prev) => [prev, text].filter(Boolean).join(' '))} />}
        <button type="button" style={btn(true)} onClick={() => void saveSnapshot()}>Save annotated image to patient record</button>
      </div>
      {message && <p className="success" role="status" style={{ fontSize: 13 }}>{message}</p>}
      </div>
    </details>}
  </div>
}
