import { useEffect, useState } from "react";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { useI18n } from "../lib/i18n";
import {
  commandsForContext,
  defaultKeyBindings,
  defaultMouseBindings,
  formatViewerKey,
  INPUT_CONTEXTS,
  loadViewerKeyBindings,
  loadViewerMouseBindings,
  saveViewerKeyBindings,
  saveViewerMouseBindings,
  VIEWER_INPUT_CHANGED_EVENT,
  VIEWER_MOUSE_CONTROLS,
  viewerBindingKeyLabel,
  viewerCommandMeta,
  type InputContext,
  type ViewerCommand,
  type ViewerKeyBinding,
  type ViewerMouseBinding,
} from "../lib/viewerInput";

const MODIFIER_CODES = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

function preferredCommand(context: InputContext): ViewerCommand {
  if (context === "explorer") return "open";
  if (context === "video") return "playPause";
  return "next";
}

function ContextTabs(props: {
  value: InputContext;
  onChange: (value: InputContext) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="vinput-context-tabs" role="tablist">
      {INPUT_CONTEXTS.map((context) => (
        <button
          key={context.id}
          type="button"
          role="tab"
          aria-selected={props.value === context.id}
          className={props.value === context.id ? "active" : ""}
          onClick={() => props.onChange(context.id)}
        >
          {t(context.labelKey)}
        </button>
      ))}
    </div>
  );
}

/** 设置 → 键盘：按资源管理器 / 视频 / 图片三套独立映射。 */
export function ViewerKeyboardSettings() {
  const { t } = useI18n();
  const [context, setContext] = useState<InputContext>("image");
  return (
    <div className="settings-group">
      <div className="setting-block-head">
        <div className="setting-label">{t("settings.keyboard.title")}</div>
        <div className="setting-desc">{t("settings.keyboard.desc")}</div>
      </div>
      <ContextTabs value={context} onChange={setContext} />
      <KeyboardProfile key={context} context={context} />
    </div>
  );
}

