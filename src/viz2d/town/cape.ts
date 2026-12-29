import * as T from "three";
import { fraction, type Study } from "../../sim/town/demonstration";
import { buoyX, darkTower, pressureAt, reservoir } from "../../sim/town/equipment";
import { lookout } from "../../sim/town/park";
import { SLO_MS } from "../../sim/town/samples";
import { cos, incline, sin } from "../../sim/town/world";
import { amber, bronze, colors, coral, cycle, type Device, gold, indigo, jade, tau, wood } from "./device";
import { buoyRise, buoy as float, hatchLoad, hatchTilt } from "./mechanisms";
import { attachment } from "./relief";
import { pair, pi } from "./scene";
import { outcrop } from "./terrain";
import { workshops } from "./texels";

export function cape(d: Device) {
  d.base("quay");
  switch (d.plot.n) {
    case 36:
      commission(d);
      break;
    case 37:
      dryDock(d);
      break;
    case 38:
      restart(d);
      break;
    case 39:
      buoys(d);
      break;
    case 40:
      beacons(d);
      break;
  }
}

// The six latches open in the NPUWorker order. Only the last one asks
// whether the graph fits in the headroom left after provisioning KV.
function commission(d: Device) {
  const { k } = d;
  d.tile("trim", wood, 0, 0.094, 0.035, 2.59, 0.188, 1.659);
  d.tile("slate", 0x435a61, 0, 0.186, 0.021, 2.397, 0.021, 1.391);
  for (const a of pair) {
    d.post(a * 1.267, -0.673, 1.572);
    d.pipe("brass", bronze, a * 1.267, 0.138, 0.732, a * 1.267, 1.477, -0.673, 0.073);
  }
  d.tile("cedar", wood, 0, 1.537, -0.673, 2.54, 0.168, 0.267);
  d.pipe("brass", gold, -1.313, 0.276, -0.517, 1.313, 0.276, -0.517, 0.097);
  for (let i = 0; i < 6; i++) {
    const u = (i - 2.5) * 0.403;
    const hatch = d.joint(u, 0.276, -0.517);
    k.box("cedar", i % 2 ? wood : 0xf1c893, 0, 0, 0.548, 0.383, 0.089, 1.148, 0, 0, 0, hatch);
    k.box("brass", bronze, 0, 0.064, 0.915, 0.207, 0.041, 0.049, 0, 0, 0, hatch);
    k.box("brass", gold, 0, -0.068, 0.973, 0.151, 0.043, 0.068, 0, 0, 0, hatch);
    d.disk("brass", bronze, u, 0.229, 0.78, 0.218, 0.1);
    const lamp = d.joint(u, 0.284, 0.78);
    k.cyl(k.glow, jade, 0, 0.029, 0, 0.152, 0.066, 0.152, 0, 0, 0, lamp);
    const load = d.cargo(u, 0.197, 0.237, colors[i % 4]!, 0.328, true);
    d.animate((p, s) => {
      const t = fraction(6 * p - i);
      const blocked = i === 5 && !reservoir(s).fits[3];
      hatch.rotation.x = -hatchTilt(t, blocked);
      load.scale.setScalar(Math.max(0.0001, hatchLoad(t, blocked)));
      lamp.scale.setScalar(t >= 0.9 && !blocked ? 1 : 0.0001);
    });
  }
  const alarm = d.joint(1.008, 0.284, 0.78);
  k.cyl(k.glow, coral, 0, 0.029, 0, 0.152, 0.066, 0.152, 0, 0, 0, alarm);
  d.animate((p, s) => alarm.scale.setScalar(p > 0.867 && !reservoir(s).fits[3] ? 1 : 0.0001));
}

