import type { LayerSpec } from "./types";

export interface V4Layout {
  c4: number;
  c128: number;
  slots: number;
  block: number;
  bytesPerBlock: number;
  bytesPerIndexPage: number;
  inFlight: number;
  swaWindow: number;
  swaGroups: number;
  c4Groups: number;
  c128Groups: number;
  c128StateBlock: number;
}

/** vLLM@ced6857a kv_cache_utils._approximate_gcd. Ties take the larger group. */
function target(layers: number[], lower: number) {
  let width = lower,
    best = Infinity;
  for (let n = lower; n <= Math.max(...layers); n++) {
    const pad = layers.reduce((sum, count) => sum + Math.ceil(count / n) * n - count, 0);
    if (pad <= best) {
      best = pad;
      width = n;
    }
  }
  return width;
}
/**
 * vllm-ascend@4fdaeb39 models/layer/attention/layer.py L33–65 and
 * core/kv_cache_config_builder.py L244–442. C4 I+A and C128 A consume separate
 * logical block IDs in one shared tuple pool. SWA and compressor groups reuse
 * the same physical page sizes. The estimate is for the standard layout.
 */
export function v4Layout(
  layers: readonly LayerSpec[],
  options: {
    block: number;
    a5: boolean;
    fp8: boolean;
    inFlight: number;
    draftLayers: number;
  },
): V4Layout {
  const { block, a5, fp8, inFlight, draftLayers } = options;
  const c4 = layers.filter((l) => l.attention.v4?.ratio === 4).length;
  const c128 = layers.filter((l) => l.attention.v4?.ratio === 128).length;
  const swa = layers.length + draftLayers;
  const counts = [c4, c128, swa, c4, c128].filter((n) => n > 0);
  const width = target(counts, Math.max(1, c4 || c128));
  const groups = (n: number) => Math.ceil(n / width);
  const swaGroups = groups(swa);
  const c4Groups = groups(c4);
  const c128Groups = groups(c128);
  const slots = Math.max(c4, c128, Math.ceil(layers.length / swaGroups)) + draftLayers;
  const bytesPerIndexPage = c4 ? block * (a5 ? 132 : 130) : 0;
  const mainPage = block * (a5 && fp8 ? 608 : 1024);
  const bytesPerBlock = slots * (mainPage + bytesPerIndexPage);
  return {
    c4,
    c128,
    slots,
    block,
    bytesPerBlock,
    bytesPerIndexPage,
    inFlight,
    swaWindow: layers[0]!.attention.slidingWindow ?? 128,
    swaGroups,
    c4Groups,
    c128Groups,
    c128StateBlock: block / (a5 ? 8 : 4),
  };
}

/** vLLM@ced6857a v1/kv_cache_interface.py SlidingWindowSpec. A partial
 * window can straddle a page, so the admission calculation reserves one
 * extra page. Recompute it for each candidate prompt length, including auto.
 */
export function v4Blocks(s: V4Layout, length: number) {
  const window = (size: number, b: number) => Math.ceil(Math.min(length, s.inFlight + size - 1) / b) + 1;
  const c4 = s.c4 ? Math.ceil(length / (s.block * 4)) : 0;
  const c128 = s.c128 ? Math.ceil(length / (s.block * 128)) : 0;
  const swa = window(s.swaWindow, s.block) * s.swaGroups;
  const state4 = window(8, s.block / 16) * s.c4Groups;
  const state128 = window(128, s.c128StateBlock) * s.c128Groups;
  return { c4, c128, swa, state4, state128, total: c4 + c128 + swa + state4 + state128 };
}
