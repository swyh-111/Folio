# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。

> **关于 0.1.0 之前的历史**：2026-12-03 至 12-05 期间项目在 Antigravity 中迭代，**没有版本控制**。
> 下面的 0.1.0 条目是根据源码与文件时间戳回溯整理的，按「能力」归组，不保证与当时的每一次改动一一对应。

## [未发布]

### 删除同步清理缩略图、搜索索引、标签与前端死链（Wave 65）

- **缩略图反向映射与删除同步驱逐（策略 A：回收站与永久删除均清理）**：
  - 新增 [thumb_manifest.rs](src-tauri/src/thumb_manifest.rs) 维护「原文件路径 → 缩略图缓存文件名」反向索引（`Folio缓存\index\thumb_manifest.json`，启动懒加载 + 4 秒防抖原子写盘 + 退出前 flush，并在 [app_paths.rs](src-tauri/src/app_paths.rs) 接入缓存目录迁移）。
  - [thumbnails.rs](src-tauri/src/thumbnails.rs) 在生成缩略图与命中旧磁盘缓存时自动补登映射；删除文件或文件夹（严格按目录边界匹配子树）时同步清除 128 MB 内存 LRU、拦截写盘队列中尚未落盘的旧写任务，并在后台线程删除磁盘 `.jpg`；手动清空与超限 LRU 淘汰同步更新映射表。
- **全局搜索索引增量剔除、永久删除标签清理与文件夹统计子树失效**：
  - [index.rs](src-tauri/src/index.rs) 新增 `IndexState::remove_paths`，删除后即时从内存搜索索引剔除失效文件/子树并异步重写 `file_index.json`。
  - [library.rs](src-tauri/src/library.rs) 新增 `remove_tags_for_paths`，仅在永久删除时同步清理 `.folio/meta.json` 中的对应标签/评分/备注（移到回收站仍保留以便还原）。
  - [fs_ops/mod.rs](src-tauri/src/fs_ops/mod.rs)、[file_ops.rs](src-tauri/src/fs_ops/file_ops.rs) 与 [ops_queue.rs](src-tauri/src/ops_queue.rs) 统一接通删除后清理与文件夹统计祖先+子树失效。
- **前端死链与缓存同步清理**：
  - 新增 [deletedPathCleanup.ts](src/lib/deletedPathCleanup.ts) 与单测 [deletedPathCleanup.test.ts](src/lib/__tests__/deletedPathCleanup.test.ts)，并在 [useExplorerStore.ts](src/state/useExplorerStore.ts) 与 [useFolderStats.ts](src/state/useFolderStats.ts) 中接入：删除成功后同步清理最近访问、收藏夹、常用/最近目标、已访问记录、软件内隐藏路径、文件夹独立排序及目录列表 LRU 缓存中的已删路径与子树。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 274 / 274（+6）；`npm run i18n:audit` 0 处硬编码；`cargo test` 130 / 130（+9）。

## [1.0.0] - 2026-12-15

### 设置页搜索、主页封面样式对齐、仓库直达与 GitHub 门面（Wave 64）

- **设置页「搜索设置项」小框**：
  - 新增 [settingsSearch.ts](src/lib/settingsSearch.ts) 与单测 [settingsSearch.test.ts](src/lib/__tests__/settingsSearch.test.ts)，覆盖全部 13 个设置分页的中英文标题、描述与同义词（如 `封面`、`滚轮`、`rtx hdr`、`缓存`、`更新`、`独立排序` 等）。
  - [SettingsModal.tsx](src/components/SettingsModal.tsx) 顶栏右侧新增紧凑搜索框，支持 `Ctrl+F` 聚焦、方向键 `↑`/`↓` + `Enter` 选择、`Esc` 先清词再关窗；点击结果自动切换分页、将对应设置行滚入视野并轻闪高亮。
- **主页「最近访问」封面样式与目录设置完全对齐**：
  - [storage.ts](src/state/storage.ts) 同步写入 `--folder-cover-aspect-ratio` CSS 变量；[modals.css](src/styles/modals.css) 中的 `.home-recent-grid` / `.home-recent-card` / `.home-recent-collage` 全面接入 `--folder-card-gap`、`--folder-card-radius`、`--folder-cover-aspect-ratio`、`--folder-cover-gap` 与 `no-hover-zoom`；[HomeView.tsx](src/components/HomeView.tsx) 与 [App.tsx](src/App.tsx) 透传 `folderHoverZoom` 与 `folderShowSize`，实现主页与目录封面美学完全统一。
- **关于页 GitHub 按钮直达仓库 & README 门面升级**：
  - [AboutPanel.tsx](src/components/AboutPanel.tsx) 的 GitHub 按钮直达 `https://github.com/swyh-111/Folio`；新增 `docs/screenshots/` 5 张实机展示图并全面焕新 [README.md](README.md)（产品主视觉横幅、明暗封面墙与蓝红氛围画廊四宫格、快捷下载与特性总览）。

### GitHub 自动更新检测与 1.0.0 正式版发布（Wave 63）

- **版本号升级为 `1.0.0`**：
  - 统一更新 `package.json`、`package-lock.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 与 [README.md](README.md) 版本至 `1.0.0`；关于页与诊断信息同步展示 `v1.0.0`。
- **基于 GitHub Releases 的自动更新检测**：
  - 新增 Rust 模块 [updater.rs](src-tauri/src/updater.rs) 与 Tauri 命令 `check_for_updates`：使用 Windows 原生 WinHTTP（零额外 TLS/HTTP 依赖，自动复用系统代理与 TLS 1.2/1.3）请求 `https://api.github.com/repos/swyh-111/Folio/releases/latest`；遇 API 限流（403/429）自动回退至网页 302 重定向解析最新 tag；仓库暂无 Release（404）时平静返回无更新；严格语义化版本比较并校验下载链接域名安全边界。
  - [App.tsx](src/App.tsx) 每次启动后延迟 1.5s 在后台静默检测：检测到更高版本且未被忽略时自动弹出 [UpdateModal.tsx](src/components/UpdateModal.tsx)（展示版本变化、发布日期、更新日志、安装包体积与直链/GitHub 发布页跳转，支持「稍后提醒」与「忽略此版本」）；无更新或离线时完全静默不弹窗。
  - [AboutPanel.tsx](src/components/AboutPanel.tsx)「版本与诊断」操作栏新增手动「检查更新」按钮，支持随时主动检测并反馈「当前已是最新版本」或直接拉起更新弹窗。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 265 / 265（+4）；`npm run i18n:audit` 0 处硬编码；`cargo test` 121 / 121（+4）。

### 根治灯箱跨目录后画廊白板卡死与闪退（Wave 61）

- **根治灯箱跨同级文件夹后返回画廊全灰占位 + 无限循环闪退**：
  - **原因链定位**：
    1. [App.tsx](src/App.tsx) 的 `handleStepSiblingFolder` 探测候选同级文件夹时调用 `api.listDirectory(candidate.path, showHidden)` 未传 `keepGeneration = true`，在后台暗中推进了 Rust 侧 `ACTIVE_GENERATION`（`N → N+1`），前端 `latestGenerationRef` 仍停在 `N`。
    2. 目标目录命中前端缓存时，[useExplorerStore.ts](src/state/useExplorerStore.ts) 乐观渲染使用旧代际 `N`，后台返回新代际 `N+1` 后仅比对条目列表未比对 `generation`，导致 `listing.generation` 永久停在 `N`，所有 `thumb://...?gen=N` 请求全部被后端直接返回 `204`。
    3. [MediaTile.tsx](src/components/MediaTile.tsx) 中 `useEffect` 误将派生自 `useFallback` 的 `srcUrl` 放入依赖并在内调用 `setUseFallback(false)`——缩略图 `onError` 切换 `useFallback=true` 后立即被该 effect 重置回 `false`，46 张卡片同时陷入 `thumb:// ↔ asset://` 无限循环，表现为全灰骨架无法加载并迅速耗尽内存/句柄导致闪退。
  - **三层彻底修复**：
    - `handleStepSiblingFolder` 探测同级目录强制传入 `keepGeneration = true`，不推进全局缩略图代际，且导航失败时清理 `pendingLightboxEdge`。
    - `loadRightDirectory` 与 `openFolderSmart` 抽离 `shouldReplaceOptimisticListing`，只要后端返回 `generation` 与乐观渲染代际不一致即立即同步更新 `listing`。
    - `MediaTile` 将 `thumbUrl` 与 `srcUrl` 拆离，仅在 `thumbUrl` 或 `retryKey` 变化时重置 `useFallback`/`videoFallback`，彻底消灭任何缩略图失败触发无限循环的可能。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 254 / 254（+3）；`npm run i18n:audit` 0 处硬编码。

### 修复列表模式表头悬浮偏移与排序范围分段留白（Wave 60）

- **修复列表模式下表头列条悬浮在文件行上方**：
  - 根因定位：原 `.list-header` 在 `.right-pane.scroller` 内使用 `position: sticky; top: 80px`，与容器自身 `padding-top: 88px` / `scroll-padding-top: 88px` 叠加后在 WebView2 中漂移到距顶约 `168px` 处，悬空压在列表行上。
  - 将 `.list-header` 移至 `.right-pane-wrap` 下改为 `position: absolute; top: 80px` 紧贴顶栏正下方（配合 `.right-pane.is-list-mode` 的 `padding-top: 112px` 与 `scrollbar-gutter: stable` 精确对齐列宽与滚动条轨道），彻底消除悬浮错位。
- **修复排序下拉底部「统一排序 / 独立排序」右侧留白**：
  - 提高 `.fluent-popover.sort-popover .mini-segmented.sort-scope-segmented` 选择器优先级（避免被后置的 `gallery.css` `.mini-segmented { display: inline-flex }` 覆盖），两个按钮以 `1fr 1fr` 满宽平分并适当收窄弹窗宽度至 `176px`，视觉紧凑均衡。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 251 / 251；`npm run i18n:audit` 0 处硬编码。

### 文件夹独立/统一排序、剪贴板状态栏优化、右键菜单贴底防裁切与单击打开稳定（Wave 59）

- **每个文件夹排序方式支持「独立」或「统一」切换**：
  - [fs.ts](src/types/fs.ts)、[settingsBackup.ts](src/lib/settingsBackup.ts) 与 [useExplorerStore.ts](src/state/useExplorerStore.ts) 新增 `folderSortScope`（`global` 全部统一 / `per_folder` 每个文件夹独立）与 `folderSortPrefs`（按归一化路径记住最多 512 个文件夹的排序偏好，纳入配置备份与恢复）。
  - 顶栏「排序」下拉菜单底部新增「统一排序 / 独立排序」切换开关与当前目录状态提示；「设置 → 文件夹」同步新增「文件夹排序方式」与「重置独立排序」按钮；从独立切回统一时自动将当前目录排序同步为全局默认，视图不突跳。
- **状态栏剪贴板提示优化**：
  - 复制后粘贴（`Ctrl+V`、右键粘贴或点击底栏提示）完成后自动收起底栏「剪贴板: 复制 N 项」提示（系统剪贴板仍保留，需要时仍可直接再按 `Ctrl+V` 连续粘贴）。
  - 为底栏剪贴板胶囊新增右侧 `×` 关闭按钮，可随时手动清掉提示（[App.tsx](src/App.tsx)、[gallery.css](src/styles/gallery.css)）。
- **修复右键菜单底部被遮挡 / 截断**：
  - 根因定位：[ContextMenu.tsx](src/components/ContextMenu.tsx) 此前在 `useLayoutEffect` 中用 `getBoundingClientRect()` 测量高度，受入场动画 `folio-pop-in` 初始帧 `scale(0.94)` 影响少测约 6%（~30px），动画展开到 `scale(1)` 后底部菜单项溢出窗口底边。
  - 改用不受 `transform` 影响的 `offsetWidth` / `offsetHeight` 计算定位，并为底部增加 `18px` 安全留白（主菜单与二级子菜单同步生效，`.context-menu`/`.context-submenu` `max-height` 同步收紧为 `calc(100vh - 28px)`），彻底杜绝底边截断。
- **修复开启「单击打开文件夹」后偶发需要双击才能打开**：
  - 根因定位：[RightPane.tsx](src/components/RightPane.tsx) 在 `applyEntryLeftClick` 中因判断 `selectedPaths.size > 0`，只要此前右键过任意文件夹或残留了 1 个选中项，后续单击文件夹就会一直卡在「切换选中」状态而无法直接进入。
  - 改为文件夹单击打开仅受 `multiSelectMode`（及 `Ctrl`/`Shift` 多选）约束，不再被残留选中项拦截；同步将 [useInAppFileDrag.ts](src/hooks/useInAppFileDrag.ts) 拖拽起手阈值由 `6px` 放宽至 `10px`，防止快速单击时手部微晃误触发拖拽吞掉点击。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 251 / 251（+5）；`npm run i18n:audit` 0 处硬编码。

### 拖拽移除文件名浮框遮挡 + 隐藏按钮小圆点改为仅当前页提示（Wave 58）

- **移除窗口内拖拽文件名浮框（避免遮挡地址栏移动/复制提示）**：
  - 删除 [App.tsx](src/App.tsx) 与 [chrome.css](src/styles/chrome.css) 中跟随光标的拖拽文件名卡片，悬停地址栏面包屑时仅保留面包屑正下方的 `↗ 移动到 / 复制到 <名称>` 浮窗，零遮挡；悬停侧边栏 / 文件夹卡片 / 标签页时仅显示同款轻量动作提示卡，拖拽空白区不再弹出多余浮框。
- **顶栏「显示/隐藏已隐藏项」眼睛按钮小圆点改为按当前页统计**：
  - 将 [App.tsx](src/App.tsx) 传入 `TopBar` 的 `hiddenItemCount` 从全局 `hiddenPaths.length` 改为 `currentPageHiddenCount`（当前目录 `listing.entries` 中命中隐藏列表的条目数，主页对应最近访问文件夹中隐藏项数），仅当当前页确实存在被隐藏文件/文件夹且处于隐藏态时才显示右上角小圆点。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 246 / 246；`npm run i18n:audit` 0 处硬编码。

### 地址栏末级面包屑自适应宽度 + 窗口内 60fps 实时拖拽反馈（Wave 57）

- **修复地址栏末级面包屑占满整条剩余宽度**：
  - 将 [modals.css](src/styles/modals.css) 中 `.crumb-wrap:last-of-type` 从 `flex: 1 1 auto` 收敛为 `flex: 0 1 auto; min-width: 0;`，`.crumb-btn` 改为 `width: auto; max-width: 100%`，并把 `.crumb-edit-trigger` 设为 `flex: 1 1 28px; min-width: 28px;`，末级目录名悬停/高亮区域严格贴合文字长度（仅在超长时优雅省略），右侧空白区域仍支持单击进入路径编辑模式。
