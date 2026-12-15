# 构建产物记录

git 不跟踪二进制，这份表把「exe ↔ 源码提交 ↔ 打包时间」对上。**每次打包后追加一行**。

查看哈希：

```powershell
Get-FileHash .\src-tauri\target\release\folio_explorer.exe -Algorithm SHA256
```

| 打包时间 | 对应提交 | exe 大小 | SHA256（前 16 位） | 变更摘要 |
| --- | --- | --- | --- | --- |
| 2026-12-15 21:38 | `e25988a` | 18.81 MB | `10462C87A14C66D2` | 删除同步清理缩略图、搜索索引、标签与前端死链（Wave 65，策略 A）：新增 `thumb_manifest.rs` 维护「原路径 → 缩略图缓存文件名」反向映射表（`index/thumb_manifest.json`，懒加载 + 4 秒防抖落盘 + 迁移跟随 + 退出 flush）；回收站与永久删除均同步清除内存 LRU、拦截在途写队列并在后台线程删除磁盘 `.jpg`，手动清空/LRU 淘汰同步维护映射；`index.rs` 增量剔除被删文件/子树并异步重写 `file_index.json`；`library.rs` 仅在永久删除时同步清理 `.folio/meta.json` 标签；`fs_ops` 与前端 `deletedPathCleanup.ts` 同步清除文件夹统计子树、最近访问/收藏/目标/隐藏/独立排序与目录 LRU 缓存；Vitest 274（+6）、Rust 130（+9）、i18n 0 |
| 2026-12-15 20:26 | `10af59d` | 18.74 MB | `04FAEB27199FA0E4` | 设置页搜索、主页封面样式对齐、GitHub 仓库直达与 README 门面（Wave 64）：新增 `settingsSearch.ts` 跨 13 页中英文关键词搜索与 `SettingsModal` 顶栏搜索框（支持 `Ctrl+F` / 方向键选择 / `Esc` 先清词 / 自动跳页滚动并高亮匹配项）；`storage.ts` 补充 `--folder-cover-aspect-ratio` 变量，主页「最近访问」封面卡片完全对齐目录设置的封面比例、圆角、拼图缝隙、卡片间距、悬停微放大与大小显示开关；关于页 GitHub 按钮直达 `https://github.com/swyh-111/Folio`；新增 `docs/screenshots/` 5 张实机展示图并全面升级 `README.md`；Vitest 268（+3）、Rust 121、i18n 0 |
| 2026-12-14 22:32 | `c371345` | 18.74 MB | `2C75E09C7E3F1232` | GitHub 自动更新检测与 1.0.0 正式版发布（Wave 63）：统一升级版本号至 `1.0.0`（`package.json` / `tauri.conf.json` / `Cargo.toml` / `README.md` / 关于页同步显示 `v1.0.0`）；新增 Rust 原生 WinHTTP 更新检测模块 `updater.rs`（`check_for_updates`，零额外 TLS 依赖、自动复用系统代理，支持 `api.github.com` 限流时自动回退网页 302 跳转解析 tag、无 Release 静默返回）；启动后后台静默检测 `swyh-111/Folio` 最新 Release，有更新自动弹出 `UpdateModal`（版本对比/发布日期/更新说明/直链与 GitHub 下载/忽略此版本/稍后提醒），无更新或离线完全静默不弹窗；关于页新增手动「检查更新」按钮；Vitest 265（+4）、Rust 121（+4）、i18n 0 |
| 2026-12-14 21:37 | `66a5bd3` | 18.35 MB | `D78D920DD00C2440` | 最近访问底层直达与单条右键删除、主页默认平铺、组图关键词留空、地址栏自动折叠与关于页 GitHub（Wave 62）：新增 `recentFolders.ts` 仅保留实际访问的最底层目录（逐层进入自动替换父目录、返回父目录中转不污染历史、启动清洗旧残留）并给侧边栏最近访问补齐右键菜单与归一化路径单条移除；`loadHomeGroupByTag` 默认改为 `false`（主页默认平铺展示）；`DEFAULT_SETTINGS.setFolderKeywords` 改为空数组（附一次性旧内置默认词迁移），Rust `dupes.rs` 空关键词自动匹配全部子文件夹；全界面「套图」文案统一改为「组图」并修复 `.setting-textarea` 下间距；地址栏新增 Windows 资源管理器风格超长路径左侧自动折叠（`«` 展开菜单支持单击跳转、中键新标签与拖放定位，无横向滚动条）；关于页「B 站主页」替换为 GitHub `https://github.com/swyh-111`；Vitest 261（+7）、Rust 117（+1）、i18n 0 |
| 2026-12-13 20:20 | `30ea46c` | 18.35 MB | `66C740EE182E7869` | 根治灯箱跨目录后画廊全灰占位与闪退（Wave 61）：`handleStepSiblingFolder` 探测候选同级目录强制 `keepGeneration = true` 避免后台暗中推进 `ACTIVE_GENERATION`；`useExplorerStore` 抽离 `shouldReplaceOptimisticListing`，当后端返回的 `generation` 与乐观缓存代际不一致时强制更新 `listing`（杜绝永久卡死在旧代际被 `thumb://` 返回 204）；彻底修复 `MediaTile` 将 `useFallback` 派生出的 `srcUrl` 放入重置 `useEffect` 依赖导致缩略图失败时在 `thumb://` 与 `asset://` 之间无限死循环并撑爆内存闪退的严重缺陷；Vitest 254（+3）、i18n 0 |
| 2026-12-13 20:13 | `3ce9f3a` | 18.35 MB | `4033BC7A03689C44` | 修复列表模式表头悬浮偏移与排序范围分段留白（Wave 60）：将 `.list-header` 移至 `.right-pane-wrap` 下改为 `position: absolute; top: 80px` 紧贴顶栏正下方，配合 `.right-pane.is-list-mode` 的 `padding-top: 112px` 与 `scrollbar-gutter: stable` 彻底消除 `position: sticky` 与 `scroll-padding-top` 叠加导致表头悬空压在列表行上的错位；提高 `.fluent-popover.sort-popover .mini-segmented.sort-scope-segmented` 优先级以 `1fr 1fr` 满宽平分「统一排序 / 独立排序」并收窄弹窗至 176px；Vitest 251、i18n 0 |
| 2026-12-13 20:04 | `b578c75` | 18.35 MB | `CCA8C4B6726B0B34` | 文件夹独立/统一排序、剪贴板状态栏优化、右键菜单贴底防裁切与单击打开稳定（Wave 59）：新增 `folderSortScope`（统一/每文件夹独立）与 `folderSortPrefs`（最多 512 个目录记忆并纳入配置备份），顶栏「排序」下拉底部与「设置 → 文件夹」均支持切换及重置；复制粘贴后自动收起底栏剪贴板胶囊（仍支持连续 `Ctrl+V`）并新增 `×` 手动关闭键；`ContextMenu` 改用不受 `folio-pop-in` `scale(0.94)` 影响的 `offsetWidth`/`offsetHeight` 定位并增加底部 18px 留白（主/子菜单同步生效），根治底部菜单项被遮挡；修复 `RightPane` 单击打开文件夹被残留 `selectedPaths.size > 0` 拦截导致偶发需双击的问题，并将拖拽起手阈值放宽至 10px；Vitest 251（+5）、i18n 0 |
| 2026-12-13 19:50 | `fa5036f` | 18.35 MB | `47351D9C4940EFD1` | 拖拽移除文件名浮框遮挡 + 隐藏按钮小圆点改为仅当前页提示（Wave 58）：删除窗口内拖拽跟随光标的文件名浮框，悬停地址栏面包屑时仅显示正下方 `↗ 移动到 / 复制到 <名称>` 浮窗不遮挡（悬停侧栏/卡片/标签页保留轻量动作提示卡）；顶栏隐藏显示按钮的 `hiddenItemCount` 改为统计当前页（当前目录 `listing.entries` / 主页最近访问）实际命中的隐藏项数，无隐藏项页面不再显示右上角紫色小点；Vitest 246、i18n 0 |
| 2026-12-13 19:34 | `d40fb92` | 18.35 MB | `B8EEB8168F03EF7D` | 地址栏末级面包屑自适应宽度 + 窗口内 60fps 实时拖拽反馈（Wave 57）：修复 `.crumb-wrap:last-of-type` 撑满整条地址栏，末级文件夹名悬停/高亮区域紧贴文字长度并保留右侧空白点击编辑；新增 `useInAppFileDrag.ts` 解决 Windows OLE `DoDragDrop` 阻塞 Tauri 主事件循环导致拖过 `X:\` 无反馈的问题，实现 60fps 实时 Windows 11 柔和深灰胶囊高亮、对齐各级面包屑中心的 `↗ 移动到 / 复制到` 浮窗卡、`Ctrl`/`Shift` 实时切换、跟随胶囊及拖出窗口边缘（2px 内）无缝移交系统原生拖拽；补齐列表行隐藏项弱化样式；Vitest 246、i18n 0 |
| 2026-12-13 16:09 | `dd47be3` | 18.35 MB | `0E18FBD465334134` | 封面刷新三联动、机械盘空封面根治、灯箱跨目录稳定、软件内隐藏、Win11 地址栏拖拽与封面清晰度（Wave 56）：新增「每次进入目录刷新封面」开关、顶栏刷新（F5）立刻换封面、文件夹右键「刷新封面」（多图强制刷新保证首图轮换）；放宽扫描预算（1800/600ms）+ 2000ms/24 目录轻量封面抢救 + 绝不缓存空超时 + 启动自动剔除旧版 `≥ 0 B` 毒化条目；修复上一目录媒体多于下一目录时旧 `lightboxIndex` 越界导致灯箱退回文件夹页的竞态并同步 `typeFilter`/隐藏过滤；新增软件内「隐藏文件/夹」（顶栏眼睛按钮 + 右键隐藏/取消隐藏 + 可选同步 Windows 隐藏属性 + 恢复全部隐藏）；地址栏拖拽升级为整条包围盒命中 + Windows 11 深色胶囊与跟随各级的「↗ 移动到 / 复制到」浮窗卡；新增 5 档封面清晰度（单张智能 800/1024px）+ 按张数动态推荐 + 一键清除重建缩略图；Vitest 246（+23）、Rust 116（+8）、i18n 0 |
| 2026-12-13 15:14 | `6e4e682` | 18.32 MB | `082738E8923687A9` | 文件夹封面外观丰富化、设置页修复与启动图片提速（Wave 55）：新增文件夹封面图片数量（1/2/4）、封面比例（16:9/标准/1:1/3:4）、卡片圆角（0–24px）、拼图缝隙（0–8px）、修改日期/大小项数开关与悬停微放大开关（全部纳入配置备份）；放宽卡片宽 120–640、间距 0–48、行高 22–80、主页卡片 60–220%、界面缩放 70–180%（设置/顶栏/底栏/Ctrl+滚轮全口径一致）；修复设置页最后一行卡片缺底边；重塑「广告清理」页撑满高度并加入列表过滤搜索；修复重启后主页「最近访问」不自动加载封面（后台 `generation=0` 预热通道）；确定性封面抽样（按路径+mtime 跨重启命中缩略图磁盘缓存）+ `folder_stat_store.rs` 磁盘持久化（2048 条 LRU）+ 封面 2 批并发 + 虚拟列表 `loading="eager"` 与 384px 缓存桶对齐；Vitest 223（+12）、Rust 108（+12）、i18n 0 |
| 2026-12-13 14:46 | `fbf9788` | 18.57 MB | `08B75F17E39FFD1C` | 侧边栏氛围毛玻璃重塑、顶栏精简与灯箱幻灯片顶栏修复（Wave 54）：修复灯箱自动放映/翻页时未固定顶栏因 `setTopBarHot(false)` 误缩回，且打开幻灯片设置弹层时保持顶栏可见；移除顶栏「新建文件夹」与「快捷键速查」两个冗余按钮（保留右键新建与 `?` 速查）；重塑左侧边栏接入画廊氛围柔光底图与统一磨砂蒙层、定制 6px 自动淡隐细滚动条、收紧驱动器行为轻量盘符+右对齐剩余空间+2.5px 中性进度条（上区限高 40%）、分区计数徽标与折叠状态持久化（`uiPrefs.ts`）、通透浮雕选中胶囊与 2px 悬停分隔导轨；Vitest 211（+5）、Rust 96、i18n 0 |
| 2026-12-13 13:54 | `94fefc3` | 18.57 MB | `930F900EEC5167B5` | 统一滚轮与键鼠设置入口，消除冲突与过期提示（Wave 53）：移除「操作与拖拽」中与鼠标页冲突的「查看器滚轮行为」下拉并去掉视频滚轮反向覆盖分支；删掉鼠标/键盘页底部自相矛盾的旧灰框提示；明确资源管理器「鼠标左键」与「操作与拖拽」单击设置的覆盖关系并在覆盖时提供一键跳转；同步 `?` 快捷键速查弹窗（Space / 滚轮 / 双击 / `Shift+右键`）；Vitest 206、Rust 96、i18n 0 |
| 2026-12-13 13:18 | `536cf8f` | 18.57 MB | `B4A793453D030BD1` | 复制 / 移动实时速率与字节级进度 + Windows 原生右键菜单（Wave 52）：Rust 1 MiB 流式拷贝 + 250ms 预算总字节预估 + 每 120ms 上报 EMA 平滑速率与字节百分比（支持大文件中途取消并清理临时文件）；右下角进度卡实时展示「速率 · 百分比」；新增 `shell_menu.rs` 在专用 STA 线程通过 `IContextMenu` / `IContextMenu2/3` 弹出原生 Windows 右键菜单（支持单选、同目录多选、7-Zip/Bandizip/WinRAR 子菜单与图标）；条目 / 文件夹 / 空白处右键新增「Windows 原生右键菜单」并接通 `Shift+右键` 直呼；Vitest 206（+3）、Rust 96（+11）、i18n 0 |
| 2026-12-13 13:01 | `b2c5b73` | 18.50 MB | `11FAAAEE3902D27C` | 搜索历史回退、并行搜索提速与键鼠映射全面修复（Wave 51）：历史栈记录 `searchQuery` 并缓存搜索结果，搜索→进子文件夹→后退 0ms 回到原搜索结果页；修复搜索结果中文件夹卡片一直卡「计算大小中…」；TopBar 接入中文 IME 合成保护且防抖 150ms；Rust 递归搜索改为 4 线程并行遍历 + 零分配 `QueryMatcher`；补齐图片/视频默认键鼠展示、改下拉自动启用、接通视频 6 项鼠标映射与 `VideoPlayer` 单击/双击回调、新增恢复当前场景默认按钮及 v1→v2 配置迁移；Vitest 203（+21）、Rust 85（+3）、i18n 0 |
| 2026-12-13 12:34 | `e8f63a5` | 18.14 MB | `F5542E815FB94B29` | 第三批架构瘦身与偏好收口（Wave 50）：新增 `uiPrefs.ts` 集中管理 8 个散落 UI `localStorage` 键，界面组件零直接 `localStorage` 访问；清理 `SettingsModal.tsx` 231 行 `{false && ...}` 死代码并抽出 `AppearanceSettingsTab` / `CacheSettingsTab`（2,401 → 1,432 行）；`RightPane.tsx` 抽出 `MediaTile` 与 `useMarqueeSelection`（2,469 → 1,850 行）；`useExplorerStore.ts` 抽出 `useOperationQueue` 与 `useFolderStats`（1,976 → 1,655 行）并统一正反斜杠失效归一；Vitest 182（+29）、Rust 82、i18n 0 |
| 2026-12-13 11:08 | `16822f5` | 18.13 MB | `931FE195CEE7E697` | 第二批性能优化（Wave 49）：Rust 后端关键字搜索下沉（`list_directory_recursive` 支持 `query` 参数、在 `metadata()` 前提前过滤、目录名命中短路、独立 `RECURSIVE_SEARCH_SEQ` 取消旧扫描不闪白、25 万条访问上限防止大盘漏搜）；前端新增 `searchScope.ts` 实现未截断 0ms 本地收窄与在途防重竞态；文件夹统计缓存升级为 2048 容量 O(1) 均摊 LRU + Windows 大小写/斜杠归一，`list_directory` 跳过 `covers_only` 体积回填；Vitest 153（+21）、Rust 82（+8）、i18n 0 |
| 2026-12-13 10:40 | `57584d1` | 18.37 MB | `28AA83EE5E68E5A5` | 第一批 P0/P1 修复与性能去重（Wave 48）：资源管理器鼠标映射统一到全部视图并修复中键/右键对非文件夹误开新标签；移除 `App.tsx` 硬编码快捷键双轨冲突并纳入 `Shift+Delete`；`viewerInput.ts` 内存缓存 + `settingsBackup.ts` 与磁盘镜像纳入三套键鼠备份与重置；合并 `RightPane` 无依赖 `useEffect` 并消除封面/体积双重扫描；`requestFolderCovers`/`requestFolderSizes` 切目录立即 `break` 并清在途集合；`invalidateFolderStats` 全祖先链大小写不敏感失效并补齐重命名/新建/撤销/外部监听；多标签切换保留递归搜索无闪烁；Vitest 132（+20）、Rust 74、i18n 0 |
| 2026-12-13 10:12 | `0646a1a` | 18.37 MB | `40E0EF5D3A103043` | 文件夹封面卡片底部改为「日期 + 右侧大小·条目数」，大目录（>150 个文件夹）按可视区域分批补算体积，滚动到哪补到哪；实测 160 文件夹目录 1.5s 内显示 `28.5 KB · 1 项`；Vitest 112、Rust 74 |
| 2026-12-12 20:31 | `945bb6c` | 18.37 MB | `87C21F819EE05544` | 搜索结果稳定：F5 / 文件监听 / 切标签 / 切回「全部」等刷新后，只要搜索词还在就自动重拉递归结果，不再被子文件夹内容「搜不到」；清空搜索时类型筛选保持自身递归列表；`refreshAll` / `switchTab` / `changeTypeFilter` 在搜索时直接递归加载；搜索框占位精简为「搜索」，完整说明移到 tooltip；实测 `C:\Windows` 搜 `notepad` 5 项、F5 后仍 5 项，图片筛选与清空组合正常；Vitest 112、Rust 74 |
| 2026-12-12 18:35 | `b955605` | 18.37 MB | `1DDFF9599C6FF015` | 删除后文件夹卡片破图：后端统计缓存改为按祖先链失效（外层卡片的递归抽样封面会重扫），前端删除 / 移动 / 复制后主动丢弃受影响的 folderStats，封面加载失败直接隐藏该格；新增祖先失效单测；实测删除子目录图片后外层卡片从「3 格封面」变为「0 B · 1 项 + 空文件夹图标」，无破图；Vitest 112、Rust 74 |
| 2026-12-12 18:08 | `63c2838` | 18.37 MB | `855F44E4D1A93C70` | 文件夹卡片「N 项」改用直接子项数（`FolderStat.entry_count`，精确 read_dir 统计并跳过隐藏 / 系统项），与进入后状态栏一致；顶栏搜索自动递归当前目录及子文件夹（220ms 防抖、保留缩略图代际、结果含子文件夹、受递归上限保护）；切换目录自动清空搜索框；占位文案改为「搜索当前目录及子文件夹…」；实测 `album_c` 显示 2 项、深层文件可被搜到、跨盘跳转后搜索框为空；Vitest 112、Rust 73 |
| 2026-12-12 17:35 | `7e64267` | 18.35 MB | `E6F2A3CA660710B5` | GIF 缩略图悬停播放：悬停 140ms 后在缩略图上叠加原图 `asset://` 层播放动画，移开立即卸载停止解码；仅 GIF 生效，浮层 / 勾选 / 选中底色保持在上层；打包实测预览节点按悬停出现与移除、`naturalWidth = 662` 铺满卡片；Vitest 112、Rust 73 |
| 2026-12-12 17:17 | `dea1366` | 18.35 MB | `D1A184CC10F910A1` | 右键菜单 / 子菜单层级 50/60 → 70，高于操作进度卡 59 与 Toast 60；条目右键在「移动到」上方新增「复制到」，共用固定目标 / 最近目标 / 选择文件夹子菜单并走 `performCopy`；视频「播放下一个」改为按当前文件夹或筛选结果向后找视频（跳过图片 / 文件夹），最后一个播完保持最后一帧暂停，不循环不跨文件夹，WebView2 与 libmpv 双路径同步；新增 `viewerNav` 4 条单测；Vitest 112、Rust 73 |
| 2026-12-12 16:38 | `1420235` | 18.35 MB | `9BB4C3C5D538A8D4` | 拖拽框选端点按内容尺寸收敛：指针拖出窗口或拖过列表末尾后选框最多贴到内容边缘，不再无限变长；自动滚动到末尾后选框停止增长；新增 `clampMarqueePoint` 与 4 条单测；打包实测指针拖到 `clientY=9000` 选框底边仍停在 `scrollHeight`；Vitest 108、Rust 73 |
| 2026-12-12 15:47 | `e983257` | 18.35 MB | `356CABC402DF5AE6` | 资源管理器拖拽框选：指针进入上下 64px 边缘自动滚动（120–2000 px/s，越靠边越快），拖拽期间常驻 rAF 循环，滚动后新挂载的虚拟列表条目补测并纳入命中；选框与命中改用实时 `scrollTop`；Ctrl/Shift 加选基准改为按下瞬间快照（修复只能加不能减）；排除滚动条区域，点击滚动条不再清空选中；选框改直写 DOM、选中集合不变不写 store；Esc / 失焦 / 指针捕获丢失 / 右键安全收尾，多指按 `pointerId` 隔离；新增 `src/lib/marquee.ts` 与 10 条单测；WebView2 实测自动滚动 0→1637→3263→7033、缩小 6→1、Ctrl 加选可减、滚动条点击不清空；Vitest 104、Rust 73 |
| 2026-12-11 20:56 | `f29ea5b` | 18.35 MB | `3F4814A4A715A053` | 右下角操作进度卡下移到 `bottom: 36px`、宽度 300→260，改为单行「删除 1 项 + 已完成 + 关闭」，去掉绿框、独立进度槽和成功数字副行；运行中保留 2px 细进度线；Toast/回到顶部在卡片存在时自动上移；Vitest 94、Rust 73 |
| 2026-12-11 20:42 | `b48b05e` | 18.35 MB | `2FA1C0A91F715D34` | 三套输入执行层接入：资源管理器键盘打开/重命名/删除/上一级/刷新/前进后退/新建关闭标签、鼠标左键/双击/中键/右键映射；视频播放器播放暂停/快退快进/音量键位与滚轮缩放/双击最大化；图片查看器保持原映射；Enter 不再抢占按钮激活；Vitest 94、Rust 73 |
| 2026-12-11 19:55 | `e79235c` | 18.35 MB | `575DC0D9AFD8B72D` | 键盘 / 鼠标设置新增资源管理器、视频播放器、图片查看器三套独立配置；各自默认键位与鼠标动作独立保存，图片查看器执行层照旧即时生效；鼠标表固定三列，修复右侧空列；Vitest 94、Rust 73 |
| 2026-12-11 19:31 | `ce2e435` | 18.35 MB | `72FDF2A7FB06B7E8` | 键盘 / 鼠标映射表的指令代码改为直观中文操作名（下一页 / 放大 / 适配窗口等），新增「说明」列用一句话解释用途；鼠标页移除代码列，只保留启用 / 鼠标操作 / 动作；Vitest 94、Rust 73 |
| 2026-12-11 19:23 | `378ff6a` | 18.35 MB | `83B7E3C1B34D3057` | 灯箱翻页后保留左右箭头可见，可连续点击；设置键盘 / 鼠标页重做为查看器映射表（启用、改键、指令、添加 / 修改 / 删除，鼠标按键 / 滚轮 → 动作），映射即时生效并支持停用；地址栏面包屑拖放增加强调底色、描边、光晕、放大与提示，并兼容物理 / 逻辑像素落点；Vitest 94、Rust 73 |
| 2026-12-10 22:41 | `acfda9a` | 18.35 MB | `1164A2F303B08364` | 筛选 / 递归结果来自子目录时，右键菜单新增「打开所在文件夹」并直接在当前标签页进入父目录；条目就在当前目录时不显示；新增构建器单测；Vitest 94、Rust 73 |
| 2026-12-10 22:31 | `80b6c7f` | 18.35 MB | `226F0429C593D425` | 视频「播放结束后」新增第三档「播放后暂停」（第三档不循环、不跳下一个，WebView2 与 libmpv 均生效）；备份校验支持 `stop` 并保持非法值回退循环；Vitest 93、Rust 73 |
| 2026-12-10 22:10 | `3a4ce82` | 18.35 MB | `8093C548D420DC60` | 视频格式胶囊悬停上移 32px 到文件大小上方并右对齐，大小恢复贴右；搜索框失焦改为 document 捕获，点击标签栏 / 顶栏拖动区 / 内容区均可立即收起；Vitest 93、Rust 73 |
| 2026-12-10 22:07 | `ca54068` | 18.35 MB | `6770377BCC53EB5E` | 删除成功只保留 2.2s 进度卡（Toast 4.2→3s）；底栏缩放圆点跟随 `--chrome-text-opacity`；图片查看器 ↑/↓ 缩放；设置新增键盘快捷键总览与鼠标行为页；图片幻灯片 1–9s、循环/随机/进度条并跳过视频；视频结束行为支持循环 / 播放下一个（WebView2 + libmpv）；Vitest 93、Rust 73 |
| 2026-12-10 21:52 | `a8a8f6e` | 18.35 MB | `12146CDA1072A721` | 灯箱滤镜 / 视频设置抽屉新增透明遮罩，点击画布或空白处关闭；自行解析 MP4/MOV `tkhd` 旋转矩阵并旋转竖屏视频缩略图（Shell 结果做二次旋转保护）；视频悬停条文件大小左移 62px 避开 MP4/MOV 角标；顶栏搜索框在点击顶栏其他区域时主动失焦；Vitest 92、Rust 73 |
| 2026-12-10 21:36 | `0d1e1b6` | 18.38 MB | `B10197C502EBEC50` | 顶栏「图像滤镜」改名「滤镜」，取消已应用滤镜的常驻白胶囊；侧栏折叠按钮去掉 `active-tint` 底色；灯箱滤镜按钮仅面板打开时高亮、Tab 焦点不再绘紫框、移除顶栏勾选按钮；Vitest 92、Rust 70 |
| 2026-12-10 21:17 | `6a8a535` | 18.38 MB | `C5D5EF305CD30A67` | 图片缩放跨越 100% 先停真实像素档（96%→100%→115%）；灯箱新增最小化按钮，窗口控制图标与主窗口统一为 Minus/Square/Copy/X；资源管理器菜单移除打开 / 系统默认程序 / 复制到 / 新建并移入 / 永久删除并新增复制文件（夹）名，视频与图片灯箱菜单按标注精简；标签页与加号间距 +8px，筛选框 132→152px（聚焦 210px）；Vitest 92、Rust 70 |
| 2026-12-10 21:07 | `3842d1a` | 18.38 MB | `E64B74A9F677D02A` | 首帧自动播放 15 秒重试窗口 + 停滞判定 2.5s→8s；悬停/常驻文件名条右侧显示文件大小；设置 → 文件夹新增「视频缩略图截取时间」（自动 / 0 / 1 / 3 / 5 / 10 / 30 秒 / 1 / 5 分钟），指定时间用 Media Foundation SourceReader 截帧并回退 Shell 推荐帧，`vt` 参与缓存 key；Vitest 91、Rust 70 |
| 2026-12-10 20:41 | `a68d813` | 18.35 MB | `343C85BE0B8146C8` | Wave 28 最终构建：在 20:38 构建基础上，视频 `<video>` 的 transform / filter 全部改由播放器直接写 DOM，避免切换滤镜或 React 重渲染时把缩放/平移样式清空；其余缩略图写队列、视频状态下沉、右键键盘导航与 i18n 清理同上一行；Vitest 90、Rust 67、i18n audit 0 |
| 2026-12-10 20:38 | `237b009` | 18.35 MB | `A024D9AB16EE76D4` | 缩略图落盘改为 2 worker + 256 有界队列（满时丢弃可重建缓存、epoch 丢弃旧目录排队写入、诊断统计命令）；视频缩放/平移下沉到 `VideoPlayer`，拖拽只改 ref + 直接写 DOM transform，父级仅接收百分比，libmpv 通过 Handle 统一同步；右键菜单支持方向键 / Home / End / Enter / 左右键子菜单 / Esc 逐级关闭、焦点归还与 `role`/`focus-visible`；i18n 全量清理（设置、灯箱、顶栏、右键菜单、面板、弹窗、Toast、备份错误等），新增 `npm run i18n:audit` 基线 0；Vitest 90、Rust 67 |
| 2026-12-10 20:07 | `98898af` | 18.33 MB | `EADCCDFBF111DB7E` | P0 数据安全：跨盘移动只在 `ERROR_NOT_SAME_DEVICE` 时降级复制，目录联接/符号链接明确中止；复制走目标盘临时路径，发布成功后才清源，清源失败保留两边；缓存迁移改为「复制 → 写配置 → 成功再清旧」，失败保留旧缓存/旧配置；索引改为临时文件 + sync + 原子替换，失败保留旧索引并提示 `persisted=false`；Rust 失败场景测试 58 → 64 |
| 2026-12-10 19:37 | `aa1c219` | 18.32 MB | `D0BA422EF4C2D177` | 低分辨率视频（640×360 / 320×240 等）改为全屏 `object-fit: contain` 等比放大铺满窗口，不再以原始小窗口显示，控制条同步全宽；视频缩放 / 拖拽锚点与边界按等比适配后的内容尺寸计算，竖屏裁切保持原逻辑 |
| 2026-12-10 19:25 | `0d08155` | 18.32 MB | `CAFA072F780301FA` | 修复首次打开视频命中缓存时 `loadeddata/playing` 早于监听挂载导致「正在加载视频…」常驻；视频放大后双击恢复 100%（单击延迟 220ms 以区分双击，不再重复切换播放）；拖拽平移改用 requestAnimationFrame 合并指针增量，视频缩放上限由 800% 调整为 400% 以规避高倍率合成卡顿 |
| 2026-12-09 22:52 | `916c56b` | 18.32 MB | `925675552D813E99` | 视频滚轮缩放改为跟随鼠标指针锚点，放大后按住左键可拖拽平移；WebView2 使用实际布局尺寸计算锚点与边界、libmpv 同步 `video-zoom` + `video-pan-x/y` 并保持 RTX 直通；拖拽结束不会误触发单击播放 / 暂停；保留 100%–800% 与左上角缩放百分比 HUD |
| 2026-12-09 22:39 | `82df467` | 18.35 MB | `19EA6EDEC2E03596` | 视频查看器支持上下滚轮 100%–800% 缩放（WebView2 走 CSS scale，libmpv 走轻量 `mpv_set_view_zoom`，不重设滤镜 / VSR / HDR），按 `0` 重置；图片与视频左上角新增缩放百分比 HUD，缩放时点亮、离开适配比例后持续显示，并与 Tab 信息 HUD 互斥 |
| 2026-12-09 22:14 | `65a51d2` | 18.35 MB | `9FC63A323F05DE7A` | 设置窗口统一为关于页宽版 `min(1040px, 96vw) × min(780px, 92vh)`，外观 / 画廊 / 文件夹 / 滤镜 / 类型 / 广告 / 索引 / 驱动器 / 行为 / 缓存 / 关于全部分页共用同一尺寸，切换时不再忽大忽小 |
| 2026-12-09 22:05 | `9889f95` | 18.35 MB | `6DC4BE08015E2C66` | 设置新增「关于」页：品牌主卡与实时索引/目录统计、作者头像与 B 站主页、支持作者方形赞赏码预览/高清弹层/浏览器打开、诊断信息整体迁入并双语适配；设置导航改为紧凑行高 + 可滚动，矮窗口下 11 个分页均可达；多选广告标记改为只补缺失项、全部已标记时才批量取消 |
| 2026-12-08 19:59 | `9e3aeb2` | 17.53 MB | `540C936046EE7318` | 主页/画廊右侧滚动条精确避开顶栏与底栏、修复详细列表列头吸顶被遮挡、新增「打开文件夹方式（双击/单击）」统一主页与目录交互、全链路性能优化（JPEG 单次读取 + 24K 尺寸缓存 + 128MiB O(1) 缩略图 LRU + 异步落盘 + mpv 着色器缓存与预读 + 前端目录 LRU 秒开 + 灯箱方向感知解码预加载）、修复灯箱跨文件夹翻页参数反转与搜索双重打开 |
| 2026-12-08 19:38 | `57d149f` | 17.47 MB | `0C963313BBD8960D` | 移除生硬圆形背景动画改为柔和色彩交叉溶入、修复进入目录后顶栏 1–2 秒闪屏与 100% 透明浅色下白字白底、灯箱移除详情按钮并重做 BandiView 风格无边框 Tab HUD、滤镜抽屉改为由上向下滑落、修复图片查看器右键白底白字与视频右键点外不消失、全站 7 类弹窗防拖滑块误关 |
| 2026-12-08 18:38 | `28d38c7` | 17.47 MB | `BD95A51A59E9FE07` | 修复灯箱背景不透明度滑块、新增首/尾边界翻页（含跨同级文件夹切换）、图片/视频右键菜单与精简顶栏、修复黑边右键误退、移除目录进退动画并重做可调速水墨晕染背景动效、优化字色设置行布局、磨砂通透度 100% 彻底零磨砂全透明 |
| 2026-12-07 21:52 | `3d09a0c` | 17.47 MB | `3BD86BFEC773ED72` | 修复灯箱/视频顶栏「动态对比」黑字黑底、解除系统降动效覆盖、新增目录进退方向动效与背景/顶栏氛围双缓冲跨淡、全新 Folio 多分辨率应用图标 |
| 2026-12-07 21:37 | `927a548` | 17.34 MB | `59280880F9F91451` | 地址栏面包屑拖拽直接移动（含高亮脉冲与松开移入提示胶囊）、全局微动效 + 设置页动画速度调节（0–200% 与 4 档预设） |
| 2026-12-07 21:22 | `64559cf` | 17.34 MB | `59D123F8027E0191` | 公开发布 P1 & P2：HEIC/AVIF/RAW 系统缩略图与灯箱兜底、libmpv 开箱引导、配置磁盘自动镜像与诊断复制、首页上手引导、多屏高 DPI 钳制、中英双语 i18n、OneDrive 云盘占位保护、超长路径、CI 与发布校验 |
| 2026-12-07 20:58 | `c10ed98` | 17.33 MB | `ACE7A294B337BEB6` | 自定义「Folio缓存」目录与缓存迁移、动态 1 GB 上限、崩溃日志与 ErrorBoundary、单实例 + 命令行路径、公开版去个人化 |
| 2026-12-07 20:15 | `29d4f9f` | 17.19 MB | `39B28658731877A6` | 磨砂 0–100 连续档位、WCAG Alpha 合成动态对比、灯箱内置查看器背景、右键构建器抽离 + 广告文件夹支持、纯视频隐藏分区条 |
| 2026-12-07 19:46 | `b46e1b2` | 17.19 MB | `59A2EF73892DD501` | 右键菜单重构（平级子菜单/快捷键灰字/多选摘要）、动态对比字体、多色氛围融合、0–100 连续浓度与灯箱独立背景 |
| 2026-12-07 19:14 | `516c7b5` | 17.19 MB | `BBB0BD1E1ED06B2D` | 批量操作入右键、折叠类型筛选胶囊、顶/底栏字色透明度与背景氛围 5 档 |
| 2026-12-06 22:48 | `c50abde` | 17.19 MB | `4A077EE9084302FD` | 支持超过 150 个文件夹的大目录按需高速加载封面卡片 |
| 2026-12-06 22:34 | `a10ee62` | 17.18 MB | `53A0FC214551EDA0` | 聚合平铺按文件夹聚堆排序 + 视图弹窗重叠修复 + 灯箱原图发糊竞态根治 |
| 2026-12-06 22:15 | `0616575` | 17.18 MB | `32DBBA6D205FC734` | 修复关闭窗口 ACL 权限 + 智能双引擎与 libmpv 暂停/RTX HDR + 灯箱拖动 + 筛选聚合平铺 |
| 2026-12-06 21:44 | `de2c3bb` | 17.15 MB | `896D46A0F0DCE067` | 视频播放器 Z-Order 与双引擎修复 + 阶段 1~4 安全/外观/性能/重构全量优化 |
| 2026-12-06 19:48 | `v0.7.0` (fix) | 16.69 MB | `EBC34D6F09CAF31F` | 修复 libmpv 桌面穿透问题：改用独立不透明 WS_POPUP 宿主窗口 + MPV_FORMAT_INT64 wid + vo-configured 前端兜底与回退 + mpv-debug.log 诊断日志 |
| 2026-12-06 16:00 | `v0.7.0` | 16.67 MB | `97D9377F4210DA1D` | 内置 libmpv 播放器内核（全编码解码 + d3d11va + RTX VSR/HDR 开关）并修复横版视频倍速/浮层导致 RTX HDR 失效问题 |
| 2026-12-06 15:39 | `v0.6.16` | 16.84 MB | `BC4F64B934FE0664` | 将 `.app-chrome-top .tabbar` 与 `.topbar` 合并为 `.app-chrome-top::before` 整块连续磨砂层，消除两栏间的水平分界线 |
| 2026-12-06 15:33 | `v0.6.15` | 16.84 MB | `0B5D9B0F1F053ED3` | 统一 `.app-chrome-top .topbar` 与 `.statusbar` 磨砂底色为 `var(--bg-tabbar)`，与顶部 `.tabbar` 保持一致 |
| 2026-12-06 15:22 | `v0.6.14` | 16.84 MB | `874A55764DD42561` | 重设计视频/图片详情面板（MP4码率帧率时长+JPEG EXIF参数与GPS）、修复HEVC卡片裁切并加商店扩展直达按钮、精简广告自动删除提示 |
| 2026-12-06 15:03 | `v0.6.13` | 16.79 MB | `5F5CC1700CB5F1C0` | 消除顶栏显隐视频跳动/缩放、修复视频面板白框按钮、限定竖屏裁切变换、修复4项播放切换与键鼠边界 Bug |
| 2026-12-06 14:50 | `v0.6.12` | 16.79 MB | `32CC092A5F8A82C8` | 顶栏隐藏时视频顶满 100vh、上下微裁切缩放、灯箱右上角专业视频面板（解码通路/RTX 状态/实时调色/旋转镜像/步长与倍速） |
| 2026-12-06 14:36 | `v0.6.11` | 16.79 MB | `D856CB481D7D36A0` | 微软同盘剪切/异盘复制拖拽规则、5 档磨砂通透度、修复视频裁切+全尺寸/铺满切换、无封面磨砂卡片、最近访问画册化、视图选项智能置灰 |
| 2026-12-06 14:18 | `v0.6.10` | 16.78 MB | `6DB1AE694EE3F350` | 静默忽略同目录/自身拖拽、侧栏磨砂融合、移除顶栏搜索/帮助按钮、HEVC 零出声、设置三分类+视图折叠区+通透度三档滑块 |
| 2026-12-06 14:04 | `v0.6.9` | 16.78 MB | `4D32BE9687DA2017` | 修复切换视频残留声音、HEVC 即时报错、磨砂通透度三档、设置分组与重置外观、统一 Tauri 依赖版本 |
| 2026-12-06 13:44 | `v0.6.8` | 16.78 MB | `E90BBE4F4C2033C6` | 修复 HEVC 控制栏重叠、三种画廊背景氛围模式及切换入口、悬浮胶囊标签与顶栏融合重设计、全局磨砂更通透 |
| 2026-12-06 11:26 | `v0.6.7` | 16.78 MB | `FE9376F04A79D2F8` | 氛围底图平滑淡入与多标签隔离、标签页动态取色、文件夹卡片间距滑块、精简文件夹条、修复并重设计吸顶分组栏 |
| 2026-12-06 10:57 | `v0.6.6` | 16.78 MB | `C8682EF8BAF5630F` | 统一空封面卡片视觉、顶栏未滚动随机氛围底图、项目数归位至大小旁 |
| 2026-12-06 10:48 | `v0.6.5` | 16.78 MB | `4AC2A58FD769EA4B` | 灯箱通用自动隐藏与固定顶栏按钮、磨砂 OSD、全出血画册风格文件夹封面卡片 |
| 2026-12-06 10:38 | `v0.6.4` | 16.78 MB | `D8CD9D39C3659F4A` | 灯箱沉浸式优化（边缘箭头、低对比顶栏、播放态隐藏顶栏与光标）、5秒快进/长按3倍速、OSD 防遮挡与 RTX 叠加优化 |
| 2026-12-06 10:27 | `v0.6.3` | 16.78 MB | `1A32EA3F27A539D4` | 视频左右键快进快退 10 秒、上下键音量、右下角 OSD 反馈并恢复 RTX VSR/HDR 硬件叠加 |
| 2026-12-06 10:11 | `v0.6.2` | 16.78 MB | `DB493B162F1FCF62` | 视频控制栏改为贴底全宽「上淡下浓」渐变，仅悬停底部区域显示 |
| 2026-12-06 10:04 | `v0.6.1` | 16.78 MB | `7D4632C768BEF172` | 方案 A 自绘磨砂视频控制栏（rAF 零重渲染）+ 胶片条按需切换 + 全站弹窗/视频空白区点击关闭 |
| 2026-12-06 09:52 | `v0.6.0` | 16.78 MB | `26CB17ADE0B40AE9` | 全局 Linear/Arc 磨砂双主题（上下半透明磨砂栏）、修复右键重命名与同类闭包问题、P1–P4 全套升级 |
| 2026-12-06 09:19 | `v0.5.0` | 16.74 MB | `73FE4FD57CB634FF` | Linear/Arc 现代双主题视觉重构：色板/圆角、顶栏按场景减负、主页分组与最近访问封面墙 |
| 2026-12-06 09:08 | `v0.4.9` | 16.73 MB | `C9775BB896D8F98B` | 「图片与视频」更名为「媒体」，菜单/胶囊/设置同步 |
| 2026-12-05 23:25 | `v0.4.8` | 16.73 MB | `3746B42189D806AE` | 视频仅在胶片条浮现时让位、驱动器标签统一胶囊样式 |
| 2026-12-05 23:19 | `v0.4.7` | 16.73 MB | `E3DFE55CA958E618` | 视频控制条避让胶片条、云盘图标统一、驱动器标签改二级菜单 |
| 2026-12-05 23:12 | `v0.4.6` | 16.73 MB | `460D68ABB7DC0372` | 灯箱按钮精简、面包屑按需伸缩、驱动器分类标签与独立规则、多选批量标广告 |
| 2026-12-05 22:56 | `v0.4.5` | 16.73 MB | `07BE33BABB560BEF` | 顶栏 28px 更透明、面板避让、详情移左上、最大化按钮、修复面板点击/滚轮/键盘串扰 |
| 2026-12-05 22:46 | `v0.4.4` | 16.73 MB | `869ECC6362184B8F` | 灯箱顶栏改为半透明磨砂浮层，图片铺满窗口 |
| 2026-12-05 22:42 | `v0.4.3` | 16.73 MB | `5870D3C30A840DB7` | 修复灯箱顶栏消失/切图上移：scrollIntoView 连带滚动 overflow:hidden 外壳 |
| 2026-12-05 22:37 | `v0.4.2` | 16.73 MB | `9FAF83BD3FD14450` | 灯箱布局改为文档流：顶栏常驻、舞台 flex 居中、胶片条浮层不再挤动主图 |
| 2026-12-05 22:31 | `v0.4.1` | 16.73 MB | `3E3EA12EC5E15AFE` | 修复：打开即 1:1、图片居左、顶栏看不见、右键菜单被滚轮关掉 |
| 2026-12-05 22:20 | `v0.4.0` | 16.73 MB | `7D4B92AA9496F9A6` | 灯箱重做：Tab 详情、顶栏/胶片条自动隐藏、滚轮智能缩放（锚点可选）、真实缩放比例；修复资源管理器定位 |
| 2026-12-05 19:45 | `v0.3.0` | 16.78 MB | `C7C324BE6F776D63` | 索引库 + Ctrl+F 全局搜索、标签（.folio/meta.json 跟随文件夹）、重复文件与重复套图清理 |
| 2026-12-05 19:40 | `v0.2.0` | 16.33 MB | `213BCDF2C214B61E` | 目录实时监听、系统剪贴板互通（CF_HDROP）、复制/移动/删除操作队列与进度取消 |
| 2026-12-05 17:26 | `v0.1.3` | 16.02 MB | `455B4EB7752657C1` | 视频编码探测 + 4 秒看门狗：HEVC 黑屏时给出原因与系统播放器出口；poster 兜底 |
| 2026-12-05 17:23 | `v0.1.2` | 15.98 MB | `9121BD24B2991553` | 删除不再重载（目录统计只失效受影响项）、滚动位置记忆、JPEG 缩放解码、首屏探测限流、启动盘符枚举加速、窗口状态记忆、三处交互修复 |
| 2026-12-05 17:02 | `v0.1.1` | 15.52 MB | `E46B06EDBFDAB8E8` | 删除后不再整页重载、视频播放失败可诊断、广告文件标记与扫描清理 |
| 2026-12-05 14:43 | `v0.1.0` | 15.44 MB | `A39C047350D14F5C` | v0.1.0 基线：视频/图片分栏、缩略图加速、筛选保持视图、筛选作用域重置、封面随机展示 |

