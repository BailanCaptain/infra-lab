/**
 * 全站四向静默探针总线（Prose ↔ Formula ↔ 2D Diagram ↔ 3D Scene ↔ EvidencePane）。
 * 零 React 依赖、零额外分配订阅模型，支持通过 CustomEvent 接收来自 content 层的无耦合事件。
 */

export type ProbeSource = "prose" | "formula" | "diagram" | "3d" | "evidence" | "specimen";

export interface HighlightProbe {
  readonly source: ProbeSource;
  readonly symbol: string | null;
  readonly diagramId?: string | undefined;
  readonly pinIndex?: number | undefined;
  readonly lineStart?: number | undefined;
  readonly lineEnd?: number | undefined;
}

export const HIGHLIGHT_PROBE_EVENT = "infer-highlight-probe";

type Listener = (probe: HighlightProbe | null) => void;

let currentProbe: HighlightProbe | null = null;
const listeners = new Set<Listener>();
let domBridgeInstalled = false;

function sameProbe(a: HighlightProbe | null, b: HighlightProbe | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.source === b.source &&
    a.symbol === b.symbol &&
    a.diagramId === b.diagramId &&
    a.pinIndex === b.pinIndex &&
    a.lineStart === b.lineStart &&
    a.lineEnd === b.lineEnd
  );
}

function notifyAll(): void {
  for (const listener of listeners) {
    listener(currentProbe);
  }
}

function ensureDomBridge(): void {
  if (domBridgeInstalled || typeof window === "undefined") return;
  domBridgeInstalled = true;
  window.addEventListener(HIGHLIGHT_PROBE_EVENT, (event: Event) => {
    const detail = (event as CustomEvent<HighlightProbe | null>).detail ?? null;
    if (detail === null) {
      clearHighlight();
    } else {
      publishHighlight(detail);
    }
  });
}

export function getHighlight(): HighlightProbe | null {
  return currentProbe;
}

export function publishHighlight(probe: HighlightProbe | null): void {
  const normalized =
    probe && probe.symbol !== null ? { ...probe, symbol: probe.symbol.trim() || null } : probe;
  if (sameProbe(currentProbe, normalized)) return;
  currentProbe = normalized;
  notifyAll();
}

export function clearHighlight(source?: ProbeSource): void {
  if (currentProbe === null) return;
  if (source && currentProbe.source !== source) return;
  currentProbe = null;
  notifyAll();
}

export function subscribeHighlight(listener: Listener): () => void {
  ensureDomBridge();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 规范化技术标识符（去前导 --、保留核心变量/参数名）以便跨正文、SVG 与源码匹配 */
export function normalizeProbeSymbol(raw: string): string {
  return raw
    .trim()
    .replace(/^--+/, "")
    .replace(/[(),.;:[\]{}]+$/g, "")
    .replace(/^[(),.;:[\]{}]+/g, "")
    .toLowerCase();
}

/** 判断目标文本是否包含指定源码/参数符号（支持短横线与下划线互认） */
export function matchProbeSymbol(text: string, rawSymbol: string | null | undefined): boolean {
  if (!rawSymbol) return false;
  const norm = normalizeProbeSymbol(rawSymbol);
  if (norm.length < 2) return false;
  const hay = text.toLowerCase();
  if (hay.includes(norm)) return true;
  const alt = norm.includes("-") ? norm.replace(/-/g, "_") : norm.replace(/_/g, "-");
  return alt !== norm && hay.includes(alt);
}
