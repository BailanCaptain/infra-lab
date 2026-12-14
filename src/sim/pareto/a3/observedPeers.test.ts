import { describe, expect, it } from "vitest";
import type { BenchmarkSeries } from "./benchmarks";
import { corpus } from "./corpus";
import { observedPeers } from "./observedPeers";

const row = (id: string) => corpus.series.find((s) => s.id === id)!;
const peers = (id: string, n: number) => observedPeers(corpus.series, row(id), n, row(id).statistic);
describe("observed peer contracts", () => {
  it("uses independent repeat spreads, per-physical-card rates and a signed change", () => {
    const r = peers("glm52-baseline-4k", 64)!;
    expect(r.base.values.outputPerCard.middle).toBeCloseTo(164.12 / 8, 6);
    expect(r.base.medianItlMs?.middle).toBe(69.72);
    expect(r.alternatives).toHaveLength(1);
    const o = r.alternatives[0]!;
    expect(o.series).toBe("glm52-matrix-4k");
    expect(o.rounds).toBe(3);
    expect(o.deltaPct.ttftMs.middle).toBeCloseTo(-71.65, 2);
    expect(o.deltaPct.tpotMs.middle).toBeCloseTo(14.82, 2);
    expect(o.deltaPct.outputPerCard.middle).toBeCloseTo(98.62, 2);
    expect(o.deltaPct.outputPerCard.low).toBeCloseTo(
      100 * (o.values.outputPerCard.low / r.base.values.outputPerCard.high - 1),
      8,
    );
    const tail = observedPeers(corpus.series, row("glm52-baseline-4k"), 64, "p99")!;
    expect(tail.alternatives[0]!.deltaPct.outputPerCard).toEqual(o.deltaPct.outputPerCard);
    expect(tail.alternatives[0]!.deltaPct.tpotMs).not.toEqual(o.deltaPct.tpotMs);
    expect(observedPeers(corpus.series, row("glm52-baseline-4k"), 64, "p95")).toBeUndefined();
    expect(peers("glm52-baseline-4k", 65)).toBeUndefined();
  });
  it("does not join warm-ups, unmatched paired request counts or throughput-only replicates", () => {
    expect(peers("glm53-resident-off", 8)?.alternatives.map((x) => x.series)).toEqual(["glm53-resident-on"]);
    expect(peers("glm53-resident-off-warm", 8)?.alternatives.map((x) => x.series)).toEqual([
      "glm53-resident-on-warm",
    ]);
    expect(peers("glm-base-8k", 1)?.base).toMatchObject({ combinedOnly: true, requests: null });
    expect(peers("glm-base-8k", 32)).toBeUndefined();
    expect(peers("qwen3-4b-baseline", 6)).toBeUndefined();
  });
  it("requires agreement on the load, source, cache, engine, card basis and request window", () => {
    const b = row("glm52-baseline-4k"),
      s = row("glm52-matrix-4k");
    const variants: Partial<BenchmarkSeries>[] = [
      { input: 1024 },
      { output: 1025 },
      { outputCap: 1024 },
      { source: "unknown" },
      { quant: "W8A8C8" },
      { engine: "xllm" },
      { prefix: "primed" },
      { cardBasis: "contiguous" },
      { cards: 16 },
      { window: "steady" },
      { platform: "A2" },
      { points: s.points.map((p) => ({ ...p, requests: 128 })) },
      { points: s.points.map((p) => ({ ...p, requestRate: 1 })) },
      { points: s.points.map((p) => ({ ...p, tailWarning: true })) },
    ];
    for (const patch of variants) expect(observedPeers([{ ...s, ...patch }], b, 64, "mean")).toBeUndefined();
  });
});
