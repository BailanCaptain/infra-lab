export type ScriptSampleKind = "single-ds-v3" | "single-unknown" | "pd-hetero";

export const SAMPLE_DEPLOY_SCRIPTS: Readonly<
  Record<ScriptSampleKind, { label: string; single?: string; prefill?: string; decode?: string }>
> = {
  "single-ds-v3": {
    label: "DeepSeek-V3 · TP 8 / PP 2",
    single: `export HCCL_BUFFSIZE=512
vllm serve /models/DeepSeek-V3-W8A8_DYNAMIC \\
  --tensor-parallel-size 8 \\
  --pipeline-parallel-size 2 \\
  --enable-expert-parallel \\
  --quantization ascend \\
  --gpu-memory-utilization 0.90 \\
  --max-model-len 32768 \\
  --compilation-config '{"cudagraph_mode":"PIECEWISE"}'`,
  },
  "single-unknown": {
    label: "未收录的 72B 权重路径",
    single: `export HCCL_BUFFSIZE=256
vllm serve /mnt/nfs/corp-llm-72b-v2-ckpt \\
  -tp 4 \\
  --quantization w8a8_dynamic \\
  --gpu-memory-utilization 0.90 \\
  --max-model-len 16384 \\
  --enable-lora`,
  },
  "pd-hetero": {
    label: "Qwen3-30B-A3B · P / D 分离",
    prefill: `export HCCL_BUFFSIZE=512
vllm serve /models/Qwen3-30B-A3B-W8A8 \\
  -tp 8 \\
  --enable-expert-parallel \\
  --quantization ascend \\
  --gpu-memory-utilization 0.90 \\
  --max-model-len 32768 \\
  --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer","kv_port":30000,"kv_connector_extra_config":{"prefill":{"tp_size":8,"dp_size":1},"decode":{"tp_size":4,"dp_size":1}}}'`,
    decode: `export HCCL_BUFFSIZE=512
vllm serve /models/Qwen3-30B-A3B-W8A8 \\
  -tp 4 \\
  --enable-expert-parallel \\
  --quantization ascend \\
  --gpu-memory-utilization 0.92 \\
  --max-model-len 32768 \\
  --kv-transfer-config '{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_consumer","kv_port":30000,"kv_connector_extra_config":{"prefill":{"tp_size":8,"dp_size":1},"decode":{"tp_size":4,"dp_size":1}}}'`,
  },
};
