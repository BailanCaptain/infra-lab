import type { AscendFamily } from "../../sim/rules";

/**
 * Lightweight hardware-family inference from a `vllm serve` command or flag snippet.
 * Zero runtime dependency on `sim/doctor` or `sim/rules` so QuickSearch and article fences share one source of truth.
 */
export function inferFenceHardwareFamily(commandText: string): AscendFamily {
  if (/310p|enable_npugraph_ex["']?\s*:\s*false/i.test(commandText)) return "310P";
  if (/950(?:dt|pr)|\ba5\b|mxfp[48]|hif8/i.test(commandText)) return "A5";
  if (/\ba3\b|800i-a3|davinci15|use_fused_overlap/i.test(commandText)) return "A3";
  return "A2";
}