## v0.6.6（当前）

```text
C8682EF8BAF5630F18500CD50404389966C1550F083BCABA665FE2E996B1E677  folio_explorer.exe
645E2665BC7DDDF92AFFED290E0E6ECA9681FDB53C108F855AAF0F9F2C5F21B4  dist/index.html
2F96DC78A077218E253CCD5738D8A463B7591674401AE9CE3F25DD65761597E4  dist/index-C9DAZbjg.css
1AF86224FA0791A14093083174506F9F28822CE982A0007939981C27657558DB  dist/index-B9LwYAr1.js
```

## v0.6.5

```text
4AC2A58FD769EA4B5639712843E6499BEFEAD92E3FD9C7A3CFB9A087F5780F98  folio_explorer.exe
763E1C059EBD749B029813B3AEF0690558E82E6B9AC0D6021B8986502C1EE9FB  dist/index.html
D9CADC1C6C7F2290BEE140D1C74C59B88A5B27D49D83C4849ACEA34A532E0049  dist/index-_dkZm-RH.css
471673CE09DCA9E2B6CE2D1D47227180D9057DD1CACDDA2DFD176CFD91211800  dist/index-BHqz7bj1.js
```

## v0.6.4

```text
D8CD9D39C3659F4ABC4341C038C61AE27DC40CB3D90B3315AACFCCA68523909C  folio_explorer.exe
A2AF997080EE4AFB87E955E8FCC46F62E14DDD4DF2505409DCB4335C2A88D8F1  dist/index.html
324EAB52C256F1F9FD211EAE3EBF95DD4A090455EC7285CCEEF2B5813829AD24  dist/index-B9XklT3d.css
B53178FE3E6D5999139374CA8C4C558EE9F7F3589AE1B97BED9778AD318D734C  dist/index-BC73742i.js
```

