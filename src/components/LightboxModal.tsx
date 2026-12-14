import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Maximize2,
  Minus,
  MonitorPlay,
  Pause,
  Pin,
  Play,
  RotateCw,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from "lucide-react";
import * as api from "../lib/api";
import { getOriginalMediaUrl, getThumbUrl } from "../lib/api";
import { extractDominantTint } from "../lib/colorExtract";
import { useI18n, type MessageKey } from "../lib/i18n";
import {
  defaultBindingForEvent,
  findKeyBindingForEvent,
  loadViewerKeyBindings,
  loadViewerMouseBindings,
  VIEWER_INPUT_CHANGED_EVENT,
  type ViewerCommand,
  type ViewerKeyBinding,
  type ViewerMouseBinding,
} from "../lib/viewerInput";
import { formatBytes, formatDate } from "../lib/layout";
import { findNextVideoIndex } from "../lib/viewerNav";
import {
  loadLightboxFilmPinned,
  loadLightboxTopPinned,
  loadSlideshowPrefs,
  loadVideoMuted,
  loadVideoRate,
  loadVideoVolume,
  saveLightboxFilmPinned,
  saveLightboxTopPinned,
  saveSlideshowPrefs,
  saveVideoMuted,
  saveVideoVolume,
} from "../state/uiPrefs";
import type {
  FileEntry,
  GalleryBgMode,
  ImageFilterSettings,
  ImageInfo,
  LightboxEdgeAction,
  MediaProbe,
  MpvStateEvent,
  MpvTimeEvent,
  VideoEngine,
  VideoPlayerSettings,
} from "../types/fs";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";
import {
  getImageFilterStyle,
  ImageFilterPanel,
  ImageFilterSvgDefs,
} from "./ImageFilterPanel";
import { VideoPlayer, type VideoPlayerHandle } from "./VideoPlayer";
import { VideoSettingsPanel } from "./VideoSettingsPanel";

const VIDEO_ERROR_HINTS: Record<number, MessageKey> = {
  1: "lightbox.videoError.interrupted",
  2: "lightbox.videoError.readFailed",
  3: "lightbox.videoError.decodeFailed",
  4: "lightbox.videoError.unsupported",
};

/** 智能模式：WebView2 已知不兼容的容器，直接交给 libmpv */
const SMART_MPV_CONTAINERS = new Set(["mkv", "avi", "flv", "wmv"]);
/** 智能模式：MPEG4 Part 2 系列（mp4v/xvid/divx…）WebView2 常见花屏或直接拒绝 */
const SMART_MPV_CODEC_RE = /mpeg4|mp4v|xvid|divx/;
/** 浏览器无法原生解码的现代照片/相机 RAW，直接走 Windows 缩略图通道生成高清预览 */
const SHELL_FALLBACK_IMAGE_EXTS = new Set([
  "heic",
  "heif",
  "dng",
  "cr2",
  "cr3",
  "nef",
  "arw",
  "orf",
  "rw2",
  "raf",
  "pef",
  "srw",
]);

interface LightboxModalProps {
  items: FileEntry[];
  currentIndex: number | null;
  selectedPaths: Set<string>;
  zoomAnchor?: "cursor" | "center";
  edgeAction?: LightboxEdgeAction;
  onStepSiblingFolder?: (
    dir: "prev" | "next",
  ) => Promise<{ switched: boolean; folderName?: string; reason?: string }>;
  videoSettings: VideoPlayerSettings;
  videoEngine: VideoEngine;
  onVideoEngineChange: (engine: VideoEngine) => void;
  onUpdateVideoSettings: (patch: Partial<VideoPlayerSettings>) => void;
  onResetVideoSettings: () => void;
  imageFilter: ImageFilterSettings;
  onUpdateImageFilter: (patch: Partial<ImageFilterSettings>) => void;
  onResetImageFilter: () => void;
  /** 图片查看器独立背景（视频模式忽略，保持纯净黑底） */
  lightboxBgMode?: GalleryBgMode;
  lightboxBgIntensity?: number;
  lightboxBgOpacity?: number;
  onUpdateLightboxBackground: (patch: {
    lightboxBgMode?: GalleryBgMode;
    lightboxBgIntensity?: number;
    lightboxBgOpacity?: number;
  }) => void;
  onClose: () => void;
  onChangeIndex: (idx: number) => void;
  onToggleSelect: (path: string) => void;
  onQuickMove?: (path: string) => void;
  onCopyPath?: (path: string) => void;
  onDelete: (path: string) => void;
  onReveal: (path: string) => void;
  onOpenExternal: (path: string) => void;
  /** 视频回退卡片跳转「设置 → 操作与拖拽（视频引擎）」 */
  onOpenVideoSettings?: () => void;
}

