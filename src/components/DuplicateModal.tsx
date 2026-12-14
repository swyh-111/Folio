import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Folder, Trash2, X } from "lucide-react";
import { formatBytes } from "../lib/layout";
import { useI18n } from "../lib/i18n";
import type { DupFileReport, DupFolderReport } from "../types/fs";

interface DuplicateModalProps {
  fileReport: DupFileReport | null;
  folderReport: DupFolderReport | null;
  onClose: () => void;
  onTrash: (paths: string[]) => void | Promise<void>;
}

export function DuplicateModal(props: DuplicateModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const open = props.fileReport !== null || props.folderReport !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  // 默认每组保留第一项，其余勾选待删
  useEffect(() => {
    const next = new Set<string>();
    props.fileReport?.groups.forEach((group) => {
      group.files.slice(1).forEach((file) => next.add(file.path));
    });
    props.folderReport?.groups.forEach((group) => {
      group.dirs.slice(1).forEach((dir) => next.add(dir.path));
    });
    setSelected(next);
    setBusy(false);
  }, [props.fileReport, props.folderReport]);

  const totalSelectedSize = useMemo(() => {
    let total = 0;
    if (props.fileReport) {
      props.fileReport.groups.forEach((group) => {
        group.files.forEach((file) => {
          if (selected.has(file.path)) total += file.size;
        });
      });
    }
    if (props.folderReport) {
      props.folderReport.groups.forEach((group) => {
        group.dirs.forEach((dir) => {
          if (selected.has(dir.path)) total += dir.total_size;
        });
      });
    }
    return total;
  }, [props.fileReport, props.folderReport, selected]);

  const toggle = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const report = props.fileReport ?? props.folderReport;
  if (!report) return null;

  const isFiles = props.fileReport !== null;
  const groupCount = isFiles
    ? props.fileReport!.groups.length
    : props.folderReport!.groups.length;

  return (
    <dialog
      ref={dialogRef}
      className="ad-scan-dialog dup-dialog"
      aria-label={t("dup.aria")}
      onClose={props.onClose}
      onPointerDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) props.onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      <div className="ad-scan-shell">
        <div className="ad-scan-header">
          <div>
            <h2>{isFiles ? t("dup.files") : t("dup.folders")}</h2>
            <p className="ad-scan-sub">
              {isFiles
                ? t("dup.scanFiles", {
                    scanned: props.fileReport!.scanned,
                    groups: groupCount,
                  })
                : t("dup.scanFolders", {
                    candidates: props.folderReport!.candidates,
                    groups: groupCount,
                  })}
              {report.truncated ? t("dup.truncated") : ""}
              {" · "}
              {t("dup.seconds", {
                seconds: (report.elapsed_ms / 1000).toFixed(1),
              })}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={props.onClose} aria-label={t("dup.close")}>
            <X size={16} />
          </button>
        </div>

        {groupCount === 0 ? (
          <div className="ad-scan-empty">
            {isFiles ? t("dup.emptyFiles") : t("dup.emptyFolders")}
            <br />
            <span className="muted-text">
              {isFiles ? t("dup.hintFiles") : t("dup.hintFolders")}
            </span>
          </div>
        ) : (
          <>
            <div className="ad-scan-list scroller">
              {isFiles
                ? props.fileReport!.groups.map((group, groupIndex) => (
                    <div key={`fg_${groupIndex}`} className="dup-group">
                      <div className="dup-group-head">
                        <Copy size={13} />
                        <span>
                          {t("dup.groupFiles", {
                            index: groupIndex + 1,
                            count: group.files.length,
                            size: formatBytes(group.size),
                            reclaim: formatBytes(
                              group.size * (group.files.length - 1),
                            ),
                          })}
                        </span>
                      </div>
                      {group.files.map((file, index) => (
                        <label key={file.path} className="dup-row">
                          <input
                            type="checkbox"
                            checked={selected.has(file.path)}
                            onChange={() => toggle(file.path)}
                          />
                          <span className="dup-keep-tag">
                            {index === 0 ? t("dup.keep") : t("dup.delete")}
                          </span>
                          <span className="dup-path truncate" title={file.path}>
                            {file.path}
                          </span>
                        </label>
                      ))}
                    </div>
                  ))
                : props.folderReport!.groups.map((group, groupIndex) => (
                    <div key={`dg_${groupIndex}`} className="dup-group">
                      <div className="dup-group-head">
                        <Folder size={13} className="icon-folder" />
                        <span>
                          {t("dup.groupFolders", {
                            index: groupIndex + 1,
                            dirs: group.dirs.length,
                            files: group.file_count,
                            size: formatBytes(group.total_size),
                          })}
                        </span>
                      </div>
                      {group.dirs.map((dir, index) => (
                        <label key={dir.path} className="dup-row">
                          <input
                            type="checkbox"
                            checked={selected.has(dir.path)}
                            onChange={() => toggle(dir.path)}
                          />
                          <span className="dup-keep-tag">
                            {index === 0 ? t("dup.keep") : t("dup.delete")}
                          </span>
                          <span className="dup-path truncate" title={dir.path}>
                            {dir.path}
                          </span>
                        </label>
                      ))}
                    </div>
                  ))}
            </div>

            <div className="ad-scan-footer">
              <span className="muted-text">
                {t("dup.selected", {
                  count: selected.size,
                  size: formatBytes(totalSelectedSize),
                })}
              </span>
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
                      await props.onTrash(Array.from(selected));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Trash2 size={14} />
                  <span>
                    {busy
                      ? t("dup.processing")
                      : t("dup.recycle", { count: selected.size })}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