## v0.6.3

```text
1A32EA3F27A539D48081ECF08D90B4E4CDF60877CD0457E4C76D92BEF250F6C6  folio_explorer.exe
370C657714CFA26B4765C56A9841166976380A837EA7750E404B9E5C255EAB26  dist/index.html
F73D913493EC03645227BEB2F9E743D0BDAF41DB6104E9C9AF8253BAFE425C7A  dist/index-CZkKmwRI.css
6561CBBE00B8348FB02A1BFE705F6D7E9F0F381180EC3DBBEB5935432854D249  dist/index-BbFADkMH.js
```

## v0.6.2

```text
DB493B162F1FCF623098078CA810987AECDC2DEAAC2C8DC8726E70B4443B55DF  folio_explorer.exe
0E76673358E85707FD9559044EA2B478FEF4E78DCC8810A7DE8DA0FFB5FE603D  dist/index.html
AC771797A818B18093CF07D170B54F5DD68C0811ABB1E53AC00E6F4BBBD06C79  dist/index-DmFJUhiN.css
153FB2EF9CE9E0C55EA7594C50918ECAC4D8C19BE43473FC54621E4DA2BC1BF8  dist/index-8YHR6Dz2.js
```

## v0.6.1

```text
7D4632C768BEF17290E8FC4F573D4AA8EA7AE33839DCF63B8CA4977BD15FE1DC  folio_explorer.exe
39CFB8D13DDAB626DAAD37ADD32F365BCA68F77C7481D7ADEB598A58DBB7E480  dist/index.html
B2C59D8E9C2C009E6F1EB29E1D92E727AC4008E963FF55BEC3366BAB6A5DE7E7  dist/index-DGId6v8a.css
67807038552877E2D8A4093CD6688237FB67287BCAB2BAF00076C97ED5C9BCC3  dist/index-BEcOFMYm.js
```

