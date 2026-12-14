import { RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n, type MessageKey } from "../lib/i18n";
import type { CSSProperties } from "react";
import type {
  BasicFilterMode,
  GalleryBgMode,
  ImageFilterSettings,
  InterpolationMode,
} from "../types/fs";

export function isImageFilterActive(filter: ImageFilterSettings): boolean {
  return (
    filter.basicFilter !== "none" ||
    filter.interpolation === "lanczos" ||
    filter.invert ||
    (filter.gammaEnabled && Math.abs(filter.gamma - 1) > 0.01) ||
    (filter.brightnessEnabled && filter.brightness !== 100) ||
    (filter.contrastEnabled && filter.contrast !== 100) ||
    (filter.saturationEnabled && filter.saturation !== 100)
  );
}

export function needsSvgFilter(filter: ImageFilterSettings): boolean {
  return (
    filter.basicFilter !== "none" ||
    filter.interpolation === "lanczos" ||
    (filter.gammaEnabled && Math.abs(filter.gamma - 1) > 0.01)
  );
}

export function getImageFilterStyle(
  filter: ImageFilterSettings,
  svgFilterId: string,
): CSSProperties {
  const parts: string[] = [];
  if (needsSvgFilter(filter)) {
    parts.push(`url(#${svgFilterId})`);
  }
  if (filter.invert) {
    parts.push("invert(1)");
  }
  if (filter.brightnessEnabled && filter.brightness !== 100) {
    parts.push(`brightness(${(filter.brightness / 100).toFixed(2)})`);
  }
  if (filter.contrastEnabled && filter.contrast !== 100) {
    parts.push(`contrast(${(filter.contrast / 100).toFixed(2)})`);
  }
  if (filter.saturationEnabled && filter.saturation !== 100) {
    parts.push(`saturate(${(filter.saturation / 100).toFixed(2)})`);
  }

  const imageRendering = (
    filter.interpolation === "bilinear" ? "auto" : "high-quality"
  ) as CSSProperties["imageRendering"];

  return {
    filter: parts.length > 0 ? parts.join(" ") : undefined,
    imageRendering,
  };
}

export function ImageFilterSvgDefs({
  id,
  filter,
}: {
  id: string;
  filter: ImageFilterSettings;
}) {
  if (!needsSvgFilter(filter)) return null;

  const sharpenFromBasic =
    filter.basicFilter === "soften_sharpen"
      ? (filter.sharpenStrength / 100) * 1.25
      : 0;
  const sharpenFromLanczos = filter.interpolation === "lanczos" ? 0.14 : 0;
  const k = Number((sharpenFromBasic + sharpenFromLanczos).toFixed(3));
  const center = Number((1 + 4 * k).toFixed(3));
  const kernelMatrix = `0 ${-k} 0 ${-k} ${center} ${-k} 0 ${-k} 0`;

  const hasSoften = filter.basicFilter === "soften";
  const hasSharpen = k > 0;
  const hasGamma = filter.gammaEnabled && Math.abs(filter.gamma - 1) > 0.01;
  const gammaExponent = Number((1 / Math.max(0.25, filter.gamma)).toFixed(3));

  return (
    <svg className="sr-only-svg" aria-hidden="true">
      <defs>
        <filter id={id} colorInterpolationFilters="sRGB">
          {hasSoften && <feGaussianBlur stdDeviation={0.45} />}
          {hasSharpen && (
            <feConvolveMatrix
              order="3"
              kernelMatrix={kernelMatrix}
              preserveAlpha="true"
            />
          )}
          {hasGamma && (
            <feComponentTransfer>
              <feFuncR type="gamma" amplitude={1} exponent={gammaExponent} offset={0} />
              <feFuncG type="gamma" amplitude={1} exponent={gammaExponent} offset={0} />
              <feFuncB type="gamma" amplitude={1} exponent={gammaExponent} offset={0} />
            </feComponentTransfer>
          )}
        </filter>
      </defs>
    </svg>
  );
}

export interface LightboxBackgroundSettings {
  mode: GalleryBgMode;
  intensity: number;
  opacity: number;
}

