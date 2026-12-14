import {
  Check,
  Film,
  ImageOff,
  Play,
  RotateCw,
} from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { getOriginalMediaUrl, getThumbUrl } from "../lib/api";
import { formatBytes } from "../lib/layout";
import { useI18n } from "../lib/i18n";
import type { FileEntry, InterpolationMode, ViewMode } from "../types/fs";

export interface MediaTileProps {
  entry: FileEntry;
  width: number | string;
  height: number;
  footerHeight: number;
  thumbPixelSize: number;
  videoThumbTimeSec: number;
  generation?: number;
  thumbQuality: "standard" | "high";
  interpolation: InterpolationMode;
  hoverZoom: boolean;
  hoverCaption: boolean;
  showFilenames: boolean;
  multiSelectMode: boolean;
  selected: boolean;
  isCut: boolean;
  viewMode: ViewMode;
  imageStyle?: React.CSSProperties;
  onDragStart?: (e: React.DragEvent, entry: FileEntry) => void;
  onClick: (e: React.MouseEvent, entry: FileEntry) => void;
  onDoubleClick: (e: React.MouseEvent, entry: FileEntry) => void;
  onContextMenu: (e: React.MouseEvent, entry: FileEntry) => void;
  onAuxClick: (e: React.MouseEvent, entry: FileEntry) => void;
  onToggleCheck: (e: React.MouseEvent, entry: FileEntry) => void;
  onImageLoadDimCheck: (entry: FileEntry, nw: number, nh: number) => void;
}

