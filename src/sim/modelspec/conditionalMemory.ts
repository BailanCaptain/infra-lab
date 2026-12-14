import type { AscendCalcCardSpec } from "./deployCards";
import { computePpLayerRange, placeDevices } from "./placement";
import type { ConditionalTableFormat, ModelSpec, QuantPrecisionMap } from "./types";

export interface ConditionalPlacement {
  spec: ModelSpec;
  card: AscendCalcCardSpec;
  tp: number;
  pp: number;
  dp: number;
  pcp: number;
  localDp?: number | undefined;
  cpuOffload: boolean;
  share: boolean;
  tables?: QuantPrecisionMap["conditionalTables"];
}

function gcd(a: number, b: number): number {
  while (b > 0) [a, b] = [b, a % b];
  return a;
}

/** vllm@62d4bc3c distributed/parallel_state.py::_engram_dp_shard_size
 * and vllm-ascend@4fdaeb39 distributed/parallel_state.py. Only whole
 * replicas aligned to node boundaries can join a local EDP group. */
function localGroup(input: ConditionalPlacement) {
  const { card, tp, pp, pcp, dp, localDp } = input;
  const lane = tp * pcp;
  const period = lane * pp;
  const world = period * dp;
  const { perNode, nodes } = placeDevices(card, world, localDp ? period * localDp : undefined);
  const divisible = world % (nodes * tp * pp) === 0 && (nodes === 1 || perNode * nodes === world);
  const size = divisible ? gcd(dp * pcp, world / (nodes * tp * pp)) : 1;
  return { period, lane, perNode, world, nodes, size };
}

/** Return the busiest host. A complete DP replica repeats every period
 * ranks. For a large placement only the boundary and one interior node
 * of each nonzero PP interval can hold its maximum. Rank offsets repeat
 * after at most perNode replicas. */
function peakHost(group: ReturnType<typeof localGroup>, host: ReadonlyMap<number, number>) {
  const { period, lane, perNode, world } = group;
  const candidates = new Set<number>();
  for (const stage of host.keys()) {
    for (let replica = 0; replica < Math.min(world / period, perNode); replica++) {
      const start = period * replica + stage * lane;
      const first = Math.floor(start / perNode);
      candidates.add(first);
      candidates.add(first + 1);
      candidates.add(Math.floor((start + lane - 1) / perNode));
    }
  }
  let peak = 0;
  for (const node of candidates) {
    let bytes = 0;
    const start = node * perNode;
    for (let local = 0; local < perNode && start + local < world; local++) {
      bytes += host.get(Math.floor(((start + local) % period) / lane)) ?? 0;
    }
    peak = Math.max(peak, bytes);
  }
  return Math.ceil(peak);
}

/** vllm-ascend@4fdaeb39
 * models/qwen4_exp/{ple_quant,ple_embedding}.py: only codes are shared,
 * group-32 scales stay on each NPU. deepseek_v41/model.py:1319–1348
 * converts MXFP8 to INT8 on A2/A3. Engram codes AND scales are offloaded.
 * A global W4A8 or W8A8 label never establishes the table format.
 */
export function conditionalMemory(input: ConditionalPlacement) {
  const { spec, tp, pp, cpuOffload, share, card, tables } = input;
  const table = spec.engram;
  if (!table?.enabled) return;
  const group = localGroup(input);
  const ple = table.kind === "ple";
  const deepseek = Boolean(spec.layers[0]?.attention.v41);
  const shared = cpuOffload && share && group.size > 1;
  const etp = table.etpSize ?? tp;
  const edp = deepseek && !shared ? group.size : 1;
  const shards = etp * edp;
  const stageBytes = new Map<number, number>();
  const host = new Map<number, number>();
  const formats = new Set<ConditionalTableFormat>();
  let assumed = false;
  const issues = new Set<string>();
  const stages = Array.from({ length: Math.min(pp, spec.numLayers) }, (_, i) =>
    computePpLayerRange(spec.numLayers, pp, i),
  );
  for (const [index, id] of table.layerIds.entries()) {
    const stage = stages.findIndex((range) => id >= range.startLayer && id <= range.endLayer);
    if (stage < 0) {
      issues.add("条件嵌入层不在流水段内");
      continue;
    }
    const token = ple ? tables?.ple : tables?.engram[id];
    if (token === undefined) assumed = true;
    if (token === "unsupported") issues.add("条件嵌入表的分片精度不一致或格式未支持");
    const fp8 = token === "mxfp8" && deepseek && card.family !== "A5";
    const format = fp8 ? "int8" : (token ?? "bf16");
    formats.add(format);
    const quantized = format === "int8" || format === "mxfp8";
    if (quantized && table.hiddenSize % 32 !== 0) issues.add("量化条件嵌入的列数必须能按 32 分组");
    if (quantized && ple && etp !== tp) issues.add("量化 PLE 要求 ETP 与 TP 相同");
    const columns = spec.layers[id]?.attention.v41?.engramColumns;
    if (columns && columns % (shards * table.hiddenSize) !== 0)
      issues.add(`Engram 的 ${columns / table.hiddenSize} 个哈希头不能均分给 ${shards} 个分片`);
    const count = (table.numEmbeddings?.[index] ?? table.vocabSize) * table.hiddenSize;
    const codes = count * (quantized ? 1 : token === "bf16" ? 2 : table.dtypeBytes);
    const scales = quantized ? (count / 32) * (format === "int8" ? 4 : 1) : 0;
    const localNpu = cpuOffload ? (ple ? scales : 0) : codes + scales;
    const localHost = cpuOffload ? codes + (ple ? 0 : scales) : 0;
    stageBytes.set(stage, (stageBytes.get(stage) ?? 0) + localNpu / shards);
    if (localHost) host.set(stage, (host.get(stage) ?? 0) + localHost / shards / (shared ? group.size : 1));
  }
  return {
    stageBytes,
    hostPeak: peakHost(group, host),
    shared,
    shards,
    assumed,
    formats: [...formats],
    issues: [...issues],
  };
}
