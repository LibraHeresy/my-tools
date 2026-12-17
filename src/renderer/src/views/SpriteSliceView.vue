<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import JSZip from 'jszip'
import type { FilePayload } from '@shared/types'
import { detectImageMime, toArrayBuffer } from '../tools/image-stitch/stitch'
import {
  detectSpriteRegions,
  type SpriteBackgroundMode,
  type SpriteDetectOptions,
  type SpriteRegion
} from '../tools/sprite-slice/detect'
import type {
  DetectWorkerRequest,
  DetectWorkerResponse
} from '../tools/sprite-slice/detect.worker'

interface SpriteSettings {
  bgMode: SpriteBackgroundMode
  whiteTolerance: number
  alphaThreshold: number
  minPixels: number
  minGap: number
  minWidth: number
  minHeight: number
  padding: number
  digits: number
}

interface SourceImage {
  id: string
  name: string
  width: number
  height: number
  size: number
  url: string
  element: HTMLImageElement
}

interface SpriteResult {
  id: string
  name: string
  blob: Blob
  url: string
  width: number
  height: number
}

interface RegionView {
  region: SpriteRegion
  excluded: boolean
  label: string
}

const settings = reactive<SpriteSettings>({
  bgMode: 'transparent',
  whiteTolerance: 16,
  alphaThreshold: 0,
  minPixels: 1,
  minGap: 1,
  minWidth: 1,
  minHeight: 1,
  padding: 0,
  digits: 2
})

const source = ref<SourceImage | null>(null)
const regions = ref<SpriteRegion[]>([])
const excludedIds = ref<string[]>([])
const results = ref<SpriteResult[]>([])
const fileInputRef = ref<HTMLInputElement | null>(null)
const viewportRef = ref<HTMLDivElement | null>(null)
const dragging = ref(false)
const importing = ref(false)
const detecting = ref(false)
const splitting = ref(false)
const savingAction = ref<'zip' | 'folder' | null>(null)
const saving = computed(() => savingAction.value !== null)
const errorMessage = ref('')
const message = ref('')
const settingsOpen = ref(false)
const resultsOpen = ref(false)

const MIN_VIEW_SCALE = 0.05
const MAX_VIEW_SCALE = 8
const view = reactive({ x: 0, y: 0, scale: 1 })
const panning = ref(false)
const zoomPercent = computed(() => Math.round(view.scale * 100))

let detectTimer: number | undefined
let detectToken = 0
let detectWorker: Worker | null = null
let idSeed = 0
let panPointerId: number | null = null
let panStartX = 0
let panStartY = 0
let panOriginX = 0
let panOriginY = 0
let panLastX = 0
let panLastY = 0
let panRaf = 0
let lastPanEndAt = 0

