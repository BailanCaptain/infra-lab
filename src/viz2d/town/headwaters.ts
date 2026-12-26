import { bellAt, forwardAt, framesAt, milestoneMs } from "../../sim/town/equipment";
import { candidates, topP } from "../../sim/town/examples";
import { amber, bronze, colors, coral, type Device, gold, indigo, jade, sine, tau, wood } from "./device";
import { bellSwing, pipeLevels, pipeStroke, rack, samplingDial, sliderPosition } from "./mechanisms";
import { opticsBench } from "./mirrors";
import { printing } from "./printing";
import { attachment, hangers } from "./relief";
import { pair, pi } from "./scene";
import { fastLane, gateTilt, hookHeight } from "./voyage";
import { launch } from "./waterline";

function organ(d: Device) {
  const { k, x } = d;
  d.base();
  d.tile("trim", 0xb97749, 0.017, 0.062, 0.078, 2.372, 0.126, 1.44);
  d.tile("sluice", 0x359fa6, 0.017, 0.132, 0.077, 2.294, 0.032, 1.246);
  const { z: rackZ, seat, scale } = rack;
  d.light(d.plot.width * 0.5 - 0.212, 0.154, d.plot.depth * 0.5 - 0.16);
  for (const [u, v] of [
    [6, 42],
    [112, 0],
  ] as const) {
    const foot = attachment("pipes", u, v, scale);
    const z = rackZ + foot.z;
    d.tile("trim", wood, foot.x + 0.076, 0.146, z - 0.12, 0.372, 0.096, 0.432);
    d.tile("brassPlate", bronze, foot.x + 0.076, 0.201, z - 0.12, 0.361, 0.022, 0.427);
    for (const side of pair)
      d.disk("brass", gold, foot.x + 0.076 + 0.139 * side, 0.217, z + 0.058, 0.053, 0.016);
  }
  d.art("pipes", 0, seat, rackZ, scale);
  // One intake per visible pipe. Stagger their lengths with the receding
  // glass bank and carry the current reading all the way to the crest.
  const beamY = seat + attachment("pipes", 29, 143, scale).y + 0.074;
  d.tile("trim", 0xc79362, 0, beamY, -1.346, 2.056, 0.126, 0.202);
  for (const side of pair) {
    d.tile("brass", bronze, side * 0.962, beamY, -1.346, 0.082, 0.155, 0.219);
    d.pipe("brass", bronze, side * 0.838, 0.068, -0.848, side * 0.838, beamY, -1.346, 0.071);
    d.pipe("brass", bronze, side * 0.962, beamY, -1.346, side * 0.962, beamY + 0.224, -1.628, 0.071);
  }
  // The four source slats represent successive hidden states. Release
  // just the last one, then send a collar along each projection pipe.
  const source = beamY + 0.224;
  d.tile("cedar", wood, 0, source, -1.628, 2.054, 0.131, 0.369);
  const slats = Array.from({ length: 4 }, (_, i) => {
    const u = (i - 1.5) * 0.46;
    d.tile("trim", indigo, u, source + 0.069, -1.628, 0.39, 0.015, 0.304);
    const pin = d.joint(u, source + 0.077, -1.628);
    k.box("brassPlate", i === 3 ? gold : bronze, 0, 0.047, 0, 0.324, 0.102, 0.247, 0, 0, 0, pin);
    k.box(k.glow, i === 3 ? jade : 0xc6aa75, 0, 0.102, 0, 0.184, 0.012, 0.052, 0, 0, 0, pin);
    return pin;
  });
  const intakes = Array.from({ length: rack.channels }, (_, i) => {
    const mouth = attachment("pipes", 29 + 18.65 * i, 143 - 7.46 * i, scale);
    const u = (i - 2) * 0.419,
      h = seat + mouth.y + 0.253,
      z = rackZ + mouth.z;
    d.pipe("brass", bronze, u, -0.93, -1.346, u, h, -1.346, 0.109);
    d.pipe("brass", gold, u, h, -1.346, mouth.x, h, z, 0.087);
    const collar = d.joint(u, h, -1.346);
    collar.rotation.y = Math.atan2(mouth.x - u, z + 1.346);
    k.cyl("brass", bronze, 0, 0, 0, 0.136, 0.108, 0.136, pi / 2, 0, 0, collar);
    k.cyl(k.glow, jade, 0, 0, 0, 0.143, 0.038, 0.143, pi / 2, 0, 0, collar);
    d.disk("brass", gold, u, h, -1.346, 0.16, 0.137);
    d.disk("trim", 0x604537, u, h + 0.073, -1.346, 0.095, 0.028);
    d.disk("brass", bronze, mouth.x, h - 0.031, z, 0.122, 0.163);
    d.disk("brass", gold, mouth.x, h + 0.052, z, 0.086, 0.023);
    d.disk("brass", gold, mouth.x, h - 0.104, z, 0.146, 0.053);
    const pressure = d.joint(mouth.x, h - 0.13, z);
    k.cyl(k.glow, jade, 0, -0.076, 0, 0.052, 0.156, 0.052, 0, 0, 0, pressure);
    const dx = mouth.x - u,
      dz = z + 1.346;
    return { pressure, collar, u, dx, dz, inset: 0.151 / Math.hypot(dx, dz) };
  });
  d.animate((p, s) => {
    const heights = pipeLevels(s);
    const { select, feed } = pipeStroke(s);
    for (const [i, pin] of slats.entries()) pin.scale.y = i === 3 ? 0.58 + 0.88 * select : 1 - 0.94 * select;
    const flow = 1.33 + 0.36 * sine(p);
    for (const [i, { pressure, collar, u, dx, dz, inset }] of intakes.entries()) {
      const travel = inset + feed * (1 - 2 * inset);
      collar.position.x = x + u + dx * travel;
      collar.position.z = d.z - 1.346 + dz * travel;
      pressure.scale.x = pressure.scale.z = 0.18 + Math.sqrt(heights[i]!) * flow;
    }
  });
  // The slider in front is a CDF threshold, not a sixth score.
  d.tile("trim", wood, 0, 0.13, 1, 2.461, 0.25, 0.189);
  d.tile("brass", gold, 0, 0.262, 1, 2.283, 0.04, 0.12);
  for (let i = 0; i <= 10; i++)
    d.tile("brass", bronze, (i - 5) * 0.22, 0.173, 1.103, 0.028, i % 5 === 0 ? 0.141 : 0.088, 0.033);
  const bar = d.joint(1, 0.299, 1);
  k.box("brassPlate", 0xffddae, 0, 0, 0, 0.166, 0.127, 0.242, 0, 0, 0, bar);
  k.box(k.glow, coral, 0, 0, 0.122, 0.067, 0.105, 0.033, 0, 0, 0, bar);
  d.animate((p, s) => {
    bar.position.x = x + sliderPosition(p, s);
  });
}
function samplingWheel(d: Device) {
  const { k, x } = d;
  d.base();
  d.disk("brassPlate", bronze, -0.72, 0.019, 0.354, 0.842, 0.043, 0.801);
  d.art("thermostat", -0.72, 0.041, 0.586, 1.036);
  d.trough(0.61, 0, 0.016, 1.387, 1.463, true);
  for (const s of pair) d.post(0.61 + s * 0.519, -0.413, 1.263);
  d.tile("trim", wood, 0.61, 1.222, -0.413, 1.299, 0.182, 0.196);
  d.tile("trim", 0xc68852, 0.61, 0.859, -0.413, 1.299, 0.226, 0.188);
  d.bearing(0.61, 0.879, -0.328, 0.706, 0.331);
  const knob = d.wheel(0.61, 0.879, 0.296, 0.557);
  const arc = d.joint(0.61, 0.879, 0.398);
  k.box("brass", gold, 0, 0.26, 0, 0.056, 0.493, 0.038, 0, 0, 0, arc);
  k.orb(k.glow, 0xfff1ac, 0, 0.45, 0.046, 0.114, 0.117, 0.106, 0, 0, 0, arc);
  // Eight adjacent strips represent the mass of the complete toy
  // vocabulary. The rule crosses 0.9 *inside* the last kept word.
  d.tile("trim", 0xac7750, 0, 0.117, 0.979, 2.598, 0.231, 0.31);
  d.tile("plain", indigo, 0, 0.242, 0.979, 2.431, 0.043, 0.213);
  d.tile("brass", gold, 2.4 * (topP - 0.5), 0.292, 0.981, 0.042, 0.109, 0.335);
  const strips = candidates.map((_, i) => {
    const b = d.joint(0, 0.269, 0.984);
    k.box(k.glow, colors[i % 4]!, 1.19, 0, 0, 2.38, 0.038, 0.153, 0, 0, 0, b);
    return b;
  });
  d.animate((p, s) => {
    const { mass: v, drawing, angle } = samplingDial(p, s);
    knob.rotation.z = arc.rotation.z = -angle;
    let prefix = 0;
    for (const [i, b] of strips.entries()) {
      b.position.x = x - 1.2 + prefix * 2.4;
      b.scale.x = Math.max(0.001, drawing && prefix >= topP ? 0.001 : v[i]!);
      prefix += v[i]!;
    }
  });
}

