// Pure image-processing helpers for the 2D viewer (no React, no network).

export interface FilterSettings {
  sharpen: number   // 0..3  unsharp-mask strength
  smooth: number    // 0..3  gaussian blur strength
  denoise: number   // 0..3  number of 3x3 median passes
}

export const NO_FILTERS: FilterSettings = { sharpen: 0, smooth: 0, denoise: 0 }

export function hasFilters(f: FilterSettings): boolean {
  return f.sharpen > 0 || f.smooth > 0 || f.denoise > 0
}

/** Window/level: map stored 16-bit values to 8-bit grey. real value = stored + offset. */
export function applyWindow(
  src: Uint16Array, offset: number, wc: number, ww: number, invert: boolean,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length)
  const width = Math.max(ww, 1)
  const lo = wc - width / 2
  const k = 255 / width
  for (let i = 0; i < src.length; i++) {
    let v = (src[i] + offset - lo) * k
    if (v < 0) v = 0
    else if (v > 255) v = 255
    out[i] = invert ? 255 - v : v
  }
  return out
}

function median3(src: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src)
  const win = new Uint8Array(9)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let n = 0
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * w + x
        for (let dx = -1; dx <= 1; dx++) {
          const v = src[row + dx]
          let j = n - 1
          while (j >= 0 && win[j] > v) { win[j + 1] = win[j]; j-- }
          win[j + 1] = v
          n++
        }
      }
      out[y * w + x] = win[4]
    }
  }
  return out
}

function gaussianBlur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3))
  const kernel = new Float32Array(radius * 2 + 1)
  let sum = 0
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma))
    kernel[i + radius] = v
    sum += v
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum

  const tmp = new Float32Array(src.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      let acc = 0
      for (let k = -radius; k <= radius; k++) {
        let xx = x + k
        if (xx < 0) xx = 0
        else if (xx >= w) xx = w - 1
        acc += src[row + xx] * kernel[k + radius]
      }
      tmp[row + x] = acc
    }
  }
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0
      for (let k = -radius; k <= radius; k++) {
        let yy = y + k
        if (yy < 0) yy = 0
        else if (yy >= h) yy = h - 1
        acc += tmp[yy * w + x] * kernel[k + radius]
      }
      out[y * w + x] = acc
    }
  }
  return out
}

/** Noise reduction (median) -> smoothing (gaussian) -> sharpening (unsharp mask). */
export function applyFilters(
  gray: Uint8ClampedArray, w: number, h: number, f: FilterSettings,
): Uint8ClampedArray {
  let cur = gray
  for (let i = 0; i < Math.round(f.denoise); i++) cur = median3(cur, w, h)
  if (f.smooth <= 0 && f.sharpen <= 0) return cur

  let data = Float32Array.from(cur)
  if (f.smooth > 0) data = gaussianBlur(data, w, h, f.smooth * 0.8)
  if (f.sharpen > 0) {
    const blur = gaussianBlur(data, w, h, 1.5)
    for (let i = 0; i < data.length; i++) data[i] = data[i] + f.sharpen * (data[i] - blur[i])
  }
  return Uint8ClampedArray.from(data)
}
