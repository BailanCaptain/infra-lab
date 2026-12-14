import { describe, expect, it } from "vitest";
import { OFFLOAD_LESSON, offloadFrame, offloadState } from "../src/app/wiki/scene-optimization";

const at = (phase: number, local: number) => (phase + local) / OFFLOAD_LESSON.stages.length;
describe("optimization teaching state", () => {
  it("offload distinguishes copied bytes, completion notification, allocation and resume", () => {
    expect(offloadState(at(2, 0.75)).saved).toEqual([true, true]);
    expect(offloadState(at(2, 0.75)).hostReady).toBe(false);
    expect(offloadState(at(3, 0.75)).reclaimed).toBe(true);
    expect(offloadState(at(3, 0.75)).saved).toEqual([true, true]);
    expect(offloadState(at(5, 0.75)).loaded).toEqual([true, false]);
    expect(offloadState(at(5, 0.75)).ready).toBe(false);
    expect(offloadState(at(6, 0.75)).loaded).toEqual([true, true]);
    expect(offloadState(at(6, 0.75)).ready).toBe(false);
    expect(offloadState(at(6, 0.9)).ready).toBe(true);
    expect(offloadState(at(7, 0.69)).resumed).toBe(false);
    expect(offloadState(1).resumed).toBe(true);
  });
  it("phase seeks, replay and final states are pure and keep decimal boundaries", () => {
    for (let phase = 0; phase < OFFLOAD_LESSON.stages.length; phase++) {
      expect(offloadFrame(at(phase, 0)).phase).toBe(phase);
      const before = offloadFrame(at(phase, 0.2));
      offloadFrame(1);
      expect(offloadFrame(at(phase, 0.2))).toEqual(before);
    }
  });
});
