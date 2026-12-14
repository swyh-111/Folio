import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { getBaseName } from "../lib/layout";

export type ModalState =
  | null
  | { type: "new-folder"; parentDir: string; moveAfterPaths?: string[] }
  | { type: "rename"; path: string; currentName: string }
  | { type: "batch-rename"; paths: string[] }
  | { type: "confirm-permanent-delete"; paths: string[] }
  | { type: "confirm-trash-folder"; path: string; label: string };

interface ModalsProps {
  modal: ModalState;
  onClose: () => void;
  onCreateFolder: (
    parentDir: string,
    name: string,
    moveAfterPaths?: string[],
  ) => Promise<void>;
  onRename: (path: string, newName: string) => Promise<void>;
  onBatchRename: (pairs: Array<[string, string]>) => Promise<void>;
  onPermanentDelete: (paths: string[]) => Promise<void>;
  onTrashFolder: (path: string) => Promise<void>;
}

export function Modals(props: ModalsProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [textInput, setTextInput] = useState("");
  const [prefix, setPrefix] = useState("IMG_");
  const [startNum, setStartNum] = useState(1);
  const [padDigits, setPadDigits] = useState(4);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    setSubmitError(null);
    if (props.modal) {
      if (props.modal.type === "new-folder") {
        setTextInput(t("modal.newFolder"));
      } else if (props.modal.type === "rename") {
        setTextInput(props.modal.currentName);
      } else if (props.modal.type === "batch-rename") {
        setPrefix("IMG_");
        setStartNum(1);
        setPadDigits(4);
      }
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [props.modal]);

  const batchPreview = useMemo(() => {
    if (props.modal?.type !== "batch-rename") return [];
    return props.modal.paths.map((p, idx) => {
      const base = getBaseName(p);
      const dotIdx = base.lastIndexOf(".");
      const ext = dotIdx > 0 ? base.slice(dotIdx) : "";
      const safeStart = Number.isFinite(startNum) ? Math.max(0, Math.floor(startNum)) : 1;
      const safePad = Number.isFinite(padDigits) ? Math.min(8, Math.max(1, Math.floor(padDigits))) : 4;
      const numStr = String(safeStart + idx).padStart(safePad, "0");
      return {
        source: p,
        oldName: base,
        newName: `${prefix}${numStr}${ext}`,
      };
    });
  }, [padDigits, prefix, props.modal, startNum]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!props.modal || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      if (props.modal.type === "new-folder") {
        await props.onCreateFolder(
          props.modal.parentDir,
          textInput.trim(),
          props.modal.moveAfterPaths,
        );
      } else if (props.modal.type === "rename") {
        await props.onRename(props.modal.path, textInput.trim());
      } else if (props.modal.type === "batch-rename") {
        await props.onBatchRename(
          batchPreview.map((item) => [item.source, item.newName]),
        );
      } else if (props.modal.type === "confirm-permanent-delete") {
        await props.onPermanentDelete(props.modal.paths);
      } else if (props.modal.type === "confirm-trash-folder") {
        await props.onTrashFolder(props.modal.path);
      }
      props.onClose();
    } catch (err) {
      // 失败时不要静默关窗：把原因留在弹窗里，方便重试或改名
      setSubmitError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      aria-labelledby="modal-title"
      onClose={props.onClose}
      onPointerDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) props.onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      {props.modal && (
        <form onSubmit={handleSubmit} className="dialog-body">
          {submitError && (
            <div className="dialog-error" role="alert">
              {submitError}
            </div>
          )}
          {props.modal.type === "new-folder" && (
            <>
              <h2 id="modal-title">
                {props.modal.moveAfterPaths
                  ? t("modal.newFolderMove", {
                      count: props.modal.moveAfterPaths.length,
                    })
                  : t("modal.newFolder")}
              </h2>
              <input
                type="text"
                className="dialog-input"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="dialog-actions">
                <button type="button" className="btn-ghost" onClick={props.onClose}>
                  {t("common.cancel")}
                </button>
                <button type="submit" className="btn-primary" disabled={submitting || !textInput.trim()}>
                  {t("common.confirm")}
                </button>
              </div>
            </>
          )}

          {props.modal.type === "rename" && (
            <>
              <h2 id="modal-title">{t("modal.rename")}</h2>
              <input
                type="text"
                className="dialog-input"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                autoFocus
                onFocus={(e) => {
                  const dot = e.currentTarget.value.lastIndexOf(".");
                  if (dot > 0) e.currentTarget.setSelectionRange(0, dot);
                  else e.currentTarget.select();
                }}
              />
              <div className="dialog-actions">
                <button type="button" className="btn-ghost" onClick={props.onClose}>
                  {t("common.cancel")}
                </button>
                <button type="submit" className="btn-primary" disabled={submitting || !textInput.trim()}>
                  {t("common.save")}
                </button>
              </div>
            </>
          )}

          {props.modal.type === "batch-rename" && (
            <>
              <h2 id="modal-title">
                {t("modal.batchRename", { count: props.modal.paths.length })}
              </h2>
              <div className="batch-rename-fields">
                <label>
                  <span>{t("modal.prefix")}</span>
                  <input
                    type="text"
                    className="dialog-input"
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    autoFocus
                  />
                </label>
                <label>
                  <span>{t("modal.startIndex")}</span>
                  <input
                    type="number"
                    className="dialog-input"
                    value={startNum}
                    min={0}
                    onChange={(e) => setStartNum(Math.max(0, Number(e.target.value)))}
                  />
                </label>
                <label>
                  <span>{t("modal.digits")}</span>
                  <input
                    type="number"
                    className="dialog-input"
                    value={padDigits}
                    min={1}
                    max={8}
                    onChange={(e) => setPadDigits(Math.max(1, Math.min(8, Number(e.target.value))))}
                  />
                </label>
              </div>
              <div className="rename-preview-list scroller">
                {batchPreview.slice(0, 30).map((item) => (
                  <div key={item.source} className="rename-preview-row">
                    <span className="truncate muted-text">{item.oldName}</span>
                    <span>→</span>
                    <span className="truncate">{item.newName}</span>
                  </div>
                ))}
                {batchPreview.length > 30 && (
                  <div className="muted-text">
                    {t("modal.moreItems", {
                      count: batchPreview.length - 30,
                    })}
                  </div>
                )}
              </div>
              <div className="dialog-actions">
                <button type="button" className="btn-ghost" onClick={props.onClose}>
                  {t("common.cancel")}
                </button>
                <button type="submit" className="btn-primary" disabled={submitting}>
                  {t("modal.applyRename")}
                </button>
              </div>
            </>
          )}

          {props.modal.type === "confirm-permanent-delete" && (
            <>
              <h2 id="modal-title">{t("modal.deleteForeverTitle")}</h2>
              <p className="dialog-desc">
                {t("modal.deleteForeverBody", {
                  count: props.modal.paths.length,
                })}
              </p>
              <div className="dialog-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  autoFocus
                  onClick={props.onClose}
                >
                  {t("common.cancel")}
                </button>
                <button type="submit" className="btn-danger" disabled={submitting}>
                  {t("modal.deleteForever")}
                </button>
              </div>
            </>
          )}

          {props.modal.type === "confirm-trash-folder" && (
            <>
              <h2 id="modal-title">{t("modal.deleteFolderTitle")}</h2>
              <p className="dialog-desc">
                {t("modal.deleteFolderBody", { name: props.modal.label })}
              </p>
              <div className="dialog-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  autoFocus
                  onClick={props.onClose}
                >
                  {t("common.cancel")}
                </button>
                <button type="submit" className="btn-danger" disabled={submitting}>
                  {t("app.ad.recycle")}
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </dialog>
  );
}
