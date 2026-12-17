<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import JSZip from 'jszip'
import type { PDFDocument } from 'pdf-lib'
import type { SplitOutput } from '@shared/types'
import { formatRanges, parseRanges } from '../tools/pdf-split/core/ranges'
import {
  loadPdf,
  splitByRanges,
  splitHalfByPageCount,
  splitOddEven,
  splitSelectedPages,
  stripPdfExt,
  type OutputMode
} from '../tools/pdf-split/core/split'
import { openPreview, type PdfPreview } from '../tools/pdf-split/core/preview'

type SplitMode = 'oddEven' | 'half' | 'selected' | 'ranges'
type ThumbLayout = 'auto' | 'four' | 'two'

/** 缩略图按 CSS 宽度 520px 渲染，保证一行 2 个和高分屏下仍然清晰 */
const THUMB_RENDER_WIDTH = 520

const modes: Array<{ id: SplitMode; title: string; desc: string }> = [
  { id: 'oddEven', title: '奇偶页拆分', desc: '奇数页与偶数页各成一个新 PDF' },
  { id: 'half', title: '按页数对半', desc: '按总页数拆成前半与后半' },
  { id: 'selected', title: '选择页面拆分', desc: '勾选缩略图，合并或逐页输出' },
  { id: 'ranges', title: '页码范围拆分', desc: '输入 1-3, 5, 8-12 等范围' }
]

const fileInput = ref<HTMLInputElement | null>(null)
const fileName = ref('')
const pageCount = ref(0)
const pdfDoc = shallowRef<PDFDocument | null>(null)
const preview = shallowRef<PdfPreview | null>(null)
const thumbs = ref<string[]>([])
const thumbsLoading = ref(false)
const thumbsFailed = ref(false)
const loadingFile = ref(false)
const fileError = ref('')
const dragOver = ref(false)
const pickerBusy = ref(false)

const mode = ref<SplitMode>('oddEven')
const selectedPages = ref<number[]>([])
const selectedOutputMode = ref<OutputMode>('merge')
const rangeInput = ref('')
const rangeOutputMode = ref<OutputMode>('merge')

const busy = ref(false)
const error = ref('')
const outputs = ref<SplitOutput[]>([])
const saveMessage = ref('')
const saveError = ref('')
const selectedModalOpen = ref(false)
const resultModalOpen = ref(false)
const selectedResultIndexes = ref<number[]>([])
const savingResults = ref(false)
const thumbLayout = ref<ThumbLayout>('auto')
/** 纯网页环境（无 Electron preload API） */
const isWeb = !window.api?.saveFilesToDir

let thumbRunId = 0
let thumbFlushRaf = 0
const pendingThumbs = new Map<number, string>()

function cancelThumbFlush(): void {
  if (thumbFlushRaf) {
    cancelAnimationFrame(thumbFlushRaf)
    thumbFlushRaf = 0
  }
  pendingThumbs.clear()
}

function flushPendingThumbs(runId: number): void {
  if (runId !== thumbRunId || pendingThumbs.size === 0) return
  const next = thumbs.value.slice()
  for (const [index, url] of pendingThumbs) next[index] = url
  pendingThumbs.clear()
  thumbs.value = next
}

const baseName = computed(() => stripPdfExt(fileName.value))
const oddCount = computed(() => Math.ceil(pageCount.value / 2))
const evenCount = computed(() => Math.floor(pageCount.value / 2))
const halfFirst = computed(() => Math.ceil(pageCount.value / 2))
const halfSecond = computed(() => pageCount.value - halfFirst.value)

const parsedRange = computed(() => parseRanges(rangeInput.value, pageCount.value))
const rangePreview = computed(() =>
  parsedRange.value.ranges.length > 0 && !parsedRange.value.error
    ? formatRanges(parsedRange.value.ranges)
    : ''
)
// 页码范围模式下预览用：去重并按页码升序排列
const rangePages = computed<number[]>(() => {
  if (parsedRange.value.error || parsedRange.value.ranges.length === 0) return []
  const pages = new Set<number>()
  for (const range of parsedRange.value.ranges) {
    for (const page of range) pages.add(page)
  }
  return [...pages].sort((a, b) => a - b)
})
const rangePageSet = computed(() => new Set(rangePages.value))
const thumbLayoutClass = computed(() => ({
  'cols-4': thumbLayout.value === 'four',
  'cols-2': thumbLayout.value === 'two'
}))
// 当前模式下的“已选页面”，用于悬浮按钮计数和已选弹窗
const activeSelectedPages = computed<number[]>(() => {
  if (mode.value === 'selected') return selectedPages.value
  if (mode.value === 'ranges') return rangePages.value
  return []
})
const allResultsSelected = computed(
  () => outputs.value.length > 0 && selectedResultIndexes.value.length === outputs.value.length
)
const someResultsSelected = computed(() => selectedResultIndexes.value.length > 0)

