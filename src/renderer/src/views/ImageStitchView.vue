<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import JSZip from 'jszip'
import type { PickedImageFile } from '@shared/types'
import {
  computeStitchLayout,
  detectImageMime,
  parseStitchCount,
  splitIntoGroups,
  toArrayBuffer,
  validateStitchLayout,
  type StitchDirection
} from '../tools/image-stitch/stitch'

interface StitchImage {
  id: string
  name: string
  mime: string
  width: number
  height: number
  size: number
  url: string
}

interface StitchResult {
  id: string
  name: string
  blob: Blob
  url: string
  width: number
  height: number
}

interface ImportFile {
  name: string
  mime: string
  bytes: Uint8Array
}

const direction = ref<StitchDirection>('vertical')
const countInput = ref('')
const images = ref<StitchImage[]>([])
const results = ref<StitchResult[]>([])
const fileInputRef = ref<HTMLInputElement | null>(null)
const imageElements = new Map<string, HTMLImageElement>()
const dragging = ref(false)
const importing = ref(false)
const stitching = ref(false)
const saving = ref(false)
const errorMessage = ref('')
const message = ref('')
const previewResult = ref<StitchResult | null>(null)
const resultPrefix = ref('')
const hasElectronSave = Boolean(window.api?.saveFile || window.api?.saveFilesToDir)
let idSeed = 0

function nextId(prefix: string): string {
  idSeed += 1
  return `${prefix}-${Date.now()}-${idSeed}`
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatDateTime(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours()
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const countState = computed(() => parseStitchCount(countInput.value))
const groups = computed(() => splitIntoGroups(images.value, countState.value.count))
const canStitch = computed(
  () =>
    images.value.length > 0 &&
    !countState.value.error &&
    !importing.value &&
    !stitching.value
)
const summary = computed(() => {
  if (images.value.length === 0) return ''
  if (countState.value.error) return countState.value.error
  if (countState.value.count === null) {
    return `共 ${images.value.length} 张图片，按顺序全部拼接为 1 张`
  }
  return `共 ${images.value.length} 张图片，每 ${countState.value.count} 张一组，将生成 ${groups.value.length} 张结果`
})

function clearResults(): void {
  previewResult.value = null
  for (const result of results.value) URL.revokeObjectURL(result.url)
  results.value = []
  resultPrefix.value = ''
}

function openPreview(result: StitchResult): void {
  previewResult.value = result
}

function closePreview(): void {
  previewResult.value = null
}

function onWindowKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && previewResult.value) {
    event.preventDefault()
    closePreview()
  }
}

function invalidateOutputs(): void {
  clearResults()
  errorMessage.value = ''
  message.value = ''
}

function setDirection(value: StitchDirection): void {
  if (direction.value === value || stitching.value) return
  direction.value = value
  invalidateOutputs()
}