- **窗口内文件拖拽 60fps 实时高亮与提示（解决 Windows OLE `DoDragDrop` 阻塞主循环）**：
  - 根因定位：原逻辑直接调用 Windows OLE `DoDragDrop`（`native_drag.rs`）会以模态循环占住主 UI 线程，阻塞 Tauri `tao` 事件循环，导致 `tauri://drag-over` 在松手前完全无法投递到前端，表现为拖到地址栏 `X:\` 时只有系统 `+` 指针、没有任何变灰与移动/复制提示。
  - 新增 [useInAppFileDrag.ts](src/hooks/useInAppFileDrag.ts)：窗口内采用纯 DOM 指针拖拽（左键按下并移动 ≥ 6px 触发），实时以 60fps 命中地址栏面包屑、侧边栏目录、文件夹卡片与标签页；支持 `Ctrl` / `Shift` 实时切换移动与复制、`Escape` 取消、松手抑制误点击，并在指针拖至窗口边缘（2px 内）时无缝移交 Windows 原生 `startNativeDrag`，保留拖到桌面 / 资源管理器 / 微信等外部应用的能力。
  - 精调地址栏面包屑命中反馈（[chrome.css](src/styles/chrome.css)）：悬停目标呈现 Windows 11 风格的柔和深灰圆角胶囊底色（无边框抖动），同步弹出对齐命中面包屑中心的 `↗ 移动到 / 复制到 <名称>` 浮窗提示卡，并配轻量跟随拖拽胶囊（`.folio-drag-ghost`）。
  - 修复列表行（`list-row`）遗漏的软件内隐藏项半透明弱化类 `appHiddenClass`（[RightPane.tsx](src/components/RightPane.tsx)）。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 246 / 246；`npm run i18n:audit` 0 处硬编码。

### 封面刷新三联动、机械盘空封面根治、灯箱跨目录稳定、软件内隐藏、地址栏拖拽反馈与封面清晰度（Wave 56）

- **封面刷新三联动**：
  - 「设置 → 文件夹 → 封面卡片」新增「每次进入目录刷新封面」开关（默认关闭保留秒开缓存，开启后每次进目录随机换封面）。
  - 点击顶栏「刷新（F5）」立即为当前目录下文件夹换一批新封面（删除/移动等内部原地刷新仍保持封面不跳变）。
  - 文件夹右键菜单（左侧栏、主页、右侧卡片/列表，支持多选文件夹）新增「刷新封面」项；后端 `compute_folder_stats` 支持 `force_refresh` + `seed_salt`，多图目录强制刷新时若新首图仍撞旧首图自动轮换，保证必换。
- **根治机械盘有图文件夹显示 `≥ 0 B` 且封面加载不出**：
  - 放宽 `compute_folder_stats_sync` 扫描预算（完整 `600→1800ms`、仅封面 `150→600ms`），新增「封面抢救阶段」（超时且空封面时追加最多 2000ms / 24 个子目录的轻量 `read_dir` 搜图），确保深层子目录有图必出封面。
  - 超时且空封面的半成品绝不写入内存与磁盘缓存；`folder_stat_store.rs` 加载与写入时自动剔除旧版遗留的 `approximate && preview_images.is_empty() && size == 0` 毒化条目，升级后自愈。
- **修复灯箱跨同级文件夹切图偶发退回文件夹页**：
  - 根治「上一目录媒体数 > 下一目录媒体数」时旧 `lightboxIndex` 瞬时越界导致 `<dialog>` 触发 `onClose` 关掉灯箱的竞态：过渡期间始终冻结旧列表并钳制有效索引，待 `listing` 与 `activePath` 均切到新目录后再定位首/末张；`LightboxModal` 同步仅在 `currentIndex === null` 时关闭对话框，跨目录探测同步遵循当前 `typeFilter` 与隐藏过滤。
- **新增软件内「隐藏文件 / 文件夹」功能（默认仅 Folio 内隐藏，资源管理器正常显示）**：
  - 顶栏搜索图标旁新增眼睛切换按钮（显示/隐藏已标记项目，隐藏态有隐藏项时右上角提示主题色小圆点）；开启显示后隐藏项以半透明弱化呈现。
  - 文件与文件夹右键菜单支持单选 / 多选「隐藏」与「取消隐藏」。
  - 「设置 → 文件夹 → 其他」新增「隐藏时同时写入 Windows 系统隐藏属性」可选开关（默认关，底层新增 `set_paths_hidden_attr` 命令）及已隐藏计数 / 「恢复全部隐藏」按钮，并纳入配置备份。
- **升级拖拽到地址栏面包屑的 Windows 11 级反馈**：
  - 命中改用整条地址栏包围盒 + 各级面包屑宽度区间（`.crumb-wrap` 拉满高度），滑过箭头/间距零闪烁；命中面包屑呈现深色半透明胶囊（去掉被 `overflow-x: auto` 裁切的缩放/外描边），跟随命中各级精准弹出 `↗ 移动到 / 复制到 <名称>` 浮窗卡片。
- **解决单张封面模糊：新增封面清晰度档位 + 按张数推荐 + 一键重建缩略图**：
  - 「设置 → 文件夹 → 封面卡片」新增「封面清晰度」5 档（`智能推荐 / 极速 384px / 标准 600px / 高清 800px / 超清 1024px`），智能推荐在单张大图时自动匹配 `800px / 1024px`；下方按 1/2/4 张动态展示建议清晰度，并附「删除原缩略图并按新清晰度更新」一键按钮。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 246 / 246（+23）；Rust 116 / 116（+8，0 warnings）；`npm run i18n:audit` 0 处硬编码。

### 文件夹封面外观丰富化、设置页体验修复、重启封面自动加载与启动图片提速（Wave 55）

- **文件夹封面外观全面增强（设置 → 文件夹）**：
  - 新增「封面图片数量」三档选择（`1 张` 单图铺满 / `2 张` 左右并排 / `4 张` 2×2 拼图），并同步生效于目录封面卡片与主页「最近访问」卡片；选 1 / 2 张时仅请求实际展示图片的缩略图，直接降低解码开销。
  - 新增封面比例（宽屏 16:9 / 标准 / 方形 1:1 / 竖版 3:4）、卡片圆角（`0–24px`）、拼图缝隙（`0–8px`）、显示修改日期、显示大小与项数、悬停微放大开关；所有新字段均纳入配置备份与恢复校验（[settingsBackup.ts](src/lib/settingsBackup.ts)）。
  - 文件夹页按「封面卡片 / 列表与主页 / 其他」分组排版，逻辑清晰。
- **放宽多项布局滑块范围**：卡片宽度 `120–640px`、卡片间距 `0–48px`、列表行高 `22–80px`、主页磁盘卡片 `60–220%`、界面缩放 `70–180%`，设置页 / 顶栏 / 底栏 / `Ctrl+滚轮` 全部口径统一。
- **修复设置页底部卡片截断 & 重塑「广告清理」页**：
  - 修复 `.setting-row:last-child` 吞掉每组最后一张卡片下边框的问题，并为 `.settings-content` 增加底部留白。
  - 重塑「广告清理」页为撑满可用高度的纵向布局：已标记文件名卡片占据剩余空间并在内部滚动（定制 6px 细滚动条，>6 条时提供即时过滤搜索与悬浮红色移除图标），底部「扫描查找」不再留大片空白；索引根目录列表同步取消 168px 限高。
- **修复重启后主页「最近访问」不自动加载封面**：新增后台预热通道 `computeFolderCoversInBackground`（`generation = 0` 不干扰目录代际取消），主页挂载空闲时自动为最近访问文件夹批量补拉封面，失效路径静默跳过不报错。
- **大幅优化冷启动与切目录图片加载速度**：
  - **确定性封面抽样**：`compute_folder_stats_sync` 抽样种子改为仅由「目录路径 + 目录 mtime」派生（移除 `SystemTime::now()` 纳秒），同一文件夹跨重启始终选出同一组封面，直接命中磁盘缩略图缓存，避免每次重启全量重新解码。
  - **统计缓存磁盘持久化**：新增 [folder_stat_store.rs](src-tauri/src/folder_stat_store.rs)，将最多 2048 条文件夹封面/体积缓存异步合并写盘（`<缓存根>/index/folder_stats.json`，启动后台懒加载、4 秒合并写盘、退出前 flush、按目录 mtime 校验）。
  - **并发封面请求 + 虚拟列表即刻拉图**：`requestFolderCovers` 支持 2 批并发且靠前优先；虚拟化列表中的封面 / 画廊卡片 / 列表缩略图改为 `loading="eager"`，并优化封面缩略图请求宽度桶与主页 `384px` 缓存对齐复用。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 223 / 223（+12）；Rust 108 / 108（+12，0 warnings）；`npm run i18n:audit` 0 处硬编码。

### 侧边栏氛围毛玻璃重塑、顶栏精简与灯箱幻灯片顶栏修复（Wave 54）

- **修复灯箱自动放映时未固定顶栏意外缩回**：`LightboxModal.tsx` 中 `setTopBarHot(false)` 收窄为仅在重新打开灯箱（`!isOpen`）时重置，自动放映或手动翻页时鼠标停在顶栏不动不再误缩回；图片顶栏隐藏条件补齐 `!slideshowOpen` 并添加 `onPointerEnter` 兜底，打开幻灯片设置弹层时顶栏保持展开。
- **精简顶栏冗余按钮**：移除 `TopBar.tsx` 中的「新建文件夹」与「快捷键速查」两个按钮（保留右键菜单「新建文件夹」及 `?` 快捷键弹窗）。
- **左侧边栏视觉与布局重塑**：
  - **氛围毛玻璃统一**：`LeftSidebar` 接入画廊 `activeAmbientThumbUrl` 柔和模糊氛围底图与统一磨砂蒙层（与顶栏/底栏共享 `--chrome-bg-alpha`、`data-glass-clear="1"` 全透明与 `data-anim="off"` 规范），告别原先发灰实心白板的割裂感。
  - **超细 6px 自动淡隐滚动条**：定制侧栏滚动条去除粗糙原生上下箭头，默认隐身、悬停侧栏柔和浮现。
  - **更紧凑的驱动器与空间配比**：驱动器区收紧为轻量盘符 + 右对齐剩余空间 + 2.5px 中性低饱和度进度条（高占用才转黄/红，激活项转主题色），上区限高 40% 留出更宽裕的当前文件夹树；快捷访问 / 此电脑 / 最近访问支持计数徽标、平滑旋转箭头及折叠状态持久化（纳入 `uiPrefs.ts`）。
  - **高质感层次与选中态**：当前目录头新增语义图标，过滤框改为通透磨砂胶囊，快捷/驱动器/文件夹选中态统一为通透浮雕高光胶囊 + 左侧 3px 圆角指示条，分隔条改为悬停 2px 细导轨。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 211 / 211（+5）；Rust 96 / 96；`npm run i18n:audit` 0 处硬编码。

### 统一滚轮与键鼠设置入口，消除冲突与过期提示（Wave 53）

- **滚轮行为收口到「设置 → 鼠标」**：移除「操作与拖拽」中与鼠标页冲突的「查看器滚轮行为」下拉（保留 `AppSettings.lightboxWheelMode` 类型与备份兼容）；移除 `LightboxModal` 中视频滚轮被旧 `wheelMode === "navigate"` 反向覆盖的分支，图片「智能缩放 / 翻页」固定按「图上缩放、空白处翻页」执行。
- **消除设置页文案矛盾与隐形覆盖**：移除 `ViewerInputSettings` 底部自相矛盾的旧灰框提示（「未启用的项目沿用默认行为」）；鼠标页资源管理器场景明确说明「鼠标左键」与「操作与拖拽」中单击打开图片 / 文件夹的关系；当资源管理器鼠标左键启用覆盖时，「操作与拖拽」页对应项下方提示并提供一键跳转至「鼠标」设置。
- **同步 `?` 快捷键速查弹窗**：修正灯箱内 `Space`（幻灯片 / 播放暂停）、滚轮、双击的现行默认说明，并补充 `Shift + 右键 → 呼出 Windows 原生右键菜单`。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 206 / 206；Rust 96 / 96；`npm run i18n:audit` 0 处硬编码。

### 复制 / 移动实时速度与字节级进度 + Windows 原生右键菜单（Wave 52）

- **复制 / 移动实时速率与字节级百分比**：
  - Rust `file_ops.rs` 新增 1 MiB 流式分块拷贝 `copy_file_with_progress`，支持传输中途立刻取消并自动清理 `.folio-*` 临时文件（保留原有备份替换与跨盘失败不删源的安全保证）。
  - `ops_queue.rs` 预估源总字节数（250ms 软预算），每 120ms 上报 `bytes_transferred` / `total_bytes` 与 EMA 平滑速率 `speed_bps`；大单文件跨盘复制/移动不再卡在 `0%`，而是平滑爬升并防止触发卡死看门狗。
  - 右下角 [OperationQueue.tsx](src/components/OperationQueue.tsx) 实时展示「速率 · 百分比」（如 `128.4 MB/s · 42%`），卡片微调加宽至 `316px` 保持单行紧凑对齐。
- **Windows 原生右键菜单 + `Shift+右键` 直呼**：
  - 新增 [shell_menu.rs](src-tauri/src/shell_menu.rs)，在独立 STA 线程通过 `IShellFolder::GetUIObjectOf(IID_IContextMenu)` + `IContextMenu2/3` 消息转发 + `TrackPopupMenuEx` 在鼠标处弹出原生资源管理器右键菜单，完整支持 7-Zip / Bandizip / WinRAR 级联子菜单与图标、属性、Defender，并支持同目录多选批量操作。
  - 条目 / 文件夹 / 空白处右键菜单均新增「Windows 原生右键菜单」（提示 `Shift+右键`）；在任意文件、多选压缩包、文件夹或空白处按住 `Shift + 右键` 可直接呼出原生菜单，执行命令后自动失效统计缓存并刷新目录。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 206 / 206（+3）；Rust 96 / 96（+11，0 warnings）；`npm run i18n:audit` 0 处硬编码。

### 搜索历史后退恢复、并行提速与键鼠映射全面修复（Wave 51）

- **搜索历史支持后退 / 前进与 0ms 秒回**：`TabHistoryEntry` 新增 `searchQuery` 字段；搜索后点进子文件夹，点击「后退」优先回到刚才的搜索结果页（命中搜索结果缓存直接秒开再静默校验），再点一次后退回到原普通目录；移除与后退竞态的 `lastLocationRef` 清空副作用。
- **搜索提速与交互细节**：
  - Rust `list_directory_recursive` 改为 4 线程工作窃取并行遍历，并新增零分配 `QueryMatcher`（纯中文与纯 ASCII 关键词不再对海量文件名逐条 `to_lowercase()` 分配内存）。
  - 顶栏搜索框接入中文输入法（IME）合成保护，拼拼音期间不提前触发整盘扫描；防抖缩短为 150ms。
  - 修复搜索结果中的文件夹卡片因 `cur.recursive` 拦截而一直停在「计算大小中…」且不加载封面的问题。
- **设置页键鼠映射全面修复**：
  - 补全真实默认操作显示：图片查看器默认展示 `右键 → 右键菜单`、`滚轮 → 智能缩放 / 翻页` 及 `R/0/1/Tab/Space/Delete/Esc`；视频播放器补齐 `右键 → 右键菜单` 及 `0/Tab/Delete/Esc`。
  - 修复「改了不生效」：修改鼠标动作下拉或录制新键时自动勾选启用；停用 / 设为「无操作」时真正禁用，不再悄悄回落到内置硬编码行为。
  - 接通视频播放器全部 6 项鼠标映射（含 `VideoPlayer` 画面左键单击 / 双击回调、右键菜单、中键与指针锚点滚轮缩放）；键盘 / 鼠标页均新增「恢复当前场景默认」按钮；新增 v1→v2 一次性配置迁移（自动启用旧配置中已改动作但未勾选的鼠标项）。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 203 / 203（+21）；Rust 85 / 85（+3）；`npm run i18n:audit` 0 处硬编码。

### 架构瘦身与分散偏好收口（Wave 50）

- **集中收口分散 UI `localStorage` 偏好**：新增 [uiPrefs.ts](src/state/uiPrefs.ts)，统一管理 `HomeView` / `VideoPlayer` / `LightboxModal` / `SettingsModal` 中原有的 8 个散落键（保持原有键名与序列化格式不变，带范围夹紧与异常容错），界面组件内零直接 `localStorage` 调用；新增 22 条单测（`uiPrefs.test.ts`）。
- **`SettingsModal.tsx` 清理与拆分**（2,401 → 1,432 行，−969 行）：删除残留的 231 行 `{false && ...}` 死代码及 15 个无用导入；抽出 [AppearanceSettingsTab.tsx](src/components/settings/AppearanceSettingsTab.tsx)（外观页）与 [CacheSettingsTab.tsx](src/components/settings/CacheSettingsTab.tsx)（缓存与配置备份页）。
- **`RightPane.tsx` 拆分**（2,469 → 1,850 行，−619 行）：抽出独立卡片组件 [MediaTile.tsx](src/components/MediaTile.tsx)（含 GIF 悬停动图预览）与拖拽框选 / 边缘自动滚动 Hook [useMarqueeSelection.ts](src/hooks/useMarqueeSelection.ts)。
- **`useExplorerStore.ts` 拆分**（1,976 → 1,655 行，−321 行）：抽出文件操作队列 Hook [useOperationQueue.ts](src/state/useOperationQueue.ts) 与文件夹统计 Hook [useFolderStats.ts](src/state/useFolderStats.ts)（对外 store 接口保持不变）；`dropStaleFolderStats` 补充正反斜杠归一化，新增 7 条单测（`folderStatsInvalidation.test.ts`）。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 182 / 182（+29）；Rust 82 / 82；`npm run i18n:audit` 0 处硬编码。

### 后端关键字搜索下沉 + 文件夹统计 LRU 缓存（Wave 49）

- **Rust 后端关键字搜索下沉**：`list_directory_recursive` 新增可选 `query` 参数并在 `DirectoryListing` 回传 `query`。过滤提前到读取文件 `metadata()` 之前执行，不命中的文件不再做系统调用，且目录名命中时整目录短路；大目录不再因前 2 万条非匹配文件提前截断而漏搜，带关键字扫描访问上限 25 万条。
- **独立搜索取消序号**：引入 `RECURSIVE_SEARCH_SEQ`，连续输入新关键字时立即中止旧递归扫描，同时保持缩略图 `generation` 不变，避免画廊闪白。
- **前端 0ms 本地收窄 + 防重竞态**：新增纯函数 [searchScope.ts](src/lib/searchScope.ts)，在结果未截断且新关键字是旧关键字的细化时直接 0ms 前端过滤，不再打后端；结果截断后细化、退格/换词、或类型筛选下清空关键字时才精准触发后端重扫；`useExplorerStore` 追踪在途请求避免切标签/刷新与防抖守卫互相取消。
- **文件夹统计缓存改为 O(1) 均摊 LRU**：`FolderStatCache` 替换原「超 2000 条直接 `clear()`」的 `HashMap`，容量 2048，满时仅淘汰最久未用条目，并统一 Windows 路径大小写与斜杠归一化；`list_directory` 回填体积时跳过 `covers_only` 占位缓存。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 153 / 153（+21）；Rust 82 / 82（+8）；`npm run i18n:audit` 0 处硬编码。

### 输入映射统一、配置备份补全与文件夹统计去重（Wave 48）

- **全视图统一资源管理器鼠标映射**：列表行、文件夹详情行、封面卡片、紧凑文件夹与紧凑文件卡全部接入统一鼠标处理器，不再仅对媒体缩略图生效；同时修复中键 / 右键触发 `newTab` 时误把非文件夹文件路径当目录打开的问题，并保留「单击打开文件夹」模式下的双击防重复导航守卫。
- **消除资源管理器快捷键双轨冲突**：移除 `App.tsx` 中与 Explorer 映射表重复的硬编码快捷键分支，并将 `Shift+Delete` 永久删除纳入 `delete` 绑定逻辑（改绑或停用后不再漏网触发）。
- **键鼠配置缓存与备份恢复**：`viewerInput.ts` 增加按场景内存缓存（避免每次按键 / 点击重复 `JSON.parse`），`settingsBackup.ts` 与磁盘自动镜像新增 `viewerInput` 字段（向后兼容旧备份），支持导入 / 导出 / 重置同步三套场景键鼠映射；新增 20 条前端单测（`viewerInput.test.ts` 17 条 + `settingsBackup.test.ts` 3 条）。
- **大目录统计去重与彻底中止**：合并 `RightPane` 两个无依赖数组的可见区 `useEffect`，按可见行区间触发；开启「计算文件夹大小」时直接单次请求完整统计，不再并发连扫封面与体积两遍；切换目录时 `requestFolderCovers` / `requestFolderSizes` 立刻 `break` 中止剩余批次并清空在途集合。
- **缓存失效与多标签搜索完善**：`invalidateFolderStats` 改为全祖先链且大小写不敏感匹配，并补齐重命名、批量重命名、新建文件夹、撤销与外部文件监听（`folio-fs-change`）失效钩子；`duplicateTab` / `closeTab` / `closeOtherTabs` / `closeTabsToRight` 切回带搜索词的标签时直接按递归加载，消除 220ms 空列表闪烁。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 132 / 132；Rust 74 / 74；`npm run i18n:audit` 0 处硬编码。

### 文件夹卡片右下角显示文件夹大小（Wave 47）

- 封面卡片底部改为两栏：左侧日期，右侧「大小 · 条目数」（如 `1.2 GB · 30 项`），长日期自动省略、大小固定显示。
- 大目录（> 150 个文件夹，如 281 个相册）不再整体统计，改为**按可视区域逐批补算**体积 / 条目数：卡片进入视野就排队计算（每批 8 个），算完立刻填到右下角，滚动到哪里补到哪里。
- 只在开启「计算文件夹大小」且非远程目录时补算；未算好显示「计算大小中…」，不会阻塞封面加载。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 112 / 112；Rust 74 / 74；`npm run i18n:audit` 0 处硬编码。
  打包后实测：160 个文件夹的目录（超过整目录统计上限）打开 1.5s 内可见卡片已显示 `28.5 KB · 1 项`，日期在左、大小在右。

### 搜索稳定在递归结果 + 搜索框占位精简（Wave 46）

- **修复搜索结果消失**：任何一次列表刷新（文件监听、F5、操作完成、切换标签、切回「全部」）把列表换回普通目录后，只要搜索词还在，就自动重新拉取「当前目录 + 子文件夹」的递归结果；此前刷新会把递归列表覆盖成普通列表，导致子文件夹里的内容又搜不到、显示「没有匹配的文件」。
- 清空搜索时只有「全部」模式才切回普通列表；类型筛选（图片 / 视频等）保持自身的递归结果，不会被强制改回「全部」。
- `refreshAll` / `switchTab` / `changeTypeFilter` 在搜索词存在时直接按递归加载，减少一次闪烁。
- 搜索框占位文本精简为「搜索」，完整说明（搜索当前目录及子文件夹内的文件与文件夹）移到悬停提示与无障碍标签。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 112 / 112；Rust 74 / 74；`npm run i18n:audit` 0 处硬编码。
  打包后实测：`C:\Windows` 根目录 35 项 → 输入 `notepad` 返回 5 项子目录结果，按 F5 后仍为 5 项；清空后回到 35 项；测试目录中搜索 `alpha` 命中子目录文件，切「图片」筛选仍为 1 项，清空搜索后保持 3 张图片（未被改回「全部」），切回「全部」恢复 2 项。

### 删除后文件夹卡片封面破图修复（Wave 45）

- **后端统计缓存按祖先链失效**：删除 / 移走子目录深处的文件后，除了直接父目录，所有上级目录的文件夹统计缓存也一并失效，外层卡片的递归抽样封面会重新扫描，不再引用已删除的图片。
- **前端统计同步失效**：删除 / 移动 / 复制成功后，主动丢弃受影响文件夹及其上级的 `folderStats`（体积、条目数、封面），可见卡片立刻重新请求，不受「仅封面」缓存影响。
- **破图兜底**：封面拼图某张加载失败时直接隐藏该格，即使文件被外部删除也不会出现浏览器破图标。
- 新增 Rust 单测 `invalidate_folder_stats_removes_all_ancestors`。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 112 / 112；Rust 74 / 74；`npm run i18n:audit` 0 处硬编码。
  打包后实测：卡片初始「85.5 KB · 3 格封面」，进入子目录删除全部图片后返回，卡片变为「0 B · 1 项」且显示空文件夹图标，封面 0 格、无破图。

### 文件夹卡片条目数、顶栏递归搜索与搜索随目录清空（Wave 44）

- **文件夹卡片「N 项」改为直接子项数**：`FolderStat` 新增 `entry_count`（对根目录做一次 `read_dir` 精确统计，跳过隐藏 / 系统项与 `$RECYCLE.BIN` 等临时目录），与进入该文件夹后状态栏的条目数一致；体积仍为递归大小。
- **顶栏搜索支持子文件夹**：输入关键字后自动切换为「当前目录 + 所有子目录」的递归结果（220ms 防抖、保留缩略图代际不闪白），清空搜索恢复普通列表；递归结果里同时包含子文件夹本身，搜文件夹名也能命中；仍受「递归筛选最大扫描文件数」上限保护。
- **搜索词跟随目录**：切换目录（地址栏 / 前进后退 / 侧栏预览）自动清空搜索框，不再把上一个目录的关键字带到别的磁盘。
- 搜索框占位文案改为「搜索当前目录及子文件夹…」。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 112 / 112；Rust 73 / 73；`npm run i18n:audit` 0 处硬编码。
  打包后实测：`album_c`（2 个子文件夹、4 张图）卡片显示「114 KB · 2 项」；在根目录搜 `needle` 命中 `album_b/nested/deep_needle.png`（筛选后 1 项）；搜 `album_b` 返回文件夹 `album_b`、`nested` 与其下文件；清空搜索恢复普通列表；带搜索词跳到 `C:\Windows` 后搜索框为空且显示新目录内容。

### GIF 缩略图悬停播放（Wave 43）

- 资源管理器网格 / 等高视图里，鼠标悬停到 GIF 卡片上 140ms 后，在原缩略图上层加载并播放 **原图动画**（`asset://` 直读文件），移开立即卸载停止解码。
- 仅 GIF 触发：图片、视频与文件夹不受影响；悬停浮层、勾选按钮、选中底色都在动画层之上，不遮挡操作。
- 悬停延迟避免鼠标快速划过时批量加载大 GIF；离开即释放，不会让 13MB 级动图常驻内存。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 112 / 112；Rust 73 / 73；`npm run i18n:audit` 0 处硬编码。
  打包后实测：未悬停时页面无 `.tile-gif-preview`；悬停后出现预览层，`src` 指向原始 `anim_1.gif`，`naturalWidth = 662`、铺满 588×333 卡片；移开后预览节点移除，再次悬停重新出现。

