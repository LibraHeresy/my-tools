# My Tools

本地运行的桌面小工具集，基于 Electron + Vite + Vue 3 + TypeScript 构建。

当前已实现 **PDF 拆分**、**漫画气泡**（最小闭环：无限画布 + 对白气泡 + 选区导出 PNG）、**图片拼接** 与 **精灵图切分**。

## 功能

### PDF 拆分

- **奇偶页拆分**：奇数页、偶数页分别合并为两个 PDF
- **按页数对半**：按总页数切成前半 / 后半（奇数页时前半多一页）
- **选择页面拆分**：缩略图勾选页面，可合并为一个 PDF 或每页单独输出
- **页码范围拆分**：输入 `1-3, 5, 8-12`，可合并为一个 PDF（去重）或每个范围单独输出

拆分使用 `pdf-lib` 复制原始页面，保留矢量内容与文字清晰度；缩略图使用 `pdfjs-dist` 渲染。所有文件处理都在本机完成。

### 漫画气泡（最小闭环）

- **无限画布**：支持滚轮缩放、空格 / 中键 / 空白处拖动平移，导入图片自动适配视图
- **图片导入**：多选图片或直接拖入画布，可拖动摆放（桌面端使用原生文件选择框）；若本地文件被安全软件拦截，可复制图片后按 `Ctrl+V` 或点「粘贴图片」直接从剪贴板导入；每张导入的漫画图片会自动绘制一圈手绘风黑色格线（轻微抖动，预览与导出效果一致）
- **气泡编辑**：支持旁白框、思考云两种内置样式，以及自定义图片模板气泡；双击气泡输入文字（`Ctrl+Enter` 提交、`Esc` 取消），拖动调整位置，尾巴可拖拽，`Delete` 删除
- **自定义气泡模板**：在气泡栏点「+ 自定义」上传透明背景的 PNG / JPG / WebP 气泡图片，在编辑器里框选文字区并拖动四条虚线设置九宫格切边，保存后可反复添加；文字变多时长边自动拉伸、四角保持原样。模板仅保存在本机浏览器/应用存储中（IndexedDB），支持在「模板」里重新编辑或删除；若图片文件被拦截，可点气泡栏「粘贴」或打开「模板」后按 `Ctrl+V` 从剪贴板导入
- **相机框选**：蓝色相机框可拖动、8 个手柄可缩放，框选区域外会压暗；工具栏「边距」可设置相机选择框与图片内容之间的边距（0–200 px），修改后会按内容重新适配相机框
- **导出 PNG**：按当前相机框导出图片（默认 2x，最大边限制 8192）；支持撤销/重做（预览版不做工程保存）
- 纯网页模式与桌面模式均可使用，导出在网页端触发浏览器下载，桌面端使用原生保存对话框

### 图片拼接

- **拼接方向**：横向拼接统一图片高度、纵向拼接统一图片宽度；尺寸不一的图片按比例缩放，不设对齐位置
- **拼接张数**：留空时全部选中图片按顺序拼成 1 张；填写 N 时每 N 张一组，最后一组不足 N 张也保留
- **图片列表**：支持一次选择多张、拖拽导入，可上移 / 下移调整顺序或移除；输出为 PNG
- **结果**：点击拼接结果可查看大图（`Esc`、关闭按钮或点击遮罩关闭）；结果命名为 `当前时间_拼接_序号.png`（如 `20261216-165306_拼接_1.png`）
- 纯网页模式与桌面模式均可使用，保存时网页端触发下载（单张直接下载、多张打包为 zip），桌面端使用原生保存对话框 / 目录

### 精灵图切分

- **自动识别**：按背景自动识别精灵区域，不依赖固定网格；识别结果在预览图上用框和序号标注，点击框可排除 / 恢复区域
- **背景处理**：支持透明背景、白色背景、两者都过滤三种模式，可切换；透明阈值与白色容差可调
- **识别参数**：最小像素数（过滤噪点，默认 1）、最小间隔（距离小于该值的区域合并，默认 1 px）、最小宽度 / 最小高度（默认 1 px）
- **输出**：自动裁掉多余空白，可设置裁剪留白（0–64 px）与序号位数（默认 2 位），文件名格式 `原图名_序号.png`
- **预览与保存**：切分前预览识别区域，切分后逐个预览结果；结果可随时下载 ZIP，也可保存到指定文件夹（桌面端使用原生目录选择，网页端在浏览器支持目录选择时直接写入所选文件夹）
- 识别基于透明通道 / 白色像素与间隙，无法自动分开彼此重叠的不透明精灵区域

## 开发

```bash
npm install
npm run dev
```

> Electron 二进制默认从 GitHub 下载，国内网络可能较慢。项目已通过 `.npmrc` 配置 npmmirror 镜像。

## 纯网页开发（浏览器）

