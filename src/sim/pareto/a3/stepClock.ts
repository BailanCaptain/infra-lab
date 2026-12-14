import steps from "../../../../scripts/a3/steps.json";
import { getAscendCalcCard } from "../../modelspec/deployCards";
import type { Clock } from "./events";
import profile from "./profile.json";

const bf = profile.operators.MatMulV2;
const bandwidth = Math.min(bf.bytesPerUs, getAscendCalcCard("a3-die64g").hbmBandwidthGBs * 1000);
const roof = (bytes: number, ops: number) => Math.max(bf.floorUs, bytes / bandwidth, ops / bf.opsPerUs);

// Same shape-aware prior as replay.py, with the actual KV positions at each tick.
export function compiledA3Clock(key: "qwen" | "glm"): Clock {
  if (steps.revision !== profile.revision) throw Error("算子数据和部署步长来源不匹配");
  const qwen = key === "qwen";
  const vocab = qwen ? 248320 / 4 : 154880 / 16;
  const [width, kvBytes, layers] = qwen ? [2048, 1024, 15] : [1024, 512, 11];
  return ({ chunks, contexts, logits }, dp) => {
    let rows = contexts.length,
      reads = 0,
      pairs = 0;
    for (const { tokens: n, prefix } of chunks) {
      rows += n;
      const ramp = qwen ? n : Math.min(n, Math.max(0, 2048 - prefix));
      pairs += ramp * (prefix + (ramp + 1) / 2) + (n - ramp) * 2048;
      reads += prefix + n;
    }
    for (const ctx of contexts) {
      const keys = qwen ? ctx : Math.min(2048, ctx);
      pairs += keys;
      reads += keys;
    }
    const ys = (qwen ? (dp === 2 ? steps.qwen2 : steps.qwen1) : steps.glm1)[1];
    const xs = steps.grid;
    if (!ys || ys.length !== xs.length || rows < 1 || rows > xs[xs.length - 1]!)
      throw Error("调度批次超出了算子步长表");
    // First 64 batch sizes have individual entries. Prefills use binary search.
    let l = 0,
      h = xs.length - 1;
    while (l < h) {
      const mid = (l + h) >>> 1;
      if (xs[mid]! < rows) l = mid + 1;
      else h = mid;
    }
    const left = Math.max(0, l - 1);
    const base =
      xs[l] === rows
        ? ys[l]!
        : ys[left]! + ((rows - xs[left]!) / (xs[l]! - xs[left]!)) * (ys[l]! - ys[left]!);
    const head = logits ? roof(2 * (4096 * vocab + logits * (4096 + vocab)), 2 * 4096 * vocab * logits) : 0;
    const attention = layers * roof(reads * kvBytes + 4 * width * rows, 4 * pairs * width);
    return { ms: (base + head + attention) / 1000 };
  };
}
