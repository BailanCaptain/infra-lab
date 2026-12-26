import * as T from "three";
import { brookLevel, cos, footbridge, incline, lotus, lotusStream, seeded, sin } from "../../sim/town/world";
import type { Crystal } from "./crystal";
import {
  addresses,
  boat,
  connectedSocket,
  gateLift,
  gateX,
  gateZ,
  inlet,
  lanes,
  lockClock,
  outlet,
  outlets,
  prefixPath,
  signals,
  stampPhase,
} from "./mechanisms";
import { type Kit, pair, pi } from "./scene";
import { lantern } from "./terrain";
import { TEXELS_PER_METRE } from "./texels";
import { waterline } from "./waterline";

const honey = 0xffdda1,
  brass = 0xd39849,
  oak = 0x83502e,
  patina = 0x326460;
function pile(k: Kit, x: number, z: number, top: number) {
  k.box("wetWood", 0xad7d52, x, (top - 0.76) / 2, z, 0.204, top + 0.76, 0.204);
  for (const y of [top - 0.21, top - 0.03]) k.box("brass", brass, x, y, z, 0.226, 0.065, 0.226);
  k.cyl("brass", honey, x, top + 0.019, z, 0.123, 0.04, 0.123);
}
// The keeper already has a painted handwheel. The opposite bank carries
// a timber clock case, with a single escapement driven by both outlets.
function clockHouse(k: Kit) {
  const x = -20.12,
    z = -2.93;
  k.box("slate", 0xa5b4a0, x, 0.285, z, 0.928, 0.174, 0.452);
  k.box("stone", 0xf1e5c9, x, 0.402, z, 0.984, 0.086, 0.492);
  for (const side of pair) {
    const u = x + side * 0.333;
    k.box("cedar", 0xf6c483, u, 1.054, z - 0.036, 0.139, 1.274, 0.169);
    k.box("brass", brass, u, 0.517, z - 0.036, 0.171, 0.133, 0.191);
  }
  const dial = k.pivot(x, 1.896, z);
  dial.rotation.x = -incline;
  k.box("wetWood", 0x78452b, 0, -0.587, -0.029, 0.597, 0.436, 0.091, 0, 0, 0, dial);
  k.box("trim", oak, 0, 0, 0, 0.873, 0.874, 0.203, 0, 0, 0, dial);
  k.box("brass", brass, 0, 0, 0.107, 0.771, 0.771, 0.059, 0, 0, 0, dial);
  k.box("slate", 0x456266, 0, 0, 0.139, 0.713, 0.713, 0.032, 0, 0, 0, dial);
  for (const side of pair) {
    k.box("cedar", honey, side * 0.421, 0, 0.054, 0.088, 0.803, 0.171, 0, 0, 0, dial);
    k.box("cedar", 0xffcd85, 0, side * 0.422, 0.034, 0.995, 0.086, 0.259, 0, 0, 0, dial);
    for (const end of pair)
      k.cyl("brass", honey, side * 0.418, end * 0.422, 0.171, 0.051, 0.025, 0.051, pi / 2, 0, 0, dial);
  }
  k.box("trim", oak, 0, 0.49, 0, 1.028, 0.056, 0.273, 0, 0, 0, dial);
  k.box("brass", brass, 0, 0.526, 0, 0.855, 0.026, 0.195, 0, 0, 0, dial);
  for (let n = 0; n < 12; n++) {
    const a = (n * pi) / 6;
    k.add(
      k.square,
      "brass",
      n % 3 ? 0xffcf75 : 0xffefae,
      0.289 * Math.sin(a),
      0.289 * Math.cos(a),
      0.169,
      n % 3 ? 0.025 : 0.04,
      n % 3 ? 0.048 : 0.079,
      0.024,
      0,
      0,
      -a,
      dial,
    );
  }
  const hand = k.pivot(0, 0, 0.196, dial);
  k.box("brass", 0xffdc81, 0, 0.095, 0, 0.036, 0.339, 0.033, 0, 0, 0, hand);
  k.cyl("brass", brass, 0, 0, 0.222, 0.109, 0.045, 0.109, pi / 2, 0, 0, dial);
  k.cyl("brass", honey, 0, 0, 0.25, 0.042, 0.015, 0.042, pi / 2, 0, 0, dial);
  const pendulum = k.pivot(0, -0.442, 0.074, dial);
  k.box("brass", brass, 0, -0.117, 0, 0.033, 0.259, 0.035, 0, 0, 0, pendulum);
  k.cyl("brass", 0xb9732c, 0, -0.247, 0, 0.163, 0.068, 0.163, pi / 2, 0, 0, pendulum);
  k.orb("brass", 0xffcf62, 0, -0.247, 0.04, 0.129, 0.129, 0.059, 0, 0, 0, pendulum);
  k.motion.push(({ state, study }) => {
    const { tick, swing } = lockClock(state.time, study);
    hand.rotation.z = (-pi / 6) * tick;
    pendulum.rotation.z = swing;
  });
}

