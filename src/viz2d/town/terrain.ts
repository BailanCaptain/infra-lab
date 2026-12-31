import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { creekStones, ledges, rockAngles, rockRings, shelves } from "../../sim/town/fixtures";
import {
  type Bridge,
  bridgeHeight,
  bridgeSlabs,
  brookLevel,
  brookLip,
  crossings,
  eastBrook,
  hasRiser,
  headwater,
  islands,
  lockStream,
  lotusStream,
  lowerLevel,
  lowerLip,
  meadowHeight,
  oxbow,
  rimStones,
  type Stream,
  seeded,
  steppingStones,
  tarn,
  trailLamps,
  upperLevel,
  upperLip,
} from "../../sim/town/world";
import type { Kit, Paint } from "./scene";

const pair = [-1, 1];

// Bayer ranks stay fixed in world space. Resolve the four coverage steps
// with the colour pass's edge weights so a moving lens cannot alias the ranks.
export const orderedSplat = `
float rankAt(float coverage,vec2 grid){
 const float bayer[16]=float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
 ivec2 cell=ivec2(mod(floor(grid),4.));
 float threshold=(bayer[cell.x+4*cell.y]+.5)/16.;
 return floor(clamp(coverage,0.,1.)*3.+threshold)/3.;
}
vec4 splatRanks(float c,vec2 grid){
 // All sixteen thresholds give the same rank at either plateau.
 if(c<=0.)return vec4(0.);
 if(c>=1.)return vec4(1.);
 vec2 lo=floor(grid-.5);
 return vec4(rankAt(c,lo),rankAt(c,lo+vec2(1.,0.)),
             rankAt(c,lo+vec2(0.,1.)),rankAt(c,lo+1.));
}
float splatWeighted(float c,vec2 grid,vec2 w){
 // Keep the derivative-dependent interpolation outside the divergent
 // branch. Returning a scalar early changed neighbouring pixels on D3D11.
 vec4 r=splatRanks(c,grid);
 return mix(mix(r.x,r.y,w.x),mix(r.z,r.w,w.x),w.y);
}
float splat(float c,vec2 grid){
 return splatWeighted(c,grid,edgeWeight(grid-.5));
}`;
export const wood = 0xf4e2c8;
export const edges = 0xb2987d;
export function lantern(k: Kit, x: number, y: number, z: number, cafe = false) {
  k.cyl("brass", 0x5a3824, x, y + 0.038, z, 0.28, 0.07, 0.28);
  k.cyl(k.glow, 0xffdf89, x, y + 0.204, z, 0.212, 0.293, 0.212);
  for (const a of pair)
    for (const b of pair)
      k.cyl("brass", 0x63432e, x + a * 0.086, y + 0.21, z + b * 0.086, 0.027, 0.315, 0.027);
  k.cyl("brass", 0x805a36, x, y + 0.353, z, 0.29, 0.045, 0.29);
  k.orb("brass", 0x684836, x, y + 0.383, z, 0.256, 0.124, 0.256);
  k.add(k.ring, "brass", 0x775134, x, y + 0.49, z, 0.12, 0.12, 0.095);
  const light = new T.PointLight(0xffcc77, 0, cafe ? 6.8 : 2.45, 1.33);
  light.position.set(x, y + 0.51, z);
  k.lamps.push(light);
}
// Four equal bays use the same five post centres as the collision envelope.
// The millrace has pinned diagonals. The island walk hangs hemp ropes from
// hardwood bollards, with the sag measured from the chord between each pair.
function struts(k: Kit, b: Bridge, post: number, truss: boolean) {
  const length = post / 2;
  for (const side of pair) {
    const z = b.z + side * (b.width / 2 - 0.07);
    for (let i = 0; i < 4; i++) {
      const x = (i - 2) * length;
      const y = bridgeHeight(b, x);
      const rise = bridgeHeight(b, x + length) - y;
      const beam = (a: number, h: number, u: number, v: number, r: number, color: number) => {
        const dy = v - h + (u - a) * rise;
        const dx = (u - a) * length;
        k.box(
          truss ? "brassPlate" : "trim",
          color,
          b.x + x + ((a + u) * length) / 2,
          y + ((a + u) * rise + h + v) / 2,
          z,
          Math.hypot(dx, dy) + 0.014,
          r,
          r,
          0,
          0,
          Math.atan2(dy, dx),
        );
      };
      if (truss) {
        beam(0, 0.156, 0.5, 0.524, 0.071, 0xe19757);
        beam(0.5, 0.524, 1, 0.156, 0.071, 0xe19757);
        k.cyl(
          "brass",
          0xffde8e,
          b.x + x + length / 2,
          y + rise / 2 + 0.5,
          z,
          0.106,
          0.154,
          0.106,
          Math.PI / 2,
        );
      } else {
        const sag = (t: number) => length * 0.373 * t * (1 - t);
        for (const h of [0.312, 0.555]) {
          for (let j = 0; j < 5; j++) {
            const a = j / 5,
              u = (j + 1) / 5;
            beam(a, h - sag(a), u, h - sag(u), h > 0.4 ? 0.057 : 0.038, h > 0.4 ? 0xffe6ac : 0xc5a173);
          }
        }
      }
    }
  }
}