const canSplit = computed(() => {
  if (!pdfDoc.value || busy.value) return false
  if (mode.value === 'oddEven') return pageCount.value > 0
  if (mode.value === 'half') return pageCount.value >= 2
  if (mode.value === 'selected') return selectedPages.value.length > 0
  return parsedRange.value.error === null && parsedRange.value.ranges.length > 0
})

watch(
  [mode, selectedPages, selectedOutputMode, rangeInput, rangeOutputMode],
  () => {
    outputs.value = []
    selectedResultIndexes.value = []
    resultModalOpen.value = false
    saveMessage.value = ''
    saveError.value = ''
  },
  { deep: true }
)

watch(mode, () => {
  selectedModalOpen.value = false
})

function disposeDocument(): void {
  thumbRunId += 1
  cancelThumbFlush()
  preview.value?.destroy()
  preview.value = null
  pdfDoc.value = null
  pageCount.value = 0
  fileName.value = ''
  thumbs.value = []
  thumbsLoading.value = false
  thumbsFailed.value = false
  selectedPages.value = []
  rangeInput.value = ''
  selectedModalOpen.value = false
  resultModalOpen.value = false
  selectedResultIndexes.value = []
  savingResults.value = false
  outputs.value = []
  error.value = ''
  saveMessage.value = ''
  saveError.value = ''
}

function resetAll(): void {
  disposeDocument()
  fileError.value = ''
  mode.value = 'oddEven'
}

async function openPicker(): Promise<void> {
  if (pickerBusy.value) return
  // Electron 环境走主进程原生对话框；纯浏览器环境回退到隐藏 input
  if (window.api?.pickPdf) {
    pickerBusy.value = true
    try {
      const picked = await window.api.pickPdf()
      if (!picked.canceled && picked.name && picked.data) {
        await handlePdfBytes(picked.name, picked.data)
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      fileError.value = `选择文件失败：${message}`
    } finally {
      pickerBusy.value = false
    }
    return
  }
  fileInput.value?.click()
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void handleFile(file)
}

function onDrop(event: DragEvent): void {
  dragOver.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) void handleFile(file)
}

