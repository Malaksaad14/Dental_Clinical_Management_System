import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { messageFromError } from '../../api/client'
import { fetchVolume, type VolumeMeta } from './pixelApi'
import {
  axialSlice, buildLut, clamp, coronalSlice, downsampleVolume, renderVolume, sagittalSlice, type Vol3,
} from './volumeTools'

const btn = (active = false): CSSProperties => ({
  padding: '4px 10px', borderRadius: 6, cursor: 'pointer', fontSize: 13,
  border: `1px solid ${active ? '#0f766e' : '#cbd5e1'}`,
  background: active ? '#0f766e' : '#fff', color: active ? '#fff' : '#0f172a',
})

type Plane = 'axial' | 'coronal' | 'sagittal'

function paintPlane(
  canvas: HTMLCanvasElement | null, data: Uint16Array, w: number, h: number,
  lut: Uint8ClampedArray, cross: [number, number],
) {
  if (!canvas) return
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const img = ctx.createImageData(w, h)
  const d = img.data
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    const v = lut[data[i]]
    d[j] = v; d[j + 1] = v; d[j + 2] = v; d[j + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  ctx.strokeStyle = '#22d3ee'
  ctx.lineWidth = Math.max(1, Math.round(Math.max(w, h) / 220))
  ctx.beginPath()
  ctx.moveTo(cross[0], 0); ctx.lineTo(cross[0], h)
  ctx.moveTo(0, cross[1]); ctx.lineTo(w, cross[1])
  ctx.stroke()
}

export default function VolumeViewer({ studyId }: { studyId: number }) {
  const axRef = useRef<HTMLCanvasElement>(null)
  const coRef = useRef<HTMLCanvasElement>(null)
  const saRef = useRef<HTMLCanvasElement>(null)
  const glRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null)

  const [meta, setMeta] = useState<VolumeMeta | null>(null)
  const [vol, setVol] = useState<Vol3 | null>(null)
  const [error, setError] = useState('')
  const [idx, setIdx] = useState({ i: 0, j: 0, k: 0 })
  const [wc, setWc] = useState(0)
  const [ww, setWw] = useState(1)
  const [mode, setMode] = useState<'surface' | 'mip'>('surface')
  const [threshold, setThreshold] = useState(0)
  const [yaw, setYaw] = useState(0.6)
  const [pitch, setPitch] = useState(0.25)
  const [dragging, setDragging] = useState(false)
  const [auto, setAuto] = useState(false)

  useEffect(() => {
    let cancelled = false
    setMeta(null); setVol(null); setError('')
    fetchVolume(studyId).then(({ meta: m, data }) => {
      if (cancelled) return
      const [sz, sy, sx] = m.spacing
      setMeta(m)
      setVol({ data, nx: m.cols, ny: m.rows, nz: m.depth, sx, sy, sz })
      setIdx({ i: Math.floor(m.cols / 2), j: Math.floor(m.rows / 2), k: Math.floor(m.depth / 2) })
      setWc(m.window_center); setWw(m.window_width)
      const range = m.vmax - m.vmin
      setThreshold(m.vmin < -200 ? clamp(300 - m.offset, 0, range) : Math.round(range * 0.45))
    }).catch((e) => { if (!cancelled) setError(messageFromError(e)) })
    return () => { cancelled = true }
  }, [studyId])

  const lut = useMemo(
    () => (meta ? buildLut(meta.vmax - meta.vmin, meta.offset, wc, ww) : null),
    [meta, wc, ww],
  )
  const small = useMemo(() => (vol ? downsampleVolume(vol, 112) : null), [vol])

  // ---------- MPR panels ----------
  useEffect(() => {
    if (!vol || !lut) return
    const { nx, ny, nz } = vol
    paintPlane(axRef.current, axialSlice(vol, idx.k), nx, ny, lut, [idx.i + 0.5, idx.j + 0.5])
    paintPlane(coRef.current, coronalSlice(vol, idx.j), nx, nz, lut, [idx.i + 0.5, nz - 1 - idx.k + 0.5])
    paintPlane(saRef.current, sagittalSlice(vol, idx.i), ny, nz, lut, [idx.j + 0.5, nz - 1 - idx.k + 0.5])
  }, [vol, lut, idx])

  // ---------- 3D ----------
  const renderSize = dragging || auto ? 112 : 192
  useEffect(() => {
    const canvas = glRef.current
    if (!small || !meta || !canvas) return
    const px = renderVolume(small, {
      yaw, pitch, mode, threshold, wcRaw: wc - meta.offset, wwRaw: ww,
    }, renderSize)
    canvas.width = renderSize
    canvas.height = renderSize
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const img = ctx.createImageData(renderSize, renderSize)
    img.data.set(px)
    ctx.putImageData(img, 0, 0)
  }, [small, meta, yaw, pitch, mode, threshold, wc, ww, renderSize])

  useEffect(() => {
    if (!auto || dragging) return
    const t = window.setInterval(() => setYaw((y) => y + 0.07), 90)
    return () => window.clearInterval(t)
  }, [auto, dragging])

  if (error) return <p className="error" role="alert">{error}</p>
  if (!vol || !meta || !lut) return <p>Loading volume...</p>

  const { nx, ny, nz, sx, sy, sz } = vol
  const longest = Math.max(nx * sx, ny * sy, nz * sz)
  const k = 300 / longest
  const css = (w: number, h: number): CSSProperties => ({ width: w * k, height: h * k, background: '#000', cursor: 'crosshair', borderRadius: 4 })

  function pick(e: RMouseEvent<HTMLCanvasElement>, plane: Plane) {
    const r = e.currentTarget.getBoundingClientRect()
    const fx = clamp((e.clientX - r.left) / r.width, 0, 0.9999)
    const fy = clamp((e.clientY - r.top) / r.height, 0, 0.9999)
    if (plane === 'axial') setIdx({ ...idx, i: Math.floor(fx * nx), j: Math.floor(fy * ny) })
    else if (plane === 'coronal') setIdx({ ...idx, i: Math.floor(fx * nx), k: nz - 1 - Math.floor(fy * nz) })
    else setIdx({ ...idx, j: Math.floor(fx * ny), k: nz - 1 - Math.floor(fy * nz) })
  }

  function down3d(e: RPointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { x: e.clientX, y: e.clientY, yaw, pitch }
    setDragging(true)
  }
  function move3d(e: RPointerEvent<HTMLCanvasElement>) {
    const d = dragRef.current
    if (!d) return
    setYaw(d.yaw + (e.clientX - d.x) * 0.012)
    setPitch(d.pitch + (e.clientY - d.y) * 0.012)
  }
  function up3d() { dragRef.current = null; setDragging(false) }

  const range = meta.vmax - meta.vmin
  const presets: { name: string; c: number; w: number }[] = [
    { name: 'Auto', c: meta.window_center, w: meta.window_width },
    { name: 'Full range', c: (meta.vmin + meta.vmax) / 2, w: Math.max(range, 1) },
  ]
  if (meta.vmin <= -200) presets.push({ name: 'Bone', c: 400, w: 1800 }, { name: 'Soft tissue', c: 40, w: 400 }, { name: 'Lung', c: -600, w: 1500 })

  const planeBox = (title: string, ref: React.RefObject<HTMLCanvasElement | null>, plane: Plane, w: number, h: number,
    value: number, max: number, onChange: (v: number) => void) => (
    <div>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{title} <span style={{ fontWeight: 400, opacity: 0.7 }}>({value + 1}/{max})</span></div>
      <canvas ref={ref} style={css(w, h)} onClick={(e) => pick(e, plane)} />
      <input type="range" min={0} max={max - 1} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: w * k, display: 'block' }} />
    </div>
  )

  return <div>
    <p style={{ fontSize: 13, opacity: 0.8 }}>
      {nx} x {ny} x {nz} voxels · voxel size {sx.toFixed(2)} x {sy.toFixed(2)} x {sz.toFixed(2)} mm.
      Click inside a view to move the crosshair; the other two views follow.
    </p>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
      <span style={{ fontSize: 12 }}>Window:</span>
      {presets.map((p) => <button key={p.name} type="button" style={btn()} onClick={() => { setWc(p.c); setWw(p.w) }}>{p.name}</button>)}
      <label style={{ fontSize: 12 }}>Level
        <input type="range" min={meta.vmin} max={meta.vmax} value={clamp(wc, meta.vmin, meta.vmax)} onChange={(e) => setWc(Number(e.target.value))} />
      </label>
      <label style={{ fontSize: 12 }}>Width
        <input type="range" min={1} max={Math.max(range, 2)} value={clamp(ww, 1, Math.max(range, 2))} onChange={(e) => setWw(Number(e.target.value))} />
      </label>
      <span style={{ fontSize: 12, opacity: 0.7 }}>{Math.round(wc)} / {Math.round(ww)}</span>
    </div>

    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
      {planeBox('Axial', axRef, 'axial', nx * sx, ny * sy, idx.k, nz, (v) => setIdx({ ...idx, k: v }))}
      {planeBox('Coronal', coRef, 'coronal', nx * sx, nz * sz, idx.j, ny, (v) => setIdx({ ...idx, j: v }))}
      {planeBox('Sagittal', saRef, 'sagittal', ny * sy, nz * sz, idx.i, nx, (v) => setIdx({ ...idx, i: v }))}
    </div>

    <h3 style={{ margin: '18px 0 6px' }}>3D volume rendering</h3>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
      <canvas ref={glRef} onPointerDown={down3d} onPointerMove={move3d} onPointerUp={up3d}
        style={{ width: 320, height: 320, background: '#080a10', borderRadius: 8, cursor: 'grab', touchAction: 'none' }} />
      <div style={{ display: 'grid', gap: 8, fontSize: 13, maxWidth: 320 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" style={btn(mode === 'surface')} onClick={() => setMode('surface')}>Surface</button>
          <button type="button" style={btn(mode === 'mip')} onClick={() => setMode('mip')}>Max intensity (MIP)</button>
          <button type="button" style={btn(auto)} onClick={() => setAuto(!auto)}>{auto ? 'Stop' : 'Auto-rotate'}</button>
        </div>
        {mode === 'surface' && <label>Surface threshold ({Math.round(threshold + meta.offset)})
          <input type="range" min={0} max={range} value={clamp(threshold, 0, range)} onChange={(e) => setThreshold(Number(e.target.value))} style={{ width: '100%' }} />
        </label>}
        <button type="button" style={btn()} onClick={() => { setYaw(0.6); setPitch(0.25) }}>Reset rotation</button>
        <span style={{ opacity: 0.7 }}>Drag the 3D view to rotate. Raise the threshold to show only denser structures such as bone and teeth.</span>
      </div>
    </div>
  </div>
}
