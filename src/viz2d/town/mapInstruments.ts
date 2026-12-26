import { fraction, type Study } from "../../sim/town/demonstration";
import {
  bottleneckAt,
  buoyX,
  craneAt,
  expertFlow,
  expertWeights,
  forwardAt,
  hoistAt,
  pressureAt,
  reservoir,
} from "../../sim/town/equipment";
import { topP } from "../../sim/town/examples";
import { SLO_MS } from "../../sim/town/samples";
import { cos, sin } from "../../sim/town/world";
import type { mapBench } from "./mapBench";
import { mapBoats } from "./mapBoats";
import { mapFoundry } from "./mapFoundry";
import type { Joinery } from "./mapJoinery";
import { mapOptics } from "./mapOptics";
import { mapPress } from "./mapPress";
import { mapRelay } from "./mapRelay";
import {
  buoy,
  buoyLight,
  hatchLoad,
  hatchTilt,
  loadX,
  mill,
  millRows,
  rampHeight,
  returns,
  samplingDial,
  splitterPorts,
} from "./mechanisms";
import { hoist } from "./relief";
import type { Craft } from "./texels";

const tau = 2 * Math.PI;
const tilt = cos / sin;
const jade = "#70f5e4",
  gold = "#ffd672",
  coral = "#fa8976",
  blue = "#8ccbff",
  ink = "#28474c",
  wood = "#794a34",
  bronze = "#b97b49";
const colors = [jade, gold, coral, blue] as const;
const two = [-1, 1] as const;
const cycle = (p: number) => p - Math.floor(p);
type Card = (id: Craft, x: number, z: number, scale?: number) => void;