async function loadThumbs(doc: PdfPreview, count: number): Promise<void> {
  const runId = ++thumbRunId
  cancelThumbFlush()
  thumbs.value = new Array<string>(count).fill('')
  thumbsLoading.value = true
  const queue = Array.from({ length: count }, (_, i) => i + 1)
  const workerCount = Math.min(3, count)
  const worker = async (): Promise<void> => {
    while (queue.length > 0) {
      if (runId !== thumbRunId) return
      const page = queue.shift()
      if (page === undefined) return
      try {
        const url = await doc.renderPage(page, THUMB_RENDER_WIDTH)
        if (runId !== thumbRunId) return
        // 一帧内的多页结果合并成一次数组更新，避免整张缩略图列表反复重渲染
        pendingThumbs.set(page - 1, url)
        if (!thumbFlushRaf) {
          thumbFlushRaf = requestAnimationFrame(() => {
            thumbFlushRaf = 0
            flushPendingThumbs(runId)
          })
        }
      } catch {
        // 单页缩略图失败不影响其他页面
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
  } finally {
    if (runId === thumbRunId) {
      if (thumbFlushRaf) {
        cancelAnimationFrame(thumbFlushRaf)
        thumbFlushRaf = 0
      }
      flushPendingThumbs(runId)
      thumbsLoading.value = false
    }
  }
}

async function handleFile(file: File): Promise<void> {
  const looksLikePdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
  if (!looksLikePdf) {
    fileError.value = '请选择 PDF 文件（.pdf）'
    return
  }
  await handlePdfBytes(file.name, new Uint8Array(await file.arrayBuffer()))
}

async function handlePdfBytes(name: string, bytes: Uint8Array): Promise<void> {
  disposeDocument()
  fileError.value = ''
  loadingFile.value = true
  try {
    const buffer = bytes
    const doc = await loadPdf(buffer)
    if (doc.isEncrypted) {
      throw new Error('暂不支持加密 PDF，请先解除密码保护后再导入')
    }
    const count = doc.getPageCount()
    if (count < 1) throw new Error('该 PDF 没有页面')
    pdfDoc.value = doc
    fileName.value = name
    pageCount.value = count
    try {
      const p = await openPreview(buffer)
      if (!pdfDoc.value || pageCount.value !== count) {
        p.destroy()
        return
      }
      preview.value = p
      void loadThumbs(p, count)
    } catch {
      thumbsFailed.value = true
    }
  } catch (e) {
    disposeDocument()
    const message = e instanceof Error ? e.message : String(e)
    fileError.value = /encrypt/i.test(message)
      ? '暂不支持加密 PDF，请先解除密码保护后再导入'
      : `无法读取该 PDF：${message}`
  } finally {
    loadingFile.value = false
  }
}

function togglePage(page: number): void {
  const index = selectedPages.value.indexOf(page)
  if (index >= 0) selectedPages.value.splice(index, 1)
  else selectedPages.value.push(page)
  selectedPages.value.sort((a, b) => a - b)
}

function selectAllPages(): void {
  selectedPages.value = Array.from({ length: pageCount.value }, (_, i) => i + 1)
}

function clearSelectedPages(): void {
  selectedPages.value = []
}

async function doSplit(): Promise<void> {
  if (!pdfDoc.value || !canSplit.value) return
  busy.value = true
  error.value = ''
  saveMessage.value = ''
  saveError.value = ''
  try {
    await new Promise((resolve) => setTimeout(resolve, 20))
    const src = pdfDoc.value
    let result: SplitOutput[]
    switch (mode.value) {
      case 'oddEven':
        result = await splitOddEven(src, fileName.value)
        break
      case 'half':
        result = await splitHalfByPageCount(src, fileName.value)
        break
      case 'selected':
        result = await splitSelectedPages(src, fileName.value, [...selectedPages.value], selectedOutputMode.value)
        break
      case 'ranges':
        result = await splitByRanges(src, fileName.value, parsedRange.value.ranges, rangeOutputMode.value)
        break
    }
    outputs.value = result
    selectedResultIndexes.value = result.map((_, index) => index)
    selectedModalOpen.value = false
    resultModalOpen.value = result.length > 0
  } catch (e) {
    error.value = e instanceof Error ? e.message : '拆分失败，请检查 PDF 文件'
  } finally {
    busy.value = false
  }
}

function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function downloadPdf(name: string, data: Uint8Array): void {
  // 复制到独立 ArrayBuffer，避免 SharedArrayBuffer 类型不兼容
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  downloadBlob(name, new Blob([copy], { type: 'application/pdf' }))
}

async function downloadZip(files: SplitOutput[]): Promise<void> {
  const zip = new JSZip()
  for (const item of files) zip.file(item.name, item.data)
  // PDF 本身已压缩，直接存储可明显减少打包耗时
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
  downloadBlob(`${baseName.value || '拆分结果'}.zip`, blob)
}

async function saveOutput(output: SplitOutput): Promise<void> {
  saveError.value = ''
  saveMessage.value = ''
  try {
    const api = window.api
    if (!api?.saveFile) {
      // 纯网页环境：通过浏览器下载
      downloadPdf(output.name, output.data)
      saveMessage.value = `已开始下载 ${output.name}`
      return
    }
    const res = await api.saveFile(output.name, output.data)
    if (!res.canceled && res.path) saveMessage.value = `已保存到 ${res.path}`
  } catch (e) {
    saveError.value = e instanceof Error ? e.message : '保存失败'
  }
}

async function saveOutputs(list: SplitOutput[]): Promise<void> {
  if (list.length === 0) return
  if (list.length === 1) {
    await saveOutput(list[0])
    return
  }
  saveError.value = ''
  saveMessage.value = ''
  try {
    const api = window.api
    if (!api?.saveFilesToDir) {
      // 纯网页环境：多个文件打包成一个 zip 下载
      await downloadZip(list)
      saveMessage.value = `已开始下载 ${baseName.value || '拆分结果'}.zip（${list.length} 个文件）`
      return
    }
    const res = await api.saveFilesToDir(list.map((item) => ({ name: item.name, data: item.data })))
    if (!res.canceled && res.dir) {
      saveMessage.value = `已保存 ${res.count ?? list.length} 个文件到 ${res.dir}`
    }
  } catch (e) {
    saveError.value = e instanceof Error ? e.message : '保存失败'
  }
}

function toggleResult(index: number): void {
  const selected = selectedResultIndexes.value
  const position = selected.indexOf(index)
  if (position >= 0) selected.splice(position, 1)
  else selected.push(index)
  selected.sort((a, b) => a - b)
}

function toggleAllResults(): void {
  selectedResultIndexes.value = allResultsSelected.value
    ? []
    : outputs.value.map((_, index) => index)
}

async function downloadSelectedResults(): Promise<void> {
  const selected = outputs.value.filter((_, index) => selectedResultIndexes.value.includes(index))
  if (selected.length === 0 || savingResults.value) return
  savingResults.value = true
  try {
    await saveOutputs(selected)
  } finally {
    savingResults.value = false
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function pageSummary(pages: number[]): string {
  if (pages.length === 0) return '0 页'
  if (pages.length === 1) return `第 ${pages[0]} 页`
  const contiguous = pages.every((p, i) => i === 0 || p === pages[i - 1] + 1)
  if (!contiguous) return `${pages.length} 页`
  return pages.length === 2
    ? `第 ${pages[0]}、${pages[1]} 页`
    : `第 ${pages[0]}–${pages[pages.length - 1]} 页`
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (resultModalOpen.value) resultModalOpen.value = false
  else if (selectedModalOpen.value) selectedModalOpen.value = false
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  disposeDocument()
})
</script>

<template>
  <div class="page">
    <header class="page-head">
      <div class="eyebrow">PDF 工具</div>
      <h1>PDF 拆分</h1>
      <p>按奇偶页、页数、所选页面或页码范围拆分 PDF，文件只在本机处理。</p>
    </header>

    <input
      ref="fileInput"
      class="hidden-input"
      type="file"
      accept="application/pdf,.pdf"
      @change="onFileChange"
    />

    <!-- 未选择文件 -->
    <section
      v-if="!pdfDoc"
      class="dropzone"
      :class="{ over: dragOver, loading: loadingFile }"
      @click="openPicker"
      @dragover.prevent="dragOver = true"
      @dragleave.prevent="dragOver = false"
      @drop.prevent="onDrop"
    >
      <template v-if="loadingFile">
        <span class="spinner big" />
        <div class="drop-title">正在读取 PDF…</div>
      </template>
      <template v-else>
        <div class="drop-icon">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6">
            <path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M4 15.5v2A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5v-2" stroke-linecap="round" />
          </svg>
        </div>
        <div class="drop-title">拖入 PDF 文件，或点击选择</div>
        <div class="drop-sub">支持任意页数的标准 PDF，加密文件需先解除保护</div>
      </template>
      <p v-if="fileError" class="inline-error" @click.stop>{{ fileError }}</p>
    </section>

    <template v-else>
      <!-- 文件信息 -->
      <section class="filebar">
        <div class="file-icon">PDF</div>
        <div class="file-meta">
          <div class="file-name">{{ fileName }}</div>
          <div class="file-sub">{{ pageCount }} 页 · 按 {{ baseName }} 生成新文件</div>
        </div>
        <button class="btn secondary small" @click="openPicker">更换文件</button>
      </section>

      <!-- 拆分方式 -->
      <section class="panel">
        <div class="panel-head">
          <h2>拆分方式</h2>
        </div>
        <div class="mode-grid">
          <button
            v-for="item in modes"
            :key="item.id"
            type="button"
            class="mode-card"
            :class="{ active: mode === item.id }"
            @click="mode = item.id"
          >
            <span class="mode-radio" />
            <span class="mode-title">{{ item.title }}</span>
            <span class="mode-desc">{{ item.desc }}</span>
          </button>
        </div>

        <!-- 奇偶页 -->
        <div v-if="mode === 'oddEven'" class="mode-body">
          <p class="hint">奇数页与偶数页会分别合并为一个 PDF 文件。</p>
          <div class="output-preview">
            <div class="output-pill">
              <span class="pill-tag">奇数页</span>
              <span class="pill-text">{{ baseName }}-奇数页.pdf</span>
              <span class="pill-meta">{{ oddCount }} 页</span>
            </div>
            <div class="output-pill">
              <span class="pill-tag">偶数页</span>
              <span class="pill-text">{{ baseName }}-偶数页.pdf</span>
              <span class="pill-meta">{{ evenCount }} 页</span>
            </div>
          </div>
        </div>

        <!-- 按页数对半 -->
        <div v-else-if="mode === 'half'" class="mode-body">
          <p class="hint">按总页数从中间切开，总页数为奇数时前半部分多一页。</p>
          <div v-if="pageCount >= 2" class="output-preview">
            <div class="output-pill">
              <span class="pill-tag">前半</span>
              <span class="pill-text">{{ baseName }}-前半.pdf</span>
              <span class="pill-meta">第 1–{{ halfFirst }} 页 · {{ halfFirst }} 页</span>
            </div>
            <div class="output-pill">
              <span class="pill-tag">后半</span>
              <span class="pill-text">{{ baseName }}-后半.pdf</span>
              <span class="pill-meta">第 {{ halfFirst + 1 }}–{{ pageCount }} 页 · {{ halfSecond }} 页</span>
            </div>
          </div>
          <p v-else class="warning">当前文档只有 1 页，无法按页数对半拆分。</p>
        </div>

        <!-- 选页 -->
        <div v-else-if="mode === 'selected'" class="mode-body">
          <div class="mode-toolbar">
            <div class="toolbar-left">
              <span class="count-text">已选 {{ selectedPages.length }} / {{ pageCount }} 页</span>
              <button class="btn ghost" @click="selectAllPages">全选</button>
              <button class="btn ghost" @click="clearSelectedPages">清空</button>
            </div>
            <div class="segmented">
              <button :class="{ active: selectedOutputMode === 'merge' }" @click="selectedOutputMode = 'merge'">
                合并为一个 PDF
              </button>
              <button :class="{ active: selectedOutputMode === 'single' }" @click="selectedOutputMode = 'single'">
                每页单独文件
              </button>
            </div>
          </div>

          <p v-if="thumbsFailed" class="warning">缩略图预览不可用，仍可按页码勾选。</p>
          <div class="thumb-toolbar">
            <span class="hint">每行显示</span>
            <div class="segmented">
              <button type="button" :class="{ active: thumbLayout === 'auto' }" @click="thumbLayout = 'auto'">
                默认
              </button>
              <button type="button" :class="{ active: thumbLayout === 'four' }" @click="thumbLayout = 'four'">
                一行 4 个
              </button>
              <button type="button" :class="{ active: thumbLayout === 'two' }" @click="thumbLayout = 'two'">
                一行 2 个
              </button>
            </div>
          </div>
          <div class="thumb-grid" :class="thumbLayoutClass">
            <button
              v-for="p in pageCount"
              :key="p"
              type="button"
              class="thumb"
              :class="{ selected: selectedPages.includes(p) }"
              :title="`第 ${p} 页`"
              @click="togglePage(p)"
            >
              <span class="thumb-check">
                <svg v-if="selectedPages.includes(p)" viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2">
                  <path d="M2.5 7.5 5.5 10.5 11.5 3.5" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              <img
                v-if="thumbs[p - 1]"
                :src="thumbs[p - 1]"
                :alt="`第 ${p} 页`"
                loading="lazy"
                decoding="async"
                draggable="false"
              />
              <span v-else class="thumb-skeleton">
                <span v-if="thumbsLoading" class="spinner" />
                <span v-else>第 {{ p }} 页</span>
              </span>
              <span class="thumb-num">{{ p }}</span>
            </button>
          </div>
        </div>

        <!-- 页码范围 -->
        <div v-else class="mode-body">
          <label class="field-label" for="range-input">页码范围</label>
          <div class="range-row">
            <input
              id="range-input"
              v-model="rangeInput"
              class="text-input"
              type="text"
              placeholder="例如：1-3, 5, 8-12"
              spellcheck="false"
              autocomplete="off"
            />
            <div class="segmented">
              <button :class="{ active: rangeOutputMode === 'merge' }" @click="rangeOutputMode = 'merge'">
                合并为一个 PDF
              </button>
              <button :class="{ active: rangeOutputMode === 'single' }" @click="rangeOutputMode = 'single'">
                每个范围一个文件
              </button>
            </div>
          </div>
          <p v-if="rangeInput.trim() && parsedRange.error" class="inline-error">{{ parsedRange.error }}</p>
          <div v-else-if="rangePreview" class="range-preview">
            <span class="hint">将提取：</span>
            <span class="range-chips">{{ rangePreview }}</span>
            <span class="hint">· 共 {{ parsedRange.ranges.reduce((sum, r) => sum + r.length, 0) }} 页</span>
          </div>
          <p v-else class="hint">
            用逗号分隔多个范围，范围用短横线连接；选择「合并为一个 PDF」时重复页码只保留一次。
          </p>

          <div class="thumb-toolbar">
            <span class="hint">每行显示</span>
            <div class="segmented">
              <button type="button" :class="{ active: thumbLayout === 'auto' }" @click="thumbLayout = 'auto'">
                默认
              </button>
              <button type="button" :class="{ active: thumbLayout === 'four' }" @click="thumbLayout = 'four'">
                一行 4 个
              </button>
              <button type="button" :class="{ active: thumbLayout === 'two' }" @click="thumbLayout = 'two'">
                一行 2 个
              </button>
            </div>
          </div>
          <div class="thumb-grid range-grid" :class="thumbLayoutClass">
            <div
              v-for="p in pageCount"
              :key="p"
              class="thumb preview-only"
              :class="{ selected: rangePageSet.has(p) }"
              :title="`第 ${p} 页`"
            >
              <span v-if="rangePageSet.has(p)" class="thumb-check">
                <svg viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2">
                  <path d="M2.5 7.5 5.5 10.5 11.5 3.5" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              <img
                v-if="thumbs[p - 1]"
                :src="thumbs[p - 1]"
                :alt="`第 ${p} 页`"
                loading="lazy"
                decoding="async"
                draggable="false"
              />
              <span v-else class="thumb-skeleton">
                <span v-if="thumbsLoading" class="spinner" />
                <span v-else>第 {{ p }} 页</span>
              </span>
              <span class="thumb-num">{{ p }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- 操作（悬浮）与已选弹窗 -->
      <Teleport to="body">
        <div v-if="pdfDoc" class="floating-actions">
          <button
            v-if="mode === 'selected' || mode === 'ranges'"
            type="button"
            class="btn secondary floating-pick"
            @click="selectedModalOpen = true"
          >
            已选（{{ activeSelectedPages.length }}）
          </button>
          <button
            v-if="outputs.length > 0"
            type="button"
            class="btn secondary floating-pick"
            @click="resultModalOpen = true"
          >
            结果（{{ outputs.length }}）
          </button>
          <button type="button" class="btn primary floating-split" :disabled="!canSplit" @click="doSplit">
            <span v-if="busy" class="spinner" />
            <span>{{ busy ? '正在拆分…' : '开始拆分' }}</span>
          </button>
        </div>

        <div
          v-if="selectedModalOpen && pdfDoc"
          class="modal-overlay"
          @click.self="selectedModalOpen = false"
        >
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="selected-modal-title">
            <div class="modal-head">
              <div class="modal-title-wrap">
                <h3 id="selected-modal-title" class="modal-title">已选页面</h3>
                <span class="modal-sub">共 {{ activeSelectedPages.length }} 页</span>
              </div>
              <button type="button" class="modal-close" aria-label="关闭已选弹窗" @click="selectedModalOpen = false">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke-linecap="round" />
                </svg>
              </button>
            </div>
            <div class="modal-body">
              <div v-if="activeSelectedPages.length > 0" class="modal-grid">
                <div
                  v-for="p in activeSelectedPages"
                  :key="p"
                  class="thumb selected preview-only modal-thumb"
                  :title="`第 ${p} 页`"
                >
                  <span class="thumb-check">
                    <svg viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2">
                      <path d="M2.5 7.5 5.5 10.5 11.5 3.5" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </span>
                  <img
                    v-if="thumbs[p - 1]"
                    :src="thumbs[p - 1]"
                    :alt="`第 ${p} 页`"
                    loading="lazy"
                    decoding="async"
                    draggable="false"
                  />
                  <span v-else class="thumb-skeleton">
                    <span v-if="thumbsLoading" class="spinner" />
                    <span v-else>第 {{ p }} 页</span>
                  </span>
                  <span class="thumb-num">{{ p }}</span>
                </div>
              </div>
              <div v-else class="modal-empty">尚未选择页面</div>
            </div>
          </div>
        </div>

        <div
          v-if="resultModalOpen && outputs.length > 0"
          class="modal-overlay"
          @click.self="resultModalOpen = false"
        >
          <div class="modal result-modal" role="dialog" aria-modal="true" aria-labelledby="result-modal-title">
            <div class="modal-head">
              <div class="modal-title-wrap">
                <h3 id="result-modal-title" class="modal-title">拆分结果</h3>
                <span class="modal-sub">共 {{ outputs.length }} 个文件</span>
              </div>
              <button type="button" class="modal-close" aria-label="关闭拆分结果" @click="resultModalOpen = false">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke-linecap="round" />
                </svg>
              </button>
            </div>
            <div class="modal-body">
              <div class="result-toolbar">
                <label class="check-all">
                  <input
                    type="checkbox"
                    class="result-check"
                    :checked="allResultsSelected"
                    :indeterminate="someResultsSelected && !allResultsSelected"
                    @change="toggleAllResults"
                  />
                  <span>全选</span>
                </label>
                <span class="result-selected-count">
                  已选 {{ selectedResultIndexes.length }} / {{ outputs.length }}
                </span>
              </div>
              <div class="result-list result-modal-list">
                <label
                  v-for="(item, index) in outputs"
                  :key="index"
                  class="result-item result-select-item"
                  :class="{ selected: selectedResultIndexes.includes(index) }"
                >
                  <input
                    type="checkbox"
                    class="result-check"
                    :checked="selectedResultIndexes.includes(index)"
                    @change="toggleResult(index)"
                  />
                  <span class="result-icon">PDF</span>
                  <span class="result-meta">
                    <span class="result-name">{{ item.name }}</span>
                    <span class="result-sub">{{ pageSummary(item.pages) }} · {{ formatSize(item.data.length) }}</span>
                  </span>
                </label>
              </div>
              <p v-if="saveMessage" class="success">{{ saveMessage }}</p>
              <p v-if="saveError" class="inline-error">{{ saveError }}</p>
            </div>
            <div class="result-modal-foot">
              <span class="hint">
                {{
                  selectedResultIndexes.length > 1
                    ? isWeb
                      ? '多个文件将打包为 zip 下载'
                      : '将选择文件夹保存所选文件'
                    : ''
                }}
              </span>
              <button
                type="button"
                class="btn primary"
                :disabled="selectedResultIndexes.length === 0 || savingResults"
                @click="downloadSelectedResults"
              >
                <span v-if="savingResults" class="spinner" />
                <span>{{ savingResults ? '正在下载…' : '下载' }}</span>
              </button>
            </div>
          </div>
        </div>
      </Teleport>

      <p v-if="error" class="inline-error split-error">{{ error }}</p>
    </template>
  </div>
</template>

<style scoped>
.page {
  width: 100%;
  padding: 46px 48px 120px;
  animation: fade-up 300ms var(--ease-out);
}

.page-head {
  margin-bottom: 26px;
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
}

.hidden-input {
  display: none;
}

/* Dropzone */
.dropzone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 320px;
  padding: 40px;
  border-radius: var(--radius-xl);
  border: 1.5px dashed rgba(0, 0, 0, 0.18);
  background: rgba(255, 255, 255, 0.7);
  backdrop-filter: blur(18px);
  box-shadow: var(--shadow-card);
  cursor: pointer;
  text-align: center;
  transition:
    border-color var(--dur) var(--ease-out),
    background var(--dur) var(--ease-out),
    transform var(--dur) var(--ease-out);
}

.dropzone:hover,
.dropzone.over {
  border-color: var(--accent);
  background: rgba(255, 255, 255, 0.92);
}

.dropzone.over {
  transform: scale(1.005);
}

.dropzone.loading {
  cursor: default;
  gap: 14px;
}

.drop-icon {
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
  border-radius: 17px;
  color: var(--accent);
  background: var(--accent-soft);
  margin-bottom: 16px;
}

.drop-title {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.drop-sub {
  margin-top: 6px;
  font-size: 13px;
  color: var(--text-secondary);
}

.spinner.big {
  width: 22px;
  height: 22px;
  border-width: 2.5px;
  color: var(--accent);
}

/* File bar */
.filebar {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-card);
  margin-bottom: 16px;
}

.file-icon,
.result-icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 44px;
  border-radius: 9px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: #fff;
  background: linear-gradient(145deg, #ff5f57, #d70015);
  flex-shrink: 0;
}

.file-meta {
  flex: 1;
  min-width: 0;
}

.file-name {
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-secondary);
}

/* Panel */
.panel {
  padding: 20px 22px 22px;
  border-radius: var(--radius-lg);
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-card);
  backdrop-filter: blur(18px);
  margin-bottom: 16px;
}

.panel-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.panel-head h2 {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.mode-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.mode-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 13px 13px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.6);
  text-align: left;
  transition:
    border-color var(--dur) var(--ease-out),
    background var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out);
}

