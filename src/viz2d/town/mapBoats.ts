import type { Study } from "../../sim/town/demonstration";
import { framesAt } from "../../sim/town/equipment";
import { cell, type Joinery, rise } from "./mapJoinery";
import type { Craft } from "./texels";
import {
  cargoAt,
  davitOffset,
  fastLane,
  ferryLights,
  gateTilt,
  hookHeight,
  passage,
  pier,
  type Vessel,
  vessels,
} from "./voyage";

const sides = [-1, 1] as const;
const tau = 2 * Math.PI;
const snap = (value: number) => Math.round(value / cell) * cell;
const glints = ferryLights.map((light) => ({ ...light, color: `#${light.tint.toString(16)}` }));

// Scan the tilted waterline once, in the same 38 cells/m as the creek.
// The keel and the broken arc of foam meet at these exact row endpoints.
function hull(id: Vessel) {
  const [length, width, z, yaw] = vessels[id].keel;
  const a = length / 2,
    b = width / 2;
  const u = Math.cos(yaw),
    v = Math.sin(yaw);
  const extent = Math.hypot(a * v, b * u);
  const slope = ((b * b - a * a) * u * v) / (extent * extent);
  const rows = [];
  for (let y = -Math.floor(extent / cell) * cell; y < extent; y += cell) {
    const r = ((a * b) / extent) * Math.sqrt(Math.max(0, 1 - (y / extent) ** 2));
    rows.push({ left: snap(y * slope - r), right: snap(y * slope + r), y: snap(z + y) });
  }
  return rows;
}

