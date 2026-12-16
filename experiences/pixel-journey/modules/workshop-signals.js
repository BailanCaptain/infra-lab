import { roomSprites, aisleSprites } from "./workshop-sprites.js";
import { equipment, project, scopeTrace } from "./workshop-layout.js";

const round = Math.round;
const clamp = (t) => Math.max(0, Math.min(1, t));
function ease(a, b, t) {
  const f = clamp((t - a) / (b - a));
  return f * f * (3 - 2 * f);
}
function randomList(length, seed) {
  const roll = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length }, () => [roll(), roll(), roll(), roll()]);
}
const glints = randomList(180, 198),
  dust = randomList(96, 17),
  rain = randomList(240, 91);
const amber = "#ffac49",
  mint = "#68ffbf";
function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

// The full-size art is sampled at its original pixel resolution. Only
// transient effects, moving parts and the stair opening are composited here.
export function createSignals() {
  const glows = new Map();
  const loft = canvas(972, 556),
    loftCtx = loft.getContext("2d");
  const aperture = canvas(180, 180),
    mask = aperture.getContext("2d");
  const radial = mask.createRadialGradient(90, 90, 39, 90, 90, 89);
  radial.addColorStop(0, "#000");
  radial.addColorStop(0.6, "#000b");
  radial.addColorStop(1, "#0000");
  mask.fillStyle = radial;
  mask.fillRect(0, 0, 180, 180);
  function glow(color) {
    if (glows.has(color)) return glows.get(color);
    const tile = canvas(64, 64),
      c = tile.getContext("2d");
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, color + "d9");
    g.addColorStop(0.25, color + "65");
    g.addColorStop(0.55, color + "27");
    g.addColorStop(1, color + "00");
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    glows.set(color, tile);
    return tile;
  }
  return function paint(c, base, visit, night, under, hero, t, film, elapsed, phase, cut, minimap = false) {
    const px = hero.x * 0.5,
      py = hero.y * 0.5 - 16;
    function stamp(key, ox = 0, oy = 0, alpha = 1, detail = false, ctx = c) {
      if (alpha <= 0.001 || (detail && !visit)) return;
      const [sx, sy, w, h, x, y, density = 1] = (detail ? aisleSprites : roomSprites)[key];
      if (alpha !== 1) ctx.globalAlpha = alpha;
      ctx.drawImage(detail ? visit : base, sx, sy, w * density, h * density, x + ox, y + oy, w, h);
      if (alpha !== 1) ctx.globalAlpha = 1;
    }
    function lamp(x, y, r, color, a, sy = 1) {
      c.globalAlpha = a;
      c.drawImage(glow(color), round(x - r), round(y - r * sy), 2 * r, round(2 * r * sy));
      c.globalAlpha = 1;
    }
    const rect = (x, y, w, h, color) => {
      c.fillStyle = color;
      c.fillRect(round(x), round(y), w, h);
    };
    function gull(x, y, angle, size) {
      const wing = round(Math.sin(angle) * 1.65);
      for (let sign of [-1, 1])
        for (let j = 0; j <= size; j++) {
          const h = (j / size) ** 1.5 * wing - 1.7 * Math.sin((j / size) * 2.6);
          rect(x + j * sign, y + h, 1, 1, sign < 0 ? "#594751" : "#fff6d6");
          if (j === 1) rect(x + j * sign, y + h + 1, 1, 1, "#594751");
        }
      rect(x - 1, y, 3, 1, "#fff6d6");
    }
    function exterior() {
      stamp("sea");
      for (const [a, b, f, d] of glints) {
        const q = (d + t * (0.2 + f * 0.4)) % 1;
        if (q < 0.56) continue;
        const y = 86 + a * 52,
          x = (night ? 93 : 54) + (b - 0.5) * (40 + a * 84) - a * 11 + q * 4;
        if (x > 135) continue;
        const hot = q > 0.78 && q < 0.88;
        rect(x, y, hot ? 4 : 2, 1, hot ? (night ? "#ceffe6" : "#fffed0") : night ? "#65bbc4" : "#ffdf8eb8");
        if (hot && f > 0.88) rect(x + 1, y - 1, 1, 3, night ? "#bbfff8" : "#fffccc");
      }
      if (!night)
        for (let j = 0; j < 5; j++) {
          let x = 347 - ((t * 21.4 + j * 17 + 134) % 493),
            y = 42 + Math.sin(t * 0.56 + j * 0.53) * 5 + Math.abs(j - 2) * 5;
          gull(x, y, t * 6 + j * 3, j % 2 ? 3 : 4);
        }
      const trainX = round(-282 + ((t + 2.2) % 18.7) * 96);
      if (trainX < 343) {
        const y = 151 - round(trainX * 0.173) - 28,
          nose = trainX + 191;
        if (night) {
          lamp(nose + 7, 143 - nose * 0.173, 29, amber, 0.8, 0.33);
          lamp(nose + 1, 143 - nose * 0.173, 11, "#ffed92", 0.72);
        }
        stamp("train", trainX, y);
        if (night)
          for (let i = 0; i < 3; i++)
            lamp(trainX + 32 + 64 * i, y + 14 - (32 + i * 64) * 0.173, 24, amber, 0.15, 0.43);
      }
      stamp("rails");
      if (night) {
        for (const [a, b, f, d] of rain) {
          const u = (t * (0.7 + 0.56 * f) + b) % 1,
            x = a * 436 - 68 - u * 28,
            y = 246 * u - 36;
          if (y > 225 - 0.5 * x || x > 339) continue;
          const h = 2 + Math.floor(7 * f);
          rect(x, y, 1, h, d < 0.15 ? "#b6ebdc6c" : "#69cdf448");
          if (h > 6) rect(x + 1, y - 3, 1, 3, "#7bbfd839");
        }
        for (const [a, b, f, d] of glints) {
          const y = b * 156 + ((t * 7 + f * 20) % 18) - 13,
            x = a * 329;
          if (y >= 208 - x * 0.5 || d > 0.37) continue;
          rect(x, y, 1, 2, "#08244096");
          rect(x, y + 2, 1, 1, "#80efff9a");
        }
      }
      return trainX;
    }

    // Window mullions and passing carriages briefly break the light on the tiles.
    function reflections(train) {
      if (train >= 319) return;
      c.save();
      c.beginPath();
      c.moveTo(-30, 290);
      c.lineTo(270, 154);
      c.lineTo(391, 259);
      c.lineTo(389, 373);
      c.lineTo(-30, 373);
      c.closePath();
      c.clip();
      c.transform(1, -0.23, 0.65, 1, 0, 0);
      for (let i = 0; i < 3; i++) {
        const left = (train + 177) * 0.85 - 227 + i * 55;
        rect(left, 278, 53, 19, night ? "#48737e30" : "#362d492e");
        for (let j = 0; j < 6; j++) rect(left + 5 + j * 7, 282, 5, 7, night ? "#ffc06663" : "#ffeeac38");
      }
      c.restore();
    }
    function glowAt(key, x, y, z, color, pulse = 1) {
      const [u, v] = equipment[key],
        [a, b] = project(u + x, v + y, z);
      rect(a, b, 2, 1, color);
      if (pulse > 0.6) lamp(a, b, 9, color, night ? 0.54 : 0.24, 0.72);
    }
    function bank(u, v, x, active) {
      const seq = Math.floor(t * (active ? 8 : 2));
      for (let j = 0; j < 5; j++) {
        const [a, b] = project(u + x, v + 24, 96 + 12 + j * 9);
        const lit = (j + seq + u + 250) % 7;
        if (lit > 2) continue;
        rect(a - 1, b, 2, 1, lit ? mint : "#fff692");
        if (active && lit === 0) lamp(a, b, 14, amber, 0.61);
      }
    }
    function rear() {
      for (let j = 0; j < 5; j++)
        for (let k = 0; k < 6; k++) {
          const x = 444 + 32 * j,
            y = 153 + j * 16 + 9 * k;
          const b = (Math.floor(3.5 * t + j + k * 7) + j * 2 + k * 3) % 13;
          if (b < 6) rect(x + 4, y, 2, 1, b < 2 ? "#f9a141" : "#66cd88");
        }
      const request = film === -1,
        near = under && Math.hypot(px - 315, py - 202) < 27;
      stamp("joist", 0, 0, cut, true);
      stamp("underGlow");
      stamp("crt");
      stamp("crt", 0, 0, under, true);
      if (under) {
        const text = request ? 1 + (Math.floor(elapsed * 3) % 4) : near ? 1 : 0;
        stamp("out" + text, 0, 0, under, true);
        if (near || request) lamp(303, 155, 19, mint, request ? 0.42 : 0.17);
      }
      stamp("deskLight");
      if (request) lamp(311, 134, 36, amber, 0.27 + 0.28 * (1 - ease(0, 0.5, elapsed)));
      for (let j = 0; j < 12; j++) {
        const x = 323 + j * 8,
          y = 222 + j * 5;
        const lit = request && Math.abs(((elapsed * 14) % 22) - j) < 1.7;
        rect(x - 1, y, 3, 2, night ? "#132538" : "#584439");
        rect(x - 1, y, 3, 1, lit ? "#fff5a3" : night ? "#7f6e5d" : "#c0a05c");
        if (lit) lamp(x, y, 11, amber, 0.8, 0.66);
      }
      for (const id of ["network", "hardware"]) {
        stamp(id);
        stamp(id, 0, 0, under, true);
      }
      for (let j = 0; j < 4; j++) {
        const i = (Math.floor(film === -2 ? elapsed * 8 : t * 2) + j * 3) % 8;
        glowAt("network", 7 + 5 * i, 27, 17 + 10 * j, j % 3 ? mint : "#ffdf87", film === -2 ? 1 : 0);
      }
      const glow = film === -3 ? 0.65 : 0.17;
      lamp(571, 250, 19, amber, glow);
      glowAt("hardware", 37 + 4 * (Math.floor(film === -3 ? elapsed * 4 : t) % 4), 14, 39, mint, glow);
      stamp("post");
    }

    function gallery() {
      // Only lift the part of the mezzanine above the occupied aisle.
      const open = under * ease(332, 374, px) * ease(390, 300, py);
      if (open > 0.01) {
        loftCtx.setTransform(2, 0, 0, 2, -606, -54);
        loftCtx.clearRect(303, 27, 486, 278);
        stamp("deck", 0, 0, 1, false, loftCtx);
        stamp("railing", 0, 0, 1, false, loftCtx);
        loftCtx.globalCompositeOperation = "destination-out";
        loftCtx.globalAlpha = open;
        loftCtx.drawImage(aperture, round(px - 87), round(py - 137), 198, 180);
        loftCtx.globalAlpha = 1;
        loftCtx.globalCompositeOperation = "source-over";
        c.drawImage(loft, 303, 27, 486, 278);
      } else {
        stamp("deck");
        stamp("railing");
      }
      if (open < 0.55) {
        bank(-51, -222, 21, film === 3);
        bank(116, -221, 26, film === 1);
        bank(149, -221, 22, film === 1);
        bank(178, -221, 22, film === 1);
        const s = film === 2 ? elapsed * 8 : t * 4;
        const i = 1 + (Math.floor(s) % 12);
        const [x, y] = project(23 + i, -200, 125 + 11 * scopeTrace(i / 13));
        rect(x, y, 1, 1, "#c0ffdc");
        if (film === 2) lamp(493, 96, 22, mint, 0.28);
        if (film === 3) lamp(451, 81, 21, amber, 0.42);
      }
      // Only the middle span above the terminal becomes translucent.
      const gate = 1 - 0.89 * cut;
      stamp("flight");
      stamp("gate", 0, 0, gate);
      stamp("foot");
      stamp("risers", 0, 0, 1 - cut);
      stamp("stairGlow", 0, 0, 1 - 0.94 * cut);
      stamp("guard");
      stamp("gateRail", 0, 0, gate);
      stamp("footRail");
      if (night && hero.floor === "stairs") {
        for (const [x, y] of [
          [183, 252],
          [203, 254],
          [220, 274],
          [237, 290],
          [251, 306],
          [279, 319],
        ]) {
          const contact = clamp(1 - Math.hypot(x - px, y - py) / 28);
          if (contact > 0.01) lamp(x, y, 16, amber, 0.45 * contact, 0.5);
        }
      }
    }
    function floor() {
      const active = film === -4;
      stamp("spool");
      stamp("spool", 0, 0, under, true);
      stamp("forms");
      const spin = Math.floor(t * 3 + (active ? elapsed * 7 : 0)) % 12;
      stamp("turn" + spin);
      stamp("meterGlow");
      if (active)
        for (let i = 0; i < 3; i++) {
          lamp(432 + i * 21, 257 + i * 10, 16, amber, (phase + i) % 3 === 0 ? 0.55 : 0.2, 0.72);
        }
      stamp(4);
      const carriage = Math.floor((film === 4 ? elapsed * 9 : t * 1.75) % 16);
      glowAt(4, 8 + carriage, 19, 36, "#ffdd84", film === 4 ? 1 : 0);
      if (film === 4) {
        for (let i = 0; i < carriage; i++) {
          const [x, y] = project(-95 + i, 65, 52);
          if (i % 4 !== 3) rect(x, y, 1, 1, "#824333");
        }
      }
      stamp(5);
      for (let j = 0; j < 3; j++) {
        const index = (Math.floor(film === 5 ? elapsed * 4 : t) + 2 * j) % 5;
        const z = 15 + index * 8,
          x = 6 + j * 11;
        glowAt(
          5,
          x,
          38 + (index === 3 && j === 1 ? 6 : index === 1 && j === 0 ? 3 : 0),
          z,
          index % 3 ? mint : "#ffd267",
          film === 5 ? 1 : 0,
        );
      }
      stamp(6);
      const chip = Math.floor(film === 6 ? elapsed * 7 : t * 2) % 9;
      glowAt(6, 25 + (chip % 3) * 4, 16 + Math.floor(chip / 3) * 4, 31, "#b9ffe4", film === 6 ? 1 : 0);
      if (film === 6) lamp(354, 388, 22, mint, 0.42, 0.6);
      stamp(7);
      const f = (film === 7 ? elapsed * 1.7 : t * 0.42) % 1;
      const [a, b] = project(224 + 29 * f, -29 + 3 * f, 62 + 56 * f * (1 - f));
      rect(a, b, 2, 2, night ? "#ffeea1" : "#fff0b6");
      if (film === 7) lamp(a, b, 12, amber, 0.68);
      stamp(8);
      if (Math.floor(t * 2) % 3) for (let x of [7, 43]) glowAt(8, x, 11, 92, "#ff603e", 1);
      const i = 1 + (Math.floor(film === 8 ? elapsed * 13 : t * 5) % 36);
      glowAt(8, 5 + i, 25, 49 + 21 * scopeTrace(i / 37), mint, film === 8 ? 1 : 0);
    }
    const train = exterior();
    stamp("room");
    stamp("fan" + (Math.floor(t * 5) % 8));
    reflections(train);
    rear();
    gallery();
    floor();
    stamp("amb");
    for (const [a, b, d, f] of dust) {
      const y = 42 + ((b * 312 + t * (2 + f * 3)) % 312),
        x = a * 575 - 12 + Math.sin(f * 20 + t * 0.64) * 7;
      const q = y - 0.35 * x;
      if (
        q > 300 ||
        q < 32 ||
        (x > 332 && Math.abs(x - 451) > 25) ||
        (night && (d > 0.27 || Math.abs(x - 311) > 75))
      )
        continue;
      c.globalAlpha = 0.23 + 0.23 * Math.cos(d * 38 + t * 2);
      rect(x, y, d > 0.86 ? 2 : 1, 1, night ? "#ffe08c" : "#ffffcb");
    }
    c.globalAlpha = 1;
    stamp("pot");
    if (minimap) for (let i = 0; i < 4; i++) stamp("leaf" + i);
  };
}
