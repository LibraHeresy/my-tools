import * as pdfjsLib from 'pdfjs-dist'
import workerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'

export interface PdfPreview {
  numPages: number
  renderPage: (pageNumber: number, targetWidth?: number) => Promise<string>
  destroy: () => void
}

let workerUrl: string | null = null

/**
 * 用内联源码创建 Blob Worker，避免 Electron 生产环境 file:// 下
 * pdf.js 无法加载 worker 资源的问题。
 */
function ensureWorker(): void {
  if (pdfjsLib.GlobalWorkerOptions.workerPort) return
  if (!workerUrl) {
    const blob = new Blob([workerSource], { type: 'text/javascript' })
    workerUrl = URL.createObjectURL(blob)
  }
  pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(workerUrl, { type: 'module' })
}

export async function openPreview(bytes: Uint8Array): Promise<PdfPreview> {
  ensureWorker()
  // pdf.js 会转移传入的 buffer，拷贝一份避免影响 pdf-lib 的原始数据
  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() })
  const doc = await loadingTask.promise
  return {
    numPages: doc.numPages,
    async renderPage(pageNumber: number, targetWidth = 170): Promise<string> {
      const page = await doc.getPage(pageNumber)
      try {
        const base = page.getViewport({ scale: 1 })
        const scale = targetWidth / base.width
        const viewport = page.getViewport({ scale })
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('无法创建画布上下文')
        await page.render({
          canvas,
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
        }).promise
        return canvas.toDataURL('image/jpeg', 0.85)
      } finally {
        page.cleanup()
      }
    },
    destroy(): void {
      void loadingTask.destroy()
    }
  }
}
