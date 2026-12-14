import "../../design/tools.css";
import { type ComponentType, type LazyExoticComponent, lazy, Suspense } from "react";
import {
  KNOWN_WIKI_TOOLS,
  parseWikiToolFence,
  type WikiToolId,
  type WikiToolSpec,
} from "../../content/wiki/toolFence";

export interface WikiToolRenderProps {
  spec: WikiToolSpec;
}

const pendingTestPreloads: Array<Promise<void>> = [];

function createLazyTool(
  loader: () => Promise<{ default: ComponentType<WikiToolRenderProps> }>,
): LazyExoticComponent<ComponentType<WikiToolRenderProps>> {
  let preloaded: { default: ComponentType<WikiToolRenderProps> } | undefined;
  if (import.meta.env.MODE === "test") {
    pendingTestPreloads.push(
      loader().then((mod) => {
        preloaded = mod;
      }),
    );
  }
  return lazy(() => {
    if (preloaded) {
      const resolved = preloaded;
      return {
        // biome-ignore lint/suspicious/noThenProperty: React 19 lazy() requires a synchronous Thenable during Vitest SSR renderToStaticMarkup
        then(onfulfilled) {
          return Promise.resolve(onfulfilled ? onfulfilled(resolved) : (resolved as never));
        },
      } as PromiseLike<{ default: ComponentType<WikiToolRenderProps> }> as Promise<{
        default: ComponentType<WikiToolRenderProps>;
      }>;
    }
    return loader();
  });
}

const LazyDeployCalculator = createLazyTool(async () => {
  const { DeployCalculatorView } = await import("../tools/DeployCalculatorView");
  return {
    default: function EmbeddedDeployCalculator({ spec }: WikiToolRenderProps) {
      const mode =
        spec.mode === "quick-screen" || spec.mode === "minimal" || spec.mode === "full"
          ? spec.mode
          : undefined;
      return (
        <DeployCalculatorView
          mode={mode}
          title={spec.title}
          summary={spec.summary}
          initialModel={spec.model}
          embedded
        />
      );
    },
  };
});

const LazyConfigDoctor = createLazyTool(async () => {
  const { ConfigDoctorView } = await import("../tools/ConfigDoctorView");
  return {
    default: function EmbeddedConfigDoctor({ spec }: WikiToolRenderProps) {
      const mode = spec.mode === "minimal" || spec.mode === "full" ? spec.mode : undefined;
      return (
        <ConfigDoctorView
          mode={mode}
          title={spec.title}
          summary={spec.summary}
          initialPresetId={spec.preset}
          embedded
        />
      );
    },
  };
});

const LazyTroubleshootWorkbench = createLazyTool(async () => {
  const { WikiTroubleshootWorkbenchBlock } = await import("../tools/TroubleshootWorkbenchView");
  return { default: WikiTroubleshootWorkbenchBlock };
});

const LazyFormulaRuler = createLazyTool(async () => {
  const { WikiFormulaRulerBlock } = await import("../tools/FormulaRulerView");
  return { default: WikiFormulaRulerBlock };
});

const LazyKnobRadar = createLazyTool(async () => {
  const { WikiKnobRadarBlock } = await import("../tools/AscendKnobRadarView");
  return { default: WikiKnobRadarBlock };
});

const LazyPagedMicroPool = createLazyTool(async () => {
  const mod = await import("../tools/PagedMicroPoolView");
  return { default: mod.default };
});

if (import.meta.env.MODE === "test") {
  await Promise.all(pendingTestPreloads);
}

const TOOL_REGISTRY = new Map<WikiToolId, LazyExoticComponent<ComponentType<WikiToolRenderProps>>>([
  ["deploy-calculator", LazyDeployCalculator],
  ["config-doctor", LazyConfigDoctor],
  ["troubleshoot-workbench", LazyTroubleshootWorkbench],
  ["formula-ruler", LazyFormulaRuler],
  ["knob-radar", LazyKnobRadar],
  ["paged-micro-pool", LazyPagedMicroPool],
]);

const TOOL_MODE_LABELS: Readonly<Record<string, string>> = {
  full: "完整模式",
  "quick-screen": "快速摸底",
  minimal: "精简模式",
  logs: "日志定位",
  timeline: "时序沙箱",
  "kv-token-bytes": "单词与分块 KV",
  "gqa-ratio": "GQA 压缩与复制",
  "mla-compression": "MLA 潜向量压缩",
  "tp-shard-comm": "TP 分片与通信",
  "moe-ep-dispatch": "MoE 专家与派发",
  "cold-start-budget": "7 级冷启动预算",
};

export function formatWikiToolModeBadge(mode: string | undefined, fallback: string): string {
  if (!mode) return fallback;
  return TOOL_MODE_LABELS[mode] ?? mode;
}

export function WikiToolBlock({ source }: { source: string }) {
  const parsed = parseWikiToolFence(source);
  if (!parsed.ok) {
    return (
      <section
        className="w-card is-surface wiki-tool wiki-tool-invalid"
        data-testid="wiki-tool-invalid"
        role="note"
      >
        <header className="w-bar">
          <span className="w-tag is-mono is-border">wiki-tool 语法错误</span>
        </header>
        <ul className="wiki-tool-errors">
          {parsed.errors.map((err) => (
            <li key={err}>{err}</li>
          ))}
        </ul>
      </section>
    );
  }

  const { spec } = parsed;
  const meta = KNOWN_WIKI_TOOLS[spec.tool];
  const Registered = TOOL_REGISTRY.get(spec.tool);
  const displayTitle = spec.title ?? meta.title;
  const modeLabel = spec.mode ?? "default";

  if (Registered) {
    const isFrameless = spec.tool === "paged-micro-pool";
    return (
      <section
        className={isFrameless ? "wiki-tool wiki-tool-frameless" : "w-card is-surface wiki-tool"}
        data-testid={`wiki-tool-${spec.tool}`}
        data-tool={spec.tool}
        data-mode={modeLabel}
        aria-label={displayTitle}
      >
        <Suspense
          fallback={
            <div className="w-col" role="status" data-testid={`wiki-tool-loading-${spec.tool}`}>
              <header className="w-bar">
                <strong className="w-title">{displayTitle}</strong>
                <span className="w-tag is-mono is-border">
                  {formatWikiToolModeBadge(spec.mode, meta.title)}
                </span>
              </header>
              {spec.summary && <p className="w-note">{spec.summary}</p>}
              <p className="w-note">正在按需加载交互工具面板…</p>
            </div>
          }
        >
          <Registered spec={spec} />
        </Suspense>
      </section>
    );
  }

  return (
    <section
      className="w-card is-surface w-col wiki-tool"
      data-testid={`wiki-tool-${spec.tool}`}
      data-tool={spec.tool}
      data-mode={modeLabel}
      aria-label={displayTitle}
    >
      <header className="w-bar">
        <strong className="w-title">{displayTitle}</strong>
        <span className="w-tag is-mono is-border">{formatWikiToolModeBadge(spec.mode, meta.title)}</span>
      </header>
      {spec.summary && <p className="w-note">{spec.summary}</p>}
      <p className="w-note">
        交互工具容器已挂载（<code>{spec.tool}</code>），当前视图暂未注册该工具的独立面板。
      </p>
    </section>
  );
}
