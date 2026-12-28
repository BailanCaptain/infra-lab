import { describe, expect, it } from "vitest";
import { resolveParamRuleVersion } from "./paramVersionResolver";
import {
  formatVersionProvenanceNotice,
  normalizeAscendTargetVersionInput,
  normalizeVersionInput,
  resolveHistoricalReplayVersion,
} from "./versionNormalization";

describe("versionNormalization (Wave 1 centralized legacy compatibility + provenance)", () => {
  const twoVerWindow = ["v0.34.0", "main"] as const;

  it("normalizes retired v0.30.0 and v0.32.0rc to v0.34.0 when narrowed, while staying passthrough in 4-version mode", () => {
    // 4-version active window (Wave 1 current state)
    const active4 = normalizeVersionInput("v0.30.0", { source: "url" });
    expect(active4).toEqual({
      ok: true,
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.30.0",
      versionSource: "url",
      wasLegacyRedirect: false,
    });

    // 2-version active window (Wave 3 post-cutover state)
    const redirected30 = normalizeVersionInput("v0.30.0", {
      activeWindow: twoVerWindow,
      source: "url",
    });
    expect(redirected30).toEqual({
      ok: true,
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });
    expect(redirected30.ok && formatVersionProvenanceNotice(redirected30)).toContain("v0.30.0");
    expect(redirected30.ok && formatVersionProvenanceNotice(redirected30)).toContain("v0.34.0");

    const redirected32 = normalizeAscendTargetVersionInput("v0.32.0rc", {
      activeWindow: twoVerWindow,
      source: "hardware-overlay",
    });
    expect(redirected32).toEqual({
      ok: true,
      requestedVersion: "v0.32.0rc",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });
  });

  it("keeps rfork strictly distinct and rejects unknown version strings", () => {
    const rforkAllowed = normalizeVersionInput("rfork", {
      activeWindow: twoVerWindow,
      allowRfork: true,
      source: "url",
    });
    expect(rforkAllowed).toEqual({
      ok: true,
      requestedVersion: "rfork",
      effectiveVersion: "rfork",
      versionSource: "url",
      wasLegacyRedirect: false,
    });

    const rforkRejected = normalizeAscendTargetVersionInput("rfork", { activeWindow: twoVerWindow });
    expect(rforkRejected.ok).toBe(false);

    for (const bad of ["v0.23.0", "v0.99.0", "latest", "", 42, null]) {
      expect(normalizeVersionInput(bad, { activeWindow: twoVerWindow }).ok, String(bad)).toBe(false);
    }
  });

  it("maps MeasuredHistoricalVersion cleanly across 4-version and 2-version active windows", () => {
    expect(resolveHistoricalReplayVersion("v0.30.0", ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"])).toBe(
      "v0.30.0",
    );
    expect(resolveHistoricalReplayVersion("v0.30.0", twoVerWindow)).toBe("v0.34.0");
    expect(resolveHistoricalReplayVersion("v0.24.0", twoVerWindow)).toBe("v0.34.0");
  });
});

describe("paramVersionResolver (Co-Audit P2-06 path-aware resolver & enable_fused_mc2=3 fix)", () => {
  const twoVerWindow = ["v0.34.0", "main"] as const;

  it("resolves enable_fused_mc2=3 to v0.34.0 instead of forcing main (verified 4fdaeb39:ascend_config.py:784-798)", () => {
    const res = resolveParamRuleVersion({
      commandText: `vllm serve Qwen/Qwen3-30B-A3B --additional-config '{"enable_fused_mc2": 3}'`,
      coupling: { enableFusedMc2: 3 },
      activeWindow: twoVerWindow,
    });
    expect(res.version).toBe("v0.34.0");
  });

  it("models kv_trace as v0.34.0-only, npu_op_timeout_seconds as main-only, and shared_engram.endpoint vs endpoints", () => {
    const kvTrace = resolveParamRuleVersion({
      commandText: `vllm serve Qwen/Qwen3-8B --additional-config '{"kv_trace": {"enabled": true, "action": "log"}}'`,
      activeWindow: twoVerWindow,
    });
    expect(kvTrace.version).toBe("v0.34.0");

    const timeout = resolveParamRuleVersion({
      commandText: `vllm serve Qwen/Qwen3-8B --additional-config '{"npu_op_timeout_seconds": 60}'`,
      activeWindow: twoVerWindow,
    });
    expect(timeout.version).toBe("main");

    const engramSingular = resolveParamRuleVersion({
      commandText: `vllm serve Qwen/Qwen3-8B --additional-config '{"shared_engram": {"endpoint": "127.0.0.1:9000"}}'`,
      activeWindow: twoVerWindow,
    });
    expect(engramSingular.version).toBe("v0.34.0");

    const engramPlural = resolveParamRuleVersion({
      commandText: `vllm serve Qwen/Qwen3-8B --additional-config '{"shared_engram": {"endpoints": ["127.0.0.1:9000"]}}'`,
      activeWindow: twoVerWindow,
    });
    expect(engramPlural.version).toBe("main");

    // P2-04: dotted CLI flags, double-quoted escaped JSON, cross-flag isolation, and version conflict
    expect(
      resolveParamRuleVersion({
        commandText: `vllm serve Qwen/Qwen3-8B --additional-config.shared_engram.endpoints '["127.0.0.1:9000"]'`,
        activeWindow: twoVerWindow,
      }).version,
    ).toBe("main");
    expect(
      resolveParamRuleVersion({
        commandText: `vllm serve Qwen/Qwen3-8B --additional-config.kv_trace.enabled true`,
        activeWindow: ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"],
      }).version,
    ).toBe("v0.34.0");
    expect(
      resolveParamRuleVersion({
        commandText: `vllm serve Qwen/Qwen3-8B --additional-config "{\\"shared_engram\\":{\\"endpoints\\":[\\"127.0.0.1:9000\\"]}}"`,
        activeWindow: twoVerWindow,
      }).version,
    ).toBe("main");
    expect(
      resolveParamRuleVersion({
        commandText: `vllm serve Qwen/Qwen3-8B --speculative-config '{"npu_op_timeout_seconds":30}'`,
        activeWindow: twoVerWindow,
      }).version,
    ).toBe("v0.34.0");
    const conflict = resolveParamRuleVersion({
      commandText: `vllm serve Qwen/Qwen3-8B --additional-config '{"kv_trace":{"enabled":true},"npu_op_timeout_seconds":30}'`,
      activeWindow: twoVerWindow,
    });
    expect(conflict.hasVersionConflict).toBe(true);
    expect(conflict.reason).toContain("冲突");
  });
});
