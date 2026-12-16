<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Konva from 'konva'
import type { BubbleTemplate, ComicBubble } from '@renderer/tools/comic-bubble/types'
import { createTemplateBubble, layoutBubble } from '@renderer/tools/comic-bubble/layout'
import { createBubbleNode } from '@renderer/tools/comic-bubble/nodes'

const props = defineProps<{
  imageUrl: string
  blob: Blob
  fileName: string
  mime: string
  initial?: BubbleTemplate | null
}>()

const emit = defineEmits<{
  close: []
  save: [template: BubbleTemplate, blob: Blob]
}>()

type TextCorner = 'nw' | 'ne' | 'se' | 'sw'
type InsetSide = 'left' | 'top' | 'right' | 'bottom'
type DragState =
  | { kind: 'move'; startX: number; startY: number; rect: { x: number; y: number; width: number; height: number } }
  | {
      kind: 'resize'
      corner: TextCorner
      startX: number
      startY: number
      rect: { x: number; y: number; width: number; height: number }
    }
  | { kind: 'inset'; side: InsetSide; startX: number; startY: number; value: number }

const MAX_SOURCE_SIDE = 4096
const MAX_FILE_SIZE = 5 * 1024 * 1024
const PREVIEW_MAX_WIDTH = 560
const PREVIEW_MAX_HEIGHT = 400

const imageEl = ref<HTMLImageElement | null>(null)
const canvasEl = ref<HTMLDivElement | null>(null)
const previewHostRef = ref<HTMLDivElement | null>(null)
const sourceWidth = ref(0)
const sourceHeight = ref(0)
const ready = ref(false)
const initError = ref('')
const imageLoading = ref(true)
const hasAlpha = ref(true)
const formError = ref('')
const name = ref('')
const scale = ref(1)
const minWidth = ref(80)
const minHeight = ref(60)
const maxTextWidth = ref(240)
const sampleText = ref('输入一段测试文字，看看气泡会自动变成多大吧。')
const createdAt = ref(Date.now())
const textRect = reactive({ x: 0, y: 0, width: 0, height: 0 })
const insets = reactive({ left: 0, top: 0, right: 0, bottom: 0 })

let previewStage: Konva.Stage | null = null
let previewLayer: Konva.Layer | null = null
let previewResizeObserver: ResizeObserver | null = null
let drag: DragState | null = null

const zoom = computed(() => {
  if (!sourceWidth.value || !sourceHeight.value) return 1
  return Math.max(
    0.05,
    Math.min(1, PREVIEW_MAX_WIDTH / sourceWidth.value, PREVIEW_MAX_HEIGHT / sourceHeight.value)
  )
})
const stageWidth = computed(() => Math.max(1, Math.round(sourceWidth.value * zoom.value)))
const stageHeight = computed(() => Math.max(1, Math.round(sourceHeight.value * zoom.value)))
const textBoxStyle = computed(() => ({
  left: `${textRect.x * zoom.value}px`,
  top: `${textRect.y * zoom.value}px`,
  width: `${textRect.width * zoom.value}px`,
  height: `${textRect.height * zoom.value}px`
}))
const leftCutStyle = computed(() => ({ left: `${insets.left * zoom.value}px` }))
const rightCutStyle = computed(() => ({
  left: `${(sourceWidth.value - insets.right) * zoom.value}px`
}))
const topCutStyle = computed(() => ({ top: `${insets.top * zoom.value}px` }))
const bottomCutStyle = computed(() => ({
  top: `${(sourceHeight.value - insets.bottom) * zoom.value}px`
}))

