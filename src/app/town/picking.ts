import { mainSite } from "../../content/town/catalogue";
import { actAt, actCenterpieceChapter } from "../../content/town/course";
import { land, nearBridge, plotAt, waterLine } from "../../sim/town/park";
import {
  COURTYARD_GATES,
  GUILD_PAVILIONS,
  type GuildPavilionId,
  pavilionForAct,
} from "../../sim/town/pavilions";
import { TOTAL_CHAPTERS } from "../../sim/town/progression";
import type { ShibaCompanionFrame } from "../../sim/town/shibaCompanion";
import {
  MOORED_TOUR_BOATS,
  STORYBOOK_LANDMARKS,
  type StorybookLandmarkKind,
} from "../../sim/town/storybookWorld";
import { WAYPOINTS, type WaypointId } from "../../sim/town/waypoints";
import {
  cos,
  deck,
  east,
  height,
  meadowHeight,
  type Point,
  parkLandings,
  pickFloor,
  sin,
  south,
  UNIT,
} from "../../sim/town/world";
import { roundBench } from "../../viz2d/town/mechanisms";
import {
  type NpcVisualAnchor,
  npcFeetProjected,
  npcSpriteMetrics,
  pickNpcStationAt,
  SHIBA_STATION_ID,
} from "../../viz2d/town/npcStations";
import { guidePoint, inspect, type Probe } from "../../viz2d/town/probe";
import { pickSignpostAt } from "../../viz2d/town/signposts";
import type { TownStage } from "../../viz2d/town/stage";
import type { Tour } from "./tour";

type TownHit =
  | { kind: "pavilion"; id: GuildPavilionId }
  | { kind: "building"; chapter: number }
  | { kind: "pier"; id: WaypointId }
  | { kind: "signpost" | "npc"; id: string }
  | { kind: "device"; probe: Probe };

// Metres in the fixed 53° camera plane, relative to the building's ground
// centre. In particular a porch extends *below* that centre. The old sprite
// sizes put it above the centre, picking the meadow behind the roof instead.
type Profile = readonly [
  halfWidth: number,
  bottom: number,
  top: number,
  offsetX?: number,
  radiusY?: number,
][];
const books: Record<GuildPavilionId, Profile> = {
  G1: [
    [1.73, -0.95, 0.4],
    [1.89, 0.25, 2.45],
    [0.24, 2.45, 3.08, -1.18],
  ],
  G2: [
    [1.71, 0, 0.27, 0, 0.97],
    [1.57, 0.27, 1.37, 0, 0.88],
    [1.38, 1.4, 1.4, 0, 0.96],
    [0.34, 2.25, 2.64],
  ],
  G3: [
    [1.88, -0.95, 0.45],
    [2.01, 0.32, 2.33],
    [1.79, 2.33, 2.4],
  ],
  G4: [
    [1.96, -0.84, 1],
    [2.09, 0.28, 2.05],
  ],
  G5: [
    [1.74, -0.95, 0.4],
    [1.93, 0.24, 2.45],
    [0.57, 2.45, 2.69],
    [0.37, 2.69, 2.96],
  ],
  G6: [
    [1.8, -0.95, 0.4],
    [1.95, 0.24, 2.45],
  ],
  G7: [
    [1.88, -0.9, 0.5],
    [2.18, 0.23, 2.44],
  ],
  G8: [
    [1.02, 0, 0.5, 0, 0.82],
    [0.9, 0.5, 1.55, 0, 0.7],
    [0.83, 1.5, 2.89, 0, 0.67],
    [0.63, 2.9, 3.56, 0, 0.55],
    [0.15, 3.94, 4.19],
  ],
};
// Projected silhouettes of the visible roofs, work surfaces and stone
// foundations in storybookVillage. The decorative pines have no action.
const village: Partial<Record<StorybookLandmarkKind, Profile>> = {
  observatory_dome: [
    [1.3, -1.04, 1.17],
    [1.1, 1, 1.05, 0, 0.95],
  ],
  cafe_cottage: [
    [2.1, -1.12, 0.25],
    [2.2, -0.14, 2.46],
    [0.31, 2.46, 2.83, 1.02],
  ],
  sawmill_cabin: [
    [2.05, -1.1, 0.25],
    [2.15, -0.14, 2.41],
    [0.3, 2.41, 2.8, 0.92],
  ],
  foundry_smithy: [
    [2.05, -1.1, 0.25],
    [2.15, -0.14, 2.41],
    [0.3, 2.41, 2.8, 1.06],
  ],
  harbor_boathouse: [
    [1.66, -0.98, 0.24],
    [1.77, -0.03, 2.31],
  ],
  island_pavilion: [
    [1.55, -1.05, 1.16],
    [1.47, 1.25, 1.3, 0, 1],
  ],
  carpenter_bench: [
    [1.23, -0.57, 0.74],
    [0.8, 0.74, 0.91, -0.18],
  ],
  smithy_anvil: [
    [1.26, -0.6, 0.77],
    [0.36, 0.77, 0.97, 0.52],
  ],
  harbor_telescope: [[1.04, -0.8, 0.99]],
  flower_pergola: [
    [1.34, -0.64, 0.81],
    [1.12, 0.8, 1.98],
  ],
  tea_book_cart: [
    [1.02, -0.53, 0.7],
    [0.8, 0.7, 1.67],
  ],
  bamboo_lantern: [
    [0.34, -0.17, 0.55],
    [0.42, 0.55, 1.15],
  ],
  astrolabe_fountain: [
    [1.3, 0, 0.23, 0, 1.04],
    [0.58, 0.95, 0.95, 0, 0.58],
  ],
};
const chapters: Partial<Record<StorybookLandmarkKind, number>> = {
  harbor_boathouse: 35,
  smithy_anvil: 24,
  harbor_telescope: 39,
};

