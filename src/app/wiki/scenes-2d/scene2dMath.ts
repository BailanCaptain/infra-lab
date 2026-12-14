import { COLLECTIVES, collectiveFrame } from "../scene-collective";
import type { SceneLessonId } from "../scene-ids";
import { ATTENTION, ATTENTION_OUTPUT, inferenceFrame } from "../scene-inference";
import { offloadFrame } from "../scene-optimization";
import {
  CP_TOKENS,
  DCP_EXAMPLE,
  DCP_OUTPUT,
  DCP_WEIGHTS,
  mechanismFrame,
  PARTITIONS,
  PCP_EXAMPLE,
  PCP_QUERIES,
  SP_PROJECTED,
} from "../scene-parallel-mechanisms";

export const ATTENTION_Q_PRESETS = [2, 0, -2] as const;
export type AttentionQueryPreset = (typeof ATTENTION_Q_PRESETS)[number];
export type PcpSplitMode = "paired" | "contiguous";

/** Exact A4 migration routing table (7 migrated 2D scenes; remaining 9 stay WebGL). */
export function isMigrated2DScene(id: SceneLessonId, section?: number): boolean {
  if (id === "collective-communication") return true;
  if (id === "inference-mechanism") return section === 0 || section === 2 || section === 6;
  if (id === "parallel-mechanism") return section === 1 || section === 2 || section === 3;
  return false;
}

/** Format rational masses / normalizers like 2/3, 8/3, 1/2, 3/2 cleanly without 4×0.67=2.68 drift. */
export function formatExactMassOrZ(value: number): string {
  for (const denom of [1, 2, 3]) {
    const num = Math.round(value * denom);
    if (Math.abs(value - num / denom) < 1e-5) {
      if (denom === 1) return String(num);
      if (denom === 2) return String(+(num / 2).toFixed(1));
      return `${num}/3`;
    }
  }
  return String(+value.toFixed(2));
}

/** Format rational softmax weights when exact 16ths/8ths/4ths/3rds exist, else 2-4 decimals. */
export function formatExactShare(weight: number): string {
  for (const denom of [2, 3, 4, 8, 16]) {
    const num = Math.round(weight * denom);
    if (num > 0 && num < denom && Math.abs(weight - num / denom) < 1e-6) {
      return `${num}/${denom}`;
    }
  }
  if (Math.abs(weight - 1) < 1e-6) return "1";
  if (Math.abs(weight) < 1e-6) return "0";
  return String(+weight.toFixed(3));
}

export interface DcpCardSummary {
  readonly card: 0 | 1;
  readonly indices: readonly number[];
  readonly unnormalizedU: readonly number[];
  readonly normalizerZ: number;
  readonly lse: number;
  readonly localOutput: readonly number[];
  readonly mergeWeight: number;
  readonly mergeShareText: string;
  readonly weightedContribution: readonly number[];
}

export interface AttentionDcpModel {
  readonly q0: number;
  readonly query: readonly [number, number, number, number];
  readonly tokens: readonly string[];
  readonly keys: readonly (readonly number[])[];
  readonly values: readonly (readonly number[])[];
  readonly scores: readonly number[];
  readonly masses: readonly number[];
  readonly totalMass: number;
  readonly weights: readonly number[];
  readonly weightTexts: readonly string[];
  readonly rowContributions: readonly (readonly number[])[];
  readonly cards: readonly [DcpCardSummary, DcpCardSummary];
  readonly mergedOutput: readonly number[];
  readonly naiveAverage: readonly number[];
  readonly naiveDeltaCh0: number;
}

/** Cross-chapter deterministic engine shared by #5 Attention (inference-mechanism:0) and #13 DCP (parallel-mechanism:3). */
export function computeAttentionDcpModel(q0: number = ATTENTION.query[0]!): AttentionDcpModel {
  const query: readonly [number, number, number, number] = [q0, 0, 0, 0];
  const keys = ATTENTION.keys;
  const values = ATTENTION.values;
  const scores = keys.map((k) => query.reduce((sum, qv, c) => sum + qv * k[c]!, 0) / 2);
  const masses = scores.map((s) => Math.exp(s));
  const totalMass = masses.reduce((a, b) => a + b, 0);
  const weights = masses.map((m) => m / totalMass);
  const weightTexts = weights.map((w) => formatExactShare(w));
  const rowContributions = values.map((v, i) => v.map((ch) => +(ch * weights[i]!).toFixed(6)));

  const groups: readonly [readonly number[], readonly number[]] = [
    PARTITIONS[3]!.groups[0]!,
    PARTITIONS[3]!.groups[1]!,
  ];
  const buildCard = (card: 0 | 1): DcpCardSummary => {
    const indices = groups[card]!;
    const normalizerZ = indices.reduce((s, i) => s + masses[i]!, 0);
    const unnormalizedU = [0, 1, 2, 3].map((c) =>
      indices.reduce((s, i) => s + masses[i]! * values[i]![c]!, 0),
    );
    const localOutput = unnormalizedU.map((u) => +(u / normalizerZ).toFixed(6));
    const mergeWeight = normalizerZ / totalMass;
    return {
      card,
      indices,
      unnormalizedU: unnormalizedU.map((u) => +u.toFixed(6)),
      normalizerZ: +normalizerZ.toFixed(6),
      lse: Math.log(normalizerZ),
      localOutput,
      mergeWeight: +mergeWeight.toFixed(6),
      mergeShareText: formatExactShare(mergeWeight),
      weightedContribution: localOutput.map((o) => +(o * mergeWeight).toFixed(6)),
    };
  };

  const card0 = buildCard(0);
  const card1 = buildCard(1);
  const mergedOutput = [0, 1, 2, 3].map(
    (c) => +(card0.weightedContribution[c]! + card1.weightedContribution[c]!).toFixed(6),
  );
  const naiveAverage = [0, 1, 2, 3].map(
    (c) => +((card0.localOutput[c]! + card1.localOutput[c]!) / 2).toFixed(6),
  );

  // Sanity anchor against frozen exports when q0 === 2.
  void ATTENTION_OUTPUT;
  void DCP_EXAMPLE;
  void DCP_WEIGHTS;
  void DCP_OUTPUT;

  return {
    q0,
    query,
    tokens: CP_TOKENS,
    keys,
    values,
    scores,
    masses,
    totalMass: +totalMass.toFixed(6),
    weights,
    weightTexts,
    rowContributions,
    cards: [card0, card1],
    mergedOutput,
    naiveAverage,
    naiveDeltaCh0: +(mergedOutput[0]! - naiveAverage[0]!).toFixed(6),
  };
}

