<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import Konva from 'konva'
import type {
  BubbleTemplate,
  BubbleType,
  CameraRect,
  ComicBubble,
  ComicImage,
  ComicSnapshot,
  ContentBounds
} from '@renderer/tools/comic-bubble/types'
import {
  BUBBLE_FONT_FAMILY,
  BUBBLE_LINE_HEIGHT,
  bubbleBounds,
  createBubbleTemplate,
  createTemplateBubble,
  layoutBubble,
  tailTip
} from '@renderer/tools/comic-bubble/layout'
import {
  createBubbleNode,
  createImageNode,
  renderExportToBlob
} from '@renderer/tools/comic-bubble/nodes'
import {
  deleteBubbleTemplate,
  loadAllTemplates,
  loadTemplateBlob,
  saveBubbleTemplate
} from '@renderer/tools/comic-bubble/templates'
import BubbleTemplateEditor from '@renderer/components/BubbleTemplateEditor.vue'

type Selection = { kind: 'image' | 'bubble'; id: string } | null
type CameraHandleRole = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

const BUBBLE_OPTIONS: { type: BubbleType; name: string }[] = [
  { type: 'rect', name: '旁白框' },
  { type: 'thought', name: '思考云' }
]

interface ImportImageFile {
  name: string
  bytes: Uint8Array
  mime: string
}

interface PanState {
  pointerId: number
  lastX: number
  lastY: number
}

const HANDLE_SIZE = 10
const MIN_CAMERA_SCREEN_SIZE = 48
const MAX_EXPORT_SIDE = 8192
const MIN_CAMERA_MARGIN = 0
const MAX_CAMERA_MARGIN = 200
const DEFAULT_CAMERA_MARGIN = 18
const CAMERA_HANDLE_ROLES: CameraHandleRole[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

interface TemplateEditorState {
  imageUrl: string
  blob: Blob
  fileName: string
  mime: string
  initial?: BubbleTemplate | null
}

const MAX_TEMPLATE_FILE_SIZE = 5 * 1024 * 1024
const TEMPLATE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

const wrapperRef = ref<HTMLDivElement | null>(null)
const containerRef = ref<HTMLDivElement | null>(null)
const editorRef = ref<HTMLTextAreaElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const templateFileInputRef = ref<HTMLInputElement | null>(null)

const images = ref<ComicImage[]>([])
const bubbles = ref<ComicBubble[]>([])
const camera = ref<CameraRect>({ x: 0, y: 0, width: 640, height: 480 })
const view = reactive({ x: 0, y: 0, scale: 1 })
const selected = ref<Selection>(null)
const editingBubbleId = ref<string | null>(null)
const editingText = ref('')
const busy = ref(false)
const exporting = ref(false)
const spaceHeld = ref(false)
const panning = ref(false)
const toast = ref<{ text: string; kind: 'ok' | 'error' } | null>(null)
const canUndo = ref(false)
const canRedo = ref(false)
const cameraMargin = ref(DEFAULT_CAMERA_MARGIN)
const templates = ref<BubbleTemplate[]>([])
const templateThumbUrls = ref<Record<string, string>>({})
const templateEditor = ref<TemplateEditorState | null>(null)
const templateManagerOpen = ref(false)
const templateDeleteConfirmId = ref<string | null>(null)

let stage: Konva.Stage | null = null
let worldLayer: Konva.Layer | null = null
let overlayLayer: Konva.Layer | null = null
let imageGroup: Konva.Group | null = null
let bubbleGroup: Konva.Group | null = null
let selectionRect: Konva.Rect | null = null
let tailHandle: Konva.Circle | null = null
let cameraBorder: Konva.Rect | null = null
let cameraHandles: { role: CameraHandleRole; node: Konva.Rect }[] = []
let dimRects: Konva.Rect[] = []
let resizeObserver: ResizeObserver | null = null
let toastTimer: number | null = null
let panState: PanState | null = null
let viewSyncRaf = 0
let selectionSyncRaf = 0
let cameraResize: { role: CameraHandleRole; start: CameraRect } | null = null
let imageImportCounter = 0
let history: ComicSnapshot[] = []
let historyIndex = 0

const bubbleNodes = new Map<string, Konva.Group>()
const imageNodes = new Map<string, Konva.Group>()
const imageElements = new Map<string, HTMLImageElement>()
const imageUrls = new Map<string, string>()
const templateImages = new Map<string, HTMLImageElement>()
const templateUrls = new Map<string, string>()

const templatesById = computed(() => {
  const map = new Map<string, BubbleTemplate>()
  for (const template of templates.value) map.set(template.id, template)
  return map
})

function templateForBubble(bubble: ComicBubble): BubbleTemplate | undefined {
  if (bubble.type !== 'template' || !bubble.templateId) return undefined
  return templatesById.value.get(bubble.templateId)
}

function bubbleLayout(bubble: ComicBubble): ReturnType<typeof layoutBubble> {
  return layoutBubble(bubble, templateForBubble(bubble))
}

const zoomLabel = computed(() => `${Math.round(view.scale * 100)}%`)
const cameraSizeLabel = computed(
  () => `${Math.round(camera.value.width)} × ${Math.round(camera.value.height)}`
)
const exportRatio = computed(() => computeExportRatio(camera.value.width, camera.value.height))
const exportScaleLabel = computed(() => {
  const value = Math.round(exportRatio.value * 10) / 10
  return `${value}x`
})
const editingBubble = computed(() => {
  const id = editingBubbleId.value
  if (!id) return null
  return bubbles.value.find((bubble) => bubble.id === id) ?? null
})
const selectedBubble = computed(() => {
  const current = selected.value
  if (!current || current.kind !== 'bubble') return null
  return bubbles.value.find((bubble) => bubble.id === current.id) ?? null
})

const editorStyle = computed<Record<string, string>>(() => {
  const bubble = editingBubble.value
  if (!bubble) return {} as Record<string, string>
  const layout = bubbleLayout({ ...bubble, text: editingText.value })
  const scale = view.scale
  const rawWidth = layout.textWidth * scale + 4
  const rawHeight = layout.textHeight * scale + 4
  const width = Math.max(36, rawWidth)
  const height = Math.max(24, rawHeight)
  const left =
    view.x + (bubble.x + layout.textX) * scale - 2 - (width - rawWidth) / 2
  const top =
    view.y + (bubble.y + layout.textY) * scale - 2 - (height - rawHeight) / 2
  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
    fontSize: `${bubble.fontSize * scale}px`,
    lineHeight: String(BUBBLE_LINE_HEIGHT),
    fontFamily: BUBBLE_FONT_FAMILY,
    textAlign: 'center'
  }
})

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function showToast(text: string, kind: 'ok' | 'error' = 'ok'): void {
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  toast.value = { text, kind }
  toastTimer = window.setTimeout(() => {
    toast.value = null
    toastTimer = null
  }, 3200)
}

function computeExportRatio(width: number, height: number): number {
  const maxSide = Math.max(width, height, 1)
  let ratio = 2
  if (maxSide * ratio > MAX_EXPORT_SIDE) ratio = MAX_EXPORT_SIDE / maxSide
  return Math.max(0.1, ratio)
}

function stageSize(): { width: number; height: number } {
  return {
    width: stage ? Math.max(1, stage.width()) : 1,
    height: stage ? Math.max(1, stage.height()) : 1
  }
}

function viewportWorldRect(): CameraRect {
  const { width, height } = stageSize()
  return {
    x: -view.x / view.scale,
    y: -view.y / view.scale,
    width: width / view.scale,
    height: height / view.scale
  }
}

function screenToWorld(x: number, y: number): { x: number; y: number } {
  return { x: (x - view.x) / view.scale, y: (y - view.y) / view.scale }
}

function screenRectToWorld(rect: CameraRect): CameraRect {
  return {
    x: (rect.x - view.x) / view.scale,
    y: (rect.y - view.y) / view.scale,
    width: rect.width / view.scale,
    height: rect.height / view.scale
  }
}

function cameraScreenRect(): CameraRect {
  return {
    x: view.x + camera.value.x * view.scale,
    y: view.y + camera.value.y * view.scale,
    width: camera.value.width * view.scale,
    height: camera.value.height * view.scale
  }
}

function defaultCameraRect(): CameraRect {
  const rect = viewportWorldRect()
  return {
    x: rect.x + rect.width * 0.08,
    y: rect.y + rect.height * 0.08,
    width: Math.max(120, rect.width * 0.84),
    height: Math.max(90, rect.height * 0.84)
  }
}

