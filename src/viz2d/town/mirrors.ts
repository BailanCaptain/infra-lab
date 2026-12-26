import * as T from "three";
import { fraction } from "../../sim/town/demonstration";
import { expertFlow, expertWeights } from "../../sim/town/equipment";
import { amber, bronze, colors, cream, cycle, type Device, gold, jade, sine, tau, wood } from "./device";
import { orrery as dial, raisedPort, returns, splitterPorts } from "./mechanisms";
import { focalPoint, keys, keyWeight, mirrorAngle, protractor, mirror as seat } from "./opticalBench";
import { attachment } from "./relief";
import { pair, pi } from "./scene";

function mirror(d: Device) {
  const { k } = d;
  // The four keys are on the near bank. Beams meet the optical centre of
  // the concave mirror, above the plinth instead of crossing the woodwork.
  d.disk("slate", 0xabc8bd, 0, -0.216, 0, 1.879, 0.768);
  d.disk("brass", bronze, 0, 0.156, 0, 1.989, 0.138);
  d.disk("sluice", 0x74d7d5, 0, 0.235, 0, 1.839, 0.072);
  d.disk("trim", wood, 0, 0.273, 0, 1.727, 0.051);
  for (const [u, v] of [
    [9, 28],
    [88, 0],
  ] as const) {
    const foot = attachment("mirror", u, v, seat.scale);
    d.tile("brassPlate", bronze, foot.x, 0.301, seat.z + foot.z - 0.06, 0.239, 0.028, 0.306);
    d.disk("brass", gold, foot.x, 0.318, seat.z + foot.z + 0.058, 0.05, 0.017);
  }
  d.art("mirror", 0, seat.y, seat.z, seat.scale);
  // The protractor is open on the reader's side so no strut cuts a ray.
  // Its midpoint is the mirror normal, the four feet are the source keys.
  const { radius, base, height, z } = protractor;
  for (let i = 0; i < 24; i++) {
    const a = (pi * i) / 24,
      b = (pi * (i + 1)) / 24;
    const left = radius * Math.cos(a),
      right = radius * Math.cos(b);
    const h = base + height * Math.sin(a);
    d.pipe("brassPlate", i % 4 ? bronze : gold, left, h, z, right, base + height * Math.sin(b), z, 0.117);
    if (i % 2 === 0)
      d.pipe("brass", gold, left, h, z, left * (i % 6 ? 0.937 : 0.882), h - 0.12 * Math.sin(a), z, 0.048);
  }
  for (const side of pair) {
    d.pipe("brass", bronze, side * radius, 0.126, z, side * radius, 0.31, z, 0.149);
    d.pipe("brass", gold, side * 0.742, 0.197, -0.452, side * radius, 0.275, z, 0.069);
  }
  const cursor = d.joint(0, 1.988, z);
  k.orb("brass", gold, 0, 0, 0, 0.263, 0.28, 0.263, 0, 0, 0, cursor);
  k.orb(k.glow, cream, 0, 0.008, 0.103, 0.162, 0.171, 0.138, 0, 0, 0, cursor);
  d.animate((p, s) => {
    const angle = mirrorAngle(p, s);
    cursor.position.x = d.x + radius * Math.cos(angle);
    cursor.position.y = d.y + base + height * Math.sin(angle);
  });
  // All four beams converge in front of the bowl, clear of its raised lip.
  const { x: fx, y: fy, z: fz } = focalPoint;
  const focus = new T.PointLight(0xffdf8c, 0, 1.24, 1.62);
  focus.position.set(d.x + fx, d.y + fy, d.z + fz);
  k.lamps.push(focus);
  k.orb(k.glow, 0xfffde9, d.x + fx, d.y + fy, d.z + fz, 0.174, 0.177, 0.172);
  const haze = new T.MeshBasicMaterial({ transparent: true, opacity: 0.244, depthWrite: false });
  k.effects.add(haze);
  for (const [i, { x: u, z: v, angle: a }] of keys.entries()) {
    d.disk("stone", 0xc4c7ad, u, -0.213, v, 0.563, 0.94);
    d.disk("brassPlate", gold, u, 0.279, v, 0.556, 0.111);
    d.disk("brass", bronze, u, 0.412, v, 0.439, 0.198);
    d.disk(k.glow, colors[i]!, u, 0.536, v, 0.239, 0.059);
    d.disk(k.glass, 0xc0fdfa, u, 0.568, v, 0.345, 0.139);
    d.disk("brass", bronze, u * 0.729, 0.027, v * 0.729, 0.525, 0.159);
    const shutter = d.joint(u * 0.729, 0.093, v * 0.729);
    shutter.rotation.y = a;
    for (let j = 0; j < 3; j++)
      k.box("cedar", wood, 0, 0.153 + 0.285 * j, 0, 0.493, 0.279, 0.086, 0, 0, 0, shutter);
    for (const side of pair)
      k.box("brass", bronze, 0.218 * side, 0.43, 0, 0.074, 0.875, 0.119, 0, 0, 0, shutter);
    k.box("brass", gold, 0, 0.872, 0, 0.532, 0.067, 0.143, 0, 0, 0, shutter);
    const beam = d.ray(u, 0.613, v, fx, fy, fz, colors[i]!, 0.021);
    const aura = d.ray(u, 0.613, v, fx, fy, fz, colors[i]!, 0.057, haze);
    const bright = d.ray(u, 0.613, v, fx, fy, fz, 0xfffbde, 0.009);
    d.animate((p, s) => {
      const value = keyWeight(i, p, s);
      shutter.scale.y = value > 0 ? 0.104 : 1;
      beam.scale.x = beam.scale.z = value > 0 ? 0.826 + value * 3.7 : 0.0001;
      aura.scale.copy(beam.scale);
      bright.scale.setScalar(value > 0 ? 1 : 0.0001);
    });
  }
  for (const a of pair) {
    d.disk("stone", 0xc0cdb1, radius * a, -0.333, z, 0.497, 0.846);
    d.disk("brass", bronze, radius * a, 0.104, z, 0.431, 0.103);
    d.light(1.559 * a, 0.141, -0.954);
    d.disk("stone", 0xbec6ae, 1.551 * a, -0.298, -0.954, 0.328, 0.887);
  }
}
function orrery(d: Device) {
  d.base("round");
  const { k } = d;
  // Fixed meridian yoke and moving, inclined ecliptic. The two rates
  // inside remain visible through the open front of the instrument.
  const { height, arch, rim } = dial;
  k.add(new T.TorusGeometry(arch, 0.078, 8, 36, pi), "brass", 0xbd794a, d.x, d.y + height, d.z, 1, 1, 1);
  const meridian = d.joint(0, height, 0);
  const { tilt } = dial;
  k.add(new T.TorusGeometry(rim, 0.064, 8, 72), "brass", gold, 0, 0, 0, 1, 1, 1, tilt, 0, 0, meridian);
  k.box("brass", bronze, 0, 0, 0, 2 * rim, 0.046, 0.048, 0, 0, 0, meridian);
  // Match the divisions on the dial below. The inlaid ticks are mounted
  // on the inclined ring itself, so they pass behind the meridian arch.
  for (let i = 1; i < 24; i++) {
    const a = (tau * i) / 24;
    const major = i % 3 === 0;
    const y = rim * Math.cos(a);
    k.box(
      "brass",
      major ? 0x794623 : 0xb37942,
      rim * Math.sin(a),
      y * Math.cos(tilt),
      y * Math.sin(tilt),
      major ? 0.047 : 0.024,
      major ? 0.145 : 0.133,
      major ? 0.145 : 0.133,
      tilt,
      0,
      -a,
      meridian,
    );
  }
  k.orb("brass", gold, 0, rim * Math.cos(tilt), rim * Math.sin(tilt), 0.206, 0.206, 0.206, 0, 0, 0, meridian);
  for (const s of pair) {
    d.pipe("brass", bronze, s * arch, 0.094, 0, s * arch, height, 0, 0.096);
    d.disk("trim", wood, s * arch, height, 0, 0.212, 0.184, 0.212, pi / 2);
    d.disk("brass", gold, s * arch, 0.102, 0, 0.169, 0.136);
  }
  d.animate((p) => {
    meridian.rotation.y = -tau * p;
  });
  d.disk("trim", 0xbc8859, 0, 0.073, 0, 2.067, 0.124);
  d.disk("plain", 0x27424c, 0, 0.152, 0, 1.926, 0.052);
  for (let i = 0; i < 24; i++) {
    const a = (tau * i) / 24;
    d.tile(
      "brass",
      i % 6 === 0 ? cream : gold,
      0.867 * Math.sin(a),
      0.187,
      0.867 * Math.cos(a),
      i % 3 ? 0.033 : 0.067,
      0.026,
      i % 6 ? 0.083 : 0.193,
      0,
      a,
    );
  }
  for (const [i, { r, y, turns }] of dial.tracks.entries()) {
    const axis = d.joint(0, y, 0);
    k.add(k.ring, "brass", i ? gold : bronze, 0, 0, 0, r / 0.45, r / 0.45, 0.79, pi / 2, 0, 0, axis);
    k.box("brass", bronze, 0, 0, 0, 2 * r, 0.062, 0.053, 0, 0, 0, axis);
    k.orb("brass", bronze, -r, 0, 0, 0.141, 0.135, 0.141, 0, 0, 0, axis);
    k.orb(k.glow, i ? amber : jade, r, 0, 0, 0.155, 0.155, 0.155, 0, 0, 0, axis);
    k.orb(k.glass, i ? amber : jade, r, 0, 0, 0.21, 0.21, 0.21, 0, 0, 0, axis);
    d.animate((p) => {
      axis.rotation.y = -tau * p * turns;
    });
  }
  d.disk("brassPlate", 0xffddaa, 0, (height + 0.154) / 2, 0, 0.169, height - 0.154);
  d.light(0, height, 0);
}

