import { studioSessionKey } from "../tools/studio/session";
import "../../design/tools.css";
import { Component, type ReactNode, useState } from "react";
import { useLocation } from "react-router";
import { Studio } from "../tools/studio/Studio";

type ActiveToolTab = string;
export interface ToolTabErrorBoundaryProps {
  tabId: ActiveToolTab;
  activeTab: ActiveToolTab;
  tabLabel: string;
  retryCount: number;
  onRetry: () => void;
  children: ReactNode;
}

interface ToolTabErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ToolTabErrorBoundary extends Component<ToolTabErrorBoundaryProps, ToolTabErrorBoundaryState> {
  override state: ToolTabErrorBoundaryState = { hasError: false, errorMessage: "" };

  static getDerivedStateFromError(error: unknown): ToolTabErrorBoundaryState {
    const message = error instanceof Error && error.message ? error.message : "模块加载或渲染出现异常";
    return { hasError: true, errorMessage: message };
  }

  override componentDidUpdate(prevProps: ToolTabErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.activeTab !== this.props.activeTab) {
      this.setState({ hasError: false, errorMessage: "" });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: "" });
    this.props.onRetry();
  };

  private handleReloadPage = () => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      const repeatedFailure = this.props.retryCount > 0;
      return (
        <div
          className="wt-card"
          data-testid={`tools-tab-error-${this.props.tabId}`}
          role="alert"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            borderColor: "color-mix(in srgb, var(--color-danger) 45%, var(--color-line))",
            background: "color-mix(in srgb, var(--color-danger) 7%, var(--color-surface-elevated))",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <strong style={{ color: "var(--color-danger)", fontSize: 15 }}>
              「{this.props.tabLabel}」加载失败
            </strong>
            <span style={{ color: "var(--color-ink-muted)", fontSize: 13.5 }}>
              {repeatedFailure
                ? `${this.state.errorMessage}（模块初始化重试仍失败，浏览器模块缓存可能已锁定错误，建议完整刷新页面恢复；不影响切换到其他工具标签页）`
                : `${this.state.errorMessage}（不影响切换到其他工具标签页）`}
            </span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className={repeatedFailure ? "wt-preset-btn" : "wt-assistant-btn"}
              data-testid={`tools-tab-retry-${this.props.tabId}`}
              onClick={this.handleRetry}
            >
              重新加载此工具
            </button>
            <button
              type="button"
              className={repeatedFailure ? "wt-assistant-btn" : "wt-preset-btn"}
              data-testid={`tools-tab-reload-${this.props.tabId}`}
              onClick={this.handleReloadPage}
            >
              完整刷新此页恢复
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function ToolsPage() {
  const location = useLocation();
  const [retry, attempt] = useState(0);
  const session = studioSessionKey(location);
  return (
    <ToolTabErrorBoundary
      tabId="studio"
      tabLabel="推理工作台"
      activeTab={session}
      retryCount={retry}
      onRetry={() => attempt((n) => n + 1)}
    >
      <Studio key={session + "-" + retry} />
    </ToolTabErrorBoundary>
  );
}
