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

const LazyFormulaRuler = createLazyTool(async () => {
  const { WikiFormulaRulerBlock } = await import("../tools/FormulaRulerView");
  return { default: WikiFormulaRulerBlock };
});

const LazyPagedMicroPool = createLazyTool(async () => {
  const mod = await import("../tools/PagedMicroPoolView");
  return { default: mod.default };
});

if (import.meta.env.MODE === "test") {
  await Promise.all(pendingTestPreloads);
}

const TOOL_REGISTRY = new Map<WikiToolId, LazyExoticComponent<ComponentType<WikiToolRenderProps>>>([
  ["formula-ruler", LazyFormulaRuler],
  ["paged-micro-pool", LazyPagedMicroPool],
]);

const TOOL_MODE_LABELS: Readonly<Record<string, string>> = {
  minimal: "精简模式",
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