function contentBounds(): ContentBounds | null {
  let bounds: ContentBounds | null = null
  const include = (minX: number, minY: number, maxX: number, maxY: number): void => {
    if (!bounds) {
      bounds = { minX, minY, maxX, maxY }
      return
    }
    bounds.minX = Math.min(bounds.minX, minX)
    bounds.minY = Math.min(bounds.minY, minY)
    bounds.maxX = Math.max(bounds.maxX, maxX)
    bounds.maxY = Math.max(bounds.maxY, maxY)
  }
  for (const image of images.value) {
    const borderBleed = 4
    include(
      image.x - borderBleed,
      image.y - borderBleed,
      image.x + image.width + borderBleed,
      image.y + image.height + borderBleed
    )
  }
  for (const bubble of bubbles.value) {
    const b = bubbleBounds(bubble, templateForBubble(bubble))
    include(b.minX, b.minY, b.maxX, b.maxY)
  }
  return bounds
}

function refreshCursor(): void {
  if (!stage) return
  const cursor = panning.value ? 'grabbing' : spaceHeld.value ? 'grab' : 'default'
  stage.container().style.cursor = cursor
}

function setHoverCursor(cursor: string): void {
  if (!stage || spaceHeld.value || panning.value) return
  stage.container().style.cursor = cursor
}

function applyView(): void {
  if (!worldLayer || !stage) return
  worldLayer.scale({ x: view.scale, y: view.scale })
  worldLayer.position({ x: view.x, y: view.y })
  refreshCursor()
  stage.batchDraw()
}

// 平移、滚轮缩放等高频事件合并到每帧一次，减少重复的 Konva 重算与重绘
function scheduleViewSync(): void {
  if (viewSyncRaf) return
  viewSyncRaf = requestAnimationFrame(() => {
    viewSyncRaf = 0
    applyView()
    syncOverlay()
  })
}

function scheduleSelectionSync(): void {
  if (selectionSyncRaf) return
  selectionSyncRaf = requestAnimationFrame(() => {
    selectionSyncRaf = 0
    syncSelectionOverlay()
    stage?.batchDraw()
  })
}

function cancelScheduledSync(): void {
  if (viewSyncRaf) {
    cancelAnimationFrame(viewSyncRaf)
    viewSyncRaf = 0
  }
  if (selectionSyncRaf) {
    cancelAnimationFrame(selectionSyncRaf)
    selectionSyncRaf = 0
  }
}

function updateDimRects(screen: CameraRect): void {
  if (!stage || dimRects.length < 4) return
  const W = stage.width()
  const H = stage.height()
  const left = clamp(screen.x, 0, W)
  const top = clamp(screen.y, 0, H)
  const right = clamp(screen.x + screen.width, 0, W)
  const bottom = clamp(screen.y + screen.height, 0, H)
  dimRects[0].setAttrs({ x: 0, y: 0, width: W, height: top })
  dimRects[1].setAttrs({ x: 0, y: bottom, width: W, height: H - bottom })
  dimRects[2].setAttrs({ x: 0, y: top, width: left, height: bottom - top })
  dimRects[3].setAttrs({ x: right, y: top, width: W - right, height: bottom - top })
}

function cameraHandlePoint(rect: CameraRect, role: CameraHandleRole): { x: number; y: number } {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const right = rect.x + rect.width
  const bottom = rect.y + rect.height
  if (role === 'nw') return { x: rect.x, y: rect.y }
  if (role === 'n') return { x: cx, y: rect.y }
  if (role === 'ne') return { x: right, y: rect.y }
  if (role === 'e') return { x: right, y: cy }
  if (role === 'se') return { x: right, y: bottom }
  if (role === 's') return { x: cx, y: bottom }
  if (role === 'sw') return { x: rect.x, y: bottom }
  return { x: rect.x, y: cy }
}

function cursorForHandle(role: CameraHandleRole): string {
  if (role === 'n' || role === 's') return 'ns-resize'
  if (role === 'e' || role === 'w') return 'ew-resize'
  if (role === 'nw' || role === 'se') return 'nwse-resize'
  return 'nesw-resize'
}

function resizeScreenRect(
  start: CameraRect,
  role: CameraHandleRole,
  pointer: { x: number; y: number }
): CameraRect {
  let left = start.x
  let top = start.y
  let right = start.x + start.width
  let bottom = start.y + start.height
  if (role.includes('w')) left = Math.min(pointer.x, right - MIN_CAMERA_SCREEN_SIZE)
  if (role.includes('e')) right = Math.max(pointer.x, left + MIN_CAMERA_SCREEN_SIZE)
  if (role.includes('n')) top = Math.min(pointer.y, bottom - MIN_CAMERA_SCREEN_SIZE)
  if (role.includes('s')) bottom = Math.max(pointer.y, top + MIN_CAMERA_SCREEN_SIZE)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function syncCameraOverlay(skipHandle?: Konva.Rect): void {
  if (!cameraBorder) return
  const screen = cameraScreenRect()
  cameraBorder.setAttrs({
    x: screen.x,
    y: screen.y,
    width: screen.width,
    height: screen.height
  })
  updateDimRects(screen)
  for (const handle of cameraHandles) {
    if (skipHandle && handle.node === skipHandle) continue
    const point = cameraHandlePoint(screen, handle.role)
    handle.node.setAttrs({ x: point.x, y: point.y, visible: true })
  }
}

function syncSelectionOverlay(): void {
  if (!selectionRect || !tailHandle) return
  const current = selected.value
  if (!current) {
    selectionRect.visible(false)
    tailHandle.visible(false)
    return
  }
  const scale = view.scale
  if (current.kind === 'bubble') {
    const bubble = bubbles.value.find((item) => item.id === current.id)
    if (!bubble) {
      selected.value = null
      selectionRect.visible(false)
      tailHandle.visible(false)
      return
    }
    const layout = bubbleLayout(bubble)
    const x = view.x + bubble.x * scale
    const y = view.y + bubble.y * scale
    selectionRect.setAttrs({
      visible: true,
      x: x - 4,
      y: y - 4,
      width: layout.width * scale + 8,
      height: layout.height * scale + 8,
      fill: 'rgba(0, 113, 227, 0.03)'
    })
    if (bubble.type !== 'rect' && bubble.type !== 'template') {
      const tip = tailTip(bubble, layout)
      tailHandle.setAttrs({
        visible: true,
        x: view.x + tip.x * scale,
        y: view.y + tip.y * scale
      })
    } else {
      tailHandle.visible(false)
    }
  } else {
    const image = images.value.find((item) => item.id === current.id)
    if (!image) {
      selected.value = null
      selectionRect.visible(false)
      tailHandle.visible(false)
      return
    }
    selectionRect.setAttrs({
      visible: true,
      x: view.x + image.x * scale - 3,
      y: view.y + image.y * scale - 3,
      width: image.width * scale + 6,
      height: image.height * scale + 6,
      fill: 'rgba(0, 113, 227, 0.02)'
    })
    tailHandle.visible(false)
  }
}

function syncOverlay(): void {
  if (!stage) return
  syncSelectionOverlay()
  syncCameraOverlay()
  stage.batchDraw()
}

function select(next: Selection): void {
  selected.value = next
  syncOverlay()
}

function snapshotKey(snapshot: ComicSnapshot): string {
  return JSON.stringify(snapshot)
}

function captureSnapshot(): ComicSnapshot {
  return {
    images: images.value.map((image) => ({ ...image })),
    bubbles: bubbles.value.map((bubble) => ({ ...bubble, tail: { ...bubble.tail } })),
    camera: { ...camera.value }
  }
}

function updateHistoryFlags(): void {
  canUndo.value = historyIndex > 0
  canRedo.value = historyIndex < history.length - 1
}

function commitHistory(): void {
  const snapshot = captureSnapshot()
  const current = history[historyIndex]
  if (current && snapshotKey(current) === snapshotKey(snapshot)) {
    updateHistoryFlags()
    return
  }
  history = history.slice(0, historyIndex + 1)
  history.push(snapshot)
  if (history.length > 60) history.shift()
  historyIndex = history.length - 1
  updateHistoryFlags()
}

function restoreHistory(): void {
  const snapshot = history[historyIndex]
  if (!snapshot) return
  images.value = snapshot.images.map((image) => ({ ...image }))
  bubbles.value = snapshot.bubbles.map((bubble) => ({
    ...bubble,
    tail: { ...bubble.tail }
  }))
  camera.value = { ...snapshot.camera }
  editingBubbleId.value = null
  editingText.value = ''
  selected.value = null
  renderAll()
  updateHistoryFlags()
}

function undo(): void {
  if (historyIndex <= 0) return
  historyIndex -= 1
  restoreHistory()
}

function redo(): void {
  if (historyIndex >= history.length - 1) return
  historyIndex += 1
  restoreHistory()
}

function renderImages(): void {
  if (!imageGroup) return
  imageNodes.clear()
  imageGroup.destroyChildren()
  for (const image of images.value) {
    const element = imageElements.get(image.id)
    if (!element) continue
    const node = createImageNode(image, element, true)
    attachImageEvents(node, image.id)
    imageGroup.add(node)
    imageNodes.set(image.id, node)
  }
}

function renderBubbles(): void {
  if (!bubbleGroup) return
  bubbleNodes.clear()
  bubbleGroup.destroyChildren()
  for (const bubble of bubbles.value) {
    const node = buildBubbleNode(bubble)
    bubbleGroup.add(node)
    bubbleNodes.set(bubble.id, node)
  }
}

function renderAll(): void {
  if (!stage) return
  renderImages()
  renderBubbles()
  syncOverlay()
  stage.batchDraw()
}

function buildBubbleNode(bubble: ComicBubble): Konva.Group {
  const template = templateForBubble(bubble)
  const templateImage =
    bubble.templateId !== undefined ? templateImages.get(bubble.templateId) : undefined
  const node = createBubbleNode(bubble, bubbleLayout(bubble), true, template, templateImage)
  attachBubbleEvents(node, bubble.id)
  return node
}

function refreshBubbleNode(bubbleId: string): void {
  if (!bubbleGroup) return
  const bubble = bubbles.value.find((item) => item.id === bubbleId)
  if (!bubble) return
  const oldNode = bubbleNodes.get(bubbleId)
  const node = buildBubbleNode(bubble)
  if (oldNode) {
    const index = oldNode.zIndex()
    bubbleGroup.add(node)
    node.zIndex(index)
    oldNode.destroy()
  } else {
    bubbleGroup.add(node)
  }
  bubbleNodes.set(bubbleId, node)
  stage?.batchDraw()
}

function attachHover(node: Konva.Node, cursor: string): void {
  node.on('mouseenter', () => setHoverCursor(cursor))
  node.on('mouseleave', () => refreshCursor())
}

function attachBubbleEvents(node: Konva.Group, bubbleId: string): void {
  attachHover(node, 'move')
  node.on('mousedown touchstart', (e) => {
    e.cancelBubble = true
    if (editingBubbleId.value && editingBubbleId.value !== bubbleId) commitEdit()
    select({ kind: 'bubble', id: bubbleId })
  })
  node.on('dblclick dbltap', (e) => {
    e.cancelBubble = true
    select({ kind: 'bubble', id: bubbleId })
    void openEditor(bubbleId)
  })
  node.on('dragmove', () => {
    const bubble = bubbles.value.find((item) => item.id === bubbleId)
    if (!bubble) return
    bubble.x = node.x()
    bubble.y = node.y()
    scheduleSelectionSync()
  })
  node.on('dragend', () => {
    const bubble = bubbles.value.find((item) => item.id === bubbleId)
    if (!bubble) return
    bubble.x = node.x()
    bubble.y = node.y()
    if (selectionSyncRaf) {
      cancelAnimationFrame(selectionSyncRaf)
      selectionSyncRaf = 0
    }
    syncOverlay()
    commitHistory()
  })
}

function attachImageEvents(node: Konva.Group, imageId: string): void {
  attachHover(node, 'move')
  node.on('mousedown touchstart', (e) => {
    e.cancelBubble = true
    if (editingBubbleId.value) commitEdit()
    select({ kind: 'image', id: imageId })
  })
  node.on('dragmove', () => {
    const image = images.value.find((item) => item.id === imageId)
    if (!image) return
    image.x = node.x()
    image.y = node.y()
    scheduleSelectionSync()
  })
  node.on('dragend', () => {
    const image = images.value.find((item) => item.id === imageId)
    if (!image) return
    image.x = node.x()
    image.y = node.y()
    if (selectionSyncRaf) {
      cancelAnimationFrame(selectionSyncRaf)
      selectionSyncRaf = 0
    }
    syncOverlay()
    commitHistory()
  })
}

async function openEditor(bubbleId: string): Promise<void> {
  const bubble = bubbles.value.find((item) => item.id === bubbleId)
  if (!bubble) return
  if (editingBubbleId.value && editingBubbleId.value !== bubbleId) commitEdit()
  editingBubbleId.value = bubbleId
  editingText.value = bubble.text
  await nextTick()
  const editor = editorRef.value
  if (editor) {
    editor.focus()
    editor.select()
  }
}

function cancelEdit(): void {
  editingBubbleId.value = null
  editingText.value = ''
}

function commitEdit(): void {
  const id = editingBubbleId.value
  if (!id) return
  const bubble = bubbles.value.find((item) => item.id === id)
  const nextText = editingText.value
  editingBubbleId.value = null
  editingText.value = ''
  if (!bubble) return
  if (nextText !== bubble.text) {
    bubble.text = nextText
    refreshBubbleNode(id)
    syncOverlay()
    commitHistory()
  } else {
    syncOverlay()
  }
}

function onEditorKeydown(event: KeyboardEvent): void {
  event.stopPropagation()
  if (event.key === 'Escape') {
    event.preventDefault()
    cancelEdit()
    return
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    commitEdit()
  }
}

function onCameraMarginChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const parsed = Number(input.value)
  if (!Number.isFinite(parsed) || input.value.trim() === '') {
    input.value = String(cameraMargin.value)
    return
  }
  const next = Math.min(
    MAX_CAMERA_MARGIN,
    Math.max(MIN_CAMERA_MARGIN, Math.round(parsed))
  )
  input.value = String(next)
  if (next === cameraMargin.value) return
  cameraMargin.value = next
  if (contentBounds()) fitCameraToContent()
}

