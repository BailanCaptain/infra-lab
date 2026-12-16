// Run with the repository Node version and ffmpeg (libwebp). The website only loads the resulting
// image for the active theme. Nothing in this directory ships in the player.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { statSync, writeFileSync } from "node:fs";
import { engrave, detailed } from "./engraving.mjs";
import { materials } from "./materials.mjs";
import { indexColors } from "./palette.mjs";
import { gallery } from "./gallery.mjs";
import { benches } from "./benches.mjs";
import { finish } from "./trim.mjs";
import { actors } from "./engineer.mjs";
import { light } from "./lighting.mjs";
import { props } from "./details.mjs";
import { art, mix } from "./raster.mjs";
import { landscape, wires, trainImage } from "./coast.mjs";
import { ground, shell } from "./stage.mjs";
import { staircase } from "./stairs.mjs";
const make = (n) => {
  const out = { sea: landscape(n), rails: wires(n), wall: shell(n), floor: ground(n), train: trainImage(n) };
  staircase(n, out);
  props(n, out);
  light(n, out);
  finish(n, out);
  benches(n, out);
  gallery(n, out);
  materials(n, out);
  indexColors(out.floor, 285);
  const car = out.train;
  const skew = art(199, 70, 0, 36);
  for (let x = 0; x < 196; x++)
    for (let y = 0; y < 30; y++) {
      const c = car.get(x, y);
      if (c) skew.set(x, y - Math.round(x * 0.173), c);
    }
  out.train = skew;
  return out;
};

