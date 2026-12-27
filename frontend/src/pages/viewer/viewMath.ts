// Pure geometry + measurement helpers for the 2D viewer.

export interface ViewState {
  zoom: number
  panX: number
  panY: number
  rotation: number   // 0, 90, 180, 270
  flipH: boolean
  flipV: boolean
}

export const DEFAULT_VIEW: ViewState = { zoom: 1, panX: 0, panY: 0, rotation: 0, flipH: false, flipV: false }

export type Point = [number, number]

export interface Transform {
  toScreen: (x: number, y: number) => Point
  toImage: (sx: number, sy: number) => Point
  scale: number
  theta: number
  fx: number
  fy: number
}

/** Image <-> canvas mapping for the current zoom / pan / rotation / flip. */
export function makeTransform(view: ViewState, cw: number, ch: number, iw: number, ih: number): Transform {
  const rot90 = Math.abs(view.rotation % 180) === 90
  const ew = rot90 ? ih : iw
  const eh = rot90 ? iw : ih
  const scale = Math.min(cw / ew, ch / eh) * view.zoom
  const theta = (view.rotation * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  const fx = view.flipH ? -1 : 1
  const fy = view.flipV ? -1 : 1
  const toScreen = (x: number, y: number): Point => {
    const a = (x - iw / 2) * fx * scale
    const b = (y - ih / 2) * fy * scale
    return [a * cos - b * sin + cw / 2 + view.panX, a * sin + b * cos + ch / 2 + view.panY]
  }
  const toImage = (sx: number, sy: number): Point => {
    const a = sx - cw / 2 - view.panX
    const b = sy - ch / 2 - view.panY
    const ra = a * cos + b * sin
    const rb = -a * sin + b * cos
    return [ra / (fx * scale) + iw / 2, rb / (fy * scale) + ih / 2]
  }
  return { toScreen, toImage, scale, theta, fx, fy }
}

export function sameView(a: ViewState, b: ViewState): boolean {
  return Math.abs(a.zoom - b.zoom) < 1e-6 && Math.abs(a.panX - b.panX) < 0.5 && Math.abs(a.panY - b.panY) < 0.5
    && a.rotation === b.rotation && a.flipH === b.flipH && a.flipV === b.flipV
}

/** pixel_spacing from DICOM is [row spacing (y), column spacing (x)] in mm. */
export function distanceMm(
  dx: number, dy: number, spacing: number[] | null,
): { value: number; unit: 'mm' | 'px' } {
  if (spacing && spacing.length >= 2 && spacing[0] > 0 && spacing[1] > 0) {
    return { value: Math.hypot(dx * spacing[1], dy * spacing[0]), unit: 'mm' }
  }
  return { value: Math.hypot(dx, dy), unit: 'px' }
}

export type AnnotationKind = 'length' | 'rect' | 'ellipse' | 'arrow' | 'text' | 'note'

export function annotationLabel(
  kind: AnnotationKind, d: Record<string, number>, text: string | null, spacing: number[] | null,
): string {
  if (kind === 'text' || kind === 'note') return text ?? ''
  const w = Math.abs(d.x2 - d.x1)
  const h = Math.abs(d.y2 - d.y1)
  if (kind === 'length') {
    const m = distanceMm(d.x2 - d.x1, d.y2 - d.y1, spacing)
    return `${m.value.toFixed(m.unit === 'mm' ? 1 : 0)} ${m.unit}`
  }
  if (kind === 'rect' || kind === 'ellipse') {
    const mw = distanceMm(w, 0, spacing)
    const mh = distanceMm(0, h, spacing)
    const area = kind === 'rect' ? mw.value * mh.value : (Math.PI / 4) * mw.value * mh.value
    const unit = mw.unit
    return `${mw.value.toFixed(1)} x ${mh.value.toFixed(1)} ${unit}, area ${area.toFixed(1)} ${unit}2`
  }
  return ''
}
