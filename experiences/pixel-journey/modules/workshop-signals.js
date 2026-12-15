// Each animated surface has its own small window in world space. No per-frame
// image reads, whole-scene lighting pass or layout queries.
const TAU = Math.PI * 2;
const lamp = (time, seed) => 0.5 + 0.5 * Math.sin(time * 2.1 + seed);

function glow(c, x, y, r, color, strength) {
  c.save();
  c.globalAlpha = strength;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color + "00");
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
  c.restore();
}

function pixel(c, x, y, color, size = 2) {
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), size, size);
}

function polygon(c, color, ...coords) {
  c.beginPath();
  for (let i = 0; i < coords.length; i += 2) c.lineTo(coords[i], coords[i + 1]);
  c.closePath();
  c.fillStyle = color;
  c.fill();
}

function parcel(c, x, y, top, side, rim) {
  x = Math.round(x);
  y = Math.round(y);
  polygon(c, side, x - 5, y - 2, x + 5, y - 2, x + 5, y + 2, x, y + 5, x - 5, y + 2);
  polygon(c, top, x - 5, y - 2, x, y - 5, x + 5, y - 2, x, y + 1);
  polygon(c, rim, x, y + 1, x + 5, y - 2, x + 5, y + 2, x, y + 5);
}

// The raised edge casts a shadow across the end of the belt. Parcels
// appear from behind the housing instead of jumping to the other side.
function conveyor(c, x, y, width, depth, time, p, blue = false) {
  c.save();
  c.translate(x, y);
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(depth, -depth * 0.47);
  c.lineTo(width + depth, width * 0.42 - depth * 0.47);
  c.lineTo(width, width * 0.42);
  c.closePath();
  c.clip();
  c.fillStyle = p.belt;
  c.fillRect(0, -depth, width + depth, depth + width);
  const roll = (x + time * 16) % 7;
  c.strokeStyle = p.deep;
  c.lineWidth = 2;
  c.beginPath();
  for (let i = roll; i < width; i += 7) {
    c.moveTo(i, i * 0.42);
    c.lineTo(i + depth, i * 0.42 - depth * 0.47);
    pixel(c, i + 2, i * 0.42 - 2, p.bolt, 1);
  }
  c.stroke();
  const count = blue ? 3 : 2;
  for (let i = 0; i < count; i++) {
    const u = (time * 16 + (i * width) / count) % width;
    const cx = u + depth * 0.5,
      cy = u * 0.42 - depth * 0.235;
    glow(c, cx, cy, 10, blue ? p.cyan : p.light, p.night ? 0.5 : 0.18);
    parcel(c, cx, cy, blue ? p.cyan : p.light, blue ? p.blue : p.amber, blue ? p.teal : p.copper);
  }
  c.restore();
}

function tokenizer(c, p, t, phase) {
  conveyor(c, 1097, 466, 43, 25, t, p);
  conveyor(c, 1168, 494, 35, 20, t, p);
  c.save();
  c.transform(1, 0.435, 0, 1, 1151, 384);
  c.fillStyle = p.glass;
  c.fillRect(0, 0, 58, 30);
  for (let i = 0; i < 5; i++) {
    const lit = i === Math.floor(t * 2) % 5;
    c.fillStyle = lit ? p.cyan : p.teal;
    c.fillRect(3, 3 + 5 * i, lit ? 2 : 1, 2);
    const len = 10 + ((i * 17 + phase * 7) % 33);
    c.fillRect(8, 3 + i * 5, len, 1.5);
    if (lit) c.fillRect(len + 10, i * 5 + 2, 2, 4);
  }
  c.restore();
  glow(c, 1174, 411, 42, p.cyan, p.night ? 0.13 : 0.05);
  const pulse = lamp(t * 2, 0);
  c.fillStyle = p.light;
  c.fillRect(1149, 463 + Math.round(pulse * 13), 5, 2);
  if (phase === 1) {
    for (let j = 0; j < 4; j++) pixel(c, 1188, 454 + j * 6, j === Math.floor(t * 2) % 4 ? p.cyan : p.teal, 3);
  }
  glow(c, 1164, 444, 16, p.light, 0.12 + 0.34 * pulse);
}

function experts(c, p, t, phase) {
  const gates = [
    [879, 344],
    [905, 328],
    [933, 321],
    [967, 318],
    [992, 328],
    [1020, 339],
    [1047, 349],
  ];
  for (let i = 0; i < gates.length; i++) {
    const [x, y] = gates[i];
    const chosen = (i + Math.floor(t * 1.5)) % 7;
    const active =
      phase === 1
        ? chosen < 3
        : phase === 2
          ? chosen === 0 || chosen === 4
          : (i * 3 + Math.floor(t * 2)) % 7 < 2;
    if (!active) continue;
    glow(c, x, y, 12, p.violet, 0.43);
    c.fillStyle = p.violet;
    c.fillRect(x - 4, y, 9, 2);
    const f = (t * 1.5) % 1;
    pixel(
      c,
      x + (963 - x) * f,
      y + (375 - y) * f - 15 * Math.sin(f * Math.PI),
      phase === 2 ? p.light : p.violet,
    );
  }
}

