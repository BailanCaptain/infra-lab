import { describe, expect, it } from "vitest";
import { posts } from "./community";
import { attendants, plots, ridges, seatedClearSpots, trees, waterLine } from "./park";
import { courtyardWallFootprints, GUILD_PAVILIONS } from "./pavilions";
import {
  type SeatAnchor,
  STORYBOOK_LANDMARKS,
  VALLEY_ANGLER_SPOTS,
  VALLEY_SEAT_ANCHORS,
  VALLEY_VEGETABLE_GARDENS,
} from "./storybookWorld";
import { east, meadowHeight, south, wet } from "./world";

function independentExpectedSeatTopY(seat: SeatAnchor): number {
  switch (seat.kind) {
    case "cafe_deck_chair":
      // terraces.ts:172,261: deck y=0.42, chair leg h=0.404, plank center +0.002 + half-thickness 0.082/2 = +0.043
      return 0.42 + 0.404 + 0.043;
    case "pergola_bench": {
      // storybookVillage.ts:497,547: sb-a3-pergola foundation (+0.16 + 0.085 = +0.245) + bench center 0.34 + 0.07/2
      const pergola = STORYBOOK_LANDMARKS.find((l) => l.id === "sb-a3-pergola")!;
      return meadowHeight(pergola.x, pergola.z) + 0.245 + 0.34 + 0.035;
    }
    case "patio_bench":
    case "timber_bench":
      return meadowHeight(seat.hipX, seat.hipZ) + 0.38;
    case "pier_stool": {
      // storybookVillage.ts:1076,1095: pierDeckY = max(by + 0.06, wy + 0.26), stool center 0.16 + 0.24/2 = +0.28
      const spot = VALLEY_ANGLER_SPOTS.find((a) => a.id === seat.anglerSpotId)!;
      const by = meadowHeight(spot.bankX, spot.bankZ);
      const wy = waterLine(spot.waterX, spot.waterZ);
      return Math.max(by + 0.06, wy + 0.26) + 0.28;
    }
  }
}

function boxGap(x: number, z: number, b: readonly [number, number, number, number]): number {
  return Math.hypot(Math.max(0, b[0] - x, x - b[2]), Math.max(0, b[1] - z, z - b[3]));
}