// Plan view for machines that normally consist of moving Three meshes.
// Keep all decisions (mask, schedule, budgets and recovery) in the model.
export function instruments(
  g: CanvasRenderingContext2D,
  card: Card,
  j: Joinery,
  bench: ReturnType<typeof mapBench>,
) {
  const cedar = j.wood;
  const optics = mapOptics(j, card);
  const press = mapPress(j);
  const relay = mapRelay(j, wheel);
  const foundry = mapFoundry(j, bench.strikePress, wheel);
  const { face: rect, beam: line } = j;
  function disc(x: number, z: number, r: number, tint: string) {
    if (r > 0) j.foot(x, z, r, r, tint);
  }
  const { locks, reply, crossing } = mapBoats(g, j, card);
  function paddle(x: number, y: number, r: number, p: number, count: number) {
    const depth = r * 0.41;
    j.foot(x + r * 0.1, y + r * 0.72, r, r * 0.57, "#163d3c67");
    for (const side of two) {
      const z = y + side * depth * 0.5;
      for (let i = 0; i < count; i++) {
        const a = tau * (p + i / count),
          b = a + tau / count;
        const u = x + r * Math.cos(a),
          v = z - r * Math.sin(a) * tilt;
        j.beam(x, z, u, v, r * 0.071, "#935b36");
        j.beam(u, v, x + r * Math.cos(b), z - r * Math.sin(b) * tilt, r * 0.095, wood);
        if (side < 0) j.plate(u, v + depth * 0.5, r * 0.183, depth, cedar, r * 0.096);
      }
    }
    j.drum(x, y + depth * 0.691, r * 0.203, r * 0.097);
  }
  function wheel(x: number, y: number, r: number, p: number) {
    j.foot(x + 0.019, y + 0.053, r, r, "#563c32");
    j.foot(x, y, r, r, j.brass);
    j.foot(x, y, r * 0.8, r * 0.8, ink);
    for (let i = 0; i < 4; i++) {
      const a = tau * (p + i / 8),
        u = Math.cos(a) * r,
        v = Math.sin(a) * r;
      j.beam(x - u, y - v, x + u, y + v, 0.052, j.brass);
      for (const sign of two) j.boss(x + sign * u, y + sign * v, 0.046);
    }
    j.boss(x, y, r * 0.219);
  }
  function channel(x: number, z: number, w: number, d: number) {
    j.plate(x, z, w, d);
    j.trough(x, z, w - 0.12, d - 0.09);
  }
  function crate(x: number, y: number, size: number, color: string) {
    j.plate(x, y, size, size, cedar, size * 0.194);
    j.jewel(x, y + size * 0.114, size * 0.799, color);
  }
  function north(n: number, s: Study | undefined, p: number) {
    switch (n) {
      case 1:
        press.courier(p);
        break;
      case 2:
        channel(0.58, -1.355, 1.115, 1.454);
        channel(0.589, 0.041, 1.446, 1.937);
        for (const side of two) {
          j.drum(0.58 + side * 0.496, -1.932, 0.106, 0.191);
          j.plate(0.578 + side * 0.55, -0.616, 0.167, 0.891);
        }
        j.plate(0.578, -0.98, 1.226, 0.205);
        paddle(0.578, 0.311 - 0.889 * tilt, 0.696, p, 11);
        j.plate(-0.743, 0.219, 1.31, 1.143);
        j.plate(-0.696, -0.924, 1.561, 0.459);
        for (let i = 0; i < 3; i++) j.jewel(-1.32 + cycle(p + i / 3) * 1.24, -0.913, 0.268, colors[i]!);
        card("typeBlocks", -0.689, 0.884 - 0.154 * tilt, 0.922);
        break;
      case 3:
        optics.refraction(p, s);
        break;
      case 4:
        press.loom(p);
        break;
      case 5:
        optics.reflection(p, s);
        break;
      case 6:
        bench.sky(p);
        break;
      case 7:
        channel(0, -0.616, 2.641, 0.735);
        channel(0, 0.579, 2.641, 0.558);
        for (let i = 0; i < 8; i++) {
          const one = s?.branch?.test === "heads" && !s.branch.side;
          const u = (i - 3.5) * 0.304,
            dest = one ? u : i < 4 ? -0.599 : 0.599;
          const top = -0.536 - 1.038 * tilt,
            base = 0.595 - tilt * (one ? 0.547 : 0.609);
          j.drum(u, top, 0.131, 0.606);
          rect(u, top + 0.269, 0.157, 0.354, "#468b86");
          rect(u - 0.067, top + 0.269, 0.029, 0.354, "#b4efe5");
          j.boss(u, top, 0.075, i < 4 ? jade : blue);
          if (one || i === 2 || i === 5) {
            j.drum(dest, base, one ? 0.135 : 0.186, 0.326);
            j.boss(dest, base, 0.089, gold);
          }
          line(u, top, dest, base, 0.029, one ? gold : jade);
          const t = cycle(p * 3 + (i % 4) * 0.25);
          j.foot(u + t * (dest - u), top + (base - top) * t, 0.046, 0.046, "#fff6cd");
        }
        break;
      case 8:
        j.drum(0, 0.317, 0.549, 0.326);
        j.foot(0, 0.317, 0.481, 0.481, "#88d1c8");
        for (const a of two) {
          const x = 0.886 * a,
            z = -0.757 - 0.913 * tilt;
          j.drum(x, z, 0.335, 0.641, cedar);
          j.boss(x, z, 0.274, "#6bb7ad");
          if (a < 0) paddle(-1.199, -0.96, 0.339, 2 * p, 6);
          j.beam(x, z, 0, 0.241, 0.456, wood);
          j.beam(x, z, 0, 0.207, 0.391, cedar);
          j.beam(x, z, 0, 0.207, 0.281, j.gravel);
          j.beam(x, z, 0, 0.207, 0.281, "#249cabad");
          for (let i = 0; i < 9; i++) {
            const r = cycle(2 * p + i * 0.313),
              v = Math.sin(1.72 * i) * 0.084;
            j.face(x * (1 - r) + v, z + (0.207 - z) * r, 0.052, 0.029, "#bcfff9");
          }
          const k = cycle(3 * p);
          j.boss(x * (1 - k), z + (0.207 - z) * k, 0.084, a < 0 ? gold : jade);
        }
        j.boss(0, 0.252, 0.043 + 0.102 * fraction((cycle(3 * p) - 0.757) * 4), "#fff5cd");
        break;
      case 9:
        j.plate(0, -1.92, 1.94, 0.32, j.rock, 0.287);
        for (let i = 3; i >= 0; i--) {
          const row = 0.75 - i * 0.497 - tilt * 0.268 * (i + 1);
          const t = fraction(p * 4 - 3 + i);
          j.plate(0, row, 2.255, 0.494, j.rock, 0.219);
          j.trough(0, row, 1.733, 0.511);
          rect(0, row + 0.345, 1.565, 0.214, "#8acbd0");
          for (let k = 0; k < 21; k++) {
            const x = (k - 10) * 0.073,
              v = cycle(17 * p + k * 0.437 + i * 0.511);
            rect(x, row + 0.25 + v * 0.248, 0.032, 0.11, "#d3f9f0");
          }
          for (const side of two) {
            j.plate(side * 0.997, row - 0.066, 0.198, 0.484);
            j.drum(side * 1.178, row - 0.069, 0.121, 0.195);
            j.boss(side * 1.178, row - 0.089 - 0.116 * t, 0.083, i % 2 ? gold : jade);
          }
        }
        break;
      case 10: {
        const { route, fire, merge } = expertFlow(p);
        card("splitter", 0, 0.958);
        const inlet = splitterPorts[7]!,
          outlet = splitterPorts[6]!;
        line(0, inlet.z, 0, inlet.z * (1 - route), 0.062, "#ffeecd");
        line(0, inlet.z, outlet.x * route, inlet.z + (outlet.z - inlet.z) * route, 0.035, "#ffeecd");
        for (const [i, { x: u, z: v }] of splitterPorts.entries()) {
          const weight = expertWeights[i] ?? 0;
          const tint = i === 1 ? gold : jade;
          j.drum(u, v, 0.139, 0.17);
          j.foot(u, v, 0.095, 0.095, i >= 6 ? ink : wood);
          if (weight) {
            if (route > 0) j.boss(u, v, 0.119 * route, tint);
            line(0, 0, fire * u, fire * v, 0.046, tint);
            const curve = returns[i === 1 ? 1 : 4];
            const t = merge * (curve.length - 1);
            for (let j = 0; j < t; j++) {
              const a = curve[j]!,
                b = curve[j + 1]!,
                f = Math.min(1, t - j);
              line(a.x, a.z, a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f, weight * 0.128, tint);
            }
          }
        }
        disc(outlet.x, outlet.z, 0.108 * merge, "#ffeecd");
        break;
      }
      case 11:
        bench.pipes(p, s);
        break;
      case 12: {
        j.drum(-0.72, 0.354, 0.421, 0.046);
        card("thermostat", -0.72, 0.555, 1.036);
        const { drawing, angle, mass } = samplingDial(p, s);
        channel(0.61, 0.016, 1.387, 1.463);
        for (const a of two) j.plate(0.61 + a * 0.519, -0.84, 0.133, 0.917);
        for (const h of [1.222, 0.859]) j.plate(0.61, -0.413 - h * tilt, 1.299, 0.192);
        const hub = 0.296 - tilt * 0.879;
        paddle(0.61, hub, 0.557, -angle / tau, 8);
        const x = 0.61 + 0.45 * Math.sin(angle),
          y = hub + 0.115 - 0.45 * tilt * Math.cos(angle);
        j.beam(0.61, hub + 0.115, x, y, 0.06, j.brass);
        j.boss(x, y, 0.061, "#fff2ae");
        j.plate(0, 0.814, 2.598, 0.31);
        rect(0, 0.811, 2.431, 0.213, ink);
        let prefix = 0;
        for (const [i, w] of mass.entries()) {
          if (drawing && prefix >= topP) break;
          rect((prefix + w / 2 - 0.5) * 2.4, 0.81, 2.38 * w, 0.153, colors[i % 4]!);
          prefix += w;
        }
        rect((topP - 0.5) * 2.4, 0.798, 0.047, 0.373, j.brass);
        break;
      }
      case 13:
        locks(p, s);
        break;
      case 14: {
        const { keep, written, head, stroke } = forwardAt(s, p);
        channel(0, 0, 2.521, 1.49);
        const rail = 0.061 - 1.296 * tilt;
        for (const a of two) {
          j.plate(a * 1.39, rail / 2, 0.151, 0.977);
          j.boss(a * 1.39, rail, 0.093);
          j.plate(a * 1.192, -0.984, 0.167, 0.667);
        }
        j.plate(0, -1.308, 2.491, 0.194);
        for (let i = 0; i < 7; i++) {
          const x = (i - 3) * 0.346;
          j.boss(x, -1.391, 0.086, i >= keep && i < written ? gold : j.brass);
          if (i < written) crate(x, -0.12, 0.281, i < 4 ? jade : gold);
        }
        const cursor = (head - 3) * 0.346;
        const height = 0.061 - tilt * (1.264 - 0.711 * (0.312 + stroke * 0.685));
        for (const a of two) j.beam(-1.426, rail + a * 0.11, 1.426, rail + a * 0.11, 0.072, j.brass);
        line(cursor, rail, cursor, height, 0.09, wood);
        j.plate(cursor, rail, 0.265, 0.436, j.brass);
        j.plate(cursor, height, 0.314, 0.177, j.brass, 0.041);
        rect(0, 0.885, 2.42, 0.143, ink);
        rect((written - 7) * 0.173, 0.885, 0.346 * written, 0.064, jade);
        break;
      }
      case 15:
        bench.clock(p, s);
        break;
      case 16:
        reply(p, s);
        break;
    }
  }
  function eastern(n: number, s: Study | undefined, p: number) {
    switch (n) {
      case 23:
        foundry.manifest(p, s);
        break;
      case 24:
        foundry.rollers(p);
        break;
      case 25: {
        const { transfer, work, ready } = bottleneckAt(p);
        for (const [i, y] of millRows.entries()) {
          const row = (u: number) => y - rampHeight(u) * tilt;
          for (const x of [0.371, 1.171]) rect(x, (row(x) + y) * 0.5, 0.145, y - row(x), wood);
          const top = row(0.331);
          rect(0.779, top, 0.994, 0.663, wood);
          rect(0.779, top, 0.924, 0.574, cedar);
          for (const a of two) line(-1.239, row(-1.239) + a * 0.213, 0.331, top + a * 0.213, 0.064, gold);
          for (let j = 0; j < 9; j++) {
            const u = (j - 4) * 0.182 - 0.487;
            rect(u, row(u), 0.174, 0.387, j % 2 ? bronze : "#c3935a");
          }
          const u = loadX(transfer);
          crate(u, row(u), 0.354, jade);
          const ms = work[i]! * (i === 0 ? 1 : 4);
          wheel(mill.x, y + mill.z - mill.y * tilt, 0.245, ms * 0.65);
          rect(0.487, top + 0.354, 1.248, 0.198, ink);
          rect(-0.087 + 0.144 * ms, top + 0.354, 0.287 * ms, 0.082, gold);
          for (let j = 0; j < 5; j++) rect(-0.087 + j * 0.287, top + 0.414, 0.029, 0.091, bronze);
          disc(1.261, top + 0.354, 0.095, ready[i] ? jade : ink);
        }
        break;
      }
      case 26:
        foundry.shafts(p);
        break;
      case 27: {
        const { rail, tip, scale, topZ } = hoist;
        const { x, lift } = hoist.at(hoistAt(s, p));
        const row = topZ - rail * tilt;
        for (const a of two) {
          j.plate(a * 1.156, -0.247 - 0.5 * rail * tilt, 0.136, rail * tilt);
          const u = a * 0.798;
          j.drum(u, -0.132, 0.399, 0.178);
          j.foot(u, -0.135, 0.324, 0.324, j.gravel);
          j.foot(u, -0.135, 0.324, 0.324, "#188e9cbb");
          for (let i = 0; i < 5; i++) {
            const t = cycle(i * 0.335 + p * 2);
            rect(u + (i - 2) * 0.089, -0.335 + 0.406 * t, 0.059, 0.026, "#c0fffa");
          }
          j.beam(x + a * 0.057, row, x + a * 0.057, topZ - (lift + tip.y) * tilt, 0.026, wood);
        }
        j.plate(0, row - 0.3, 2.704, 0.229);
        j.plate(x, row - 0.1, 0.273, 0.32, j.brass);
        j.foot(x + 0.183 * lift, 0.099, 0.296, 0.109);
        card("bucket", x, topZ - tip.z - lift * tilt, scale);
        break;
      }
      case 28:
        foundry.stamp(p, s);
        break;
      case 29: {
        const signal = craneAt(s, p, 2, 0) + craneAt(s, p, 2, 1) + craneAt(s, p, 2, 2);
        j.beam(-1.056, 0.408, 0.454, -0.492, 0.624, j.brass);
        for (const side of two) j.beam(-0.426, 0.217 * side, 1.073, 0.217 * side, 0.105, j.brass);
        j.plate(1.052, -0.342, 0.569, 1.214);
        card("cooler", -0.284, 0.423, 1.043);
        if (cycle(signal) > 0)
          for (let i = 0; i < 5; i++)
            rect(-0.547 + 1.18 * cycle(signal) + i * 0.084, 0.25, 0.06, 0.071, jade);
        wheel(1.052, -0.57, 0.293, signal + p);
        break;
      }
      case 30:
        relay.race(p, s);
        break;
      case 31:
        relay.spindles(p);
        break;
      case 32:
        relay.staircase(p, s);
        break;
      case 33:
      case 34:
        relay.dispatch(n === 34, p, s);
        break;
      case 35:
        crossing(p, s);
        break;
    }
    if (n >= 27 && n <= 29) {
      rect(0, 0.976, 2.488, 0.331, ink);
      for (let i = 0; i < 3; i++) {
        const t = craneAt(s, p, n - 27, i);
        if (t > 0 && t < 1) crate(-0.983 + 2.013 * t, 0.976, 0.224, colors[i]!);
      }
    }
  }
  function southern(n: number, s: Study | undefined, p: number) {
    const fits = reservoir(s).fits[3];
    switch (n) {
      case 36: {
        const axle = -0.517 - 0.276 * tilt;
        j.plate(0, 0.035, 2.59, 1.659, cedar, 0.174);
        rect(0, 0.021, 2.397, 1.391, ink);
        for (const side of two) {
          j.plate(side * 1.267, -0.673 - tilt * 0.786, 0.145, 1.572 * tilt);
          line(side * 1.267, 0.732 - tilt * 0.286, side * 1.267, -0.673 - tilt * 1.477, 0.073, j.brass);
        }
        j.plate(0, -0.673 - 1.537 * tilt, 2.54, 0.267, cedar, 0.144);
        for (let i = 0; i < 6; i++) {
          const u = (i - 2.5) * 0.403,
            t = fraction(p * 6 - i);
          const blocked = i === 5 && !fits;
          const size = hatchLoad(t, blocked);
          if (size > 0) crate(u, 0.237 - 0.197 * tilt, 0.328 * size, colors[i % 4]!);
          const a = hatchTilt(t, blocked),
            d = 1.148 * (Math.cos(a) - Math.sin(a) * tilt);
          // When a hatch turns edge-on only the thickness of the plank remains.
          j.plate(u, axle + d / 2, 0.383, Math.max(0.026, Math.abs(d)), cedar, 0.089);
          rect(u, axle + d * 0.819, 0.181, 0.058, j.brass);
          const y = 0.78 - 0.284 * tilt;
          j.drum(u, y, 0.109, 0.112);
          const light = blocked && p > 0.867 ? coral : t >= 0.9 ? jade : ink;
          j.boss(u, y, 0.075, light);
          if (light !== ink) j.glow(u, y, 0.15, light);
        }
        j.beam(-1.313, axle, 1.313, axle, 0.097, j.brass);
        break;
      }
      case 37: {
        const b = reservoir(s),
          x = -0.423,
          step = 2.219 / b.visible;
        j.plate(x, 0, 2.054, 2.421, j.rock, 0.207);
        rect(x, 0, 1.881, 2.229, ink);
        let y = 1.109;
        for (const [i, cost] of [b.runtime, b.weights, b.activations].entries()) {
          const rows = i === 1 ? 3 : 1,
            h = (step * cost) / rows;
          for (let row = 0; row < rows; row++) {
            const count = i === 1 && row % 2 === 0 ? 3 : 2,
              w = 1.771 / count;
            for (let k = 0; k < count; k++) {
              const u = x + (k - (count - 1) / 2) * w;
              j.plate(u, y - h * 0.5 - 0.017, w - 0.044, h - 0.058, [j.brass, j.rock, cedar][i], 0.045);
              if (i === 2) rect(u, y - h * 0.5, w - 0.044, h - 0.058, "#a44e299a");
            }
            y -= h;
          }
        }
        const waterline = 1.109 - b.budget * step;
        if (b.kv > 0) j.trough(x, (y + waterline) / 2, 1.78, b.kv * step);
        for (const side of two) {
          j.plate(x + side * 0.935, 0, 0.114, 2.353, j.brass);
          for (let i = 0; i <= 12; i++)
            rect(x + side * 0.914, 1.109 - (2.219 * i) / 12, i % 3 ? 0.063 : 0.127, 0.028, ink);
        }
        rect(x, waterline, 2.035, 0.061, fits ? jade : coral);
        rect(0.391, waterline - (b.margin * step) / 2, 0.052, b.margin * step, "#a5f9bc");
        j.boss(0.533, waterline, 0.09, fits ? jade : coral);
        card("gauge", 1.111, 0.962);
        break;
      }
      case 38: {
        const k = fits ? fraction(2 * p) : 0,
          latch = 0.075 - (0.197 + k * 0.623) * tilt;
        channel(0, 0, 1.948, 2.034);
        if (k > 0) {
          rect(0, 0.351, 1.432, k * 0.817, "#6bffdf73");
          for (let i = 0; i < 19; i++)
            rect(
              (i - 9) * 0.077,
              -0.139 + k * 0.972 * cycle(4 * p + i * 0.431),
              0.048,
              0.072,
              i % 3 ? jade : "#ebfaff",
            );
        }
        for (const a of two) {
          j.plate(a * 0.855, 0.075 - 0.823 * tilt, 0.163, 1.647 * tilt);
          j.plate(a * 0.764, 0.036 - 0.893 * tilt, 0.064, 1.206 * tilt, j.brass);
        }
        j.plate(0, latch - 0.345 * tilt, 1.496, 0.703 * tilt);
        rect(0, latch, 1.516, 0.065, j.brass);
        for (const a of two) {
          rect(a * 0.556, latch - 0.658 * tilt, 0.074, 1.305 * tilt, j.brass);
          for (const y of [0.151, 0.561]) j.boss(a * 0.556, latch - y * tilt, 0.049);
        }
        j.plate(0, 0.075 - 1.599 * tilt, 2.108, 0.26);
        wheel(0, 0.497 - 1.613 * tilt, 0.427, -k);
        break;
      }
      case 39: {
        channel(0, -0.288, 2.717, 2.472);
        const target = buoy.z - buoyLight(SLO_MS) * tilt;
        for (const a of two) {
          j.plate(a * 1.257, -0.594, 0.115, 2.058);
          j.boss(a * 1.257, target, 0.089, gold);
        }
        rect(0, target, 2.531, 0.047, gold);
        for (let i = 0; i < 12; i++) {
          const m = pressureAt(s, p, i);
          if (!m) break;
          const w = Math.min(0.525, 2.348 / m.count),
            x = buoyX(i, m.count);
          const lamp = buoy.z - buoyLight(m.ttft) * tilt;
          j.plate(x, 1.121, 0.53 * w, 0.562, j.brass);
          if (m.completed) {
            rect(x, 1.238, 0.37 * w, 0.792, jade);
            rect(x, 1 + 0.561 * cycle(p * 8 + i * 0.178), 0.26 * w, 0.11, "#dffffa");
          }
          const tint = { waiting: gold, running: blue, outside: ink, met: jade, late: coral }[m.state];
          j.drum(x, 0.257, w * 0.342, 0.454);
          j.plate(x, (0.287 + lamp) * 0.5, 0.413 * w, 0.287 - lamp, j.brass);
          for (let z = 0.171; z > lamp; z -= 0.123) rect(x + 0.098 * w, z, 0.206 * w, 0.026, wood);
          j.drum(x, lamp, 0.441 * w, 0.213);
          j.boss(x, lamp, 0.314 * w, tint);
          if (m.state !== "outside") j.glow(x, lamp, 0.395 * w, tint);
        }
        break;
      }
    }
  }
  return (n: number, x: number, z: number, s: Study | undefined, p: number) => {
    g.save();
    g.translate(x, z);
    if (n < 17) north(n, s, p);
    else if (n < 36) eastern(n, s, p);
    else southern(n, s, p);
    g.restore();
  };
}