const bookhouses = GUILD_PAVILIONS.map(({ id, x, z }) => ({
  id,
  x,
  foot: (z + 0.12) * sin - meadowHeight(x, z) * cos,
}));
const landmarks = STORYBOOK_LANDMARKS.map(({ kind, x, z, act }) => ({
  kind,
  x,
  act,
  foot: z * sin - meadowHeight(x, z) * cos,
  profile: village[kind],
}));
// Gate signs name a district. Use its nearest chapter entrance as the first
// stop in the district's journal, leaving the path under the lintel walkable.
const gates = COURTYARD_GATES.map(({ act, x, z, span }) => {
  const distance = (chapter: number) => {
    const landing = parkLandings[chapter]!;
    return Math.hypot(east(landing) - x, south(landing) - z);
  };
  const chapter = actAt(act)
    .stops.map((stop) => stop.num)
    .reduce((a, b) => (distance(a) <= distance(b) ? a : b));
  return { x, foot: z * sin - meadowHeight(x, z) * cos, half: span * 0.5, chapter };
});
function within(profile: Profile, dx: number, rise: number) {
  return profile.some(([w, lo, hi, cx = 0, radius]) =>
    radius ? cylinder(dx - cx, rise, w, radius, lo, hi) : Math.abs(dx - cx) <= w && rise >= lo && rise <= hi,
  );
}
// A vertical cylinder projects to an ellipse swept along its height.
function cylinder(dx: number, rise: number, w: number, d: number, bottom: number, top: number) {
  return (dx / w) ** 2 + ((rise - Math.max(bottom, Math.min(top, rise))) / d) ** 2 <= 1;
}
function pickBuilding(x: number, y: number, l3: boolean): TownHit | null {
  for (const { id, x: cx, foot } of bookhouses) {
    const dx = x - cx,
      rise = foot - y;
    if (Math.abs(dx) > 2.2) continue;
    if (l3) {
      // drawVillageProps2D draws the bookhouse in ground rows.
      if (Math.abs(dx) <= 1.5 && rise >= 0.12 * sin && rise <= 2.42 * sin) return { kind: "pavilion", id };
      continue;
    }
    if (within(books[id], dx, rise)) return { kind: "pavilion", id };
  }
  if (l3) return null;
  for (const { x: cx, foot, half, chapter } of gates) {
    const dx = Math.abs(x - cx),
      rise = foot - y;
    const roof = dx <= half + 0.61 && rise >= 2.7 * cos - 0.6 * sin && rise <= 2.7 * cos + 0.6 * sin;
    const post = Math.abs(dx - half) <= 0.17 && rise >= 0 && rise <= 2.5 * cos;
    if (roof || post) return { kind: "building", chapter };
  }
  for (const { kind, act, x: cx, foot, profile } of landmarks) {
    const dx = x - cx,
      rise = foot - y;
    if (!profile || Math.abs(dx) > 2.25 || !within(profile, dx, rise)) continue;
    if (kind === "tea_book_cart") return { kind: "pavilion", id: pavilionForAct(act).id };
    return { kind: "building", chapter: chapters[kind] ?? actCenterpieceChapter(act) };
  }
  return null;
}

