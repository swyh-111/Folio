import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  Folder,
  FolderCog,
  FolderOpen,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import * as api from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { formatBytes } from "../../lib/layout";
import type { AppSettings, CacheInfo, CacheStorageInfo } from "../../types/fs";

interface CacheSettingsTabProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClearVisited: () => void;
  onResetSettings: () => void;
  /** 返回当前全部设置的 JSON 备份文本 */
  onExportSettings: () => string;
  /** 导入备份；成功后状态与落盘由 store 负责 */
  onImportSettings: (raw: string) => { ok: true } | { ok: false; error: string };
  onToast: (msg: string, tone?: "info" | "success" | "error") => void;
}

export function CacheSettingsTab(props: CacheSettingsTabProps) {
  const { t } = useI18n();
  const [cacheInfo, setCacheInfo] = useState<CacheInfo | null>(null);
  const [storageInfo, setStorageInfo] = useState<CacheStorageInfo | null>(null);
  const [movingCache, setMovingCache] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .getThumbnailCacheInfo()
      .then(setCacheInfo)
      .catch(() => setCacheInfo(null));
  }, []);

  const refreshStorageInfo = useCallback(async () => {
    try {
      setStorageInfo(await api.getCacheStorageInfo());
    } catch {
      setStorageInfo(null);
    }
  }, []);

  useEffect(() => {
    void refreshStorageInfo();
  }, [refreshStorageInfo]);

  const handleChangeCacheLocation = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        title: t("settings.cache.pickTitle"),
      });
      if (!picked || typeof picked !== "string") return;
      setMovingCache(true);
      const info = await api.setCacheStorageLocation(picked, true);
      setStorageInfo(info);
      setCacheInfo({ file_count: info.thumb_files, total_bytes: info.thumb_bytes });
      props.onToast(
        t("settings.toast.cacheMoved", { path: info.cache_root }),
        "success",
      );
    } catch (err) {
      props.onToast(
        t("settings.toast.cacheMoveFailed", { error: String(err) }),
        "error",
      );
    } finally {
      setMovingCache(false);
    }
  };

  const handleResetCacheLocation = async () => {
    if (!storageInfo?.is_custom) return;
    setMovingCache(true);
    try {
      const info = await api.setCacheStorageLocation(null, true);
      setStorageInfo(info);
      setCacheInfo({ file_count: info.thumb_files, total_bytes: info.thumb_bytes });
      props.onToast(t("settings.toast.cacheReset"), "success");
    } catch (err) {
      props.onToast(
        t("settings.toast.cacheResetFailed", { error: String(err) }),
        "error",
      );
    } finally {
      setMovingCache(false);
    }
  };

  const handleOpenCacheDir = async () => {
    const path = storageInfo?.cache_root;
    if (!path) return;
    try {
      await api.openDirectoryInExplorer(path);
    } catch (err) {
      props.onToast(
        t("settings.toast.openCacheFailed", { error: String(err) }),
        "error",
      );
    }
  };

  const handleClearCache = async () => {
    setClearing(true);
    try {
      await api.clearThumbnailCache();
      const updated = await api.getThumbnailCacheInfo();
      setCacheInfo(updated);
      void refreshStorageInfo();
      props.onToast(t("settings.toast.cacheCleared"), "success");
    } catch (err) {
      props.onToast(String(err), "error");
    } finally {
      setClearing(false);
    }
  };

  const handleExportSettings = () => {
    try {
      const json = props.onExportSettings();
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const now = new Date();
      const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
      link.href = url;
      link.download = `folio-settings-${ymd}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      props.onToast(t("settings.toast.exportDone"), "success");
    } catch (err) {
      props.onToast(
        t("settings.toast.exportFailed", { error: String(err) }),
        "error",
      );
    }
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    try {
      const raw = await file.text();
      const result = props.onImportSettings(raw);
      if (result.ok) {
        props.onToast(t("settings.toast.importDone"), "success");
      } else {
        props.onToast(
          t("settings.toast.importFailed", { error: result.error }),
          "error",
        );
      }
    } catch (err) {
      props.onToast(
        t("settings.toast.readFileFailed", { error: String(err) }),
        "error",
      );
    } finally {
      setImporting(false);
    }
  };

  const handlePruneCache = async () => {
    const limitMb = props.settings.thumbCacheMaxMb;
    if (!limitMb || limitMb <= 0) {
      props.onToast(t("settings.toast.limitRequired"), "info");
      return;
    }
    setPruning(true);
    try {
      const res = await api.pruneThumbnailCache(limitMb);
      setCacheInfo({
        file_count: res.remaining_count,
        total_bytes: res.remaining_bytes,
      });
      void refreshStorageInfo();
      if (res.removed_count > 0) {
        props.onToast(
          t("settings.toast.pruneDone", {
            count: res.removed_count,
            size: formatBytes(res.freed_bytes),
          }),
          "success",
        );
      } else {
        props.onToast(t("settings.toast.pruneNothing"), "info");
      }
    } catch (err) {
      props.onToast(String(err), "error");
    } finally {
      setPruning(false);
    }
  };

  return (
    <div className="settings-group">
      <div className="setting-block cache-location-block">
        <div className="setting-block-head">
          <span className="setting-label">
            <FolderCog size={14} /> {t("settings.cache.locationLabel")}</span>
        </div>
        <div className="cache-path-row">
          <span className="cache-path-label">{t("settings.cache.currentDir")}</span>
          <code className="cache-path-value" title={storageInfo?.cache_root}>
            {storageInfo?.cache_root ?? t("settings.common.reading")}
          </code>
        </div>
        <div className="cache-usage-grid">
          <div className="cache-usage-item">
            <span>{t("settings.cache.thumbnails")}</span>
            <strong>
              {storageInfo
                ? t("settings.cache.thumbCount", {
                    count: storageInfo.thumb_files,
                    size: formatBytes(storageInfo.thumb_bytes),
                  })
                : "—"}
            </strong>
          </div>
          <div className="cache-usage-item">
            <span>{t("settings.cache.index")}</span>
            <strong>
              {storageInfo ? formatBytes(storageInfo.index_bytes) : "—"}
            </strong>
          </div>
          <div className="cache-usage-item">
            <span>{t("settings.cache.logs")}</span>
            <strong>
              {storageInfo ? formatBytes(storageInfo.log_bytes) : "—"}
            </strong>
          </div>
          <div className="cache-usage-item total">
            <span>{t("settings.cache.total")}</span>
            <strong>
              {storageInfo ? formatBytes(storageInfo.total_bytes) : "—"}
            </strong>
          </div>
        </div>
        <div className="setting-desc">
          {t("settings.cache.locationDesc")}</div>
        <div className="setting-actions">
          <button
            type="button"
            className="btn-ghost"
            disabled={movingCache}
            onClick={() => void handleChangeCacheLocation()}
          >
            <FolderOpen size={14} />
            <span>{movingCache ? t("settings.cache.moving") : t("settings.cache.changeLocation")}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={!storageInfo || movingCache}
            onClick={() => void handleOpenCacheDir()}
          >
            <Folder size={14} />
            <span>{t("common.openDir")}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={!storageInfo?.is_custom || movingCache}
            onClick={() => void handleResetCacheLocation()}
          >
            <RotateCcw size={14} />
            <span>{t("common.reset")}</span>
          </button>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.cache.thumbDiskLabel")}</div>
          <div className="setting-desc">
            {cacheInfo
              ? t("settings.cache.summary", {
                  count: cacheInfo.file_count,
                  size: formatBytes(cacheInfo.total_bytes),
                })
              : t("settings.cache.counting")}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="btn-ghost"
            disabled={pruning || clearing || !props.settings.thumbCacheMaxMb}
            onClick={() => void handlePruneCache()}
          >
            <span>{pruning ? t("settings.cache.pruning") : t("settings.cache.prune")}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={clearing || pruning}
            onClick={() => void handleClearCache()}
          >
            <Trash2 size={14} />
            <span>{clearing ? t("settings.cache.clearing") : t("settings.cache.clear")}</span>
          </button>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.cache.limitLabel")}</div>
          <div className="setting-desc">
            {t("settings.cache.limitDesc")}</div>
        </div>
        <select
          className="setting-select"
          value={props.settings.thumbCacheMaxMb}
          onChange={(e) =>
            props.onUpdateSettings({
              thumbCacheMaxMb: Number(e.target.value),
            })
          }
          aria-label={t("settings.cache.limitAria")}
        >
          <option value={256}>256 MB</option>
          <option value={512}>512 MB</option>
          <option value={1024}>{t("settings.cache.limit1g")}</option>
          <option value={2048}>2 GB</option>
          <option value={4096}>4 GB</option>
          <option value={0}>{t("settings.cache.limitNone")}</option>
        </select>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.cache.visitedLabel")}</div>
          <div className="setting-desc">{t("settings.cache.visitedDesc")}</div>
        </div>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => {
            props.onClearVisited();
            props.onToast(t("settings.toast.visitedCleared"), "info");
          }}
        >
          {t("settings.cache.visitedClear")}</button>
      </div>

      <div className="setting-row">
        <div className="setting-info">
          <div className="setting-label">{t("settings.cache.resetAllLabel")}</div>
          <div className="setting-desc">{t("settings.cache.resetAllDesc")}</div>
        </div>
        <button
          type="button"
          className="btn-danger"
          onClick={() => {
            props.onResetSettings();
            props.onToast(t("settings.toast.allReset"), "info");
          }}
        >
          <RotateCcw size={14} />
          <span>{t("common.reset")}</span>
        </button>
      </div>

      <div className="setting-block settings-backup-block">
        <div className="setting-block-head">
          <span className="setting-label">
            <Download size={14} /> {t("settings.cache.backupSection")}</span>
        </div>
        <div className="setting-desc">
          {t("settings.cache.backupDesc")}</div>
        <div className="setting-actions">
          <button
            type="button"
            className="btn-ghost"
            onClick={handleExportSettings}
          >
            <Download size={14} />
            <span>{t("settings.cache.backupExport")}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
          >
            <Upload size={14} />
            <span>{importing ? t("settings.cache.importing") : t("settings.cache.importSettings")}</span>
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              void handleImportFile(file);
              e.target.value = "";
            }}
          />
        </div>
      </div>
    </div>
  );
}
