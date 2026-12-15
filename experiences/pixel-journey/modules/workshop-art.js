import day from "../art/porcelain.webp?url";
import night from "../art/basalt.webp?url";
import lowerDay from "../art/under-porcelain.webp?url";
import lowerNight from "../art/under-basalt.webp?url";
import { createSignals } from "./workshop-signals.js";

const artwork = { porcelain: [day, lowerDay], basalt: [night, lowerNight] };

// The ground-floor lighting extends to the interior edge of the plinth.
// Cutting across a floor tile leaves a hard seam at the foot of the stairs.
const cutaway = new Path2D("M158 344L769 51 1391 344 1391 638 830 946 158 615Z");

function palette(shell, theme) {
  const css = getComputedStyle(shell);
  const read = (key) => css.getPropertyValue("--workshop-" + key).trim();
  const range = (key) => read(key).split(/\s+/);
  const [deep, belt, bolt] = range("machine");
  const [copper, amber, light] = range("light");
  const [glass, teal, cyan] = range("display");
  const [blue, violet, white] = range("signal");
  return {
    night: theme === "basalt",
    deep,
    belt,
    bolt,
    light,
    amber,
    copper,
    glass,
    teal,
    cyan,
    blue,
    violet,
    white,
    backdrop: read("backdrop"),
    ink: read("ink"),
    paper: read("paper"),
    pin: read("active"),
    hero: read("pulse"),
    contact: read("contact"),
    cast: read("cast"),
  };
}

function paintRoom(ctx, cam, base, inside, amount, p) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height;
  const k = (cam.scale * w) / cam.w;
  const x = Math.round((cam.offsetX * w) / cam.w),
    y = Math.round((cam.offsetY * h) / cam.h);
  ctx.fillStyle = p.backdrop;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.setTransform(k, 0, 0, k, x, y);
  ctx.imageSmoothingEnabled = k < 1.55;
  ctx.drawImage(base, 0, 0);
  if (inside && amount > 0) {
    ctx.save();
    ctx.clip(cutaway);
    ctx.globalAlpha = amount;
    ctx.drawImage(inside, 0, 0);
    ctx.restore();
  }
  // The clear area around the plinth extends into any letterboxing.
  const width = base.naturalWidth,
    height = base.naturalHeight;
  for (const [a, b, dx, dy] of [
    [0, 0, 60, 0],
    [width, 0, -60, 0],
    [0, 0, 0, 16],
    [0, height, 0, -18],
  ]) {
    const edge = ctx.createLinearGradient(a, b, a + dx, b + dy);
    edge.addColorStop(0, p.backdrop);
    edge.addColorStop(1, p.backdrop + "00");
    ctx.fillStyle = edge;
    ctx.fillRect(a, b, dx || width, dy || height);
  }
  ctx.restore();
}

