import { Vector3 } from "three";
import { output, weights } from "../../sim/town/chain";
import { fraction } from "../../sim/town/demonstration";
import { bronze, colors, cycle, type Device, gold, jade, select, sine, tau, wood } from "./device";
import { prism, prismRow, spectralRod, spectrum } from "./opticalBench";
import { attachment } from "./relief";
import { pair, pi } from "./scene";

// The three stamps strike in prompt order. The stamped blocks drop onto
// the lower belt, clear the press and reach the tokenizer downstream.
function courier(d: Device) {
  const { k, x } = d;
  d.base();
  // The stream turns a shaft behind the press. Three offset cams on the
  // same shaft drive the wooden stamps in reading order.
  const cam = d.joint(0, 1.63, -0.93);
  k.cyl("brass", bronze, 0, 0, 0, 0.133, 2.93, 0.133, 0, 0, pi / 2, cam);
  for (const s of pair) {
    d.tile("trim", 0xae7d4b, 1.24 * s, 0.81, -0.93, 0.203, 1.62, 0.22);
    d.pipe("trim", wood, 1.24 * s, 0.47, -0.22, 1.24 * s, 1.4, -0.93, 0.127);
    d.pipe("brassPlate", gold, 1.24 * s - 0.111, 1.63, -0.93, 1.24 * s + 0.111, 1.63, -0.93, 0.307);
  }
  for (let j = 0; j < 3; j++) {
    const phase = ((j - 0.5) * tau) / 3;
    k.cyl(
      "trim",
      wood,
      (j - 1) * 0.702,
      0.104 * Math.cos(phase),
      0.104 * Math.sin(phase),
      0.446,
      0.178,
      0.446,
      0,
      0,
      pi / 2,
      cam,
    );
    d.pipe("brass", bronze, (j - 1) * 0.702, 1.23, -0.3, (j - 1) * 0.702, 1.576, -0.773, 0.068);
  }
  d.animate((p) => {
    cam.rotation.x = -tau * p;
  });
  for (const s of pair) {
    d.post(s * 1.21, -0.31, 1.54);
    d.tile("brass", bronze, 0, 0.219, 0.513 + s * 0.237, 2.648, 0.089, 0.056);
    d.tile("trim", 0xc7916c, s * 1.21, 0.221, 0.126, 0.175, 0.44, 1.066);
  }
  d.tile("trim", wood, 0, 1.454, -0.31, 2.596, 0.163, 0.164);
  d.pipe("brass", gold, -1.24, 1.138, -0.31, 1.24, 1.138, -0.31, 0.082);
  d.tile("trim", 0x8a6254, 0, 0.093, 0.515, 2.694, 0.185, 0.542);
  for (let i = 0; i < 14; i++)
    d.disk("brassPlate", 0xe1c18b, (i - 6.5) * 0.166, 0.165, 0.515, 0.134, 0.441, 0.134, pi / 2);
  for (let i = 0; i < 3; i++) {
    const u = (i - 1) * 0.702;
    const hinge = d.joint(u, 1.138, -0.31);
    k.box("cedar", 0xffe3a9, 0, -0.285, 0, 0.47, 0.645, 0.118, 0, 0, 0, hinge);
    k.box("brass", bronze, 0, -0.603, 0, 0.486, 0.101, 0.177, 0, 0, 0, hinge);
    k.cyl("trim", 0x896348, 0, 0, 0, 0.23, 0.508, 0.23, 0, 0, pi / 2, hinge);
    for (let j = 0; j <= i; j++)
      k.box(k.glow, colors[i]!, 0, -0.211 - 0.105 * j, 0.064, 0.244, 0.046, 0.02, 0, 0, 0, hinge);
    const letter = d.cargo(u, 0.239, 0.518, colors[i]!, 0.356, true);
    d.animate((p) => {
      const t = fraction(p * 3 - i);
      hinge.rotation.x = -1.03 * Math.sin(pi * t);
      letter.position.x = x + u + 0.361 * fraction((t - 0.54) * 2.25);
      letter.position.y = d.y + 0.239 + 0.077 * Math.sin(pi * fraction((t - 0.54) * 2.25));
    });
  }
  const count = d.meter(0, 1.014, 1.974, 3, jade);
  d.animate((p) => {
    count.scale.x = Math.max(0.003, Math.floor(p * 3 + 0.391) / 3);
  });
}