function restart(d: Device) {
  const { k } = d;
  d.trough(0, 0, 0, 1.948, 2.034, true);
  const open = (p: number, s?: Study) => (reservoir(s).fits[3] ? fraction(2 * p) : 0);
  d.spillway(0.207, 0.748, open);
  for (const a of pair) {
    const u = a * 0.855;
    d.post(u, 0.075, 1.647);
    d.pipe("brass", bronze, u, 0.286, -0.799, u, 1.408, 0.075, 0.091);
    d.tile("brass", bronze, a * 0.764, 0.893, 0.036, 0.064, 1.206, 0.237);
  }
  d.tile("cedar", wood, 0, 1.599, 0.075, 2.108, 0.206, 0.329);
  const latch = d.joint(0, 0.242, 0.075);
  k.box("wetWood", wood, 0, 0.345, 0, 1.496, 0.703, 0.161, 0, 0, 0, latch);
  k.box("brass", bronze, 0, 0.032, 0.087, 1.516, 0.084, 0.046, 0, 0, 0, latch);
  for (const a of pair) {
    k.box("brass", gold, a * 0.556, 0.658, 0.09, 0.066, 1.305, 0.056, 0, 0, 0, latch);
    for (const z of [0.151, 0.561])
      k.cyl("brass", bronze, a * 0.556, z, 0.137, 0.097, 0.041, 0.097, pi / 2, 0, 0, latch);
  }
  d.bearing(0, 1.613, 0.179, 0.289);
  const wheel = d.wheel(0, 1.613, 0.497, 0.427);
  const signal = d.joint(0, 0.197, 0.25);
  k.box("sluice", 0x64e7db, 0, 0.076, 0.362, 1.432, 0.152, 0.792, 0, 0, 0, signal);
  const crest = Array.from({ length: 13 }, (_, i) => {
    const drop = d.joint((i - 6) * 0.104, 0.37, 0.081);
    k.box(k.glow, i % 3 ? 0xc1f5eb : jade, 0, 0, 0, 0.084, 0.041, 0.098, 0, 0, 0, drop);
    return drop;
  });
  d.animate((p, s) => {
    const opening = open(p, s);
    latch.position.y = d.y + 0.197 + opening * 0.623;
    wheel.rotation.z = -opening * tau;
    signal.scale.y = Math.max(0.001, opening);
    for (const [i, m] of crest.entries()) {
      const t = cycle(p * 4 + i * 0.432);
      m.position.z = d.z + 0.146 + t * 0.747;
      m.position.y = d.y + 0.203 + opening * (0.151 + 0.062 * Math.sin(t * pi));
      m.scale.setScalar(Math.max(0.0001, opening * Math.sin(pi * t)));
    }
  });
}

