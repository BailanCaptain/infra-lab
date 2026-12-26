import { describe, expect, it } from "vitest";
import { parseAscendStartupLog } from "../../sim/modelspec/startupLogParser";
import {
  BASELINE_KNOB_CONTEXT,
  classifyUniversalWorkbenchInput,
  deriveKnobContextFromCommand,
} from "./workbenchContext";

describe("workbenchContext: universal paste classifier & command derivation", () => {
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

  it("P2-04: routes short startup memory lines to reconcile and short error lines to logs-or-metrics without misclassifying into tuning", () => {
    const cases: ReadonlyArray<{
      input: string;
      expectedKind: "logs-or-metrics" | "serve-command" | "knob-query";
      expectStartupMatch?: boolean;
    }> = [
      {
        input: "Loading model weights took 15.25 GiB",
        expectedKind: "logs-or-metrics",
        expectStartupMatch: true,
      },
      { input: "Model loading took 15.25 GiB", expectedKind: "logs-or-metrics", expectStartupMatch: true },
      {
        input: "Available KV cache memory: 40.88 GiB",
        expectedKind: "logs-or-metrics",
        expectStartupMatch: true,
      },
      {
        input: "ERROR [Rank 3] NPU out of memory",
        expectedKind: "logs-or-metrics",
        expectStartupMatch: false,
      },
      {
        input: "RuntimeError: NPU out of memory",
        expectedKind: "logs-or-metrics",
        expectStartupMatch: false,
      },
      {
        input: "Traceback (most recent call last):",
        expectedKind: "logs-or-metrics",
        expectStartupMatch: false,
      },
      { input: "ACL_ERROR_RT_MEMORY_ALLOCATION", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "EZ9999", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "EI0006", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      {
        input: "107030 CAPTURE_MODE_NOT_SUPPORT",
        expectedKind: "logs-or-metrics",
        expectStartupMatch: false,
      },
      { input: "161002", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "507011", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "EE1001", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "EH9999", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "EL0004", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "[ERROR] worker died", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "[CRITICAL]", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "[FATAL]", expectedKind: "logs-or-metrics", expectStartupMatch: false },
      { input: "vllm serve Qwen/Qwen3-8B", expectedKind: "serve-command" },
      { input: "HCCL_BUFFSIZE=256", expectedKind: "knob-query" },
    ];

    for (const c of cases) {
      const classified = classifyUniversalWorkbenchInput(c.input);
      expect(classified?.kind, c.input).toBe(c.expectedKind);
      if (c.expectStartupMatch !== undefined) {
        expect(parseAscendStartupLog(c.input).matchedLines.length > 0, c.input).toBe(c.expectStartupMatch);
      }
    }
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
});
