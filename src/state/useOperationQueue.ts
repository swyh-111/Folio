import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../lib/api";
import { t as tr } from "../lib/i18n";
import {
  type OpJobProgress,
  type OpJobRequest,
  type OpJobResult,
  type ToastMessage,
} from "../types/fs";

/** 单次文件任务多久没有进度事件就判定为卡死（毫秒） */
const JOB_WATCHDOG_MS = 300_000;
/** 看门狗扫描间隔 */
const JOB_WATCHDOG_INTERVAL_MS = 10_000;
/** 取消请求发出后，等待后端回送 cancelled 事件的宽限期 */
const JOB_CANCEL_GRACE_MS = 8_000;

/**
 * 操作队列：复制/移动/删除统一入队，进度事件驱动 UI。
 * 目录监听在任务运行期间（及结束后短暂时间内）被抑制，见 isWatchSuppressed。
 */
export function useOperationQueue({
  pushToast,
}: {
  pushToast: (
    text: string,
    tone?: ToastMessage["tone"],
    undoable?: boolean,
  ) => void;
}) {
  const [jobs, setJobs] = useState<OpJobProgress[]>([]);
  const jobWaitersRef = useRef<Record<number, (result: OpJobResult | null) => void>>({});
  const runningJobsRef = useRef<Set<number>>(new Set());
  const jobIdRef = useRef(1);
  const watchSuppressUntilRef = useRef(0);
  /** 每个任务最近一次进度事件时间，供看门狗判断是否卡死 */
  const jobLastProgressRef = useRef<Record<number, number>>({});
  /** 取消请求的兜底释放计时器 */
  const jobCancelTimersRef = useRef<Record<number, number>>({});

  const isWatchSuppressed = useCallback(
    () =>
      runningJobsRef.current.size > 0 || Date.now() < watchSuppressUntilRef.current,
    [],
  );

  const clearJobCancelTimer = useCallback((id: number) => {
    const timer = jobCancelTimersRef.current[id];
    if (timer !== undefined) {
      window.clearTimeout(timer);
      delete jobCancelTimersRef.current[id];
    }
  }, []);

  /**
   * 强制释放一个卡住/失去事件的任务：
   * 移除活跃计数、解除目录监听抑制、唤醒等待者，避免 watch 永久静默。
   */
  const releaseStuckJob = useCallback(
    (id: number, toastText?: string) => {
      const wasRunning = runningJobsRef.current.delete(id);
      delete jobLastProgressRef.current[id];
      clearJobCancelTimer(id);
      const waiter = jobWaitersRef.current[id];
      if (waiter) {
        delete jobWaitersRef.current[id];
        waiter(null);
      }
      if (!wasRunning && !waiter) return;
      watchSuppressUntilRef.current = Date.now() + 1200;
      setJobs((prev) => prev.filter((job) => job.id !== id));
      if (toastText) pushToast(toastText, "error");
    },
    [clearJobCancelTimer, pushToast],
  );

  // 看门狗：任何任务超过 JOB_WATCHDOG_MS 没有进度更新就自动释放抑制标记
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      for (const id of Array.from(runningJobsRef.current)) {
        const last = jobLastProgressRef.current[id] ?? now;
        if (now - last < JOB_WATCHDOG_MS) continue;
        releaseStuckJob(id, tr("store.toast.jobStuck"));
      }
    }, JOB_WATCHDOG_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [releaseStuckJob]);

  useEffect(() => {
    const timers = jobCancelTimersRef.current;
    return () => {
      for (const timer of Object.values(timers)) window.clearTimeout(timer);
    };
  }, []);

  const startJob = useCallback(
    async (request: OpJobRequest): Promise<OpJobResult | null> => {
      // id 由前端生成：先挂好等待者再入队，避免小任务的事件比 invoke 返回更早到达
      const id = Date.now() * 1000 + (jobIdRef.current++ % 1000);
      const now = Date.now();
      watchSuppressUntilRef.current = now + 1500;
      runningJobsRef.current.add(id);
      jobLastProgressRef.current[id] = now;

      const promise = new Promise<OpJobResult | null>((resolve) => {
        jobWaitersRef.current[id] = resolve;
      });

      try {
        await api.enqueueOperation(request, id);
      } catch {
        delete jobWaitersRef.current[id];
        runningJobsRef.current.delete(id);
        delete jobLastProgressRef.current[id];
        return null;
      }

      return promise;
    },
    [],
  );

  const applyJobProgress = useCallback(
    (progress: OpJobProgress) => {
      setJobs((prev) => [...prev.filter((job) => job.id !== progress.id), progress]);

      if (progress.state === "running") {
        runningJobsRef.current.add(progress.id);
        jobLastProgressRef.current[progress.id] = Date.now();
        clearJobCancelTimer(progress.id);
        return;
      }

      runningJobsRef.current.delete(progress.id);
      delete jobLastProgressRef.current[progress.id];
      clearJobCancelTimer(progress.id);
      watchSuppressUntilRef.current = Date.now() + 1200;
      const waiter = jobWaitersRef.current[progress.id];
      if (waiter) {
        delete jobWaitersRef.current[progress.id];
        waiter(
          progress.cancelled
            ? null
            : progress.result ?? { succeeded: [], failed: [] },
        );
      }

      const finishedId = progress.id;
      window.setTimeout(() => {
        setJobs((prev) => prev.filter((job) => job.id !== finishedId));
      }, 2200);
    },
    [clearJobCancelTimer],
  );

  const cancelJob = useCallback(
    async (id: number) => {
      try {
        await api.cancelOperation(id);
      } catch {
        // ignore
      }
      // 后端若因卡死没有回送 cancelled 事件，宽限期后强制释放监听抑制
      if (!runningJobsRef.current.has(id)) return;
      clearJobCancelTimer(id);
      jobCancelTimersRef.current[id] = window.setTimeout(() => {
        delete jobCancelTimersRef.current[id];
        if (!runningJobsRef.current.has(id)) return;
        releaseStuckJob(id, tr("store.toast.cancelTimeout"));
      }, JOB_CANCEL_GRACE_MS);
    },
    [clearJobCancelTimer, releaseStuckJob],
  );

  const dismissJob = useCallback((id: number) => {
    setJobs((prev) => prev.filter((job) => job.id !== id));
  }, []);

  return {
    jobs,
    isWatchSuppressed,
    startJob,
    applyJobProgress,
    cancelJob,
    dismissJob,
  };
}
