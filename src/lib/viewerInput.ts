import type { MessageKey } from "./i18n";

/** 三套互相独立的输入配置。 */
export type InputContext = "explorer" | "video" | "image";

export const INPUT_CONTEXTS: Array<{
  id: InputContext;
  labelKey: MessageKey;
}> = [
  { id: "explorer", labelKey: "settings.inputContext.explorer" },
  { id: "video", labelKey: "settings.inputContext.video" },
  { id: "image", labelKey: "settings.inputContext.image" },
];

export function isInputContext(value: unknown): value is InputContext {
  return value === "explorer" || value === "video" || value === "image";
}

/** 可绑定的动作。 */
export type ViewerCommand =
  | "none"
  | "next"
  | "prev"
  | "next10"
  | "prev10"
  | "zoomIn"
  | "zoomOut"
  | "toggleFit"
  | "smartWheel"
  | "fit"
  | "actual"
  | "rotate"
  | "info"
  | "slideshow"
  | "delete"
  | "close"
  | "maximize"
  | "playPause"
  | "seekBack"
  | "seekForward"
  | "volumeUp"
  | "volumeDown"
  | "open"
  | "select"
  | "rename"
  | "refresh"
  | "up"
  | "back"
  | "forward"
  | "newTab"
  | "closeTab"
  | "contextMenu"
  | "scroll";

export interface ViewerCommandMeta {
  id: ViewerCommand;
  labelKey: MessageKey;
  descKey: MessageKey;
  /** 旧版指令代码仅用于导出/调试，界面不再展示。 */
  code: string;
  contexts: InputContext[];
}