function addBubble(type: BubbleType): void {
  if (editingBubbleId.value) commitEdit()
  if (!stage || !bubbleGroup) return
  const bubble: ComicBubble = {
    id: makeId(),
    ...createBubbleTemplate(type),
    x: 0,
    y: 0
  }
  const layout = bubbleLayout(bubble)
  const center = viewportWorldRect()
  const cascade = (bubbles.value.length % 6) * 18
  bubble.x = center.x + center.width / 2 - layout.width / 2 + cascade
  bubble.y = center.y + center.height / 2 - layout.height / 2 + cascade
  bubbles.value.push(bubble)
  const node = buildBubbleNode(bubble)
  bubbleGroup.add(node)
  bubbleNodes.set(bubble.id, node)
  select({ kind: 'bubble', id: bubble.id })
  commitHistory()
  void openEditor(bubble.id)
}

function addTemplateBubble(template: BubbleTemplate): void {
  if (editingBubbleId.value) commitEdit()
  if (!stage || !bubbleGroup) return
  if (!templateImages.has(template.id)) {
    showToast('模板图片尚未加载完成，请稍后重试', 'error')
    return
  }
  const bubble: ComicBubble = {
    id: makeId(),
    ...createTemplateBubble(template),
    x: 0,
    y: 0
  }
  const layout = bubbleLayout(bubble)
  const center = viewportWorldRect()
  const cascade = (bubbles.value.length % 6) * 18
  bubble.x = center.x + center.width / 2 - layout.width / 2 + cascade
  bubble.y = center.y + center.height / 2 - layout.height / 2 + cascade
  bubbles.value.push(bubble)
  const node = buildBubbleNode(bubble)
  bubbleGroup.add(node)
  bubbleNodes.set(bubble.id, node)
  select({ kind: 'bubble', id: bubble.id })
  commitHistory()
  void openEditor(bubble.id)
}

function refreshTemplateThumbs(): void {
  templateThumbUrls.value = Object.fromEntries(templateUrls)
}

function closeTemplateEditor(): void {
  if (templateEditor.value) {
    URL.revokeObjectURL(templateEditor.value.imageUrl)
  }
  templateEditor.value = null
}

function closeTemplateManager(): void {
  templateManagerOpen.value = false
  templateDeleteConfirmId.value = null
}

async function loadTemplatesFromStore(): Promise<void> {
  try {
    const list = await loadAllTemplates()
    templates.value = list
    for (const template of list) {
      if (templateImages.has(template.id)) continue
      try {
        const blob = await loadTemplateBlob(template.id)
        if (!blob) continue
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const { image, url } = await decodeImage(
          template.name,
          bytes,
          template.source.mime || blob.type
        )
        templateImages.set(template.id, image)
        templateUrls.set(template.id, url)
      } catch {
        // 单个模板图片损坏时跳过，不影响其它模板。
      }
    }
    refreshTemplateThumbs()
    const hasTemplateBubbles = bubbles.value.some((bubble) => bubble.type === 'template')
    if (hasTemplateBubbles) {
      renderBubbles()
      syncOverlay()
    }
  } catch (error) {
    showToast(`读取自定义模板失败：${errorMessage(error)}`, 'error')
  }
}

function detectImageMime(bytes: Uint8Array): string | null {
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
  return null
}

function clipboardImageName(mime: string, prefix = '剪贴板气泡'): string {
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/avif': 'avif'
  }
  return `${prefix}-${Date.now()}.${map[mime] ?? 'png'}`
}

function openTemplateEditorForFile(name: string, bytes: Uint8Array): void {
  const type = detectImageMime(bytes)
  if (!type) {
    showToast(
      '图片无法导入：文件不是有效的 PNG / JPG / WebP，可能被安全软件加密或拦截。可改用「粘贴」按钮或直接按 Ctrl+V 粘贴图片。',
      'error'
    )
    return
  }
  if (bytes.byteLength > MAX_TEMPLATE_FILE_SIZE) {
    showToast('模板图片不能超过 5MB', 'error')
    return
  }
  closeTemplateEditor()
  const blob = new Blob([toArrayBuffer(bytes)], { type })
  const url = URL.createObjectURL(blob)
  templateEditor.value = {
    imageUrl: url,
    blob,
    fileName: name,
    mime: type
  }
}