function startLock(d: Device) {
  const { y: level } = d;
  // Counterweighted stop beams above the two real channels. A skipper can
  // see the four-crate prefill and the fast single-crate launch separately.
  for (const s of pair) {
    d.post(1.173 * s, -1.481, 1.814);
    d.pipe("trim", wood, 1.173 * s, 0.651, -1.481, 0.729 * s, 1.692, -1.481, 0.119);
    d.pipe("trim", wood, 1.173 * s, 1.348, -1.481, 1.173 * s, 0.243, -0.522, 0.137);
  }
  d.tile("trim", 0xbc7b47, 0, 1.734, -1.481, 2.968, 0.188, 0.261);
  d.tile("brass", gold, 0, 1.832, -1.487, 2.941, 0.041, 0.126);
  d.pipe("brass", bronze, -1.432, 1.411, -1.446, 1.432, 1.411, -1.446, 0.094);
  for (const s of pair) {
    const u = s * 0.576;
    d.tile("trim", 0x845335, u, 1.423, -1.359, 0.872, 0.371, 0.159);
    for (let j = 0; j < (s < 0 ? 4 : 1); j++)
      d.tile(
        d.k.glow,
        s < 0 ? jade : amber,
        u + (s < 0 ? j - 1.5 : 0) * 0.18,
        1.413,
        -1.263,
        0.122,
        0.158,
        0.036,
      );
    const arm = d.joint(s * 1.173, 0.566, 1.533);
    d.k.box("cedar", wood, -s * 0.497, 0, 0, 1.041, 0.112, 0.109, 0, 0, 0, arm);
    d.k.box("brassPlate", gold, 0, 0, 0, 0.26, 0.231, 0.218, 0, 0, 0, arm);
    for (const t of [1, 2, 3])
      d.k.box("brassPlate", 0xf4ba66, -s * 0.285 * t, 0, 0, 0.098, 0.133, 0.119, 0, 0, 0, arm);
    d.animate((p) => {
      const t = s < 0 ? p : fastLane(p);
      arm.rotation.z = -s * gateTilt(t);
    });
  }
  for (const i of [-1, 0, 1]) {
    d.tile("trim", wood, i * 1.173, 0.113, 0, 0.14, 0.261, 4.37);
    d.tile("brass", bronze, i * 1.173, 0.263, 0, 0.063, 0.054, 4.359);
    for (const a of [-1, 0, 1]) {
      d.disk("trim", wood, i * 1.173, -0.137, a * 2.1, 0.189, 1.31);
      d.disk("brass", gold, i * 1.173, 0.536, a * 2.1, 0.218, 0.114);
      d.disk("brass", bronze, i * 1.173, 0.243, a * 2.1, 0.214, 0.135);
    }
  }
  for (const a of pair) d.light(1.173 * a, 0.601, -a * 2.1);
  for (let i = 0; i < 2; i++) {
    const middle = i ? 0.584 : -0.585;
    launch(d, i ? "decode" : "prefill");
    const sill = d.joint(middle, 0, 1.468);
    d.k.box("cedar", wood, 0, 0, 0, 0.999, 0.384, 0.171, 0, 0, 0, sill);
    d.k.box("brass", gold, 0, 0.194, 0, 0.99, 0.072, 0.206, 0, 0, 0, sill);
    for (let j = 0; j < (i ? 1 : 4); j++) {
      const a = (i ? 0 : j - 1.5) * 0.227;
      d.k.box(d.k.glow, i ? amber : jade, a, 0.217, 0, 0.123, 0.044, 0.228, 0, 0, 0, sill);
    }
    d.animate((p) => {
      const t = i ? fastLane(p) : p;
      sill.position.y = level + (t < 0.516 ? 0.004 : -0.277);
    });
  }
}

