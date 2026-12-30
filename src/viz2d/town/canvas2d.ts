import { type Community, posts } from "../../sim/town/community";
import type { Study } from "../../sim/town/demonstration";
import type { RpgPropPatch } from "../../sim/town/rpgStation";
import { evaluateShibaCompanion, type ShibaCompanionFrame } from "../../sim/town/shibaCompanion";
import { sandRadius, trails } from "../../sim/town/trails";
import type { WaypointId } from "../../sim/town/waypoints";
import {
  cos,
  east,
  eastBrook,
  grove,
  headwater,
  islands,
  lockStream,
  lotusStream,
  oxbow,
  sin,
  south,
  steppingStones,
  supportHeight,
  tarn,
  UNIT,
  WORLD_H,
  WORLD_W,
} from "../../sim/town/world";
import { type ArtSource, sample, surface } from "./atlas";
import type { View } from "./camera";
import { drawFerryPiers2D, type FerryRideController, type FerryRidePose } from "./ferry";
import { mapDeck } from "./mapDeck";
import { mapHydraulics } from "./mapHydraulics";
import { joinery, rise } from "./mapJoinery";
import { mapMill } from "./mapMill";
import { comb, pins } from "./mechanisms";
import { drawNpcStations2D, type NpcVisualAnchor } from "./npcStations";
import { parkMap } from "./parkMap";
import {
  bubbleSpace,
  cursorPixels,
  emoteState,
  gait,
  iconSize,
  objects,
  type Station,
  stationAt,
  stations,
} from "./poses";
import { drawSignposts2D } from "./signposts";
import { companions, TEXELS_PER_METRE } from "./texels";
import { drawVillageProps2D } from "./villageProps";
export type Frame = {
  study?: Study;
  /** Continuous ambient simulation clock (never jumped by Act 5 mechanismTime). */
  ambientTime?: number;
  /** Live Shiba pose evaluated once per logical frame by stage.ts (dual-viewport safe). */
  shiba?: ShibaCompanionFrame;
  /** Transient RPG micro-mechanic prop patch driving 3D/2D world props while dialogue is open. */
  propPatch?: RpgPropPatch;
  view: View;
  state: Community;
  night: boolean;
  lightweight: boolean;
  focus: boolean;
  hovered: Station | null;
  hostChapter?: number;
  reduced: boolean;
  activePavilionId?: string | null;
  nearPierId?: WaypointId | null;
  activeSignpostId?: string | null;
  npcAnchors?: readonly NpcVisualAnchor[];
  hoveredNpcId?: string | null;
  activeNpcId?: string | null;
  ferryRide?: FerryRidePose | null;
  ferryRipples?: FerryRideController["activeRipples"];
};
export interface Backend {
  canvas: HTMLCanvasElement;
  resize: (w: number, h: number, dpr: number) => void;
  draw: (frame: Frame, twin?: Frame) => void;
  lastGpuFrameMs?: () => number | null;
  setTier?: (tier: "L0" | "L1" | "L2" | "L3") => void;
  setNpcAnchors?: (anchors: readonly NpcVisualAnchor[]) => void;
  dispose: (lose?: boolean) => void;
}
// Low-tier map uses the same metre coordinates and path state. No GL resources.
export function canvas2d(art: ArtSource): Backend {
  const g = surface(1),
    canvas = g.canvas;
  canvas.dataset.backend = "canvas2d";
  const patterns = (
    [
      "meadow",
      "stone",
      "cedar",
      "pebble",
      "copperTile",
      "harborSlate",
      "forestMoss",
      "warmSandTrail",
      "brassPlate",
    ] as const
  ).map((k) => {
    const p = g.createPattern(sample(art, k).canvas, "repeat")!;
    p.setTransform(new DOMMatrix().scale(1 / TEXELS_PER_METRE));
    return p;
  });
  const oak = sample(art, "oak").canvas,
    small = sample(art, "bush").canvas,
    flowers = sample(art, "cherry").canvas;
  const shrubs = [...grove.shrubs, ...grove.hedgerows];
  const j = joinery(g, patterns),
    deck = mapDeck(g, j, patterns),
    mill = mapMill(j);
  const hydraulics = mapHydraulics(g, j, art);
  const park = parkMap(g, art, patterns, oak, flowers);
  function rect(x: number, z: number, w: number, h: number, fill: CanvasPattern | string) {
    g.fillStyle = fill;
    g.fillRect(x, z, w, h);
  }
  // A narrow double outline identifies the player in the overhead view.
  // Leave the floor visible between both soles and the ring.
  function locator(inner: number, outer: number) {
    const band = new Path2D();
    for (let y = -outer; y < outer; y++) {
      const span = (r: number) => Math.round(Math.sqrt(Math.max(0, r * r - (y + 0.5) ** 2)));
      const a = span(inner),
        b = span(outer);
      for (const x of [-b, a]) band.rect(x, y, b - a, 1);
    }
    return band;
  }
  const edge = locator(16, 19),
    inner = locator(12, 16);
  const stones = steppingStones();
  function sprite(id: keyof typeof companions.frames, x: number, z: number, mirror = false, scale = 1) {
    const { width, height, rect } = companions.frames[id];
    g.save();
    g.translate(x, z);
    g.scale(mirror ? -scale : scale, scale / sin);
    g.drawImage(art.companions, ...rect, -width / 2, -height, width, height);
    g.restore();
  }
  function panel(frame: Frame, offset: number, width: number, top = 0, height = canvas.height) {
    const { view: v, state, night, hovered, focus, study } = frame;
    g.save();
    g.resetTransform();
    g.beginPath();
    g.rect(offset, top, width, height);
    g.clip();
    g.imageSmoothingEnabled = false;
    const s = (width / v.w) * v.z;
    g.setTransform(
      s * UNIT,
      0,
      0,
      s * UNIT * sin,
      offset + s * (WORLD_W / 2 - v.x),
      top + s * (WORLD_H / 2 - v.y),
    );
    rect(-160, -114, 320, 228, patterns[0]!);
    park.base(frame);
    g.lineCap = "round";
    g.strokeStyle = patterns[7]!;
    for (const [x, z, r, b, inset] of trails) {
      g.beginPath();
      g.moveTo(x, z);
      g.lineTo(r, b);
      g.lineWidth = 2 * (sandRadius - inset);
      g.stroke();
    }
    rect(-24, 0.398, 26, 2.308, patterns[1]!);
    rect(-24, 0.52, 26, 2.07, patterns[3]!);
    rect(-24, 0.52, 26, 2.07, "#309f9696");
    for (const course of [headwater, eastBrook, lockStream, lotusStream, tarn, oxbow, ...islands]) {
      g.beginPath();
      for (let i = 0; i <= 144; i++) {
        const z = course.north + ((course.south - course.north) * i) / 144;
        g.lineTo(course.section(z).left, z);
      }
      for (let i = 144; i >= 0; i--) {
        const z = course.north + ((course.south - course.north) * i) / 144;
        g.lineTo(course.section(z).right, z);
      }
      g.closePath();
      g.strokeStyle = patterns[1]!;
      g.lineWidth = 0.25;
      g.stroke();
      g.fillStyle = patterns[3]!;
      g.fill();
      g.fillStyle = islands.includes(course) ? patterns[0]! : "#309f9696";
      g.fill();
    }
    for (const p of stones) rect(p.x - p.w / 2, p.z - p.d / 2, p.w, p.d, "#ecd8a0");
    deck.floor(v);
    deck.rails();
    // Keep the overhead map faithful to the perimeter used for walking.
    for (const { x, z, w } of shrubs) g.drawImage(small, x - w * 0.5, z - w * 0.72, w, w * 0.91);
    for (const { x, z, h, white } of grove.trunks) {
      g.beginPath();
      g.ellipse(x + 0.218 * h, z - 0.076 * h, h * 0.458, h * 0.239, 0.228, 0, Math.PI * 2);
      g.fillStyle = "#123b374f";
      g.fill();
      g.drawImage(white ? flowers : oak, x - h * 0.51, z - h * 0.81, h * 1.025, h * 0.958);
    }
    mill(state.time, study ? undefined : frame.propPatch);
    const strip = pins(study);
    if (strip) {
      rect(comb.x - comb.width / 2, comb.z - 0.051, comb.width, 0.112, "#875436");
      for (const { x, width, height, status } of strip) {
        const u = comb.x + x - width / 2;
        rect(u, comb.z - height, width, height, "#f3bc60");
        rect(
          u,
          comb.z - height - 0.05,
          width,
          0.091,
          status === "late" ? "#fb6c39" : status === "sent" ? "#86ffec" : "#955434",
        );
      }
    }
    deck.seats();
    hydraulics(frame);
    park.devices(frame);
    drawVillageProps2D(g, art.villageProps, frame.activePavilionId);
    drawSignposts2D(g, night, frame.activeSignpostId ?? null);
    drawFerryPiers2D(
      g,
      night,
      state.time,
      frame.nearPierId ?? null,
      frame.ferryRide ?? null,
      frame.ferryRipples,
    );
    if (night) {
      rect(-160, -114, 320, 228, "#03133997");
      park.lights(frame);
    }
    hydraulics(frame, true);
    const row = (p: (typeof state.residents)[number] | NonNullable<typeof state.hover>) =>
      south(p) - (supportHeight(east(p), south(p)) * cos) / sin;
    if (state.hover) {
      g.fillStyle = "#ffe6a6";
      for (const { x, z, width } of cursorPixels)
        g.fillRect(
          east(state.hover) + x - width / 2,
          row(state.hover) + z - 0.5 / TEXELS_PER_METRE,
          width,
          1 / TEXELS_PER_METRE,
        );
    }
    const hero = state.residents[0]!;
    if (hero.path.length) {
      g.beginPath();
      g.moveTo(east(hero), row(hero));
      for (const p of hero.path) g.lineTo(east(p), row(p));
      g.setLineDash([0.05, 0.32]);
      g.strokeStyle = "#fff2a5";
      g.lineWidth = 0.045;
      g.stroke();
      g.setLineDash([]);
    }
    const hasNpcRig = Boolean(frame.npcAnchors && frame.npcAnchors.length > 0);
    state.residents.forEach((p, i) => {
      const role = posts[i]!.role;
      // Skip legacy twin bodies when NPC rig owns #17 lockkeeper & #21 lotus scholar.
      if (hasNpcRig && (role === "lockkeeper" || role === "scholar_notes")) return;
      const x = east(p),
        z = south(p);
      const { id, mirror } = gait(role, p);
      const foot = z - supportHeight(x, z) * rise;
      if (!i && !focus) {
        g.save();
        g.translate(x, foot);
        g.scale(1 / TEXELS_PER_METRE, 1 / TEXELS_PER_METRE);
        g.fillStyle = "#366190";
        g.fill(edge);
        g.fillStyle = "#ffde88";
        g.fill(inner);
        g.restore();
      }
      j.foot(x, foot, 0.322, 0.106, "#39242566");
      sprite(id, x, foot, mirror);
      if (i <= 1) deck.rails(z);
    });
    for (const id of ["gramophone", "cat"] as const) {
      const p = objects[id];
      const floor = p.z - p.y * rise;
      j.foot(p.x, floor - 0.061, id === "cat" ? 0.416 : 0.331, 0.132);
      sprite(id, p.x, floor);
    }
    // Render Xiao Chai at its unified live pose in Canvas2D fallback too (P1-5).
    const shiba =
      frame.shiba ??
      evaluateShibaCompanion(frame.reduced ? 0 : (frame.ambientTime ?? state.time), east(hero), south(hero));
    {
      const shibaFoot = shiba.z - shiba.y * rise;
      j.foot(shiba.x, shibaFoot, 0.36, 0.12, "#39242566");
      g.save();
      g.translate(shiba.x, shibaFoot);
      g.scale(shiba.facing === "left" ? -1 : 1, 1 / sin);
      // Warm cinnamon Shiba chibi silhouette matching 3D shibaRig
      g.fillStyle = "#de863e";
      g.fillRect(-0.2, -0.34, 0.4, 0.22);
      g.fillStyle = "#faf0da";
      g.fillRect(-0.14, -0.2, 0.28, 0.08);
      g.fillStyle = "#de863e";
      g.fillRect(0.08, -0.46, 0.2, 0.18);
      g.fillStyle = "#c64434";
      g.fillRect(0.06, -0.3, 0.18, 0.04);
      g.restore();
    }
    if (hasNpcRig && frame.npcAnchors) {
      drawNpcStations2D(g, { companions: art.companions, workshops: art.workshops }, frame.npcAnchors, {
        hero,
        walkers: state.residents,
        time: frame.ambientTime ?? state.time,
        reduced: frame.reduced,
        suppressed: Boolean(study),
        hoveredStationId: frame.hoveredNpcId ?? null,
        activeStationId: frame.activeNpcId ?? null,
        shiba,
      });
    } else if (!study) {
      const player = state.residents[0]!;
      for (const role of Object.keys(stations) as Station[]) {
        const { x, y, z } = stationAt(role),
          { icon } = stations[role];
        const mode = emoteState(Math.hypot(east(player) - x, south(player) - z), hovered === role, focus);
        const h = role === "scheduler" ? 0 : companions.frames[role].height;
        const foot = z - (h + y * cos + 0.087) / sin;
        const shape = companions.frames[icon];
        g.globalAlpha = bubbleSpace(state.residents, x, foot * sin, shape.width, shape.height);
        sprite(icon, x, foot, false, iconSize(icon, mode) / shape.height);
        g.globalAlpha = 1;
      }
    }
    g.restore();
  }
  return {
    canvas,
    resize(w, h, d) {
      canvas.width = Math.round(w * d);
      canvas.height = Math.round(h * d);
    },
    draw(frame, twin) {
      const w = twin ? Math.ceil(canvas.width / 2) : canvas.width;
      panel(frame, 0, w);
      if (twin) panel(twin, w, canvas.width - w);
    },
    dispose() {
      canvas.width = canvas.height = oak.width = small.width = flowers.width = 1;
      patterns.length = 0;
    },
  };
}
