import { expect, it } from "vitest";
import { analyzeKvPerToken, analyzeParams } from "./analyze";
import { type DeployPlanInput, evaluateDeployPlan } from "./deployCalculator";
import { extractStructuralHfConfig } from "./extractStructuralHfConfig";
import { buildLayerGraph } from "./graph";
import { qsaLayout } from "./hybridCache";
import { parseHfConfig } from "./parseHfConfig";
import raw from "./presets/Qwen3.8-Flash-Next.config.json";
import { pleRows } from "./qwenFlashNext";

const spec = parseHfConfig(raw);
const cfg = raw.text_config;
const parse = (patch: Record<string, unknown>) =>
  parseHfConfig({ ...raw, text_config: { ...cfg, ...patch } });
function plan(opts: Partial<DeployPlanInput> = {}) {
  return evaluateDeployPlan({
    model: spec,
    cardId: "a3-die64g",
    version: "v0.34.0",
    weightPrecision: "w4a8",
    tpSize: 8,
    enableEp: true,
    maxModelLen: 32768,
    maxNumBatchedTokens: 2048,
    ...opts,
  });
}

it("preserves QSA, GDN, one-based PLE and the hyperconnection mixer through a compact export", () => {
  const params = analyzeParams(spec);
  expect(params.total).toBe(176943899520);
  expect(pleRows(20_000_000, 16, 1, 128)).toEqual([320001536]);
  expect(spec.engram).toMatchObject({
    kind: "ple",
    layerIds: [1],
    hiddenSize: 160,
    numEmbeddings: [320001536],
  });
  expect(params.items.find((x) => x.id === "engram_tables")?.count).toBe(51200245760);
  expect(spec.layers[1]?.attention.linearVariant).toBe("gdn");
  expect(spec.layers[1]?.hyperConnection).toMatchObject({
    rank: 320,
    streams: 4,
    ple: { width: 2560, heads: 16, size: 3, conv: 4 },
  });
  expect(spec.layers[3]?.attention.qsa).toEqual({
    heads: 4,
    kvHeads: 1,
    dim: 128,
    budget: 2048,
    ratio: 4,
    mrope: true,
  });
  for (const l of spec.layers) {
    const { ops } = buildLayerGraph(spec, l.index);
    expect(ops.some((o) => o.name === "PLE 查表与短卷积")).toBe(l.index === 1);
    expect(ops.some((o) => o.name === "QSA 稀疏索引")).toBe(l.index % 4 === 3);
    expect(ops.flatMap((o) => o.weights).reduce((n, w) => n + w.count, 0)).toBe(
      params.perLayer[l.index]!.total,
    );
  }
  const compact = extractStructuralHfConfig({
    ...raw,
    text_config: { ...cfg, mtp: { ...cfg.mtp, comment: "discard" } },
  });
  expect(JSON.stringify(compact)).not.toContain("discard");
  const round = parseHfConfig(compact);
  expect(round.layers).toEqual(spec.layers);
  expect(round.numMtpLayers).toBe(1);
  expect(round.engram).toEqual(spec.engram);
  expect(parse({ engram_cpu_offload: false }).engram?.cpuOffload).toBe(false);
});

it("rejects unverified layer numbers, compression, head widths and incomplete draft layouts", () => {
  for (const ple_layer_ids of [[0], [49], [2, 2], []]) expect(() => parse({ ple_layer_ids })).toThrow();
  for (const patch of [
    { hc_count: 1 },
    { indexer_compress_ratio: 8 },
    { ple_embed_dim: 2559 },
    { mtp: null },
    { mtp: { ...cfg.mtp, layer_types: ["linear_attention"] } },
    { mtp_use_dedicated_embeddings: true },
  ])
    expect(() => parse(patch)).toThrow();
});

it("charges the packed slab once and uses separate ring, GDN and PLE scheduler groups", () => {
  const kv = analyzeKvPerToken(spec, 2);
  expect(kv.bytesPerToken).toBe(12 * (2 * 2 * 256 * 2 + (128 * 2) / 4));
  expect(kv.perLayer[3]?.formula).toContain("QSA");
  expect(kv.fixedStateBytesPerSeq).toBe(
    36 * (48 * 128 * 128 * 4 + (48 + 2 * 16) * 128 * 3 * 2) + 12 * 4 * (128 * 2 + 24) + 9 * 4 * 2560 * 2,
  );
  const current = plan();
  expect(current.weightAnatomy.engramHostDramBytes).toBe(51200245760 * 2);
  expect(current.fourQuestions.q1Fit.blockers).toEqual([]);
  const slot = 512 * 256 * 4 + (512 / 4) * 128 * 2 + 4 * (128 * 2 + 24);
  expect(current.fourQuestions.q2Capacity).toMatchObject({
    effectiveBlockSize: 512,
    kvBytesPerBlock: 12 * slot + 9 * 4 * 2560 * 2,
    totalFixedLinearStateBytes: 0,
    linearStatePooledInBlocks: true,
    blocksPerMaxSeq: 64 + 3 + 1 + 1,
  });
  const mtp = plan({ speculativeConfig: { method: "mtp", num_speculative_tokens: 1 } });
  expect(mtp.fourQuestions.q2Capacity).toMatchObject({
    effectiveBlockSize: 512,
    kvBytesPerBlock: 13 * (slot + 4 * (128 * 2 + 24)) + 10 * 4 * 2560 * 2,
    blocksPerMaxSeq: 64 + (3 + 1) * 2 + 1,
  });
});
it("prevents unsupported PLE pipeline splits and flags cache configurations beyond the verified domain", () => {
  const blockers = (o: Partial<DeployPlanInput>) => plan(o).fourQuestions.q1Fit.blockers.map((f) => f.id);
  for (const version of ["v0.30.0", "v0.32.0rc"] as const)
    expect(blockers({ version, ppSize: 2 })).toContain("calc-ple-pp");
  for (const version of ["v0.34.0", "main"] as const) {
    expect(blockers({ version, ppSize: 2 })).not.toContain("calc-ple-pp");
    expect(blockers({ version, ppSize: 2 })).not.toContain("calc-qsa-pp-layout");
    expect(blockers({ version, ppSize: 16 })).toContain("calc-qsa-pp-layout");
  }
  expect(blockers({ kvCacheDtype: "int8" })).toContain("calc-qsa-pool-domain");
  expect(blockers({ speculativeConfig: { method: "ngram", num_speculative_tokens: 5 } })).toContain(
    "calc-qsa-ring",
  );
});
it("projects QSA scheduler groups onto PP workers before charging the local slabs", () => {
  const opts = { block: 512, tp: 8, k: 1, globalMtp: 1 };
  const slot = 512 * 256 * 4 + (512 / 4) * 128 * 2 + 8 * (128 * 2 + 24);
  const first = qsaLayout(spec, spec.layers.slice(0, 24), opts);
  const last = qsaLayout(spec, spec.layers.slice(24), opts);
  expect(first).toMatchObject({
    slots: 6,
    pleGroups: 1,
    gdnGroups: 3,
    extraBlocks: 9,
    bytesPerBlock: 6 * slot + 10 * 4 * 2560 * 2,
  });
  expect(last).toMatchObject({
    slots: 7,
    pleGroups: 1,
    gdnGroups: 3,
    extraBlocks: 9,
    bytesPerBlock: 7 * slot,
    pleBytes: 0,
  });
  // A short pipeline stage may own only two QSA and nine GDN layers.
  // Interleaving across the three global state groups requires three slots.
  expect(qsaLayout(spec, spec.layers.slice(0, 11), opts)).toMatchObject({ slots: 3, gdnGroups: 3 });
});