function onCountInput(): void {
  invalidateOutputs()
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

async function addFiles(files: ImportFile[]): Promise<void> {
  if (files.length === 0) return
  errorMessage.value = ''
  message.value = ''
  clearResults()
  const outcomes: Array<{ image?: StitchImage; failure?: string }> = new Array(files.length)
  const existingCount = images.value.length
  const workerCount = Math.min(4, files.length)
  let cursor = 0

  const worker = async (): Promise<void> => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= files.length) return
      const file = files[index]
      const mime = detectImageMime(file.bytes)
      if (!mime) {
        outcomes[index] = {
          failure: `${file.name || '图片'}：不是受支持的图片格式，或文件被安全软件加密/拦截`
        }
        continue
      }
      let url = ''
      try {
        url = URL.createObjectURL(new Blob([toArrayBuffer(file.bytes)], { type: mime }))
        const element = new Image()
        element.decoding = 'async'
        element.src = url
        await element.decode()
        if (!element.naturalWidth || !element.naturalHeight) throw new Error('图片尺寸无效')
        const id = nextId('image')
        imageElements.set(id, element)
        outcomes[index] = {
          image: {
            id,
            name: file.name || `图片 ${existingCount + index + 1}`,
            mime,
            width: element.naturalWidth,
            height: element.naturalHeight,
            size: file.bytes.byteLength,
            url
          }
        }
      } catch {
        if (url) URL.revokeObjectURL(url)
        outcomes[index] = { failure: `${file.name || '图片'}：无法读取图片` }
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  const addedImages: StitchImage[] = []
  const failures: string[] = []
  for (const outcome of outcomes) {
    if (outcome.image) addedImages.push(outcome.image)
    if (outcome.failure) failures.push(outcome.failure)
  }
  if (addedImages.length > 0) {
    images.value.push(...addedImages)
    message.value = `已添加 ${addedImages.length} 张图片`
  }
  if (failures.length > 0) {
    errorMessage.value = `部分图片导入失败：${failures.join('；')}`
  }
}

async function loadBrowserFiles(list: File[]): Promise<void> {
  if (list.length === 0 || stitching.value || importing.value) return
  importing.value = true
  errorMessage.value = ''
  try {
    const files = await Promise.all(
      list.map(async (file): Promise<ImportFile> => ({
        name: file.name,
        mime: file.type,
        bytes: new Uint8Array(await file.arrayBuffer())
      }))
    )
    await addFiles(files)
  } catch (error) {
    errorMessage.value = `读取图片失败：${errorText(error)}`
  } finally {
    importing.value = false
  }
}

async function pickImages(): Promise<void> {
  if (importing.value || stitching.value) return
  const api = window.api
  if (!api?.pickImages) {
    fileInputRef.value?.click()
    return
  }
  importing.value = true
  errorMessage.value = ''
  try {
    const picked = await api.pickImages()
    if (!picked.canceled && picked.files?.length) {
      await addFiles(
        picked.files.map(
          (file: PickedImageFile): ImportFile => ({
            name: file.name,
            mime: file.mime,
            bytes: file.data
          })
        )
      )
    }
  } catch (error) {
    errorMessage.value = `选择图片失败：${errorText(error)}`
  } finally {
    importing.value = false
  }
}

function onFileInputChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const list = Array.from(input.files ?? [])
  input.value = ''
  void loadBrowserFiles(list)
}

function onDragOver(): void {
  if (!importing.value && !stitching.value) dragging.value = true
}

function onDrop(event: DragEvent): void {
  dragging.value = false
  if (stitching.value) return
  const list = Array.from(event.dataTransfer?.files ?? [])
  void loadBrowserFiles(list)
}

function moveImage(index: number, delta: number): void {
  if (stitching.value) return
  const target = index + delta
  if (target < 0 || target >= images.value.length) return
  const next = images.value.slice()
  ;[next[index], next[target]] = [next[target], next[index]]
  images.value = next
  invalidateOutputs()
}

function removeImage(index: number): void {
  if (stitching.value) return
  const [removed] = images.value.splice(index, 1)
  if (removed) {
    URL.revokeObjectURL(removed.url)
    imageElements.delete(removed.id)
  }
  invalidateOutputs()
}

function clearImages(): void {
  if (stitching.value) return
  for (const image of images.value) {
    URL.revokeObjectURL(image.url)
    imageElements.delete(image.id)
  }
  images.value = []
  invalidateOutputs()
}

