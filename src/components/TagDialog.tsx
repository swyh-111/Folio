import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import * as api from "../lib/api";
import { useI18n } from "../lib/i18n";

interface TagDialogProps {
  target: { path: string; name: string } | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function TagDialog({ target, onClose, onSaved }: TagDialogProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (target && !dialog.open) {
      dialog.showModal();
      setTags([]);
      setDraft("");
      setError(null);
      setLoading(true);
      api
        .getTags(target.path)
        .then((info) => setTags(info.tags))
        .catch((err) => setError(String(err)))
        .finally(() => setLoading(false));
      api
        .listTags()
        .then((list) => setSuggestions(list.map((item) => item.tag)))
        .catch(() => setSuggestions([]));
    } else if (!target && dialog.open) {
      dialog.close();
    }
  }, [target]);

  if (!target) return null;

  const addTag = (value: string) => {
    const tag = value.trim();
    if (!tag) return;
    setTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]));
    setDraft("");
  };

  const save = async () => {
    setLoading(true);
    setError(null);
    try {
      await api.setTags(target.path, tags);
      onSaved(t("tag.saved", { name: target.name, count: tags.length }));
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog tag-dialog"
      aria-label={t("tag.aria")}
      onClose={onClose}
      onPointerDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      <div className="dialog-body">
        <h2>{t("tag.title", { name: target.name })}</h2>

        <div className="tag-current">
          {tags.length === 0 && (
            <span className="muted-text">{t("tag.empty")}</span>
          )}
          {tags.map((tag) => (
            <span key={tag} className="tag-chip">
              {tag}
              <button
                type="button"
                className="tag-chip-remove"
                onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                aria-label={t("tag.removeAria", { tag })}
              >
                <X size={10} />
              </button>
            </span>
          ))}
        </div>

        <input
          className="dialog-input"
          value={draft}
          placeholder={t("tag.placeholder")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addTag(draft);
            }
          }}
        />

        {suggestions.length > 0 && (
          <div className="tag-suggestions">
            {suggestions
              .filter((tag) => !tags.includes(tag))
              .slice(0, 12)
              .map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="tag-suggestion"
                  onClick={() => addTag(tag)}
                >
                  {tag}
                </button>
              ))}
          </div>
        )}

        {error && <div className="dialog-error">{error}</div>}

        <div className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn-primary" disabled={loading} onClick={() => void save()}>
            {loading ? t("tag.saving") : t("tag.save")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
