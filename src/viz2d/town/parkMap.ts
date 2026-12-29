import { actOf, darkTower, districtPhase } from "../../sim/town/equipment";
import { markers } from "../../sim/town/markers";
import {
  attendants,
  backdrop,
  land,
  lookout,
  onWater,
  pathRadius,
  plots,
  ridges,
  roads,
  shore,
  stops,
  trees,
  waterLine,
  waterways,
} from "../../sim/town/park";
import { dinghies, quays, runners } from "../../sim/town/wharf";
import { cos, east, sin, south, UNIT } from "../../sim/town/world";
import { type ArtSource, sample } from "./atlas";
import type { Frame } from "./canvas2d";
import { mapBench } from "./mapBench";
import { instruments } from "./mapInstruments";
import { joinery } from "./mapJoinery";
import { sill, toe } from "./markers";
import { benchHeight, flumePiers, portCentre, roundBench } from "./mechanisms";
import { bubbleSpace } from "./poses";
import { type Craft, workshops } from "./texels";

const tilt = cos / sin;
const floor = (x: number, z: number) => z - land(x, z) * tilt;
const wet = (x: number, z: number) => z - waterLine(x, z) * tilt;
const gold = "#f9d378";
// Static paths stay in metre coordinates. Browser Path2D keeps their curves
// between frames. Both the primary map and the downstream crop can use them.
export function parkMap(
  g: CanvasRenderingContext2D,
  art: ArtSource,
  patterns: CanvasPattern[],
  oak: HTMLCanvasElement,
  flower: HTMLCanvasElement,
) {
  const j = joinery(g, patterns);
  const instrument = instruments(g, card, j, mapBench(g, j, art));
  const lime = sample(art, "lime").canvas;
  const sea = new Path2D();
  sea.moveTo(-105, 78);
  for (let x = -104; x <= 104; x += 0.25) sea.lineTo(x, wet(x, shore(x)));
  sea.lineTo(105, 78);
  sea.closePath();
  const surf = g.createLinearGradient(0, 13, 0, 45);
  surf.addColorStop(0, "#367c81");
  surf.addColorStop(0.52, "#276f81");
  surf.addColorStop(1, "#194062");
  const courses = new Path2D();
  const depths = [
    { depth: 0.44, color: "#278e8231", path: new Path2D() },
    { depth: 0.91, color: "#1586833b", path: new Path2D() },
    { depth: 1.45, color: "#0e717938", path: new Path2D() },
    { depth: 2.14, color: "#09576839", path: new Path2D() },
  ];
  for (const route of waterways) {
    for (let i = 1; i < route.length; i++) {
      const [x, z, r] = route[i - 1]!,
        [a, b, q] = route[i]!;
      const count = Math.ceil(Math.hypot(x - a, z - b) * 3);
      for (let j = 0; j <= count; j++) {
        const t = j / count,
          u = x + t * (a - x),
          v = z + t * (b - z),
          h = r + (q - r) * t;
        const row = wet(u, v);
        courses.moveTo(u + h, row);
        courses.arc(u, row, h, 0, 2 * Math.PI);
        // Erode each cross-section from the same bank as the GL attenuation.
        for (const { depth, path } of depths) {
          if (h <= depth) break;
          path.moveTo(u + h - depth, row);
          path.arc(u, row, h - depth, 0, 2 * Math.PI);
        }
      }
    }
  }
  const paths = new Path2D();
  for (const road of roads)
    for (let i = 1; i < road.length; i++) {
      const [x, z] = road[i - 1]!,
        [u, v] = road[i]!;
      paths.moveTo(x, floor(x, z));
      for (let j = 1; j <= 12; j++) {
        const a = x + ((u - x) * j) / 12,
          b = z + ((v - z) * j) / 12;
        paths.lineTo(a, floor(a, b));
      }
    }
  const canopy = trees
    .concat(backdrop)
    .map((t) => ({ ...t, row: floor(t.x, t.z) }))
    .sort((a, b) => a.row - b.row);
  const shade = new Path2D();
  for (const { x, row, h } of canopy) {
    const u = x + 0.245 * h,
      v = row - 0.094 * h;
    shade.moveTo(u, v);
    shade.ellipse(u, v, h * 0.388, h * 0.225, 0.275, 0, Math.PI * 2);
  }
  const cuts = ridges.map((r) => ({ ...r, row: floor(r.x, r.z) }));
  function card(id: Craft, x: number, z: number, scale = 1) {
    const { rect, width, height } = workshops.frames[id];
    g.drawImage(
      art.workshops,
      ...rect,
      x - (width * scale) / 2,
      z - (height * scale) / sin,
      width * scale,
      (height * scale) / sin,
    );
  }
  function tile(x: number, z: number, w: number, d: number, c: string | CanvasPattern) {
    g.fillStyle = c;
    g.fillRect(x - w / 2, z - d / 2, w, d);
  }
  function circle(x: number, z: number, r: number, c: string | CanvasPattern) {
    g.beginPath();
    g.fillStyle = c;
    g.arc(x, z, r, 0, 2 * Math.PI);
    g.fill();
  }
  function base({ view }: Frame) {
    const x0 = east(view) - 4,
      z0 = south(view) / sin - 4,
      x1 = x0 + 8 + view.w / (view.z * UNIT),
      z1 = z0 + 8 + view.h / (view.z * UNIT * sin);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = "#efd9928f";
    g.lineWidth = pathRadius * 2.38;
    g.stroke(paths);
    g.strokeStyle = patterns[7]!;
    g.lineWidth = pathRadius * 2;
    g.stroke(paths);
    g.strokeStyle = "#656643";
    g.lineWidth = 0.193;
    g.stroke(courses);
    g.fillStyle = patterns[3]!;
    g.fill(courses);
    g.fillStyle = "#16868478";
    g.fill(courses);
    for (const { color, path } of depths) {
      g.fillStyle = color;
      g.fill(path);
    }
    // Follow the real shore instead of a horizontal colour break through
    // the western inlet. The sand shelf, shallows and foam use one path.
    if (z1 > 2) {
      g.save();
      g.clip(sea);
      g.fillStyle = surf;
      g.fill(sea);
      g.strokeStyle = "#3bc5b144";
      g.lineWidth = 6.15;
      g.stroke(sea);
      g.strokeStyle = "#77dfbc70";
      g.lineWidth = 2.53;
      g.stroke(sea);
      g.globalAlpha = 0.096;
      g.fillStyle = patterns[3]!;
      g.fill(sea);
      g.globalAlpha = 1;
      g.lineWidth = 0.814;
      g.strokeStyle = "#cff6e99c";
      g.stroke(sea);
      g.lineWidth = 0.475;
      g.strokeStyle = patterns[7]!;
      g.stroke(sea);
      g.restore();
    }
    for (const [a, b, c, d] of quays) {
      tile((a + c) / 2, floor(a, (b + d) / 2), c - a, d - b, patterns[2]!);
    }
    for (const [a, b, c, d, n] of runners) {
      tile((a + c) / 2, floor(a, (b + d) / 2), c - a + 0.08, d - b + 0.08, "#8c5933");
      for (let i = 0; i <= n; i++)
        circle(a + ((c - a) * i) / n, floor(a, b + ((d - b) * i) / n), 0.089, gold);
    }
    for (const { x, z, yaw, scale } of dinghies) {
      g.save();
      g.translate(x, wet(x, z));
      g.rotate(-yaw);
      card("crossing", 0, 0.551, 1.16 * scale);
      g.restore();
    }
    for (const { x, row, w, d } of cuts) {
      if (x < x0 || x > x1 || row < z0 || row > z1) continue;
      g.beginPath();
      g.ellipse(x, row, w * 0.53, d * 0.51, 0, 0, Math.PI * 2);
      g.fillStyle = patterns[5]!;
      g.fill();
      g.beginPath();
      g.ellipse(x, row - d * 0.11, w * 0.47, d * 0.425, 0, 0, Math.PI * 2);
      g.fillStyle = patterns[6]!;
      g.fill();
    }
    g.fillStyle = "#123b3754";
    g.fill(shade);
    for (const { x, row, h, type } of canopy) {
      if (x < x0 || x > x1 || row < z0 || row > z1) continue;
      const crown = type > 0.961 && Math.abs(x) < 51 && row > -38 ? flower : type < 0.265 ? lime : oak;
      g.drawImage(crown, x - h * 0.41, row - h * 0.823, h * 0.81, h * 0.904);
    }
    for (const s of stops) {
      const row = floor(s.x, s.z);
      tile(s.x, row, s.width, s.depth, s.type === "lamp" ? "#655341" : patterns[2]!);
      if (s.type === "lamp" || s.type === "desk")
        circle(s.x + (s.type === "desk" ? 0.52 : 0), row - 0.18, 0.145, gold);
    }
  }
  function devices({ view, study, state, hostChapter, night, npcAnchors, propPatch }: Frame) {
    j.beginLighting(night);
    const scale = view.z * UNIT;
    for (const marker of markers) {
      const { kind, x, z } = marker;
      if (kind === "wiki_lectern" || kind === "param_valve") continue;
      const row = floor(x, z);
      if (
        Math.abs(x - east(view) - view.w / (2 * scale)) > 1 + view.w / (2 * scale) ||
        Math.abs(row * sin - south(view) - view.h / (2 * scale)) > 2 + view.h / (2 * scale)
      )
        continue;
      card(kind, x, row - sill * tilt + toe(kind));
    }
    for (const p of plots) {
      const { n, x, z } = p,
        row = z - tilt * (benchHeight(p) + (n === 10 ? portCentre : 0));
      if (
        Math.abs(x - east(view) - view.w / (2 * scale)) > 5 + view.w / (2 * scale) ||
        Math.abs(row * sin - south(view) - view.h / (2 * scale)) > 5 + view.h / (2 * scale)
      )
        continue;
      const focused = study?.act === actOf(n) ? study : undefined;
      const progress = focused?.progress ?? districtPhase(actOf(n), state.time);
      if (n === 8) {
        for (const [u, v] of flumePiers) j.drum(x + u, row + v, 0.615, 0.219, j.rock);
      } else if (roundBench(n)) {
        const r = Math.min(p.width, p.depth) * 0.5;
        j.foot(x + 0.107, row + 0.152, r, r, "#27493f82");
        j.drum(x, row, r, 0.14, patterns[n === 10 || n === 31 ? 4 : 1]!);
        j.foot(x, row, r - 0.233, r - 0.233, j.brass);
        j.foot(x, row, r - 0.294, r - 0.294, j.rock);
        const count = n === 3 || n === 6 ? 20 : 12;
        for (let i = 0; i < count; i++) {
          const angle = 2 * Math.PI * (i / count),
            u = Math.cos(angle),
            v = Math.sin(angle);
          j.beam(x + u * (r - 0.233), row + v * (r - 0.233), x + u * r, row + v * r, 0.027, "#60412d88");
          if (i % 2 === 0)
            j.boss(
              x + Math.cos(angle + Math.PI / count) * (r - 0.114),
              row + Math.sin(angle + Math.PI / count) * (r - 0.114),
              0.049,
            );
        }
      } else if (!onWater(n) && n !== 40 && n !== 16) {
        tile(x + 0.107, row + 0.126, p.width, p.depth, "#27493f82");
        j.plate(x, row, p.width, p.depth, patterns[n >= 36 ? 5 : n >= 23 && n <= 29 ? 4 : 2], 0.154);
      }
      if (n === 40) {
        const forensicRank =
          !focused && propPatch && (propPatch.act === undefined || propPatch.act === 8)
            ? propPatch.highlightRank
            : undefined;
        for (const [i, [a, b, rise, size]] of lookout.entries()) {
          const ground = floor(a, b) - (0.404 + rise) * tilt;
          j.foot(a, ground + 0.135, 0.84, 0.84, "#55594e");
          j.foot(a, ground, 0.83, 0.83, j.rock);
          j.foot(a, ground, 0.646, 0.646, j.brass);
          j.foot(a, ground, 0.612, 0.612, "#454e55");
          if (forensicRank === i) {
            g.save();
            g.strokeStyle = i === 3 ? "#ef572a" : "#f9d378";
            g.lineWidth = 0.14;
            g.beginPath();
            g.arc(a, ground, 1.02, 0, Math.PI * 2);
            g.stroke();
            g.restore();
          }
          card(darkTower(focused, i) ? "outage" : "lighthouse", a, ground + 0.441, size);
        }
      } else instrument(n, x, onWater(n) || n === 16 ? wet(x, z) : row, focused, progress);
    }
    if (!npcAnchors?.length) {
      for (const [n, id, icon, x, z] of attendants) {
        g.beginPath();
        g.ellipse(x, floor(x, z), 0.336, 0.119, 0, 0, Math.PI * 2);
        g.fillStyle = "#39242566";
        g.fill();
        card(id, x, floor(x, z));
        if (!study) {
          const top = floor(x, z) - (workshops.frames[id].height + 0.063) / sin;
          const badge = workshops.frames[icon];
          const space = bubbleSpace(state.residents, x, top * sin, badge.width, badge.height);
          if (space > 0) card(icon, x, top, space * (n === hostChapter ? 1.16 : 1));
        }
      }
    }
  }
  // Add the lit lenses *after* glazing the map with moonlight. The rank
  // that failed has only its smoke cel and contributes no glow.
  function lights({ study, view }: Frame) {
    j.illuminate();
    const p = study?.act === 8 ? study : undefined;
    for (const [i, [a, b, rise, size]] of lookout.entries()) {
      if (darkTower(p, i)) continue;
      const x = a,
        z =
          floor(a, b) +
          0.441 -
          (0.404 + rise) * tilt -
          (0.69 * workshops.frames.lighthouse.height * size) / sin;
      if (Math.abs(x - east(view) - view.w / (2 * view.z * UNIT)) > 2 + view.w / (2 * view.z * UNIT))
        continue;
      const light = g.createRadialGradient(x, z, 0.018, x, z, 0.992);
      light.addColorStop(0, "#ffedc3");
      light.addColorStop(0.214, "#ffac4399");
      light.addColorStop(1, "#ff923100");
      g.fillStyle = light;
      g.fillRect(x - 1, z - 1, 2, 2);
    }
  }
  return { base, devices, lights };
}
