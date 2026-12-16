/** 一个待保存的文件（渲染进程 -> 主进程） */
export interface FilePayload {
  name: string
  data: Uint8Array
}

export interface SaveFileResult {
  canceled: boolean
  path?: string
}

export interface SaveFilesResult {
  canceled: boolean
  dir?: string
  count?: number
  paths?: string[]
}

/** 通过原生对话框选择一个 PDF 文件的结果 */
export interface PickPdfResult {
  canceled: boolean
  name?: string
  data?: Uint8Array
}

/** 主进程读回的图片文件 */
export interface PickedImageFile {
  name: string
  mime: string
  data: Uint8Array
}

/** 通过原生对话框选择若干图片的结果 */
export interface PickImagesResult {
  canceled: boolean
  files?: PickedImageFile[]
}

/** 拆分结果（1-based 页码） */
export interface SplitOutput {
  name: string
  data: Uint8Array
  pages: number[]
}