function masonry(k: Kit, b: Bridge, archVerts: { timber: number[]; stone: number[] }) {
  const n = bridgeSlabs(b),
    step = b.span / n;
  const style = b.style ?? (b.across ? "cedar" : "stone");
  const truss = style === "truss",
    rope = style === "rope",
    quay = style === "quay";
  const mat = quay ? "harborSlate" : b.across ? "cedar" : "slate";
  const deckTints = {
    rope: [0xefcea5, 0xffedc5, 0xfadab1, 0xeac59b],
    quay: [0xfff6df],
    truss: [0xf7ceaa],
    cedar: [0xfff2e3],
    stone: [0xfff6df, 0xf1e9d3, 0xe0e0cb],
  }[style];
  function coord(u: number, v: number) {
    return b.across ? ([b.x + u, b.z + v] as const) : ([b.x + v, b.z + u] as const);
  }
  const path = (d: number) => bridgeHeight(b, d);
  // Barrel vault with a parabolic crown and deep springers, merged across all bridges by tint.
  const verts = b.across ? archVerts.timber : archVerts.stone;
  for (let i = 0; i < n; i++) {
    const u = i * step - b.span / 2,
      v = u + step,
      m = u + step / 2,
      y = path(m);
    const slope = Math.atan2(path(v) - path(u), step);
    const c = deckTints[i % deckTints.length]!;
    const block = (off: number, Y: number, width: number, h: number, col: number, style: Paint = mat) => {
      const [x, z] = coord(m, off);
      k.box(
        style,
        col,
        x,
        Y,
        z,
        b.across ? step / Math.cos(slope) : width,
        h,
        b.across ? width : step / Math.cos(slope),
        b.across ? 0 : -slope,
        0,
        b.across ? slope : 0,
      );
    };
    if (quay) {
      for (const side of pair) block((side * b.width) / 4, y - 0.073, b.width / 2 - 0.004, 0.146, c);
    } else if (b.across) block(0, y - 0.073, b.width, 0.146, c);
    else {
      const count = i % 2 === 0 ? 3 : 4;
      for (let j = 0; j < count; j++) {
        const base = 1.83 / count;
        block((j - (count - 1) * 0.5) * base, y - 0.076, base - 0.005, 0.152, c);
      }
      // A short riser at each springing leaves the crown walkable.
      if (hasRiser(b, i)) block(0, y - 0.026, 1.783, 0.075, 0xf0edde);
    }
    const archY = (d: number) => path(d) - 0.265 - 0.63 * ((d * 2) / b.span) ** 4;
    for (const s of pair) {
      const offset = s * (b.width / 2 - 0.07);
      if (!b.across) {
        block(offset, y + 0.065, 0.205, 0.29, c);
        block(offset, y + 0.215, 0.22, 0.078, 0xfff8e6);
      } else if (quay) {
        block(offset, y + 0.105, 0.154, 0.242, 0xfff2d7);
        block(offset, y + 0.273, 0.169, 0.106, 0xfff4c5, "flagstone");
        block(offset, y + 0.511, 0.061, 0.062, 0xffcd77, "brass");
      } else if (truss) {
        block(offset, y + 0.54, 0.132, 0.093, 0xda7849, "copperTile");
        block(offset, y + 0.102, 0.115, 0.133, 0xb76443, "copperTile");
      } else if (rope) {
        block(offset, y + 0.014, 0.078, 0.086, 0x8f674c, "trim");
        block(offset * 0.82, y + 0.003, 0.041, 0.018, 0xa4825e, "brass");
      } else {
        block(offset, y + 0.5, 0.112, 0.11, 0xf3dfbd, "trim");
        block(offset, y + 0.197, 0.077, 0.074, 0xc6b099, "trim");
      }
      if (i === 0 || i === n - 1 || (b.across && i % 5 === 0)) {
        const [x, z] = coord(m, offset);
        const r = b.across ? 0.147 : 0.273;
        if (rope) {
          k.cyl("trim", 0xad7d59, x, y + 0.232, z, 0.151, 0.731, 0.151);
          for (const h of [0.299, 0.541, 0.566]) k.cyl("trim", 0xffdfa6, x, y + h, z, 0.173, 0.022, 0.173);
        } else k.box(truss ? "brassPlate" : mat, truss ? 0x975235 : c, x, y + 0.25, z, r, 0.68, r);
        k.box(
          quay || truss || rope ? "brass" : mat,
          quay || truss || rope ? 0xffcd78 : c,
          x,
          y + 0.617,
          z,
          r * 1.18,
          0.089,
          r * 1.18,
        );
      }
      const [x, z] = coord(m, offset);
      k.box(
        mat,
        b.across ? edges : 0xc5c4ad,
        x,
        (archY(m) + y - 0.1) / 2,
        z,
        b.across ? step : 0.21,
        y - 0.08 - archY(m),
        b.across ? 0.21 : step,
        b.across ? 0 : -slope,
        0,
        b.across ? slope : 0,
      );
    }
    const pt = (a: number, f: number, top = false) => {
      const [x, z] = coord(a, f * b.width * 0.46);
      return [x, top ? path(a) - 0.095 : archY(a), z];
    };
    const quad = (a: number[], b: number[], c: number[], d: number[]) => {
      verts.push(...a, ...b, ...c, ...a, ...c, ...d, ...a, ...c, ...b, ...a, ...d, ...c);
    };
    quad(pt(u, -1), pt(u, 1), pt(v, 1), pt(v, -1));
    for (const f of pair) quad(pt(u, f), pt(u, f, true), pt(v, f, true), pt(v, f));
  }
  // Mount precisely on a cap of the back rail. At the foot of a
  // descending arch the front lantern would overlap the approach.
  const post = (b.span - step) / 2;
  if (rope || truss) struts(k, b, post, truss);
  const [x, z] = coord(post, 0.07 - b.width / 2);
  lantern(k, x, path(post) + 0.6615, z);
}
export function sampleStreamRows(
  course: Stream,
  north: number,
  south: number,
  basePerMetre: number,
  maxSagM = 0.012,
): number[] {
  const span = Math.max(0, south - north);
  if (span <= 1e-6) return [north, south];
  const baseSteps = Math.max(2, Math.ceil(span * basePerMetre));
  const out: number[] = [north];
  const subdivide = (z0: number, z1: number, depth: number) => {
    const mid = 0.5 * (z0 + z1);
    if (depth < 3 && z1 - z0 > 0.03) {
      const s0 = course.section(z0);
      const s1 = course.section(z1);
      const sm = course.section(mid);
      const sagL = Math.abs(sm.left - 0.5 * (s0.left + s1.left));
      const sagR = Math.abs(sm.right - 0.5 * (s0.right + s1.right));
      if (Math.max(sagL, sagR) > maxSagM) {
        subdivide(z0, mid, depth + 1);
        subdivide(mid, z1, depth + 1);
        return;
      }
    }
    out.push(z1);
  };
  for (let i = 0; i < baseSteps; i++) {
    subdivide(north + (span * i) / baseSteps, north + (span * (i + 1)) / baseSteps, 0);
  }
  return out;
}

