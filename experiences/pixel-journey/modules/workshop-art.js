import { actorFrame } from "./campus-props.js";
import { roomSprites } from "./workshop-sprites.js";
import day from "../art/porcelain.webp?url";
import night from "../art/basalt.webp?url";
import lowerDay from "../art/under-porcelain.webp?url";
import lowerNight from "../art/under-basalt.webp?url";
import { createSignals } from "./workshop-signals.js";

const artwork = { porcelain: [day, lowerDay], basalt: [night, lowerNight] };

// Near leaves pan independently of the room's twelve illustrated frames per
// second. Cache only the four small cutouts, never a viewport-sized layer.
function foliage(plane, before) {
  const leaves = Array.from({ length: 4 }, (_, i) => {
    const [sx, sy, w, h, x, y] = roomSprites["leaf" + i];
    const leaf = document.createElement("canvas");
    leaf.className = "workshop-leaf";
    leaf.width = w;
    leaf.height = h;
    leaf.style.left = x * 2 + "px";
    leaf.style.top = (y + 16) * 2 + "px";
    leaf.style.width = w * 2 + "px";
    leaf.style.height = h * 2 + "px";
    plane.insertBefore(leaf, before);
    const ctx = leaf.getContext("2d");
    ctx.globalCompositeOperation = "copy";
    return { leaf, draw: (image) => ctx.drawImage(image, sx, sy, w, h, 0, 0, w, h) };
  });
  return {
    draw(image) {
      for (const entry of leaves) entry.draw(image);
    },
    move(cam) {
      const dx = ((cam.w / 2 - cam.offsetX) / cam.scale - 754) * 0.1;
      const dy = ((cam.h / 2 - cam.offsetY) / cam.scale - 506) * 0.11;
      const shift = "translate(" + dx + "px," + dy + "px)";
      for (const { leaf } of leaves) leaf.style.transform = shift;
    },
  };
}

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