export function createWorkshop({ shell, canvas, props, directory, heroImage, paintActor, wake, ready }) {
  const ctx = canvas.getContext("2d", { alpha: false });
  const plane = document.createElement("div");
  plane.className = "workshop-plane";
  plane.setAttribute("aria-hidden", "true");
  plane.innerHTML = '<svg viewBox="0 0 1536 1024" class="walk-path"><path/></svg>';
  const route = plane.querySelector("path");
  const signals = createSignals(plane);
  const sprite = document.createElement("canvas");
  sprite.width = 128;
  sprite.height = 112;
  sprite.id = "workshopActor";
  const actor = sprite.getContext("2d");
  plane.append(sprite);
  canvas.after(plane);

  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "workshop-retry";
  retry.textContent = "重新加载工坊画面";
  retry.hidden = true;
  shell.querySelector(".stage-card").append(retry);

  let theme,
    colors,
    requestedPalette,
    base,
    inside,
    actorFailed = false,
    dead = false,
    announced = false;
  let under = 0,
    needsLower = false,
    pose = "",
    lastSprite = "",
    lastFrame = -1,
    previousPath,
    previousLength;
  const images = new Map();
  const pending = new Set();
  const actorUrl = heroImage.src;
  let actorReady = heroImage.complete && heroImage.naturalWidth > 0;

  // Swap both visible layers in one paint. Defer downloading the back aisle
  // until a visit, including after a theme change upstairs.
  function commitArt() {
    const [room, aisle] = artwork[theme];
    if (!images.has(room) || (needsLower && !images.has(aisle))) return;
    if (base !== images.get(room)) {
      base = images.get(room);
      directory.drawIcons(base);
    }
    colors = requestedPalette;
    inside = images.get(aisle);
    retry.hidden = !actorFailed;
    invalidate();
  }
  function load(url) {
    if (images.has(url) || pending.has(url)) return;
    pending.add(url);
    const image = new Image();
    image.decoding = "async";
    if (url === artwork[theme][0]) image.fetchPriority = "high";
    image.src = url;
    image.decode().then(
      () => {
        pending.delete(url);
        if (dead) return;
        images.set(url, image);
        if (artwork[theme].includes(url)) commitArt();
      },
      () => {
        pending.delete(url);
        if (dead) return;
        const [room, aisle] = artwork[theme];
        if (url === room || (needsLower && url === aisle)) {
          showFailure();
        }
      },
    );
  }
  function announce() {
    if (announced) return;
    announced = true;
    ready?.();
  }
  function showFailure() {
    retry.hidden = false;
    announce();
  }
  function actorLoaded() {
    actorReady = true;
    invalidate();
  }
  function actorError() {
    actorFailed = true;
    showFailure();
  }
  function invalidate() {
    pose = "";
    lastSprite = "";
    lastFrame = -1;
    wake();
  }
  function prepareLower() {
    if (needsLower) return;
    needsLower = true;
    load(artwork[theme][1]);
    commitArt();
  }
  function setTheme(value) {
    theme = value;
    requestedPalette = palette(shell, theme);
    colors ??= requestedPalette;
    retry.hidden = !actorFailed;
    load(artwork[theme][0]);
    if (needsLower) load(artwork[theme][1]);
    commitArt();
  }
  retry.addEventListener("click", () => {
    if (actorFailed) {
      actorFailed = false;
      heroImage.src = actorUrl;
    }
    setTheme(theme);
  });
  heroImage.addEventListener("load", actorLoaded);
  heroImage.addEventListener("error", actorError);

  function render(state, t, dt, reduced) {
    const { cam, hero, waypoints, cinemaOpen, cinemaTime, activeAct } = state;
    if (needsLower && !state.inside && !state.pendingDiscovery && !under) {
      needsLower = false;
      commitArt();
    }
    if (!base) return false;
    const goal = state.inside && inside ? 1 : 0;
    const old = under;
    under = reduced ? goal : under + Math.sign(goal - under) * Math.min(Math.abs(goal - under), dt * 3.5);
    const key = [canvas.width, canvas.height, cam.scale, cam.offsetX, cam.offsetY].join("/");
    if (pose !== key || old !== under) {
      paintRoom(ctx, cam, base, inside, under * under * (3 - 2 * under), colors);
      plane.style.transform =
        "translate(" + cam.offsetX + "px," + cam.offsetY + "px) scale(" + cam.scale + ")";
      pose = key;
    }

    if (previousPath !== waypoints || previousLength !== waypoints.length) {
      const d = waypoints.map((pt) => "L" + pt.x + " " + pt.y).join("");
      route.setAttribute("d", d ? "M" + hero.x + " " + hero.y + d : "");
      previousPath = waypoints;
      previousLength = waypoints.length;
    }

    const film = cinemaOpen ? (state.discovery?.signal ?? activeAct) : 0;
    const active = film || (state.hoverAct ?? state.pendingActArrival ?? activeAct);
    const time = reduced ? 0 : cinemaOpen ? cinemaTime : t;
    const phase = cinemaOpen ? Math.floor(cinemaTime / state.PHASE_DURATION) : 0;
    const frame = [Math.floor(time * 12), phase, cinemaOpen, active, under > 0.5, reduced].join(":");
    if (frame !== lastFrame) {
      signals(colors, under > 0.5, film, time, phase, active, !reduced);
      lastFrame = frame;
    }
    const x = Math.round(hero.x),
      y = Math.round(hero.y);
    const spriteKey = [
      x,
      y,
      hero.floor,
      hero.dirRow,
      hero.moving,
      Math.floor(hero.walkAnim),
      under > 0.5,
    ].join(":");
    if (lastSprite !== spriteKey) {
      actor.clearRect(0, 0, sprite.width, sprite.height);
      if (actorReady) {
        actor.save();
        actor.translate(64 - x, 86 - y);
        paintActor(actor, colors);
        props.cutout(actor, hero, under > 0.5);
        actor.restore();
      }
      sprite.style.transform = "translate(" + (x - 64) + "px," + (y - 86) + "px)";
      if (sprite.dataset.floor !== hero.floor) sprite.dataset.floor = hero.floor;
      lastSprite = spriteKey;
    }
    if (actorReady) announce();
    return under !== goal || (needsLower && !state.inside && !state.pendingDiscovery);
  }
  return {
    render,
    setTheme,
    prepareLower,
    invalidate,
    get palette() {
      return colors;
    },
    get lowerReady() {
      return Boolean(inside);
    },
    // Navigation, pins and the minimap follow the painted cutaway. The player
    // can reach the aisle before the image is decoded or halfway faded in.
    get lowerVisible() {
      return under > 0.5;
    },
    get mapImage() {
      return this.lowerVisible ? inside : base;
    },
    dispose() {
      dead = true;
      heroImage.removeEventListener("load", actorLoaded);
      heroImage.removeEventListener("error", actorError);
      images.clear();
      base = null;
      inside = null;
    },
  };
}
