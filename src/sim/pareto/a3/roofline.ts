import { getAscendCalcCard } from "../../modelspec/deployCards";
import profile from "./profile.json";

const device = getAscendCalcCard("a3-die64g");
const ops = profile.operators;
const hbm = device.hbmBandwidthGBs * 1000;
const bf = ops.MatMulV2;
const int8 = ops.QuantBatchMatmulV3;
export const roof = (p: typeof bf, bytes: number, flops = 0) =>
  Math.max(
    p.floorUs,
    bytes / Math.min(hbm, p.bytesPerUs),
    flops
      ? flops /
          Math.min(
            p.opsPerUs,
            (p === bf ? (device.peakBf16Tflops ?? device.peakFp16Tflops) : device.peakInt8Tops) * 1e6,
          )
      : 0,
  );
/** Same fallback for the step ledger and the out-of-sample GEMM audit.
 * Count weight and activation reads and the two-byte output write. */
export function linearFallbackUs(rows: number, k: number, n: number, b: number) {
  const activation = b >= 2 ? b : 1;
  return roof(b >= 2 ? bf : int8, b * k * n + activation * rows * k + 2 * rows * n, 2 * rows * k * n);
}
