import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { evaluateDeployPlan } from "../../../sim/modelspec/deployCalculator";
import { compactQuantDescription, parseQuantModelDescription } from "../../../sim/modelspec/modelResolution";
import { withQuant } from "./importModel";
import { solve, starter } from "./plan";

const m = getCatalogModel("qwen3.5-397b-a17b")!;
const base = {
  "model.language_model.layers.0.mlp.experts.0.gate_proj.weight": "W4A8_DYNAMIC",
  "model.language_model.layers.0.linear_attn.in_proj_qkv.weight": "FLOAT",
  "model.language_model.layers.0.linear_attn.out_proj.weight": "W8A8_DYNAMIC",
  "model.language_model.layers.0.linear_attn.in_proj_z.weight": "FLOAT",
  "model.language_model.layers.0.linear_attn.in_proj_b.weight": "W8A8_DYNAMIC",
  "model.language_model.layers.0.linear_attn.in_proj_a.weight": "W8A8_DYNAMIC",
};
function pack(group_size: number, mtp = false) {
  return withQuant(
    m,
    JSON.stringify({
      group_size,
      ...base,
      ...(mtp
        ? {
            "mtp.layers.0.mlp.experts.0.gate_proj.weight": "FLOAT",
            "mtp.layers.0.self_attn.o_proj.weight": "FLOAT",
            "mtp.fc.weight": "FLOAT",
          }
        : {}),
    }),
  );
}
describe("Ascend ModelSlim checkpoint layout", () => {
  it("keeps draft layers outside the decoder even when numbering restarts", () => {
    const x = pack(0, true);
    const map = x.source.quantPrecisionMap!;
    expect(map.layers[0]?.expertPrecisionCounts).toEqual({ W4A8_DYNAMIC: 1 });
    expect(map.layers[0]?.modules.o_proj).toBe("W8A8_DYNAMIC");
    expect(map.layers[60]?.modules).toMatchObject({ experts: "FLOAT", o_proj: "FLOAT", eh_proj: "FLOAT" });
    expect(map.groupSize).toBe(0);
    expect(solve(x, starter(m), false).plans[0]!.weightAnatomy.totalPointBytes).toBe(
      solve(pack(0), starter(m), false).plans[0]!.weightAnatomy.totalPointBytes,
    );
    expect(() =>
      withQuant(m, JSON.stringify({ ...base, "mtp.layers.1.self_attn.q_proj.weight": "FLOAT" })),
    ).toThrow("层号");
  });
  it("avoids overwriting z with the scalar GDN gates and isolates vision layers", () => {
    const x = withQuant(
      m,
      JSON.stringify({ ...base, "vision_model.layers.0.self_attn.o_proj.weight": "FLOAT" }),
    );
    expect(x.source.quantPrecisionMap?.layers[0]?.modules).toMatchObject({
      linear_z_proj: "FLOAT",
      linear_a_proj: "W8A8_DYNAMIC",
      linear_b_proj: "W8A8_DYNAMIC",
      o_proj: "W8A8_DYNAMIC",
    });
  });
  it("retains conditional table markers in portable quantization descriptions", () => {
    const raw = JSON.stringify({
      "ple_embedding.ngram_embedding.shard_1.quant_type": "INT8_SYM",
      "model.layers.3.engram.embed.weight": "BF16",
      file_path: "PRIVATE",
    });
    const modules = compactQuantDescription(raw);
    expect(modules).not.toContain("PRIVATE");
    expect(parseQuantModelDescription(modules)?.precisionMap?.conditionalTables).toEqual({
      ple: "int8",
      engram: { 3: "bf16" },
    });
  });
  it("blocks unsupported group-wise W4A8 on all four pinned engines without blocking per-channel weights", () => {
    for (const version of ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"] as const) {
      const q = (group: number) =>
        solve(pack(group), { ...starter(m), version }, false).plans[0]!.fourQuestions.q1Fit.blockers.map(
          (b) => b.id,
        );
      expect(q(128)).toContain("calc-w4a8-group-size");
      expect(q(0)).not.toContain("calc-w4a8-group-size");
    }
  });
});

it("charges only declared expert projections and warns when an EP footprint is an average", () => {
  const s = starter(m);
  const read = (keys: string[]) => {
    const desc = Object.fromEntries(
      keys.map((k) => ["model.layers.0.mlp.experts." + k + ".weight", "FLOAT"]),
    );
    const bound = withQuant(m, JSON.stringify({ model_quant_type: "W4A8_DYNAMIC", group_size: 0, ...desc }));
    return solve(bound, s, false).plans[0]!;
  };
  const base = solve(m, s, false).plans[0]!.weightAnatomy;
  const one = read(["0.gate_proj", "0.up_proj", "0.down_proj"]);
  expect(one.weightAnatomy.routedExpertBytes - base.routedExpertBytes).toBe((3 * 4096 * 1024 * 1.5) / 8);
  expect(one.weightAnatomy.quantScaleBytes - base.quantScaleBytes).toBe((-(2 * 1024 + 4096) * 16) / 8);
  expect(one.fourQuestions.q1Fit.warnings.some((w) => w.id === "calc-expert-layout-incomplete")).toBe(true);
  const down = read(["6.down_proj"]);
  expect(down.weightAnatomy.routedExpertBytes - base.routedExpertBytes).toBe((4096 * 1024 * 1.5) / 8);
  expect(down.weightAnatomy.quantScaleBytes - base.quantScaleBytes).toBe((-4096 * 16) / 8);
  const merged = read(["6.gate_up_proj"]);
  expect(merged.weightAnatomy.routedExpertBytes - base.routedExpertBytes).toBe((2 * 4096 * 1024 * 1.5) / 8);
  expect(merged.weightAnatomy.quantScaleBytes - base.quantScaleBytes).toBe((-2 * 1024 * 16) / 8);
  expect(() => read(["512.gate_proj"])).toThrow(/专家/);
  expect(() => read(["1.gate_proj", "1.w1"])).toThrow(/重复/);
});

it("drops an old expert precision map only when the suggested export changes", () => {
  const common = {
    model: m.id,
    version: "v0.34.0" as const,
    tpSize: 8,
    dpSize: 2,
    enableEp: true,
    cardId: "a3-die64g" as const,
    maxModelLen: 8192,
  };
  const map = parseQuantModelDescription(
    JSON.stringify(
      Object.fromEntries(
        Array.from({ length: 60 }, (_, i) => ["model.layers." + i + ".mlp.experts.weight", "FLOAT"]),
      ),
    ),
  )!.precisionMap!;
  const choose = (weightPrecision: "bf16" | "w8a8_dynamic", bound: boolean) =>
    evaluateDeployPlan({ ...common, weightPrecision, ...(bound ? { quantPrecisionMap: map } : {}) })
      .fourQuestions.q4Recommendation;
  const baseline = choose("w8a8_dynamic", false);
  expect(baseline.recommendedPrecision).toBe("w8a8_dynamic");
  expect(choose("bf16", true)).toMatchObject({
    recommendedPrecision: baseline.recommendedPrecision,
    recommendedTp: baseline.recommendedTp,
    recommendedPp: baseline.recommendedPp,
    recommendedEnableEp: baseline.recommendedEnableEp,
  });
  expect(choose("w8a8_dynamic", true).recommendedPp).not.toBe(baseline.recommendedPp);
});