不启动 Electron，直接以网页方式开发和运行：

```bash
npm run dev:web      # 启动 Vite 开发服务器，默认 http://localhost:5173
npm run build:web    # 类型检查 + 纯网页构建到 dist/
npm run preview:web  # 本地预览 dist/ 构建产物
```

网页模式下没有 `window.api`：文件选择走浏览器文件选择框，拆分、拼接与精灵图切分结果通过浏览器下载（单个文件直接下载，多个文件自动打包为 zip）；精灵图切分还支持在浏览器支持目录选择时「保存到文件夹」。桌面模式仍使用原生对话框选择/保存文件。

## 类型检查与构建

```bash
npm run typecheck   # Node 侧 + 渲染进程
npm run build       # 类型检查 + electron-vite 构建到 out/
```

## 打包为 Windows 应用

```bash
npm run dist:win
```

产物位于 `release/<version>/`，仅输出单个便携版 exe：

- 便携版：`My Tools-<version>-portable.exe`

便携版使用自建 NSIS 启动器：首次启动会显示启动画面，并把运行文件解压到 `%LOCALAPPDATA%\My Tools\app\<version>`；之后再次打开同一个 exe 会直接复用缓存，不再重复解压，启动更快。更新版本后会自动使用新版本目录，旧版本缓存可手动删除。

打包脚本会优先使用本机 NSIS 或 electron-builder 缓存中的 `makensis.exe`；找不到时会下载 NSIS 工具到 `node_modules/.cache/`。`electron-builder` 的依赖下载已通过 `.npmrc` 配置 npmmirror 镜像。

## 自动构建与发布（GitHub Actions）

推送到 `main` 后会自动执行两个工作流：

- **GitHub Pages**：`.github/workflows/deploy-pages.yml` 执行 `npm run build:web`，将 `dist/` 发布为网页版。工作流会尝试自动启用 Pages；如果仓库策略不允许，请在 `Settings → Pages → Build and deployment → Source` 中选择 **GitHub Actions** 后再运行。
- **Windows exe**：`.github/workflows/build-windows.yml` 执行 `npm run dist:win`，仅构建便携版 exe，下载入口有两个：
  - GitHub Actions 运行记录里的 `my-tools-windows-<run number>` Artifact
  - GitHub Release `v<package.json 中的 version>` 的 Assets（推 `v*` 标签时会发布到对应标签下，例如 `v0.1.0`）

网页版地址：<https://libraheresy.github.io/my-tools/>

发新版本时修改 `package.json` 的 `version` 即可生成新的 Release；同一版本重复推送会覆盖该 Release 里的 exe。两个工作流也支持在 GitHub Actions 页面手动触发。

## 目录结构

```
electron.vite.config.ts   # Electron 开发/构建配置
vite.web.config.ts        # 纯网页开发/构建配置
electron-builder.yml
build/
├─ splash.bmp                # 便携版首次启动画面
└─ portable-launcher.nsi     # 只解压一次的自解压启动器
scripts/
└─ build-portable.mjs        # 目录产物 -> 自定义单文件便携 exe
src/
├─ main/index.ts              # 主进程、窗口与 IPC（选择图片 / 保存文件 / 选择目录）
├─ preload/index.ts           # 通过 contextBridge 暴露 window.api
├─ shared/types.ts            # 主进程与渲染进程共享类型
└─ renderer/
   ├─ index.html
   └─ src/
      ├─ main.ts / App.vue / router.ts
      ├─ views/               # HomeView / PdfSplitView / ComicBubbleView / ImageStitchView / SpriteSliceView
      ├─ components/          # BubbleTemplateEditor（九宫格模板编辑器）
      ├─ styles/              # tokens.css / base.css
      ├─ tools/pdf-split/
      │  ├─ core/ranges.ts    # 页码范围解析
      │  ├─ core/split.ts     # 拆分核心逻辑
      │  └─ core/preview.ts   # PDF.js 缩略图渲染
      ├─ tools/comic-bubble/
      │  ├─ types.ts          # 漫画气泡数据结构
      │  ├─ layout.ts         # 气泡文字换行与尺寸计算（含九宫格模板尺寸求解）
      │  ├─ nodes.ts          # Konva 节点与 PNG 导出
      │  └─ templates.ts      # 自定义模板的 IndexedDB 存取
      ├─ tools/image-stitch/
      │  └─ stitch.ts         # 图片拼接分组、比例缩放布局与图片格式检测
      └─ tools/sprite-slice/
         └─ detect.ts         # 精灵图区域识别（背景过滤、膨胀合并、噪点过滤）
```

## 说明

- 加密 PDF 暂不支持，导入时会提示先解除密码保护。
- 渲染进程默认启用 `contextIsolation`，文件读写只能通过 preload 暴露的 `window.api`。