function numberOf(value: number | string, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const safeScale = computed(() => {
  const value = numberOf(scale.value, 1)
  return Math.min(2, Math.max(0.05, Math.round(value * 100) / 100))
})

const templateDraft = computed<BubbleTemplate>(() => ({
  id: props.initial?.id ?? 'draft',
  name: name.value.trim() || '未命名模板',
  source: {
    width: sourceWidth.value,
    height: sourceHeight.value,
    scale: safeScale.value,
    mime: props.mime
  },
  insets: {
    left: Math.max(0, Math.round(insets.left)),
    top: Math.max(0, Math.round(insets.top)),
    right: Math.max(0, Math.round(insets.right)),
    bottom: Math.max(0, Math.round(insets.bottom))
  },
  textRect: {
    x: Math.max(0, Math.round(textRect.x)),
    y: Math.max(0, Math.round(textRect.y)),
    width: Math.max(1, Math.round(textRect.width)),
    height: Math.max(1, Math.round(textRect.height))
  },
  minSize: {
    width: Math.max(1, Math.round(numberOf(minWidth.value, 80))),
    height: Math.max(1, Math.round(numberOf(minHeight.value, 60)))
  },
  maxTextWidth: Math.max(16, Math.round(numberOf(maxTextWidth.value, 240))),
  createdAt: createdAt.value,
  updatedAt: Date.now()
}))

function previewBubble(): ComicBubble {
  const template = templateDraft.value
  return {
    id: 'preview',
    ...createTemplateBubble(template, sampleText.value || '输入文字'),
    x: 0,
    y: 0
  }
}

const previewLayout = computed(() => {
  const template = templateDraft.value
  return layoutBubble(previewBubble(), template)
})
const previewSizeLabel = computed(
  () => `${Math.round(previewLayout.value.width)} × ${Math.round(previewLayout.value.height)} px`
)

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function analyzeTransparency(image: HTMLImageElement): void {
  try {
    const width = Math.min(256, image.naturalWidth)
    const height = Math.min(256, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      hasAlpha.value = true
      return
    }
    ctx.drawImage(image, 0, 0, width, height)
    const data = ctx.getImageData(0, 0, width, height).data
    let transparent = false
    for (let index = 3; index < data.length; index += 4) {
      if (data[index] < 250) {
        transparent = true
        break
      }
    }
    hasAlpha.value = transparent
  } catch {
    // 不能读取像素时不做提示，避免误报。
    hasAlpha.value = true
  }
}

function initialize(): void {
  const width = sourceWidth.value
  const height = sourceHeight.value
  const initial = props.initial
  if (initial) {
    name.value = initial.name
    scale.value = initial.source.scale
    minWidth.value = initial.minSize.width
    minHeight.value = initial.minSize.height
    maxTextWidth.value = initial.maxTextWidth
    createdAt.value = initial.createdAt
    Object.assign(textRect, initial.textRect)
    Object.assign(insets, initial.insets)
    return
  }
  name.value = props.fileName.replace(/\.[^.]+$/, '') || '自定义气泡'
  scale.value = Math.round(Math.max(0.1, Math.min(1, 360 / Math.max(width, height))) * 100) / 100
  insets.left = Math.round(width * 0.24)
  insets.right = Math.round(width * 0.24)
  insets.top = Math.round(height * 0.28)
  insets.bottom = Math.round(height * 0.32)
  textRect.x = Math.round(width * 0.2)
  textRect.y = Math.round(height * 0.2)
  textRect.width = Math.round(width * 0.6)
  textRect.height = Math.round(height * 0.4)
  minWidth.value = Math.max(80, Math.round((insets.left + insets.right) * scale.value + 24))
  minHeight.value = Math.max(60, Math.round((insets.top + insets.bottom) * scale.value + 24))
  maxTextWidth.value = Math.max(80, Math.round(textRect.width * scale.value))
  createdAt.value = Date.now()
}

function onImageLoad(event: Event): void {
  const image = event.target as HTMLImageElement
  imageEl.value = image
  imageLoading.value = false
  if (
    !image.naturalWidth ||
    !image.naturalHeight ||
    image.naturalWidth > MAX_SOURCE_SIDE ||
    image.naturalHeight > MAX_SOURCE_SIDE
  ) {
    initError.value = '图片尺寸无效，请使用不超过 4096 × 4096 的图片'
    return
  }
  sourceWidth.value = image.naturalWidth
  sourceHeight.value = image.naturalHeight
  initialize()
  analyzeTransparency(image)
  ready.value = true
  void nextTick(updatePreview)
}

function onImageError(): void {
  imageLoading.value = false
  initError.value = '图片加载失败，请确认文件是有效的图片'
}

function toSourcePoint(clientX: number, clientY: number): { x: number; y: number } {
  const rect = canvasEl.value?.getBoundingClientRect()
  if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 }
  return {
    x: clamp(((clientX - rect.left) / rect.width) * sourceWidth.value, 0, sourceWidth.value),
    y: clamp(((clientY - rect.top) / rect.height) * sourceHeight.value, 0, sourceHeight.value)
  }
}