async function openTemplatePicker(): Promise<void> {
  if (busy.value) return
  closeTemplateManager()
  const api = window.api
  if (api?.pickImages) {
    try {
      busy.value = true
      const result = await api.pickImages()
      if (result.canceled || !result.files || result.files.length === 0) return
      const file = result.files[0]
      openTemplateEditorForFile(file.name, file.data)
    } catch (error) {
      showToast(`选择模板图片失败：${errorMessage(error)}。可改用「粘贴」导入图片。`, 'error')
    } finally {
      busy.value = false
    }
    return
  }
  templateFileInputRef.value?.click()
}

async function onTemplateFileInputChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    openTemplateEditorForFile(file.name, bytes)
  } catch (error) {
    showToast(`读取模板图片失败：${errorMessage(error)}`, 'error')
  }
}

async function openTemplateEditorFromClipboard(): Promise<void> {
  if (busy.value || templateEditor.value) return
  if (!navigator.clipboard?.read) {
    showToast('当前环境无法直接读取剪贴板，请复制图片后按 Ctrl+V 粘贴', 'error')
    return
  }
  busy.value = true
  try {
    const items = await navigator.clipboard.read()
    for (const item of items) {
      const type = item.types.find((entry) => TEMPLATE_MIME_TYPES.has(entry))
      if (!type) continue
      const blob = await item.getType(type)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      closeTemplateManager()
      openTemplateEditorForFile(clipboardImageName(detectImageMime(bytes) ?? type), bytes)
      return
    }
    showToast('剪贴板里没有可用的 PNG / JPG / WebP 图片', 'error')
  } catch {
    showToast('无法读取剪贴板，请复制图片后按 Ctrl+V 粘贴', 'error')
  } finally {
    busy.value = false
  }
}

function onWindowPaste(event: ClipboardEvent): void {
  if (templateEditor.value) return
  if (isTypingTarget(event.target)) return
  const data = event.clipboardData
  if (!data) return

  let file: File | null = null
  let declaredType = ''
  for (const entry of Array.from(data.items ?? [])) {
    if (entry.kind !== 'file' || !entry.type.startsWith('image/')) continue
    const candidate = entry.getAsFile()
    if (!candidate) continue
    file = candidate
    declaredType = entry.type
    break
  }
  if (!file) {
    const entry = Array.from(data.files ?? []).find((item) => item.type.startsWith('image/')) ?? null
    if (entry) {
      file = entry
      declaredType = entry.type
    }
  }
  if (!file) return
  event.preventDefault()
  const clipboardFile: File = file
  const type = declaredType || clipboardFile.type
  const asTemplate = templateManagerOpen.value
  if (asTemplate && !TEMPLATE_MIME_TYPES.has(type)) {
    showToast('剪贴板图片格式不支持，请使用 PNG / JPG / WebP', 'error')
    return
  }
  if (asTemplate) closeTemplateManager()
  void clipboardFile
    .arrayBuffer()
    .then(async (buffer) => {
      const bytes = new Uint8Array(buffer)
      if (asTemplate) {
        openTemplateEditorForFile(clipboardImageName(type), bytes)
      } else {
        await importImageFiles([
          { name: clipboardImageName(type, '剪贴板图片'), bytes, mime: type }
        ])
      }
    })
    .catch((error) => {
      showToast(`读取剪贴板图片失败：${errorMessage(error)}`, 'error')
    })
}

async function editTemplate(template: BubbleTemplate): Promise<void> {
  if (busy.value) return
  closeTemplateManager()
  try {
    const blob = await loadTemplateBlob(template.id)
    if (!blob) {
      showToast('找不到该模板的图片文件', 'error')
      return
    }
    closeTemplateEditor()
    const url = URL.createObjectURL(blob)
    templateEditor.value = {
      imageUrl: url,
      blob,
      fileName: template.name,
      mime: template.source.mime || blob.type,
      initial: template
    }
  } catch (error) {
    showToast(`读取模板失败：${errorMessage(error)}`, 'error')
  }
}

async function onTemplateSave(template: BubbleTemplate, blob: Blob): Promise<void> {
  try {
    busy.value = true
    await saveBubbleTemplate(template, blob)
    const previousUrl = templateUrls.get(template.id)
    if (previousUrl) URL.revokeObjectURL(previousUrl)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const { image, url } = await decodeImage(
      template.name,
      bytes,
      template.source.mime || blob.type
    )
    templateImages.set(template.id, image)
    templateUrls.set(template.id, url)
    refreshTemplateThumbs()
    const existingIndex = templates.value.findIndex((item) => item.id === template.id)
    if (existingIndex >= 0) templates.value.splice(existingIndex, 1, template)
    else templates.value = [...templates.value, template]
    let references = false
    for (const bubble of bubbles.value) {
      if (bubble.templateId !== template.id) continue
      references = true
      bubble.maxWidth = template.maxTextWidth
    }
    if (references) {
      renderBubbles()
      syncOverlay()
    }
    closeTemplateEditor()
    showToast('模板已保存')
  } catch (error) {
    showToast(`保存模板失败：${errorMessage(error)}`, 'error')
  } finally {
    busy.value = false
  }
}

async function deleteTemplate(template: BubbleTemplate): Promise<void> {
  if (busy.value) return
  if (bubbles.value.some((bubble) => bubble.templateId === template.id)) {
    showToast('画布中正在使用这个模板，请先删除对应气泡', 'error')
    return
  }
  if (templateDeleteConfirmId.value !== template.id) {
    templateDeleteConfirmId.value = template.id
    return
  }
  try {
    busy.value = true
    await deleteBubbleTemplate(template.id)
    const url = templateUrls.get(template.id)
    if (url) URL.revokeObjectURL(url)
    templateUrls.delete(template.id)
    templateImages.delete(template.id)
    templates.value = templates.value.filter((item) => item.id !== template.id)
    templateDeleteConfirmId.value = null
    refreshTemplateThumbs()
    showToast('模板已删除')
  } catch (error) {
    showToast(`删除模板失败：${errorMessage(error)}`, 'error')
  } finally {
    busy.value = false
  }
}

function openTemplateManager(): void {
  templateDeleteConfirmId.value = null
  templateManagerOpen.value = true
}

function deleteSelected(): void {
  if (editingBubbleId.value) commitEdit()
  const current = selected.value
  if (!current) return
  if (current.kind === 'bubble') {
    const index = bubbles.value.findIndex((item) => item.id === current.id)
    if (index < 0) return
    bubbleNodes.get(current.id)?.destroy()
    bubbleNodes.delete(current.id)
    bubbles.value.splice(index, 1)
  } else {
    const index = images.value.findIndex((item) => item.id === current.id)
    if (index < 0) return
    imageNodes.get(current.id)?.destroy()
    imageNodes.delete(current.id)
    images.value.splice(index, 1)
  }
  selected.value = null
  syncOverlay()
  commitHistory()
}

function fitView(): void {
  const bounds = contentBounds()
  if (!bounds) {
    view.x = 0
    view.y = 0
    view.scale = 1
    applyView()
    syncOverlay()
    return
  }
  const { width, height } = stageSize()
  const contentWidth = Math.max(1, bounds.maxX - bounds.minX)
  const contentHeight = Math.max(1, bounds.maxY - bounds.minY)
  const scale = clamp(
    Math.min(Math.max(120, width - 160) / contentWidth, Math.max(120, height - 140) / contentHeight),
    0.05,
    3
  )
  view.scale = scale
  view.x = (width - contentWidth * scale) / 2 - bounds.minX * scale
  view.y = (height - contentHeight * scale) / 2 - bounds.minY * scale
  applyView()
  syncOverlay()
}

function fitCameraToContent(commit = true): void {
  const bounds = contentBounds()
  if (!bounds) {
    camera.value = defaultCameraRect()
  } else {
    const padding = cameraMargin.value
    camera.value = {
      x: bounds.minX - padding,
      y: bounds.minY - padding,
      width: Math.max(80, bounds.maxX - bounds.minX + padding * 2),
      height: Math.max(80, bounds.maxY - bounds.minY + padding * 2)
    }
  }
  syncOverlay()
  if (commit) commitHistory()
}

function mimeFromName(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    avif: 'image/avif'
  }
  return map[ext] ?? 'application/octet-stream'
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function decodeImage(
  name: string,
  bytes: Uint8Array,
  mime: string
): Promise<{ image: HTMLImageElement; url: string }> {
  const type = mime || mimeFromName(name)
  const blob = new Blob([toArrayBuffer(bytes)], { type })
  const url = URL.createObjectURL(blob)
  const image = new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('无法解码图片'))
      image.src = url
    })
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error('图片尺寸无效')
    }
    return { image, url }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

