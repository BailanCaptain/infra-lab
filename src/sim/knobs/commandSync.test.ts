import { describe, expect, it } from "vitest";
import { parseVllmServeCommand } from "../doctor/cliParser";
import {
  DEFAULT_SANDBOX_CONTEXT,
  extractKnobSelectionsFromCommand,
  type KnobSandboxContext,
  mergeKnobsIntoBaseCommand,
} from "./index";

describe("commandSync · extractKnobSelectionsFromCommand & lossless mergeKnobsIntoBaseCommand", () => {
  const realWorldMultiLineCmd = [
    "#!/usr/bin/env bash",
    "source /usr/local/Ascend/ascend-toolkit/set_env.sh",
    "export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3",
    "export HCCL_BUFFSIZE=200",
    "export CUSTOM_TEAM_TAG=prod-canary",
    "export VLLM_ASCEND_ENABLE_NZ=1",
    "",
    "vllm serve /models/DeepSeek-V3-W8A8 \\",
    "  --served-model-name ds-v3-prod \\",
    "  --host 0.0.0.0 \\",
    "  --port 8080 \\",
    "  --tensor-parallel-size 4 \\",
    "  --max-model-len 32768 \\",
    "  --trust-remote-code \\",
    "  --quantization ascend \\",
    "  --gpu-memory-utilization 0.90 \\",
    "  --max-num-batched-tokens 4096 \\",
    '  --additional-config \'{"weight_nz_mode":1,"refresh":true,"ascend_compilation_config":{"enable_npugraph_ex":true}}\'',
  ].join("\n");

  it("extracts env vars, nested additional_config keys, and cli_core flags from a real vllm serve script", () => {
    const extracted = extractKnobSelectionsFromCommand(realWorldMultiLineCmd, "v0.34.0");

    expect(extracted.selections.env_ascend_rt_visible_devices).toBe("0,1,2,3");
    expect(extracted.selections.env_hccl_buffsize).toBe(200);
    expect(extracted.selections.env_retired_enable_nz).toBe("1");
    expect(extracted.selections.cfg_weight_nz_mode).toBe(1);
    expect(extracted.selections.cfg_enable_npugraph_ex).toBe(true);
    expect(extracted.selections.cli_quantization).toBe("ascend");
    expect(extracted.selections.cli_gpu_memory_utilization).toBe(0.9);
    expect(extracted.selections.cli_max_num_batched_tokens).toBe(4096);
    expect(extracted.matchedKnobIds.length).toBeGreaterThanOrEqual(8);
  });

  it("does not materialize implicit shutdown defaults when changing one unrelated knob", () => {
    expect(
      extractKnobSelectionsFromCommand(
        "vllm serve MODEL_PATH -tp 4 -dp 2 --enable-expert-parallel --quantization ascend --gpu-memory-utilization 0.9",
        "v0.34.0",
      ).selections,
    ).not.toHaveProperty("cli_shutdown_timeout");
    expect(
      extractKnobSelectionsFromCommand("vllm serve MODEL_PATH --shutdown-timeout 0", "v0.34.0").selections
        .cli_shutdown_timeout,
    ).toBe(0);
  });
  it("extracts kv-transfer-config, ec-transfer-config, enable-eplb, and shutdown-timeout", () => {
    const pdCmd = [
      "HCCL_OP_EXPANSION_MODE=AIV vllm serve /models/Qwen3-235B \\",
      "  --enable-eplb \\",
      "  --shutdown-timeout 120 \\",
      "  --kv-cache-dtype int8 \\",
      "  --max-num-seqs 128 \\",
      '  --kv-transfer-config \'{"kv_connector":"MooncakeConnectorV2","kv_role":"kv_consumer","kv_ip":"10.0.0.8","kv_port":14579,"kv_connector_extra_config":{"use_layerwise":true}}\' \\',
      '  --ec-transfer-config \'{"ec_connector":"ECMemcacheConnector","ec_role":"ec_both","ec_connector_extra_config":{"recv_buffer_tokens":4096}}\'',
    ].join("\n");

    const extracted = extractKnobSelectionsFromCommand(pdCmd, "main");
    expect(extracted.selections.env_hccl_op_expansion_mode).toBe("AIV");
    expect(extracted.selections.cli_enable_eplb).toBe(true);
    expect(extracted.selections.cli_shutdown_timeout).toBe(120);
    expect(extracted.selections.cli_kv_cache_dtype).toBe("int8");
    expect(extracted.selections.cli_max_num_seqs).toBe(128);
    expect(extracted.selections.cli_kv_transfer_connector).toBe("MooncakeConnectorV2");
    expect(extracted.selections.cli_kv_transfer_use_layerwise).toBe(true);
    expect(extracted.selections.cli_ec_recv_buffer_tokens).toBe(4096);
  });

  it("losslessly patches only modified knobs while preserving healthy flags, comments, custom exports, and unmanaged JSON keys", () => {
    const ctx: KnobSandboxContext = {
      ...DEFAULT_SANDBOX_CONTEXT,
      version: "v0.34.0",
      soc: "A3",
      tpSize: 4,
      dpSize: 1,
      epEnabled: false,
      pdRole: "none",
    };

    const merged = mergeKnobsIntoBaseCommand(
      realWorldMultiLineCmd,
      {
        env_hccl_buffsize: 512,
        env_task_queue_enable: "1",
        cfg_weight_nz_mode: 0,
        cfg_enable_cpu_binding: true,
        cli_gpu_memory_utilization: 0.85,
      },
      ctx,
      { removedKnobIds: ["env_retired_enable_nz"] },
    );

    expect(merged.usedFallbackTemplate).toBe(false);
    // Healthy user flags & preamble MUST stay intact
    expect(merged.commandText).toContain("source /usr/local/Ascend/ascend-toolkit/set_env.sh");
    expect(merged.commandText).toContain("export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3");
    expect(merged.commandText).toContain("export CUSTOM_TEAM_TAG=prod-canary");
    expect(merged.commandText).toContain("vllm serve /models/DeepSeek-V3-W8A8");
    expect(merged.commandText).toContain("--served-model-name ds-v3-prod");
    expect(merged.commandText).toContain("--host 0.0.0.0");
    expect(merged.commandText).toContain("--port 8080");
    expect(merged.commandText).toContain("--max-model-len 32768");
    expect(merged.commandText).toContain("--trust-remote-code");
    expect(merged.commandText).toContain("--quantization ascend");

    // Modified & added knobs patched in place
    expect(merged.commandText).toContain("export HCCL_BUFFSIZE=512");
    expect(merged.commandText).not.toContain("HCCL_BUFFSIZE=200");
    expect(merged.commandText).toContain("export TASK_QUEUE_ENABLE=1");
    expect(merged.commandText).not.toContain("VLLM_ASCEND_ENABLE_NZ");
    expect(merged.commandText).toContain("--gpu-memory-utilization 0.85");
    expect(merged.commandText).not.toContain("--gpu-memory-utilization 0.90");

    // Unmanaged JSON keys preserved alongside patched keys
    expect(merged.additionalConfigObj.weight_nz_mode).toBe(0);
    expect(merged.additionalConfigObj.enable_cpu_binding).toBe(true);
    expect(merged.additionalConfigObj.refresh).toBe(true);
    expect(
      (merged.additionalConfigObj.ascend_compilation_config as Record<string, unknown>).enable_npugraph_ex,
    ).toBe(true);

    // Merged command round-trips cleanly through parseVllmServeCommand with 0 parse errors
    const reparsed = parseVllmServeCommand(merged.commandText, { version: "v0.34.0" });
    expect(reparsed.parseDiagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(reparsed.model).toBe("/models/DeepSeek-V3-W8A8");
    expect(reparsed.servedModelName).toBe("ds-v3-prod");
    expect(reparsed.port).toBe(8080);
    expect(reparsed.envVars.ASCEND_RT_VISIBLE_DEVICES).toBe("0,1,2,3");
    expect(reparsed.envVars.HCCL_BUFFSIZE).toBe("512");
    expect(reparsed.envVars.TASK_QUEUE_ENABLE).toBe("1");
    expect(reparsed.envVars.VLLM_ASCEND_ENABLE_NZ).toBeUndefined();
    expect(reparsed.gpuMemoryUtilization).toBe(0.85);
    expect(reparsed.additionalConfig?.weight_nz_mode).toBe(0);
    expect(reparsed.additionalConfig?.enable_cpu_binding).toBe(true);
    expect(reparsed.additionalConfig?.refresh).toBe(true);

    // Arbitrary unmanaged JSON keys are also preserved verbatim in merged output
    const withCustomJson = mergeKnobsIntoBaseCommand(
      'vllm serve /models/qwen --additional-config \'{"weight_nz_mode":1,"custom_untracked_flag":"keep-me"}\'',
      { cfg_enable_cpu_binding: true },
      ctx,
    );
    expect(withCustomJson.additionalConfigObj.custom_untracked_flag).toBe("keep-me");
    expect(withCustomJson.additionalConfigObj.enable_cpu_binding).toBe(true);
    expect(withCustomJson.additionalConfigObj.weight_nz_mode).toBe(1);
  });

  it("patches single-line inline-env command & kv-transfer-config while preserving kv_ip/kv_port and compilation keys", () => {
    const singleLine = [
      "ASCEND_RT_VISIBLE_DEVICES=0,1 HCCL_BUFFSIZE=128 vllm serve /data/qwen3-32b",
      "--port 9001",
      "--enable-sleep-mode",
      '--compilation-config \'{"cudagraph_mode":"PIECEWISE","custom_pass":true}\'',
      '--kv-transfer-config \'{"kv_connector":"MooncakeConnectorV2","kv_role":"kv_consumer","kv_ip":"10.1.2.3","kv_port":14579}\'',
    ].join(" ");

    const ctx: KnobSandboxContext = {
      ...DEFAULT_SANDBOX_CONTEXT,
      version: "main",
      soc: "A3",
      graphMode: "FULL_DECODE_ONLY",
      sleepMode: false,
      pdRole: "decode",
      tpSize: 2,
      dpSize: 1,
      epEnabled: false,
    };

    const merged = mergeKnobsIntoBaseCommand(
      singleLine,
      {
        env_hccl_buffsize: 512,
        cli_kv_transfer_use_layerwise: true,
      },
      ctx,
    );

    expect(merged.commandText).toContain("ASCEND_RT_VISIBLE_DEVICES=0,1");
    expect(merged.commandText).toContain("HCCL_BUFFSIZE=512");
    expect(merged.commandText).toContain("--port 9001");
    expect(merged.commandText).not.toContain("--enable-sleep-mode");

    const reparsed = parseVllmServeCommand(merged.commandText, { version: "main" });
    expect(reparsed.parseDiagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(reparsed.compilationConfig?.cudagraph_mode).toBe("FULL_DECODE_ONLY");
    expect(reparsed.compilationConfig?.custom_pass).toBe(true);
    expect(reparsed.kvTransferConfig?.kv_ip).toBe("10.1.2.3");
    expect(reparsed.kvTransferConfig?.kv_port).toBe(14579);
    expect(
      (reparsed.kvTransferConfig?.kv_connector_extra_config as Record<string, unknown>)?.use_layerwise,
    ).toBe(true);
  });

  it("falls back cleanly to standard template when baseCommandText has no vllm serve statement", () => {
    const merged = mergeKnobsIntoBaseCommand(
      "# just a comment without serve",
      { env_hccl_buffsize: 512 },
      DEFAULT_SANDBOX_CONTEXT,
    );
    expect(merged.usedFallbackTemplate).toBe(true);
    expect(merged.commandText).toContain("vllm serve");
    expect(merged.commandText).toContain("HCCL_BUFFSIZE=512");
  });

  it("P1-3: preserves >53-bit JSON integers without emitting rawJSON wrapper objects", () => {
    const mainCtx: KnobSandboxContext = {
      ...DEFAULT_SANDBOX_CONTEXT,
      version: "main",
      tpSize: 8,
      dpSize: 1,
      epEnabled: false,
      pdRole: "none",
    };

    const merged = mergeKnobsIntoBaseCommand(
      "vllm serve /models/Qwen3-8B --port 8080",
      { cfg_eplb_stair_rank_transfer_limit: "9007199254740993" },
      mainCtx,
    );
    expect(merged.usedFallbackTemplate).toBe(false);
    expect(merged.commandText).toContain('"rank_transfer_limit":9007199254740993');
    expect(merged.commandText).not.toContain("rawJSON");
    expect(merged.commandText).not.toContain("9007199254740992");

    // Also preserve >53-bit int already present in base command's --additional-config when merging another knob
    const baseWithUnsafeInt =
      'vllm serve /models/Qwen3-8B --additional-config \'{"eplb_config":{"stair_config":{"rank_transfer_limit":9007199254740993}}}\'';
    const extracted = extractKnobSelectionsFromCommand(baseWithUnsafeInt, "main");
    expect(extracted.selections.cfg_eplb_stair_rank_transfer_limit).toBe("9007199254740993");

    const mergedSibling = mergeKnobsIntoBaseCommand(
      baseWithUnsafeInt,
      { ...extracted.selections, cfg_enable_cpu_binding: true },
      mainCtx,
    );
    expect(mergedSibling.commandText).toContain('"rank_transfer_limit":9007199254740993');
    expect(mergedSibling.commandText).toContain('"enable_cpu_binding":true');
    expect(mergedSibling.commandText).not.toContain("rawJSON");
    expect(mergedSibling.commandText).not.toContain("9007199254740992");
  });

  it("P1-4: recognizes nohup, setsid, env, numactl, docker, and path-qualified vllm/python wrappers", () => {
    const nohupCmd = "nohup vllm serve /models/Qwen3-8B --port 8080 > vllm.log 2>&1 &";
    const mergedNohup = mergeKnobsIntoBaseCommand(
      nohupCmd,
      { env_hccl_buffsize: 512, cfg_enable_cpu_binding: true },
      DEFAULT_SANDBOX_CONTEXT,
    );
    expect(mergedNohup.usedFallbackTemplate).toBe(false);
    expect(mergedNohup.commandText).toContain("export HCCL_BUFFSIZE=512");
    expect(mergedNohup.commandText).toContain("nohup vllm serve /models/Qwen3-8B --port 8080");
    expect(mergedNohup.commandText).toContain(
      "--additional-config '{\"enable_cpu_binding\":true}' > vllm.log 2>&1 &",
    );

    const wrapperCases = [
      "/opt/venv/bin/vllm serve /models/Qwen3-8B --port 8000",
      "setsid env HCCL_BUFFSIZE=200 /usr/bin/python3 -m vllm.entrypoints.openai.api_server --model /models/Qwen3-8B --port 8000",
      "numactl --cpunodebind=0 --membind=0 vllm serve /models/Qwen3-8B --port 8000",
      "docker exec -it vllm_ctr vllm serve /models/Qwen3-8B --port 8000",
    ];
    for (const cmd of wrapperCases) {
      const res = mergeKnobsIntoBaseCommand(cmd, { env_hccl_buffsize: 512 }, DEFAULT_SANDBOX_CONTEXT);
      expect(res.usedFallbackTemplate).toBe(false);
      expect(res.commandText).toContain("/models/Qwen3-8B");
      expect(res.commandText).toContain("HCCL_BUFFSIZE=512");
    }
  });

  it("P2-2: strips leading log timestamps in both extractKnobSelectionsFromCommand and mergeKnobsIntoBaseCommand", () => {
    const logPrefixed = [
      "2026-04-01 10:00:00 INFO export HCCL_BUFFSIZE=200",
      "2026-04-01 10:00:01 INFO vllm serve /models/Qwen3-8B --port 8080 --gpu-memory-utilization 0.9",
    ].join("\n");

    const extracted = extractKnobSelectionsFromCommand(logPrefixed, "v0.34.0");
    expect(extracted.selections.env_hccl_buffsize).toBe(200);
    expect(extracted.selections.cli_gpu_memory_utilization).toBe(0.9);

    const merged = mergeKnobsIntoBaseCommand(
      logPrefixed,
      { env_hccl_buffsize: 512, cli_gpu_memory_utilization: 0.85 },
      DEFAULT_SANDBOX_CONTEXT,
    );
    expect(merged.usedFallbackTemplate).toBe(false);
    expect(merged.commandText).not.toContain("2026-04-01");
    expect(merged.commandText).toContain("export HCCL_BUFFSIZE=512");
    expect(merged.commandText).toContain(
      "vllm serve /models/Qwen3-8B --port 8080 --gpu-memory-utilization 0.85",
    );
  });

  it("handles dotted --additional-config.<path>, underscored CLI flags, KV connector removal, and epEnabled fixes", () => {
    // 1. Dotted --additional-config.weight_nz_mode replaced cleanly on edit
    const dotted = mergeKnobsIntoBaseCommand(
      "vllm serve /models/Qwen3-8B --additional-config.weight_nz_mode 1",
      { cfg_weight_nz_mode: 0 },
      DEFAULT_SANDBOX_CONTEXT,
    );
    expect(dotted.commandText).not.toContain("--additional-config.weight_nz_mode");
    expect(dotted.commandText).toContain('"weight_nz_mode":0');

    // 2. Underscored CLI flag `--max_num_seqs 64` removed cleanly
    const underscored = mergeKnobsIntoBaseCommand(
      "vllm serve /models/Qwen3-8B --max_num_seqs 64 --port 9090",
      {},
      DEFAULT_SANDBOX_CONTEXT,
      { removedKnobIds: ["cli_max_num_seqs"] },
    );
    expect(underscored.commandText).not.toContain("max_num_seqs");
    expect(underscored.commandText).not.toContain("max-num-seqs");
    expect(underscored.commandText).toContain("--port 9090");

    // 3. Clearing cli_kv_transfer_connector removes --kv-transfer-config
    const kvRemoved = mergeKnobsIntoBaseCommand(
      'vllm serve /models/Qwen3-8B --kv-transfer-config \'{"kv_connector":"AscendStoreConnector","kv_role":"kv_both"}\'',
      {},
      DEFAULT_SANDBOX_CONTEXT,
      { removedKnobIds: ["cli_kv_transfer_connector"] },
    );
    expect(kvRemoved.commandText).not.toContain("--kv-transfer-config");
    expect(kvRemoved.commandText).not.toContain("AscendStoreConnector");

    // 4. Enabling context.epEnabled emits --enable-expert-parallel
    const epFixed = mergeKnobsIntoBaseCommand(
      "vllm serve /models/Qwen3-30B-A3B -tp 4 --enable-eplb",
      { cli_enable_eplb: true },
      { ...DEFAULT_SANDBOX_CONTEXT, modelKind: "moe", tpSize: 4, epEnabled: true },
    );
    expect(epFixed.commandText).toContain("--enable-expert-parallel");

    // 5. P2-21: Missing kv_role in base --kv-transfer-config marks kvChanged=true and writes back synthesized kv_role
    const kvRoleSynthesized = mergeKnobsIntoBaseCommand(
      `vllm serve /models/Qwen3-8B --kv-transfer-config '{"kv_connector":"MooncakeConnectorV2"}'`,
      { cli_kv_transfer_connector: "MooncakeConnectorV2" },
      { ...DEFAULT_SANDBOX_CONTEXT, pdRole: "decode" },
    );
    const reparsedKv = parseVllmServeCommand(kvRoleSynthesized.commandText, { version: "v0.34.0" });
    expect(reparsedKv.kvTransferConfig?.kv_role).toBe("kv_consumer");
  });
});
