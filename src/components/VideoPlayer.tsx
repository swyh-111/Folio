import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  GalleryHorizontalEnd,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  MpvStateEvent,
  MpvTimeEvent,
  VideoPlayerSettings,
} from "../types/fs";
import { useI18n } from "../lib/i18n";
import { loadVideoRate, saveVideoRate } from "../state/uiPrefs";

interface VideoPlayerProps {
  engine: "mpv" | "webview";
  mpvState?: MpvStateEvent | null;
  mpvTimeRef: React.RefObject<MpvTimeEvent | null>;
  src: string;
  poster?: string;
  videoKey: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  hasMultipleItems: boolean;
  filmOpen: boolean;
  hideControls?: boolean;
  isPortrait: boolean;
  videoSettings: VideoPlayerSettings;
  /** 适配窗口时视频内容尺寸（1 倍视图的像素尺寸）；缩放锚点与拖拽边界都以它为基准 */
  viewBase: { w: number; h: number } | null;
  /** 舞台尺寸（视口像素），与 viewBase 使用同一坐标系 */
  stageSize: { w: number; h: number };
  /** 滚轮缩放锚点：跟随鼠标或始终中心 */
  zoomAnchor?: "cursor" | "center";
  /** 缩放变化时通知父级（父级只用它更新左上角百分比 HUD） */
  onViewZoomChange?: (zoom: number) => void;
  /** libmpv：把当前缩放 / 平移同步到原生视频层（pan 为内容尺寸比例） */
  onMpvViewChange?: (zoom: number, panX: number, panY: number) => void;
  /** 与 LightboxModal 共享的受控音量/静音状态 */
  volume: number;
  muted: boolean;
  onVolumeChange: (volume: number) => void;
  onMuteChange: (muted: boolean) => void;
  /** Lightbox 注册轻量进度回调，mpv-time 直接改 DOM，避免 React 重渲染 */
  onRegisterMpvProgress?: (
    sink: ((timePos: number, duration: number) => void) | null,
  ) => void;
  onToggleFilm: () => void;
  onBackdropClick: () => void;
  /** 画面单击：由父级的鼠标映射表决定动作（未提供时退回内置播放/暂停） */
  onMediaLeftClick?: (e: React.MouseEvent) => void;
  /** 画面双击：由父级的鼠标映射表决定动作（未提供时退回放大后复原视图） */
  onMediaDoubleClick?: (e: React.MouseEvent) => void;
  onFeedback?: (msg: string) => void;
  onPlayingChange?: (playing: boolean) => void;
  onMpvTogglePlay?: () => void;
  onMpvSeek?: (seconds: number, exact: boolean) => void;
  onMpvVolume?: (volume: number) => void;
  onMpvMute?: (muted: boolean) => void;
  onMpvRate?: (rate: number) => void;
  onMpvLoop?: (loop: boolean) => void;
  onEndBehaviorChange?: (value: "loop" | "next" | "stop") => void;
  onEnded?: () => void;
  onLoadedMetadata?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onLoadedData?: () => void;
  onPlaying?: () => void;
  onError?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  children?: React.ReactNode;
}

const RATES = [0.5, 1, 1.25, 1.5, 2] as const;
/** mpv 拖拽 seek 的最小间隔，防止每个 pointermove 都发 IPC 把 mpv 拖死 */
const MPV_SCRUB_THROTTLE_MS = 50;
const VIDEO_VIEW_MAX_ZOOM = 4;

export interface VideoPlayerHandle {
  /** 在当前缩放基础上乘以 factor；anchor 为视口坐标 */
  zoomBy: (factor: number, anchor?: { x: number; y: number }) => void;
  /** 恢复 100% 适配窗口 */
  resetView: () => void;
  getZoom: () => number;
  /** 视频加载 / 设置变化后，把当前缩放与平移重新同步给 libmpv */
  syncMpv: () => void;
}

