import { describe, expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../../sim/modelspec/catalog";
import { pack, unpack } from "./archive";
import { importConfig, withQuant } from "./importModel";
import { defaultLoad } from "./performance";
import { changePlan, solve, starter } from "./plan";
import { planParams, readLoad, readModel, readPlan } from "./route";
import { runSearch } from "./search";

const m = catalog[0]!;
const w = { ...defaultLoad, first: 1250, qps: 1.2, isolated: true, percentile: "P50" as const };
const s = starter(m);
describe("portable deployment plan", () => {
  for (const preset of catalog)
    it("reopens " + preset.id + " on the same structure and settings", () => {
      const plan = starter(preset);
      const data = unpack(pack({ m: preset, s: plan, w }, "测试"));
      expect(data.m).toBe(preset);
      expect(data.w).toEqual(w);
      const url = planParams(preset, plan, w);
      expect(readModel(url)).toBe(preset);
      expect(readLoad(url)).toEqual(w);
      expect(readPlan(preset, url)).toEqual(data.s);
      expect(solve(data.m, data.s).commands).toEqual(solve(preset, plan).commands);
    });
  it("round-trips asymmetric pools, explicit false flags and device placement", () => {
    const p = changePlan(s, {
      split: true,
      instanceCount: 2,
      connector: "NixlConnector",
      inflight: 492,
      ppSize: 2,
      useV2ModelRunner: false,
      visibleDevices: [1, 2, 5, 6],
      enableEp: false,
      cudagraphMode: "NONE",
      decode: {
        ...s.decode,
        instanceCount: 3,
        weightPrecision: "bf16",
        dpSize: 4,
        tpSize: 2,
        enableEp: true,
        enableEplb: true,
        numRedundantExperts: 16,
        cardId: "a2-64g",
        useV2ModelRunner: true,
      },
    });
    const restored = unpack(pack({ m, s: p, w }, "双池"));
    expect(restored.s).toMatchObject({
      enableEp: false,
      visibleDevices: [1, 2, 5, 6],
      useV2ModelRunner: false,
      connector: "NixlConnector",
      decode: { useV2ModelRunner: true, enableEp: true, cardId: "a2-64g", numRedundantExperts: 16 },
    });
    expect(solve(m, restored.s).commands).toEqual(solve(m, p).commands);
    expect(solve(m, restored.s).pd?.clusterTotals).toEqual(solve(m, p).pd?.clusterTotals);
  });
  it("keeps a pinned source as user supplied and strips paths and unrelated metadata", () => {
    const local = importConfig(
      JSON.stringify({ ...(m.raw as object), privateInfo: "sensitive" }),
      { kind: "hub", repo: "team/foo", revision: "2".repeat(40) },
      "my model",
    );
    const quant = withQuant(
      local,
      JSON.stringify({
        "model.layers.0.mlp.experts.1.gate_proj.weight": "W4A8",
        model_quant_type: "W4A8",
        path: "sensitive",
        publisher: "sensitive",
      }),
      "team/bar",
      "f".repeat(40),
    );
    const plan = {
      ...s,
      cliModelName: "/secret/data",
      numSpecTokens: 2,
      speculativeConfig: {
        method: "eagle",
        model: "/secret/model",
        num_speculative_tokens: 2,
        anything: "sensitive",
      },
    };
    const raw = pack({ m: quant, s: plan, w }, "精度");
    expect(raw).not.toMatch(/sensitive|secret/);
    const restored = unpack(raw);
    expect(restored.m.name).toBe(local.name);
    expect(restored.m.origin).toEqual({ ...local.origin, kind: "local" });
    expect(restored.m.quant).toEqual(quant.quant);
    expect(restored.m.source.quantPrecisionMap).toEqual(quant.source.quantPrecisionMap);
    expect(restored.m.params).toEqual(local.params);
    const url = planParams(local, plan, w);
    expect(url.toString()).not.toMatch(/sensitive|secret/);
    expect(readModel(url).name).toBe(local.name);
  });
  it("does not resolve a preset ID against another repository or a conflicting embedded config", () => {
    const file = JSON.parse(pack({ m, s, w }, "example"));
    const restore = (changes: object) =>
      unpack(JSON.stringify({ ...file, model: { ...file.model, ...changes } }));
    expect(() => restore({ repo: "other-repo/other" })).toThrow();
    expect(() => restore({ config: { hidden_size: 4096 } })).toThrow();
  });
  it("rejects incomplete, invalid or no longer reproducible configurations", () => {
    const file = JSON.parse(pack({ m, s, w }, "draft"));
    const testFile = () => unpack(JSON.stringify(file));
    file.settings.tp = "0";
    expect(testFile).toThrow();
    file.settings.tp = String(s.tpSize);
    file.model.revision = "a".repeat(40);
    expect(testFile).toThrow();
    expect(() => pack({ m, s, w: { ...w, output: 0 } }, "bad")).toThrow();
  });
});

it("keeps skeleton provenance on disk and in links", () => {
  const model = importConfig(JSON.stringify(m.raw), { kind: "estimate" }, "72B 估算");
  expect(unpack(pack({ m: model, s, w }, "估算")).m.origin.kind).toBe("estimate");
  expect(readModel(planParams(model, s)).origin.kind).toBe("estimate");
});
it("keeps implicit ngram proposals out of the standalone draft path on disk and in links", () => {
  const ngram = {
    ...s,
    numSpecTokens: 3,
    speculativeConfig: { model: "[ngram]", num_speculative_tokens: 3 },
  };
  const data = unpack(pack({ m, s: ngram, w }, "ngram"));
  expect(data.s.speculativeConfig?.model).toBe("[ngram]");
  expect(readPlan(m, planParams(m, ngram)).speculativeConfig?.model).toBe("[ngram]");
});

it("round-trips applied joint and fixed-scheduler search candidates with exact field parity against row.next", () => {
  const qwen = getCatalogModel("qwen3-8b")!;
  const load = { ...defaultLoad, input: 1024, output: 256, budget: 3, concurrency: 8 };
  const assertExactCandidateParity = (expected: ReturnType<typeof starter>) => {
    const archived = unpack(pack({ m: qwen, s: expected, w: load }, "cand"));
    const linked = readPlan(qwen, planParams(qwen, expected, load));
    for (const restored of [archived.s, linked]) {
      expect(restored).toEqual(expected);
      expect(solve(qwen, restored, load.isolated).commands).toEqual(
        solve(qwen, expected, load.isolated).commands,
      );
    }
  };

  const asymmetricBase = changePlan(starter(qwen), {
    split: true,
    connector: "NixlConnector",
    inflight: 1536,
    maxModelLen: 12288,
    maxNumBatchedTokens: 4096,
    maxNumSeqs: 40,
    cudagraphMode: "PIECEWISE",
    maxCudagraphCaptureSize: 32,
    cudagraphCaptureSizes: [8, 16, 32],
    blockSize: 32,
    decode: {
      ...starter(qwen).decode,
      maxModelLen: 20480,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 80,
      cudagraphMode: "FULL_DECODE_ONLY",
      maxCudagraphCaptureSize: 64,
      cudagraphCaptureSizes: [8, 16, 32, 64],
      blockSize: 32,
    },
  });

  const jointFound = runSearch({
    m: qwen,
    s: asymmetricBase,
    w: load,
    concurrent: load.concurrency,
    mode: "all",
    morePrecisions: false,
    schedulerMode: "joint",
  });
  const jointColoc = jointFound.rows.find((r) => !r.next.split)!;
  const jointPd = jointFound.rows.find((r) => r.next.split)!;
  expect(jointColoc).toBeDefined();
  expect(jointPd).toBeDefined();
  expect(jointPd.next.inflight).toBe(2048);
  assertExactCandidateParity(jointColoc.next);
  assertExactCandidateParity(jointPd.next);

  const fixedAsymFound = runSearch({
    m: qwen,
    s: asymmetricBase,
    w: load,
    concurrent: load.concurrency,
    mode: "all",
    morePrecisions: false,
    schedulerMode: "fixed",
  });
  expect(fixedAsymFound.rows.some((r) => !r.next.split)).toBe(false);
  const fixedAsymPd = fixedAsymFound.rows.find((r) => r.next.split)!;
  expect(fixedAsymPd).toBeDefined();
  expect(fixedAsymPd.next.inflight).toBe(1536);
  assertExactCandidateParity(fixedAsymPd.next);

  const colocFixedBase = changePlan(starter(qwen), {
    maxModelLen: 12288,
    maxNumBatchedTokens: 4096,
    maxNumSeqs: 40,
    cudagraphMode: "PIECEWISE",
    maxCudagraphCaptureSize: 32,
    cudagraphCaptureSizes: [8, 16, 32],
    blockSize: 32,
  });
  const fixedSymFound = runSearch({
    m: qwen,
    s: colocFixedBase,
    w: load,
    concurrent: load.concurrency,
    mode: "all",
    morePrecisions: false,
    schedulerMode: "fixed",
  });
  const fixedColoc = fixedSymFound.rows.find((r) => !r.next.split)!;
  const fixedPd = fixedSymFound.rows.find((r) => r.next.split)!;
  expect(fixedColoc).toBeDefined();
  expect(fixedPd).toBeDefined();
  assertExactCandidateParity(fixedColoc.next);
  assertExactCandidateParity(fixedPd.next);

  for (const autoTag of ["auto", "-1"] as const) {
    const autoBase = changePlan(starter(qwen), { autoMaxModelLen: autoTag });
    const autoFound = runSearch({
      m: qwen,
      s: autoBase,
      w: load,
      concurrent: load.concurrency,
      mode: "all",
      morePrecisions: false,
      schedulerMode: "fixed",
    });
    const autoColoc = autoFound.rows.find((r) => !r.next.split)!;
    const autoPd = autoFound.rows.find((r) => r.next.split)!;
    expect(autoColoc).toBeDefined();
    expect(autoColoc.next.autoMaxModelLen).toBe(autoTag);
    expect(autoColoc.next.maxModelLen).toBe(40960);
    expect(autoPd).toBeDefined();
    expect(autoPd.next.autoMaxModelLen).toBeUndefined();
    expect(autoPd.next.maxModelLen).toBe(40960);
    expect(autoPd.next.decode.maxModelLen).toBe(40960);
    assertExactCandidateParity(autoColoc.next);
    assertExactCandidateParity(autoPd.next);
  }
});
