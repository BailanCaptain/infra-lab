import { fraction } from "../../sim/town/demonstration";
import { microbatchAt, relayAt, relayCount } from "../../sim/town/equipment";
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
  sine,
  tau,
  wood,
} from "./device";
import { pair, pi } from "./scene";
import { cargoAt, davitOffset, pier } from "./voyage";
import { launch } from "./waterline";

function race(d: Device) {
  const { k, x, z, y } = d;
  const r = 2.234;
  // Dry-set voussoirs on the outer bank. The shafts turn the four
  // paddlewheels in the current, outside the race for the payloads.
  for (let i = 0; i < 48; i++) {
    const a = (tau * i) / 48,
      u = Math.sin(a),
      v = Math.cos(a);
    if (i % 12 >= 2 && i % 12 <= 10) {
      d.tile(
        "slate",
        i % 3 === 0 ? 0xb9af97 : 0xcfc7ae,
        u * 2.807,
        -0.217,
        v * 2.807,
        0.371,
        0.687,
        0.269,
        0,
        a,
      );
      d.tile("trim", wood, u * 1.426, -0.214, v * 1.426, 0.191, 0.586, 0.127, 0, a);
      if (i % 3 === 0) {
        d.disk("trim", wood, u * 2.814, 0.089, v * 2.814, 0.163, 0.39);
        d.disk("brass", gold, u * 2.814, 0.314, v * 2.814, 0.163, 0.074);
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    const a = (i * pi) / 2;
    const u = r * Math.sin(a),
      v = r * Math.cos(a);
    const angle = a + pi * 0.128;
    const dx = Math.sin(angle),
      dz = Math.cos(angle);
    for (const sign of pair) {
      d.disk("trim", wood, u + sign * 0.452 * dx, -0.073, v + sign * 0.452 * dz, 0.172, 1.356);
      d.disk("brass", gold, u + sign * 0.452 * dx, 0.623, v + sign * 0.452 * dz, 0.191, 0.092);
    }
    d.pipe(
      "brass",
      bronze,
      u - 0.555 * dx,
      0.504,
      v - 0.555 * dz,
      u + 0.555 * dx,
      0.504,
      v + 0.555 * dz,
      0.131,
    );
    const wheel = d.wheel(u, 0.504, v, 0.572, 10, true);
    wheel.rotation.order = "YXZ";
    wheel.rotation.y = angle;
    d.animate((p, s) => {
      wheel.rotation.z = relayAt(s, p) * 2.87;
    });
  }
  const crates = Array.from({ length: 8 }, (_, i) => d.cargo(0, 0.031, 0, colors[i % 4]!, 0.342));
  const stepLights = Array.from({ length: 8 }, (_, i) => {
    const lamp = d.joint(0.439 * Math.cos((i * pi) / 4), 0.352, 0.439 * Math.sin((i * pi) / 4));
    k.cyl(k.glow, colors[i % 4]!, 0, 0, 0, 0.137, 0.067, 0.137, 0, 0, 0, lamp);
    return lamp;
  });
  d.disk("slate", 0xb2af9d, 0, -0.182, 0, 1.224, 0.783);
  d.disk("brassPlate", 0xffdd9a, 0, 0.242, 0, 1.162, 0.138);
  d.disk("plain", indigo, 0, 0.313, 0, 1.024, 0.044);
  d.light(0, 0.353, 0);
  d.animate((p, s) => {
    const count = relayCount(s),
      position = relayAt(s, p);
    for (let i = 0; i < crates.length; i++) {
      const angle = ((i - position) * tau) / count;
      const crate = crates[i]!;
      crate.position.set(x + Math.sin(angle), y + 0.024 + 0.022 * Math.cos(3 * angle), z + Math.cos(angle));
      crate.rotation.y = angle;
      crate.scale.setScalar(i < count ? 0.915 : 0.0001);
      stepLights[i]!.scale.setScalar(i < count ? 1 : 0.0001);
    }
  });
}

function spindles(d: Device) {
  const { k } = d;
  d.disk("trim", 0xb17351, 0, 0.113, 0, 1.991, 0.221);
  d.disk("brass", bronze, 0, 0.232, 0, 1.991, 0.068);
  d.disk("plain", indigo, 0, 0.274, 0, 1.851, 0.049);
  const sum = d.joint(0, 0.236, 0.819);
  k.orb(k.glow, 0xfff1ac, 0, 0.419, 0, 0.194, 0.19, 0.195, 0, 0, 0, sum);
  for (const a of pair) {
    const u = a * 0.449;
    d.disk("brass", 0xffc485, u, 0.357, -0.12, 0.842, 0.16);
    d.disk("trim", 0x805e48, u, 0.46, -0.12, 0.738, 0.122);
    const spindle = d.joint(u, 0.518, -0.12);
    k.cyl("brass", gold, 0, 0.569, 0, 0.191, 1.182, 0.19, 0, 0, 0, spindle);
    for (let i = 0; i < 4; i++) {
      const h = 0.111 + i * 0.239;
      k.box("trim", a < 0 ? wood : 0xb4dbd1, 0, h, 0, 0.526, 0.197, 0.522, 0, 0, 0, spindle);
      k.box("brass", gold, 0, h + 0.101, 0, 0.572, 0.027, 0.575, 0, 0, 0, spindle);
      for (const s of pair) {
        k.box(k.glow, a < 0 ? amber : jade, 0.268 * s, h, 0, 0.031, 0.109, 0.367, 0, 0, 0, spindle);
        k.box(k.glow, a < 0 ? amber : jade, 0, h, 0.268 * s, 0.367, 0.109, 0.031, 0, 0, 0, spindle);
      }
    }
    const ray = d.ray(u, 0.628, 0.16, 0, 0.661, 0.796, a < 0 ? amber : jade, 0.047);
    d.animate((p) => {
      spindle.rotation.y = tau * p * a;
      ray.scale.y = Math.max(0.001, fraction(3 * p - 1.27));
    });
  }
  d.disk("trim", wood, 0, 0.284, 0.827, 0.331, 0.568);
  d.disk("brass", bronze, 0, 0.573, 0.827, 0.405, 0.064);
  d.disk("brass", gold, 0, 0.623, 0.827, 0.339, 0.054);
  d.disk("plain", indigo, 0, 0.655, 0.827, 0.219, 0.04);
  d.animate((p) => {
    sum.scale.setScalar(Math.max(0.001, fraction(5 * p - 3.46)));
  });
}

function staircase(d: Device) {
  const { x, y, k } = d;
  // An inclined chain hoist moves each microbatch across the stage
  // boundary. Its teeth leave the first rack in the last quarter of a beat.
  for (const s of pair) {
    d.post(s * 1.04, -0.959, s < 0 ? 1.327 : 2.19);
    d.pipe("trim", wood, s * 1.04, 0.307, -0.39, s * 1.04, s < 0 ? 1.23 : 2.109, -0.933, 0.108);
    const h = s < 0 ? 1.283 : 2.109;
    d.bearing(s * 1.04, h, -0.971, 0.257);
    const sprocket = d.wheel(s * 1.04, h, -0.71, 0.244, 6);
    d.animate((p) => {
      sprocket.rotation.z = -p * tau * 4;
    });
  }
  for (const s of pair)
    d.pipe("brass", bronze, -1.04, 1.283 + s * 0.222, -0.713, 1.04, 2.109 + s * 0.222, -0.713, 0.046);
  for (let j = 0; j < 10; j++) {
    const rung = d.joint(-1, 1.3, -0.721);
    k.box("trim", 0xb07c4d, 0, 0, 0, 0.086, 0.416, 0.08, 0, 0, 0, rung);
    d.animate((p) => {
      const t = cycle(j / 10 + p);
      rung.position.set(x - 1.04 + 2.08 * t, y + 1.283 + t * 0.826, d.z - 0.713);
    });
  }
  for (let i = 0; i < 2; i++) {
    const u = i * 1.244 - 0.622,
      h = 0.572 + i * 0.457;
    d.tile("slate", 0xb9b9b2, u, (h - 0.22) * 0.5, 0, 1.213, h - 0.22, 1.672);
    d.trough(u, h - 0.199, 0, 1.213, 1.721);
    for (const sign of pair) {
      d.disk("brass", bronze, u + sign * 0.489, h * 0.5, -0.826, 0.134, h + 0.39);
      d.disk("brass", gold, u + sign * 0.489, h + 0.207, -0.826, 0.164, 0.082);
    }
    const signal = d.joint(u, h + 0.132, -0.811);
    k.box(k.glow, jade, 0, 0, 0, 0.763, 0.064, 0.071, 0, 0, 0, signal);
    d.animate((p, s) => {
      const busy = [0, 1, 2].some((j) => microbatchAt(s, p, j) === i);
      signal.scale.x = busy ? 1 : 0.074;
    });
  }
  for (const s of pair) {
    d.post(0.059, s * 0.859, 1.426);
    d.tile("brass", gold, 0.059, 0.929, s * 0.855, 0.138, 0.136, 0.179);
  }
  d.tile("sluice", 0x95f4e9, 0, 0.831, 0, 0.073, 0.46, 1.448);
  const elevator = d.joint(0, 0.642, 0);
  k.box("trim", wood, 0, 0, 0, 0.269, 0.107, 1.428, 0, 0, 0, elevator);
  d.animate((p) => {
    elevator.position.y = y + 0.633 + 0.436 * sine(p * 4);
  });
  for (let i = 0; i < 3; i++) {
    const c = d.cargo(0, 0.52, (i - 1) * 0.451, colors[i]!, 0.365);
    d.animate((p, s) => {
      const h = microbatchAt(s, p, i);
      const lift = h === 0 && !s?.branch ? fraction((p * 4 - i - 0.671) / 0.329) : 0;
      c.position.x = x + (h + lift - 0.5) * 1.211;
      c.position.z = d.z + (s?.branch ? 0 : (i - 1) * 0.425);
      c.position.y = y + 0.573 + (h + lift) * 0.457 + 0.211 * Math.sin(pi * lift);
      c.scale.setScalar(h === 0 || h === 1 ? 1 : 0.0001);
    });
  }
  for (const side of pair) {
    const m = d.meter(side * 0.612, 1.041, 0.923, 4, side < 0 ? amber : jade);
    d.animate((p) => {
      m.scale.x = Math.max(0.002, fraction((p * 4 - (side > 0 ? 1 : 0)) / 3));
    });
  }
}
function dispatch(d: Device) {
  const { n } = d.plot,
    { x, z, k } = d;
  const split = n === 34;
  if (split) {
    d.disk("brassPlate", 0xe8b269, 0, 0.15, 0.838, 0.596, 0.298);
    d.disk("sluice", jade, 0, 0.31, 0.838, 0.455, 0.071);
    const sum = d.joint(0, 0.421, 0.838);
    k.orb(k.glow, 0xffe5a4, 0, 0, 0, 0.199, 0.193, 0.199, 0, 0, 0, sum);
    d.animate((p) => {
      sum.scale.setScalar(Math.max(0.001, fraction((p - 0.743) * 5.2)));
    });
  } else {
    d.tile("trim", wood, 0, 0.147, 0, 0.164, 0.293, 1.917);
    d.tile("brass", bronze, 0, 0.323, 0, 0.109, 0.066, 1.91);
  }
  for (const a of pair) {
    const u = a * 0.705;
    if (!split) {
      d.trough(u, 0, -0.03, 1.056, 1.996, true);
      for (const side of pair) d.post(u + side * 0.399, -0.806, 0.868);
      d.tile("cedar", wood, u, 0.883, -0.806, 1.117, 0.173, 0.19);
      d.light(u, 0.977, -0.806);
      // The two replicas receive separate arrivals. A comparison
      // admits one request per replica instead of two.
      const mast = u + a * 0.682;
      d.post(mast, 0.115, 0.856);
      d.bearing(mast, 0.723, -0.015, 0.335);
      const piston = d.wheel(mast, 0.723, 0.322, 0.295, 6);
      d.pipe("brassPlate", bronze, mast, 0.725, 0.023, mast, 0.725, -0.81, 0.104);
      d.pipe("brassPlate", bronze, mast, 0.725, -0.81, u, 0.725, -0.81, 0.112);
      d.pipe("sluice", 0x82eddd, u, 0.706, -0.729, u, 0.243, -0.59, 0.126);
      d.animate((p, s) => (piston.rotation.z = a * p * tau * (s?.branch ? 1.5 : 3)));
      for (let j = 0; j < 4; j++) {
        d.tile("brass", gold, u - 0.295 + j * 0.193, 0.882, -0.699, 0.086, 0.073, 0.043);
      }
    } else {
      const high = a < 0 ? 1.33 : 0.961;
      const tint = a > 0 ? coral : amber;
      d.disk("trim", wood, u, high * 0.5 - 0.14, -0.538, 0.653, high - 0.28);
      for (const h of [0.11, high - 0.36]) d.disk("brassPlate", bronze, u, h, -0.538, 0.704, 0.177);
      d.post(u, -0.805, high + 0.46);
      d.bearing(u, high, -0.847, 0.47);
      const gate = d.wheel(u, high, -0.399, 0.438);
      d.disk("brass", gold, u, high + 0.413, -0.813, 0.31, 0.241);
      d.disk(k.glow, tint, u, high + 0.561, -0.813, 0.196, 0.12);
      for (const side of pair)
        d.pipe("brass", bronze, u + side * 0.189, high - 0.287, -0.214, side * 0.133, 0.31, 0.838, 0.076);
      const ray = d.ray(u, high - 0.244, -0.206, 0, 0.407, 0.838, tint, a < 0 ? 0.095 : 0.05);
      d.animate((p) => {
        gate.rotation.z = a * p * tau;
        ray.scale.y = Math.max(0.001, fraction((p - 0.48) * 3.558));
      });
    }
    for (let i = 0; i < (split ? 1 : 2); i++) {
      const b = d.cargo(u, 0.204, 0.5, colors[(a > 0 ? 1 : 0) + 2 * i]!, 0.314);
      d.animate((p, s) => {
        if (split) {
          const merge = fraction((p - 0.391) * 2.62);
          b.position.z = z - 0.206 + 1.044 * merge;
          b.position.x = x + u * (1 - merge);
          b.position.y = d.y + 0.406 + ((a < 0 ? 1.33 : 0.961) - 0.65) * (1 - merge);
          b.scale.setScalar(merge > 0.86 ? 0.0001 : a < 0 ? 1.12 : 0.773);
        } else {
          const t = cycle(p + i * 0.5);
          b.position.z = z + 0.543 - t * 1.061;
          b.scale.setScalar(s?.branch && i === 1 ? 0.0001 : 1);
        }
      });
    }
  }
}

// A pair of timber davits straddle the actual transfer. Each hoist
// follows its own end of the crossing, also when the clock is scrubbed
// backwards. An empty or bypassed berth parks the hook high and inboard.
function davit(d: Device, side: number) {
  const { k, x, y, z } = d;
  const u = pier.centre * side;
  const mast = u + side * 0.192;
  const reach = u - side * 1.42;
  d.disk("brass", bronze, mast, 0.328, -0.508, 0.391, 0.204);
  d.tile("trim", wood, mast, 1.113, -0.508, 0.181, 1.61, 0.216);
  for (const h of [0.501, 1.425, 1.879]) d.tile("brassPlate", gold, mast, h, -0.508, 0.209, 0.103, 0.239);
  d.pipe("trim", wood, mast, 1.014, -0.508, u - side * 0.588, 1.706, -0.508, 0.128);
  d.pipe("brass", bronze, mast, 0.681, -0.521, u + side * 0.243, 0.253, -0.912, 0.068);
  d.tile("cedar", wood, (mast + reach) * 0.5, 1.775, -0.508, 1.913, 0.163, 0.198);
  d.tile("brass", bronze, (mast + reach) * 0.5, 1.681, -0.508, 1.891, 0.039, 0.133);
  for (const end of [reach, mast]) {
    d.tile("brass", bronze, end, 1.762, -0.509, 0.117, 0.196, 0.231);
    d.bearing(end, 1.812, -0.641, 0.269, 0.174);
  }
  const trolley = d.joint(u, 1.693, -0.508);
  k.box("brassPlate", gold, 0, 0, 0, 0.252, 0.218, 0.274, 0, 0, 0, trolley);
  k.cyl("brass", bronze, 0, 0, 0.149, 0.136, 0.049, 0.136, pi / 2, 0, 0, trolley);
  const cable = d.joint(u, pier.top, pier.row);
  for (const t of pair) k.cyl("trim", 0x5d4034, t * 0.054, -0.5, 0, 0.021, 1, 0.021, 0, 0, 0, cable);
  const hook = d.joint(u, 1.015, -0.508);
  k.cyl("brass", bronze, 0, 0, 0, 0.152, 0.142, 0.152, pi / 2, 0, 0, hook);
  k.add(k.ring, "brass", gold, 0, -0.107, 0, 0.141, 0.138, 0.126, 0, 0, 0, hook);
  d.animate((p, s) => {
    const { x: offset, length } = davitOffset(side, s, p);
    trolley.position.x = cable.position.x = x + offset;
    cable.scale.y = length;
    hook.position.set(x + offset, y + pier.top - length, z + pier.row);
  });
}

function ferry(d: Device) {
  const { k } = d;
  for (const a of pair) {
    const u = a * pier.centre;
    for (let i = 0; i < 12; i++) {
      d.tile("cedar", i % 2 ? 0xffe5bf : wood, u, 0.126, 0.07 + (i - 5.5) * 0.1953, 0.879, 0.218, 0.193);
    }
    d.tile("trim", 0xb67e54, u, 0.04, 0.07, 0.815, 0.266, 2.331);
    d.tile("cedar", wood, a * 3.497, 0.162, 0.046, 0.539, 0.172, 0.839);
    for (const t of pair) {
      for (const s of pair) {
        const offset = 0.359 * s;
        d.disk("trim", wood, u + offset, 0.026, t * 1.029, 0.147, 1.261);
        d.disk("brass", bronze, u + offset, 0.539, t * 1.029, 0.166, 0.081);
        d.disk("brass", gold, u + offset, 0.658, t * 1.029, 0.186, 0.068);
      }
      d.tile("trim", wood, u, 0.563, t * 1.029, 0.71, 0.089, 0.091);
    }
    d.light(u + a * 0.359, 0.694, -1.029);
    davit(d, a);
    for (const sign of pair) d.tile("brass", bronze, u + sign * 0.319, 0.264, 0, 0.035, 0.057, 1.89);
    const box = d.cargo(u, 0.249, 0, a === 1 ? amber : jade, 0.408);
    const stop = d.joint(u, 0.683, -1.028);
    k.box(k.glow, a === 1 ? amber : jade, 0, 0, 0, 0.337, 0.084, 0.084, 0, 0, 0, stop);
    d.animate((p, s) => {
      const local = s?.branch?.test === "pd" && !s.branch.side;
      const present = cargoAt(a, s, p);
      box.scale.setScalar(present ? 1 : 0.0001);
      stop.scale.setScalar(a === 1 && local ? 0.001 : present || s?.game?.tick.shipment ? 1 : 0.204);
    });
  }
  // The posts stay put while the gangway is shut. They identify the vacant
  // berth even when all the request boxes are back on the P bank.
  const piles = d.joint(2.802, 0, 1.759);
  for (const side of pair) {
    k.cyl("trim", wood, 0.344 * side, -0.12, 0.491, 0.167, 0.937, 0.179, 0, 0, 0, piles);
    k.cyl("brass", bronze, 0.344 * side, 0.341, 0.491, 0.182, 0.087, 0.182, 0, 0, 0, piles);
    k.cyl(k.glow, amber, 0.344 * side, 0.394, 0.491, 0.118, 0.042, 0.118, 0, 0, 0, piles);
  }
  const second = d.joint(2.802, 0, 1.759);
  k.box("cedar", wood, 0, 0.114, 0, 0.879, 0.227, 1.135, 0, 0, 0, second);
  for (const side of pair) {
    k.cyl("trim", wood, side * 0.344, 0.061, 0.491, 0.167, 1.081, 0.179, 0, 0, 0, second);
    k.cyl("brass", gold, side * 0.344, 0.619, 0.491, 0.179, 0.08, 0.174, 0, 0, 0, second);
  }
  const received = d.cargo(2.802, 0.24, 1.679, jade, 0.382);
  launch(d, "ferry");
  d.animate((_p, s) => {
    const extra = s?.game?.settings.docks === 2;
    piles.scale.setScalar(!extra && s?.game?.id === 4 ? 1 : 0.0001);
    second.scale.setScalar(extra ? 1 : 0.0001);
    received.scale.setScalar(extra && (s.game?.tick.running ?? 0) > 1 ? 1 : 0.0001);
  });
}
export function strait(d: Device) {
  const n = d.plot.n;
  if (n !== 30 && n !== 35) d.base(n === 31 || n === 34 ? "round" : n === 32 ? "slate" : "wood");
  switch (n) {
    case 30:
      race(d);
      break;
    case 31:
      spindles(d);
      break;
    case 32:
      staircase(d);
      break;
    case 33:
    case 34:
      dispatch(d);
      break;
    case 35:
      ferry(d);
      break;
  }
}