function groups(d: Device) {
  d.base("slate");
  const { k, x } = d;
  d.trough(0, 0, -0.616, 2.641, 0.735);
  d.trough(0, 0, 0.579, 2.641, 0.558);
  for (let i = 0; i < 8; i++) {
    const u = (i - 3.5) * 0.304;
    d.disk("brass", bronze, u, 0.517, -0.536, 0.233, 0.72);
    d.disk("glassLattice", 0x78d8d4, u, 0.687, -0.536, 0.237, 0.481);
    d.disk("brass", gold, u, 0.979, -0.536, 0.264, 0.131);
    d.disk(k.glow, i < 4 ? jade : 0x8adfff, u, 1.052, -0.536, 0.147, 0.065);
    const head = d.joint(u, 0.329, 0.598);
    k.cyl("brass", bronze, 0, 0, 0, 0.258, 0.304, 0.258, 0, 0, 0, head);
    k.cyl("brass", gold, 0, 0.173, 0, 0.276, 0.056, 0.276, 0, 0, 0, head);
    k.cyl(k.glow, amber, 0, 0.216, 0, 0.17, 0.042, 0.17, 0, 0, 0, head);
    const shared = d.ray(u, 1.038, -0.536, i < 4 ? -0.599 : 0.599, 0.609, 0.595, jade);
    const single = d.ray(u, 1.038, -0.536, u, 0.547, 0.595, amber);
    const pulse = d.joint(u, 1.038, -0.536);
    k.orb(k.glow, cream, 0, 0, 0, 0.092, 0.093, 0.092, 0, 0, 0, pulse);
    d.animate((p, s) => {
      const one = s?.branch?.test === "heads" && !s.branch.side;
      const end = one ? u : i < 4 ? -0.599 : 0.599;
      head.scale.setScalar(one ? 1 : i === 2 || i === 5 ? 1.334 : 0.0001);
      head.position.x = x + end;
      shared.scale.setScalar(one ? 0.0001 : 1);
      single.scale.setScalar(one ? 1 : 0.0001);
      const t = cycle(p * 3 + (i % 4) * 0.25);
      pulse.position.set(
        x + u + t * (end - u),
        d.y + 1.038 - t * (one ? 0.491 : 0.429),
        d.z - 0.536 + 1.131 * t,
      );
    });
  }
}
function merge(d: Device) {
  d.base("slate");
  const { k, x, z } = d;
  for (const side of pair) {
    const source = side * 0.886;
    d.disk("trim", wood, source, 0.349, -0.757, 0.639, 0.704);
    d.disk("brassPlate", 0xffd69e, source, 0.729, -0.757, 0.672, 0.116);
    d.disk("sluice", 0x71d8cc, source, 0.797, -0.757, 0.527, 0.059);
    for (const h of [0.149, 0.593]) d.disk("brass", bronze, source, h, -0.757, 0.651, 0.087);
    // The bypass keeps its original level. The other arm is driven
    // through the mill before both streams enter the same mixing bowl.
    const out = source + side * 0.318;
    d.pipe("brass", bronze, out, -0.388, -0.962, out, 1.127, -0.962, 0.164);
    d.pipe("brass", gold, out, 1.094, -0.962, source, 1.094, -0.779, 0.116);
    d.disk("brassPlate", gold, out, 1.147, -0.962, 0.223, 0.153);
    d.disk("sluice", side > 0 ? jade : 0xffcb6f, source, 0.944, -0.78, 0.085, 0.237);
    if (side < 0) {
      d.post(out, -0.933, 1.397);
      d.bearing(out, 1.07, -0.936, 0.805);
      const mill = d.wheel(out, 1.07, -0.158, 0.339, 6, true);
      d.animate((p) => (mill.rotation.z = p * tau * 2));
    }
    const a = Math.atan2(-source, 1.369);
    const slope = Math.atan2(0.407, 1.63);
    d.tile("sluice", 0x8ad9df, 0.5 * source, 0.59, -0.073, 0.307, 0.103, 1.685, slope, a);
    for (const edge of pair) {
      const short = edge * side < 0;
      d.tile(
        "trim",
        0xd79865,
        (short ? 0.634 : 0.5) * source + edge * 0.177 * Math.cos(a),
        short ? 0.656 : 0.602,
        (short ? -0.258 : -0.073) - edge * 0.177 * Math.sin(a),
        0.069,
        0.217,
        short ? 1.219 : 1.689,
        slope,
        a,
      );
    }
    const bead = d.joint(0, 0.489, 0);
    k.orb(k.glow, side > 0 ? jade : amber, 0, 0, 0, 0.158, 0.158, 0.158, 0, 0, 0, bead);
    d.animate((p) => {
      const t = cycle(p * 3);
      bead.position.set(x + source * (1 - t), d.y + 0.913 - 0.412 * t, z - 0.757 + 1.369 * t);
    });
  }
  d.disk("trim", 0xe2b887, 0, 0.184, 0.617, 1.055, 0.354);
  d.disk("brass", gold, 0, 0.362, 0.617, 1.109, 0.084);
  d.disk("sluice", 0x8edfc9, 0, 0.423, 0.617, 0.968, 0.055);
  const seal = d.joint(0, 0.476, 0.617);
  k.cyl(k.glow, cream, 0, 0, 0, 0.139, 0.044, 0.139, 0, 0, 0, seal);
  d.animate((p) => {
    seal.scale.setScalar(0.5 + fraction((cycle(3 * p) - 0.757) * 4) * 1.583);
  });
}

