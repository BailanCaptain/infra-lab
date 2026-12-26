export const TOKEN_TRACK_HEIGHT = 12;
export const STEP_TRACK_HEIGHT = 10;

/** Keep sub-pixel widths. Labels live outside the track, never inside tiny segments. */
export function batchRulerGeometry(budget: number, decode: number, prefill: number) {
  if (!(budget > 0) || decode < 0 || prefill < 0 || decode + prefill > budget)
    throw new RangeError("批次超过 Token 预算");
  const split = decode / budget;
  const used = (decode + prefill) / budget;
  return { split, used, free: 1 - used, prefill: used - split };
}

export function stepRulerGeometry(previous: number | null, current: number) {
  const domain = Math.max(100, Math.ceil(Math.max(previous ?? 0, current) / 100) * 100);
  const delta = previous === null ? null : current - previous;
  return {
    domain,
    previous: (previous ?? 0) / domain,
    current: current / domain,
    delta,
    extra: Math.max(0, delta ?? 0) / domain,
    ticks: Array.from({ length: 6 }, (_, i) => (domain * i) / 5),
  };
}
