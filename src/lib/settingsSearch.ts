import type { SettingsTab } from "../components/SettingsModal";
import type { MessageKey } from "./i18n";

export interface SettingsSearchEntry {
  id: string;
  tab: SettingsTab;
  tabLabelKey: MessageKey;
  labelKey: MessageKey;
  descKey?: MessageKey;
  /** 中英文同义词与常用缩写，提升搜索召回率 */
  keywords: string[];
}

export interface SettingsSearchMatch {
  entry: SettingsSearchEntry;
  tabLabel: string;
  label: string;
  desc: string;
  score: number;
}

export const SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
  // 外观
  {
    id: "appearance-theme",
    tab: "appearance",
    tabLabelKey: "settings.tab.appearance",
    labelKey: "settings.appearance.themeLabel",
    descKey: "settings.appearance.themeDesc",
    keywords: ["dark", "light", "theme", "深色", "浅色", "暗黑", "夜间", "白天", "系统"],
  },
  {
    id: "appearance-language",
    tab: "appearance",
    tabLabelKey: "settings.tab.appearance",
    labelKey: "settings.languageLabel",
    descKey: "settings.languageDesc",
    keywords: ["language", "english", "chinese", "i18n", "中英文", "英文", "中文"],
  },
  {
    id: "appearance-glass",
    tab: "appearance",
    tabLabelKey: "settings.tab.appearance",
    labelKey: "settings.appearance.glassLabel",
    descKey: "settings.appearance.glassDesc",
    keywords: ["glass", "blur", "acrylic", "mica", "毛玻璃", "透明", "通透", "磨砂"],
  },
  {
    id: "appearance-chrome-text",
    tab: "appearance",
    tabLabelKey: "settings.tab.appearance",
    labelKey: "settings.appearance.chromeTextLabel",
    descKey: "settings.appearance.chromeTextDesc",
    keywords: ["color", "contrast", "topbar", "顶栏", "底栏", "字色", "动态对比"],
  },
  {
    id: "appearance-gallery-bg",
    tab: "appearance",
    tabLabelKey: "settings.tab.appearance",
    labelKey: "settings.appearance.galleryBgLabel",
    descKey: "settings.appearance.galleryBgDesc",
    keywords: ["ambient", "glow", "vignette", "氛围", "光晕", "虚化", "暗角", "背景"],
  },
  {
    id: "appearance-anim",
    tab: "appearance",
    tabLabelKey: "settings.tab.appearance",
    labelKey: "settings.animSpeedLabel",
    descKey: "settings.animSpeedDesc",
    keywords: ["animation", "motion", "transition", "动画", "过渡", "动效"],
  },
  {
    id: "appearance-scale",
    tab: "appearance",
    tabLabelKey: "settings.tab.appearance",
    labelKey: "settings.appearance.uiScaleLabel",
    descKey: "settings.appearance.uiScaleDesc",
    keywords: ["zoom", "font", "dpi", "缩放", "字号", "比例"],
  },

  // 画廊布局
  {
    id: "gallery-gap",
    tab: "gallery",
    tabLabelKey: "settings.tab.gallery",
    labelKey: "settings.gallery.gapLabel",
    descKey: "settings.gallery.gapDesc",
    keywords: ["gap", "spacing", "间距", "瀑布流"],
  },
  {
    id: "gallery-radius",
    tab: "gallery",
    tabLabelKey: "settings.tab.gallery",
    labelKey: "settings.gallery.radiusLabel",
    descKey: "settings.gallery.radiusDesc",
    keywords: ["radius", "rounded", "圆角", "直角"],
  },
  {
    id: "gallery-quality",
    tab: "gallery",
    tabLabelKey: "settings.tab.gallery",
    labelKey: "settings.gallery.qualityLabel",
    descKey: "settings.gallery.qualityDesc",
    keywords: ["thumbnail", "resolution", "hd", "清晰度", "缩略图", "锐利"],
  },
  {
    id: "gallery-hover-zoom",
    tab: "gallery",
    tabLabelKey: "settings.tab.gallery",
    labelKey: "settings.gallery.hoverZoomLabel",
    descKey: "settings.gallery.hoverZoomDesc",
    keywords: ["hover", "zoom", "悬停", "放大"],
  },
  {
    id: "gallery-filter-view",
    tab: "gallery",
    tabLabelKey: "settings.tab.gallery",
    labelKey: "settings.gallery.filterViewLabel",
    descKey: "settings.gallery.filterViewDesc",
    keywords: ["flat", "group", "recursive", "平铺", "聚合", "分组"],
  },

  // 文件夹
  {
    id: "folders-cover-count",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.coverCountLabel",
    descKey: "settings.folders.coverCountDesc",
    keywords: ["cover", "collage", "封面", "拼图", "1张", "2张", "4张"],
  },
  {
    id: "folders-cover-aspect",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.coverAspectLabel",
    descKey: "settings.folders.coverAspectDesc",
    keywords: ["aspect", "ratio", "16:9", "3:4", "1:1", "比例", "封面", "主页"],
  },
  {
    id: "folders-cover-quality",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.coverQualityLabel",
    descKey: "settings.folders.coverQualityDesc",
    keywords: ["quality", "hd", "ultra", "清晰度", "封面", "分辨率"],
  },
  {
    id: "folders-card-width",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.cardWidthLabel",
    descKey: "settings.folders.cardWidthDesc",
    keywords: ["width", "size", "宽度", "卡片", "封面"],
  },
  {
    id: "folders-card-radius",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.cardRadiusLabel",
    descKey: "settings.folders.cardRadiusDesc",
    keywords: ["radius", "rounded", "圆角", "封面", "主页"],
  },
  {
    id: "folders-cover-gap",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.coverGapLabel",
    descKey: "settings.folders.coverGapDesc",
    keywords: ["gap", "seam", "缝隙", "拼图", "封面"],
  },
  {
    id: "folders-refresh-enter",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.refreshOnEnterLabel",
    descKey: "settings.folders.refreshOnEnterDesc",
    keywords: ["refresh", "random", "随机", "刷新封面"],
  },
  {
    id: "folders-sort-scope",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.sortScopeLabel",
    descKey: "settings.folders.sortScopeDesc",
    keywords: ["sort", "independent", "global", "排序", "独立排序", "统一排序"],
  },
  {
    id: "folders-hidden",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.showHiddenLabel",
    descKey: "settings.folders.showHiddenDesc",
    keywords: ["hidden", "privacy", "system", "隐藏", "隐私", "恢复隐藏"],
  },
  {
    id: "folders-video-thumb",
    tab: "folders",
    tabLabelKey: "settings.tab.folders",
    labelKey: "settings.folders.videoThumbLabel",
    descKey: "settings.folders.videoThumbDesc",
    keywords: ["video", "frame", "thumbnail", "视频封面", "截帧", "缩略图"],
  },

  // 图像滤镜 / 分类型视图
  {
    id: "filters-main",
    tab: "filters",
    tabLabelKey: "settings.tab.filters",
    labelKey: "settings.tab.filters",
    descKey: "settings.filters.intro",
    keywords: ["filter", "brightness", "contrast", "saturation", "bicubic", "lanczos", "滤镜", "亮度", "对比度", "饱和度", "锐化", "插值"],
  },
  {
    id: "types-folder-view",
    tab: "types",
    tabLabelKey: "settings.tab.types",
    labelKey: "settings.types.folderViewLabel",
    descKey: "settings.types.folderViewDesc",
    keywords: ["view", "list", "grid", "justified", "视图", "等高", "方形", "列表"],
  },

  // 广告清理 / 索引与标签 / 驱动器标签
  {
    id: "ads-autoclean",
    tab: "ads",
    tabLabelKey: "settings.tab.ads",
    labelKey: "settings.ads.autoCleanLabel",
    descKey: "settings.ads.autoCleanDesc",
    keywords: ["ad", "spam", "clean", "广告", "清理", "垃圾", "扫描"],
  },
  {
    id: "index-keywords",
    tab: "index",
    tabLabelKey: "settings.tab.index",
    labelKey: "settings.index.keywordsLabel",
    descKey: "settings.index.keywordsDesc",
    keywords: ["index", "tag", "duplicate", "dedup", "索引", "标签", "组图", "查重", "重复"],
  },
  {
    id: "drives-tags",
    tab: "drives",
    tabLabelKey: "settings.tab.drives",
    labelKey: "settings.tab.drives",
    descKey: "settings.drives.intro",
    keywords: ["drive", "disk", "cloud", "nas", "驱动器", "磁盘", "盘符", "网盘"],
  },

  // 操作与拖拽（含视频引擎）
  {
    id: "behavior-click",
    tab: "behavior",
    tabLabelKey: "settings.tab.behavior",
    labelKey: "settings.behavior.openFolderModeLabel",
    descKey: "settings.behavior.openFolderModeDesc",
    keywords: ["click", "double", "single", "单击", "双击", "打开"],
  },
  {
    id: "behavior-edge",
    tab: "behavior",
    tabLabelKey: "settings.tab.behavior",
    labelKey: "settings.behavior.edgeActionLabel",
    descKey: "settings.behavior.edgeActionDesc",
    keywords: ["edge", "next", "folder", "lightbox", "翻页", "跨文件夹", "灯箱", "边界"],
  },
  {
    id: "behavior-zoom-anchor",
    tab: "behavior",
    tabLabelKey: "settings.tab.behavior",
    labelKey: "settings.behavior.zoomAnchorLabel",
    descKey: "settings.behavior.zoomAnchorDesc",
    keywords: ["zoom", "cursor", "center", "缩放", "锚点", "鼠标"],
  },
  {
    id: "behavior-conflict",
    tab: "behavior",
    tabLabelKey: "settings.tab.behavior",
    labelKey: "settings.behavior.conflictLabel",
    descKey: "settings.behavior.conflictDesc",
    keywords: ["conflict", "overwrite", "rename", "同名", "覆盖", "重命名", "冲突"],
  },
  {
    id: "behavior-cloud",
    tab: "behavior",
    tabLabelKey: "settings.tab.behavior",
    labelKey: "settings.cloudPlaceholderLabel",
    descKey: "settings.cloudPlaceholderDesc",
    keywords: ["onedrive", "cloud", "placeholder", "云盘", "占位"],
  },
  {
    id: "behavior-mpv",
    tab: "behavior",
    tabLabelKey: "settings.tab.behavior",
    labelKey: "settings.mpv.strategyLabel",
    descKey: "settings.mpv.strategyDesc",
    keywords: ["video", "mpv", "libmpv", "webview", "hevc", "mkv", "hdr", "vsr", "rtx", "视频", "播放引擎", "解码"],
  },

  // 键盘 / 鼠标
  {
    id: "keyboard-bindings",
    tab: "keyboard",
    tabLabelKey: "settings.tab.keyboard",
    labelKey: "settings.keyboard.title",
    descKey: "settings.keyboard.desc",
    keywords: ["hotkey", "shortcut", "key", "键盘", "快捷键", "热键", "映射"],
  },
  {
    id: "mouse-bindings",
    tab: "mouse",
    tabLabelKey: "settings.tab.mouse",
    labelKey: "settings.mouse.title",
    descKey: "settings.mouse.desc",
    keywords: ["mouse", "wheel", "scroll", "middle", "right", "鼠标", "滚轮", "左键", "右键", "中键", "侧键"],
  },

  // 缓存与数据
  {
    id: "cache-location",
    tab: "cache",
    tabLabelKey: "settings.tab.cache",
    labelKey: "settings.cache.locationLabel",
    descKey: "settings.cache.locationDesc",
    keywords: ["cache", "storage", "migrate", "folder", "缓存", "迁移", "目录", "清理", "备份", "导出", "导入"],
  },
  {
    id: "cache-limit",
    tab: "cache",
    tabLabelKey: "settings.tab.cache",
    labelKey: "settings.cache.limitLabel",
    descKey: "settings.cache.limitDesc",
    keywords: ["lru", "quota", "limit", "mb", "gb", "缓存上限", "空间"],
  },
  {
    id: "cache-reset",
    tab: "cache",
    tabLabelKey: "settings.tab.cache",
    labelKey: "settings.cache.resetAllLabel",
    descKey: "settings.cache.resetAllDesc",
    keywords: ["reset", "factory", "default", "重置", "恢复默认", "初始化"],
  },

  // 关于
  {
    id: "about-update",
    tab: "about",
    tabLabelKey: "settings.tab.about",
    labelKey: "settings.aboutCheckUpdate",
    descKey: "settings.aboutDiagDesc",
    keywords: ["update", "version", "github", "release", "log", "crash", "更新", "版本", "诊断", "日志", "关于"],
  },
];

export function searchSettingsItems(
  query: string,
  translate: (key: MessageKey) => string,
): SettingsSearchMatch[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];
  const terms = trimmed.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];

  const matches: SettingsSearchMatch[] = [];
  for (const entry of SETTINGS_SEARCH_ENTRIES) {
    const tabLabel = translate(entry.tabLabelKey);
    const label = translate(entry.labelKey);
    const desc = entry.descKey ? translate(entry.descKey) : "";

    const tabLower = tabLabel.toLowerCase();
    const labelLower = label.toLowerCase();
    const descLower = desc.toLowerCase();
    const kwJoined = entry.keywords.join(" ").toLowerCase();
    const fullText = `${labelLower} ${descLower} ${tabLower} ${kwJoined}`;

    if (!terms.every((term) => fullText.includes(term))) continue;

    let score = 0;
    for (const term of terms) {
      if (labelLower === term) score += 100;
      else if (labelLower.startsWith(term)) score += 60;
      else if (labelLower.includes(term)) score += 40;
      else if (tabLower.includes(term)) score += 24;
      else if (kwJoined.includes(term)) score += 20;
      else if (descLower.includes(term)) score += 12;
    }

    matches.push({ entry, tabLabel, label, desc, score });
  }

  matches.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return matches;
}
