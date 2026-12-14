import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { buildCurrentPlanCliHint, evaluateDeployPlan } from "../../../sim/modelspec/deployCalculator";
import {
  bindCheckpoint,
  checkpoints,
  modelslimLoader,
  weightCatalog,
} from "../../../sim/modelspec/modelslim";
import { importSingleDeployScript } from "../../../sim/modelspec/scriptImporter";
import { SimDataLoadError, setGlobalSimJsonLoaderOptionsForTest } from "../../../sim/shared/simJsonLoader";
import { pack, unpack } from "./archive";
import { defaultLoad } from "./performance";
import { solve, starter } from "./plan";
import { planParams, readModel } from "./route";

const m = getCatalogModel("qwen3.5-397b-a17b")!;
const [q4, q8] = checkpoints(m);
describe("ModelScope public weight recipes", () => {
  it("binds only the reviewed model and revision, persisting the digest instead of raw modules", () => {
    const model = bindCheckpoint(m, q4!.revision);
    const c = { m: model, s: starter(model), w: defaultLoad };
    const params = planParams(model, c.s, c.w);
    expect(params.get("weightRev")).toBe(q4!.revision);
    expect(readModel(params).source.quantPrecisionMap).toEqual(model.source.quantPrecisionMap);
    const json = pack(c, "Ascend");
    expect(json.length).toBeLessThan(9000);
    expect(json).not.toContain("mlp.experts");
    const b = unpack(json);
    expect(b.m.quant).toEqual(model.quant);
    expect(b.m.source.quantPrecisionMap).toEqual(model.source.quantPrecisionMap);
    expect(() => unpack(json.replace(q4!.descriptionSha256, "0".repeat(64)))).toThrow("摘要");
    expect(() => unpack(json.replace(q4!.repo, "other/Qwen"))).toThrow("仓库");
    params.set("weightRev", "f".repeat(40));
    expect(() => readModel(params)).toThrow("权重提交");
    expect(() => bindCheckpoint(getCatalogModel("qwen3-8b")!, q8!.revision)).toThrow("权重提交");
    expect(() => bindCheckpoint({ ...m, origin: { ...m.origin, kind: "local" } }, q4!.revision)).toThrow(
      "权重提交",
    );
  });
  it("restores per-channel W4 routed experts, BF16 gates and INT8 QKV, with no draft pollution", () => {
    const bound = bindCheckpoint(m, q4!.revision);
    const map = bound.source.quantPrecisionMap!;
    expect(map.layers[0]?.expertPrecisionCounts).toEqual({ W4A8_DYNAMIC: 1536 });
    expect(map.layers[3]?.modules.q_proj).toBe("W8A8_DYNAMIC");
    expect(map.layers[0]?.modules.linear_z_proj).toBe("FLOAT");
    expect(map.layers[60]?.expertPrecisionCounts).toEqual({ FLOAT: 1536 });
    const s = starter(m);
    const r = solve(bound, s, false).plans[0]!;
    expect(r.weightAnatomy.routedExpertBytes).toBe((60 * 64 * 3 * 1024 * 4096) / 2);
    const routedScales = 60 * 64 * (2 * 1024 + 4096) * 16;
    const qkvScales = 15 * ((2 * 32 * 256) / 4 + 2 * 256) * 8;
    expect(r.weightAnatomy.quantScaleBytes).toBe(routedScales + qkvScales);
    expect(r.weightAnatomy.totalPointBytes / 2 ** 30).toBeCloseTo(27.67638, 4);
    expect(
      solve(bound, { ...s, weightPrecision: "w8a8_dynamic" }, false).plans[0]!.quantPrecisionMap,
    ).toBeUndefined();
    expect(m.source.quantPrecisionMap).toBeUndefined();
  });
  it("two GLM weight commits give distinct projections and account for QuaRot exactly once with MTP", () => {
    const model = getCatalogModel("glm-5-3-flash")!;
    const [a, b] = checkpoints(model).map((e) => bindCheckpoint(model, e.revision).source.quantPrecisionMap!);
    expect(a!.layers[3]!.modules.q_a_proj).toBe("W8A8_DYNAMIC");
    expect(b!.layers[3]!.modules.q_a_proj).toBe("FLOAT");
    expect(a!.layers[0]!.modules.f_a_proj).toBe("FLOAT");
    for (const mtp of [0, 1, 3]) {
      const report = (rotation: boolean) =>
        evaluateDeployPlan({
          model: model.id,
          cardId: "a3-die64g",
          weightPrecision: "w8a8_dynamic",
          tpSize: 8,
          dpSize: 2,
          enableEp: true,
          quantPrecisionMap: { ...a!, rotation },
          ...(mtp ? { speculativeConfig: { method: "glm5_next_mtp", num_speculative_tokens: mtp } } : {}),
        }).weightAnatomy;
      const on = report(true),
        off = report(false);
      expect(on.specDraftBytes - off.specDraftBytes).toBe(mtp ? 32 * 2 ** 20 : 0);
      expect(on.totalPointBytes - off.totalPointBytes).toBeCloseTo(mtp ? 32 * 2 ** 20 : 0, 3);
    }
  });
  it.each(["glm-5.2", "glm-5.3"])(
    "charges %s's replicated QuaRot tensor only to an active MTP owner",
    (id) => {
      const m = getCatalogModel(id)!;
      const w = checkpoints(m).find((x) => x.extra?.kind === "rot")!;
      const map = bindCheckpoint(m, w.revision).source.quantPrecisionMap!;
      expect(map.rotation).toBe(true);
      expect(w.extra!.bytes).toBe(72 * 2 ** 20);
      for (const version of ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"] as const) {
        for (const mtp of [0, 1, 3]) {
          const report = (rotation: boolean) =>
            evaluateDeployPlan({
              model: id,
              cardId: "a3-die64g",
              version,
              weightPrecision: "w8a8_dynamic",
              tpSize: 8,
              dpSize: 2,
              enableEp: true,
              quantPrecisionMap: { ...map, rotation },
              ...(mtp ? { speculativeConfig: { method: "mtp", num_speculative_tokens: mtp } } : {}),
            }).weightAnatomy;
          const on = report(true),
            off = report(false);
          expect(on.specDraftBytes - off.specDraftBytes).toBe(mtp ? w.extra!.bytes : 0);
          expect(on.totalPointBytes - off.totalPointBytes).toBeCloseTo(mtp ? w.extra!.bytes : 0, 4);
        }
      }
    },
  );
  it.each(["glm-5.2", "glm-5.3", "glm-5-3-flash"])(
    "counts one independent vocabulary shard per GLM draft head for %s",
    (id) => {
      const m = getCatalogModel(id)!;
      for (const w of checkpoints(m)) {
        const map = bindCheckpoint(m, w.revision).source.quantPrecisionMap!;
        const index = m.spec.numLayers;
        const e = map.layers[index]!;
        expect(e.modules["shared_head.head"]).toBe("FLOAT");
        const modules = { ...e.modules };
        delete modules["shared_head.head"];
        const shared = { ...map, layers: { ...map.layers, [index]: { ...e, modules } } };
        for (const tpSize of [8, 16])
          for (const tokens of [0, 1, 3]) {
            const report = (quantPrecisionMap: typeof map) =>
              evaluateDeployPlan({
                model: id,
                cardId: "a3-die64g",
                version: "v0.34.0",
                weightPrecision: "w8a8_dynamic",
                tpSize,
                dpSize: 16 / tpSize,
                enableEp: true,
                quantPrecisionMap,
                ...(tokens
                  ? {
                      speculativeConfig: {
                        method: id.endsWith("flash") ? "glm5_next_mtp" : "mtp",
                        num_speculative_tokens: tokens,
                      },
                    }
                  : {}),
              }).weightAnatomy;
            const own = report(map),
              tied = report(shared);
            const delta = tokens ? (m.spec.vocab * m.spec.hidden * 2) / tpSize : 0;
            expect(own.specDraftBytes - tied.specDraftBytes).toBe(delta);
            expect(own.embedLmHeadBytes).toBe(tied.embedLmHeadBytes);
            expect(own.totalPointBytes - tied.totalPointBytes).toBe(delta);
            if (tokens) expect(own.specDraftDetail?.evidenceNote).toContain("独立词表头");
          }
      }
    },
  );
  it("isolates duplicate key layouts and verifies every released catalog binding", () => {
    expect(weightCatalog.filter((x) => x.duplicateKeys?.length)).toHaveLength(2);
    for (const e of weightCatalog) {
      const model = getCatalogModel(e.model)!;
      expect(e.baseRevision).toBe(model.origin.revision);
      expect(e.tensorBytes - e.indexBytes).toBe(e.extra?.bytes ?? 0);
      if (e.duplicateKeys?.length) {
        expect(e.duplicateKeys).toHaveLength(6);
        expect(() => bindCheckpoint(model, e.revision)).toThrow("同名权重");
        continue;
      }
      const w = bindCheckpoint(model, e.revision);
      expect(w.source.quantPrecisionMap!.mappedLayerCount).toBeGreaterThanOrEqual(model.spec.numLayers);
      expect(e.layerOrder.length).toBe(w.source.quantPrecisionMap!.mappedLayerCount);
    }
  });
  it("distinguishes unhydrated/offline modelslim catalog errors from unknown revision mismatches", () => {
    setGlobalSimJsonLoaderOptionsForTest({ disableNodeFsFallback: true });
    modelslimLoader.resetForTest();
    try {
      expect(checkpoints(m)).toEqual([]);
      expect(() => bindCheckpoint(m, q4!.revision)).toThrow(SimDataLoadError);
      expect(() => bindCheckpoint(m, q4!.revision)).toThrow("公开权重校验目录尚未载入完成");
    } finally {
      setGlobalSimJsonLoaderOptionsForTest(null);
      modelslimLoader.resetForTest();
    }
    // Once hydrated, unknown revision still reports the business mismatch error.
    expect(() => bindCheckpoint(m, "f".repeat(40))).toThrow(
      "权重提交与当前模型不匹配，或本版尚未收录该权重。",
    );
  });
});

