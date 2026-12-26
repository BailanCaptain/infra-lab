import { fraction } from "../../sim/town/demonstration";
import { bottleneckAt, craneAt, hoistAt } from "../../sim/town/equipment";
import { plotAt } from "../../sim/town/park";
import {
  amber,
  bronze,
  colors,
  coral,
  cycle,
  type Device,
  gold,
  indigo,
  jade,
  select,
  tau,
  wood,
} from "./device";
import {
  dieHeight,
  loadX,
  manifestHeight,
  mill,
  millRows,
  pressStroke,
  rampHeight,
  sheetRatio,
} from "./mechanisms";
import { attachment, backings, hammer, hoist, ramStroke } from "./relief";
import { pair, pi } from "./scene";

// Two suspension runs, with a transfer magazine on the long return. The
// first half of the long run is the FixPipe store to intermediate GM,
// the second is the new MTE2 read into UB. There is no Cube–Vector bypass.
function aerialTram(d: Device) {
  const { k, x, z, y } = d;
  const hoist = plotAt(27)!,
    cool = plotAt(29)!;
  const ends = [
    [hoist.x - x + 1.156, hoist.z - z - 0.247, -1.362, -0.913],
    [1.413, -0.921, cool.x - x - 1.263, cool.z - z - 0.776],
  ] as const;
  for (const [leg, [a, b, c, e]] of ends.entries()) {
    const dx = c - a,
      dz = e - b;
    const span = Math.hypot(dx, dz);
    const turn = Math.atan2(-dz, dx);
    const nx = -dz / span,
      nz = dx / span;
    const height = 2.669;
    // Leave the rear of the instrument open and the entire track above
    // a walker's head, including the loaded cradle at its lowest point.
    for (const [u, v] of [
      [a, b],
      [c, e],
    ] as const) {
      if (leg === 0 && u === a) d.tile("trim", wood, u, 2.347, v, 0.155, height - 2.069, 0.147);
      else d.post(u, v, height);
      d.tile("trim", wood, u, height - 0.105, v, 0.247, 0.182, 0.757, 0, turn);
      d.tile("brassPlate", bronze, u, height + 0.039, v, 0.261, 0.107, 0.803, 0, turn);
      d.disk("brass", gold, u, height + 0.138, v, 0.172, 0.112);
    }
    for (const sign of pair) {
      const off = sign * 0.251;
      d.pipe("trim", 0x664937, a + nx * off, height, b + nz * off, c + nx * off, height, e + nz * off, 0.047);
      d.pipe(
        "brass",
        gold,
        a + nx * off,
        height - 0.091,
        b + nz * off,
        c + nx * off,
        height - 0.091,
        e + nz * off,
        0.038,
      );
    }
    const wx = (a + c) / 2,
      wz = (b + e) / 2;
    if (leg === 1) {
      d.tile("trim", 0x825744, wx, height - 0.714, wz, 1.08, 0.106, 0.83, 0, turn);
      for (const s of pair) {
        for (const t of pair)
          d.pipe(
            "brass",
            bronze,
            wx + s * 0.47,
            height + 0.197,
            wz + t * 0.332,
            wx + s * 0.47,
            height - 0.688,
            wz + t * 0.332,
            0.069,
          );
        d.tile("trim", wood, wx, height + 0.079, wz + s * 0.368, 1.149, 0.109, 0.123, 0, turn);
      }
      for (const s of pair) {
        d.pipe(
          "brass",
          bronze,
          s < 0 ? a : c,
          height + 0.137,
          s < 0 ? b : e,
          wx + s * 0.47,
          height + 0.197,
          wz,
          0.046,
        );
        d.tile("brassPlate", 0xffdda6, wx + s * 0.464, height + 0.123, wz, 0.142, 0.124, 0.861, 0, turn);
      }
      for (let i = 0; i < 3; i++) {
        const bulb = d.joint(wx + (i - 1) * 0.287, height - 0.589, wz + 0.408);
        k.box(k.glow, colors[i]!, 0, 0, 0, 0.22, 0.103, 0.059, 0, 0, 0, bulb);
        d.animate((p, s) => {
          const stored = craneAt(s, p, 1, i) > 0.744 && craneAt(s, p, 2, i) < 0.11;
          bulb.scale.x = stored ? 1 : 0.153;
        });
      }
    }
    for (let i = 0; i < 3; i++) {
      const cart = d.joint(a, height, b);
      cart.rotation.y = turn;
      k.box("brassPlate", gold, 0, -0.041, 0, 0.389, 0.106, 0.591, 0, 0, 0, cart);
      for (const sign of pair) {
        k.cyl("trim", 0x9c673c, 0, 0, sign * 0.245, 0.19, 0.11, 0.19, pi / 2, 0, 0, cart);
        k.cyl("brass", gold, 0, 0.001, sign * 0.306, 0.095, 0.035, 0.095, pi / 2, 0, 0, cart);
        k.box("brass", bronze, sign * 0.169, -0.283, 0, 0.038, 0.468, 0.047, 0, 0, 0, cart);
      }
      k.box("trim", 0x835033, 0, -0.532, 0, 0.411, 0.074, 0.339, 0, 0, 0, cart);
      k.box("copperTile", 0xffd397, 0, -0.381, 0, 0.32, 0.222, 0.278, 0, 0, 0, cart);
      k.box(k.glow, colors[i]!, 0, -0.386, 0, 0.345, 0.086, 0.307, 0, 0, 0, cart);
      d.animate((p, s) => {
        const out = craneAt(s, p, leg, i);
        const read = craneAt(s, p, leg + 1, i);
        const pos =
          leg === 0
            ? fraction((out - 0.46) / 0.54)
            : 0.5 * (fraction((out - 0.49) / 0.51) + fraction(read * 2.78));
        const t = 0.058 + 0.884 * pos;
        cart.position.set(x + a + t * dx, y + height, z + b + t * dz);
        cart.scale.setScalar(pos > 0 && pos < 1 ? 0.923 : 0.0001);
      });
    }
  }
}