async function importImageFiles(files: ImportImageFile[]): Promise<void> {
  if (files.length === 0) return
  busy.value = true
  try {
    const viewport = viewportWorldRect()
    const maxWidth = Math.max(120, viewport.width * 0.72)
    const maxHeight = Math.max(120, viewport.height * 0.72)
    const added: ComicImage[] = []
    let failed = 0
    for (const file of files) {
      try {
        const { image, url } = await decodeImage(file.name, file.bytes, file.mime)
        const fit = Math.min(
          maxWidth / image.naturalWidth,
          maxHeight / image.naturalHeight,
          1.5
        )
        const width = Math.max(16, image.naturalWidth * fit)
        const height = Math.max(16, image.naturalHeight * fit)
        const offset = (imageImportCounter % 5) * 20
        imageImportCounter += 1
        const centerX = viewport.x + viewport.width / 2 + offset
        const centerY = viewport.y + viewport.height / 2 + offset
        const meta: ComicImage = {
          id: makeId(),
          name: file.name,
          x: centerX - width / 2,
          y: centerY - height / 2,
          width,
          height
        }
        imageElements.set(meta.id, image)
        imageUrls.set(meta.id, url)
        added.push(meta)
      } catch {
        failed += 1
      }
    }
    if (added.length > 0) {
      const wasEmpty = images.value.length === 0
      images.value = [...images.value, ...added]
      renderImages()
      if (wasEmpty) fitCameraToContent(false)
      selected.value = null
      syncOverlay()
      commitHistory()
    }
    if (added.length > 0 && failed === 0) {
      showToast(`已导入 ${added.length} 张图片`)
    } else if (added.length > 0) {
      showToast(`已导入 ${added.length} 张，${failed} 张失败`, 'error')
    } else {
      showToast('图片导入失败，请确认文件是有效的图片', 'error')
    }
  } finally {
    busy.value = false
  }
}

async function openImagePicker(): Promise<void> {
  if (busy.value) return
  if (editingBubbleId.value) commitEdit()
  const api = window.api
  if (api?.pickImages) {
    try {
      busy.value = true
      const result = await api.pickImages()
      if (result.canceled || !result.files || result.files.length === 0) return
      await importImageFiles(
        result.files.map((file) => ({ name: file.name, bytes: file.data, mime: file.mime }))
      )
    } catch (error) {
      showToast(`选择图片失败：${errorMessage(error)}`, 'error')
    } finally {
      busy.value = false
    }
    return
  }
  fileInputRef.value?.click()
}

function isImageFile(file: File): boolean {
  return (
    file.type.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name)
  )
}

async function importWebFiles(files: File[]): Promise<void> {
  const validFiles = files.filter(isImageFile)
  if (validFiles.length === 0) return
  busy.value = true
  try {
    const items: ImportImageFile[] = []
    for (const file of validFiles) {
      items.push({
        name: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
        mime: file.type || mimeFromName(file.name)
      })
    }
    await importImageFiles(items)
  } catch (error) {
    showToast(`读取图片失败：${errorMessage(error)}`, 'error')
  } finally {
    busy.value = false
  }
}

async function openCanvasImageFromClipboard(): Promise<void> {
  if (busy.value) return
  if (editingBubbleId.value) commitEdit()
  if (!navigator.clipboard?.read) {
    showToast('当前环境无法直接读取剪贴板，请复制图片后按 Ctrl+V 粘贴', 'error')
    return
  }
  busy.value = true
  try {
    const items = await navigator.clipboard.read()
    for (const item of items) {
      const type = item.types.find((entry) => entry.startsWith('image/'))
      if (!type) continue
      const blob = await item.getType(type)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      await importImageFiles([
        { name: clipboardImageName(type, '剪贴板图片'), bytes, mime: type }
      ])
      return
    }
    showToast('剪贴板里没有图片，请先复制一张图片', 'error')
  } catch {
    showToast('无法读取剪贴板，请复制图片后按 Ctrl+V 粘贴', 'error')
  } finally {
    busy.value = false
  }
}

async function onFileInputChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  await importWebFiles(files)
}

function onDragOver(event: DragEvent): void {
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onDropFiles(event: DragEvent): void {
  const files = Array.from(event.dataTransfer?.files ?? [])
  void importWebFiles(files)
}

function onWrapperWheel(event: WheelEvent): void {
  if (!stage || !(event.target instanceof HTMLCanvasElement)) return
  event.preventDefault()
  const container = stage.container()
  const rect = container.getBoundingClientRect()
  const px = event.clientX - rect.left
  const py = event.clientY - rect.top
  const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
  const factor = Math.exp(-delta * 0.0015)
  const nextScale = clamp(view.scale * factor, 0.1, 4)
  if (nextScale === view.scale) return
  const worldX = (px - view.x) / view.scale
  const worldY = (py - view.y) / view.scale
  view.scale = nextScale
  view.x = px - worldX * nextScale
  view.y = py - worldY * nextScale
  scheduleViewSync()
}

function onPanMove(event: PointerEvent): void {
  if (!panState || event.pointerId !== panState.pointerId) return
  const dx = event.clientX - panState.lastX
  const dy = event.clientY - panState.lastY
  panState.lastX = event.clientX
  panState.lastY = event.clientY
  view.x += dx
  view.y += dy
  scheduleViewSync()
}

function stopPan(): void {
  if (!panState) return
  panState = null
  panning.value = false
  window.removeEventListener('pointermove', onPanMove)
  window.removeEventListener('pointerup', onPanEnd)
  window.removeEventListener('pointercancel', onPanEnd)
  refreshCursor()
}

function onPanEnd(event: PointerEvent): void {
  if (!panState || event.pointerId !== panState.pointerId) return
  stopPan()
}

function onWrapperPointerDown(event: PointerEvent): void {
  if (!stage) return
  if (!(event.target instanceof HTMLCanvasElement)) return
  const spacePan = spaceHeld.value && event.button === 0
  const middlePan = event.button === 1
  let backgroundPan = false
  if (event.button === 0 && !spacePan) {
    const rect = stage.container().getBoundingClientRect()
    const pos = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    backgroundPan = stage.getIntersection(pos) === null
  }
  if (!spacePan && !middlePan && !backgroundPan) return
  if (editingBubbleId.value) commitEdit()
  if (backgroundPan) selected.value = null
  event.preventDefault()
  event.stopPropagation()
  panState = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY }
  panning.value = true
  refreshCursor()
  window.addEventListener('pointermove', onPanMove)
  window.addEventListener('pointerup', onPanEnd)
  window.addEventListener('pointercancel', onPanEnd)
  syncOverlay()
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.tagName !== 'string') return false
  return (
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'INPUT' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  )
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.tagName !== 'string') return false
  if (isTypingTarget(target)) return true
  if (typeof el.closest === 'function') {
    return Boolean(el.closest('button, a, [role="button"]'))
  }
  return false
}

function onWindowKeyDown(event: KeyboardEvent): void {
  if (templateEditor.value || templateManagerOpen.value) return
  if (event.code === 'Space') {
    if (isInteractiveTarget(event.target)) return
    if (!editingBubbleId.value) {
      if (!spaceHeld.value) {
        spaceHeld.value = true
        refreshCursor()
      }
      event.preventDefault()
    }
    return
  }
  if (isTypingTarget(event.target)) return
  if (event.key === 'Escape') {
    if (selected.value) {
      selected.value = null
      syncOverlay()
    }
    return
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && selected.value) {
    event.preventDefault()
    deleteSelected()
    return
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase()
    if (key === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    } else if (key === 'y') {
      event.preventDefault()
      redo()
    }
  }
}

function onWindowKeyUp(event: KeyboardEvent): void {
  if (event.code === 'Space' && spaceHeld.value) {
    spaceHeld.value = false
    refreshCursor()
  }
}

function onWindowBlur(): void {
  if (spaceHeld.value) spaceHeld.value = false
  stopPan()
  refreshCursor()
}

function handleResize(): void {
  if (!stage || !containerRef.value) return
  const width = Math.max(1, containerRef.value.clientWidth)
  const height = Math.max(1, containerRef.value.clientHeight)
  if (width !== stage.width() || height !== stage.height()) {
    stage.size({ width, height })
    syncOverlay()
  }
}

function setupCameraHandle(role: CameraHandleRole, node: Konva.Rect): void {
  attachHover(node, cursorForHandle(role))
  node.on('mousedown touchstart', (e) => {
    e.cancelBubble = true
    if (editingBubbleId.value) commitEdit()
  })
  node.on('dragstart', () => {
    cameraResize = { role, start: cameraScreenRect() }
  })
  node.on('dragmove', () => {
    if (!cameraResize || !stage) return
    const pointer = stage.getPointerPosition()
    if (!pointer) return
    const next = resizeScreenRect(cameraResize.start, role, pointer)
    camera.value = screenRectToWorld(next)
    syncCameraOverlay(node)
    stage.batchDraw()
  })
  node.on('dragend', () => {
    cameraResize = null
    syncOverlay()
    commitHistory()
  })
}

