import { describe, expect, it } from "vitest";
import { parseVllmServeCommand } from "./cliParser";
import { runSingleConfigDoctor } from "./configDoctor";

describe("cliParser Docker & nested shell isolation (Red-Team B2 P2-10, P2-11, P2-12)", () => {
  it("P2-10: isolates Docker container env from host exports unless explicitly forwarded via -e / --env", () => {
    const leakedBefore = [
      "export ASCEND_RT_VISIBLE_DEVICES=6,7 HCCL_BUFFSIZE=512 VLLM_USE_V2_MODEL_RUNNER=1",
      "docker run ascend vllm serve Qwen/Qwen3-8B -tp 2",
    ].join("\n");
    const parsed = parseVllmServeCommand(leakedBefore);
    expect(parsed.model).toBe("Qwen/Qwen3-8B");
    expect(parsed.couplingInput.tpSize).toBe(2);
    expect(parsed.envVars).toEqual({});
    expect(parsed.visibleDevices).toBeNull();
    expect(parsed.parseDiagnostics).toEqual([]);

    const doctor = runSingleConfigDoctor(leakedBefore, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    expect(doctor.parsed.visibleDevices).toBeNull();
    expect(doctor.parsed.envVars).toEqual({});
    expect(doctor.effectiveInput.useV2ModelRunner).toBeUndefined();
    expect(doctor.findings.some((f) => f.id === "d5-cann-env-var-classification")).toBe(false);

    // Explicit -e VAR (inherit from host), -e KEY=VAL, --env=KEY=VAL, and -eKEY=VAL forward cleanly
    const explicitForward = [
      "export ASCEND_RT_VISIBLE_DEVICES=6,7 HOST_ONLY=secret",
      "INLINE_HOST=321 docker run -itd -e ASCEND_RT_VISIBLE_DEVICES -e INLINE_HOST -e HCCL_BUFFSIZE=256 --env=VLLM_LOGGING_LEVEL=INFO -eOMP_NUM_THREADS=8 ascend vllm serve Qwen/Qwen3-8B -tp 2",
    ].join("\n");
    const forwarded = parseVllmServeCommand(explicitForward);
    expect(forwarded.visibleDevices).toEqual([6, 7]);
    expect(forwarded.envVars).toEqual({
      ASCEND_RT_VISIBLE_DEVICES: "6,7",
      INLINE_HOST: "321",
      HCCL_BUFFSIZE: "256",
      VLLM_LOGGING_LEVEL: "INFO",
      OMP_NUM_THREADS: "8",
    });
    expect(forwarded.envVars.HOST_ONLY).toBeUndefined();
  });

  it("P2-11: seeds nested shell (-c) inside docker run with effective container environment", () => {
    const cmd = `docker run -e TP=4 -e MODEL_ID=Qwen/Qwen3-8B ascend bash -c 'export EXTRA=1; vllm serve "$MODEL_ID" -tp "$TP"'`;
    const parsed = parseVllmServeCommand(cmd);
    expect(parsed.model).toBe("Qwen/Qwen3-8B");
    expect(parsed.couplingInput.tpSize).toBe(4);
    expect(parsed.envVars).toEqual({
      TP: "4",
      MODEL_ID: "Qwen/Qwen3-8B",
      EXTRA: "1",
    });
    expect(parsed.parseDiagnostics).toEqual([]);
  });

  it("P2-12: resolves combined shell option bundles (-lc, -euxc), --entrypoint vllm, and diagnoses unresolved docker wrappers", () => {
    const bashLc = parseVllmServeCommand(`docker run ascend bash -lc 'vllm serve Qwen/Qwen3-8B -tp 4'`);
    expect(bashLc.model).toBe("Qwen/Qwen3-8B");
    expect(bashLc.couplingInput.tpSize).toBe(4);
    expect(bashLc.parseDiagnostics).toEqual([]);

    const shEuxc = parseVllmServeCommand(
      `docker run -e TP=8 ascend /bin/sh -euxo pipefail -c 'vllm serve Qwen/Qwen3-8B -tp "$TP"'`,
    );
    expect(shEuxc.model).toBe("Qwen/Qwen3-8B");
    expect(shEuxc.couplingInput.tpSize).toBe(8);
    expect(shEuxc.parseDiagnostics).toEqual([]);

    const entrypointSpace = parseVllmServeCommand(
      `docker run --entrypoint vllm ascend serve Qwen/Qwen3-8B -tp 4`,
    );
    expect(entrypointSpace.model).toBe("Qwen/Qwen3-8B");
    expect(entrypointSpace.couplingInput.tpSize).toBe(4);
    expect(entrypointSpace.parseDiagnostics).toEqual([]);

    const entrypointEq = parseVllmServeCommand(
      `docker run --entrypoint=/usr/local/bin/vllm ascend serve Qwen/Qwen3-8B -tp 4`,
    );
    expect(entrypointEq.model).toBe("Qwen/Qwen3-8B");
    expect(entrypointEq.couplingInput.tpSize).toBe(4);
    expect(entrypointEq.parseDiagnostics).toEqual([]);

    const entrypointDoubleDash = parseVllmServeCommand(
      `docker run --entrypoint vllm -- ascend serve Qwen/Qwen3-8B -tp 4`,
    );
    expect(entrypointDoubleDash.model).toBe("Qwen/Qwen3-8B");
    expect(entrypointDoubleDash.couplingInput.tpSize).toBe(4);
    expect(entrypointDoubleDash.parseDiagnostics).toEqual([]);

    const doubleDashImage = parseVllmServeCommand(`docker run -- ascend vllm serve Qwen/Qwen3-8B -tp 4`);
    expect(doubleDashImage.model).toBe("Qwen/Qwen3-8B");
    expect(doubleDashImage.couplingInput.tpSize).toBe(4);
    expect(doubleDashImage.parseDiagnostics).toEqual([]);

    // Unresolvable docker run wrapper emits a clear error diagnostic instead of silent zero-error pass
    for (const badDocker of [
      `docker run ascend /workspace/start_custom.sh`,
      `docker run -d --name vllm_ctr ascend`,
      `docker run ascend bash -lc 'python other_script.py'`,
    ]) {
      const unresolved = parseVllmServeCommand(badDocker);
      expect(unresolved.model).toBeNull();
      expect(unresolved.parseDiagnostics.some((d) => d.severity === "error")).toBe(true);
      const doc = runSingleConfigDoctor(badDocker, {
        mode: "full",
        hardwareFamily: "A2",
        version: "v0.30.0",
      });
      expect(doc.hasBlockers).toBe(true);
      expect(doc.errors.length).toBeGreaterThan(0);
    }
  });
});
