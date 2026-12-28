import { describe, expect, it } from "vitest";
import {
  BRIDGE_HYSTERESIS_M,
  DISTRICT_DWELL_SEC,
  DISTRICT_PAIR_COOLDOWN_SEC,
  DistrictTracker,
  distanceToDistrictThreshold,
  districtAt,
  districtAtPoint,
  GATEWAYS,
} from "./districts";
import { ACT_ENCLAVES, ENCLAVE_BRIDGES, enclaveForAct, enclaveForChapter } from "./enclaves";
import { actOf } from "./equipment";
import { plots } from "./park";
import { GUILD_PAVILIONS } from "./pavilions";
import {
  enclaveViews,
  footbridge,
  instrumentViews,
  landings,
  parkLandings,
  parkViews,
  spawn,
  viewpoints,
} from "./world";

describe("districts (八幕 3·2·3 循序聚落分区与桥头防抖迟滞器)", () => {
  it("maps spawn, 8 sequential enclaves, and all 40 courtyard plots + landings to their exact actOf(1..40)", () => {
    expect(districtAtPoint(spawn)).toBe(1);
    expect(ACT_ENCLAVES).toHaveLength(8);
    for (let i = 0; i < ACT_ENCLAVES.length; i++) {
      const e = ACT_ENCLAVES[i]!;
      expect(e.act).toBe(i + 1);
      expect(districtAt(e.center[0], e.center[1]), `enclave #${e.act}`).toBe(e.act);
      if (i > 0) {
        const prev = ACT_ENCLAVES[i - 1]!;
        expect(e.elevation, `strictly downhill ${prev.act} -> ${e.act}`).toBeLessThan(prev.elevation);
      }
    }
    for (const p of plots) {
      const act = actOf(p.n) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
      expect(districtAt(p.x, p.z), `plot #${p.n} (${p.x}, ${p.z})`).toBe(act);
      const [bx0, bz0, bx1, bz1] = enclaveForAct(act).plazaBounds;
      expect(p.x - p.width / 2, `plot #${p.n} west inside plazaBounds`).toBeGreaterThanOrEqual(bx0);
      expect(p.x + p.width / 2, `plot #${p.n} east inside plazaBounds`).toBeLessThanOrEqual(bx1);
      expect(p.z - p.depth / 2, `plot #${p.n} north inside plazaBounds`).toBeGreaterThanOrEqual(bz0);
      expect(p.z + p.depth / 2, `plot #${p.n} south inside plazaBounds`).toBeLessThanOrEqual(bz1);
      expect(Math.abs(p.x) + p.width / 2, `plot #${p.n} within |x|<=44m`).toBeLessThanOrEqual(44);
    }
    for (const pav of GUILD_PAVILIONS) {
      const [bx0, bz0, bx1, bz1] = enclaveForAct(pav.act).plazaBounds;
      expect(pav.bounds[0], `${pav.id} west inside plazaBounds`).toBeGreaterThanOrEqual(bx0);
      expect(pav.bounds[2], `${pav.id} east inside plazaBounds`).toBeLessThanOrEqual(bx1);
      expect(pav.bounds[1], `${pav.id} north inside plazaBounds`).toBeGreaterThanOrEqual(bz0);
      expect(pav.bounds[3], `${pav.id} south inside plazaBounds`).toBeLessThanOrEqual(bz1);
    }
    for (const b of ENCLAVE_BRIDGES) {
      expect(
        GATEWAYS.some(([gx, gz]) => gx === b.x && gz === b.z),
        `${b.id} registered in GATEWAYS`,
      ).toBe(true);
      expect(distanceToDistrictThreshold(b.x, b.z), `${b.id} threshold dist`).toBe(0);
    }
    const b4 = ENCLAVE_BRIDGES.find((b) => b.id === "B4")!;
    expect(Math.abs(b4.x - footbridge.x), "B4 matches physical eastBrook footbridge center").toBeLessThan(
      0.005,
    );
    for (let n = 1; n <= 40; n++) {
      const landing = parkLandings[n]!;
      expect(districtAtPoint(landing), `landing #${n}`).toBe(actOf(n));
      expect(enclaveViews[n], `single-glance focus #${n}`).toEqual(enclaveForChapter(n).cameraFocusPoint);
      if (n >= 17 && n <= 22) {
        expect(parkViews[n], `Act 5 instrument viewpoint #${n}`).toEqual(
          viewpoints[n as 17 | 18 | 19 | 20 | 21 | 22],
        );
        expect(instrumentViews[n], `instrumentViews #${n}`).toEqual(
          viewpoints[n as 17 | 18 | 19 | 20 | 21 | 22],
        );
      } else {
        expect(parkViews[n], `outer enclave focus #${n}`).toEqual(enclaveForChapter(n).cameraFocusPoint);
      }
    }
    for (const [k, pt] of Object.entries(landings)) {
      expect(districtAtPoint(pt), `west-bank landing #${k}`).toBe(5);
    }
  });

  it("suppresses bridge-center and N-S cross-Act trail jitter within +-1.8m hysteresis band", () => {
    const tracker = new DistrictTracker(5, [5]);
    // East gateway passage sits at (22.5, 5.6); standing at x=23.4 (<1.8m from gateway) must not flip.
    expect(BRIDGE_HYSTERESIS_M).toBe(1.8);
    expect(tracker.update(23.4, 5.6, 0.5, 10)).toBeNull();
    expect(tracker.act).toBe(5);

    // N-S cross-Act trail gateways at (-14.46,-16.0), (6.83,-16.0), and (5.22,20.8) also apply hysteresis.
    for (const [gx, gz] of [
      [-14.46, -16.0],
      [6.83, -16.0],
      [5.22, 20.8],
    ] as const) {
      expect(distanceToDistrictThreshold(gx, gz), `N-S gateway (${gx},${gz})`).toBe(0);
    }
    expect(tracker.update(5.22, 21.6, 0.5, 11)).toBeNull();
    expect(tracker.act).toBe(5);
  });

  it("requires 0.35s dwell past threshold and enforces 25s A<->B oscillation cooldown while allowing Act C immediately", () => {
    const tracker = new DistrictTracker(5, [5]);
    // Step deep into Act 4 Right Bank (28.5, -5.0)
    expect(tracker.update(28.5, -5.0, 0.15, 10)).toBeNull();
    const enter4 = tracker.update(28.5, -5.0, DISTRICT_DWELL_SEC, 10.4);
    expect(enter4).toEqual({
      act: 4,
      previousAct: 5,
      firstVisit: true,
      timestamp: 10.4,
    });
    expect(tracker.act).toBe(4);
    expect(tracker.discoveredActs).toEqual([4, 5]);

    // Walk back into already-visited Act 5 within 25s cooldown -> act updates silently, banner suppressed!
    expect(tracker.update(3.5, -1.3, 0.5, 15)).toBeNull();
    expect(tracker.act).toBe(5);

    // Re-enter Act 4 after cooldown expires -> banner fires again with firstVisit=false
    const reEnter4 = tracker.update(28.5, -5.0, 0.5, 15 + DISTRICT_PAIR_COOLDOWN_SEC + 1);
    expect(reEnter4).toEqual({
      act: 4,
      previousAct: 5,
      firstVisit: false,
      timestamp: 15 + DISTRICT_PAIR_COOLDOWN_SEC + 1,
    });

    // Immediately cross into unvisited Act 3 Bamboo Cove (29.0, -24.5) -> triggers right away without waiting 25s
    const enter3 = tracker.update(29.0, -24.5, 0.5, 17 + DISTRICT_PAIR_COOLDOWN_SEC);
    expect(enter3?.act).toBe(3);
    expect(enter3?.firstVisit).toBe(true);
  });

  it("supports teleport fast-travel and respects game/trial suppression flag", () => {
    const tracker = new DistrictTracker(5, [5]);
    expect(tracker.teleport(29.5, 27.0, 20, true)).toBeNull();
    expect(tracker.act).toBe(8);
    expect(tracker.discoveredActs).toContain(8);

    const shown = tracker.teleport(-33.0, -26.0, 30, false);
    expect(shown?.act).toBe(1);
    expect(shown?.firstVisit).toBe(true);
  });
});