.mode-card:hover {
  background: #fff;
  border-color: var(--border-strong);
}

.mode-card.active {
  border-color: var(--accent);
  background: #fff;
  box-shadow: 0 0 0 3px rgba(0, 113, 227, 0.1);
}

.mode-radio {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1.5px solid var(--border-strong);
  margin-bottom: 4px;
  position: relative;
  transition: border-color var(--dur) var(--ease-out);
}

.mode-card.active .mode-radio {
  border-color: var(--accent);
}

.mode-card.active .mode-radio::after {
  content: '';
  position: absolute;
  inset: 2.5px;
  border-radius: 50%;
  background: var(--accent);
}

.mode-title {
  font-size: 13.5px;
  font-weight: 600;
}

.mode-desc {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.45;
}

.mode-body {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.hint {
  font-size: 12.5px;
  color: var(--text-secondary);
}

.warning {
  margin-top: 10px;
  font-size: 12.5px;
  color: var(--warning);
}

.inline-error {
  font-size: 12.5px;
  color: var(--danger);
}

.success {
  margin-top: 10px;
  font-size: 12.5px;
  color: var(--success);
  word-break: break-all;
  user-select: text;
}

.output-preview {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
}

.output-pill {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  font-size: 12.5px;
}

.pill-tag {
  font-size: 11px;
  font-weight: 600;
  color: var(--accent);
  background: var(--accent-soft);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  flex-shrink: 0;
}

.pill-text {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 500;
}

.pill-meta {
  color: var(--text-secondary);
  flex-shrink: 0;
}

.mode-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 2px;
}