function formatVideoTime(sec: number): string {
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

export const VideoPlayer = memo(
  forwardRef<VideoPlayerHandle, VideoPlayerProps>(function VideoPlayer(props, ref) {
  const { t } = useI18n();
  const { videoRef } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const barFillRef = useRef<HTMLDivElement>(null);
  const barThumbRef = useRef<HTMLDivElement>(null);
  const timeCurRef = useRef<HTMLSpanElement>(null);
  const timeDurRef = useRef<HTMLSpanElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const hoverTipRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const hoveringControlsRef = useRef(false);
  const inBottomZoneRef = useRef(false);
  const viewPanDragRef = useRef<{
    x: number;
    y: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const suppressMediaClickRef = useRef(false);
  const mediaClickTimerRef = useRef<number | null>(null);
  const pendingViewPanRef = useRef({ dx: 0, dy: 0 });
  const viewPanRafRef = useRef<number | null>(null);
  const [viewPanning, setViewPanning] = useState(false);
  // 缩放 / 平移完全由 VideoPlayer 自己持有：拖拽只改 ref + 直接写 DOM transform，
  // 不再让 LightboxModal（顶栏、胶片条、HUD）跟着每个 pointermove 重渲染。
  const [viewZoom, setViewZoom] = useState(1);
  const viewZoomRef = useRef(1);
  const viewPanRef = useRef({ x: 0, y: 0 });
  const lastMpvSeekAtRef = useRef(0);
  const lastScrubClientXRef = useRef<number | null>(null);
  // 首帧自动播放：缓存命中时 loadedmetadata/loadeddata 可能早于 React 监听挂载，
  // 或首次冷启动解码超过旧的 2.5s 停滞判定。这里保留一个短期重试窗口，
  // 直到画面真正进入 playing 或用户主动暂停。
  const autoPlayPendingRef = useRef(true);
  // 高频更新路径全部走 ref，避免由于父级 mpv-state 低频刷新而反复重建回调
  const propsRef = useRef(props);
  propsRef.current = props;

  const tryAutoPlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !autoPlayPendingRef.current) return;
    if (v.readyState < 2 || v.videoWidth === 0 || !v.paused) return;
    void v.play().catch((err: unknown) => {
      // 自动播放被策略拒绝时停止重试，交给用户点击；其它错误下一轮再试。
      if ((err as { name?: string } | null)?.name === "NotAllowedError") {
        autoPlayPendingRef.current = false;
      }
    });
  }, [videoRef]);

  const clampViewPan = (value: number, size: number, viewport: number) => {
    const limit = Math.max(0, (size - viewport) / 2 + 2);
    return Math.max(-limit, Math.min(limit, value));
  };

  /** 100% 时视频内容的实际显示尺寸；父级优先提供，未就绪时用 <video> 像素兜底 */
  const measureViewBase = useCallback((): { w: number; h: number } | null => {
    const p = propsRef.current;
    if (p.viewBase && p.viewBase.w > 0 && p.viewBase.h > 0) return p.viewBase;
    const el = videoRef.current;
    const vw = el?.videoWidth || 0;
    const vh = el?.videoHeight || 0;
    const stage = p.stageSize;
    if (!vw || !vh || stage.w <= 0 || stage.h <= 0) return null;
    const fit = Math.min(stage.w / vw, stage.h / vh);
    return { w: vw * fit, h: vh * fit };
  }, [videoRef]);

  /** 直接写 <video> 的 transform / filter：拖拽期间完全绕开 React 渲染 */
  const applyVideoTransform = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    const p = propsRef.current;
    const { rotate, mirror, brightness, contrast, saturation } =
      p.videoSettings;
    const allowPortraitEffects = p.isPortrait;
    const zoom = viewZoomRef.current;
    const pan = viewPanRef.current;
    const parts: string[] = [];
    if (pan.x !== 0 || pan.y !== 0) {
      parts.push(`translate(${pan.x}px, ${pan.y}px)`);
    }
    if (zoom !== 1) parts.push(`scale(${zoom})`);
    if (allowPortraitEffects && rotate) parts.push(`rotate(${rotate}deg)`);
    if (allowPortraitEffects && mirror) parts.push("scaleX(-1)");
    el.style.transform = parts.join(" ");
    el.style.filter =
      brightness !== 100 || contrast !== 100 || saturation !== 100
        ? `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)`
        : "";
  }, [videoRef]);

  const syncMpvView = useCallback(() => {
    const base = measureViewBase();
    const zoom = viewZoomRef.current;
    const pan = viewPanRef.current;
    const bw = (base?.w ?? 0) * zoom;
    const bh = (base?.h ?? 0) * zoom;
    propsRef.current.onMpvViewChange?.(
      zoom,
      bw > 0 ? pan.x / bw : 0,
      bh > 0 ? pan.y / bh : 0,
    );
  }, [measureViewBase]);

  const applyView = useCallback(
    (nextZoom: number, nextPan: { x: number; y: number }) => {
      const zoomChanged = viewZoomRef.current !== nextZoom;
      viewZoomRef.current = nextZoom;
      viewPanRef.current = nextPan;
      if (zoomChanged) {
        setViewZoom(nextZoom);
        propsRef.current.onViewZoomChange?.(nextZoom);
      }
      applyVideoTransform();
      syncMpvView();
    },
    [applyVideoTransform, syncMpvView],
  );

  /** 以视口坐标 anchor 为锚点缩放（与图片查看器一致）；clamp 在 100% - 400% */
  const zoomBy = useCallback(
    (factor: number, anchor?: { x: number; y: number }) => {
      const p = propsRef.current;
      const currentZoom = viewZoomRef.current;
      const nextZoom = Math.max(
        1,
        Math.min(VIDEO_VIEW_MAX_ZOOM, currentZoom * factor),
      );
      if (nextZoom === currentZoom) return;

      const base = measureViewBase();
      if (!base) {
        applyView(nextZoom, { x: 0, y: 0 });
        return;
      }
      const stage = p.stageSize;
      const currentPan = viewPanRef.current;
      const bw0 = base.w * currentZoom;
      const bh0 = base.h * currentZoom;
      const bw1 = base.w * nextZoom;
      const bh1 = base.h * nextZoom;
      const useCursor = Boolean(anchor) && (p.zoomAnchor ?? "cursor") === "cursor";
      const point = useCursor && anchor ? anchor : { x: stage.w / 2, y: stage.h / 2 };
      const u = (point.x - stage.w / 2 - currentPan.x) / bw0;
      const v = (point.y - stage.h / 2 - currentPan.y) / bh0;
      const nextPan = {
        x: clampViewPan(point.x - stage.w / 2 - u * bw1, bw1, stage.w),
        y: clampViewPan(point.y - stage.h / 2 - v * bh1, bh1, stage.h),
      };
      applyView(nextZoom, nextPan);
    },
    [applyView, measureViewBase],
  );

  const resetView = useCallback(() => {
    applyView(1, { x: 0, y: 0 });
  }, [applyView]);

  useImperativeHandle(
    ref,
    () => ({
      zoomBy,
      resetView,
      getZoom: () => viewZoomRef.current,
      syncMpv: syncMpvView,
    }),
    [resetView, syncMpvView, zoomBy],
  );

  // 切换视频 / 重试时重置视图；同时兼容首个渲染时 <video> 尚未挂载的情况。
  useEffect(() => {
    const wasZoomed = viewZoomRef.current !== 1;
    viewZoomRef.current = 1;
    viewPanRef.current = { x: 0, y: 0 };
    setViewZoom(1);
    setViewPanning(false);
    pendingViewPanRef.current = { dx: 0, dy: 0 };
    if (viewPanRafRef.current !== null) {
      cancelAnimationFrame(viewPanRafRef.current);
      viewPanRafRef.current = null;
    }
    if (wasZoomed) propsRef.current.onViewZoomChange?.(1);
    // 等新 <video> 挂载后再写样式；applyVideoTransform 内部会判空。
    requestAnimationFrame(() => applyVideoTransform());
  }, [applyVideoTransform, props.videoKey]);

  // 视频设置 / 旋转镜像 / 缩放变化后重新组合 transform（React 不管理 style.transform）
  useLayoutEffect(() => {
    applyVideoTransform();
  }, [applyVideoTransform, viewZoom, props.videoKey, props.videoSettings, props.isPortrait]);

  const [playing, setPlaying] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const onPlayingChangeRef = useRef(props.onPlayingChange);
  onPlayingChangeRef.current = props.onPlayingChange;
  const [rate, setRate] = useState<number>(() => {
    const saved = loadVideoRate();
    return RATES.includes(saved as (typeof RATES)[number]) ? saved : 1;
  });
  const loop = props.videoSettings.endBehavior === "loop";
  const writeMpvProgressDom = useCallback((cur: number, dur: number) => {
    const ratio = dur > 0 ? Math.min(1, Math.max(0, cur / dur)) : 0;
    if (barFillRef.current) {
      barFillRef.current.style.transform = `scaleX(${ratio})`;
    }
    if (barThumbRef.current) {
      barThumbRef.current.style.left = `${ratio * 100}%`;
    }
    if (timeCurRef.current) {
      timeCurRef.current.textContent = formatVideoTime(cur);
    }
    if (timeDurRef.current) {
      timeDurRef.current.textContent = formatVideoTime(dur);
    }
  }, []);

  // mpv-time 每 60ms 到达；拖拽期间让用户手指/鼠标独占进度条，避免被回放进度拽回去。
  const handleMpvProgress = useCallback(
    (timePos: number, duration: number) => {
      if (draggingRef.current) return;
      writeMpvProgressDom(timePos, duration);
    },
    [writeMpvProgressDom],
  );

  const syncDomProgress = useCallback(() => {
    const p = propsRef.current;
    if (p.engine === "mpv") {
      const snapshot = p.mpvTimeRef.current;
      const dur = snapshot
        ? Number.isFinite(snapshot.duration) && snapshot.duration > 0
          ? snapshot.duration
          : 0
        : p.mpvState &&
            Number.isFinite(p.mpvState.duration) &&
            p.mpvState.duration > 0
          ? p.mpvState.duration
          : 0;
      const cur = snapshot
        ? Number.isFinite(snapshot.time_pos)
          ? snapshot.time_pos
          : 0
        : p.mpvState && Number.isFinite(p.mpvState.time_pos)
          ? p.mpvState.time_pos
          : 0;
      writeMpvProgressDom(cur, dur);
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const cur = Number.isFinite(v.currentTime) ? v.currentTime : 0;
    writeMpvProgressDom(cur, dur);
  }, [props.mpvState, props.mpvTimeRef, videoRef, writeMpvProgressDom]);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startRaf = useCallback(() => {
    stopRaf();
    const tick = () => {
      const v = videoRef.current;
      if (!v || v.paused || v.ended) {
        syncDomProgress();
        rafRef.current = null;
        return;
      }
      syncDomProgress();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [stopRaf, syncDomProgress, videoRef]);

  useEffect(() => {
    return () => {
      stopRaf();
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, [stopRaf]);

  // 把高频 mpv-time 直接接入进度条 DOM（0 React 重渲染）
  useEffect(() => {
    const register = props.onRegisterMpvProgress;
    if (!register) return;
    register(handleMpvProgress);
    return () => register(null);
  }, [handleMpvProgress, props.onRegisterMpvProgress]);

  // 彻底释放媒体：快速切换/关闭时，被卸载的 <video> 可能仍在后台加载并出声，
  // 必须在每个 video 元素销毁前显式 pause + 清空 src + load()，让浏览器终止解码与音频输出。
  useEffect(() => {
    const el = videoRef.current;
    return () => {
      if (!el) return;
      try {
        el.pause();
        el.removeAttribute("src");
        el.load();
      } catch {
        // ignore
      }
    };
  }, [props.videoKey, videoRef]);

  // Apply controlled volume/muted plus persisted playback rate/loop.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = Math.min(1, Math.max(0, props.volume));
    v.muted = props.muted;
    v.playbackRate = rate;
    v.loop = loop;
  }, [loop, props.muted, props.videoKey, props.volume, rate, videoRef]);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const syncVisibility = useCallback(
    (forceShow = false) => {
      const shouldStayVisible =
        forceShow ||
        !playing ||
        propsRef.current.filmOpen ||
        draggingRef.current ||
        hoveringControlsRef.current ||
        inBottomZoneRef.current;

      if (shouldStayVisible) {
        clearHideTimer();
        setControlsVisible(true);
        return;
      }

      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => {
        if (
          playing &&
          !propsRef.current.filmOpen &&
          !draggingRef.current &&
          !hoveringControlsRef.current &&
          !inBottomZoneRef.current
        ) {
          setControlsVisible(false);
        }
      }, 450);
    },
    [clearHideTimer, playing],
  );

  // 切换视频或重试时重置播放状态，防止上一个视频的状态串到新视频/报错画面
  useEffect(() => {
    setPlaying(false);
    stopRaf();
  }, [props.videoKey, stopRaf]);

  // 首次打开 / 切换视频后的自动播放重试窗口：最多 15 秒，每 250ms 对账一次。
  useEffect(() => {
    autoPlayPendingRef.current = true;
    let cancelled = false;
    let attempts = 0;
    let timer: number | null = null;
    const tick = () => {
      if (cancelled) return;
      tryAutoPlay();
      if (!autoPlayPendingRef.current) return;
      attempts += 1;
      if (attempts < 60) {
        timer = window.setTimeout(tick, 250);
      }
    };
    tick();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [props.videoKey, tryAutoPlay]);

  useEffect(() => {
    syncVisibility();
    onPlayingChangeRef.current?.(playing);
  }, [playing, props.filmOpen, syncVisibility]);

  useEffect(() => {
    if (controlsVisible) {
      syncDomProgress();
    }
  }, [controlsVisible, syncDomProgress]);

  // 鼠标在「整个视频容器」（含黑边）底部 120px 内都能稳定呼出控制条
  const handlePlayerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const distFromBottom = rect.bottom - e.clientY;
      inBottomZoneRef.current = distFromBottom >= -8 && distFromBottom <= 120;
      syncVisibility();
    },
    [syncVisibility],
  );

  const handlePlayerPointerLeave = useCallback(() => {
    inBottomZoneRef.current = false;
    syncVisibility();
  }, [syncVisibility]);

  // Sync mpv playing state; progress is driven by mpv-time / refs, not this state.
  useEffect(() => {
    if (props.engine !== "mpv" || !props.mpvState) return;
    setPlaying(props.mpvState.playing);
    if (!draggingRef.current) {
      syncDomProgress();
    }
  }, [props.engine, props.mpvState, syncDomProgress]);

  const togglePlay = useCallback(() => {
    const p = propsRef.current;
    if (p.engine === "mpv") {
      p.onMpvTogglePlay?.();
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      autoPlayPendingRef.current = true;
      void v.play().catch(() => {});
      p.onFeedback?.(t("video.feedback.play"));
    } else {
      autoPlayPendingRef.current = false;
      v.pause();
      p.onFeedback?.(t("video.feedback.pause"));
    }
  }, [videoRef]);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const p = propsRef.current;
      if (p.engine === "mpv") {
        const snapshot = p.mpvTimeRef.current;
        const dur = snapshot?.duration ?? p.mpvState?.duration ?? 0;
        const cur = snapshot?.time_pos ?? p.mpvState?.time_pos ?? 0;
        const next = Math.max(0, Math.min(dur || Infinity, cur + deltaSec));
        if (snapshot) {
          p.mpvTimeRef.current = { ...snapshot, time_pos: next };
        }
        writeMpvProgressDom(next, dur);
        p.onMpvSeek?.(next, true);
        syncVisibility(true);
        p.onFeedback?.(
          t("video.feedback.seek", {
            delta: `${deltaSec > 0 ? "+" : ""}${deltaSec}`,
            time: formatVideoTime(next),
          }),
        );
        return;
      }
      const v = videoRef.current;
      if (!v) return;
      const dur = Number.isFinite(v.duration) ? v.duration : 0;
      const next = Math.max(0, Math.min(dur || Infinity, v.currentTime + deltaSec));
      v.currentTime = next;
      syncDomProgress();
      syncVisibility(true);
      p.onFeedback?.(
        t("video.feedback.seek", {
          delta: `${deltaSec > 0 ? "+" : ""}${deltaSec}`,
          time: formatVideoTime(next),
        }),
      );
    },
    [syncDomProgress, syncVisibility, videoRef, writeMpvProgressDom],
  );

  const seekToClientX = useCallback(
    (clientX: number, exact = true) => {
      const p = propsRef.current;
      const el = scrubberRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      if (p.engine === "mpv") {
        const dur = p.mpvTimeRef.current?.duration ?? p.mpvState?.duration ?? 0;
        if (dur > 0) {
          const seconds = ratio * dur;
          if (p.mpvTimeRef.current) {
            p.mpvTimeRef.current = {
              ...p.mpvTimeRef.current,
              time_pos: seconds,
            };
          }
          writeMpvProgressDom(seconds, dur);
          if (!exact) {
            const now = performance.now();
            if (now - lastMpvSeekAtRef.current < MPV_SCRUB_THROTTLE_MS) {
              return;
            }
            lastMpvSeekAtRef.current = now;
          }
          p.onMpvSeek?.(seconds, exact);
        } else {
          writeMpvProgressDom(0, 0);
        }
        return;
      }
      const v = videoRef.current;
      if (!v) return;
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      if (dur > 0) {
        v.currentTime = ratio * dur;
      }
      writeMpvProgressDom(ratio * dur, dur);
    },
    [videoRef, writeMpvProgressDom],
  );

  const updateHoverTip = useCallback(
    (clientX: number) => {
      const p = propsRef.current;
      const el = scrubberRef.current;
      const tip = hoverTipRef.current;
      if (!el || !tip) return;
      const dur =
        p.engine === "mpv"
          ? p.mpvTimeRef.current?.duration ?? p.mpvState?.duration ?? 0
          : videoRef.current && Number.isFinite(videoRef.current.duration)
            ? videoRef.current.duration
            : 0;
      if (dur <= 0) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      tip.textContent = formatVideoTime(ratio * dur);
      tip.style.left = `${ratio * 100}%`;
    },
    [videoRef],
  );

  const finishScrub = useCallback(
    (commit: boolean, clientX?: number) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      if (commit && typeof clientX === "number") {
        seekToClientX(clientX, true);
      }
      syncVisibility();
    },
    [seekToClientX, syncVisibility],
  );

  const cycleRate = () => {
    const idx = RATES.indexOf(rate as (typeof RATES)[number]);
    const next = RATES[(idx + 1) % RATES.length];
    setRate(next);
    if (props.engine === "mpv") {
      props.onMpvRate?.(next);
    }
    props.onFeedback?.(t("video.feedback.rate", { rate: next }));
    saveVideoRate(next);
  };

  const toggleLoop = () => {
    const next = !loop;
    props.onEndBehaviorChange?.(next ? "loop" : "next");
    if (props.engine === "mpv") {
      props.onMpvLoop?.(next);
    }
    props.onFeedback?.(
      next ? t("video.feedback.loopOn") : t("video.feedback.loopOff"),
    );
  };

  const toggleMute = () => {
    const p = propsRef.current;
    const next = !p.muted;
    p.onMuteChange(next);
    if (p.engine === "mpv") {
      p.onMpvMute?.(next);
    }
    p.onFeedback?.(
      next
        ? t("video.feedback.muted")
        : t("video.feedback.volume", { percent: Math.round(p.volume * 100) }),
    );
  };

  const handleVolumeChange = (val: number) => {
    const p = propsRef.current;
    const clamped = Math.min(1, Math.max(0, val));
    p.onVolumeChange(clamped);
    if (p.engine === "mpv") {
      p.onMpvVolume?.(clamped);
    }
    p.onFeedback?.(
      clamped === 0
        ? t("video.feedback.muted")
        : t("video.feedback.volume", { percent: Math.round(clamped * 100) }),
    );
    if (clamped > 0 && p.muted) {
      p.onMuteChange(false);
      if (p.engine === "mpv") {
        p.onMpvMute?.(false);
      }
    }
  };

  const { zoom, seekStep } = props.videoSettings;
  const allowPortraitEffects = props.isPortrait;
  const effectiveTrimZoom = allowPortraitEffects ? zoom : 100;

  const flushViewPan = () => {
    const delta = pendingViewPanRef.current;
    pendingViewPanRef.current = { dx: 0, dy: 0 };
    viewPanRafRef.current = null;
    if (delta.dx === 0 && delta.dy === 0) return;
    const base = measureViewBase();
    if (!base) return;
    const zoom = viewZoomRef.current;
    const stage = propsRef.current.stageSize;
    const bw = base.w * zoom;
    const bh = base.h * zoom;
    const current = viewPanRef.current;
    const next = {
      x: clampViewPan(current.x + delta.dx, bw, stage.w),
      y: clampViewPan(current.y + delta.dy, bh, stage.h),
    };
    if (next.x === current.x && next.y === current.y) return;
    viewPanRef.current = next;
    applyVideoTransform();
    syncMpvView();
  };

  const queueViewPan = (dx: number, dy: number) => {
    const pending = pendingViewPanRef.current;
    pending.dx += dx;
    pending.dy += dy;
    if (viewPanRafRef.current === null) {
      viewPanRafRef.current = requestAnimationFrame(flushViewPan);
    }
  };

  const cancelPendingViewPan = () => {
    if (viewPanRafRef.current !== null) {
      cancelAnimationFrame(viewPanRafRef.current);
      viewPanRafRef.current = null;
    }
    pendingViewPanRef.current = { dx: 0, dy: 0 };
  };

  const clearMediaClickTimer = () => {
    if (mediaClickTimerRef.current !== null) {
      window.clearTimeout(mediaClickTimerRef.current);
      mediaClickTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearMediaClickTimer();
      cancelPendingViewPan();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.videoKey]);

  const endViewPan = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = viewPanDragRef.current;
    if (!drag) return;
    if (viewPanRafRef.current !== null) {
      cancelAnimationFrame(viewPanRafRef.current);
      viewPanRafRef.current = null;
    }
    flushViewPan();
    suppressMediaClickRef.current = drag.moved;
    viewPanDragRef.current = null;
    setViewPanning(false);
    try {
      e.currentTarget.releasePointerCapture(drag.pointerId);
    } catch {
      // ignore
    }
  };

  const handleMediaClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        ".vp-controls, .lb-video-error, button, input, select, textarea",
      )
    ) {
      return;
    }
    if (suppressMediaClickRef.current) {
      suppressMediaClickRef.current = false;
      return;
    }
    const runLeft = () => {
      const handler = propsRef.current.onMediaLeftClick;
      if (handler) handler(e);
      else togglePlay();
    };
    // 统一延迟一小段再执行单击动作：双击到来时直接取消，
    // 避免「双击最大化」同时触发一次播放/暂停。
    if (mediaClickTimerRef.current !== null) {
      clearMediaClickTimer();
      return;
    }
    mediaClickTimerRef.current = window.setTimeout(() => {
      mediaClickTimerRef.current = null;
      runLeft();
    }, 200);
  };

  const handleMediaDoubleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        ".vp-controls, .lb-video-error, button, input, select, textarea",
      )
    ) {
      return;
    }
    e.stopPropagation();
    clearMediaClickTimer();
    const handler = propsRef.current.onMediaDoubleClick;
    if (handler) {
      handler(e);
      return;
    }
    if (viewZoomRef.current > 1) resetView();
  };

  return (
    <div
      ref={wrapRef}
      className={`lb-video-wrap ${viewZoom > 1 ? "is-view-pannable" : ""} ${
        viewPanning ? "is-view-panning" : ""
      }`}
      onPointerMove={(e) => {
        const drag = viewPanDragRef.current;
        if (drag) {
          const dx = e.clientX - drag.x;
          const dy = e.clientY - drag.y;
          if (!drag.moved && Math.hypot(dx, dy) >= 3) {
            drag.moved = true;
            // 真正开始拖拽后取消待执行的单击播放，避免拖完突然暂停 / 播放。
            clearMediaClickTimer();
          }
          if (drag.moved) {
            drag.x = e.clientX;
            drag.y = e.clientY;
            queueViewPan(dx, dy);
          }
        }
        handlePlayerPointerMove(e);
      }}
      onPointerLeave={handlePlayerPointerLeave}
      onPointerUp={endViewPan}
      onPointerCancel={endViewPan}
      onClick={handleMediaClick}
      onDoubleClick={handleMediaDoubleClick}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        suppressMediaClickRef.current = false;
        if (e.target === e.currentTarget) {
          props.onBackdropClick();
          return;
        }
        if (viewZoom <= 1) return;
        if (
          (e.target as HTMLElement).closest(".vp-controls, .lb-video-error")
        ) {
          return;
        }
        viewPanDragRef.current = {
          x: e.clientX,
          y: e.clientY,
          moved: false,
          pointerId: e.pointerId,
        };
        setViewPanning(true);
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
    >
      <div
        className={`vp-stage-box ${effectiveTrimZoom > 100 ? "is-trimmed" : ""} ${
          viewZoom !== 1 ? "is-view-zoomed" : ""
        }`}
        style={
          effectiveTrimZoom > 100
            ? ({ "--video-zoom": effectiveTrimZoom / 100 } as React.CSSProperties)
            : undefined
        }
      >
        {props.engine === "mpv" ? (
          <div
            className="vp-mpv-surface"
          />
        ) : (
          <video
            ref={videoRef}
            key={props.videoKey}
            className="lb-video"
            src={props.src}
            poster={props.poster}
            preload="auto"
            playsInline
            onLoadedMetadata={(e) => {
              syncDomProgress();
              props.onLoadedMetadata?.(e);
              if (e.currentTarget.videoWidth > 0) {
                tryAutoPlay();
              }
            }}
            onLoadedData={() => {
              syncDomProgress();
              props.onLoadedData?.();
              tryAutoPlay();
            }}
            onCanPlay={tryAutoPlay}
            onPlay={() => {
              setPlaying(true);
              startRaf();
            }}
            onPlaying={() => {
              autoPlayPendingRef.current = false;
              setPlaying(true);
              startRaf();
              props.onPlaying?.();
            }}
            onPause={() => {
              setPlaying(false);
              stopRaf();
              syncDomProgress();
            }}
            onEnded={() => {
              setPlaying(false);
              stopRaf();
              syncDomProgress();
              if (props.videoSettings.endBehavior === "next") props.onEnded?.();
            }}
            onTimeUpdate={() => {
              if (rafRef.current === null) syncDomProgress();
            }}
            onVolumeChange={(e) => {
              const v = e.currentTarget;
              const p = propsRef.current;
              if (v.muted !== p.muted) p.onMuteChange(v.muted);
              if (Math.abs(v.volume - p.volume) > 0.001) {
                p.onVolumeChange(v.volume);
              }
            }}
            onError={props.onError}
          />
        )}

        {!props.hideControls && (
          <div
            className={`vp-controls ${controlsVisible ? "" : "hidden"} ${
              props.filmOpen ? "above-film" : ""
            }`}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerEnter={() => {
              hoveringControlsRef.current = true;
              syncVisibility();
            }}
            onPointerLeave={() => {
              hoveringControlsRef.current = false;
              syncVisibility();
            }}
          >
            <div
              ref={scrubberRef}
              className="vp-scrubber"
              onPointerDown={(e) => {
                e.stopPropagation();
                draggingRef.current = true;
                lastMpvSeekAtRef.current = 0;
                lastScrubClientXRef.current = e.clientX;
                e.currentTarget.setPointerCapture(e.pointerId);
                seekToClientX(e.clientX, false);
                updateHoverTip(e.clientX);
                syncVisibility();
              }}
              onPointerMove={(e) => {
                updateHoverTip(e.clientX);
                if (draggingRef.current) {
                  lastScrubClientXRef.current = e.clientX;
                  seekToClientX(e.clientX, false);
                }
              }}
              onPointerUp={(e) => {
                finishScrub(true, e.clientX);
                lastScrubClientXRef.current = null;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
              onPointerCancel={() => {
                lastScrubClientXRef.current = null;
                finishScrub(false);
              }}
              onLostPointerCapture={() => {
                // 正常 pointerup 之后这里已经是 no-op；异常丢失捕获时用最后位置补一次精确 seek。
                finishScrub(true, lastScrubClientXRef.current ?? undefined);
                lastScrubClientXRef.current = null;
              }}
            >
              <div ref={hoverTipRef} className="vp-hover-tip">
                0:00
              </div>
              <div className="vp-scrubber-track">
                <div ref={barFillRef} className="vp-scrubber-fill" />
              </div>
              <div ref={barThumbRef} className="vp-scrubber-thumb" />
            </div>

            <div className="vp-row">
              <div className="vp-left">
                <button
                  type="button"
                  className="vp-btn vp-play-btn"
                  onClick={togglePlay}
                  title={
                    playing
                      ? t("video.control.pauseTitle")
                      : t("video.control.playTitle")
                  }
                  aria-label={
                    playing
                      ? t("video.control.pauseAria")
                      : t("video.control.playAria")
                  }
                >
                  {playing ? <Pause size={15} /> : <Play size={15} />}
                </button>

                <button
                  type="button"
                  className="vp-btn"
                  onClick={() => seekBy(-seekStep)}
                  title={t("video.control.seekBackTitle", {
                    seconds: seekStep,
                  })}
                  aria-label={t("video.control.seekBackAria", {
                    seconds: seekStep,
                  })}
                >
                  <RotateCcw size={13} />
                </button>
                <button
                  type="button"
                  className="vp-btn"
                  onClick={() => seekBy(seekStep)}
                  title={t("video.control.seekForwardTitle", {
                    seconds: seekStep,
                  })}
                  aria-label={t("video.control.seekForwardAria", {
                    seconds: seekStep,
                  })}
                >
                  <RotateCw size={13} />
                </button>

                <div className="vp-time">
                  <span ref={timeCurRef}>0:00</span>
                  <span className="vp-time-sep">/</span>
                  <span ref={timeDurRef}>0:00</span>
                </div>
              </div>

              <div className="vp-right">
                <button
                  type="button"
                  className="vp-rate-btn"
                  onClick={cycleRate}
                  title={t("video.control.rateTitle")}
                >
                  {rate}x
                </button>

                <button
                  type="button"
                  className={`vp-btn ${loop ? "active" : ""}`}
                  onClick={toggleLoop}
                  title={
                    loop
                      ? t("video.control.loopOnTitle")
                      : t("video.control.loopOffTitle")
                  }
                  aria-label={t("video.control.loopAria")}
                >
                  <Repeat size={13} />
                </button>

                <div className="vp-vol-wrap">
                  <button
                    type="button"
                    className="vp-btn"
                    onClick={toggleMute}
                    title={
                      props.muted
                        ? t("video.control.unmute")
                        : t("video.control.mute")
                    }
                    aria-label={
                      props.muted
                        ? t("video.control.unmute")
                        : t("video.control.mute")
                    }
                  >
                    {props.muted || props.volume === 0 ? (
                      <VolumeX size={14} />
                    ) : (
                      <Volume2 size={14} />
                    )}
                  </button>
                  <input
                    type="range"
                    className="vp-vol-slider"
                    min={0}
                    max={1}
                    step={0.05}
                    value={props.muted ? 0 : props.volume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    aria-label={t("video.control.volumeAria")}
                  />
                </div>

                {props.hasMultipleItems && (
                  <button
                    type="button"
                    className={`vp-btn ${props.filmOpen ? "active" : ""}`}
                    onClick={props.onToggleFilm}
                    title={
                      props.filmOpen
                        ? t("video.control.filmHide")
                        : t("video.control.filmShow")
                    }
                    aria-label={t("video.control.filmAria")}
                  >
                    <GalleryHorizontalEnd size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      {props.children}
    </div>
  );
  }),
);