const nextId = (prefix: string): string => {
  idSeed += 1
  return `${prefix}-${Date.now()}-${idSeed}`
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const baseFileName = (fileName: string): string => {
  const dot = fileName.lastIndexOf('.')
  const raw = dot > 0 ? fileName.slice(0, dot) : fileName
  const trimmed = raw.slice(0, 60).trim() || '精灵图'
  return trimmed.replace(/[\\/:*?"<>|]/g, '_')
}

const excludedSet = computed(() => new Set(excludedIds.value))

const includedRegions = computed(() =>
  regions.value.filter((region) => !excludedSet.value.has(region.id))
)

const regionViews = computed<RegionView[]>(() => {
  let order = 0
  return regions.value.map((region) => {
    const excluded = excludedSet.value.has(region.id)
    if (!excluded) order += 1
    return { region, excluded, label: excluded ? '×' : String(order) }
  })
})

const overlayFontSize = computed(() =>
  Math.max(12, Math.round(Math.max(source.value?.width ?? 1, source.value?.height ?? 1) / 55))
)

const whiteTolerancePreview = computed(() =>
  Math.max(0, Math.min(255, Math.round(Number(settings.whiteTolerance) || 0)))
)

const bgHint = computed(() => {
  if (settings.bgMode === 'transparent') {
    return '仅按 Alpha 通道判断：Alpha 小于等于阈值的像素视为空白。'
  }
  if (settings.bgMode === 'white') {
    return `按颜色判断：R、G、B 都大于等于 ${255 - whiteTolerancePreview.value} 的像素视为空白。`
  }
  return '透明或接近白色，满足任一条件的像素都视为空白。'
})

const summary = computed(() => {
  if (!source.value) return ''
  if (detecting.value) return '正在识别区域…'
  if (regions.value.length === 0) return '未识别到精灵区域，可调整背景模式或识别参数'
  const excluded = regions.value.length - includedRegions.value.length
  if (excluded > 0) {
    return `识别到 ${regions.value.length} 个小精灵，已排除 ${excluded} 个，将输出 ${includedRegions.value.length} 张`
  }
  return `识别到 ${regions.value.length} 个小精灵，将输出 ${includedRegions.value.length} 张`
})

const canSplit = computed(
  () =>
    Boolean(source.value) &&
    includedRegions.value.length > 0 &&
    !detecting.value &&
    !splitting.value &&
    !saving.value &&
    !importing.value
)

const exampleDigits = computed(() =>
  Math.max(1, Math.min(6, Math.round(Number(settings.digits) || 2)))
)

const outputExample = computed(() => {
  const prefix = source.value ? baseFileName(source.value.name) : '原图名'
  return `${prefix}_${'1'.padStart(exampleDigits.value, '0')}.png`
})

function clampViewScale(scale: number): number {
  return Math.min(MAX_VIEW_SCALE, Math.max(MIN_VIEW_SCALE, scale))
}

function fitView(): void {
  const viewport = viewportRef.value
  const src = source.value
  if (!viewport || !src) return
  const width = viewport.clientWidth
  const height = viewport.clientHeight
  if (!width || !height) return
  const padding = 24
  const scale = clampViewScale(
    Math.min(1, (width - padding * 2) / src.width, (height - padding * 2) / src.height)
  )
  view.scale = scale
  view.x = (width - src.width * scale) / 2
  view.y = (height - src.height * scale) / 2
}

function zoomAt(factor: number, anchorX: number, anchorY: number): void {
  const nextScale = clampViewScale(view.scale * factor)
  if (nextScale === view.scale) return
  const worldX = (anchorX - view.x) / view.scale
  const worldY = (anchorY - view.y) / view.scale
  view.scale = nextScale
  view.x = anchorX - worldX * nextScale
  view.y = anchorY - worldY * nextScale
}

function zoomIn(): void {
  const viewport = viewportRef.value
  if (!viewport) return
  zoomAt(1.25, viewport.clientWidth / 2, viewport.clientHeight / 2)
}

function zoomOut(): void {
  const viewport = viewportRef.value
  if (!viewport) return
  zoomAt(1 / 1.25, viewport.clientWidth / 2, viewport.clientHeight / 2)
}

function onPreviewWheel(event: WheelEvent): void {
  if (!source.value) return
  const viewport = viewportRef.value
  if (!viewport) return
  const rect = viewport.getBoundingClientRect()
  const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
  zoomAt(Math.exp(-delta * 0.0015), event.clientX - rect.left, event.clientY - rect.top)
}

function onViewportPointerDown(event: PointerEvent): void {
  if (!source.value) return
  if (event.button !== 0 && event.button !== 1) return
  if (panPointerId !== null) return
  if (event.button === 1) event.preventDefault()
  panPointerId = event.pointerId
  panStartX = event.clientX
  panStartY = event.clientY
  panOriginX = view.x
  panOriginY = view.y
  panning.value = true
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerUp)
}

function onWindowPointerMove(event: PointerEvent): void {
  if (event.pointerId !== panPointerId) return
  panLastX = event.clientX
  panLastY = event.clientY
  // 多个 pointermove 合并到一帧里，只做一次响应式更新与重绘
  if (!panRaf) {
    panRaf = requestAnimationFrame(() => {
      panRaf = 0
      view.x = panOriginX + (panLastX - panStartX)
      view.y = panOriginY + (panLastY - panStartY)
    })
  }
}

function onWindowPointerUp(event: PointerEvent): void {
  if (event.pointerId !== panPointerId) return
  if (panRaf) {
    cancelAnimationFrame(panRaf)
    panRaf = 0
  }
  view.x = panOriginX + (event.clientX - panStartX)
  view.y = panOriginY + (event.clientY - panStartY)
  const moved = Math.hypot(event.clientX - panStartX, event.clientY - panStartY) > 3
  if (moved) lastPanEndAt = performance.now()
  panPointerId = null
  panning.value = false
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
}

function stopPanning(): void {
  if (panRaf) {
    cancelAnimationFrame(panRaf)
    panRaf = 0
  }
  if (panPointerId !== null) {
    window.removeEventListener('pointermove', onWindowPointerMove)
    window.removeEventListener('pointerup', onWindowPointerUp)
    window.removeEventListener('pointercancel', onWindowPointerUp)
    panPointerId = null
  }
  panning.value = false
}

function currentDetectOptions(): SpriteDetectOptions {
  return {
    bgMode: settings.bgMode,
    whiteTolerance: settings.whiteTolerance,
    alphaThreshold: settings.alphaThreshold,
    minPixels: settings.minPixels,
    minGap: settings.minGap,
    minWidth: settings.minWidth,
    minHeight: settings.minHeight
  }
}

function resetResults(): void {
  for (const result of results.value) URL.revokeObjectURL(result.url)
  results.value = []
  resultsOpen.value = false
}

function clearMessages(): void {
  errorMessage.value = ''
  message.value = ''
}

function openSettings(): void {
  if (!source.value || splitting.value || saving.value) return
  resultsOpen.value = false
  settingsOpen.value = true
}

function openResults(): void {
  if (results.value.length === 0) return
  settingsOpen.value = false
  resultsOpen.value = true
}

function closeModals(): void {
  settingsOpen.value = false
  resultsOpen.value = false
}

function onWindowKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (!settingsOpen.value && !resultsOpen.value) return
  event.preventDefault()
  closeModals()
}

function stopDetectionWorker(): void {
  if (detectWorker) {
    detectWorker.terminate()
    detectWorker = null
  }
}

function stopPendingDetection(): void {
  if (detectTimer !== undefined) {
    window.clearTimeout(detectTimer)
    detectTimer = undefined
  }
  detectToken += 1
  stopDetectionWorker()
  detecting.value = false
}

function disposeSource(): void {
  stopPanning()
  stopPendingDetection()
  if (source.value) {
    URL.revokeObjectURL(source.value.url)
    source.value = null
  }
  regions.value = []
  excludedIds.value = []
  view.x = 0
  view.y = 0
  view.scale = 1
  settingsOpen.value = false
  resetResults()
}

function clearAll(): void {
  if (splitting.value || saving.value) return
  disposeSource()
  clearMessages()
}

function scheduleDetection(delay: number): void {
  if (detectTimer !== undefined) {
    window.clearTimeout(detectTimer)
    detectTimer = undefined
  }
  if (!source.value) {
    detecting.value = false
    return
  }
  detectToken += 1
  const token = detectToken
  detecting.value = true
  detectTimer = window.setTimeout(() => {
    detectTimer = undefined
    void runDetection(token)
  }, delay)
}

function applyDetectedRegions(
  token: number,
  srcId: string,
  next: SpriteRegion[]
): void {
  if (token !== detectToken || source.value?.id !== srcId) return
  regions.value = next
  excludedIds.value = []
  clearMessages()
  detecting.value = false
}

function failDetection(token: number, message: string): void {
  if (token !== detectToken) return
  regions.value = []
  excludedIds.value = []
  errorMessage.value = message
  detecting.value = false
}

async function runDetection(token: number): Promise<void> {
  const src = source.value
  if (!src) return
  await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  if (token !== detectToken || source.value?.id !== src.id) return

  let imageData: ImageData
  let options: SpriteDetectOptions
  try {
    const canvas = document.createElement('canvas')
    canvas.width = src.width
    canvas.height = src.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('无法创建画布')
    context.drawImage(src.element, 0, 0)
    imageData = context.getImageData(0, 0, src.width, src.height)
    options = currentDetectOptions()
  } catch (error) {
    failDetection(token, `识别失败：${errorText(error)}`)
    return
  }

  const runSync = (): void => {
    try {
      applyDetectedRegions(
        token,
        src.id,
        detectSpriteRegions({ data: imageData.data, width: src.width, height: src.height }, options)
      )
    } catch (error) {
      failDetection(token, `识别失败：${errorText(error)}`)
    }
  }

  if (typeof Worker === 'undefined') {
    runSync()
    return
  }

  let worker: Worker
  try {
    worker = new Worker(new URL('../tools/sprite-slice/detect.worker.ts', import.meta.url), {
      type: 'module'
    })
  } catch {
    runSync()
    return
  }

  detectWorker = worker
  worker.onmessage = (event: MessageEvent<DetectWorkerResponse>) => {
    if (detectWorker === worker) detectWorker = null
    worker.terminate()
    if (event.data.error) {
      failDetection(token, `识别失败：${event.data.error}`)
      return
    }
    applyDetectedRegions(token, src.id, event.data.regions)
  }
  worker.onerror = (event) => {
    if (detectWorker === worker) detectWorker = null
    worker.terminate()
    failDetection(token, `识别失败：${event.message || '识别线程异常'}`)
  }
  const request: DetectWorkerRequest = {
    data: imageData.data,
    width: src.width,
    height: src.height,
    options
  }
  // 转移像素缓冲区所有权，避免复制整张图片的数据
  worker.postMessage(request, [imageData.data.buffer])
}

async function setImageFile(file: { name: string; bytes: Uint8Array }): Promise<void> {
  const mime = detectImageMime(file.bytes)
  if (!mime) {
    errorMessage.value =
      '图片无法导入：文件不是受支持的图片格式（PNG / JPG / WebP / GIF / BMP / AVIF），可能被安全软件加密或拦截。'
    return
  }

  let url = ''
  try {
    url = URL.createObjectURL(new Blob([toArrayBuffer(file.bytes)], { type: mime }))
    const element = new Image()
    element.decoding = 'async'
    element.src = url
    await element.decode()
    if (!element.naturalWidth || !element.naturalHeight) throw new Error('图片尺寸无效')

    stopPendingDetection()
    if (source.value) URL.revokeObjectURL(source.value.url)
    source.value = {
      id: nextId('sheet'),
      name: file.name || '精灵图',
      width: element.naturalWidth,
      height: element.naturalHeight,
      size: file.bytes.byteLength,
      url,
      element
    }
    regions.value = []
    excludedIds.value = []
    resetResults()
    clearMessages()
    await nextTick()
    fitView()
    scheduleDetection(0)
  } catch (error) {
    if (url) URL.revokeObjectURL(url)
    errorMessage.value = `读取图片失败：${errorText(error)}`
  }
}

async function pickImage(): Promise<void> {
  if (importing.value || splitting.value || saving.value) return
  errorMessage.value = ''
  const api = window.api
  if (!api?.pickImage) {
    fileInputRef.value?.click()
    return
  }

  importing.value = true
  try {
    const picked = await api.pickImage()
    const file = picked.canceled ? undefined : picked.files?.[0]
    if (file) await setImageFile({ name: file.name, bytes: file.data })
  } catch (error) {
    errorMessage.value = `选择图片失败：${errorText(error)}`
  } finally {
    importing.value = false
  }
}

async function loadBrowserFile(file: File): Promise<void> {
  if (importing.value || splitting.value || saving.value) return
  importing.value = true
  errorMessage.value = ''
  try {
    await setImageFile({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
  } catch (error) {
    errorMessage.value = `读取图片失败：${errorText(error)}`
  } finally {
    importing.value = false
  }
}

function onFileInputChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void loadBrowserFile(file)
}

function onDragOver(event: DragEvent): void {
  if (importing.value || splitting.value || saving.value) return
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  dragging.value = true
}

function onDragLeave(event: DragEvent): void {
  const current = event.currentTarget as HTMLElement | null
  const related = event.relatedTarget as Node | null
  if (!current || !related || !current.contains(related)) dragging.value = false
}

function onDrop(event: DragEvent): void {
  dragging.value = false
  if (importing.value || splitting.value || saving.value) return
  const file = event.dataTransfer?.files?.[0]
  if (file) void loadBrowserFile(file)
}

function toggleRegion(id: string): void {
  if (detecting.value || splitting.value || saving.value) return
  if (performance.now() - lastPanEndAt < 200) return
  const next = new Set(excludedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  excludedIds.value = [...next]
  errorMessage.value = ''
  message.value = ''
  if (results.value.length > 0) resetResults()
}

async function splitSprites(): Promise<void> {
  if (!source.value || splitting.value || detecting.value || importing.value || saving.value) return
  const included = includedRegions.value
  if (included.length === 0) {
    errorMessage.value = '请至少保留一个识别区域'
    return
  }

  clearMessages()
  settingsOpen.value = false
  resetResults()
  splitting.value = true
  const created: SpriteResult[] = []

  try {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    const src = source.value
    if (!src) throw new Error('图片已变更，请重新选择')
    const padding = Math.max(0, Math.min(64, Math.round(Number(settings.padding) || 0)))
    const digits = Math.max(1, Math.min(6, Math.round(Number(settings.digits) || 2)))
    const prefix = baseFileName(src.name)

    // 先把所有小图绘制到各自画布，再并行编码 PNG
    const pending: {
      name: string
      width: number
      height: number
      blob: Promise<Blob | null>
    }[] = []
    for (let index = 0; index < included.length; index += 1) {
      const region = included[index]
      const canvas = document.createElement('canvas')
      canvas.width = region.width + padding * 2
      canvas.height = region.height + padding * 2
      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法创建画布')
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.drawImage(
        src.element,
        region.x,
        region.y,
        region.width,
        region.height,
        padding,
        padding,
        region.width,
        region.height
      )
      const number = String(index + 1).padStart(digits, '0')
      pending.push({
        name: `${prefix}_${number}.png`,
        width: canvas.width,
        height: canvas.height,
        blob: new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      })
    }

    const blobs = await Promise.all(pending.map((item) => item.blob))
    if (source.value?.id !== src.id) throw new Error('图片已变更，请重新切分')
    for (let index = 0; index < pending.length; index += 1) {
      const blob = blobs[index]
      if (!blob) throw new Error('生成 PNG 失败，图片尺寸可能过大')
      const item = pending[index]
      created.push({
        id: nextId('sprite-result'),
        name: item.name,
        blob,
        url: URL.createObjectURL(blob),
        width: item.width,
        height: item.height
      })
    }

    results.value = created.splice(0)
    message.value = `切分完成，共生成 ${results.value.length} 张精灵图`
    resultsOpen.value = true
  } catch (error) {
    for (const result of created) URL.revokeObjectURL(result.url)
    results.value = []
    resultsOpen.value = false
    errorMessage.value = `切分失败：${errorText(error)}`
  } finally {
    splitting.value = false
  }
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function downloadResultsZip(): Promise<void> {
  if (saving.value || splitting.value || results.value.length === 0) return
  errorMessage.value = ''
  savingAction.value = 'zip'
  try {
    const items = results.value.slice()
    const zip = new JSZip()
    for (const result of items) zip.file(result.name, result.blob)
    // PNG 本身已压缩，直接存储打包更快
    const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
    const zipName = `${baseFileName(source.value?.name ?? '精灵图')}_切分结果.zip`
    downloadBlob(zipBlob, zipName)
    message.value = `已开始下载 ${zipName}（${items.length} 个文件）`
  } catch (error) {
    message.value = ''
    errorMessage.value = `打包失败：${errorText(error)}`
  } finally {
    savingAction.value = null
  }
}

async function saveResultsToFolder(): Promise<void> {
  if (saving.value || splitting.value || results.value.length === 0) return
  errorMessage.value = ''
  savingAction.value = 'folder'
  try {
    const items = results.value.slice()
    const api = window.api
    if (api?.saveFilesToDir) {
      const files: FilePayload[] = await Promise.all(
        items.map(async (result) => ({
          name: result.name,
          data: new Uint8Array(await result.blob.arrayBuffer())
        }))
      )
      const saved = await api.saveFilesToDir(files)
      if (saved.canceled) return
      message.value = saved.dir
        ? `已保存 ${saved.count ?? files.length} 个文件到 ${saved.dir}`
        : `已保存 ${files.length} 个文件`
      return
    }

    const picker = (
      window as Window & {
        showDirectoryPicker?: (options?: {
          mode?: 'read' | 'readwrite'
        }) => Promise<FileSystemDirectoryHandle>
      }
    ).showDirectoryPicker
    if (typeof picker !== 'function') {
      throw new Error('当前浏览器不支持直接保存到文件夹，请改用「下载 ZIP」')
    }
    const dir = await picker.call(window, { mode: 'readwrite' })
    await Promise.all(
      items.map(async (result) => {
        const handle = await dir.getFileHandle(result.name, { create: true })
        const writable = await handle.createWritable()
        try {
          await writable.write(result.blob)
        } finally {
          await writable.close()
        }
      })
    )
    message.value = `已保存 ${items.length} 个文件到所选文件夹`
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    message.value = ''
    errorMessage.value = `保存失败：${errorText(error)}`
  } finally {
    savingAction.value = null
  }
}

watch(
  () => [
    settings.bgMode,
    settings.whiteTolerance,
    settings.alphaThreshold,
    settings.minPixels,
    settings.minGap,
    settings.minWidth,
    settings.minHeight
  ],
  () => {
    if (!source.value) return
    clearMessages()
    resetResults()
    scheduleDetection(180)
  }
)

watch(
  () => [settings.padding, settings.digits],
  () => {
    if (!source.value) return
    clearMessages()
    resetResults()
  }
)

onMounted(() => {
  window.addEventListener('keydown', onWindowKeyDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeyDown)
  stopPanning()
  stopPendingDetection()
  if (source.value) URL.revokeObjectURL(source.value.url)
  resetResults()
})
</script>

<template>
  <div class="page">
    <header class="page-head">
      <p class="eyebrow">图片工具</p>
      <h1>精灵图切分</h1>
      <p class="lead">自动识别透明或白色背景上的小精灵，裁掉多余空白，按顺序导出为独立 PNG。</p>
    </header>

    <section
      class="panel source-panel"
      :class="{ dragging }"
      @dragover.prevent="onDragOver"
      @dragleave.prevent="onDragLeave"
      @drop.prevent="onDrop"
    >
      <div class="panel-head">
        <div>
          <h2>{{ source ? '精灵图预览' : '选择精灵图' }}</h2>
          <p class="panel-sub">
            {{
              source
                ? '滚轮缩放、拖拽平移画布，点击识别框可排除或恢复；改变设置会自动重新识别。'
                : '拖拽一张精灵图到这里，或点击选择图片。'
            }}
          </p>
        </div>
        <div class="head-actions">
          <button
            v-if="source"
            type="button"
            class="btn secondary small"
            :disabled="splitting || saving || importing"
            @click="clearAll"
          >
            清空
          </button>
          <button
            type="button"
            class="btn primary small"
            :disabled="importing || splitting || saving"
            @click="pickImage"
          >
            <span v-if="importing" class="spinner" />
            {{ importing ? '读取中…' : source ? '更换图片' : '选择图片' }}
          </button>
        </div>
      </div>

      <input
        ref="fileInputRef"
        class="file-input"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
        @change="onFileInputChange"
      />

      <div v-if="!source" class="empty-drop" @click="pickImage">
        <div class="empty-icon">
          <svg viewBox="0 0 20 20" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6">
            <rect x="3" y="3" width="6" height="6" rx="1.2" />
            <rect x="11" y="3" width="6" height="6" rx="1.2" />
            <rect x="3" y="11" width="6" height="6" rx="1.2" />
            <rect x="11" y="11" width="6" height="6" rx="1.2" />
          </svg>
        </div>
        <strong>拖拽精灵图到这里，或点击选择图片</strong>
        <span>支持 PNG / JPG / WebP / GIF / BMP / AVIF</span>
      </div>

      <template v-else>
        <div class="sheet-meta">
          <span class="sheet-name" :title="source.name">{{ source.name }}</span>
          <span>{{ source.width }} × {{ source.height }}</span>
          <span>{{ formatBytes(source.size) }}</span>
          <span v-if="detecting" class="detecting"><span class="spinner" />识别中…</span>
        </div>

        <div class="preview-canvas">
          <div
            ref="viewportRef"
            class="canvas-viewport"
            :class="{ panning }"
            @wheel.prevent="onPreviewWheel"
            @pointerdown="onViewportPointerDown"
          >
            <div
              class="canvas-world"
              :style="{
                width: `${source.width}px`,
                height: `${source.height}px`,
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
              }"
            >
              <img :src="source.url" :alt="source.name" decoding="async" draggable="false" />
              <svg
                class="region-overlay"
                :viewBox="`0 0 ${source.width} ${source.height}`"
                preserveAspectRatio="none"
                aria-label="识别区域预览"
              >
                <g
                  v-for="item in regionViews"
                  :key="item.region.id"
                  :class="{ excluded: item.excluded }"
                  role="button"
                  tabindex="0"
                  :aria-label="`${item.excluded ? '恢复' : '排除'}区域 ${item.label}`"
                  @click="toggleRegion(item.region.id)"
                  @keydown.enter.prevent="toggleRegion(item.region.id)"
                >
                  <rect
                    :x="item.region.x"
                    :y="item.region.y"
                    :width="item.region.width"
                    :height="item.region.height"
                    vector-effect="non-scaling-stroke"
                  />
                  <text
                    :x="item.region.x + overlayFontSize * 0.35"
                    :y="item.region.y + overlayFontSize * 1.25"
                    :font-size="overlayFontSize"
                  >
                    {{ item.label }}
                  </text>
                </g>
              </svg>
            </div>
            <div v-if="detecting" class="detect-mask"><span class="spinner" /></div>
            <div class="canvas-tip">滚轮缩放 · 拖拽移动 · 点击框排除 / 恢复</div>
          </div>
          <div class="canvas-controls" role="group" aria-label="画布缩放">
            <button
              type="button"
              class="canvas-control"
              title="缩小"
              aria-label="缩小"
              @click="zoomOut"
            >
              −
            </button>
            <span class="zoom-label">{{ zoomPercent }}%</span>
            <button
              type="button"
              class="canvas-control"
              title="放大"
              aria-label="放大"
              @click="zoomIn"
            >
              +
            </button>
            <button type="button" class="canvas-fit" title="适应画布" @click="fitView">
              适应
            </button>
          </div>
        </div>

        <p class="preview-tip">
          识别到 <strong>{{ regions.length }}</strong> 个区域<span v-if="excludedIds.length">，已排除 {{ excludedIds.length }} 个</span>。
          <span v-if="!detecting">点击框可排除 / 恢复。</span>
        </p>
      </template>
    </section>

    <Teleport to="body">
      <div
        v-if="settingsOpen && source"
        class="modal-overlay"
        role="presentation"
        @click.self="settingsOpen = false"
      >
        <div
          class="modal settings-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sprite-settings-title"
        >
          <div class="modal-head">
            <div>
              <h2 id="sprite-settings-title">识别设置</h2>
              <p class="modal-sub">
                改动后自动重新识别；切分前可在预览中点击识别框排除不需要的区域。
              </p>
            </div>
            <button
              type="button"
              class="modal-close"
              aria-label="关闭识别设置"
              @click="settingsOpen = false"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" />
              </svg>
            </button>
          </div>
          <div class="modal-body">
            <div class="settings-grid">
          <div class="settings-block">
            <h3>背景处理</h3>
            <div class="segmented" role="group" aria-label="背景处理模式">
              <button
                type="button"
                :class="{ active: settings.bgMode === 'transparent' }"
                :disabled="splitting || saving"
                @click="settings.bgMode = 'transparent'"
              >
                透明背景
              </button>
              <button
                type="button"
                :class="{ active: settings.bgMode === 'white' }"
                :disabled="splitting || saving"
                @click="settings.bgMode = 'white'"
              >
                白色背景
              </button>
              <button
                type="button"
                :class="{ active: settings.bgMode === 'both' }"
                :disabled="splitting || saving"
                @click="settings.bgMode = 'both'"
              >
                两者都过滤
              </button>
            </div>
            <p class="field-hint">{{ bgHint }}</p>
            <div class="field-row" :class="{ muted: settings.bgMode === 'transparent' }">
              <label class="field">
                <span>白色容差</span>
                <input
                  v-model.number="settings.whiteTolerance"
                  type="number"
                  min="0"
                  max="255"
                  step="1"
                  :disabled="splitting || saving || settings.bgMode === 'transparent'"
                />
              </label>
              <label class="field">
                <span>透明阈值</span>
                <input
                  v-model.number="settings.alphaThreshold"
                  type="number"
                  min="0"
                  max="255"
                  step="1"
                  :disabled="splitting || saving || settings.bgMode === 'white'"
                />
              </label>
            </div>
          </div>

          <div class="settings-block">
            <h3>区域识别</h3>
            <div class="field-grid">
              <label class="field">
                <span>最小像素数</span>
                <input
                  v-model.number="settings.minPixels"
                  type="number"
                  min="1"
                  max="10000000"
                  step="1"
                  :disabled="splitting || saving"
                />
              </label>
              <label class="field">
                <span>最小间隔 <em>px</em></span>
                <input
                  v-model.number="settings.minGap"
                  type="number"
                  min="1"
                  max="64"
                  step="1"
                  :disabled="splitting || saving"
                />
              </label>
              <label class="field">
                <span>最小宽度 <em>px</em></span>
                <input
                  v-model.number="settings.minWidth"
                  type="number"
                  min="1"
                  max="4096"
                  step="1"
                  :disabled="splitting || saving"
                />
              </label>
              <label class="field">
                <span>最小高度 <em>px</em></span>
                <input
                  v-model.number="settings.minHeight"
                  type="number"
                  min="1"
                  max="4096"
                  step="1"
                  :disabled="splitting || saving"
                />
              </label>
            </div>
            <p class="field-hint">像素数用于过滤噪点；距离小于最小间隔的区域会合并（默认 1，即不额外合并）。</p>
          </div>

          <div class="settings-block">
            <h3>输出</h3>
            <div class="field-grid two">
              <label class="field">
                <span>裁剪留白 <em>px</em></span>
                <input
                  v-model.number="settings.padding"
                  type="number"
                  min="0"
                  max="64"
                  step="1"
                  :disabled="splitting || saving"
                />
              </label>
              <label class="field">
                <span>序号位数</span>
                <input
                  v-model.number="settings.digits"
                  type="number"
                  min="1"
                  max="6"
                  step="1"
                  :disabled="splitting || saving"
                />
              </label>
            </div>
            <p class="field-hint">
              导出 PNG 并裁掉多余背景；文件名格式 <code>{{ outputExample }}</code>。裁剪留白会在四周补透明边。
            </p>
          </div>
        </div>

            <div
              class="modal-summary"
              :class="{ invalid: !detecting && includedRegions.length === 0 }"
            >
              <span class="summary-dot" />
              <span>{{ summary }}</span>
            </div>
          </div>
          <div class="modal-foot">
            <span class="modal-hint">设置会实时生效，关闭后可随时在右下角重新打开。</span>
            <button type="button" class="btn primary small" @click="settingsOpen = false">
              完成
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <p v-if="errorMessage" class="notice error page-notice" role="alert">{{ errorMessage }}</p>

    <Teleport to="body">
      <div v-if="source" class="floating-actions">
        <button
          v-if="results.length > 0 && !resultsOpen"
          type="button"
          class="floating-action"
          :disabled="saving || splitting"
          @click="openResults"
        >
          <svg
            viewBox="0 0 20 20"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <rect x="3" y="3" width="6" height="6" rx="1.2" />
            <rect x="11" y="3" width="6" height="6" rx="1.2" />
            <rect x="3" y="11" width="6" height="6" rx="1.2" />
            <rect x="11" y="11" width="6" height="6" rx="1.2" />
          </svg>
          结果（{{ results.length }}）
        </button>
        <button
          type="button"
          class="floating-action"
          :disabled="splitting || saving"
          @click="openSettings"
        >
          <svg
            viewBox="0 0 20 20"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="10" cy="10" r="2.7" />
            <path
              d="M10 2.6v1.8M10 15.6v1.8M2.6 10h1.8M15.6 10h1.8M4.8 4.8l1.3 1.3M13.9 13.9l1.3 1.3M15.2 4.8l-1.3 1.3M6.1 13.9l-1.3 1.3"
            />
          </svg>
          识别设置
        </button>
        <button
          type="button"
          class="floating-action primary"
          :disabled="!canSplit"
          @click="splitSprites"
        >
          <span v-if="splitting" class="spinner" />
          {{ splitting ? '切分中…' : '开始切分' }}
        </button>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="resultsOpen && results.length > 0"
        class="modal-overlay"
        role="presentation"
        @click.self="resultsOpen = false"
      >
        <div
          class="modal results-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sprite-results-title"
        >
          <div class="modal-head">
            <div>
              <h2 id="sprite-results-title">切分结果</h2>
              <p class="modal-sub">
                共 {{ results.length }} 张 · 可下载 ZIP，也可保存到指定文件夹。
              </p>
            </div>
            <button
              type="button"
              class="modal-close"
              aria-label="关闭切分结果"
              @click="resultsOpen = false"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" />
              </svg>
            </button>
          </div>

          <div class="modal-body">
            <div class="result-grid">
              <article v-for="result in results" :key="result.id" class="result-card">
                <div class="result-thumb">
                  <img :src="result.url" :alt="result.name" loading="lazy" decoding="async" draggable="false" />
                </div>
                <div class="result-meta">
                  <strong :title="result.name">{{ result.name }}</strong>
                  <span>
                    {{ result.width }} × {{ result.height }} · {{ formatBytes(result.blob.size) }}
                  </span>
                </div>
              </article>
            </div>

            <p v-if="message" class="notice success">{{ message }}</p>
            <p v-if="errorMessage" class="notice error" role="alert">{{ errorMessage }}</p>
          </div>

          <div class="modal-foot">
            <span class="modal-hint">逐个预览，支持下载 ZIP 或保存到指定文件夹。</span>
            <div class="modal-actions">
              <button
                type="button"
                class="btn secondary small"
                @click="resultsOpen = false"
              >
                关闭
              </button>
              <button
                type="button"
                class="btn secondary small"
                :disabled="saving || splitting"
                @click="downloadResultsZip"
              >
                <span v-if="savingAction === 'zip'" class="spinner" />
                {{ savingAction === 'zip' ? '打包中…' : '下载 ZIP' }}
              </button>
              <button
                type="button"
                class="btn primary small"
                :disabled="saving || splitting"
                @click="saveResultsToFolder"
              >
                <span v-if="savingAction === 'folder'" class="spinner" />
                {{ savingAction === 'folder' ? '保存中…' : '保存到文件夹' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.page {
  width: 100%;
  max-width: 1280px;
  margin: 0 auto;
  padding: 46px 48px 120px;
  box-sizing: border-box;
}

.page-head {
  margin-bottom: 26px;
}

.eyebrow {
  margin: 0 0 8px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
}

.page-head h1 {
  margin: 0;
  font-size: 34px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #1d1d1f;
}

.lead {
  margin: 10px 0 0;
  max-width: 680px;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.6;
}

.panel {
  margin-bottom: 18px;
  padding: 22px 26px;
  border: 1px solid rgba(0, 0, 0, 0.04);
  border-radius: 20px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03), 0 8px 24px rgba(0, 0, 0, 0.04);
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.panel-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: #1d1d1f;
}

.panel-sub {
  margin: 6px 0 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.5;
}

.head-actions {
  display: flex;
  flex-shrink: 0;
  gap: 8px;
}

.source-panel {
  transition: border-color 0.18s, box-shadow 0.18s;
}

.source-panel.dragging {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(0, 113, 227, 0.12);
}

.file-input {
  display: none;
}

.empty-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 230px;
  padding: 24px;
  border: 1.5px dashed #d2d2d7;
  border-radius: 16px;
  color: var(--muted);
  cursor: pointer;
  transition: border-color 0.18s, background 0.18s;
}

.empty-drop:hover,
.source-panel.dragging .empty-drop {
  border-color: var(--accent);
  background: rgba(0, 113, 227, 0.04);
}

.empty-icon {
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  border-radius: 16px;
  background: #f0f6ff;
  color: var(--accent);
}

.empty-drop strong {
  color: #1d1d1f;
  font-size: 15px;
}

.empty-drop span {
  font-size: 12.5px;
}

.sheet-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  margin-bottom: 12px;
  color: var(--muted);
  font-size: 12.5px;
}

.sheet-name {
  max-width: 60%;
  overflow: hidden;
  color: #1d1d1f;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detecting {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--accent);
}

.preview-canvas {
  position: relative;
}

.canvas-viewport {
  position: relative;
  height: clamp(360px, 56vh, 560px);
  overflow: hidden;
  border: 1px solid #e5e5ea;
  border-radius: 14px;
  background: repeating-conic-gradient(#f5f5f7 0% 25%, #fff 0% 50%) 50% / 18px 18px;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.canvas-viewport.panning {
  cursor: grabbing;
}

.canvas-world {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.canvas-world > img {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
  user-select: none;
}

.region-overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.canvas-tip {
  position: absolute;
  left: 12px;
  bottom: 12px;
  padding: 5px 10px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.88);
  color: var(--muted);
  font-size: 11.5px;
  line-height: 1.4;
  pointer-events: none;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
}

.canvas-controls {
  position: absolute;
  top: 12px;
  right: 12px;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.92);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
  backdrop-filter: blur(10px);
}

.canvas-control,
.canvas-fit {
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #1d1d1f;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.canvas-control {
  width: 26px;
  height: 26px;
  font-size: 16px;
}

.canvas-fit {
  height: 26px;
  padding: 0 8px;
  font-size: 12px;
  white-space: nowrap;
}

.canvas-control:hover,
.canvas-fit:hover {
  background: #f0f0f3;
}

.zoom-label {
  min-width: 44px;
  text-align: center;
  color: #6e6e73;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.region-overlay g {
  cursor: pointer;
}

.region-overlay rect {
  fill: rgba(0, 113, 227, 0.06);
  stroke: #0071e3;
  stroke-width: 1.5px;
  transition: fill 0.15s;
}

.region-overlay g:hover rect {
  fill: rgba(0, 113, 227, 0.14);
}

.region-overlay g.excluded rect {
  fill: rgba(120, 120, 128, 0.06);
  stroke: #8e8e93;
  stroke-dasharray: 5 4;
}

.region-overlay g.excluded text {
  fill: #8e8e93;
}

.region-overlay text {
  fill: #0071e3;
  font-weight: 600;
  pointer-events: none;
  paint-order: stroke;
  stroke: rgba(255, 255, 255, 0.92);
  stroke-width: 3px;
  user-select: none;
}

.detect-mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.5);
}