function onPointerMove(event: PointerEvent): void {
  if (!drag) return
  const point = toSourcePoint(event.clientX, event.clientY)
  if (drag.kind === 'move') {
    const start = drag.rect
    textRect.x = clamp(start.x + point.x - drag.startX, 0, sourceWidth.value - start.width)
    textRect.y = clamp(start.y + point.y - drag.startY, 0, sourceHeight.value - start.height)
    return
  }
  if (drag.kind === 'resize') {
    const start = drag.rect
    const dx = point.x - drag.startX
    const dy = point.y - drag.startY
    let left = start.x
    let top = start.y
    let right = start.x + start.width
    let bottom = start.y + start.height
    if (drag.corner.includes('w')) left = clamp(start.x + dx, 0, right - 8)
    if (drag.corner.includes('e')) right = clamp(start.x + start.width + dx, left + 8, sourceWidth.value)
    if (drag.corner.includes('n')) top = clamp(start.y + dy, 0, bottom - 8)
    if (drag.corner.includes('s')) bottom = clamp(start.y + start.height + dy, top + 8, sourceHeight.value)
    textRect.x = left
    textRect.y = top
    textRect.width = right - left
    textRect.height = bottom - top
    return
  }
  const delta = drag.side === 'left' || drag.side === 'right'
    ? point.x - drag.startX
    : point.y - drag.startY
  const size = drag.side === 'left' || drag.side === 'right' ? sourceWidth.value : sourceHeight.value
  if (drag.side === 'left') {
    insets.left = Math.round(clamp(drag.value + delta, 0, size - insets.right - 2))
  } else if (drag.side === 'right') {
    insets.right = Math.round(clamp(drag.value - delta, 0, size - insets.left - 2))
  } else if (drag.side === 'top') {
    insets.top = Math.round(clamp(drag.value + delta, 0, size - insets.bottom - 2))
  } else {
    insets.bottom = Math.round(clamp(drag.value - delta, 0, size - insets.top - 2))
  }
}

function stopDrag(): void {
  drag = null
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)
}

function beginDrag(next: DragState): void {
  stopDrag()
  drag = next
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
}

function startMove(event: PointerEvent): void {
  if (!ready.value) return
  const point = toSourcePoint(event.clientX, event.clientY)
  beginDrag({
    kind: 'move',
    startX: point.x,
    startY: point.y,
    rect: { x: textRect.x, y: textRect.y, width: textRect.width, height: textRect.height }
  })
}

function startResize(event: PointerEvent, corner: TextCorner): void {
  if (!ready.value) return
  const point = toSourcePoint(event.clientX, event.clientY)
  beginDrag({
    kind: 'resize',
    corner,
    startX: point.x,
    startY: point.y,
    rect: { x: textRect.x, y: textRect.y, width: textRect.width, height: textRect.height }
  })
}

function startInsetDrag(event: PointerEvent, side: InsetSide): void {
  if (!ready.value) return
  const point = toSourcePoint(event.clientX, event.clientY)
  beginDrag({
    kind: 'inset',
    side,
    startX: point.x,
    startY: point.y,
    value: insets[side]
  })
}

function updatePreview(): void {
  if (!imageEl.value || !ready.value) return
  const host = previewHostRef.value
  if (!host) return
  const template = templateDraft.value
  const bubble = previewBubble()
  const layout = layoutBubble(bubble, template)
  const width = Math.max(1, Math.floor(host.clientWidth || 280))
  const height = Math.max(1, Math.floor(host.clientHeight || 200))
  if (!previewStage) {
    previewStage = new Konva.Stage({
      container: host,
      width,
      height
    })
    previewLayer = new Konva.Layer({ listening: false })
    previewStage.add(previewLayer)
  }
  if (!previewResizeObserver && typeof ResizeObserver !== 'undefined') {
    previewResizeObserver = new ResizeObserver(() => updatePreview())
    previewResizeObserver.observe(host)
  }
  previewStage.size({ width, height })
  previewLayer?.destroyChildren()
  const padding = 6
  const fitScale = Math.min(
    1,
    Math.max(0.01, (width - padding * 2) / Math.max(1, layout.width)),
    Math.max(0.01, (height - padding * 2) / Math.max(1, layout.height))
  )
  const node = createBubbleNode(bubble, layout, false, template, imageEl.value)
  node.position({
    x: (width - layout.width * fitScale) / 2,
    y: (height - layout.height * fitScale) / 2
  })
  node.scale({ x: fitScale, y: fitScale })
  previewLayer?.add(node)
  previewLayer?.draw()
}