function formatBitrate(kbps: number | null | undefined): string {
  if (!kbps || !Number.isFinite(kbps) || kbps <= 0) return "—";
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} Mbps`;
  return `${Math.round(kbps)} kbps`;
}

function getResolutionTier(w: number, h: number): string | null {
  const longSide = Math.max(w, h);
  const shortSide = Math.min(w, h);
  if (longSide >= 3800 || shortSide >= 2100) return "4K";
  if (longSide >= 2500 || shortSide >= 1400) return "2K";
  if (longSide >= 1900 || shortSide >= 1060) return "1080P";
  if (longSide >= 1260 || shortSide >= 700) return "720P";
  return null;
}

function formatOsdTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

function clampZoomValue(value: number): number {
  return Math.max(0.05, Math.min(16, value));
}

export function LightboxModal(props: LightboxModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const filmRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const activeFilmRef = useRef<HTMLButtonElement>(null);
  /** 当前原图 <img>，用于在绘制前同步识别「已完成解码」的缓存图 */
  const originalImgRef = useRef<HTMLImageElement | null>(null);

  const [zoom, setZoom] = useState(1); // 相对「适配窗口」的倍率
  // 视频查看缩放只用于左上角 HUD 百分比；真正的缩放 / 平移状态在 VideoPlayer 内部，
  // 拖拽时不再触发整个灯箱重渲染。
  const [videoViewZoom, setVideoViewZoom] = useState(1);
  const videoPlayerRef = useRef<VideoPlayerHandle>(null);
  const [zoomHudPulse, setZoomHudPulse] = useState(false);
  const zoomHudTimerRef = useRef<number | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [viewport, setViewport] = useState({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 800,
  });
  // 顶栏是半透明浮层，图片可以铺满整个窗口
  const stageW = viewport.w;
  const stageH = viewport.h;
  const stageSize = useMemo(() => ({ w: stageW, h: stageH }), [stageH, stageW]);
  const [showInfo, setShowInfo] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [slideshow, setSlideshow] = useState(() => ({
    active: false,
    ...loadSlideshowPrefs(),
  }));
  const [maximized, setMaximized] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  /** 刚结束一次图片拖拽：抑制随后的 click 触发单击映射 */
  const justDraggedRef = useRef(false);

  const [mediaProbe, setMediaProbe] = useState<MediaProbe | null>(null);
  const [imageInfo, setImageInfo] = useState<ImageInfo | null>(null);
  // 原图自然尺寸按路径记录：切图后天然失效，不能被异步 effect 清空。
  const [naturalSize, setNaturalSize] = useState<{
    path: string;
    w: number;
    h: number;
  } | null>(null);
  // 原图尚未解码完成时先显示高清缩略图；按路径记录，切图时自动失效。
  const [loadedImagePath, setLoadedImagePath] = useState<string | null>(null);
  // 原图 <img> 加载失败时（如浏览器不支持的 HEIC/RAW/特殊 TIFF），无缝切到高清 thumb:// 预览
  const [failedOriginalPath, setFailedOriginalPath] = useState<string | null>(null);

  const [videoError, setVideoError] = useState<{ code: number } | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [videoRetry, setVideoRetry] = useState(0);
  const [videoStalled, setVideoStalled] = useState(false);
  const [videoResolution, setVideoResolution] = useState<{ w: number; h: number } | null>(null);
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const [mpvAvailable, setMpvAvailable] = useState(false);
  const [mpvExeDir, setMpvExeDir] = useState<string | null>(null);
  const [mpvFallback, setMpvFallback] = useState(false);
  /** 智能模式：已因 WebView2 解码失败/停滞而静默切到 libmpv */
  const [smartMpvActive, setSmartMpvActive] = useState(false);
  const [mpvState, setMpvState] = useState<MpvStateEvent | null>(null);
  const [videoVolume, setVideoVolume] = useState<number>(() => loadVideoVolume());
  const [videoMuted, setVideoMuted] = useState<boolean>(() => loadVideoMuted());
  const mpvEndHandledRef = useRef<string | null>(null);
  const runVideoCommandRef = useRef<(command: ViewerCommand) => void>(
    () => undefined,
  );
  const videoErrorRef = useRef(false);
  const videoStalledRef = useRef(false);
  // 最新一次 mpv_load 的 load_id；旧视频的迟到事件一律丢弃。
  const activeMpvLoadIdRef = useRef<number | null>(null);
  const mpvLoadPendingRef = useRef(false);
  const mpvLoadTokenRef = useRef(0);
  const bufferedMpvStateRef = useRef<MpvStateEvent | null>(null);
  const bufferedMpvTimeRef = useRef<MpvTimeEvent | null>(null);
  const mpvTimeRef = useRef<MpvTimeEvent | null>(null);
  const mpvProgressSinkRef = useRef<
    ((timePos: number, duration: number) => void) | null
  >(null);
  const videoVolumeRef = useRef(videoVolume);
  videoVolumeRef.current = videoVolume;
  const videoMutedRef = useRef(videoMuted);
  videoMutedRef.current = videoMuted;

  // 解码失败/无画面时：同步 ref 供快捷键判断，并强制停止声音
  useEffect(() => {
    videoErrorRef.current = videoError !== null;
    videoStalledRef.current = videoStalled;
    if (videoError || videoStalled) {
      videoRef.current?.pause();
    }
  }, [videoError, videoStalled]);

  const [filmVisible, setFilmVisible] = useState(false);
  const [videoFilmOpen, setVideoFilmOpen] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const [navSide, setNavSide] = useState<"left" | "right" | null>(null);
  const [topBarHot, setTopBarHot] = useState(false);
  const [viewerKeys, setViewerKeys] = useState<ViewerKeyBinding[]>(() =>
    loadViewerKeyBindings("image"),
  );
  const [viewerMouse, setViewerMouse] = useState<ViewerMouseBinding[]>(() =>
    loadViewerMouseBindings("image"),
  );
  const [videoKeys, setVideoKeys] = useState<ViewerKeyBinding[]>(() =>
    loadViewerKeyBindings("video"),
  );
  const [videoMouse, setVideoMouse] = useState<ViewerMouseBinding[]>(() =>
    loadViewerMouseBindings("video"),
  );

  useEffect(() => {
    const sync = () => {
      setViewerKeys(loadViewerKeyBindings("image"));
      setViewerMouse(loadViewerMouseBindings("image"));
      setVideoKeys(loadViewerKeyBindings("video"));
      setVideoMouse(loadViewerMouseBindings("video"));
    };
    window.addEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
    return () => window.removeEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
  }, []);
  const [topBarPinned, setTopBarPinned] = useState(() => loadLightboxTopPinned());
  const [cursorHidden, setCursorHidden] = useState(false);
  const cursorTimerRef = useRef<number | null>(null);
  const [videoOsd, setVideoOsd] = useState<string | null>(null);
  const osdTimerRef = useRef<number | null>(null);
  const rightKeyRef = useRef<{
    timer: number | null;
    boosted: boolean;
    prevRate: number;
  }>({ timer: null, boosted: false, prevRate: 1 });
  const [filmPinned, setFilmPinned] = useState(() => loadLightboxFilmPinned());
  const [lbContextMenu, setLbContextMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [edgePrompt, setEdgePrompt] = useState<{
    dir: "prev" | "next";
  } | null>(null);
  const steppingFolderRef = useRef(false);

  const current =
    props.currentIndex !== null ? props.items[props.currentIndex] : undefined;
  const isOpen = Boolean(current);
  // 灯箱开关的权威条件是 currentIndex：跨文件夹切换时新 listing 先到位、
  // 旧 index 可能暂时越界（current 为空），此时不能关闭对话框，等父组件给出新 index。
  const isDialogOpen = props.currentIndex !== null;
  const currentIndexRef = useRef(props.currentIndex);
  currentIndexRef.current = props.currentIndex;
  const itemsLengthRef = useRef(props.items.length);
  itemsLengthRef.current = props.items.length;

  const handleDialogClose = () => {
    if (
      currentIndexRef.current !== null &&
      currentIndexRef.current >= itemsLengthRef.current
    ) {
      // index 暂时越界（等待跨目录切换）：忽略这次关闭并保持对话框打开
      const dialog = dialogRef.current;
      if (dialog && !dialog.open) dialog.showModal();
      return;
    }
    props.onClose();
  };
  const lightboxBgMode = props.lightboxBgMode ?? "none";
  const lightboxBgIntensity = Math.min(
    100,
    Math.max(0, props.lightboxBgIntensity ?? 55),
  );
  const lightboxBgOpacity = Math.min(
    100,
    Math.max(0, props.lightboxBgOpacity ?? 96),
  );
  const [lightboxTintRgb, setLightboxTintRgb] = useState<string | null>(null);
  const lightboxImagePath =
    current?.kind === "image" ? current.path : null;

  // 当前图片主色（仅光晕 / 暗角背景需要）；纯净/虚化模式完全跳过缩略图与 canvas 读回
  const needsLightboxTint =
    lightboxBgMode === "glow" || lightboxBgMode === "vignette";
  useEffect(() => {
    if (!lightboxImagePath || !needsLightboxTint) {
      setLightboxTintRgb(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      if (!cancelled) setLightboxTintRgb(extractDominantTint(img));
    };
    img.onerror = () => {
      if (!cancelled) setLightboxTintRgb(null);
    };
    img.src = getThumbUrl(lightboxImagePath, 320);
    return () => {
      cancelled = true;
      img.onload = null;
      img.onerror = null;
    };
  }, [lightboxImagePath, needsLightboxTint]);

  // 尺寸只在仍属于当前图片时生效，避免切图后旧图的异步回调覆盖新图。
  const currentNaturalSize =
    naturalSize && naturalSize.path === current?.path ? naturalSize : null;

  // 智能双引擎路由：优先 WebView2（原生 RTX VSR / RTX Video HDR），
  // 已知不兼容的容器/编码或 WebView2 实际解码失败时，才静默切到 libmpv。
  const currentVideoExt = (current?.ext ?? "").toLowerCase().replace(/^\./, "");
  const probeCodec = (mediaProbe?.codec ?? "").toLowerCase();
  const probeContainer = (mediaProbe?.container ?? "").toLowerCase();
  const smartMpvByMetadata = Boolean(
    SMART_MPV_CONTAINERS.has(currentVideoExt) ||
      SMART_MPV_CODEC_RE.test(probeCodec) ||
      SMART_MPV_CODEC_RE.test(probeContainer),
  );
  const smartNeedsMpv = smartMpvByMetadata || smartMpvActive;

  const useMpv = Boolean(
    isOpen &&
      current?.kind === "video" &&
      mpvAvailable &&
      !mpvFallback &&
      (props.videoEngine === "mpv" ||
        (props.videoEngine === "smart" && smartNeedsMpv)),
  );
  // 智能模式下只要 libmpv 还可用且有回退余地，WebView2 的报错/停滞都不该弹卡片
  const smartCanRouteSilently =
    props.videoEngine === "smart" && mpvAvailable && !mpvFallback;
  const showVideoFailureCard =
    Boolean(videoError || videoStalled) && !smartCanRouteSilently;
  // 事件监听/快捷键闭包可能晚于状态更新执行，用 ref 读取最新值，避免陈旧闭包
  const mpvStateRef = useRef<MpvStateEvent | null>(mpvState);
  mpvStateRef.current = mpvState;
  const useMpvRef = useRef(useMpv);
  useMpvRef.current = useMpv;
  const seekStepRef = useRef(props.videoSettings.seekStep);
  seekStepRef.current = props.videoSettings.seekStep;

  const applyMpvState = useCallback((s: MpvStateEvent) => {
    setMpvState(s);
    if (s.file_loaded && !s.error) {
      setVideoReady(true);
      setVideoStalled(false);
      setVideoError(null);
    }
    if (s.error) {
      setMpvFallback(true);
      void api.mpvStop().catch(() => undefined);
    }
    if (s.width && s.height) {
      setVideoResolution({ w: s.width, h: s.height });
    }
    if (s.duration > 0) {
      setVideoDuration(s.duration);
    }
    // 低频状态里也带当前时间，顺手校准缓存与进度条，不改变高频路径。
    if (
      Number.isFinite(s.time_pos) &&
      (s.duration > 0 || s.time_pos > 0)
    ) {
      const nextTime: MpvTimeEvent = {
        load_id: s.load_id ?? activeMpvLoadIdRef.current ?? 0,
        time_pos: s.time_pos,
        duration: s.duration,
      };
      mpvTimeRef.current = nextTime;
      mpvProgressSinkRef.current?.(nextTime.time_pos, nextTime.duration);
    }
    setVideoPlaying(s.playing);
  }, []);

  const applyMpvTime = useCallback((evt: MpvTimeEvent) => {
    mpvTimeRef.current = evt;
    mpvProgressSinkRef.current?.(evt.time_pos, evt.duration);
  }, []);

  const registerMpvProgress = useCallback(
    (sink: ((timePos: number, duration: number) => void) | null) => {
      mpvProgressSinkRef.current = sink;
    },
    [],
  );

  // 启动时探测一次 libmpv-2.dll 是否可用，并记下程序目录供缺 DLL 时一键打开
  useEffect(() => {
    api
      .mpvGetStatus()
      .then((s) => {
        setMpvAvailable(s.available);
        setMpvExeDir(s.exe_dir ?? null);
      })
      .catch(() => setMpvAvailable(false));
  }, []);

  // 智能模式：WebView2 解码失败 / 无画面停滞时，静默无缝切到 libmpv（不弹报错卡片）。
  useEffect(() => {
    if (!isOpen || current?.kind !== "video") return;
    if (props.videoEngine !== "smart" || !mpvAvailable || mpvFallback) return;
    if (smartMpvActive) return;
    if (!videoError && !videoStalled) return;
    setSmartMpvActive(true);
    setVideoError(null);
    setVideoStalled(false);
    setVideoReady(false);
  }, [
    current?.kind,
    isOpen,
    mpvAvailable,
    mpvFallback,
    props.videoEngine,
    smartMpvActive,
    videoError,
    videoStalled,
  ]);

  // 监听 libmpv 事件：mpv-state 低频更新 React；mpv-time 只更新 ref + DOM。
  useEffect(() => {
    if (!useMpv) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const acceptState = (s: MpvStateEvent) => {
      if (mpvLoadPendingRef.current) {
        if (typeof s.load_id === "number") {
          bufferedMpvStateRef.current = s;
        }
        return;
      }
      const active = activeMpvLoadIdRef.current;
      if (active === null) return;
      if (typeof s.load_id === "number" && s.load_id !== active) return;
      applyMpvState(s);
    };

    const acceptTime = (evt: MpvTimeEvent) => {
      if (mpvLoadPendingRef.current) {
        bufferedMpvTimeRef.current = evt;
        return;
      }
      const active = activeMpvLoadIdRef.current;
      if (active === null || evt.load_id !== active) return;
      applyMpvTime(evt);
    };

    void listen<MpvStateEvent>("mpv-state", (ev) => {
      if (disposed) return;
      acceptState(ev.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisteners.push(fn);
      })
      .catch(() => undefined);

    void listen<MpvTimeEvent>("mpv-time", (ev) => {
      if (disposed) return;
      acceptTime(ev.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisteners.push(fn);
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, [applyMpvState, applyMpvTime, useMpv]);

  // 切换 mpv-active 透明通道：仅在视频输出 vo-configured 就绪后打通 WebView2 背景，防止桌面穿透
  useEffect(() => {
    const root = document.documentElement;
    if (useMpv && mpvState?.vo_configured) {
      root.classList.add("mpv-active");
      return () => {
        root.classList.remove("mpv-active");
      };
    }
    root.classList.remove("mpv-active");
    return undefined;
  }, [useMpv, mpvState?.vo_configured]);

  // 超时兜底：若 libmpv 3 秒内未完成 vo-configured，自动回退到 WebView2 <video>
  useEffect(() => {
    if (!useMpv || mpvState?.vo_configured) return;
    const timer = window.setTimeout(() => {
      setMpvFallback(true);
      void api.mpvStop().catch(() => undefined);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [useMpv, mpvState?.vo_configured, current?.path, videoRetry]);

  // 加载 / 停止 libmpv 视频；每次加载都建立新的 load_id 世代，旧事件全部丢弃。
  useEffect(() => {
    if (!useMpv || !current) {
      mpvLoadTokenRef.current += 1;
      mpvLoadPendingRef.current = false;
      activeMpvLoadIdRef.current = null;
      mpvTimeRef.current = null;
      setMpvState(null);
      void api.mpvStop().catch(() => undefined);
      return;
    }
    let cancelled = false;
    const token = ++mpvLoadTokenRef.current;
    mpvLoadPendingRef.current = true;
    activeMpvLoadIdRef.current = null;
    bufferedMpvStateRef.current = null;
    bufferedMpvTimeRef.current = null;
    mpvTimeRef.current = null;
    mpvProgressSinkRef.current?.(0, 0);
    setMpvState(null);

    const vol = Math.min(1, Math.max(0, videoVolumeRef.current)) * 100;
    const muted = videoMutedRef.current;
    const rate = loadVideoRate();
    const loop = props.videoSettings.endBehavior === "loop";

    void api
      .mpvLoad(current.path, vol, muted, rate, loop)
      .then((loadId) => {
        if (cancelled || token !== mpvLoadTokenRef.current) return;
        activeMpvLoadIdRef.current = loadId;
        mpvLoadPendingRef.current = false;
        const bufferedState = bufferedMpvStateRef.current;
        bufferedMpvStateRef.current = null;
        if (bufferedState && bufferedState.load_id === loadId) {
          applyMpvState(bufferedState);
        }
        const bufferedTime = bufferedMpvTimeRef.current;
        bufferedMpvTimeRef.current = null;
        if (bufferedTime && bufferedTime.load_id === loadId) {
          applyMpvTime(bufferedTime);
        }
      })
      .catch(() => {
        if (cancelled || token !== mpvLoadTokenRef.current) return;
        mpvLoadPendingRef.current = false;
        activeMpvLoadIdRef.current = null;
        setVideoError({ code: 4 });
      });
    return () => {
      cancelled = true;
    };
  }, [applyMpvState, applyMpvTime, useMpv, current?.path, videoRetry]);

  // 卸载时确保停止 libmpv 并移除 mpv-active
  useEffect(() => {
    return () => {
      document.documentElement.classList.remove("mpv-active");
      void api.mpvStop().catch(() => undefined);
    };
  }, []);

  const showVideoOsd = useCallback((msg: string, sticky = false) => {
    setVideoOsd(msg);
    if (osdTimerRef.current !== null) {
      window.clearTimeout(osdTimerRef.current);
      osdTimerRef.current = null;
    }
    if (!sticky) {
      osdTimerRef.current = window.setTimeout(() => {
        setVideoOsd(null);
        osdTimerRef.current = null;
      }, 1100);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (osdTimerRef.current !== null) {
        window.clearTimeout(osdTimerRef.current);
      }
      if (cursorTimerRef.current !== null) {
        window.clearTimeout(cursorTimerRef.current);
      }
      if (rightKeyRef.current.timer !== null) {
        window.clearTimeout(rightKeyRef.current.timer);
      }
    };
  }, []);

  useEffect(() => {
    setVideoOsd(null);
    setCursorHidden(false);
    // 仅在重新打开灯箱时恢复顶栏初始收起状态；翻页/自动放映时不重置，避免鼠标未移动时顶栏意外缩回。
    if (!isOpen) {
      setTopBarHot(false);
    }
    // 翻页后保留左右翻页键的可见状态：鼠标没移动时也能连续点击。
    if (rightKeyRef.current.timer !== null) {
      window.clearTimeout(rightKeyRef.current.timer);
      rightKeyRef.current.timer = null;
    }
    rightKeyRef.current.boosted = false;
    if (!isOpen || current?.kind !== "video") {
      setVideoFilmOpen(false);
      setVideoPlaying(false);
    } else {
      setVideoPlaying(true);
    }
  }, [isOpen, current?.kind, current?.path]);

  useEffect(() => {
    if (cursorTimerRef.current !== null) {
      window.clearTimeout(cursorTimerRef.current);
      cursorTimerRef.current = null;
    }
    if (!isOpen || current?.kind !== "video" || !videoPlaying || showFilter || showInfo || videoFilmOpen) {
      setCursorHidden(false);
      return;
    }
    cursorTimerRef.current = window.setTimeout(() => {
      setCursorHidden(true);
    }, 2400);
    return () => {
      if (cursorTimerRef.current !== null) {
        window.clearTimeout(cursorTimerRef.current);
        cursorTimerRef.current = null;
      }
    };
  }, [isOpen, current?.kind, videoPlaying, showFilter, showInfo, videoFilmOpen]);

  // 浏览器会按 EXIF 方向渲染，因此显示尺寸要用「方向交换后」的宽高
  const orientationSwap = (imageInfo?.orientation ?? 1) >= 5;
  const probeW = imageInfo
    ? orientationSwap
      ? imageInfo.height
      : imageInfo.width
    : 0;
  const probeH = imageInfo
    ? orientationSwap
      ? imageInfo.width
      : imageInfo.height
    : 0;
  const imgW = currentNaturalSize?.w || probeW || current?.width || 0;
  const imgH = currentNaturalSize?.h || probeH || current?.height || 0;
  const rotated = rotation % 180 !== 0;
  const baseW = rotated ? imgH : imgW;
  const baseH = rotated ? imgW : imgH;

  const fitScale = useMemo(() => {
    if (!imgW || !imgH || stageW === 0 || stageH === 0) return 1;
    return Math.min(1, stageW / baseW, stageH / baseH);
  }, [baseW, baseH, imgW, imgH, stageH, stageW]);

  const scale = fitScale * zoom;
  const bboxW = baseW * scale;
  const bboxH = baseH * scale;
  const percent = Math.round(scale * 100);
  const videoPercent = Math.round(videoViewZoom * 100);
  const isPortraitVideo = Boolean(
    videoResolution && videoResolution.h > videoResolution.w,
  );
  const videoCropScale = isPortraitVideo ? props.videoSettings.zoom / 100 : 1;
  const videoFit = useMemo(() => {
    const vw = videoResolution?.w ?? mpvState?.width ?? 0;
    const vh = videoResolution?.h ?? mpvState?.height ?? 0;
    if (!vw || !vh || stageW === 0 || stageH === 0) return null;
    const fit = Math.min(stageW / vw, stageH / vh);
    return { w: vw * fit * videoCropScale, h: vh * fit * videoCropScale };
  }, [
    videoResolution,
    mpvState?.width,
    mpvState?.height,
    stageW,
    stageH,
    videoCropScale,
  ]);

  // 视口尺寸：直接读窗口，避免依赖舞台元素的测量时机（顶栏/胶片条都是浮层）
  useEffect(() => {
    const update = () => {
      setViewport((prev) => {
        const w = window.innerWidth;
        const h = window.innerHeight;
        return prev.w === w && prev.h === h ? prev : { w, h };
      });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isDialogOpen && !dialog.open) dialog.showModal();
    else if (!isDialogOpen && dialog.open) dialog.close();
  }, [isDialogOpen]);

  // 灯箱里直接切换窗口最大化，免得为了放大窗口先关掉预览
  useEffect(() => {
    if (!isOpen) return;
    getCurrentWindow()
      .isMaximized()
      .then(setMaximized)
      .catch(() => undefined);
  }, [isOpen]);

  // 让当前缩略图滚到中间：只横向滚动胶片条本身。
  // 不能用 scrollIntoView —— 它会把 overflow:hidden 的祖先（.lightbox-shell）也滚下去，
  // 导致顶栏被顶出可视区、主图整体上移。
  useEffect(() => {
    const container = filmRef.current;
    const active = activeFilmRef.current;
    if (!container || !active) return;
    const target =
      active.offsetLeft - container.clientWidth / 2 + active.clientWidth / 2;
    container.scrollTo({
      left: Math.max(0, target),
      behavior: "smooth",
    });
  }, [props.currentIndex, filmVisible, filmPinned]);

  // 切换图片/视频时重置视图
  useEffect(() => {
    setZoom(1);
    setVideoViewZoom(1);
    videoPlayerRef.current?.resetView();
    setZoomHudPulse(false);
    if (zoomHudTimerRef.current !== null) {
      window.clearTimeout(zoomHudTimerRef.current);
      zoomHudTimerRef.current = null;
    }
    setPan({ x: 0, y: 0 });
    setRotation(0);
    setVideoError(null);
    setVideoReady(false);
    setVideoStalled(false);
    setVideoRetry(0);
    setMpvFallback(false);
    setSmartMpvActive(false);
    setImageInfo(null);
    setMediaProbe(null);
    // 原图加载状态按路径记录，切换后自然失效；这里绝不能清空，
    // 否则命中缓存/预加载的原图可能在 onLoad 之后被抹成未加载而永久透明。
    if (!isOpen) {
      setNaturalSize(null);
      setLoadedImagePath(null);
    }
    setVideoResolution(null);
    setVideoDuration(null);
    if (rightKeyRef.current.timer !== null) {
      window.clearTimeout(rightKeyRef.current.timer);
      rightKeyRef.current.timer = null;
    }
    rightKeyRef.current.boosted = false;
  }, [props.currentIndex]);

  // 首次打开视频时，缓存命中可能让 loadeddata / playing 事件早于
  // React 监听挂载，导致画面已经显示但「正在加载视频…」一直不消失。
  // 这里补一次 readyState 对账，事件正常时则不会产生任何影响。
  useEffect(() => {
    if (!isOpen || current?.kind !== "video" || useMpv) return;
    let raf = 0;
    let attempts = 0;
    const reconcile = () => {
      const el = videoRef.current;
      if (el && el.readyState >= 2 && el.videoWidth > 0) {
        setVideoReady(true);
        setVideoStalled(false);
        setVideoError(null);
        return;
      }
      if (attempts++ < 240) {
        raf = requestAnimationFrame(reconcile);
      }
    };
    reconcile();
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [current?.path, isOpen, useMpv, videoRetry]);

  // 缓存/预加载的原图可能在 React 提交前就已完成解码，且不会再触发 onLoad。
  // 在浏览器绘制前同步补一次状态，保证清晰原图立即显示，不依赖异步回调。
  useLayoutEffect(() => {
    if (current?.kind !== "image") return;
    const el = originalImgRef.current;
    if (!el || !el.complete || el.naturalWidth <= 0 || el.naturalHeight <= 0) {
      return;
    }
    setNaturalSize({
      path: current.path,
      w: el.naturalWidth,
      h: el.naturalHeight,
    });
    setLoadedImagePath(current.path);
  }, [current?.path, current?.kind]);

  // 元信息：图片按需探测（仅打开信息 HUD 或缺少初始尺寸时），视频始终探测编码以支持智能路由
  const probedImagePathRef = useRef<string | null>(null);
  useEffect(() => {
    const entry =
      props.currentIndex !== null ? props.items[props.currentIndex] : undefined;
    if (!entry) {
      probedImagePathRef.current = null;
      return;
    }
    let cancelled = false;

    if (entry.kind === "image") {
      const needsProbe = showInfo || !entry.width || !entry.height;
      if (!needsProbe || probedImagePathRef.current === entry.path) {
        return;
      }
      probedImagePathRef.current = entry.path;
      api
        .probeImageInfo(entry.path)
        .then((info) => {
          if (!cancelled) setImageInfo(info);
        })
        .catch(() => {
          if (probedImagePathRef.current === entry.path) {
            probedImagePathRef.current = null;
          }
        });
    } else if (entry.kind === "video") {
      probedImagePathRef.current = null;
      api
        .probeMedia(entry.path)
        .then((probe) => {
          if (!cancelled) setMediaProbe(probe);
        })
        .catch(() => undefined);

      if (useMpvRef.current) {
        return () => {
          cancelled = true;
        };
      }

      const timer = window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        if (video.readyState < 2 || video.videoWidth === 0) {
          video.pause();
          setVideoStalled(true);
        }
      }, 8000);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    return () => {
      cancelled = true;
    };
  }, [props.currentIndex, props.items, showInfo, videoRetry]);

  // 方向感知解码预加载：保留最多 5 张热解码原图（按翻页方向预读 +1/+2 与反方向 -1），
  // 并触发 img.decode() 提前光栅化，连续翻页丝滑无白帧；关闭灯箱时彻底释放。
  const preloadCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const lastPreloadIdxRef = useRef<number | null>(null);
  const lastNavDirRef = useRef<1 | -1>(1);
  useEffect(() => {
    const cache = preloadCacheRef.current;
    if (props.currentIndex === null) {
      for (const img of cache.values()) {
        img.onload = null;
        img.onerror = null;
        img.src = "";
      }
      cache.clear();
      lastPreloadIdxRef.current = null;
      return;
    }

    if (
      lastPreloadIdxRef.current !== null &&
      lastPreloadIdxRef.current !== props.currentIndex
    ) {
      lastNavDirRef.current =
        props.currentIndex > lastPreloadIdxRef.current ? 1 : -1;
    }
    lastPreloadIdxRef.current = props.currentIndex;

    const dir = lastNavDirRef.current;
    const keepPaths = new Set<string>();
    const curItem = props.items[props.currentIndex];
    if (curItem?.kind === "image") keepPaths.add(curItem.path);

    for (const offset of [dir, dir * 2, -dir]) {
      const target = props.items[props.currentIndex + offset];
      if (!target || target.kind !== "image") continue;
      keepPaths.add(target.path);
      if (!cache.has(target.path)) {
        const img = new Image();
        img.decoding = "async";
        img.src = getOriginalMediaUrl(target.path);
        if (typeof img.decode === "function") {
          void img.decode().catch(() => undefined);
        }
        cache.set(target.path, img);
      }
    }

    for (const [path, img] of cache.entries()) {
      if (!keepPaths.has(path) && cache.size > 5) {
        img.onload = null;
        img.onerror = null;
        img.src = "";
        cache.delete(path);
      }
    }
  }, [props.currentIndex, props.items]);

  const clampPan = useCallback((value: number, size: number, viewport: number) => {
    const limit = Math.max(0, (size - viewport) / 2 + 2);
    return Math.max(-limit, Math.min(limit, value));
  }, []);

  /** 缩放百分比 HUD：每次缩放短暂点亮；非适配状态持续显示 */
  const flashZoomHud = useCallback(() => {
    setZoomHudPulse(true);
    if (zoomHudTimerRef.current !== null) {
      window.clearTimeout(zoomHudTimerRef.current);
    }
    zoomHudTimerRef.current = window.setTimeout(() => {
      zoomHudTimerRef.current = null;
      setZoomHudPulse(false);
    }, 1400);
  }, []);

  useEffect(() => {
    return () => {
      if (zoomHudTimerRef.current !== null) {
        window.clearTimeout(zoomHudTimerRef.current);
      }
    };
  }, []);

  /** 以某个舞台坐标为中心缩放（默认中心），并把平移限制在合理范围 */
  const zoomTo = useCallback(
    (nextZoomRaw: number, anchor?: { x: number; y: number }) => {
      const rawNextZoom = clampZoomValue(nextZoomRaw);
      // 图片初始是「适配窗口」时可能只有 96%；放大 / 缩小跨越 100% 必须先停在
      // 真实像素 1:1 这一档，避免 96% 一步跳到 110%（或 110% 直接到 96%）。
      const currentPercent = fitScale * zoom * 100;
      const rawNextPercent = fitScale * rawNextZoom * 100;
      const crossesActualSize =
        (currentPercent < 99.5 && rawNextPercent > 100.5) ||
        (currentPercent > 100.5 && rawNextPercent < 99.5);
      const nextZoom =
        crossesActualSize && fitScale > 0
          ? clampZoomValue(1 / fitScale)
          : rawNextZoom;
      const scale0 = fitScale * zoom;
      const scale1 = fitScale * nextZoom;
      const bw0 = baseW * scale0;
      const bh0 = baseH * scale0;
      const bw1 = baseW * scale1;
      const bh1 = baseH * scale1;
      if (bw0 <= 0 || bh0 <= 0) {
        setZoom(nextZoom);
        flashZoomHud();
        return;
      }

      const useCursor = anchor && (props.zoomAnchor ?? "cursor") === "cursor";
      const point = useCursor ? anchor! : { x: stageW / 2, y: stageH / 2 };

      // 光标相对图片中心的比例位置
      const offsetX = point.x - stageW / 2 - pan.x;
      const offsetY = point.y - stageH / 2 - pan.y;
      const u = offsetX / bw0;
      const v = offsetY / bh0;

      const nextPanX = clampPan(
        point.x - stageW / 2 - u * bw1,
        bw1,
        stageW,
      );
      const nextPanY = clampPan(
        point.y - stageH / 2 - v * bh1,
        bh1,
        stageH,
      );

      setZoom(nextZoom);
      setPan({ x: nextPanX, y: nextPanY });
      flashZoomHud();
    },
    [baseH, baseW, clampPan, fitScale, flashZoomHud, pan.x, pan.y, props.zoomAnchor, stageH, stageW, zoom],
  );

  useEffect(() => {
    setLbContextMenu(null);
    setEdgePrompt(null);
  }, [props.currentIndex]);

  const triggerStepSiblingFolder = useCallback(
    async (dir: "prev" | "next") => {
      if (steppingFolderRef.current) return;
      if (!props.onStepSiblingFolder) {
        showVideoOsd(dir === "next" ? t("lightbox.osd.lastImage") : t("lightbox.osd.firstImage"));
        return;
      }
      steppingFolderRef.current = true;
      try {
        const res = await props.onStepSiblingFolder(dir);
        if (res.switched) {
          showVideoOsd(
            res.folderName
          ? t("lightbox.osd.folderSwitchedTo", { name: res.folderName })
          : t("lightbox.osd.folderSwitched"),
          );
        } else {
          showVideoOsd(
            res.reason ?? (dir === "next" ? t("lightbox.osd.lastFolder") : t("lightbox.osd.firstFolder")),
          );
        }
      } finally {
        steppingFolderRef.current = false;
      }
    },
    [props, showVideoOsd],
  );

  const handleBoundaryNav = useCallback(
    (dir: "prev" | "next") => {
      const action = props.edgeAction ?? "next_folder";
      if (action === "none") {
        showVideoOsd(dir === "next" ? t("lightbox.osd.lastImage") : t("lightbox.osd.firstImage"));
        return;
      }
      if (action === "loop") {
        if (props.items.length <= 1) {
          showVideoOsd(t("lightbox.osd.onlyItem"));
          return;
        }
        const targetIdx = dir === "next" ? 0 : props.items.length - 1;
        props.onChangeIndex(targetIdx);
        showVideoOsd(dir === "next" ? t("lightbox.osd.loopFirst") : t("lightbox.osd.loopLast"));
        return;
      }
      if (action === "next_folder") {
        void triggerStepSiblingFolder(dir);
        return;
      }
      // "ask"
      setLbContextMenu(null);
      setEdgePrompt({ dir });
    },
    [props, showVideoOsd, triggerStepSiblingFolder],
  );

  const goPrev = useCallback(() => {
    if (props.currentIndex === null) return;
    if (props.currentIndex > 0) {
      props.onChangeIndex(props.currentIndex - 1);
    } else {
      handleBoundaryNav("prev");
    }
  }, [handleBoundaryNav, props]);

  const goNext = useCallback(() => {
    if (props.currentIndex === null) return;
    if (props.currentIndex < props.items.length - 1) {
      props.onChangeIndex(props.currentIndex + 1);
    } else {
      handleBoundaryNav("next");
    }
  }, [handleBoundaryNav, props]);

  /**
   * 「播放结束后 → 播放下一个」：只在当前列表（当前文件夹 / 筛选结果）里找下一个视频。
   * 已经是最后一个视频时保持最后一帧暂停，不循环、不跳回第一个、也不跨文件夹。
   */
  const goNextVideo = useCallback(() => {
    if (props.currentIndex === null) return;
    const nextIndex = findNextVideoIndex(props.items, props.currentIndex);
    if (nextIndex >= 0) props.onChangeIndex(nextIndex);
  }, [props]);

  const runViewerCommand = useCallback(
    (command: ViewerCommand): boolean => {
      if (!current || current.kind !== "image") return false;
      const count = props.items.length;
      const index = props.currentIndex;
      switch (command) {
        case "next":
          goNext();
          break;
        case "prev":
          goPrev();
          break;
        case "next10":
          if (index !== null && count > 0) {
            props.onChangeIndex(Math.min(count - 1, index + 10));
          }
          break;
        case "prev10":
          if (index !== null && count > 0) {
            props.onChangeIndex(Math.max(0, index - 10));
          }
          break;
        case "zoomIn":
          zoomTo(zoom * 1.25);
          break;
        case "zoomOut":
          zoomTo(zoom / 1.25);
          break;
        case "toggleFit":
          if (percent >= 99) {
            setZoom(1);
            setPan({ x: 0, y: 0 });
            flashZoomHud();
          } else {
            zoomTo(fitScale > 0 ? 1 / fitScale : 1);
          }
          break;
        case "fit":
          setZoom(1);
          setPan({ x: 0, y: 0 });
          flashZoomHud();
          break;
        case "actual":
          zoomTo(fitScale > 0 ? 1 / fitScale : 1);
          break;
        case "rotate":
          setRotation((r) => (r + 90) % 360);
          break;
        case "info":
          setShowInfo((v) => !v);
          break;
        case "slideshow":
          setSlideshow((s) => ({ ...s, active: !s.active }));
          break;
        case "delete":
          props.onDelete(current.path);
          break;
        case "close":
          props.onClose();
          break;
        case "maximize":
          void getCurrentWindow().toggleMaximize().catch(() => undefined);
          break;
        case "contextMenu":
          setLbContextMenu({ x: stageW / 2, y: stageH / 2 });
          break;
        case "smartWheel":
          // 滚轮方向未知时不做任何事（只在滚轮事件里生效）
          break;
        case "none":
          break;
      }
      return true;
    },
    [
      current,
      fitScale,
      flashZoomHud,
      goNext,
      goPrev,
      percent,
      props,
      stageH,
      stageW,
      zoom,
      zoomTo,
    ],
  );

  // 设置面板切换「循环 / 下一个」时同步到正在播放的 libmpv。
  useEffect(() => {
    if (!useMpv) return;
    void api
      .mpvSetLoop(props.videoSettings.endBehavior === "loop")
      .catch(() => undefined);
  }, [props.videoSettings.endBehavior, useMpv]);

  // libmpv 的 EOF 事件不会触发 <video> 的 onEnded，这里补上「播放下一个」。
  useEffect(() => {
    if (!useMpv || current?.kind !== "video") {
      mpvEndHandledRef.current = null;
      return;
    }
    if (props.videoSettings.endBehavior !== "next") {
      mpvEndHandledRef.current = null;
      return;
    }
    if (
      !mpvState?.eof_reached ||
      activeMpvLoadIdRef.current === null ||
      mpvState.load_id !== activeMpvLoadIdRef.current
    ) {
      return;
    }
    if (mpvEndHandledRef.current === current.path) return;
    mpvEndHandledRef.current = current.path;
    goNextVideo();
  }, [
    current?.kind,
    current?.path,
    goNextVideo,
    mpvState?.eof_reached,
    mpvState?.load_id,
    props.videoSettings.endBehavior,
    useMpv,
  ]);

  useEffect(() => {
    saveSlideshowPrefs({
      interval: slideshow.interval,
      loop: slideshow.loop,
      random: slideshow.random,
      progress: slideshow.progress,
    });
  }, [slideshow.interval, slideshow.loop, slideshow.progress, slideshow.random]);

  useEffect(() => {
    if (!slideshow.active) return;
    if (current?.kind !== "image") {
      setSlideshow((s) => ({ ...s, active: false }));
    }
  }, [current?.kind, slideshow.active]);

  // 幻灯片：只浏览图片，自动跳过同目录中的视频。
  useEffect(() => {
    if (
      !slideshow.active ||
      current?.kind !== "image" ||
      props.currentIndex === null ||
      props.items.length < 2
    ) {
      return;
    }
    const imageIndices = props.items
      .map((item, index) => (item.kind === "image" ? index : -1))
      .filter((index) => index >= 0);
    const currentPos = imageIndices.indexOf(props.currentIndex);
    if (currentPos < 0 || imageIndices.length < 2) return;

    const timer = window.setTimeout(() => {
      if (slideshow.random) {
        let nextPos = Math.floor(Math.random() * imageIndices.length);
        if (nextPos === currentPos) {
          nextPos = (nextPos + 1) % imageIndices.length;
        }
        props.onChangeIndex(imageIndices[nextPos]);
      } else if (currentPos < imageIndices.length - 1) {
        props.onChangeIndex(imageIndices[currentPos + 1]);
      } else if (slideshow.loop) {
        props.onChangeIndex(imageIndices[0]);
      } else {
        setSlideshow((s) => ({ ...s, active: false }));
      }
    }, slideshow.interval * 1000);
    return () => window.clearTimeout(timer);
  }, [
    current?.kind,
    props.currentIndex,
    props.items,
    props.onChangeIndex,
    slideshow.active,
    slideshow.interval,
    slideshow.loop,
    slideshow.random,
  ]);

  // 滚轮：完全由鼠标映射表驱动，视频 / 图片不再读取「操作与拖拽」里的旧滚轮模式。
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !current) return;
    const handler = (event: WheelEvent) => {
      if (lbContextMenu || edgePrompt) return;
      // 面板 / 控制条上的滚轮交给控件自己处理，不要缩放画面
      const targetNode = event.target as HTMLElement | null;
      if (
        targetNode?.closest(
          ".lb-filter-drawer, .lb-info-hud, .lb-edge-prompt, .context-menu, .context-submenu, .vp-controls, .lb-video-error",
        )
      ) {
        return;
      }
      if (event.deltaY === 0) return;
      const control = event.deltaY < 0 ? "wheelUp" : "wheelDown";

      if (current.kind === "video") {
        const binding = videoMouse.find((item) => item.control === control);
        if (!binding || !binding.enabled || binding.command === "none") {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        if (binding.command === "zoomIn" || binding.command === "zoomOut") {
          videoPlayerRef.current?.zoomBy(
            binding.command === "zoomIn" ? 1.15 : 0.87,
            { x: event.clientX, y: event.clientY },
          );
          return;
        }
        runVideoCommandRef.current(binding.command);
        return;
      }

      const binding = viewerMouse.find((item) => item.control === control);
      if (!binding || !binding.enabled || binding.command === "none") {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      if (binding.command !== "smartWheel") {
        runViewerCommand(binding.command);
        return;
      }

      const rect = el.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const left = stageW / 2 + pan.x - bboxW / 2;
      const top = stageH / 2 + pan.y - bboxH / 2;
      const inside =
        px >= left && px <= left + bboxW && py >= top && py <= top + bboxH;

      const wantZoom = event.ctrlKey || inside;

      if (wantZoom) {
        zoomTo(zoom * (event.deltaY < 0 ? 1.15 : 0.87), { x: px, y: py });
      } else {
        if (event.deltaY < 0) goPrev();
        else goNext();
      }
    };
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, [bboxH, bboxW, current, edgePrompt, goNext, goPrev, lbContextMenu, pan.x, pan.y, runViewerCommand, stageH, stageW, videoMouse, viewerMouse, zoom, zoomTo]);

  // 缩略图条：滚轮上下 = 上一张 / 下一张
  useEffect(() => {
    const el = filmRef.current;
    if (!el) return;
    const handler = (event: WheelEvent) => {
      event.preventDefault();
      if (event.deltaY < 0) goPrev();
      else goNext();
    };
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, [goNext, goPrev]);


  const handlePointerMove = (event: React.PointerEvent) => {
    const rect = shellRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    setNavSide(x <= 96 ? "left" : rect.width - x <= 96 ? "right" : null);
    setTopBarHot(y <= 56);

    if (current?.kind === "video") {
      setCursorHidden(false);
      if (cursorTimerRef.current !== null) {
        window.clearTimeout(cursorTimerRef.current);
        cursorTimerRef.current = null;
      }
      if (videoPlaying && !showFilter && !showInfo && !videoFilmOpen && !lbContextMenu && !edgePrompt) {
        cursorTimerRef.current = window.setTimeout(() => {
          setCursorHidden(true);
        }, 2400);
      }
      return;
    }

    if (y > rect.height - 104) {
      setFilmVisible(true);
    } else if (!filmPinned) {
      setFilmVisible(false);
    }
  };

  /**
   * libmpv 播放/暂停的唯一入口：后端返回切换后的 playing 状态，
   * 前端据此立即更新本地播放态并显示准确 OSD（避免旧的「猜状态」错位）。
   */
  const handleMpvTogglePlay = useCallback(() => {
    void api
      .mpvTogglePause()
      .then((nextPlaying) => {
        setVideoPlaying(nextPlaying);
        showVideoOsd(nextPlaying ? t("lightbox.osd.playing") : t("lightbox.osd.paused"));
      })
      .catch(() => undefined);
  }, [showVideoOsd]);

  const runVideoCommand = useCallback(
    (command: ViewerCommand) => {
      if (!current || current.kind !== "video") return;
      switch (command) {
        case "playPause":
          if (useMpv) {
            handleMpvTogglePlay();
          } else if (videoRef.current) {
            if (videoRef.current.paused || videoRef.current.ended) {
              void videoRef.current.play().catch(() => {});
              showVideoOsd(t("lightbox.osd.playing"));
            } else {
              videoRef.current.pause();
              showVideoOsd(t("lightbox.osd.paused"));
            }
          }
          break;
        case "seekBack":
        case "seekForward": {
          const step = props.videoSettings.seekStep;
          const forward = command === "seekForward";
          if (useMpv) {
            const snapshot = mpvTimeRef.current;
            const base = snapshot?.time_pos ?? mpvState?.time_pos ?? 0;
            const dur = snapshot?.duration ?? mpvState?.duration ?? 0;
            const next = Math.max(
              0,
              Math.min(dur > 0 ? dur : Infinity, base + (forward ? step : -step)),
            );
            if (snapshot) {
              mpvTimeRef.current = { ...snapshot, time_pos: next };
            }
            mpvProgressSinkRef.current?.(next, dur);
            void api.mpvSeek(next, true).catch(() => undefined);
            showVideoOsd(
              forward
                ? t("lightbox.osd.seekForward", {
                    step,
                    time: formatOsdTime(next),
                  })
                : t("lightbox.osd.seekBack", {
                    step,
                    time: formatOsdTime(next),
                  }),
            );
          } else if (videoRef.current) {
            const next = Math.max(
              0,
              Math.min(
                videoRef.current.duration || Infinity,
                videoRef.current.currentTime + (forward ? step : -step),
              ),
            );
            videoRef.current.currentTime = next;
            showVideoOsd(
              forward
                ? t("lightbox.osd.seekForward", {
                    step,
                    time: formatOsdTime(next),
                  })
                : t("lightbox.osd.seekBack", {
                    step,
                    time: formatOsdTime(next),
                  }),
            );
          }
          break;
        }
        case "volumeUp":
        case "volumeDown": {
          const delta = command === "volumeUp" ? 0.1 : -0.1;
          const nextVol = Math.max(
            0,
            Math.min(1, Math.round((videoVolume + delta) * 100) / 100),
          );
          setVideoVolume(nextVol);
          if (command === "volumeUp") setVideoMuted(false);
          if (useMpv) {
            if (command === "volumeUp") {
              void api.mpvSetMute(false).catch(() => undefined);
            }
            void api.mpvSetVolume(nextVol * 100).catch(() => undefined);
          } else if (videoRef.current) {
            videoRef.current.muted = false;
            videoRef.current.volume = nextVol;
          }
          saveVideoMuted(false);
          saveVideoVolume(nextVol);
          showVideoOsd(
            nextVol === 0
              ? t("lightbox.osd.muted")
              : t("lightbox.osd.volume", {
                  percent: Math.round(nextVol * 100),
                }),
          );
          break;
        }
        case "next":
          goNext();
          break;
        case "prev":
          goPrev();
          break;
        case "zoomIn":
          videoPlayerRef.current?.zoomBy(1.15);
          break;
        case "zoomOut":
          videoPlayerRef.current?.zoomBy(0.87);
          break;
        case "fit":
          videoPlayerRef.current?.resetView();
          break;
        case "info":
          setShowInfo((v) => !v);
          break;
        case "maximize":
          void getCurrentWindow().toggleMaximize().catch(() => undefined);
          break;
        case "delete":
          props.onDelete(current.path);
          break;
        case "contextMenu":
          setLbContextMenu({ x: stageW / 2, y: stageH / 2 });
          break;
        case "close":
          props.onClose();
          break;
        case "none":
          break;
      }
    },
    [
      current,
      goNext,
      goPrev,
      handleMpvTogglePlay,
      mpvState?.duration,
      mpvState?.time_pos,
      props,
      showVideoOsd,
      stageH,
      stageW,
      useMpv,
      videoVolume,
    ],
  );
  runVideoCommandRef.current = runVideoCommand;

  /** 视频画面单击 / 双击：完全由 videoMouse 映射表决定（不再硬编码播放暂停）。 */
  const handleVideoMediaLeftClick = useCallback(
    (e: React.MouseEvent) => {
      const binding = videoMouse.find((item) => item.control === "left");
      if (!binding || !binding.enabled || binding.command === "none") return;
      if (binding.command === "contextMenu") {
        setLbContextMenu({ x: e.clientX, y: e.clientY });
        return;
      }
      runVideoCommand(binding.command);
    },
    [runVideoCommand, videoMouse],
  );

  const handleVideoMediaDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      const binding = videoMouse.find((item) => item.control === "double");
      if (!binding || !binding.enabled || binding.command === "none") return;
      if (binding.command === "contextMenu") {
        setLbContextMenu({ x: e.clientX, y: e.clientY });
        return;
      }
      runVideoCommand(binding.command);
    },
    [runVideoCommand, videoMouse],
  );

  // 键盘（用 ref 保持最新回调，仅在灯箱开关时绑定一次监听）
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (!current || props.currentIndex === null) return;
    // 焦点在滑块/单选/复选框里时，方向键和空格的默认行为要留给控件，
    // 否则调滤镜会变成切图 / 缩放
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName;
    if (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      target?.isContentEditable
    ) {
      if (e.key !== "Escape" && e.key !== "Tab") return;
    }

    if (e.key === "Escape") {
      if (lbContextMenu) {
        e.preventDefault();
        e.stopPropagation();
        setLbContextMenu(null);
        return;
      }
      if (edgePrompt) {
        e.preventDefault();
        e.stopPropagation();
        setEdgePrompt(null);
        return;
      }
    }
    if (edgePrompt) {
      if (e.key === "Enter") {
        e.preventDefault();
        const dir = edgePrompt.dir;
        setEdgePrompt(null);
        void triggerStepSiblingFolder(dir);
      }
      return;
    }

    // 视频播放器：默认键位继续走原有精细逻辑（含右键长按倍速），
    // 自定义键位在这里拦截并执行映射动作。
    if (current.kind === "video") {
      const defaultBinding = defaultBindingForEvent("video", e);
      const binding = findKeyBindingForEvent(videoKeys, e);
      if (binding) {
        const keepDefault =
          binding.enabled &&
          defaultBinding?.command === binding.command &&
          binding.code === defaultBinding.code;
        if (!keepDefault) {
          e.preventDefault();
          e.stopPropagation();
          if (binding.enabled) runVideoCommand(binding.command);
          return;
        }
      } else if (defaultBinding) {
        // 默认键已被改走/停用，避免旧内置行为继续触发。
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    // 图片查看器的快捷键由设置页的映射表驱动（默认 Left/Right/Up/Down 等）。
    if (current.kind === "image") {
      const binding = findKeyBindingForEvent(viewerKeys, e);
      if (binding) {
        e.preventDefault();
        e.stopPropagation();
        if (binding.enabled) runViewerCommand(binding.command);
        return;
      }
      // 该键是内置默认键、但用户删掉/改走了这一行：抑制旧的硬编码行为。
      if (defaultBindingForEvent("image", e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (
        current.kind === "video" &&
        !e.shiftKey &&
        !videoErrorRef.current &&
        !videoStalledRef.current &&
        (useMpv || videoRef.current)
      ) {
        const step = props.videoSettings.seekStep;
        if (useMpv) {
          const snapshot = mpvTimeRef.current;
          const base = snapshot?.time_pos ?? mpvState?.time_pos ?? 0;
          const dur = snapshot?.duration ?? mpvState?.duration ?? 0;
          const next = Math.max(0, base - step);
          if (snapshot) {
            mpvTimeRef.current = { ...snapshot, time_pos: next };
          }
          mpvProgressSinkRef.current?.(next, dur);
          void api.mpvSeek(next, true).catch(() => undefined);
          showVideoOsd(
            t("lightbox.osd.seekBack", {
              step,
              time: formatOsdTime(next),
            }),
          );
        } else if (videoRef.current) {
          const next = Math.max(0, videoRef.current.currentTime - step);
          videoRef.current.currentTime = next;
          showVideoOsd(
            t("lightbox.osd.seekBack", {
              step,
              time: formatOsdTime(next),
            }),
          );
        }
      } else if (current.kind === "video") {
        goPrev();
      }
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (
        current.kind === "video" &&
        !e.shiftKey &&
        !videoErrorRef.current &&
        !videoStalledRef.current &&
        (useMpv || videoRef.current)
      ) {
        if (e.repeat) return;
        const state = rightKeyRef.current;
        if (state.timer !== null) window.clearTimeout(state.timer);
        state.boosted = false;
        const savedRate = loadVideoRate();
        state.prevRate = useMpv ? savedRate : videoRef.current?.playbackRate || 1;
        const holdRate = props.videoSettings.holdRate;
        state.timer = window.setTimeout(() => {
          state.timer = null;
          state.boosted = true;
          if (useMpv) {
            void api.mpvSetSpeed(holdRate).catch(() => undefined);
          } else if (videoRef.current) {
            videoRef.current.playbackRate = holdRate;
          }
          showVideoOsd(t("lightbox.osd.fastForward", { rate: holdRate }), true);
        }, 260);
      } else if (current.kind === "video") {
        goNext();
      }
    } else if (e.key === "ArrowUp" && current.kind === "video" && (useMpv || videoRef.current)) {
      e.preventDefault();
      const nextVol = Math.min(1, Math.round((videoVolume + 0.1) * 100) / 100);
      setVideoVolume(nextVol);
      setVideoMuted(false);
      if (useMpv) {
        void api.mpvSetMute(false).catch(() => undefined);
        void api.mpvSetVolume(nextVol * 100).catch(() => undefined);
      } else if (videoRef.current) {
        videoRef.current.muted = false;
        videoRef.current.volume = nextVol;
      }
      saveVideoMuted(false);
      saveVideoVolume(nextVol);
      showVideoOsd(
        t("lightbox.osd.volume", { percent: Math.round(nextVol * 100) }),
      );
    } else if (e.key === "ArrowDown" && current.kind === "video" && (useMpv || videoRef.current)) {
      e.preventDefault();
      const nextVol = Math.max(0, Math.round((videoVolume - 0.1) * 100) / 100);
      setVideoVolume(nextVol);
      if (useMpv) {
        void api.mpvSetVolume(nextVol * 100).catch(() => undefined);
      } else if (videoRef.current) {
        videoRef.current.volume = nextVol;
      }
      saveVideoVolume(nextVol);
      showVideoOsd(
        nextVol === 0
          ? t("lightbox.osd.muted")
          : t("lightbox.osd.volume", {
              percent: Math.round(nextVol * 100),
            }),
      );
    } else if (e.key === " ") {
      e.preventDefault();
      if (current.kind === "video" && (videoErrorRef.current || videoStalledRef.current)) {
        return;
      }
      if (current.kind === "video" && useMpv) {
        handleMpvTogglePlay();
      } else if (current.kind === "video" && videoRef.current) {
        if (videoRef.current.paused || videoRef.current.ended) {
          void videoRef.current.play().catch(() => {});
          showVideoOsd(t("lightbox.osd.playing"));
        } else {
          videoRef.current.pause();
          showVideoOsd(t("lightbox.osd.paused"));
        }
      } else {
        props.onToggleSelect(current.path);
      }
    } else if (e.key === "Delete") {
      e.preventDefault();
      props.onDelete(current.path);
    } else if (e.key === "Tab") {
      // Tab 打开/关闭左上角无边框详细信息 HUD（BandiView 习惯）
      e.preventDefault();
      setShowInfo((v) => !v);
    } else if (e.key === "i" && e.ctrlKey) {
      e.preventDefault();
      props.onUpdateImageFilter({ invert: !props.imageFilter.invert });
    } else if (e.key === "g" && e.ctrlKey) {
      e.preventDefault();
      props.onUpdateImageFilter({
        gammaEnabled: !props.imageFilter.gammaEnabled,
      });
    } else if (e.key === "i" || e.key === "I") {
      e.preventDefault();
      setShowInfo((v) => !v);
    } else if (e.key === "0") {
      if (current.kind === "video") {
        videoPlayerRef.current?.resetView();
      } else {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
      flashZoomHud();
    } else if (e.key === "1") {
      if (current.kind === "video") return;
      zoomTo(fitScale > 0 ? 1 / fitScale : 1);
    } else if ((e.key === "r" || e.key === "R") && current.kind === "image") {
      e.preventDefault();
      setRotation((r) => (r + 90) % 360);
    } else if ((e.key === "m" || e.key === "M") && props.onQuickMove) {
      e.preventDefault();
      props.onQuickMove(current.path);
    }
  };

  const isLightboxOpen = props.currentIndex !== null;
  useEffect(() => {
    if (!isLightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => keyHandlerRef.current(e);
    const finishRightHold = () => {
      const state = rightKeyRef.current;
      if (state.timer !== null) {
        window.clearTimeout(state.timer);
        state.timer = null;
        if (current?.kind === "video") {
          const step = seekStepRef.current;
          if (useMpvRef.current) {
            const liveState = mpvStateRef.current;
            const snapshot = mpvTimeRef.current;
            const dur =
              snapshot?.duration && snapshot.duration > 0
                ? snapshot.duration
                : liveState?.duration && liveState.duration > 0
                  ? liveState.duration
                  : Infinity;
            const livePos = snapshot?.time_pos ?? liveState?.time_pos;
            const base =
              typeof livePos === "number" && Number.isFinite(livePos) && livePos >= 0
                ? livePos
                : 0;
            const next = Math.min(dur, base + step);
            if (snapshot) {
              mpvTimeRef.current = { ...snapshot, time_pos: next };
            }
            mpvProgressSinkRef.current?.(next, dur);
            void api.mpvSeek(next, true).catch(() => undefined);
            showVideoOsd(
              t("lightbox.osd.seekForward", {
                step,
                time: formatOsdTime(next),
              }),
            );
          } else if (videoRef.current) {
            const v = videoRef.current;
            const dur = Number.isFinite(v.duration) ? v.duration : Infinity;
            const next = Math.min(dur, v.currentTime + step);
            v.currentTime = next;
            showVideoOsd(
              t("lightbox.osd.seekForward", {
                step,
                time: formatOsdTime(next),
              }),
            );
          }
        }
      } else if (state.boosted) {
        state.boosted = false;
        if (useMpv) {
          void api.mpvSetSpeed(state.prevRate).catch(() => undefined);
        } else if (videoRef.current) {
          videoRef.current.playbackRate = state.prevRate;
        }
        showVideoOsd(
          t("lightbox.osd.rateRestored", { rate: state.prevRate }),
        );
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" && current?.kind === "video" && !e.shiftKey) {
        finishRightHold();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", finishRightHold);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", finishRightHold);
    };
  }, [isLightboxOpen, current?.kind, props.videoSettings.seekStep, showVideoOsd]);

  const handleVideoVolumeChange = useCallback((next: number) => {
    const clamped = Math.min(1, Math.max(0, next));
    setVideoVolume(clamped);
    saveVideoVolume(clamped);
  }, []);

  const handleVideoMuteChange = useCallback((next: boolean) => {
    setVideoMuted(next);
    saveVideoMuted(next);
  }, []);

  const handleVideoEngineChange = useCallback(
    (engine: VideoEngine) => {
      props.onVideoEngineChange(engine);
      // 切换策略时允许重新尝试 libmpv，而不是被上一次失败永久锁死在 WebView2。
      setMpvFallback(false);
      setSmartMpvActive(false);
      setMpvState(null);
    },
    [props.onVideoEngineChange],
  );

  const isSdrVideo =
    mpvState?.gamma !== "pq" && mpvState?.gamma !== "hlg";

  // 同步视频画面设置（缩放/旋转/镜像/调色/RTX VSR & HDR）到 libmpv
  useEffect(() => {
    if (!useMpv || !mpvState?.file_loaded) return;
    const s = props.videoSettings;
    const videoW = mpvState?.width ?? mediaProbe?.width ?? undefined;
    const videoH = mpvState?.height ?? mediaProbe?.height ?? undefined;
    // 查看缩放与「画面裁切」叠加；滚轮缩放本身走轻量 mpv_set_view_zoom，
    // 这里只在其它画面设置变化 / 新视频加载时把组合倍率重新对齐。
    const baseZoom = isPortraitVideo ? s.zoom : 100;
    void api
      .mpvApplyVideoSettings({
        zoom: baseZoom * (videoPlayerRef.current?.getZoom() ?? 1),
        rotate: isPortraitVideo ? s.rotate : 0,
        mirror: isPortraitVideo ? s.mirror : false,
        brightness: s.brightness,
        contrast: s.contrast,
        saturation: s.saturation,
        rtxVsr: Boolean(s.rtxVsr),
        rtxHdr: Boolean(s.rtxHdr),
        isSdr: isSdrVideo,
        videoW,
        videoH,
      })
      .catch(() => undefined);
  }, [
    useMpv,
    mpvState?.file_loaded,
    mpvState?.width,
    mpvState?.height,
    mediaProbe?.width,
    mediaProbe?.height,
    props.videoSettings,
    isPortraitVideo,
    isSdrVideo,
    // 注意：查看缩放故意不列入依赖——它由 VideoPlayer 内部持有，并通过
    // mpv_set_view_transform 轻量命令同步，避免每个滚轮事件重设 vf。
  ]);

  // 查看缩放 + 拖拽平移单独同步到 libmpv（只改 video-zoom / video-pan-x/y）。
  // pan 由 VideoPlayer 按内容尺寸归一化后传入，避免父级重复计算舞台尺寸。
  const syncMpvView = useCallback(
    (zoom: number, panX: number, panY: number) => {
      if (!useMpv) return;
      const baseZoom = isPortraitVideo ? props.videoSettings.zoom : 100;
      void api
        .mpvSetViewTransform(baseZoom * zoom, panX, panY)
        .catch(() => undefined);
    },
    [isPortraitVideo, props.videoSettings.zoom, useMpv],
  );

  useEffect(() => {
    if (!useMpv || !mpvState?.file_loaded) return;
    videoPlayerRef.current?.syncMpv();
  }, [useMpv, mpvState?.file_loaded]);
  const lbImageFilterStyle = getImageFilterStyle(props.imageFilter, "folio-lb-filter");
  const lbImageLayoutStyle: React.CSSProperties = {
    ...lbImageFilterStyle,
    position: "absolute",
    left: "50%",
    top: "50%",
    width: imgW > 0 ? `${Math.max(1, imgW * scale)}px` : "auto",
    height: imgH > 0 ? `${Math.max(1, imgH * scale)}px` : "auto",
    maxWidth: imgW > 0 ? "none" : "96%",
    maxHeight: imgH > 0 ? "none" : "96%",
    transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) rotate(${rotation}deg)`,
    cursor:
      bboxW > stageW
        ? dragging
          ? "grabbing"
          : "grab"
        : "default",
  };
  const filmShown =
    current?.kind === "video" ? videoFilmOpen : filmVisible || filmPinned;
  const videoTopBarHidden =
    current?.kind === "video" &&
    !topBarPinned &&
    videoPlaying &&
    !videoError &&
    !videoStalled &&
    !topBarHot &&
    !showFilter &&
    !showInfo &&
    !videoFilmOpen &&
    !lbContextMenu &&
    !edgePrompt;

  const toggleTopBarPin = useCallback(() => {
    setTopBarPinned((prev) => {
      const next = !prev;
      saveLightboxTopPinned(next);
      return next;
    });
  }, []);

  const lbContextMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (!current) return [];
    const isVideo = current.kind === "video";
    const items: ContextMenuItem[] = [];

    if (!isVideo) {
      items.push({
        label: t("lightbox.menu.fitWindow"),
        hint: "0",
        onClick: () => {
          setZoom(1);
          setPan({ x: 0, y: 0 });
          flashZoomHud();
        },
      });
      items.push({
        label: t("lightbox.menu.actualSize"),
        hint: "1",
        onClick: () => zoomTo(fitScale > 0 ? 1 / fitScale : 1),
      });
      items.push({
        label: t("lightbox.menu.rotate90"),
        hint: "R",
        onClick: () => setRotation((r) => (r + 90) % 360),
      });
    }

    items.push({
      label: isVideo
        ? showFilter
          ? t("lightbox.title.hideVideoSettings")
          : t("lightbox.title.videoSettings")
        : showFilter
          ? t("lightbox.title.hideFilter")
          : t("lightbox.title.filterAndBg"),
      dividerBefore: !isVideo,
      onClick: () => {
        setShowFilter((v) => !v);
        setShowInfo(false);
      },
    });
    items.push({
      label: isVideo
        ? showInfo
          ? t("lightbox.title.hideVideoInfo")
          : t("lightbox.title.videoInfo")
        : showInfo
          ? t("lightbox.title.hideImageInfo")
          : t("lightbox.title.imageInfo"),
      hint: "Tab",
      onClick: () => {
        setShowInfo((v) => !v);
      },
    });
    if (props.items.length > 1) {
      items.push({
        label: isVideo
          ? videoFilmOpen
            ? t("lightbox.title.hideFilm")
            : t("lightbox.title.showFilm")
          : filmPinned
            ? t("lightbox.title.unpinFilm")
            : t("lightbox.title.pinFilm"),
        onClick: () => {
          if (isVideo) {
            setVideoFilmOpen((v) => !v);
          } else {
            const next = !filmPinned;
            setFilmPinned(next);
            setFilmVisible(next);
            saveLightboxFilmPinned(next);
          }
        },
      });
    }
    items.push({
      label: topBarPinned ? t("lightbox.title.unpinTopBar") : t("lightbox.title.pinTopBar"),
      onClick: toggleTopBarPin,
    });

    if (props.onQuickMove) {
      items.push({
        label: t("lightbox.menu.moveToFolder"),
        hint: "M",
        dividerBefore: true,
        onClick: () => props.onQuickMove?.(current.path),
      });
    }
    if (props.onCopyPath) {
      items.push({
        label: t("lightbox.menu.copyPath"),
        dividerBefore: !props.onQuickMove,
        onClick: () => props.onCopyPath?.(current.path),
      });
    }
    items.push({
      label: t("lightbox.menu.reveal"),
      dividerBefore: !props.onQuickMove && !props.onCopyPath,
      onClick: () => props.onReveal(current.path),
    });
    items.push({
      label: t("lightbox.menu.openExternal"),
      onClick: () => props.onOpenExternal(current.path),
    });

    items.push({
      label: t("lightbox.menu.recycle"),
      hint: "Del",
      danger: true,
      dividerBefore: true,
      onClick: () => props.onDelete(current.path),
    });

    return items;
  }, [
    current,
    filmPinned,
    fitScale,
    props,
    showFilter,
    showInfo,
    toggleTopBarPin,
    topBarPinned,
    videoFilmOpen,
    zoom,
    zoomTo,
  ]);

  /**
   * 灯箱顶栏 = 无边框窗口的拖动条（与 TabBar 一致）：
   * 单击标题/空白处拖动窗口，双击最大化/还原；按钮等交互区完全排除。
   * 阻止冒泡，避免触发 Tauri 内置 drag-region 的重复处理（双击会来回最大化）。
   */
  const handleTopBarMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, .lightbox-actions")) return;
    e.stopPropagation();
    if (e.detail === 2) {
      void getCurrentWindow().toggleMaximize().catch(() => undefined);
      return;
    }
    void getCurrentWindow().startDragging().catch(() => undefined);
  };

  return (
    <dialog
      ref={dialogRef}
      className={`lightbox-dialog ${
        current?.kind === "image" ? "lb-image-bg" : ""
      }`}
      style={
        {
          "--lb-bg-opacity": `${lightboxBgOpacity}%`,
          "--lb-bg-opacity-num": String(
            Number((lightboxBgOpacity / 100).toFixed(3)),
          ),
          "--lb-bg-intensity": String(
            Number((lightboxBgIntensity / 100).toFixed(3)),
          ),
          "--lb-tint-rgb": lightboxTintRgb ?? "120, 130, 150",
        } as React.CSSProperties
      }
      aria-label={t("lightbox.aria.preview")}
      onClose={handleDialogClose}
      onCancel={(e) => {
        if (lbContextMenu) {
          e.preventDefault();
          setLbContextMenu(null);
          return;
        }
        if (edgePrompt) {
          e.preventDefault();
          setEdgePrompt(null);
        }
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // 只有右键菜单 / 边界询问框需要抢在快捷键映射之前处理；
        // 其余情况交给 window 上的映射表（Escape 可以被改键或停用）。
        if (!lbContextMenu && !edgePrompt) return;
        e.preventDefault();
        e.stopPropagation();
        if (lbContextMenu) {
          setLbContextMenu(null);
        } else {
          setEdgePrompt(null);
        }
      }}
    >
      {current?.kind === "image" && (
        <div
          className={`lb-bg-layer lb-mode-${lightboxBgMode}`}
          aria-hidden="true"
        >
          {lightboxBgMode === "blur" && (
            <img
              key={current.path}
              className="lb-bg-img"
              src={getThumbUrl(current.path, 640)}
              alt=""
              decoding="async"
            />
          )}
          {(lightboxBgMode === "glow" || lightboxBgMode === "vignette") && (
            <div className="lb-bg-tint" />
          )}
        </div>
      )}
      <ImageFilterSvgDefs id="folio-lb-filter" filter={props.imageFilter} />
      {current && props.currentIndex !== null && (
        <div
          ref={shellRef}
          className={`lightbox-shell ${cursorHidden ? "cursor-hidden" : ""}`}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => {
            setNavSide(null);
            setTopBarHot(false);
          }}
        >
          <div
            className={`lightbox-topbar lb-chrome ${
              current.kind === "video" ? "is-video-bar" : ""
            } ${
              current.kind === "video"
                ? videoTopBarHidden
                  ? "video-hidden"
                  : ""
                : !topBarPinned &&
                    !topBarHot &&
                    !showFilter &&
                    !showInfo &&
                    !lbContextMenu &&
                    !edgePrompt &&
                    !slideshowOpen
                  ? "image-hidden"
                  : ""
            }`}
            data-tauri-drag-region
            onPointerEnter={() => setTopBarHot(true)}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={handleTopBarMouseDown}
          >
            <div className="lightbox-title-group" data-tauri-drag-region>
              <span className="lightbox-index">
                {props.currentIndex + 1} / {props.items.length}
              </span>
              <span className="lightbox-name">{current.name}</span>
              {props.items.length > 0 && (
                <span className="lightbox-dim">{formatBytes(current.size)}</span>
              )}
              {current.kind === "video" && (mpvState?.video_codec || mediaProbe?.codec) && (
                <span className="lightbox-codec">
                  {(mpvState?.video_codec || mediaProbe?.codec || "").toUpperCase()}
                </span>
              )}
            </div>

            <div className="lightbox-actions">
              <button
                type="button"
                className={`lb-btn ${topBarPinned ? "active" : ""}`}
                onClick={toggleTopBarPin}
                title={topBarPinned ? t("lightbox.title.unpinTopBar") : t("lightbox.title.pinTopBar")}
                aria-label={t("lightbox.aria.topBarPin")}
              >
                <Pin size={14} />
              </button>

              {current.kind === "image" && (
                <>
                  <button
                    type="button"
                    className="lb-btn lb-zoom"
                    onClick={() => {
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                      flashZoomHud();
                    }}
                    title={t("lightbox.title.fit")}
                  >
                    <Maximize2 size={14} />
                    <span>{percent}%</span>
                  </button>
                  <button
                    type="button"
                    className="lb-btn lb-zoom"
                    onClick={() => zoomTo(fitScale > 0 ? 1 / fitScale : 1)}
                    title={t("lightbox.title.actual")}
                  >
                    <span>1:1</span>
                  </button>
                  <button
                    type="button"
                    className="lb-btn"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    title={t("lightbox.title.rotate")}
                  >
                    <RotateCw size={15} />
                  </button>
                  <button
                    type="button"
                    className={`lb-btn ${slideshow.active ? "active" : ""}`}
                    onClick={() => {
                      setSlideshowOpen((v) => !v);
                      setShowFilter(false);
                      setShowInfo(false);
                    }}
                    title={t("lightbox.title.slideshow")}
                  >
                    <MonitorPlay size={16} />
                  </button>
                </>
              )}

              <button
                type="button"
                className={`lb-btn ${showFilter ? "active" : ""}`}
                onClick={() => {
                  setShowFilter((v) => !v);
                  setSlideshowOpen(false);
                }}
                title={
                  current.kind === "video" ? t("lightbox.title.videoSettingsPlayback") : t("lightbox.title.filterAndBg")
                }
              >
                <SlidersHorizontal size={16} />
              </button>
              <button
                type="button"
                className="lb-btn danger"
                onClick={() => props.onDelete(current.path)}
                title={t("lightbox.title.recycle")}
              >
                <Trash2 size={16} />
              </button>
              <button
                type="button"
                className="lb-btn"
                onClick={() => {
                  void getCurrentWindow()
                    .minimize()
                    .catch(() => undefined);
                }}
                title={t("window.minimize")}
                aria-label={t("window.minimize")}
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="lb-btn"
                onClick={() => {
                  const win = getCurrentWindow();
                  void win
                    .toggleMaximize()
                    .then(() => {
                      window.setTimeout(() => {
                        void win
                          .isMaximized()
                          .then(setMaximized)
                          .catch(() => undefined);
                      }, 150);
                    })
                    .catch(() => undefined);
                }}
                title={maximized ? t("lightbox.title.restore") : t("lightbox.title.maximize")}
                aria-label={maximized ? t("lightbox.title.restore") : t("lightbox.title.maximize")}
              >
                {maximized ? <Copy size={12} /> : <Square size={12} />}
              </button>
              <button type="button" className="lb-btn" onClick={props.onClose} title={t("lightbox.title.close")}>
                <X size={14} />
              </button>
            </div>
          </div>

          {!showInfo &&
            (zoomHudPulse ||
              (current.kind === "image" ? zoom !== 1 : videoViewZoom !== 1)) && (
              <div className="lb-zoom-hud" role="status" aria-live="polite">
                {current.kind === "image" ? percent : videoPercent}%
              </div>
            )}

          <div
            ref={stageRef}
            className={`lightbox-stage ${current.kind === "video" ? "is-video" : ""} ${filmShown ? "film-open" : ""}`}
            onContextMenu={(e) => {
              const target = e.target as HTMLElement | null;
              if (
                target?.closest(
                  ".lb-filter-drawer, .lb-info-hud, .vp-controls, .lb-edge-prompt, .context-menu, .context-submenu, input, textarea",
                )
              ) {
                return;
              }
              e.preventDefault();
              e.stopPropagation();
              setEdgePrompt(null);
              const binding = (current.kind === "image" ? viewerMouse : videoMouse).find(
                (item) => item.control === "right",
              );
              // 映射被停用 / 设为无操作时，右键不再弹任何菜单。
              if (!binding || !binding.enabled || binding.command === "none") return;
              if (binding.command === "contextMenu") {
                setLbContextMenu({ x: e.clientX, y: e.clientY });
                return;
              }
              if (current.kind === "image") runViewerCommand(binding.command);
              else runVideoCommand(binding.command);
            }}
            onClick={(e) => {
              if (current.kind !== "image") return;
              const target = e.target as HTMLElement | null;
              if (
                target?.closest(
                  ".lb-filter-drawer, .lb-info-hud, .lb-edge-prompt, .context-menu, .context-submenu, button, input, textarea",
                )
              ) {
                return;
              }
              if (lbContextMenu || edgePrompt || showFilter) return;
              // 刚拖拽过放大后的图片：这次 click 不算单击动作
              if (justDraggedRef.current) {
                justDraggedRef.current = false;
                return;
              }
              // 双击的第二下不再重复触发单击动作
              if (e.detail > 1) return;
              const binding = viewerMouse.find(
                (item) => item.control === "left",
              );
              if (!binding || !binding.enabled || binding.command === "none") return;
              if (binding.command === "contextMenu") {
                setLbContextMenu({ x: e.clientX, y: e.clientY });
                return;
              }
              runViewerCommand(binding.command);
            }}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              const binding = (current.kind === "image" ? viewerMouse : videoMouse).find(
                (item) => item.control === "middle",
              );
              if (!binding || !binding.enabled || binding.command === "none") return;
              e.preventDefault();
              if (binding.command === "contextMenu") {
                setLbContextMenu({ x: e.clientX, y: e.clientY });
                return;
              }
              if (current.kind === "image") runViewerCommand(binding.command);
              else runVideoCommand(binding.command);
            }}
            onDoubleClick={(e) => {
              // 双击面板/按钮不应触发画面动作
              const target = e.target as HTMLElement | null;
              if (
                target?.closest(
                  ".lb-filter-drawer, .lb-info-hud, .lb-edge-prompt, .context-menu, button",
                )
              ) {
                return;
              }
              const binding = (current.kind === "image" ? viewerMouse : videoMouse).find(
                (item) => item.control === "double",
              );
              // 停用 / 无操作时不回退到内置的「适配 ↔ 100%」。
              if (!binding || !binding.enabled || binding.command === "none") return;
              e.preventDefault();
              if (binding.command === "contextMenu") {
                setLbContextMenu({ x: e.clientX, y: e.clientY });
                return;
              }
              if (current.kind === "image") runViewerCommand(binding.command);
              else runVideoCommand(binding.command);
            }}
            onPointerDown={(e) => {
              // 右键 / 中键绝不关闭灯箱，右键交给 onContextMenu 弹出菜单
              if (e.button !== 0) return;
              if (lbContextMenu) {
                setLbContextMenu(null);
                return;
              }
              if (edgePrompt) {
                const target = e.target as HTMLElement | null;
                if (!target?.closest(".lb-edge-prompt")) {
                  setEdgePrompt(null);
                }
                return;
              }
              const target = e.target as HTMLElement | null;
              if (
                e.target === e.currentTarget ||
                target?.classList.contains("lb-video-wrap")
              ) {
                props.onClose();
                return;
              }
              if (
                target?.closest(
                  ".lb-filter-drawer, .lb-info-hud, .vp-controls, .lb-edge-prompt, button",
                )
              ) {
                return;
              }
              if (current.kind !== "image") return;
              // 每次按下都重置拖拽标记，避免上一次在画布外结束的拖拽吞掉这一次单击。
              justDraggedRef.current = false;
              if (bboxW <= stageW + 1 && bboxH <= stageH + 1) return;
              setDragging(true);
              dragOrigin.current = {
                x: e.clientX,
                y: e.clientY,
                panX: pan.x,
                panY: pan.y,
              };
            }}
            onPointerMove={(e) => {
              if (!dragging) return;
              const dx = e.clientX - dragOrigin.current.x;
              const dy = e.clientY - dragOrigin.current.y;
              if (Math.hypot(dx, dy) >= 3) justDraggedRef.current = true;
              setPan({
                x: clampPan(dragOrigin.current.panX + (e.clientX - dragOrigin.current.x), bboxW, stageW),
                y: clampPan(dragOrigin.current.panY + (e.clientY - dragOrigin.current.y), bboxH, stageH),
              });
            }}
            onPointerUp={() => setDragging(false)}
            onPointerLeave={() => setDragging(false)}
          >
            {(props.currentIndex > 0 ||
              (props.edgeAction ?? "next_folder") !== "none") && (
              <button
                type="button"
                className={`lb-nav prev ${navSide === "left" ? "visible" : ""}`}
                onClick={goPrev}
                aria-label={t("lightbox.aria.prev")}
              >
                <ChevronLeft size={28} />
              </button>
            )}

            {current.kind === "video" ? (
              <VideoPlayer
                ref={videoPlayerRef}
                engine={useMpv ? "mpv" : "webview"}
                mpvState={mpvState}
                mpvTimeRef={mpvTimeRef}
                src={getOriginalMediaUrl(current.path)}
                poster={getThumbUrl(current.path, 512)}
                videoKey={`${current.path}_${videoRetry}`}
                videoRef={videoRef}
                hasMultipleItems={props.items.length > 1}
                filmOpen={videoFilmOpen}
                hideControls={Boolean(videoError || videoStalled || !videoReady)}
                isPortrait={isPortraitVideo}
                videoSettings={props.videoSettings}
                viewBase={videoFit}
                stageSize={stageSize}
                zoomAnchor={props.zoomAnchor ?? "cursor"}
                onViewZoomChange={(zoom) => {
                  setVideoViewZoom(zoom);
                  flashZoomHud();
                }}
                onMpvViewChange={syncMpvView}
                volume={videoVolume}
                muted={videoMuted}
                onVolumeChange={handleVideoVolumeChange}
                onMuteChange={handleVideoMuteChange}
                onRegisterMpvProgress={registerMpvProgress}
                onToggleFilm={() => setVideoFilmOpen((v) => !v)}
                onBackdropClick={props.onClose}
                onMediaLeftClick={handleVideoMediaLeftClick}
                onMediaDoubleClick={handleVideoMediaDoubleClick}
                onFeedback={showVideoOsd}
                onPlayingChange={setVideoPlaying}
                onMpvTogglePlay={handleMpvTogglePlay}
                onMpvSeek={(sec, exact) => {
                  void api.mpvSeek(sec, exact).catch(() => undefined);
                }}
                onMpvVolume={(vol) => {
                  void api.mpvSetVolume(vol * 100).catch(() => undefined);
                }}
                onMpvMute={(m) => {
                  void api.mpvSetMute(m).catch(() => undefined);
                }}
                onMpvRate={(r) => {
                  void api.mpvSetSpeed(r).catch(() => undefined);
                }}
                onMpvLoop={(l) => {
                  void api.mpvSetLoop(l).catch(() => undefined);
                }}
                onEndBehaviorChange={(endBehavior) =>
                  props.onUpdateVideoSettings({ endBehavior })
                }
                onEnded={goNextVideo}
                onLoadedMetadata={(e) => {
                  if (e.currentTarget.videoWidth > 0) {
                    setVideoStalled(false);
                    setVideoResolution({
                      w: e.currentTarget.videoWidth,
                      h: e.currentTarget.videoHeight,
                    });
                    if (
                      Number.isFinite(e.currentTarget.duration) &&
                      e.currentTarget.duration > 0
                    ) {
                      setVideoDuration(e.currentTarget.duration);
                    }
                  } else {
                    // 只有音轨、没有画面（典型：缺少 HEVC 解码器）→ 立即判定失败并停止发声
                    e.currentTarget.pause();
                    setVideoReady(false);
                    setVideoStalled(true);
                  }
                }}
                onLoadedData={() => {
                  const v = videoRef.current;
                  if (v && v.videoWidth === 0) return;
                  setVideoReady(true);
                  setVideoStalled(false);
                }}
                onPlaying={() => {
                  const v = videoRef.current;
                  if (v && v.videoWidth === 0) {
                    v.pause();
                    setVideoStalled(true);
                    return;
                  }
                  setVideoReady(true);
                  setVideoStalled(false);
                }}
                onError={(e) => {
                  const code = e.currentTarget.error?.code ?? 4;
                  setVideoReady(false);
                  setVideoError({ code });
                }}
              >
                {!videoReady && !videoError && !videoStalled && (
                  <div className="lb-video-loading">{t("lightbox.video.loading")}</div>
                )}
                {(showVideoFailureCard) && (
                  <div
                    className="lb-video-error"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <div className="lb-video-error-title">
                      {mediaProbe?.is_hevc
                        ? t("lightbox.video.hevcTitle")
                        : t("lightbox.video.decodeTitle")}
                    </div>
                    <p className="lb-video-error-desc">
                      {videoError
                        ? t(
                            VIDEO_ERROR_HINTS[videoError.code] ??
                              "lightbox.videoError.unknown",
                          )
                        : mediaProbe?.is_hevc
                          ? t("lightbox.video.hevcDesc")
                          : t("lightbox.video.decodeDesc")}
                    </p>
                    <p className="lb-video-error-hint">
                      {mediaProbe?.codec
                        ? t("lightbox.info.codecPrefix", {
                            codec: mediaProbe.codec.toUpperCase(),
                          })
                        : ""}
                      {videoError
                        ? t("lightbox.info.errorCodePrefix", {
                            code: videoError.code,
                          })
                        : ""}
                      {t("lightbox.video.systemPlayerHint")}</p>
                    {!mpvAvailable && (
                      <p className="lb-video-error-hint">
                        {t("lightbox.mpvMissingTip")}
                      </p>
                    )}
                    <div className="lb-video-error-actions">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => props.onOpenExternal(current.path)}
                      >
                        {t("lightbox.video.openSystemPlayer")}</button>
                      {!mpvAvailable && mpvExeDir && (
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() =>
                            void api.openDirectoryInExplorer(mpvExeDir).catch(() => undefined)
                          }
                        >
                          <FolderOpen size={13} />
                          <span>{t("lightbox.openExeDirBtn")}</span>
                        </button>
                      )}
                      {!mpvAvailable && props.onOpenVideoSettings && (
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => {
                            props.onClose();
                            props.onOpenVideoSettings?.();
                          }}
                        >
                          <SlidersHorizontal size={13} />
                          <span>{t("lightbox.openSettingsBtn")}</span>
                        </button>
                      )}
                      {mediaProbe?.is_hevc && (
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => {
                            void api.openWithDefaultApp(
                              "ms-windows-store://pdp/?ProductId=9n4wgh0z6vhq",
                            );
                          }}
                        >
                          <Download size={13} />
                          <span>{t("lightbox.video.installHevc")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          setVideoError(null);
                          setVideoStalled(false);
                          setVideoReady(false);
                          setVideoRetry((v) => v + 1);
                        }}
                      >
                        {t("common.retry")}</button>
                    </div>
                  </div>
                )}
              </VideoPlayer>
            ) : (() => {
              const curExt = (current.ext ?? "").toLowerCase().replace(/^\./, "");
              const useShellPreviewOnly =
                SHELL_FALLBACK_IMAGE_EXTS.has(curExt) ||
                failedOriginalPath === current.path;
              return (
                <>
                  {!useShellPreviewOnly && loadedImagePath !== current.path && (
                    <img
                      key={`preview_${current.path}`}
                      className="lb-image lb-image-preview"
                      src={getThumbUrl(current.path, 1024)}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      decoding="async"
                      style={{ ...lbImageLayoutStyle, pointerEvents: "none" }}
                    />
                  )}
                  <img
                    key={useShellPreviewOnly ? `shell_${current.path}` : current.path}
                    ref={originalImgRef}
                    className={`lb-image lb-image-original ${
                      useShellPreviewOnly || loadedImagePath === current.path
                        ? "is-loaded"
                        : ""
                    }`}
                    src={
                      useShellPreviewOnly
                        ? getThumbUrl(current.path, 1400, undefined, true)
                        : getOriginalMediaUrl(current.path)
                    }
                    alt={current.name}
                    draggable={false}
                    decoding="async"
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      const imgPath = current.path;
                      // 快速切图时旧图的迟到 onLoad 可能晚于新图挂载，必须丢弃。
                      if (originalImgRef.current !== el) return;
                      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                        setNaturalSize({
                          path: imgPath,
                          w: el.naturalWidth,
                          h: el.naturalHeight,
                        });
                      }
                      setLoadedImagePath(imgPath);
                    }}
                    onError={(e) => {
                      if (originalImgRef.current !== e.currentTarget) return;
                      if (!useShellPreviewOnly) {
                        setFailedOriginalPath(current.path);
                      }
                      setLoadedImagePath(current.path);
                    }}
                    style={lbImageLayoutStyle}
                  />
                  {useShellPreviewOnly && (
                    <div
                      className="lb-shell-fallback-banner"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <span>{t("lightbox.shellFallbackNotice")}</span>
                    </div>
                  )}
                </>
              );
            })()}

            {(props.currentIndex < props.items.length - 1 ||
              (props.edgeAction ?? "next_folder") !== "none") && (
              <button
                type="button"
                className={`lb-nav next ${navSide === "right" ? "visible" : ""}`}
                onClick={goNext}
                aria-label={t("lightbox.aria.next")}
              >
                <ChevronRight size={28} />
              </button>
            )}

            {showFilter && (
              <>
                <div
                  className="lb-drawer-backdrop"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setShowFilter(false);
                  }}
                />
                <aside
                  className="lb-filter-drawer scroller"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                {current.kind === "video" ? (
                  <VideoSettingsPanel
                    engine={useMpv ? "mpv" : "webview"}
                    mpvState={mpvState}
                    settings={props.videoSettings}
                    videoEngine={props.videoEngine}
                    onVideoEngineChange={handleVideoEngineChange}
                    mediaProbe={mediaProbe}
                    resolution={videoResolution}
                    isPortrait={isPortraitVideo}
                    onChange={props.onUpdateVideoSettings}
                    onReset={props.onResetVideoSettings}
                    onClose={() => setShowFilter(false)}
                  />
                ) : (
                  <ImageFilterPanel
                    filter={props.imageFilter}
                    onChange={props.onUpdateImageFilter}
                    onReset={props.onResetImageFilter}
                    onClose={() => setShowFilter(false)}
                    showGalleryToggle
                    darkSurface
                    lightboxBackground={{
                      mode: lightboxBgMode,
                      intensity: lightboxBgIntensity,
                      opacity: lightboxBgOpacity,
                    }}
                    onChangeLightboxBackground={props.onUpdateLightboxBackground}
                  />
                )}
              </aside>
              </>
            )}

            {slideshowOpen && current.kind === "image" && (
              <>
                <div
                  className="lb-drawer-backdrop"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSlideshowOpen(false);
                  }}
                />
                <div
                  className="lb-slideshow-menu"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div className="lb-slideshow-head">
                    <span>{t("lightbox.slideshow.title")}</span>
                    <button
                      type="button"
                      className="lb-btn"
                      onClick={() => setSlideshowOpen(false)}
                      aria-label={t("lightbox.slideshow.close")}
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="lb-slideshow-grid">
                    <button
                      type="button"
                      className="lb-slideshow-chip"
                      onClick={() =>
                        setSlideshow((s) => ({ ...s, active: false }))
                      }
                    >
                      {t("lightbox.slideshow.stop")}
                    </button>
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        className={`lb-slideshow-chip ${
                          slideshow.interval === sec ? "active" : ""
                        }`}
                        onClick={() =>
                          setSlideshow((s) => ({
                            ...s,
                            interval: sec,
                          }))
                        }
                      >
                        {t("lightbox.slideshow.seconds", { count: sec })}
                      </button>
                    ))}
                  </div>
                  <label className="lb-slideshow-toggle">
                    <input
                      type="checkbox"
                      checked={slideshow.loop}
                      onChange={(e) =>
                        setSlideshow((s) => ({
                          ...s,
                          loop: e.target.checked,
                        }))
                      }
                    />
                    <span>{t("lightbox.slideshow.loop")}</span>
                  </label>
                  <label className="lb-slideshow-toggle">
                    <input
                      type="checkbox"
                      checked={slideshow.random}
                      onChange={(e) =>
                        setSlideshow((s) => ({
                          ...s,
                          random: e.target.checked,
                        }))
                      }
                    />
                    <span>{t("lightbox.slideshow.random")}</span>
                  </label>
                  <label className="lb-slideshow-toggle">
                    <input
                      type="checkbox"
                      checked={slideshow.progress}
                      onChange={(e) =>
                        setSlideshow((s) => ({
                          ...s,
                          progress: e.target.checked,
                        }))
                      }
                    />
                    <span>{t("lightbox.slideshow.progress")}</span>
                  </label>
                  <button
                    type="button"
                    className="lb-slideshow-start"
                    onClick={() => {
                      setSlideshow((s) => ({ ...s, active: !s.active }));
                      setSlideshowOpen(false);
                    }}
                  >
                    {slideshow.active ? <Pause size={14} /> : <Play size={14} />}
                    <span>
                      {slideshow.active
                        ? t("lightbox.slideshow.stop")
                        : t("lightbox.slideshow.start")}
                    </span>
                  </button>
                </div>
              </>
            )}

            {slideshow.active &&
              slideshow.progress &&
              current.kind === "image" && (
                <div
                  className="lb-slideshow-progress"
                  key={`${props.currentIndex}_${slideshow.interval}`}
                >
                  <span
                    style={{ animationDuration: `${slideshow.interval}s` }}
                  />
                </div>
              )}

            {showInfo && (() => {
              const isVideo = current.kind === "video";
              const vidW = mpvState?.width ?? mediaProbe?.width ?? videoResolution?.w ?? current.width ?? 0;
              const vidH = mpvState?.height ?? mediaProbe?.height ?? videoResolution?.h ?? current.height ?? 0;
              const vidDur = (mpvState?.duration && mpvState.duration > 0 ? mpvState.duration : null) ?? mediaProbe?.duration_sec ?? videoDuration;
              const computedBitrate =
                mpvState?.bitrate_kbps ??
                mediaProbe?.bitrate_kbps ??
                (vidDur && vidDur > 0.05
                  ? Math.round((current.size * 8) / vidDur / 1000)
                  : null);
              const vidFps = mpvState?.fps ?? mediaProbe?.fps;
              const vidCodec = mpvState?.video_codec ?? mediaProbe?.codec;
              const vidAudio = mpvState?.audio_codec ?? (mediaProbe?.has_audio ? (mediaProbe.audio_codec ?? t("lightbox.info.hasAudio")) : null);
              const vidTier = vidW > 0 && vidH > 0 ? getResolutionTier(vidW, vidH) : null;

              const imgW2 = imageInfo?.width ?? currentNaturalSize?.w ?? current.width ?? 0;
              const imgH2 = imageInfo?.height ?? currentNaturalSize?.h ?? current.height ?? 0;
              const cameraLabel = [imageInfo?.camera_make, imageInfo?.camera_model]
                .filter(Boolean)
                .join(" ");
              const shotParams = [
                imageInfo?.focal_length,
                imageInfo?.f_number,
                imageInfo?.exposure_time,
                imageInfo?.iso ? `ISO ${imageInfo.iso}` : null,
              ]
                .filter(Boolean)
                .join(" · ");

              const primaryLines: string[] = [
                t("lightbox.info.fileNameLine", {
                  name: current.name,
                  index: props.currentIndex + 1,
                  total: props.items.length,
                }),
                `${isVideo ? t("lightbox.info.fileSize") : t("lightbox.info.imageSize")}: ${formatBytes(current.size)}`,
                t("lightbox.info.modifiedLine", {
                  date: formatDate(current.modified_ms) || "—",
                }),
              ];

              if (isVideo) {
                const resParts = [
                  vidW > 0 && vidH > 0 ? `${vidW}×${vidH}` : null,
                  vidTier,
                  vidFps ? `${vidFps} fps` : null,
                  vidCodec ? vidCodec.toUpperCase() : null,
                ].filter(Boolean);
                primaryLines.push(
                  t("lightbox.info.videoInfoLine", {
                    info:
                      resParts.length > 0
                        ? resParts.join(", ")
                        : t("lightbox.info.probing"),
                  }),
                );
                if (vidDur || computedBitrate) {
                  const metaParts = [
                    vidDur ? formatOsdTime(vidDur) : null,
                    computedBitrate ? formatBitrate(computedBitrate) : null,
                  ].filter(Boolean);
                  primaryLines.push(
                    t("lightbox.info.durationBitrateLine", {
                      info: metaParts.join(" · "),
                    }),
                  );
                }
              } else {
                const fmtParts = [
                  imageInfo?.format?.toUpperCase(),
                  imageInfo?.color_model,
                ].filter(Boolean);
                const dimPart = imgW2 > 0 && imgH2 > 0 ? `${imgW2}×${imgH2}` : "—";
                const infoText =
                  fmtParts.length > 0 ? `${dimPart} (${fmtParts.join(", ")})` : dimPart;
                primaryLines.push(
                  t("lightbox.info.imageInfoLine", { info: infoText }),
                );
              }

              const secondaryLines: string[] = [];
              if (isVideo) {
                secondaryLines.push(
                  t("lightbox.info.decodePathLine", {
                    path: useMpv
                      ? mpvState?.hwdec_current
                        ? `libmpv (${mpvState.hwdec_current})`
                        : t("lightbox.info.libmpvSoft")
                      : "WebView2",
                  }),
                );
                if (vidAudio) {
                  secondaryLines.push(
                    t("lightbox.info.audioTrackLine", { audio: vidAudio }),
                  );
                }
                if (mediaProbe?.container) {
                  secondaryLines.push(
                    t("lightbox.info.containerLine", {
                      container: mediaProbe.container.toUpperCase(),
                    }),
                  );
                }
              } else {
                secondaryLines.push(
                  t("lightbox.info.orientationLine", {
                    orientation: imageInfo?.orientation_label ?? "Normal",
                  }),
                );
                if (cameraLabel) {
                  secondaryLines.push(
                    t("lightbox.info.cameraLine", { camera: cameraLabel }),
                  );
                }
                if (imageInfo?.lens_model) {
                  secondaryLines.push(
                    t("lightbox.info.lensLine", { lens: imageInfo.lens_model }),
                  );
                }
                if (shotParams) {
                  secondaryLines.push(
                    t("lightbox.info.shotParamsLine", { params: shotParams }),
                  );
                }
                if (imageInfo?.date_taken) {
                  secondaryLines.push(
                    t("lightbox.info.shotDateLine", {
                      date: imageInfo.date_taken,
                    }),
                  );
                }
                if (imageInfo?.gps_coords) {
                  secondaryLines.push(
                    t("lightbox.info.shotLocationLine", {
                      gps: imageInfo.gps_coords,
                    }),
                  );
                }
              }

              const allSummaryText = [
                ...primaryLines,
                "",
                ...secondaryLines,
                t("lightbox.info.pathLine", { path: current.path }),
              ].join("\n");

              return (
                <aside
                  className={`lb-info-hud ${isVideo ? "is-video" : ""}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label={isVideo ? t("lightbox.aria.videoInfo") : t("lightbox.aria.imageInfo")}
                >
                  <div className="lb-info-hud-actions">
                    <button
                      type="button"
                      className="lb-hud-icon-btn"
                      onClick={() => setShowInfo(false)}
                      title={t("lightbox.title.closeInfo")}
                      aria-label={t("lightbox.aria.closeInfo")}
                    >
                      <X size={13} />
                    </button>
                    {props.onCopyPath && (
                      <button
                        type="button"
                        className="lb-hud-icon-btn"
                        onClick={() => {
                          props.onCopyPath?.(current.path);
                          showVideoOsd(t("lightbox.osd.pathCopied"));
                        }}
                        title={t("lightbox.menu.copyPath")}
                        aria-label={t("lightbox.menu.copyPath")}
                      >
                        <Copy size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="lb-hud-icon-btn"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(allSummaryText)
                          .then(() => showVideoOsd(t("lightbox.osd.mediaInfoCopied")))
                          .catch(() => undefined);
                      }}
                      title={t("lightbox.title.copyAllInfo")}
                      aria-label={t("lightbox.title.copyAllInfo")}
                    >
                      <FileText size={12} />
                    </button>
                  </div>

                  <div className="lb-info-hud-group">
                    {primaryLines.map((line, i) => (
                      <div key={`p_${i}`} className="lb-info-hud-line">
                        {line}
                      </div>
                    ))}
                  </div>

                  {secondaryLines.length > 0 && (
                    <div className="lb-info-hud-group secondary">
                      {secondaryLines.map((line, i) => (
                        <div key={`s_${i}`} className="lb-info-hud-line">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </aside>
              );
            })()}

            {videoOsd && (
              <div className="vp-osd" role="status" aria-live="polite">
                {videoOsd}
              </div>
            )}

            {edgePrompt && (
              <div
                className={`lb-edge-prompt ${current.kind === "video" ? "is-video" : ""}`}
                onPointerDown={(e) => e.stopPropagation()}
                role="alertdialog"
                aria-label={t("lightbox.aria.edgePrompt")}
              >
                <div className="lb-edge-prompt-title">
                  {edgePrompt.dir === "next" ? t("lightbox.prompt.last") : t("lightbox.prompt.first")}
                </div>
                <div className="lb-edge-prompt-desc">
                  {edgePrompt.dir === "next"
                    ? t("lightbox.prompt.lastQuestion")
                    : t("lightbox.prompt.firstQuestion")}
                </div>
                <div className="lb-edge-prompt-actions">
                  {props.onStepSiblingFolder && (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        const dir = edgePrompt.dir;
                        setEdgePrompt(null);
                        void triggerStepSiblingFolder(dir);
                      }}
                    >
                      {edgePrompt.dir === "next" ? t("lightbox.prompt.nextFolder") : t("lightbox.prompt.prevFolder")}
                    </button>
                  )}
                  {props.items.length > 1 && (
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => {
                        const dir = edgePrompt.dir;
                        setEdgePrompt(null);
                        props.onChangeIndex(dir === "next" ? 0 : props.items.length - 1);
                      }}
                    >
                      {edgePrompt.dir === "next" ? t("lightbox.prompt.loopFirst") : t("lightbox.prompt.loopLast")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setEdgePrompt(null)}
                  >
                    {t("common.cancel")}</button>
                </div>
              </div>
            )}
          </div>

          {props.items.length > 1 && (
            <div className={`lightbox-filmstrip-wrap ${filmShown ? "" : "hidden"}`}>
              {current.kind !== "video" && (
                <button
                  type="button"
                  className={`lb-film-pin ${filmPinned ? "active" : ""}`}
                  onClick={() => {
                    const next = !filmPinned;
                    setFilmPinned(next);
                    setFilmVisible(true);
                    saveLightboxFilmPinned(next);
                  }}
                  title={filmPinned ? t("lightbox.title.unpinFilmStrip") : t("lightbox.title.pinFilmStrip")}
                >
                  <Pin size={13} />
                </button>
              )}
              <div
                ref={filmRef}
                className="lightbox-filmstrip scroller"
                aria-label={t("lightbox.aria.filmstrip")}
              >
                {(() => {
                  const start = Math.max(0, props.currentIndex - 25);
                  const end = Math.min(props.items.length, props.currentIndex + 26);
                  return props.items.slice(start, end).map((item, offset) => {
                    const idx = start + offset;
                    const active = idx === props.currentIndex;
                    return (
                      <button
                        key={item.path}
                        ref={active ? activeFilmRef : undefined}
                        type="button"
                        className={`lb-film-item ${active ? "active" : ""}`}
                        onClick={() => props.onChangeIndex(idx)}
                        title={item.name}
                      >
                        <img
                          src={getThumbUrl(item.path, 128)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                        />
                      </button>
                    );
                  });
                })()}
              </div>
            </div>
          )}
        </div>
      )}
      {lbContextMenu && current && (
        <ContextMenu
          x={lbContextMenu.x}
          y={lbContextMenu.y}
          items={lbContextMenuItems}
          swallowOutsideClick
          className={
            current.kind === "video"
              ? "lb-context-menu is-video"
              : "lb-context-menu"
          }
          onClose={() => setLbContextMenu(null)}
        />
      )}
    </dialog>
  );
}