## v0.6.0

```text
26CB17ADE0B40AE99015BA737354825C6D54797A61F57BBA57A639073DD5344B  folio_explorer.exe
54DE46E60E68B76187042BA407B079A6DA85F7238B99C380FCF1B53910769C8A  dist/index.html
D16C5E1F50D8B7391CDBEC937E7CF3D48889CBD3488722E804D139A920B47774  dist/index-CG_NYBRt.css
CA693E2AB41EBC068536F5876C71F2470F6FC2CDEFDFFF33E13B9280FFF6B704  dist/index-5HZwmLpD.js
```

## v0.5.0

```text
73FE4FD57CB634FF6A7821039188EE6B13F1409C5A55004A9E105EF6D2AD695E  folio_explorer.exe
E9FAAF4E320B28817DF5604A1312F1E61E1B96337964213A0EE03A79EE68E469  dist/index.html
501E2ED69A06C26E19DB501D2687032D1F358D702D4370FE2DAEE49F9F5879E  dist/index-BC0XPXdM.css
44990D5C1645E963284DB3C2288978CC39C830B34C7346B04D2E0825C4C87029  dist/index-TVcRX0zA.js
```

## v0.4.9

```text
C9775BB896D8F98BBCF85172F09A07812929DBD35CC2AA84E391617CFF87C2AC  folio_explorer.exe
51144D13A6373D5D…                                                dist/index.html
60FD7405A126DE20…                                                dist/index-C1PnVpQm.css
E43FD185C39DC985…                                                dist/index-Cg3yIz1o.js
```