function validate(): string {
  const width = sourceWidth.value
  const height = sourceHeight.value
  if (!ready.value) return '请先等待图片加载完成'
  if (!name.value.trim()) return '请填写模板名称'
  if (insets.left + insets.right > width - 2) return '左右切边总和过大，至少要给中间保留 2px'
  if (insets.top + insets.bottom > height - 2) return '上下切边总和过大，至少要给中间保留 2px'
  if (
    textRect.width < 8 ||
    textRect.height < 8 ||
    textRect.x < 0 ||
    textRect.y < 0 ||
    textRect.x + textRect.width > width + 0.01 ||
    textRect.y + textRect.height > height + 0.01
  ) {
    return '文本区超出图片范围或尺寸过小'
  }
  if (!(safeScale.value >= 0.05 && safeScale.value <= 2)) return '展示缩放需在 0.05–2 之间'
  if (!(numberOf(minWidth.value, 0) > 0) || !(numberOf(minHeight.value, 0) > 0)) {
    return '最小尺寸必须大于 0'
  }
  const maxWidth = numberOf(maxTextWidth.value, NaN)
  if (!Number.isFinite(maxWidth) || maxWidth < 16 || maxWidth > 2000) {
    return '最大文字宽度需在 16–2000 之间'
  }
  return ''
}

function onSave(): void {
  const error = validate()
  formError.value = error
  if (error) return
  const template: BubbleTemplate = {
    id: props.initial?.id ?? makeId(),
    name: name.value.trim(),
    source: {
      width: sourceWidth.value,
      height: sourceHeight.value,
      scale: safeScale.value,
      mime: props.mime
    },
    insets: {
      left: Math.round(insets.left),
      top: Math.round(insets.top),
      right: Math.round(insets.right),
      bottom: Math.round(insets.bottom)
    },
    textRect: {
      x: Math.round(textRect.x),
      y: Math.round(textRect.y),
      width: Math.round(textRect.width),
      height: Math.round(textRect.height)
    },
    minSize: {
      width: Math.round(numberOf(minWidth.value, 80)),
      height: Math.round(numberOf(minHeight.value, 60))
    },
    maxTextWidth: Math.round(numberOf(maxTextWidth.value, 240)),
    createdAt: createdAt.value,
    updatedAt: Date.now()
  }
  emit('save', template, props.blob)
}

watch([templateDraft, sampleText], () => {
  void nextTick(updatePreview)
})

onMounted(() => {
  if (props.blob.size > MAX_FILE_SIZE) {
    imageLoading.value = false
    initError.value = '模板图片不能超过 5MB'
  }
})

onBeforeUnmount(() => {
  stopDrag()
  previewResizeObserver?.disconnect()
  previewResizeObserver = null
  previewStage?.destroy()
  previewStage = null
  previewLayer = null
})
</script>