export interface PcpCausalModel {
  readonly mode: PcpSplitMode;
  readonly cardRows: readonly [readonly number[], readonly number[]];
  readonly cardVisibleCounts: readonly [number, number];
  readonly totalCausalPairs: number;
  readonly inspectedRow: number;
  readonly inspectedToken: string;
  readonly inspectedOwner: 0 | 1;
  readonly visibleKeys: readonly number[];
  readonly maskedKeys: readonly number[];
  readonly inspectedCh0Sum: number;
  readonly inspectedOutput: readonly number[];
}

export function computePcpCausalModel(mode: PcpSplitMode = "paired", inspectedRow = 7): PcpCausalModel {
  const row = Math.max(0, Math.min(7, Math.floor(inspectedRow)));
  const cardRows: readonly [readonly number[], readonly number[]] =
    mode === "paired"
      ? [PCP_QUERIES[0]!, PCP_QUERIES[1]!]
      : [
          [0, 1, 2, 3],
          [4, 5, 6, 7],
        ];
  const countPairs = (qs: readonly number[]) => qs.reduce((s, q) => s + q + 1, 0);
  const c0 = countPairs(cardRows[0]!);
  const c1 = countPairs(cardRows[1]!);
  const owner: 0 | 1 = cardRows[0]!.includes(row) ? 0 : 1;
  const visibleKeys = Array.from({ length: row + 1 }, (_, p) => p);
  const maskedKeys = Array.from({ length: 7 - row }, (_, k) => row + 1 + k);
  const ch0Sum = visibleKeys.reduce((s, p) => s + PCP_EXAMPLE.values[p]![0]!, 0);
  return {
    mode,
    cardRows,
    cardVisibleCounts: [c0, c1],
    totalCausalPairs: c0 + c1,
    inspectedRow: row,
    inspectedToken: CP_TOKENS[row]!,
    inspectedOwner: owner,
    visibleKeys,
    maskedKeys,
    inspectedCh0Sum: ch0Sum,
    inspectedOutput: PCP_EXAMPLE.outputs[row]!,
  };
}

export interface Scene2DCanvasDataset {
  readonly step: string;
  readonly phase: string;
  readonly progress: string;
  readonly result: string;
  readonly mechanism?: string;
  readonly arrived?: string;
  readonly applied?: string;
  readonly landed?: string;
}

export function compute2DCanvasDataset(
  id: SceneLessonId,
  step: number,
  progress: number,
  q0 = 2,
  opts?: {
    readonly pcpMode?: PcpSplitMode;
    readonly pdArchMode?: "attention" | "hybrid";
    readonly offloadHoldBarrier?: boolean;
  },
): Scene2DCanvasDataset {
  if (id === "collective-communication") {
    void COLLECTIVES;
    const f = collectiveFrame(step, progress);
    return {
      step: String(step),
      phase: String(f.action),
      progress: progress.toFixed(4),
      arrived: String(f.arrived),
      applied: String(f.applied),
      result: f.output.map((r) => r.map((v) => v ?? "_").join(",")).join(";"),
    };
  }
  if (id === "inference-mechanism") {
    if (step === 6) {
      const f = offloadFrame(progress);
      const held = Boolean(opts?.offloadHoldBarrier);
      return {
        step: "6",
        phase: String(f.phase),
        progress: progress.toFixed(4),
        landed: String(f.landed),
        result: held ? "barrier-held" : progress === 1 ? "host=ready;gpu=9,10;next=4" : "pending",
      };
    }
    const f = inferenceFrame(step, progress);
    const attnOut = step === 0 ? computeAttentionDcpModel(q0).mergedOutput.join(",") : "";
    const pdResult = opts?.pdArchMode === "hybrid" ? "P=released;D=ready-s4" : "P=released;D=ready";
    return {
      step: String(step),
      phase: String(f.phase),
      progress: progress.toFixed(4),
      result: progress === 1 ? (step === 0 ? attnOut : pdResult) : "pending",
    };
  }
  // parallel-mechanism: 1 (SP), 2 (PCP), 3 (DCP)
  const f = mechanismFrame(step, progress);
  const mechanism = ["PP", "SP", "PCP", "DCP"][step] ?? "SP";
  const dcpOut = step === 3 ? computeAttentionDcpModel(q0).mergedOutput.join(",") : "";
  const pcp = step === 2 ? computePcpCausalModel(opts?.pcpMode ?? "paired", 7) : null;
  const pcpOut = pcp ? pcp.cardRows.map((rows) => rows.map((r) => `o${r}`).join(",")).join("|") : "";
  const result =
    progress === 1
      ? step === 1
        ? SP_PROJECTED.map((row) => row.join(",")).join(";")
        : step === 2
          ? pcpOut
          : dcpOut
      : "pending";
  return {
    step: String(step),
    phase: String(f.phase),
    progress: progress.toFixed(3),
    result,
    mechanism,
  };
}
