import type { Study } from "../../sim/town/demonstration";
import { bellAt } from "../../sim/town/equipment";
import { cos, sin } from "../../sim/town/world";
import { type ArtSource, surface } from "./atlas";
import { type Joinery, rise } from "./mapJoinery";
import { bellSwing, orrery, pipeLevels, pipeStroke, rack, sliderPosition } from "./mechanisms";
import { backings, hammer, hammerPitch, hangers, type MovingPart, movingPart, ramStroke } from "./relief";
import { CHAR_TEXELS_PER_METRE as density, workshops } from "./texels";

function crop(sheet: HTMLImageElement, name: "bells" | "pipes" | "press") {
  const {
    rect: [x, y, w, h],
  } = workshops.frames[name];
  const ctx = surface(w, h);
  ctx.drawImage(sheet, x, y, w, h, 0, 0, w, h);
  return ctx;
}

// Separate exactly the same cells as the shadow caster. Do this once
// on first visit, without downloading a second set of atlas images.
function split(sheet: HTMLImageElement, name: "bells" | "press", parts: MovingPart[]) {
  const {
    rect: [, , w, h],
  } = workshops.frames[name];
  return [undefined, ...parts].map((part) => {
    const layer = crop(sheet, name);
    const pixels = layer.getImageData(0, 0, w, h);
    for (let i = 0; i < w * h; i++)
      if (movingPart(name, i % w, Math.floor(i / w)) !== part) pixels.data[i * 4 + 3] = 0;
    layer.putImageData(pixels, 0, 0);
    return layer.canvas;
  });
}

// Reuse the actual five glass bores and the clear, meniscus and filled
// texels from the master. The wooden crossbar never changes colour.
function hydraulicGlass(sheet: HTMLImageElement) {
  const ctx = crop(sheet, "pipes");
  const { width: w, height: h } = ctx.canvas;
  const image = ctx.getImageData(0, 0, w, h);
  const source = new Uint32Array(image.data.buffer).slice(),
    target = new Uint32Array(image.data.buffer);
  const rgb = new Uint8ClampedArray(source.buffer);
  const levels = new Int16Array(rack.channels).fill(-1);
  return (values: readonly number[]) => {
    let changed = false;
    for (let i = 0; i < rack.channels; i++) {
      const n = Math.round(53 * values[i]!) + 2;
      if (levels[i] === n) continue;
      changed = true;
      levels[i] = n;
      const cx = 29 + i * 18.65,
        base = 90.8 + i * 7.46;
      for (let x = Math.ceil(cx - 6); x < cx + 6; x++)
        for (let y = Math.floor(base - 56); y < base; y++) {
          const dx = x + 0.5 - cx,
            height = base - y - 0.5,
            id = y * w + x;
          if (Math.abs(dx) >= 5.55 || height <= 1 || height >= 56) continue;
          if (rgb[4 * id + 2]! <= 1.026 * rgb[id * 4]!) continue;
          const boundary = n - dx * dx * 0.034;
          const row =
            height > boundary + 1.5
              ? 38
              : height > boundary - 1.5
                ? 70
                : 74 + Math.floor((1 - height / boundary) * 13);
          target[id] = source[row * w + 29 + Math.floor(dx)]!;
        }
    }
    if (changed) ctx.putImageData(image, 0, 0);
    return ctx.canvas;
  };
}

