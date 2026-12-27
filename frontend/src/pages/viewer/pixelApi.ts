import { api } from '../../api/client'

export interface PixelMeta {
  width: number
  height: number
  offset: number
  vmin: number
  vmax: number
  window_center: number
  window_width: number
  pixel_spacing: number[] | null
  modality: string | null
  is_series: boolean
}

export interface PixelImage {
  meta: PixelMeta
  data: Uint16Array   // stored values, row-major. real value = stored + offset
}

export async function fetchPixelImage(studyId: number): Promise<PixelImage> {
  const base = `/api/v1/imaging/studies/${studyId}`
  const [metaRes, dataRes] = await Promise.all([
    api.get<PixelMeta>(`${base}/pixels/meta`),
    api.get<ArrayBuffer>(`${base}/pixels`, { responseType: 'arraybuffer', timeout: 120000 }),
  ])
  const data = new Uint16Array(dataRes.data)
  if (data.length !== metaRes.data.width * metaRes.data.height) {
    throw new Error('Pixel data does not match the image size')
  }
  return { meta: metaRes.data, data }
}

export interface VolumeMeta {
  depth: number
  rows: number
  cols: number
  spacing: number[]   // [z, y, x] mm
  offset: number
  vmin: number
  vmax: number
  window_center: number
  window_width: number
  modality: string | null
}

export async function fetchVolume(studyId: number): Promise<{ meta: VolumeMeta; data: Uint16Array }> {
  const base = `/api/v1/imaging/studies/${studyId}`
  const [metaRes, dataRes] = await Promise.all([
    api.get<VolumeMeta>(`${base}/volume/meta`),
    api.get<ArrayBuffer>(`${base}/volume`, { responseType: 'arraybuffer', timeout: 180000 }),
  ])
  const m = metaRes.data
  const data = new Uint16Array(dataRes.data)
  if (data.length !== m.depth * m.rows * m.cols) throw new Error('Volume data does not match its size')
  return { meta: m, data }
}