function tokenizer(d: Device) {
  const { x } = d;
  d.base();
  // Millrace fed from the fork behind the workbench.
  for (const s of pair) {
    d.tile("trim", wood, 0.58 + 0.496 * s, 0.056, -1.311, 0.141, 0.29, 1.389, 0.258);
    d.disk("trim", 0xae7349, 0.58 + 0.496 * s, -0.426, -1.912, 0.204, 1.578);
    d.disk("brassPlate", gold, 0.58 + 0.496 * s, 0.379, -1.912, 0.229, 0.069);
  }
  d.tile("sluice", 0x64dacc, 0.58, 0.11, -1.301, 0.894, 0.058, 1.42, 0.258);
  d.trough(0.589, 0, 0.1, 1.446, 1.937, true);
  for (const s of pair) d.post(0.578 + s * 0.549, -0.28, 1.003);
  d.tile("trim", 0xcc945e, 0.578, 0.907, -0.28, 1.226, 0.205, 0.205);
  d.bearing(0.578, 0.889, -0.227, 0.684, 0.319);
  const wheel = d.wheel(0.578, 0.889, 0.311, 0.696, 11, true);
  // The rear type sits in its own slot, behind the two splayed pieces.
  d.tile("trim", 0xba7c4b, -0.743, 0.057, 0.333, 1.31, 0.118, 1.143);
  for (const [col, row, angle] of [
    [19, 8, -0.29],
    [56, 33, 0],
    [91, 0, 0.29],
  ] as const) {
    const foot = attachment("typeBlocks", col, row, 0.922);
    const u = foot.x - 0.689,
      v = foot.z + 0.884;
    d.tile("brassPlate", 0xe5c28d, u, 0.13, v - 0.172, 0.48, 0.046, 0.461, 0, angle);
    for (const side of pair)
      d.disk("brass", gold, u + 0.163 * side, 0.156, v + 0.013 - angle * side * 0.167, 0.048, 0.018);
  }
  d.art("typeBlocks", -0.689, 0.154, 0.884, 0.922);
  for (let i = 0; i < 3; i++) {
    const item = d.cargo(-1, 0.134, -0.843, colors[i]!, 0.268, true);
    d.animate((p) => {
      item.position.x = x - 1.32 + cycle(p + i / 3) * 1.24;
    });
  }
  d.tile("trim", 0x986a45, -0.696, 0.065, -0.866, 1.561, 0.131, 0.459);
  d.animate((p) => {
    wheel.rotation.z = -tau * p;
  });
}

function refraction(d: Device) {
  d.base("round");
  d.disk("trim", 0xcd9261, 0, 0.066, 0, 1.927, 0.143);
  d.disk("sluice", 0x5aa69b, 0, 0.161, 0, 1.78, 0.068);
  d.disk("brassPlate", 0xffedc7, 0, 0.208, 0, 1.313, 0.042);
  for (const [col, row] of [
    [26, 17],
    [68, 0],
    [101, 17],
  ] as const) {
    const foot = attachment("prism", col, row, prism.scale);
    d.disk("brass", bronze, foot.x, 0.228, prism.z + foot.z, 0.206, 0.029);
  }
  d.art("prism", 0, prism.y, prism.z, prism.scale);
  // The back rim reads all six components of the selected row. Only its
  // magnitude changes the height. The spectral order identifies the channel.
  for (const [i, { x: u, z: v, edge, tint }] of spectrum.entries()) {
    d.disk("brass", bronze, u, 0.142, v, 0.247, 0.28);
    d.disk("brass", gold, u, 0.263, v, 0.266, 0.065);
    const rod = d.joint(u, 0.296, v);
    d.k.cyl("brass", 0xb17f49, 0, 0.28, 0, 0.083, 0.56, 0.083, 0, 0, 0, rod);
    d.k.orb(d.k.glow, tint, 0, 0.576, 0, 0.153, 0.148, 0.153, 0, 0, 0, rod);
    const ray = d.ray(edge.x, edge.y, edge.z, edge.x, edge.y + 1, edge.z, tint, 0.032);
    const up = new Vector3(0, 1, 0),
      axis = new Vector3();
    const halo = d.joint(u, 0.8, v);
    d.k.orb(d.k.glass, tint, 0, 0, 0, 0.229, 0.244, 0.229, 0, 0, 0, halo);
    d.animate((p, s) => {
      const { scale, width, reach } = spectralRod(i, p, s);
      rod.scale.y = scale;
      halo.position.y = d.y + 0.296 + rod.scale.y * 0.576;
      axis.set(u - edge.x, halo.position.y - d.y - edge.y, halo.position.z - d.z - edge.z);
      ray.scale.y = axis.length() * Math.max(0.001, reach);
      ray.quaternion.setFromUnitVectors(up, axis.normalize());
      ray.scale.x = ray.scale.z = width;
    });
  }
  for (let i = 0; i < 3; i++) {
    const lane = d.joint((i - 1) * 0.507, 0.107, 0.997);
    d.k.box("cedar", 0xffd496, 0, 0, 0, 0.343, 0.198, 0.213, 0, 0, 0, lane);
    d.k.box(d.k.glow, colors[i]!, 0, 0.112, 0, 0.253, 0.039, 0.093, 0, 0, 0, lane);
    d.animate((p, s) => {
      lane.scale.y = prismRow(p, s) === i ? 1.77 : 0.48;
    });
  }
  for (const s of pair) d.light(s * 1.088, 0.016, 0.472);
}

