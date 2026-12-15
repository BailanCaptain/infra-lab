import workshopCss from "./workshop.css?raw";
import { createWorkshop } from "./modules/workshop-art.js";
import { mountMarkers } from "./modules/workshop-guide.js";
import stylesCss from "./styles.css?raw";
import directoryCss from "./directory.css?raw";
import { icon, mountDirectory } from "./modules/directory.js";
import { registerSpine40 } from "./modules/spine40-data.js";
import { registerCampusProps } from "./modules/campus-props.js";
import { registerCampusMap } from "./modules/campus-map.js";
import { registerSkyCinema1To4 } from "./modules/sky-cinema-1to4.js";
import { registerSkyCinema5To8 } from "./modules/sky-cinema-5to8.js";

function normalizeBaseUrl(baseUrl) {
  if (!baseUrl) return "./";
  return baseUrl.endsWith("/") ? baseUrl : baseUrl + "/";
}

export function mountPixelJourney(host, options) {
  var opts = options || {};
  var base = normalizeBaseUrl(opts.baseUrl);
  var assetBase = base + "experiences/pixel-journey/";
  var initialTheme = opts.theme === "basalt" || opts.theme === "dark" ? "basalt" : "porcelain";

  var shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
  shadow.innerHTML =
    "<style>" +
    stylesCss +
    directoryCss +
    workshopCss +
    "</style>" +
    `<div class="journey-shell is-embedded" id="journeyShell">

    <section class="stage-card" aria-label="硅基算力工坊">
      <div class="stage-viewport" id="stageViewport">
        <canvas id="worldCanvas" aria-label="可漫步的双层工坊"></canvas>
        <div class="floor">${icon("pin")}<span id="floorName"></span></div>
        <div class="view-modes" role="group" aria-label="工坊视角">
          <button type="button" id="overviewBtn" aria-pressed="true">${icon("layers")}全览</button>
          <button type="button" id="viewModeBtn" aria-pressed="false">${icon("focus")}跟随</button>
          <details class="explore">
            <summary>${icon("wiki")}楼下探索${icon("right")}</summary>
            <nav aria-label="楼下探索"></nav>
          </details>
          <details class="mini-map">
            <summary>${icon("map")}小地图</summary>
            <canvas id="minimapCanvas" aria-label="点击小地图寻路"></canvas>
          </details>
        </div>
        <footer class="stage-footer">
          ${icon("mouse")}<span id="strollPromptText"></span>
          <span class="walk-keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 漫步</span>
        </footer>
      </div>

      <section class="workbench" aria-hidden="true" inert aria-label="工位近景">
        <div class="monitor">
          <div class="bezel" aria-hidden="true"></div>
          <section class="station-theater-dock" id="stationTheaterDock" aria-label="工位推演屏" aria-hidden="true">
            <div class="cinema-topbar">
              <div>
                <select id="cinemaAct" aria-label="切换工位"></select>
                <h2 id="cinemaActName"></h2>
              </div>
              <div id="cinemaPhaseGroup" role="group" aria-label="推演步骤"></div>
            </div>
            <div class="cinema-canvas-wrap" tabindex="0" aria-label="推演画面，放大后可拖动查看">
              <canvas id="skyCinemaCanvas" width="860" height="236"></canvas>
            </div>
            <div class="cinema-subtitle-bar"><span id="subText"></span></div>
            <div class="cinema-controls">
              <button type="button" id="cinemaPauseBtn" aria-label="暂停"></button>
              <div id="cinemaScrubber" role="slider" tabindex="0" aria-label="播放进度" aria-valuemin="0" aria-valuemax="100">
                <div class="scrubber-track">
                  <div id="cinemaProgressBar"></div>
                  <span id="cinemaScrubberHead"></span>
                </div>
              </div>
              <span id="cinemaTimeReadout"></span>
              <button type="button" id="cinemaExpBtn" aria-pressed="false">${icon("compare")}<span>对比</span></button>
              <button type="button" id="cinemaZoomBtn" aria-pressed="false" aria-label="放大">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10V4H10 M14 4H20V10 M20 14V20H14 M10 20H4V14"/></svg>
              </button>
              <button type="button" id="chaptersBtn" aria-expanded="false" aria-controls="chapters">${icon("text")}详解</button>
            </div>
          </section>
        </div>
        <button type="button" id="cinemaCloseBtn">${icon("back")}继续漫步 <kbd>Esc</kbd></button>
        <aside class="chapter-pane" id="chapters" aria-label="章节与推演详解" hidden>
          <div class="chapter-hdr">
            <h2 id="buildingStopsTitle"></h2>
            <button id="closeChapters" type="button" aria-label="关闭章节">×</button>
          </div>
          <h3 id="phaseTitle"></h3>
          <p id="phaseDetail"></p>
          <div id="stopsChipList"></div>
          <h3 id="stopDetailTitle"></h3>
          <p id="stopInsight"></p>
          <p id="stopQuestionHint"></p>
          <a id="wikiJumpLink" href="#/wiki/request-overview" target="_blank" rel="noopener">阅读正文 ↗</a>
          <div id="lessonDetails" hidden></div>
          <div class="chapter-footer-nav">
            <button type="button" id="dockPrevBtn"></button>
            <button type="button" id="dockNextBtn"></button>
          </div>
        </aside>
      </section>
      <nav aria-label="八幕工位导航" class="route">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="3"/><circle cx="18" cy="6" r="3"/><path d="M6 15V9a3 3 0 0 1 3-3h6"/></svg>
        <span id="progressPill">路线</span><div id="actNavRail"></div>
      </nav>
    </section>
  </div>`;

  var PJ = {};
  registerSpine40(PJ);
  registerCampusProps(PJ);
  registerCampusMap(PJ, host);
  registerSkyCinema1To4(PJ);
  registerSkyCinema5To8(PJ);

  var disposed = false;
  var winCleanups = [];
  var docCleanups = [];
  function addWinListener(type, fn) {
    window.addEventListener(type, fn);
    winCleanups.push(function () {
      window.removeEventListener(type, fn);
    });
  }
  function addDocListener(type, fn) {
    document.addEventListener(type, fn);
    docCleanups.push(function () {
      document.removeEventListener(type, fn);
    });
  }

  var CampusMap = PJ.CampusMap;
  var Spine40 = PJ.Spine40;
  var Sky1To4 = PJ.SkyCinema1To4 || {};
  var Sky5To8 = PJ.SkyCinema5To8 || {};

  var SKY_LOGICAL_W = 860;
  var SKY_LOGICAL_H = 236;
  var reusableSkyStageBox = { x: 0, y: 0, w: SKY_LOGICAL_W, h: SKY_LOGICAL_H };

  let lessons;
  let loadingLessons = false;
  let mainResume;
  let resumeAfterDetails = false;
  function currentFilm() {
    return state.discovery
      ? lessons[state.discovery.id]
      : Sky1To4[state.activeAct] || Sky5To8[state.activeAct];
  }

  function loadLessons() {
    if (lessons || loadingLessons) return;
    loadingLessons = true;
    import("./modules/workshop-lessons.js")
      .then(({ createLessons }) => {
        if (disposed) return;
        lessons = createLessons(PJ.CinemaDrawing);
        wake();
      })
      .catch(() => {
        if (disposed) return;
        loadingLessons = false;
        state.pendingDiscovery = null;
        state.lessonError = true;
        wake();
      });
  }

  var PALETTES = {
    porcelain: {
      canvas: "#f7f6f2",
      surface: "rgba(252, 251, 249, 0.94)",
      elevated: "#ffffff",
      sunken: "#efece6",
      ink: "#111315",
      ink2: "#2c3137",
      muted: "#4e555e",
      faint: "#848c96",
      line: "#e2e0da",
      lineStrong: "#cbc6bc",
      token: "#0b877d",
      tokenSoft: "#e6f5f3",
      weight: "#c07a10",
      weightSoft: "#fdf4e3",
      kv: "#3658d8",
      kvSoft: "#ebeef9",
      comm: "#8f3ab8",
      commSoft: "#f5ecfa",
      accent: "#e04f26",
      accentSoft: "#fcece7",
    },
    basalt: {
      canvas: "#0f1117",
      surface: "rgba(22, 26, 35, 0.94)",
      elevated: "#1c212c",
      sunken: "#0b0d11",
      ink: "#e6e8ec",
      ink2: "#c5ccd6",
      muted: "#939ca9",
      faint: "#646e7c",
      line: "#273040",
      lineStrong: "#374357",
      token: "#38d6c4",
      tokenSoft: "#102b29",
      weight: "#f0b24a",
      weightSoft: "#2d2312",
      kv: "#7293ff",
      kvSoft: "#161e38",
      comm: "#cc7aff",
      commSoft: "#2a1836",
      accent: "#ff6842",
      accentSoft: "#311a14",
    },
  };

  // Read the shared screen colors once per theme change, never in the render loop.
  var screenPalette;
  function getScreenPalette(theme) {
    var style = getComputedStyle(host);
    var baseColors = PALETTES[theme];
    var background = style.getPropertyValue("--workshop-screen").trim() || baseColors.elevated;
    return {
      ...baseColors,
      canvas: background,
      elevated: background,
      ink: style.getPropertyValue("--workshop-ink").trim() || baseColors.ink,
      token: style.getPropertyValue("--workshop-active").trim() || baseColors.token,
      ...(theme === "basalt"
        ? { surface: "#0e1e2e", sunken: "#08111c", muted: "#bdcbdb", lineStrong: "#53687f" }
        : { surface: "#fffefa", sunken: "#f3eee4", lineStrong: "#aaa697" }),
    };
  }

  var HERO_SKIN = {
    id: "jensen",
    label: "皮衣黄",
    src: assetBase + "jensen_iso8_sheet.png",
    cell: 96,
    drawSize: 90,
    footY: 80,
    cols: 4,
  };

  var heroImg = new Image();
  heroImg.src = HERO_SKIN.src;

  var spawn = CampusMap.SPAWN_POINT;

  var state = {
    theme: initialTheme,
    viewMode: "overview", // "overview" 全景全览（铺满全屏零裁切感） | "follow" 近景跟随（1.28x 放大平滑跟踪皮衣黄）
    hero: {
      x: spawn.x,
      y: spawn.y,
      floor: spawn.floor,
      dirRow: 7, // SW 面向二层东翼工位方向
      moving: false,
      walkAnim: 0,
    },
    waypoints: [],
    pendingActArrival: null, // 点击指定幕寻路时记录目标幕，抵达后立即展开剧场
    pendingStop: null,
    pendingDiscovery: null,
    discovery: null,
    lessonError: false,
    inside: false,
    keys: { up: false, down: false, left: false, right: false },
    cam: {
      w: 1440,
      h: 900,
      labelScale: 1,
      scale: 1,
      targetScale: 1,
      offsetX: 0,
      offsetY: 0,
      targetOffsetX: 0,
      targetOffsetY: 0,
    },
    hoverAct: null,
    activeAct: 1,
    cinemaOpen: false,
    dismissedAct: null, // 玩家在某工位手动关闭剧场后防原地重复弹出
    dwellAct: null,
    dwellTimer: 0,
    nearbyPromptAct: null,
    selectedStopId: null,
    experimentAlt: false,
    cinemaPaused: false,
    scrubbing: false,
    cinemaTime: 0,
    PHASE_DURATION: 5.2,
    visitedActs: new Set(),
    tabHidden: document.hidden,
  };

  try {
    const rawVisited = localStorage.getItem("infra-lab:visited-acts:v5");
    if (rawVisited) {
      JSON.parse(rawVisited).forEach(function (a) {
        const n = Number(a);
        if (n >= 1 && n <= 8) state.visitedActs.add(n);
      });
    }
  } catch (_e) {}

  function saveVisitedActs() {
    try {
      localStorage.setItem("infra-lab:visited-acts:v5", JSON.stringify(Array.from(state.visitedActs)));
    } catch (_e) {}
  }

  // ==========================================================================
  // DOM 元素绑定
  // ==========================================================================
  var journeyShellEl = shadow.getElementById("journeyShell");
  var stageViewportEl = shadow.getElementById("stageViewport");
  var worldCanvas = shadow.getElementById("worldCanvas");

  var minimapCanvas = shadow.getElementById("minimapCanvas");
  var minimapCtx = minimapCanvas ? minimapCanvas.getContext("2d") : null;

  var skyCanvas = shadow.getElementById("skyCinemaCanvas");
  var skyCtx = skyCanvas.getContext("2d");

  var actNavRailEl = shadow.getElementById("actNavRail");
  var progressPillEl = shadow.getElementById("progressPill");
  var workbench = shadow.querySelector(".workbench");
  var chapters = shadow.getElementById("chapters");
  var chaptersBtn = shadow.getElementById("chaptersBtn");
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var revealAt = 0;
  var pullBackAt = 0;
  var viewModeBtn = shadow.getElementById("viewModeBtn");
  var overviewBtn = shadow.getElementById("overviewBtn");

  var floorName = shadow.getElementById("floorName");
  var dockPrevBtn = shadow.getElementById("dockPrevBtn");
  var dockNextBtn = shadow.getElementById("dockNextBtn");

  var strollPromptTextEl = shadow.getElementById("strollPromptText");
  var stationTheaterDockEl = shadow.getElementById("stationTheaterDock");

  var actSelect = shadow.getElementById("cinemaAct");
  var cinemaActNameEl = shadow.getElementById("cinemaActName");
  var cinemaPhaseGroupEl = shadow.getElementById("cinemaPhaseGroup");
  var cinemaExpBtn = shadow.getElementById("cinemaExpBtn");
  var cinemaTimeReadoutEl = shadow.getElementById("cinemaTimeReadout");
  var cinemaPauseBtn = shadow.getElementById("cinemaPauseBtn");
  var cinemaCloseBtn = shadow.getElementById("cinemaCloseBtn");

  var cinemaScrubberEl = shadow.getElementById("cinemaScrubber");
  var cinemaProgressBarEl = shadow.getElementById("cinemaProgressBar");
  var cinemaScrubberHeadEl = shadow.getElementById("cinemaScrubberHead");
  var subTextEl = shadow.getElementById("subText");

  var buildingStopsTitleEl = shadow.getElementById("buildingStopsTitle");
  var stopsChipListEl = shadow.getElementById("stopsChipList");
  var stopDetailTitleEl = shadow.getElementById("stopDetailTitle");
  var wikiJumpLinkEl = shadow.getElementById("wikiJumpLink");
  const lessonDetails = shadow.getElementById("lessonDetails");
  var stopInsightEl = shadow.getElementById("stopInsight");
  var stopQuestionHintEl = shadow.getElementById("stopQuestionHint");

  var navBtnElements = [];
  var cachedScrubberW = 740;
  var returnFocus = null;
  var zoomBtn = shadow.getElementById("cinemaZoomBtn");
  var track = cinemaScrubberEl.querySelector(".scrubber-track");
  var minimapCssW = 220;
  var minimapCssH = 128;
  var lastPhaseDomKey = "";
  var lastTimeTick10 = -1;
  var lastPromptText = "";
  let rafId = 0;
  let idleTimer = 0;
  let lastTime = performance.now();
  let cinemaDirty = true;
  let miniDirty = true;
  let lastFoot = "";
  let lastMapImage;
  function hover(act) {
    if (state.hoverAct === act) return;
    state.hoverAct = act;
    wake();
  }
  const directory = mountDirectory(journeyShellEl, Spine40, PJ.CampusProps, selectChapter, hover);
  const guide = mountMarkers(journeyShellEl, CampusMap, {
    visit: navigateToAct,
    explore: visitDiscovery,
    leave: goUpstairs,
    hover,
  });
  const workshop = createWorkshop({
    shell: journeyShellEl,
    canvas: worldCanvas,
    props: PJ.CampusProps,
    directory,
    heroImage: heroImg,
    paintActor: drawHeroSprite,
    wake,
    ready: opts.onReady,
  });

  function computeIdealCamera() {
    const { cam, hero } = state;
    const { w, h } = cam;
    const fit = Math.min((w * 0.94) / 1270, (h * 0.95) / 998);
    let scale = fit;
    let ox = w * 0.5 - 768 * scale,
      oy = h * 0.5 - 512 * scale;
    if (state.cinemaOpen) {
      // Keep the player AND machine in the strip below the original lesson.
      const z = state.discovery || CampusMap.getZoneByAct(state.activeAct);
      const [left, top, right, bottom] = z.rect;
      const y0 = Math.min(top, hero.y - 71);
      const y1 = Math.max(bottom, hero.y + 6);
      const width = Math.max(right, hero.x + 28) - Math.min(left, hero.x - 28);
      scale = Math.min((h * 0.34) / (y1 - y0), (w * 0.52) / width, h / 553);
      const centreX = (hero.x + z.x) * 0.5;
      const focus = 0.5 + Math.max(-0.15, Math.min(0.15, (centreX - 768) * 0.00024));
      ox = w * focus - centreX * scale;
      oy = h * 0.8 - (y0 + y1) * 0.5 * scale;
    } else if (state.viewMode === "follow") {
      scale = fit * 1.76;
      ox = Math.min(w * 0.14 - 140 * scale, Math.max(w * 0.86 - 1406 * scale, w * 0.5 - hero.x * scale));
      oy = Math.min(h * 0.16, Math.max(h * 0.84 - 1007 * scale, h * 0.57 - hero.y * scale));
    }
    cam.targetScale = scale;
    cam.targetOffsetX = ox;
    cam.targetOffsetY = oy;
  }

  function snapCameraImmediate() {
    computeIdealCamera();
    state.cam.scale = state.cam.targetScale;
    state.cam.offsetX = state.cam.targetOffsetX;
    state.cam.offsetY = state.cam.targetOffsetY;
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - state.cam.offsetX) / Math.max(0.001, state.cam.scale),
      y: (sy - state.cam.offsetY) / Math.max(0.001, state.cam.scale),
    };
  }

  function resizeCanvases() {
    directory.revealCurrent();
    // 严格遵循 docs/DESIGN.md 性能规范：主画布 DPR <= 1.25，兼顾清晰度与极致流畅度
    var rawDpr = window.devicePixelRatio || 1;
    var worldDpr = Math.min(1.25, rawDpr);

    var rect = (stageViewportEl || journeyShellEl).getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const width = Math.round(rect.width * worldDpr);
      const height = Math.round(rect.height * worldDpr);
      if (worldCanvas.width !== width) worldCanvas.width = width;
      if (worldCanvas.height !== height) worldCanvas.height = height;
      state.cam.w = rect.width;
      state.cam.h = rect.height;
      state.cam.labelScale = Math.min(1.5, Math.max(1, rect.width / 1440));
      snapCameraImmediate();
    }

    resizeMinimap();
    workshop.invalidate();
    resizeCinema();
  }

  function resizeMinimap() {
    if (!minimapCanvas.parentElement.open) return;
    const rect = minimapCanvas.getBoundingClientRect();
    if (rect.width <= 10 || rect.height <= 10) return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    minimapCssW = rect.width;
    minimapCssH = rect.height;
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);
    if (minimapCanvas.width !== width) minimapCanvas.width = width;
    if (minimapCanvas.height !== height) minimapCanvas.height = height;
    miniDirty = true;
    wake();
  }

  function resizeCinema() {
    if (!state.cinemaOpen) return;
    var rect = skyCanvas.getBoundingClientRect();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var width = Math.round(rect.width * dpr);
    var height = Math.round(rect.height * dpr);
    if (skyCanvas.width !== width) skyCanvas.width = width;
    if (skyCanvas.height !== height) skyCanvas.height = height;
    cachedScrubberW = track.getBoundingClientRect().width;
    invalidateFilm();
  }

  addWinListener("resize", resizeCanvases);
  // Closing the mini map on arrival must not snap the camera to the end
  // of the approach or redraw the full-size scene.
  var resizeObserver = new ResizeObserver((entries) => {
    if (entries.some((entry) => entry.target === stageViewportEl)) resizeCanvases();
    else resizeMinimap();
  });
  resizeObserver.observe(stageViewportEl);
  resizeObserver.observe(minimapCanvas);
  var cinemaObserver = new ResizeObserver(resizeCinema);
  cinemaObserver.observe(skyCanvas);
  cinemaObserver.observe(track);

  // ==========================================================================
  // 导航栏与剧场面板状态同步（只在状态切换时更新 DOM，绝不每帧抖动）
  // ==========================================================================
  function initNavButtonsOnce() {
    Spine40.ACTS_DATA.forEach(function (actObj) {
      const zone = CampusMap.getZoneByAct(actObj.act);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = String(actObj.act).padStart(2, "0");
      btn.dataset.label = zone.shortName;
      btn.setAttribute("aria-label", btn.textContent + " " + zone.shortName);
      actSelect.add(new Option(zone.actLabel, String(actObj.act)));
      btn.addEventListener("click", function () {
        navigateToAct(actObj.act);
      });
      btn.addEventListener("mouseenter", function () {
        hover(actObj.act);
      });
      btn.addEventListener("mouseleave", function () {
        hover(null);
      });
      actNavRailEl.appendChild(btn);
      navBtnElements.push({ act: actObj.act, el: btn });
    });
    const group = document.createElement("optgroup");
    group.label = "楼下探索";
    for (const item of CampusMap.DISCOVERIES) group.append(new Option(item.name, item.id));
    actSelect.append(group);
  }

  function syncHeaderAndNav() {
    var visitedCount = state.visitedActs.size;
    progressPillEl.textContent = visitedCount ? visitedCount + " / 8 幕" : "路线";
    progressPillEl.title = "已到访 " + visitedCount + " 个工位";

    for (let i = 0; i < navBtnElements.length; i++) {
      const item = navBtnElements[i];
      item.el.classList.toggle("active", item.act === (state.pendingActArrival || state.activeAct));
      item.el.classList.toggle("visited", state.visitedActs.has(item.act));
    }

    var prevAct = state.activeAct > 1 ? state.activeAct - 1 : 8;
    var nextAct = state.visitedActs.size === 0 ? 1 : state.activeAct < 8 ? state.activeAct + 1 : 1;
    var nextZone = CampusMap.getZoneByAct(nextAct);

    dockPrevBtn.textContent = "← 上一幕 (第 " + prevAct + " 幕)";
    dockNextBtn.textContent =
      state.activeAct < 8
        ? "下一幕：" + (nextZone ? nextZone.shortName : "第 " + nextAct + " 幕") + " →"
        : "↻ 回到第一幕";
  }

  function syncCinemaHeader() {
    var actData = Spine40.getActByNumber(state.activeAct);
    var skyMod = currentFilm();
    if (!actData || !skyMod) return;

    lastPhaseDomKey = "";
    lastTimeTick10 = -1;
    actSelect.value = state.discovery?.id || String(state.activeAct);
    cinemaActNameEl.textContent = state.discovery ? skyMod.title : actData.actTitle.split(" · ").at(-1);
    skyCanvas.setAttribute("aria-label", cinemaActNameEl.textContent);
    cinemaExpBtn.querySelector("span").textContent = state.discovery ? skyMod.compare : "对比";

    cinemaExpBtn.title = skyMod.toggleLabel;
    cinemaExpBtn.setAttribute("aria-pressed", String(state.experimentAlt));

    cinemaPhaseGroupEl.innerHTML = "";
    skyMod.phases.forEach(function (ph, idx) {
      const pBtn = document.createElement("button");
      pBtn.type = "button";
      pBtn.className = "phase-pill" + (idx === 0 ? " active" : "");
      pBtn.textContent = ph.label;
      pBtn.title = ph.title;
      pBtn.addEventListener("click", function () {
        state.cinemaTime = idx * state.PHASE_DURATION + 0.05;
        invalidateFilm();
      });
      cinemaPhaseGroupEl.appendChild(pBtn);
    });
  }

  function adjacentLesson(delta) {
    const list = CampusMap.DISCOVERIES;
    return list[(list.indexOf(state.discovery) + delta + list.length) % list.length];
  }
  function syncWorkbench() {
    const lower = Boolean(state.discovery);
    lessonDetails.hidden = !lower;
    for (const element of [
      stopsChipListEl,
      stopDetailTitleEl,
      stopInsightEl,
      stopQuestionHintEl,
      wikiJumpLinkEl,
    ]) {
      element.hidden = lower;
    }
    if (lower) {
      buildingStopsTitleEl.textContent = state.discovery.place;
      dockPrevBtn.textContent = "← " + adjacentLesson(-1).name;
      dockNextBtn.textContent = adjacentLesson(1).name + " →";
      return;
    }
    lessonDetails.replaceChildren();
    var actData = Spine40.getActByNumber(state.activeAct);
    if (!actData) return;

    var zone = CampusMap.getZoneByAct(state.activeAct);
    buildingStopsTitleEl.textContent =
      (zone ? zone.shortName : actData.buildingName) + " · 主线章节（" + actData.stops.length + " 篇）";

    var validStop = actData.stops.find(function (s) {
      return s.id === state.selectedStopId;
    });
    if (!validStop) {
      validStop = actData.stops[0];
      state.selectedStopId = validStop.id;
    }

    stopsChipListEl.innerHTML = "";
    actData.stops.forEach(function (st) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "stop-chip";
      chip.dataset.id = st.id;
      const idxVal = st.num || st.index || 1;
      const numStr = idxVal < 10 ? "0" + idxVal : String(idxVal);
      const shortLabel = st.shortTitle || String(st.title || "").split("：")[0];
      chip.innerHTML = '<span class="idx-pill">' + numStr + "</span><span>" + shortLabel + "</span>";
      chip.addEventListener("click", () => selectChapter(actData.act, st));
      stopsChipListEl.appendChild(chip);
    });

    syncStopDetailCard(validStop, true);
  }

  function syncStopDetailCard(st, reveal = false) {
    state.selectedStopId = st.id;
    directory.select(state.activeAct, st, reveal);
    for (const chip of stopsChipListEl.children) {
      chip.classList.toggle("active", chip.dataset.id === st.id);
    }
    var idxVal = st.num || st.index || 1;
    var numStr = idxVal < 10 ? "0" + idxVal : String(idxVal);
    stopDetailTitleEl.textContent = "第 " + numStr + " 篇 · " + st.title;
    wikiJumpLinkEl.href = "#/wiki/" + st.id;
    stopInsightEl.textContent = "【核心机制】" + (st.oneLineInsight || st.insight || "");
    stopQuestionHintEl.textContent = "【工程追问】" + (st.coreQuestion || st.focalQuestion || "");
  }

  function syncCinemaPhaseDom(actNum, phaseIdx, skyMod) {
    if (!skyMod || !skyMod.phases || !skyMod.phases[phaseIdx]) return;
    const phaseKey = (state.discovery?.id || actNum) + ":" + phaseIdx + ":" + state.experimentAlt;
    if (phaseKey === lastPhaseDomKey) return;
    lastPhaseDomKey = phaseKey;
    var phaseBtns = cinemaPhaseGroupEl.children;
    for (let bi = 0; bi < phaseBtns.length; bi++) {
      phaseBtns[bi].classList.toggle("active", bi === phaseIdx);
      phaseBtns[bi].setAttribute("aria-pressed", String(bi === phaseIdx));
    }
    const curPh = skyMod.phases[phaseIdx];
    const alt = state.experimentAlt && state.discovery;
    subTextEl.textContent = (alt && curPh.alternate) || curPh.caption;
    shadow.getElementById("phaseTitle").textContent = curPh.title;
    shadow.getElementById("phaseDetail").textContent = curPh.subtitle;
    if (state.discovery) {
      if (!chapters.hidden) skyMod.detail(lessonDetails, phaseIdx, state.experimentAlt);
      skyCanvas.setAttribute("aria-label", curPh.title + " " + subTextEl.textContent);
      return;
    }
    const act = Spine40.getActByNumber(actNum);
    const linked = act.phaseChapters[phaseIdx];
    const current = act.stops.find((stop) => stop.id === state.selectedStopId);
    if (!linked.includes(current?.num)) {
      syncStopDetailCard(act.stops.find((stop) => stop.num === linked[0]));
    }
  }

  function setChapters(open) {
    if (chapters.hidden === !open) return;
    // Keep the explanation and trace on the selected frame while reading.
    if (state.discovery && open) {
      const film = currentFilm();
      const index = Math.min(film.phases.length - 1, Math.floor(state.cinemaTime / state.PHASE_DURATION));
      film.detail(lessonDetails, index, state.experimentAlt);
      resumeAfterDetails = !state.cinemaPaused;
      if (resumeAfterDetails) setPaused(true);
    } else if (!open) {
      if (state.discovery && state.cinemaOpen && resumeAfterDetails) setPaused(false);
      resumeAfterDetails = false;
    }
    chapters.hidden = !open;
    chaptersBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      chapters.scrollTop = 0;
      shadow.getElementById("closeChapters").focus({ preventScroll: true });
    } else if (chapters.contains(shadow.activeElement)) {
      chaptersBtn.focus({ preventScroll: true });
    }
  }

  function invalidateFilm() {
    cinemaDirty = true;
    wake();
  }

  function setPaused(paused) {
    invalidateFilm();
    state.cinemaPaused = paused;
    cinemaPauseBtn.title = paused ? "播放" : "暂停";
    cinemaPauseBtn.setAttribute("aria-label", cinemaPauseBtn.title);
    workbench.classList.toggle("paused", paused);
  }

  function chapterTime(act, stop) {
    const index = act.phaseChapters.findIndex((group) => group.includes(stop.num));
    return index * state.PHASE_DURATION;
  }

  function selectChapter(actNum, stop) {
    if (!state.cinemaOpen || state.discovery || actNum !== state.activeAct) {
      navigateToAct(actNum, stop);
      return;
    }
    if (stop.id !== state.selectedStopId) {
      state.cinemaTime = chapterTime(Spine40.getActByNumber(actNum), stop);
      invalidateFilm();
    }
    syncStopDetailCard(stop, true);
  }

  function openStationTheater(actNum, stop = null) {
    const actChanged = state.activeAct !== actNum;
    state.activeAct = actNum;
    if (!state.visitedActs.has(actNum)) {
      state.visitedActs.add(actNum);
      saveVisitedActs();
    }
    const actData = Spine40.getActByNumber(actNum);
    // Walking back to the same chapter resumes the original timestamp.
    if (actChanged || !state.selectedStopId || (stop && stop.id !== state.selectedStopId)) {
      state.selectedStopId = stop?.id || actData.stops.find((s) => s.num === actData.phaseChapters[0][0]).id;
      state.cinemaTime = stop ? chapterTime(actData, stop) : 0;
      state.experimentAlt = false;
    }
    enterFilm(CampusMap.getZoneByAct(actNum), actChanged);
  }

  function openDiscovery(item) {
    mainResume = { time: state.cinemaTime, alternate: state.experimentAlt };
    state.cinemaTime = 0;
    state.experimentAlt = false;
    state.discovery = item;
    enterFilm(item, true);
  }

  function enterFilm(zone, resetZoom) {
    clearKeys();
    guide.menu.open = false;
    minimapCanvas.parentElement.open = false;
    state.inside = Boolean(state.discovery);
    state.pendingDiscovery = null;
    miniDirty = true;
    if (!state.cinemaOpen) {
      returnFocus = shadow.activeElement;
      revealAt = performance.now() + (reduceMotion.matches ? 0 : 800);
    }
    state.cinemaOpen = true;
    state.dismissedAct = null;
    setPaused(false);
    computeIdealCamera();
    updateDirectionFromDelta(zone.x - state.hero.x, zone.y - state.hero.y);
    const deviceX = state.cam.targetOffsetX + zone.x * state.cam.targetScale;
    const monitor = workbench.querySelector(".monitor");
    workbench.style.setProperty(
      "--origin",
      ((deviceX - monitor.offsetLeft) / monitor.offsetWidth) * 100 + "%",
    );
    if (resetZoom) {
      stationTheaterDockEl.classList.remove("zoomed");
      zoomBtn.setAttribute("aria-pressed", "false");
      zoomBtn.setAttribute("aria-label", "放大");
    }
    journeyShellEl.classList.toggle("learning", Boolean(state.discovery));
    for (const item of stageViewportEl.children) item.inert = item !== worldCanvas;
    workbench.inert = false;
    workbench.setAttribute("aria-hidden", "false");
    journeyShellEl.classList.add("theater-open");
    stationTheaterDockEl.setAttribute("aria-hidden", "false");
    syncHeaderAndNav();
    syncCinemaHeader();
    syncWorkbench();

    centerFilm();
    cinemaPauseBtn.focus({ preventScroll: true });
    zoomBtn.title = zoomBtn.getAttribute("aria-label");
    var skyMod = currentFilm();
    if (skyMod && skyMod.phases && skyMod.phases.length > 0) {
      const totalDur = skyMod.phases.length * state.PHASE_DURATION;
      const localT = Math.max(0, Math.min(totalDur - 0.001, state.cinemaTime));
      const phaseIdx = Math.min(skyMod.phases.length - 1, Math.floor(localT / state.PHASE_DURATION));
      syncCinemaPhaseDom(state.activeAct, phaseIdx, skyMod);
    }

    resizeCinema();
  }

  function closeStationTheater(rememberDismiss) {
    if (!state.cinemaOpen) return;
    state.cinemaOpen = false;
    wake();
    pullBackAt = performance.now() + (reduceMotion.matches ? 0 : 180);
    state.scrubbing = false;
    state.dismissedAct = rememberDismiss ? state.discovery?.id || state.activeAct : null;
    if (state.discovery) {
      state.cinemaTime = mainResume.time;
      state.experimentAlt = mainResume.alternate;
      state.discovery = null;
      mainResume = null;
    }
    setChapters(false);
    for (const item of stageViewportEl.children) item.inert = false;
    returnFocus?.focus({ preventScroll: true });
    workbench.inert = true;
    workbench.setAttribute("aria-hidden", "true");
    journeyShellEl.classList.remove("theater-open");
    stationTheaterDockEl.setAttribute("aria-hidden", "true");
    state.hoverAct = null;
    miniDirty = true;
    syncHeaderAndNav();
  }

  function cancelArrival() {
    state.pendingDiscovery = null;
    state.lessonError = false;
    wake();
    if (state.pendingActArrival) {
      state.pendingActArrival = null;
      state.pendingStop = null;
      syncHeaderAndNav();
      const act = Spine40.getActByNumber(state.activeAct);
      directory.select(
        act.act,
        act.stops.find((stop) => stop.id === state.selectedStopId) || act.stops[0],
        true,
      );
    }
  }

  function navigateToAct(actNum, stop = null) {
    var zone = CampusMap.getZoneByAct(actNum);
    if (!zone) return;
    guide.menu.open = false;
    state.pendingDiscovery = null;
    state.lessonError = false;
    if (state.discovery) closeStationTheater(false);
    wake();

    var dist = Math.hypot(zone.watchX - state.hero.x, zone.watchY - state.hero.y);
    if (dist < 22 && state.hero.floor === zone.floor) {
      state.waypoints = [];
      state.pendingActArrival = null;
      state.pendingStop = null;
      openStationTheater(actNum, stop);
      return;
    }

    // 展示沿走廊与楼梯前往目标工位的过程。
    closeStationTheater(false);
    state.dismissedAct = null;
    state.pendingActArrival = actNum;
    state.pendingStop = stop;
    syncHeaderAndNav();
    const stops = Spine40.getActByNumber(actNum).stops;
    directory.select(actNum, stop || stops.find((s) => s.id === state.selectedStopId) || stops[0], true);
    walkTo(zone.watchX, zone.watchY, zone.floor);
    updateStrollPrompt("前往" + zone.actLabel + " · " + zone.shortName + "…");
  }

  function walkTo(x, y, floor) {
    clearKeys();
    const hero = state.hero;
    state.waypoints = CampusMap.findPath(hero.x, hero.y, x, y, hero.floor, floor);
    wake();
  }

  function goUpstairs() {
    cancelArrival();
    const { x, y, floor } = CampusMap.LANDING;
    walkTo(x, y, floor);
    updateStrollPrompt("沿楼梯返回二层…");
  }

  function visitDiscovery(item) {
    closeStationTheater(true);
    cancelArrival();
    guide.menu.open = false;
    workshop.prepareLower();
    state.pendingDiscovery = item;
    loadLessons();
    walkTo(item.watchX, item.watchY, item.floor);
    updateStrollPrompt("前往" + item.place + "…");
  }

  function updateStrollPrompt(msg) {
    if (msg === lastPromptText) return;
    lastPromptText = msg;
    strollPromptTextEl.textContent = msg;
  }

  // ==========================================================================
  // 交互事件绑定
  // ==========================================================================
  function goPrevAct() {
    if (state.discovery) return visitDiscovery(adjacentLesson(-1));
    var prev = state.activeAct > 1 ? state.activeAct - 1 : 8;
    navigateToAct(prev);
  }

  function goNextAct() {
    if (state.discovery) return visitDiscovery(adjacentLesson(1));
    var next = state.visitedActs.size === 0 ? 1 : state.activeAct < 8 ? state.activeAct + 1 : 1;
    navigateToAct(next);
  }

  dockPrevBtn.addEventListener("click", goPrevAct);
  dockNextBtn.addEventListener("click", goNextAct);

  var filmViewport = skyCanvas.parentElement;
  function centerFilm() {
    filmViewport.scrollLeft = (filmViewport.scrollWidth - filmViewport.clientWidth) / 2;
    filmViewport.scrollTop = (filmViewport.scrollHeight - filmViewport.clientHeight) / 2;
  }

  var pan = null;
  filmViewport.addEventListener("pointerdown", function (event) {
    if (event.button !== 0 || !stationTheaterDockEl.classList.contains("zoomed")) return;
    filmViewport.setPointerCapture(event.pointerId);
    pan = { x: filmViewport.scrollLeft + event.clientX, y: filmViewport.scrollTop + event.clientY };
  });
  filmViewport.addEventListener("pointermove", function (event) {
    if (!pan) return;
    filmViewport.scrollLeft = pan.x - event.clientX;
    filmViewport.scrollTop = pan.y - event.clientY;
  });
  filmViewport.addEventListener("lostpointercapture", function () {
    pan = null;
  });

  zoomBtn.addEventListener("click", function () {
    var zoomed = stationTheaterDockEl.classList.toggle("zoomed");
    zoomBtn.setAttribute("aria-pressed", String(zoomed));
    zoomBtn.title = zoomed ? "还原" : "放大";
    zoomBtn.setAttribute("aria-label", zoomBtn.title);
    centerFilm();
    resizeCinema();
  });

  cinemaCloseBtn.addEventListener("click", function () {
    closeStationTheater(true);
  });

  cinemaPauseBtn.addEventListener("click", function () {
    setPaused(!state.cinemaPaused);
  });

  chaptersBtn.addEventListener("click", function () {
    setChapters(chapters.hidden);
  });
  shadow.getElementById("closeChapters").addEventListener("click", function () {
    setChapters(false);
  });
  stationTheaterDockEl.addEventListener("pointerdown", function (e) {
    if (!chaptersBtn.contains(e.target) && !chapters.hidden) setChapters(false);
  });

  cinemaScrubberEl.addEventListener("keydown", function (e) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    e.stopPropagation();
    var duration = currentFilm().phases.length * state.PHASE_DURATION;
    invalidateFilm();
    state.cinemaTime = Math.max(
      0,
      Math.min(duration - 0.02, state.cinemaTime + (e.key === "ArrowRight" ? 1 : -1)),
    );
  });

  function seekFromPointerEvent(e) {
    var skyMod = currentFilm();
    if (!skyMod) return;
    var rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    var ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    var totalDur = skyMod.phases.length * state.PHASE_DURATION;
    state.cinemaTime = ratio * (totalDur - 0.02);
    invalidateFilm();
  }

  cinemaScrubberEl.addEventListener("pointerdown", function (e) {
    state.scrubbing = true;
    if (cinemaScrubberEl.setPointerCapture) cinemaScrubberEl.setPointerCapture(e.pointerId);
    seekFromPointerEvent(e);
  });
  cinemaScrubberEl.addEventListener("pointermove", function (e) {
    if (!state.scrubbing) return;
    seekFromPointerEvent(e);
  });
  cinemaScrubberEl.addEventListener("pointerup", function () {
    state.scrubbing = false;
  });
  cinemaScrubberEl.addEventListener("pointercancel", function () {
    state.scrubbing = false;
  });

  cinemaExpBtn.addEventListener("click", function () {
    state.experimentAlt = !state.experimentAlt;
    invalidateFilm();
    cinemaExpBtn.setAttribute("aria-pressed", String(state.experimentAlt));
    if (!state.discovery && state.activeAct === 1 && state.experimentAlt) {
      state.cinemaTime = state.PHASE_DURATION * 1.8;
    }
  });

  function setView(mode) {
    state.viewMode = mode;
    journeyShellEl.dataset.view = mode;
    wake();
    overviewBtn.setAttribute("aria-pressed", String(mode === "overview"));
    viewModeBtn.setAttribute("aria-pressed", String(mode === "follow"));
  }

  viewModeBtn.addEventListener("click", function () {
    setView("follow");
  });
  overviewBtn.addEventListener("click", function () {
    setView("overview");
  });
  actSelect.addEventListener("change", function () {
    const item = CampusMap.DISCOVERIES.find((d) => d.id === actSelect.value);
    if (item) visitDiscovery(item);
    else navigateToAct(Number(actSelect.value));
  });

  function pointerWorld(event) {
    const rect = worldCanvas.getBoundingClientRect();
    return screenToWorld(event.clientX - rect.left, event.clientY - rect.top);
  }
  worldCanvas.addEventListener("mousemove", (event) => {
    const pt = pointerWorld(event);
    const hit = state.cinemaOpen ? null : CampusMap.targetAt(pt.x, pt.y, workshop.lowerVisible);
    hover(hit?.act ?? null);
    worldCanvas.style.cursor = hit ? "pointer" : "default";
  });
  worldCanvas.addEventListener("mouseleave", () => hover(null));

  function visitPoint(pt, mini = false) {
    if (state.cinemaOpen) {
      closeStationTheater(true);
      return;
    }
    const inside = workshop.lowerVisible;
    let spot;
    if (mini) {
      const nodes = inside ? [...CampusMap.DISCOVERIES, ...CampusMap.ZONES.slice(3)] : CampusMap.ZONES;
      let nearest = 70;
      for (const z of nodes) {
        const dist = Math.hypot(pt.x - z.watchX, pt.y - z.watchY);
        if (dist < nearest) {
          spot = z;
          nearest = dist;
        }
      }
    } else spot = CampusMap.targetAt(pt.x, pt.y, inside);
    if (spot?.act) return navigateToAct(spot.act);
    if (spot) return visitDiscovery(spot);
    cancelArrival();
    const target = CampusMap.destination(pt.x, pt.y, inside);
    walkTo(target.x, target.y, target.floor);
    updateStrollPrompt("漫步中…");
  }
  worldCanvas.addEventListener("click", (e) => visitPoint(pointerWorld(e)));
  minimapCanvas.addEventListener("click", (event) => {
    const rect = minimapCanvas.getBoundingClientRect();
    const pt = CampusMap.minimapPointToWorld(
      event.clientX - rect.left,
      event.clientY - rect.top,
      rect.width,
      rect.height,
    );
    visitPoint(pt, true);
  });

  addWinListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return;
    if (shadow.activeElement?.tagName === "INPUT") return;
    var activeEl = document.activeElement;
    if (
      activeEl &&
      activeEl !== host &&
      (activeEl.tagName === "INPUT" ||
        activeEl.tagName === "TEXTAREA" ||
        activeEl.tagName === "SELECT" ||
        activeEl.isContentEditable)
    )
      return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
    var k = e.key;
    if (shadow.activeElement === actSelect && k !== "Escape") return;
    if (k === "/") {
      e.preventDefault();
      directory.focusSearch();
      return;
    }
    if (k === " " && shadow.activeElement?.tagName === "BUTTON") return;
    if (state.cinemaOpen && (k.startsWith("Arrow") || /^[wasd]$/i.test(k))) {
      if (k.startsWith("Arrow") && (shadow.activeElement === filmViewport || !chapters.hidden)) return;
      closeStationTheater(true);
    }
    if (k === "w" || k === "W" || k === "ArrowUp") {
      state.keys.up = true;
      state.waypoints = [];
      cancelArrival();
      e.preventDefault();
    } else if (k === "s" || k === "S" || k === "ArrowDown") {
      state.keys.down = true;
      state.waypoints = [];
      cancelArrival();
      e.preventDefault();
    } else if (k === "a" || k === "A" || k === "ArrowLeft") {
      state.keys.left = true;
      state.waypoints = [];
      cancelArrival();
      e.preventDefault();
    } else if (k === "d" || k === "D" || k === "ArrowRight") {
      state.keys.right = true;
      state.waypoints = [];
      cancelArrival();
      e.preventDefault();
    } else if (k >= "1" && k <= "8") {
      navigateToAct(Number(k));
    } else if (k === "Escape") {
      if (!chapters.hidden) setChapters(false);
      else if (guide.menu.open) guide.menu.open = false;
      else if (minimapCanvas.parentElement.open) minimapCanvas.parentElement.open = false;
      else if (state.cinemaOpen) closeStationTheater(true);
      else if (state.waypoints.length || state.pendingDiscovery) {
        state.dismissedAct = state.pendingDiscovery?.id ?? null;
        state.waypoints = [];
        cancelArrival();
      }
    } else if (k === "e" || k === "E") {
      if (state.nearbyNote && !state.cinemaOpen && !state.waypoints.length) {
        visitDiscovery(state.nearbyNote);
      } else if (state.nearbyPromptAct && !state.cinemaOpen && state.waypoints.length === 0) {
        openStationTheater(state.nearbyPromptAct);
      }
    } else if (k === " " && state.cinemaOpen) {
      setPaused(!state.cinemaPaused);
      e.preventDefault();
    }
  });

  addWinListener("keyup", function (e) {
    var k = e.key;
    if (k === "w" || k === "W" || k === "ArrowUp") state.keys.up = false;
    else if (k === "s" || k === "S" || k === "ArrowDown") state.keys.down = false;
    else if (k === "a" || k === "A" || k === "ArrowLeft") state.keys.left = false;
    else if (k === "d" || k === "D" || k === "ArrowRight") state.keys.right = false;
  });

  function clearKeys() {
    state.keys.up = state.keys.down = state.keys.left = state.keys.right = false;
  }
  addWinListener("blur", clearKeys);
  addDocListener("visibilitychange", () => {
    state.tabHidden = document.hidden;
    if (state.tabHidden) {
      clearKeys();
      stopFrames();
    } else {
      lastTime = performance.now();
      wake();
    }
  });

  function updateDirectionFromDelta(dx, dy) {
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
    var ang = Math.atan2(dx, dy);
    var step = Math.PI / 4;
    var curCenter = state.hero.dirRow * step;
    if (curCenter > Math.PI) curCenter -= Math.PI * 2;
    var diff = ang - curCenter;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) < step * 0.62) return;
    var oct = Math.round(ang / step);
    state.hero.dirRow = ((oct % 8) + 8) % 8;
  }

  function drawHeroSprite(ctx, colors) {
    var hx = Math.round(state.hero.x);
    var hy = Math.round(state.hero.y);
    var cell = HERO_SKIN.cell;
    var drawSize = HERO_SKIN.drawSize || cell;
    var footY = HERO_SKIN.footY;

    // Keep the existing walk cycle. Cast a contact shadow in world space
    // and let each lamp light the sprite as it passes underneath.
    const night = colors.night;
    const lamps = state.hero.floor === "upper" ? [431, 676, 889, 1141] : [488, 685, 840, 998];
    let lightX = lamps[0];
    for (const x of lamps) if (Math.abs(hx - x) < Math.abs(hx - lightX)) lightX = x;
    const distance = hx - lightX;
    const warmth = Math.max(0, 1 - Math.abs(distance) / 125);
    const direction = night ? Math.max(-1, Math.min(1, distance / 62)) : 1;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.save();
    ctx.scale(1.27, 0.5);
    const shade = ctx.createRadialGradient(0, 0, 3, 0, 0, 18);
    shade.addColorStop(0, colors.contact);
    shade.addColorStop(1, "transparent");
    ctx.fillStyle = shade;
    ctx.fillRect(-20, -20, 40, 40);
    ctx.restore();
    ctx.save();
    ctx.scale(direction, 1);
    ctx.fillStyle = colors.cast;
    ctx.beginPath();
    ctx.moveTo(-11, 0);
    ctx.lineTo(18, 10);
    ctx.lineTo(26, 9);
    ctx.lineTo(32, 10);
    ctx.lineTo(36, 8);
    ctx.lineTo(29, 5);
    ctx.lineTo(24, 5);
    ctx.lineTo(13, 0);
    ctx.fill();
    ctx.restore();
    ctx.translate(-hx, -hy);

    // 4 帧步态（0=站立待机, 1/2/3=流畅步伐循环）
    var walkOrder = [1, 2, 3, 2];
    var frameCol = state.hero.moving ? walkOrder[Math.floor(state.hero.walkAnim) % walkOrder.length] : 0;

    var dirRow = state.hero.dirRow % 8;

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      heroImg,
      frameCol * cell,
      dirRow * cell,
      cell,
      cell,
      hx - (drawSize >> 1),
      hy - footY,
      drawSize,
      drawSize,
    );
    ctx.globalCompositeOperation = "source-atop";
    const light = ctx.createLinearGradient(hx - direction * 16, hy - 66, hx + direction * 16, hy - 37);
    light.addColorStop(0, colors.light);
    light.addColorStop(0.58, colors.light + "00");
    light.addColorStop(1, night ? colors.blue : colors.copper);
    ctx.globalAlpha = (night ? 0.14 : 0.05) + warmth * 0.15;
    ctx.fillStyle = light;
    ctx.fillRect(hx - 32, hy - 78, 64, 76);

    ctx.restore();
  }

  function stopFrames() {
    if (rafId) cancelAnimationFrame(rafId);
    if (idleTimer) clearTimeout(idleTimer);
    rafId = idleTimer = 0;
  }
  function wake() {
    if (disposed || state.tabHidden || rafId) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = 0;
    lastTime = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  // The film and automatic walk use elapsed foreground time. A slow renderer
  // must not stretch a 15.6 s lesson or make the walk depend on frame count.
  function tick(now) {
    if (disposed || state.tabHidden) {
      rafId = 0;
      return;
    }
    const dt = Math.max(0, (now - lastTime) / 1000);
    lastTime = now;
    movePlayer(dt);
    updateProximity(dt);
    const panning = updateCamera(now, dt);
    const playing = state.cinemaOpen && !state.cinemaPaused && !state.scrubbing;
    if (state.cinemaOpen && (cinemaDirty || playing)) {
      const elapsed = playing ? Math.max(0, Math.min(dt, (now - revealAt) / 1000)) : 0;
      drawCinema(elapsed);
      cinemaDirty = false;
    }
    const changing = workshop.render(state, now / 1000, dt, reduceMotion.matches);
    guide.sync(state, workshop.lowerVisible);
    drawMinimap();
    rafId = 0;
    const hasInput = state.keys.up || state.keys.down || state.keys.left || state.keys.right;
    if (
      playing ||
      panning ||
      changing ||
      hasInput ||
      state.hero.moving ||
      (state.waypoints.length && !waitingForRoom()) ||
      (state.pendingDiscovery && workshop.lowerVisible && lessons) ||
      state.dwellAct
    ) {
      rafId = requestAnimationFrame(tick);
    } else if (!state.cinemaOpen && !reduceMotion.matches) {
      // Sample ambient motors at pixel-animation cadence. Any input pre-empts this timer.
      idleTimer = setTimeout(wake, 80);
    }
  }

  function waitingForRoom() {
    return state.pendingDiscovery && state.inside && !workshop.lowerReady;
  }

  function movePlayer(dt) {
    const { hero, waypoints, keys } = state;
    // Wait at the entrance instead of walking across the mezzanine while
    // the back aisle loads. Decoding wakes the walk, including in reduced motion.
    if (waitingForRoom()) {
      hero.moving = false;
      updateStrollPrompt("正在载入推演…");
      return;
    }
    const ax = hero.x,
      ay = hero.y;
    if (waypoints.length) {
      let remaining = dt * 245;
      while (waypoints.length) {
        const step = waypoints[0];
        const dx = step.x - hero.x,
          dy = step.y - hero.y;
        const distance = Math.hypot(dx, dy);
        if (distance > remaining && distance > 0.001) {
          hero.x += (remaining * dx) / distance;
          hero.y += (remaining * dy) / distance;
          if (step.floor === "stairs") hero.floor = "stairs";
          break;
        }
        hero.x = step.x;
        hero.y = step.y;
        hero.floor = step.floor;
        remaining -= distance;
        waypoints.shift();
      }
    } else {
      const dx = Number(keys.right) - Number(keys.left),
        dy = Number(keys.down) - Number(keys.up);
      if (dx || dy) {
        // Bound the distance of a single collision check, even after a slow frame.
        const length = Math.min(dt, 0.15) * 132;
        const steps = Math.max(1, Math.ceil(length / 5));
        const amount = length / (steps * Math.hypot(dx, dy));
        for (let i = 0; i < steps; i++) {
          const pt = CampusMap.move(hero, dx * amount, dy * amount);
          hero.x = pt.x;
          hero.y = pt.y;
          hero.floor = pt.floor;
        }
      }
    }

    const dx = hero.x - ax,
      dy = hero.y - ay;
    hero.moving = Math.hypot(dx, dy) > 0.01;
    if (hero.moving) {
      updateDirectionFromDelta(dx, dy);
      hero.walkAnim = (hero.walkAnim + Math.hypot(dx, dy) / 18) % 4;
    }
    if (!waypoints.length && state.pendingActArrival) {
      const act = state.pendingActArrival,
        stop = state.pendingStop;
      state.pendingActArrival = null;
      state.pendingStop = null;
      hero.moving = false;
      openStationTheater(act, stop);
    } else if (!waypoints.length && state.pendingDiscovery) {
      hero.moving = false;
      if (lessons && workshop.lowerVisible) openDiscovery(state.pendingDiscovery);
      else updateStrollPrompt("正在载入推演…");
    }
  }

  function updateProximity(dt) {
    const { hero } = state;
    const inside =
      hero.floor === "lower" &&
      (Boolean(state.discovery) || (!state.cinemaOpen && CampusMap.belowDeck(hero, state.inside)));
    if (inside !== state.inside) {
      if (inside) workshop.prepareLower();
      state.inside = inside;
      miniDirty = true;
    }
    const near = CampusMap.getNearestZone(hero.x, hero.y, hero.floor);
    const range = (item) => Math.hypot(hero.x - item.watchX, hero.y - item.watchY);
    const nook = inside && CampusMap.DISCOVERIES.find((spot) => range(spot) < 46);
    const place = nook ? nook.place : inside ? "一层 · 楼下探索" : near ? near.place : "西侧楼梯";
    if (floorName.textContent !== place) floorName.textContent = place;
    state.nearbyNote = nook;
    state.nearbyPromptAct = null;
    if (state.cinemaOpen || state.waypoints.length || state.pendingDiscovery) {
      state.dwellTimer = 0;
      state.dwellAct = null;
      return;
    }
    const target = nook || (!inside && near && range(near) < 40 && near);
    const key = target && (target.id || target.act);
    if (state.dismissedAct !== key) state.dismissedAct = null;
    if (target) {
      state.nearbyPromptAct = target.act || null;
      const name = target.name || target.actLabel + " · " + target.shortName;
      if (state.lessonError && nook) {
        updateStrollPrompt("推演载入失败，按 E 重试");
      } else if (state.dismissedAct === key) {
        updateStrollPrompt(name + (nook ? "　按 E 重播" : "　按 E 继续播放"));
      } else if (!hero.moving) {
        if (state.dwellAct !== key) {
          state.dwellAct = key;
          state.dwellTimer = 0;
        }
        state.dwellTimer += dt;
        if (state.dwellTimer < 0.22) return;
        if (nook) visitDiscovery(nook);
        else openStationTheater(target.act);
      } else updateStrollPrompt(name + "　停步后自动播放");
    } else updateStrollPrompt("点击工位，走近后自动播放");
    state.dwellTimer = 0;
    state.dwellAct = null;
  }

  function updateCamera(now, dt) {
    const { cam } = state;
    if (!state.cinemaOpen && now < pullBackAt && !reduceMotion.matches) return true;
    computeIdealCamera();
    const approach = state.cinemaOpen ? 1 - Math.max(0, revealAt - now) / 800 : 1;
    const speed = Math.min(1, Math.max(0.05, approach * 5)) * 9;
    const k = reduceMotion.matches ? 1 : 1 - Math.exp(-dt * speed);
    cam.scale += (cam.targetScale - cam.scale) * k;
    cam.offsetX += (cam.targetOffsetX - cam.offsetX) * k;
    cam.offsetY += (cam.targetOffsetY - cam.offsetY) * k;
    if (
      Math.abs(cam.targetScale - cam.scale) < 0.00015 &&
      Math.abs(cam.targetOffsetX - cam.offsetX) < 0.25 &&
      Math.abs(cam.targetOffsetY - cam.offsetY) < 0.25
    ) {
      cam.scale = cam.targetScale;
      cam.offsetX = cam.targetOffsetX;
      cam.offsetY = cam.targetOffsetY;
      return false;
    }
    return true;
  }

  function drawMinimap() {
    if (state.cinemaOpen || !minimapCtx || !minimapCanvas.parentElement.open || minimapCssW < 10) return;
    const { hero } = state;
    const key = Math.round(hero.x) + "," + Math.round(hero.y);
    const room = workshop.mapImage;
    if (!miniDirty && key === lastFoot && room === lastMapImage) return;
    lastMapImage = room;
    miniDirty = false;
    lastFoot = key;
    minimapCtx.setTransform(
      minimapCanvas.width / minimapCssW,
      0,
      0,
      minimapCanvas.height / minimapCssH,
      0,
      0,
    );
    CampusMap.drawMinimap(
      minimapCtx,
      minimapCssW,
      minimapCssH,
      hero,
      state.activeAct,
      workshop.lowerVisible,
      workshop.palette,
      room,
    );
  }

  function drawCinema(dt) {
    var skyMod = currentFilm();
    if (skyMod && skyMod.phases && skyMod.phases.length > 0) {
      const totalDur = skyMod.phases.length * state.PHASE_DURATION;
      if (!state.cinemaPaused && !state.scrubbing) {
        state.cinemaTime = (state.cinemaTime + dt) % totalDur;
      }
      const localT = Math.max(0, Math.min(totalDur - 0.001, state.cinemaTime));
      const phaseIdx = Math.min(skyMod.phases.length - 1, Math.floor(localT / state.PHASE_DURATION));
      const phaseProgress = (localT - phaseIdx * state.PHASE_DURATION) / state.PHASE_DURATION;

      const skyScaleX = skyCanvas.width / SKY_LOGICAL_W;
      const skyScaleY = skyCanvas.height / SKY_LOGICAL_H;
      skyCtx.save();
      skyCtx.scale(skyScaleX, skyScaleY);
      skyCtx.clearRect(0, 0, SKY_LOGICAL_W, SKY_LOGICAL_H);
      skyCtx.fillStyle = screenPalette.elevated;
      skyCtx.fillRect(0, 0, SKY_LOGICAL_W, SKY_LOGICAL_H);
      skyMod.render(
        skyCtx,
        reusableSkyStageBox,
        phaseIdx,
        phaseProgress,
        localT,
        state.theme,
        screenPalette,
        state.experimentAlt,
      );
      skyCtx.restore();

      const ratio = localT / totalDur;
      cinemaProgressBarEl.style.transform = "scaleX(" + ratio.toFixed(4) + ")";
      cinemaScrubberHeadEl.style.transform =
        "translate3d(" + (ratio * cachedScrubberW).toFixed(1) + "px, 0, 0)";

      const tick10 = Math.floor(localT * 10);
      if (tick10 !== lastTimeTick10) {
        lastTimeTick10 = tick10;
        cinemaScrubberEl.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
        cinemaTimeReadoutEl.textContent =
          localT.toFixed(1).padStart(4, "0") + "s / " + totalDur.toFixed(1) + "s";
      }

      syncCinemaPhaseDom(state.activeAct, phaseIdx, skyMod);
    }
  }

  // ==========================================================================
  // 启动初始化（首屏 100% 干净全屏展示工坊，等玩家走近工位或点击再展开推演）
  // ==========================================================================
  initNavButtonsOnce();
  syncHeaderAndNav();
  // Fill the first chapter before measuring so the initial layout includes its text.
  directory.select(1, Spine40.ACTS_DATA[0].stops[0], false);
  resizeCanvases();
  for (const link of [wikiJumpLinkEl, shadow.getElementById("readChapter")]) {
    link.addEventListener("click", function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
      if (typeof opts.onNavigate === "function") {
        e.preventDefault();
        opts.onNavigate(link.hash.slice(1));
      }
    });
  }

  let appliedTheme;
  function applyTheme(nextTheme) {
    var normalized = nextTheme === "basalt" || nextTheme === "dark" ? "basalt" : "porcelain";
    if (normalized === appliedTheme || disposed) return;
    state.theme = appliedTheme = normalized;
    if (normalized === "basalt") {
      journeyShellEl.setAttribute("data-theme", "basalt");
    } else {
      journeyShellEl.removeAttribute("data-theme");
    }
    screenPalette = getScreenPalette(normalized);
    workshop.setTheme(normalized);
    miniDirty = true;
    invalidateFilm();
  }

  applyTheme(initialTheme);
  const fontsReady = () => {
    if (!disposed) invalidateFilm();
  };
  document.fonts.addEventListener("loadingdone", fontsReady);
  reduceMotion.addEventListener("change", wake);

  return {
    setTheme: applyTheme,
    navigateToAct: navigateToAct,
    dispose: function () {
      if (disposed) return;
      disposed = true;
      stopFrames();
      workshop.dispose();
      document.fonts.removeEventListener("loadingdone", fontsReady);
      reduceMotion.removeEventListener("change", wake);
      cinemaObserver.disconnect();
      resizeObserver.disconnect();
      for (let i = 0; i < winCleanups.length; i++) winCleanups[i]();
      for (let j = 0; j < docCleanups.length; j++) docCleanups[j]();
      winCleanups.length = 0;
      docCleanups.length = 0;
      shadow.innerHTML = "";
    },
  };
}
