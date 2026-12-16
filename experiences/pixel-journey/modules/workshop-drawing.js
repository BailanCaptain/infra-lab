import { housing } from "./cinema-art.js";
export const ramp = (p, from = 0, to = 1) => Math.min(1, Math.max(0, (p - from) / (to - from)));
export const mix = (a, b, u) => a + (b - a) * u;
export function ease(p, a, b) {
  const t = ramp(p, a, b);
  return t * t * (3 - 2 * t);
}

// All mechanisms use the film playhead. Seeking, pausing and toggling the
// experiment re-create the same ticket positions and readings exactly.
export class Drawing {
  constructor(kit) {
    this.kit = kit;
  }
  render(ctx, box, theme, palette, draw, p, alt) {
    this.c = ctx;
    this.P = this.kit.beginStage(ctx, box, theme, palette);
    try {
      draw(this, p, alt);
    } finally {
      ctx.restore();
    }
  }
  text(value, x, y, size = 11, color = this.P.ink, align = "center", weight = 600, mono = false) {
    const c = this.c;
    c.font = mono ? this.kit.fontMono(size, weight) : this.kit.fontCn(size, weight);
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = "middle";
    c.fillText(value, x, y);
  }
  num(value, x, y, size = 12, color = this.P.ink, align = "center") {
    this.text(value, x, y, size, color, align, 700, true);
  }
  box(x, y, w, h, fill, stroke, r = 1.5, lw = 0.88) {
    if (w <= 0 || h <= 0) return;
    const c = this.c;
    c.beginPath();
    if (r) c.roundRect(x, y, w, h, r);
    else c.rect(x, y, w, h);
    if (fill) {
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = lw;
      c.stroke();
    }
  }
  line(x, y, x1, y1, color = this.P.joint, lw = 0.95) {
    const c = this.c;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x1, y1);
    c.strokeStyle = color;
    c.lineWidth = lw;
    c.stroke();
  }
  path(points, color = this.P.joint, lw = 1.1) {
    const c = this.c;
    c.beginPath();
    for (let i = 0; i < points.length; i++) {
      const [x, y] = points[i];
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.strokeStyle = color;
    c.lineWidth = lw;
    c.stroke();
  }
  dot(x, y, r, color, stroke, sw = 0.75) {
    const c = this.c;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    if (color) {
      c.fillStyle = color;
      c.fill();
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = sw;
      c.stroke();
    }
  }
  arrow(x, y, x1, y1, color = this.P.joint, lw = 1.15) {
    const a = Math.atan2(y1 - y, x1 - x),
      b = Math.cos(a),
      d = Math.sin(a);
    this.line(x, y, x1, y1, color, lw);
    this.path(
      [
        [x1 - 5 * b - 3 * d, y1 - 5 * d + 3 * b],
        [x1, y1],
        [x1 - 5 * b + 3 * d, y1 - 5 * d - 3 * b],
      ],
      color,
      lw,
    );
  }
  head(x, w, label, value = "", color = this.P.tokenInk) {
    this.text(label, x, 20, 11.8, this.P.ink, "left", 680);
    if (value !== "") this.num(value, x + w, 20, 12.4, color, "right");
  }
  body(x, y, w, h, fill) {
    housing(this.c, this.P, x, y, w, h, { fill, depth: Math.min(8, h * 0.108) });
  }
  label(value, x, y = 191, color = this.P.muted) {
    this.text(value, x, y, 10.3, color, "center", 550);
  }
  // A continuously advancing strip of punched stock. Only two narrow
  // regions are clipped, so moving the tape never clips a ticket in flight.
  tape(x, y, w, h, travel = 0) {
    const c = this.c,
      P = this.P;
    this.box(x + 1, y + 1, w - 2, h - 2, P.tape, P.copper);
    for (const v of [y, y + h - 9]) {
      this.box(x - 1, v, w + 2, 9, P.tapeEdge, P.copper);
      c.save();
      c.beginPath();
      c.rect(x, v + 1, w, 7);
      c.clip();
      c.fillStyle = P.elevated;
      c.strokeStyle = P.copper;
      c.lineWidth = 0.65;
      c.beginPath();
      for (let a = x - 4 + (travel % 12); a < x + w + 3; a += 12) {
        c.moveTo(a + 2.1, v + 4.5);
        c.arc(a, v + 4.5, 2.1, 0, Math.PI * 2);
      }
      c.fill();
      c.stroke();
      c.restore();
    }
  }
  // Scored corner, thumb notch, tear line, and a distinct registration mark.
  ticket(id, cx, cy, kind = "token", w = 55, h = 32, angle = 0) {
    const c = this.c,
      P = this.P;
    const col = P[kind + "Ink"] || P.muted,
      bg = P[kind + "Soft"] || P.off;
    c.save();
    c.translate(cx, cy);
    c.rotate(angle);
    c.translate(-w / 2, -h / 2);
    const r = h * 0.125,
      k = h * 0.21;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(w - k, 0);
    c.lineTo(w, k);
    c.lineTo(w, h);
    c.lineTo(0, h);
    c.lineTo(0, h * 0.5 + r);
    c.arc(0, h * 0.5, r, Math.PI / 2, -Math.PI / 2, true);
    c.closePath();
    c.fillStyle = bg;
    c.fill();
    c.strokeStyle = col;
    c.lineWidth = kind === "token" ? 1.45 : 1;
    c.stroke();
    this.path(
      [
        [w - k, 0],
        [w - k, k],
        [w, k],
      ],
      col,
      0.7,
    );
    c.setLineDash([2.5, 2]);
    this.line(w * 0.68, 2, w * 0.68, h - 2, col, 0.8);
    c.setLineDash([]);
    this.num(id, w * 0.36, h * 0.53, h * 0.54, col);
    for (let j = 0; j < 4; j++) {
      this.box(
        w * 0.76,
        h * (0.31 + j * 0.15),
        w * [0.15, 0.11, 0.18, 0.12][(j + id.charCodeAt(0)) % 4],
        h * 0.081,
        col,
        null,
        0,
      );
    }
    c.restore();
  }
  reel(x, y, r, t) {
    const P = this.P;
    this.dot(x, y, r, P.surface, P.joint);
    this.dot(x, y, r * 0.74, P.panel, P.line);
    for (let i = 0; i < 3; i++) {
      let a = 2 * Math.PI * (t + i / 3);
      this.dot(x + Math.cos(a) * r * 0.52, y + Math.sin(a) * r * 0.52, r * 0.175, P.deep);
    }
    this.dot(x, y, r * 0.14, P.copper);
  }
  token(value, x, y, w, h, key = "token", filled = true) {
    const P = this.P;
    const tone = P[key + "Ink"] || P[key];
    this.box(
      x - w / 2,
      y - h / 2,
      w,
      h,
      filled ? P[key + "Soft"] : P.surface,
      filled ? tone : P.line,
      1.6,
      filled ? 1.1 : 0.82,
    );
    if (filled) this.text(value, x, y + 0.45, Math.min(15, h * 0.54), tone, "center", 700);
    else this.dot(x, y, 1.35, P.line);
  }
  meter(x, y, w, h, value, key = "token", ticks = 9) {
    const P = this.P,
      step = w / ticks;
    const cells = Math.round(ramp(value) * ticks);
    for (let i = 0; i < ticks; i++)
      this.box(x + i * step, y, step - 1.7, h, i < cells ? P[key] : P.line, null, 0);
  }
  // The receipt has only four slots. A new glyph locks in on the arrival
  // of the corresponding output token; the head stays at the latest one.
  receipt(x, y, w, h, letters, count, progress, label) {
    const P = this.P;
    this.body(x, y, w, h);
    this.reel(x + 16, y + 19, 10, progress * 0.7);
    this.reel(x + 39, y + 19, 10, progress * 0.7);
    this.text(label, x + w * 0.62, y + 20, 10.8, P.ink2, "center", 660);
    this.dot(x + w - 15, y + 19, 3.6, count ? P.token : P.line, P.joint);
    this.line(x + 8, y + 35, x + w - 8, y + 35);
    this.box(x + 10, y + 43, w - 20, h - 59, P.deep, P.joint);
    this.box(x + 14, y + 47, w - 28, h - 67, P.lid);
    for (let v of [y + 51, y + h - 24])
      for (let a = x + 18; a < x + w - 16; a += 7) this.dot(a, v, 1.06, P.side);
    const slot = (w - 42) / letters.length;
    for (let j = 0; j < letters.length; j++) {
      this.token(
        letters[j],
        x + 21 + (j + 0.5) * slot,
        y + h * 0.5 + 13,
        slot - 5,
        h - 88,
        "token",
        j < count,
      );
    }
    this.line(x + 20, y + h - 10, x + w - 20, y + h - 10, P.joint, 2.3);
    this.line(x + 27, y + h - 8, x + w - 27, y + h - 8, P.lid, 0.75);
  }
  strip(x, y, w, value, key = "token", size = 11.2) {
    const P = this.P;
    this.box(x, y, w, 23, P[key + "Soft"], P[key], 2);
    this.text(value, x + w / 2, y + 11.8, size, P[key + "Ink"] || P[key], "center", 670);
  }
  // A narrow ruler below the instruments pairs the motion with a measurement.
  ruler(x, y, w, elapsed, total, cut = total) {
    const P = this.P;
    const a = x + w * ramp(elapsed / total),
      b = x + w * ramp(cut / total);
    this.line(x, y, x + w, y, P.line, 4.8);
    this.line(x, y, Math.min(a, b), y, P.weight, 4.8);
    if (a > b) this.line(b, y, a, y, P.token, 4.8);
    this.dot(x, y, 3.25, P.weightInk);
    this.dot(a, y, 3.3, P.surface, a > b ? P.token : P.weight, 1.9);
  }
}
