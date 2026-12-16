import { contextBridge, ipcRenderer } from 'electron'
import type { FilePayload } from '../shared/types'

const api = {
  pickPdf: () => ipcRenderer.invoke('app:pick-pdf'),
  pickImage: () => ipcRenderer.invoke('app:pick-image'),
  pickImages: () => ipcRenderer.invoke('app:pick-images'),
  saveFile: (name: string, data: Uint8Array) => ipcRenderer.invoke('app:save-file', name, data),
  saveFilesToDir: (files: FilePayload[]) => ipcRenderer.invoke('app:save-files-to-dir', files)
}

contextBridge.exposeInMainWorld('api', api)

export type AppApi = typeof api
