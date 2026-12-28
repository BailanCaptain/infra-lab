import { describe, expect, it } from "vitest";
import { posts } from "./community";
import { clearSegment, route } from "./navigation";
import { attendants, plots } from "./park";
import { courtyardWallFootprints, GUILD_PAVILIONS } from "./pavilions";
import {
  createShibaClock,
  evaluateShibaCompanion,
  resetShibaCompanionClock,
  SHIBA_CYCLE_RECIPE,
  SHIBA_GAIT_PHASE_OFFSETS,
  SHIBA_GREET_COORD,
  SHIBA_PATROL_WAYPOINTS,
  SHIBA_STAND_COORD,
  SHIBA_STRIDE_METRES,
} from "./shibaCompanion";
import { STORYBOOK_LANDMARKS, VALLEY_VEGETABLE_GARDENS } from "./storybookWorld";
import { crossings, east, makeWorld, point, south, spawn, wet } from "./world";

function boxGap(x: number, z: number, b: readonly [number, number, number, number]): number {
  return Math.hypot(Math.max(0, b[0] - x, x - b[2]), Math.max(0, b[1] - z, z - b[3]));
}

describe("四拍步态巡游柴犬小柴纯模拟与零滑步门禁 (shibaCompanion)", () => {
  const world = makeWorld();

  it("places SHIBA_GREET_COORD, SHIBA_STAND_COORD, and all patrol legs on dry walkable ground clear of 3D structures", () => {
    for (const [label, c] of [
      ["greet", SHIBA_GREET_COORD],
      ["stand", SHIBA_STAND_COORD],
    ] as const) {
      expect(wet(c.x, c.z), `${label} dry`).toBe(false);
      const pt = point(c.x, c.z);
      expect(clearSegment(world, pt, pt), `${label} clearSegment`).toBe(true);
      expect(route(world, spawn, pt).length, `${label} reachable from spawn`).toBeGreaterThan(0);
    }

    for (const p of posts) {
      expect(
        Math.hypot(SHIBA_GREET_COORD.x - east(p.home), SHIBA_GREET_COORD.z - south(p.home)),
        `clear of post ${p.role}`,
      ).toBeGreaterThanOrEqual(1.9);
    }
    for (const [ch, , , ax, az] of attendants) {
      expect(
        Math.hypot(SHIBA_GREET_COORD.x - ax, SHIBA_GREET_COORD.z - az),
        `clear of attendant #${ch}`,
      ).toBeGreaterThanOrEqual(1.9);
    }

    const boxes = [
      ...GUILD_PAVILIONS.map((p) => p.bounds),
      ...STORYBOOK_LANDMARKS.map(
        (l) =>
          [
            l.x - l.footprintW / 2,
            l.z - l.footprintD / 2,
            l.x + l.footprintW / 2,
            l.z + l.footprintD / 2,
          ] as const,
      ),
      ...plots.map(
        (p) => [p.x - p.width / 2, p.z - p.depth / 2, p.x + p.width / 2, p.z + p.depth / 2] as const,
      ),
      ...courtyardWallFootprints,
      ...VALLEY_VEGETABLE_GARDENS.map(
        (g) => [g.x - g.w / 2, g.z - g.d / 2, g.x + g.w / 2, g.z + g.d / 2] as const,
      ),
      ...crossings.map((b) => {
        const hx = (b.across ? b.span : b.width) / 2;
        const hz = (b.across ? b.width : b.span) / 2;
        return [b.x - hx, b.z - hz, b.x + hx, b.z + hz] as const;
      }),
    ];
    for (const b of boxes) {
      expect(boxGap(SHIBA_GREET_COORD.x, SHIBA_GREET_COORD.z, b)).toBeGreaterThanOrEqual(0.9);
    }

    for (let i = 0; i < SHIBA_PATROL_WAYPOINTS.length; i++) {
      const a = point(...SHIBA_PATROL_WAYPOINTS[i]!);
      const b = point(...SHIBA_PATROL_WAYPOINTS[(i + 1) % SHIBA_PATROL_WAYPOINTS.length]!);
      expect(clearSegment(world, a, b), `patrol leg #${i} clearSegment`).toBe(true);
    }
  });

  it("locks 4-beat gait (RH->RF->LH->LF) strictly to ground distance with zero skating when stopped or greeting", () => {
    expect(SHIBA_GAIT_PHASE_OFFSETS).toEqual({ RH: 0, RF: 0.25, LH: 0.5, LF: 0.75 });

    // During trot (0..2.6s), cumulative distance increases smoothly and drives all 4 beat frames RH->RF->LH->LF
    const seenLeads = new Set<string>();
    let prev = evaluateShibaCompanion(0, 50, 50);
    for (let k = 1; k <= 52; k++) {
      const cur = evaluateShibaCompanion((k / 52) * (SHIBA_CYCLE_RECIPE.trotSec - 0.02), 50, 50);
      expect(cur.behavior).toBe("trot");
      expect(cur.cumulativeDistanceM).toBeGreaterThan(prev.cumulativeDistanceM);
      const expectedPhase = (cur.cumulativeDistanceM / SHIBA_STRIDE_METRES) % 1;
      expect(cur.gaitPhase).toBeCloseTo(expectedPhase, 8);
      seenLeads.add(cur.leadBeatLeg);
      prev = cur;
    }
    expect([...seenLeads]).toEqual(["RH", "RF", "LH", "LF"]);

    // During sniff (2.6..4.1s) and sit_wag (4.1..6.9s), position & gaitPhase remain 100% frozen (0 foot skating)
    const sniffA = evaluateShibaCompanion(2.8, 50, 50);
    const sniffB = evaluateShibaCompanion(3.9, 50, 50);
    expect(sniffA.behavior).toBe("sniff");
    expect([sniffA.x, sniffA.z, sniffA.gaitPhase]).toEqual([sniffB.x, sniffB.z, 0]);

    const sitA = evaluateShibaCompanion(4.4, 50, 50);
    const sitB = evaluateShibaCompanion(6.5, 50, 50);
    expect(sitA.behavior).toBe("sit_wag");
    expect([sitA.x, sitA.z, sitA.gaitPhase]).toEqual([sitB.x, sitB.z, 0]);

    // Cold jump into heroNear settles at SHIBA_GREET_COORD with integer head-tilt & blink
    resetShibaCompanionClock();
    const greet = evaluateShibaCompanion(1.2, SHIBA_STAND_COORD.x, SHIBA_STAND_COORD.z);
    expect(greet.heroNear).toBe(true);
    expect(greet.behavior).toBe("greet");
    expect([greet.x, greet.z, greet.gaitPhase]).toEqual([SHIBA_GREET_COORD.x, SHIBA_GREET_COORD.z, 0]);
    expect([-1, 0, 1]).toContain(greet.headTiltStep);
    expect(evaluateShibaCompanion(1.2, SHIBA_STAND_COORD.x, SHIBA_STAND_COORD.z)).toEqual(greet);
  });

  it("maintains C0 spatial continuity (<= 0.08m per dt=0.016s) across heroNear entry and exit with zero seated scooting", () => {
    resetShibaCompanionClock();
    let t = 0;
    let prev = evaluateShibaCompanion(t, 2, 3.4);
    let sawTrotBefore = false;
    let sawGreet = false;
    let sawTrotAfter = false;
    let greetAnchor: { x: number; z: number } | null = null;

    // Walk hero smoothly from x = +2 -> -6.2 (meeting Shiba ~1.4m west of SHIBA_GREET_COORD), dwell, then walk back -> +2
    for (let step = 1; step <= 280; step++) {
      t = +(step * 0.016).toFixed(4);
      const heroX =
        step <= 115 ? 2 - (step / 115) * 8.2 : step <= 180 ? -6.2 : -6.2 + ((step - 180) / 100) * 8.2;
      const cur = evaluateShibaCompanion(t, heroX, 3.4);
      const stepDist = Math.hypot(cur.x - prev.x, cur.z - prev.z);
      expect(stepDist, `no teleport at t=${t}s (${prev.behavior}->${cur.behavior})`).toBeLessThanOrEqual(
        0.08,
      );

      if (!sawGreet && cur.behavior === "trot") sawTrotBefore = true;
      if (cur.heroNear) {
        sawGreet = true;
        expect(cur.behavior).toBe("greet");
        expect(cur.gaitPhase).toBe(0);
        if (!greetAnchor) greetAnchor = { x: cur.x, z: cur.z };
        expect([cur.x, cur.z]).toEqual([greetAnchor.x, greetAnchor.z]);
      } else if (sawGreet && cur.behavior === "trot") {
        sawTrotAfter = true;
      }
      prev = cur;
    }

    expect([sawTrotBefore, sawGreet, sawTrotAfter]).toEqual([true, true, true]);
    expect(Math.abs(greetAnchor!.x - SHIBA_GREET_COORD.x)).toBeGreaterThan(0.5);
  });

  it("isolates per-viewport Shiba clocks under alternating C split-screen comparison times (Shard-B P2-1)", () => {
    const leftClock = createShibaClock();
    const rightClock = createShibaClock();
    let prevLeft = evaluateShibaCompanion(0, 50, 50, leftClock);
    let prevRight = evaluateShibaCompanion(3.2, 50, 50, rightClock);
    for (let step = 1; step <= 60; step++) {
      const tLeft = +(step * 0.016).toFixed(4);
      const tRight = +(3.2 + step * 0.016).toFixed(4);
      const curLeft = evaluateShibaCompanion(tLeft, 50, 50, leftClock);
      const curRight = evaluateShibaCompanion(tRight, 50, 50, rightClock);
      expect(Math.hypot(curLeft.x - prevLeft.x, curLeft.z - prevLeft.z)).toBeLessThanOrEqual(0.08);
      expect(Math.hypot(curRight.x - prevRight.x, curRight.z - prevRight.z)).toBeLessThanOrEqual(0.08);
      prevLeft = curLeft;
      prevRight = curRight;
    }
    resetShibaCompanionClock(leftClock);
    resetShibaCompanionClock(rightClock);
  });
});
