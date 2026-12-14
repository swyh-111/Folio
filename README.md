# Folio — 文件与相册管理器

Folio 是一款面向 Windows 的高密度文件 / 相册管理器：无边框自绘窗口、双栏文件树、虚拟滚动画廊，把文件夹、文档、视频与图片分区呈现，并内置缩略图管线、灯箱、批量改名、原生拖拽与视频播放。

| 项 | 值 |
| --- | --- |
| 技术栈 | Tauri 2（Rust 2021）+ React 19 + TypeScript 5.8 + Vite 6 |
| 目标平台 | Windows 10/11（依赖 WebView2、Win32 Shell 与 OLE 拖放） |
| 包标识 | `com.folio.explorer`（决定数据目录，升级时请保持不变） |
| 当前版本 | 0.7.0 |
| 许可状态 | 暂未开源，All Rights Reserved（`package.json` 保持 `"private": true`） |

> 本项目目前以闭源单文件 exe 的形式发布，仓库不包含开源许可证，也未授权复制、分发或二次开发。

## 功能概览

- **双栏浏览**：左侧目录树 + 右侧虚拟滚动画廊，支持多标签、历史前进/后退、面包屑与快速跳转。
- **高密度画廊**：方块 / 等高 / 列表三种视图，文件夹卡片、类型筛选、搜索与标签过滤。
- **缩略图管线**：`thumb://` 协议直出 JPEG，内存 LRU + 磁盘缓存 + 解码并发控制，快速切目录不卡顿。
- **图片灯箱**：缩放、旋转、平移、胶片条、EXIF 信息、背景氛围与自定义滤镜；内置 HEIC / HEIF / AVIF / 相机 RAW 的 Windows 系统缩略图高清兜底预览。
- **视频双引擎**：智能调度 WebView2（原生 RTX VSR / HDR）与 libmpv（HEVC / AV1 / 10bit / MKV 等），缺少 DLL 时提供开箱引导与目录定位。
- **文件操作**：复制、移动、删除、重命名、批量改名、原生拖出、系统剪贴板互通；支持 Windows 超长路径（>260 字符）与 OneDrive 云端占位文件防自动下载保护。
- **索引与标签**：索引库全局搜索，标签随文件夹保存在 `.folio/meta.json`。
- **公开版增强**：缓存目录可迁移、配置自动磁盘镜像、中/英文界面切换、首页上手引导、崩溃恢复页、单实例唤起、命令行路径启动与多屏/高 DPI 防越界。

## 开发环境

需要 Node.js 20+、Rust stable 与 WebView2 Runtime。

本仓库的 PowerShell 环境禁用了 `.ps1` 脚本，因此命令统一使用 `npm.cmd` / `npx.cmd`：

```powershell
npm.cmd install                 # 安装前端依赖
npm.cmd run dev                 # 仅启动前端（http://localhost:1420）
npx.cmd tauri dev               # 完整桌面调试
npm.cmd run build               # 前端生产构建 -> dist/
npx.cmd tauri build --no-bundle # 打包单文件 exe（不生成安装包）
```

常用校验：

```powershell
npx.cmd tsc --noEmit   # TypeScript 类型检查
npm.cmd test           # Vitest 单元测试
npm.cmd run i18n:audit # 扫描界面硬编码中文（基线 0）
cd src-tauri
cargo test             # Rust 单元测试
cargo check            # Rust 编译检查
```

也可以直接运行仓库脚本：

```powershell
.\scripts\check.cmd     # 类型检查 + Rust 单测，并打印工作区状态
.\scripts\release.cmd   # 构建前端并打包 exe，完成后输出哈希
```

### 打包注意事项

1. 覆盖 exe 前先退出 Folio，否则 Windows 会报 `os error 5`。
2. 发布单文件版本请加 `--no-bundle`，避免触发未配置的安装包工具链。
3. 产物位于 `src-tauri\target\release\folio_explorer.exe`；仓库根目录的同名 exe 为发布副本。

## 代码地图

| 路径 | 职责 |
| --- | --- |
| `src/state/useExplorerStore.ts` | 唯一状态源：多标签、导航、选中、剪贴板、撤销、任务看门狗 |
| `src/state/storage.ts` | localStorage 读写、设置深合并与迁移、CSS 变量落地 |
| `src/state/tabNavigation.ts` | 纯函数状态机：筛选作用域、历史栈、folderStats 裁剪 |
| `src/lib/i18n.ts` | 轻量中/英文双语国际化框架（跟随系统 / 简体中文 / English） |
| `src/lib/settingsBackup.ts` | 设置备份 schema v1：导出、严格校验导入、越界值回退 |
| `src/lib/contextMenuBuilders.ts` | 右键菜单纯构建器（条目 / 文件夹 / 空白 / 标签页） |
| `src/App.tsx` | 编排层：快捷键、右键菜单、系统拖放、启动路径与单实例事件 |
| `src/components/RightPane.tsx` | 虚拟列表、框选、分组粘性表头、拖拽发起与状态页 |
| `src/components/SettingsModal.tsx` | 设置十一页：外观、画廊、文件夹、滤镜、类型、广告、索引、驱动器、行为、缓存、关于 |
| `src/components/AboutPanel.tsx` | 关于页：品牌主卡、作者与 GitHub、支持作者赞赏码、版本与诊断 |
| `src/components/ErrorBoundary.tsx` | React 渲染崩溃兜底与恢复操作 |
| `src/styles/*.css` | 按域拆分的主题、框架、画廊、灯箱与弹层样式 |
| `src-tauri/src/app_paths.rs` | 「Folio缓存」路径解析、迁移、占用统计与相关 IPC |
| `src-tauri/src/diagnostics.rs` | panic 崩溃日志、轮转与本地诊断信息 |
| `src-tauri/src/thumbnails.rs` | `thumb://` 协议、单飞合并、内存 LRU、磁盘缓存与动态上限 |
| `src-tauri/src/index.rs` | 文件索引构建、搜索与磁盘缓存读写 |
| `src-tauri/src/fs_ops/` | 目录列举、文件操作、EXIF、媒体探测与广告扫描 |
| `src-tauri/src/mpv_player.rs` | libmpv 动态加载、视频层 Z-Order、事件隔离与调试日志 |
| `src-tauri/src/lib.rs` | 窗口生命周期、单实例、启动参数与 IPC 注册 |

