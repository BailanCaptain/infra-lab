import { describe, expect, it } from "vitest";
import {
  BRIDGE_HYSTERESIS_M,
  DISTRICT_DWELL_SEC,
  DISTRICT_PAIR_COOLDOWN_SEC,
  DistrictTracker,
  districtAt,
  districtAtPoint,
} from "./districts";
import { actOf } from "./equipment";
import { plots } from "./park";
import { landings, parkLandings, spawn } from "./world";

describe("districts (八幕空间分区与桥头防抖迟滞器)", () => {
  it("maps spawn and all 40 courtyard plots + landings to their exact actOf(1..40)", () => {
    expect(districtAtPoint(spawn)).toBe(5);
    for (const p of plots) {
      expect(districtAt(p.x, p.z), `plot #${p.n} (${p.x}, ${p.z})`).toBe(actOf(p.n));
    }
    for (let n = 1; n <= 40; n++) {
      const landing = parkLandings[n]!;
      expect(districtAtPoint(landing), `landing #${n}`).toBe(actOf(n));
    }
    for (const [k, pt] of Object.entries(landings)) {
      expect(districtAtPoint(pt), `west-bank landing #${k}`).toBe(5);
    }
  });

  it("suppresses bridge-center jitter within +-1.8m hysteresis band", () => {
    const tracker = new DistrictTracker(5, [5]);
    // East gateway passage sits at (21.6, 5.91); standing at x=22.9 (<1.8m from gateway) must not flip.
    expect(BRIDGE_HYSTERESIS_M).toBe(1.8);
    expect(tracker.update(22.9, 5.91, 0.5, 10)).toBeNull();
    expect(tracker.act).toBe(5);
  });

  it("requires 0.35s dwell past threshold and enforces 25s A<->B oscillation cooldown while allowing Act C immediately", () => {
    const tracker = new DistrictTracker(5, [5]);
    // Step deep into Act 6 Copper Foundry (31.5, -3.5)
    expect(tracker.update(31.5, -3.5, 0.15, 10)).toBeNull();
    const enter6 = tracker.update(31.5, -3.5, DISTRICT_DWELL_SEC, 10.4);
    expect(enter6).toEqual({
      act: 6,
      previousAct: 5,
      firstVisit: true,
      timestamp: 10.4,
    });
    expect(tracker.act).toBe(6);
    expect(tracker.discoveredActs).toEqual([5, 6]);

    // Walk back into already-visited Act 5 within 25s cooldown -> act updates silently, banner suppressed!
    expect(tracker.update(3.5, -1.3, 0.5, 15)).toBeNull();
    expect(tracker.act).toBe(5);

    // Re-enter Act 6 after cooldown expires -> banner fires again with firstVisit=false
    const reEnter6 = tracker.update(31.5, -3.5, 0.5, 15 + DISTRICT_PAIR_COOLDOWN_SEC + 1);
    expect(reEnter6).toEqual({
      act: 6,
      previousAct: 5,
      firstVisit: false,
      timestamp: 15 + DISTRICT_PAIR_COOLDOWN_SEC + 1,
    });

    // Immediately cross into unvisited Act 7 Delta (33.1, 18.9) -> triggers right away without waiting 25s
    const enter7 = tracker.update(33.1, 18.9, 0.5, 17 + DISTRICT_PAIR_COOLDOWN_SEC);
    expect(enter7?.act).toBe(7);
    expect(enter7?.firstVisit).toBe(true);
  });

  it("supports teleport fast-travel and respects game/trial suppression flag", () => {
    const tracker = new DistrictTracker(5, [5]);
    expect(tracker.teleport(24.1, 28.0, 20, true)).toBeNull();
    expect(tracker.act).toBe(8);
    expect(tracker.discoveredActs).toContain(8);

    const shown = tracker.teleport(-35.8, -28.5, 30, false);
    expect(shown?.act).toBe(1);
    expect(shown?.firstVisit).toBe(true);
  });
});