interface ImageFilterPanelProps {
  filter: ImageFilterSettings;
  onChange: (patch: Partial<ImageFilterSettings>) => void;
  onReset: () => void;
  onClose?: () => void;
  showGalleryToggle?: boolean;
  darkSurface?: boolean;
  /** 灯箱内的「查看器背景」区块；外部视图弹层不传，避免重复入口 */
  lightboxBackground?: LightboxBackgroundSettings;
  onChangeLightboxBackground?: (patch: {
    lightboxBgMode?: GalleryBgMode;
    lightboxBgIntensity?: number;
    lightboxBgOpacity?: number;
  }) => void;
}

const LIGHTBOX_BG_MODES: Array<{ id: GalleryBgMode; label: MessageKey }> = [
  { id: "none", label: "settings.appearance.galleryBgNone" },
  { id: "glow", label: "settings.appearance.galleryBgGlow" },
  { id: "blur", label: "settings.appearance.galleryBgBlur" },
  { id: "vignette", label: "settings.appearance.galleryBgVignette" },
];

/** 滑杆拖动时的持久化合并间隔；本地草稿每 tick 更新，父级只按此节奏落盘 */
const FILTER_COMMIT_INTERVAL_MS = 80;

export function ImageFilterPanel(props: ImageFilterPanelProps) {
  const { t } = useI18n();
  const { filter } = props;
  const [draft, setDraft] = useState(filter);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const draggingRef = useRef(false);
  const pendingPatchRef = useRef<Partial<ImageFilterSettings>>({});
  const commitTimerRef = useRef<number | null>(null);
  const onChangeRef = useRef(props.onChange);
  onChangeRef.current = props.onChange;

  // 非拖动期间跟随父级设置；拖动中由本地草稿独占，避免外部刷新把滑杆拽回去。
  useEffect(() => {
    if (draggingRef.current) return;
    draftRef.current = filter;
    setDraft(filter);
  }, [filter]);

  useEffect(() => {
    return () => {
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
      }
    };
  }, []);

  const flushCommit = useCallback(() => {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const patch = pendingPatchRef.current;
    pendingPatchRef.current = {};
    if (Object.keys(patch).length > 0) {
      onChangeRef.current(patch);
    }
  }, []);

  const applyPatch = useCallback(
    (patch: Partial<ImageFilterSettings>, throttled: boolean) => {
      const next = { ...draftRef.current, ...patch };
      draftRef.current = next;
      setDraft(next);
      pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
      if (!throttled) {
        flushCommit();
        return;
      }
      if (commitTimerRef.current === null) {
        commitTimerRef.current = window.setTimeout(
          flushCommit,
          FILTER_COMMIT_INTERVAL_MS,
        );
      }
    },
    [flushCommit],
  );

  const beginSlider = useCallback(() => {
    draggingRef.current = true;
  }, []);

  const endSlider = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    flushCommit();
  }, [flushCommit]);

  const handleReset = useCallback(() => {
    draggingRef.current = false;
    pendingPatchRef.current = {};
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    props.onReset();
  }, [props.onReset]);

  return (
    <div className={`filter-panel ${props.darkSurface ? "dark-surface" : ""}`}>
      {props.onClose && (
        <div className="filter-panel-top">
          <span>{t("imageFilter.title")}</span>
          <div className="filter-top-actions">
            <button
              type="button"
              className="filter-icon-btn"
              onClick={handleReset}
              title={t("imageFilter.resetTitle")}
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              className="filter-icon-btn"
              onClick={props.onClose}
              title={t("common.close")}
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      <div className="filter-card">
        <div className="filter-card-title">{t("imageFilter.base")}</div>
        {(
          [
            ["none", t("filter.none")],
            ["soften", t("filter.soften")],
            ["soften_sharpen", t("filter.softenSharpen")],
          ] as Array<[BasicFilterMode, string]>
        ).map(([val, label]) => (
          <label key={val} className="filter-radio-row">
            <input
              type="radio"
              name="basic-filter"
              checked={draft.basicFilter === val}
              onChange={() => applyPatch({ basicFilter: val }, false)}
            />
            <span>{label}</span>
          </label>
        ))}

        {draft.basicFilter === "soften_sharpen" && (
          <div className="filter-sub-slider">
            <span className="filter-sub-label">{t("imageFilter.sharpen")}</span>
            <input
              type="range"
              className="zoom-range"
              min={5}
              max={100}
              step={5}
              value={draft.sharpenStrength}
              onPointerDown={beginSlider}
              onChange={(e) =>
                applyPatch({ sharpenStrength: Number(e.target.value) }, true)
              }
              onPointerUp={endSlider}
              onPointerCancel={endSlider}
              onLostPointerCapture={endSlider}
              onBlur={endSlider}
              onKeyUp={endSlider}
            />
            <span className="filter-val">{draft.sharpenStrength}%</span>
          </div>
        )}
      </div>

      <div className="filter-card">
        <div className="filter-card-title">{t("imageFilter.interp")}</div>
        {(
          [
            ["bilinear", t("interp.bilinear")],
            ["bicubic", t("interp.bicubic")],
            ["lanczos", t("interp.lanczos")],
          ] as Array<[InterpolationMode, string]>
        ).map(([val, label]) => (
          <label key={val} className="filter-radio-row">
            <input
              type="radio"
              name="interp-mode"
              checked={draft.interpolation === val}
              onChange={() => applyPatch({ interpolation: val }, false)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className="filter-card">
        <div className="filter-card-head">
          <div className="filter-card-title" style={{ marginBottom: 0 }}>
            {t("imageFilter.effects")}</div>
          {!props.onClose && (
            <button
              type="button"
              className="filter-reset-chip"
              onClick={handleReset}
              title={t("imageFilter.resetAllTitle")}
            >
              <RotateCcw size={12} />
              <span>{t("imageFilter.reset")}</span>
            </button>
          )}
        </div>

        <label className="filter-effect-row">
          <span className="filter-effect-check">
            <input
              type="checkbox"
              checked={draft.invert}
              onChange={(e) =>
                applyPatch({ invert: e.target.checked }, false)
              }
            />
            <span>{t("imageFilter.negative")}</span>
          </span>
        </label>

        <div className="filter-effect-row">
          <label className="filter-effect-check">
            <input
              type="checkbox"
              checked={draft.gammaEnabled}
              onChange={(e) =>
                applyPatch({ gammaEnabled: e.target.checked }, false)
              }
            />
            <span>{t("imageFilter.gamma")}</span>
          </label>
          <input
            type="range"
            className="zoom-range filter-slider"
            min={0.4}
            max={2.4}
            step={0.05}
            disabled={!draft.gammaEnabled}
            value={draft.gamma}
            onPointerDown={beginSlider}
            onChange={(e) => applyPatch({ gamma: Number(e.target.value) }, true)}
            onPointerUp={endSlider}
            onPointerCancel={endSlider}
            onLostPointerCapture={endSlider}
            onBlur={endSlider}
            onKeyUp={endSlider}
          />
          <span className="filter-val">{draft.gamma.toFixed(2)}</span>
        </div>

        <div className="filter-effect-row">
          <label className="filter-effect-check">
            <input
              type="checkbox"
              checked={draft.brightnessEnabled}
              onChange={(e) =>
                applyPatch({ brightnessEnabled: e.target.checked }, false)
              }
            />
            <span>{t("common.brightness")}</span>
          </label>
          <input
            type="range"
            className="zoom-range filter-slider"
            min={50}
            max={180}
            step={2}
            disabled={!draft.brightnessEnabled}
            value={draft.brightness}
            onPointerDown={beginSlider}
            onChange={(e) =>
              applyPatch({ brightness: Number(e.target.value) }, true)
            }
            onPointerUp={endSlider}
            onPointerCancel={endSlider}
            onLostPointerCapture={endSlider}
            onBlur={endSlider}
            onKeyUp={endSlider}
          />
          <span className="filter-val">{draft.brightness}%</span>
        </div>

        <div className="filter-effect-row">
          <label className="filter-effect-check">
            <input
              type="checkbox"
              checked={draft.contrastEnabled}
              onChange={(e) =>
                applyPatch({ contrastEnabled: e.target.checked }, false)
              }
            />
            <span>{t("common.contrast")}</span>
          </label>
          <input
            type="range"
            className="zoom-range filter-slider"
            min={50}
            max={180}
            step={2}
            disabled={!draft.contrastEnabled}
            value={draft.contrast}
            onPointerDown={beginSlider}
            onChange={(e) =>
              applyPatch({ contrast: Number(e.target.value) }, true)
            }
            onPointerUp={endSlider}
            onPointerCancel={endSlider}
            onLostPointerCapture={endSlider}
            onBlur={endSlider}
            onKeyUp={endSlider}
          />
          <span className="filter-val">{draft.contrast}%</span>
        </div>

        <div className="filter-effect-row">
          <label className="filter-effect-check">
            <input
              type="checkbox"
              checked={draft.saturationEnabled}
              onChange={(e) =>
                applyPatch({ saturationEnabled: e.target.checked }, false)
              }
            />
            <span>{t("common.saturation")}</span>
          </label>
          <input
            type="range"
            className="zoom-range filter-slider"
            min={0}
            max={200}
            step={5}
            disabled={!draft.saturationEnabled}
            value={draft.saturation}
            onPointerDown={beginSlider}
            onChange={(e) =>
              applyPatch({ saturation: Number(e.target.value) }, true)
            }
            onPointerUp={endSlider}
            onPointerCancel={endSlider}
            onLostPointerCapture={endSlider}
            onBlur={endSlider}
            onKeyUp={endSlider}
          />
          <span className="filter-val">{draft.saturation}%</span>
        </div>

        {props.showGalleryToggle && (
          <label className="filter-effect-row" style={{ marginTop: 4 }}>
            <span className="filter-effect-check">
              <input
                type="checkbox"
                checked={draft.applyToGallery}
                onChange={(e) =>
                  applyPatch({ applyToGallery: e.target.checked }, false)
                }
              />
              <span>{t("imageFilter.syncThumbs")}</span>
            </span>
          </label>
        )}
      </div>

      {props.lightboxBackground && props.onChangeLightboxBackground && (() => {
        const background = props.lightboxBackground;
        const update = props.onChangeLightboxBackground;
        const pure = background.mode === "none";
        return (
          <div className="filter-card filter-bg-card">
            <div className="filter-card-title">{t("imageFilter.viewerBg")}</div>
            <div className="mini-segmented filter-bg-modes">
              {LIGHTBOX_BG_MODES.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={background.mode === opt.id ? "active" : ""}
                  onClick={() => update({ lightboxBgMode: opt.id })}
                >
                  {t(opt.label)}
                </button>
              ))}
            </div>

            <div className={`filter-effect-row ${pure ? "is-disabled" : ""}`}>
              <span className="filter-sub-label">{t("imageFilter.intensity")}</span>
              <input
                type="range"
                className="zoom-range filter-slider"
                min={0}
                max={100}
                step={1}
                disabled={pure}
                value={background.intensity}
                onChange={(e) =>
                  update({ lightboxBgIntensity: Number(e.target.value) })
                }
                aria-label={t("imageFilter.intensityAria")}
              />
              <span className="filter-val">{background.intensity}%</span>
            </div>

            <div className="filter-effect-row">
              <span className="filter-sub-label">{t("imageFilter.opacity")}</span>
              <input
                type="range"
                className="zoom-range filter-slider"
                min={0}
                max={100}
                step={1}
                value={background.opacity}
                onChange={(e) =>
                  update({ lightboxBgOpacity: Number(e.target.value) })
                }
                aria-label={t("imageFilter.opacityAria")}
              />
              <span className="filter-val">{background.opacity}%</span>
            </div>

            <div className="filter-bg-hint">
              {pure
                ? t("imageFilter.bgOff")
                : t("imageFilter.bgHint")}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
