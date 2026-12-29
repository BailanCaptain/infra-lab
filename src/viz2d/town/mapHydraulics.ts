import { blockAt, referenceCount } from "../../sim/town/demonstration";
import { east, lotus, sideSockets, sin, sockets, south, UNIT } from "../../sim/town/world";
import type { ArtSource } from "./atlas";
import type { Frame } from "./canvas2d";
import { cell, type Joinery, rise } from "./mapJoinery";
import {
  addresses,
  boat,
  connectedSocket,
  gateLift,
  gateX,
  gateZ,
  lanes,
  lockClock,
  prefixPath,
  signals,
  stampPhase,
} from "./mechanisms";
import { foliage } from "./texels";

const tau = Math.PI * 2;
const shine = ["#75faff", "#ffe192"];
const cargo = signals.map((tint) => `#${tint.toString(16)}`);
const clock = { x: -20.54, z: -2.93 - 1.896 * rise };

// A light planar projection of the same live addresses, clock and
// send/receive events. All dimensions are in metres, including the inset.
export function mapHydraulics(g: CanvasRenderingContext2D, j: Joinery, art: ArtSource) {
  const { plate, rock, brass, beam, boss, foot, face, jewel } = j;
  function lock({ study, state }: Frame) {
    for (const x of [-19.38, -17.8, -16.22]) {
      plate(x, -2.997, 0.249, 4.822);
      for (let i = 0; i < 5; i++) boss(x, -5.24 + i * 1.11, 0.086);
    }
    for (const [i, x] of lanes.entries())
      for (let n = 0; n < 3; n++) {
        const { z, cargo: count, present } = boat(i, n, state.time, study),
          len = 0.669 + count * 0.353;
        if (!present) continue;
        foot(x + 0.066, z + 0.026, 0.412, len * 0.582, "#103c5480");
        plate(x, z - 0.125, 0.809, len);
        plate(x, z - 0.134, 0.608, len - 0.127, brass, 0.035);
        for (let r = 0; r < count; r++) jewel(x, z - len / 2 + 0.3 + r * 0.353, 0.344, cargo[(i + n) % 3]!);
      }
    const { x, z } = clock;
    const { tick, swing } = lockClock(state.time, study);
    plate(x, z + 1.09, 1.027, 0.49, rock, 0.194);
    for (const s of [-1, 1]) plate(x + s * 0.365, z + 0.526, 0.113, 1.056);
    const a = (tick * tau) / 12;
    const u = x + 0.688 * Math.sin(swing),
      v = z + 0.168 + 0.688 * Math.cos(swing);
    beam(x, z, u, v, 0.038, brass);
    boss(u, v, 0.089);
    plate(x, z, 0.88, 0.983);
    face(x, z, 0.734, 0.828, "#28464a");
    for (let i = 0; i < 12; i++)
      face(
        x + Math.sin((i * tau) / 12) * 0.304,
        z + Math.cos((i * tau) / 12) * 0.336,
        0.033,
        0.041,
        "#ffebbe",
      );
    beam(x, z, x + Math.sin(a) * 0.276, z - Math.cos(a) * 0.284, 0.039, "#f1b454");
    boss(x, z, 0.051);
  }
  function stamp({ state, study }: Frame) {
    const { x, z } = lotus;
    const phase = stampPhase(state.time);
    for (const side of [-1, 1]) {
      const p = prefixPath(side, phase);
      if (Math.hypot(p.x - x, p.z - z) > 0.77 && p.travel < 0.96)
        jewel(p.x, p.z, 0.198, shine[Number(side < 0)]!);
    }
    foot(x, z, 0.752, 0.752, rock);
    foot(x, z - 0.062, 0.656, 0.649, brass);
    foot(x, z - 0.083, 0.62, 0.591, "#418879");
    const { rect } = foliage.frames.lily;
    for (let i = 0; i < 8; i++) {
      const u = x + 0.48 * Math.cos((i * tau) / 8),
        v = z + 0.46 * Math.sin((i * tau) / 8);
      g.drawImage(art.foliage, ...rect, u - 0.191, v - 0.147, 0.382, 0.297);
    }
    jewel(x, z, 0.462, shine[0]!);
    jewel(x, z - 0.239, 0.288, shine[1]!);
    const refs = study?.act === 5 && study.phase === 1 ? referenceCount(study) : 2;
    g.save();
    g.globalAlpha = Math.min(0.72, phase * 14, Math.max(0, (0.59 - phase) * 2.4));
    if (g.globalAlpha > 0)
      for (let i = 0; i < refs; i++) {
        const r = 0.86 - i * 8 * cell + phase * 2.84;
        g.beginPath();
        g.arc(x, z, r, 0, tau);
        g.lineWidth = 2 * cell;
        g.strokeStyle = "#d2fff2";
        g.stroke();
      }
    g.restore();
  }
  function sluice({ study, state }: Frame) {
    const v = gateZ - 0.91;
    for (let i = 0; i <= 3; i++) plate(14.625 + i * 1.49, gateZ - 0.023, 0.158, 2.364);
    plate(gateX[1], v - 0.109, 4.841, 0.393);
    for (const [i, x] of gateX.entries()) {
      const lift = gateLift(i, state.time, study);
      const end = gateZ + 0.381 - lift;
      plate(x, (v + end) / 2, 1.26, end - v);
      face(x, end - 0.056, 1.056, 0.048, cargo[i]!);
      for (let n = 0; n < 18 * lift; n++) {
        const t = (1.39 * state.time + n * 0.311) % 1;
        face(
          x + 0.482 * Math.sin(7 * n),
          gateZ + 0.19 + 0.83 * (i === 2 ? 1 - t : t),
          0.054,
          0.08,
          "#b3fcf5cf",
        );
      }
      for (let k = 0; k < 6; k++) {
        const a = (k * tau) / 6 + (i === 2 ? -1 : 1) * lift * Math.PI;
        const u = x + 0.402 * Math.cos(a),
          z = v + 0.45 * Math.sin(a);
        beam(x, v, u, z, 0.04, brass);
        beam(u, z, x + 0.402 * Math.cos(a + tau / 6), v + 0.45 * Math.sin(a + tau / 6), 0.071, brass);
        boss(u, z, 0.047);
      }
      boss(x, v, 0.109, cargo[i]!);
    }
    const x = 19.69;
    plate(x, v + 0.221, 0.218, 1.462, brass);
    for (let i = 0; i < 14; i++) face(x, v + 0.871 - 0.1 * i, i % 3 ? 0.069 : 0.136, cell, "#5d4932");
    face(
      x,
      v + 0.871 - 0.1 * Math.round(9 * gateLift(0, state.time, study) + 4 * gateLift(1, state.time, study)),
      0.262,
      0.069,
      "#ff724b",
    );
  }
  function pool({ study, state, propPatch }: Frame) {
    const act5Patch = !study && propPatch && (propPatch.act === undefined || propPatch.act === 5) ? propPatch : undefined;
    for (const { x, z } of sideSockets) {
      const row = z - 0.568 * rise;
      plate(x, row, 0.495, 0.486, brass, 0.104);
      face(x, row, 0.405, 0.402, "#364646");
    }
    for (const [i, v] of sockets.entries()) {
      const row = v.z - v.y * rise;
      const blockId = blockAt[i]!;
      const patchLit = Boolean(act5Patch?.crystalsLit?.includes(blockId));
      if (state.crystals[i] || patchLit) jewel(v.x, row, 0.491, shine[Number(v.gold)]!);
      else foot(v.x, row, 0.224, 0.191, "#1d455484");
      if (patchLit) {
        g.save();
        g.strokeStyle = "#ffdf72";
        g.lineWidth = 0.08;
        g.beginPath();
        g.arc(v.x, row, 0.36, 0, tau);
        g.stroke();
        g.strokeStyle = "#fff1a8";
        g.lineWidth = 0.045;
        g.beginPath();
        g.arc(v.x, row, 0.48, 0, tau);
        g.stroke();
        g.restore();
      }
    }
    plate(6.6, 4.435, 1.641, 1.409);
    face(6.6, 4.435, 1.478, 1.247, "#67412f");
    const activePinRow =
      act5Patch?.activePin !== undefined ? act5Patch.activePin % addresses.length : -1;
    for (let i = 0; i < addresses.length; i++) {
      const dest = connectedSocket(i, state.crystals, study);
      const z = 3.989 + i * 0.306;
      const pinHot = i === activePinRow;
      if (dest) {
        g.strokeStyle = pinHot ? "#ffdf72" : shine[Number(dest.gold)]!;
        g.lineWidth = pinHot ? 0.068 : 0.039;
        g.beginPath();
        g.moveTo(dest.x, dest.z - dest.tip * rise);
        g.quadraticCurveTo(dest.x, 3.724, 6, z);
        g.stroke();
      }
      face(6.594, z, 1.304, pinHot ? 0.072 : 0.047, pinHot ? "#ffdf72" : brass);
      for (let n = 0; n < 5; n++)
        boss(6 + n * 0.284, z, 0.069, pinHot ? "#fff1a8" : dest ? brass : "#917054");
    }
  }
  return (frame: Frame, lit = false) => {
    const v = frame.view;
    const w = v.w / (2 * v.z * UNIT),
      h = v.h / (2 * v.z * UNIT);
    const cx = east(v) + w,
      cz = south(v) + h;
    const visible = (x: number, z: number) => Math.abs(cx - x) < w + 4 && Math.abs(cz - z * sin) < h + 6;
    if (lit) {
      if (visible(5, 2)) pool(frame);
      return;
    }
    if (visible(-18, -3)) lock(frame);
    if (visible(lotus.x, lotus.z)) stamp(frame);
    if (visible(16.9, gateZ)) sluice(frame);
  };
}