export const VIEWER_COMMANDS: ViewerCommandMeta[] = [
  { id: "next", labelKey: "viewer.cmd.next", descKey: "viewer.cmd.nextDesc", code: "CMD_PAGE_NEXT", contexts: ["image", "video"] },
  { id: "prev", labelKey: "viewer.cmd.prev", descKey: "viewer.cmd.prevDesc", code: "CMD_PAGE_PREV", contexts: ["image", "video"] },
  { id: "next10", labelKey: "viewer.cmd.next10", descKey: "viewer.cmd.next10Desc", code: "CMD_PAGE_NEXT10", contexts: ["image"] },
  { id: "prev10", labelKey: "viewer.cmd.prev10", descKey: "viewer.cmd.prev10Desc", code: "CMD_PAGE_PREV10", contexts: ["image"] },
  { id: "zoomIn", labelKey: "viewer.cmd.zoomIn", descKey: "viewer.cmd.zoomInDesc", code: "CMD_ZOOM_IN", contexts: ["image", "video"] },
  { id: "zoomOut", labelKey: "viewer.cmd.zoomOut", descKey: "viewer.cmd.zoomOutDesc", code: "CMD_ZOOM_OUT", contexts: ["image", "video"] },
  { id: "toggleFit", labelKey: "viewer.cmd.toggleFit", descKey: "viewer.cmd.toggleFitDesc", code: "CMD_ZOOM_TOGGLE", contexts: ["image"] },
  { id: "smartWheel", labelKey: "viewer.cmd.smartWheel", descKey: "viewer.cmd.smartWheelDesc", code: "CMD_SMART_WHEEL", contexts: ["image"] },
  { id: "fit", labelKey: "viewer.cmd.fit", descKey: "viewer.cmd.fitDesc", code: "CMD_ZOOM_FIT", contexts: ["image", "video"] },
  { id: "actual", labelKey: "viewer.cmd.actual", descKey: "viewer.cmd.actualDesc", code: "CMD_ZOOM_ACTUAL", contexts: ["image"] },
  { id: "rotate", labelKey: "viewer.cmd.rotate", descKey: "viewer.cmd.rotateDesc", code: "CMD_ROTATE_CW", contexts: ["image"] },
  { id: "info", labelKey: "viewer.cmd.info", descKey: "viewer.cmd.infoDesc", code: "CMD_INFO_TOGGLE", contexts: ["image", "video"] },
  { id: "slideshow", labelKey: "viewer.cmd.slideshow", descKey: "viewer.cmd.slideshowDesc", code: "CMD_SLIDESHOW", contexts: ["image"] },
  { id: "delete", labelKey: "viewer.cmd.delete", descKey: "viewer.cmd.deleteDesc", code: "CMD_DELETE", contexts: ["image", "video", "explorer"] },
  { id: "close", labelKey: "viewer.cmd.close", descKey: "viewer.cmd.closeDesc", code: "CMD_CLOSE", contexts: ["image", "video"] },
  { id: "maximize", labelKey: "viewer.cmd.maximize", descKey: "viewer.cmd.maximizeDesc", code: "CMD_WINDOW_MAXIMIZE", contexts: ["image", "video"] },
  { id: "playPause", labelKey: "viewer.cmd.playPause", descKey: "viewer.cmd.playPauseDesc", code: "CMD_PLAY_TOGGLE", contexts: ["video"] },
  { id: "seekBack", labelKey: "viewer.cmd.seekBack", descKey: "viewer.cmd.seekBackDesc", code: "CMD_SEEK_BACK", contexts: ["video"] },
  { id: "seekForward", labelKey: "viewer.cmd.seekForward", descKey: "viewer.cmd.seekForwardDesc", code: "CMD_SEEK_FORWARD", contexts: ["video"] },
  { id: "volumeUp", labelKey: "viewer.cmd.volumeUp", descKey: "viewer.cmd.volumeUpDesc", code: "CMD_VOLUME_UP", contexts: ["video"] },
  { id: "volumeDown", labelKey: "viewer.cmd.volumeDown", descKey: "viewer.cmd.volumeDownDesc", code: "CMD_VOLUME_DOWN", contexts: ["video"] },
  { id: "open", labelKey: "viewer.cmd.open", descKey: "viewer.cmd.openDesc", code: "CMD_OPEN", contexts: ["explorer"] },
  { id: "select", labelKey: "viewer.cmd.select", descKey: "viewer.cmd.selectDesc", code: "CMD_SELECT", contexts: ["explorer"] },
  { id: "rename", labelKey: "viewer.cmd.rename", descKey: "viewer.cmd.renameDesc", code: "CMD_RENAME", contexts: ["explorer"] },
  { id: "refresh", labelKey: "viewer.cmd.refresh", descKey: "viewer.cmd.refreshDesc", code: "CMD_REFRESH", contexts: ["explorer"] },
  { id: "up", labelKey: "viewer.cmd.up", descKey: "viewer.cmd.upDesc", code: "CMD_UP", contexts: ["explorer"] },
  { id: "back", labelKey: "viewer.cmd.back", descKey: "viewer.cmd.backDesc", code: "CMD_BACK", contexts: ["explorer"] },
  { id: "forward", labelKey: "viewer.cmd.forward", descKey: "viewer.cmd.forwardDesc", code: "CMD_FORWARD", contexts: ["explorer"] },
  { id: "newTab", labelKey: "viewer.cmd.newTab", descKey: "viewer.cmd.newTabDesc", code: "CMD_NEW_TAB", contexts: ["explorer"] },
  { id: "closeTab", labelKey: "viewer.cmd.closeTab", descKey: "viewer.cmd.closeTabDesc", code: "CMD_CLOSE_TAB", contexts: ["explorer"] },
  { id: "contextMenu", labelKey: "viewer.cmd.contextMenu", descKey: "viewer.cmd.contextMenuDesc", code: "CMD_CONTEXT_MENU", contexts: ["explorer", "video", "image"] },
  { id: "scroll", labelKey: "viewer.cmd.scroll", descKey: "viewer.cmd.scrollDesc", code: "CMD_SCROLL", contexts: ["explorer"] },
  { id: "none", labelKey: "viewer.cmd.none", descKey: "viewer.cmd.noneDesc", code: "CMD_NONE", contexts: ["explorer", "video", "image"] },
];

