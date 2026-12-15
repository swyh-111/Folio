<div align="center">

<img src="public/folio-icon.svg" width="84" height="84" alt="Folio" />

# Folio

**告别 Windows 黄色文件夹 —— 本地即开即用的高颜值图影画廊与文件管理器**

[![Version](https://img.shields.io/badge/version-v1.0.0-6366f1?style=flat-square)](https://github.com/swyh-111/Folio/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0ea5e9?style=flat-square)](#立即下载)
[![Tech](https://img.shields.io/badge/Tauri%202-Rust%20%2B%20React%2019-f97316?style=flat-square)](#技术栈与架构)
[![Standalone](https://img.shields.io/badge/standalone-单文件%20EXE%20·%20免导库-10b981?style=flat-square)](#立即下载)

**不导库 · 不改原文件 · 单文件绿色运行 · 动态氛围毛玻璃 · 图影双引擎一体**

[**⬇️ 下载最新版 (v1.0.0)**](https://github.com/swyh-111/Folio/releases/latest) · [**✨ 功能亮点**](#-核心亮点) · [**📸 实机截图**](#-界面预览) · [**🛠️ 本地开发**](#开发环境)

<br />

<img src="docs/screenshots/hero-banner.jpg" alt="Folio 宣传总览" width="100%" />

</div>

---

## 📸 界面预览

> 所有画面均来自 Folio Windows 桌面端真实运行截图，支持浅色 / 深色与跟随系统主题，色调随当前目录画面实时呼吸流转。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/cover-wall-light.jpg" alt="浅色模式封面墙" />
      <sub><b>浅色模式 · 文件夹封面墙</b>（1 / 2 / 4 图封面、比例、圆角与清晰度全自由定制）</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/cover-wall-dark.jpg" alt="深色模式封面墙" />
      <sub><b>深色模式 · 柔和氛围毛玻璃</b>（明暗双主题一键切换，动态取色沉浸浏览）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/ambient-blue.jpg" alt="蔚蓝氛围等高画廊" />
      <sub><b>无裁切等高瀑布流 · 蔚蓝氛围</b>（保持每张图片完整构图，随画面主色自动染晕顶栏与底栏）</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/ambient-red.jpg" alt="绯红氛围等高画廊" />
      <sub><b>无裁切等高瀑布流 · 绯红氛围</b>（切目录色调平滑过渡，支持 <code>Ctrl + 滚轮</code> 丝滑无级缩放）</sub>
    </td>
  </tr>
</table>

---

## ✨ 核心亮点

- **🖼️ 文件夹高清封面墙**：把千篇一律的黄色文件夹变成 **1 / 2 / 4 图封面卡片**，支持 16:9 / 标准 / 1:1 / 3:4 比例、圆角、拼图缝隙、5 档清晰度与一键刷新封面；主页「最近访问」与目录封面风格完全统一。
- **🌈 动态氛围毛玻璃（Ambient Glass）**：自动提取当前目录主色调，顶栏、底栏与左侧边栏呈现通透柔和的磨砂漫反射，并支持动态对比字色与浅色 / 深色双主题。
- **⚡ 免导库、不改原文件、原生极速**：直接读写本地硬盘，基于 **Rust + Tauri 2** 单文件架构（约 18 MB），自研 `thumb://` 缩略图管线（内存 LRU + 磁盘缓存 + 代际取消 + 持久化封面缓存），大目录秒开、滚动 60fps 跟手。
- **🔍 沉浸式看图灯箱**：无裁切等高瀑布流、悬停播 GIF、光标锚点滚轮缩放、实时图像滤镜、自动幻灯片放映、翻到首尾**无缝跨入上/下一个文件夹**；支持 HEIC / HEIF / AVIF / 相机 RAW 系统高清预览。
- **🎬 智能双引擎视频播放**：自动调度 **WebView2（直通 RTX VSR / HDR）** 与 **libmpv（HEVC / AV1 / 10bit / MKV / AVI 等全格式硬解）**，无需切换播放器。
- **🗂️ 顺手的本地文件整理**：
  - 多标签页 + Windows 资源管理器风格超长地址栏自动折叠；
  - 窗口内拖拽到地址栏实时显示 Win11 级「移动到 / 复制到」浮窗，拖出窗口无缝移交系统原生拖拽；
  - 复制 / 移动实时速率（MB/s）与字节级进度条，支持随时取消与撤销；
  - 多核递归极速搜索、跨子目录聚合平铺、独立 / 统一文件夹排序、Windows 原生右键菜单（`Shift + 右键` 直呼）、软件内一键隐私隐藏、广告文件清理与组图/文件查重；
  - 三套场景独立键鼠自定义（资源管理器 / 图片查看器 / 视频播放器）、设置页关键词秒搜、配置磁盘镜像自动恢复与 GitHub 新版自动检测。

---

## ⬇️ 立即下载

1. 前往 [**Releases 页面**](https://github.com/swyh-111/Folio/releases/latest) 下载最新的单文件绿色版 `folio_explorer.exe`；
2. 无需安装、不写注册表，双击即可直接运行（要求 Windows 10 / 11，系统自带 WebView2 Runtime）；
3. 如需在窗口内原生解码 MKV / AVI / 10bit 等格式，可将 `libmpv-2.dll` 放到 `folio_explorer.exe` 同目录（设置 → 操作与拖拽内附下载引导）。

---

## 技术栈与架构

| 项 | 值 |
| --- | --- |
| 技术栈 | Tauri 2（Rust 2021）+ React 19 + TypeScript 5.8 + Vite 6 |
| 目标平台 | Windows 10/11（依赖 WebView2、Win32 Shell 与 OLE 拖放） |
| 包标识 | `com.folio.explorer`（决定数据目录，升级时请保持不变） |
| 当前版本 | 1.0.0 |
| 许可状态 | 暂未开源，All Rights Reserved（`package.json` 保持 `"private": true`） |

> 本项目目前以闭源单文件 exe 的形式发布，仓库不包含开源许可证，也未授权复制、分发或二次开发。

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
| `src/lib/settingsSearch.ts` | 设置页跨分页关键词搜索与跳转索引 |
| `src/lib/settingsBackup.ts` | 设置备份 schema v1：导出、严格校验导入、越界值回退 |
| `src/lib/contextMenuBuilders.ts` | 右键菜单纯构建器（条目 / 文件夹 / 空白 / 标签页） |
| `src/App.tsx` | 编排层：快捷键、右键菜单、系统拖放、启动路径、更新检测与单实例事件 |
| `src/components/RightPane.tsx` | 虚拟列表、框选、分组粘性表头、拖拽发起与状态页 |
| `src/components/SettingsModal.tsx` | 设置十三页：外观、画廊、文件夹、滤镜、类型、广告、索引、驱动器、行为、键盘、鼠标、缓存、关于（支持顶部搜索） |
| `src/components/AboutPanel.tsx` | 关于页：品牌主卡、作者与 GitHub 仓库、支持作者赞赏码、版本诊断与手动检查更新 |
| `src/components/UpdateModal.tsx` | 基于 GitHub Releases 的更新提示弹窗 |
| `src/components/ErrorBoundary.tsx` | React 渲染崩溃兜底与恢复操作 |
| `src/styles/*.css` | 按域拆分的主题、框架、画廊、灯箱与弹层样式 |
| `src-tauri/src/app_paths.rs` | 「Folio缓存」路径解析、迁移、占用统计与相关 IPC |
| `src-tauri/src/diagnostics.rs` | panic 崩溃日志、轮转与本地诊断信息 |
| `src-tauri/src/updater.rs` | Windows 原生 WinHTTP GitHub Releases 更新检测（含 302 限流回退） |
| `src-tauri/src/thumbnails.rs` | `thumb://` 协议、单飞合并、内存 LRU、磁盘缓存与动态上限 |
| `src-tauri/src/index.rs` | 文件索引构建、搜索与磁盘缓存读写 |
| `src-tauri/src/fs_ops/` | 目录列举、文件操作、EXIF、媒体探测与广告扫描 |
| `src-tauri/src/mpv_player.rs` | libmpv 动态加载、视频层 Z-Order、事件隔离与调试日志 |
| `src-tauri/src/lib.rs` | 窗口生命周期、单实例、启动参数与 IPC 注册 |

## 缓存与数据位置

缩略图、索引与日志统一放在「Folio缓存」目录：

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

## 开发约定

1. 每个可交付改动更新 `CHANGELOG.md`，并按 `feat|fix|perf|refactor|docs|chore(scope): 说明` 提交。
2. 每次打包 exe 后在 `docs/BUILDS.md` 追加构建记录（时间、提交、大小、SHA256、摘要）。
3. 保持 `package.json` 的 `private: true`；未经明确授权不要新增开源 LICENSE。
4. 单次提交只做一件事，提交前确保 `git status --short` 干净。
