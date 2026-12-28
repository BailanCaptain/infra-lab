import { describe, expect, it } from "vitest";
import { importDeployScripts, importSingleDeployScript } from "./scriptImporter";

describe("scriptImporter: 宽容单脚本与 P+D 双脚本导入", () => {
  it("宽容提取全部算账参数、不因未知 flag 或 $VAR 返回 null，并透明列出 unmappedFlags / unresolvedEnvVars", () => {
    const script = `
export HCCL_BUFFSIZE=512
export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7
vllm serve $MY_INTERNAL_MODEL \\
  --tensor-parallel-size 8 \\
  --pipeline-parallel-size 2 \\
  --data-parallel-size 2 \\
  --data-parallel-size-local 1 \\
  --enable-expert-parallel \\
  --enable-eplb \\
  --eplb-config '{"num_redundant_experts":16}' \\
  --additional-config '{"enable_shared_expert_dp":true,"weight_nz_mode":2}' \\
  --quantization ascend \\
  --kv-cache-dtype int8 \\
  --max-model-len 32768 \\
  --max-num-batched-tokens 4096 \\
  --max-num-seqs 128 \\
  --gpu-memory-utilization 0.90 \\
  --enable-lora \\
  --custom-internal-flag 42
`;
    const imported = importSingleDeployScript(script);
    expect(imported.detectedRole).toBe("standalone");
    expect(imported.matchedPresetId).toBeNull();
    expect(imported.extractedParams.tpSize).toBe(8);
    expect(imported.extractedParams.ppSize).toBe(2);
    expect(imported.extractedParams.dpSize).toBe(2);
    expect(imported.extractedParams.dpLocalSize).toBe(1);
    expect(imported.extractedParams.enableEp).toBe(true);
    expect(imported.extractedParams.enableEplb).toBe(true);
    expect(imported.extractedParams.numRedundantExperts).toBe(16);
    expect(imported.extractedParams.enableSharedExpertDp).toBe(true);
    expect(imported.extractedParams.weightNzMode).toBe(2);
    expect(imported.extractedParams.weightPrecision).toBe("w8a8_dynamic");
    expect(imported.extractedParams.kvCacheDtype).toBe("int8");
    expect(imported.extractedParams.maxModelLen).toBe(32768);
    expect(imported.extractedParams.maxNumBatchedTokens).toBe(4096);
    expect(imported.extractedParams.maxNumSeqs).toBe(128);
    expect(imported.extractedParams.gpuMemoryUtilization).toBe(0.9);
    expect(imported.extractedParams.hcclBuffsizeMiB).toBe(512);
    expect(imported.extractedParams.visibleDevices).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(imported.unmappedFlags.some((f) => f.includes("--custom-internal-flag"))).toBe(true);
    expect(imported.unmappedFlags.some((f) => f.includes("--enable-lora"))).toBe(true);
    expect(imported.unresolvedEnvVars).toContain("$MY_INTERNAL_MODEL");
  });

  it("单框粘贴 2 条 vllm serve 时自动按 kv_role 拆分（即使 Decode 在前、Prefill 在后）并继承共享 export", () => {
    const pasted = `
export MODEL=/weights/Qwen3.5-397B-A17B-W8A8
export HCCL_BUFFSIZE=256

# Decode 节点写在前
ASCEND_RT_VISIBLE_DEVICES=0,1,2,3 vllm serve $MODEL -tp 4 -dp 4 --enable-expert-parallel --quantization ascend \\
  --gpu-memory-utilization 0.92 \\
  --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer"}'

# Prefill 节点写在后
ASCEND_RT_VISIBLE_DEVICES=0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15 vllm serve $MODEL -tp 8 -dp 2 --enable-expert-parallel --quantization ascend \\
  --gpu-memory-utilization 0.90 \\
  --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer"}'
`;
    const bundle = importDeployScripts({ mode: "single", scriptText: pasted });
    expect(bundle.topology).toBe("pd");
    expect(bundle.autoSplitFromSinglePaste).toBe(true);
    expect(bundle.detectedConnector).toBe("MooncakeConnectorV1");
    expect(bundle.prefill?.detectedRole).toBe("prefill");
    expect(bundle.decode?.detectedRole).toBe("decode");
    expect(bundle.prefill?.matchedPresetId).toBe("qwen3.5-397b-a17b");
    expect(bundle.decode?.matchedPresetId).toBe("qwen3.5-397b-a17b");
    expect(bundle.prefill?.extractedParams.tpSize).toBe(8);
    expect(bundle.prefill?.extractedParams.suggestedCardId).toBe("a3-die64g");
    expect(bundle.decode?.extractedParams.tpSize).toBe(4);
    expect(bundle.prefill?.extractedParams.hcclBuffsizeMiB).toBe(256);
    expect(bundle.decode?.extractedParams.hcclBuffsizeMiB).toBe(256);
  });

  it("显式 PD 双脚本模式正确识别 MooncakeLayerwiseConnector", () => {
    const bundle = importDeployScripts({
      mode: "pd",
      prefillText: `vllm serve Qwen/Qwen3-32B -tp 4 --kv-cache-dtype int8 --kv-transfer-config '{"kv_connector":"MooncakeLayerwiseConnector","kv_role":"kv_producer"}'`,
      decodeText: `vllm serve Qwen/Qwen3-32B -tp 2 --kv-cache-dtype int8 --kv-transfer-config '{"kv_connector":"MooncakeLayerwiseConnector","kv_role":"kv_consumer"}'`,
    });
    expect(bundle.topology).toBe("pd");
    expect(bundle.autoSplitFromSinglePaste).toBe(false);
    expect(bundle.detectedConnector).toBe("MooncakeLayerwiseConnector");
    expect(bundle.prefill?.extractedParams.tpSize).toBe(4);
    expect(bundle.decode?.extractedParams.tpSize).toBe(2);
  });
});
