import { describe, expect, it, vi } from "vitest";
import { minimapClientToWorld } from "../../app/town/MinimapHud";
import { SIGNPOSTS } from "../../sim/town/signposts";
import { east, south } from "../../sim/town/world";
import { FERRY_SKIFF_BEAM_M, FERRY_SKIFF_LENGTH_M, FerryRideController, mountFerrySkiff } from "./ferry";
import { pickSignpostAt, signpostScreenAnchor, signpostTopProjected } from "./signposts";

describe("viz2d navigation controllers (ferry, signposts, minimap projection)", () => {
  it("advances FerryRideController along river splines and supports instant skip", () => {
    const controller = new FerryRideController();
    const onArrive = vi.fn();
    const startPose = controller.start("W5", "W8", { onArrive });
    expect(startPose?.mode).toBe("boat");
    expect(controller.active).toBe(true);

    const midPose = controller.tick(0.9);
    expect(midPose?.progress).toBeGreaterThan(0.15);
    expect(controller.activeRipples.some((r) => r.age < 1)).toBe(true);

    const skippedDest = controller.skip();
    expect(skippedDest?.id).toBe("W8");
    expect(onArrive).toHaveBeenCalledTimes(1);
    expect(controller.active).toBe(false);
    // P3-2: Wake ripples continue aging after arrival/skip until they expire cleanly (>= 1.2s).
    expect(controller.hasActiveRipples()).toBe(true);
    for (let i = 0; i < 15; i++) controller.tick(0.1);
    expect(controller.hasActiveRipples()).toBe(false);
  });

  it("completes bell-pavilion iris transition for cross-watershed fast travel", () => {
    const controller = new FerryRideController();
    const onArrive = vi.fn();
    const startPose = controller.start("W1", "W4", { onArrive });
    expect(startPose?.mode).toBe("bell");
    expect(controller.tick(0.24)?.irisAlpha).toBeGreaterThan(0.5);
    expect(controller.tick(0.4)).toBeNull();
    expect(onArrive).toHaveBeenCalledWith(expect.objectContaining({ id: "W4" }));
  });

  it("projects and hit-tests crossroads wooden signposts and minimap radar clicks", () => {
    const s1 = SIGNPOSTS[0]!;
    const top = signpostTopProjected(s1);
    expect(pickSignpostAt(top)?.id).toBe("S1");

    const anchor = signpostScreenAnchor(s1, { x: top.x - 300, y: top.y - 200, w: 800, h: 600, z: 1 });
    expect(anchor.visible).toBe(true);
    expect(anchor.x).toBeCloseTo(300, 1);

    const worldPt = minimapClientToWorld(0.5, 0.5, -3.5, 3.5);
    expect(east(worldPt)).toBeCloseTo(-3.5, 1);
    expect(south(worldPt)).toBeCloseTo(3.5, 1);
  });

  it("exposes ~2.08m x 0.96m detailed cedar skiff dimensions and mountFerrySkiff builder", () => {
    expect(FERRY_SKIFF_LENGTH_M).toBeGreaterThanOrEqual(2.0);
    expect(FERRY_SKIFF_BEAM_M).toBeGreaterThanOrEqual(0.95);
    expect(typeof mountFerrySkiff).toBe("function");
  });
});