### 右键菜单层级、复制到与视频「播放下一个」（Wave 42）

- **右键菜单优先级**：`.context-menu` / `.context-submenu` 的 `z-index` 由 `50 / 60` 提升到 `70`，高于右下角操作进度卡（59）与 Toast（60），删除进行中弹出菜单不会再被进度卡盖住。
- **新增「复制到」**：资源管理器条目 / 空白处右键菜单在「移动到」上方增加「复制到」，与「移动到」共用「★ 固定目标 + 最近目标 + 选择目标文件夹…」子菜单结构，走 `performCopy`。
- **视频「播放结束后 → 播放下一个」改为按当前列表取下一个视频**：
  - 只在当前文件夹（或筛选后的结果列表）里向后找视频，跳过图片与文件夹。
  - 已经是最后一个视频时保持最后一帧暂停：不循环、不跳回第一个、也不切到同级文件夹。
  - WebView2 的 `onEnded` 与 libmpv 的 EOF 两条路径都改为新逻辑。
- 新增 `src/lib/viewerNav.ts`（`findNextVideoIndex`）与 4 条单测。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 112 / 112；Rust 73 / 73；`npm run i18n:audit` 0 处硬编码。
  打包后实测：菜单 `z-index = 70`，顺序为「复制 / 剪切 / 复制到 / 移动到」，「复制到」子菜单同样为 70 并列出固定/最近目标；单视频文件夹播放结束后 `currentTime` 停在 `10.03`（=时长）、`paused=true`、仍停留在 `1 / 1`；双视频时 `1 / 2 → 2 / 2` 自动切到 `two.mp4` 并播完停在最后一帧。

### 拖拽框选限制在内容范围内（Wave 41）

- 选框端点按内容尺寸收敛：指针拖出窗口 / 拖过列表末尾之后，选框最多贴到内容右下边缘，不再无限变长；向上、向左拖出窗口同样停在内容起点。
- 自动滚动到列表末尾后选框停止增长，选中集合保持稳定。
- 新增 `clampMarqueePoint` 与 4 条单测。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 108 / 108；Rust 73 / 73；`npm run i18n:audit` 0 处硬编码。
  打包后实测：指针拖到 `clientY=3000` 再拖到 `9000`，选框底边始终停在内容底部（`top + height = 8952 = scrollHeight`），不再随指针继续变长。

### 资源管理器拖拽框选自动滚动与健壮性修复（Wave 40）

- **拖到上下边缘自动滚动**：拖拽框选时指针进入上下 64px 边缘区域，列表按比例自动滚动（越靠边越快，120–2000 px/s），松手或指针移回中间立即停止。
- **滚动中持续框选**：拖拽期间保持 rAF 循环，滚动后新挂载的虚拟列表条目会被补充测量并自动纳入选框，不再出现「滚过去了但没选中」。
- **坐标实时化**：选框与命中判定每帧读取真实 `scrollLeft / scrollTop`，滚轮或自动滚动时选框不再漂移。
- **加选基准修正**：Ctrl / Shift 加选基准改为按下瞬间的选中快照，修复框选缩小或来回拖动时「只能越选越多、无法取消」的问题。
- **点滚动条不再清空选中**：排除滚动条区域后，拖动滚动条不会再被当成一次空白点击。
- **性能**：选框改为直接写 DOM 样式（不再每帧 React 重渲染整页）；选中集合无变化时不写回 store；条目矩形按路径缓存，滚动时只测量新出现的节点。
- **健壮性**：拖拽中超时释放指针、Esc、窗口失焦、右键 / 中键按下都会安全收尾；多指同时按下时按 `pointerId` 隔离，不会互抢状态。
- 拖拽期间禁用文本选择，并将框选命中计算抽到 `src/lib/marquee.ts` 便于单测。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 104 / 104（新增 10 条框选命中 / 滚动速度用例）；Rust 73 / 73；`npm run i18n:audit` 0 处硬编码。
  打包后用 WebView2 实测：拖到列表底边按住不动，`scrollTop` 依次 0 → 1637 → 3263 → 7033 且选框同步变长；选框从大拖小选中数 6 → 1；Ctrl 加选缩小时能取消；点击滚动条不再清空已选；Esc 关闭选框并保留选中。

### 右下角操作进度卡下移与简化（Wave 39）

- 操作进度卡从 `bottom: 96px` 下移到 `36px`，宽度 `300px → 260px`，贴近状态栏上方。
- 简化为单行：小图标 + 「删除 1 项」+ 状态文字 + 关闭按钮；去掉了绿色边框、独立进度槽和「已完成 · 成功 1」副行。
- 运行中仍在底部显示 2px 细进度线；完成/取消/失败只用一行状态表示。
- 卡片存在时，Toast 与「回到顶部」按钮自动上移，避免遮挡。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 94 / 94；Rust 73 / 73。

### 三套输入执行层接入（第二步，Wave 38）

- **资源管理器**：
  - 键盘映射接入：打开、重命名、删除、上一级、刷新、后退/前进、新建/关闭标签；改键或停用后旧默认键不再触发。
  - 鼠标映射接入：左键（选中/打开/无操作）、双击（打开/选中/无操作）、中键（新标签/打开/选中）、右键（菜单/打开/新标签/无操作）。
  - 滚轮保留列表滚动；映射中的「滚动」即默认行为。
- **视频播放器**：
  - 键盘映射接入：播放/暂停、快退、快进、音量 +/-；默认键位仍走原有长按倍速逻辑，自定义键位单独执行。
  - 鼠标映射接入：滚轮缩放、双击最大化；左键播放/暂停沿用播放器原行为。
- **图片查看器**：原有映射保持不变。
- 三个场景的映射仍独立保存，设置页底部状态改为「该场景已接入」。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 94 / 94；Rust 73 / 73。

### 三套独立输入配置（第一步，Wave 37）

- 键盘 / 鼠标页新增「资源管理器 / 视频播放器 / 图片查看器」三个场景标签，分别独立保存。
- 资源管理器默认键位：Enter 打开、F2 重命名、Delete 删除、Backspace 上一级、F5 刷新、Alt+←/→ 后退/前进、Ctrl+T/W 新建/关闭标签；鼠标默认单击选中、双击打开、中键新标签、右键菜单、滚轮滚动。
- 视频播放器默认键位：Space 播放/暂停、←/→ 快退/快进、↑/↓ 音量；鼠标默认单击播放/暂停、双击最大化、滚轮缩放。
- 图片查看器沿用现有完整映射并即时生效；资源管理器 / 视频播放器的映射当前只完成独立保存与界面，执行层下一步接入（界面内已标注）。
- 鼠标表改为固定三列（启用 / 鼠标操作 / 动作），修复右侧多余空列。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 94 / 94；Rust 73 / 73。

### 灯箱连续翻页、查看器键盘 / 鼠标映射与地址栏拖放提示（Wave 36）

- **灯箱左右翻页键保持可见**：翻页后不再因鼠标未移动而清空 `navSide`，可以连续点击右/左箭头快速翻页。
- **键盘 / 鼠标设置改为映射表**：
  - 键盘页支持启用/停用、点击快捷键后直接按键改绑、切换操作、添加 / 修改 / 删除；默认仍为 Left / Right / Up / Down / Num4 / Num6。
  - 命令选择改为直观的中文操作名（下一页、放大、适配窗口等），右侧「说明」列用一句话说明用途，不再显示 CMD_PAGE_NEXT 之类的代码；鼠标页也移除了代码列。
  - 鼠标页支持左键 / 双击 / 中键 / 右键 / 滚轮上 / 滚轮下 → 查看器动作的映射和启用开关；未启用时沿用原有行为。
  - 映射即时保存到本地并通知已打开的灯箱生效；键盘仅作用于图片查看器，视频保留原有快进/音量键。
- **地址栏拖放目标更明显**：拖动文件/文件夹经过地址栏面包屑时，目标项显示强调底色、描边、光晕与 1.06 倍放大，并保留悬浮提示；同时兼容 Tauri 物理/逻辑像素两种落点坐标。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 94 / 94；Rust 73 / 73。

### 筛选结果右键「打开所在文件夹」（Wave 35）

- 递归筛选 / 类型筛选后，如果条目实际来自子目录，右键菜单新增「打开所在文件夹」，直接在当前标签页进入该条目所在目录。
- 条目本身就在当前目录时不重复显示该入口；侧边栏文件夹菜单不受影响。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 94 / 94；Rust 73 / 73。

### 删除提示、键盘 / 鼠标设置、幻灯片与视频结束行为（Wave 33）

- **删除操作不再双弹窗**：队列删除完成后只保留操作进度卡（不再额外弹成功 Toast），进度卡停留 6s → 2.2s；普通 Toast 停留 4.2s → 3s。
- **底栏缩放滑块圆点跟随透明度**：`statusbar` 内滑块的 thumb 使用 `--chrome-text-opacity`，与「顶栏 / 底栏字体不透明度」同步。
- **图片查看器 ↑ / ↓ 缩放**：上键放大、下键缩小，沿用跨越 100% 时先停一档的逻辑。
- **设置新增「键盘」「鼠标」页**：
  - 键盘页按导航 / 浏览 / 文件 / 灯箱分组整理全部现有快捷键，显示键帽与说明。
  - 鼠标页提供单击看图、文件夹打开方式、滚轮行为、末张行为、缩放锚点与拖出行为等设置。
- **图片查看器幻灯片放映**：顶栏新增幻灯片按钮，可选 1–9 秒间隔、循环、随机、进度条，开始 / 停止；进度条按间隔在底部走完。
- **视频播放结束行为**：视频设置新增「循环播放 / 播放下一个 / 播放后暂停」，WebView2 与 libmpv 都生效；播放器循环按钮同步该设置。
- **视频缩略图格式胶囊悬停上移**：文件大小恢复右对齐；鼠标移入时 `MP4 / MOV` 胶囊用 180ms 动画升到文件大小上方，右边缘与大小对齐。
- **搜索框失焦改为全局捕获**：不再只监听顶栏，点击标签栏、顶栏拖动区、内容区等任何非搜索框区域都会立即 `blur`。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 93 / 93；Rust 73 / 73。

### 抽屉点击外部关闭、视频旋转与顶栏搜索失焦（Wave 32）

- **灯箱滤镜 / 视频设置抽屉支持点击外部关闭**：抽屉打开时在画布上铺一层透明遮罩，点击图片、视频画面或空白处立即关闭；顶栏仍可正常操作。
- **竖屏视频缩略图按元数据旋转**：
  - 自行解析 MP4 / MOV 的 `moov/trak/tkhd` 旋转矩阵（0 / 90 / 180 / 270°），Shell 属性 `System.Video.Orientation` 作为兜底。
  - Windows Shell 缩略图只在 90°/270° 输出仍为横图时补转，避免已旋转的 Shell 结果被二次旋转；Media Foundation 自定义截帧始终按元数据旋转。
- **视频缩略图悬停条让出格式角标**：视频卡片右下角有 `MP4 / MOV` 胶囊时，文件名条右侧的文件大小自动左移 62px，不再与格式角标重叠。
- **顶栏搜索框自动失焦**：搜索框聚焦后点击顶栏其他按钮 / 空白区域会主动 `blur`，不再保持展开的聚焦边框；点击页面正文原本就会失焦。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 92 / 92；Rust 73 / 73，新增旋转单测与旋转 MP4 样本验证。

### 滤镜 / 侧栏按钮去底色与灯箱顶栏精简（Wave 31）

- **顶栏「图像滤镜」改名「滤镜」**：不再因为已应用滤镜 / 面板打开而常驻白色胶囊，只在弹出面板打开时显示与「排序」一致的打开态。
- **左侧栏折叠按钮去除浅色底**：展开 / 收起只通过图标区分，不再使用 `active-tint` 背景，和旁边前进 / 后退按钮一致。
- **灯箱顶栏**：
  - 滤镜按钮只在设置面板实际打开时显示打开态，不再因已应用滤镜常驻深色 / 白色底。
  - 用 Tab 在顶栏按钮间移动时不再绘制紫色焦点框。
  - 移除图片 / 视频顶栏的勾选按钮。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest 92 / 92；Rust 70 / 70。

### 100% 缩放档位、灯箱最小化与右键菜单精简（Wave 30）

- **图片缩放跨越 100% 时先停一档**：适配窗口后若实际显示为 96%，滚轮放大不会直接跳到 110%，而是先停在真实像素 1:1（100%），下一格再继续放大；从 110% 缩小时同样先回到 100%，避免视觉上跳过原始尺寸。
- **灯箱顶栏新增最小化按钮**：图片查看器与视频播放器共用同一套窗口控制，最小化 / 最大化 / 还原 / 关闭图标与主窗口 TabBar 统一为 `Minus / Square / Copy / X` 线性图标。
- **右键菜单精简**：
  - 资源管理器条目菜单移除「打开 / 预览」「使用系统默认程序打开」「复制到」「新建文件夹并移入…」「永久删除」；新增「复制文件（夹）名」，多选时按行复制全部名称，侧边栏文件夹菜单也提供该入口。
  - 视频播放器菜单移除「继续播放 / 暂停」「勾选当前视频」「关闭播放器」。
  - 图片查看器菜单移除「勾选当前图片」「放大」「缩小」「关闭查看器」。
- **顶栏留白与筛选输入框**：标签页与「新建标签页」按钮之间增加 8px 间距；「筛选当前目录」输入框默认宽度 132 → 152px、聚焦 192 → 210px，并收紧内边距，避免占位文字被裁切。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest **92 / 92**；Rust 70 / 70。

### 首帧自动播放、缩略图文件大小与视频截帧时间（Wave 29）

- **修复启动后第一个视频不自动播放**：`VideoPlayer` 在视频切换后保留 15 秒、每 250ms 一次的自动播放对账窗口，即使 `loadedmetadata/loadeddata` 早于 React 监听或首次冷启动解码较慢，也会在画面可用后自动 `play()`；用户主动暂停或浏览器拒绝自动播放（`NotAllowedError`）后立即停止重试，不会和用户抢控制。
- **放宽首帧停滞判定**：WebView2 视频的「无画面」判定从 2.5 秒延长到 8 秒，避免机械盘 / 大文件首次解码被过早暂停；数据到达后仍会自动恢复播放。
- **悬停文件名条新增文件大小**：文件夹页图片 / 视频的悬停浮层改为左侧文件名、右侧文件大小；常驻文件名模式（显示文件名）同样在右侧显示大小，长文件名自动省略。
- **新增「视频缩略图截取时间」设置**：设置 → 文件夹可选择「自动（系统推荐）」、0 / 1 / 3 / 5 / 10 / 30 秒、1 / 5 分钟。
  - 自动模式继续使用 Windows Shell 推荐帧，零额外开销。
  - 指定时间使用 Media Foundation SourceReader 在目标位置解码一帧（RGB32 → fast_image_resize），编码不支持或 MF 不可用时自动回退系统推荐帧。
  - 截帧时间参与缩略图缓存 key（`vt` 参数），同一视频不同时间互不覆盖；首次取帧需解码一次，之后命中内存 / 磁盘缓存。并发仍受视频缩略图信号量限制，不会无限占满 CPU。
  - 设置已纳入配置导入 / 导出与旧配置迁移（非法值回退自动）。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest **91 / 91**；Rust `cargo test` **70 / 70**；新增视频截帧 / 缓存 key / 备份往返测试。

### 缩略图写队列、视频状态下沉、右键键盘导航与全量 i18n（Wave 28）

- **缩略图落盘改为有界低优先级队列**：
  - 新增固定 2 个写盘 worker + 256 容量有界队列，替换原先「每张新缩略图各 `spawn_blocking` 一次」的写法；慢盘 / 机械盘一次加载几千张时，不再堆积大量持有图片字节的待写任务。
  - 队列满时直接丢弃落盘（缩略图可从原图重建），内存缓存与 HTTP 200 不受影响；`pending / completed / dropped / capacity` 通过 `get_thumbnail_write_stats` 暴露给诊断。
  - 缓存清空 / 迁移时推进写入 epoch，已排队的旧目录写入会被 worker 丢弃；临时文件名加入全局序号，避免并发写同一 key 时互相覆盖，rename 失败会清理临时文件。
- **视频缩放 / 平移状态下沉到 `VideoPlayer`**：
  - 缩放与平移不再放在 `LightboxModal`，拖拽时只更新 `VideoPlayer` 内部 ref 并直接写 `<video>` 的 `style.transform` / `style.filter`（`requestAnimationFrame` 合并指针增量），不再让顶栏、胶片条、HUD、按钮参与每个 `pointermove` 的 React 协调，也不会在切换滤镜时被 React 清空视图样式。
  - 父级只在缩放百分比变化时更新 HUD；`VideoPlayerHandle` 暴露 `zoomBy / resetView / getZoom / syncMpv`，滚轮、快捷键 `0`、双击复原与 libmpv `video-zoom / video-pan-x/y` 同步全部经由同一入口。
  - libmpv 文件加载完成后由播放器把当前视图重新同步到原生层，保持 RTX VSR / HDR 直通路径不变；低分辨率铺满、400% 上限与鼠标锚点行为保持不变。
- **自定义右键菜单支持完整键盘导航**：
  - 打开即聚焦第一项，方向键上下循环、Home / End 跳首尾、Enter / Space 执行、ArrowRight 展开子菜单并把焦点送入第一项、ArrowLeft 收起子菜单并回到父项、Esc 逐级关闭、Tab 关闭菜单。
  - 关闭后把焦点归还给打开菜单前的元素；点击外部关闭时不再抢焦点。菜单项补齐 `role="menu" / "menuitem" / separator`、`aria-haspopup` 与 `aria-expanded`，并新增 `:focus-visible` 内描边样式（灯箱深色菜单单独适配）。
