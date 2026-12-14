import { AlertTriangle, CheckCircle2, Loader2, X } from "lucide-react";
import { useI18n, type MessageKey } from "../lib/i18n";
import { formatBytes } from "../lib/layout";
import type { OpJobProgress } from "../types/fs";

interface OperationQueueProps {
  jobs: OpJobProgress[];
  onCancel: (id: number) => void;
  onDismiss: (id: number) => void;
}

const KIND_LABEL: Record<string, MessageKey> = {
  copy: "queue.copy",
  move: "queue.move",
  delete: "queue.delete",
};

/** 右下角操作进度：单行、细进度线，完成后不保留成功数字。 */
export function OperationQueue({ jobs, onCancel, onDismiss }: OperationQueueProps) {
  const { t } = useI18n();
  if (jobs.length === 0) return null;

  return (
    <div className="op-queue" role="status" aria-live="polite">
      {jobs.map((job) => {
        const running = job.state === "running";
        const countPercent =
          job.total > 0
            ? Math.min(100, Math.round((job.processed / job.total) * 100))
            : 0;
        // 复制 / 移动单文件时按字节推进，避免 5GB 大文件一直停在 0%。
        const totalBytes = job.total_bytes ?? 0;
        const bytePercent =
          totalBytes > 0
            ? Math.min(
                100,
                Math.round(((job.bytes_transferred ?? 0) / totalBytes) * 100),
              )
            : null;
        const useBytePercent =
          running &&
          (job.kind === "copy" || job.kind === "move") &&
          bytePercent !== null;
        const percent = useBytePercent ? bytePercent : countPercent;
        const speedBps = job.speed_bps ?? 0;
        const label = KIND_LABEL[job.kind] ? t(KIND_LABEL[job.kind]) : job.kind;
        const stateText = running
          ? speedBps > 0
            ? `${formatBytes(speedBps)}/s · ${percent}%`
            : `${percent}%`
          : job.failed > 0
            ? t("queue.failed", { count: job.failed })
            : job.state === "cancelled"
              ? t("queue.cancelled")
              : t("queue.done");

        return (
          <div key={job.id} className={`op-job ${job.state}`}>
            <div className="op-job-row">
              {running ? (
                <Loader2 size={12} className="spin-icon op-job-icon" />
              ) : job.failed > 0 ? (
                <AlertTriangle size={12} className="op-job-icon warn" />
              ) : (
                <CheckCircle2 size={12} className="op-job-icon ok" />
              )}
              <span className="op-job-title">
                {label} {t("queue.items", { count: job.total })}
              </span>
              <span
                className={`op-job-state ${
                  !running && job.failed > 0 ? "danger" : ""
                }`}
              >
                {stateText}
              </span>
              {running ? (
                <button
                  type="button"
                  className="op-job-btn"
                  onClick={() => onCancel(job.id)}
                >
                  {t("queue.cancel")}
                </button>
              ) : (
                <button
                  type="button"
                  className="op-job-close"
                  onClick={() => onDismiss(job.id)}
                  aria-label={t("queue.close")}
                >
                  <X size={11} />
                </button>
              )}
            </div>
            {running && (
              <div className="op-job-progress-line">
                <span style={{ width: `${Math.max(3, percent)}%` }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