async function stitchImages(): Promise<void> {
  if (stitching.value) return
  errorMessage.value = ''
  message.value = ''
  if (images.value.length === 0) {
    errorMessage.value = '请先选择要拼接的图片'
    return
  }
  if (countState.value.error) {
    errorMessage.value = countState.value.error
    return
  }
  clearResults()
  stitching.value = true
  let pendingResults: StitchResult[] = []
  try {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    const imageGroups = splitIntoGroups(images.value, countState.value.count)
    const prefix = `${formatDateTime(new Date())}_拼接`

    // 先同步绘制所有分组画布，再并行编码 PNG，避免多个结果逐个等待
    const pendingGroups: {
      name: string
      width: number
      height: number
      blob: Promise<Blob | null>
    }[] = []
    for (let groupIndex = 0; groupIndex < imageGroups.length; groupIndex += 1) {
      const group = imageGroups[groupIndex]
      const layout = computeStitchLayout(group, direction.value)
      const sizeError = validateStitchLayout(layout)
      if (sizeError) throw new Error(`第 ${groupIndex + 1} 组：${sizeError}`)

      const canvas = document.createElement('canvas')
      canvas.width = layout.width
      canvas.height = layout.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法创建画布')
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'

      layout.places.forEach((place, placeIndex) => {
        const element = imageElements.get(group[placeIndex].id)
        if (!element) throw new Error('图片数据丢失，请重新选择图片')
        context.drawImage(element, place.x, place.y, place.width, place.height)
      })

      pendingGroups.push({
        name: `${prefix}_${groupIndex + 1}.png`,
        width: layout.width,
        height: layout.height,
        blob: new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      })
      // 多组大图时让出一帧，保证进度提示和界面能及时刷新
      if (groupIndex < imageGroups.length - 1) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
      }
    }

    const blobs = await Promise.all(pendingGroups.map((group) => group.blob))
    for (let groupIndex = 0; groupIndex < pendingGroups.length; groupIndex += 1) {
      const blob = blobs[groupIndex]
      if (!blob) throw new Error('生成 PNG 失败，图片尺寸可能过大')
      const group = pendingGroups[groupIndex]
      pendingResults.push({
        id: nextId('result'),
        name: group.name,
        blob,
        url: URL.createObjectURL(blob),
        width: group.width,
        height: group.height
      })
    }

    results.value = pendingResults
    resultPrefix.value = prefix
    pendingResults = []
    message.value = `拼接完成，共生成 ${results.value.length} 张 PNG`
  } catch (error) {
    for (const result of pendingResults) URL.revokeObjectURL(result.url)
    clearResults()
    errorMessage.value = `拼接失败：${errorText(error)}`
  } finally {
    stitching.value = false
  }
}

async function saveOne(result: StitchResult): Promise<void> {
  if (saving.value) return
  saving.value = true
  errorMessage.value = ''
  try {
    const api = window.api
    if (api?.saveFile) {
      const data = new Uint8Array(await result.blob.arrayBuffer())
      const saved = await api.saveFile(result.name, data)
      if (saved.canceled) return
      message.value = saved.path ? `已保存到 ${saved.path}` : '已保存图片'
      return
    }
    if (api?.saveFilesToDir) {
      const data = new Uint8Array(await result.blob.arrayBuffer())
      const saved = await api.saveFilesToDir([{ name: result.name, data }])
      if (saved.canceled) return
      message.value = saved.dir ? `已保存 1 个文件到 ${saved.dir}` : '已保存图片'
      return
    }
    // 浏览器下载直接复用 Blob，避免无意义的 ArrayBuffer 拷贝与保存中状态闪烁
    downloadBlob(result.blob, result.name)
    message.value = `已开始下载 ${result.name}`
  } catch (error) {
    message.value = ''
    errorMessage.value = `保存失败：${errorText(error)}`
  } finally {
    saving.value = false
  }
}

