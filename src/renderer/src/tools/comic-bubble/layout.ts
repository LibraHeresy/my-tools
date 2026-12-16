import type {
  BubbleLayout,
  BubbleTail,
  BubbleTemplate,
  BubbleType,
  ComicBubble
} from './types'

export const BUBBLE_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

export const BUBBLE_LINE_HEIGHT = 1.38
export const BUBBLE_DEFAULT_MAX_WIDTH = 240
export const BUBBLE_DEFAULT_FONT_SIZE = 22
export const BUBBLE_DEFAULT_STROKE_WIDTH = 3
export const BUBBLE_MIN_STROKE_WIDTH = 1
export const BUBBLE_MAX_STROKE_WIDTH = 12
export const TEMPLATE_MAX_BUBBLE_WIDTH = 2000
export const TEMPLATE_MAX_BUBBLE_HEIGHT = 3000
const TEMPLATE_MIN_TEXT_WIDTH = 16

let measureCtx: CanvasRenderingContext2D | null = null

function getMeasureCtx(): CanvasRenderingContext2D {
  if (!measureCtx) {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('当前环境不支持 Canvas 文本测量')
    measureCtx = ctx
  }
  return measureCtx
}

export function measureText(text: string, fontSize: number): number {
  const ctx = getMeasureCtx()
  ctx.font = `${fontSize}px ${BUBBLE_FONT_FAMILY}`
  return ctx.measureText(text).width
}

const TOKEN_RE =
  /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]|[^\s\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]+|\s+/gu

/**
 * 中文按字、英文/数字按词折行；超长的英文单词按字符拆开。
 * 返回的行里不包含首尾多余空白，但保留段落空行。
 */
export function wrapText(text: string, fontSize: number, maxWidth: number): string[] {
  const width = Math.max(16, maxWidth)
  const lines: string[] = []
  const paragraphs = text.replace(/\r\n?/g, '\n').split('\n')

  for (const paragraph of paragraphs) {
    if (paragraph.length === 0) {
      lines.push('')
      continue
    }
    const tokens = paragraph.match(TOKEN_RE) ?? []
    let line = ''

    for (let token of tokens) {
      const isSpace = /^\s+$/.test(token)
      if (isSpace) token = ' '
      if (isSpace && line.length === 0) continue

      if (measureText(line + token, fontSize) <= width) {
        line += token
        continue
      }

      if (line.trim().length > 0) {
        lines.push(line.replace(/\s+$/, ''))
        line = ''
      }
      if (isSpace) continue

      let rest = token
      while (rest.length > 0) {
        if (measureText(rest, fontSize) <= width) {
          line = rest
          break
        }
        let take = ''
        for (const ch of rest) {
          if (take.length === 0 || measureText(take + ch, fontSize) <= width) {
            take += ch
          } else {
            break
          }
        }
        rest = rest.slice(take.length)
        if (rest.length > 0) {
          lines.push(take.replace(/\s+$/, ''))
        } else {
          line = take
        }
      }
    }

    if (line.trim().length > 0) {
      lines.push(line.replace(/\s+$/, ''))
    } else if (paragraph.trim().length === 0) {
      lines.push('')
    }
  }

  return lines.length > 0 ? lines : ['']
}

/**
 * 根据文字内容和气泡类型计算自适应尺寸与文本框位置。
 * 气泡包围盒为 (bubble.x, bubble.y, width, height)。
 */
export function layoutBubble(bubble: ComicBubble, template?: BubbleTemplate): BubbleLayout {
  if (bubble.type === 'template' && template) {
    return layoutTemplateBubble(bubble, template)
  }
  const fontSize = bubble.fontSize
  const lines = wrapText(bubble.text, fontSize, bubble.maxWidth)
  const lineHeight = fontSize * BUBBLE_LINE_HEIGHT
  const textHeight = Math.max(1, lines.length) * lineHeight
  const textWidth = Math.max(1, ...lines.map((line) => measureText(line, fontSize)))

  let width: number
  let height: number
  if (bubble.type === 'thought') {
    width = Math.max(120, textWidth * 1.7 + 60)
    height = Math.max(88, textHeight * 1.6 + 52)
  } else {
    width = Math.max(96, textWidth + 40)
    height = Math.max(48, textHeight + 28)
  }

  return {
    width,
    height,
    textX: (width - textWidth) / 2,
    textY: (height - textHeight) / 2,
    textWidth,
    textHeight,
    lines
  }
}

