export type StitchDirection = 'horizontal' | 'vertical'

export interface StitchDimensions {
  width: number
  height: number
}

export interface StitchPlacement extends StitchDimensions {
  x: number
  y: number
}

export interface StitchLayout extends StitchDimensions {
  places: StitchPlacement[]
}

export const MAX_STITCH_SIDE = 16384
export const MAX_STITCH_PIXELS = 64_000_000

/**
 * 解析「拼接张数」输入。
 * 空内容表示全部拼接；否则必须是正整数。
 */
export function parseStitchCount(input: string): { count: number | null; error: string | null } {
  const trimmed = input.trim()
  if (!trimmed) return { count: null, error: null }
  if (!/^\d+$/.test(trimmed)) {
    return { count: null, error: '拼接张数必须是正整数' }
  }
  const count = Number(trimmed)
  if (!Number.isSafeInteger(count) || count < 1) {
    return { count: null, error: '拼接张数必须大于 0' }
  }
  return { count, error: null }
}

/** 按张数分组；张数为 null 时全部拼成一组，末尾不足一组也保留。 */
export function splitIntoGroups<T>(items: readonly T[], count: number | null): T[][] {
  if (items.length === 0) return []
  if (count === null) return [items.slice()]
  const groups: T[][] = []
  for (let index = 0; index < items.length; index += count) {
    groups.push(items.slice(index, index + count))
  }
  return groups
}

/**
 * 计算一组图片的拼接布局。
 * 横向拼接统一高度，纵向拼接统一宽度；每张图按比例缩放。
 * 统一尺寸取组内最大的高度 / 宽度，避免把原图缩小。
 */
export function computeStitchLayout(
  images: readonly StitchDimensions[],
  direction: StitchDirection
): StitchLayout {
  if (images.length === 0) {
    throw new Error('没有可拼接的图片')
  }
  if (direction === 'horizontal') {
    let targetHeight = 1
    for (const image of images) targetHeight = Math.max(targetHeight, image.height)
    let x = 0
    const places: StitchPlacement[] = []
    for (const image of images) {
      const width = Math.max(1, Math.round((image.width * targetHeight) / image.height))
      places.push({ x, y: 0, width, height: targetHeight })
      x += width
    }
    return { width: x, height: targetHeight, places }
  }

  let targetWidth = 1
  for (const image of images) targetWidth = Math.max(targetWidth, image.width)
  let y = 0
  const places: StitchPlacement[] = []
  for (const image of images) {
    const height = Math.max(1, Math.round((image.height * targetWidth) / image.width))
    places.push({ x: 0, y, width: targetWidth, height })
    y += height
  }
  return { width: targetWidth, height: y, places }
}

/** 检查结果尺寸是否超过浏览器 canvas 的安全范围。 */
export function validateStitchLayout(layout: StitchLayout): string | null {
  if (layout.width > MAX_STITCH_SIDE || layout.height > MAX_STITCH_SIDE) {
    return `拼接结果尺寸过大（${layout.width} × ${layout.height}），单边不能超过 ${MAX_STITCH_SIDE} 像素`
  }
  if (layout.width * layout.height > MAX_STITCH_PIXELS) {
    return `拼接结果像素数过大（${layout.width} × ${layout.height}），最大约 ${Math.round(
      MAX_STITCH_PIXELS / 1_000_000
    )} 百万像素`
  }
  return null
}

/** 根据文件头判断图片类型，避免被安全软件包装后的文件被当成正常图片。 */
export function detectImageMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif'
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp'
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
  }
  return null
}

/** 复制到独立 ArrayBuffer，避免 SharedArrayBuffer 类型不兼容。 */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}