async function saveAllResults(): Promise<void> {
  if (saving.value || results.value.length === 0) return
  saving.value = true
  errorMessage.value = ''
  try {
    const api = window.api
    const items = results.value.slice()
    if (items.length === 1) {
      const result = items[0]
      if (api?.saveFile) {
        const data = new Uint8Array(await result.blob.arrayBuffer())
        const saved = await api.saveFile(result.name, data)
        if (saved.canceled) return
        message.value = saved.path ? `已保存到 ${saved.path}` : '已保存图片'
        return
      }
      if (api?.saveFilesToDir) {
        const data = new Uint8Array(await result.blob.arrayBuffer())
        const saved = await api.saveFilesToDir([{ name: result.name, data }])
        if (saved.canceled) return
        message.value = saved.dir ? `已保存 1 个文件到 ${saved.dir}` : '已保存图片'
        return
      }
      downloadBlob(result.blob, result.name)
      message.value = `已开始下载 ${result.name}`
      return
    }

    if (api?.saveFilesToDir) {
      const payload = await Promise.all(
        items.map(async (result) => ({
          name: result.name,
          data: new Uint8Array(await result.blob.arrayBuffer())
        }))
      )
      const saved = await api.saveFilesToDir(payload)
      if (saved.canceled) return
      message.value = saved.dir
        ? `已保存 ${saved.count ?? payload.length} 个文件到 ${saved.dir}`
        : `已保存 ${payload.length} 个文件`
      return
    }

    const zip = new JSZip()
    for (const result of items) zip.file(result.name, result.blob)
    const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
    const zipName = `${resultPrefix.value || `${formatDateTime(new Date())}_拼接`}结果.zip`
    downloadBlob(zipBlob, zipName)
    message.value = `已开始下载 ${zipName}（${items.length} 个文件）`
  } catch (error) {
    message.value = ''
    errorMessage.value = `保存失败：${errorText(error)}`
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeyDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeyDown)
  previewResult.value = null
  for (const image of images.value) URL.revokeObjectURL(image.url)
  for (const result of results.value) URL.revokeObjectURL(result.url)
  imageElements.clear()
})
</script>