function KeyboardProfile(props: { context: InputContext }) {
  const { t } = useI18n();
  const commands = commandsForContext(props.context);
  const [bindings, setBindings] = useState<ViewerKeyBinding[]>(() =>
    loadViewerKeyBindings(props.context),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [capturingId, setCapturingId] = useState<string | null>(null);

  const commit = (next: ViewerKeyBinding[]) => {
    setBindings(next);
    saveViewerKeyBindings(next, props.context);
  };

  // 外部重置 / 导入备份后同步刷新表格，避免界面显示过期数据。
  useEffect(() => {
    const sync = () => setBindings(loadViewerKeyBindings(props.context));
    window.addEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
    return () => window.removeEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
  }, [props.context]);

  const resetContext = () => {
    const next = defaultKeyBindings(props.context);
    setBindings(next);
    saveViewerKeyBindings(next, props.context);
    setSelectedId(null);
    setCapturingId(null);
  };

  useEffect(() => {
    if (!capturingId) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturingId(null);
        return;
      }
      if (MODIFIER_CODES.has(event.code)) return;
      const code = event.code;
      const mods = {
        ctrl: event.ctrlKey,
        shift: event.shiftKey,
        alt: event.altKey,
        meta: event.metaKey,
      };
      commit(
        bindings.map((row) => {
          if (row.id === capturingId) return { ...row, code, ...mods, enabled: true };
          const sameKey =
            row.code === code &&
            Boolean(row.ctrl) === mods.ctrl &&
            Boolean(row.shift) === mods.shift &&
            Boolean(row.alt) === mods.alt &&
            Boolean(row.meta) === mods.meta;
          return sameKey ? { ...row, code: "" } : row;
        }),
      );
      setCapturingId(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [bindings, capturingId]);

  const update = (id: string, patch: Partial<ViewerKeyBinding>) => {
    commit(bindings.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const selected = selectedId
    ? bindings.find((row) => row.id === selectedId)
    : undefined;

  const addBinding = () => {
    const id = `key-custom-${Date.now()}`;
    const next = [
      ...bindings,
      {
        id,
        code: "",
        command: preferredCommand(props.context),
        enabled: true,
      },
    ];
    commit(next);
    setSelectedId(id);
    setCapturingId(id);
  };

  const deleteSelected = () => {
    if (!selected || bindings.length <= 1) return;
    commit(bindings.filter((row) => row.id !== selected.id));
    setSelectedId(null);
  };

  return (
    <>
      <div className="vinput-layout">
        <div className="vinput-table-wrap">
          <table className="vinput-table">
            <thead>
              <tr>
                <th>{t("settings.keyboard.enable")}</th>
                <th>{t("settings.keyboard.shortcut")}</th>
                <th>{t("settings.keyboard.action")}</th>
                <th>{t("settings.keyboard.description")}</th>
              </tr>
            </thead>
            <tbody>
              {bindings.map((row) => {
                const meta = viewerCommandMeta(row.command);
                return (
                  <tr
                    key={row.id}
                    className={row.id === selectedId ? "selected" : ""}
                    onClick={() => setSelectedId(row.id)}
                  >
                    <td>
                      <input
                        type="checkbox"
                        checked={row.enabled}
                        onChange={(event) =>
                          update(row.id, { enabled: event.target.checked })
                        }
                        onClick={(event) => event.stopPropagation()}
                        aria-label={t("settings.keyboard.enable")}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`vinput-key ${capturingId === row.id ? "capturing" : ""}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedId(row.id);
                          setCapturingId(row.id);
                        }}
                        title={t("settings.keyboard.captureTitle")}
                      >
                        {capturingId === row.id
                          ? t("settings.keyboard.pressKey")
                          : viewerBindingKeyLabel(row)}
                      </button>
                    </td>
                    <td>
                      <select
                        className="vinput-command-select"
                        value={row.command}
                        onChange={(event) =>
                          update(row.id, {
                            command: event.target.value as ViewerCommand,
                          })
                        }
                        onClick={(event) => event.stopPropagation()}
                        aria-label={t("settings.keyboard.action")}
                      >
                        {commands.map((command) => (
                          <option key={command.id} value={command.id}>
                            {t(command.labelKey)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>{t(meta.descKey)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="vinput-actions">
          <button type="button" className="vinput-action" onClick={addBinding}>
            <Plus size={13} />
            {t("settings.keyboard.add")}
          </button>
          <button
            type="button"
            className="vinput-action"
            disabled={!selected || Boolean(capturingId)}
            onClick={() => selected && setCapturingId(selected.id)}
          >
            {t("settings.keyboard.edit")}
          </button>
          <button
            type="button"
            className="vinput-action danger"
            disabled={!selected || bindings.length <= 1}
            onClick={deleteSelected}
          >
            <Trash2 size={13} />
            {t("settings.keyboard.delete")}
          </button>
          <button type="button" className="vinput-action" onClick={resetContext}>
            {t("settings.input.resetContext")}
          </button>
          <div className="vinput-hint">{t("settings.keyboard.note")}</div>
        </div>
      </div>
    </>
  );
}

/** 设置 → 鼠标：按资源管理器 / 视频 / 图片三套独立映射。 */
export function ViewerMouseSettings() {
  const { t } = useI18n();
  const [context, setContext] = useState<InputContext>("image");
  return (
    <div className="settings-group">
      <div className="setting-block-head">
        <div className="setting-label">{t("settings.mouse.title")}</div>
        <div className="setting-desc">{t("settings.mouse.desc")}</div>
      </div>
      <ContextTabs value={context} onChange={setContext} />
      <MouseProfile key={context} context={context} />
    </div>
  );
}

function MouseProfile(props: { context: InputContext }) {
  const { t } = useI18n();
  const commands = commandsForContext(props.context);
  const [bindings, setBindings] = useState<ViewerMouseBinding[]>(() =>
    loadViewerMouseBindings(props.context),
  );

  const update = (
    control: ViewerMouseBinding["control"],
    patch: Partial<ViewerMouseBinding>,
  ) => {
    const next = bindings.map((row) =>
      row.control === control ? { ...row, ...patch } : row,
    );
    setBindings(next);
    saveViewerMouseBindings(next, props.context);
  };

  // 外部重置 / 导入备份后同步刷新表格，避免界面显示过期数据。
  useEffect(() => {
    const sync = () => setBindings(loadViewerMouseBindings(props.context));
    window.addEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
    return () => window.removeEventListener(VIEWER_INPUT_CHANGED_EVENT, sync);
  }, [props.context]);

  const resetContext = () => {
    const next = defaultMouseBindings(props.context);
    setBindings(next);
    saveViewerMouseBindings(next, props.context);
  };

  return (
    <>
      <div className="vinput-table-wrap">
        <table className="vinput-table vinput-mouse-table">
          <thead>
            <tr>
              <th>{t("settings.mouse.enable")}</th>
              <th>{t("settings.mouse.control")}</th>
              <th>{t("settings.mouse.action")}</th>
            </tr>
          </thead>
          <tbody>
            {VIEWER_MOUSE_CONTROLS.map((control) => {
              const row =
                bindings.find((item) => item.control === control.id) ??
                defaultMouseBindings(props.context).find(
                  (item) => item.control === control.id,
                )!;
              return (
                <tr key={control.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={row.enabled}
                      onChange={(event) =>
                        update(control.id, { enabled: event.target.checked })
                      }
                      aria-label={t("settings.mouse.enable")}
                    />
                  </td>
                  <td>{t(control.labelKey)}</td>
                  <td>
                    <select
                      className="setting-select vinput-mouse-select"
                      value={row.command}
                      onChange={(event) =>
                        update(control.id, {
                          command: event.target.value as ViewerCommand,
                          // 改动作即视为启用：否则复选框没勾时用户的选择完全不生效。
                          enabled: true,
                        })
                      }
                    >
                      {commands.map((command) => (
                        <option key={command.id} value={command.id}>
                          {t(command.labelKey)}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div
        className="vinput-actions"
        style={{ width: "auto", flexDirection: "row", marginTop: 8 }}
      >
        <button type="button" className="vinput-action" onClick={resetContext}>
          <RotateCcw size={13} />
          {t("settings.input.resetContext")}
        </button>
      </div>
      <div className="vinput-hint">
        {t(
          props.context === "explorer"
            ? "settings.mouse.noteExplorer"
            : "settings.mouse.note",
        )}
      </div>
    </>
  );
}

/** 恢复某一场景的默认映射。 */
export function resetViewerInputDefaults(context: InputContext): void {
  saveViewerKeyBindings(defaultKeyBindings(context), context);
  saveViewerMouseBindings(defaultMouseBindings(context), context);
}

export { formatViewerKey };