export function terrain(k: Kit) {
  const r = seeded(124);
  const meadowGeos: T.BufferGeometry[] = [];
  const pebbleGeos: T.BufferGeometry[] = [];
  const wallGeos: T.BufferGeometry[] = [];
  // Each patch ends at the actual stream edge. A dry north-east slope
  // replaces the former straight trench, including its invisible collider.
  function slope(
    n: number,
    s: number,
    left: (z: number) => number,
    right: (z: number) => number,
    grass = true,
    level = 0,
    islet = false,
    zSamples?: readonly number[],
  ) {
    const rows = zSamples ? zSamples.length - 1 : Math.max(2, Math.ceil((s - n) * 5)),
      cols = grass ? 22 : 4;
    const shape = new T.PlaneGeometry(1, 1, cols, rows),
      pos = shape.getAttribute("position");
    for (let i = 0; i <= rows; i++) {
      const z = zSamples ? zSamples[i]! : n + ((s - n) * i) / rows,
        a = left(z),
        b = right(z);
      for (let j = 0; j <= cols; j++) {
        const x = a + ((b - a) * j) / cols;
        let y = grass ? meadowHeight(x, z) : level;
        if (islet) {
          const inset = Math.min(x - a, b - x, z - n, s - z);
          y *= T.MathUtils.smoothstep(inset, 0, 0.41);
        }
        pos.setXYZ(i * (cols + 1) + j, x, y, z);
      }
    }
    shape.computeVertexNormals();
    if (grass) meadowGeos.push(shape);
    else pebbleGeos.push(shape);
  }
  function banks(stream: Stream, start: number, end: number, island = false) {
    const { section } = stream;
    const north = Math.max(-16, stream.north),
      south = Math.min(20, stream.south);
    const zSamples = sampleStreamRows(stream, north, south, 5);
    if (island)
      slope(
        north,
        south,
        (z) => section(z).left,
        (z) => section(z).right,
        true,
        0,
        true,
        zSamples,
      );
    else {
      slope(
        north,
        south,
        () => start,
        (z) => section(z).left,
        true,
        0,
        false,
        zSamples,
      );
      slope(
        north,
        south,
        (z) => section(z).right,
        () => end,
        true,
        0,
        false,
        zSamples,
      );
    }
    // Close the earth below the grass. Make the crests overlap the
    // riverbed rather than leaving thin gaps where the camera sees under a bend.
    for (const side of pair) {
      const n = zSamples.length - 1;
      const wall = new T.PlaneGeometry(1, 1, 1, n),
        pos = wall.getAttribute("position");
      for (let i = 0; i <= n; i++) {
        const z = zSamples[i]!;
        const { x, r } = section(z),
          edge = x + r * side;
        const a = 2 * i + ((side === 1) !== island ? 1 : 0);
        pos.setXYZ(a, edge, island ? 0 : meadowHeight(edge, z), z);
        pos.setXYZ(a ^ 1, edge - side * 0.042, -0.897, z);
      }
      wall.computeVertexNormals();
      wallGeos.push(wall);
    }
  }
  banks(headwater, -12.95, 1.87);
  banks(lockStream, -24, -12.95);
  banks(lotusStream, -24, -12.95);
  for (const island of islands) banks(island, 0, 0, true);
  banks(eastBrook, 6.9, 24);
  slope(
    -16,
    -0.54,
    () => 1.87,
    () => 6.9,
  );
  banks(tarn, 6.9, 24);
  slope(
    tarn.south,
    eastBrook.north,
    () => 6.9,
    () => 24,
  );
  slope(
    2.59,
    oxbow.north,
    () => -12.95,
    () => 1.87,
  );
  banks(oxbow, -12.95, 1.87);
  slope(
    oxbow.south,
    20,
    () => -12.95,
    () => 1.87,
  );
  slope(
    4.08,
    20,
    () => 1.87,
    () => 6.9,
  );
  function bed(stream: Stream, n: number, s: number, y: number) {
    slope(
      Math.max(-16, n),
      Math.min(20, s),
      (z) => stream.section(z).left - 0.055,
      (z) => stream.section(z).right + 0.055,
      false,
      y,
    );
  }
  bed(lockStream, lockStream.north, 0.52, -0.517);
  bed(lotusStream, 2.59, lotusStream.south, -0.386);
  bed(headwater, headwater.north, upperLip - 0.01, upperLevel - 0.425);
  bed(headwater, upperLip - 0.16, lowerLip - 0.014, lowerLevel - 0.463);
  bed(headwater, lowerLip - 0.17, 0.52, -0.546);
  bed(tarn, tarn.north, tarn.south, -0.822);
  bed(oxbow, oxbow.north, oxbow.south, -0.428);
  bed(eastBrook, eastBrook.north, brookLip, -0.474);
  bed(eastBrook, brookLip - 0.17, eastBrook.south, brookLevel - 0.424);
  const mergeGroup = (geos: T.BufferGeometry[], paint: Paint, tint: number) => {
    if (!geos.length) return;
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    if (geos.length > 1) for (const g of geos) g.dispose();
    if (merged) k.add(merged, paint, tint, 0, 0, 0, 1, 1, 1);
  };
  mergeGroup(meadowGeos, "meadow", 0xf5ffd9);
  mergeGroup(pebbleGeos, "pebble", 0xd0ede7);
  mergeGroup(wallGeos, "rock", 0x9aafa1);
  k.add(k.square, "pebble", 0xc9efeb, 0, -0.936, 2, 48, 0.19, 36);
  k.add(k.square, "pebble", 0xd4f5ed, -11.08, -0.728, 1.55, 25.86, 0.16, 2.1);
  function bank(
    x: number,
    z: number,
    end: number,
    vertical = false,
    cap = 0.33,
    joints: { start?: number; end?: number } = {},
  ) {
    const start = vertical ? z : x;
    for (let d = start; d < end; ) {
      const a = Math.min(end - d, 0.51 + r() * 0.41);
      const block = (y: number, h: number, w: number, c: number) => {
        // East-west courses run through each corner. Butt the returns
        // against their inside faces without changing the seeded stone cuts.
        const inset = (vertical ? w : -w) / 2;
        const lo = joints.start === undefined ? start : joints.start + inset;
        const hi = joints.end === undefined ? end : joints.end - inset;
        const from = d === start ? lo : Math.max(lo, d);
        const to = a === end - d ? hi : Math.min(hi, d + a);
        const length = to - from - 0.007;
        if (length <= 0) return;
        const mid = (from + to) / 2;
        k.box(
          "slate",
          c,
          vertical ? x : mid,
          y,
          vertical ? mid : z,
          vertical ? w : length,
          h,
          vertical ? length : w,
        );
      };
      block(-0.38, 0.92, 0.244, 0x8daaaa);
      block(0.075, 0.19, 0.259, 0xaab5aa);
      block(
        (cap + 0.153) / 2,
        cap - 0.153,
        0.291,
        [0xe3e1cf, 0xd7d7c6, 0xf8eed7, 0xdbdac8][Math.floor(r() * 4)]!,
      );
      d += a;
    }
  }
  bank(-24, 0.46, -19.63);
  bank(-15.73, 0.46, -6.58, false, 0.33, { end: -6.68 });
  bank(-4.66, 0.46, 2.03, false, 0.33, { start: -4.54, end: 1.87 });
  bank(-24, 2.65, -21.18);
  bank(-16.36, 2.65, 2.03, false, 0.33, { end: 1.87 });
  for (const x of [-6.68, -4.54]) bank(x, -1.789, 0.43, true, 0.33, { end: 0.46 });
  // Low weathered coping follows the tangent of the S bend, yielding to
  // exposed roots, reeds and stepping rocks below the small sill.
  for (const side of pair) {
    for (let z = eastBrook.north; z < 9.5; ) {
      const v = z + (z < 0.34 ? 0.124 + r() * 0.045 : 0.244 + r() * 0.226);
      const bankX = (a: number) => {
        const line = eastBrook.section(a);
        return line.x + side * (line.r + 0.016);
      };
      const a = bankX(z),
        b = bankX(v),
        len = Math.hypot(b - a, v - z);
      if (z < 5.89 || r() > 0.54) {
        const y = 0.241 + r() * 0.039;
        k.box(
          "slate",
          0x95b4a9,
          (a + b) / 2,
          -0.304,
          (v + z) / 2,
          0.152,
          0.906,
          len + 0.01,
          0,
          Math.atan2(b - a, v - z),
        );
        k.box(
          "slate",
          r() > 0.55 ? 0xe1e3cb : 0xdad7bd,
          (a + b) / 2,
          y - 0.081,
          (v + z) / 2,
          0.178,
          0.169,
          len + 0.005,
          0,
          Math.atan2(b - a, v - z),
        );
      }
      z = v;
    }
  }
  const corners = { start: 1.87, end: 6.9 };
  bank(1.87, -0.53, 6.91, false, 0.446, corners);
  bank(1.87, 4.08, 6.91, false, 0.446, corners);
  bank(6.9, -0.53, 4.08, true, 0.446, { start: -0.53, end: 4.08 });
  bank(1.87, -0.53, 0.51, true, 0.446, { start: -0.53, end: 0.46 });
  bank(1.87, 2.6, 4.08, true, 0.446, { start: 2.65, end: 4.08 });
  k.box("stone", 0x84a5a0, 1.604, -0.281, 1.55, 0.196, 0.503, 2.07);
  const archVerts = { timber: [] as number[], stone: [] as number[] };
  for (const b of crossings) masonry(k, b, archVerts);
  if (archVerts.timber.length || archVerts.stone.length) {
    for (const [verts, color] of [
      [archVerts.timber, 0x673f2a],
      [archVerts.stone, 0x7e7d6b],
    ] as const) {
      if (!verts.length) continue;
      const arch = new T.BufferGeometry();
      arch.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
      arch.computeVertexNormals();
      k.add(arch, "plain", color, 0, 0, 0, 1, 1, 1);
    }
  }
  gorge(k);
  for (const [x, z] of trailLamps) lantern(k, x, meadowHeight(x, z), z);
  const stones = [
    k.outcropPool("flat:0", () => outcrop(851, true)),
    k.outcropPool("flat:1", () => outcrop(853, true)),
  ];
  let i = 0;
  for (const p of steppingStones()) {
    k.add(
      stones[i++ % stones.length]!,
      "flagstone",
      [0xfef6dc, 0xf5efdd, 0xfffcec][p.tint]!,
      p.x,
      meadowHeight(p.x, p.z) - 0.029,
      p.z,
      p.w,
      0.041,
      p.d,
      0,
      p.angle,
      0,
    );
  }
}

