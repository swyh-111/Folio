import { useCallback, useEffect, useRef, useState } from "react";
import { getParentDir } from "../lib/layout";

function isSameDrive(src: string, dest: string): boolean {
  const driveOf = (p: string) => {
    const m = /^([A-Za-z]):/.exec(p);
    if (m) return m[1].toLowerCase();
    const unc = /^(\\\\[^\\]+\\[^\\]+)/.exec(p);
    return unc ? unc[1].toLowerCase() : "";
  };
  const a = driveOf(src);
  const b = driveOf(dest);
  return Boolean(a && b && a === b);
}

export type DropAction = "move" | "copy";

export interface InAppDragGhost {
  x: number;
  y: number;
  label: string;
  count: number;
  isFolder: boolean;
  /** 悬停在非地址栏的目标（如侧栏/文件夹卡片）时显示的目标名；地址栏由面包屑自带浮窗提示 */
  targetLabel: string | null;
  targetInAddressBar: boolean;
  action: DropAction | null;
}

export interface BeginPointerDragParams {
  clientX: number;
  clientY: number;
  pointerId: number;
  ctrlKey: boolean;
  shiftKey: boolean;
  paths: string[];
  label: string;
  isFolder: boolean;
}

export interface UseInAppFileDragOptions {
  /** 是否允许开启拖拽（灯箱 / 弹窗 / 设置打开时禁用） */
  disabledRef: React.RefObject<boolean>;
  /** 默认拖出窗口到外部程序时的模式 */
  externalDragModeRef: React.RefObject<DropAction>;
  /** 根据指针逻辑坐标返回命中的文件夹路径，以及是否位于地址栏内 */
  hitTestFolder: (
    clientX: number,
    clientY: number,
  ) => { path: string; inAddressBar: boolean; label: string } | null;
  /** 在窗口内松手且命中合法目标时执行移动/复制 */
  onDropInside: (
    validPaths: string[],
    targetFolder: string,
    explicitMode: DropAction | null,
  ) => void;
  /** 指针拖出软件窗口边缘时，无缝移交给 Windows 原生 OLE 拖拽 */
  onHandoffNativeDrag: (
    paths: string[],
    mode: DropAction,
    explicitMode: DropAction | null,
  ) => void;
}

const DRAG_THRESHOLD_PX = 10;
const WINDOW_EXIT_MARGIN_PX = 2;

function normPath(p: string): string {
  return p.replace(/[\\/]+$/, "").toLowerCase();
}

export function filterValidFileDropPaths(paths: string[], dest: string): string[] {
  const targetNorm = normPath(dest);
  return paths.filter((p) => {
    const pNorm = normPath(p);
    if (pNorm === targetNorm) return false;
    if (
      targetNorm.startsWith(`${pNorm}\\`) ||
      targetNorm.startsWith(`${pNorm}/`)
    ) {
      return false;
    }
    if (normPath(getParentDir(p)) === targetNorm) return false;
    return true;
  });
}

function resolveAction(
  validPaths: string[],
  targetFolder: string,
  ctrlKey: boolean,
  shiftKey: boolean,
): { action: DropAction; explicitMode: DropAction | null } {
  if (ctrlKey) return { action: "copy", explicitMode: "copy" };
  if (shiftKey) return { action: "move", explicitMode: "move" };
  const allSameDrive = validPaths.every((p) => isSameDrive(p, targetFolder));
  return { action: allSameDrive ? "move" : "copy", explicitMode: null };
}

/**
 * 窗口内 60fps 指针拖拽 + 拖出窗口自动移交系统原生 OLE 拖拽。
 *
 * 背景：Windows 下 `drag::start_drag`（OLE `DoDragDrop`）会阻塞 Tauri 主线程事件循环，
 * 导致窗口内拖拽期间 `tauri://drag-over` 事件直到松手后才投递，地址栏/侧栏完全没有实时悬停反馈。
 * 窗口内先用纯 DOM 指针事件驱动实时命中、面包屑灰底高亮与浮窗提示；一旦指针拖到窗口边缘外，
 * 再无缝交接给系统原生拖拽，保证拖到桌面 / 资源管理器 / 其他应用同样可用。
 */