## v0.4.8

```text
3746B42189D806AE0DFC49EDEB7B7F589C7DE93A412C406C3D8EE492C5C2DB82  folio_explorer.exe
DE3891B98D3575F9…                                                dist/index.html
60FD7405A126DE20…                                                dist/index-C1PnVpQm.css
91685CC5C420BA8B…                                                dist/index-DPOlC8-4.js
```

## v0.4.7

```text
E3DFE55CA958E618974C474B0D7F86B275AE532BDE4A515D1BD74F8E3DCA89CF  folio_explorer.exe
E07C36D142F0EB3C…                                                dist/index.html
9B50180D32C42488…                                                dist/index-CWj6HdMA.css
F08B8C982D98D4D4…                                                dist/index-CxIYJqOr.js
```

## v0.4.6

```text
460D68ABB7DC03721D8ED29ABA44D6DAF740BFBDCD6340F1C39642522810CBD7  folio_explorer.exe
7E77F913D7C0D447…                                                dist/index.html
9475AA9C8523063C…                                                dist/index-d7Yf320g.css
3E7AE258067AF79E…                                                dist/index-C6bTM1cj.js
```

## v0.4.5

```text
07BE33BABB560BEF5698757731D5E9EB4CBAA88447D6F057E0F92030BCBE0F7C  folio_explorer.exe
1399B42CECDFC63A…                                                dist/index.html
BE6AAD178C03BA80…                                                dist/index-BZKHJQ9g.css
48297A791F23C5B5…                                                dist/index-Bz-q_xjw.js
```

