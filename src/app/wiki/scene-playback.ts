export function clipPosition(seconds: number, fixedStep: number, duration: number) {
  const time = Math.max(0, Math.min(duration, Number.isFinite(seconds) ? seconds : 0));
  return { time, step: fixedStep, progress: time / duration };
}

export const phaseAt = (progress: number, count = 4) =>
  Math.min(count - 1, Math.max(0, Math.floor(progress * count)));

/** One illustrative routing decision: eight experts on six cards, including the source card. */
export function expertAssignments(source: number) {
  return [0, 0, 2, 5, 8, 8, 11, 14].map((offset, index) => {
    const rank = (source + offset) % 16;
    const slot = index === 1 || index === 5 ? 1 : 0;
    return { rank, slot, expert: rank * 18 + slot };
  });
}