- **i18n 硬编码中文清理（界面可见文案 0 处残留）**：
  - 设置页、灯箱、顶栏、右键菜单、右侧面板、标签页、侧边栏、搜索、标签 / 重命名 / 删除确认、广告扫描、重复项、视频设置、图像滤镜、快捷键速查、Toast、操作队列、错误边界、备份解析与 API 对话框全部接入 `t()`；新增数百条中英词条并保持占位符一致。
  - 驱动器标签与顶 / 底栏字色模式从硬编码文案改为 `MessageKey` 映射；`settingsBackup`、`layout`、`api` 等非组件模块直接使用全局 `t()`，语言切换后下一次渲染 / 调用即生效。
  - 新增 `npm run i18n:audit`（`scripts/i18n-audit.mjs`）：基于 TypeScript AST 扫描 JSX 文本、UI 字符串属性、常见 UI 字段与提示调用，当前基线为 **0 处**，后续新增硬编码会直接失败。
- **验证**：`npx tsc --noEmit` 0 错误；Vitest **90 / 90**；Rust `cargo test` **67 / 67**（新增 3 项缩略图写队列测试）；`npm run i18n:audit` 0 处。

### P0 数据安全：跨盘移动、缓存迁移与索引原子写（Wave 27）

- **跨盘移动不再静默丢数据**：
  - 只有真正的 `ERROR_NOT_SAME_DEVICE`（Windows 17 / POSIX EXDEV）才降级为复制；权限不足、文件占用等错误直接失败，不再误走跨盘流程。
  - 源目录包含目录联接 / 符号链接时明确报错并中止，源保持不变，不再出现「联接被跳过、源目录却被删除」。
  - 跨盘移动统一走「目标盘临时路径复制 → 原子替换 → 最后清源」；复制失败清理临时目录，源不动；清源失败时保留源与已发布目标，并如实报错。
  - 普通复制也统一改为「临时路径 → 替换」，失败不会在目标留下半成品目录；目标存在时先备份再替换。
  - 目标不存在时仍优先直接 `rename`，同盘移动保持原子性，避免进程中断后源数据停在 `.folio-mv-*` 临时名上。
- **缓存迁移改为「先复制、后写配置、成功再清旧」**：
  - 迁移先完整复制旧缓存，配置写入成功后才切换内存状态并清理旧缓存；复制失败或配置写入失败时旧缓存与旧配置保持完整。
  - 目标已有同名文件时保留目标（避免旧缓存覆盖新位置数据），复制可幂等续跑；迁移范围补充 `mpv-shaders`。
  - 旧缓存清理只删除已知子目录，保留用户放在缓存根下的其它文件。
- **索引落盘改为原子写**：
  - 同目录临时文件 → `flush + sync_all` → `rename` 替换旧索引；写入/序列化失败时旧索引保持不变，临时文件清理。
  - 新增 `persisted` 进度字段；内存索引已可用但磁盘写入失败时，前端提示「索引已建立，但写入磁盘失败；重启后可能需要重建索引」。
- **失败场景测试**（Rust 58 → 64）：新增跨盘错误分类、目录联接复制失败且源/目标不被破坏、缓存复制失败源保留、配置写入失败旧缓存保留、缓存复制幂等/目标优先、索引原子替换与失败保留旧目标等测试。

### 视频滚轮缩放与缩放百分比 HUD（Wave 26）

- **视频查看器支持上下滚轮缩放**：默认「智能」与「始终缩放」模式下，滚轮在视频画面上即可按 1.00×–4.00× 缩放；「始终翻页」模式仍保留上下滚轮切换上一个 / 下一个视频。WebView2 通过 CSS `scale()` 组合旋转 / 镜像；libmpv 新增轻量 `mpv_set_view_transform` 命令，仅调整 `video-zoom` 与 `video-pan-x/y`，不重设滤镜、RTX VSR / HDR，避免滚轮缩放造成重复重滤镜。切换视频或按 `0` 自动回到 100%。
- **视频缩放跟随鼠标指针并支持拖拽平移**：滚轮以指针所在位置为锚点缩放；放大后按住鼠标左键拖动即可像图片查看器一样平移画面，拖拽会自动限制在画面边界内，拖拽结束不会误触发单击播放 / 暂停。WebView2 使用 CSS 平移，libmpv 同步 `video-pan-x/y` 并保持 RTX 直通路径。
- **修复首次打开视频一直显示「正在加载视频…」**：缓存命中时 `<video>` 的 `loadeddata / playing` 可能早于 React 监听挂载，新增 `readyState` 对账兜底，首帧已就绪即收起加载层，不影响后续正常事件。
- **视频双击复原与高倍率性能**：放大后双击视频画面恢复 100%；拖拽平移改用 `requestAnimationFrame` 合并指针增量，减少高倍率下的重渲染与 IPC；视频缩放上限统一为 400%，规避 4× 以上 WebView2 合成 / 高倍率采样造成的卡顿。
- **低分辨率视频铺满窗口**：WebView2 的 `<video>` 改为全屏 `object-fit: contain`，小尺寸视频（如 640×360、320×240）也会等比放大到窗口可用区域，不再以原始小窗口显示；控制条随之全宽。缩放 / 拖拽的锚点与边界按「视频像素等比适配后的内容尺寸」计算，低分辨率与高分辨率视频行为一致；竖屏裁切逻辑保持原样。
- **左上角缩放百分比 HUD**：图片查看器与视频查看器在滚轮 / 按钮缩放时于左上角显示当前百分比，1.4 秒内短暂点亮；离开适配比例后持续显示，按 `0` 回到适配 / 100% 后淡出。与 `Tab` 详细信息 HUD 互斥，避免同一位置重叠；同时更新快捷键速查。

### 设置「关于」页与多选广告标记修复（Wave 25）

- **设置新增「关于」页**：在设置导航末尾新增「关于」，打开时对话框自动扩展为 `min(1040px, 96vw)` 的宽版布局，信息参考产品介绍页重新组织：
  - **品牌主卡**：Folio 图标、版本胶囊、桌面窗口 / 独立 EXE / 本地优先标签、产品简介，以及「已索引条目 / 已接入目录 / 当前版本 / 完全免费」四项实时数据（索引与目录数量来自当前会话，版本来自 Rust 诊断）。
  - **作者卡**：头像、独立开发者身份、个人简介与 B 站主页直达按钮。
  - **支持作者**：暖色渐变卡片、赞赏码预览、高清赞赏码弹层（原生嵌套 `<dialog>`，支持 Esc / 点击外部关闭）与「浏览器打开」高清原图链接，并保留「自动只读 / 本地优先 / 手动可控 / 修改可回退」能力标签。
  - **版本与诊断**：原「缓存与数据」页的「关于与诊断」整体迁入，保留版本、程序 / 数据 / 日志目录、磁盘镜像状态、崩溃日志徽标、打开目录、复制诊断与重新显示首页引导。
  - 新增 `AboutPanel.tsx` 与 `about.css`，全部使用主题变量并适配深色主题；窄窗口下自动降为单列、统计卡 2×2；新增中/英文案并更新 README 代码地图。
  - 设置左侧导航改为更紧凑的行高并支持纵向滚动，11 个分页在矮窗口下也不会把「关于」挤出可视区域。
  - 全部设置分页统一使用关于页的宽版窗口（`min(1040px, 96vw) × min(780px, 92vh)`），切换外观 / 画廊 / 缓存 / 关于时不再忽大忽小。
- **多选广告标记只补不撤**：多选时右键菜单只保留一个广告入口——只要选区中存在未标记项，就显示「标记 N 个选中项为广告」并补齐缺少的标记；仅在全部已标记时才提供批量取消。取消时逐条移除命中的名称规则，避免精确规则与包含规则同时命中时删不干净；右键未选中项仍只作用于该项。

### 滚动条贴合避让、文件夹单击/双击打开设置与全链路性能优化（Wave 24）

- **主页与画廊右侧滚动条避让顶栏/底栏 + 列表列头吸顶修复**：
  - 重置 `.home-view.scroller` 与 `.right-pane.scroller` 继承自 `:root` 的 `scrollbar-width`/`scrollbar-color`，通过 `::-webkit-scrollbar-track { margin-top: 80px; margin-bottom: 28px; }` 让滚动条轨道精确从 80px 顶栏下方起、在 28px 底栏上方止，同时保留内容滚动穿透毛玻璃 chrome 的观感，并补充 `scroll-padding-top/bottom`。
  - 修复详细列表模式 `.list-header` 吸顶 `top: -8px` 被 80px 顶栏遮挡的问题，改为 `top: 80px` 半透明毛玻璃吸顶。
- **统一「打开文件夹方式」设置（`singleClickOpensFolder`）**：
  - 在「设置 → 操作与拖拽」新增「打开文件夹方式」（**双击打开** / **单击打开**，默认双击打开），消除此前主页单击直接进入、目录内双击进入的交互割裂，统一控制「此电脑」磁盘/快捷入口/最近访问与目录内的详细信息行、封面卡片、紧凑条与详细列表文件夹行；双击模式下支持卡片选中态与键盘 `Enter` 打开，并纳入配置导入导出与磁盘镜像。
- **全链路性能优化（冷启动、进目录、看图、播视频）**：
  - **Rust 目录扫描（`fs_ops/listing.rs`）**：新增 24,000 条内存图片尺寸缓存（按大小与修改时间校验，重进目录零磁盘头读取）；JPEG 尺寸与 EXIF 方向合并为单次 64 KiB 文件头读取（消除每张 JPEG 两次打开）；首屏未缓存探测上限由 400 降至 120、子目录 `has_children` 同步扫描阈值由 60 降至 30，并合并 `folder_stat_cache` 批量单锁查询，显著减轻机械硬盘大目录寻道耗时。
  - **Rust 缩略图引擎（`thumbnails.rs`）**：内存 LRU 缓存翻倍至 128 MiB 并重构为 O(1) 均摊时间戳淘汰（消除每次命中全局锁内 O(N) `retain` 扫描）；移除磁盘缓存命中前多余的 `exists()` 系统调用；新生成缩略图写入内存后立即返回 HTTP 200，磁盘落盘异步后台执行。
  - **Rust libmpv 视频引擎（`mpv_player.rs`）**：开启持久化 `gpu-shader-cache`（存入 `Folio缓存/mpv-shaders`），避免每次重启重新编译 D3D11 着色器；开启 `hwdec-codecs=all` 与 64 MiB 预读缓冲（`cache=yes`、`demuxer-readahead-secs=10`），拖动进度与切换高码率视频更顺滑（保持 RTX VSR / HDR 路径不变）。
  - **前端导航与查看器（`useExplorerStore.ts` / `LightboxModal.tsx` / `RightPane.tsx` / `App.tsx`）**：为目录列表与侧栏子目录新增 40 条 LRU 缓存（前进/后退/切标签页/重进目录秒开，再以最新 `generation` 静默校验防 204/闪屏）；灯箱「纯净/虚化」模式跳过主色提取、`showInfo` 未打开且尺寸已知时按需调用 `probeImageInfo`、原图预加载升级为方向感知的 5 张热解码队列（`img.decode()`）；多图氛围提取延迟 60ms 避让首帧绘制并在纯净+非动态对比模式下跳过；`RightPane` 封面补拉按缺口路径去重防选区点选抖动、虚拟列表 `overscan` 增至 3。
- **自动排查修复**：
  - 修复 `App.tsx` 中 `handleStepSiblingFolder` 调用 `navigateTo(parentPath, candidate.path)` 参数写反导致灯箱跨文件夹翻页跳回父目录的严重 bug。
  - 修复 `SearchOverlay.tsx` 同时绑定 `onClick` 与 `onDoubleClick` 触发两次打开且提示文案矛盾的问题。

### 深度交互与视觉排查修复：柔和溶色背景过渡、无边框 Tab 信息 HUD 与弹层根治（Wave 23）

- **移除生硬圆形裁切动效，改为自然色彩交叉溶入 + 彻底消除进入目录后顶栏 1–2 秒闪屏**：
  - 删除 `clip-path: circle/ellipse` 硬边裁切与背景无限晃动，改用纯双缓冲平滑溶色交叉淡入/淡出（`folio-ambient-crossfade-in` / `folio-ambient-crossfade-out`），不同色调目录间过渡自然柔和。
  - 修复 `RightPane` 虚化模式把异步到达的 `tintRgbs` 混入快照 key、以及 `App.tsx` 切目录瞬间清空旧氛围导致 1–2 秒后重播动画并闪屏的问题。
  - 修复浅色主题 + 100% 全透明无磨砂下「动态对比」把亮白/浅色背景误算成深黑导致顶栏出现「白字白底」的问题（`storage.ts` 按真实可见氛围权重重新合成对比度）。
- **灯箱移除顶部详情按钮，重做为 BandiView 风格左上角无边框 Tab 信息 HUD**：移除顶栏 `(i)` 图标，按 `Tab`（或右键菜单）即可在左上角浮现无卡片、无边框的纯净文本信息层（含关闭、复制路径、复制全部信息 3 个快捷小圆钮），且与右侧滤镜抽屉互不干扰。
- **滤镜/视频设置抽屉动效方向修正**：将 `.lb-filter-drawer` 入场动画改为由上向下柔和滑落（`folio-drawer-down`），与上方触发按钮位置自然衔接。
- **修复图片查看器右键菜单白底白字**：提高 `lightbox.css` 中 `.context-menu.lb-context-menu` 与子菜单特异性，避免被后置导入的 `modals.css` 浅色 `.context-menu` 覆盖。
- **彻底修复视频播放器右键菜单点击外部关不掉**：`ContextMenu` 外部点击与 `Esc` 改为捕获阶段监听（不再被视频表面 / 顶栏 / 控制栏的 `stopPropagation` 拦截），并新增 `swallowOutsideClick`，左键点外部只关闭菜单，不会误暂停视频或退出灯箱；同源同步修复 `TopBar` 下拉浮层外部点击监听。
- **全站排查顺手修复**：所有 7 类原生 `<dialog>` 与搜索遮罩（设置、重命名/新建、标签、快捷键、广告扫描、查重、全局搜索）的外部关闭改为左键 `onPointerDown` 判断，彻底消除拖动设置滑块或拖选文本出边界松手时误关弹窗的问题；同步补全快捷键速查表（`R`、`右键`、`Ctrl+K`）。

### 看图/播视频交互大升级、背景晕染动效重做与 100% 全透明无磨砂（Wave 22）

- **修复图片查看器「不透明度」滑块无变化**：将 `--lb-bg-opacity-num` 统一作用于整个 `.lb-bg-layer` 容器（同时驱动暗底、虚化图、光晕与暗角），并取消 `.lightbox-dialog.lb-image-bg::backdrop` 的半透明黑幕与模糊；现在拖动 0%–100% 在四种背景模式下均可实时平滑透出后方画廊。
- **首/尾图像边界翻页设置（`lightboxEdgeAction`）**：在「设置 → 操作与拖拽」新增「在最后 / 第一张图像上时的操作」，支持四档：**无操作**、**询问**（灯箱内轻量确认卡）、**转到首个 / 末尾文件**（循环）、**转到下一个 / 上一个文件夹**（自动跳过空目录并定位到相邻同级文件夹首/末张，切换全程无闪烁关闭）；纳入配置导入/导出与磁盘镜像。
- **图片查看器 & 视频播放器右键菜单 + 修复黑边右键误退**：
  - 修复在图片/视频四周黑色空白处右键误触发关闭查看器的问题（`LightboxModal` 与 `VideoPlayer` 背景点击严格限定 `e.button === 0`）。
  - 在图片与视频及四周黑边区域右键，均可直接弹出位于 `<dialog>` top-layer 内的深色右键菜单（视频模式零 `backdrop-filter`，保护 RTX VSR / HDR），收纳勾选/播放控制、缩放与旋转（新增 `R` 键 90° 旋转）、滤镜/视频设置、详情 (`Tab`)、底部缩略图条、固定顶栏、移动到文件夹、复制路径、定位与系统默认打开、删除与关闭；同时精简顶栏按钮密度，界面更清爽。
- **取消目录进退动画，重做可调速背景氛围「晕染散开」动效**：移除文件夹/文件列表进入与返回时的位移缩放动画（`.pane-enter-*`），目录切换瞬间直达不晃眼；将画廊与顶栏背景氛围重做为水墨/柔光由内向外晕染铺开（`folio-ambient-bloom-in` / `folio-ambient-bloom-out`）与缓慢有机呼吸流动（`folio-ambient-drift` / `folio-ambient-blur-drift`），统一受设置页「背景氛围与界面动画速度」（0%–200%）平滑变速或关闭。
- **优化设置页「顶栏与底栏字体颜色」行布局**：采用上下堆叠结构并精简文案，彻底解决左侧说明被 7 项分段控件挤成竖窄长条的问题。
- **磨砂通透度 100% 实现真正 0 磨砂全透明**：`storage.ts` / `theme-init.js` 调整模糊线性公式使其在 100% 精确归零（`0px`）并写入 `data-glass-clear="1"`，同步关闭顶栏、底栏与侧栏的 `backdrop-filter`、分割线与顶栏 `.app-chrome-ambient` 雾层，达到纯粹 100% 晶透效果。

### 灯箱顶栏可读性修复、目录与背景跨淡动效及全新应用图标（Wave 21）

- **修复灯箱/视频顶栏在「动态对比」模式下黑字黑底看不清**：`modals.css` 中灯箱顶栏与视频控制条不再套用面向浅色画廊计算的「动态对比」深黑字色（`:not([data-chrome-text="adaptive"])`），统一保持高对比亮白字色与柔和文字阴影/图标投影，无论暗底还是亮白图片在顶栏背后都清晰可读。
- **修复动效被系统降动效规则静默屏蔽 + 新增目录进退与背景氛围跨淡动效**：
  - `storage.ts` / `theme-init.js` 显式写入 `data-anim="on" | "off"`，`modals.css` 中 `@media (prefers-reduced-motion: reduce)` 仅对未显式开启 Folio 动画的场景生效，确保设置页「界面动画速度」随时可见且生效。
  - `RightPane.tsx` 区分进入子目录（缩放上浮 `folio-dir-enter`）、返回上一级（微退回弹 `folio-dir-back`）与同级切换（`folio-dir-switch`），并在软刷新时不重播。
  - `RightPane.tsx` 与 `App.tsx` 顶栏氛围均升级为**双缓冲跨淡（outgoing + incoming）**，进入/退出文件夹与切回主页时背景光晕与虚化平滑过渡，彻底告别生硬一闪。
- **全新 Folio 品牌图标**：设计并生成矢量图标 `public/folio-icon.svg`（深靛蓝→紫→青玻璃底板 + 暖霞/晴空双画片 + 磨砂文件夹口袋 + 几何 F 与青色焦平面圆点），同步生成多尺寸 PNG（`32×32`、`128×128`、`256×256`、`512×512`）及 7 档分辨率 Windows `src-tauri/icons/icon.ico`（16–256 px），并替换窗口左上角标题栏图标与网页 favicon。

### 地址栏面包屑拖拽移动与可调速微动效（Wave 20）

