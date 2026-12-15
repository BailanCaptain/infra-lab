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
  portal.innerHTML = icon("wiki") + "楼梯下";
  const stairs = pin("沿楼梯返回二层", "nook portal", leave);
  stairs.innerHTML = icon("layers") + "上楼";
  let lastPose = "";
  let lastActive = "";
  let lastFeet = "";
  function sync(state, inside) {
    if (state.cinemaOpen) return;
    const { cam, hero, pendingActArrival, visitedActs } = state;
    const pose = [cam.scale, cam.offsetX, cam.offsetY, cam.w, cam.h, inside, hero.floor, hero.moving].join(
      ":",
    );
    if (lastPose !== pose) {
      const place = (btn, x, y, on) => {
        const px = Math.round(cam.offsetX + x * cam.scale);
        const py = Math.round(cam.offsetY + y * cam.scale);
        const below = btn.classList.contains("below");
        const shown =
          on && px > 18 && px < cam.w - 18 && py > (below ? 0 : 52) && py < cam.h - (below ? 54 : 0);
        // Panning moves pins in and out of view. Keeping their layout boxes
        // avoids laying out the stage for every crossing of the viewport edge.
        const visibility = shown ? "" : "hidden";
        if (btn.style.visibility !== visibility) btn.style.visibility = visibility;
        if (!shown) return;
        btn.style.translate = px + "px " + py + "px";
      };
      for (const { btn, z } of stops) place(btn, z.labelX, z.labelY, z.act ? z.act > 3 || !inside : inside);
      place(portal, 412, 474, hero.floor === "lower" && !inside && !hero.moving);
      place(stairs, 409, 555, inside && !hero.moving);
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
  return { sync, menu };
}
