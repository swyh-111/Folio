import { useEffect, useRef, useState } from "react";
import { FileText, Folder, Loader2, Search, Tag, X } from "lucide-react";
import * as api from "../lib/api";
import { useI18n } from "../lib/i18n";
import { formatBytes, formatDate } from "../lib/layout";
import type { SearchHit, TagCount } from "../types/fs";

interface SearchOverlayProps {
  open: boolean;
  onClose: () => void;
  onOpenHit: (hit: SearchHit) => void;
  onReveal: (path: string) => void;
}

const KIND_ICON: Record<string, typeof Folder> = {
  folder: Folder,
};

export function SearchOverlay({ open, onClose, onOpenHit, onReveal }: SearchOverlayProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [indexed, setIndexed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setCursor(0);
    window.setTimeout(() => inputRef.current?.focus(), 30);
    api
      .indexStats()
      .then((stats) => setIndexed(stats.entries))
      .catch(() => undefined);
    api
      .listTags()
      .then((list) => setTags(list.slice(0, 24)))
      .catch(() => setTags([]));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!query.trim() && !activeTag) {
      setHits([]);
      setLoading(false);
      return;
    }
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setLoading(true);
      api
        .searchIndex(query, { tag: activeTag ?? undefined, limit: 300 })
        .then((result) => {
          setHits(result);
          setCursor(0);
          setError(null);
        })
        .catch((err) => setError(String(err)))
        .finally(() => setLoading(false));
    }, 200);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [query, activeTag, open]);

  if (!open) return null;

  const activeHit = hits[cursor];

  return (
    <div
      className="search-backdrop"
      onPointerDown={(e) => {
        if (e.button === 0 && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="search-panel" role="dialog" aria-label={t("search.aria")}>
        <div className="search-input-row">
          <Search size={16} className="search-icon" />
          <input
            ref={inputRef}
            className="search-input"
            value={query}
            placeholder={
              indexed > 0
                ? t("search.placeholder", {
                    count: indexed.toLocaleString(),
                  })
                : t("search.noIndex")
            }
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(hits.length - 1, c + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === "Enter" && activeHit) {
                e.preventDefault();
                onOpenHit(activeHit);
              }
            }}
          />
          {loading && <Loader2 size={14} className="spin-icon" />}
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t("search.close")}
          >
            <X size={15} />
          </button>
        </div>

        {tags.length > 0 && (
          <div className="search-tags">
            <Tag size={12} className="muted-text" />
            {tags.map((tag) => (
              <button
                key={tag.tag}
                type="button"
                className={`search-tag-chip ${activeTag === tag.tag ? "active" : ""}`}
                onClick={() => setActiveTag(activeTag === tag.tag ? null : tag.tag)}
              >
                {tag.tag}
                <span className="search-tag-count">{tag.count}</span>
              </button>
            ))}
          </div>
        )}

        {error && <div className="search-error">{error}</div>}

        <div className="search-results scroller">
          {hits.length === 0 && !loading && (query.trim() || activeTag) && (
            <div className="search-empty">{t("search.empty")}</div>
          )}
          {hits.map((hit, index) => {
            const Icon = KIND_ICON[hit.kind] ?? FileText;
            return (
              <button
                key={hit.path}
                type="button"
                className={`search-row ${index === cursor ? "active" : ""}`}
                onPointerEnter={() => setCursor(index)}
                onClick={() => onOpenHit(hit)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onReveal(hit.path);
                }}
                title={t("search.hitTitle", { path: hit.path })}
              >
                <Icon size={15} className={hit.kind === "folder" ? "icon-folder" : "muted-text"} />
                <span className="search-hit-name truncate">{hit.name}</span>
                <span className="search-hit-dir truncate">{hit.path.replace(/[\\/][^\\/]+$/, "")}</span>
                {hit.tags.length > 0 && (
                  <span className="search-hit-tags">
                    {hit.tags.slice(0, 3).map((tag) => (
                      <span key={tag} className="search-hit-tag">
                        {tag}
                      </span>
                    ))}
                  </span>
                )}
                <span className="search-hit-meta">
                  {hit.kind === "folder" ? t("common.folder") : formatBytes(hit.size)}
                  {" · "}
                  {formatDate(hit.mtime)}
                </span>
              </button>
            );
          })}
        </div>

        <div className="search-footer">
          <span>{t("search.hint")}</span>
          <span>{t("search.results", { count: hits.length })}</span>
        </div>
      </div>
    </div>
  );
}
