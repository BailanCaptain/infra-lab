import type { ExpertLayout } from "./types";

const bits: Record<string, number> = {
  gate_proj: 1,
  w1: 1,
  up_proj: 2,
  w3: 2,
  down_proj: 4,
  w2: 4,
  gate_up_proj: 3,
  w13: 3,
};
/** Normalize expert-specific and fused ModelSlim names. A complete set means
 * gate, up and down occur exactly once for every index, starting at zero. */
export class ExpertCoverage {
  private masks = new Map<number, number>();
  private counts: Record<string, [number, number]> = Object.create(null);
  private span = 0;
  private conflict = false;
  add(subpath: string, tag: string) {
    const [, raw, proj] = /\.experts(?:\.(\d+))?(?:\.([a-z0-9_]+))?$/.exec(
      subpath.trim().replace(/\.weight$/i, ""),
    )!;
    const index = raw === undefined ? -1 : Number(raw);
    if (!Number.isSafeInteger(index)) {
      this.conflict = true;
      return;
    }
    const mask = proj === undefined ? 7 : bits[proj.replace(/_weight$/, "")]!;
    const prev = this.masks.get(index) ?? 0;
    this.conflict ||= Boolean(prev & mask) || !mask;
    this.masks.set(index, prev | mask);
    this.span = Math.max(this.span, index + 1);
    this.counts[tag] ??= [0, 0];
    const bins = this.counts[tag];
    bins[0] += (mask & 1) + ((mask >> 1) & 1);
    bins[1] += (mask >> 2) & 1;
  }
  summary(): ExpertLayout {
    const fused = this.masks.has(-1);
    const conflict = this.conflict || (fused && this.span > 0);
    const complete =
      !conflict &&
      this.masks.size === (fused ? 1 : this.span) &&
      Array.from(this.masks.values()).every((x) => x === 7);
    return {
      span: this.span,
      complete,
      ...(conflict ? { conflict } : {}),
      ...(!complete || Object.keys(this.counts).length > 1 ? { projections: { ...this.counts } } : {}),
    };
  }
}

export const fullExpertCoverage = (layout: ExpertLayout, count: number) =>
  layout.complete && (layout.span === 0 || layout.span === count);

/** Fractions of fused gate/up outputs and down outputs respectively. An
 * omitted column keeps the scenario's default instead of borrowing a tag. */
export function routedFractions(layout: ExpertLayout, experts: number, tag: string) {
  if (layout.conflict || layout.span > experts) return [{ gateUp: 1, down: 1, tag: undefined }];
  const n = layout.span === 0 ? 1 : experts;
  const slices: { gateUp: number; down: number; tag: string | undefined }[] = [];
  const counts = layout.projections ?? { [tag]: [2 * layout.span, layout.span] };
  if (!layout.projections && layout.span === 0) return [{ gateUp: 1, down: 1, tag }];
  let usedUp = 0,
    usedDown = 0;
  for (const [token, [u, d]] of Object.entries(counts)) {
    usedUp += u;
    usedDown += d;
    slices.push({ gateUp: u / (2 * n), down: d / n, tag: token });
  }
  if (usedUp !== 2 * n || usedDown !== n)
    slices.push({ gateUp: (2 * n - usedUp) / (2 * n), down: (n - usedDown) / n, tag: undefined });
  return slices;
}
