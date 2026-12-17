import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'))
const version = pkg.version
const productName = 'My Tools'
const releaseDir = join(projectRoot, 'release', version)
const winUnpackedDir = join(releaseDir, 'win-unpacked')
const appExe = join(winUnpackedDir, `${productName}.exe`)
const splashImage = join(projectRoot, 'build', 'splash.bmp')
const scriptPath = join(projectRoot, 'build', 'portable-launcher.nsi')
const outFile = join(releaseDir, `${productName}-${version}-portable.exe`)

if (!existsSync(appExe)) {
  throw new Error(`未找到 electron-builder 输出的应用目录：${appExe}`)
}
if (!existsSync(splashImage)) {
  throw new Error(`未找到启动画面：${splashImage}`)
}

function findFileInDirs(root, fileName) {
  if (!existsSync(root)) return null
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()
    const candidate = join(dir, fileName)
    if (existsSync(candidate)) return candidate
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isDirectory()) stack.push(join(dir, entry.name))
    }
  }
  return null
}

function locateMakensis() {
  const candidates = []
  if (process.env.MAKENSIS_PATH) candidates.push(process.env.MAKENSIS_PATH)
  candidates.push('C:\\Program Files (x86)\\NSIS\\makensis.exe')
  candidates.push('C:\\Program Files\\NSIS\\makensis.exe')

  const localAppData = process.env.LOCALAPPDATA
  if (localAppData) {
    const cacheRoot = join(localAppData, 'electron-builder', 'Cache')
    const found = findFileInDirs(cacheRoot, 'makensis.exe')
    if (found) candidates.push(found)
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function downloadNsis() {
  const cacheRoot = join(projectRoot, 'node_modules', '.cache', 'nsis-3.0.4.1')
  const existing = findFileInDirs(cacheRoot, 'makensis.exe')
  if (existing) return existing

  console.log('[portable] 未找到 makensis.exe，下载 NSIS 工具到 node_modules/.cache ...')
  mkdirSync(cacheRoot, { recursive: true })
  const archive = join(cacheRoot, 'nsis-3.0.4.1.7z')
  const url = 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z'
  return import('node:child_process').then(({ execFileSync }) => {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${url}' -OutFile '${archive}' -UseBasicParsing`
      ],
      { stdio: 'inherit', windowsHide: true }
    )
    const sevenZipCandidates = [
      join(projectRoot, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'),
      join(projectRoot, 'node_modules', '7zip-bin', 'win', 'ia32', '7za.exe'),
      join(projectRoot, 'node_modules', '7zip-bin', 'linux', 'x64', '7za')
    ]
    const sevenZip = sevenZipCandidates.find((candidate) => existsSync(candidate))
    if (!sevenZip) throw new Error('未找到 7zip-bin 中的 7za 解压工具')
    execFileSync(sevenZip, ['x', archive, `-o${cacheRoot}`, '-y'], { stdio: 'inherit' })
    const found = findFileInDirs(cacheRoot, 'makensis.exe')
    if (!found) throw new Error('NSIS 下载完成，但未找到 makensis.exe')
    return found
  })
}

const makensis = locateMakensis() ?? (await downloadNsis())
console.log(`[portable] makensis: ${makensis}`)

if (existsSync(outFile)) rmSync(outFile, { force: true })
const args = [
  '/V2',
  `/DVERSION=${version}`,
  `/DAPP_DIR=${winUnpackedDir}`,
  `/DSPLASH_IMAGE=${splashImage}`,
  `/DOUT_FILE=${outFile}`,
  scriptPath
]
console.log('[portable] 编译单文件 exe ...')
const result = spawnSync(makensis, args, { cwd: projectRoot, stdio: 'inherit' })
if (result.error) throw result.error
if (result.status !== 0) {
  throw new Error(`makensis 编译失败，退出码 ${result.status}`)
}

// 打包成功后移除中间目录，release 目录只保留最终的便携版 exe
rmSync(winUnpackedDir, { recursive: true, force: true })
const debugYml = join(releaseDir, 'builder-debug.yml')
if (existsSync(debugYml)) rmSync(debugYml, { force: true })

console.log(`[portable] 输出：${outFile} (${(statSync(outFile).size / 1024 / 1024).toFixed(1)} MB)`)