function globe(c, p, t, phase) {
  c.save();
  c.transform(1, 0.435, 0, 1, 766, 195);
  c.fillStyle = p.deep;
  c.fillRect(0, 0, 55, 30);
  for (let i = 0; i < 7; i++) {
    const picked = phase === 2 ? 2 : 3;
    const level = phase === 1 ? Math.pow(0.87 - i * 0.1, 1.5 + Math.cos(t * 1.4)) : lamp(t, i * 1.35);
    const h = phase === 2 && i === picked ? 26 : Math.round(4 + 20 * level);
    c.fillStyle = i === picked ? (phase === 2 ? p.light : p.cyan) : p.blue;
    c.fillRect(2 + i * 7, 29 - h, 5, h);
  }
  c.restore();
  const x = 774 + Math.sin(t * 2) * 29,
    y = 267 + Math.cos(t * 2) * 10;
  glow(c, x, y, 8, p.cyan, 0.7);
  pixel(c, x - 1, y - 1, p.white, 3);
}

function memory(c, p, t, phase) {
  for (const [x, y] of [
    [538, 605],
    [693, 672],
  ]) {
    const i = Math.floor(t * 3 + (phase === 1 ? 0 : x % 3)) % 12;
    const dx = (i % 6) * 8,
      dy = (i % 6) * 3.45 + Math.floor(i / 6) * 10;
    glow(c, x + dx, y + dy, 10, p.blue, 0.44);
    pixel(c, x + dx - 1, y + dy - 2, p.cyan, 4);
  }
  for (let i = 0; i < 3; i++) {
    const d = (t * 2 + i) % 3;
    pixel(c, 678 + d * 9, 629 + d * 4, i === 0 ? p.white : p.blue, 3);
  }
}

function core(c, p, t, phase) {
  const scan = Math.floor(t * 6) % 8;
  for (let k = 0; k < 8; k++) {
    pixel(c, 976 + (k - scan) * 4, 706 + (scan + k) * 1.93, p.light, 3);
  }
  glow(c, 978, 721, 29, p.amber, 0.14 + 0.25 * lamp(t * 1.6, 0));
  const bank = phase === 2 && Math.floor(t * 2) % 2;
  const x = bank ? 1006 : 1023,
    y = bank ? 746 : 735;
  if (phase === 2) glow(c, x, y, 18, p.cyan, 0.38);
  pixel(c, x, y, p.cyan, 3);
}

function fiber(c, p, t, phase) {
  const points = [
    [776, 781],
    [819, 799],
    [868, 799],
    [892, 774],
    [868, 799],
    [819, 799],
    [776, 781],
  ];
  for (let j = 0; j < (phase === 1 ? 6 : 3); j++) {
    const s = (t * 1.55 + j * (phase === 1 ? 1 : 2)) % 6;
    const [x, y] = points[Math.floor(s)],
      [tx, ty] = points[Math.floor(s) + 1];
    const f = s % 1,
      px = x + (tx - x) * f,
      py = y + (ty - y) * f;
    glow(c, px, py, 10, p.amber, 0.56);
    pixel(c, px - 1, py - 1, p.light, 3);
  }
}

function noc(c, p, t, phase) {
  for (let i = 0; i < 3; i++) {
    const x = 562 + i * 22,
      y = 727 + i * 9;
    for (let j = 0; j < 3; j++)
      pixel(
        c,
        x + j * 3,
        y + Math.round(j * 1.25 - lamp(t, i + j) * 4),
        phase === 1 && i === 2 ? p.amber : p.cyan,
        2,
      );
  }
  glow(c, 654, 786, 12, phase === 1 ? p.amber : p.cyan, 0.3 * lamp(t, 0));
}

function fans(c, p, t) {
  for (const [x, y] of [
    [221, 506],
    [249, 517],
  ]) {
    c.save();
    c.translate(x, y);
    c.scale(1, 0.48);
    c.fillStyle = p.deep;
    c.beginPath();
    c.arc(0, 0, 9, 0, TAU);
    c.fill();
    c.rotate(t * 3);
    for (let i = 0; i < 5; i++) {
      c.rotate(TAU / 5);
      polygon(c, p.bolt, 0, 0, 7, -3, 8, 1, 5, 2);
    }
    pixel(c, -1, -1, p.light);
    c.restore();
  }
}

function loadRack(c, p, t, phase) {
  const speed = phase < 0 ? 2 : 4;
  for (let slot = 0; slot < 6; slot++) {
    const listen = Math.floor(t * speed + slot) % 6 < 3;
    const y = 582 + slot * 10;
    for (let k = 0; k < 2; k++) {
      const x = 1167 + k * 48;
      pixel(c, x, y + k * 21, listen ? p.cyan : p.amber, 3);
      if (listen) glow(c, x, y + k * 21, 8, p.light, 0.27);
    }
  }
}

