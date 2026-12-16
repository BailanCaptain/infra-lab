import { icon } from "./directory.js";

// Screen-space labels stay legible at either zoom. Markers, keyboard navigation
// and physical proximity all refer to the same station in the floor plan.
export function mountMarkers(shell, map, { visit, explore, leave, hover }) {
  const viewport = shell.querySelector("#stageViewport");
  const menu = shell.querySelector(".explore");
  const mini = shell.querySelector(".mini-map");
  const markers = document.createElement("div");
  markers.className = "station-markers";
  viewport.append(markers);
  const list = menu.querySelector("nav");
  for (const item of map.DISCOVERIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.innerHTML =
      icon(item.id) +
      "<strong>" +
      item.name +
      "</strong><span>" +
      item.place.split(" · ")[1] +
      "</span>" +
      icon("right");
    btn.addEventListener("click", () => explore(item));
    list.append(btn);
  }
  const up = document.createElement("button");
  up.type = "button";
  up.innerHTML = icon("layers") + "<strong>返回二层</strong><span>西侧楼梯</span>" + icon("right");
  up.addEventListener("click", () => {
    menu.open = false;
    leave();
  });
  list.append(up);
  menu.addEventListener("toggle", () => {
    if (menu.open) mini.open = false;
  });
  mini.addEventListener("toggle", () => {
    if (mini.open) menu.open = false;
  });
  viewport.addEventListener("pointerdown", (event) => {
    if (!menu.contains(event.target)) menu.open = false;
  });

  function pin(label, className, click) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "station-pin " + className;
    btn.setAttribute("aria-label", label);
    btn.addEventListener("click", click);
    markers.append(btn);
    return btn;
  }
  const stops = map.ZONES.map((z) => {
    const btn = pin("走到" + z.actLabel + "，" + z.shortName, z.labelBelow ? "below" : "", () =>
      visit(z.act),
    );
    btn.innerHTML = "<b>" + String(z.act).padStart(2, "0") + "</b><span>" + z.shortName + "</span>";
    btn.addEventListener("mouseenter", () => hover(z.act));
    btn.addEventListener("mouseleave", () => hover(null));
    return { btn, z };
  });
  for (const item of map.DISCOVERIES) {
    const btn = pin("走到" + item.place, "nook", () => explore(item));
    btn.innerHTML = icon(item.id) + item.name;
    stops.push({ btn, z: item });
  }
  const portal = pin("从楼梯口进入楼下探索", "nook portal", () => explore(map.DISCOVERIES[0]));
  portal.innerHTML = "↓ 楼下探索";
  const stairs = pin("沿楼梯返回二层", "nook portal", leave);
  stairs.innerHTML = icon("layers") + "上楼";
  let lastPose = "";
  let lastActive = "";
  let lastFeet = "";
  const controls = viewport.querySelector(".view-modes");
  let controlsLeft = 0,
    controlsBottom = 0,
    markerSize = 0;
  function resize(rect) {
    // Read layout only on viewport changes. Leave room for the full label
    // on hover, even when the third instrument is tucked under the toolbar.
    const bounds = controls.getBoundingClientRect();
    markerSize = parseFloat(getComputedStyle(markers).fontSize);
    controlsLeft = bounds.left - rect.left - markerSize * 6;
    controlsBottom = Math.ceil(bounds.bottom - rect.top + markerSize * 3.1);
    lastPose = "";
  }
  function sync(state, inside) {
    if (state.cinemaOpen) return;
    const { cam, hero, pendingActArrival, visitedActs } = state;
    const pose = [
      cam.scale,
      cam.offsetX,
      cam.offsetY,
      cam.w,
      cam.h,
      state.viewMode,
      inside,
      hero.floor,
      hero.moving,
    ].join(":");
    if (lastPose !== pose) {
      const place = (btn, x, y, on) => {
        const px = Math.round(cam.offsetX + x * cam.scale);
        let py = Math.round(cam.offsetY + y * cam.scale);
        const nearToolbar = px > controlsLeft && py < controlsBottom;
        if (state.viewMode === "overview" && nearToolbar && py > controlsBottom - markerSize * 2) {
          py = controlsBottom;
        }
        const below = btn.classList.contains("below");
        const shown =
          on &&
          px > 25 &&
          px < cam.w - 25 &&
          py > (below ? 0 : 52) &&
          py < cam.h - (below ? 54 : 0) &&
          !(py > cam.h - 82 && (px < 470 || px > cam.w - 494)) &&
          !(py < controlsBottom && (px > controlsLeft || px < 195));
        // Panning moves pins in and out of view. Keeping their layout boxes
        // avoids laying out the stage for every crossing of the viewport edge.
        const visibility = shown ? "" : "hidden";
        if (btn.style.visibility !== visibility) btn.style.visibility = visibility;
        if (!shown) return;
        btn.style.translate = px + "px " + py + "px";
      };
      for (const { btn, z } of stops) place(btn, z.labelX, z.labelY, z.act ? z.act > 3 || !inside : inside);
      place(portal, 593, 441, !inside && !hero.moving && hero.floor !== "stairs");
      place(stairs, 387, 557, inside && !hero.moving);
      up.hidden = hero.floor === "upper";
      lastPose = pose;
    }
    const act = state.hoverAct ?? pendingActArrival ?? (hero.moving || inside ? null : state.activeAct);
    const active = [act, visitedActs.size, inside, state.pendingDiscovery?.id].join(":");
    // Fade an overlapping pin while traversing a narrow aisle. Estimate the
    // small text box in screen pixels instead of measuring the DOM every step.
    const feet = [hero.x, hero.y, hero.moving, cam.scale, act].join(":");
    if (lastFeet !== feet) {
      for (const { btn, z } of stops) {
        const dx = (z.labelX - hero.x) * cam.scale;
        const dy = (z.labelY - hero.y + 33) * cam.scale + (z.labelBelow ? 32 : -32);
        const halfWidth = z.act && z.act !== act ? 24 : 89;
        const overlap =
          hero.moving && Math.abs(dx) < halfWidth + 16 * cam.scale && Math.abs(dy) < 21 + 34 * cam.scale;
        btn.classList.toggle("behind-actor", overlap);
      }
      lastFeet = feet;
    }
    if (lastActive === active) return;
    for (const { btn, z } of stops) {
      btn.classList.toggle("current", z.act ? act === z.act : state.pendingDiscovery === z);
      btn.classList.toggle("visited", visitedActs.has(z.act));
    }
    menu.classList.toggle("downstairs", inside);
    lastActive = active;
  }
  return { sync, menu, resize };
}
