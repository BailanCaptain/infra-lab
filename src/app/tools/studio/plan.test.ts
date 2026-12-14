import { expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../../sim/modelspec/catalog";
import { evaluateDeployFit } from "../../../sim/modelspec/deployCalculator";
import { rankLocation } from "../../../sim/modelspec/placement";
import { parseHardwareDeployOverlayV2 } from "../../model/hardwareDeployOverlay";
import { resolveExperienceBackTarget } from "../../model/qwen-frame";
import { buildDeployViewSharedParams } from "../workbenchHandoff";
import { hardwareDeployment } from "./hardware";
import { withQuant } from "./importModel";
import { defaultLoad } from "./performance";
import { changePlan, solve, starter } from "./plan";
import { readLoad, readModel, readPlan } from "./route";

const m = getCatalogModel("qwen3-8b")!;
it("counts an odd Rank per A3 host as one whole physical card, even with DP packing", () => {
  const s = { ...starter(m), tpSize: 1, dpSize: 4, dpLocalSize: 1, visibleDevices: [7] };
  const out = solve(m, s);
  expect(out.nodes).toBe(4);
  expect(out.cards).toBe(4);
  expect(rankLocation(out.plans[0]!, 3)).toMatchObject({ node: 3, card: 3, die: 1, dp: 3 });
  const pd = solve(m, changePlan(s, { split: true, instanceCount: 2 }));
  expect(pd.nodes).toBe(12);
  expect(pd.cards).toBe(12);
});
it("resolves sparse devices consistently in accounting, commands and hardware", () => {
  const s = { ...starter(m), tpSize: 2, visibleDevices: [6, 1] };
  const out = solve(m, s);
  expect(out.nodes).toBe(1);
  expect(out.cards).toBe(2);
  expect(rankLocation(out.plans[0]!, 0)).toMatchObject({ card: 3, die: 0 });
  expect(out.commands[0]).toContain("ASCEND_RT_VISIBLE_DEVICES=6,1");
  const params = hardwareDeployment(m, s, out, 0)!.params;
  expect(parseHardwareDeployOverlayV2(params.get("deploy")!)).toMatchObject({
    mode: "single",
    pool: { visibleDevices: [6, 1] },
  });
});
it("reports incomplete, duplicate, or out-of-node device lists", () => {
  for (const visibleDevices of [[0], [5, 5], [0, 16]]) {
    const out = solve(m, { ...starter(m), tpSize: 2, visibleDevices });
    expect(out.verdict).toBe("blocked");
    expect(out.checks.some((c) => c.id === "VISIBLE_DEVICES")).toBe(true);
  }
});
it("prevents a stale module precision map leaking into another precision in split mode", () => {
  const bind = withQuant(m, JSON.stringify({ "model.layers.0.self_attn.q_proj.weight": "W4A8" }));
  const s = changePlan(starter(m), { split: true, weightPrecision: "bf16" });
  const expected = solve(m, s);
  expect(solve(bind, s).plans.map((p) => p.stages[2].pointEstimateBytes)).toEqual(
    expected.plans.map((p) => p.stages[2].pointEstimateBytes),
  );
});

it("keeps both pools, workload, rank and config revision when returning from the hardware module", () => {
  const model = getCatalogModel("qwen3.5-397b-a17b")!;
  const plan = changePlan(starter(model), {
    split: true,
    decode: { ...starter(model).decode, tpSize: 8, dpSize: 1, instanceCount: 3 },
  });
  const w = { ...defaultLoad, qps: 7.2 };
  const hardware = hardwareDeployment(model, plan, solve(model, plan), 1, w)!;
  const params = new URLSearchParams(hardware.href.split("?")[1] + "&rank=3");
  const back = resolveExperienceBackTarget(params);
  const ret = new URLSearchParams(back.to.split("?")[1]);
  expect(readModel(ret).id).toBe(model.id);
  expect(ret.get("rev")).toBe(model.origin.revision);
  expect(readPlan(model, ret).decode).toMatchObject({ tpSize: 8, dpSize: 1, instanceCount: 3 });
  expect(readLoad(ret).qps).toBe(7.2);
  expect(params.get("pool")).toBe("decode");
  expect(ret.get("pool")).toBe("decode");
  expect(ret.get("rank")).toBe("3");
  const embedded = JSON.parse(hardware.params.get("customModel")!);
  expect((embedded.text_config ?? embedded).num_hidden_layers).toBe(60);
});

it("keeps heterogeneous Decode settings after toggling deployment modes and changing Prefill", () => {
  const split = changePlan(starter(m), { split: true });
  const configured = changePlan(split, {
    decode: { ...split.decode, instanceCount: 3, cardId: "a2-64g", tpSize: 8, weightPrecision: "w4a8" },
  });
  const prefill = changePlan(configured, { weightPrecision: "w8a8_dynamic", tpSize: 2, cardId: "a3-die64g" });
  expect(prefill.decode).toEqual(configured.decode);
  expect(changePlan(changePlan(configured, { split: false }), { split: true }).decode).toEqual(
    configured.decode,
  );
});
it("removes EP-dependent options consistently on both sides", () => {
  const ep = {
    enableEp: true,
    enableSharedExpertDp: true,
    enableEplb: true,
    dynamicEplb: true,
    numRedundantExperts: 4,
  };
  const split = changePlan(starter(m), { split: true, ...ep });
  const off = changePlan(split, { enableEp: false, decode: { ...split.decode, enableEp: false } });
  for (const side of [off, off.decode]) {
    expect(side.enableSharedExpertDp).toBeUndefined();
    expect(side.dynamicEplb).toBeUndefined();
    expect(side.enableEplb).toBeUndefined();
    expect(side.numRedundantExperts).toBeUndefined();
  }
  expect(split.decode.enableEplb).toBe(true);
});
it("applies a ModelSlim map independently on each side and never when the pool precision differs", () => {
  const bound = withQuant(
    m,
    JSON.stringify({
      model_quant_type: "W4A8",
      "model.layers.0.self_attn.q_proj.weight": "FLOAT",
      "model.layers.0.mlp.gate_proj.weight": "W4A8",
    }),
  );
  const s = changePlan(starter(bound), { split: true, weightPrecision: "w4a8" });
  const hetero = { ...s, decode: { ...s.decode, weightPrecision: "bf16" as const } };
  const p = solve(bound, s).plans[0]!.stages[2].pointEstimateBytes;
  const uniform = solve(m, hetero);
  expect(p).not.toBe(uniform.plans[0]!.stages[2].pointEstimateBytes);
  const r = solve(bound, hetero);
  expect(r.plans[0]!.stages[2].pointEstimateBytes).toBe(p);
  expect(r.plans[1]!.stages[2].pointEstimateBytes).toBe(uniform.plans[1]!.stages[2].pointEstimateBytes);
});

it("starts every registered snapshot and teaching example on viable A3 geometry and graph mode", () => {
  const failures: string[] = [];
  for (const model of catalog) {
    const state = starter(model);
    const result = solve(model, state);
    const plan = result.plans[0]!;
    const fit = evaluateDeployFit({
      ...buildDeployViewSharedParams(state),
      model: model.spec,
      isCustomConfigJson: model.source.tier !== "preset",
      cliModelName: "MODEL_PATH",
    });
    const q = plan.fourQuestions;
    expect(fit, model.id).toMatchObject({
      verdict: q.q1Fit.verdict,
      blockers: q.q1Fit.blockers,
      warnings: q.q1Fit.warnings,
      silentRewrites: q.q1Fit.silentRewrites,
      oomStatus: q.q2Capacity.oomStatus,
      headroomStatus: plan.headroomStatus,
    });
    if (
      fit.verdict === "blocked" ||
      fit.oomStatus !== "fits" ||
      fit.headroomStatus === "overflow" ||
      result.support[0]!.unsupported
    )
      failures.push(model.id);
    expect(state.decode, model.id).toMatchObject({
      weightPrecision: state.weightPrecision,
      cudagraphMode: state.cudagraphMode,
      tpSize: state.tpSize,
      dpSize: state.dpSize,
      ppSize: state.ppSize,
    });
    expect(state.decode).not.toHaveProperty("decode");
    expect(state.maxModelLen).toBe(Math.min(16384, model.spec.maxPosition));
  }
  expect(failures).toEqual([]);
}, 60000);

it("uses a board example when available but preserves the explicit local weight map and support status", () => {
  const k = getCatalogModel("kimi-k3.1-pro")!;
  const s = starter(k);
  expect(s.weightPrecision).toBe("w4a8");
  expect(s.cudagraphMode).toBe("FULL_DECODE_ONLY");
  const out = solve(k, s);
  expect(out.support[0]?.weights?.repo).toBe("Eco-Tech/Kimi-K3.1-Pro-w4a8");
  const old = getCatalogModel("deepseek-v3.2")!;
  expect(solve(old, starter(old)).support[0]?.state).toBe("retired");
  const imported = withQuant(k, JSON.stringify({ "model.layers.0.self_attn.q_proj.weight": "W8A8_DYNAMIC" }));
  expect(starter(imported).weightPrecision).toBe("w8a8_dynamic");
});
