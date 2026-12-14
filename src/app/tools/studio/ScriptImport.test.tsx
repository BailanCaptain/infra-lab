import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { importConfig } from "./importModel";
import { ScriptEstimate, ScriptSummary } from "./ScriptImport";
import { SAMPLE_DEPLOY_SCRIPTS } from "./scriptSamples";
import { scripts } from "./scripts";

const parse = (text: string) => scripts(text, undefined, "v0.34.0");
const guess = (text: string) =>
  renderToStaticMarkup(<ScriptEstimate result={parse(text)} onSelect={() => {}} />);
describe("script structure and precision evidence", () => {
  it("offers a skeleton only for unlisted weights with a scale clue", () => {
    expect(guess(SAMPLE_DEPLOY_SCRIPTS["single-unknown"].single!)).toContain("按名称推测骨架 · 72B");
    expect(guess("vllm serve /mnt/nfs/internal-235b-a22b-moe-ckpt -tp 8 --enable-expert-parallel")).toContain(
      "235B MoE",
    );
    expect(guess("vllm serve /mnt/nfs/corp-671b-mla-ckpt -tp 8 -pp 2 --enable-expert-parallel")).toContain(
      "671B MLA+MoE",
    );
    const opaque = guess("vllm serve /mnt/nfs/secret-corp-model-v3 -tp 4");
    expect(opaque).not.toContain("推测骨架");
    expect(opaque).toContain("config.json");
    expect(guess(SAMPLE_DEPLOY_SCRIPTS["single-ds-v3"].single!)).toBe("");
  });
  it("shows module counts and explains omitted independent speculative weights", () => {
    const customCfg = JSON.stringify({
      model_type: "qwen3",
      hidden_size: 4096,
      num_hidden_layers: 36,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      intermediate_size: 12288,
      vocab_size: 151936,
    });
    const quantDesc = JSON.stringify({
      model_quant_type: "W8A8_DYNAMIC",
      "model.layers.0.self_attn.q_proj.weight": "FLOAT",
      "model.layers.0.mlp.gate_proj.weight": "FLOAT",
      "model.layers.1.self_attn.q_proj.weight": "W8A8_DYNAMIC",
      "model.layers.1.mlp.gate_proj.weight": "W8A8_DYNAMIC",
      "lm_head.weight": "FLOAT",
    });
    const m = importConfig(customCfg, { kind: "local" }, "custom", quantDesc);
    const result = parse(
      `vllm serve /mnt/nfs/custom-qwen3 -tp 4 --quantization ascend --speculative-config '{"method":"eagle3","num_speculative_tokens":3}'`,
    );
    const html = renderToStaticMarkup(<ScriptSummary model={m} result={result} />);
    expect(html).toContain("保留浮点");
    expect(html).toContain("eagle3 × 3");
    expect(html).toContain("独立草稿权重");
    const implicitSpecScript = `vllm serve /models/Qwen3-8B -tp 2 --speculative-config '{"model":"/models/draft-qwen","num_speculative_tokens":3}'`;
    const inferred = renderToStaticMarkup(<ScriptSummary result={parse(implicitSpecScript)} />);
    expect(inferred).toContain("draft_model × 3");
    expect(inferred).not.toContain("mtp ×");
  });
});
