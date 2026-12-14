import { describe, expect, it } from "vitest";
import {
  BASELINE_KNOB_CONTEXT,
  classifyUniversalWorkbenchInput,
  createSharedWorkbenchEnvStore,
  deriveKnobContextFromCommand,
} from "./workbenchContext";

describe("workbenchContext: universal paste classifier, command derivation & shared env", () => {
  it("classifies HF config.json, vllm serve command, Ascend error logs, and knob queries accurately", () => {
    const cfg = classifyUniversalWorkbenchInput(
      JSON.stringify({ model_type: "qwen3", hidden_size: 4096, num_hidden_layers: 36 }),
    );
    expect(cfg?.kind).toBe("config-json");

    const cmd = classifyUniversalWorkbenchInput(
      "export HCCL_BUFFSIZE=1024\nvllm serve /models/Qwen3-30B-A3B -tp 4 --enable-expert-parallel",
    );
    expect(cmd?.kind).toBe("serve-command");

    const log = classifyUniversalWorkbenchInput(
      "2026-04-12 10:12:35.402 ERROR [Worker_TP0] [Rank 0] EI0006 Getting socket times out!",
    );
    expect(log?.kind).toBe("logs-or-metrics");

    const knob = classifyUniversalWorkbenchInput("enable_fused_mc2");
    expect(knob?.kind).toBe("knob-query");

    // Timestamped INFO line containing vllm serve should route to script import, not generic INFO log
    const infoServe = classifyUniversalWorkbenchInput(
      "2026-04-12 10:00:01 INFO vllm serve /models/Qwen3-8B -tp 2 --gpu-memory-utilization 0.90",
    );
    expect(infoServe?.kind).toBe("serve-command");
  });

  it("derives KnobSandboxContext from vllm serve command, resets stale booleans, and reports unmapped values honestly", () => {
    const res = deriveKnobContextFromCommand(
      `vllm serve /models/Qwen3-30B-A3B-W8A8 -tp 4 -dp 2 --enable-expert-parallel --enable-sleep-mode --load-format rfork --compilation-config '{"cudagraph_mode":"PIECEWISE"}'`,
      BASELINE_KNOB_CONTEXT,
    );
    expect(res.context.tpSize).toBe(4);
    expect(res.context.dpSize).toBe(2);
    expect(res.context.epEnabled).toBe(true);
    expect(res.context.sleepMode).toBe(true);
    expect(res.context.rforkEnabled).toBe(true);
    expect(res.context.graphMode).toBe("PIECEWISE");
    expect(res.context.modelKind).toBe("moe");
    expect(res.unmappedNotes).toEqual([]);

    // Switching to a plain command without those flags must NOT leave sticky booleans true
    const plain = deriveKnobContextFromCommand("vllm serve /models/Qwen3-8B -tp 1", res.context);
    expect(plain.context.epEnabled).toBe(false);
    expect(plain.context.sleepMode).toBe(false);
    expect(plain.context.rforkEnabled).toBe(false);
    expect(plain.context.loraEnabled).toBe(false);

    // Log-prefixed vllm serve line should still derive -tp 4, EP=true, MoE cleanly
    const logPrefixed = deriveKnobContextFromCommand(
      "2026-04-12 10:00:01 INFO vllm serve /models/Qwen3-30B-A3B-W8A8 -tp 4 --enable-expert-parallel --quantization ascend",
      BASELINE_KNOB_CONTEXT,
    );
    expect(logPrefixed.context.tpSize).toBe(4);
    expect(logPrefixed.context.epEnabled).toBe(true);
    expect(logPrefixed.context.modelKind).toBe("moe");

    // Arbitrary positive TP/PP/DP/EP integers (e.g. TP=6, PP=8, DP=3) propagate losslessly without union truncation
    const arbitrary = deriveKnobContextFromCommand(
      "vllm serve /models/Qwen3-30B-A3B -tp 6 -pp 8 -dp 3 --enable-expert-parallel",
      BASELINE_KNOB_CONTEXT,
    );
    expect(arbitrary.context.tpSize).toBe(6);
    expect(arbitrary.context.ppSize).toBe(8);
    expect(arbitrary.context.dpSize).toBe(3);
    expect(arbitrary.topology).toEqual({ tpSize: 6, ppSize: 8, dpSize: 3, epSize: 18 });
    expect(arbitrary.unmappedNotes).toEqual([]);
    expect(arbitrary.derivedLabels).toContain("TP=6");
    expect(arbitrary.derivedLabels).toContain("PP=8");
    expect(arbitrary.derivedLabels).toContain("DP=3");
  });

  it("backs shared workbench env with Zustand and preserves arbitrary positive TP/PP/DP/EP across tabs", () => {
    const store = createSharedWorkbenchEnvStore();
    store.update({ cardId: "a3-die64g", version: "main", modelPresetId: "qwen3-30b-a3b", tpSize: 4 });
    expect(store.getState().hardwareFamily).toBe("A3");
    expect(store.store.getState().env.tpSize).toBe(4);

    store.update({ tpSize: 6, ppSize: 8, dpSize: 3, epSize: 18 });
    expect(store.getState()).toMatchObject({ tpSize: 6, ppSize: 8, dpSize: 3, epSize: 18 });

    // Invalid non-positive numbers are safely rejected without corrupting existing state
    store.update({ tpSize: 0, ppSize: -2 });
    expect(store.getState().tpSize).toBe(6);
    expect(store.getState().ppSize).toBe(8);

    // Mirror updates do not bump userEditSeq; explicit applyUserEnvChange tracks seq and touchedKeys
    expect(store.getLastUserPatch().seq).toBe(0);
    store.applyUserEnvChange({ cardId: "950dt-128g" });
    expect(store.getLastUserPatch().seq).toBe(1);
    expect(store.getState().hardwareFamily).toBe("A5");
    expect(store.getLastUserPatch().touchedKeys.has("cardId")).toBe(true);
    expect(store.getLastUserPatch().touchedKeys.has("hardwareFamily")).toBe(true);
    store.applyUserEnvChange({ version: "v0.30.0" });
    expect(store.getLastUserPatch().seq).toBe(2);
    expect(store.getLastUserPatch().touchedKeys.has("version")).toBe(true);
    expect(store.getLastUserPatch().touchedKeys.has("cardId")).toBe(true);
  });
});