function createOverlayNodes(): void {
  if (!overlayLayer) return
  dimRects = [0, 1, 2, 3].map(() => {
    const rect = new Konva.Rect({
      fill: 'rgba(17, 19, 24, 0.36)',
      listening: false,
      name: 'camera-dim'
    })
    overlayLayer?.add(rect)
    return rect
  })

  const selection = new Konva.Rect({
    visible: false,
    listening: false,
    stroke: '#0071e3',
    strokeWidth: 1.5,
    dash: [6, 5],
    cornerRadius: 8,
    fill: 'rgba(0, 113, 227, 0.03)',
    name: 'selection-outline'
  })
  selectionRect = selection
  overlayLayer.add(selection)

  const handle = new Konva.Circle({
    visible: false,
    radius: 6,
    fill: '#ffffff',
    stroke: '#0071e3',
    strokeWidth: 2,
    draggable: true,
    name: 'tail-handle'
  })
  tailHandle = handle
  overlayLayer.add(handle)
  attachHover(handle, 'crosshair')
  handle.on('mousedown touchstart', (e) => {
    e.cancelBubble = true
    if (editingBubbleId.value) commitEdit()
  })
  handle.on('dragmove', () => {
    const current = selected.value
    if (!current || current.kind !== 'bubble') return
    const bubble = bubbles.value.find((item) => item.id === current.id)
    if (!bubble) return
    const layout = bubbleLayout(bubble)
    const world = screenToWorld(handle.x(), handle.y())
    bubble.tail = {
      dx: world.x - (bubble.x + layout.width / 2),
      dy: world.y - (bubble.y + layout.height / 2)
    }
    refreshBubbleNode(bubble.id)
  })
  handle.on('dragend', () => {
    syncOverlay()
    commitHistory()
  })

  const border = new Konva.Rect({
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    fillEnabled: false,
    stroke: '#0071e3',
    strokeWidth: 2,
    hitStrokeWidth: 18,
    draggable: true,
    name: 'camera-frame'
  })
  cameraBorder = border
  overlayLayer.add(border)
  attachHover(border, 'move')
  border.on('mousedown touchstart', (e) => {
    e.cancelBubble = true
    if (editingBubbleId.value) commitEdit()
  })
  border.on('dragstart', () => {
    for (const item of cameraHandles) item.node.visible(false)
  })
  border.on('dragmove', () => {
    if (!cameraBorder) return
    updateDimRects({
      x: cameraBorder.x(),
      y: cameraBorder.y(),
      width: cameraBorder.width(),
      height: cameraBorder.height()
    })
    stage?.batchDraw()
  })
  border.on('dragend', () => {
    if (!cameraBorder) return
    camera.value = screenRectToWorld({
      x: cameraBorder.x(),
      y: cameraBorder.y(),
      width: cameraBorder.width(),
      height: cameraBorder.height()
    })
    syncOverlay()
    commitHistory()
  })

  cameraHandles = CAMERA_HANDLE_ROLES.map((role) => {
    const node = new Konva.Rect({
      width: HANDLE_SIZE,
      height: HANDLE_SIZE,
      offsetX: HANDLE_SIZE / 2,
      offsetY: HANDLE_SIZE / 2,
      fill: '#ffffff',
      stroke: '#0071e3',
      strokeWidth: 2,
      cornerRadius: 3,
      draggable: true,
      name: 'camera-handle'
    })
    overlayLayer?.add(node)
    setupCameraHandle(role, node)
    return { role, node }
  })
  syncCameraOverlay()
}

function setupStage(): void {
  const container = containerRef.value
  if (!container) return
  const width = Math.max(1, container.clientWidth || 800)
  const height = Math.max(1, container.clientHeight || 600)
  const konvaStage = new Konva.Stage({ container, width, height })
  stage = konvaStage
  worldLayer = new Konva.Layer()
  overlayLayer = new Konva.Layer()
  konvaStage.add(worldLayer)
  konvaStage.add(overlayLayer)
  imageGroup = new Konva.Group()
  bubbleGroup = new Konva.Group()
  worldLayer.add(imageGroup)
  worldLayer.add(bubbleGroup)
  camera.value = defaultCameraRect()
  applyView()
  createOverlayNodes()
  syncOverlay()
  history = [captureSnapshot()]
  historyIndex = 0
  updateHistoryFlags()
  resizeObserver = new ResizeObserver(() => handleResize())
  resizeObserver.observe(container)
}

function disposeStage(): void {
  stopPan()
  cancelScheduledSync()
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer)
    toastTimer = null
  }
  stage?.destroy()
  stage = null
  worldLayer = null
  overlayLayer = null
  imageGroup = null
  bubbleGroup = null
  selectionRect = null
  tailHandle = null
  cameraBorder = null
  cameraHandles = []
  dimRects = []
  bubbleNodes.clear()
  imageNodes.clear()
  for (const url of imageUrls.values()) URL.revokeObjectURL(url)
  imageUrls.clear()
  imageElements.clear()
  for (const url of templateUrls.values()) URL.revokeObjectURL(url)
  templateUrls.clear()
  templateImages.clear()
  templateThumbUrls.value = {}
}

function timestamp(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function exportPng(): Promise<void> {
  if (exporting.value) return
  if (editingBubbleId.value) commitEdit()
  if (images.value.length === 0 && bubbles.value.length === 0) {
    showToast('先导入图片或添加气泡，再导出图片', 'error')
    return
  }
  exporting.value = true
  try {
    await nextTick()
    const ratio = computeExportRatio(camera.value.width, camera.value.height)
    const blob = await renderExportToBlob({
      images: images.value,
      bubbles: bubbles.value,
      imageElements,
      camera: camera.value,
      pixelRatio: ratio,
      templates: templatesById.value,
      templateElements: templateImages
    })
    const name = `漫画气泡-${timestamp()}.png`
    const api = window.api
    if (api?.saveFile) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const result = await api.saveFile(name, bytes)
      if (result.canceled) return
      showToast(result.path ? `已导出：${result.path}` : '已导出图片')
    } else {
      downloadBlob(blob, name)
      showToast(`已开始下载 ${name}`)
    }
  } catch (error) {
    showToast(`导出失败：${errorMessage(error)}`, 'error')
  } finally {
    exporting.value = false
  }
}

onMounted(() => {
  void loadTemplatesFromStore()
  window.addEventListener('keydown', onWindowKeyDown)
  window.addEventListener('keyup', onWindowKeyUp)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('paste', onWindowPaste)
  void nextTick().then(() => {
    const wrapper = wrapperRef.value
    if (wrapper) {
      wrapper.addEventListener('wheel', onWrapperWheel, { passive: false, capture: true })
      wrapper.addEventListener('pointerdown', onWrapperPointerDown, true)
    }
    setupStage()
  })
})

onBeforeUnmount(() => {
  const wrapper = wrapperRef.value
  if (wrapper) {
    wrapper.removeEventListener('wheel', onWrapperWheel, true)
    wrapper.removeEventListener('pointerdown', onWrapperPointerDown, true)
  }
  window.removeEventListener('keydown', onWindowKeyDown)
  window.removeEventListener('keyup', onWindowKeyUp)
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('paste', onWindowPaste)
  closeTemplateEditor()
  closeTemplateManager()
  disposeStage()
})
</script>

