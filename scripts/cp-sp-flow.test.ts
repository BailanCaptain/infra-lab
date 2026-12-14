import { describe, expect, it } from "vitest";
import {
  cpReadFrame,
  mechanismChapters,
  mechanismSeconds,
  spNormalization,
  spProjection,
} from "../src/app/wiki/scene-parallel-mechanisms";

describe("CP / SP data handed to the next computation", () => {
  it("SP finishes all four projected rows before expanding the two-column output", () => {
    expect(spProjection(0.963).written).toEqual([1, 1, 1, 1]);
    expect(spProjection(1).results).toHaveLength(4);
    expect(spProjection(1).results.every((row) => row.length === 2)).toBe(true);
  });
  it("only commits a read after score and weighted value are shown, including rewind", () => {
    const chapters = mechanismChapters(3);
    const start = chapters[1]!.start / mechanismSeconds(3),
      duration = (chapters[2]!.start - chapters[1]!.start) / mechanismSeconds(3);
    const reading = cpReadFrame(3, start + duration * 0.1, 0);
    expect(reading.position).toBe(0);
    expect(reading.total).toEqual({ u: 0, z: 0 });
    const firstDone = cpReadFrame(3, start + duration * 0.28, 0);
    expect(firstDone.total).toEqual({ u: 2, z: 0.5 });
    cpReadFrame(3, 1, 0);
    expect(cpReadFrame(3, start + duration * 0.1, 0)).toEqual(reading);
  });
  it("PCP reads collected history while DCP reads only its local history", () => {
    expect(cpReadFrame(2, 1, 0).positions).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(cpReadFrame(2, 1, 0).output).toBe(8);
    expect(cpReadFrame(2, 1, 1).output).toBe(6);
    expect(cpReadFrame(3, 1, 0).positions).toEqual([0, 2, 4, 6]);
    expect(cpReadFrame(3, 1, 0).output).toBe(10);
    expect(cpReadFrame(3, 1, 1).output).toBe(30);
  });
  it("SP projects the gathered normalized row with each card's own weight column", () => {
    const f = spProjection(1);
    [
      [1.8, 3.2],
      [3, 3.2],
      [3, 4],
      [2.6, 3.84],
    ].forEach((row, r) => {
      row.forEach((n, c) => {
        expect(f.results[r]![c]).toBeCloseTo(n, 12);
      });
    });
    expect(spProjection(0.81).enabled).toBe(false);
    expect(spProjection(0.82).landed).toBe(0);
    expect(spProjection(0.82).written.every((v) => v === 0)).toBe(true);
  });
  it("SP normalizes only after landing and writes both owned rows before AllGather", () => {
    const chapters = mechanismChapters(1);
    const start = chapters[2]!.start / mechanismSeconds(1);
    const end = chapters[3]!.start / mechanismSeconds(1);
    const at = (local: number) => spNormalization(start + (end - start) * local);
    const first = at(0.2);
    expect(first.rows).toEqual([0, 2]);
    expect(first.divided).toBe(0);
    expect(first.written).toEqual([0, 0, 0, 0]);
    for (let i = 0; i <= 1000; i++) {
      const f = at(i / 1000);
      if (f.divided > 0) expect(f.landed).toBe(1);
      if (f.written[f.rows[0]!]! > 0) expect(f.divided).toBe(1);
    }
    expect(at(0.56).written).toEqual([1, 0, 1, 0]);
    expect(at(0.96).written).toEqual([1, 1, 1, 1]);
    expect(spNormalization(end).written).toEqual([1, 1, 1, 1]);
    expect(at(0.2)).toEqual(first);
  });
});
