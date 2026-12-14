/**
 * Project an engine's usable blocks under a changed memory fraction.
 * Geometry, device and non-KV bytes (including workspace) must be fixed.
 * No null block is added or removed here. The same reserved block cancels.
 * This is a conditional capacity bound, never evidence that serving succeeds.
 */
export function shiftStartupBlocks(input: {
  blocks: number;
  bytesPerBlock: number;
  from: number;
  to: number;
  visibleGiB: readonly [number, number];
}) {
  const {
    blocks,
    bytesPerBlock,
    from,
    to,
    visibleGiB: [low, high],
  } = input;
  if (
    !Number.isSafeInteger(blocks) ||
    blocks < 0 ||
    !Number.isSafeInteger(bytesPerBlock) ||
    bytesPerBlock <= 0 ||
    !(low > 0 && low <= high && Number.isFinite(high)) ||
    !(from > 0 && from <= 1 && to > 0 && to <= 1)
  )
    throw Error("启动容量换算输入无效");
  // If the old raw pool held N blocks, the original budget was in [N,N+1).
  // For a fixed shift d the lower integer is N+floor(d), upper N+ceil(d).
  // Carry endpoint rounding of the display as well as the sub-block residue.
  const scale = ((to - from) * 2 ** 30) / bytesPerBlock;
  const a = blocks + Math.floor((scale < 0 ? high : low) * scale);
  const b = blocks + Math.ceil((scale < 0 ? low : high) * scale);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) throw Error("启动容量换算溢出");
  return { low: Math.max(0, a), high: Math.max(0, b) };
}