<template>
  <div class="comic-page">
    <header class="comic-head">
      <div class="head-text">
        <div class="eyebrow">漫画工具</div>
        <h1>漫画气泡</h1>
        <p class="sub">导入 AI 漫画，在对白气泡里输入文字，框选区域后导出图片。</p>
      </div>
      <div class="head-actions">
        <button class="btn secondary small" :disabled="busy" @click="openImagePicker">
          {{ busy ? '导入中…' : '导入图片' }}
        </button>
        <button
          class="btn ghost small"
          :disabled="busy"
          title="从剪贴板粘贴图片到画布（Ctrl+V）"
          @click="openCanvasImageFromClipboard"
        >
          粘贴图片
        </button>
        <button class="btn ghost small" :disabled="!canUndo" title="撤销 (Ctrl+Z)" @click="undo">
          撤销
        </button>
        <button
          class="btn ghost small"
          :disabled="!canRedo"
          title="重做 (Ctrl+Shift+Z)"
          @click="redo"
        >
          重做
        </button>
        <button
          class="btn primary small"
          :disabled="exporting || (!images.length && !bubbles.length)"
          @click="exportPng"
        >
          <span v-if="exporting" class="spinner" />
          {{ exporting ? '导出中…' : '导出 PNG' }}
        </button>
      </div>
    </header>

    <div class="comic-toolbar">
      <div class="tool-group">
        <span class="group-label">气泡</span>
        <div class="bubble-picker" role="group" aria-label="选择气泡样式">
          <button
            v-for="option in BUBBLE_OPTIONS"
            :key="option.type"
            class="bubble-option"
            :class="{ active: selectedBubble?.type === option.type }"
            :title="`添加${option.name}`"
            :aria-label="`添加${option.name}`"
            @click="addBubble(option.type)"
          >
            <span class="bubble-thumb" aria-hidden="true">
              <svg viewBox="0 0 48 32" fill="none" xmlns="http://www.w3.org/2000/svg">
                <template v-if="option.type === 'rect'">
                  <rect
                    x="5"
                    y="6"
                    width="38"
                    height="20"
                    rx="4.5"
                    fill="#ffffff"
                    stroke="#1d1d1f"
                    stroke-width="1.5"
                  />
                </template>
                <template v-else>
                  <circle
                    cx="15"
                    cy="27"
                    r="2.3"
                    fill="#ffffff"
                    stroke="#1d1d1f"
                    stroke-width="1.5"
                  />
                  <circle
                    cx="11"
                    cy="30.5"
                    r="1.5"
                    fill="#ffffff"
                    stroke="#1d1d1f"
                    stroke-width="1.5"
                  />
                  <path
                    d="M11 18 C5.5 18 3.8 12 8.5 9.5 C8 4.5 14 2.5 17 6 C19 1.8 27 1.8 28.5 6 C32 3 39 5.5 36.5 10.5 C42 12.5 40.5 18.5 35 19 C34.5 23 28 24 25 21.5 C22 24 16.5 23.5 15 20.5 C14 19.5 13 18.8 11 18 Z"
                    fill="#ffffff"
                    stroke="#1d1d1f"
                    stroke-width="1.5"
                    stroke-linejoin="round"
                  />
                </template>
              </svg>
            </span>
            <span class="bubble-name">{{ option.name }}</span>
          </button>
          <button
            v-for="template in templates"
            :key="template.id"
            class="bubble-option template-option"
            :class="{
              active:
                selectedBubble?.type === 'template' &&
                selectedBubble?.templateId === template.id
            }"
            type="button"
            :title="`添加${template.name}`"
            :aria-label="`添加${template.name}`"
            @click="addTemplateBubble(template)"
          >
            <span class="bubble-thumb template-thumb" aria-hidden="true">
              <img
                v-if="templateThumbUrls[template.id]"
                :src="templateThumbUrls[template.id]"
                alt=""
                loading="lazy"
                decoding="async"
              />
            </span>
            <span class="bubble-name">{{ template.name }}</span>
          </button>
          <button
            class="bubble-option template-add"
            type="button"
            title="导入自定义气泡模板"
            aria-label="导入自定义气泡模板"
            :disabled="busy"
            @click="openTemplatePicker"
          >
            <span class="bubble-thumb template-add-thumb" aria-hidden="true">+</span>
            <span class="bubble-name">自定义</span>
          </button>
          <button
            class="bubble-option template-add template-paste"
            type="button"
            title="从剪贴板粘贴图片作为气泡模板（Ctrl+V）"
            aria-label="从剪贴板粘贴图片作为气泡模板"
            :disabled="busy"
            @click="openTemplateEditorFromClipboard"
          >
            <span class="bubble-thumb template-add-thumb" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <rect x="6" y="4" width="12" height="16" rx="2" />
                <path d="M9 4h6v3H9z" />
                <path d="M9 11h6M9 15h4" />
              </svg>
            </span>
            <span class="bubble-name">粘贴</span>
          </button>
        </div>
        <button
          v-if="templates.length"
          class="tool-btn template-manage"
          type="button"
          title="管理自定义模板"
          @click="openTemplateManager"
        >
          模板
        </button>
        <span class="tool-divider" />
        <button class="tool-btn danger" :disabled="!selected" @click="deleteSelected">
          删除所选
        </button>
      </div>
      <div class="tool-group">
        <span class="group-label">边距</span>
        <label class="margin-field" title="选择框与图片内容之间的边距（0–200 px），修改后会按内容重新适配相机框">
          <input
            class="margin-input"
            type="number"
            min="0"
            max="200"
            step="1"
            :value="cameraMargin"
            aria-label="选择框边距"
            @change="onCameraMarginChange"
          />
          <span class="margin-unit">px</span>
        </label>
        <span class="tool-divider" />
        <span class="group-label">视图</span>
        <button class="tool-btn" @click="fitView">适配画布</button>
        <button class="tool-btn" @click="fitCameraToContent()">相机适配内容</button>
      </div>
    </div>

    <div
      ref="wrapperRef"
      class="stage-wrap"
      @dragover.prevent="onDragOver"
      @drop.prevent="onDropFiles"
    >
      <div ref="containerRef" class="stage-container" />

      <textarea
        v-if="editingBubble"
        ref="editorRef"
        v-model="editingText"
        class="bubble-editor"
        :style="editorStyle"
        spellcheck="false"
        @blur="commitEdit"
        @keydown="onEditorKeydown"
      />

      <div v-if="images.length === 0 && bubbles.length === 0" class="empty-hint">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <circle cx="9" cy="10" r="1.6" />
            <path d="m5.5 17 4.5-4 3 2.6 2.5-2.1L19 17" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </div>
        <h2>先导入一张漫画图片</h2>
        <p>支持 PNG / JPG / WebP / GIF / BMP，可一次选择多张，也可以直接拖到画布里。</p>
        <button class="btn secondary small" :disabled="busy" @click="openImagePicker">
          导入图片
        </button>
      </div>

      <div v-else class="stage-hint">
        空格 / 中键拖动平移 · 滚轮缩放 · 双击气泡输入文字
      </div>

      <div class="stage-hud">
        <span>缩放 {{ zoomLabel }}</span>
        <span class="hud-sep" />
        <span>相机 {{ cameraSizeLabel }}</span>
        <span class="hud-sep" />
        <span>导出 {{ exportScaleLabel }}</span>
      </div>

      <div v-if="toast" class="toast" :class="{ error: toast.kind === 'error' }">
        {{ toast.text }}
      </div>

      <input
        ref="fileInputRef"
        class="hidden-input"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
        multiple
        @change="onFileInputChange"
      />
      <input
        ref="templateFileInputRef"
        class="hidden-input"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        @change="onTemplateFileInputChange"
      />
    </div>

    <div
      v-if="templateManagerOpen"
      class="tm-overlay"
      @pointerdown.self="closeTemplateManager"
    >
      <section class="tm-modal" role="dialog" aria-modal="true" aria-label="自定义气泡模板">
        <header class="tm-head">
          <div>
            <h2>自定义气泡模板</h2>
            <p>
              上传带透明背景的气泡图片，设定文字区域和拉伸切边，就能反复使用；若本地文件被安全软件拦截，可直接按 Ctrl+V 粘贴图片。
            </p>
          </div>
          <button class="tm-close" type="button" aria-label="关闭" @click="closeTemplateManager">
            ×
          </button>
        </header>
        <div v-if="templates.length === 0" class="tm-empty">还没有自定义模板</div>
        <ul v-else class="tm-list">
          <li v-for="template in templates" :key="template.id" class="tm-item">
            <div class="tm-thumb">
              <img
                v-if="templateThumbUrls[template.id]"
                :src="templateThumbUrls[template.id]"
                :alt="template.name"
                loading="lazy"
                decoding="async"
              />
            </div>
            <div class="tm-info">
              <strong>{{ template.name }}</strong>
              <span>原图 {{ template.source.width }} × {{ template.source.height }} px</span>
            </div>
            <button
              class="btn ghost small"
              type="button"
              :disabled="busy"
              @click="editTemplate(template)"
            >
              编辑
            </button>
            <button
              class="btn ghost small tm-delete"
              type="button"
              :disabled="busy"
              @click="deleteTemplate(template)"
            >
              {{ templateDeleteConfirmId === template.id ? '确认删除' : '删除' }}
            </button>
          </li>
        </ul>
        <footer class="tm-foot">
          <button
            class="btn secondary small"
            type="button"
            :disabled="busy"
            @click="openTemplateEditorFromClipboard"
          >
            粘贴图片
          </button>
          <button
            class="btn secondary small"
            type="button"
            :disabled="busy"
            @click="openTemplatePicker"
          >
            导入新模板
          </button>
          <button class="btn ghost small" type="button" @click="closeTemplateManager">
            关闭
          </button>
        </footer>
      </section>
    </div>

    <BubbleTemplateEditor
      v-if="templateEditor"
      :image-url="templateEditor.imageUrl"
      :blob="templateEditor.blob"
      :file-name="templateEditor.fileName"
      :mime="templateEditor.mime"
      :initial="templateEditor.initial ?? null"
      @close="closeTemplateEditor"
      @save="onTemplateSave"
    />
  </div>
</template>

<style scoped>
.comic-page {
  height: 100vh;
  padding: 22px 28px 26px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow: hidden;
  animation: comic-fade-in 200ms var(--ease-out);
}

@keyframes comic-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.comic-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  flex-shrink: 0;
}

.head-text {
  min-width: 0;
}

