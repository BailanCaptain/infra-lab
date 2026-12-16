import { actorCell, equipment, floorUV } from "./workshop-layout.js";
import { roomSprites } from "./workshop-sprites.js";
import { stairPosition } from "./campus-map.js";

export function actorFrame(hero, clock, reach) {
  if (reach >= 0 && reach < 0.7) return [15, 16, 17, 17, 18, 18, 12][Math.floor(reach * 10)];
  if (hero.moving) return Math.round(hero.walkAnim * 12) % 12;
  if (clock % 8.4 > 7.92) return 19;
  return clock % 4.7 > 4.51 ? 14 : clock % 2.32 > 1.28 ? 13 : 12;
}

const units = Object.entries(equipment);
function occlude(ctx, atlas, hero, x, y, s) {
  ctx.globalCompositeOperation = "destination-out";
  function mask(id, amount = 1) {
    const [sx, sy, w, h, l, t, density = 1] = roomSprites[id];
    if (l > x + 31 || l + w < x - 31 || t > y + 8 || t + h < y - 53) return;
    ctx.globalAlpha = amount;
    ctx.drawImage(atlas, sx, sy, w * density, h * density, l, t, w, h);
  }
  if (hero.floor === "upper") mask("railing");
  else if (hero.floor === "stairs") {
    // The first rail passes *behind* the technician as he rounds the
    // landing. Only the rail at the near edge of the current flight can
    // occlude his boots. The same order holds while climbing back up.
    if (s < 168) {
      mask("guard");
      mask("gateRail");
    }
    if (s >= 128 && s < 232) mask("footRail");
  } else {
    const [u, v] = floorUV(x, y);
    if (y < 332) mask("pot", 0.6);
    if (y < 287 && x < 260) {
      mask("foot", 0.74);
      mask("footRail", 0.74);
    }
    for (const [id, [left, back, w, d]] of units) {
      if (u >= left + w || v >= back + d) continue;
      const name = id === "benchmark" ? "spool" : id === "request" ? "crt" : id;
      // Keep a readable silhouette through a tall machine, but ground the
      // technician's feet behind it as he walks around the back.
      mask(name, 0.42);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - 30, y - 15, 64, 24);
      ctx.clip();
      mask(name, 0.78);
      ctx.restore();
    }
  }
}

function paintActor(ctx, atlas, image, hero, colors, frame) {
  const x = Math.round(hero.x / 2),
    y = Math.round(hero.y / 2) - 16;
  const s = hero.floor === "stairs" ? stairPosition(hero) : -1;
  const lift = s >= 0 && (s < 128 || (s >= 168 && s < 232)) ? 1 : 0;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(2, 0, 0, 2, 64 - 2 * x, 106 - 2 * y);
  const night = colors.night;
  if (hero.floor === "lower" && y > 250) {
    ctx.fillStyle = night ? "#020c1a4f" : "#3d36454a";
    for (let i = 0; i < 24; i++) ctx.fillRect(x - 5 + i, y + Math.round(i * 0.36), i < 19 ? 8 : 6, 1);
  }
  ctx.fillStyle = night ? "#070a1a8a" : "#29192a70";
  for (let i = -3; i <= 3; i++) {
    const w = (hero.moving ? 11 : 9) - Math.round(i * i * 0.7);
    ctx.fillRect(x + 1 - w, y + 1 + i, w * 2 + 1, 1);
  }
  ctx.fillStyle = night ? "#07081996" : "#1f162570";
  ctx.fillRect(x - 7, y, 14, 2);
  const { width, height, footX, footY } = actorCell;
  ctx.drawImage(
    image,
    frame * width,
    (hero.dirRow + (night ? 8 : 0)) * height,
    width,
    height,
    x - footX,
    y - footY - lift,
    width,
    height,
  );
  occlude(ctx, atlas, hero, x, y, s);
  ctx.restore();
}

export function registerCampusProps(pj) {
  pj.CampusProps = { paintActor };
}