function buoys(d: Device) {
  const { k } = d;
  const { step, zero } = float;
  const slo = zero + float.cap + buoyRise(SLO_MS);
  d.trough(0, 0, 0.038, 2.535, 1.482);
  for (const a of pair) {
    const u = 1.209 * a;
    d.disk("brass", bronze, u, 0.722, -0.668, 0.117, 1.444);
    for (let j = 0; j <= 6; j++)
      d.disk("brass", j === 5 ? gold : bronze, u, zero + step * j * 100, -0.668, 0.172, 0.049);
    d.disk("brass", gold, u, 1.437, -0.668, 0.193, 0.081);
  }
  // Level with the base of the signal light, the reference bar marks TTFT=500 ms.
  d.tile("brass", gold, 0, slo, -0.668, 2.515, 0.044, 0.069);
  const states = { outside: indigo, waiting: amber, running: colors[3], met: jade, late: coral };
  const lights = Object.entries(states);
  const lip = d.plot.depth / 2 + 0.084;
  const fall = d.y + 0.19 - d.plot.y;
  for (let i = 0; i < 12; i++) {
    const buoy = d.joint(0, zero, float.z);
    // Each measured request has its own outlet below the brass sill.
    // First token alone raises the float, only completion opens the drain.
    const outlet = d.joint(0, 0.19, lip);
    k.box("brass", bronze, 0, -0.048, -0.272, 0.225, 0.079, 0.633, 0, 0, 0, outlet);
    for (const side of pair)
      k.box("brass", gold, side * 0.108, 0.011, -0.272, 0.027, 0.075, 0.633, 0, 0, 0, outlet);
    const flow = k.pivot(0, 0, 0, outlet);
    k.box("sluice", 0x73ebed, 0, 0.02, -0.221, 0.19, 0.064, 0.634, 0, 0, 0, flow);
    k.box("sluice", 0xadf7ef, 0, -fall / 2, 0.076, 0.19, fall + 0.045, 0.044, 0, 0, 0, flow);
    const drop = k.pivot(0, 0, 0.102, flow);
    k.box(k.glow, 0xdcfffb, 0, 0, 0, 0.06, 0.114, 0.051, 0, 0, 0, drop);
    k.box(k.glow, 0xc7fffa, 0, -fall, 0.099, 0.211, 0.066, 0.149, 0, 0, 0, flow);
    k.cyl("brass", bronze, 0, 0.063, 0, 0.341, 0.17, 0.341, 0, 0, 0, buoy);
    k.cyl("trim", wood, 0, 0.161, 0, 0.295, 0.055, 0.295, 0, 0, 0, buoy);
    const meter = k.pivot(0, 0.159, 0, buoy);
    k.cyl("brassPlate", 0xf4cd91, 0, 0.5, 0, 0.198, 1, 0.198, 0, 0, 0, meter);
    const cap = k.pivot(0, 0, 0, buoy);
    k.cyl("brass", gold, 0, -0.033, 0, 0.242, 0.079, 0.242, 0, 0, 0, cap);
    const lamps = lights.map(([key, tint]) => {
      const lamp = k.pivot(0, 0, 0, cap);
      k.cyl(key === "outside" ? "plain" : k.glow, tint, 0, float.lamp, 0, 0.184, 0.114, 0.184, 0, 0, 0, lamp);
      return { lamp, key };
    });
    d.animate((p, s) => {
      const value = pressureAt(s, p, i);
      if (!value) {
        buoy.scale.setScalar(0.0001);
        outlet.scale.setScalar(0.0001);
        return;
      }
      const width = Math.min(0.525, 2.348 / value.count),
        span = Math.min(1, width / 0.364);
      buoy.position.x = d.x + buoyX(i, value.count);
      buoy.scale.set(span, 1, span);
      outlet.position.x = buoy.position.x;
      outlet.scale.set(span, 1, 1);
      flow.scale.setScalar(value.completed ? 1 : 0.0001);
      drop.position.y = -fall * cycle(p * 8 + i * 0.178) ** 2;
      cap.position.y = float.cap + buoyRise(value.ttft);
      meter.scale.y = cap.position.y - meter.position.y;
      for (const { key, lamp } of lamps) lamp.scale.setScalar(key === value.state ? 1 : 0.0001);
    });
  }
}
function dryDock(d: Device) {
  const { k } = d;
  const u = -0.386,
    h = 2.368,
    bottom = 0.249;
  const top = bottom + h;
  const y = d.y;
  const left = u - 0.978,
    right = u + 0.978;
  // Model the open lock section. Only the broad face in front of the
  // masonry is glass. Its top is open so the waterline is always visible.
  d.tile("slate", 0x617275, u, 0.112, 0.04, 2.207, 0.224, 1.942);
  d.tile("brassPlate", bronze, u, 0.229, 0.04, 2.166, 0.052, 1.902);
  d.tile("harborSlate", 0x99b3b8, u, 1.39, -0.703, 2.064, 2.32, 0.174);
  for (const x of [left, right]) {
    d.tile("harborSlate", 0xacb9bb, x, 1.32, 0.053, 0.139, 2.344, 1.749);
    d.tile("brass", gold, x, top, 0.053, 0.106, 0.09, 1.701);
    for (const z of [-0.737, 0.864]) {
      d.disk("brass", bronze, x, top / 2 + 0.069, z, 0.117, top - 0.069);
      for (const t of [0.32, top - 0.68, top - 0.12]) d.disk("brass", gold, x, t, z, 0.167, 0.098);
      d.disk("brass", bronze, x, top + 0.045, z, 0.184, 0.125);
    }
  }
  for (const z of [-0.737, 0.864]) d.tile("brass", bronze, u, top, z, 1.95, 0.114, 0.099);
  k.add(k.plane, k.glass, 0xf0fffa, d.x + u, y + bottom + h / 2, d.z + 0.842, 1.882, h, 1);
  // Exactly the same quantities as the HBM ledger. The warm blocks below
  // the free surface never move when a visitor adjusts u.
  const profile = reservoir(undefined);
  const step = h / profile.visible;
  let base = bottom;
  for (const [i, cost] of [profile.runtime, profile.weights, profile.activations].entries()) {
    const thickness = cost * step;
    const finish = i === 1 ? "harborSlate" : i === 2 ? "copperTile" : "brassPlate";
    const rank = i === 1 ? 3 : 1;
    for (let j = 0; j < rank; j++) {
      const y = base + (thickness * (j + 0.5)) / rank;
      const count = i !== 1 || j % 2 ? 2 : 3;
      for (let c = 0; c < count; c++) {
        const w = 1.775 / count;
        d.tile(
          finish,
          i === 1 ? 0xc6ced0 : 0xf3ce95,
          u + (c - (count - 1) * 0.5) * w,
          y,
          0.11,
          w - 0.01,
          thickness / rank - 0.018,
          1.393,
        );
      }
    }
    base += thickness;
    d.tile("trim", 0x744b34, u, base - 0.007, 0.814, 1.767, 0.023, 0.043);
  }
  const fill = d.joint(u, base, 0.109);
  k.box("sluice", 0x319da5, 0, 0.5, 0, 1.751, 1, 1.387, 0, 0, 0, fill);
  // The meniscus follows the same calibrated mark as the inspector.
  const lid = d.joint(u, base, 0.096);
  k.box("sluice", 0x41b6bb, 0, -0.01, 0, 1.759, 0.034, 1.415, 0, 0, 0, lid);
  const line = d.joint(u, bottom, 0.898);
  k.box("brass", gold, 0, 0, 0, 2.202, 0.069, 0.052, 0, 0, 0, line);
  k.box(k.glow, jade, 0, 0.02, 0.041, 1.669, 0.025, 0.019, 0, 0, 0, line);
  for (const a of pair) k.cyl("brass", bronze, a * 0.982, 0, -0.026, 0.203, 0.158, 0.193, 0, 0, 0, line);
  d.tile("slate", 0x293f49, left + 0.147, bottom + h * 0.5, 0.88, 0.218, h, 0.042);
  for (let i = 0; i <= 24; i++)
    d.tile(
      "brass",
      gold,
      left + 0.097,
      bottom + (i * h) / 24,
      0.914,
      i % 3 === 0 ? 0.234 : 0.121,
      0.019,
      0.045,
    );
  // Service pipe and the separate, graduated instrument on the same quay.
  d.pipe("brass", bronze, 0.467, 2.361, -0.31, 1.317, 2.361, -0.31, 0.106);
  d.pipe("brass", bronze, 1.317, 2.361, -0.31, 1.317, 0.188, -0.31, 0.106);
  for (const a of [0.339, 2.32]) d.disk("brass", gold, 1.317, a, -0.31, 0.167, 0.103);
  d.art("gauge", 1.112, 0.022, 0.789, 1.079);
  const warning = d.joint(0.353, top, 0.94);
  k.box(k.glow, coral, 0, 0, 0, 0.153, 0.111, 0.049, 0, 0, 0, warning);
  const reserve = d.joint(0.392, base, 0.883);
  k.box(k.glow, 0xaff6bd, 0, 0.5, 0, 0.051, 1, 0.024, 0, 0, 0, reserve);
  d.animate((_, s) => {
    const { kv, fits, budget, margin } = reservoir(s);
    const lineY = y + bottom + budget * step;
    fill.scale.y = Math.max(0.001, kv * step);
    lid.position.y = line.position.y = lineY;
    reserve.position.y = lineY;
    reserve.scale.y = margin * step;
    warning.scale.setScalar(fits[3] ? 0.0001 : 1);
  });
}