function locks(k: Kit, crystal: Crystal) {
  for (const x of [-19.38, -17.8, -16.22]) {
    k.box("wetWood", oak, x, -0.17, -2.8, 0.276, 0.88, 4.85);
    k.box("cedar", honey, x, 0.306, -2.8, 0.32, 0.094, 4.95);
    for (let i = 0; i < 5; i++) {
      const z = -0.42 - 1.19 * i;
      pile(k, x, z, i % 2 ? 0.52 : 0.65);
      if (i !== 4) k.rod("brass", brass, x, 0.461, z, x, 0.461, z - 1.19, 0.045);
    }
  }
  for (const [i, x] of lanes.entries()) {
    // Counterweighted inlet and outlet leaves sink below the hull at each handoff.
    for (const z of [inlet, outlet]) {
      const gate = k.pivot(x, 0, z);
      for (let n = 0; n < 4; n++)
        k.box("wetWood", 0xdcb37d, 0, -n * 0.127, 0, 1.29, 0.119, 0.105, 0, 0, 0, gate);
      k.box("brass", brass, 0, 0.087, 0, 1.31, 0.054, 0.132, 0, 0, 0, gate);
      for (const s of pair)
        k.box("brass", patina, 0.46 * s, -0.159, 0.063, 0.059, 0.478, 0.031, 0, 0, 0, gate);
      k.motion.push(({ state, study, arcadeState }) => {
        if (arcadeState?.levelId === 1) {
          gate.position.y = -0.27;
          return;
        }
        let d = Infinity;
        for (let slot = 0; slot < 3; slot++) {
          const hull = boat(i, slot, state.time, study);
          if (hull.present) d = Math.min(d, Math.abs(hull.z - z));
        }
        gate.position.y = -0.27 + 0.66 * T.MathUtils.smoothstep(d, 0.87, 1.24);
      });
    }
    for (let j = 0; j < 3; j++) {
      const hull = k.pivot(x, 0, 0),
        { cargo } = boat(i, j, 0);
      const length = 0.67 + cargo * 0.353;
      waterline(k, hull, length * 1.16, 0.878, 0, pi / 2, 0.037);
      for (let n = -2; n <= 2; n++)
        k.box(
          "cedar",
          n % 2 ? 0xfed39a : 0xedb471,
          n * 0.155,
          0.067,
          0,
          0.15,
          0.163,
          length - 0.068 * n * n,
          0,
          0,
          0,
          hull,
        );
      for (const side of pair) {
        k.box("wetWood", oak, side * 0.39, 0.173, 0, 0.071, 0.156, length - 0.27, 0, 0, 0, hull);
        k.box("brass", brass, 0, 0.148, side * (length / 2 - 0.17), 0.813, 0.046, 0.069, 0, 0, 0, hull);
        for (const end of pair)
          k.cyl(
            "brass",
            honey,
            side * 0.346,
            0.249,
            end * (length / 2 - 0.22),
            0.059,
            0.044,
            0.059,
            0,
            0,
            0,
            hull,
          );
      }
      k.box("cedar", honey, 0, 0.176, 0, 0.551, 0.057, cargo * 0.39, 0, 0, 0, hull);
      const tone = (["jade", "amber", "coral"] as const)[(i + j) % 3]!;
      for (let n = 0; n < cargo; n++) {
        const u = (n - (cargo - 1) / 2) * 0.39;
        k.box("brass", brass, 0, 0.223, u, 0.471, 0.044, 0.367, 0, 0, 0, hull);
        k.box("brass", patina, 0, 0.251, u, 0.403, 0.019, 0.342, 0, 0, 0, hull);
        const crate = crystal(0, 0.375, u, tone, 0.256, hull);
        crate.rotation.y = 0.488;
        crate.scale.y = 0.232;
      }
      k.motion.push(({ state, study, arcadeState }) => {
        if (arcadeState?.levelId === 1) {
          hull.scale.setScalar(0.0001);
          return;
        }
        const { z, phase, present } = boat(i, j, state.time, study);
        hull.scale.setScalar(present ? 1 : 0.0001);
        if (!present) return;
        const emerge = T.MathUtils.smoothstep(Math.min(phase, 3 - phase), 0, 0.32);
        hull.position.set(x, 0.014 * Math.sin(state.time * 3 + j) - 0.65 * (1 - emerge), z);
        hull.rotation.z = 0.027 * Math.sin(3 * state.time + j);
      });
    }
  }
  clockHouse(k);
  lantern(k, -16.22, 0.72, -5.18);
  lantern(k, -19.38, 0.72, -0.42);
}

