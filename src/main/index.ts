import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { extname, basename, join } from 'node:path'
import type {
  FilePayload,
  PickImagesResult,
  PickPdfResult,
  SaveFileResult,
  SaveFilesResult
} from '../shared/types'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1040,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f5f5f7',
    title: 'My Tools',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // pdf.js 的主线程渲染依赖 requestAnimationFrame；窗口被遮挡/最小化时
      // 默认的后台节流会暂停 rAF，导致缩略图渲染 Promise 永远不结束。
      backgroundThrottling: false
    }
  })

  win.on('ready-to-show', () => win.show())

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').trim()
  return cleaned || 'output'
}

function imageMime(fileName: string): string {
  const ext = extname(fileName).toLowerCase()
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.avif': 'image/avif'
  }
  return map[ext] ?? 'application/octet-stream'
}

function saveFilters(fileName: string): Electron.FileFilter[] {
  const ext = extname(fileName).toLowerCase()
  const all: Electron.FileFilter = { name: '所有文件', extensions: ['*'] }
  if (ext === '.pdf') return [{ name: 'PDF 文件', extensions: ['pdf'] }, all]
  if (ext === '.png') return [{ name: 'PNG 图片', extensions: ['png'] }, all]
  if (ext === '.jpg' || ext === '.jpeg') {
    return [{ name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] }, all]
  }
  if (ext === '.webp') return [{ name: 'WebP 图片', extensions: ['webp'] }, all]
  return [all]
}

function uniquePath(dir: string, fileName: string, reserved?: Set<string>): string {
  const ext = extname(fileName)
  const base = basename(fileName, ext)
  let candidate = join(dir, fileName)
  let i = 1
  while (existsSync(candidate) || reserved?.has(candidate)) {
    candidate = join(dir, `${base} (${i})${ext}`)
    i += 1
  }
  reserved?.add(candidate)
  return candidate
}

function registerIpc(): void {
  // 点击上传区域时由主进程弹出原生文件对话框（模态挂在窗口上，
  // 不依赖隐藏 input 的 .click()），再把文件字节交给渲染进程
  ipcMain.handle('app:pick-pdf', async (event): Promise<PickPdfResult> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: '选择 PDF 文件',
      properties: ['openFile'],
      filters: [
        { name: 'PDF 文件', extensions: ['pdf'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return { canceled: true }
    const filePath = result.filePaths[0]
    const buffer = await readFile(filePath)
    return {
      canceled: false,
      name: basename(filePath),
      data: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    }
  })

  ipcMain.handle('app:pick-image', async (event): Promise<PickImagesResult> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: '选择精灵图',
      properties: ['openFile'],
      filters: [
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return { canceled: true }
    const filePath = result.filePaths[0]
    const buffer = await readFile(filePath)
    return {
      canceled: false,
      files: [
        {
          name: basename(filePath),
          mime: imageMime(filePath),
          data: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
        }
      ]
    }
  })

  ipcMain.handle('app:pick-images', async (event): Promise<PickImagesResult> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: '选择漫画图片',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { canceled: true }
    const files = []
    for (const filePath of result.filePaths) {
      const buffer = await readFile(filePath)
      files.push({
        name: basename(filePath),
        mime: imageMime(filePath),
        data: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      })
    }
    return { canceled: false, files }
  })

  ipcMain.handle(
    'app:save-file',
    async (_event, fileName: string, data: Uint8Array): Promise<SaveFileResult> => {
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: '保存文件',
        defaultPath: join(app.getPath('documents'), sanitizeFileName(fileName)),
        filters: saveFilters(fileName)
      })
      if (canceled || !filePath) return { canceled: true }
      await writeFile(filePath, data)
      return { canceled: false, path: filePath }
    }
  )

  ipcMain.handle(
    'app:save-files-to-dir',
    async (_event, files: FilePayload[]): Promise<SaveFilesResult> => {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: '选择导出文件夹',
        properties: ['openDirectory', 'createDirectory']
      })
      if (canceled || !filePaths[0]) return { canceled: true }
      const dir = filePaths[0]
      const reserved = new Set<string>()
      const targets = files.map((file) => uniquePath(dir, sanitizeFileName(file.name), reserved))
      // 并行写盘，避免拆分/切分结果较多时逐个文件串行等待
      await Promise.all(targets.map((target, index) => writeFile(target, files[index].data)))
      return { canceled: false, dir, count: targets.length, paths: targets }
    }
  )
}

app.whenReady().then(() => {
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