.count-text {
  font-size: 12.5px;
  color: var(--text-secondary);
  margin-right: 6px;
}

.segmented {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: rgba(0, 0, 0, 0.05);
  flex-shrink: 0;
}

.segmented button {
  height: 28px;
  padding: 0 11px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
  white-space: nowrap;
  transition:
    background var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out);
}

.segmented button.active {
  background: #fff;
  color: var(--text-primary);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
}

/* 缩略图布局工具栏 */
.thumb-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin: 12px 0 10px;
}

.range-grid {
  margin-top: 0;
}

/* 默认：自动填充；可选一行 4 个 / 一行 2 个 */
.thumb-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
  gap: 12px;
  align-content: start;
  padding: 2px;
}

.thumb-grid.cols-4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.thumb-grid.cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.thumb {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  aspect-ratio: 3 / 4;
  border-radius: var(--radius-md);
  border: 1.5px solid transparent;
  background: #ebebef;
  overflow: hidden;
  transition:
    border-color var(--dur) var(--ease-out),
    transform var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out);
}

.thumb:hover {
  transform: translateY(-1px);
}

.thumb.preview-only {
  cursor: default;
}

.thumb.preview-only:hover {
  transform: none;
}

.thumb.selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(0, 113, 227, 0.14);
}

.thumb img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #fff;
  pointer-events: none;
}