<template>
  <div class="page">
    <header class="page-head">
      <div class="eyebrow">图片工具</div>
      <h1>图片拼接</h1>
      <p>按顺序把多张图片横向或纵向拼成一张，支持按张数分组，全部在本地完成。</p>
    </header>

    <section class="panel settings-panel">
      <div class="settings-grid">
        <div class="field">
          <span class="field-label">拼接方向</span>
          <div class="segmented" role="group" aria-label="拼接方向">
            <button
              type="button"
              :class="{ active: direction === 'horizontal' }"
              :disabled="stitching"
              @click="setDirection('horizontal')"
            >
              横向拼接
            </button>
            <button
              type="button"
              :class="{ active: direction === 'vertical' }"
              :disabled="stitching"
              @click="setDirection('vertical')"
            >
              纵向拼接
            </button>
          </div>
          <p class="field-hint">
            {{
              direction === 'horizontal'
                ? '统一图片高度，宽度按比例缩放后左右排列'
                : '统一图片宽度，高度按比例缩放后上下排列'
            }}
          </p>
        </div>

        <label class="field count-field" for="stitch-count">
          <span class="field-label">拼接张数</span>
          <input
            id="stitch-count"
            v-model="countInput"
            class="count-input"
            :class="{ invalid: Boolean(countState.error) }"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            placeholder="留空 = 全部拼接"
            :disabled="stitching"
            @input="onCountInput"
          />
          <p class="field-hint" :class="{ invalid: Boolean(countState.error) }">
            {{ countState.error || '留空时全部拼接；填入 N 时每 N 张一组，最后一组不足 N 张也保留' }}
          </p>
        </label>
      </div>
    </section>

    <section
      class="panel images-panel"
      :class="{ dragging }"
      @dragover.prevent="onDragOver"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <div class="panel-head">
        <div>
          <h2>图片列表</h2>
          <p class="panel-sub">
            {{ images.length ? `已选 ${images.length} 张，按列表顺序拼接` : '可拖拽图片到这里，或点击选择图片' }}
          </p>
        </div>
        <div class="head-actions">
          <button
            v-if="images.length"
            type="button"
            class="btn secondary small"
            :disabled="stitching || importing"
            @click="clearImages"
          >
            清空
          </button>
          <button
            type="button"
            class="btn primary small"
            :disabled="importing || stitching"
            @click="pickImages"
          >
            <span v-if="importing" class="spinner" />
            {{ importing ? '读取中…' : images.length ? '添加图片' : '选择图片' }}
          </button>
        </div>
      </div>

      <input
        ref="fileInputRef"
        class="file-input"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
        multiple
        @change="onFileInputChange"
      />

      <div v-if="images.length === 0" class="empty-drop" @click="pickImages">
        <div class="empty-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7">
            <rect x="3.5" y="5" width="7" height="14" rx="1.5" />
            <rect x="13.5" y="5" width="7" height="14" rx="1.5" />
          </svg>
        </div>
        <strong>拖拽图片到这里，或点击选择图片</strong>
        <span>支持 PNG / JPG / WebP / GIF / BMP / AVIF，可一次选择多张</span>
      </div>

      <div v-else class="image-list">
        <article v-for="(image, index) in images" :key="image.id" class="image-card">
          <div class="image-thumb">
            <img :src="image.url" :alt="image.name" loading="lazy" decoding="async" draggable="false" />
          </div>
          <div class="image-info">
            <span class="image-index">{{ index + 1 }}</span>
            <div class="image-text">
              <strong :title="image.name">{{ image.name }}</strong>
              <span>{{ image.width }} × {{ image.height }} · {{ formatBytes(image.size) }}</span>
            </div>
          </div>
          <div class="image-actions">
            <button
              type="button"
              class="icon-btn"
              title="上移"
              aria-label="上移"
              :disabled="index === 0 || stitching"
              @click="moveImage(index, -1)"
            >
              ↑
            </button>
            <button
              type="button"
              class="icon-btn"
              title="下移"
              aria-label="下移"
              :disabled="index === images.length - 1 || stitching"
              @click="moveImage(index, 1)"
            >
              ↓
            </button>
            <button
              type="button"
              class="icon-btn danger"
              title="移除"
              aria-label="移除"
              :disabled="stitching"
              @click="removeImage(index)"
            >
              ×
            </button>
          </div>
        </article>
      </div>
    </section>

    <section v-if="images.length" class="panel action-panel">
      <div class="summary" :class="{ invalid: Boolean(countState.error) }">
        <span class="summary-dot" />
        <span>{{ summary }}</span>
      </div>
      <button type="button" class="btn primary" :disabled="!canStitch" @click="stitchImages">
        <span v-if="stitching" class="spinner" />
        {{ stitching ? '拼接中…' : '开始拼接' }}
      </button>
    </section>

    <p v-if="errorMessage && !results.length && !message" class="notice error page-notice">
      {{ errorMessage }}
    </p>

    <section v-if="results.length || message" class="panel results-panel">
      <div class="panel-head">
        <div>
          <h2>拼接结果</h2>
          <p class="panel-sub">
            {{ results.length ? `${results.length} 张 PNG · 按顺序生成` : '保存结果会显示在这里' }}
          </p>
        </div>
        <button
          v-if="results.length"
          type="button"
          class="btn primary small"
          :disabled="saving || stitching"
          @click="saveAllResults"
        >
          <span v-if="saving" class="spinner" />
          {{
            saving
              ? '保存中…'
              : hasElectronSave
                ? '保存全部'
                : results.length === 1
                  ? '下载 PNG'
                  : '下载 ZIP'
          }}
        </button>
      </div>

      <div v-if="results.length" class="result-grid">
        <article v-for="result in results" :key="result.id" class="result-card">
          <div
            class="result-preview"
            role="button"
            tabindex="0"
            :title="`查看大图：${result.name}`"
            :aria-label="`查看大图：${result.name}`"
            @click="openPreview(result)"
            @keydown.enter.prevent="openPreview(result)"
            @keydown.space.prevent="openPreview(result)"
          >
            <div class="result-thumb">
              <img :src="result.url" :alt="result.name" loading="lazy" decoding="async" draggable="false" />
            </div>
            <div class="result-meta">
              <strong :title="result.name">{{ result.name }}</strong>
              <span>
                {{ result.width }} × {{ result.height }} · {{ formatBytes(result.blob.size) }}
              </span>
            </div>
          </div>
          <button
            type="button"
            class="btn secondary small"
            :disabled="saving"
            @click="saveOne(result)"
          >
            {{ hasElectronSave ? '保存' : '下载' }}
          </button>
        </article>
      </div>

      <!-- 状态提示放在结果卡片下方，下载/保存时文字变化不会推挤卡片 -->
      <p v-if="errorMessage" class="notice error">{{ errorMessage }}</p>
      <p v-if="message" class="notice success">{{ message }}</p>
    </section>

    <Teleport to="body">
      <div
        v-if="previewResult"
        class="preview-overlay"
        role="presentation"
        @click.self="closePreview"
      >
        <div
          class="preview-dialog"
          role="dialog"
          aria-modal="true"
          :aria-label="`拼接结果大图：${previewResult.name}`"
        >
          <div class="preview-head">
            <div class="preview-titles">
              <strong :title="previewResult.name">{{ previewResult.name }}</strong>
              <span>
                {{ previewResult.width }} × {{ previewResult.height }} ·
                {{ formatBytes(previewResult.blob.size) }}
              </span>
            </div>
            <button
              type="button"
              class="preview-close"
              title="关闭"
              aria-label="关闭大图"
              @click="closePreview"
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
          <div class="preview-image-wrap">
            <img
              :src="previewResult.url"
              :alt="previewResult.name"
              decoding="async"
              draggable="false"
            />
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.page {
  max-width: var(--page-max);
  margin: 0 auto;
  padding: 46px 48px 110px;
  animation: fade-up 280ms var(--ease-out);
}