.preview-tip {
  margin: 10px 0 0;
  color: var(--muted);
  font-size: 12.5px;
}

.settings-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 22px;
}

.settings-block h3 {
  margin: 0 0 12px;
  color: #1d1d1f;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.segmented {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: #f0f0f3;
}

.segmented button {
  padding: 6px 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #6e6e73;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.segmented button.active {
  background: #fff;
  color: #1d1d1f;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.segmented button:disabled {
  cursor: default;
  opacity: 0.6;
}

.field-hint {
  margin: 10px 0 12px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.55;
}

.field-row,
.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.field-row.muted {
  opacity: 0.6;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  color: #6e6e73;
  font-size: 12px;
}

.field > span {
  white-space: nowrap;
}

.field em {
  margin-left: 2px;
  color: #aeaeb2;
  font-style: normal;
}

.field input {
  box-sizing: border-box;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #d2d2d7;
  border-radius: 9px;
  outline: none;
  background: #fff;
  color: #1d1d1f;
  font-size: 13px;
  transition: border-color 0.15s, box-shadow 0.15s;
}

.field input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(0, 113, 227, 0.12);
}

.field input:disabled {
  background: #f5f5f7;
  color: #aeaeb2;
}

.field code {
  padding: 1px 5px;
  border-radius: 4px;
  background: #f5f5f7;
  color: #3a3a3c;
  font-size: 11.5px;
}