function mapTemplateAxis(
  position: number,
  sourceSize: number,
  startInset: number,
  endInset: number,
  outputSize: number
): number {
  if (position <= startInset) return position
  if (position >= sourceSize - endInset) {
    return outputSize - (sourceSize - position)
  }
  const sourceInner = Math.max(1, sourceSize - startInset - endInset)
  const outputInner = Math.max(1, outputSize - startInset - endInset)
  return startInset + ((position - startInset) / sourceInner) * outputInner
}

function templateMetrics(template: BubbleTemplate): {
  scale: number
  baseWidth: number
  baseHeight: number
  left: number
  right: number
  top: number
  bottom: number
} {
  const scale = template.source.scale
  return {
    scale,
    baseWidth: template.source.width * scale,
    baseHeight: template.source.height * scale,
    left: template.insets.left * scale,
    right: template.insets.right * scale,
    top: template.insets.top * scale,
    bottom: template.insets.bottom * scale
  }
}

/** 把模板文本区（原图坐标）映射到当前气泡尺寸下的文本框。 */
export function mapTemplateTextRect(
  template: BubbleTemplate,
  outputWidth: number,
  outputHeight: number
): { x: number; y: number; width: number; height: number } {
  const metrics = templateMetrics(template)
  const rect = template.textRect
  const x1 = mapTemplateAxis(
    rect.x * metrics.scale,
    metrics.baseWidth,
    metrics.left,
    metrics.right,
    outputWidth
  )
  const x2 = mapTemplateAxis(
    (rect.x + rect.width) * metrics.scale,
    metrics.baseWidth,
    metrics.left,
    metrics.right,
    outputWidth
  )
  const y1 = mapTemplateAxis(
    rect.y * metrics.scale,
    metrics.baseHeight,
    metrics.top,
    metrics.bottom,
    outputHeight
  )
  const y2 = mapTemplateAxis(
    (rect.y + rect.height) * metrics.scale,
    metrics.baseHeight,
    metrics.top,
    metrics.bottom,
    outputHeight
  )
  return {
    x: x1,
    y: y1,
    width: Math.max(1, x2 - x1),
    height: Math.max(1, y2 - y1)
  }
}

/**
 * 根据文本内容求解模板气泡尺寸：先用目标文字宽度求出能容纳文本区的宽度，
 * 再按自动换行后的文本高度求解高度。四角区域保持原图尺寸，只拉伸边缘和中间。
 */
export function layoutTemplateBubble(
  bubble: ComicBubble,
  template: BubbleTemplate
): BubbleLayout {
  const metrics = templateMetrics(template)
  const minWidthInt = Math.ceil(
    Math.max(1, template.minSize.width, metrics.left + metrics.right + 1)
  )
  const minHeightInt = Math.ceil(
    Math.max(1, template.minSize.height, metrics.top + metrics.bottom + 1)
  )
  const maxWidthInt = Math.max(minWidthInt, TEMPLATE_MAX_BUBBLE_WIDTH)
  const maxHeightInt = Math.max(minHeightInt, TEMPLATE_MAX_BUBBLE_HEIGHT)

  const fontSize = bubble.fontSize
  const lineHeight = fontSize * BUBBLE_LINE_HEIGHT
  const wrapLimit = Math.max(TEMPLATE_MIN_TEXT_WIDTH, bubble.maxWidth)
  const naturalTextWidth = Math.max(
    0,
    ...bubble.text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => measureText(line, fontSize))
  )
  const targetTextWidth = Math.min(
    wrapLimit,
    Math.max(TEMPLATE_MIN_TEXT_WIDTH, naturalTextWidth)
  )

  const areaAt = (width: number, height: number): { width: number; height: number } => {
    const rect = mapTemplateTextRect(template, width, height)
    return { width: rect.width, height: rect.height }
  }

  let width = minWidthInt
  if (areaAt(width, minHeightInt).width < targetTextWidth) {
    const startWidth = areaAt(width, minHeightInt).width
    const maxWidthArea = areaAt(maxWidthInt, minHeightInt).width
    if (maxWidthArea > startWidth + 0.01) {
      let low = minWidthInt
      let high = maxWidthInt
      while (low < high) {
        const mid = Math.floor((low + high) / 2)
        if (areaAt(mid, minHeightInt).width >= targetTextWidth) high = mid
        else low = mid + 1
      }
      width = low
    }
  }

  const wrapWidth = Math.max(
    TEMPLATE_MIN_TEXT_WIDTH,
    Math.min(wrapLimit, areaAt(width, minHeightInt).width)
  )
  const lines = wrapText(bubble.text, fontSize, wrapWidth)
  const textHeight = Math.max(1, lines.length) * lineHeight
  const textWidth = Math.max(
    1,
    ...lines.map((line) => measureText(line, fontSize))
  )

  let height = minHeightInt
  if (areaAt(width, height).height < textHeight) {
    const startHeight = areaAt(width, height).height
    const maxHeightArea = areaAt(width, maxHeightInt).height
    if (maxHeightArea > startHeight + 0.01) {
      let low = minHeightInt
      let high = maxHeightInt
      while (low < high) {
        const mid = Math.floor((low + high) / 2)
        if (areaAt(width, mid).height >= textHeight) high = mid
        else low = mid + 1
      }
      height = low
    }
  }

  const area = mapTemplateTextRect(template, width, height)
  return {
    width,
    height,
    textX: area.x + (area.width - textWidth) / 2,
    textY: area.y + (area.height - textHeight) / 2,
    textWidth,
    textHeight,
    lines
  }
}