## v0.4.4

```text
869ECC6362184B8F2E22834764E937E14E772760EE5A7C9730B4DADC337C7837  folio_explorer.exe
C9899DC1041ABF5E…                                                dist/index.html
C31A977248DE4812…                                                dist/index-CGrMuIxj.css
ABD2FA7A3E5A04C0…                                                dist/index-SU-6llHF.js
```

## v0.4.3

```text
5870D3C30A840DB79BA6D5B202A06625776DF67C777C5FE4393FDB40CDA41FA4  folio_explorer.exe
DE640E34C3C170EE…                                                dist/index.html
310A50CC4B38A89F…                                                dist/index-BxwQI5sj.css
228D61B0218C3B1F…                                                dist/index-B8g12fck.js
```

## v0.4.2

```text
9FAF83BD3FD144508DA9D85769CFB77618371D6100D0CF5FB09E527BAC2368EF  folio_explorer.exe
71C791BFB725DE4F…                                                dist/index.html
310A50CC4B38A89F…                                                dist/index-BxwQI5sj.css
0C5DEDC547DE3835…                                                dist/index-rLlR_rbg.js
```

## v0.4.1

```text
3E3EA12EC5E15AFE9386D81B6C243A074C3FA26F1299F834C06CB3D08528A630  folio_explorer.exe
978C7E9CF63DE293…                                                dist/index.html
D554F3FAA2679FA2…                                                dist/index-BlU3WUaw.css
867F6DC37FB49A4C…                                                dist/index-CovWdFmw.js
```