it("keeps the indexer dtype through CLI, alternate syntax, plan file, and both KV transfer endpoints", () => {
  const model = getCatalogModel("glm-5.2")!;
  const m = bindCheckpoint(model, checkpoints(model).find((e) => e.label === "W8A8C8")!.revision);
  const s = { ...starter(m), version: "v0.34.0" as const, indexerKvDtype: "int8" as const };
  const plan = solve(m, s).plans[0]!;
  const cli = buildCurrentPlanCliHint(plan);
  expect(cli).toContain("--attention-config.indexer_kv_dtype int8");
  expect(importSingleDeployScript(cli).extractedParams.indexerKvDtype).toBe("int8");
  const json = importSingleDeployScript(
    `vllm serve /model --attention-config '{"indexer_kv_dtype":"int8","backend":"CUSTOM"}'`,
  );
  expect(json.extractedParams.indexerKvDtype).toBe("int8");
  expect(json.unmappedFlags).toContain("--attention-config");
  const omitted = importSingleDeployScript("vllm serve /model --attention-config.indexer_kv_dtype mxfp4");
  expect(omitted.extractedParams.indexerKvDtype).toBeUndefined();
  expect(omitted.unmappedFlags).toContain("--attention-config.indexer_kv_dtype");
  const pd = {
    ...s,
    split: true,
    decode: { ...s.decode, weightPrecision: s.weightPrecision, kvCacheDtype: s.kvCacheDtype },
  };
  const mismatch = solve(m, pd).pd!;
  expect(mismatch.crossPoolChecks.kvDtypeAligned).toBe(false);
  expect(mismatch.crossPoolChecks.findings.some((w) => w.id === "pd-indexer-cache-mismatch")).toBe(true);
  const both = { ...pd, decode: { ...pd.decode, indexerKvDtype: "int8" as const } };
  const round = unpack(pack({ m, s: both, w: defaultLoad }, "C8"));
  expect(round.s.indexerKvDtype).toBe("int8");
  expect(round.s.decode.indexerKvDtype).toBe("int8");
  const aligned = solve(round.m, round.s).pd!;
  expect(aligned.crossPoolChecks.kvDtypeAligned).toBe(true);
  expect(aligned.prefillPlan.indexerLayout?.int8).toBe(16);
  expect(aligned.decodePlan.indexerLayout?.int8).toBe(16);
});