describe("53° 3D 坐姿臀锚贴合与 L 型膝部净空硬门禁 (seatFit)", () => {
  it("locks all 10 seat anchors (4 tea/read + 6 pier anglers) to exact 3D seatTopY (< 1e-5m) with L-bent knee clearance", () => {
    expect(VALLEY_SEAT_ANCHORS).toHaveLength(10);
    const cozySeats = VALLEY_SEAT_ANCHORS.filter((s) => s.activity !== "angler");
    const anglerSeats = VALLEY_SEAT_ANCHORS.filter((s) => s.activity === "angler");
    expect(cozySeats).toHaveLength(4);
    expect(anglerSeats).toHaveLength(6);

    // Negative control: 2 char-texels (2 / 76 m) float error must violate the 1e-5m gate
    expect(2 / 76).toBeGreaterThan(1e-5);

    const forbiddenBoxes = [
      ...GUILD_PAVILIONS.map((p) => ({ label: p.id, b: p.bounds })),
      ...plots.map((p) => ({
        label: `plot#${p.n}`,
        b: [p.x - p.width / 2, p.z - p.depth / 2, p.x + p.width / 2, p.z + p.depth / 2] as const,
      })),
      ...courtyardWallFootprints.map((b, i) => ({ label: `wall#${i}`, b })),
      ...VALLEY_VEGETABLE_GARDENS.map((g) => ({
        label: g.id,
        b: [g.x - g.w / 2, g.z - g.d / 2, g.x + g.w / 2, g.z + g.d / 2] as const,
      })),
    ];

    for (const seat of VALLEY_SEAT_ANCHORS) {
      const expectedTopY = independentExpectedSeatTopY(seat);
      expect(Math.abs(seat.hipY - expectedTopY), `${seat.id} hipY === seatTopY`).toBeLessThan(1e-5);

      const seatRise = seat.hipY - seat.footY;
      expect(seatRise, `${seat.id} ergonomic seat rise`).toBeGreaterThanOrEqual(0.26);
      expect(seatRise, `${seat.id} ergonomic seat rise`).toBeLessThanOrEqual(0.46);
      expect(seat.kneeForwardM, `${seat.id} L-bent knee step`).toBeGreaterThanOrEqual(0.15);
      expect(seat.kneeForwardM, `${seat.id} L-bent knee step`).toBeLessThanOrEqual(0.22);

      // Forward knee projection in world XZ along seat orientation
      const fwdX =
        seat.kind === "pier_stool"
          ? Math.sin(seat.yaw)
          : seat.facing === "east"
            ? 1
            : seat.facing === "west"
              ? -1
              : 0;
      const fwdZ = seat.kind === "pier_stool" ? Math.cos(seat.yaw) : seat.facing === "south" ? 1 : 0;
      const kneeX = seat.hipX + fwdX * seat.kneeForwardM;
      const kneeZ = seat.hipZ + fwdZ * seat.kneeForwardM;

      const minWallGap = seat.kind === "pier_stool" ? 0.32 : 0.85;
      for (const fb of forbiddenBoxes) {
        expect(boxGap(seat.hipX, seat.hipZ, fb.b), `${seat.id} hip clear of ${fb.label}`).toBeGreaterThan(
          minWallGap,
        );
        expect(boxGap(kneeX, kneeZ, fb.b), `${seat.id} knee clear of ${fb.label}`).toBeGreaterThan(
          minWallGap,
        );
      }

      for (const p of posts) {
        expect(
          Math.hypot(seat.hipX - east(p.home), seat.hipZ - south(p.home)),
          `${seat.id} clear of post ${p.role}`,
        ).toBeGreaterThanOrEqual(1.2);
      }
      for (const [ch, , , ax, az] of attendants) {
        expect(
          Math.hypot(seat.hipX - ax, seat.hipZ - az),
          `${seat.id} clear of attendant #${ch}`,
        ).toBeGreaterThanOrEqual(1.2);
      }

      // Every seat anchor must be registered in park.ts seatedClearSpots and have 0 south-occluding forest crowns
      expect(
        seatedClearSpots.some(([sx, sz]) => Math.hypot(seat.hipX - sx, seat.hipZ - sz) < 0.03),
        `${seat.id} registered in park.ts seatedClearSpots`,
      ).toBe(true);
      for (const tr of trees) {
        const rawH = tr.h;
        const occludes =
          Math.abs(tr.x - seat.hipX) < rawH * 0.699 + 0.45 &&
          tr.z > seat.hipZ - 0.45 &&
          tr.z < seat.hipZ + rawH * 1.5;
        expect(occludes, `${seat.id} unoccluded by tree (${tr.x.toFixed(2)},${tr.z.toFixed(2)})`).toBe(false);
      }
      for (const rb of ridges) {
        const b = [rb.x - rb.w / 2, rb.z - rb.d / 2, rb.x + rb.w / 2, rb.z + rb.d / 2] as const;
        expect(
          boxGap(seat.hipX, seat.hipZ, b),
          `${seat.id} clear of ridge boulder (${rb.x.toFixed(2)},${rb.z.toFixed(2)})`,
        ).toBeGreaterThanOrEqual(0.85);
      }
    }

    for (const cozy of cozySeats) {
      expect(cozy.facing, `${cozy.id} south-facing toward 53-deg camera`).toBe("south");
      expect(wet(cozy.hipX, cozy.hipZ), `${cozy.id} dry hip`).toBe(false);
      expect(wet(cozy.hipX, cozy.hipZ + cozy.kneeForwardM), `${cozy.id} dry knee`).toBe(false);
      expect(cozy.backrestZ, `${cozy.id} backrest defined`).toBeDefined();
      expect(cozy.backrestZ!, `${cozy.id} backrest strictly north/behind hip in Z-buffer`).toBeLessThan(
        cozy.hipZ - 0.15,
      );
    }
  });
});