.action-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.summary {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #3a3a3c;
  font-size: 13.5px;
  line-height: 1.5;
}

.summary-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
}

.summary.invalid .summary-dot {
  background: #ff9f0a;
}

.summary.invalid {
  color: #b25000;
}

.notice {
  margin: 14px 0 0;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.5;
}

.notice.error {
  background: #fff1f0;
  color: #b42318;
}

.notice.success {
  background: #f0f9f2;
  color: #1a7f37;
}

.notice.page-notice {
  margin: 0 0 18px;
}

.modal-body .notice {
  margin: 0 0 14px;
}

.floating-actions {
  position: fixed;
  right: 28px;
  bottom: 28px;
  z-index: 40;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.floating-action {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 44px;
  padding: 0 16px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.92);
  color: #1d1d1f;
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.05);
  backdrop-filter: blur(12px);
  transition: transform 0.15s, box-shadow 0.15s, background 0.15s;
}

.floating-action:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
}

.floating-action:disabled {
  cursor: default;
  opacity: 0.55;
}

.floating-action.primary {
  padding: 0 20px;
  border-color: transparent;
  background: var(--accent);
  color: #fff;
  font-weight: 600;
  box-shadow: 0 6px 18px rgba(0, 113, 227, 0.35);
}

.floating-action.primary:hover:not(:disabled) {
  background: #0066cc;
}