.thumb-skeleton {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  color: var(--text-tertiary);
  font-size: 12px;
}

.thumb-check {
  position: absolute;
  top: 7px;
  left: 7px;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 19px;
  height: 19px;
  border-radius: 6px;
  border: 1.5px solid rgba(0, 0, 0, 0.25);
  background: rgba(255, 255, 255, 0.92);
  color: #fff;
  transition:
    background var(--dur) var(--ease-out),
    border-color var(--dur) var(--ease-out);
}

.thumb.selected .thumb-check {
  background: var(--accent);
  border-color: var(--accent);
}

.thumb-num {
  position: absolute;
  right: 7px;
  bottom: 7px;
  z-index: 1;
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  font-size: 11px;
  font-weight: 600;
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.9);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
}

/* Range */
.field-label {
  display: block;
  font-size: 12.5px;
  font-weight: 600;
  margin-bottom: 8px;
}

.range-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.text-input {
  flex: 1;
  min-width: 0;
  height: 38px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: #fff;
  outline: none;
  transition:
    border-color var(--dur) var(--ease-out),
    box-shadow var(--dur) var(--ease-out);
  user-select: text;
}

.text-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(0, 113, 227, 0.12);
}

.range-preview {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
  flex-wrap: wrap;
}

.range-chips {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--accent);
  user-select: text;
}