export function createWorkshop({ shell, viewport, props, heroImage, wake, ready }) {
  // Keep every painted pixel on the same world grid as the actor and path.
  // The camera moves the plane, never the drawing surface or its hit area.
  const [, , width, height, left, top] = roomSprites.room;
  const canvas = document.createElement("canvas");
  canvas.id = "workshopRoom";
  canvas.width = width * 2;
  canvas.height = height * 2;
  canvas.style.left = left * 2 + "px";
  canvas.style.top = (top + 16) * 2 + "px";
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(2, 0, 0, 2, -left * 2, -top * 2);
  const plane = document.createElement("div");
  plane.className = "workshop-plane";
  plane.setAttribute("aria-hidden", "true");
  plane.innerHTML = '<svg viewBox="0 0 1536 1024" class="walk-path"><path/></svg>';
  plane.prepend(canvas);
  const leaves = foliage(plane, plane.lastChild);
  const route = plane.querySelector("path");
  const paint = createSignals();
  const sprite = document.createElement("canvas");
  sprite.width = 128;
  sprite.height = 120;
  sprite.id = "workshopActor";
  const actor = sprite.getContext("2d");
  plane.append(sprite);
  viewport.append(plane);

  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "workshop-retry";
  retry.textContent = "重新加载工坊画面";
  retry.hidden = true;
  shell.querySelector(".stage-card").append(retry);

  let mini,
    miniInside,
    lastClock,
    clock = 0,
    reach = 1;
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
    lastFrame = null,
    lastScene = "",
    lastElapsed = 0,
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
      leaves.draw(base);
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
    mini = null;
    pose = "";
    lastSprite = "";
    lastFrame = null;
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
    under = reduced ? goal : under + Math.sign(goal - under) * Math.min(Math.abs(goal - under), dt * 3.5);

    const pos = "translate(" + cam.offsetX + "px," + cam.offsetY + "px) scale(" + cam.scale + ")";
    if (pose !== pos) {
      plane.style.transform = pos;
      leaves.move(cam);
      pose = pos;
    }
    const frameTime = Math.min(0.2, Math.max(0, t - (lastClock ?? t)));
    lastClock = t;
    if (!reduced && (!cinemaOpen || (!state.cinemaPaused && !state.scrubbing))) clock += frameTime;
    const elapsed = reduced ? 0 : Math.floor(clock * 12) / 12;
    const film = cinemaOpen ? (state.discovery?.signal ?? activeAct) : 0;
    const phase = cinemaOpen ? Math.floor(cinemaTime / state.PHASE_DURATION) : 0;
    const time = reduced ? 0 : Math.floor(cinemaTime * 12) / 12;
    // Sample the room once per illustrated frame. While a lesson plays the
    // playhead drives that cadence, so offset clocks cannot double its work.
    const scene = [cinemaOpen ? time : elapsed, film, phase].join("/");
    const key = under ? [scene, under, Math.round(hero.x / 2), Math.round(hero.y / 2)].join("/") : scene;
    if (key !== lastFrame) {
      const x = hero.x / 2,
        y = hero.y / 2 - 16;
      const gate = under * Math.max(0, Math.min(1, (284 - y) / 67, (107 - Math.abs(x - 290)) / 54));
      const cut = gate * gate * (3 - 2 * gate);
      // A new atlas needs a full paint. Otherwise the far sky, roof and
      // foreground tiles are static. Between ambient ticks only the opening
      // above the technician and the lower workstations can change.
      if (lastFrame !== null) {
        ctx.save();
        ctx.beginPath();
        if (scene === lastScene && lastElapsed === elapsed) ctx.rect(130, 20, 665, 360);
        else ctx.rect(left, -40, 760 - left, 492);
        ctx.clip();
      }
      paint(ctx, base, inside, colors.night, under, hero, elapsed, film, time, phase, cut);
      if (lastFrame !== null) ctx.restore();
      lastScene = scene;
      lastElapsed = elapsed;
      lastFrame = key;
    }
    if (previousPath !== waypoints || previousLength !== waypoints.length) {
      const d = waypoints.map((pt) => "L" + pt.x + " " + pt.y).join("");
      route.setAttribute("d", d ? "M" + hero.x + " " + hero.y + d : "");
      previousPath = waypoints;
      previousLength = waypoints.length;
    }

    const x = Math.round(hero.x / 2) * 2,
      y = Math.round(hero.y / 2) * 2;
    if (reduced || !cinemaOpen) reach = 1;
    else if (!state.cinemaPaused) reach = Math.min(1, reach + dt);
    const frame = actorFrame(hero, elapsed, reach);
    const spriteKey = [x, y, hero.floor, hero.dirRow, frame].join("/");
    if (lastSprite !== spriteKey) {
      actor.clearRect(0, 0, sprite.width, sprite.height);
      if (actorReady) props.paintActor(actor, base, heroImage, hero, colors, frame);
      sprite.style.transform = "translate(" + (x - 64) + "px," + (y - 106) + "px)";
      if (sprite.dataset.floor !== hero.floor) sprite.dataset.floor = hero.floor;
      lastSprite = spriteKey;
    }
    if (actorReady) announce();
    return under !== goal || (needsLower && !state.inside && !state.pendingDiscovery);
  }
  return {
    render,
    interact() {
      reach = 0;
    },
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
      if (!base) return null;
      if (!mini || miniInside !== this.lowerVisible) {
        miniInside = this.lowerVisible;
        mini = document.createElement("canvas");
        mini.width = 384;
        mini.height = 256;
        const context = mini.getContext("2d", { alpha: false });
        context.setTransform(0.5, 0, 0, 0.5, 0, 8);
        paint(
          context,
          base,
          inside,
          colors.night,
          miniInside ? 1 : 0,
          { x: 630, y: 436 },
          0,
          0,
          0,
          0,
          miniInside ? 1 : 0,
          true,
        );
      }
      return mini;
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
