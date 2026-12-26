import "../../design/tools.css";
import { Component, type ComponentType, lazy, type ReactNode, Suspense, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { workbenchSessionKey } from "../tools/workbench/sessionKey";

let cachedWorkbench: ComponentType | null = null;

const loadWorkbench = async () => {
  const mod = await import("../tools/workbench/InferenceWorkbench");
  cachedWorkbench = mod.InferenceWorkbench;
  return { default: mod.InferenceWorkbench };
};

const createLazyWorkbench = () => lazy(loadWorkbench);
let LazyWorkbench = createLazyWorkbench();

export async function preloadToolsRouteModules(
  _scope: "all" | "standalone" | "studio" | "workbench" = "all",
): Promise<void> {
  await loadWorkbench();
}

type ActiveToolTab = string;
export interface ToolTabErrorBoundaryProps {
  tabId: ActiveToolTab;
  activeTab: ActiveToolTab;
  tabLabel: string;
  retryCount: number;
  onRetry: () => void;
  onResetToDefault?: () => void;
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

  private handleResetToDefault = () => {
    this.setState({ hasError: false, errorMessage: "" });
    this.props.onResetToDefault?.();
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
                ? `${this.state.errorMessage}（模块初始化重试仍失败，建议恢复默认工作台或完整刷新页面）`
                : this.state.errorMessage}
            </span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {this.props.onResetToDefault && (
              <button
                type="button"
                className="wt-assistant-btn"
                data-testid="tools-tab-reset-workbench"
                onClick={this.handleResetToDefault}
              >
                恢复默认工作台
              </button>
            )}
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
  const navigate = useNavigate();
  const [retry, attempt] = useState(0);
  // Keep the component type stable when the first lazy import fills the cache.
  const [WorkbenchComp, setWorkbenchComp] = useState(() => cachedWorkbench ?? LazyWorkbench);
  const session = workbenchSessionKey(location);

  return (
    <ToolTabErrorBoundary
      tabId="workbench"
      tabLabel="推理工作台"
      activeTab={session}
      retryCount={retry}
      onRetry={() => {
        LazyWorkbench = createLazyWorkbench();
        setWorkbenchComp(() => LazyWorkbench);
        attempt((n) => n + 1);
      }}
      onResetToDefault={() => {
        attempt((n) => n + 1);
        void navigate("/tools", { replace: true });
      }}
    >
      <Suspense fallback={<p role="status">正在加载推理工作台…</p>}>
        <WorkbenchComp key={`${session}-${retry}`} />
      </Suspense>
    </ToolTabErrorBoundary>
  );
}