## v0.4.0

```text
7D4B92AA9496F9A6ED3DA086EA4467591F2FE04C671111D84DA45CD31861170D  folio_explorer.exe
7938A64834C0EB62…                                                dist/index.html
D554F3FAA2679FA2…                                                dist/index-BlU3WUaw.css
A599AF2452C4EBEC…                                                dist/index-BeZb9kvO.js
```

## v0.3.0

```text
C7C324BE6F776D6352411193613E1A3994A1241E425B4B171AFD22EBBF8387CF  folio_explorer.exe
```

## v0.2.0

```text
213BCDF2C214B61EBA938932E639B769BECAF28DCE7AB9079E62E8912C667D9E  folio_explorer.exe
1447CED72B5AD0DA…                                                dist/index.html
8CE488B6D9D4A5B4…                                                dist/index-BpZPMgEG.css
AB8F8B5330D5B59F…                                                dist/index-BUdXdA5h.js
```

## v0.1.3

```text
455B4EB7752657C1C18F02909AA65B78A2C463D52A3C63DC180EDC94BA83CB90  folio_explorer.exe
1A4F28EA02302595…                                                dist/index.html
22E0473A6338AAFB…                                                dist/index-JqYJOLSr.css
0593D6E51B18CB55…                                                dist/index-CYwuZSy7.js
```

