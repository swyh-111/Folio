import {
  useI18n,
  type LanguagePreference,
  type MessageKey,
} from "../../lib/i18n";
import {
  CHROME_TEXT_COLOR_LABELS,
  CHROME_TEXT_COLOR_MODES,
  DEFAULT_SETTINGS,
  glassChromeAlphaPercent,
} from "../../types/fs";
import type {
  AppSettings,
  ChromeTextColorMode,
  GalleryBgMode,
  ThemePreference,
} from "../../types/fs";

const TEXT_COLOR_MODE_OPTIONS: Array<{
  id: ChromeTextColorMode;
  labelKey: MessageKey;
}> = CHROME_TEXT_COLOR_MODES.map((id) => ({
  id,
  labelKey: CHROME_TEXT_COLOR_LABELS[id],
}));

interface AppearanceSettingsTabProps {
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onToast: (msg: string, tone?: "info" | "success" | "error") => void;
}

export function AppearanceSettingsTab(props: AppearanceSettingsTabProps) {
  const { t } = useI18n();

  return (
    <div className="settings-group">
      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.languageLabel")}</div>
          <div className="setting-desc">{t("settings.languageDesc")}</div>
        </div>
        <select
          className="setting-select"
          value={props.settings.language ?? "auto"}
          onChange={(e) =>
            props.onUpdateSettings({
              language: e.target.value as LanguagePreference,
            })
          }
          aria-label={t("settings.languageLabel")}
        >
          <option value="auto">{t("settings.languageAuto")}</option>
          <option value="zh-CN">{t("settings.languageZh")}</option>
          <option value="en">{t("settings.languageEn")}</option>
        </select>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.themeLabel")}</div>
          <div className="setting-desc">{t("settings.appearance.themeDesc")}</div>
        </div>
        <select
          className="setting-select"
          value={props.theme}
          onChange={(e) =>
            props.onChangeTheme(e.target.value as ThemePreference)
          }
        >
          <option value="auto">{t("settings.appearance.themeAuto")}</option>
          <option value="light">{t("settings.appearance.themeLight")}</option>
          <option value="dark">{t("settings.appearance.themeDark")}</option>
        </select>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.glassLabel")}</div>
          <div className="setting-desc">
            {t("settings.appearance.glassDesc")}</div>
        </div>
        <div className="setting-slider-wrap">
          <input
            type="range"
            className="zoom-range"
            min={0}
            max={100}
            step={1}
            value={props.settings.glassLevel}
            onChange={(e) =>
              props.onUpdateSettings({
                glassLevel: Number(e.target.value),
              })
            }
            aria-label={t("settings.appearance.glassLabel")}
          />
          <span className="setting-slider-val">
            {props.settings.glassLevel}%
          </span>
        </div>
      </div>

      <div className="setting-row setting-row-stacked">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.chromeTextLabel")}</div>
          <div className="setting-desc">
            {t("settings.appearance.chromeTextDesc")}</div>
        </div>
        <div className="setting-chrome-color">
          <div className="mini-segmented chrome-color-modes">
            {TEXT_COLOR_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={
                  props.settings.chromeTextColorMode === opt.id
                    ? "active"
                    : ""
                }
                onClick={() =>
                  props.onUpdateSettings({
                    chromeTextColorMode: opt.id,
                  })
                }
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
          {props.settings.chromeTextColorMode === "custom" && (
            <label className="setting-color-wrap">
              <input
                type="color"
                className="setting-color"
                value={props.settings.chromeCustomTextColor}
                onChange={(e) =>
                  props.onUpdateSettings({
                    chromeCustomTextColor: e.target.value,
                  })
                }
                aria-label={t("settings.appearance.chromeTextCustomAria")}
              />
              <span className="setting-color-value">
                {props.settings.chromeCustomTextColor}
              </span>
            </label>
          )}
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.chromeTextOpacityLabel")}</div>
          <div className="setting-desc">
            {t("settings.appearance.chromeTextOpacityDesc")}</div>
        </div>
        <div className="setting-slider-wrap">
          <input
            type="range"
            className="zoom-range"
            min={50}
            max={100}
            step={1}
            value={props.settings.chromeTextOpacity}
            onChange={(e) =>
              props.onUpdateSettings({
                chromeTextOpacity: Number(e.target.value),
              })
            }
            aria-label={t("settings.appearance.chromeTextOpacityLabel")}
          />
          <span className="setting-slider-val">
            {props.settings.chromeTextOpacity}%
          </span>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.chromeBgOpacityLabel")}</div>
          <div className="setting-desc">
            {t("settings.appearance.chromeBgOpacityDesc")}</div>
        </div>
        <div className="setting-slider-wrap chrome-bg-opacity">
          <input
            type="range"
            className="zoom-range"
            min={0}
            max={100}
            step={1}
            value={
              props.settings.chromeBgOpacity ??
              glassChromeAlphaPercent(props.settings.glassLevel)
            }
            onChange={(e) =>
              props.onUpdateSettings({
                chromeBgOpacity: Number(e.target.value),
              })
            }
            aria-label={t("settings.appearance.chromeBgOpacityLabel")}
          />
          <span className="setting-slider-val">
            {props.settings.chromeBgOpacity === null
              ? t("settings.appearance.chromeTextFollow")
              : `${props.settings.chromeBgOpacity}%`}
          </span>
          <button
            type="button"
            className={`btn-ghost tiny ${
              props.settings.chromeBgOpacity === null ? "active" : ""
            }`}
            onClick={() =>
              props.onUpdateSettings({ chromeBgOpacity: null })
            }
            title={t("settings.appearance.chromeBgFollowTitle")}
          >
            {t("settings.appearance.chromeBgFollow")}</button>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.galleryBgLabel")}</div>
          <div className="setting-desc">
            {t("settings.appearance.galleryBgDesc")}</div>
        </div>
        <div className="mini-segmented">
          {(
            [
              { id: "none", label: t("settings.appearance.galleryBgNone") },
              { id: "glow", label: t("settings.appearance.galleryBgGlow") },
              { id: "blur", label: t("settings.appearance.galleryBgBlur") },
              { id: "vignette", label: t("settings.appearance.galleryBgVignette") },
            ] as { id: GalleryBgMode; label: string }[]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={
                props.settings.galleryBgMode === opt.id ? "active" : ""
              }
              onClick={() =>
                props.onUpdateSettings({ galleryBgMode: opt.id })
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.galleryBgIntensityLabel")}</div>
          <div className="setting-desc">
            {props.settings.galleryBgMode === "none"
              ? t("settings.appearance.galleryBgIntensityOff")
              : t("settings.appearance.galleryBgIntensityHint")}
          </div>
        </div>
        <div className="setting-slider-wrap">
          <input
            type="range"
            className="zoom-range"
            min={0}
            max={100}
            step={1}
            disabled={props.settings.galleryBgMode === "none"}
            value={props.settings.galleryBgIntensity}
            onChange={(e) =>
              props.onUpdateSettings({
                galleryBgIntensity: Number(e.target.value),
              })
            }
            aria-label={t("settings.appearance.galleryBgIntensityLabel")}
          />
          <span className="setting-slider-val">
            {props.settings.galleryBgIntensity}%
          </span>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.uiScaleLabel")}</div>
          <div className="setting-desc">{t("settings.appearance.uiScaleDesc")}</div>
        </div>
        <div className="setting-slider-wrap">
          <input
            type="range"
            className="zoom-range"
            min={70}
            max={180}
            step={5}
            value={props.settings.uiScale}
            onChange={(e) =>
              props.onUpdateSettings({ uiScale: Number(e.target.value) })
            }
            aria-label={t("settings.appearance.uiScaleLabel")}
          />
          <span className="setting-slider-val">{props.settings.uiScale}%</span>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.animSpeedLabel")}</div>
          <div className="setting-desc">{t("settings.animSpeedDesc")}</div>
        </div>
        <div className="setting-anim-controls">
          <div className="setting-slider-wrap">
            <input
              type="range"
              className="zoom-range"
              min={0}
              max={200}
              step={10}
              value={props.settings.animationSpeed ?? 100}
              onChange={(e) =>
                props.onUpdateSettings({
                  animationSpeed: Number(e.target.value),
                })
              }
              aria-label={t("settings.animSpeedLabel")}
            />
            <span className="setting-slider-val">
              {(props.settings.animationSpeed ?? 100) === 0
                ? t("settings.animSpeedOff")
                : `${props.settings.animationSpeed ?? 100}%`}
            </span>
          </div>
          <div className="mini-segmented">
            {(
              [
                { value: 0, label: t("settings.animSpeedOff") },
                { value: 60, label: t("settings.animSpeedGentle") },
                { value: 100, label: t("settings.animSpeedNormal") },
                { value: 180, label: t("settings.animSpeedFast") },
              ] as const
            ).map((preset) => (
              <button
                key={preset.value}
                type="button"
                className={
                  (props.settings.animationSpeed ?? 100) === preset.value
                    ? "active"
                    : ""
                }
                onClick={() =>
                  props.onUpdateSettings({ animationSpeed: preset.value })
                }
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.appearance.resetLabel")}</div>
          <div className="setting-desc">
            {t("settings.appearance.resetDesc")}</div>
        </div>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => {
            props.onUpdateSettings({
              galleryGap: DEFAULT_SETTINGS.galleryGap,
              tileRadius: DEFAULT_SETTINGS.tileRadius,
              uiScale: DEFAULT_SETTINGS.uiScale,
              homeCardScale: DEFAULT_SETTINGS.homeCardScale,
              folderRowHeight: DEFAULT_SETTINGS.folderRowHeight,
              folderCardWidth: DEFAULT_SETTINGS.folderCardWidth,
              folderCardGap: DEFAULT_SETTINGS.folderCardGap,
              galleryBgMode: DEFAULT_SETTINGS.galleryBgMode,
              galleryBgIntensity: DEFAULT_SETTINGS.galleryBgIntensity,
              lightboxBgMode: DEFAULT_SETTINGS.lightboxBgMode,
              lightboxBgIntensity:
                DEFAULT_SETTINGS.lightboxBgIntensity,
              lightboxBgOpacity: DEFAULT_SETTINGS.lightboxBgOpacity,
              glassLevel: DEFAULT_SETTINGS.glassLevel,
              chromeTextColorMode: DEFAULT_SETTINGS.chromeTextColorMode,
              chromeCustomTextColor:
                DEFAULT_SETTINGS.chromeCustomTextColor,
              chromeTextOpacity: DEFAULT_SETTINGS.chromeTextOpacity,
              chromeBgOpacity: DEFAULT_SETTINGS.chromeBgOpacity,
              animationSpeed: DEFAULT_SETTINGS.animationSpeed,
              videoSettings: DEFAULT_SETTINGS.videoSettings,
            });
            props.onToast(t("settings.toast.appearanceReset"), "success");
          }}
        >
          {t("common.reset")}</button>
      </div>
    </div>
  );
}