export const MediaTile = memo(function MediaTile(props: MediaTileProps) {
  const { t } = useI18n();
  const { entry } = props;
  const imgRef = useRef<HTMLImageElement>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [useFallback, setUseFallback] = useState(false);
  const [videoFallback, setVideoFallback] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const isVideo = entry.kind === "video";
  const isGif = entry.ext === "gif";
  /** 悬停后才加载动图原文件，离开即卸载，避免大 GIF 常驻解码 */
  const [gifPlaying, setGifPlaying] = useState(false);
  const gifTimerRef = useRef<number | null>(null);

  const clearGifTimer = () => {
    if (gifTimerRef.current !== null) {
      window.clearTimeout(gifTimerRef.current);
      gifTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (gifTimerRef.current !== null) {
        window.clearTimeout(gifTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setGifPlaying(false);
  }, [entry.path]);

  const handleTileMouseEnter = () => {
    if (!isGif) return;
    clearGifTimer();
    gifTimerRef.current = window.setTimeout(() => {
      gifTimerRef.current = null;
      setGifPlaying(true);
    }, 140);
  };

  const handleTileMouseLeave = () => {
    if (!isGif) return;
    clearGifTimer();
    setGifPlaying(false);
  };

  const thumbUrl = getThumbUrl(
    entry.path,
    props.thumbPixelSize,
    props.generation,
    props.thumbQuality === "high",
    props.interpolation,
    props.videoThumbTimeSec,
  );
  const srcUrl = useFallback ? getOriginalMediaUrl(entry.path) : thumbUrl;

  // 仅当目标缩略图 URL（路径/尺寸/代际/质量/视频截帧）或手动重试变化时才清空回退状态；
  // 绝不能把派生自 useFallback 的 srcUrl 放进这个 effect 的依赖，否则缩略图失败切回原图后会立刻被重置回缩略图，引发无限重试与闪退。
  useEffect(() => {
    setUseFallback(false);
    setVideoFallback(false);
  }, [thumbUrl, retryKey]);

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setStatus("loaded");
    } else {
      setStatus("loading");
    }
  }, [srcUrl, retryKey]);

  useEffect(() => {
    if (!videoFallback || status !== "loading") return;
    const timer = window.setTimeout(() => {
      setStatus((prev) => (prev === "loading" ? "error" : prev));
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [videoFallback, status]);

  const displayLabel = entry.relative_dir
    ? `${entry.relative_dir} / ${entry.name}`
    : entry.name;

  const badgeText = entry.ext === "gif" ? "GIF" : null;

  return (
    <div
      data-item-path={entry.path}
      className={`media-tile ${props.hoverZoom ? "hover-zoom" : ""} ${props.selected ? "selected" : ""} ${props.isCut ? "cut" : ""} ${props.multiSelectMode ? "multi-mode" : ""}`}
      style={{
        width: typeof props.width === "number" ? `${props.width}px` : props.width,
        height: `${props.height + props.footerHeight}px`,
      }}
      onClick={(e) => props.onClick(e, entry)}
      onDoubleClick={(e) => props.onDoubleClick(e, entry)}
      onAuxClick={(e) => props.onAuxClick(e, entry)}
      onContextMenu={(e) => props.onContextMenu(e, entry)}
      onMouseEnter={handleTileMouseEnter}
      onMouseLeave={handleTileMouseLeave}
    >
      <div className="media-thumb-box" style={{ height: `${props.height}px` }}>
        {status === "loading" && <div className="tile-skeleton" />}

        {status === "error" ? (
          <div className="tile-error-box">
            {isVideo ? <Film size={24} className="icon-video" /> : <ImageOff size={20} />}
            <span className="truncate" style={{ maxWidth: "90%" }}>
              {entry.name}
            </span>
            <button
              type="button"
              className="tile-retry-btn"
              onClick={(e) => {
                e.stopPropagation();
                setUseFallback(false);
                setVideoFallback(false);
                setStatus("loading");
                setRetryKey((k) => k + 1);
              }}
            >
              <RotateCw size={10} style={{ marginRight: 3, verticalAlign: "-1px" }} />
              {t("common.retry")}</button>
          </div>
        ) : videoFallback ? (
          <video
            key={`vid_${retryKey}`}
            className={`tile-video-fallback ${status === "loaded" ? "loaded" : ""}`}
            style={props.imageStyle}
            src={getOriginalMediaUrl(entry.path)}
            preload="auto"
            muted
            playsInline
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (
                props.viewMode === "justified" &&
                v.videoWidth > 0 &&
                v.videoHeight > 0
              ) {
                props.onImageLoadDimCheck(entry, v.videoWidth, v.videoHeight);
              }
              const dur = Number.isFinite(v.duration) ? v.duration : 0;
              if (dur > 0.1) {
                try {
                  v.currentTime = Math.min(0.5, dur / 4);
                } catch {
                  // ignore seek error on unseekable streams
                }
              }
            }}
            onLoadedData={(e) => {
              setStatus("loaded");
              if (props.viewMode === "justified") {
                const v = e.currentTarget;
                if (v.videoWidth > 0 && v.videoHeight > 0) {
                  props.onImageLoadDimCheck(entry, v.videoWidth, v.videoHeight);
                }
              }
            }}
            onSeeked={() => setStatus("loaded")}
            onCanPlay={() => setStatus("loaded")}
            onError={() => setStatus("error")}
          />
        ) : (
          <img
            ref={imgRef}
            key={retryKey}
            className={status === "loaded" ? "loaded" : ""}
            style={props.imageStyle}
            src={srcUrl}
            alt={entry.name}
            loading="eager"
            decoding="async"
            draggable={false}
            onLoad={(e) => {
              setStatus("loaded");
              if (props.viewMode === "justified") {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  props.onImageLoadDimCheck(entry, img.naturalWidth, img.naturalHeight);
                }
              }
            }}
            onError={() => {
              if (isVideo) {
                setVideoFallback(true);
              } else if (!useFallback) {
                setUseFallback(true);
              } else {
                setStatus("error");
              }
            }}
          />
        )}

        {isGif && gifPlaying && status !== "error" && (
          <img
            className="tile-gif-preview"
            style={props.imageStyle}
            src={getOriginalMediaUrl(entry.path)}
            alt=""
            draggable={false}
            decoding="async"
            onError={() => setGifPlaying(false)}
          />
        )}

        {isVideo ? (
          <span className="tile-video-badge">
            <Play size={10} fill="currentColor" />
            <span>{entry.ext ? entry.ext.toUpperCase() : "VIDEO"}</span>
          </span>
        ) : (
          badgeText && <span className="tile-type-badge">{badgeText}</span>
        )}

        <button
          type="button"
          className={`tile-check ${props.selected ? "checked" : ""}`}
          onClick={(e) => props.onToggleCheck(e, entry)}
          aria-label={
            props.selected
              ? t("rightPane.deselectAria", { name: entry.name })
              : t("rightPane.selectAria", { name: entry.name })
          }
        >
          {props.selected && <Check size={12} strokeWidth={3} />}
        </button>
      </div>

      {props.showFilenames ? (
        <div className="tile-caption" title={displayLabel}>
          <span className="tile-caption-name">{displayLabel}</span>
          <span className="tile-caption-size">{formatBytes(entry.size)}</span>
        </div>
      ) : props.hoverCaption ? (
        <div
          className="tile-hover-caption"
          title={displayLabel}
        >
          <span className="tile-hover-name">{displayLabel}</span>
          <span className="tile-hover-size">{formatBytes(entry.size)}</span>
        </div>
      ) : null}
    </div>
  );
});
