import { describe, expect, it, vi } from "vitest";
import type { HeroTelemetry } from "../../sim/town/districts";
import { walkDistanceMetres } from "../../sim/town/signposts";
import { east, makeWorld, parkLandings, point, south } from "../../sim/town/world";
import {
  cachedWalkDistanceMetres,
  createTownLiveStore,
  isNearChapterLanding,
  nearestChapterAt,
} from "./liveStore";

function makeTelemetry(x: number, z: number, patch?: Partial<HeroTelemetry>): HeroTelemetry {
  return {
    x,
    z,
    worldPoint: point(x, z),
    face: "down",
    walking: false,
    act: 1,
    nearPierId: null,
    nearSignpostId: null,
    ...patch,
  };
}

describe("TownLiveStore (窄订阅外部状态与 0.5m 步距缓存)", () => {
  it("suppresses discrete notifications during smooth walking inside one chapter & crossing threshold fires once", () => {
    const ch1 = parkLandings[1]!;
    const initial = makeTelemetry(east(ch1), south(ch1));
    const store = createTownLiveStore(initial, 1);

    const onTelemetry = vi.fn();
    const onDiscrete = vi.fn();
    const onCell = vi.fn();
    store.subscribeTelemetry(onTelemetry);
    store.subscribeDiscrete(onDiscrete);
    store.subscribeCell(onCell);

    expect(store.getDiscrete()).toMatchObject({
      act: 1,
      nearPierId: null,
      nearbyChapter: 1,
      nearMainTarget: true,
    });

    // Walk 12 sub-steps (0.08m each = 0.96m total) within #01's 3.8m landing radius.
    for (let i = 1; i <= 12; i++) {
      store.setTelemetry(makeTelemetry(east(ch1) + i * 0.08, south(ch1), { walking: true }), []);
    }
    expect(onTelemetry).toHaveBeenCalledTimes(12);
    // 0.5m quantization fires ~2 cell notifications instead of 12.
    expect(onCell.mock.calls.length).toBeLessThanOrEqual(3);
    // Zero discrete notifications -> zero root HUD re-renders!
    expect(onDiscrete).toHaveBeenCalledTimes(0);

    // Move beyond 3.8m from #01 landing -> flips nearMainTarget false once.
    store.setTelemetry(makeTelemetry(east(ch1) + 4.2, south(ch1), { walking: true }), []);
    expect(onDiscrete).toHaveBeenCalledTimes(1);
    expect(store.getDiscrete().nearMainTarget).toBe(false);

    // Entering pier proximity flips nearPierId once.
    store.setTelemetry(makeTelemetry(east(ch1) + 4.3, south(ch1), { walking: true, nearPierId: "W1" }), []);
    expect(onDiscrete).toHaveBeenCalledTimes(2);
    expect(store.getDiscrete().nearPierId).toBe("W1");
  });

  it("dedupes setView within sub-pixel threshold and setHz at 0.1 Hz precision", () => {
    const ch1 = parkLandings[1]!;
    const store = createTownLiveStore(makeTelemetry(east(ch1), south(ch1)), 1);
    const onView = vi.fn();
    const onHz = vi.fn();
    store.subscribeView(onView);
    store.subscribeHz(onHz);

    store.setView({ x: 100, y: 200, w: 1440, h: 900, z: 1 });
    store.setView({ x: 100.2, y: 200.1, w: 1440, h: 900, z: 1.0005 });
    expect(onView).toHaveBeenCalledTimes(1);
    store.setView({ x: 101.2, y: 200.1, w: 1440, h: 900, z: 1.0005 });
    expect(onView).toHaveBeenCalledTimes(2);

    store.setHz(0.02);
    expect(onHz).toHaveBeenCalledTimes(0);
    expect(store.getClockState()).toBe("boot");
    store.setHz(59.94);
    expect(onHz).toHaveBeenCalledTimes(1);
    expect(store.getHzText()).toBe("59.9");
    expect(store.getClockState()).toBe("active");
    store.setHz(59.91);
    expect(onHz).toHaveBeenCalledTimes(1);
    store.setHz(0);
    expect(store.getHzText()).toBe("0.0");
    expect(store.getClockState()).toBe("idle");
  });

  it("computes nearestChapterAt, isNearChapterLanding, and caches 0.5m quantized walk distances", () => {
    const world = makeWorld();
    const ch1 = parkLandings[1]!;
    const ch18 = parkLandings[18]!;
    expect(nearestChapterAt(ch18)).toBe(18);
    expect(isNearChapterLanding(ch1, 1)).toBe(true);
    expect(isNearChapterLanding(ch18, 1)).toBe(false);

    const exact = walkDistanceMetres(world, ch1, ch18);
    const cached1 = cachedWalkDistanceMetres(world, ch1, ch18);
    const cached2 = cachedWalkDistanceMetres(world, point(east(ch1) + 0.05, south(ch1) + 0.05), ch18);
    expect(cached1).toBe(exact);
    expect(cached2).toBe(cached1);
  });

  it("clears fastTravelChapter override so ferry arrival updates nearbyChapter cleanly", () => {
    const ch1 = parkLandings[1]!;
    const ch18 = parkLandings[18]!;
    const store = createTownLiveStore(makeTelemetry(east(ch1), south(ch1)), 1);
    store.setFastTravelChapter(5);
    expect(store.getDiscrete().nearbyChapter).toBe(5);

    // Ferry departure clears fastTravelChapter, and arrival telemetry (walking=false) reflects #18.
    store.setFastTravelChapter(null);
    store.setTelemetry(makeTelemetry(east(ch18), south(ch18), { walking: false, act: 5 }), []);
    expect(store.getDiscrete().nearbyChapter).toBe(18);

    // Non-walking cross-act teleport atomically clears stale fastTravelChapter override
    store.setFastTravelChapter(1);
    expect(store.getDiscrete().nearbyChapter).toBe(1);
    store.setTelemetry(makeTelemetry(east(ch18), south(ch18), { walking: false, act: 5 }), []);
    expect(store.getDiscrete().nearbyChapter).toBe(18);
  });
});