function cascades(d: Device) {
  d.base("slate");
  const { k } = d;
  // The top reservoir supplies the stack. Each pair of lights follows
  // the same passing hidden state as its band of water.
  d.tile("stone", cream, 0, 0.632, -1.105, 1.94, 1.276, 0.272);
  d.tile("slate", 0x53645b, 0, 1.233, -0.951, 1.693, 0.136, 0.054);
  d.tile("sluice", 0x75cccf, 0, 1.158, -0.908, 1.522, 0.135, 0.036);
  for (const a of pair) {
    const x = a * 0.87;
    d.disk("harborSlate", cream, x, 1.253, -1.043, 0.282, 0.573);
    d.disk("brassPlate", gold, x, 1.561, -1.043, 0.307, 0.081);
    d.pipe("brass", bronze, x, 1.473, -1.045, 0, 1.473, -1.045, 0.07);
  }
  d.spillway(0.056, 0.67, () => 1);
  for (let i = 0; i < 4; i++) {
    const v = 0.75 - i * 0.497,
      h = 0.268 * (i + 1);
    d.tile("stone", cream, 0, h / 2, v, 2.255, h, 0.491);
    d.tile("sluice", 0x77dcdb, 0, h + 0.025, v, 1.721, 0.051, 0.511);
    for (const a of pair) {
      d.tile("trim", wood, a * 0.997, h + 0.063, v, 0.198, 0.132, 0.515);
      d.tile("harborSlate", cream, a * 1.178, h / 2, v, 0.184, h, 0.296);
      d.disk("brass", bronze, a * 1.178, h + 0.04, v, 0.236, 0.09);
      const pin = d.joint(a * 1.178, h + 0.086, v);
      k.cyl(k.glow, i % 2 ? amber : jade, 0, 0.109, 0, 0.136, 0.218, 0.136, 0, 0, 0, pin);
      d.animate((p) => (pin.scale.y = 0.16 + fraction(p * 4 - 3 + i) * 0.84));
      d.disk("brass", gold, a * 1.009, h + 0.144, v, 0.086, 0.038);
    }
    d.tile("sluice", 0xc1eef1, 0, h - 0.107, v + 0.267, 1.563, 0.29, 0.044);
    d.tile("sluice", 0x97ceda, 0, h - 0.222, v + 0.343, 1.644, 0.065, 0.118);
    for (let j = 0; j < 21; j++) {
      const drop = d.joint((j - 10) * 0.074, h + 0.047, v + 0.301);
      k.box(k.glow, j % 2 ? 0xa5f8f2 : 0xe3fff7, 0, 0, 0, 0.076, 0.068, 0.059, 0, 0, 0, drop);
      d.animate((p) => {
        const t = cycle(p * 12 + sine(0.23 * j + 0.61 * i) * 0.376 + Math.cos(j * 0.756) * 0.573);
        drop.position.y = d.y + h + 0.033 - 0.247 * t * t;
        drop.scale.x = 0.493 + 0.62 * sine(t);
        drop.scale.y = 0.388 + 1.54 * t;
      });
    }
    const light = d.joint(0, h + 0.063, v);
    k.box(k.glow, jade, 0, 0, 0, 1.588, 0.016, 0.047, 0, 0, 0, light);
    d.animate((p) => {
      const t = fraction(4 * p - 3 + i);
      light.position.z = d.z + v - 0.219 + 0.438 * t;
      light.scale.x = t > 0 && t < 1 ? 1 : 0.001;
    });
  }
}