const piers = WAYPOINTS.map((wp, i) => {
  const { x, z, mooringX, mooringZ } = wp;
  const mx = (x + mooringX) / 2,
    mz = (z + mooringZ) / 2;
  const water = waterLine(mooringX, mooringZ),
    bank = land(x, z);
  const deckY = Math.max(water, bank - 0.24) + 0.38;
  return {
    wp,
    mx,
    line: mz * sin - deckY * cos,
    shore: z * sin - bank * cos,
    boat: mooringZ * sin - water * cos,
    post: wp.act === 8 || nearBridge(mx, mz, 2.2) || deck(mx, mz) > 0 || deck(mooringX, mooringZ) > 0,
    postFoot: z * sin - height(x, z) * cos,
    dir: i % 2 === 0 ? -1 : 1,
  };
});
const boats = MOORED_TOUR_BOATS.map(({ x, z, pierId, yaw }) => ({
  x,
  line: z * sin - waterLine(x, z) * cos,
  pierId,
  yaw,
}));
function pickPier(x: number, y: number, l3: boolean): WaypointId | null {
  for (const { wp, mx, line, shore, boat, post, postFoot, dir } of piers) {
    const dx = Math.abs(x - wp.x),
      rise = shore - y;
    // Keep the boarding bell and mooring separate. The W7 approach spans
    // 6.4 m and its full bounding box previously swallowed the #33 landing.
    if (
      (dx <= 0.36 && rise >= -0.18 && rise <= 0.18) ||
      (dx <= 0.18 && rise > 0.18 && rise <= 0.54) ||
      (Math.abs(x - wp.mooringX) <= 0.64 && Math.abs(y - boat) <= 0.26)
    )
      return wp.id;
    if (l3) continue;
    if (post) {
      const h = postFoot - y,
        u = (x - wp.x) * dir;
      if (
        (dx <= 0.12 && h >= 0 && h <= 1.4) ||
        (u >= 0 && u <= 0.86 && h >= 0.92 && h <= 1.16) ||
        (u <= 0 && u >= -0.78 && h >= 0.7 && h <= 0.95) ||
        (Math.abs(u - 0.36) <= 0.1 && h >= 0.4 && h <= 0.68)
      )
        return wp.id;
      continue;
    }
    const u = x - mx,
      h = line - y;
    if (
      (Math.abs(u) <= 1.46 && Math.abs(h) <= 0.71) ||
      (Math.abs(u + 1.03) <= 0.1 && h >= 0.4 && h <= 1.57) ||
      (u >= -1.06 && u <= -0.28 && h >= 1.41 && h <= 1.57) ||
      (Math.abs(u + 0.47) <= 0.15 && h >= 1.15 && h <= 1.5)
    )
      return wp.id;
  }
  if (!l3)
    for (const { x: cx, line, pierId, yaw } of boats) {
      const dx = x - cx,
        rise = line - y;
      if (Math.abs(dx) > 1.31) continue;
      // Undo the boat yaw before testing the hull and the narrower canopy.
      const inside = (lift: number, w: number, d: number) => {
        const dz = (lift * cos - rise) / sin;
        return (
          Math.abs(dx * Math.cos(yaw) + dz * Math.sin(yaw)) <= w &&
          Math.abs(dz * Math.cos(yaw) - dx * Math.sin(yaw)) <= d
        );
      };
      if (inside(0.12, 1.31, 0.54) || inside(1.14, 0.76, 0.56)) return pierId;
    }
  return null;
}

const fittings = Array.from({ length: TOTAL_CHAPTERS }, (_, i) => ({
  chapter: i + 1,
  position: guidePoint(i + 1),
}));

/** One winner per point. Input is a projected world point, before unprojecting the walkable floor. */
export function pickTownAt(
  p: Point,
  anchors: readonly NpcVisualAnchor[],
  shiba?: ShibaCompanionFrame,
  l3 = false,
  time = 0,
) {
  const sprite = pickNpcStationAt(p, anchors, undefined, shiba);
  return { p, hit: chooseHit(p, sprite, shiba, l3, time), sprite };
}
function chooseHit(
  p: Point,
  npc: NpcVisualAnchor | null,
  shiba: ShibaCompanionFrame | undefined,
  l3: boolean,
  time: number,
): TownHit | null {
  const x = east(p),
    y = south(p);
  if (npc) {
    const feet = npcFeetProjected(npc, shiba);
    const bodyHeight = npc.stationId === SHIBA_STATION_ID ? 0.52 : npcSpriteMetrics(npc.sprite).height;
    if ((feet.y - p.y) / UNIT <= bodyHeight) return { kind: "npc", id: npc.stationId };
  }
  const signpost = pickSignpostAt(p);
  if (signpost) return { kind: "signpost", id: signpost.id };
  const pier = pickPier(x, y, l3);
  if (pier) return { kind: "pier", id: pier };
  const building = pickBuilding(x, y, l3);
  if (building) return building;

  // Several chapter centres sit at the edge of an artisan's emote. Honour
  // the visible instrument before the extra space above the NPC's head.
  const probe = inspect(p, time, undefined, undefined, true);
  if (probe) {
    const plot = plotAt(probe.chapter);
    if (
      probe.kind !== "court" ||
      !plot ||
      !roundBench(plot.n) ||
      cylinder(
        x - plot.x,
        plot.z * sin - plot.y * cos - y,
        plot.depth / 2,
        (plot.depth * sin) / 2,
        0.18,
        0.65,
      )
    ) {
      return { kind: "device", probe };
    }
  }
  // The guide lines terminate on real fittings outside inspect()'s centre
  // rectangles, e.g. the upper bearing of #01. Keep the gap beneath them free.
  const fitting = fittings.find(
    ({ position }) => (position.x - p.x) ** 2 + (position.y - p.y) ** 2 < (UNIT * 0.15) ** 2,
  );
  if (fitting) return { kind: "device", probe: mainSite(fitting.chapter).probe };
  if (npc && Math.abs(npcFeetProjected(npc, shiba).x - p.x) < UNIT * 0.28)
    return { kind: "npc", id: npc.stationId };
  return null;
}

