// Shared by the eight acts of the main animation and the service bay.
// The 860 × 236 working grid keeps the inscription size independent of zoom.
export const day = {
  canvas: "#faf8ec",
  surface: "#fffdf4",
  elevated: "#faf8ec",
  sunken: "#e7e8d8",
  ink: "#173531",
  ink2: "#39554f",
  muted: "#52645c",
  faint: "#758176",
  line: "#c5c4ae",
  lineStrong: "#878e7e",
  token: "#087c68",
  tokenInk: "#006354",
  tokenSoft: "#d9f1e3",
  weight: "#ae660e",
  weightInk: "#874709",
  weightSoft: "#ffedca",
  kv: "#3b60ae",
  kvInk: "#234e91",
  kvSoft: "#e4edf8",
  comm: "#80488e",
  commInk: "#6c367e",
  commSoft: "#f2e9f5",
  accent: "#af4123",
  accentSoft: "#fce7d9",
  ice: "#107689",
  iceSoft: "#e0f4ef",
  gridDot: "#e5e1d0",
  lid: "#fffcf2",
  panel: "#e7e8d8",
  side: "#b9b9a3",
  deep: "#3e5954",
  joint: "#737d6e",
  off: "#e5e2d4",
  copper: "#b68343",
  tape: "#ece1c7",
  tapeEdge: "#d8c5a4",
  lamp: "#ffce58",
  innerHighlight: "#fffef7",
  shadow: "#34312319",
  onSignal: "#ffffff",
  isDark: false,
};
export const night = {
  canvas: "#101b29",
  surface: "#1c3040",
  elevated: "#101b29",
  sunken: "#142435",
  ink: "#f0f3ed",
  ink2: "#cbd6d8",
  muted: "#aabcca",
  faint: "#889ba6",
  line: "#415467",
  lineStrong: "#708594",
  token: "#4cdab3",
  tokenInk: "#7eeecb",
  tokenSoft: "#103e3c",
  weight: "#f8ab49",
  weightInk: "#ffd18a",
  weightSoft: "#403322",
  kv: "#8faeff",
  kvInk: "#b8ceff",
  kvSoft: "#1c314e",
  comm: "#ca99fa",
  commInk: "#e0c3ff",
  commSoft: "#362741",
  accent: "#ff9c75",
  accentSoft: "#442427",
  ice: "#6bcde2",
  iceSoft: "#133345",
  gridDot: "#293c4b",
  lid: "#2a4354",
  panel: "#1c2e3f",
  side: "#0e202e",
  deep: "#081524",
  joint: "#718691",
  off: "#344756",
  copper: "#ae8751",
  tape: "#1e3443",
  tapeEdge: "#4f5c5d",
  lamp: "#ffd76e",
  innerHighlight: "#516775",
  shadow: "#00000042",
  onSignal: "#091b27",
  isDark: true,
};

export const fontCn = (size = 12, weight = 600) =>
  weight +
  " " +
  Math.max(12, size) +
  'px "Noto Sans SC","Microsoft YaHei UI","PingFang SC","Microsoft YaHei",sans-serif';
export const fontMono = (size = 12, weight = 600) =>
  `${weight} ${Math.max(12, size)}px "JetBrains Mono","Cascadia Mono",Consolas,monospace`;

/**
 * Format negative numbers with true mathematical minus U+2212 (`−`),
 * preserving bracketed code indexing (`hidden_states[-1]`) and CLI flags (`--flag`).
 */
export function fmtMinus(value) {
  return String(value).replace(/(^|[=\s(,])-(?=\d)/g, "$1\u2212");
}

let grid;
export function beginStage(ctx, box, theme, palette) {
  const base = theme === "basalt" || theme === "dark" ? night : day;
  const p = palette?.panel ? palette : { ...base, ...palette };
  ctx.save();
  ctx.translate(box?.x || 0, box?.y || 0);
  ctx.scale((box?.w || 860) / 860, (box?.h || 236) / 236);
  ctx.beginPath();
  ctx.rect(0, 0, 860, 236);
  ctx.clip();
  if (!grid) {
    grid = new Path2D();
    for (let x = 7; x < 860; x += 9) for (let y = 5; y < 236; y += 9) grid.rect(x, y, 0.78, 0.78);
  }
  ctx.fillStyle = p.gridDot;
  ctx.fill(grid);
  ctx.lineJoin = "round";
  return p;
}

export function screw(ctx, p, x, y, r = 1.65) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = p.side;
  ctx.fill();
  ctx.lineWidth = 0.55;
  ctx.strokeStyle = p.joint;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - r * 0.59, y + r * 0.59);
  ctx.lineTo(x + r * 0.59, y - r * 0.59);
  ctx.strokeStyle = p.deep;
  ctx.stroke();
}