function loom(k: Kit) {
  const x = 6.58,
    y = 1.018,
    z = 4.99;
  const panel = k.pivot(x, y, z);
  panel.rotation.x = -incline;
  for (const side of pair) {
    k.box("trim", oak, x + 0.697 * side, 0.717, z, 0.125, 0.597, 0.151);
    k.box("brass", brass, x + 0.697 * side, 0.47, z, 0.234, 0.092, 0.424);
    k.box("wetWood", oak, 0.762 * side, 0, 0, 0.096, 1.258, 0.171, 0, 0, 0, panel);
    k.box("brass", brass, 0, 0.588 * side, 0.018, 1.64, 0.077, 0.186, 0, 0, 0, panel);
  }
  for (const [row, id] of addresses.entries()) {
    const u = 0.405 - 0.27 * row,
      socket = outlets[id]!,
      color = socket.gold ? 0xffc858 : 0x58ffee;
    k.box("cedar", honey, 0, u, 0, 1.433, 0.259, 0.123, 0, 0, 0, panel);
    k.box("plain", patina, -0.04, u, 0.067, 1.271, 0.062, 0.026, 0, 0, 0, panel);
    const leds = k.pivot(0, 0, 0, panel);
    for (let col = 0; col < 5; col++) {
      const v = 0.547 - 0.279 * col;
      k.cyl("brass", oak, v, u, 0.1, 0.158, 0.075, 0.158, pi / 2, 0, 0, panel);
      k.cyl("brass", brass, v, u, 0.159, 0.126, 0.071, 0.126, pi / 2, 0, 0, panel);
      k.cyl(
        k.glow,
        col === 4 || col === id % 4 ? color : honey,
        v,
        u,
        0.2,
        0.081,
        0.021,
        0.081,
        pi / 2,
        0,
        0,
        col === 4 || col === id % 4 ? leds : panel,
      );
    }
    const start = new T.Vector3(x - 0.569, y + u * cos + 0.205 * sin, z - u * sin + 0.205 * cos);
    const lineTo = (v: typeof socket) => {
      const external = v.id >= 16;
      const end = new T.Vector3(v.x, v.tip, v.z);
      // Fan over the coping, clear of the walking lane. The two
      // extension sockets sit above the water on the east side.
      const curve = new T.CatmullRomCurve3([
        start,
        start.clone().add(new T.Vector3(-0.304 - 0.096 * row, 0.04, -0.037)),
        new T.Vector3(5.69 - 0.114 * row, 1.396 - 0.202 * row, 4.16),
        new T.Vector3(
          external ? 6.17 + row * 0.16 : row === 0 ? 6.09 : v.x + 0.076,
          external ? 1.63 - row * 0.12 : 1.012 - 0.1 * row,
          v.z + 1.29,
        ),
        new T.Vector3(v.x, external ? 1.247 : 0.494, v.z + 0.765),
        end,
      ]);
      return { curve, end, line: new T.TubeGeometry(curve, 36, 0.022, 6, false) };
    };
    const initial = lineTo(socket);
    let curve = initial.curve,
      last = socket;
    const lead = k.pivot(0, 0, 0);
    k.add(initial.line, k.glow, color, 0, 0, 0, 1, 1, 1, 0, 0, 0, lead);
    const jack = k.pivot(0, 0, 0, lead);
    jack.position.copy(initial.end);
    k.cyl("brass", brass, 0, 0.026, 0, 0.145, 0.066, 0.145, 0, 0, 0, jack);
    const bead = k.pivot(0, 0, 0, lead);
    k.orb(k.glow, 0xffffca, 0, 0, 0, 0.087, 0.087, 0.087, 0, 0, 0, bead);
    k.motion.push(({ state, study }) => {
      const dest = connectedSocket(row, state.crystals, study);
      lead.scale.setScalar(dest ? 1 : 0.00001);
      leds.scale.copy(lead.scale);
      if (!dest) return;
      if (dest !== last) {
        // The unlit tube's topology never changes. Upload only positions,
        // and only on allocation or release, not on every animation tick.
        const next = lineTo(dest);
        const pos = initial.line.getAttribute("position");
        pos.array.set(next.line.getAttribute("position").array);
        pos.needsUpdate = true;
        curve = next.curve;
        jack.position.copy(next.end);
        last = dest;
        next.line.dispose();
      }
      curve.getPointAt((state.time * 0.43 + row * 0.219 + 0.113) % 1, bead.position);
    });
  }
  // Put the lamp on the cap next to the bridge. The gear above the
  // mechanic should never mask the light on the side table.
  const post = footbridge.z + footbridge.width * 0.5 + 0.112;
  k.box("brass", brass, 8.47, 1.385, post, 0.317, 0.052, 0.317);
  lantern(k, 8.47, 1.411, post);
}

