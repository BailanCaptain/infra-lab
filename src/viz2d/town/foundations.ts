import type { Device } from "./device";
import { flumePiers } from "./mechanisms";
import { pair, pi } from "./scene";

type Footing = "wood" | "quay" | "forge" | "round" | "slate";
const ashlar = 0xd4cfb9,
  honey = 0xffdeb1,
  cut = 0xa07756,
  bronze = 0xc48a49;

// Open stages over the mill races. The piles go below the bed so the
// player can see water under the rails when looking down the inlet.
function trestle(d: Device, across: boolean) {
  const { width: w, depth: b, n } = d.plot;
  const sides = across ? w : b,
    run = across ? b : w;
  for (const s of pair) {
    const u = s * (sides * 0.5 - 0.212);
    d.tile(
      "trim",
      cut,
      across ? u : 0,
      -0.183,
      across ? 0 : u,
      across ? 0.217 : run,
      0.188,
      across ? run : 0.217,
    );
    for (const t of pair) {
      const v = t * (run * 0.5 - 0.16),
        x = across ? u : v,
        z = across ? v : u;
      d.disk("bark", 0xc89668, x, -0.58, z, 0.213, 1.32);
      d.disk("trim", cut, x, 0.046, z, 0.25, 0.138);
      d.disk("brass", bronze, x, 0.12, z, 0.203, 0.036);
      d.disk("brass", honey, x, 0.147, z, 0.08, 0.023);
    }
  }
  const count = Math.round(run / 0.348);
  for (let i = 0; i < count; i++) {
    const v = run * ((i + 0.5) / count - 0.5),
      end = n === 11 ? 0.32 * Math.abs((v / run) * 2) ** 2 : 0.055 * (1 + Math.sin(i * 3.51));
    d.tile(
      "cedar",
      i % 3 === 0 ? 0xfad1a4 : 0xffe4be,
      across ? 0 : v,
      -0.056,
      across ? v : 0,
      across ? sides - end : run / count - 0.008,
      0.111,
      across ? run / count - 0.008 : sides - end,
    );
  }
}

// Lay the stone blocks individually to support a round optical bench
// or a drum. The second course is rotated half a joint.
function dial(d: Device) {
  const { n, depth, width } = d.plot;
  const r = Math.min(width, depth) * 0.5;
  const marble = n === 6 || n === 3;
  const copper = n === 31 || n === 10;
  d.disk(marble ? "slate" : "stone", 0xb5ad99, 0, -0.68, 0, r * 1.92, 1.294);
  d.disk("brassPlate", copper ? bronze : 0xe1c185, 0, -0.057, 0, r * 1.96, 0.047);
  d.disk(marble ? "harborSlate" : "slate", marble ? 0xabb5af : 0xd8c6a1, 0, -0.018, 0, r * 1.72, 0.036);
  const count = marble ? 20 : 12;
  for (let i = 0; i < count; i++) {
    const a = (2 * pi * (i + 0.5)) / count,
      x = Math.sin(a),
      z = Math.cos(a);
    const s = copper ? 0.178 : 0.219;
    d.tile(
      copper ? "copperTile" : "stone",
      i % 2 ? ashlar : 0xe3d7bb,
      x * (r - 0.092),
      -0.071,
      z * (r - 0.092),
      (r - 0.083) * 2 * Math.tan(pi / count) - 0.014,
      0.146,
      s,
      0,
      a,
    );
    if (i % 2 === 0) d.disk("brass", honey, x * (r - 0.102), 0.016, z * (r - 0.102), 0.06, 0.036);
  }
}

function forge(d: Device) {
  const { n, width: w, depth: b } = d.plot;
  const stamping = n === 28,
    underWater = n === 29;
  for (const s of pair) {
    d.tile("harborSlate", 0x918373, s * (w * 0.5 - 0.328), -0.578, 0, 0.425, 1.02, b - 0.18);
    d.tile("brass", bronze, 0, -0.168, s * (b * 0.5 - 0.18), w - 0.196, 0.121, 0.144);
  }
  const count = stamping ? 5 : 3;
  for (let i = 0; i < count; i++) {
    const u = ((i + 0.5 - count / 2) * w) / count;
    d.tile(
      underWater ? "harborSlate" : "copperTile",
      i % 2 ? 0xfce8cb : 0xe6cab8,
      u,
      -0.065,
      0,
      w / count - 0.013,
      0.131,
      b - 0.092,
    );
  }
  const vents = stamping ? 10 : 6;
  for (let i = 0; i < vents; i++)
    d.tile("trim", 0x625044, (i + 0.5 - vents / 2) * 0.169, -0.066, b / 2 - 0.029, 0.1, 0.075, 0.059);
  for (const s of pair)
    for (const t of pair) {
      d.tile(
        "brassPlate",
        0xe4b778,
        s * (w * 0.5 - 0.164),
        -0.048,
        t * (b * 0.5 - 0.177),
        0.303,
        0.196,
        0.319,
      );
      d.disk("brass", 0xfbd892, s * (w * 0.5 - 0.164), 0.062, t * (b * 0.5 - 0.177), 0.106, 0.058);
    }
}

function pier(d: Device, step: boolean) {
  const { width: w, depth: b, n } = d.plot;
  const blocks = n === 37 ? 6 : 4;
  d.tile("slate", 0x857969, 0, -0.57, 0, w - 0.25, 1.05, b - 0.18);
  for (let i = 0; i < blocks; i++) {
    const u = ((i + 0.5) / blocks - 0.5) * w;
    d.tile(
      step ? "stone" : "harborSlate",
      i % 2 ? 0xddd8be : 0xbfbfb0,
      u,
      -0.075,
      0,
      w / blocks - 0.015,
      0.149,
      b,
    );
    if (!step) d.tile("stone", ashlar, u, -0.223, b * 0.5 - 0.043, w / blocks - 0.012, 0.126, 0.092);
  }
  if (step)
    for (const s of pair) {
      d.tile("brassPlate", 0xe8b268, s * (w / 2 - 0.089), 0.013, 0, 0.133, 0.044, b - 0.105);
    }
}

export function footing(d: Device, style: Footing) {
  const { n, width, depth } = d.plot;
  if (style === "round") dial(d);
  else if (n === 40) return;
  else if (style === "forge") forge(d);
  else if (n === 8) {
    // Three drum foundations follow the two arms of the Y-shaped flume.
    for (const [x, z] of flumePiers) d.disk("slate", ashlar, x, -0.549, z, 1.23, 1.097);
    for (const s of pair)
      d.tile("brassPlate", bronze, s * 0.479, -0.078, -0.11, 0.366, 0.148, 1.778, 0, -s * 0.632);
  } else if (style === "slate" || style === "quay") pier(d, style === "slate");
  else trestle(d, n === 2 || n === 4 || n === 11 || n === 32);
  if ([1, 4, 9, 12, 23, 25, 27, 36, 39].includes(n)) d.light(-width * 0.5 + 0.18, 0.082, -depth * 0.5 + 0.21);
}