// A Jacquard loom. The six warp wires are the input axis of W. Four
// shuttles cross the warp, one per output channel, in a tilted brass frame.
function loom(d: Device) {
  const { k, x } = d;
  d.base();
  // The warp leaves six individually wound spools at the lintel.
  d.pipe("brass", gold, -1.41, 1.742, -0.862, 1.41, 1.742, -0.862, 0.067);
  for (const s of pair) {
    d.pipe("trim", wood, s * 1.289, 1.16, -0.683, s * 1.289, 1.739, -0.861, 0.169);
    d.pipe("brass", bronze, s * 1.289 - 0.115, 1.742, -0.864, s * 1.289 + 0.115, 1.742, -0.864, 0.174);
  }
  for (const s of pair) {
    d.post(1.288 * s, -0.674, 1.311);
    d.tile("trim", 0xba8a65, s * 1.288, 0.677, -0.108, 0.12, 0.11, 1.846, 0.756);
    d.tile("brass", gold, s * 1.278, 0.229, 0.478, 0.193, 0.466, 0.249);
  }
  for (let j = 0; j < 2; j++) {
    d.pipe(
      "trim",
      wood,
      -1.289,
      j ? 1.329 : 0.249,
      j ? -0.676 : 0.467,
      1.289,
      j ? 1.329 : 0.249,
      j ? -0.676 : 0.467,
      0.171,
    );
  }
  for (let i = 0; i < 6; i++) {
    const u = (i - 2.5) * 0.362;
    const yarn = d.joint(u, 1.742, -0.862);
    k.cyl("cedar", colors[i % 4]!, 0, 0, 0, 0.268, 0.234, 0.268, 0, 0, pi / 2, yarn);
    for (const side of pair)
      k.cyl("trim", 0xac744c, side * 0.132, 0, 0, 0.327, 0.045, 0.327, 0, 0, pi / 2, yarn);
    k.box("brass", gold, 0, 0.128, 0, 0.193, 0.027, 0.054, 0, 0, 0, yarn);
    d.pipe("brass", gold, u, 1.746, -0.712, u, 1.345, -0.622, 0.032);
    d.animate((p) => {
      yarn.rotation.x = -tau * (p * 4 + sine(p * 4) * 0.079);
    });
    d.pipe("brass", bronze, u, 0.209, 0.518, u, 1.38, -0.71, 0.036);
    for (let c = 0; c < 4; c++) {
      const w = weights[i]![c]!;
      const v = 0.268 - c * 0.244;
      const h = 0.514 + c * 0.227;
      d.disk(
        "brassPlate",
        w > 0 ? 0xffdd9f : 0xb3846b,
        u,
        h,
        v,
        0.117 + Math.abs(w) * 0.108,
        0.171,
        0.117 + Math.abs(w) * 0.108,
        -0.817,
      );
    }
  }
  for (let i = 0; i < 4; i++) {
    const h = 0.583 + i * 0.227,
      v = 0.324 - i * 0.244;
    d.pipe("brass", gold, -1.26, h, v, 1.26, h, v, 0.028);
    const shuttle = d.cargo(-1, h - 0.091, v + 0.031, colors[i]!, 0.201);
    const lamp = d.joint((i - 1.5) * 0.476, 0.087, 0.914);
    k.cyl("brass", bronze, 0, 0.098, 0, 0.304, 0.238, 0.304, 0, 0, 0, lamp);
    k.cyl(k.glow, colors[i]!, 0, 0.218, 0, 0.219, 0.05, 0.219, 0, 0, 0, lamp);
    d.animate((p) => {
      const r = select(3, p),
        t = fraction(p * 4 - i);
      shuttle.position.x = x - 1.025 + 2.05 * t;
      lamp.scale.y = 0.436 + 1.074 * Math.abs(output[r]![i]!) * t;
    });
  }
  d.tile("trim", 0xb97c46, 0, 0.062, 0.917, 2.466, 0.136, 0.348);
}
export function printing(d: Device) {
  switch (d.plot.n) {
    case 1:
      courier(d);
      break;
    case 2:
      tokenizer(d);
      break;
    case 3:
      refraction(d);
      break;
    case 4:
      loom(d);
      break;
  }
}
