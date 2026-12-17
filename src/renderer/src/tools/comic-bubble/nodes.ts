import Konva from 'konva'
import type {
  BubbleLayout,
  BubbleTemplate,
  CameraRect,
  ComicBubble,
  ComicImage
} from './types'
import {
  BUBBLE_FONT_FAMILY,
  BUBBLE_LINE_HEIGHT,
  layoutBubble,
  layoutTemplateBubble
} from './layout'

const INK = '#111111'
const BUBBLE_FILL = '#ffffff'
const CLOUD_LOBES = 12

function cloudPath(ctx: Konva.Context, width: number, height: number, strokeWidth: number): void {
  const cx = width / 2
  const cy = height / 2
  const halfW = Math.max(4, width / 2 - strokeWidth / 2 - 2)
  const halfH = Math.max(4, height / 2 - strokeWidth / 2 - 2)
  const baseRX = halfW * 0.88
  const baseRY = halfH * 0.88
  const ctrlRX = halfW * 1.12
  const ctrlRY = halfH * 1.12
  const point = (k: number): { x: number; y: number } => {
    const a = -Math.PI / 2 + (k * Math.PI * 2) / CLOUD_LOBES
    return { x: cx + Math.cos(a) * baseRX, y: cy + Math.sin(a) * baseRY }
  }
  const start = point(0)
  ctx.beginPath()
  ctx.moveTo(start.x, start.y)
  for (let k = 0; k < CLOUD_LOBES; k += 1) {
    const mid = -Math.PI / 2 + ((k + 0.5) * Math.PI * 2) / CLOUD_LOBES
    const cpx = cx + Math.cos(mid) * ctrlRX
    const cpy = cy + Math.sin(mid) * ctrlRY
    const end = point(k + 1)
    ctx.quadraticCurveTo(cpx, cpy, end.x, end.y)
  }
  ctx.closePath()
}

function thoughtTail(bubble: ComicBubble, layout: BubbleLayout): Konva.Circle[] {
  if (bubble.type !== 'thought') return []
  const cx = layout.width / 2
  const cy = layout.height / 2
  const length = Math.hypot(bubble.tail.dx, bubble.tail.dy)
  if (length < 2) return []
  const ux = bubble.tail.dx / length
  const uy = bubble.tail.dy / length
  const tipX = cx + bubble.tail.dx
  const tipY = cy + bubble.tail.dy
  const edgeX = cx + ux * (layout.width / 2 - 10)
  const edgeY = cy + uy * (layout.height / 2 - 8)
  const baseRadius = Math.max(4, Math.min(9, Math.min(layout.width, layout.height) * 0.06))
  return [0.2, 0.48, 0.74].map((t, index) => {
    const radius = baseRadius * (1 - index * 0.24)
    return new Konva.Circle({
      x: edgeX + (tipX - edgeX) * t,
      y: edgeY + (tipY - edgeY) * t,
      radius,
      fill: BUBBLE_FILL,
      stroke: INK,
      strokeWidth: bubble.strokeWidth,
      name: 'bubble-tail'
    })
  })
}

function addTemplateBubbleBody(
  group: Konva.Group,
  layout: BubbleLayout,
  template: BubbleTemplate,
  element: HTMLImageElement,
  interactive: boolean
): void {
  const sourceWidth = template.source.width
  const sourceHeight = template.source.height
  const scale = template.source.scale
  const srcX = [0, template.insets.left, sourceWidth - template.insets.right, sourceWidth]
  const srcY = [0, template.insets.top, sourceHeight - template.insets.bottom, sourceHeight]
  const dstX = [
    0,
    template.insets.left * scale,
    layout.width - template.insets.right * scale,
    layout.width
  ]
  const dstY = [
    0,
    template.insets.top * scale,
    layout.height - template.insets.bottom * scale,
    layout.height
  ]
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const sx = srcX[column]
      const sy = srcY[row]
      const sw = srcX[column + 1] - sx
      const sh = srcY[row + 1] - sy
      const dx = dstX[column]
      const dy = dstY[row]
      const dw = dstX[column + 1] - dx
      const dh = dstY[row + 1] - dy
      if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) continue
      group.add(
        new Konva.Image({
          x: dx,
          y: dy,
          width: dw,
          height: dh,
          image: element,
          crop: { x: sx, y: sy, width: sw, height: sh },
          listening: false,
          name: 'bubble-shape'
        })
      )
    }
  }
  group.add(
    new Konva.Rect({
      x: 0,
      y: 0,
      width: layout.width,
      height: layout.height,
      fill: 'rgba(255, 255, 255, 0.001)',
      listening: interactive,
      name: 'bubble-hit'
    })
  )
}

/**
 * 创建气泡节点（世界坐标）。interactive=false 用于导出离屏渲染。
 * 模板气泡需要额外传入模板定义与解码后的图片。
 */
