/** Observations on particular logical NPUs. These are neither the nominal
 * specification nor a guaranteed minimum across firmware or drivers. */
export const a3DeviceReports = [
  {
    id: "11380",
    url: "https://github.com/vllm-project/vllm-ascend/pull/11380",
    total: 61.27,
    free: 60.89,
    utilization: 0.95,
    budget: 58.21,
  },
  {
    id: "21134",
    url: "https://github.com/vllm-project/vllm-ascend/issues/21134",
    total: 61.28,
    free: 59.04,
    utilization: 0.92,
    budget: 56.38,
  },
  {
    id: "25514",
    url: "https://github.com/vllm-project/vllm-ascend/issues/25514",
    total: 61.27,
    free: 38.89,
    utilization: null,
    budget: null,
  },
] as const;

// Independent single-device observations. A2: wiki/sources/ascend-910b3-measured-baseline.md.
// A3: vllm-ascend issue 21134, MinerU, vLLM 0.26, one rank (not the GLM run).
export const singleDeviceNonTorchGiB = { A2: 0.03, A3: 0.07 } as const;