export function commandsForContext(context: InputContext): ViewerCommandMeta[] {
  return VIEWER_COMMANDS.filter((item) => item.contexts.includes(context));
}

export function viewerCommandMeta(command: ViewerCommand): ViewerCommandMeta {
  return (
    VIEWER_COMMANDS.find((item) => item.id === command) ??
    VIEWER_COMMANDS[VIEWER_COMMANDS.length - 1]
  );
}

export interface ViewerKeyBinding {
  id: string;
  /** KeyboardEvent.code，例如 ArrowRight / KeyR / Numpad6 */
  code: string;
  command: ViewerCommand;
  enabled: boolean;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
}

export type ViewerMouseControl =
  | "left"
  | "double"
  | "middle"
  | "right"
  | "wheelUp"
  | "wheelDown";

export interface ViewerMouseBinding {
  control: ViewerMouseControl;
  command: ViewerCommand;
  enabled: boolean;
}

export const VIEWER_MOUSE_CONTROLS: Array<{
  id: ViewerMouseControl;
  labelKey: MessageKey;
}> = [
  { id: "left", labelKey: "viewer.mouse.left" },
  { id: "double", labelKey: "viewer.mouse.double" },
  { id: "middle", labelKey: "viewer.mouse.middle" },
  { id: "right", labelKey: "viewer.mouse.right" },
  { id: "wheelUp", labelKey: "viewer.mouse.wheelUp" },
  { id: "wheelDown", labelKey: "viewer.mouse.wheelDown" },
];

export const DEFAULT_IMAGE_KEY_BINDINGS: ViewerKeyBinding[] = [
  { id: "key-next", code: "ArrowRight", command: "next", enabled: true },
  { id: "key-prev", code: "ArrowLeft", command: "prev", enabled: true },
  { id: "key-next10", code: "Numpad6", command: "next10", enabled: true },
  { id: "key-prev10", code: "Numpad4", command: "prev10", enabled: true },
  { id: "key-zoom-in", code: "ArrowUp", command: "zoomIn", enabled: true },
  { id: "key-zoom-out", code: "ArrowDown", command: "zoomOut", enabled: true },
  { id: "key-rotate", code: "KeyR", command: "rotate", enabled: true },
  { id: "key-fit", code: "Digit0", command: "fit", enabled: true },
  { id: "key-actual", code: "Digit1", command: "actual", enabled: true },
  { id: "key-info", code: "Tab", command: "info", enabled: true },
  { id: "key-slideshow", code: "Space", command: "slideshow", enabled: true },
  { id: "key-delete", code: "Delete", command: "delete", enabled: true },
  { id: "key-close", code: "Escape", command: "close", enabled: true },
];

export const DEFAULT_VIDEO_KEY_BINDINGS: ViewerKeyBinding[] = [
  { id: "video-play", code: "Space", command: "playPause", enabled: true },
  { id: "video-back", code: "ArrowLeft", command: "seekBack", enabled: true },
  { id: "video-forward", code: "ArrowRight", command: "seekForward", enabled: true },
  { id: "video-volume-up", code: "ArrowUp", command: "volumeUp", enabled: true },
  { id: "video-volume-down", code: "ArrowDown", command: "volumeDown", enabled: true },
  { id: "video-fit", code: "Digit0", command: "fit", enabled: true },
  { id: "video-info", code: "Tab", command: "info", enabled: true },
  { id: "video-delete", code: "Delete", command: "delete", enabled: true },
  { id: "video-close", code: "Escape", command: "close", enabled: true },
];