.floating-action svg {
  display: block;
  flex-shrink: 0;
}

.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(15, 15, 18, 0.42);
  backdrop-filter: blur(6px);
}

.modal {
  display: flex;
  flex-direction: column;
  width: min(960px, calc(100vw - 32px));
  max-height: 86vh;
  overflow: hidden;
  border-radius: 20px;
  background: #fff;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.22);
  animation: modal-pop 180ms var(--ease-out);
}

.results-modal {
  width: min(1080px, calc(100vw - 32px));
}

.modal-head {
  display: flex;
  flex-shrink: 0;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 26px 16px;
  border-bottom: 1px solid #f0f0f3;
}

.modal-head h2 {
  margin: 0;
  color: #1d1d1f;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.modal-sub {
  margin: 6px 0 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.5;
}

.modal-close {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #6e6e73;
  cursor: pointer;
}

.modal-close:hover {
  background: #f0f0f3;
  color: #1d1d1f;
}

.modal-close svg {
  display: block;
}

.modal-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 20px 26px;
  overflow-y: auto;
}

.modal-foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 26px;
  border-top: 1px solid #f0f0f3;
  background: #fff;
}

.modal-hint {
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.5;
}

.modal-actions {
  display: flex;
  flex-shrink: 0;
  gap: 8px;
}

