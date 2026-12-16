export type SpriteBackgroundMode = 'transparent' | 'white' | 'both'

export interface SpriteDetectOptions {
  bgMode: SpriteBackgroundMode
  whiteTolerance: number
  alphaThreshold: number
  minPixels: number
  minGap: number
  minWidth: number
  minHeight: number
}

export interface SpriteRegion {
  id: string
  x: number
  y: number
  width: number
  height: number
  pixelCount: number
}

export interface PixelSource {
  data: Uint8ClampedArray
  width: number
  height: number
}

interface RawRegion {
  x: number
  y: number
  width: number
  height: number
  pixelCount: number
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

/**
 * 将前景掩码按半径膨胀，用于把间隔过近的精灵合并为同一个连通域。
 * 使用两次滑动窗口（先横向再纵向），复杂度 O(width * height)。
 */
function dilateMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask

  const horizontal = new Uint8Array(mask.length)
  for (let y = 0; y < height; y += 1) {
    const row = y * width
    let count = 0
    const initialEnd = Math.min(width, radius + 1)
    for (let x = 0; x < initialEnd; x += 1) count += mask[row + x]
    for (let x = 0; x < width; x += 1) {
      if (count > 0) horizontal[row + x] = 1
      const add = x + radius + 1
      if (add < width) count += mask[row + add]
      const remove = x - radius
      if (remove >= 0) count -= mask[row + remove]
    }
  }

  const out = new Uint8Array(mask.length)
  for (let x = 0; x < width; x += 1) {
    let count = 0
    const initialEnd = Math.min(height, radius + 1)
    for (let y = 0; y < initialEnd; y += 1) count += horizontal[y * width + x]
    for (let y = 0; y < height; y += 1) {
      if (count > 0) out[y * width + x] = 1
      const add = y + radius + 1
      if (add < height) count += horizontal[add * width + x]
      const remove = y - radius
      if (remove >= 0) count -= horizontal[remove * width + x]
    }
  }
  return out
}

/**
 * 在像素数据中识别独立精灵区域。
 * minGap 表示区域间的最小间隔：间隔小于 minGap 的区域会被合并（默认 1，即不额外合并）。
 */
export function detectSpriteRegions(pixels: PixelSource, options: SpriteDetectOptions): SpriteRegion[] {
  const { data, width, height } = pixels
  const total = width * height
  if (total <= 0 || data.length < total * 4) return []

  const bgMode: SpriteBackgroundMode =
    options.bgMode === 'white' || options.bgMode === 'both' ? options.bgMode : 'transparent'
  const alphaThreshold = clampInt(options.alphaThreshold, 0, 255, 0)
  const whiteTolerance = clampInt(options.whiteTolerance, 0, 255, 16)
  const minPixels = clampInt(options.minPixels, 1, 10_000_000, 1)
  const minGap = clampInt(options.minGap, 1, 64, 1)
  const minWidth = clampInt(options.minWidth, 1, 4096, 1)
  const minHeight = clampInt(options.minHeight, 1, 4096, 1)
  const whiteFloor = 255 - whiteTolerance

  const mask = new Uint8Array(total)
  for (let index = 0; index < total; index += 1) {
    const offset = index * 4
    const r = data[offset]
    const g = data[offset + 1]
    const b = data[offset + 2]
    const alpha = data[offset + 3]
    const transparent = alpha <= alphaThreshold
    const white = r >= whiteFloor && g >= whiteFloor && b >= whiteFloor

    let foreground: boolean
    if (bgMode === 'transparent') foreground = !transparent
    else if (bgMode === 'white') foreground = !white
    else foreground = !transparent && !white
    mask[index] = foreground ? 1 : 0
  }

  const mergeMask = dilateMask(mask, width, height, Math.max(0, minGap - 1))
  const labels = new Int32Array(total)
  const stack = new Int32Array(total)
  const raw: RawRegion[] = []
  let nextLabel = 1

  for (let start = 0; start < total; start += 1) {
    if (!mergeMask[start] || labels[start] !== 0) continue
    const label = nextLabel
    nextLabel += 1
    let top = 0
    stack[top] = start
    top += 1
    labels[start] = label
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    let pixelCount = 0

    while (top > 0) {
      top -= 1
      const index = stack[top]
      const x = index % width
      const y = (index - x) / width
      if (mask[index]) {
        pixelCount += 1
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }

      const yStart = y > 0 ? y - 1 : y
      const yEnd = y < height - 1 ? y + 1 : y
      const xStart = x > 0 ? x - 1 : x
      const xEnd = x < width - 1 ? x + 1 : x
      for (let ny = yStart; ny <= yEnd; ny += 1) {
        for (let nx = xStart; nx <= xEnd; nx += 1) {
          const neighbor = ny * width + nx
          if (mergeMask[neighbor] && labels[neighbor] === 0) {
            labels[neighbor] = label
            stack[top] = neighbor
            top += 1
          }
        }
      }
    }

    if (pixelCount === 0) continue
    const regionWidth = maxX - minX + 1
    const regionHeight = maxY - minY + 1
    if (pixelCount < minPixels || regionWidth < minWidth || regionHeight < minHeight) continue
    raw.push({ x: minX, y: minY, width: regionWidth, height: regionHeight, pixelCount })
  }

  raw.sort((a, b) => a.y - b.y || a.x - b.x)
  return raw.map((region, index) => ({
    id: `sprite-${index + 1}`,
    x: region.x,
    y: region.y,
    width: region.width,
    height: region.height,
    pixelCount: region.pixelCount
  }))
}
