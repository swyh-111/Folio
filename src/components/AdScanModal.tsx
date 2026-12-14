import { useEffect, useMemo, useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import { formatBytes } from "../lib/layout";
import { useI18n } from "../lib/i18n";
import type { AdScanReport } from "../types/fs";

interface AdScanModalProps {
  report: AdScanReport | null;
  onClose: () => void;
  onDelete: (paths: string[]) => void | Promise<void>;
}

export function AdScanModal(props: AdScanModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const open = props.report !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (props.report) {
      setSelected(new Set(props.report.hits.map((hit) => hit.path)));
      setBusy(false);
    }
  }, [props.report]);

  const totalSize = useMemo(() => {
    if (!props.report) return 0;
    return props.report.hits
      .filter((hit) => selected.has(hit.path))
      .reduce((acc, hit) => acc + hit.size, 0);
  }, [props.report, selected]);

  const report = props.report;
  const allSelected = report !== null && selected.size === report.hits.length;

  return (
    <dialog
      ref={dialogRef}
      className="ad-scan-dialog"
      aria-label={t("adScan.aria")}
      onClose={props.onClose}
      onPointerDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) props.onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      {report && (
        <div className="ad-scan-shell">
          <div className="ad-scan-header">
            <div>
              <h2>{t("adScan.title")}</h2>
              <p className="ad-scan-sub">
                {t("adScan.summary", {
                  dirs: report.scanned_dirs,
                  files: report.scanned_files,
                  seconds: (report.elapsed_ms / 1000).toFixed(1),
                })}
                {report.truncated ? t("dup.truncated") : ""}
              </p>
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={props.onClose}
              aria-label={t("adScan.close")}
            >
              <X size={16} />
            </button>
          </div>

          {report.hits.length === 0 ? (
            <div className="ad-scan-empty">
              {t("adScan.empty")}
              <br />
              <span className="muted-text">{t("adScan.hint")}</span>
            </div>
          ) : (
            <>
              <div className="ad-scan-toolbar">
                <label className="ad-scan-check">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? new Set(report.hits.map((hit) => hit.path))
                          : new Set(),
                      )
                    }
                  />
                  <span>{t("adScan.selectAll")}</span>
                </label>
                <span className="muted-text">
                  {t("adScan.selected", {
                    count: selected.size,
                    size: formatBytes(totalSize),
                  })}
                </span>
              </div>

              <div className="ad-scan-list scroller">
                {report.hits.map((hit) => (
                  <label key={hit.path} className="ad-scan-row">
                    <input
                      type="checkbox"
                      checked={selected.has(hit.path)}
                      onChange={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (next.has(hit.path)) next.delete(hit.path);
                          else next.add(hit.path);
                          return next;
                        })
                      }
                    />
                    <span className="ad-scan-name truncate" title={hit.path}>
                      {hit.name}
                    </span>
                    <span className="ad-scan-dir truncate" title={hit.parent}>
                      {hit.parent}
                    </span>
                    <span className="ad-scan-size">{formatBytes(hit.size)}</span>
                  </label>
                ))}
              </div>

              <div className="ad-scan-footer">
                <span className="muted-text">{t("adScan.recycleHint")}</span>
                <div className="ad-scan-footer-actions">
                  <button type="button" className="btn-ghost" onClick={props.onClose}>
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    disabled={busy || selected.size === 0}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await props.onDelete(Array.from(selected));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                    <span>
                      {busy
                        ? t("adScan.processing")
                        : t("adScan.recycle", { count: selected.size })}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