function terminal(c, p, t) {
  for (let i = 0; i < 5; i++) {
    const h = Math.round(lamp(t, i) * 8 + 3);
    c.fillStyle = p.teal;
    c.fillRect(539 + i * 4, 353 - i * 1.5 - h, 2, h);
  }
}

function patchPanel(c, p, t) {
  for (let i = 0; i < 6; i++) {
    const x = 789 + (i % 2) * 74 + (Math.floor(t * 8 + i * 1.7) % 9) * 5;
    const y = 268 + Math.floor(i / 2) * 34 + (x - 789) * 0.4;
    pixel(c, x, y, i % 3 ? p.cyan : p.light, 2);
  }
}

function repair(c, p, t) {
  glow(c, 1123, 434, 31, p.light, 0.18 + lamp(t * 0.7, 0) * 0.22);
  pixel(c, 1107 + (Math.floor(t * 4) % 5) * 5, 433, p.cyan);
}

// A distant train behind the mullions of the west windows. Keep each
// carriage in the same isometric projection as the skyline.
function skyline(c, p, t) {
  const lead = (Math.floor(t * 35) % 620) - 65;
  const left = 304,
    right = 531;
  if (lead < 0 || lead > right - left + 72) return;
  c.save();
  c.globalAlpha = p.night ? 0.82 : 0.51;
  for (let car = 0; car < 3; car++) {
    const start = left + lead - 23 * car;
    for (let i = 0; i < 21; i++) {
      const x = start - i;
      if (x <= left || x >= right || (x >= 425 && x <= 438)) continue;
      if ([330, 358, 389, 463, 499].some((post) => Math.abs(x - post) < 2)) continue;
      const y = Math.round(405 - (x - left) * 0.444);
      c.fillStyle = p.night ? p.glass : p.blue;
      c.fillRect(x, y, 1, 5);
      pixel(c, x, y, p.night ? p.bolt : p.white, 1);
      if (i % 4 < 2 && i > 1) pixel(c, x, y + 2, p.night ? p.light : p.deep, 1);
      if (i === 0 && car === 0) pixel(c, x, y + 3, p.white, 2);
      if (i === 20 && car === 2) pixel(c, x, y + 3, p.amber, 1);
    }
  }
  c.restore();
}

function dust(c, p, t) {
  if (p.night) return;
  for (let i = 0; i < 11; i++) {
    const f = (i * 0.611 + t * 0.13) % 1;
    c.globalAlpha = Math.sin(f * Math.PI) * 0.8;
    pixel(
      c,
      572 + ((i * 23) % 169) + Math.sin(t + i) * 9,
      275 + ((i * 49) % 112) - 63 * f,
      p.white,
      i % 3 === 0 ? 2 : 1,
    );
  }
  c.globalAlpha = 1;
}

// x, y, width, height, equipment, paint. Positive ids are the eight lessons,
// negative ids the four extra workbenches. Ambient lights use a separate slot.
const WINDOWS = [
  [1083, 358, 186, 174, 1, tokenizer],
  [858, 295, 212, 116, 2, experts],
  [733, 177, 124, 124, 3, globe],
  [312, 584, 119, 84, 4, (c, p, t) => conveyor(c, 320, 615, 81, 20, t, p, true)],
  [519, 581, 243, 146, 5, memory],
  [941, 687, 103, 76, 6, core],
  [730, 742, 195, 83, 7, fiber],
  [543, 693, 136, 126, 8, noc],
  [203, 487, 69, 47, 0, fans],
  [301, 296, 239, 119, 0, skyline],
  [551, 198, 216, 189, 0, dust],
  [506, 310, 72, 59, -1, terminal],
  [767, 234, 178, 176, -2, patchPanel],
  [1074, 385, 113, 90, -3, repair],
  [1150, 570, 100, 101, -4, loadRack],
];

export function createSignals(plane) {
  const windows = WINDOWS.map(([x, y, w, h, id, paint]) => {
    const tile = document.createElement("canvas");
    tile.width = w;
    tile.height = h;
    tile.style.left = x + "px";
    tile.style.top = y + "px";
    tile.hidden = true;
    const ctx = tile.getContext("2d");
    ctx.translate(-x, -y);
    plane.append(tile);
    return { tile, ctx, x, y, w, h, id, paint };
  });
  return function renderSignals(p, under, film, time, phase, active, motion) {
    for (const slot of windows) {
      const { tile, ctx, x, y, w, h, id, paint } = slot;
      const show = film
        ? id === film
        : id < 0
          ? under
          : id > 3 || !under || paint === fans || paint === skyline;
      if (!show || (paint === dust && (!motion || p.night)) || (paint === skyline && !motion)) {
        if (!tile.hidden) tile.hidden = true;
        continue;
      }
      if (tile.hidden) tile.hidden = false;
      ctx.clearRect(x, y, w, h);
      paint(ctx, p, time, film ? phase : -1);
      if (active === id && id > 0) {
        glow(
          ctx,
          x + w * 0.5,
          y + h * 0.55,
          Math.min(w, h) * 0.44,
          p.cyan,
          (p.night ? 0.12 : 0.06) * lamp(time, 1),
        );
      }
    }
  };
}
