/// <reference types="vite/client" />

import type {
  FilePayload,
  PickImagesResult,
  PickPdfResult,
  SaveFileResult,
  SaveFilesResult
} from '@shared/types'

declare global {
  interface Window {
    /** 仅 Electron 环境存在；浏览器里为 undefined，各功能需做降级 */
    api?: {
      pickPdf?: () => Promise<PickPdfResult>
      pickImage?: () => Promise<PickImagesResult>
      pickImages?: () => Promise<PickImagesResult>
      saveFile?: (name: string, data: Uint8Array) => Promise<SaveFileResult>
      saveFilesToDir?: (files: FilePayload[]) => Promise<SaveFilesResult>
    }
  }
}

export {}