## 架构要点

- **单一状态源**：`useExplorerStore()` 用 React hooks 手写，无 Redux / Zustand；组件只通过 props 拿状态、走 store 回调改状态。
- **状态分层**：纯逻辑沉到 `storage.ts` / `tabNavigation.ts` / `contextMenuBuilders.ts`，可直接被 Vitest 覆盖。
- **筛选作用域**：选择类型筛选会递归扫描当前子树；离开子树后自动回落 `all`。
- **代际取消**：目录列举递增 generation，旧缩略图与统计请求立即放弃，避免快速切换目录时的错图与掉帧。
- **虚拟渲染**：`buildPaneVirtualItems()` 把文件夹 / 文档 / 视频 / 图片拍平成虚拟项，交给 `@tanstack/react-virtual`。
- **缩略图管线**：内存 LRU（128 MB）→ 磁盘缓存 → JPEG 缩放解码或 `image` 全解码 → `fast_image_resize` → JPEG q85；图片与视频分别限流，落盘走 2 worker + 有界低优先级队列（慢盘积压时丢弃可重建缓存，不阻塞首屏）。
- **右键菜单**：主菜单 / 子菜单支持方向键、Home / End、Enter、左右键展开收起与 Esc 逐级关闭，关闭后归还焦点。
- **文件夹统计**：后台分批计算大小、项目数与封面；大目录按可视区域增量补拉封面，避免首屏阻塞。
- **目录监听**：`notify` 只监听当前目录，事件经 `folio-fs-change` 推送，前端防抖软刷新。
- **操作队列**：复制 / 移动 / 删除串行执行，经 `folio-op-progress` 上报进度并支持取消。
- **安全边界**：`thumb://` 只允许媒体扩展名并限制 SVG 与解码尺寸；标签元数据原子写入，损坏时拒绝覆盖；CSP 限制脚本来源。

## 缓存与数据位置

从本版本起，缩略图、索引与日志统一放在「Folio缓存」目录：

| 内容 | 默认位置 | 说明 |
| --- | --- | --- |
| 缓存根 | `%LOCALAPPDATA%\com.folio.explorer\Folio缓存\` | 设置页可迁移到任意磁盘 |
| 缩略图 | `<缓存根>\thumbnails\` | 可在设置页清空或按上限整理 |
| 索引缓存 | `<缓存根>\index\file_index.json` | 可重建；冷启动兼容读取旧 `%APPDATA%` 位置 |
| 诊断日志 | `<缓存根>\logs\crash.log`、`mpv-debug.log` | 崩溃日志超过 2 MB 自动轮转 |
| 路径引导 | `%APPDATA%\com.folio.explorer\storage_paths.json` | 仅记录自定义缓存父目录 |
| 配置磁盘镜像 | `%APPDATA%\com.folio.explorer\settings_backup.json` | 自动防抖备份偏好/收藏/广告标记，清 WebView2 缓存后自动恢复 |
| 设置与视图偏好 | `%LOCALAPPDATA%\com.folio.explorer\EBWebView\` | WebView2 localStorage |
| 标签元数据 | 各索引库根目录 `.folio\meta.json` | 跟随文件夹移动 |

选择任意目录后，Folio 会自动在其下创建「Folio缓存」文件夹，并把缩略图、索引与日志统一存放其中；若所选目录本身已名为「Folio缓存」，则直接复用，避免多层嵌套。升级时若检测到旧版 `folio_thumbnails` 且新目录为空，会自动平滑迁移，不丢已有缓存。

命令行启动支持传入一个本地路径：目录会直接打开，文件会定位到其父目录。程序为单实例运行，重复启动会唤起已有窗口并在新标签页打开传入路径。

## 开发约定

1. 每个可交付改动更新 `CHANGELOG.md` 的「未发布」段，并按 `feat|fix|perf|refactor|docs|chore(scope): 说明` 提交。
2. 每次打包 exe 后在 `docs/BUILDS.md` 追加构建记录（时间、提交、大小、SHA256、摘要）。
3. 保持 `package.json` 的 `private: true`；未经明确授权不要新增开源 LICENSE。
4. 单次提交只做一件事，提交前确保 `git status --short` 干净。

## 已知限制

- 不提供安装包与自动更新，仅发布单文件 exe。
- WebView2 视频回退模式依赖系统已安装的 HEVC 解码器。
- 原生拖拽、回收站与窗口特效仅支持 Windows。