## v0.1.2

```text
9121BD24B29915539AB2F25A77AC020FF54EE4E96AC1C1BAC0634511E0C6BED0  folio_explorer.exe
16DF17A9A83D73C9…                                                dist/index.html
98528E51CA1C0A61…                                                dist/index-D6Wt7_D9.css
D3A8BA433D4DCE14…                                                dist/index-C-QEyEHV.js
```

## v0.1.1

```text
E46B06EDBFDAB8E8CF33A86FBFE2CE1D5E81CC2A45FAFDEA85E80FDD6D6F406D  folio_explorer.exe
4577D08E7C2AC58F…                                                dist/index.html
CB8696C5282FBE77…                                                dist/index-DR2qpioA.css
048E5E5FE9CC4784…                                                dist/index-Dv9PbS0H.js
```

## v0.1.0

```text
A39C047350D14F5CCB44AFF79C4B5A768D5384DC0782547D992880DC000CCA7A  folio_explorer.exe
3B9B97BE4C69A513…                                                dist/index-B2rnN5yz.css
8841E28ACDD09790…                                                dist/index-Cku_wiHc.js
50D186ACD1995FB2…                                                dist/index.html
```

> 发布时请将 `src-tauri\target\release\folio_explorer.exe` 复制到目标目录；
> 仓库根目录的同名 exe 为发布副本，请勿作为开发中间产物提交。