function beacons(d: Device) {
  const { k, x, y, z } = d;
  const light = new T.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
  });
  const beam = new T.ConeGeometry(0.648, 5.42, 16, 1, true);
  // The ray starts inside the glass lens. Fade radially as well as
  // axially to keep the sides from looking like flat, opaque wedges.
  light.onBeforeCompile = (s) => {
    s.vertexShader = `varying vec2 beam;\n${s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n beam=vec2(uv.y,abs(normalize(normalMatrix*normal).z));")}`;
    s.fragmentShader = `varying vec2 beam;\n${s.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
    diffuseColor.a*=beam.x*beam.x*smoothstep(.025,.79,beam.y)*(.78+.22*beam.x);
    #include <opaque_fragment>`,
    )}`;
  };
  k.effects.add(light);
  const halo = new T.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  halo.customProgramCacheKey = () => "cape-halo-v1";
  halo.onBeforeCompile = (s) => {
    s.vertexShader = `varying vec2 delta;\n${s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n delta=2.*position.xy;")}`;
    s.fragmentShader = `varying vec2 delta;\n${s.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
    float d=dot(delta,delta);
    diffuseColor.a*=(.187*exp(-4.7*d)+.28*exp(-19.*d)+.94*exp(-88.*d))*(1.-smoothstep(.7,1.,d));
    #include <opaque_fragment>`,
    )}`;
  };
  k.effects.add(halo);
  d.animate((_, __, f) => {
    light.opacity = f.night ? 0.42 : 0.24;
    halo.opacity = f.night ? 0.88 : 0.62;
  });
  for (const [rank, [u, v, rise, scale]] of lookout.entries()) {
    const a = u - x,
      b = v - z;
    const seat = 0.224 + rise;
    const rock = k.outcropPool(rank % 2 === 0 ? "flat:0" : "flat:1", () =>
      outcrop(rank % 2 === 0 ? 851 : 853, true),
    );
    k.add(rock, "rock", 0xd7cfad, u, y - 1.15, v, 1.77, rise + 1.15, 1.56);
    for (const side of pair) {
      k.add(
        rock,
        "rock",
        0xb9c7ae,
        u + side * 0.638,
        y - 0.847,
        v + side * 0.325,
        0.53,
        0.74 + rise * 0.5,
        0.638,
        0,
        rank,
      );
      k.add(
        k.plane,
        rank % 2 ? "fern" : "grass",
        0xc4d8a5,
        u + side * 0.668,
        y + rise * 0.5,
        v + side * 0.342,
        0.364,
        0.337,
        1,
        -0.83,
      );
    }
    d.disk("harborSlate", 0xbac4b9, a, rise + 0.073, b, 1.312, 0.146);
    d.disk("brassPlate", bronze, a, rise + 0.152, b, 1.284, 0.026);
    d.disk("harborSlate", 0x8c8b80, a, rise + 0.184, b, 1.253, 0.048);
    d.disk("slate", 0x655648, a, rise + 0.212, b, 1.184, 0.022, 0.974);
    // Flush the bottom silhouette with the outer edge of the plinth.
    const lit = d.joint(a, seat, b + 0.441),
      out = d.joint(a, seat, b + 0.441);
    d.art("lighthouse", 0, 0, 0, scale, lit);
    d.art("outage", 0, 0, 0, scale, out);
    const [, , w, h] = workshops.frames.lighthouse.rect;
    const lens = attachment("lighthouse", w / 2, h * 0.69, scale);
    const lensY = seat + lens.y + 0.055 * sin,
      lensZ = b + 0.441 + lens.z + 0.055 * cos;
    const sweep = d.joint(a, lensY, lensZ);
    k.add(beam, light, 0xffc763, 0, 0.114, -2.71, 1, 1, 1, pi / 2 + 0.042, 0, 0, sweep);
    k.add(
      k.plane,
      halo,
      0xffa532,
      0,
      lens.y + 0.197 * sin,
      lens.z + 0.197 * cos,
      2.33,
      2.33,
      1,
      -incline,
      0,
      0,
      lit,
    );
    k.orb(k.glow, 0xffefb8, 0, 0.017, 0.034, 0.174, 0.182, 0.15, 0, 0, 0, sweep);
    const lamp = new T.PointLight(0xffb54a, 0, 2.917, 1.33);
    lamp.position.set(u, y + lensY + 0.19, z + lensZ + 0.277);
    lamp.userData.switched = true;
    k.lamps.push(lamp);
    const forensicRing = d.joint(a, seat + 0.08, b);
    forensicRing.scale.setScalar(0.0001);
    k.add(k.ring, k.glow, rank === 3 ? coral : gold, 0, 0, 0, 1.64, 1.64, 1.2, pi / 2, 0, 0, forensicRing);
    k.add(k.ring, k.glow, 0xfff0b2, 0, 0.06, 0, 1.38, 1.38, 0.9, pi / 2, 0, 0, forensicRing);
    d.animate((p, s, f) => {
      // Both free roam (s === undefined) and active study runs share darkTower(s, rank)
      // so #40 Rank 3 outage matches probes.ts, equipment.ts, and L3 parkMap.ts 1:1.
      const down = darkTower(s, rank);
      const highlighted =
        !s &&
        Boolean(
          f.propPatch &&
            (f.propPatch.act === undefined || f.propPatch.act === 8) &&
            f.propPatch.highlightRank === rank,
        );
      lamp.visible = !down;
      lit.scale.setScalar(down ? 0.0001 : 1);
      out.scale.setScalar(down ? 1 : 0.0001);
      sweep.scale.setScalar(down ? 0.0001 : 1);
      sweep.rotation.y = 0.376 * (1.5 - rank) + 0.287 * Math.sin(p * tau + rank);
      if (highlighted) {
        const pulse = f.reduced ? 1 : 1 + 0.07 * Math.sin((f.ambientTime ?? f.state.time) * 4.5);
        forensicRing.scale.setScalar(pulse);
      } else {
        forensicRing.scale.setScalar(0.0001);
      }
    });
  }
}