<template>
  <div class="te-overlay" @pointerdown.self="emit('close')">
    <section class="te-modal" role="dialog" aria-modal="true" aria-label="自定义气泡模板">
      <img
        class="te-preload"
        :src="props.imageUrl"
        alt=""
        aria-hidden="true"
        draggable="false"
        @load="onImageLoad"
        @error="onImageError"
      />
      <header class="te-head">
        <div>
          <div class="te-eyebrow">自定义气泡</div>
          <h2>{{ props.initial ? '编辑气泡模板' : '导入气泡模板' }}</h2>
        </div>
        <button class="te-close" type="button" aria-label="关闭" @click="emit('close')">×</button>
      </header>

      <div v-if="imageLoading" class="te-state">图片加载中…</div>
      <div v-else-if="initError" class="te-state error">{{ initError }}</div>
      <div v-else-if="ready" class="te-body">
        <div class="te-main">
          <div class="te-canvas-wrap">
            <div
              ref="canvasEl"
              class="te-canvas"
              :style="{ width: `${stageWidth}px`, height: `${stageHeight}px` }"
            >
              <img
                class="te-img"
                :src="props.imageUrl"
                alt="气泡模板"
                draggable="false"
              />
              <div
                class="te-text-box"
                :style="textBoxStyle"
                @pointerdown.stop.prevent="startMove"
              >
                <span class="te-text-label">文本区</span>
                <button
                  class="te-handle nw"
                  type="button"
                  aria-label="缩放文本区左上角"
                  @pointerdown.stop.prevent="startResize($event, 'nw')"
                />
                <button
                  class="te-handle ne"
                  type="button"
                  aria-label="缩放文本区右上角"
                  @pointerdown.stop.prevent="startResize($event, 'ne')"
                />
                <button
                  class="te-handle se"
                  type="button"
                  aria-label="缩放文本区右下角"
                  @pointerdown.stop.prevent="startResize($event, 'se')"
                />
                <button
                  class="te-handle sw"
                  type="button"
                  aria-label="缩放文本区左下角"
                  @pointerdown.stop.prevent="startResize($event, 'sw')"
                />
              </div>
              <div
                class="te-cut vertical"
                :style="leftCutStyle"
                title="拖动调整左切边"
                @pointerdown.stop.prevent="startInsetDrag($event, 'left')"
              />
              <div
                class="te-cut vertical"
                :style="rightCutStyle"
                title="拖动调整右切边"
                @pointerdown.stop.prevent="startInsetDrag($event, 'right')"
              />
              <div
                class="te-cut horizontal"
                :style="topCutStyle"
                title="拖动调整上切边"
                @pointerdown.stop.prevent="startInsetDrag($event, 'top')"
              />
              <div
                class="te-cut horizontal"
                :style="bottomCutStyle"
                title="拖动调整下切边"
                @pointerdown.stop.prevent="startInsetDrag($event, 'bottom')"
              />
            </div>
            <p class="te-tip">
              拖动文本区移动，四角可缩放；拖动虚线调整九宫格切边。四角保持原样，边缘与中间拉伸。
            </p>
          </div>
        </div>

        <aside class="te-side">
          <label class="te-field">
            <span>模板名称</span>
            <input v-model="name" type="text" maxlength="24" placeholder="例如：手绘爆炸气泡" />
          </label>
          <div class="te-row">
            <label class="te-field">
              <span>展示缩放</span>
              <input v-model.number="scale" type="number" min="0.05" max="2" step="0.05" />
            </label>
            <label class="te-field">
              <span>最大文字宽度</span>
              <input v-model.number="maxTextWidth" type="number" min="16" max="2000" step="1" />
            </label>
          </div>
          <div class="te-row">
            <label class="te-field">
              <span>最小宽度 px</span>
              <input v-model.number="minWidth" type="number" min="1" step="1" />
            </label>
            <label class="te-field">
              <span>最小高度 px</span>
              <input v-model.number="minHeight" type="number" min="1" step="1" />
            </label>
          </div>
          <label class="te-field">
            <span>示例文字</span>
            <textarea v-model="sampleText" rows="2" spellcheck="false" />
          </label>

          <div class="te-preview-block">
            <div class="te-preview-head">
              <span>实时预览</span>
              <span>{{ previewSizeLabel }}</span>
            </div>
            <div ref="previewHostRef" class="te-preview-host" />
          </div>

          <p v-if="!hasAlpha" class="te-warning">
            图片未检测到透明像素，白色背景会按原图显示。建议使用透明背景 PNG。
          </p>
          <p class="te-source">
            原图 {{ sourceWidth }} × {{ sourceHeight }} px · 文字区 {{ Math.round(textRect.width) }} ×
            {{ Math.round(textRect.height) }}
          </p>
          <p v-if="formError" class="te-error">{{ formError }}</p>
        </aside>
      </div>

      <footer v-if="ready" class="te-foot">
        <button class="btn ghost small" type="button" @click="emit('close')">取消</button>
        <button class="btn primary small" type="button" @click="onSave">保存模板</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.te-overlay {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(17, 19, 24, 0.46);
  backdrop-filter: blur(4px);
}

.te-preload {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.te-modal {
  width: min(960px, 100%);
  max-height: min(90vh, 760px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 18px;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-pop);
}

.te-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 22px 12px;
  flex-shrink: 0;
}

.te-eyebrow {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: var(--accent);
}