- **拖拽到地址栏面包屑直接移动**：为顶栏地址栏的每一级路径按钮添加 `data-folder-drop` 与原生/HTML5 拖放响应；在画廊中拖动单个或多选文件夹/文件到任意上级面包屑（如从 `1好` 拖到 `3.已处理` 或盘符根 `X:\`）时，命中面包屑高亮脉冲并在地址栏下方浮现「松开移入「…」」提示胶囊，松手即可同盘移动（按住 `Ctrl` 复制、异盘按住 `Shift` 移动），支持 `Ctrl+Z` 撤回；同时加固原生拖放收尾期间的 `explicitMode` 传递，消除释放瞬间的按键状态竞态。
- **全局微动效 + 设置页动画速度调节**：新增 `animationSpeed`（0–200%，默认 100%，首帧由 `theme-init.js` 同步写入 `--anim-scale` 与 `data-anim="off"` 并纳入配置导出/镜像与重置外观）。在「设置 → 外观」新增滑块与 4 档快捷按钮（关闭 / 柔和 / 标准 / 极速），统一驱动弹层/右键菜单微弹入场、对话框平滑淡入、Toast 滑入、主页入场与卡片悬停微浮、按钮按压反馈、拖放呼吸光晕与灯箱侧栏抽屉滑入；视频元素与 `mpv` 通道保持零动画/零滤镜以保护 RTX VSR / HDR。

### 公开发布 P1 & P2 完善：现代格式兜底、双语国际化、云盘保护与自动配置镜像（Wave 19）

- **现代照片与相机 RAW 统一兜底**：`classify_extension`、`thumbnails.rs` 与 `exif.rs` 扩展支持 **HEIC / HEIF / AVIF / DNG / CR2 / CR3 / NEF / ARW / ORF / RW2 / RAF / PEF / SRW**；原生解码不支持的格式自动走 Windows Shell 缩略图通道（上限提升至 1024 px），并在灯箱中无缝回退高清预览并附轻提示，避免裂图或黑屏。
- **`libmpv-2.dll` 开箱安装引导**：`MpvStatus` 返回程序目录 `exe_dir`；当未检测到 `libmpv-2.dll` 时，设置 →「操作与拖拽」与灯箱视频解码失败卡片均给出清晰步骤指引，并提供「打开程序目录」「打开 libmpv 下载页」与「前往视频引擎设置」快捷入口。
- **配置磁盘自动镜像 + 诊断信息一键复制**：新增 `save_settings_mirror` / `load_settings_mirror`，配置、收藏、常用移动目标（`pinnedDestinations`）与广告标记在防抖后自动原子镜像到 `%APPDATA%\com.folio.explorer\settings_backup.json`；若 WebView2 本地存储被清空，冷启动自动从镜像恢复。设置 →「关于与诊断」新增程序目录展示、磁盘镜像状态徽章、一键打开数据/程序目录、一键复制环境诊断摘要与「重新显示首页引导」。
- **首页首次启动轻量上手引导**：`HomeView` 顶部新增可一键关闭（并可在设置页找回）的 4 条核心技巧卡片，内置直达「设置缓存位置」「全局搜索」「快捷键速查」的快捷按钮。
- **多屏 / 高 DPI 边界强化**：`ensure_window_on_screen` 升级为基于 `work_area()` 同时校验窗口位置与尺寸（防大屏切高缩放笔记本屏后超出工作区或标题栏跑出顶边）；`on_window_event` 新增 `ScaleFactorChanged` 同步 mpv 宿主窗口尺寸。
- **轻量双语国际化（i18n）**：新增 `src/lib/i18n.ts`（`auto` 跟随系统 / `zh-CN` 简体中文 / `en` English，零外部依赖、即时热切换并纳入备份），接入设置页语言切换与导航、顶栏、侧栏、首页、灯箱提示及崩溃恢复页，附字典 key 与占位符完备性单测。
- **OneDrive 云盘占位文件保护 & Windows 超长路径 / 只读盘防护**：新增 `skipCloudPlaceholders`（默认开启，支持在设置 →「操作与拖拽」切换）实时同步到 Rust；对带 `OFFLINE / RECALL_ON_OPEN / RECALL_ON_DATA_ACCESS` 属性的仅联机文件，目录尺寸探测、重复文件扫描与 EXIF 自动跳过，缩略图仅读取 `SIIGBF_INCACHEONLY` 本地缓存，绝不触发自动下载。新增 `to_extended_path`（≥248 字符自动补 `\\?\` / `\\?\UNC\`）与权限/只读友好错误格式化。
- **发布自动化与 CI**：升级 `scripts/release.cmd` 串行执行全量校验、同步根目录副本并自动生成 `SHA256SUMS.txt`；新增 `.github/workflows/ci.yml` Windows CI 模板。

### 公开发布 P0 整理与自定义「Folio缓存」目录（Wave 18）

- **缓存架构集中化**：新增 `src-tauri/src/app_paths.rs`，把缩略图、索引与日志统一收进「Folio缓存」目录（默认 `%LOCALAPPDATA%\com.folio.explorer\Folio缓存`，下分 `thumbnails/`、`index/`、`logs/`）。自定义父目录以极小 JSON `%APPDATA%\com.folio.explorer\storage_paths.json` 原子保存；所选目录本身已名为「Folio缓存」时直接复用，避免多层嵌套。首次升级检测到旧版 `folio_thumbnails` 且新目录为空时自动平滑迁移，上次迁移中断的残留文件也会续迁，不丢缓存。
- **缓存位置可迁移**：设置 →「缓存与数据」新增「缓存存放位置」卡片，展示实际目录与缩略图 / 索引 / 日志 / 总计占用，支持「更改位置…」（默认迁移旧缓存）、「打开目录」与「恢复默认」。迁移先尝试 `rename`，跨盘失败自动降级为复制后删除，并清理内存 LRU；路径校验拒绝文件、不可创建或不可写目录，失败不修改原配置。
- **缩略图上限统一**：磁盘缓存默认上限改为 1 GB，`set_thumbnail_cache_limit` 把设置页档位（256 MB / 512 MB / 1 GB / 2 GB / 4 GB / 不限制）实时同步到 Rust 原子变量；自动整理按上限的 85% 淘汰最旧文件，0 表示不限制。`thumb://` 成功响应改为 `Cache-Control: private, max-age=300`，抑制 WebView2 在系统盘重复堆积缩略图副本。
- **索引与日志落到新目录**：`index.rs` 写盘统一到 `Folio缓存/index/file_index.json`，冷启动优先读新位置并兼容旧 `%APPDATA%\com.folio.explorer\file_index.json`；`mpv-debug.log` 统一写入 `Folio缓存/logs/`。
- **崩溃兜底与诊断**：新增 `diagnostics.rs`，panic 时把时间戳、线程名、位置与消息追加到 `logs/crash.log`，超过 2 MB 轮转到 `crash.log.old`；设置页「关于与诊断」展示版本、数据目录与日志目录，存在崩溃日志时显示徽标。新增 `ErrorBoundary` 包裹根组件，捕获渲染崩溃后提供「复制错误信息」「重新加载界面」「恢复默认设置并重载」，外部用户不再看到纯白死屏。
- **单实例与命令行路径**：接入 `tauri-plugin-single-instance`，二次启动唤起并聚焦主窗口，同时把命令行中的首个真实路径通过 `folio-open-path` 推给前端；冷启动通过 `take_launch_path` 读取启动路径。目录直接打开，文件定位到父目录（冷启动复用当前标签，二次唤醒新建标签）。主窗口完全跑出所有屏幕（容忍 40px）时自动居中找回。
- **公开版去个人化**：移除默认套图关键词中的敏感词，替换为「套图 / 写真 / 合集 / 精选 / 图包 / 原图 / 壁纸 / cosplay / coser」；重写 README 为产品说明与开发/构建指南，移除个人 ID、个人快捷方式与旧发布页痕迹，并注明项目暂未开源（All Rights Reserved）。清理仓库根目录遗留构建日志，`.gitignore` 保持 `*.log` 忽略规则。
- **校验**：`npx tsc --noEmit` 0 错误，Vitest 5 个文件 / 77 项全部通过，Rust 53 项单测全部通过，重新打包单文件 release exe。

### 架构减法重构与 5 项体验精准打磨（Wave 17）

- **磨砂通透度改为 0–100 连续档位**：`GlassLevel` 枚举彻底移除，`glassLevel` 改为 `number`（默认 50）；设置页与顶栏「视图 → 氛围」统一为 `range 0–100 step 1`，实时显示百分比并支持方向键逐 1 微调。`storage.ts` / `theme-init.js` 用线性公式直接写入 `--glass-*` 变量，删除 `modals.css` 中全部 7 段 `[data-glass=...]` 硬编码规则；旧 `solid/subtle/clear/standard/airy/crystal/vivid` 与越界数值统一由 `normalizeGlassLevel` 迁移 / 钳制。
- **动态对比改用 W3C WCAG 2.1 真实 Alpha 合成**：删除裸图 BT.709 `luma < 0.48` 阈值，新增 `extractImageAverageRgb`（16×16、上中部加权）与 `chooseAdaptiveChromeInk`：先按 `主题底色 × bgAlpha + 氛围图 × (1 − bgAlpha)` 合成，再做 sRGB gamma 展开计算相对亮度，最后比较 `#0f172a` 深黑字与 `#f8fafc` 亮白字的真实对比度取高者。粉红 / 暖红浅色套图不再误判白字，深黑暗夜图全透时自动切亮白。
- **图片查看器背景控制移入灯箱内部**：设置 → 外观彻底删除重复的「背景 / 浓度 / 不透明度」三行；灯箱右上角设置抽屉底部新增「查看器背景」分区（纯净 / 光晕 / 虚化 / 暗角、浓度 0–100、不透明度 0–100%），拖动滑杆即可实时看到图片两侧与后方背景变化。
- **右键菜单抽离与广告文件夹全链路**：新增 `src/lib/contextMenuBuilders.ts`，把移动 / 复制目标子菜单与条目、文件夹、空白处、标签页四类菜单抽成纯构建函数，`App.tsx` 减少约 390 行；彻底移除「全选 / 取消选择」。文件与广告文件夹均可「标记为广告 / 取消广告标记」和「编辑标签」；前端 `adHits` 不再排除文件夹，Rust `ad_scan` 命中广告目录后整目录记一条并停止下钻。删除死组件 `BatchActionBar.tsx` 及其全部 `.batch-*` 孤儿样式。
- **纯视频列表隐藏分区条**：`buildPaneVirtualItems` 仅在其他区块存在时输出 `video-section-header`；视频筛选 / 纯视频目录下卡片直接顶格铺满，旧的折叠状态也不会再把视频全部藏掉。
- **代码瘦身**：删除约 70 行 `data-glass` CSS、215 行死组件、170 行 `.batch-*` 样式与旧的 luma / 五档磨砂逻辑；`App.tsx` 减少约 390 行，右键菜单结构集中到 `contextMenuBuilders.ts`。
- **校验与构建**：`tsc --noEmit`、74 项 Vitest、`npm run build` 与 Rust 42 项 `cargo test` 全部通过，重新打包 `folio_explorer.exe`。

### 新增与改进（Wave 16：全面外观与右键菜单体验升级）

- **动态对比字体颜色**：`chromeTextColorMode` 新增 `adaptive`。`colorExtract` 新增 `extractImageLuma`（16×16 离屏 Canvas 的 BT.709 相对亮度，按归一化路径缓存），顶栏氛围图加载完成（含缓存 `img.complete` 同步检测）时把亮度写入标签页氛围状态；氛围图偏暗（< 0.48）或暗色主题无亮底图时顶 / 底栏自动用柔和亮白 `#f8fafc`，偏亮时用清晰深黑 `#0f172a`，并照常叠加 50%–100% 文字不透明度。设置页字色分段新增「动态对比」。
- **设置页所见即所得**：`.settings-dialog::backdrop` 改为透明 + 无模糊，仅保留点击外部关闭；设置窗口自身以清晰边框与 `var(--shadow-lg)` 立体投影区分，拖动外观滑块时可直接看到后方画廊 / 顶栏实时变化。
- **画廊背景多色融合**：采样当前目录氛围时按「不同子文件夹 / 不同媒体来源」额外采集最多 4 张代表封面 `thumbPaths`，加载后分别提取最多 4 个主色 `tintRgbs`。虚化模式在 2 张时渲染 2×1、3–4 张时渲染 2×2 无缝拼贴并统一高斯模糊（蓝 / 红多套图目录呈现左蓝右红的多色流光）；光晕与暗角模式把 4 个主色写入 `--pane-tint-rgb(-2/-3/-4)`，在四角投射柔和径向极光光斑。
- **背景氛围浓度升级为 0–100 连续档位**：`galleryBgIntensity` 改为 `number`（默认 55），旧 5 档字符串 `subtle/soft/standard/rich/vivid` 平滑迁移为 `15/35/55/78/95`；`--bg-intensity` 以 0–1 写入，光晕透明度、虚化模糊半径 / 遮罩、暗角强度全部改用 `calc()` 连续变化。设置页与顶栏「视图 → 氛围」均改为 `range 0–100 step 1` 并实时显示百分比，支持鼠标拖动与方向键逐 1 微调。
- **磨砂通透度方向修正 + 图片 / 视频播放器同步**：磨砂底色改为越通透越淡、模糊越轻透；顶 / 底栏背景透明度副标题明确「0% 完全透明 / 100% 纯实色」（Wave 17 已升级为 0–100 连续档位）。图片查看器顶栏、视频播放器顶栏与 `.vp-controls` 接入同一套字色（非 auto）、`--chrome-text-opacity` 与 `--chrome-bg-alpha`；视频模式明确不加 `backdrop-filter`，避免破坏 RTX HDR / VSR 硬件直通。
- **图片查看器独立背景**：新增 `lightboxBgMode` / `lightboxBgIntensity` / `lightboxBgOpacity`（默认 `none` / 55 / 96），仅图片模式渲染 `.lb-bg-layer`：虚化模式用当前图片 640px 缩略图全屏强模糊，光晕 / 暗角用图片主色柔光，浓度 0–100 连续可调；背景不透明度调低可柔和透出后方画廊，100% 完全不透明。视频模式保持纯净黑底 / mpv 透明通道不受影响。Wave 17 把三项控制收进灯箱设置抽屉，并从设置 → 外观删除重复入口。
- **右键菜单彻底重构**：主菜单 `.context-menu` 与子菜单 `.context-submenu` 改为平级兄弟节点（各自相对视口 `position: fixed`），彻底消除 `backdrop-filter` 创建 fixed 包含块导致的子菜单坐标错乱、巨大空白与横竖滚动条；单行固定 30px、`nowrap + ellipsis`、最大宽度 260px、`overflow-x: hidden`，纵向仅在真正超出 `calc(100vh - 20px)` 时出现细滚动条；斜向移动加入 140ms 子菜单关闭延迟并在移入时取消，子菜单用 `useLayoutEffect` 实测尺寸精准贴边。菜单项新增 `hint` 快捷键灰字与 `header` 只读摘要（多选时显示「已选 N 项 · 体积」），条目按打开预览 / 复制剪切移动 / 重命名标签定位 / 删除清晰分组。
- **单测与构建**：新增 `colorExtract.test.ts`（WCAG Alpha 合成、0–100 档位迁移），扩充 `settingsBackup.test.ts`（adaptive、0–100 与旧字符串迁移、灯箱三项）；`tsc --noEmit`、74 项 Vitest 与 `npm run build` 全部通过，并重新打包 `folio_explorer.exe`。

### 修复

- **子文件夹超过 150 个时封面卡片全部空白**：目录内文件夹数 > 150（或关闭体积统计）时，原后台统计与封面计算被整体跳过，所有封面卡片只剩空白文件夹图标。现新增 Rust `covers_only` 极速抽样（150 ms / 800 项预算，集满 4 张图立即返回、不算体积），前端改为按虚拟列表可视区域及前后缓冲行、每批 12 个按需补拉封面，165 甚至 2000 个文件夹的大目录都能首屏秒出封面、滚到哪补到哪；仅封面缓存不会覆盖完整统计，folderStats 上限同步放宽到 2000。
- **灯箱打开已缓存/预加载图片停留发糊**：原图加载状态与自然尺寸改为按路径记录，移除切图 `useEffect` 里会抹掉已就绪状态的 `setLoadedImagePath(null)` / `setNaturalSize(null)`；新增 `useLayoutEffect` 在绘制前同步识别 `complete && naturalWidth > 0` 的缓存原图，`onLoad` 校验回调仍属当前路径并补充 `onError` 兜底，不再因异步竞态永久停留在 1024 px 缩略图。
- **聚合平铺打散同文件夹素材**：递归筛选的排序改为始终按子文件夹聚集，聚合平铺只隐藏分组标题与强制换行，同一套图里的视频/图片始终连续相邻，不会再跨文件夹按名称混排穿插。
- **顶栏「视图」弹层文字与滑块重叠**：为弹层及其内部字段补充 `flex-shrink: 0`，内容超出最大高度时只平滑滚动，提示文字、文件夹与列表行高滑块不再被压扁重叠。
- **剪贴板 HGLOBAL 泄漏与误释放**：`SetClipboardData` 失败、`GlobalLock` 失败时显式 `GlobalFree`；读取 `Preferred DropEffect` 前用 `GlobalSize` 校验，避免把过小内存当 `u32` 读取；剪贴板 `CF_HDROP` 句柄归系统所有，移除错误的 `DragFinish` 调用。
- **标签元数据损坏被静默覆盖**：`read_meta` 区分「文件不存在」与「JSON 损坏」，损坏时返回错误并拒绝写入；`write_meta` 改为同目录临时文件 + 备份 + 原子替换，失败自动回滚。
- **盘符根 / 中文路径相对化异常**：`relative_to_root` 改为组件级、大小写不敏感前缀匹配，修复 `C:\` 拼接、Unicode 按字节切片 panic 与 `photos2` 误判为 `photos` 子目录的问题。
- **重复文件扫描假死**：第二、三层指纹每 1 MB / 每个文件检查 45 秒预算，超时标记 `truncated=true`，大文件不再无限期卡住 UI。
- **目录监听事件风暴**：`notify` 事件改为 150 ms 合并去重后只发一次 `folio-fs-change`，批量解压/复制不再冲垮 IPC 与 React 状态更新。
- **libmpv 事件线程 UAF**：退出时先 `join` 事件线程再 `terminate_destroy`；`mpv_load` 返回单调递增 `load_id`，前端丢弃旧视频迟到事件，切视频不再串台。
- **视频层盖住主窗口 / 抢焦点**：Win32 子窗口不再以主窗口为 Owner，改用 `SetWindowPos(HWND_INSERTAFTER)` 紧贴主窗口正后方；`WM_NCHITTEST` 返回 `HTTRANSPARENT`、`WM_MOUSEACTIVATE` 返回 `MA_NOACTIVATEANDEAT`，鼠标命中全部穿透给 WebView2。
- **视频层显示瞬间闪到最前**：`sync_mpv_hwnd_bounds` 把 `ShowWindow(SW_SHOWNOACTIVATE)` 与 `SetWindowPos` 合并为单次 `SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW`，消除 1 帧闪现；最小化 / 隐藏 / 失焦时仍用 `SW_HIDE`。
- **缩略图协议越权与解码炸弹**：`thumb://` 仅允许图片/视频扩展名；SVG 限制 2 MB；解码限制 20000 px 与 256 MB；错误响应改 `no-store`；磁盘写入走临时文件 + rename。
- **前端旧目录数据串台**：`listing.path !== activePath` 时一律按加载态处理，不渲染上一目录条目；搜索过滤使用 `useDeferredValue`，输入保持跟手。
- **窗口关闭中断文件任务**：仍有复制/移动/删除任务运行时拦截关闭并二次确认。
- **点击关闭按钮无法关闭窗口**：补齐 `core:window:allow-destroy` 权限；`onCloseRequested` 改用 Tauri 2 官方模式（不拦截时由 SDK 自动 `destroy()`，用户确认离开后不再二次绕回 `close()`）。
- **灯箱原图白屏/闪烁**：先显示 1024 px 高清缩略图，原图解码完成后淡入替换；预加载从前后各 2 张降为各 1 张，切图时显式释放 `Image.src`。
- **首帧暗色白闪**：新增静态 `public/theme-init.js`，在样式与渲染前写入 `data-theme` 与外观变量；CSP 收紧为 `script-src 'self'`。
- **libmpv 播放/暂停按钮与点击画面无法暂停**：`mpv_load` 加载后主动把快照同步为 `playing=true`，并新增 `mpv_toggle_pause`（EOF 时从头重播），不再依赖 mpv 是否回发 `pause` 属性事件；新增显式暂停意图，避免 `FILE_LOADED` 事件覆盖用户在加载期间的暂停操作。
- **RTX Video HDR 触发不稳定**：配置 `d3d11-output-format=rgb10_a2` 与 `d3d11-output-csp=auto`，并按源分辨率自适应 VSR 倍率（≤720p 2.0 / 1080p 1.5 / 2K·4K 1.0），避免高分辨率下 `nvidia-true-hdr` 被驱动静默拒绝而失效。

