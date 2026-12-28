import * as T from "three";
import { dryBank, levels } from "../../sim/town/park";
import { dinghies, plankRise, quays, runners } from "../../sim/town/wharf";
import { type Kit, pair } from "./scene";
import { lantern } from "./terrain";

const sea = levels.bay,
  deck = sea + dryBank + plankRise;

// The leech and foot of each sail are pulled taut. The middle bows into
// the sea breeze. Use the same lit vertex colours for both sides of the cloth.
function sails() {
  const points: number[] = [],
    colors: number[] = [],
    faces: number[] = [];
  for (const side of pair) {
    const raised = side === 1 ? 0.23 : 0;
    const start = points.length / 3;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      for (let j = 0; j <= 12; j++) {
        const u = j / 12;
        const bow = Math.sin(u * Math.PI);
        const abeam = 0.069 + u * (side === 1 ? 1.11 : 1.27) * (1 - t * 0.988);
        const peak = side === 1 ? 2.59 : 2.878;
        const foot = 0.71 + raised + u * 0.145 + 0.068 * bow;
        points.push(
          0.118 + side * abeam,
          foot * (1 - t) + peak * t,
          0.25 * bow * (1 - t) * (0.8 + 0.2 * Math.cos(t * Math.PI * 6)) + 0.19 * side * u * (1 - t),
        );
        const c = new T.Color(i === 0 || i === 9 ? 0xf3c591 : 0xfff6d3);
        c.multiplyScalar(1 - (0.12 * bow + 0.035 * Number(i % 2 === 1)));
        colors.push(c.r, c.g, c.b);
        if (i && j) {
          const a = start + i * 13 + j;
          faces.push(a - 14, a - 1, a, a - 14, a, a - 13);
        }
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  return geo;
}

function rigging(k: Kit) {
  const cloth = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true });
  cloth.customProgramCacheKey = () => "town-sail-v1";
  cloth.onBeforeCompile = (shader) => {
    shader.uniforms.dusk = k.env.dusk;
    shader.fragmentShader = `uniform float dusk;\n${shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
     // Transmitted sunlight differentiates the panels from solid timber.
     outgoingLight+=diffuseColor.rgb*mix(vec3(.281,.244,.173),vec3(.021,.043,.094),dusk);
     #include <opaque_fragment>`,
    )}`;
  };
  const canvas = sails();
  for (const { x, z, yaw, scale } of dinghies) {
    const hull = k.pivot(x, sea, z);
    hull.scale.setScalar(scale);
    const beam = (u: number) => 0.444 * (1 - 0.66 * u ** 2 - 0.279 * u ** 4);
    const sheer = (u: number) => 0.298 + 0.164 * u ** 4;
    const amber = 0xf8ce83;
    for (let i = 0; i < 16; i++) {
      const left = i / 8 - 1,
        right = left + 0.125,
        u = left + 0.0625,
        station = u * 1.51;
      const w = beam(u);
      k.box("cedar", 0xb57c53, station, 0.018, 0, 0.206, 0.336, w * 1.91, 0, 0, 0, hull);
      k.box("cedar", 0xe5bf99, station, 0.157, 0, 0.183, 0.089, w * 1.89, 0, 0, 0, hull);
      for (const s of pair) {
        const a = beam(left) * s,
          b = beam(right) * s,
          len = Math.hypot(0.19, a - b);
        const angle = Math.atan2(a - b, 0.19);
        k.box(
          "trim",
          0xb57b52,
          station,
          0.117,
          s * w,
          len + 0.016,
          sheer(u) + 0.224,
          0.077,
          0,
          angle,
          0,
          hull,
        );
        k.box(
          "trim",
          0xffdea0,
          station,
          0.106 + sheer(u) * 0.5,
          s * w,
          len + 0.012,
          0.055,
          0.102,
          0,
          angle,
          0,
          hull,
        );
        k.box("brass", 0xd89454, station, 0.119, s * w, len + 0.016, 0.029, 0.087, 0, angle, 0, hull);
      }
    }
    for (const a of [-0.78, 0, 0.78])
      k.box("cedar", 0xc3956c, a, 0.249, 0, 0.176, 0.078, beam(a / 1.51) * 2, 0, 0, 0, hull);
    k.cyl("trim", 0xa87857, 0.118, 1.684, 0, 0.064, 2.98, 0.064, 0, 0, 0, hull);
    k.orb("brass", amber, 0.118, 3.162, 0, 0.109, 0.112, 0.109, 0, 0, 0, hull);
    k.add(canvas, cloth, 0xffffff, 0, 0, 0, 1, 1, 1, 0, 0, 0, hull);
    k.rod("trim", 0x8e6445, 0.118, 0.724, 0, -1.207, 0.839, -0.196, 0.046, hull);
    for (const side of pair) {
      k.rod("plain", 0xd1aa75, 0.118, 2.982, 0, side * 1.44, 0.379, 0, 0.014, hull);
      k.box("trim", 0xab7750, 1.44 * side, 0.28, 0, 0.088, 0.315, 0.173, 0, 0, 0, hull);
    }
    k.box("plain", 0xd7523f, -0.097, 3.085, 0, 0.428, 0.112, 0.024, 0, 0.18, 0.058, hull);
    for (const u of [-0.557, 0.493]) {
      for (const r of [0.073, 0.138, 0.194])
        k.add(k.ring, "plain", 0xe7c083, u, 0.214, 0.084, r, r, 0.255, -Math.PI / 2, 0, 0, hull);
    }
    // Mooring rope between the bollard and the bow. Follow the roll
    // without stretching the hull or moving its point of attachment on land.
    const a = x < 0 ? -5.24 : 25.52,
      b = x < 0 ? 34.36 : 36.753;
    const tether = k.pivot(a, deck + 0.178, b);
    const toBow = new T.Vector3(),
      up = new T.Vector3(0, 1, 0);
    k.cyl("plain", 0xe3c08a, 0, 0.5, 0, 0.027, 1, 0.027, 0, 0, 0, tether);
    k.motion.push(({ state }) => {
      const wave = state.time * 1.368 + z;
      hull.rotation.set(
        0.039 * Math.sin(wave),
        yaw + 0.024 * Math.cos(wave * 0.56),
        0.028 * Math.sin(0.81 * wave),
        "YXZ",
      );
      hull.position.y = sea + 0.031 * Math.cos(wave);
      toBow
        .set(x < 0 ? 1.44 : -1.44, 0.363, 0)
        .multiplyScalar(scale)
        .applyQuaternion(hull.quaternion)
        .add(hull.position)
        .sub(tether.position);
      tether.scale.y = toBow.length();
      tether.quaternion.setFromUnitVectors(up, toBow.normalize());
    });
  }
}

export function moorings(k: Kit) {
  for (const [a, b, c, d] of quays) {
    const across = c - a > d - b;
    const span = across ? c - a : d - b;
    const n = Math.round(span / 0.193),
      step = span / n;
    for (let i = 0; i < n; i++) {
      const mid = step * (i + 0.5);
      k.box(
        "cedar",
        i % 3 === 2 ? 0xe1cfae : 0xf7debb,
        across ? a + mid : (a + c) / 2,
        deck - 0.066,
        across ? (b + d) / 2 : b + mid,
        across ? step - 0.004 : c - a,
        0.132,
        across ? d - b : step - 0.004,
      );
    }
  }
  const posts = new Set<string>();
  for (const [a, b, c, d, n, high] of runners) {
    const mid = (a + c) / 2,
      z = (b + d) / 2;
    for (const y of high ? [-0.127, 0.125, 0.436] : [-0.127, 0.041]) {
      const w = y < 0 ? 0.142 : 0.087;
      k.box(
        "trim",
        y < 0.19 ? 0xae7b51 : 0xecbb86,
        mid,
        deck + y,
        z,
        c - a + w,
        y < 0 ? 0.172 : 0.085,
        d - b + w,
      );
    }
    for (let i = 0; i <= n; i++) {
      const x = a + ((c - a) * i) / n,
        z = b + ((d - b) * i) / n;
      const key = `${x.toFixed(2)}:${z.toFixed(2)}`;
      if (posts.has(key)) continue;
      posts.add(key);
      const lamp =
        (i === 0 && x === a && b === 30.91) || (x < 19 && i === n) || (a > 0 && i === n && d > 37.5);
      const top = deck + (high || lamp ? 0.539 : 0.279);
      const h = top - sea + 1.63;
      k.box("trim", 0xb78658, x, top - h / 2, z, 0.16, h, 0.16);
      k.box("brass", 0xae753c, x, top - 0.083, z, 0.166, 0.073, 0.166);
      k.box("trim", 0xffdb9b, x, top, z, 0.182, 0.057, 0.182);
      if (lamp) lantern(k, x, top + 0.024, z);
    }
  }
  rigging(k);
}
