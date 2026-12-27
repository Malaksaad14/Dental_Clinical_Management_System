// Pure volume helpers: MPR slices and a small CPU ray-caster (no React, no network).

export interface Vol3 {
  data: Uint16Array   // stored value, ordered Z, Y, X. real value = stored + offset
  nx: number
  ny: number
  nz: number
  sx: number          // voxel size in mm
  sy: number
  sz: number
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/** Lookup table: stored value -> 0..255 for a window (real units). */
export function buildLut(range: number, offset: number, wc: number, ww: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(range + 1)
  const width = Math.max(ww, 1)
  const lo = wc - width / 2
  for (let u = 0; u <= range; u++) lut[u] = ((u + offset - lo) / width) * 255
  return lut
}

export function axialSlice(v: Vol3, k: number): Uint16Array {
  const n = v.nx * v.ny
  return v.data.subarray(k * n, (k + 1) * n)
}

/** Coronal (x by z). Row 0 is the highest slice so "up" is superior. */
export function coronalSlice(v: Vol3, j: number): Uint16Array {
  const out = new Uint16Array(v.nx * v.nz)
  for (let z = 0; z < v.nz; z++) {
    const dst = (v.nz - 1 - z) * v.nx
    const src = (z * v.ny + j) * v.nx
    for (let x = 0; x < v.nx; x++) out[dst + x] = v.data[src + x]
  }
  return out
}

/** Sagittal (y by z). Row 0 is the highest slice. */
export function sagittalSlice(v: Vol3, i: number): Uint16Array {
  const out = new Uint16Array(v.ny * v.nz)
  for (let z = 0; z < v.nz; z++) {
    const dst = (v.nz - 1 - z) * v.ny
    const src = z * v.ny * v.nx
    for (let y = 0; y < v.ny; y++) out[dst + y] = v.data[src + y * v.nx + i]
  }
  return out
}

export function downsampleVolume(v: Vol3, maxDim: number): Vol3 {
  const f = Math.max(1, Math.ceil(Math.max(v.nx, v.ny, v.nz) / maxDim))
  if (f === 1) return v
  const nx = Math.ceil(v.nx / f)
  const ny = Math.ceil(v.ny / f)
  const nz = Math.ceil(v.nz / f)
  const data = new Uint16Array(nx * ny * nz)
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        data[(z * ny + y) * nx + x] = v.data[(z * f * v.ny + y * f) * v.nx + x * f]
      }
    }
  }
  return { data, nx, ny, nz, sx: v.sx * f, sy: v.sy * f, sz: v.sz * f }
}

export interface RenderParams {
  yaw: number          // rotation about the vertical (z) axis, radians
  pitch: number        // rotation about the left-right (x) axis, radians
  mode: 'surface' | 'mip'
  threshold: number    // stored-value threshold for the surface mode
  wcRaw: number        // window centre in stored units (MIP mode)
  wwRaw: number        // window width in stored units (MIP mode)
}

type Vec = [number, number, number]

/**
 * Orthographic ray-casting. Camera starts in front of the patient looking along +y with +z up.
 * Returns RGBA pixels (size x size).
 */
export function renderVolume(v: Vol3, p: RenderParams, size: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4)
  const { data, nx, ny, nz, sx, sy, sz } = v
  const px = nx * sx
  const py = ny * sy
  const pz = nz * sz
  const R = Math.sqrt(px * px + py * py + pz * pz) / 2
  const step = Math.min(sx, sy, sz)
  const steps = Math.ceil((2 * R) / step)

  const cb = Math.cos(p.pitch)
  const sb = Math.sin(p.pitch)
  const ca = Math.cos(p.yaw)
  const sa = Math.sin(p.yaw)
  const rotate = (x: number, y: number, z: number): Vec => {
    const y1 = y * cb - z * sb
    const z1 = y * sb + z * cb
    return [x * ca - y1 * sa, x * sa + y1 * ca, z1]
  }
  const right = rotate(1, 0, 0)
  const up = rotate(0, 0, 1)
  const fwd = rotate(0, 1, 0)
  const light: Vec = [-fwd[0], -fwd[1], -fwd[2]]

  const cx = px / 2
  const cy = py / 2
  const cz = pz / 2
  const wLo = p.wcRaw - Math.max(p.wwRaw, 1) / 2
  const wK = 255 / Math.max(p.wwRaw, 1)

  const at = (x: number, y: number, z: number): number =>
    data[(clamp(z, 0, nz - 1) * ny + clamp(y, 0, ny - 1)) * nx + clamp(x, 0, nx - 1)]

  for (let j = 0; j < size; j++) {
    const b = (1 - ((j + 0.5) / size) * 2) * R
    for (let i = 0; i < size; i++) {
      const a = (((i + 0.5) / size) * 2 - 1) * R
      const ox = cx + right[0] * a + up[0] * b - fwd[0] * R
      const oy = cy + right[1] * a + up[1] * b - fwd[1] * R
      const oz = cz + right[2] * a + up[2] * b - fwd[2] * R
      let r = 8
      let g = 10
      let bl = 16
      let maxV = -1

      for (let s = 0; s < steps; s++) {
        const t = s * step
        const x = ox + fwd[0] * t
        const y = oy + fwd[1] * t
        const z = oz + fwd[2] * t
        const ix = Math.floor(x / sx)
        const iy = Math.floor(y / sy)
        const iz = Math.floor(z / sz)
        if (ix < 0 || iy < 0 || iz < 0 || ix >= nx || iy >= ny || iz >= nz) continue
        const val = data[(iz * ny + iy) * nx + ix]
        if (p.mode === 'mip') {
          if (val > maxV) maxV = val
        } else if (val >= p.threshold) {
          const gx = (at(ix + 1, iy, iz) - at(ix - 1, iy, iz)) / (2 * sx)
          const gy = (at(ix, iy + 1, iz) - at(ix, iy - 1, iz)) / (2 * sy)
          const gz = (at(ix, iy, iz + 1) - at(ix, iy, iz - 1)) / (2 * sz)
          const len = Math.hypot(gx, gy, gz)
          let shade = 0.6
          if (len > 1e-6) {
            const dot = (-gx * light[0] - gy * light[1] - gz * light[2]) / len
            shade = 0.25 + 0.75 * Math.max(dot, 0)
          }
          shade *= 1 - 0.4 * (t / (2 * R))
          r = 255 * shade
          g = 244 * shade
          bl = 222 * shade
          break
        }
      }
      if (p.mode === 'mip' && maxV >= 0) {
        const gray = clamp((maxV - wLo) * wK, 0, 255)
        r = gray
        g = gray
        bl = gray
      }
      const o = (j * size + i) * 4
      out[o] = r
      out[o + 1] = g
      out[o + 2] = bl
      out[o + 3] = 255
    }
  }
  return out
}