export const DEFAULT_EXPLORER_KEY_BINDINGS: ViewerKeyBinding[] = [
  { id: "explorer-open", code: "Enter", command: "open", enabled: true },
  { id: "explorer-rename", code: "F2", command: "rename", enabled: true },
  { id: "explorer-delete", code: "Delete", command: "delete", enabled: true },
  { id: "explorer-up", code: "Backspace", command: "up", enabled: true },
  { id: "explorer-refresh", code: "F5", command: "refresh", enabled: true },
  { id: "explorer-back", code: "ArrowLeft", command: "back", enabled: true, alt: true },
  { id: "explorer-forward", code: "ArrowRight", command: "forward", enabled: true, alt: true },
  { id: "explorer-new-tab", code: "KeyT", command: "newTab", enabled: true, ctrl: true },
  { id: "explorer-close-tab", code: "KeyW", command: "closeTab", enabled: true, ctrl: true },
];

export const DEFAULT_IMAGE_MOUSE_BINDINGS: ViewerMouseBinding[] = [
  { control: "left", command: "none", enabled: true },
  { control: "double", command: "toggleFit", enabled: true },
  { control: "middle", command: "none", enabled: true },
  { control: "right", command: "contextMenu", enabled: true },
  { control: "wheelUp", command: "smartWheel", enabled: true },
  { control: "wheelDown", command: "smartWheel", enabled: true },
];

export const DEFAULT_VIDEO_MOUSE_BINDINGS: ViewerMouseBinding[] = [
  { control: "left", command: "playPause", enabled: true },
  { control: "double", command: "maximize", enabled: true },
  { control: "middle", command: "none", enabled: true },
  { control: "right", command: "contextMenu", enabled: true },
  { control: "wheelUp", command: "zoomIn", enabled: true },
  { control: "wheelDown", command: "zoomOut", enabled: true },
];

export const DEFAULT_EXPLORER_MOUSE_BINDINGS: ViewerMouseBinding[] = [
  { control: "left", command: "none", enabled: false },
  { control: "double", command: "open", enabled: true },
  { control: "middle", command: "newTab", enabled: true },
  { control: "right", command: "contextMenu", enabled: true },
  { control: "wheelUp", command: "scroll", enabled: true },
  { control: "wheelDown", command: "scroll", enabled: true },
];

export function defaultKeyBindings(context: InputContext): ViewerKeyBinding[] {
  const rows =
    context === "explorer"
      ? DEFAULT_EXPLORER_KEY_BINDINGS
      : context === "video"
        ? DEFAULT_VIDEO_KEY_BINDINGS
        : DEFAULT_IMAGE_KEY_BINDINGS;
  return rows.map((row) => ({ ...row }));
}

export function defaultMouseBindings(context: InputContext): ViewerMouseBinding[] {
  const rows =
    context === "explorer"
      ? DEFAULT_EXPLORER_MOUSE_BINDINGS
      : context === "video"
        ? DEFAULT_VIDEO_MOUSE_BINDINGS
        : DEFAULT_IMAGE_MOUSE_BINDINGS;
  return rows.map((row) => ({ ...row }));
}

const KEY_STORAGE: Record<InputContext, string> = {
  image: "folio.viewer.keybindings",
  video: "folio.viewer.keybindings.video",
  explorer: "folio.viewer.keybindings.explorer",
};
const MOUSE_STORAGE: Record<InputContext, string> = {
  image: "folio.viewer.mousebindings",
  video: "folio.viewer.mousebindings.video",
  explorer: "folio.viewer.mousebindings.explorer",
};
export const VIEWER_INPUT_CHANGED_EVENT = "folio-viewer-input-changed";

const COMMAND_IDS = new Set(VIEWER_COMMANDS.map((item) => item.id));
const MOUSE_CONTROL_IDS = new Set(VIEWER_MOUSE_CONTROLS.map((item) => item.id));

function isCommand(value: unknown): value is ViewerCommand {
  return typeof value === "string" && COMMAND_IDS.has(value as ViewerCommand);
}

