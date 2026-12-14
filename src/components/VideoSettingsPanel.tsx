import { FlipHorizontal2, RotateCcw, RotateCw, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import {
  DEFAULT_VIDEO_SETTINGS,
  type MediaProbe,
  type MpvStateEvent,
  type VideoEngine,
  type VideoPlayerSettings,
} from "../types/fs";

interface VideoSettingsPanelProps {
  engine: "mpv" | "webview";
  mpvState?: MpvStateEvent | null;
  /** 用户偏好：smart=优先 WebView2 并自动切 libmpv；mpv=优先 libmpv；webview=仅内置 <video> */
  videoEngine: VideoEngine;
  onVideoEngineChange: (engine: VideoEngine) => void;
  settings: VideoPlayerSettings;
  mediaProbe: MediaProbe | null;
  resolution: { w: number; h: number } | null;
  isPortrait: boolean;
  onChange: (patch: Partial<VideoPlayerSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}

export function isVideoSettingsActive(s: VideoPlayerSettings): boolean {
  return (
    s.zoom !== DEFAULT_VIDEO_SETTINGS.zoom ||
    s.rotate !== DEFAULT_VIDEO_SETTINGS.rotate ||
    s.mirror !== DEFAULT_VIDEO_SETTINGS.mirror ||
    s.brightness !== DEFAULT_VIDEO_SETTINGS.brightness ||
    s.contrast !== DEFAULT_VIDEO_SETTINGS.contrast ||
    s.saturation !== DEFAULT_VIDEO_SETTINGS.saturation ||
    s.seekStep !== DEFAULT_VIDEO_SETTINGS.seekStep ||
    s.holdRate !== DEFAULT_VIDEO_SETTINGS.holdRate ||
    s.endBehavior !== DEFAULT_VIDEO_SETTINGS.endBehavior ||
    Boolean(s.rtxVsr) ||
    Boolean(s.rtxHdr)
  );
}

export function VideoSettingsPanel(props: VideoSettingsPanelProps) {
  const { t } = useI18n();
  const { settings, isPortrait } = props;
  const hasColorFilter =
    settings.brightness !== 100 ||
    settings.contrast !== 100 ||
    settings.saturation !== 100;
  const hasFilterOrTransform =
    hasColorFilter ||
    (isPortrait && (settings.rotate !== 0 || settings.mirror));

  const codecLabel =
    props.mpvState?.video_codec?.toUpperCase() ||
    (props.mediaProbe?.codec ? props.mediaProbe.codec.toUpperCase() : t("videoPanel.autoDetect"));
  const resLabel = props.resolution
    ? `${props.resolution.w} × ${props.resolution.h}`
    : "—";
  const isMpv = props.engine === "mpv";
  const hwdecLabel = props.mpvState?.hwdec_current
    ? t("videoPanel.hwDecode", { decoder: props.mpvState.hwdec_current })
    : t("lightbox.info.libmpvSoft");
  const pixFmt = props.mpvState?.pixel_format;
  const gamma = props.mpvState?.gamma;
  const isHdrSource = gamma === "pq" || gamma === "hlg";

  return (
    <div className="vs-panel">
      <div className="vs-header">
        <span className="vs-title">{t("videoPanel.title")}</span>
        <div className="vs-header-actions">
          <button
            type="button"
            className="vs-icon-btn"
            onClick={props.onReset}
            title={t("videoPanel.resetTitle")}
            aria-label={t("videoPanel.resetAria")}
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="vs-icon-btn"
            onClick={props.onClose}
            title={t("videoPanel.closeTitle")}
            aria-label={t("videoPanel.closeAria")}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="vs-status-card">
        <div className="vs-status-meta">
          <span>{t("videoPanel.codec", { codec: codecLabel })}</span>
          <span>{t("videoPanel.resolution", { resolution: resLabel })}</span>
        </div>
        <div className="vs-status-sub">
          {t("videoPanel.decodePath")}{isMpv
            ? `${hwdecLabel}${pixFmt ? ` · ${pixFmt}` : ""}${isHdrSource ? " · HDR" : ""}`
            : t("videoPanel.webviewDecode")}
        </div>
        <div className="vs-status-rtx">
          <span
            className={`vs-status-dot ${
              isMpv
                ? settings.rtxVsr || (settings.rtxHdr && !isHdrSource)
                  ? "ok"
                  : "warn"
                : hasFilterOrTransform
                  ? "warn"
                  : "ok"
            }`}
          />
          <span>
            {isMpv
              ? settings.rtxVsr || (settings.rtxHdr && !isHdrSource)
                ? t("videoPanel.rtxOn")
                : isHdrSource
                  ? t("videoPanel.hdrPass")
                  : t("videoPanel.rtxHint")
              : hasFilterOrTransform
                ? t("videoPanel.filtersActive")
                : t("videoPanel.rtxReady")}
          </span>
        </div>
      </div>

      <div className="vs-section">
        <div className="vs-section-head">
          <span className="vs-section-title">{t("videoPanel.sectionEngine")}</span>
          <span className="vs-section-note">{t("videoPanel.engineNote")}</span>
        </div>
        <div className="vs-pill-row">
          <button
            type="button"
            className={`vs-pill-btn ${props.videoEngine === "smart" ? "active" : ""}`}
            onClick={() => props.onVideoEngineChange("smart")}
            title={t("settings.mpv.strategyDesc")}
          >
            {t("settings.mpv.smart")}</button>
          <button
            type="button"
            className={`vs-pill-btn ${props.videoEngine === "mpv" ? "active" : ""}`}
            onClick={() => props.onVideoEngineChange("mpv")}
            title={t("videoPanel.preferTitle")}
          >
            {t("settings.mpv.prefer")}</button>
          <button
            type="button"
            className={`vs-pill-btn ${props.videoEngine === "webview" ? "active" : ""}`}
            onClick={() => props.onVideoEngineChange("webview")}
            title={t("videoPanel.webviewTitle")}
          >
            {t("settings.mpv.webview")}</button>
        </div>
        <div className="vs-engine-hint">
          {t("settings.mpv.strategyDesc")}
        </div>
      </div>

      {isMpv && (
        <div className="vs-section">
          <div className="vs-section-head">
            <span className="vs-section-title">{t("videoPanel.sectionRtx")}</span>
            <span className="vs-section-note">{t("videoPanel.rtxNote")}</span>
          </div>
          <div className="vs-pill-row">
            <button
              type="button"
              className={`vs-pill-btn ${settings.rtxVsr ? "active" : ""}`}
              onClick={() => props.onChange({ rtxVsr: !settings.rtxVsr })}
            >
              {t("videoPanel.vsr")}</button>
            <button
              type="button"
              disabled={isHdrSource}
              className={`vs-pill-btn ${settings.rtxHdr && !isHdrSource ? "active" : ""}`}
              onClick={() => props.onChange({ rtxHdr: !settings.rtxHdr })}
              title={isHdrSource ? t("videoPanel.hdrTitleOn") : t("videoPanel.hdrTitleOff")}
            >
              RTX Video HDR
            </button>
          </div>
        </div>
      )}

      <div className={`vs-section ${!isPortrait ? "is-disabled" : ""}`}>
        <div className="vs-section-head">
          <span className="vs-section-title">{t("videoPanel.sectionCrop")}</span>
          {!isPortrait && (
            <span className="vs-section-note">{t("videoPanel.cropNote")}</span>
          )}
        </div>
        <div className="vs-pill-row">
          {(
            [
              { zoom: 100, label: t("settings.folders.videoCropFull") },
              { zoom: 122, label: t("settings.folders.videoCropSlight") },
              { zoom: 140, label: t("settings.folders.videoCropClose") },
            ] as const
          ).map((preset) => (
            <button
              key={preset.zoom}
              type="button"
              disabled={!isPortrait}
              className={`vs-pill-btn ${settings.zoom === preset.zoom ? "active" : ""}`}
              onClick={() => props.onChange({ zoom: preset.zoom })}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="vs-slider-row">
          <span className="vs-slider-label">{t("videoPanel.crop")}</span>
          <input
            type="range"
            className="zoom-range"
            disabled={!isPortrait}
            min={100}
            max={160}
            step={2}
            value={settings.zoom}
            onChange={(e) => props.onChange({ zoom: Number(e.target.value) })}
            aria-label={t("videoPanel.crop")}
          />
          <span className="vs-slider-val">{settings.zoom}%</span>
        </div>

        <div className="vs-pill-row">
          <button
            type="button"
            disabled={!isPortrait}
            className={`vs-pill-btn ${settings.rotate !== 0 ? "active" : ""}`}
            onClick={() =>
              props.onChange({
                rotate: ((settings.rotate + 90) % 360) as 0 | 90 | 180 | 270,
              })
            }
          >
            <RotateCw size={12} />
            <span>{t("videoPanel.rotate", { degrees: settings.rotate })}</span>
          </button>
          <button
            type="button"
            disabled={!isPortrait}
            className={`vs-pill-btn ${settings.mirror ? "active" : ""}`}
            onClick={() => props.onChange({ mirror: !settings.mirror })}
          >
            <FlipHorizontal2 size={12} />
            <span>{t("videoPanel.mirror")}</span>
          </button>
        </div>
      </div>

      <div className="vs-section">
        <div className="vs-section-title">{t("videoPanel.sectionColor")}</div>
        <div className="vs-slider-row">
          <span className="vs-slider-label">{t("videoPanel.brightness")}</span>
          <input
            type="range"
            className="zoom-range"
            min={50}
            max={150}
            step={2}
            value={settings.brightness}
            onChange={(e) =>
              props.onChange({ brightness: Number(e.target.value) })
            }
            aria-label={t("videoPanel.brightnessAria")}
          />
          <span className="vs-slider-val">{settings.brightness}%</span>
        </div>
        <div className="vs-slider-row">
          <span className="vs-slider-label">{t("videoPanel.contrast")}</span>
          <input
            type="range"
            className="zoom-range"
            min={50}
            max={150}
            step={2}
            value={settings.contrast}
            onChange={(e) =>
              props.onChange({ contrast: Number(e.target.value) })
            }
            aria-label={t("videoPanel.contrastAria")}
          />
          <span className="vs-slider-val">{settings.contrast}%</span>
        </div>
        <div className="vs-slider-row">
          <span className="vs-slider-label">{t("videoPanel.saturation")}</span>
          <input
            type="range"
            className="zoom-range"
            min={0}
            max={200}
            step={5}
            value={settings.saturation}
            onChange={(e) =>
              props.onChange({ saturation: Number(e.target.value) })
            }
            aria-label={t("videoPanel.saturationAria")}
          />
          <span className="vs-slider-val">{settings.saturation}%</span>
        </div>
      </div>

      <div className="vs-section">
        <div className="vs-section-title">{t("videoPanel.sectionPlayback")}</div>
        <div className="vs-pref-row">
          <span className="vs-slider-label">{t("videoPanel.seekStep")}</span>
          <div className="vs-pill-row">
            {([3, 5, 10, 15] as const).map((sec) => (
              <button
                key={sec}
                type="button"
                className={`vs-pill-btn ${settings.seekStep === sec ? "active" : ""}`}
                onClick={() => props.onChange({ seekStep: sec })}
              >
                {sec}s
              </button>
            ))}
          </div>
        </div>
        <div className="vs-pref-row">
          <span className="vs-slider-label">{t("videoPanel.holdRate")}</span>
          <div className="vs-pill-row">
            {([2, 3, 4] as const).map((r) => (
              <button
                key={r}
                type="button"
                className={`vs-pill-btn ${settings.holdRate === r ? "active" : ""}`}
                onClick={() => props.onChange({ holdRate: r })}
              >
                {r}x
              </button>
            ))}
          </div>
        </div>
        <div className="vs-pref-row">
          <span className="vs-slider-label">{t("videoPanel.endBehavior")}</span>
          <div className="vs-pill-row">
            <button
              type="button"
              className={`vs-pill-btn ${settings.endBehavior === "loop" ? "active" : ""}`}
              onClick={() => props.onChange({ endBehavior: "loop" })}
            >
              {t("videoPanel.endLoop")}
            </button>
            <button
              type="button"
              className={`vs-pill-btn ${settings.endBehavior === "next" ? "active" : ""}`}
              onClick={() => props.onChange({ endBehavior: "next" })}
            >
              {t("videoPanel.endNext")}
            </button>
            <button
              type="button"
              className={`vs-pill-btn ${settings.endBehavior === "stop" ? "active" : ""}`}
              onClick={() => props.onChange({ endBehavior: "stop" })}
            >
              {t("videoPanel.endStop")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
