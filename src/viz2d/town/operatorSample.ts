// Single-card 910B3, Qwen3-8B W8A8 (v0.30.0), see wiki/concepts/ai-core.md.
// AddRmsNorm, DynamicQuant and QuantBatchMatmulV3 must be summed before rounding.
export const w8a8OpsUs = [65.04, 31.793, 195.613] as const;
export const w8a8TotalUs = w8a8OpsUs.reduce((sum, us) => sum + us, 0);