function readRawValue(key: string): string | null {
  try {
    const raw = localStorage.getItem(key);
    return raw && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

function parseRawJson(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function notifyChanged(): void {
  try {
    window.dispatchEvent(new Event(VIEWER_INPUT_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 缓存结构：同时保存 localStorage 原始字符串与解析结果。
 * 命中时只需比较字符串（一次 getItem），无需 JSON.parse，
 * 且即使外部直接改写 localStorage 也不会读到过期数据。
 */
interface ViewerInputCacheEntry<T> {
  raw: string | null;
  parsed: T;
}

const keyBindingsCache = new Map<InputContext, ViewerInputCacheEntry<ViewerKeyBinding[]>>();
const mouseBindingsCache = new Map<
  InputContext,
  ViewerInputCacheEntry<ViewerMouseBinding[]>
>();

/**
 * v1 的默认表把大部分内置快捷键与鼠标动作写成了「未启用 / 无操作」，
 * 设置页里既看不到真实默认值，改了下拉框也因为复选框未勾选而完全不生效。
 * v2 修正默认表，并一次性迁移老数据。
 */
const INPUT_SCHEMA_KEY = "folio.viewer.inputSchemaVersion";
const INPUT_SCHEMA_VERSION = "2";
let inputSchemaChecked = false;

function markInputSchemaCurrent(): void {
  try {
    if (localStorage.getItem(INPUT_SCHEMA_KEY) !== INPUT_SCHEMA_VERSION) {
      localStorage.setItem(INPUT_SCHEMA_KEY, INPUT_SCHEMA_VERSION);
    }
  } catch {
    // ignore
  }
}

/** 清空内存缓存（测试或需要强制重读 localStorage 时使用）。 */
export function clearViewerInputCache(): void {
  keyBindingsCache.clear();
  mouseBindingsCache.clear();
  inputSchemaChecked = false;
}

function keyComboId(row: ViewerKeyBinding): string {
  return [
    row.code,
    Boolean(row.ctrl),
    Boolean(row.shift),
    Boolean(row.alt),
    Boolean(row.meta),
  ].join("|");
}

/**
 * v1 → v2 鼠标绑定迁移：
 * - 用户改过动作但没勾选复选框（enabled=false && command!=="none"）→ 直接启用，救回用户的修改；
 * - 仍是占位状态（enabled=false && command==="none"）→ 升级成 v2 的真实默认动作。
 */
function migrateMouseRowsV2(context: InputContext): void {
  const raw = readRawValue(MOUSE_STORAGE[context]);
  if (raw === null) return;
  const parsed = parseRawJson(raw);
  if (!Array.isArray(parsed)) return;
  const allowed = new Set(commandsForContext(context).map((item) => item.id));
  const saved = new Map<ViewerMouseControl, ViewerMouseBinding>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (
      typeof row.control !== "string" ||
      !MOUSE_CONTROL_IDS.has(row.control as ViewerMouseControl) ||
      !isCommand(row.command) ||
      !allowed.has(row.command)
    ) {
      continue;
    }
    saved.set(row.control as ViewerMouseControl, {
      control: row.control as ViewerMouseControl,
      command: row.command,
      enabled: row.enabled !== false,
    });
  }
  const next = defaultMouseBindings(context).map((fallback) => {
    const row = saved.get(fallback.control);
    if (!row) return { ...fallback };
    if (row.enabled) return row;
    if (row.command !== "none") return { ...row, enabled: true };
    return { ...fallback };
  });
  try {
    localStorage.setItem(MOUSE_STORAGE[context], JSON.stringify(next));
  } catch {
    // ignore
  }
}

/** v1 → v2 键盘绑定迁移：保留用户已有行，只补上不冲突的新默认快捷键。 */
function migrateKeyRowsV2(context: InputContext): void {
  const raw = readRawValue(KEY_STORAGE[context]);
  if (raw === null) return;
  const parsed = parseRawJson(raw);
  if (!Array.isArray(parsed)) return;
  const allowed = new Set(commandsForContext(context).map((item) => item.id));
  const rows: ViewerKeyBinding[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || !isCommand(row.command)) continue;
    if (!allowed.has(row.command)) continue;
    rows.push({
      id: row.id,
      code: typeof row.code === "string" ? row.code : "",
      command: row.command,
      enabled: row.enabled !== false,
      ctrl: Boolean(row.ctrl),
      shift: Boolean(row.shift),
      alt: Boolean(row.alt),
      meta: Boolean(row.meta),
    });
  }
  if (rows.length === 0) return;
  const seenIds = new Set(rows.map((row) => row.id));
  const seenCombos = new Set(rows.map(keyComboId));
  for (const fallback of defaultKeyBindings(context)) {
    if (seenIds.has(fallback.id)) continue;
    const combo = keyComboId(fallback);
    if (seenCombos.has(combo)) continue;
    rows.push({ ...fallback });
    seenIds.add(fallback.id);
    seenCombos.add(combo);
  }
  try {
    localStorage.setItem(KEY_STORAGE[context], JSON.stringify(rows));
  } catch {
    // ignore
  }
}

function migrateInputSchemaV2(): void {
  let version: string | null = null;
  try {
    version = localStorage.getItem(INPUT_SCHEMA_KEY);
  } catch {
    return;
  }
  if (version === INPUT_SCHEMA_VERSION) return;
  const legacyKeys = [
    ...Object.values(KEY_STORAGE),
    ...Object.values(MOUSE_STORAGE),
  ];
  // 全新安装（localStorage 完全为空）不做任何写入。
  if (!legacyKeys.some((key) => readRawValue(key) !== null)) return;
  for (const context of ["image", "video"] as const) {
    migrateMouseRowsV2(context);
    migrateKeyRowsV2(context);
  }
  markInputSchemaCurrent();
}

function ensureInputSchema(): void {
  if (inputSchemaChecked) return;
  inputSchemaChecked = true;
  migrateInputSchemaV2();
}

function sanitizeKeyRows(
  value: unknown,
  context: InputContext,
): ViewerKeyBinding[] {
  if (!Array.isArray(value)) return defaultKeyBindings(context);
  const allowed = new Set(commandsForContext(context).map((item) => item.id));
  const rows: ViewerKeyBinding[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || !isCommand(row.command)) continue;
    if (!allowed.has(row.command)) continue;
    rows.push({
      id: row.id,
      code: typeof row.code === "string" ? row.code : "",
      command: row.command,
      enabled: row.enabled !== false,
      ctrl: Boolean(row.ctrl),
      shift: Boolean(row.shift),
      alt: Boolean(row.alt),
      meta: Boolean(row.meta),
    });
  }
  return rows.length > 0 ? rows : defaultKeyBindings(context);
}

function sanitizeMouseRows(
  value: unknown,
  context: InputContext,
): ViewerMouseBinding[] {
  if (!Array.isArray(value)) return defaultMouseBindings(context);
  const allowed = new Set(commandsForContext(context).map((item) => item.id));
  const byControl = new Map<ViewerMouseControl, ViewerMouseBinding>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (
      typeof row.control !== "string" ||
      !MOUSE_CONTROL_IDS.has(row.control as ViewerMouseControl) ||
      !isCommand(row.command) ||
      !allowed.has(row.command)
    ) {
      continue;
    }
    byControl.set(row.control as ViewerMouseControl, {
      control: row.control as ViewerMouseControl,
      command: row.command,
      enabled: row.enabled !== false,
    });
  }
  return defaultMouseBindings(context).map(
    (fallback) => byControl.get(fallback.control) ?? { ...fallback },
  );
}

export function loadViewerKeyBindings(
  context: InputContext = "image",
): ViewerKeyBinding[] {
  ensureInputSchema();
  const raw = readRawValue(KEY_STORAGE[context]);
  const cached = keyBindingsCache.get(context);
  if (cached && cached.raw === raw) return cached.parsed.map((row) => ({ ...row }));
  const parsed = sanitizeKeyRows(parseRawJson(raw), context);
  keyBindingsCache.set(context, { raw, parsed });
  return parsed.map((row) => ({ ...row }));
}

export function saveViewerKeyBindings(
  bindings: ViewerKeyBinding[],
  context: InputContext = "image",
): void {
  const raw = JSON.stringify(bindings);
  let stored = false;
  try {
    localStorage.setItem(KEY_STORAGE[context], raw);
    stored = true;
  } catch {
    // ignore
  }
  if (stored) {
    keyBindingsCache.set(context, { raw, parsed: sanitizeKeyRows(bindings, context) });
    markInputSchemaCurrent();
  } else {
    keyBindingsCache.delete(context);
  }
  notifyChanged();
}

export function loadViewerMouseBindings(
  context: InputContext = "image",
): ViewerMouseBinding[] {
  ensureInputSchema();
  const raw = readRawValue(MOUSE_STORAGE[context]);
  const cached = mouseBindingsCache.get(context);
  if (cached && cached.raw === raw) return cached.parsed.map((row) => ({ ...row }));
  const parsed = sanitizeMouseRows(parseRawJson(raw), context);
  mouseBindingsCache.set(context, { raw, parsed });
  return parsed.map((row) => ({ ...row }));
}

export function saveViewerMouseBindings(
  bindings: ViewerMouseBinding[],
  context: InputContext = "image",
): void {
  const raw = JSON.stringify(bindings);
  let stored = false;
  try {
    localStorage.setItem(MOUSE_STORAGE[context], raw);
    stored = true;
  } catch {
    // ignore
  }
  if (stored) {
    mouseBindingsCache.set(context, { raw, parsed: sanitizeMouseRows(bindings, context) });
    markInputSchemaCurrent();
  } else {
    mouseBindingsCache.delete(context);
  }
  notifyChanged();
}

/** 三个场景的完整输入绑定备份（与设置备份文件一起序列化）。 */
export interface ViewerInputBackup {
  keys: Record<InputContext, ViewerKeyBinding[]>;
  mouse: Record<InputContext, ViewerMouseBinding[]>;
}

/** 把任意来源的数据校验成合法备份；完全无法识别时返回 undefined。 */
export function sanitizeViewerInputBackup(
  value: unknown,
): ViewerInputBackup | undefined {
  if (!isPlainRecord(value)) return undefined;
  const keysRaw = value.keys;
  const mouseRaw = value.mouse;
  const hasKeys = isPlainRecord(keysRaw);
  const hasMouse = isPlainRecord(mouseRaw);
  if (!hasKeys && !hasMouse) return undefined;
  const keysRecord = hasKeys ? (keysRaw as Record<string, unknown>) : {};
  const mouseRecord = hasMouse ? (mouseRaw as Record<string, unknown>) : {};
  const keys = {} as Record<InputContext, ViewerKeyBinding[]>;
  const mouse = {} as Record<InputContext, ViewerMouseBinding[]>;
  for (const { id } of INPUT_CONTEXTS) {
    keys[id] = sanitizeKeyRows(keysRecord[id], id);
    mouse[id] = sanitizeMouseRows(mouseRecord[id], id);
  }
  return { keys, mouse };
}

/** 导出当前三个场景的全部绑定（深拷贝，外部修改不会污染缓存）。 */
export function exportAllViewerInputBindings(): ViewerInputBackup {
  const keys = {} as Record<InputContext, ViewerKeyBinding[]>;
  const mouse = {} as Record<InputContext, ViewerMouseBinding[]>;
  for (const { id } of INPUT_CONTEXTS) {
    keys[id] = loadViewerKeyBindings(id);
    mouse[id] = loadViewerMouseBindings(id);
  }
  return { keys, mouse };
}

/** 写入三个场景的全部绑定，仅触发一次变更事件。 */
export function importAllViewerInputBindings(backup: ViewerInputBackup): void {
  for (const { id } of INPUT_CONTEXTS) {
    const keyRows = backup.keys?.[id] ?? defaultKeyBindings(id);
    const mouseRows = backup.mouse?.[id] ?? defaultMouseBindings(id);
    const keyRaw = JSON.stringify(keyRows);
    const mouseRaw = JSON.stringify(mouseRows);
    let keyStored = false;
    let mouseStored = false;
    try {
      localStorage.setItem(KEY_STORAGE[id], keyRaw);
      keyStored = true;
    } catch {
      // ignore
    }
    try {
      localStorage.setItem(MOUSE_STORAGE[id], mouseRaw);
      mouseStored = true;
    } catch {
      // ignore
    }
    if (keyStored) {
      keyBindingsCache.set(id, { raw: keyRaw, parsed: sanitizeKeyRows(keyRows, id) });
    } else {
      keyBindingsCache.delete(id);
    }
    if (mouseStored) {
      mouseBindingsCache.set(id, {
        raw: mouseRaw,
        parsed: sanitizeMouseRows(mouseRows, id),
      });
    } else {
      mouseBindingsCache.delete(id);
    }
  }
  markInputSchemaCurrent();
  notifyChanged();
}

/** 清空三个场景的全部自定义绑定，恢复默认值，仅触发一次变更事件。 */
export function resetAllViewerInputBindings(): void {
  for (const { id } of INPUT_CONTEXTS) {
    try {
      localStorage.removeItem(KEY_STORAGE[id]);
      localStorage.removeItem(MOUSE_STORAGE[id]);
    } catch {
      // ignore
    }
    keyBindingsCache.set(id, { raw: null, parsed: defaultKeyBindings(id) });
    mouseBindingsCache.set(id, { raw: null, parsed: defaultMouseBindings(id) });
  }
  notifyChanged();
}

export function viewerBindingKeyLabel(binding: ViewerKeyBinding): string {
  return [
    binding.ctrl ? "Ctrl" : "",
    binding.shift ? "Shift" : "",
    binding.alt ? "Alt" : "",
    binding.meta ? "Win" : "",
    formatViewerKey(binding.code),
  ]
    .filter(Boolean)
    .join(" + ");
}

export function keyEventMatchesBinding(
  event: KeyboardEvent,
  binding: ViewerKeyBinding,
): boolean {
  return (
    binding.code === event.code &&
    Boolean(binding.ctrl) === event.ctrlKey &&
    Boolean(binding.shift) === event.shiftKey &&
    Boolean(binding.alt) === event.altKey &&
    Boolean(binding.meta) === event.metaKey
  );
}

export function findKeyBindingForEvent(
  bindings: ViewerKeyBinding[],
  event: KeyboardEvent,
): ViewerKeyBinding | undefined {
  return bindings.find((binding) => keyEventMatchesBinding(event, binding));
}

/** 某场景下该按键是否是某个默认快捷键（用于改键后抑制旧键位）。 */
export function defaultBindingForEvent(
  context: InputContext,
  event: KeyboardEvent,
): ViewerKeyBinding | undefined {
  // 直接查常量数组，避免每次按键都克隆一份默认绑定
  const rows =
    context === "explorer"
      ? DEFAULT_EXPLORER_KEY_BINDINGS
      : context === "video"
        ? DEFAULT_VIDEO_KEY_BINDINGS
        : DEFAULT_IMAGE_KEY_BINDINGS;
  const found = rows.find((binding) => keyEventMatchesBinding(event, binding));
  return found ? { ...found } : undefined;
}

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  Space: "Space",
  Escape: "Esc",
  Backspace: "Backspace",
  Delete: "Del",
  Enter: "Enter",
  Home: "Home",
  End: "End",
  PageUp: "Page Up",
  PageDown: "Page Down",
  Numpad4: "Num 4",
  Numpad6: "Num 6",
  Numpad8: "Num 8",
  Numpad2: "Num 2",
};

export function formatViewerKey(code: string): string {
  if (!code) return "—";
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return `Num ${code.slice(6)}`;
  return code;
}
