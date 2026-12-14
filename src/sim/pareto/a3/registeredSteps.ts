import type { DeviceEvidence, StepPoint } from "./deviceSteps";
import raw from "./stepEvidence.json";

function pair(xs: number[]): [number, number] {
  const [a, b] = xs;
  if (xs.length !== 2 || a === undefined || b === undefined || !(a > 0 && b > 0) || !Number.isFinite(a + b))
    throw Error("需要前后两次有效时延");
  return [a, b];
}
function parallelism(dp: number) {
  if (dp !== 2 && dp !== 4) throw Error("未知的 ZStep 布局");
  return dp;
}
function steps(
  runs: readonly ((typeof raw.zstep)[number] | (typeof raw.holdout)[number])[],
  holdout: boolean,
): StepPoint[] {
  const seen = new Set<string>();
  return runs.map((r) => {
    const { release, dp, concurrency } = r;
    if (
      (release !== 179 && release !== 182 && release !== 185 && release !== 191) ||
      holdout !== (release === 191)
    )
      throw Error("基线与留出版本混用");
    const key = [release, dp, concurrency].join("/");
    if (seen.has(key) || !Number.isInteger(concurrency) || concurrency < 1) throw Error("负载记录重复或无效");
    seen.add(key);
    return { ...r, dp: parallelism(dp), release };
  });
}
export const registeredSteps: DeviceEvidence = {
  zstep: steps(raw.zstep, false),
  holdout: steps(raw.holdout, true),
  transfer: raw.transfer,
  ablation: raw.ablation.map((x) => {
    const { concurrency } = x;
    if (concurrency !== 1 && concurrency !== 10) throw Error("消融负载无效");
    return { ...x, dp: parallelism(x.dp), concurrency };
  }),
  kpool: { ...raw.kpool, itl: pair(raw.kpool.itl), tpot: pair(raw.kpool.tpot) },
};