export function createBubbleNode(
  bubble: ComicBubble,
  layout: BubbleLayout,
  interactive = true,
  template?: BubbleTemplate,
  templateImage?: HTMLImageElement
): Konva.Group {
  const group = new Konva.Group({
    x: bubble.x,
    y: bubble.y,
    draggable: interactive,
    name: 'bubble-group'
  })
  group.setAttr('bubbleId', bubble.id)

  if (bubble.type === 'thought') {
    group.add(
      new Konva.Shape({
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
        fill: BUBBLE_FILL,
        stroke: INK,
        strokeWidth: bubble.strokeWidth,
        name: 'bubble-shape',
        sceneFunc: (ctx, shape) => {
          cloudPath(ctx, layout.width, layout.height, bubble.strokeWidth)
          ctx.fillStrokeShape(shape)
        }
      })
    )
    for (const dot of thoughtTail(bubble, layout)) {
      group.add(dot)
    }
  } else if (bubble.type === 'template' && template && templateImage) {
    addTemplateBubbleBody(group, layout, template, templateImage, interactive)
  } else {
    group.add(
      new Konva.Rect({
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
        cornerRadius: 14,
        fill: BUBBLE_FILL,
        stroke: INK,
        strokeWidth: bubble.strokeWidth,
        name: 'bubble-shape'
      })
    )
  }

  group.add(
    new Konva.Text({
      x: layout.textX,
      y: layout.textY,
      width: layout.textWidth,
      height: layout.textHeight,
      text: layout.lines.join('\n'),
      fontFamily: BUBBLE_FONT_FAMILY,
      fontSize: bubble.fontSize,
      lineHeight: BUBBLE_LINE_HEIGHT,
      align: 'center',
      verticalAlign: 'middle',
      fill: INK,
      wrap: 'none',
      listening: false,
      name: 'bubble-text'
    })
  )

  return group
}

function hashSeed(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function borderNoise(seed: number, index: number): number {
  let value = (seed + Math.imul(index + 1, 374761393)) >>> 0
  value = Math.imul(value ^ (value >>> 13), 1274126177) >>> 0
  value ^= value >>> 16
  return (value >>> 0) / 4294967295
}

/** 生成漫画格四边的手绘抖动路径（世界坐标，路径点相对图片左上角）。 */
function createImageBorderPoints(image: ComicImage): number[] {
  const width = Math.max(1, image.width)
  const height = Math.max(1, image.height)
  const amplitude = Math.min(1.3, Math.max(0.6, Math.min(width, height) * 0.004))
  const left = 0
  const top = 0
  const right = width
  const bottom = height
  const seed = hashSeed(image.id)
  const points: number[] = []
  let pointIndex = 0
  const pushEdge = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    normalX: number,
    normalY: number
  ): void => {
    const length = Math.hypot(x2 - x1, y2 - y1)
    const segments = Math.max(2, Math.round(length / 42))
    for (let step = 0; step <= segments; step += 1) {
      const t = step / segments
      const wobble = (borderNoise(seed, pointIndex) * 2 - 1) * amplitude
      pointIndex += 1
      points.push(
        Math.round((x1 + (x2 - x1) * t + normalX * wobble) * 100) / 100,
        Math.round((y1 + (y2 - y1) * t + normalY * wobble) * 100) / 100
      )
    }
  }
  pushEdge(left, top, right, top, 0, 1)
  pushEdge(right, top, right, bottom, 1, 0)
  pushEdge(right, bottom, left, bottom, 0, 1)
  pushEdge(left, bottom, left, top, 1, 0)
  return points
}

/**
 * 创建漫画格节点（世界坐标）。图片四边附带确定性的手绘风黑边，
 * 预览与导出使用同一份路径；interactive=false 用于离屏导出。
 */
export function createImageNode(
  image: ComicImage,
  element: HTMLImageElement,
  interactive = true
): Konva.Group {
  const group = new Konva.Group({
    x: image.x,
    y: image.y,
    draggable: interactive,
    name: 'comic-image'
  })
  group.setAttr('imageId', image.id)
  group.add(
    new Konva.Image({
      x: 0,
      y: 0,
      width: image.width,
      height: image.height,
      image: element,
      listening: interactive,
      name: 'comic-image-content'
    })
  )
  group.add(
    new Konva.Line({
      points: createImageBorderPoints(image),
      closed: true,
      stroke: INK,
      strokeWidth: 3,
      lineCap: 'round',
      lineJoin: 'round',
      listening: false,
      name: 'image-border'
    })
  )
  return group
}

export interface ExportRenderOptions {
  images: ComicImage[]
  bubbles: ComicBubble[]
  imageElements: Map<string, HTMLImageElement>
  camera: CameraRect
  pixelRatio: number
  templates?: Map<string, BubbleTemplate>
  templateElements?: Map<string, HTMLImageElement>
}

/**
 * 用离屏 Stage 按相机框范围重新绘制画面并导出 PNG Blob。
 * 直接走 canvas.toBlob，避免 data URL 的 Base64 编解码开销。
 * 不包含网格背景、切换/选中框、压暗遮罩。
 */
export async function renderExportToBlob(options: ExportRenderOptions): Promise<Blob> {
  const container = document.createElement('div')
  const stage = new Konva.Stage({
    container,
    width: Math.max(1, options.camera.width),
    height: Math.max(1, options.camera.height)
  })
  try {
    const layer = new Konva.Layer({ listening: false })
    stage.add(layer)
    layer.add(
      new Konva.Rect({
        x: options.camera.x,
        y: options.camera.y,
        width: options.camera.width,
        height: options.camera.height,
        fill: '#ffffff',
        listening: false
      })
    )
    for (const image of options.images) {
      const element = options.imageElements.get(image.id)
      if (!element) continue
      layer.add(createImageNode(image, element, false))
    }
    for (const bubble of options.bubbles) {
      const template =
        bubble.type === 'template' && bubble.templateId
          ? options.templates?.get(bubble.templateId)
          : undefined
      const templateElement =
        bubble.type === 'template' && bubble.templateId
          ? options.templateElements?.get(bubble.templateId)
          : undefined
      layer.add(
        createBubbleNode(
          bubble,
          template ? layoutTemplateBubble(bubble, template) : layoutBubble(bubble),
          false,
          template,
          templateElement
        )
      )
    }
    layer.position({ x: -options.camera.x, y: -options.camera.y })
    stage.draw()
    return await stage.toBlob({ pixelRatio: options.pixelRatio, mimeType: 'image/png' })
  } finally {
    stage.destroy()
  }
}