export function mapBoats(
  g: CanvasRenderingContext2D,
  j: Joinery,
  card: (name: Craft, x: number, z: number, scale: number) => void,
) {
  const { face, boss, plate, beam, brass, wood, drum, jewel } = j;
  const outlines = {
    prefill: hull("prefill"),
    decode: hull("decode"),
    stream: hull("stream"),
    ferry: hull("ferry"),
  };
  function launch(id: Vessel, s: Study | undefined, p: number) {
    const { x, y, z, visible, wake } = passage(id, s, p);
    if (!visible) return;
    const { card: name, scale, stern } = vessels[id];
    const phase = 5 * tau * p;
    g.save();
    g.translate(x, z);
    g.fillStyle = "#0c3b42a1";
    for (const r of outlines[id]) g.fillRect(r.left - cell, r.y, r.right - r.left + 2 * cell, cell);
    if (wake > cell) {
      g.save();
      g.translate(stern[0], stern[1]);
      g.rotate(stern[2]);
      for (const side of sides) {
        for (let u = cell; u < wake; u += cell) {
          const crest = Math.cos(23 * u - phase + side);
          const offset = side * snap(stern[4] * 0.081 + 0.29 * u + 0.025 * crest);
          g.globalAlpha = (1 - (u / wake) ** 2) * (0.66 + 0.32 * crest);
          face(-u, offset, cell, 2 * cell, "#d1fff4");
          if (crest > 0.22) face(-u, snap(offset * 0.48), cell, cell, "#81e6da");
        }
      }
      g.restore();
    }
    for (const { y, left, right } of outlines[id]) {
      const wave = Math.sin(y * 24 + left * 11 - phase);
      if (wave > -0.35) face(left - 2 * cell, y, wave > 0.7 ? 3 * cell : cell, cell, "#b0f2e2a8");
      if (wave < 0.06) face(right + cell, y, cell, cell, "#def9e294");
    }
    g.restore();
    if (id === "ferry") {
      reflect(x, z + y * rise, phase);
      for (const light of glints) j.glow(x + light.x, z + light.source - y * rise, 0.117, light.color);
    }
    card(name, x, z - rise * y, scale);
  }
  function reflect(x: number, z: number, phase: number) {
    g.save();
    for (const light of glints) {
      const first = snap(z + light.z);
      for (let row = -14; row <= 14; row++) {
        const y = first + row * cell;
        const wave = Math.sin(52 * y + 6 * x + phase) + 0.46 * Math.cos(97 * y - 13 * x - phase);
        const falloff = 1 - (row / 15) ** 2;
        const width = cell * Math.round(15 * falloff * (0.48 + 0.25 * wave));
        g.globalAlpha = Math.min(1, falloff * (0.17 + 0.61 * Math.max(0, wave)));
        face(snap(x + light.x - 0.048 * wave - width / 2) + width / 2, y, width, cell, light.color);
      }
    }
    g.restore();
  }
  function dock(side: number, p: number, s?: Study) {
    const u = side * pier.centre,
      mast = u + 0.192 * side,
      reach = u - 1.42 * side,
      top = pier.row - rise * pier.top;
    const { x, length } = davitOffset(side, s, p);
    const jaw = top + length * rise;
    plate(u + side * 0.698, -0.086, 0.539, 0.839);
    plate(u, -0.106, 0.879, 2.343, wood, 0.155);
    for (const sign of sides) {
      face(u + 0.319 * sign, -0.192, 0.052, 1.89, brass);
      for (const end of sides) drum(u + 0.359 * sign, end * 1.029 - rise * 0.658, 0.097, 0.407);
    }
    j.lantern(u + 0.359 * side, -1.029 - rise * 0.658);
    drum(mast, -0.773, 0.19, 0.12);
    plate(mast, (top - 0.683) / 2, 0.174, -top - 0.683);
    beam(mast, -1.131, u - 0.588 * side, top, 0.128, "#9c6039");
    plate((mast + reach) * 0.5, top - 0.11, 1.913, 0.198);
    for (const end of [reach, mast]) boss(end, top - 0.108, 0.117);
    for (const sign of sides) beam(x + sign * 0.054, top, x + sign * 0.054, jaw, cell, "#483424");
    plate(x, top - 0.051, 0.252, 0.18, brass);
    boss(x, jaw, 0.096);
    if (cargoAt(side, s, p)) jewel(u, 0.077, 0.415, side === 1 ? "#ffcd77" : "#79ffe9");
  }
  function crossing(p: number, s?: Study) {
    for (const side of sides) dock(side, p, s);
    const voyage = s?.game?.id === 4 ? s.game : null;
    if (voyage?.settings.docks === 2) {
      plate(2.802, 1.562, 0.873, 1.127);
      if ((voyage.tick.running ?? 0) > 1) jewel(2.802, 1.562, 0.372, "#79ffe9");
    } else if (voyage) {
      for (const side of sides) drum(2.802 + side * 0.344, 2.25, 0.091, 0.28);
    }
    launch("ferry", s, p);
  }
  function locks(p: number, s?: Study) {
    for (const i of [-1, 0, 1]) {
      const x = i * 1.173;
      plate(x, -0.179, 0.14, 4.37);
      face(x - cell, -0.179, cell, 4.37, brass);
      for (const k of [-1, 0, 1]) drum(x, k * 2.1 - 0.401, 0.11, 0.38);
    }
    const rail = -1.481 - rise * 1.734;
    for (const side of sides) {
      const x = 1.173 * side;
      plate(x, (rail - 1.481) / 2, 0.148, -1.481 - rail);
      beam(x, rail + 0.317, x, -0.793, 0.137, "#95613d");
      const t = side < 0 ? p : fastLane(p);
      const tint = side < 0 ? "#7fe8df" : "#ffd471";
      const lane = x * 0.5;
      const sign = rail + 0.306;
      plate(lane, sign, 0.872, 0.218, "#7e4e30");
      if (t < 0.516) plate(lane, 1.297, 0.999, 0.157, brass);
      for (const i of side < 0 ? [-1.5, -0.5, 0.5, 1.5] : [0]) {
        face(lane + i * 0.18, sign, 0.124, 0.149, tint);
        if (t < 0.516) face(lane + i * 0.206, 1.297, 0.125, 0.156, tint);
      }
      const angle = gateTilt(t);
      const u = x - side * Math.cos(angle),
        v = 1.106 - rise * Math.sin(angle);
      beam(x, 1.106, u, v, 0.137, "#79472e");
      beam(x, 1.079, u, v - cell, 0.062, brass);
      boss(x, 1.106, 0.137);
      j.lantern(x, -side * 2.1 - 0.405);
      launch(side < 0 ? "prefill" : "decode", s, p);
    }
    plate(0, rail, 2.968, 0.223);
    for (const side of sides) boss(1.173 * side, rail, 0.093);
  }
  function reply(p: number, s?: Study) {
    const { released, frames } = framesAt(s, p);
    launch("stream", s, p);
    plate(1.084, -(0.234 + 0.274 / 2) * rise, 0.891, 2.149);
    plate(-0.286, 0.986 - (0.239 + 0.253 / 2) * rise, 2.693, 0.486);
    for (const x of [-1.446, 1.39]) drum(x, 0.566, 0.107, 0.311);
    j.lantern(1.232, -1.073);
    const height = -0.451 - 1.82 * rise;
    const hook = -0.417 - (hookHeight(p) - 0.076) * rise;
    plate(0.93, (height - 0.659) / 2, 0.185, -0.659 - height);
    beam(0.93, height + 0.44, 0.211, height, 0.079, brass);
    plate(0.407, height, 1.51, 0.174);
    beam(-0.164, height, -0.164, hook, 0.035, "#593928");
    boss(-0.164, height, 0.146);
    boss(-0.164, hook, 0.103);
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.539;
      plate(x, 0.552, 0.513, 0.298, wood, 0.129);
      if (i < released) jewel(x, 0.552, 0.271, "#7fe8df");
    }
    if (frames < released) face(-0.539, 0.466, 0.261, 0.069, brass);
  }
  return { locks, crossing, reply };
}
