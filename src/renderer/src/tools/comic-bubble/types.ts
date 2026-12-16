export type BubbleType = 'rect' | 'thought' | 'template'

/** 自定义气泡模板：基于透明 PNG，按九宫格拉伸并在固定文本区渲染文字。 */
export interface BubbleTemplate {
  id: string
  name: string
  /** 原图尺寸与画布展示缩放比 */
  source: {
    width: number
    height: number
    scale: number
    mime: string
  }
  /** 九宫格切边，单位为原图像素 */
  insets: {
    left: number
    top: number
    right: number
    bottom: number
  }
  /** 文本安全区，单位为原图像素 */
  textRect: {
    x: number
    y: number
    width: number
    height: number
  }
  /** 画布上的最小展示尺寸，单位 px */
  minSize: {
    width: number
    height: number
  }
  /** 文字列最大宽度，画布单位 px */
  maxTextWidth: number
  createdAt: number
  updatedAt: number
}

/** 画布上的一张图片（坐标为世界坐标，单位 px） */
export interface ComicImage {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
}

export interface BubbleTail {
  /** 尾巴尖端相对气泡中心的偏移（世界坐标） */
  dx: number
  dy: number
}

export interface ComicBubble {
  id: string
  type: BubbleType
  /** 自定义模板气泡引用的模板 id */
  templateId?: string
  /** 气泡包围盒左上角（世界坐标） */
  x: number
  y: number
  text: string
  fontSize: number
  /** 文本列最大宽度（世界坐标） */
  maxWidth: number
  /** 气泡描边宽度（px） */
  strokeWidth: number
  tail: BubbleTail
}

export interface CameraRect {
  x: number
  y: number
  width: number
  height: number
}

export interface BubbleLayout {
  width: number
  height: number
  textX: number
  textY: number
  textWidth: number
  textHeight: number
  lines: string[]
}

export interface ContentBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** 历史快照：只记录可序列化的元数据，不含图片字节 */
export interface ComicSnapshot {
  images: ComicImage[]
  bubbles: ComicBubble[]
  camera: CameraRect
}
