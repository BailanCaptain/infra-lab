import { type Bone, Vector3 } from "three";
import type { Study } from "../../sim/town/demonstration";
import type { Plot } from "../../sim/town/park";
import type { Frame } from "./canvas2d";
import type { Place } from "./crafts";
import { footing } from "./foundations";
import { benchHeight } from "./mechanisms";
import type { Part } from "./relief";
import { type Kit, type Paint, pair, pi } from "./scene";
import { lantern } from "./terrain";
import type { Craft } from "./texels";

export const bronze = 0xd99848,
  gold = 0xffd780,
  jade = 0x68eee1,
  amber = 0xffc16b,
  coral = 0xff9173,
  indigo = 0x385068,
  cream = 0xffefd5,
  wood = 0xeccbad;
export const colors = [jade, amber, coral, 0x85c7ff] as const;
export const tau = 2 * pi;
export const cycle = (p: number) => p - Math.floor(p);
export const sine = (p: number) => 0.5 + 0.5 * Math.sin(p * tau);
export const select = (n: number, p: number) => Math.min(n - 1, Math.floor(p * n));

import { actOf, districtPhase } from "../../sim/town/equipment";

// All mechanisms in an act see the same study clock. Curious visitors in
// other parts of the park still see that district's ordinary work cycle.
type Motion = (p: number, study: Study | undefined, frame: Frame) => void;
export class Device {
  private movements: Motion[] = [];
  readonly act: number;
  readonly x: number;
  readonly z: number;
  y: number;
  constructor(
    readonly k: Kit,
    readonly plot: Plot,
    private place: Place,
  ) {
    this.act = actOf(plot.n);
    this.x = plot.x;
    this.z = plot.z;
    this.y = plot.y;
    k.motion.push((f) => {
      const s = f.study?.act === this.act ? f.study : undefined;
      const p = s?.progress ?? districtPhase(this.act, f.state.time);
      for (const move of this.movements) move(p, s, f);
    });
  }
  animate(fn: Motion) {
    this.movements.push(fn);
  }
  tile(
    kind: Paint,
    tint: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    this.k.box(kind, tint, this.x + x, this.y + y, this.z + z, w, h, d, rx, ry, rz);
  }
  disk(
    kind: Paint,
    tint: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d = w,
    rx = 0,
    ry = 0,
  ) {
    this.k.cyl(kind, tint, this.x + x, this.y + y, this.z + z, w, h, d, rx, ry);
  }
  pipe(
    kind: Paint,
    tint: number,
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    w: number,
    d: number,
  ) {
    this.k.rod(kind, tint, this.x + x, this.y + y, this.z + z, this.x + u, this.y + v, this.z + w, d);
  }
  art(name: Craft, x: number, y: number, z: number, scale = 1, move?: Bone, part?: Part) {
    if (move) this.place(name, x, y, z, scale, move, part);
    else this.place(name, this.x + x, this.y + y, this.z + z, scale, undefined, part);
  }
  joint(x: number, y: number, z: number) {
    return this.k.pivot(this.x + x, this.y + y, this.z + z);
  }
  light(x: number, y: number, z: number) {
    lantern(this.k, this.x + x, this.y + y, this.z + z);
  }
  base(shape: "wood" | "quay" | "forge" | "round" | "slate" = "wood") {
    this.y = benchHeight(this.plot);
    footing(this, shape);
  }
  // A recessed stream bed with two damp beams and a narrow specular rim.
  trough(x: number, y: number, z: number, w: number, d: number, along = false) {
    const rim = 0.091;
    this.tile("trim", 0x987455, x, y + 0.084, z, w, 0.163, d);
    this.tile("sluice", 0x2eacb9, x, y + 0.177, z, w - 0.047, 0.042, d - 0.047);
    for (const sign of pair) {
      const u = along ? x + sign * (w - rim) * 0.5 : x;
      const v = along ? z : z + sign * (d - rim) * 0.5;
      this.tile("trim", 0xc89563, u, y + 0.156, v, along ? rim : w, 0.309, along ? d : rim);
      this.tile("brass", bronze, u, y + 0.313, v, along ? rim : w, 0.023, along ? d : rim);
      for (const end of pair)
        this.disk(
          "brass",
          gold,
          along ? u : x + end * (w * 0.5 - 0.065),
          y + 0.335,
          along ? z + end * (d * 0.5 - 0.065) : v,
          0.058,
          0.029,
        );
    }
  }
  // Flanged bearings and a projecting shaft keep the water wheel attached
  // to the supporting frame even in a foreground view.
  bearing(x: number, y: number, z: number, length: number, width = 0.239) {
    this.disk("brass", bronze, x, y, z + length * 0.5, 0.102, length, 0.102, pi / 2);
    for (const s of [0, 1]) {
      this.disk("brass", s ? gold : bronze, x, y, z + length * s, width, 0.063, width, pi / 2);
      this.disk("trim", 0x936848, x, y, z + length * s + 0.036, width * 0.614, 0.054, width * 0.614, pi / 2);
    }
  }
  // A glass-faced tally, with an inset face, illuminated fill and brass ticks.
  meter(x: number, z: number, w: number, count: number, tint: number, y = 0) {
    this.tile("trim", wood, x, y + 0.108, z, w + 0.156, 0.214, 0.264);
    this.tile("plain", indigo, x, y + 0.224, z, w, 0.032, 0.173);
    const bar = this.joint(x - w * 0.5, y + 0.253, z);
    this.k.box(this.k.glow, tint, w * 0.5, 0, 0, w, 0.023, 0.084, 0, 0, 0, bar);
    for (let i = 0; i <= count; i++) {
      this.tile(
        "brass",
        i % count === 0 ? gold : bronze,
        x + w * (i / count - 0.5),
        y + 0.257,
        z + 0.074,
        0.031,
        0.064,
        0.117,
      );
    }
    return bar;
  }
  post(x: number, z: number, h: number) {
    this.tile("trim", wood, x, h * 0.5, z, 0.144, h, 0.151);
    this.tile("brass", bronze, x, 0.084, z, 0.217, 0.165, 0.221);
    this.tile("brass", gold, x, h, z, 0.199, 0.121, 0.202);
  }
  // Carry an actual head of water over the downstream sill. The crest
  // lands in the river, independently of the height of the footing.
  spillway(height: number, width: number, flow: (t: number, s?: Study) => number) {
    const { k, plot } = this;
    const lip = plot.depth / 2;
    const drop = this.y + height - plot.y;
    this.tile("trim", wood, 0, height - 0.081, lip - 0.081, width + 0.196, 0.099, 0.341);
    for (const a of pair)
      this.tile("brass", bronze, a * (width * 0.5 + 0.039), height - 0.009, lip - 0.068, 0.073, 0.184, 0.375);
    const sheet = this.joint(0, height, lip + 0.084);
    k.box("sluice", 0x85dbde, 0, 0, -0.155, width, 0.072, 0.37, 0, 0, 0, sheet);
    k.box("sluice", 0x87dfe1, 0, -drop / 2, 0, width, drop + 0.035, 0.078, 0, 0, 0, sheet);
    const count = Math.round(width / 0.061);
    const spray = Array.from({ length: count }, (_, i) => {
      const x = width * ((i + 0.5) / count - 0.5);
      const shade = i % 3 ? 0xd6fbfa : 0x75d9eb;
      k.box("sluice", shade, x, -drop * 0.43, 0.039, 0.026, drop * 0.872, 0.016, 0, 0, 0, sheet);
      k.box(
        k.glow,
        shade,
        x,
        -drop + 0.011,
        0.043,
        0.091,
        0.051,
        0.076 + 0.069 * sine(i * 0.76),
        0,
        0,
        0,
        sheet,
      );
      const bead = this.joint(x, height, lip + 0.14);
      k.box(k.glow, 0xe0fffd, 0, 0, 0, 0.048, 0.086, 0.037, 0, 0, 0, bead);
      return bead;
    });
    this.animate((p, s) => {
      const water = Math.max(0.0001, flow(p, s));
      sheet.scale.set(water, 1, water);
      for (const [i, bead] of spray.entries()) {
        const t = cycle(p * 9.8 + i * 0.46 + sine(i * 0.389) * 0.4);
        bead.position.x = this.x + width * ((i + 0.5) / count - 0.5) * water;
        bead.position.y = this.y + height - drop * t * t;
        bead.scale.set(water, water * (0.62 + t), water);
      }
    });
  }
  wheel(x: number, y: number, z: number, r: number, blades = 8, water = false) {
    const { k } = this;
    const hub = this.joint(x, y, z);
    for (const side of pair) {
      const d = water ? 0.157 : 0.052;
      k.add(
        k.ring,
        water ? "trim" : "brass",
        water ? wood : gold,
        0,
        0,
        side * d,
        2 * r,
        2 * r,
        1.47 * r,
        0,
        0,
        0,
        hub,
      );
    }
    k.cyl("brass", bronze, 0, 0, 0, r * 0.41, water ? 0.51 : 0.241, r * 0.41, pi / 2, 0, 0, hub);
    k.cyl("brass", gold, 0, 0, water ? 0.26 : 0.138, r * 0.234, 0.073, r * 0.234, pi / 2, 0, 0, hub);
    for (let i = 0; i < blades; i++) {
      const angle = (tau * i) / blades,
        sx = Math.cos(angle),
        sy = Math.sin(angle);
      k.box(
        "brass",
        bronze,
        0.466 * r * sx,
        0.466 * r * sy,
        0,
        0.87 * r,
        0.119 * r,
        0.114 * r,
        0,
        0,
        angle,
        hub,
      );
      k.box(
        water ? "cedar" : "brass",
        water ? wood : gold,
        0.985 * r * sx,
        0.985 * r * sy,
        0,
        0.211 * r,
        0.25 * r,
        water ? 0.443 : 0.168,
        0,
        0,
        angle,
        hub,
      );
    }
    return hub;
  }
  // A banded freight crate. The lamp on the latch only indicates ownership.
  cargo(x: number, y: number, z: number, color: number, size = 0.32, wooden = false) {
    const c = this.joint(x, y, z),
      s = size;
    const k = this.k;
    k.box("trim", 0xb07c50, 0, 0.071 * s, 0, s, 0.142 * s, s, 0, 0, 0, c);
    k.box(
      wooden ? "cedar" : "plain",
      wooden ? 0xffd3a4 : color,
      0,
      0.514 * s,
      0,
      0.907 * s,
      0.75 * s,
      0.906 * s,
      0,
      0,
      0,
      c,
    );
    if (!wooden) k.box(k.glass, color, 0, 0.51 * s, 0, 0.96 * s, 0.806 * s, 0.961 * s, 0, 0, 0, c);
    for (const a of pair)
      k.box("brass", gold, s * a * 0.29, 0.535 * s, 0, 0.089 * s, 0.861 * s, 0.971 * s, 0, 0, 0, c);
    k.box(k.glow, color, 0, 0.553 * s, s * 0.477, 0.241 * s, 0.22 * s, 0.07 * s, 0, 0, 0, c);
    return c;
  }
  // Luminous straight segment, locally scaled about the sending end.
  ray(
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    w: number,
    tint: number,
    diameter = 0.04,
    paint: Paint = this.k.glow,
  ) {
    const b = this.joint(x, y, z);
    const dir = new Vector3(u - x, v - y, w - z),
      len = dir.length();
    b.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
    this.k.cyl(paint, tint, 0, len / 2, 0, diameter, len, diameter, 0, 0, 0, b);
    return b;
  }
}
