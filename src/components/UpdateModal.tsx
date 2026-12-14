import { useEffect, useRef } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowRight, Download, ExternalLink, Sparkles, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { formatBytes } from "../lib/layout";
import { formatReleaseDate } from "../lib/updateCheck";
import type { UpdateCheckResult } from "../types/fs";

interface UpdateModalProps {
  update: UpdateCheckResult | null;
  onClose: () => void;
  onIgnoreVersion: (version: string) => void;
}

async function openExternal(url: string): Promise<void> {
  try {
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export function UpdateModal({ update, onClose, onIgnoreVersion }: UpdateModalProps) {
  const { t, lang } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (update) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [update]);

  const latestVersion = update?.latest_version ?? "";
  const releaseTitle = update?.release_name || (latestVersion ? `Folio v${latestVersion}` : "Folio");
  const publishedText = formatReleaseDate(update?.published_at, lang);
  const hasDirectAsset = Boolean(update?.download_url && update?.asset_name);

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog update-dialog"
      aria-labelledby="update-modal-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
      onPointerDown={(event) => {
        if (event.button === 0 && event.target === event.currentTarget) {
          onClose();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
      }}
    >
      {update && (
        <div className="update-dialog-shell">
          <div className="update-dialog-head">
            <div className="update-dialog-brand">
              <img className="update-dialog-icon" src="/folio-icon.svg" alt="" aria-hidden="true" />
              <div className="update-dialog-titles">
                <span className="update-dialog-badge">
                  <Sparkles size={11} />
                  <span>{t("update.badge")}</span>
                </span>
                <h2 id="update-modal-title">{t("update.title")}</h2>
              </div>
            </div>
            <button
              type="button"
              className="icon-btn"
              aria-label={t("common.close")}
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>

          <div className="update-version-bar">
            <span className="update-ver-chip is-current">v{update.current_version}</span>
            <ArrowRight size={14} className="update-ver-arrow" aria-hidden="true" />
            <span className="update-ver-chip is-latest">v{latestVersion}</span>
            {publishedText && (
              <span className="update-published-at">
                {t("update.publishedAt", { date: publishedText })}
              </span>
            )}
          </div>

          <div className="update-notes-card">
            <div className="update-notes-head">
              <strong>{releaseTitle}</strong>
              {hasDirectAsset && update.asset_name && (
                <span className="update-asset-pill" title={update.asset_name}>
                  {update.asset_name}
                  {typeof update.asset_size === "number" && update.asset_size > 0
                    ? ` · ${formatBytes(update.asset_size)}`
                    : ""}
                </span>
              )}
            </div>
            <div className="update-notes-body scroller">
              {update.release_notes ? (
                <pre className="update-notes-text">{update.release_notes}</pre>
              ) : (
                <p className="update-notes-empty">{t("update.notesFallback")}</p>
              )}
            </div>
          </div>

          <div className="update-dialog-actions">
            {latestVersion && (
              <button
                type="button"
                className="btn-ghost update-ignore-btn"
                onClick={() => onIgnoreVersion(latestVersion)}
              >
                {t("update.ignoreVersion")}
              </button>
            )}
            <div className="update-dialog-actions-right">
              <button type="button" className="btn-ghost" onClick={onClose}>
                {t("update.later")}
              </button>
              {hasDirectAsset && update.download_url ? (
                <>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => void openExternal(update.release_url)}
                  >
                    <ExternalLink size={13} />
                    <span>{t("update.viewRelease")}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    autoFocus
                    onClick={() => {
                      void openExternal(update.download_url!);
                      onClose();
                    }}
                  >
                    <Download size={14} />
                    <span>{t("update.downloadNow")}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  autoFocus
                  onClick={() => {
                    void openExternal(update.release_url);
                    onClose();
                  }}
                >
                  <ExternalLink size={14} />
                  <span>{t("update.openGithubRelease")}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