.modal-summary {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 18px;
  padding: 12px 14px;
  border-radius: 12px;
  background: #f5f5f7;
  color: #3a3a3c;
  font-size: 13px;
  line-height: 1.5;
}

.modal-summary.invalid {
  background: #fff7e8;
  color: #b25000;
}

.modal-summary.invalid .summary-dot {
  background: #ff9f0a;
}

@keyframes modal-pop {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.result-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 14px;
}

.results-modal .result-grid + .notice {
  margin-top: 12px;
}

.result-card {
  overflow: hidden;
  border: 1px solid #e5e5ea;
  border-radius: 14px;
  background: #fff;
}

.result-thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 140px;
  padding: 12px;
  border-bottom: 1px solid #f0f0f3;
  background: repeating-conic-gradient(#f5f5f7 0% 25%, #fff 0% 50%) 50% / 16px 16px;
}

.result-thumb img {
  display: block;
  max-width: 100%;
  max-height: 180px;
  object-fit: contain;
}

.result-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 10px 12px 12px;
}

.result-meta strong {
  overflow: hidden;
  color: #1d1d1f;
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.result-meta span {
  color: var(--muted);
  font-size: 11.5px;
  white-space: nowrap;
}

@media (max-width: 1040px) {
  .settings-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 760px) {
  .page {
    padding: 32px 24px 104px;
  }

  .panel {
    padding: 18px;
  }

  .result-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .floating-actions {
    right: 14px;
    bottom: 14px;
    gap: 8px;
  }

  .floating-action {
    height: 42px;
    padding: 0 14px;
    font-size: 13px;
  }

  .floating-action.primary {
    padding: 0 16px;
  }

  .modal-overlay {
    padding: 12px;
  }

  .modal {
    width: calc(100vw - 24px);
    max-height: 90vh;
    border-radius: 16px;
  }

  .modal-head,
  .modal-body,
  .modal-foot {
    padding-left: 18px;
    padding-right: 18px;
  }

  .modal-foot {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .modal-actions {
    justify-content: flex-end;
  }
}
</style>
