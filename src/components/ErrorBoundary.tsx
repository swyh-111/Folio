import { Component, type ErrorInfo, type ReactNode } from "react";
import { t } from "../lib/i18n";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  componentStack: string;
}

function buildErrorText(error: Error, componentStack: string): string {
  return [
    t("error.crashTitle"),
    t("error.time", { time: new Date().toISOString() }),
    t("error.detail", { error: `${error.name}: ${error.message}` }),
    t("error.componentStack", {
      stack: componentStack || t("error.none"),
    }),
    t("error.runtime", { runtime: navigator.userAgent }),
  ].join("\n");
}

/** 捕获 React 渲染崩溃，给外部用户一个可操作、可复制的恢复页而不是白屏。 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, componentStack: "" };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack ?? "" });
    console.error(t("error.crashTitle"), error, info);
  }

  private handleCopy = async () => {
    const { error, componentStack } = this.state;
    if (!error) return;
    const text = buildErrorText(error, componentStack);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  };

  private handleReload = () => {
    window.location.reload();
  };

  private handleReset = () => {
    try {
      // 本地状态损坏也可能触发渲染崩溃：清空全部 folio.* 键后重载，回到干净默认值。
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("folio.")) localStorage.removeItem(key);
      }
    } finally {
      window.location.reload();
    }
  };

  render() {
    const { error, componentStack } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="error-boundary" role="alert">
        <div className="error-boundary-card">
          <h1>{t("error.title")}</h1>
          <p>{t("error.desc")}</p>
          <div className="error-boundary-message">
            {error.name}: {error.message}
          </div>
          {componentStack && (
            <details className="error-boundary-stack">
              <summary>{t("error.stackSummary")}</summary>
              <pre>{componentStack}</pre>
            </details>
          )}
          <div className="error-boundary-actions">
            <button type="button" className="btn-ghost" onClick={() => void this.handleCopy()}>
              {t("error.copyBtn")}
            </button>
            <button type="button" className="btn-primary" onClick={this.handleReload}>
              {t("error.reloadBtn")}
            </button>
            <button type="button" className="btn-danger" onClick={this.handleReset}>
              {t("error.resetBtn")}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
