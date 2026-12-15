// A thin adapter over Act I's drawing primitives. Coordinates are in the
// player's existing 860 × 236 view box, independent of desktop scale and zoom.
export const ramp = (p, from = 0, to = 1) => Math.min(1, Math.max(0, (p - from) / (to - from)));
export const mix = (a, b, u) => a + (b - a) * u;
export function ease(p, a, b) {
  const u = ramp(p, a, b);
  return u * u * (3 - 2 * u);
}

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
  tint(color, alpha) {
    return this.kit.rgba(color, alpha);
  }
  frame(x, w, header, accent, headerRight) {
    this.kit.drawGlassCard(this.c, x, 11, w, 214, this.P, { header, accent, headerRight });
  }
  text(value, x, y, size = 11, color = this.P.ink, align = "center", weight = 600, mono = false) {
    const c = this.c;
    c.font = mono ? this.kit.fontMono(size, weight) : this.kit.fontCn(size, weight);
    c.textAlign = align;
    c.textBaseline = "middle";
    c.fillStyle = color;
    c.fillText(value, x, y);
  }
  num(value, x, y, size = 12, color = this.P.ink, align = "center") {
    this.text(value, x, y, size, color, align, 700, true);
  }
  badge(label, x, y, key = "token", size = 10.5) {
    const p = this.P;
    this.kit.drawPill(this.c, x, y, label, p, {
      size,
      fill: p[key + "Soft"],
      stroke: this.tint(p[key], 0.62),
      color: p[key + "Ink"] || p[key],
    });
  }
  box(x, y, w, h, fill, stroke, r = 4, lw = 1) {
    if (w <= 0 || h <= 0) return;
    const c = this.c;
    this.kit.roundRectPath(c, x, y, w, h, r);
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
  line(x, y, x1, y1, color = this.P.lineStrong, width = 1) {
    const c = this.c;
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x1, y1);
    c.stroke();
  }
  dot(x, y, r, color) {
    const c = this.c;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fillStyle = color;
    c.fill();
  }
  // Moving bead on a directed connection. The timeline itself is scrub-safe.
  wire(x, y, x1, y1, color, u) {
    const dx = x1 - x,
      dy = y1 - y,
      length = Math.hypot(dx, dy);
    const a = dx / length,
      b = dy / length;
    this.line(x, y, x1, y1, this.tint(color, 0.38), 1.4);
    this.line(x1 - 5 * a - 3 * b, y1 - 5 * b + 3 * a, x1, y1, color, 1.5);
    this.line(x1 - 5 * a + 3 * b, y1 - 5 * b - 3 * a, x1, y1, color, 1.5);
    if (u <= 0) return;
    const tx = x + dx * u,
      ty = y + dy * u;
    this.line(x, y, tx, ty, color, 1.55);
    this.dot(tx, ty, 5.5, this.tint(color, 0.19));
    this.dot(tx, ty, 2.8, color);
  }
  chip(value, x, y, width, height, key, active = true) {
    const p = this.P;
    this.box(
      x - width / 2,
      y - height / 2,
      width,
      height,
      active ? p[key + "Soft"] : p.sunken,
      active ? p[key] : p.lineStrong,
      4,
      active ? 1.2 : 0.8,
    );
    this.text(value, x, y, 12, active ? p[key + "Ink"] || p[key] : p.muted, "center", 700);
  }
  // A physical bank uses the same bevel and pin geometry on all four stations.
  bank(x, y, cols, rows, step, filled, key) {
    const p = this.P;
    this.box(x - 5, y - 5, cols * step + 7, rows * step + 7, p.sunken, p.lineStrong);
    for (let i = 0; i < cols * rows; i++) {
      const px = x + (i % cols) * step,
        py = y + Math.floor(i / cols) * step;
      const col = i < filled ? p[key] : p.lineStrong;
      this.box(px, py, step - 3, step - 3, this.tint(col, i < filled ? 0.78 : 0.12), col, 2);
      if (i < filled) this.line(px + 2, py + 2, px + step - 5, py + 2, p[key + "Soft"]);
    }
  }
}