// A folded sheet-metal enclosure. Draw the backing and the face separately
// so the same silhouette works for a scope, a register and a paper reader.
export function housing(ctx, p, x, y, w, h, opts = {}) {
  const d = opts.depth ?? Math.min(6, Math.max(1.6, h * 0.055)),
    rise = d * 0.65;
  ctx.save();
  if (opts.alpha !== undefined) ctx.globalAlpha *= opts.alpha;
  if (opts.shadow !== false) {
    ctx.fillStyle = p.shadow;
    ctx.fillRect(x + 2, y + 3, w + d - 1, h);
  }
  ctx.beginPath();
  ctx.moveTo(x, y + 1);
  ctx.lineTo(x + d, y - rise);
  ctx.lineTo(x + w + d, y - rise);
  ctx.lineTo(x + w, y + 1);
  ctx.closePath();
  ctx.fillStyle = p.lid;
  ctx.fill();
  ctx.lineWidth = 0.76;
  ctx.strokeStyle = p.joint;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + w - 1, y + 0.5);
  ctx.lineTo(x + w + d, y - rise);
  ctx.lineTo(x + w + d, y + h - rise);
  ctx.lineTo(x + w - 0.5, y + h);
  ctx.closePath();
  ctx.fillStyle = p.side;
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(2.2, d * 0.6));
  ctx.fillStyle = opts.fill || p.panel;
  ctx.fill();
  ctx.strokeStyle = opts.stroke || p.joint;
  ctx.lineWidth = opts.lineWidth || opts.lw || 0.92;
  if (opts.dash) ctx.setLineDash(opts.dash);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = p.innerHighlight;
  ctx.fillRect(x + 1.8, y + 0.8, w - 3.6, 0.75);
  if (w >= 80 && h > 48) {
    for (const a of [x + 4, x + w - 4]) for (const b of [y + 4, y + h - 4]) screw(ctx, p, a, b, 1.3);
    if (w >= 118 && d >= 4) {
      ctx.beginPath();
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = p.joint;
      for (let i = 0; i < 4; i++) {
        ctx.moveTo(x + w - 30 + 5 * i + d * 0.45, y - rise + 0.6);
        ctx.lineTo(x + w - 30 + 5 * i, y - 0.6);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function instrument(ctx, x, y, w, h, p, opts = {}) {
  const large = h > 52 && w >= 80;
  housing(ctx, p, x, y, w, h, { ...opts, depth: large ? 5 : 2, fill: opts.fill || p.surface });
  if (!opts.header) return;
  const hh = opts.headerHeight || 23;
  ctx.save();
  ctx.fillStyle = opts.headerFill || p.panel;
  ctx.fillRect(x + 1, y + 1, w - 2, hh - 1);
  ctx.fillStyle = p.lineStrong;
  ctx.fillRect(x + 1, y + hh, w - 2, 0.75);
  let tx = x + 9;
  if (opts.accent) {
    ctx.fillStyle = opts.accent;
    ctx.fillRect(x + 8, y + hh * 0.5 - 4, 4, 8);
    ctx.fillStyle = p.lid;
    ctx.fillRect(x + 9, y + hh * 0.5 - 3, 2, 1);
    tx = x + 18;
  }
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = fontCn(opts.headerSize || 12, 700);
  ctx.fillStyle = opts.headerColor || p.ink;
  ctx.fillText(opts.header, tx, y + hh * 0.5 + 0.5);
  if (opts.headerRight) {
    ctx.font = opts.headerRightMono ? fontMono(12, 600) : fontCn(12, 600);
    ctx.fillStyle = opts.headerRightColor || p.muted;
    ctx.textAlign = "right";
    ctx.fillText(opts.headerRight, x + w - 9, y + hh * 0.5 + 0.5);
  }
  ctx.restore();
}