.te-head h2 {
  margin-top: 3px;
  font-size: 18px;
  letter-spacing: -0.01em;
}

.te-close {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  font-size: 19px;
  line-height: 1;
  color: var(--text-tertiary);
}

.te-close:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.te-state {
  padding: 56px 24px;
  text-align: center;
  font-size: 13px;
  color: var(--text-secondary);
}

.te-state.error {
  color: var(--danger);
}

.te-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 20px;
  padding: 6px 22px 12px;
  overflow: auto;
  min-height: 0;
}

.te-main {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 360px;
  padding: 20px;
  border-radius: 14px;
  background-color: #f8f9fb;
  background-image:
    linear-gradient(45deg, rgba(0, 0, 0, 0.045) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(0, 0, 0, 0.045) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(0, 0, 0, 0.045) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(0, 0, 0, 0.045) 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
}

.te-canvas-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: 100%;
}

.te-canvas {
  position: relative;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 6px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.08), 0 8px 24px rgba(0, 0, 0, 0.08);
  touch-action: none;
  user-select: none;
}

.te-img {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.te-text-box {
  position: absolute;
  border: 1.5px solid var(--accent);
  border-radius: 4px;
  background: rgba(0, 113, 227, 0.12);
  cursor: move;
  touch-action: none;
}

.te-text-label {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  font-size: 11px;
  font-weight: 600;
  color: var(--accent);
  pointer-events: none;
  white-space: nowrap;
}

.te-handle {
  position: absolute;
  width: 12px;
  height: 12px;
  border: 2px solid var(--accent);
  border-radius: 3px;
  background: #fff;
  touch-action: none;
}

.te-handle.nw {
  left: -7px;
  top: -7px;
  cursor: nwse-resize;
}
.te-handle.ne {
  right: -7px;
  top: -7px;
  cursor: nesw-resize;
}
.te-handle.se {
  right: -7px;
  bottom: -7px;
  cursor: nwse-resize;
}
.te-handle.sw {
  left: -7px;
  bottom: -7px;
  cursor: nesw-resize;
}

.te-cut {
  position: absolute;
  touch-action: none;
  cursor: ew-resize;
}

.te-cut.vertical {
  top: 0;
  bottom: 0;
  width: 12px;
  margin-left: -6px;
  cursor: col-resize;
}

.te-cut.vertical::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 5px;
  border-left: 1.5px dashed rgba(0, 113, 227, 0.85);
}

.te-cut.horizontal {
  left: 0;
  right: 0;
  height: 12px;
  margin-top: -6px;
  cursor: row-resize;
}

.te-cut.horizontal::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 5px;
  border-top: 1.5px dashed rgba(0, 113, 227, 0.85);
}

.te-tip {
  max-width: 480px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-tertiary);
  text-align: center;
}

.te-side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding-top: 4px;
}

.te-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.te-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--text-secondary);
}

.te-field input,
.te-field textarea {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--bg);
  font: inherit;
  font-size: 12.5px;
  color: var(--text-primary);
  outline: none;
  transition: border-color var(--dur) var(--ease-out), box-shadow var(--dur) var(--ease-out);
}

.te-field textarea {
  resize: vertical;
  min-height: 52px;
  line-height: 1.5;
}

.te-field input:focus,
.te-field textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.te-preview-block {
  padding: 10px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--bg);
}

.te-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.te-preview-head span:first-child {
  font-weight: 600;
  color: var(--text-secondary);
}

.te-preview-host {
  display: block;
  width: 100%;
  height: 200px;
  overflow: hidden;
}

.te-warning,
.te-source,
.te-error {
  font-size: 11.5px;
  line-height: 1.6;
}

.te-warning {
  color: #b26a00;
}

.te-source {
  color: var(--text-tertiary);
}

.te-error {
  color: var(--danger);
}

.te-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 22px 16px;
  border-top: 1px solid var(--border);
  flex-shrink: 0;
}

@media (max-width: 760px) {
  .te-overlay {
    padding: 10px;
  }

  .te-modal {
    max-height: 94vh;
  }

  .te-body {
    grid-template-columns: minmax(0, 1fr);
    padding: 6px 14px 12px;
  }

  .te-main {
    min-height: 260px;
    padding: 12px;
  }

  .te-head,
  .te-foot {
    padding-left: 14px;
    padding-right: 14px;
  }
}
</style>