function splitter(d: Device) {
  d.base("round");
  const { k, x, z } = d;
  d.disk("sluice", 0x6bc5ac, 0, 0.013, 0, 2.193, 0.052);
  d.art("splitter", 0, 0.064, 0.813, 0.91);
  // Port 8 takes in the token. Port 7 combines expert outputs with
  // the skip connection. Only the return streams carry the weights.
  const inlet = splitterPorts[7]!,
    outlet = splitterPorts[6]!;
  // Lift the incoming token over the rear sill so that the luminous
  // stream clears the wooden spokes at its actual 3D depth.
  d.pipe("brass", bronze, inlet.x, 0.361, inlet.z, 0, 1.297, -0.468, 0.102);
  d.disk("brass", gold, 0, 1.297, -0.468, 0.148, 0.095);
  const spill = d.ray(0, 1.297, -0.468, 0, 0.897, 0.22, cream, 0.063);
  const skip = d.ray(inlet.x, 0.451, inlet.z, outlet.x, 0.459, outlet.z, cream, 0.037);
  const sum = d.joint(outlet.x, 0.477, outlet.z);
  k.orb(k.glow, cream, 0, 0, 0, 0.208, 0.205, 0.208, 0, 0, 0, sum);
  d.animate((p) => {
    const { route, merge } = expertFlow(p);
    spill.scale.set(route ? 1 : 0.001, Math.max(0.001, route), route ? 1 : 0.001);
    skip.scale.copy(spill.scale);
    sum.scale.setScalar(Math.max(0.001, merge));
  });
  for (const [i, { x: u, z: v }] of splitterPorts.entries()) {
    const weight = expertWeights[i] ?? 0;
    d.disk("trim", wood, u, 0.018, v, 0.308, 0.48);
    d.disk("brass", bronze, u, 0.289, v, 0.358, 0.076);
    d.disk("plain", i < 6 ? 0x643935 : 0x37757b, u, 0.338, v, 0.231, 0.038);
    if (!weight) continue;
    const tint = i === 1 ? amber : jade;
    const valve = d.joint(u, 0.356, v);
    const lift = raisedPort - 0.356;
    k.cyl("brass", bronze, 0, lift / 2, 0, 0.138, lift, 0.138, 0, 0, 0, valve);
    k.cyl("brass", gold, 0, lift - 0.042, 0, 0.247, 0.08, 0.247, 0, 0, 0, valve);
    k.cyl(k.glow, tint, 0, lift, 0, 0.186, 0.025, 0.186, 0, 0, 0, valve);
    const forward = d.ray(0, 0.897, 0.22, u, raisedPort, v, tint, 0.046);
    const bead = d.joint(0, 0, 0);
    k.orb(k.glow, tint, 0, 0, 0, 0.141, 0.141, 0.141, 0, 0, 0, bead);
    const curve = returns[i === 1 ? 1 : 4];
    const back = curve.slice(1).map((to, j) => {
      const from = curve[j]!;
      return d.ray(from.x, from.y, from.z, to.x, to.y, to.z, tint, weight * 0.128);
    });
    d.animate((p) => {
      const { route, fire, merge } = expertFlow(p);
      valve.scale.y = Math.max(0.001, route);
      forward.scale.set(fire ? 1 : 0.001, Math.max(0.001, fire), fire ? 1 : 0.001);
      const t = merge * back.length;
      for (let j = 0; j < back.length; j++) {
        const length = fraction(t - j);
        if (length > 0) back[j]!.scale.set(1, length, 1);
        else back[j]!.scale.setScalar(0.001);
      }
      bead.scale.setScalar(fire > 0 && merge < 1 ? 1 : 0.001);
      if (t === 0) {
        bead.position.set(
          x + u * fire,
          d.y + 0.897 + (raisedPort - 0.897) * fire,
          z + 0.22 + (v - 0.22) * fire,
        );
      } else {
        const j = Math.ceil(t) - 1,
          a = curve[j]!,
          b = curve[j + 1]!;
        bead.position.set(
          x + a.x + (b.x - a.x) * (t - j),
          d.y + a.y + (b.y - a.y) * (t - j),
          z + a.z + (b.z - a.z) * (t - j),
        );
      }
    });
  }
}
export function opticsBench(d: Device) {
  switch (d.plot.n) {
    case 5:
      mirror(d);
      break;
    case 6:
      orrery(d);
      break;
    case 7:
      groups(d);
      break;
    case 8:
      merge(d);
      break;
    case 9:
      cascades(d);
      break;
    case 10:
      splitter(d);
      break;
  }
}