export function createTemplateBubble(
  template: BubbleTemplate,
  text = '输入文字'
): Omit<ComicBubble, 'id' | 'x' | 'y'> {
  return {
    type: 'template',
    templateId: template.id,
    text,
    fontSize: BUBBLE_DEFAULT_FONT_SIZE,
    maxWidth: template.maxTextWidth,
    strokeWidth: BUBBLE_DEFAULT_STROKE_WIDTH,
    tail: { dx: 0, dy: 0 }
  }
}

export function createBubbleTemplate(
  type: BubbleType,
  text = '输入文字',
  strokeWidth = BUBBLE_DEFAULT_STROKE_WIDTH
): Omit<ComicBubble, 'id' | 'x' | 'y'> {
  const base: ComicBubble = {
    id: 'template',
    type,
    x: 0,
    y: 0,
    text,
    fontSize: BUBBLE_DEFAULT_FONT_SIZE,
    maxWidth: BUBBLE_DEFAULT_MAX_WIDTH,
    strokeWidth: clampStrokeWidth(strokeWidth),
    tail: { dx: 0, dy: 0 }
  }
  const layout = layoutBubble(base)
  return {
    type,
    text,
    fontSize: base.fontSize,
    maxWidth: base.maxWidth,
    strokeWidth: base.strokeWidth,
    tail: defaultTailOffset(type, layout)
  }
}

export function clampStrokeWidth(value: number): number {
  if (!Number.isFinite(value)) return BUBBLE_DEFAULT_STROKE_WIDTH
  const rounded = Math.round(value * 2) / 2
  return Math.min(BUBBLE_MAX_STROKE_WIDTH, Math.max(BUBBLE_MIN_STROKE_WIDTH, rounded))
}

export function defaultTailOffset(type: BubbleType, layout: BubbleLayout): BubbleTail {
  if (type === 'thought') {
    return { dx: layout.width * 0.08, dy: layout.height / 2 + 46 }
  }
  return { dx: 0, dy: 0 }
}

export function tailTip(bubble: ComicBubble, layout: BubbleLayout): { x: number; y: number } {
  return {
    x: bubble.x + layout.width / 2 + bubble.tail.dx,
    y: bubble.y + layout.height / 2 + bubble.tail.dy
  }
}

export function bubbleBounds(
  bubble: ComicBubble,
  template?: BubbleTemplate
): {
  minX: number
  minY: number
  maxX: number
  maxY: number
} {
  const layout = layoutBubble(bubble, template)
  let maxX = bubble.x + layout.width
  let maxY = bubble.y + layout.height
  let minX = bubble.x
  let minY = bubble.y
  if (bubble.type !== 'rect' && bubble.type !== 'template') {
    const tip = tailTip(bubble, layout)
    minX = Math.min(minX, tip.x)
    minY = Math.min(minY, tip.y)
    maxX = Math.max(maxX, tip.x)
    maxY = Math.max(maxY, tip.y)
  }
  return { minX, minY, maxX, maxY }
}