export function installTownPicking(
  host: HTMLElement,
  stage: TownStage,
  tour: Tour,
  anchors: readonly NpcVisualAnchor[],
  options: { disabled: () => boolean; onClear: () => void },
) {
  const { signal } = stage;
  let space = false;
  // The stage owns Space+drag, middle/right drag, ferry, lesson and split
  // interactions. Only arbitrate the primary button while roaming.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.code === "Space" && e.defaultPrevented) space = true;
    },
    { signal },
  );
  window.addEventListener(
    "keyup",
    (e) => {
      if (e.code === "Space") space = false;
    },
    { signal },
  );
  window.addEventListener(
    "blur",
    () => {
      space = false;
    },
    { signal },
  );
  const active = () => !space && !options.disabled() && tour.get().mode === "walk" && !tour.get().trial;
  // Cache stationary sprite projections. A move normally has zero or one NPC
  // candidate. Only the companion's position follows the live stage pose.
  const sprites = anchors.map((anchor) => ({ anchor, feet: npcFeetProjected(anchor) }));
  const pick = (e: PointerEvent) => {
    const v = stage.getView();
    // The canvas spans the host. offsetX/Y are CSS pixels, independent of
    // render resolution and relative to the canvas below SiteNav.
    const p = { x: v.x + e.offsetX / v.z, y: v.y + e.offsetY / v.z };
    const nearby: NpcVisualAnchor[] = [];
    for (const { anchor, feet } of sprites) {
      if (
        anchor.stationId === SHIBA_STATION_ID ||
        (Math.abs(feet.x - p.x) < UNIT && Math.abs(feet.y - p.y) < 3 * UNIT)
      )
        nearby.push(anchor);
    }
    return pickTownAt(p, nearby, stage.getShibaPose(), host.dataset.tier === "L3", tour.projection?.time);
  };
  let overDevice = false;
  let hoveredNpc: string | null = null;
  tour.allowProbeHover = () => tour.get().mode !== "walk" || (overDevice && !options.disabled());
  signal.addEventListener(
    "abort",
    () => {
      delete tour.allowProbeHover;
    },
    { once: true },
  );
  host.addEventListener(
    "pointerleave",
    () => {
      overDevice = false;
      hoveredNpc = null;
    },
    { signal },
  );
  host.addEventListener(
    "pointermove",
    (e) => {
      if (e.buttons || !active()) return;
      const { hit, sprite } = pick(e);
      host.style.cursor = hit ? "pointer" : "";
      overDevice = hit?.kind === "device";
      if (!overDevice && tour.get().hover) tour.probe(null, false);
      const npc = hit?.kind === "npc" ? hit.id : null;
      // The stage tests the full emote rectangle independently. Undo that
      // hover if the pointer is actually on the instrument behind its rim.
      if (npc !== hoveredNpc || (sprite && !npc)) {
        hoveredNpc = npc;
        tour.onHoverNpc?.(npc);
      }
    },
    { signal },
  );
  host.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || !active()) return;
      const { p, hit } = pick(e);
      overDevice = false;
      options.onClear();
      e.preventDefault();
      e.stopImmediatePropagation();
      host.focus({ preventScroll: true });
      stage.restore();
      if (hit?.kind !== "signpost") tour.onDismissSignpost?.();
      tour.probe(null, false);
      if (!hit) {
        tour.roam();
        if (!tour.get().paused) stage.walkTo(pickFloor(stage.world, p));
        return;
      }
      stage.stopWalk();
      switch (hit.kind) {
        case "npc":
          tour.onPickNpc?.(hit.id);
          break;
        case "signpost":
          tour.closeNpc();
          tour.onPickSignpost?.(hit.id);
          break;
        case "pier":
          tour.onPickPier?.(hit.id);
          break;
        case "pavilion":
          tour.onPickPavilion?.(hit.id);
          break;
        case "building":
          tour.showBuilding(hit.chapter);
          break;
        case "device":
          tour.probe(hit.probe, true);
          break;
      }
    },
    { signal, capture: true },
  );
}
