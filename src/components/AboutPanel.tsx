import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Folder,
  FolderOpen,
  HardDrive,
  Heart,
  Maximize2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useI18n } from "../lib/i18n";
import type { AppDiagnostics, IndexStats } from "../types/fs";

const GITHUB_URL = "https://github.com/swyh-111/Folio";
const REWARD_URL = "https://gitee.com/shiwanyunhai/k7f2q9/raw/master/card.png";

interface AboutPanelProps {
  diagnostics: AppDiagnostics | null;
  indexStats: IndexStats | null;
  rootCount: number;
  onOpenLogsDir: () => void;
  onOpenDirectory: (path: string | null | undefined, label: string) => void;
  onCopyDiagnostics: () => void;
  onRestoreOnboarding: () => void;
  checkingUpdate?: boolean;
  onCheckUpdates?: () => void;
}

async function openExternal(url: string): Promise<void> {
  try {
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export function AboutPanel(props: AboutPanelProps) {
  const { t, lang } = useI18n();
  const [rewardOpen, setRewardOpen] = useState(false);
  const rewardDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = rewardDialogRef.current;
    if (!dialog) return;
    if (rewardOpen && !dialog.open) {
      dialog.showModal();
    } else if (!rewardOpen && dialog.open) {
      dialog.close();
    }
  }, [rewardOpen]);

  const version = props.diagnostics?.version ?? "—";
  const versionLabel = props.diagnostics ? `v${version}` : "—";
  const indexed = props.indexStats
    ? props.indexStats.entries.toLocaleString(lang === "zh-CN" ? "zh-CN" : "en-US")
    : "—";

  const stats = [
    {
      value: indexed,
      label: t("settings.aboutStatIndexed"),
    },
    {
      value: props.rootCount.toLocaleString(lang === "zh-CN" ? "zh-CN" : "en-US"),
      label: t("settings.aboutStatRoots"),
    },
    {
      value: versionLabel,
      label: t("settings.aboutStatVersion"),
    },
    {
      value: t("settings.aboutStatFree"),
      label: t("settings.aboutStatFreeSub"),
      tone: "free" as const,
    },
  ];

  return (
    <div className="about-page">
      <section className="about-hero">
        <div className="about-hero-main">
          <div className="about-app-head">
            <img className="about-app-icon" src="/folio-icon.svg" alt="" aria-hidden="true" />
            <div className="about-app-meta">
              <div className="about-app-name">
                <span>Folio</span>
                <span className="about-version-pill">{versionLabel}</span>
              </div>
              <div className="about-tag-row">
                <span>{t("settings.aboutTagDesktop")}</span>
                <span>{t("settings.aboutTagStandalone")}</span>
                <span>{t("settings.aboutTagLocal")}</span>
              </div>
            </div>
          </div>

          <p className="about-tagline">{t("settings.aboutTagline")}</p>

          <div className="about-stats">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className={`about-stat${stat.tone === "free" ? " is-free" : ""}`}
              >
                <div className="about-stat-value">{stat.value}</div>
                <div className="about-stat-label">{stat.label}</div>
              </div>
            ))}
          </div>
        </div>

        <aside className="about-author">
          <div className="about-author-head">
            <img
              className="about-avatar"
              src="/about/avatar.jpg"
              alt={t("settings.aboutAuthorName")}
              loading="lazy"
            />
            <div>
              <div className="about-author-name">{t("settings.aboutAuthorName")}</div>
              <div className="about-author-role">{t("settings.aboutAuthorRole")}</div>
            </div>
          </div>
          <p className="about-author-bio">{t("settings.aboutAuthorBio")}</p>
          <button
            type="button"
            className="about-github"
            onClick={() => void openExternal(GITHUB_URL)}
          >
            <span className="about-github-mark" aria-hidden="true">
              <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor">
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
              </svg>
            </span>
            <span>{t("settings.aboutGithub")}</span>
            <ExternalLink size={13} />
          </button>
        </aside>
      </section>

      <section className="about-support">
        <div className="about-support-copy">
          <div className="about-eyebrow">{t("settings.aboutSupportEyebrow")}</div>
          <h3>{t("settings.aboutSupportTitle")}</h3>
          <p>{t("settings.aboutSupportBody1")}</p>
          <p>{t("settings.aboutSupportBody2")}</p>
          <div className="about-chip-row">
            <span>
              <ShieldCheck size={13} /> {t("settings.aboutChipReadOnly")}
            </span>
            <span>
              <HardDrive size={13} /> {t("settings.aboutChipLocal")}
            </span>
            <span>
              <Sparkles size={13} /> {t("settings.aboutChipManual")}
            </span>
            <span>
              <Heart size={13} /> {t("settings.aboutChipRevert")}
            </span>
          </div>
          <p className="about-support-note">{t("settings.aboutRewardNote")}</p>
        </div>

        <div className="about-reward">
          <button
            type="button"
            className="about-reward-preview"
            onClick={() => setRewardOpen(true)}
            title={t("settings.aboutRewardOpen")}
          >
            <img
              src="/about/reward-card-qr.jpg"
              alt={t("settings.aboutRewardAlt")}
              loading="lazy"
            />
            <span className="about-reward-zoom">
              <Maximize2 size={13} /> {t("settings.aboutRewardOpen")}
            </span>
          </button>
          <div className="about-reward-actions">
            <button
              type="button"
              className="about-reward-primary"
              onClick={() => setRewardOpen(true)}
            >
              <QrCode size={14} />
              <span>{t("settings.aboutRewardOpen")}</span>
            </button>
            <button
              type="button"
              className="about-reward-link"
              onClick={() => void openExternal(REWARD_URL)}
            >
              <span>{t("settings.aboutRewardBrowser")}</span>
              <ExternalLink size={12} />
            </button>
          </div>
          <div className="about-reward-hint">{t("settings.aboutRewardHint")}</div>
        </div>
      </section>

      <section className="about-diag">
        <div className="about-diag-head">
          <div>
            <div className="about-diag-title">
              {t("settings.aboutDiagTitle")}
              {props.diagnostics?.has_crash_log && (
                <span className="diag-crash-badge">
                  <AlertTriangle size={12} /> {t("settings.aboutCrashBadge")}
                </span>
              )}
            </div>
            <div className="about-diag-desc">{t("settings.aboutDiagDesc")}</div>
          </div>
          <span
            className={`diag-mirror-badge ${
              props.diagnostics?.has_settings_mirror ? "ok" : ""
            }`}
          >
            <CheckCircle2 size={11} />
            <span>
              {props.diagnostics?.has_settings_mirror
                ? t("settings.aboutMirrorReady")
                : t("settings.aboutMirrorPending")}
            </span>
          </span>
        </div>

        <div className="about-diag-grid">
          <div className="about-diag-row">
            <span>{t("settings.aboutVersion")}</span>
            <code>Folio {version}</code>
          </div>
          <div className="about-diag-row">
            <span>{t("settings.aboutExeDir")}</span>
            <code title={props.diagnostics?.exe_dir}>{props.diagnostics?.exe_dir || "—"}</code>
          </div>
          <div className="about-diag-row">
            <span>{t("settings.aboutDataDir")}</span>
            <code title={props.diagnostics?.config_dir}>
              {props.diagnostics?.config_dir ?? "—"}
            </code>
          </div>
          <div className="about-diag-row">
            <span>{t("settings.aboutLogsDir")}</span>
            <code title={props.diagnostics?.logs_dir}>{props.diagnostics?.logs_dir ?? "—"}</code>
          </div>
        </div>

        <div className="about-diag-actions">
          {props.onCheckUpdates && (
            <button
              type="button"
              className="btn-ghost"
              disabled={props.checkingUpdate}
              onClick={props.onCheckUpdates}
            >
              <RefreshCw size={14} className={props.checkingUpdate ? "update-spin" : undefined} />
              <span>
                {props.checkingUpdate
                  ? t("settings.aboutCheckingUpdate")
                  : t("settings.aboutCheckUpdate")}
              </span>
            </button>
          )}
          <button
            type="button"
            className="btn-ghost"
            disabled={!props.diagnostics}
            onClick={props.onOpenLogsDir}
          >
            <FolderOpen size={14} />
            <span>{t("settings.aboutOpenLogs")}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={!props.diagnostics?.config_dir}
            onClick={() => props.onOpenDirectory(props.diagnostics?.config_dir, t("settings.aboutDataDir"))}
          >
            <Folder size={14} />
            <span>{t("settings.aboutOpenDataDir")}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={!props.diagnostics?.exe_dir}
            onClick={() => props.onOpenDirectory(props.diagnostics?.exe_dir, t("settings.aboutExeDir"))}
          >
            <FolderOpen size={14} />
            <span>{t("common.openExeDir")}</span>
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={!props.diagnostics}
            onClick={props.onCopyDiagnostics}
          >
            <Copy size={14} />
            <span>{t("settings.aboutCopyDiag")}</span>
          </button>
          <button type="button" className="btn-ghost" onClick={props.onRestoreOnboarding}>
            <Sparkles size={14} />
            <span>{t("settings.aboutShowOnboarding")}</span>
          </button>
        </div>
      </section>

      {rewardOpen && (
        <dialog
          ref={rewardDialogRef}
          className="about-reward-dialog"
          aria-label={t("settings.aboutRewardDialog")}
          onCancel={(event) => {
            event.preventDefault();
            setRewardOpen(false);
          }}
          onClose={() => setRewardOpen(false)}
          onPointerDown={(event) => {
            if (event.button === 0 && event.target === event.currentTarget) {
              setRewardOpen(false);
            }
          }}
        >
          <div className="about-reward-dialog-shell">
            <div className="about-reward-dialog-head">
              <div>
                <strong>{t("settings.aboutRewardDialog")}</strong>
                <span>{t("settings.aboutRewardHint")}</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label={t("common.close")}
                onClick={() => setRewardOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <img
              className="about-reward-full"
              src="/about/reward-card.png"
              alt={t("settings.aboutRewardAlt")}
            />
            <button
              type="button"
              className="about-reward-link"
              onClick={() => void openExternal(REWARD_URL)}
            >
              <span>{t("settings.aboutRewardBrowser")}</span>
              <ExternalLink size={12} />
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