### 性能

- **索引读取/搜索/写盘**：`IndexState` 改为 `Arc<RwLock<Arc<Vec<Entry>>>>`，搜索只克隆 Arc 后立即释放锁；冷启动 JSON 解析移到后台线程；写盘用 `BufWriter` 流式序列化，不再为保存克隆 50 万条记录。
- **缩略图管线**：内存缓存改用 `Arc<[u8]>` 零拷贝共享；命中即移动到队尾实现真正 LRU；同 key 并发请求单飞合并；磁盘缓存每 100 次写入/5 分钟检查一次，超过 1.5 GB 后台按 mtime 清理到 1.28 GB；超过 1 小时未访问的缓存刷新 mtime。
- **高频播放进度**：新增 `mpv-time` 事件（约 60 ms 节流），进度条只更新 DOM ref，不再触发整块 React 状态重绘；音量/静音改用 ref 读取，避免陈旧闭包。
- **长列表渲染**：仅按大小排序时才把 `folderStats` 传入排序，后台统计返回不再重建画廊；`RightPane` 图片尺寸校正合并为 80 ms 批处理，框选更新走 `requestAnimationFrame`。
- **滤镜滑杆**：`ImageFilterPanel` 使用本地草稿即时反馈，父级设置按 80 ms 合并提交，拖动不再每 tick 触发全店重渲染与 localStorage 写入。
- **目录统计缓存**：`mergeFolderStats` 更新条目移到对象末尾，超过 600 条仅淘汰最旧条目，长会话内存有界。
- **重复扫描**：所有哈希阶段共享 45 秒预算，预算耗尽即返回已扫描结果并标记截断。

### 新增

- **批量操作整合进右键菜单**：移除底部悬浮 `BatchActionBar`，画廊底部不再被遮挡；条目右键与空白处右键均可直接执行复制 / 剪切 / 移动到 ▸ / 复制到 ▸ / 新建并移入 / 重命名 / 回收站 / 永久删除。「移动到」「复制到」二级菜单展示固定目标（★）与最多 6 个最近目标，并保留「选择目标文件夹…」。
- **顶栏类型筛选折叠胶囊**：原本 5 个并排的筛选按钮收成 1 个紧凑胶囊，显示图标、当前筛选名称与递归命中数量；单击展开磨砂下拉并与其他弹出层互斥，双击任意时刻立即收起并切回「全部」。
- **顶栏 / 底栏字体颜色与透明度**：设置 → 外观新增默认 / 深灰 / 纯黑 / 浅灰 / 纯白 / 自定义 6 种字色模式、50%–100% 字体不透明度，以及 0%–100% 顶 / 底栏背景不透明度（可一键「跟随磨砂」）；`theme-init.js` 首帧预置、`storage.ts` 同步 CSS 变量，弹层内部保持标准主题文字可读性。
- **画廊背景氛围连续浓度**：光晕 / 虚化 / 暗角三种模式支持 0–100 连续浓度滑块（设置页与顶栏「视图 → 氛围」同步，纯净模式自动置灰），通过 `--bg-intensity` 驱动光晕强度、虚化雾纱与暗角深度的细腻渐变；随设置备份往返并纳入「重置外观」。
- **设置备份 / 恢复**：schema v1 JSON 快照，包含主题、视图、排序、完整 `AppSettings`、固定文件夹与广告标记；导入严格校验类型、范围、枚举与版本，支持 warnings 安全回退。
- **libmpv 配置**：设置页可选择 `libmpv-2.dll` 文件或目录、开启 `mpv-debug.log`，并即时重新检测；`mpv_set_config` 新增 IPC。
- **视频引擎选择**：`videoEngine: auto | webview`，auto 优先 libmpv 并自动回退，webview 强制内置 `<video>`；灯箱内可切换。
- **播放器音量 / 静音持久化**：`folio.videoVolume` / `folio.videoMuted`，libmpv 与 WebView2 共用同一状态。
- **顶栏快捷入口**：恢复全局搜索与快捷键速查按钮（`Ctrl+F` / `?` 仍可用）。
- **快捷键速查改用原生 `<dialog>`**：进入 top-layer，获得 `::backdrop`、焦点圈定与 Esc 语义。
- **Toast 使用 Popover API**：支持的引擎提升到 top-layer，旧引擎自动回退 `fixed`。
- **空/错/旧数据恢复出口**：右侧面板提供重试、回首页、返回上级；目录切换中显示加载态而非旧数据。
- **窗口关闭保护**：文件任务运行中退出需二次确认。
- **无障碍与降级**：清晰的键盘焦点环、`prefers-reduced-motion`、不支持 `backdrop-filter` 时的可读不透明表面回退。
- **智能双引擎视频策略**：默认 `smart`，优先 WebView2 享受原生 RTX VSR + RTX Video HDR；遇 MPEG4/MKV/AVI/FLV/WMV 或 WebView2 解码失败/停滞时自动静默切到 libmpv。设置页与灯箱内可切换「智能 / 优先 libmpv / 仅 WebView2」，旧配置的 `auto` 平滑迁移为 `smart`，并纳入设置备份 schema。
- **灯箱顶栏拖动窗口**：图片查看器与视频播放器的顶栏支持左键拖动无边框窗口、双击最大化/还原，按钮等交互区不触发拖动。
- **筛选视图展示方式**：顶栏「视图」弹出层与「设置 → 画廊布局」新增「按文件夹分组 / 聚合平铺」切换；递归筛选结果可跨目录连续平铺（类似手机相册），设置纳入备份校验与迁移。

### 重构

- **Rust `fs_ops` 拆分**：3,100+ 行 `fs_ops.rs` 拆为 `fs_ops/{mod,listing,file_ops,exif,media_probe,ad_scan}.rs`，对外导出与 IPC 行为保持不变。
- **前端状态纯逻辑抽离**：新增 `src/state/storage.ts`（localStorage / 初始设置 / CSS 变量 / 主题属性）与 `src/state/tabNavigation.ts`（筛选作用域、历史栈、folderStats 裁剪、标签关闭激活选择），`useExplorerStore` 复用后行为 100% 等价。
- **CSS 按域拆分**：7,200+ 行 `src/styles/app.css` 按原出现顺序拆为 `base / chrome / gallery / lightbox / modals` 五个子样式表，`app.css` 仅按序 `@import`；构建产物与拆分前保持同一 hash，零视觉回归。
- **单测补全**：新增 `src/state/__tests__/tabNavigation.test.ts` 29 项，覆盖筛选作用域保留/回落、历史栈推进与截断、600 条 folderStats 淘汰、标签关闭激活切换、关闭右侧与循环切换；前端合计 47 项，Rust 合计 36 项。
- **文档同步**：README 代码地图、IPC 数量（47）、测试数量、打包说明与已知问题全部更新；移除过时的 `--ignore-version-mismatches` 指引。

### 计划

- （暂无）

## [0.7.0] - 2026-12-06

### 新增

- **内置 libmpv 播放器内核**：新增 `mpv_player` 模块，动态加载系统或应用目录中的 `libmpv-2.dll`（自动探测 `D:\SVP4\mpv64\`、程序目录、系统 `PATH` 等），通过 Win32 子窗口（`wid`）+ 透明 WebView2 通道实现全格式视频原生解码（支持 MPEG4/mp4v、HEVC/H.265、AV1、10bit、MKV/AVI/FLV 等）；未检测到 `libmpv-2.dll` 时自动回退到 WebView2 `<video>`。
- **RTX 视频增强控制**：在 `libmpv` 模式下，视频设置面板新增「RTX 超分 (VSR)」与「RTX Video HDR」开关（基于 `d3d11vpp`，SDR 视频自动触发、原生 HDR 视频直通），并实时显示当前解码器（`d3d11va 硬解` / 软解）与像素格式。

### 修复

- **横版视频倍速/长按加速时 RTX HDR 失效**：移除视频模式下 `.vp-osd`、`.lb-info-panel` 与 `.lb-filter-drawer` 的 `backdrop-filter`，改为深色半透明纯底，避免覆盖 `<video>` 区域时触发 Chromium 降级合成而断开 RTX HDR / VSR。

---

## [0.6.16] - 2026-12-06

### 视觉优化

- **合并顶栏与标签栏为整块连续磨砂层**（`src/styles/app.css`）：将磨砂背景与 `backdrop-filter: blur(24px) saturate(1.45)` 移至 `.app-chrome-top::before` 统一承载，`.tabbar` 与 `.topbar` 设为透明背景并取消各自独立的 `backdrop-filter`，彻底消除两栏之间的水平磨砂接缝。

## [0.6.15] - 2026-12-06

### 视觉优化

- **统一主界面顶栏与底栏磨砂质感**（`src/styles/app.css`）：将 `.app-chrome-top .topbar` 与 `.statusbar` 的底色变量统一为 `var(--bg-tabbar)`（搭配 `var(--glass-chrome)` 与 `blur(24px) saturate(1.45)`），与顶部 `.tabbar` 保持完全一致的磨砂通透度与色调，消除标签栏与地址栏之间的色差接缝。

## [0.6.14] - 2026-12-06

### 新增与修复（详情面板重设计、MP4/EXIF 深度解析、HEVC 提示修复与一键安装、广告自动删除精简提示）

- **灯箱文件详情面板全面重设计（区分「视频详情」与「图片详情」）**：
  - **Rust 侧增强元信息解析（`fs_ops.rs`）**：
    - `probe_media` 新增纯 Rust ISO-BMFF 解析，直接提取 MP4 时长、平均码率、FPS 帧率、分辨率与具体音频编码（AAC / AC-3 / Opus / FLAC / MP3）。
    - `probe_image_info` 新增纯 Rust JPEG EXIF 解析，提取相机品牌型号、镜头型号、快门速度、光圈、ISO、焦距、拍摄时间、处理软件与 GPS 经纬度坐标。
  - **UI 重设计**：顶部区分视频/图片图标与标题，2×2 核心指标卡直观展示分辨率（带 `4K/2K/1080P` 或 `XX.X MP` 徽标）、时长/大小、平均码率/色彩模式、帧率/画面比例；下方分块呈现音视频流或 EXIF 拍摄参数胶囊条与 GPS 位置，并提供一键复制路径。
- **修复 HEVC 报错卡片被裁切 & 新增「安装 HEVC 扩展」按钮**：将 `{props.children}` 移出 `.vp-stage-box`（不再被 `overflow: hidden` 裁剪文字），并为 HEVC 视频报错卡片新增直达微软商店官方 HEVC 视频扩展的快捷按钮。
- **精简广告自动清理提示**：开启「以后自动清理」命中广告文件时，静默移入回收站并只弹出一条简洁提示「识别到 N 个广告文件，已删除成功」，不再叠加右下角进度队列卡片。

## [0.6.13] - 2026-12-06

### 修复与改进（消除视频跳动缩放、修复面板按钮样式、限定竖屏裁切、4 项播放器边界 Bug）

- **彻底消除呼出/隐藏顶栏导致的视频下移与忽大忽小**：去掉 `.lb-video-wrap` 动态切换的 `padding-top: 28px`，视频固定以 `100vh` 居中铺展，顶栏纯粹悬浮在最上方，显隐不再引起任何画面跳动或尺寸重算。
- **修复「视频画面与播放」面板顶部两个白框按钮**：将误用的 `ifp-*` 类改为专属 `.vs-header` / `.vs-icon-btn` 暗色磨砂图标按钮，视觉与整个面板完全统一。
- **「画面裁切与变换」限定仅对竖屏视频生效**：当视频为横屏/方屏时自动禁用并置灰「画面裁切与变换」区块（提示 `仅竖屏视频生效`），且实际渲染仅在竖屏视频下应用裁切与旋转/镜像。
- **修复巡检发现的 4 个播放器边界问题**：
  - 修复移动鼠标时 `VideoPlayer` 依赖 `[props]` 导致的控制栏隐藏计时器被意外重置与状态抖动。
  - 切换视频或重试时重置 `playing` 状态与 rAF，防止上一部视频的状态串到新视频/报错画面。
  - HEVC 或解码失败画面不再自动隐藏顶栏。
  - 视频解码失败时按左右方向键不再卡死在当前视频，可正常切到上一个/下一个媒体；切出时清理长按倍速计时器。

## [0.6.12] - 2026-12-06

### 新增与改进（顶栏收起顶满视口、上下微裁切、专业视频控制面板与 RTX 直通指示）

- **顶栏隐藏后视频顶满全屏**：播放态自动隐藏顶栏时同步移除 `.lb-video-wrap` 的顶部 `28px` 预留内边距，使视频贴顶无缝占满 `100vh`；悬停或固定顶栏时平滑恢复预留，确保 RTX VSR / HDR 在两种状态下均不受影响。
- **视频画面「微裁切」缩放（替代全屏拉伸）**：将原设置里的「铺满视口」升级为更精细的 `zoom` 比例（默认 `完整 100%`，并预设 `微裁切 122%` / `特写 140%` 及 `100%–160%` 精细滑块），按高度适度放大上下裁切，不破坏宽高比例。
- **灯箱右上角专业「视频画面与播放」面板（`VideoSettingsPanel`）**：
  - **解码与硬件直通仪表**：展示当前视频编码、分辨率、解码通路（`WebView2 硬解 Media Foundation / D3D11VA`）及实时 **RTX VSR / HDR 硬件直通状态**。
  - **实时视频调色与变换**：支持亮度、对比度、饱和度实时调节、90° 旋转与水平镜像（默认零滤镜直通硬件，开启调色/变换后提示暂退 GPU 合成，一键重置即可恢复直通）。
  - **播放偏好**：支持自定义快进/退步长（`3s / 5s / 10s / 15s`）与长按 `→` 倍速（`2x / 3x / 4x`）。

## [0.6.11] - 2026-12-06

### 新增与改进（微软拖拽规则、5 档通透度、视频全尺寸不裁切、磨砂空卡片、最近访问画册墙、智能置灰）

- **参考 Windows 资源管理器的拖拽语义**：默认拖拽自动判断磁盘——同磁盘拖拽执行移动（剪切），跨磁盘拖拽执行复制；同时保留 `Shift`（强制移动）与 `Ctrl`（强制复制）修饰键。
- **磨砂通透度扩展至 5 档**：从原来的 3 档扩展为 **微透 / 清晰 / 标准 / 通透 / 极透** 5 个梯度，调节更细腻，顶栏「视图」弹窗与设置页同步更新。
- **修复竖屏视频上下边缘裁切 & 新增「视频播放画面适配」切换**：修正 `.vp-stage-box .lb-video` 高度约束（`max-height: calc(100vh - 28px)`），保证默认「完整显示」模式下原视频全尺寸展示不裁切；在「设置 → 画廊布局」新增 **完整显示 / 铺满视口** 切换开关。
- **无封面文件夹卡片磨砂化**：浅色主题采用柔白半透明磨砂渐变，深色主题采用深灰半透明磨砂渐变，透出下方氛围底色。
- **主页「最近访问」画册卡片重设计**：升级为与文件夹封面卡片一致的全出血圆角海报风格（`0.78` 比例、底部上淡下浓渐变遮罩、无封面磨砂自适应、悬停微放大）。
- **视图弹窗按当前场景智能置灰**：如在纯文件夹目录下自动置灰相册视图/缩略图尺寸/显示文件名，在非封面卡片模式下自动置灰卡片宽度与间距，避免无效点击并直观提示当前可用项。

## [0.6.10] - 2026-12-06

### 修复与改进（手滑拖拽忽略、侧栏磨砂融合、顶栏精简、HEVC 零出声、设置与弹窗重组）

- **静默忽略同目录 / 自身 / 子目录手滑拖拽**：无论是外部文件拖放还是内部跨栏拖拽，只要目标是文件原本所在父目录、文件夹自身或其子目录，直接静默忽略，不再弹出失败队列与报错提示（悬停时也不再高亮自身）。
- **侧边栏磨砂融合**：为 `.left-sidebar` 接入与顶栏一致的半透明磨砂玻璃及当前页面主色调微光渐变，柔化分割线，消除生硬的白底割裂感。
- **精简顶栏右侧按钮**：移除顶栏中的全局搜索与快捷键图标按钮，界面更干净（`Ctrl+F` 与 `?` 快捷键保持不变）。
- **彻底解决 HEVC 先出声后提示**：移除 `<video>` 的 `autoPlay`，改为在 `onLoadedMetadata` 确认存在有效画面（`videoWidth > 0`）后才触发 `play()`；缺少解码器时保持静音并立即弹出提示卡片。
- **重组设置页、视图弹窗与磨砂通透度三档滑块**：
  - 设置页将原「外观与画廊」拆分为 **「外观」 / 「画廊布局」 / 「文件夹」** 三个独立分类页。
  - 顶栏「视图」弹出面板重组为 **「布局」** 与 **「氛围」** 两个可折叠分区。
  - 磨砂通透度（清晰 / 标准 / 通透）升级为带三档刻度的滑块控件。

## [0.6.9] - 2026-12-06

### 修复与改进（视频切换残留声音、HEVC 即时报错、磨砂通透度三档、设置整理、Tauri 版本统一）

- **修复快速切换/关闭视频后声音仍在响**：被卸载的 `<video>` 可能仍在后台加载并出声。`VideoPlayer` 现在在每个视频元素销毁前（切换、重试、关闭灯箱）显式执行 `pause()` + 清空 `src` + `load()`，终止解码与音频输出。
- **HEVC 立即报错并停止发声**：元数据加载后若没有画面（`videoWidth === 0`）立刻判定失败并暂停，不再等待看门狗（兜底由 4 秒缩短为 2.5 秒）；失败后空格键不再恢复播放。
- **弹窗更易读**：「视图」弹窗与右键菜单不透明度提高到约 94%，模糊加强。
- **无封面文件夹卡片跟随主题**：浅色主题为白色渐变，深色主题为黑灰渐变，文字与图标同步适配。
- **新增「磨砂通透度」三档（清晰 / 标准 / 通透）**：顶栏、底栏、吸顶条、批量栏、弹窗与右键菜单的磨砂浓淡统一由 `--glass-chrome` / `--glass-float` / `--glass-pop` 控制，可在顶栏「视图」弹窗与「设置 → 外观」切换。
- **设置整理**：「外观与画廊」页按「主题与磨砂 / 相册与缩略图 / 界面与文件夹」分组，新增「重置外观」按钮（仅恢复外观项）；顶栏「视图」弹窗的各类尺寸滑块收进可折叠的「尺寸与间距」。
- **统一 Tauri 依赖版本**：npm 侧固定为 `@tauri-apps/api ~2.12.5`、`plugin-dialog ~2.8.4`、`plugin-opener ~2.7.3`、`cli ~2.12.6`，与 `Cargo.lock` 中的 `tauri 2.12.7`、`plugin-dialog 2.8.4` 同一主次版本；`release.cmd` 去掉 `--ignore-version-mismatches`，打包不再出现版本不一致警告。

## [0.6.8] - 2026-12-06

### 新增与改进（HEVC 报错修复、三种画廊背景氛围、悬浮胶囊标签与通透磨砂重设计）

- **修复 HEVC / 解码失败视频显示 Bug**：在 `VideoPlayer` 与 `LightboxModal` 中，当视频处于报错、停滞或尚未就绪状态时隐藏底部控制条，彻底解决报错卡片按钮被控制条重叠遮挡以及 0×0 画面中央出现控制条的问题；`.lb-video-error` 同步改为高层次半透明磨砂卡片。
- **三种画廊沉浸式背景氛围（可自由切换）**：新增 `galleryBgMode`（`纯净` / `光晕` / `虚化` / `暗角`，默认 `光晕`）：
  - **光晕**：复用当前目录主色调，在画廊底层铺设柔和径向氛围光晕。
  - **虚化**：把当前目录抽取的高清缩略图做强高斯模糊并叠加半透明主题雾纱铺满画廊底层。
  - **暗角**：主色微光搭配柔和边缘暗角，在内容未铺满屏幕时自然聚焦视觉重心。
  - **切换入口**：顶栏「视图」弹出面板 → **画廊背景氛围**，以及「设置 → 外观」→ **画廊背景氛围**。
- **标签栏与顶栏磨砂融合重设计**：将标签页改为现代圆角悬浮胶囊，去掉平底梯形和硬亮边；将地址栏、搜索框、筛选胶囊及「等高 / 排序 / 滤镜」按钮底色改为半透明玻璃态，无缝融进磨砂顶栏。
- **全局磨砂玻璃更通透**：统一调低顶栏、底栏、吸顶分组条、悬浮批量栏、弹出菜单、右键菜单、视频 OSD 与灯箱顶栏的不透明度并微调饱和度，通透感更强且保持文字清晰。

## [0.6.7] - 2026-12-06

### 新增与改进（氛围底图过渡、多标签隔离与取色、文件夹间距、分组栏重设计）

- **顶栏氛围底图平滑淡入**：`.app-chrome-ambient` 默认透明，待缩略图 `onLoad` 就绪后添加 `.ready` 类并以 `0.55s` 缓动淡入，消除加载完成瞬间的生硬闪现。
- **修复多标签页氛围底图串台**：按 `tabId` 独立维护 `{ dirPath, thumbPath, tintRgb }`，并校验 `store.listing.path === store.activePath` 后才采样，避免切换标签页时把旧标签的缩略图匹配给新标签。
- **标签页动态页面取色**：新增 `src/lib/colorExtract.ts`（`16×16` 离屏 Canvas 饱和度加权主色提取 + HSL 柔和归一化），为每个标签页注入 `--tab-tint-rgb`，活动标签呈柔和磨砂色调渲染并带顶部细亮条，非活动标签在文件夹图标与悬停态体现对应页面色调。
- **文件夹封面卡片间距调整**：新增 `folderCardGap` 设置（`4..24px`，默认 `12px`），并在顶栏「视图」弹出面板与「设置 → 外观」提供滑块调节，实时同步布局与虚拟列表行高。
- **精简文件夹工具条**：移除文件夹列表标题栏中与视图弹出面板重复的「详细 / 封面卡片 / 紧凑」切换胶囊；当目录仅包含文件夹时直接隐藏「文件夹 (N)」折叠条让封面卡片顶格展示，混合目录则收窄为更紧凑的 `28px`。
- **修复并重设计吸顶分组栏**：将吸顶分组栏移出滚动容器作为 `.sticky-group-overlay` 精确定位在磨砂顶栏下方（`top: 88px`），消除滚动时悬浮在屏幕中间错位与双栏闪烁；将内联 `.group-header-row` 与 `.sticky-group-bar` 统一重设计为紧凑磨砂圆角条（`30px` / `32px`）。

## [0.6.6] - 2026-12-06

### 改进（空封面卡片统一 + 顶栏未滚动氛围底图 + 项目数归位）

- **统一无封面文件夹卡片视觉**：将无图片的文件夹封面卡片（`.folder-cover-card.no-cover`）改为与有封面卡片完全一致的全出血画册卡片——取消下方白底分隔条，改用深蓝灰柔和渐变底 + 居中半透明文件夹图标，底部叠加同一套「上淡下浓」渐变遮罩与白色标题。
- **未滚动时顶栏随机氛围底图**：进入目录且列表未向下滚动（`scrollTop <= 12`）时，自动从当前目录的媒体或子文件夹封面中随机抽取一张缩略图，经高饱和模糊处理铺在顶栏下方作为氛围底图，让未滚动时的磨砂顶栏也有通透色彩层次；开始向下滚动后底图自动淡出，交由下方滚动内容透出。
- **项目数归位至大小旁**：去掉右上角「XX 项」独立角标，统一放在底部文件夹大小右侧（如 `1.6 GB · 48 项`），画面更干净。

## [0.6.5] - 2026-12-06

### 新增与改进（灯箱固定顶栏 + 磨砂 OSD + 画册级文件夹封面卡片）

- **灯箱通用自动隐藏 + 固定顶栏按钮**：
  - 顶栏右侧新增「固定顶栏」图钉按钮（`localStorage["folio.lbTopPinned"]` 持久化），图片与视频查看器共用同一套交互：未固定时移开顶部自动收起，鼠标靠近顶部 56px 或打开面板时显现，点击图钉可常驻显示。
  - 图片模式使用 `opacity + translateY` 平滑滑隐，视频模式沿用 `display: none` 保持硬件叠加。
- **视频右下角磨砂 OSD**：`.vp-osd` 改为与顶栏同款半透明磨砂玻璃质感（`rgba(10, 12, 16, 0.42)` + `backdrop-filter: blur(18px) saturate(1.2)`）。
- **全出血画册风格文件夹封面卡片**：
  - 将封面卡片改为高比例（`0.78`）圆角（`14px`）全出血海报卡片：封面图铺满整张卡片并聚焦人物上半身（`object-position: center 22%`），悬停轻微放大并上浮；右上角显示磨砂项目数胶囊，底部叠加「上淡下浓」渐变遮罩承载文件夹名称与体积，无白底断层。
  - 同步优化「详细 / 封面卡片 / 紧凑」切换胶囊样式。

## [0.6.4] - 2026-12-06

### 新增与改进（灯箱沉浸式优化 + 视频 5 秒快进/长按 3 倍速）

- **右下角 OSD 防遮挡**：将 `.vp-osd` 上移至 `bottom: 76px`（列表展开时 `148px`），不再盖住底部音量滑块与控制按钮。
- **视频快捷键升级**：
  - `← / →` 短按改为快退 / 快进 **5 秒**（控制栏按钮同步为 ±5 秒）。
  - **长按 `→`（≥260ms）切换 3 倍速播放**，右下角常驻提示 `▶▶ 3x 倍速播放中`，松开（或窗口失焦）立即恢复原倍速。
- **边缘悬停才显示左右箭头**：视频与图片灯箱的左右切换箭头默认隐藏，仅鼠标靠近屏幕左右 96px 边缘时浮现；视频模式下非悬停时使用 `display: none`，避免产生多余合成层。
- **低对比沉浸顶栏与播放态自动隐藏**：灯箱顶栏改为低对比度半透明浅灰文字与图标（悬停时高亮）；视频播放时移开顶部会自动隐藏顶栏并隐藏空闲 2.4 秒的鼠标指针，同时配合深邃影院纯黑底（`#06070a`）及去除视频区合成遮罩，最大化提升沉浸感并协助触发 NVIDIA RTX VSR / RTX HDR 硬件叠加。

