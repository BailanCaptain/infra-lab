import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { importConfig, withQuant } from "./importModel";
import { changePlan, solve, starter } from "./plan";
import { importPlan, scripts } from "./scripts";

const m = getCatalogModel("qwen3.5-397b-a17b")!;
it.each([false, true])("does not convert W4A8 to W8A8 on a review round trip, split = %s", (split) => {
  const current = changePlan(starter(m), { split });
  const [p, d] = solve(m, current).commands;
  const parsed = scripts(p!, d, current.version);
  const s = importPlan(m, parsed.bundle, current.version, current.cardId, current.decode.cardId, current);
  expect(s.weightPrecision).toBe("w4a8");
  expect(s.decode.weightPrecision).toBe("w4a8");
  expect(s.tpSize).toBe(4);
  expect(s.dpSize).toBe(2);
});
it("uses the quantization description for ambiguous --quantization ascend and surfaces explicit mismatches", () => {
  const q = withQuant(m, JSON.stringify({ "model.layers.0.self_attn.q_proj.weight": "W4A8" }));
  const cli = "vllm serve /weights/qwen --quantization ascend";
  const infer = (model: typeof m, cmd: string) =>
    importPlan(model, scripts(cmd, undefined, "v0.34.0").bundle, "v0.34.0", "a3-die64g");
  expect(infer(q, cli).weightPrecision).toBe("w4a8");
  expect(infer(q, cli.replace("ascend", "w8a8_dynamic")).weightPrecision).toBe("w8a8_dynamic");
  expect(infer(m, cli.replace("/weights/qwen", "/weights/qwen-w4a8")).weightPrecision).toBe("w4a8");
});
it("keeps field names of unsupported model features visible after local import without sharing their values", () => {
  const model = importConfig(
    JSON.stringify({
      model_type: "qwen2_5_vl",
      vision_config: { depth: 32 },
      text_config: {
        model_type: "qwen2",
        vocab_size: 152064,
        hidden_size: 3584,
        num_hidden_layers: 28,
        num_attention_heads: 28,
        num_key_value_heads: 4,
        intermediate_size: 18944,
        vendor_custom_bypass_dim: 512,
        internal_path: "/models/private",
      },
    }),
  );
  expect(model.spec.visionConfigOmitted).toBe(true);
  expect(model.spec.unrecognized).toContain("vendor_custom_bypass_dim");
  expect(model.source.compactConfigJson).not.toContain("/models/private");
});