.eyebrow {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: var(--accent);
  margin-bottom: 8px;
}

.page-head h1 {
  font-size: 32px;
  line-height: 1.15;
  letter-spacing: -0.03em;
  font-weight: 700;
}

.page-head p {
  margin-top: 10px;
  font-size: 14px;
  color: var(--text-secondary);
  max-width: 620px;
}

.panel {
  margin-top: 18px;
  padding: 20px 22px;
  background: rgba(255, 255, 255, 0.86);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
  backdrop-filter: blur(18px);
  transition:
    border-color var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out),
    background var(--dur) var(--ease-out);
}

.settings-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(220px, 300px);
  gap: 28px;
  align-items: start;
}

.field {
  min-width: 0;
}

.field-label {
  display: block;
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.segmented {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  background: var(--bg-hover);
  border-radius: var(--radius-sm);
}

.segmented button {
  height: 32px;
  padding: 0 14px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  color: var(--text-secondary);
  transition:
    background var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out);
}

.segmented button:hover:not(:disabled) {
  color: var(--text-primary);
}

.segmented button.active {
  background: var(--bg-elevated);
  color: var(--text-primary);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.segmented button:disabled {
  opacity: 0.5;
}

.field-hint {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-tertiary);
}

.field-hint.invalid {
  color: var(--danger);
}

.count-input {
  width: 100%;
  height: 38px;
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-elevated);
  outline: none;
  transition:
    border-color var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out);
}

.count-input::placeholder {
  color: var(--text-tertiary);
}

.count-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.count-input.invalid {
  border-color: var(--danger);
  box-shadow: 0 0 0 3px var(--danger-soft);
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 14px;
}

.panel-head h2 {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.panel-sub {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--text-tertiary);
}

.head-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

.images-panel.dragging {
  border-color: var(--accent);
  background: rgba(0, 113, 227, 0.05);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.file-input {
  display: none;
}

.empty-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 190px;
  padding: 24px;
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: rgba(0, 0, 0, 0.015);
  text-align: center;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease-out),
    background var(--dur) var(--ease-out);
}