// Clockwise viewed from above. Each ring describes the fault line at a
// different height. Separate triangles keep the cut faces and bevels distinct.
export function outcrop(seed: number, flat = false, cobble = false) {
  const geometry = new T.BufferGeometry(),
    verts: number[] = [],
    uv: number[] = [];
  const tiers = rockRings(seed, flat, cobble).map((ring) => ring.map(([x, y, z]) => new T.Vector3(x, y, z)));
  const n = tiers[0]!.length;
  function tri(a: T.Vector3, b: T.Vector3, c: T.Vector3) {
    for (const p of [a, b, c]) {
      verts.push(p.x, p.y, p.z);
      uv.push(p.x + 0.5, 0.5 - p.z + p.y * 0.12);
    }
  }
  const top = tiers[tiers.length - 1]!,
    mid = new T.Vector3(0, flat ? 1 : 0.982, 0);
  for (let j = 0; j < n; j++) {
    const u = (j + 1) % n;
    tri(mid, top[u]!, top[j]!);
    for (let l = 1; l < tiers.length; l++) {
      const a = tiers[l - 1]!,
        b = tiers[l]!;
      tri(a[j]!, b[j]!, b[u]!);
      tri(a[j]!, b[u]!, a[u]!);
    }
  }
  geometry.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return geometry;
}
// Follow the waterline by arc length, including the transverse lip of the inlet.
// Use a separate seed so the existing gorge and its shadows stay unchanged.
function isletBanks(k: Kit) {
  const random = seeded(817),
    stones = [k.outcropPool("cobble:0", () => outcrop(81, false, true))];
  let index = 0;
  function edge(x: number, z: number, angle: number) {
    const length = 0.25 + random() * 0.31,
      width = 0.23 + random() * 0.16,
      top = 0.092 + random() * 0.147;
    k.add(
      stones[index++ % stones.length]!,
      "rock",
      index % 3 ? 0xf3ebd3 : 0xcad7c4,
      x,
      -0.151,
      z,
      width,
      top + 0.151,
      length,
      0,
      angle + (random() - 0.5) * 0.6,
    );
    if (random() < 0.37) {
      const size = 0.29 + random() * 0.31;
      k.add(
        k.plane,
        index % 3 ? "grass" : "fern",
        0xe3ffbb,
        x,
        top + 0.21 * size,
        z,
        size,
        size * 0.83,
        1,
        -0.75,
        random() - 0.5,
      );
    }
    return length * (0.65 + random() * 0.32);
  }
  for (const { north, south, section } of islands) {
    for (const sign of pair) {
      const bank = (z: number) => {
        const s = section(z);
        return s.x + sign * s.r;
      };
      for (let z = north; z < south; ) {
        const slope = (bank(z + 0.03) - bank(z - 0.03)) / 0.06;
        const step = edge(bank(z) - sign * random() * 0.112, z, Math.atan(slope));
        z += step / Math.hypot(1, slope);
      }
    }
    const { left, right } = section(north);
    for (let x = left + 0.22; x < right - 0.1; ) x += edge(x, north + random() * 0.104, Math.PI / 2);
  }
}
function gorge(k: Kit) {
  k.zone(21, () => isletBanks(k));
  const forms = [k.outcropPool("rock:0", () => outcrop(71)), k.outcropPool("rock:1", () => outcrop(73))];
  const shore = seeded(381);
  for (const [i, { x, z, w, h, d, high }] of rimStones.entries()) {
    const side = (high ? tarn : oxbow).section(z).x > x ? 1 : -1;
    const bed = high ? -0.84 : -0.46;
    k.add(
      forms[i % forms.length]!,
      "rock",
      high && i % 3 ? 0xd9dcd0 : 0xf3e5cf,
      x,
      bed,
      z,
      w,
      h - bed,
      d,
      0,
      shore() - 0.5,
    );
    if (h > 0.264 && shore() < 0.66) {
      const width = Math.min(w, 0.795) * (0.73 + shore() * 0.53);
      k.add(
        k.plane,
        high ? "fern" : i % 3 === 0 ? "flower" : "grass",
        high ? 0xc8edb3 : 0xfff7ce,
        x,
        h + width * 0.24,
        z,
        width,
        width * 0.93,
        width,
        -0.86,
        shore() * 0.67 - 0.33,
      );
    }
    if (shore() < (high ? 0.13 : 0.32)) {
      const width = 0.39 + shore() * 0.41;
      const a = x + side * (0.64 * w + 0.43 + shore() * 0.6);
      if ((high ? tarn : oxbow).contains(a, z, -width * 0.36))
        k.add(k.plane, "lily", 0xfff2d9, a, 0.068, z, width, width * 0.72, 1, -1.16, shore() * 0.98 - 0.49);
    }
  }
  let idx = 0;
  function crag(x: number, z: number, w: number, d: number, h: number, floor = 0.086) {
    const j = idx++;
    k.add(
      forms[j % forms.length]!,
      "rock",
      [0xd9d5c6, 0xf0e7d5, 0xe3e4d9, 0xd4d7cb, 0xf5edd8][j % 5]!,
      x,
      floor,
      z,
      w,
      h - floor,
      d,
      0,
      rockAngles[j]!,
    );
  }
  // Lower terraces break up the tidal banks and both tips of the lotus islets.
  for (const [x, z, w, d, h] of creekStones) {
    crag(x, z, w, d, h, -0.49);
    const side = idx % 3 === 0 ? -1 : 1;
    k.add(
      k.plane,
      idx % 4 === 0 ? "flower" : idx % 3 ? "fern" : "grass",
      0xe6ffc8,
      x + side * w * 0.346,
      h + 0.066,
      z + d * (idx % 2 ? 0.209 : -0.12),
      0.368 + 0.047 * (idx % 4),
      0.342 + 0.036 * (idx % 3),
      1,
      -0.78,
      side * 0.29,
    );
  }
  // Broad, low shelves leave the source visible between the trees.
  // The face nearest the current gets a few small loose stones and ferns.
  for (const [z, side, w, d, top] of shelves) {
    const line = headwater.section(z);
    const x = line.x + side * (line.r + w * 0.357);
    crag(x, z, w, d, top, -0.51);
    if (z < -2.47) {
      const f = side === 1 ? 0.74 : 0.91;
      k.add(
        k.plane,
        "fern",
        0xefffbc,
        x + side * w * 0.241,
        top + 0.181,
        z - 0.061,
        f,
        f * 0.822,
        1,
        -0.843,
        side * 0.36,
      );
      k.add(k.plane, "grass", 0xecffbc, x + side * 0.116, top + 0.075, z + 0.12, 0.496, 0.37, 1, -0.71);
    }
  }
  for (const [x, z, w, d, h, base] of ledges) crag(x, z, w, d, h, base);
  for (const [x, z] of [
    [-8.65, -3.72],
    [-10.38, -1.751],
    [-9.551, -1.47],
    [-8.258, -1.718],
    [-11.124, -0.877],
    [-10.5, -2.86],
    [-3.68, -4.4],
    [-2.685, -3.683],
  ] as const) {
    const h = meadowHeight(x, z);
    k.add(k.plane, "fern", 0xd9eea1, x, h + 0.63, z, 1.343, 1.09, 1, -0.684);
  }
}