const folder = fileURLToPath(new URL("../../experiences/pixel-journey/", import.meta.url));
const publicArt = fileURLToPath(new URL("../../public/experiences/pixel-journey/", import.meta.url));
function stamp(out, keys) {
  const g = art();
  for (const k of keys) g.over(out[k]);
  return g;
}
function layers(n) {
  const out = make(n);
  const base = {
    sea: out.sea,
    train: out.train,
    rails: out.rails,
    room: stamp(out, ["wall", "floor", "bay", "stairShadow", "deckFoot", "rearRoom"]),
    deck: stamp(out, ["deck", "upRoom", "upperGlow"]),
    railing: stamp(out, ["deckRail", "hanging"]),
    post: stamp(out, ["supports", "nearColumns"]),
    footRail: stamp(out, ["bottomRail", "middleRail"]),
    foot: stamp(out, ["bottom", "middle"]),
    guard: stamp(out, ["guardHigh", "guardLow"]),
    flight: stamp(out, ["stepHigh", "stepLow"]),
    gate: out.stepGate,
    gateRail: out.guardGate,
    risers: out.risers,
    stairGlow: out.stairGlow,
    amb: out.amb,
    pot: out.pot,
    underGlow: out.underGlow,
    deskLight: out.deskLight,
  };
  for (let j = 4; j <= 8; j++) base[j] = out[j];
  // Four small plants are many times cheaper than a transparent sheet spanning the viewport.
  for (let j = 0; j < 4; j++) {
    const plant = art(488, 452, 96 - (j % 2) * 488, 336 - Math.floor(j / 2) * 452);
    plant.over(out.plants);
    base["leaf" + j] = plant;
  }
  const visits = { joist: out.joist };
  for (const k of ["crt", "hardware", "network", "spool"]) {
    visits[k] = out[k];
    const off = stamp(out, k === "spool" ? ["spool", "forms"] : k === "crt" ? ["crt", "out0"] : [k]);
    const buf = off.snap.buf;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] >>> 24 !== 255) continue;
      buf[i] = mix(buf[i], n ? "0b192f" : "21263b", n ? 0.22 : 0.12);
    }
    base[k] = off;
  }
  for (const k of ["meterGlow", "forms"]) base[k] = out[k];
  for (let i = 0; i < 12; i++) base["turn" + i] = out["turn" + i];
  for (let i = 0; i < 8; i++) base["fan" + i] = out["fan" + i];
  for (let i = 0; i < 6; i++) visits["out" + i] = out["out" + i];
  return [base, visits].map((items) =>
    Object.fromEntries(Object.entries(items).map(([id, item]) => [id, item.crop()])),
  );
}
// Both themes share one table of sprite coordinates. A skyline layout keeps the
// decoded area low; transparent one-pixel gutters isolate neighbouring sprites.
function pack(a, b, width, lower) {
  const items = Object.keys(a)
    .map((id) => {
      const day = a[id],
        night = b[id],
        left = Math.min(day.x, night.x),
        top = Math.min(day.y, night.y);
      const w = Math.max(day.x + day.b.snap.w, night.x + night.b.snap.w) - left;
      const h = Math.max(day.y + day.b.snap.h, night.y + night.b.snap.h) - top;
      const scale = detailed.has(id) ? 2 : 1;
      return { id, w: w * scale, h: h * scale, left, top, scale };
    })
    // Place long spans first, then fit the small moving parts in the gaps.
    .sort((a, b) => b.h + b.w - (a.h + a.w) || b.h - a.h);
  const heights = new Uint16Array(width).fill(1);
  const places = {};
  let height = 1;
  for (const { id, w, h, left, top, scale } of items) {
    if (w + 2 > width) throw Error(id + " does not fit");
    // Find the lowest free run, keeping the leftmost one on a tie.
    let x = 1,
      y = Infinity;
    for (let col = 1; col + w < width; col++) {
      let bottom = 1;
      for (let i = col; i <= col + w; i++) {
        bottom = Math.max(bottom, heights[i]);
        if (bottom >= y) {
          // Every start through i includes the same obstruction.
          col = i;
          break;
        }
      }
      if (bottom < y) {
        x = col;
        y = bottom;
        if (y === 1) break;
      }
    }
    places[id] = [x, y, w / scale, h / scale, left, top];
    if (scale > 1) places[id].push(scale);
    heights.fill(y + h + 1, x, x + w + 1);
    height = Math.max(height, y + h + 1);
  }
  if (width > 2048 || height > 2048) throw Error("Repack the atlas to stay within a 2048 × 2048 texture");
  for (const [n, sheet] of [a, b].entries()) {
    const g = art(width, height, 0, 0);
    for (const [id, [sx, sy, , , x, y]] of Object.entries(places)) {
      const q = sheet[id];
      if (detailed.has(id)) {
        const fine = engrave(id, q, n);
        g.over(fine, sx - x * 2, sy - y * 2);
      } else g.over(q.b, sx + q.x - x, sy + q.y - y);
    }
    indexColors(g, lower ? 152 : 1160);
    const name = (lower ? "under-" : "") + (n ? "basalt" : "porcelain") + ".webp";
    const file = folder + "art/" + name;
    const data = execFileSync(
      "ffmpeg",
      [
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-i",
        "pipe:0",
        "-c:v",
        "libwebp",
        "-lossless",
        "1",
        "-compression_level",
        "6",
        "-f",
        "webp",
        "pipe:1",
      ],
      { input: g.toPng(), maxBuffer: 1024 * 1024 * 4 },
    );
    writeFileSync(file, data);
    console.log(name, width, height, statSync(file).size);
  }
  return places;
}
const [baseA, insideA] = layers(0),
  [baseB, insideB] = layers(1);
const room = pack(baseA, baseB, 1988, false);
const aisle = pack(insideA, insideB, 404, true);
const lightActor = actors(0);
const actor = art(lightActor.snap.w, lightActor.snap.h * 2, 0, 0);
actor.over(lightActor);
actor.over(actors(1), 0, lightActor.snap.h);
actor.save(publicArt + "technician.png");
const source = (name, items) =>
  "export const " +
  name +
  " = {\n" +
  Object.entries(items)
    .map(([key, values]) => "  " + key + ": [" + values.join(", ") + "],")
    .join("\n") +
  "\n};\n";
writeFileSync(
  folder + "modules/workshop-sprites.js",
  "// Generated by tools/workshop-art/build.mjs. Each rectangle stores\n// atlas x, y, width, height, then the projected origin in native pixels.\n// The optional final number is the source pixel density.\n" +
    source("roomSprites", room) +
    "\n" +
    source("aisleSprites", aisle),
);