// Separate stations for memory, matrix and vector operations. The process
// rail at the front of each bay shows the same three tiles moving in time.
export function foundry(d: Device) {
  const {
    k,
    x,
    z,
    plot: { n },
  } = d;
  d.base(n === 25 ? "slate" : "forge");
  const y = d.y;
  switch (n) {
    case 23: {
      d.tile("trim", 0x8b593f, 0, 0.089, -0.819, 2.668, 0.182, 0.188);
      d.tile("brass", bronze, 0, 0.105, 0.771, 2.662, 0.207, 0.112);
      for (let i = 0; i < 3; i++) {
        const u = (i - 1) * 0.813;
        d.tile("trim", wood, u, 0.126, 0, 0.786, 0.25, 1.334);
        d.post(u, -0.819, 1.511);
        // Number of lamps per manifest is proportional to stored bits.
        for (let j = 0; j < 4; j++) {
          const v = u + (j - 1.5) * 0.128;
          d.tile("brass", bronze, v, 1.31, -0.751, 0.119, 0.251, 0.105);
          d.tile(
            j < 4 >> i ? k.glow : "plain",
            j < 4 >> i ? colors[i]! : indigo,
            v,
            1.31,
            -0.684,
            0.065,
            0.134,
            0.035,
          );
        }
        const rail = d.meter(u, 0.998, 0.521, 4, colors[i]!);
        d.animate((p) => {
          rail.scale.x = [1, 0.5, 0.25][i]! * (0.896 + 0.104 * fraction(p * 3 - i));
        });
        for (let j = 0; j < 4; j++) {
          const box = d.cargo(u, 0.253 + (j >> 1) * 0.431, ((j % 2) - 0.5) * 0.498, colors[i]!, 0.452, true);
          d.animate((p, s) => {
            box.scale.y = manifestHeight(p, s, i);
            box.position.y = y + 0.253 + box.scale.y * (j >> 1) * 0.431;
          });
        }
      }
      break;
    }
    case 24: {
      for (const a of pair) {
        d.post(a * 0.756, -0.217, 1.584);
        d.tile("trim", 0xf3c589, a * 0.789, 0.226, 0.198, 0.242, 0.449, 1.176);
        d.tile("brass", gold, a * 0.756, 1.479, -0.194, 0.289, 0.11, 0.32);
        for (const sign of pair)
          d.pipe(
            "brass",
            bronze,
            a * 0.756,
            0.862 + sign * 0.334,
            -0.216,
            a * 0.929,
            0.862 + sign * 0.334,
            -0.216,
            0.147,
          );
        const roller = d.joint(0, 0.847 + a * 0.331, -0.216);
        k.cyl("brassPlate", 0xffddbc, 0, 0, 0, 0.585, 1.45, 0.585, 0, 0, pi / 2, roller);
        for (let i = 0; i < 9; i++) {
          const b = (tau * i) / 9;
          k.box(
            "brass",
            gold,
            0,
            0.286 * Math.cos(b),
            0.286 * Math.sin(b),
            1.19,
            0.046,
            0.062,
            b,
            0,
            0,
            roller,
          );
        }
        d.animate((p) => {
          roller.rotation.x = a * p * tau;
        });
      }
      const handle = d.wheel(0.994, 0.57, 0.319, 0.345);
      d.bearing(0.994, 0.57, -0.24, 0.586);
      d.post(0.994, -0.235, 0.627);
      d.tile("brassPlate", 0xffd291, 0, 0.591, 0.519, 1.228, 0.109, 0.794);
      for (const sign of pair) d.post(0.486 * sign, 0.755, 0.576);
      d.tile("trim", 0xb9865c, 0, 1.532, -0.217, 1.707, 0.145, 0.223);
      const strip = d.joint(0, 0.812, 0.256);
      const dial = d.meter(0, 1.041, 1.726, 4, amber);
      k.box("copperTile", 0xffdcab, 0, 0, 0, 1.098, 0.136, 1.011, 0, 0, 0, strip);
      d.animate((p) => {
        const ratio = sheetRatio(p);
        strip.scale.y = ratio;
        strip.position.y = y + 0.647 + 0.069 * ratio;
        strip.position.z = z + 0.21 + cycle(p * 3) * 0.243;
        dial.scale.x = ratio;
        handle.rotation.z = tau * p * 3;
      });
      break;
    }
    case 25: {
      for (const [lane, v] of millRows.entries()) {
        d.tile("brassPlate", 0xc1a387, -0.487, 0.556, v, 1.872, 0.153, 0.436, 0, 0, 0.49);
        d.tile("brass", bronze, 0.793, 0.984, v, 1.011, 0.155, 0.436);
        d.post(0.357, v, 0.911);
        d.post(-1.226, v, 0.113);
        for (const s of pair) {
          d.tile("brass", gold, -0.487, 0.653, v + s * 0.236, 1.868, 0.071, 0.053, 0, 0, 0.49);
          d.tile("trim", wood, 0.793, 1.088, v + s * 0.236, 1.011, 0.09, 0.066);
        }
        for (let j = 0; j < 9; j++) {
          const u = (j - 4) * 0.182;
          d.disk("trim", 0xd29a63, -0.487 + u, 0.653 + Math.tan(0.49) * u, v, 0.088, 0.403, 0.088, pi / 2);
        }
        d.post(1.16, v, 0.911);
        const load = d.cargo(-1, 0.34, v, jade, 0.31);
        d.post(mill.x, v - 0.134, mill.y);
        d.bearing(mill.x, mill.y, v - 0.162, 0.233, 0.153);
        const wheel = d.wheel(mill.x, mill.y, v + mill.z, 0.27, 6);
        k.cyl(k.glow, amber, 0, 0.221, 0.092, 0.067, 0.039, 0.067, pi / 2, 0, 0, wheel);
        // One brass notch per millisecond of computation, plus a lamp
        // on the receiving lip that waits for *both* resources.
        const gauge = d.meter(0.487, v + 0.354, 1.149, 4, amber, 0.798);
        d.disk("brass", bronze, 1.263, 0.922, v + 0.354, 0.219, 0.26);
        const done = d.joint(1.263, 1.054, v + 0.354);
        k.orb(k.glow, jade, 0, 0, 0, 0.174, 0.126, 0.174, 0, 0, 0, done);
        d.animate((p) => {
          const { transfer, work, ready } = bottleneckAt(p);
          const a = loadX(transfer);
          load.position.x = x + a;
          load.rotation.z = 0.49 * fraction((0.427 - a) / 0.276);
          load.position.y = y + rampHeight(a);
          const ms = work[lane]! * (lane === 0 ? 1 : 4);
          wheel.rotation.z = -tau * ms * 0.65;
          gauge.scale.x = Math.max(0.001, ms / 4);
          done.scale.setScalar(ready[lane] ? 1 : 0.001);
        });
      }
      break;
    }
    case 26: {
      for (const a of pair) {
        d.disk("brassPlate", 0xfeb97c, a * 0.609, 0.215, -0.14, 0.992, 0.426);
        d.disk("trim", 0xd69d61, a * 0.609, 0.437, -0.14, 0.982, 0.076);
        d.bearing(a * 0.609, 0.834, -0.373, 0.381);
        d.pipe("brass", bronze, a * 0.609, 0.244, 0.322, a * 0.609, 0.244, 0.694, 0.126);
        for (let i = 0; i < 5; i++)
          d.tile("brass", gold, a * 0.609 + 0.139 * (i - 2), 0.248, 0.321, 0.058, 0.242, 0.103);
        const shaft = d.wheel(a * 0.609, 0.834, -0.049, 0.413, a > 0 ? 6 : 8);
        d.post(0.609 * a, -0.367, 0.921);
        d.animate((p) => {
          shaft.rotation.z = a * p * tau;
        });
      }
      d.tile("trim", indigo, 0, 0.087, 0.784, 2.413, 0.163, 0.332);
      for (let i = 0; i < 9; i++) {
        const lamp = d.joint((i - 4) * 0.255, 0.198, 0.786);
        d.tile("brass", bronze, (i - 4) * 0.255, 0.17, 0.786, 0.214, 0.048, 0.227);
        k.box(k.glow, i < 4 ? jade : i < 6 ? amber : coral, 0, 0, 0, 0.187, 0.065, 0.206, 0, 0, 0, lamp);
        d.animate((p) => {
          lamp.scale.setScalar(select(9, p) === i ? 1 : 0.431);
        });
      }
      break;
    }
    case 27: {
      const { scale, tip, topZ, rail } = hoist;
      for (const a of pair) {
        d.post(a * 1.156, -0.247, rail + 0.148);
        d.tile("brass", bronze, a * 1.051, rail - 0.235, -0.247, 0.68, 0.12, 0.131, 0, 0, a * 0.837);
      }
      d.tile("trim", wood, 0, rail + 0.095, -0.247, 2.704, 0.23, 0.214);
      d.pipe("brass", gold, -1.25, rail - 0.033, -0.124, 1.25, rail - 0.033, -0.124, 0.101);
      for (const side of pair) {
        d.disk("trim", 0xbe8249, 0.798 * side, 0.168, 0.128, 0.779, 0.332);
        d.disk("brassPlate", 0xffe8b6, 0.798 * side, 0.325, 0.128, 0.799, 0.079);
        d.disk("sluice", 0x55cdc6, 0.798 * side, 0.371, 0.128, 0.669, 0.063);
        for (const z of [-0.391, 0.297])
          d.tile("brass", bronze, 0.798 * side, 0.284, z + 0.169, 0.557, 0.103, 0.086);
      }
      const trolley = d.joint(0, 0, 0);
      k.cyl("brass", gold, 0, 0, 0, 0.29, 0.281, 0.29, pi / 2, 0, 0, trolley);
      const bucket = d.joint(0, 0, 0);
      d.art("bucket", 0, 0, 0, scale, bucket);
      // The master contains the pulley and both ropes up to its top row.
      // Attach two extensions exactly at those pixels as the hook rises.
      const chain = d.joint(0, 0, 0);
      for (const side of pair)
        k.cyl("trim", 0x8d5835, 0.057 * side, -0.5, 0, 0.025, 1, 0.025, 0, 0, 0, chain);
      k.cyl(
        "brassPlate",
        0xd98639,
        0,
        0,
        (topZ + 0.074) * 0.5,
        0.144,
        topZ + 0.114,
        0.144,
        pi / 2,
        0,
        0,
        trolley,
      );
      d.animate((p, s) => {
        const { x: offset, lift } = hoist.at(hoistAt(s, p));
        bucket.position.set(x + offset, y + lift, z + topZ - tip.z);
        trolley.position.set(bucket.position.x, y + rail, z - 0.074);
        chain.position.set(bucket.position.x, trolley.position.y, z + topZ);
        chain.scale.y = rail - lift - tip.y;
      });
      break;
    }
    case 28: {
      aerialTram(d);
      d.tile("brassPlate", 0xc87746, -0.7, 0.057, 0.013, 1.668, 0.134, 1.471);
      for (const side of pair)
        for (const end of pair)
          d.disk("brass", gold, -0.7 + 0.755 * side, 0.133, 0.013 + 0.679 * end, 0.079, 0.038);
      for (const { name } of backings)
        d.art("press", hammer.x, hammer.y, hammer.z, hammer.scale, undefined, name);
      d.art("press", hammer.x, hammer.y, hammer.z, hammer.scale);
      const piston = d.joint(hammer.x, hammer.y, hammer.z);
      d.art("press", 0, 0, 0, hammer.scale, piston, "ram");
      // This unlit 4 × 4 die is one moving copper tool, with no KV cells.
      d.tile("slate", indigo, 0.851, 0.189, 0.028, 1.359, 0.385, 1.317);
      d.tile("brassPlate", 0xf9c5a4, 0.853, 0.407, 0.024, 1.179, 0.076, 1.203);
      for (const a of pair) {
        d.post(0.854 + a * 0.582, -0.469, 1.647);
        d.tile("brass", bronze, 0.854 + a * 0.582, 1.579, 0.011, 0.161, 0.177, 1.172);
      }
      d.tile("trim", wood, 0.854, 1.594, 0.13, 1.375, 0.197, 0.247);
      d.disk("brass", bronze, 0.851, 1.735, 0.142, 0.419, 0.134);
      for (const a of pair) {
        d.disk("brass", gold, 0.854 + a * 0.571, 1.716, 0.131, 0.156, 0.117);
        d.tile("brass", bronze, 0.854 + a * 0.571, 1.366, -0.037, 0.126, 0.105, 0.696, 0.32);
      }
      const hot = d.joint(0.851, 0.481, 0.172);
      k.box(k.glow, 0xff9e5e, 0, 0, 0, 1.029, 0.033, 1.056, 0, 0, 0, hot);
      const die = d.joint(0.851, 1.016, 0.172);
      k.cyl("brassPlate", 0xe4be87, 0, 0.391, 0, 0.252, 0.761, 0.252, 0, 0, 0, die);
      k.box("copperTile", 0xeaa875, 0, 0.065, 0, 0.923, 0.223, 0.943, 0, 0, 0, die);
      for (let i = 0; i < 16; i++) {
        const u = ((i % 4) - 1.5) * 0.211,
          v = ((i >> 2) - 1.5) * 0.211;
        k.box("brass", 0xc88a52, u, -0.114, v, 0.16, 0.151, 0.163, 0, 0, 0, die);
        k.cyl("brass", gold, u, 0.19, v, 0.094, 0.034, 0.094, 0, 0, 0, die);
      }
      d.animate((p, s) => {
        const strike = pressStroke(p, s);
        piston.position.y = y + hammer.y - ramStroke(strike);
        die.position.y = y + dieHeight(strike);
        hot.scale.setScalar(Math.max(0.001, strike ** 0.301));
      });
      break;
    }
    case 29: {
      // The cooling channel runs diagonally across two copper shoes.
      d.tile("brassPlate", 0xedb677, -0.322, 0.059, -0.063, 2.16, 0.12, 0.711, 0, 0.494);
      for (const [u, v] of [
        [57, 0],
        [140, 42],
      ] as const) {
        const foot = attachment("cooler", u, v, 1.043);
        d.tile("brassPlate", bronze, foot.x - 0.284, 0.073, 0.533 + foot.z, 0.305, 0.146, 0.263, 0, 0.494);
        d.disk("brass", gold, foot.x - 0.24, 0.154, 0.533 + foot.z + 0.062, 0.053, 0.029);
      }
      d.art("cooler", -0.284, 0.146, 0.533, 1.043);
      for (const sign of pair) {
        const feed = 0.18 + sign * 0.217;
        // The return enters through a low union underneath the copper
        // fins. Keep the tracer on the pipe even on the last frame.
        const inlet = sign > 0 ? -0.575 : -0.087;
        d.pipe("brass", bronze, inlet, 0.236, feed, 1.073, 0.236, feed, 0.113);
        d.disk("brass", gold, inlet, 0.266, feed, 0.173, 0.181);
        d.pipe("brass", bronze, inlet, 0.266, feed, inlet, 0.441, feed - 0.146, 0.124);
        d.pipe("brass", bronze, 1.073, 0.236, 0.18 + sign * 0.217, 1.073, 1.083, 0.18 + sign * 0.217, 0.113);
      }
      d.post(1.052, -0.18, 1.152);
      for (let i = 0; i < 6; i++)
        d.tile("brassPlate", 0xfba579, 1.052, 0.326 + 0.143 * i, -0.18, 0.589, 0.057, 0.78);
      const stream = d.joint(0, 0.263, 0.448);
      for (let i = 0; i < 5; i++) k.box(k.glow, jade, 0.084 * i, 0, 0, 0.062, 0.067, 0.086, 0, 0, 0, stream);
      const vent = d.wheel(1.052, 1.081, 0.244, 0.294);
      d.bearing(1.052, 1.081, -0.18, 0.398);
      d.animate((p, s) => {
        const signal = craneAt(s, p, 2, 0) + craneAt(s, p, 2, 1) + craneAt(s, p, 2, 2);
        stream.position.x = x - 0.547 + 1.18 * cycle(signal);
        stream.scale.setScalar(signal % 1 > 0 ? 1 : 0.001);
        vent.rotation.z = signal * tau + p * tau;
      });
      break;
    }
  }
  if (n < 27) return;
  d.tile("slate", 0x79635b, 0, 0.069, 0.971, 2.695, 0.129, 0.314);
  for (const side of pair) d.tile("brass", bronze, 0, 0.147, 0.971 + side * 0.155, 2.681, 0.083, 0.045);
  for (let i = 0; i < 14; i++)
    d.disk(
      "trim",
      i % 2 === 0 ? wood : 0xb97d4e,
      0.184 * (i - 6.5),
      0.131,
      0.971,
      0.093,
      0.26,
      0.093,
      pi / 2,
    );
  for (let j = 0; j < 3; j++) {
    const b = d.cargo(0, 0.177, 0.971, colors[j]!, 0.229);
    d.animate((p, s) => {
      const t = craneAt(s, p, n - 27, j);
      b.position.x = x - 0.983 + 2.013 * t;
      b.scale.setScalar(t > 0 && t < 1 ? 1 : 0.0001);
    });
  }
}