function stamp(k: Kit, crystal: Crystal) {
  const { x, z } = lotus;
  const octagon = new T.CylinderGeometry(0.5, 0.5, 1, 8).toNonIndexed();
  // Cap UVs span one diameter. Unroll the eight faces by their actual length.
  const uv = octagon.getAttribute("uv"),
    normals = octagon.getAttribute("normal");
  for (let i = 0; i < uv.count; i++)
    if (Math.abs(normals.getY(i)) < 0.5) uv.setX(i, uv.getX(i) * 8 * Math.sin(pi / 8));
  octagon.computeVertexNormals();
  const tier = (
    material: "slate" | "stone" | "brass",
    color: number,
    diameter: number,
    base: number,
    top: number,
  ) => k.add(octagon, material, color, x, (base + top) / 2, z, diameter, top - base, diameter, 0, pi / 8);
  tier("slate", 0x729692, 1.45, -0.43, 0.091);
  tier("brass", brass, 1.47, 0.091, 0.134);
  tier("stone", 0xb9d5bf, 1.394, 0.134, 0.166);
  tier("slate", 0x628e86, 1.124, 0.166, 0.233);
  tier("brass", 0xf4bf66, 1.138, 0.233, 0.271);
  tier("stone", 0x8cc7b5, 1.035, 0.271, 0.302);
  tier("brass", brass, 0.724, 0.302, 0.351);

  // The blossoms sit on two ledges. Keep the near rim visible between the pads.
  for (let i = 0; i < 8; i++) {
    const angle = ((i + 0.5) * pi) / 4,
      outer = i % 2 === 0;
    const r = outer ? 0.63 : 0.513,
      w = outer ? 0.456 : 0.372;
    k.add(
      k.plane,
      "lily",
      0xffffff,
      x + r * Math.sin(angle),
      outer ? 0.268 : 0.354,
      z + r * Math.cos(angle),
      w,
      w * 0.76,
      1,
      -1.302,
      0.31 * Math.cos(angle),
    );
  }
  const jade = crystal(x, 0.529, z, "jade", 0.472);
  jade.scale.y = 0.36;
  const gold = crystal(x, 0.811, z, "amber", 0.296);
  gold.scale.y = 0.218;

  // A single crest lights the seal at the confluence. Both tracers pass
  // under the stonework and resurface in the downstream channels.
  const light = new T.PointLight(0x7fffe4, 0, 2.1, 1.5);
  light.position.set(x, 0.98, z);
  k.solid.add(light);
  k.motion.push(({ state, night }) => {
    const phase = stampPhase(state.time);
    light.intensity = (night ? 1.17 : 0.13) + 2.75 * (1 - T.MathUtils.smoothstep(phase, 0, 0.19));
  });
  for (const side of pair) {
    const tracer = crystal(x, 0, z, side < 0 ? "amber" : "jade", 0.189);
    k.motion.push(({ state, arcadeState }) => {
      if (arcadeState?.levelId === 3) {
        tracer.scale.setScalar(0.0001);
        return;
      }
      const p = prefixPath(side, stampPhase(state.time));
      const emerge =
        T.MathUtils.smoothstep(Math.hypot(p.x - x, p.z - z), 0.72, 1.08) *
        (1 - T.MathUtils.smoothstep(p.travel, 0.91, 1));
      tracer.position.set(p.x, -0.234 + emerge * 0.312, p.z);
      tracer.scale.setScalar(Math.max(0.0001, 0.189 * emerge));
    });
  }
  const rnd = seeded(918);
  for (let i = 0; i < 86; i++) {
    const zz = 2.79 + rnd() * 9.43,
      section = lotusStream.section(zz);
    const xx = section.x + (i % 2 ? 1 : -1) * (section.r + 0.073 + rnd() * 0.39);
    const w = 0.38 + rnd() * 0.47;
    if (Math.hypot(xx + 14.52, zz - 7.42) < 0.68 || Math.hypot(xx + 15.58, zz - 8.97) < 0.48) continue;
    k.add(
      k.plane,
      i % 5 ? "grass" : "flower",
      0xd8f6af,
      xx,
      0.238 + w * 0.25,
      zz,
      w,
      w * 0.84,
      1,
      -0.71,
      rnd() - 0.5,
    );
  }
  for (const [xx, zz, w] of [
    [-20.54, 6.1, 0.93],
    [-20.81, 7.52, 0.69],
    [-20.12, 8.27, 0.54],
    [-16.64, 5.72, 0.76],
    [-15.93, 6.48, 0.54],
    [-16.46, 8.44, 0.95],
    [-17.85, 8.85, 0.46],
    [-20.78, 4.61, 0.4],
    [-19.62, 4.78, 0.45],
    [-17.85, 4.73, 0.48],
    [-19.52, 9.55, 0.49],
    [-19.94, 10.58, 0.34],
    [-17.49, 10.02, 0.43],
  ] as const)
    k.add(k.plane, "lily", 0xffffff, xx, 0.035, zz, w, w * 0.756, 1, -1.439, rnd() * 0.9);
  lantern(k, -18.72, 0.23, 4.26);
  lantern(k, -15.58, 0.23, 8.97);
}
function sluice(k: Kit) {
  const z = gateZ;
  for (let n = 0; n < 4; n++) {
    const x = 14.625 + 1.49 * n;
    pile(k, x, z, 1.63);
    k.box("wetWood", 0xbd8654, x, -0.223, z, 0.223, 0.983, 2.188);
    for (const s of pair) pile(k, x, z + s * 1.008, 0.42);
    k.box("brass", brass, x, 0.809, z + 0.125, 0.093, 1.483, 0.069);
  }
  k.box("trim", oak, 16.86, 1.27, z, 4.811, 0.304, 0.322);
  k.box("cedar", honey, 16.86, 1.473, z, 4.88, 0.122, 0.409);
  const rnd = seeded(231);
  for (const [i, x] of gateX.entries()) {
    const leaf = k.pivot(x, 0, z - 0.038),
      // Project the full rim in front of the lintel while retaining its centre.
      hub = k.pivot(x, 1.426 + 0.324 * sin, z + 0.22 + 0.324 * cos);
    k.rod("brass", brass, x, 1.37, z + 0.18, x, hub.position.y, hub.position.z, 0.119);
    for (let n = 0; n < 8; n++)
      k.box("cedar", n % 2 ? 0xd19c6b : 0xeaba75, 0, n * 0.132, 0, 1.247, 0.127, 0.152, 0, 0, 0, leaf);
    for (const s of pair) {
      k.box("brass", patina, 0.462 * s, 0.453, 0.093, 0.09, 1.061, 0.046, 0, 0, 0, leaf);
      for (const y of [0.038, 0.891])
        k.cyl("brass", honey, 0.462 * s, y, 0.134, 0.061, 0.033, 0.061, pi / 2, 0, 0, leaf);
    }
    k.box(k.glow, signals[i]!, 0, 0.079, 0.091, 0.76, 0.054, 0.036, 0, 0, 0, leaf);
    k.cyl("brass", brass, 0, 1.15, 0, 0.078, 0.56, 0.078, 0, 0, 0, leaf);
    hub.rotation.order = "YXZ";
    hub.rotation.x = -incline;
    k.add(k.ring, "brass", brass, 0, 0, 0, 0.939, 0.939, 1, 0, 0, 0, hub);
    for (let j = 0; j < 6; j++) {
      const a = (j * pi) / 3;
      k.rod("brass", honey, 0, 0, 0, 0.431 * Math.sin(a), 0.431 * Math.cos(a), 0, 0.053, hub);
      k.cyl(
        "brass",
        oak,
        0.428 * Math.sin(a),
        0.428 * Math.cos(a),
        0.029,
        0.079,
        0.121,
        0.079,
        pi / 2,
        0,
        0,
        hub,
      );
    }
    k.cyl("brass", oak, 0, 0, 0.047, 0.274, 0.194, 0.274, pi / 2, 0, 0, hub);
    k.cyl(k.glow, signals[i]!, 0, 0, 0.152, 0.156, 0.044, 0.156, pi / 2, 0, 0, hub);
    k.motion.push(({ state, study }) => {
      const lift = gateLift(i, state.time, study);
      leaf.position.y = brookLevel + lift - 0.07;
      hub.rotation.z = lift * (i === 2 ? -1 : 1) * pi;
    });
    for (let j = 0; j < 54; j++) {
      const foam = k.pivot(0, 0, 0),
        dx = (rnd() - 0.5) * 1.101,
        v = rnd(),
        start = rnd();
      const snap = (a: number) => Math.round(a * TEXELS_PER_METRE) / TEXELS_PER_METRE;
      k.add(k.square, k.glow, j % 3 ? 0xc5fffa : 0x74dfef, 0, 0, 0, 0.055, 0.024, 0.081, 0, 0, 0, foam);
      k.motion.push(({ state, study }) => {
        const flow = gateLift(i, state.time, study),
          u = (state.time * 1.39 + start) % 1;
        const d = i === 2 ? -1 : 1;
        foam.position.set(
          snap(x + dx),
          snap(brookLevel + 0.047 + flow * v * 1.228 * u * (1 - u)),
          snap(z + d * (0.234 + u * (0.384 + flow * 1.3))),
        );
        foam.scale.setScalar(Math.max(0, Math.sin(pi * u) * flow * 1.7));
      });
    }
  }
  const x = 19.67;
  k.box("trim", oak, x, 0.871, z, 0.312, 2.217, 0.263);
  k.box("plain", 0xffe5ab, x, 0.997, z + 0.14, 0.224, 1.814, 0.028);
  for (let i = 0; i < 17; i++)
    k.box("plain", patina, x - 0.03, 0.174 + 0.104 * i, z + 0.157, i % 4 ? 0.075 : 0.16, 0.029, 0.013);
  const level = k.pivot(x, 0, z + 0.194);
  k.box(k.glow, 0xff753f, 0, 0, 0, 0.341, 0.063, 0.042, 0, 0, 0, level);
  k.motion.push(({ state, study }) => {
    level.position.y =
      0.174 + 0.104 * Math.round(11 * gateLift(0, state.time, study) + 5 * gateLift(1, state.time, study));
  });
  lantern(k, x, 1.988, z);
  lantern(k, 14.625, 1.674, z);
}
export function courtyards(k: Kit, crystal: Crystal) {
  k.zone(17, () => locks(k, crystal));
  k.zone(19, () => loom(k));
  k.zone(21, () => stamp(k, crystal));
  k.zone(22, () => sluice(k));
}