export function useInAppFileDrag(options: UseInAppFileDragOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [dropAction, setDropAction] = useState<DropAction | null>(null);
  const [dragGhost, setDragGhost] = useState<InAppDragGhost | null>(null);

  const sessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    ctrlKey: boolean;
    shiftKey: boolean;
    active: boolean;
    paths: string[];
    label: string;
    isFolder: boolean;
    targetPath: string | null;
    targetLabel: string | null;
    targetInAddressBar: boolean;
    action: DropAction | null;
    explicitMode: DropAction | null;
    validPaths: string[];
  } | null>(null);

  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const stopSession = useCallback(() => {
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    sessionRef.current = null;
    setDropTargetPath(null);
    setDropAction(null);
    setDragGhost(null);
    document.body.classList.remove("is-inapp-dragging");
  }, []);

  useEffect(() => {
    return () => {
      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;
      document.body.classList.remove("is-inapp-dragging");
    };
  }, []);

  const beginPointerDrag = useCallback(
    (params: BeginPointerDragParams) => {
      if (optionsRef.current.disabledRef.current) return;
      if (params.paths.length === 0) return;

      stopSession();

      const session = {
        pointerId: params.pointerId,
        startX: params.clientX,
        startY: params.clientY,
        lastX: params.clientX,
        lastY: params.clientY,
        ctrlKey: params.ctrlKey,
        shiftKey: params.shiftKey,
        active: false,
        paths: params.paths,
        label: params.label,
        isFolder: params.isFolder,
        targetPath: null as string | null,
        targetLabel: null as string | null,
        targetInAddressBar: false,
        action: null as DropAction | null,
        explicitMode: null as DropAction | null,
        validPaths: [] as string[],
      };
      sessionRef.current = session;

      const updateHit = (clientX: number, clientY: number) => {
        const hit = optionsRef.current.hitTestFolder(clientX, clientY);
        let nextPath: string | null = null;
        let nextLabel: string | null = null;
        let nextInBar = false;
        let nextAction: DropAction | null = null;
        let nextExplicit: DropAction | null = null;
        let nextValid: string[] = [];

        if (hit) {
          const valid = filterValidFileDropPaths(session.paths, hit.path);
          if (valid.length > 0) {
            const resolved = resolveAction(
              valid,
              hit.path,
              session.ctrlKey,
              session.shiftKey,
            );
            nextPath = hit.path;
            nextLabel = hit.label;
            nextInBar = hit.inAddressBar;
            nextAction = resolved.action;
            nextExplicit = resolved.explicitMode;
            nextValid = valid;
          }
        }

        session.targetPath = nextPath;
        session.targetLabel = nextLabel;
        session.targetInAddressBar = nextInBar;
        session.action = nextAction;
        session.explicitMode = nextExplicit;
        session.validPaths = nextValid;

        setDropTargetPath((prev) => (prev === nextPath ? prev : nextPath));
        setDropAction((prev) => (prev === nextAction ? prev : nextAction));
        setDragGhost({
          x: clientX,
          y: clientY,
          label: session.label,
          count: session.paths.length,
          isFolder: session.isFolder,
          targetLabel: nextLabel,
          targetInAddressBar: nextInBar,
          action: nextAction,
        });
      };

      const suppressNextClick = () => {
        const block = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        window.addEventListener("click", block, true);
        window.setTimeout(() => {
          window.removeEventListener("click", block, true);
        }, 120);
      };

      const onPointerMove = (e: PointerEvent) => {
        if (sessionRef.current !== session || e.pointerId !== session.pointerId) {
          return;
        }
        // 主键已松开（例如在窗口外松手后移回）直接收尾
        if ((e.buttons & 1) === 0) {
          if (session.active) suppressNextClick();
          stopSession();
          return;
        }

        session.lastX = e.clientX;
        session.lastY = e.clientY;
        session.ctrlKey = e.ctrlKey;
        session.shiftKey = e.shiftKey;

        if (!session.active) {
          const dist = Math.hypot(
            e.clientX - session.startX,
            e.clientY - session.startY,
          );
          if (dist < DRAG_THRESHOLD_PX) return;
          session.active = true;
          document.body.classList.add("is-inapp-dragging");
        }

        // 拖出窗口边缘：交接给 Windows 原生 OLE 拖拽，支持拖放到桌面 / 资源管理器 / 其他应用
        if (
          e.clientX <= WINDOW_EXIT_MARGIN_PX ||
          e.clientY <= WINDOW_EXIT_MARGIN_PX ||
          e.clientX >= window.innerWidth - WINDOW_EXIT_MARGIN_PX ||
          e.clientY >= window.innerHeight - WINDOW_EXIT_MARGIN_PX
        ) {
          const paths = session.paths;
          const explicitMode: DropAction | null = session.shiftKey
            ? "move"
            : session.ctrlKey
              ? "copy"
              : null;
          const mode =
            explicitMode ?? optionsRef.current.externalDragModeRef.current;
          suppressNextClick();
          stopSession();
          optionsRef.current.onHandoffNativeDrag(paths, mode, explicitMode);
          return;
        }

        updateHit(e.clientX, e.clientY);
      };

      const onPointerUp = (e: PointerEvent) => {
        if (sessionRef.current !== session || e.pointerId !== session.pointerId) {
          return;
        }
        const wasActive = session.active;
        const targetPath = session.targetPath;
        const validPaths = session.validPaths;
        const explicitMode = session.explicitMode;
        stopSession();
        if (wasActive) {
          suppressNextClick();
          if (targetPath && validPaths.length > 0) {
            optionsRef.current.onDropInside(validPaths, targetPath, explicitMode);
          }
        }
      };

      const onKeyChange = (e: KeyboardEvent) => {
        if (sessionRef.current !== session || !session.active) return;
        if (e.key === "Escape") {
          e.preventDefault();
          suppressNextClick();
          stopSession();
          return;
        }
        if (e.key === "Control" || e.key === "Shift") {
          session.ctrlKey = e.ctrlKey;
          session.shiftKey = e.shiftKey;
          updateHit(session.lastX, session.lastY);
        }
      };

      const onWindowBlur = () => {
        if (sessionRef.current === session) {
          stopSession();
        }
      };

      window.addEventListener("pointermove", onPointerMove, true);
      window.addEventListener("pointerup", onPointerUp, true);
      window.addEventListener("pointercancel", onPointerUp, true);
      window.addEventListener("keydown", onKeyChange, true);
      window.addEventListener("keyup", onKeyChange, true);
      window.addEventListener("blur", onWindowBlur);

      cleanupListenersRef.current = () => {
        window.removeEventListener("pointermove", onPointerMove, true);
        window.removeEventListener("pointerup", onPointerUp, true);
        window.removeEventListener("pointercancel", onPointerUp, true);
        window.removeEventListener("keydown", onKeyChange, true);
        window.removeEventListener("keyup", onKeyChange, true);
        window.removeEventListener("blur", onWindowBlur);
      };
    },
    [stopSession],
  );

  return {
    inAppDropTargetPath: dropTargetPath,
    inAppDropAction: dropAction,
    dragGhost,
    beginPointerDrag,
  };
}
