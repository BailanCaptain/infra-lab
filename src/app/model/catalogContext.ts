/** Pure URL fields shared by the lightweight model shell, hardware and the workbench. */
export function safeWeightRevision(raw: string | null | undefined): string | undefined {
  if (raw === "") return ""; // Explicitly unbound. Omission uses the preset's checkpoint.
  const value = raw?.trim();
  return value && /^[A-Za-z0-9._-]{1,128}$/.test(value) ? value : undefined;
}

/** Only local numeric slots travel with the diagram. Card-specific bounds are checked at placement. */
export function readDeviceOrder(raw: string | null, limit = 64): number[] | undefined {
  if (!raw || raw.length > 191 || !/^\d{1,2}(?:,\d{1,2})*$/.test(raw)) return undefined;
  const order = raw.split(",").map(Number);
  return order.every((id) => id < limit) && new Set(order).size === order.length ? order : undefined;
}

export interface ExternalLoad {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly concurrency?: number;
  readonly qps?: number;
}

export function copyExternalLoad(
  target: URLSearchParams,
  source?: URLSearchParams,
  compact?: ExternalLoad | null,
): void {
  for (const [key, field, max] of [
    ["load.input", "inputTokens", 1_048_576],
    ["load.output", "outputTokens", 1_048_576],
    ["load.concurrency", "concurrency", 65_536],
    ["load.qps", "qps", 100_000],
  ] as const) {
    const raw = compact ? compact[field]?.toString() : source?.get(key)?.trim();
    if (!raw || !/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) continue;
    const n = Number(raw);
    if (n > 0 && n <= max && (field === "qps" || Number.isSafeInteger(n))) target.set(key, String(n));
  }
}