export function mapBench(g: CanvasRenderingContext2D, j: Joinery, art: ArtSource) {
  const { plate, brass, face, foot, boss, beam } = j;
  let bells: ReturnType<typeof split> | undefined;
  let press: ReturnType<typeof split> | undefined;
  function strikePress(strike: number) {
    press ??= split(art.workshops, "press", ["ram"]);
    const [frame, ram] = press;
    const [left, first, w, h] = workshops.frames.press.rect;
    g.save();
    g.translate(hammer.x, hammer.z - hammer.y * rise);
    g.scale(hammerPitch, hammerPitch / sin);
    g.translate(-w / 2, -h);
    for (const { col, top, bottom, width, row } of backings) {
      g.drawImage(art.workshops, left + col, first + row, width, 1, col, top, width, bottom - top);
    }
    g.drawImage(frame!, 0, 0);
    g.drawImage(ram!, 0, (ramStroke(strike) * cos) / hammerPitch);
    g.restore();
  }
  let glass: ReturnType<typeof hydraulicGlass> | undefined;
  function clock(p: number, s?: Study) {
    bells ??= split(art.workshops, "bells", ["firstBell", "secondBell"]);
    const [stand, first, second] = bells;
    const {
      rect: [, , w, h],
    } = workshops.frames.bells;
    plate(-0.517, 0.053, 1.569, 1.273, brass);
    g.save();
    g.translate(-0.506, 0.624 - 0.128 * rise);
    g.scale(1 / density, 1 / (density * sin));
    g.drawImage(stand!, -w / 2, -h);
    for (const side of [0, 1] as const) {
      const [u, v] = side ? hangers.secondBell : hangers.firstBell;
      const a = bellSwing(side, p, s);
      g.save();
      g.translate(u - w / 2, -v);
      g.transform(Math.cos(a), -cos * Math.sin(a), Math.sin(a) / cos, Math.cos(a), 0, 0);
      g.drawImage(side ? second! : first!, -u, v - h);
      g.restore();
    }
    g.restore();
    const now = p * (s?.lesson?.key === "request" ? s.lesson.sample.baseline : 320);
    const swing = 0.314 * Math.cos((2 * Math.PI * now) / 180);
    const x = 0.762 + 0.926 * Math.sin(swing),
      z = -0.805 + 0.926 * rise * Math.cos(swing);
    for (const sign of [-1, 1]) plate(0.762 + 0.454 * sign, -0.512, 0.118, 1.152);
    plate(0.762, -1.079, 1.062, 0.199);
    beam(0.762, -0.805, x, z, 0.061, brass);
    boss(0.762, -0.805, 0.111);
    boss(x, z, 0.129);
    const mark = bellAt(p, s);
    for (let i = 0; i < 4; i++) {
      const u = -0.958 + i * 0.634;
      plate(u, 0.809, 0.558, 0.275);
      face(u, 0.809, 0.439, 0.154, i <= mark ? "#ffdc81" : "#785039");
    }
  }
  function pipes(p: number, s?: Study) {
    const levels = pipeLevels(s);
    const { select, feed } = pipeStroke(s);
    glass ??= hydraulicGlass(art.workshops);
    const image = glass(levels);
    const dz = rack.z - rack.seat * rise,
      scale = rack.scale / density;
    plate(0, 0, 2.372, 1.44);
    j.trough(0, 0, 2.294, 1.246);
    for (const [x, y] of [
      [6, 42],
      [112, 0],
    ] as const) {
      plate((x - 69) * scale + 0.076, dz - (y * scale) / sin - 0.12, 0.36, 0.427, brass);
    }
    const rail = dz - (image.height * scale) / sin - 0.36;
    for (const side of [-1, 1]) beam(side * 0.816, rail, side * 0.816, -0.417, 0.059, brass);
    plate(0, rail, 2.038, 0.171);
    plate(0, rail - 0.293, 2.054, 0.369);
    for (let i = 0; i < 4; i++) {
      const u = (i - 1.5) * 0.46;
      face(u, rail - 0.293, 0.39, 0.304, "#563c32");
      const height = i === 3 ? 0.58 + 0.88 * select : 1 - 0.94 * select;
      face(u, rail - 0.293, 0.324, 0.192 * height, i === 3 ? "#7cfeef" : brass);
    }
    g.drawImage(
      image,
      -0.5 * image.width * scale,
      dz - (image.height * scale) / sin,
      image.width * scale,
      (image.height * scale) / sin,
    );
    for (let i = 0; i < rack.channels; i++) {
      const x = (29 + 18.65 * i - 69) * scale,
        z = dz - ((143 - 7.46 * i) * scale) / sin;
      const base = (i - 2) * 0.419;
      beam(base, rail, x, z - 0.141, 0.085, "#8b542c");
      beam(base - 0.011, rail, x - 0.011, z - 0.141, 0.028, "#ffd57b");
      const t = 0.149 + 0.702 * feed;
      boss(base + (x - base) * t, rail + (z - 0.141 - rail) * t, 0.052, "#7cfeef");
      boss(base, rail, 0.072);
      beam(x, z - 0.218, x, z, 0.029 + 0.049 * Math.sqrt(levels[i]!), "#7cfeef");
      boss(x, z - 0.141, 0.067);
    }
    plate(0, 0.809, 2.46, 0.207, brass);
    plate(sliderPosition(p, s), 0.797, 0.133, 0.271);
  }
  function sky(p: number) {
    const { tilt, rim, height, arch, tracks } = orrery;
    const z = -height * rise,
      tau = 2 * Math.PI;
    foot(0, 0, 1.038, 1.038, brass);
    foot(0, 0, 0.96, 0.96, "#28474c");
    for (let i = 0; i < 24; i++)
      face(0.861 * Math.cos((tau * i) / 24), 0.861 * Math.sin((tau * i) / 24), 0.057, 0.052, "#ffdb92");
    // The dial, orbits and inclined hoop share the WebGL clock. Draw
    // the near half of the ecliptic in front of the two inner orbits.
    const a = tau * p;
    function hoop(far: boolean) {
      g.beginPath();
      for (let i = 0; i <= 48; i++) {
        const t = (tau * i) / 48,
          u = rim * Math.sin(t),
          v = rim * Math.cos(t);
        const x = u * Math.cos(a) - v * Math.sin(tilt) * Math.sin(a);
        const y = v * Math.cos(tilt),
          depth = u * Math.sin(a) + v * Math.sin(tilt) * Math.cos(a);
        const row = z + depth - y * rise;
        if (depth * cos + y * sin < 0 === far) g.lineTo(x, row);
        else g.moveTo(x, row);
      }
      for (const [w, fill] of [
        [0.114, "#75472c"],
        [0.079, brass],
      ] as const) {
        g.strokeStyle = fill;
        g.lineWidth = w;
        g.stroke();
      }
    }
    hoop(true);
    for (const [i, track] of tracks.entries()) {
      const r = track.r,
        v = -track.y * rise,
        x = r * Math.cos(a * track.turns),
        y = r * Math.sin(a * track.turns);
      g.strokeStyle = brass;
      g.lineWidth = 0.094;
      g.beginPath();
      g.arc(0, v, r, 0, tau);
      g.stroke();
      beam(-x, v - y, x, v + y, 0.064, "#b77d3d");
      boss(x, v + y, 0.117, i ? "#ffd776" : "#7cecf0");
    }
    beam(0, 0, 0, z, 0.146, brass);
    boss(0, z, 0.121, "#ffdf8a");
    hoop(false);
    for (const side of [-1, 1]) {
      beam(side * arch, 0, side * arch, z, 0.092, brass);
      boss(side * arch, 0, 0.093);
      boss(side * arch, z, 0.097);
    }
    g.beginPath();
    g.ellipse(0, z, arch, arch * rise, 0, Math.PI, tau);
    g.strokeStyle = "#976031";
    g.lineWidth = 0.122;
    g.stroke();
  }
  return { clock, pipes, sky, strikePress };
}
