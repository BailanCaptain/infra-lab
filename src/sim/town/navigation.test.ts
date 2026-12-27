import { describe, expect, it } from "vitest";
import { type ActId, districtAt } from "./districts";
import { actOf } from "./equipment";
import { markers } from "./markers";
import { clearSegment, route } from "./navigation";
import { east, makeWorld, type Point, parkLandings, point, south, UNIT } from "./world";

const sharedWorld = makeWorld();

function assertPathWithinAct(path: readonly Point[], from: Point, maxAct: ActId, label: string) {
  expect(path.length, `${label} reachable within Act <= ${maxAct}`).toBeGreaterThan(0);
  let prev = from;
  for (let i = 0; i < path.length; i++) {
    const next = path[i]!;
    expect(clearSegment(sharedWorld, prev, next, maxAct), `${label} seg ${i} clear`).toBe(true);
    const dist = Math.hypot(next.x - prev.x, next.y - prev.y);
    const steps = Math.max(1, Math.ceil(dist / (0.15 * UNIT)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = prev.x + (next.x - prev.x) * t;
      const py = prev.y + (next.y - prev.y) * t;
      const act = districtAt(east({ x: px, y: py }), south({ x: px, y: py }));
      expect(act, `${label} seg ${i}@${t.toFixed(2)} stays in Act <= ${maxAct}`).toBeLessThanOrEqual(maxAct);
    }
    prev = next;
  }
}

describe("幕界门禁寻路与循序主线防死锁 (navigation)", () => {
  it("循序主线 #01 -> #40 逐章解锁寻路 100% 成功且绝不踏入未解锁晚幕（含 #22 -> #23 防死锁）", () => {
    for (let ch = 1; ch < 40; ch++) {
      const nextCh = ch + 1;
      const maxUnlockedAct = actOf(nextCh) as ActId;
      const from = parkLandings[ch]!;
      const to = parkLandings[nextCh]!;
      const path = route(sharedWorld, from, to, [], maxUnlockedAct);
      assertPathWithinAct(path, from, maxUnlockedAct, `#${ch} -> #${nextCh}`);
    }

    // Explicit regression check for P1-09: #22 -> #23 with Act 6 unlocked (Act 7 locked)
    const p22to23 = route(sharedWorld, parkLandings[22]!, parkLandings[23]!, [], 6);
    assertPathWithinAct(p22to23, parkLandings[22]!, 6, "P1-09 #22 -> #23 (maxAct=6)");
    expect(p22to23.length).toBeGreaterThanOrEqual(10);
  });

  it("所有路旁节点落点均位于其所属章解锁幕范围内，且不跨晚幕", () => {
    for (const m of markers) {
      const maxAct = actOf(m.chapter) as ActId;
      const landAct = districtAt(m.landing[0], m.landing[1]);
      expect(landAct, `${m.key} (ch#${m.chapter}) landing in Act <= ${maxAct}`).toBeLessThanOrEqual(maxAct);
      const target = point(...m.landing);
      const path = route(sharedWorld, parkLandings[1]!, target, [], maxAct);
      assertPathWithinAct(path, parkLandings[1]!, maxAct, `#01 -> ${m.key}`);
    }
  });
});
