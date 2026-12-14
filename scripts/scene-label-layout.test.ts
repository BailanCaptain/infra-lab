import { describe, expect, it } from "vitest";
import { type LabelRect, placeSceneLabel } from "../src/app/wiki/scene-label-layout";

const bounds = { x: 8, y: 100, width: 784, height: 570 };
const intersects = (a: LabelRect, b: LabelRect) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

describe("SwiGLU labels leave projected matrices visible", () => {
  it("moves a value label outside its block without shrinking the type", () => {
    const block = { x: 400, y: 300, width: 60, height: 30 };
    const label = { x: 380, y: 295, width: 100, height: 40 };
    const placed = placeSceneLabel(label, [block], bounds);
    expect(intersects(placed, block)).toBe(false);
    expect([placed.width, placed.height]).toEqual([100, 40]);
  });
  it("separates four depth labels even when the camera projects them onto one point", () => {
    const occupied = [{ x: 400, y: 300, width: 60, height: 30 }];
    for (let i = 0; i < 4; i++) {
      const placed = placeSceneLabel({ x: 380, y: 295, width: 100, height: 40 }, occupied, bounds);
      expect(occupied.some((r) => intersects(r, placed))).toBe(false);
      occupied.push(placed);
    }
  });
  it("keeps rotated labels below the fixed heading and inside the canvas", () => {
    const placed = placeSceneLabel({ x: -30, y: 70, width: 160, height: 35 }, [], bounds);
    expect(placed.x).toBeGreaterThanOrEqual(bounds.x);
    expect(placed.y).toBeGreaterThanOrEqual(bounds.y);
    expect(placed.x + placed.width).toBeLessThanOrEqual(bounds.x + bounds.width);
  });
  it("leaves an already clear label where it was", () => {
    const wanted = { x: 90, y: 160, width: 90, height: 40 };
    expect(placeSceneLabel(wanted, [{ x: 500, y: 300, width: 30, height: 30 }], bounds)).toEqual(wanted);
  });
});