## [0.6.3] - 2026-12-06

### 新增与修复（视频快捷键、OSD 反馈与 RTX VSR/HDR 硬件叠加）

- **左右键默认快进/快退 10 秒**：视频模式下 `← / →` 调整播放进度 ±10 秒（控制栏按钮同步为 ±10 秒）；`Shift+← / Shift+→` 切换上一个/下一个媒体。
- **上下键调整音量**：`↑ / ↓` 每次调节 10% 音量并持久化保存。
- **右下角实时 OSD 反馈（`.vp-osd`）**：调整进度、音量、播放/暂停、倍速、单曲循环或静音时，右下角显示清晰反馈提示（如 `进度 +10秒 (0:31)`、`音量：80%`），1.1 秒后自动隐藏。
- **恢复 NVIDIA RTX VSR / RTX HDR**：
  - 将隐藏控制栏从 `opacity: 0` 改为 `display: none` 并移除进度条 `will-change: transform`，正常播放时画面上零透明合成层。
  - `.lightbox-stage.is-video .lb-video-wrap` 增加 `padding-top: 28px` 避开顶部磨砂栏，恢复 WebView2 / Chromium DirectComposition 硬件叠加层提升。

## [0.6.2] - 2026-12-06

### 改进（视频底部渐变控制栏）

- **全宽贴底「上淡下浓」渐变控制栏**：去掉胶囊方框，将 `VideoPlayer` 控制栏改为铺满视频画面底部的线性渐变遮罩（上方完全透明过渡到下方深色），视野无遮挡且进度条更舒展。
- **仅悬停视频底部区域显示**：播放时鼠标在视频中部/顶部会自动淡出控制栏，只有指针移入视频底部 120px 区域（或暂停、拖动进度条、展开列表）时才平滑显示。

## [0.6.1] - 2026-12-06

### 新增与改进（自绘磨砂视频播放器 + 全站点击空白关闭）

- **全站弹窗与视频页点击空白快捷关闭**：
  - 为 `Modals`、`SettingsModal`、`TagDialog`、`AdScanModal`、`DuplicateModal` 所有原生 `<dialog>` 补上遮罩层点击关闭（`e.target === e.currentTarget`）。
  - 视频播放页点击视频画面外的黑色空白区（`.lb-video-wrap` / `.lightbox-stage`）同样立即退出灯箱。
- **自绘磨砂浮层视频控制栏（方案 A，`VideoPlayer`）**：
  - 替换原生 `<video controls>` 为高性能磨砂胶囊控制栏：播放/暂停、快退/快进 5 秒、宽进度条（指针捕获拖拽 + 悬停时间气泡）、`tabular-nums` 时长、倍速切换（`0.5x–2x`）、单曲循环、音量滑块与静音；2.4 秒无操作自动淡出。
  - **零每帧 React 重渲染**：播放进度通过 `requestAnimationFrame` + DOM ref（`transform: scaleX()`）直接驱动，暂停/结束立即停掉 `rAF`。
  - **胶片条按需切换**：视频模式下禁用底部悬停自动弹出胶片条并移除视频收缩动画，改由控制栏右侧按钮手动展开/收起（展开时控制栏自动上移避让），彻底解决进度条与胶片条冲突。
  - 视频快捷键支持：`Space` 播放/暂停、`Shift+←/→` 快退/快进 5 秒、`↑/↓` 调音量。

## [0.6.0] - 2026-12-06

### 新增与改进（全局 Linear/Arc 磨砂双主题 + P1–P4 升级）

- **半透明磨砂顶栏与底栏**：将 `TabBar`、`TopBar` 与 `StatusBar` 改为悬浮半透明磨砂玻璃（`backdrop-filter: blur(22px) saturate(1.35)`），画廊图片与主页内容可从上下栏下方透出；同步为侧栏、画廊、吸顶分组条、悬浮操作条设置安全内边距，并修复主页地址栏「此电脑」图标与文字未垂直居中对齐的问题。
- **全局 Linear / Arc 视觉统一**：延伸至左侧栏（圆角激活态 + 左侧靛蓝指示条）、右侧画廊（悬浮卡片、磨砂吸顶分组条、选中光环）以及所有弹窗、右键菜单与卡片化设置页。
- **主页与导航细节（P1）**：
  - 「最近访问」自动过滤盘符根目录（如 `X:\`、`P:\`），支持右键「从最近访问移除」。
  - 「最近访问」2–3 张封面拼贴自适应对分与左 1 右 2 布局，不再留白。
  - 主页顶栏限制地址栏最大宽度（`480px`），并增加「全局搜索 (`Ctrl+F`)」与「快捷键速查 (`?`)」入口。
- **交互 Bug 修复（P2）**：
  - `HomeView` 滚轮缩放改用 `{ passive: false }` 原生监听；`LightboxModal` 键盘监听改用 ref 稳定回调；`LeftSidebar` 方向键导航当 `activePath` 为子目录或不在列表时不再跳回第一行。
- **性能与磁盘健康（P3）**：
  - 新增 `prune_thumbnail_cache`（按 mtime 从旧到新 LRU 淘汰），设置 → 缓存页支持配置上限（512 MB – 4 GB / 不限制）与「按上限整理」，启动 8 秒后自动空闲整理。
  - 将 `LightboxModal`、`SettingsModal`、`AdScanModal`、`DuplicateModal`、`SearchOverlay`、`ShortcutsModal` 改为 `React.lazy` 按需分包加载，消除 500 kB chunk 体积警告。
- **快捷键速查与前端单测（P4）**：
  - 新增 `ShortcutsModal`（按 `?` 或点顶栏 `?` 按钮呼出）。
  - 引入 `Vitest` 新增 `layout.test.ts`（6 项单测），并接入 `scripts\check.cmd`；Rust 侧新增 `test_prune_thumbnail_cache_evicts_oldest`（共 15 项单测）。

### 修复（右键重命名与同类问题）

- **右键点击「重命名」无反应**：根因是 `RightPane` 右键条目前若刚用左键或直接右键选中未立即进入闭包，`triggerRename()` 无参读取了上一轮渲染的 `selectedArray`（为空）。改为 `triggerRename(paths)` 直接传入右键目标路径列表，并在批量标记广告菜单项中同步修复同一 `selectedPaths` 闭包延迟问题。
- **盘符根目录右键屏蔽无效操作**：对 `C:\`、`X:\` 等盘符根目录隐藏「重命名」「移入回收站」选项。
- **全屏弹窗期间屏蔽全局快捷键**：补充 `searchOpen`、`shortcutsOpen`、`tagTarget`、`adScanReport`、`dupFileReport`、`dupFolderReport` 拦截，避免弹窗内按键误触后台列表操作。

## [0.5.0] - 2026-12-06

### 改进（Linear / Arc 现代双主题重构）

- **双主题色板与层级重塑**：在 `theme.css` 与 `app.css` 落地 Linear / Arc 现代极简双主题：
  - **浅色主题**：暖雾灰画布（`#f6f7f9`）+ 纯白悬浮卡片（`#ffffff`）+ 柔和投影与靛蓝主色（`#4f46e5`），告别纯白平铺感。
  - **深色主题**：午夜蓝灰画布（`#0e1016`）+ `#181c26` 卡片 + 微亮内高光描边 + 柔靛蓝主色（`#818cf8`），与暗色灯箱风格彻底统一。
  - 统一加大卡片圆角（`10px–14px`）、强化数字等宽对齐（`tabular-nums`）与毛玻璃弹出层（`backdrop-filter: blur(18px)`）。
- **顶栏按场景减负**：在「此电脑」主页自动隐藏目录专属控件（全部/图片/视频/文档/压缩包、筛选文件名、视图、排序、滤镜、新建文件夹），只保留导航、地址栏、主题切换与设置，进入目录后平滑恢复。
- **主页仪表盘与「最近访问」封面墙**：
  - 增加居中限宽容器（`max-width: 1420px`）与顶部「此电脑」摘要栏（展示本地可用/总容量，自动跳过 PB 级虚拟网盘以免统计失真），并支持「按标签分组 / 平铺显示」一键切换。
  - 驱动器卡片改用着色圆角图标底托、6px 胶囊渐变进度条与右对齐使用率百分比；修复深色模式下驱动器标签文字对比度。
  - 快捷访问卡片改用按类型着色的圆角图标徽章（下载/图片/桌面/文档/用户目录/固定文件夹）。
  - 「最近访问」从纯文字胶囊升级为带缩略图拼贴封面（复用已缓存 `folderStats`）的视觉卡片网格。

## [0.4.9] - 2026-12-06

### 改进

- **「图片与视频」标签更名为「媒体」**：驱动器标签、右键二级菜单、卡片胶囊、设置页规则统一使用新名称（只有一处文案常量，全局生效）。
  - 实测右键子菜单：系统 / 应用 / 文档 / **媒体** / 云盘 / 清除驱动器标签；卡片胶囊显示「媒体」。

---

## [0.4.8] - 2026-12-05

### 改进

- **视频播放不再浪费竖向空间**：之前是常驻预留 88px 底部黑边；现在只有胶片条**浮现时**才让出 78px，平时视频铺满整个舞台。
  - 实测：胶片条隐藏时 `padding-bottom = 0`，视频高 750、底边 855；悬浮到底部时 `padding-bottom = 78`，控制条仍在胶片条上方。
- **驱动器标签统一成胶囊样式**：所有标签改为和「云盘」一致的圆角胶囊（无边框、浅色底、`999px` 圆角、10px 字体）。云盘标签与远程盘的「云盘」chip 计算样式完全相同（`rgba(0,103,192,0.09)` 底 + `rgb(0,103,192)` 字）；系统/应用/文档/图片与视频分别使用橙/蓝/绿/粉配色。

---

## [0.4.7] - 2026-12-05

### 修复 / 改进

- **视频控制条与胶片条冲突**：视频模式下给舞台底部预留 88px（`.lightbox-stage.is-video .lb-video-wrap`），原生播放控制条整体上移。实测视频底边 `y=811`，胶片条可见时顶边约 `880`，不再重叠。
- **云盘图标统一**：驱动器只要带「云盘」标签（或本身是网络盘）都用云图标。实测 Y: 与 Z: 的图标 class 均为 `lucide-cloud home-drive-icon remote`，标签统一显示「云盘」。
- **驱动器标签改为二级菜单**：右键驱动器只显示一项「驱动器标签：云盘 ▸」，鼠标移上去向右弹出 **系统 / 应用 / 文档 / 图片与视频 / 云盘 / 清除**；菜单项含当前勾选标记，贴边时自动向左翻。

### 实测

`wrapPadding:88px`、`video.bottom:811`、`filmTop:880+`；`yIcon = zIcon = cloud`；右键菜单父项 `驱动器标签：云盘` 带箭头，悬停后子菜单六项齐全。

---

## [0.4.6] - 2026-12-05

### 改进

- **灯箱顶栏瘦身**：移除「文件详情」与「复制文件路径」两个按钮；详情仍可用 `Tab` / `I` 打开，复制路径还在右键菜单里。
- **地址栏面包屑按需伸缩**：最后一级优先占用剩余空间，只有真的放不下才省略。实测长目录名从固定 160px 变为 **622px 完整显示**，`scrollWidth === clientWidth`（没有被截断）。
- **驱动器分类标签**：右键「此电脑」里的驱动器（或左侧栏）可标记为 **系统 / 应用 / 文档 / 图片与视频 / 云盘**，卡片上显示彩色标签；菜单里会标出当前标签并提供「清除驱动器标签」。
- **每个标签独立规则**：设置 →「驱动器标签」页可为每一类配置**默认视图**与**是否计算文件夹大小**；进入该盘根目录时自动套用（实测 X: 标为「应用」后进入为详细列表、跳过大小计算）。
- **多选批量标记广告**：选中多个文件后右键 →「标记 N 个文件为广告」，按文件名逐个记录。

### 实测

`chips:["应用"]`、`listRows:10 / mediaTiles:0`（标签规则生效）、`crumbWidth:622 / crumbOverflow:false`、灯箱按钮列表不再包含「文件详情」「复制文件路径」、多选菜单出现「标记 2 个文件为广告」、驱动器右键菜单出现五类标签与清除项。