function reuse(d: Device) {
  d.base("slate");
  d.trough(0, 0, 0, 2.677, 1.148);
  const { k } = d;
  // A travelling write head indexes only the rows computed in this pass.
  // The reused history stays on the floor of the rack.
  const head = d.joint(0, 1.326, 0.061);
  for (const side of pair) {
    d.post(side * 1.39, 0.057, 1.395);
    d.pipe("brass", bronze, side * 1.39, 0.548, -0.73, side * 1.39, 1.185, 0.057, 0.064);
    d.pipe("brass", gold, -1.426, 1.296, 0.061 + side * 0.11, 1.426, 1.296, 0.061 + side * 0.11, 0.07);
    k.box("trim", wood, 0, -0.122, side * 0.167, 0.274, 0.192, 0.061, 0, 0, 0, head);
    k.cyl("brassPlate", bronze, 0, -0.096, side * 0.212, 0.123, 0.053, 0.123, pi / 2, 0, 0, head);
  }
  k.box("brassPlate", gold, 0, 0.039, 0, 0.265, 0.109, 0.445, 0, 0, 0, head);
  const spindle = d.joint(0, 1.266, 0.061);
  k.cyl("brass", bronze, 0, -0.353, 0, 0.086, 0.711, 0.086, 0, 0, 0, spindle);
  const gripper = d.joint(0, 0.615, 0.061);
  k.box("brass", gold, 0, 0, 0, 0.311, 0.072, 0.28, 0, 0, 0, gripper);
  k.box(k.glow, 0xcafefe, 0, -0.041, 0, 0.236, 0.031, 0.194, 0, 0, 0, gripper);
  d.disk("brass", bronze, 1.338, -0.329, -0.676, 0.241, 1.782);
  d.disk("brassPlate", gold, 1.338, 0.624, -0.676, 0.314, 0.21);
  d.pipe("brassPlate", bronze, 1.338, 0.648, -0.676, 1.166, 0.648, -0.255, 0.157);
  d.disk("brass", gold, 1.166, 0.566, -0.255, 0.18, 0.215);
  d.disk("sluice", 0x83e2e3, 1.166, 0.305, -0.255, 0.09, 0.318);
  const memory = d.meter(0, 0.879, 2.42, 7, jade);
  for (const s of pair) d.post(1.192 * s, -0.666, 0.924);
  d.tile("trim", wood, 0, 0.852, -0.666, 2.491, 0.148, 0.194);
  const crates = Array.from({ length: 7 }, (_, i) => {
    const u = (i - 3) * 0.346;
    const b = d.cargo(u, 0.213, 0.057, i < 4 ? jade : amber, 0.297);
    d.disk("brass", bronze, u, 0.966, -0.666, 0.164, 0.128);
    const light = d.joint(u, 1.061, -0.666);
    k.orb(k.glow, amber, 0, 0, 0, 0.131, 0.138, 0.131, 0, 0, 0, light);
    return { b, light };
  });
  d.animate((p, s) => {
    const { written, keep, head: slot, stroke } = forwardAt(s, p);
    head.position.x = spindle.position.x = gripper.position.x = d.x + (slot - 3) * 0.346;
    spindle.scale.y = 0.312 + stroke * 0.685;
    gripper.position.y = d.y + 1.264 - 0.711 * spindle.scale.y;
    memory.scale.x = Math.max(0.003, written / 7);
    for (const [i, { b, light }] of crates.entries()) {
      b.scale.setScalar(i < written ? 1 : 0.0001);
      light.scale.setScalar(i >= keep && i < written ? 1 : 0.0001);
    }
  });
}
function timepiece(d: Device) {
  const { k } = d;
  d.base();
  d.light(d.plot.width * 0.5 - 0.16, 0.154, -d.plot.depth * 0.5 + 0.212);
  d.tile("brassPlate", 0xffd19a, -0.517, 0.057, 0.098, 1.569, 0.14, 1.273);
  for (const side of pair)
    for (const end of pair)
      d.disk("brass", bronze, -0.517 + side * 0.718, 0.133, 0.098 + end * 0.574, 0.064, 0.028);
  d.art("bells", -0.506, 0.128, 0.624);
  const chimes = (["firstBell", "secondBell"] as const).map((name) => {
    const [col, row] = hangers[name];
    const pivot = attachment("bells", col, row);
    const axis = d.joint(-0.506 + pivot.x, 0.128 + pivot.y, 0.624 + pivot.z);
    d.art("bells", -pivot.x, -pivot.y, -pivot.z, 1, axis, name);
    k.cyl("brass", gold, 0, 0, 0.008, 0.065, 0.051, 0.065, pi / 2, 0, 0, axis);
    return axis;
  });
  for (const s of pair) d.post(0.762 + 0.454 * s, 0.014, 1.448);
  d.tile("trim", wood, 0.762, 1.448, 0.014, 1.062, 0.159, 0.248);
  d.bearing(0.762, 1.408, 0.014, 0.231);
  const pointer = d.joint(0.762, 1.41, 0.256);
  k.box("brass", gold, 0, -0.472, 0, 0.043, 0.956, 0.052, 0, 0, 0, pointer);
  k.orb("brass", bronze, 0, -0.926, 0, 0.248, 0.251, 0.248, 0, 0, 0, pointer);
  k.orb("brass", gold, 0, -0.926, 0.111, 0.137, 0.138, 0.046, 0, 0, 0, pointer);
  const lamps = milestoneMs.map((_, i) => {
    const u = -0.958 + i * 0.634;
    d.tile("trim", wood, u, 0.107, 0.963, 0.558, 0.209, 0.313);
    const mark = d.joint(u, 0.225, 0.963);
    k.box(k.glow, colors[i]!, 0, 0, 0, 0.428, 0.059, 0.165, 0, 0, 0, mark);
    return mark;
  });
  d.animate((p, s) => {
    const sample = s?.lesson?.key === "request" ? s.lesson.sample : undefined;
    const now = sample ? p * sample.baseline : 320 * p;
    chimes[0]!.rotation.z = bellSwing(0, p, s);
    chimes[1]!.rotation.z = bellSwing(1, p, s);
    const phase = bellAt(p, s);
    for (const [i, mark] of lamps.entries()) mark.scale.setScalar(i <= phase ? 1 : 0.112);
    pointer.rotation.z = 0.314 * Math.cos((tau * now) / 180);
  });
}
function reply(d: Device) {
  const { k } = d;
  // The reply arrives on the reach itself. Only the unloading jetty and
  // the narrow token rack sit above water.
  d.tile("cedar", wood, 1.084, 0.234, 0, 0.891, 0.274, 2.149);
  d.tile("trim", wood, -0.286, 0.239, 0.986, 2.693, 0.253, 0.486);
  for (const [u, v] of [
    [1.39, 0.914],
    [0.764, -0.968],
    [-1.446, 0.972],
    [0.738, 0.96],
  ] as const) {
    d.disk("bark", 0xc89c78, u, -0.186, v, 0.181, 1.451);
    d.disk("brass", gold, u, 0.537, v, 0.215, 0.098);
  }
  d.light(1.232, 0.39, -0.765);
  d.tile("trim", wood, 0.93, 1.048, -0.451, 0.185, 1.652, 0.186);
  d.tile("trim", wood, 0.407, 1.83, -0.451, 1.51, 0.146, 0.174);
  d.pipe("brass", bronze, 0.93, 1.243, -0.45, 0.211, 1.817, -0.45, 0.07);
  d.disk("brassPlate", gold, -0.164, 1.82, -0.451, 0.291, 0.22, 0.291, pi / 2);
  const line = d.joint(-0.164, 1.82, -0.416);
  k.cyl("trim", 0x603529, 0, -0.51, 0, 0.035, 1, 0.035, 0, 0, 0, line);
  const hook = d.joint(-0.164, 0.53, -0.417);
  k.add(k.ring, "brass", bronze, 0, 0, 0, 0.214, 0.229, 0.57, 0, 0, 0, hook);
  launch(d, "stream");
  d.y += 0.355;
  const trays = colors.map((color, i) => {
    const u = (i - 1.5) * 0.539;
    d.tile("trim", wood, u, 0.095, 0.939, 0.513, 0.191, 0.298);
    const token = d.joint(u, 0.208, 0.939);
    k.box(k.glow, color, 0, 0, 0, 0.39, 0.098, 0.198, 0, 0, 0, token);
    return token;
  });
  const join = d.joint(0, 0.264, 0.943);
  k.box("brass", gold, 0, 0, 0, 1.061, 0.079, 0.089, 0, 0, 0, join);
  d.animate((p, s) => {
    const { released, frames } = framesAt(s, p);
    const reach = hookHeight(p);
    line.scale.y = 1.813 - reach;
    hook.position.y = d.plot.y + reach - 0.076;
    for (const [i, b] of trays.entries()) b.scale.setScalar(released > i ? 1 : 0.087);
    join.scale.setScalar(frames < released ? 1 : 0.0001);
  });
}

export function headwaters(d: Device) {
  const n = d.plot.n;
  if (n <= 4) return printing(d);
  if (n <= 10) return opticsBench(d);
  switch (n) {
    case 11:
      organ(d);
      break;
    case 12:
      samplingWheel(d);
      break;
    case 13:
      startLock(d);
      break;
    case 14:
      reuse(d);
      break;
    case 15:
      timepiece(d);
      break;
    case 16:
      reply(d);
      break;
  }
}