.mode-body > .inline-error,
.mode-body > .hint {
  margin-top: 10px;
}

/* 悬浮操作按钮 */
.floating-actions {
  position: fixed;
  right: 28px;
  bottom: 28px;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 12px;
}

.floating-actions .btn {
  height: 44px;
  padding: 0 22px;
  font-size: 14px;
  box-shadow:
    0 10px 28px rgba(0, 0, 0, 0.18),
    0 2px 6px rgba(0, 0, 0, 0.08);
}

.floating-actions .btn.primary {
  box-shadow:
    0 10px 28px rgba(0, 113, 227, 0.28),
    0 2px 6px rgba(0, 0, 0, 0.08);
}

.floating-actions .btn.primary:disabled {
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
}

.floating-actions .floating-pick {
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(14px);
}

/* 已选弹窗 */
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.32);
  backdrop-filter: blur(4px);
  animation: modal-overlay-in 180ms var(--ease-out);
}

.modal {
  display: flex;
  flex-direction: column;
  width: min(900px, 100%);
  max-height: min(82vh, 860px);
  border-radius: var(--radius-xl);
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.25);
  overflow: hidden;
  animation: modal-in 200ms var(--ease-out);
}

.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 22px;
  border-bottom: 1px solid var(--border);
}

.modal-title-wrap {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.modal-title {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.modal-sub {
  font-size: 12px;
  color: var(--text-secondary);
}

.modal-close {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  color: var(--text-secondary);
  transition:
    background var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out);
}

.modal-close:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.modal-body {
  padding: 18px 22px 22px;
  overflow-y: auto;
}

.modal-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.modal-empty {
  display: grid;
  place-items: center;
  min-height: 180px;
  font-size: 13px;
  color: var(--text-tertiary);
}

.split-error {
  margin: 0 2px 14px;
}

@keyframes modal-overlay-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes modal-in {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

/* Results */
.result-modal {
  width: min(760px, 100%);
}

.result-modal .modal-head,
.result-modal-foot {
  flex-shrink: 0;
}

.result-modal .modal-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  overflow-y: auto;
}

.result-toolbar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.check-all {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
}

.result-check {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
  cursor: pointer;
}

.result-selected-count {
  font-size: 12px;
  color: var(--text-secondary);
}

.result-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.result-modal-list {
  flex: 0 0 auto;
  max-height: none;
  overflow: visible;
  padding-right: 2px;
}

.result-item {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg);
}

.result-select-item {
  cursor: pointer;
  border: 1px solid transparent;
  transition:
    background var(--dur) var(--ease-out),
    border-color var(--dur) var(--ease-out);
  user-select: none;
}

.result-select-item:hover {
  background: var(--bg-hover);
}

.result-select-item.selected {
  border-color: rgba(0, 113, 227, 0.24);
  background: var(--accent-soft);
}

.result-meta {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.result-name {
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.result-sub {
  margin-top: 1px;
  font-size: 12px;
  color: var(--text-secondary);
}

.result-modal-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 22px;
  border-top: 1px solid var(--border);
}

.result-modal-foot .hint {
  flex: 1;
}

.result-modal-foot .btn {
  min-width: 96px;
  justify-content: center;
}

@media (max-width: 860px) {
  .page {
    padding: 32px 24px 110px;
  }

  .mode-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .range-row {
    flex-direction: column;
    align-items: stretch;
  }

  .floating-actions {
    right: 16px;
    bottom: 16px;
  }

  .modal-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .result-modal-foot {
    flex-wrap: wrap;
  }
}
</style>