---

## [0.4.5] - 2026-12-05

### 改进（灯箱）

- **顶栏更透更矮**：高度 42 → **28px**（缩了 1/3），背景透明度 0.52 → **0.36**，模糊加强到 18px；图标按钮高度同步压到 24px。
- **面板避让顶栏**：滤镜面板与详情面板统一从 `top: 36px` 开始（实测 y=36），不会再被顶栏盖住标题。
- **详情面板移到左上角**：`left: 12px; top: 36px`，与右侧滤镜面板分开。
- **新增「最大化 / 还原窗口」按钮**：灯箱内直接切换窗口最大化，不必关掉预览再放大再打开（实测 1360 → 1790 → 1360）。

### 修复（同类交互 bug 一并处理）

- **点滤镜选项图片跳到 100%**：双击/点击面板控件的事件冒泡到舞台的 `onDoubleClick`，触发了「适配 ↔ 100%」。现在舞台双击、拖拽、滚轮都会忽略来自面板与按钮的事件。
- **滚轮在滤镜面板上会缩放图片**：面板内的滚轮现在只滚面板，不再作用于图片。
- **键盘快捷键抢控件**：焦点在滑块/单选/复选框时，方向键、空格、`1`、`Tab` 会被灯箱快捷键拦截，导致调滤镜时图片缩放/切图。现在输入控件内只放行 `Escape` 与 `Tab`。

### 实测

WebView2 调试端口：`topbar h=28`、`stage 1360×860`、`drawer y=36`、`info {x:12,y:36}`、面板内双击/滚轮后百分比不变（10% → 10%）、聚焦单选后按 `1` 百分比不变、失焦后按 `1` 变 100%、最大化解锁 1360→1790→1360。

---

## [0.4.4] - 2026-12-05

### 改进

- **灯箱顶栏改为半透明浮层**：42px 顶栏重新浮在图片上方，背景 `rgba(10,12,16,0.52)` + `backdrop-filter: blur(14px)`，图片可以铺满整个窗口、从顶栏下透出来；底部加一条 1px 细分隔线。
- 舞台恢复铺满窗口（适配比例按整窗计算），图片与顶栏重叠的部分有磨砂遮挡，不影响按钮可读性。
- 外壳改用 `overflow: clip`：彻底禁止程序化滚动，杜绝之前 `scrollIntoView` 把外壳滚走的问题再次出现。

### 验证

WebView2 调试端口实测：`topbar = {y:0,h:42}`、`stage = {0,0,1360,860}`、`img = {y:0,h:860,w:645,x:358}`（水平居中）、`shellScroll = 0`、`background-color = rgba(10,12,16,0.52)`、`backdrop-filter = blur(14px) saturate(1.1)`。

---

## [0.4.3] - 2026-12-05

### 修复

- **打开灯箱顶栏消失、切图后主图上移**：根因是缩略图条的 `scrollIntoView({ block: "nearest" })` 会连带滚动 `overflow: hidden` 的 `.lightbox-shell`（实测 scrollTop = 61px），把顶栏顶出可视区、整块画面往上挪。改为**只横向滚动胶囊条容器**（`container.scrollTo`），不再触碰祖先。
  - 用 WebView2 调试端口实测：修复前 topbar.y = -61、stage.y = -19、shell.scrollTop = 61；修复后 topbar.y = 0、stage.y = 42、shell.scrollTop = 0，切图与悬停胶片条时保持不变。

---

## [0.4.2] - 2026-12-05

### 修复

- **顶栏消失 / 图片下沉**：灯箱布局从「全部绝对定位」改成真正的文档流——
  - 顶栏回到常规流（42px，`flex-shrink:0`），**不可能再被大图盖住**；
  - 舞台改为 `flex:1`，图片在其中居中；
  - 胶片条仍然固定在底部浮层，出现/隐藏不再引起主图位移；
  - 适配比例按「窗口高 − 42px」计算，图片始终完整落在可视区域。

---

## [0.4.1] - 2026-12-05

### 修复

- **点开就是 1:1**：`imgW` 的回退链用了 `??`，而探测结果未就绪时 `probeW` 是 `0`（不是 null），于是 `fitScale` 退化成 1、先按原始像素铺满再跳到适配。改为 `||` 回退，并在尺寸未知时用 `max-width/height: 96%` 兜底，打开即为适配窗口。
- **图片居左**：位置改为 `left/top: 50% + translate(calc(-50% + pan))`，不再依赖舞台元素测量值，无论如何都严格居中。
- **顶栏看不到**：去掉顶栏自动隐藏，改为常显（42px），不再需要把鼠标移到顶部才出现。
- **右键菜单被滚轮"滚掉"**：移除 `window blur` 关闭（WebView2 滚动/焦点切换会误触发），并在菜单上拦截滚轮，避免菜单与下方内容错位。

---

## [0.4.0] - 2026-12-05

### 新增 / 改进（大图查看器）

- **Tab 详细信息**：按 `Tab`（或 `I`）打开详情面板，显示文件名、大小、修改日期、图片信息（宽×高 + 格式 + 色度采样，如 `8742×11656 (jpeg, YUV420)`）、旋转信息；视频显示编码与是否带音轨。数据来自新增的 `probe_image_info` 命令（解析 JPEG SOF/EXIF、PNG 色彩类型）。
- **顶栏瘦身 + 自动隐藏**：高度降到 42px，鼠标离开顶部 1.6 秒自动收起，靠近顶部再出现；右上角图钉可固定。舞台改为铺满整个窗口，主图可用面积明显变大。
- **胶片条悬浮化**：默认沉到底部，鼠标移到屏幕下方才浮现，带图钉可固定；在胶片条上滚动滚轮 = 上一张/下一张（上=上一张，下=下一张）。
- **滚轮智能缩放**：指针在图片上 → 以鼠标位置为中心缩放；在空白处 → 切换上一张/下一张。设置里可改为「始终缩放 / 始终翻页」，并可切换缩放锚点（跟随鼠标 / 图片中心）。旧配置会自动迁移到智能模式。
- **真实缩放比例**：百分比显示的是「图片像素 → 屏幕像素」的真实比例；打开时默认适配窗口（如 8%），「1:1」按钮或 `1` 键回到 100% 原始像素，`0` 键回到适配。双击在适配与 100% 之间切换。
- **平移**：放大到超出窗口后可直接拖动画面，边界自动收住。

### 修复

- **「在资源管理器中定位」定位错目录**：原来用 `arg("/select,<path>")`，含空格或中文的路径会被再次转义，Explorer 打开的是默认文件夹。改为 `raw_arg("/select,\"<path>\"")`，盘符根目录直接打开盘符。

---

## [0.3.0] - 2026-12-05

### 新增

- **索引库 + 全局搜索**：在设置里把套图根目录加为索引库，`Ctrl+F` 打开全局搜索，按名称/路径匹配，可按类型和标签过滤，↑↓ 选择、Enter 打开、右键在资源管理器定位。索引写入 `%APPDATA%\com.folio.explorer\file_index.json`，随时可重建；单次最多 50 万条，超出会提示。
- **标签**：右键任意文件/文件夹 →「编辑标签…」，支持多标签、自动补全已有标签。标签写在**根目录内的 `.folio/meta.json`**（相对路径为键），所以把整个文件夹搬到别的盘、改名，标签都跟着走；索引丢了重建即可，标签不受影响。
- **重复文件清理**：大小分组 → 首尾各 128 KB 指纹 → 整文件指纹三层比对，避免误删；结果按可回收空间排序，默认每组保留第一项，勾选后移入回收站。
- **重复套图文件夹**：按「套图关键词」（默认 套图/写真/合集/cosplay…，可在设置里改）挑出候选目录，再用「文件名 + 大小」的排序列表做签名，签名相同即视为同一套图，默认保留第一组。
- 设置新增「索引与标签」页：索引库增删、重建索引、索引条数、关键词编辑、两种重复扫描入口。
- 新增 IPC：`list_roots` / `add_root` / `remove_root` / `get_tags` / `set_tags` / `list_tags` / `rebuild_index` / `index_stats` / `search_index` / `scan_duplicate_files` / `scan_duplicate_folders`。
- 新增依赖：`walkdir`、`xxhash-rust`。

### 说明

- 索引是缓存，标签才是数据：换盘后把新路径加回索引库并重建，旧标签自动生效。
- 重复文件的第三层是整文件指纹——首尾相同但中间不同的文件不会被误判。
- 重复套图签名只看「文件名 + 大小」，同一套图被重新压缩过（大小变了）不会被识别，属预期取舍。

---

## [0.2.0] - 2026-12-05

### 新增
- **目录实时监听**：用 `notify` 监听当前浏览目录（非递归），外部新增/删除/改名在 400 ms 防抖后自动软刷新（保留缩略图代际，不闪白）。自己触发的文件操作运行期间与结束后 1.2 s 内不响应，避免自我刷新风暴。
- **系统剪贴板互操作**：复制/剪切时向系统剪贴板写 `CF_HDROP` + `Preferred DropEffect`，于是 Folio 里 Ctrl+C 可以直接到资源管理器 Ctrl+V，反过来也成立；粘贴优先读系统剪贴板，读不到才退回 Folio 内部剪贴板。
- **操作队列**：复制/移动/删除改成后端串行队列，逐项执行并上报进度（120 ms 节流），右下角任务卡片显示「已处理/总数、当前文件、进度条」，可随时取消；完成或取消后自动刷新列表并提示结果。单文件仍复用原有同步实现（冲突策略、递归复制、回收站），队列只负责切分/上报/取消。
- 新增 IPC：`enqueue_operation` / `cancel_operation` / `set_watched_directory` / `set_system_clipboard` / `get_system_clipboard`。
- 新增依赖：`notify 9`；`windows` crate 增加 `Win32_System_DataExchange` / `Win32_System_Memory` / `Win32_System_Ole` features。

### 说明

- 任务 id 改为**前端生成**后再入队：否则「入队 → 任务瞬间完成 → 完成事件」可能早于 invoke 返回，等待者会永远等不到结果。
- 跨应用「剪切-粘贴」后系统剪贴板不会自动清空，重复粘贴会得到「文件不存在」的失败项，属已知限制。

---

## [0.1.3] - 2026-12-05

### 修复

- **视频「有控件、没画面」且不报错**：WebView2 遇到没有解码器的编码（HEVC/H.265 最常见）时**不会触发 `error` 事件**，只会停在 `readyState=1`，所以上一版的错误面板根本不会出现。现在：
  - 新增 Rust `probe_media`：只读文件头、尾各 8 MB，识别容器（mp4 / mkv / avi）与视频编码（hevc / h264 / av1 / vp9 / mpeg4），以及是否带音轨。
  - 灯箱给视频挂 **4 秒看门狗**：到时仍没解出画面，就把原因写清楚——「HEVC/H.265 需要系统安装 HEVC 解码器」「编码不支持」「文件损坏或被占用」——并给出「用系统播放器打开 / 重试」。
  - 视频标题旁显示编码徽标（`HEVC` / `H264` / `AV1`…），`<video>` 增加 poster（Shell 缩略图），没画面时至少能看到一帧。
  - 新增 `test_probe_media_detects_hevc` 单测。

### 说明

- 本机 `Get-AppxPackage` 里没有 HEVC 扩展，而套图目录里的 mp4 基本都是 `hvc1`，与「玻璃黑色播放器」现象完全吻合。要在窗口内播放，需要装微软商店的「HEVC 视频扩展」；否则用系统播放器（自带解码器）打开。

---

## [0.1.2] - 2026-12-05

### 修复

- **删除后整页重载（真凶）**：`copy/move/delete/rename/batch_rename/create_folder` 每次都 `folder_stat_cache.clear()`，等于把当前目录里所有文件夹的大小与封面全部作废，画廊里的卡片只能重算 → 一片灰。现在改成只失效「被改动项本身 + 它的父目录」，配合 `keep_generation`，删除后剩余缩略图与封面不再重新加载。
- **返回上级丢失滚动位置**：原来导航时会把位置清零。现在按「标签页 + 目录」记住滚动位置，点进子目录再返回会回到原处；目录内容加载完后再补一次定位，避免列表还没出来时设置无效。
- **地址栏失焦误导航**：点开地址栏后点到别处不再跳转，只有 Enter 才提交。
- **右键菜单在放大 UI 下溢出屏幕**：改为按菜单实际渲染尺寸贴边（原来是写死的 210×34）。
- **弹窗提交失败静默**：失败时弹窗保持打开并显示错误原因；批量重命名的序号/位数输入为空或非法时不再产生 `NaN` 文件名。

### 性能

- **缩略图请求尺寸**：只按「显示尺寸 × 像素比 × 1.1」取图（原来是 ×1.45），480px 的格子从请求 1024px 降到 768/800 桶，解码与缓存都省一截。
- **JPEG 大图缩放解码**：改用 `jpeg-decoder` 按 1/8~1/1 先缩小解码，再 `fast_image_resize` 精确缩放；2000 万像素照片的解码量降到 1/16~1/4，EXIF 方向依旧保留。新增单测覆盖。
- **首屏尺寸探测**：目录一次只探测前 400 张图的宽高，其余交给「图片加载后按真实比例校正」，几千张图的目录首屏明显更快。
- **启动盘符枚举**：用 `GetDriveTypeW` 判断盘符存在与类型，网络盘/光驱跳过卷信息与容量查询——断连的映射盘不再把启动拖住几秒。

### 新增

- 记住窗口大小、位置与最大化状态（`tauri-plugin-window-state`）。
- 广告提示条新增「以后自动清理」：一键开启自动清理并立刻处理当前命中的文件。

---

## [0.1.1] - 2026-12-05

### 修复

- **删除文件后整页重载**：删除 / 移动 / 重命名 / 撤销后不再推进缩略图代际（`keep_generation`），虚拟容器不重建、`<img>` 地址不变，剩下的缩略图不会再一起闪白重载。手动 `F5` 仍会推进代际以保证读到磁盘最新状态。
- **视频打不开时一片黑**：灯箱给 `<video>` 加了 `onError` 处理与加载态，现在会显示具体错误码与原因（HEVC/H.265、AV1 等 WebView2 不支持的编码；文件被占用或损坏），并提供「用系统播放器打开」「重试」两个出口。

### 新增

- **广告文件标记**：在画廊里右键任意文件 →「标记为广告文件」，Folio 记住该文件名（大小写不敏感），可随时取消。
- **进入目录自动识别**：打开任何包含同名文件的文件夹时，右侧顶部会浮出提示条，列出命中的文件，可一键移入回收站或本次忽略。
- **扫描清理**：设置 →「广告清理」页可管理标记、开启「进入文件夹后自动清理」，或手动「扫描当前文件夹 / 全盘扫描」。扫描走 Rust 后台遍历（20 秒预算、2000 条上限、跳过回收站/系统/`node_modules` 等目录），结果先列成清单，勾选确认后才移入回收站。
- 新增 `scan_ad_files` IPC 命令与对应 Rust 单测。

### 变更

- 版本号统一升到 0.1.1（`package.json` / `Cargo.toml` / `tauri.conf.json`）。
- 建立版本控制：`.gitignore` / `.gitattributes` / `.editorconfig`，以及 `README.md`、`CHANGELOG.md`、`docs/BUILDS.md` 三份维护文档（基线提交 `a8f5545`，标签 `v0.1.0`）。
- 新增 `scripts/check.cmd`（前端类型检查 + Rust 单测）与 `scripts/release.cmd`（一键构建打包并打印哈希行）。

---

## [0.1.0] - 2026-12-05

首个可用版本。对应打包产物 `folio_explorer.exe`（SHA256 见 `docs/BUILDS.md`）。

### 新增

**窗口与导航**
- 无边框自绘窗口（1360×860，最小 900×600），标签条兼任标题栏拖动区，自带最小化/最大化/关闭。
- 多标签页：新建、复制、关闭、关闭其他、关闭右侧、`Ctrl+1…9` 快速切换、中键关标签。
- 左侧导航：快捷访问（可固定）、此电脑（磁盘容量条、云盘标记）、最近访问、当前目录子文件夹（懒加载子树、已访问打勾、行内过滤）。
- 地址栏面包屑：中键新标签打开、双击/点空白处切换为可编辑路径输入。

**浏览与排版**
- 右侧四段式分组：文件夹 / 其他文件 / 视频 / 图片，各自可折叠，分组表头吸顶。
- 文件夹三种外观：详细表格（大小/项目数/创建时间/修改时间）、封面卡片（4 图拼贴）、紧凑标签。
- 画廊两种排版：方块（等宽等高等距）与等高（justified，按真实宽高比）；虚拟滚动 + 前后 2 行 overscan。
- `Ctrl+滚轮` 缩放缩略图（84–560 px）、列表行高（28–56）、文件夹卡片宽（160–320）、主页卡片（85–150%）。
- 9 种排序（名称/创建/修改/大小/类型 × 升降序），名称用自然排序（`0002` 在 `10` 之前）。

**筛选与搜索**
- 类型筛选（图片/视频/文档/压缩包）触发递归扫描，并保持筛选作用域；离开该子树后自动重置为「全部」。
- 文件名实时过滤（同时匹配所在相对目录名），无结果时给出可一键清除的空状态。

**缩略图与预览**
- 自定义 `thumb://` 协议：内存 LRU（64 MB）+ 磁盘缓存 + 代际取消 + JPEG q85。
- 视频封面走 Windows Shell 缩略图（`IShellItemImageFactory`），失败时回退到 `<video>` 首帧。
- 图片解码支持 EXIF 方向、AVIF/HEIC 等交由 WebView2 原生渲染的兜底。
- 灯箱：缩放（0.25–8×）、适配、旋转、拖动平移、滚轮缩放/翻页可切换、胶片条、信息面板、复制路径、快速移动、删除、系统打开。

**文件操作**
- 复制 / 移动 / 删除（回收站或永久）/ 重命名 / 批量重命名（前缀 + 起始序号 + 位数，支持环形交换）/ 新建文件夹。
- 冲突策略三选一：自动改名、跳过、覆盖。
- 剪贴板（复制 / 剪切，剪切项半透明显示）+ 撤销栈（移动、重命名，最多 20 条）+ Toast 提示。
- 批量操作条：已选数量与总大小、移动到/复制到常用目录、固定目标目录、新建并移入。

**拖放**
- 拖出到资源管理器：原生 OLE 拖放，带缩略图预览，拖拽结束后自动刷新。
- 拖入：拖到左树文件夹、主页磁盘卡片或右侧空白处；同目录拖拽自动忽略，内部拖拽 350 ms 内判定。

**图像滤镜**
- 柔化、锐化（3×3 卷积核）、伽马、负片、亮度、对比度、饱和度；插值可选 Bilinear / Bicubic / Lanczos。
- 滤镜同时作用于灯箱与相册缩略图（可关闭「同步应用到相册缩略图」）。

**设置与外观**
- 设置面板五页：外观、滤镜、类型默认视图、行为、缓存。
- 主题 auto / light / dark、全局 UI 缩放（90–140%）、圆角/间距/悬停缩放等细节开关。
- 按类型记住默认视图（图片默认等高、文档默认列表等）。
- 缩略图缓存查看与一键清空、清除「已访问」标记、恢复默认设置。

### 本轮打包内容（2026-12-05 14:43）

- 视频与图片分栏展示。
- 缩略图加载加速（内存/磁盘双层缓存 + 代际取消 + 快速缓存命中不排队）。
- 筛选后保持视图与滚动位置。
- 筛选作用域离开子树后重置。
- 文件夹封面随机展示（蓄水池抽样 + 洗牌）。

### 已知问题

见 `README.md` 的「已知问题 / 待办」。
