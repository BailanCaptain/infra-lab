import { describe, expect, it } from "vitest";
import { buildCurrentPlanCliHint, evaluateDeployPlan } from "./deployCalculator";

describe("speculative decoding defaults", () => {
  for (const [model, method] of [
    ["deepseek-v4-flash-0731", "dspark"],
    ["deepseek-v4-1-flash-1017", "dspark"],
    ["deepseek-v4-flash", "mtp"],
    ["qwen3.5-27b", "mtp"],
    ["glm-5-3-flash", "mtp"],
    ["qwen3-8b", "ngram"],
  ] as const) {
    it(`keeps weight, cache, CLI and plan consistent for ${model} (${method})`, () => {
      const input = {
        model,
        cardId: "a3-die64g",
        version: "v0.34.0",
        weightPrecision: "w8a8_dynamic",
        tpSize: 4,
        dpSize: 4,
        enableEp: true,
        maxModelLen: 8192,
        numSpecTokens: 3,
      } as const;
      const bare = evaluateDeployPlan(input);
      const explicit = evaluateDeployPlan({
        ...input,
        speculativeConfig: { method, num_speculative_tokens: 3 },
      });
      expect(bare.weightAnatomy).toEqual(explicit.weightAnatomy);
      expect(bare.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(
        explicit.fourQuestions.q2Capacity.kvBytesPerBlock,
      );
      expect(bare.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(
        explicit.fourQuestions.q2Capacity.blocksPerMaxSeq,
      );
      expect(bare.inputSummary.speculativeConfig).toMatchObject({ method, num_speculative_tokens: 3 });
      expect(buildCurrentPlanCliHint(bare)).toContain('"method":"' + method + '"');
      expect(buildCurrentPlanCliHint(bare)).toBe(buildCurrentPlanCliHint(explicit));
      expect(bare.weightAnatomy.specDraftBytes > 0).toBe(method !== "ngram");
      const lookup = evaluateDeployPlan({
        ...input,
        speculativeConfig: { method: "ngram", num_speculative_tokens: 3 },
      });
      expect(lookup.weightAnatomy.specDraftBytes).toBe(0);
      expect(lookup.inputSummary.speculativeConfig?.method).toBe("ngram");
    });
  }
});