.empty-drop:hover {
  border-color: rgba(0, 113, 227, 0.45);
  background: rgba(0, 113, 227, 0.03);
}

.empty-icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  margin-bottom: 12px;
  border-radius: 14px;
  color: var(--accent);
  background: var(--accent-soft);
}

.empty-drop strong {
  font-size: 14px;
  font-weight: 600;
}

.empty-drop span {
  margin-top: 6px;
  font-size: 12.5px;
  color: var(--text-tertiary);
}

.image-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 10px;
}

.image-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
}

.image-thumb {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: repeating-conic-gradient(#f0f0f2 0% 25%, #fff 0% 50%) 50% / 12px 12px;
}

.image-thumb img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.image-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.image-index {
  display: grid;
  place-items: center;
  min-width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--bg-hover);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
}

.image-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.image-text strong {
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.image-text span {
  font-size: 11.5px;
  color: var(--text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.image-actions {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  color: var(--text-secondary);
  font-size: 13px;
  transition:
    background var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out);
}

.icon-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.icon-btn:disabled {
  opacity: 0.35;
}

.icon-btn.danger:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.action-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 16px 22px;
}

.summary {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
}

.summary.invalid {
  color: var(--danger);
}

.summary-dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--accent);
}

.summary.invalid .summary-dot {
  background: var(--danger);
}

.notice {
  margin: 10px 0 0;
  padding: 9px 12px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.45;
  word-break: break-word;
}

.notice.error {
  color: var(--danger);
  background: var(--danger-soft);
}

.notice.success {
  color: var(--success);
  background: var(--success-soft);
}

.page-notice {
  margin-top: 16px;
}

.results-panel .panel-head + .notice {
  margin-top: 0;
}

.result-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 12px;
  margin-top: 14px;
}

.result-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
}

.result-preview {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
  border-radius: 8px;
  cursor: zoom-in;
  outline: none;
  transition: background var(--dur) var(--ease-out);
}

.result-preview:hover {
  background: rgba(0, 0, 0, 0.03);
}

.result-preview:focus-visible {
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.result-thumb {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: #f2f2f4;
}

.result-thumb img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.result-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.result-meta strong {
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.result-meta span {
  font-size: 11.5px;
  color: var(--text-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.preview-overlay {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(15, 15, 18, 0.78);
  backdrop-filter: blur(10px);
}

.preview-dialog {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: calc(100vw - 48px);
  max-height: calc(100vh - 48px);
  animation: preview-in 180ms var(--ease-out);
}

.preview-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  color: #fff;
}

.preview-titles {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.preview-titles strong {
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.preview-titles span {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.62);
}

.preview-close {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: #fff;
  line-height: 0;
  background: rgba(255, 255, 255, 0.14);
  transition: background var(--dur) var(--ease-out);
}

.preview-close svg {
  display: block;
  width: 14px;
  height: 14px;
}

.preview-close:hover {
  background: rgba(255, 255, 255, 0.26);
}

.preview-image-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-radius: 12px;
}

.preview-image-wrap img {
  display: block;
  max-width: calc(100vw - 48px);
  max-height: calc(100vh - 130px);
  object-fit: contain;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.45);
}

@keyframes preview-in {
  from {
    opacity: 0;
    transform: scale(0.985);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@media (max-width: 760px) {
  .page {
    padding: 30px 20px 90px;
  }

  .page-head h1 {
    font-size: 28px;
  }

  .panel {
    padding: 16px;
  }

  .settings-grid {
    grid-template-columns: 1fr;
    gap: 18px;
  }

  .panel-head {
    flex-wrap: wrap;
  }

  .image-list,
  .result-grid {
    grid-template-columns: 1fr;
  }

  .action-panel {
    align-items: stretch;
  }

  .action-panel .btn {
    width: 100%;
  }
}
</style>