.eyebrow {
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: var(--accent);
}

h1 {
  margin-top: 4px;
  font-size: 28px;
  line-height: 1.2;
  letter-spacing: -0.02em;
}

.sub {
  margin-top: 6px;
  font-size: 13px;
  color: var(--text-secondary);
}

.head-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
  padding-bottom: 2px;
}

.comic-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  flex-shrink: 0;
}

.tool-group {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 52px;
  padding: 0 6px;
  border-radius: var(--radius-lg);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.bubble-picker {
  display: flex;
  align-items: center;
  gap: 2px;
  max-width: min(58vw, 600px);
  overflow-x: auto;
  overflow-y: hidden;
  padding-bottom: 2px;
  scrollbar-width: thin;
}

.bubble-option.template-option .bubble-name {
  max-width: 50px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.template-thumb img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.template-add-thumb {
  font-size: 22px;
  font-weight: 300;
  line-height: 1;
  color: var(--text-tertiary);
}

.template-add:hover .template-add-thumb {
  color: var(--accent);
}

.template-paste .template-add-thumb svg {
  display: block;
  width: 20px;
  height: 20px;
}

.template-manage {
  flex-shrink: 0;
  padding: 0 7px;
  font-size: 12px;
}

.tm-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(19, 23, 31, 0.4);
  backdrop-filter: blur(6px);
}

.tm-modal {
  display: flex;
  flex-direction: column;
  width: min(640px, 100%);
  max-height: min(80vh, 640px);
  overflow: hidden;
  background: #ffffff;
  border-radius: 20px;
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.22);
}

.tm-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 24px 16px;
  border-bottom: 1px solid var(--border);
}

.tm-head h2 {
  font-size: 18px;
  letter-spacing: -0.01em;
}

.tm-head p {
  margin-top: 6px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.tm-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border-radius: 10px;
  font-size: 20px;
  line-height: 1;
  color: var(--text-tertiary);
}

.tm-close:hover {
  background: var(--bg);
  color: var(--text-primary);
}

.tm-empty {
  padding: 40px 24px;
  font-size: 13px;
  text-align: center;
  color: var(--text-secondary);
}

.tm-list {
  flex: 1;
  margin: 0;
  padding: 8px 16px;
  overflow-y: auto;
  list-style: none;
}

.tm-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 6px;
  border-bottom: 1px solid var(--border);
}

.tm-item:last-child {
  border-bottom: none;
}

.tm-thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72px;
  height: 56px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: repeating-conic-gradient(#f0f0f2 0 25%, #ffffff 0 50%) 0 0 / 12px 12px;
}

.tm-thumb img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.tm-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.tm-info strong {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tm-info span {
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.tm-delete {
  color: #d92d20;
}

.tm-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px 20px;
  border-top: 1px solid var(--border);
  background: #fafafa;
}

.bubble-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  width: 58px;
  height: 44px;
  padding: 2px 4px;
  border-radius: 9px;
  border: 1px solid transparent;
  color: var(--text-secondary);
  flex-shrink: 0;
  transition:
    background var(--dur) var(--ease-out),
    border-color var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out),
    transform var(--dur) var(--ease-out);
}

.bubble-option:hover {
  background: var(--bg);
  border-color: var(--border);
  color: var(--text-primary);
}

.bubble-option:active {
  transform: scale(0.97);
}

.bubble-option.active {
  background: var(--accent-soft);
  border-color: rgba(0, 113, 227, 0.35);
  color: var(--accent);
}

.bubble-thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 24px;
  flex-shrink: 0;
}

.bubble-thumb svg {
  display: block;
  width: 100%;
  height: 100%;
}

.bubble-name {
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.group-label {
  display: inline-flex;
  align-items: center;
  height: 32px;
  padding: 0 6px 0 8px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: 0.04em;
  color: var(--text-tertiary);
  white-space: nowrap;
  user-select: none;
}

.tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 10px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  color: var(--text-secondary);
  white-space: nowrap;
  flex-shrink: 0;
  transition:
    background var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out),
    transform var(--dur) var(--ease-out);
}

.tool-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.tool-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.tool-btn:disabled {
  opacity: 0.38;
}

.tool-btn.danger:hover:not(:disabled) {
  color: var(--danger);
  background: var(--danger-soft);
}

.tool-divider {
  flex-shrink: 0;
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: var(--border);
}

.margin-field {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 0 6px 0 8px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg);
  flex-shrink: 0;
  transition:
    border-color var(--dur) var(--ease-out),
    background var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out);
}

.margin-field:hover {
  border-color: var(--border-strong);
}

.margin-field:focus-within {
  border-color: var(--accent);
  background: var(--bg-elevated);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.margin-input {
  width: 34px;
  height: 28px;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  text-align: center;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  color: var(--text-primary);
  appearance: textfield;
}

.margin-input::-webkit-inner-spin-button,
.margin-input::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}

.margin-unit {
  font-size: 11.5px;
  line-height: 1;
  color: var(--text-tertiary);
}

.stage-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border-radius: var(--radius-xl);
  border: 1px solid var(--border-strong);
  background-color: #f8f9fb;
  background-image: radial-gradient(rgba(20, 20, 30, 0.12) 1px, transparent 1.2px);
  background-size: 22px 22px;
  box-shadow: var(--shadow-card), inset 0 0 0 1px rgba(255, 255, 255, 0.6);
}

.stage-container {
  position: absolute;
  inset: 0;
}

.stage-container :deep(canvas) {
  display: block;
}

.stage-hint {
  position: absolute;
  left: 16px;
  top: 14px;
  padding: 6px 11px;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.78);
  border: 1px solid var(--border);
  backdrop-filter: blur(10px);
  font-size: 11.5px;
  color: var(--text-secondary);
  pointer-events: none;
}

.stage-hud {
  position: absolute;
  left: 16px;
  bottom: 14px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid var(--border);
  backdrop-filter: blur(12px);
  font-size: 11.5px;
  color: var(--text-secondary);
  pointer-events: none;
}

.hud-sep {
  width: 1px;
  height: 11px;
  background: var(--border-strong);
}

.bubble-editor {
  position: absolute;
  z-index: 6;
  margin: 0;
  padding: 0;
  border: 1.5px solid var(--accent);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.98);
  color: #111;
  outline: none;
  resize: none;
  overflow: hidden;
  box-shadow: 0 4px 16px rgba(0, 113, 227, 0.16);
  box-sizing: border-box;
  white-space: pre-wrap;
  user-select: text;
}

.empty-hint {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding: 24px;
  text-align: center;
  color: var(--text-secondary);
  pointer-events: none;
}

.empty-icon {
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  margin-bottom: 2px;
  border-radius: 16px;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-card);
  color: var(--accent);
}

.empty-hint h2 {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.empty-hint p {
  max-width: 360px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--text-tertiary);
}

.empty-hint .btn {
  pointer-events: auto;
  margin-top: 4px;
}

.toast {
  position: absolute;
  left: 50%;
  bottom: 20px;
  z-index: 100;
  max-width: 72%;
  padding: 9px 16px;
  border-radius: var(--radius-pill);
  background: rgba(29, 29, 31, 0.9);
  color: #fff;
  font-size: 12.5px;
  box-shadow: var(--shadow-pop);
  backdrop-filter: blur(10px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transform: translateX(-50%);
  pointer-events: none;
  animation: toast-in 200ms var(--ease-out);
}

.toast.error {
  background: rgba(170, 32, 32, 0.92);
}

.hidden-input {
  display: none;
}

@keyframes toast-in {
  from {
    opacity: 0;
    transform: translate(-50%, 6px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}

@media (max-width: 900px) {
  .comic-page {
    padding: 16px 16px 18px;
    gap: 10px;
  }

  .comic-head {
    align-items: flex-start;
    flex-direction: column;
    gap: 10px;
  }

  .sub {
    display: none;
  }

  h1 {
    font-size: 24px;
  }

  .head-actions {
    justify-content: flex-start;
  }

  .group-label,
  .stage-hint {
    display: none;
  }

  .tool-group {
    width: 100%;
    height: auto;
    min-height: 44px;
    padding: 5px 6px;
    flex-wrap: wrap;
  }

  .bubble-picker {
    width: 100%;
    min-width: 0;
    max-width: none;
    flex-wrap: wrap;
    gap: 4px 2px;
    overflow-x: visible;
    padding-bottom: 0;
  }

  .tm-overlay {
    padding: 12px;
  }

  .tm-modal {
    max-height: 86vh;
  }

  .tm-head {
    padding: 18px 18px 14px;
  }

  .tm-item {
    flex-wrap: wrap;
  }

  .tm-thumb {
    width: 60px;
    height: 48px;
  }

  .tm-info {
    flex-basis: 150px;
  }

  .bubble-option {
    flex: 1 1 calc(50% - 2px);
    max-width: 58px;
  }

  .stage-hud {
    left: 12px;
    bottom: 12px;
    gap: 7px;
    padding: 5px 10px;
  }
}
</style>
