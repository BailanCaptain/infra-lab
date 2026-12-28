import * as T from "three";
import { addresses, arrivals, blockAt } from "../../sim/town/demonstration";
import {
  brookHeight,
  brookLevel,
  brookLip,
  eastBrook,
  headwater,
  incline,
  lowerLevel,
  lowerLip,
  seeded,
  sideSockets,
  sockets,
  upperLevel,
  upperLip,
  wheel,
} from "../../sim/town/world";
import { controls } from "./controls";
import { courtyards } from "./courtyards";
import { type Crystal, crystalMaker } from "./crystal";
import { comb, pins } from "./mechanisms";
import { type Kit, pair, pi } from "./scene";
import { TEXELS_PER_METRE } from "./texels";

const copper = 0xc48d4d,
  bronze = 0x896340;
function mill(k: Kit) {
  const { x, y, z, r, angle, rate } = wheel;
  const frame = k.pivot(x, y, z);
  frame.rotation.y = angle;
  const shaft = k.pivot(0, 0, 0, frame);
  const rim = new T.TorusGeometry(0.904, 0.065, 8, 64);
  for (const s of pair) {
    const u = (wheel.width / 2 - 0.047) * s;
    for (const j of pair)
      k.add(rim, "wetWood", 0xc6976d, u + j * 0.021, 0, 0, 0.93, 1, 1, 0, pi / 2, 0, shaft);
    k.add(rim, "brass", bronze, u + 0.083 * s, 0, 0, 0.36, 0.969, 0.969, 0, pi / 2, 0, shaft);
    k.cyl("wetWood", 0xb57c50, u, 0, 0, 0.394, 0.268, 0.394, 0, 0, pi / 2, shaft);
    k.cyl("brass", copper, u + 0.134 * s, 0, 0, 0.28, 0.051, 0.28, 0, 0, pi / 2, shaft);
    for (let i = 0; i < 12; i++) {
      const a = (i * pi) / 6,
        p = Math.sin(a),
        q = Math.cos(a);
      k.box("wetWood", 0xc59772, u, p * 0.534, q * 0.534, 0.117, 0.091, 0.88, -a, 0, 0, shaft);
      k.cyl("brass", 0xeec681, u + 0.096 * s, p * 0.913, q * 0.913, 0.053, 0.036, 0.053, 0, 0, pi / 2, shaft);
    }
  }
  for (let i = 0; i < 18; i++) {
    const a = (i * pi) / 9,
      p = Math.sin(a),
      q = Math.cos(a);
    k.box(
      "wetWood",
      0xd5b491,
      0,
      p * (r - 0.138),
      q * (r - 0.138),
      wheel.width - 0.023,
      0.062,
      0.27,
      -a,
      0,
      0,
      shaft,
    );
    k.box(
      "brass",
      0xb68d5b,
      0,
      p * (r - 0.008),
      q * (r - 0.008),
      wheel.width - 0.054,
      0.037,
      0.024,
      -a,
      0,
      0,
      shaft,
    );
  }
  // Both journals sit inside the stream, clear of the banks. The axle
  // terminates inside each bearing, directly above the foot on the bed.
  const bearing = 0.824,
    radius = 0.147,
    seat = y - radius,
    bed = -0.58;
  k.withFrame(x, y, z, 0, angle, 0, () => {
    k.cyl("brass", bronze, 0, 0, 0, 0.119, 2 * bearing, 0.119, 0, 0, pi / 2);
    for (const i of pair) {
      const axis = i * bearing;
      k.box("rock", 0xd2d4be, axis, (seat + bed) / 2 - y, 0, 0.34, seat - bed, 0.479);
      k.box("slate", 0xd4d4c5, axis, seat - y - 0.055, 0, 0.393, 0.126, 0.516);
      k.box("brass", bronze, axis, -radius + 0.033, 0, 0.224, 0.073, 0.343);
      k.cyl("brass", 0x765334, axis, 0, 0, 2 * radius, 0.221, 2 * radius, 0, 0, pi / 2);
      k.cyl("brass", 0xba9658, axis - i * 0.108, 0, 0, 0.223, 0.037, 0.223, 0, 0, pi / 2);
    }
  });
  k.motion.push(({ state, study, ambientTime, propPatch }) => {
    const t = study?.act === 5 ? state.time : (ambientTime ?? state.time);
    const act5Valve =
      !study && propPatch && (propPatch.act === undefined || propPatch.act === 5)
        ? propPatch.valveIndex
        : undefined;
    const boost = act5Valve !== undefined ? 0.65 + act5Valve * 0.38 : 1;
    shaft.rotation.x = t * rate * boost;
  });
  // Centre the plinth on the two bearings. Keep the shoulders of both
  // pivot housings within the inset brass face, even at maximum stroke.
  const cx = -3.38,
    cz = -2.144;
  k.box("trim", 0xb08964, cx, 0.495, cz, 0.748, 0.122, 0.559);
  k.box("brass", 0x967b50, cx, 0.573, cz, 0.676, 0.062, 0.483);
  k.box("plain", 0x4c5050, cx, 0.61, cz, 0.573, 0.028, 0.388);
  for (const i of pair)
    for (const j of pair)
      k.cyl("brass", 0xf2ca81, cx + i * 0.308, 0.613, cz + j * 0.208, 0.027, 0.021, 0.027);
  for (let j = 0; j < 6; j++)
    k.box("brass", 0xd2af6a, cx + (j - 2.5) * 0.057, 0.631, cz + 0.151, 0.013, 0.017, j % 5 ? 0.031 : 0.054);
  for (const control of controls) {
    const { x, y, z, length, angle } = control;
    k.cyl("brass", 0x907652, x, y - 0.016, z, 0.192, 0.161, 0.192);
    k.cyl("plain", 0x564635, x, y + 0.055, z, 0.106, 0.072, 0.106);
    const lever = k.pivot(x, y, z);
    k.cyl("brass", 0xb88949, 0, length * 0.5, 0, 0.044, length, 0.044, 0, 0, 0, lever);
    k.orb("brass", 0xe7a04c, 0, length, 0, 0.108, 0.112, 0.108, 0, 0, 0, lever);
    k.motion.push(({ state, study, propPatch }) => {
      if (
        !study &&
        propPatch &&
        (propPatch.act === undefined || propPatch.act === 5) &&
        propPatch.valveIndex !== undefined
      ) {
        lever.rotation.z = angle + (propPatch.valveIndex - 1) * 0.34;
        return;
      }
      lever.rotation.z = angle + control.stroke(state.time);
    });
  }
}
// While tracing output, the wheel drives a small mechanical chart.
// A brass stop rises until the next word arrives and the cap latches.
function timingComb(k: Kit) {
  const rack = k.pivot(comb.x, comb.y, comb.z);
  const beam = comb.width + 0.227;
  for (const a of pair) {
    k.box("wetWood", 0xcaa075, a * beam * 0.46, -0.383, 0, 0.111, 0.839, 0.158, 0, 0, 0, rack);
    k.cyl("brass", 0xe0a551, a * beam * 0.46, 0.027, 0, 0.145, 0.133, 0.145, 0, 0, 0, rack);
    k.cyl("brass", 0xffdd8d, a * beam * 0.46, 0.097, 0, 0.094, 0.024, 0.094, 0, 0, 0, rack);
  }
  k.box("trim", 0xd29c5f, 0, -0.043, 0, beam, 0.132, 0.193, 0, 0, 0, rack);
  k.box("slate", 0x526067, 0, 0.017, 0, comb.width, 0.041, 0.155, 0, 0, 0, rack);
  k.box("brass", 0xf4b367, 0, -0.032, 0.097, beam, 0.028, 0.022, 0, 0, 0, rack);
  const columns = Array.from({ length: comb.count }, () => {
    const root = k.pivot(0, 0.035, 0, rack),
      bar = k.pivot(0, 0, 0, root),
      cap = k.pivot(0, 0, 0, root);
    k.box("brassPlate", 0xf3cb88, 0, 0.5, 0, 0.68, 1, 0.078, 0, 0, 0, bar);
    k.cyl("brass", 0x965735, 0, 0.031, 0, 1.05, 0.056, 0.107, 0, 0, 0, cap);
    k.cyl("brass", 0xfdd889, 0, 0.058, 0, 0.77, 0.017, 0.075, 0, 0, 0, cap);
    const sent = k.pivot(0, 0.069, 0, cap),
      late = k.pivot(0, 0.069, 0, cap);
    k.box(k.glow, 0x8affed, 0, 0.025, 0, 0.75, 0.054, 0.075, 0, 0, 0, sent);
    k.box(k.glow, 0xff8647, 0, 0.032, 0, 0.85, 0.071, 0.084, 0, 0, 0, late);
    return { root, bar, cap, sent, late };
  });
  k.motion.push(({ study }) => {
    const strip = pins(study);
    rack.scale.setScalar(strip ? 1 : 0.0001);
    if (!strip) return;
    for (const [i, c] of columns.entries()) {
      const v = strip[i];
      if (!v) {
        c.root.scale.setScalar(0.0001);
        continue;
      }
      c.root.position.x = v.x;
      c.root.scale.set(v.width, 1, 1);
      c.bar.scale.y = Math.max(0.0001, v.height);
      c.cap.position.y = v.height;
      c.sent.scale.setScalar(v.status === "sent" ? 1 : 0.0001);
      c.late.scale.setScalar(v.status === "late" ? 1 : 0.0001);
    }
  });
}
function spray(k: Kit) {
  const rnd = seeded(432);
  const step = 1 / TEXELS_PER_METRE;
  const sprayColors = [0x94dae7, 0xc8f5f6, 0xf8ffff];
  const counts = [104, 66, 66, 66, 31, 43] as const;
  const total = counts.reduce((s, n) => s + n, 0);
  const aOrigin = new Float32Array(total * 4);
  const aVel = new Float32Array(total * 4);
  const geo = new T.PlaneGeometry(step, step);
  geo.rotateX(-incline);
  const mat = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0.75 });
  mat.customProgramCacheKey = () => "town-spray-v1";
  const uSprayTime = { value: 0 };
  const aPhase = new Float32Array(total);
  const mesh = new T.InstancedMesh(geo, mat, total);
  mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
  mesh.frustumCulled = false;
  const identity = new T.Matrix4();
  const color = new T.Color();
  let idx = 0;
  for (let j = 0; j < 6; j++) {
    const lip = j === 1 ? lowerLip : j === 5 ? brookLip : upperLip;
    const section = (j === 5 ? eastBrook : headwater).section(lip);
    const Y = j === 2 ? lowerLevel : j === 3 ? -0.19 : j === 4 ? upperLevel : j === 5 ? brookLevel : 0;
    const rate = j === 0 ? wheel.rate : 1;
    for (let i = 0; i < counts[j]!; i++) {
      const a = rnd(),
        b = rnd(),
        v = rnd(),
        size = rnd();
      const X =
        j === 0
          ? wheel.x + 0.213 + (a - 0.5) * 0.584
          : j === 3
            ? 1.83
            : section.x + (a - 0.5) * section.r * (j === 4 ? 1.18 : 1.688);
      const Z =
        j === 0
          ? wheel.z + 0.665 - (a - 0.5) * 0.301
          : j === 3
            ? 0.57 + a * 1.94
            : j === 4
              ? lip - 0.041 + 0.061 * Math.sin(13 * a)
              : lip + 0.205;
      const rise = (j === 0 ? wheel.rate : j >= 4 ? 0.51 : 0.88) * (0.76 + v * 2.1);
      const vx = j === 3 ? 0.825 : b - 0.5;
      const vz = j === 3 ? b - 0.5 : 0.42 + v * 0.631;
      aOrigin[idx * 4] = X;
      aOrigin[idx * 4 + 1] = Y;
      aOrigin[idx * 4 + 2] = Z;
      aOrigin[idx * 4 + 3] = rate;
      aVel[idx * 4] = size;
      aVel[idx * 4 + 1] = vx;
      aVel[idx * 4 + 2] = rise;
      aVel[idx * 4 + 3] = vz;
      aPhase[idx] = b;
      mesh.setMatrixAt(idx, identity);
      mesh.setColorAt(idx, color.setHex(sprayColors[i % 3]!));
      idx++;
    }
  }
  geo.setAttribute("aOrigin", new T.InstancedBufferAttribute(aOrigin, 4));
  geo.setAttribute("aVel", new T.InstancedBufferAttribute(aVel, 4));
  geo.setAttribute("aPhase", new T.InstancedBufferAttribute(aPhase, 1));
  mat.onBeforeCompile = (s) => {
    s.uniforms.uSprayTime = uSprayTime;
    s.vertexShader =
      `attribute vec4 aOrigin,aVel;\nattribute float aPhase;\nuniform float uSprayTime;\n` +
      s.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         float rise=aVel.z;
         float period=rise/4.9;
         float dt=mod(uSprayTime*aOrigin.w+aPhase,period);
         float sc=step(.87,aVel.x*sin(3.14159265*dt*4.9/rise))+1.;
         vec3 dropPos=vec3(
           aOrigin.x+dt*aVel.y,
           aOrigin.y+rise*dt-4.9*dt*dt,
           aOrigin.z+dt*aVel.w
         );
         dropPos=(floor(dropPos*${TEXELS_PER_METRE}.)+.5)*${step.toFixed(6)};
         transformed=transformed*sc+dropPos;`,
      );
  };
  mesh.instanceMatrix.setUsage(T.StaticDrawUsage);
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  k.air.add(mesh);
  k.motion.push(({ state }) => {
    uSprayTime.value = state.time;
  });
  k.onDispose(() => {
    k.air.remove(mesh);
    mesh.dispose();
    geo.dispose();
    mat.dispose();
  });
}
export function machines(k: Kit): Crystal {
  k.zone(20, () => {
    mill(k);
    timingComb(k);
  });
  spray(k);
  const crystal = crystalMaker(k);
  courtyards(k, crystal);
  k.zone(18, () => crystals(k, crystal));
  return crystal;
}
function crystals(k: Kit, crystal: Crystal) {
  function socket(x: number, y: number, z: number, size = 1) {
    k.box("slate", 0x375f62, x, y, z, 0.649 * size, 0.083, 0.649 * size);
    for (const s of pair) {
      k.box("slate", 0x92b8ad, x + 0.316 * s * size, y + 0.048, z, 0.069 * size, 0.138, 0.695 * size);
      k.box(
        "slate",
        0x92b8ad,
        x,
        y + 0.048,
        z + 0.316 * s * size,
        (2 * 0.316 - 0.069) * size,
        0.138,
        0.071 * size,
      );
    }
  }
  for (const [i, v] of sockets.entries()) {
    socket(v.x, -0.795, v.z);
    const c = crystal(v.x, v.y, v.z, v.gold ? "gold" : "blue", 0.43);
    const order = (arrivals as readonly number[]).indexOf(blockAt[i]!);
    const mapped = (addresses as readonly number[]).indexOf(blockAt[i]!);
    k.motion.push(({ state, study, propPatch, ambientTime }) => {
      let fall = 0;
      let size = state.crystals[i] ? 1 : 0;
      if (!study && propPatch?.crystalsLit && (propPatch.act === undefined || propPatch.act === 5)) {
        const blockId = blockAt[i]!;
        const isLit = propPatch.crystalsLit.includes(blockId);
        const animT = ambientTime ?? state.time;
        size = isLit ? 1.16 + 0.06 * Math.sin(animT * 5.2 + i) : 0.35;
        fall = isLit ? 0.14 + 0.04 * Math.sin(animT * 4.5 + i) : 0;
      } else if (study?.branch?.test === "paging" && study.branch.side && order >= 0) {
        // The drop ends exactly at the corresponding write. In flight
        // there is no addressable cell or underwater light source yet.
        const u = (study.branch.ms - order - 0.22) / 0.78;
        if (u > 0 && u < 1) {
          fall = 1 - u * u;
          size = Math.min(1, u * 5);
        }
      } else if (study?.act === 5 && state.crystals[i]) {
        const start =
          study.phase === 0 && order >= 0 ? (order + 1) / 8 : study.phase === 1 && mapped === 3 ? 0.69 : -1;
        if (start >= 0) fall = Math.max(0, 1 - (study.progress - start) * 9) ** 2;
      }
      c.position.y = v.y + fall * 0.86;
      c.scale.setScalar(Math.max(0.0001, size * 0.43));
    });
  }
  for (const [i, { x, z, scale }] of sideSockets.entries()) {
    socket(x, 0.443, z, scale);
    const external = crystal(x, 0.687, z, i ? "gold" : "blue", 0.307);
    // Reserve sockets beside the main pond remain dark in teaching demonstrations.
    const rail = k.pivot(x, 0.566, z);
    const half = scale * 0.316,
      strip = 0.034;
    for (const s of pair) {
      k.box(k.glow, 0x71f3cd, half * s, 0, 0, strip, 0.023, half * 2 + strip, 0, 0, 0, rail);
      k.box(k.glow, 0x71f3cd, 0, 0, half * s, half * 2 - strip, 0.023, strip, 0, 0, 0, rail);
    }
    rail.scale.setScalar(0.0001);
    external.scale.setScalar(0.0001);
  }
  for (let i = 0; i < 17; i++)
    k.zone(i < 10 ? "canal" : i < 16 ? "brook" : 20, () => {
      const c = crystal(0, 0, 0, i % 3 === 1 ? "gold" : "blue", 0.298);
      k.motion.push(({ state }) => {
        c.scale.setScalar(0.298);
        const t = state.time,
          h = -0.23 + Math.sin(t * 2.3 + i) * 0.026;
        if (i < 10)
          c.position.set(
            -15 + ((i * 1.67 + 1.2 + t * 0.81) % 16.65),
            h,
            1.55 + Math.sin(i * 4.21 + t * 0.81) * 0.335,
          );
        else if (i < 16) {
          const z = -0.4 + (((i - 10) * 2.356 + 0.885 + t * 0.78) % 14.136);
          c.position.set(eastBrook.section(z).x + 0.131 * Math.cos(i * 3 + t), h + brookHeight(z), z);
        } else c.position.set(-5.74, h, -1.11 + ((t * 0.78) % 1.39));
        c.rotation.y = 0.65 + Math.sin(t + i) * 0.175;
      });
    });
}
