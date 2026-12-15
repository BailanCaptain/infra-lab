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
    stylesCss + directoryCss +
    "</style>" +
    `<div class="journey-shell is-embedded" id="journeyShell">

    <section class="stage-card" aria-label="硅基算力工坊">
      <div class="stage-viewport" id="stageViewport">
        <canvas id="worldCanvas" aria-label="可漫步的双层工坊"></canvas>
        <div class="floor">${icon("pin")}<span id="floorName"></span></div>
        <div class="view-modes" role="group" aria-label="工坊视角">
          <button type="button" id="overviewBtn" aria-pressed="true">${icon("layers")}全览</button>
          <button type="button" id="viewModeBtn" aria-pressed="false">${icon("focus")}跟随</button>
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
              <button type="button" id="cinemaExpBtn" aria-pressed="false">${icon("compare")}对比</button>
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

  function getSkyModule(actNum) {
    return Sky1To4[actNum] || Sky5To8[actNum] || null;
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
      accentSoft: "#fcece7"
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
      accentSoft: "#311a14"
    }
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
        : { surface: "#fffefa", sunken: "#f3eee4", lineStrong: "#aaa697" })
    };
  }

  var HERO_SKIN = {
    id: "jensen",
    label: "皮衣黄",
    src: assetBase + "jensen_iso8_sheet.png",
    cell: 96,
    drawSize: 96,
    footY: 86,
    cols: 4
  };

  var heroImg = new Image();
  heroImg.src = HERO_SKIN.src;

  var spawn = CampusMap.SPAWN_POINT || { x: 1352, y: 406 };

  var state = {
    theme: initialTheme,
    viewMode: "overview", // "overview" 全景全览（铺满全屏零裁切感） | "follow" 近景跟随（1.28x 放大平滑跟踪皮衣黄）
    hero: {
      x: spawn.x,
      y: spawn.y,
      dirRow: 7, // SW 面向二层东翼工位方向
      moving: false,
      walkAnim: 0
    },
    waypoints: [],
    pendingActArrival: null, // 点击指定幕寻路时记录目标幕，抵达后立即展开剧场
    pendingStop: null,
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
      targetOffsetY: 0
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
    tabHidden: false
  };

  try {
    var rawVisited = localStorage.getItem("infra-lab:visited-acts:v5");
    if (rawVisited) {
      JSON.parse(rawVisited).forEach(function (a) {
        var n = Number(a);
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
  var worldCtx = worldCanvas.getContext("2d", { alpha: false });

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
  var rafId = 0;
  const directory = mountDirectory(journeyShellEl, Spine40, CampusMap, selectChapter, act => {
    state.hoverAct = act;
  });

  // ==========================================================================
  function computeIdealCamera() {
    var vw = state.cam.w;
    var vh = state.cam.h;
    var b = CampusMap.DIORAMA_BOUNDS;

    // 全览时留出底座阴影。
    var fitScale = Math.min((vw * 0.98) / b.width, (vh * 0.96) / b.height);
    var scale = state.viewMode === "follow" ? Math.max(1, fitScale * 1.85) : fitScale;

    var ox, oy;
    if (state.cinemaOpen) {
      // Frame the full machine and the operator below the open monitor.
      var zone = CampusMap.getZoneByAct(state.activeAct);
      var top = Math.min(zone.y - (zone.floor === "upper" ? 116 : 88), state.hero.y - HERO_SKIN.footY);
      var bottom = Math.max(zone.y + 42, state.hero.y + 12);
      scale = Math.min(vh / 380, vh * 0.305 / (bottom - top));
      var focus = (state.hero.x + zone.x) * 0.5;
      // Bias edge stations towards their own side, keeping the surrounding floor visible.
      var frameX = Math.max(0.35, Math.min(0.65, 0.5 + (focus - b.centerX) / b.width * 0.62));
      ox = vw * frameX - focus * scale;
      oy = vh * 0.812 - (top + bottom) * scale * 0.5;
    } else if (state.viewMode === "follow") {
      var focusX = state.hero.x;
      var focusY = state.hero.y;
      ox = vw * 0.5 - focusX * scale;
      oy = vh * 0.52 - focusY * scale;

      // 柔和限制边界，保证近景跟随不会把模型拖出展台
      var maxOx = vw * 0.20 - b.minX * scale;
      var minOx = vw * 0.80 - b.maxX * scale;
      var maxOy = vh * 0.22 - b.minY * scale;
      var minOy = vh * 0.82 - b.maxY * scale;
      if (minOx < maxOx) ox = Math.max(minOx, Math.min(maxOx, ox));
      if (minOy < maxOy) oy = Math.max(minOy, Math.min(maxOy, oy));
    } else {
      ox = vw * 0.5 - b.centerX * scale;
      oy = vh * 0.5 - b.centerY * scale;
    }

    state.cam.targetScale = scale;
    state.cam.targetOffsetX = ox;
    state.cam.targetOffsetY = oy;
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
      y: (sy - state.cam.offsetY) / Math.max(0.001, state.cam.scale)
    };
  }

  function resizeCanvases() {
    directory.revealCurrent();
    // 严格遵循 docs/DESIGN.md 性能规范：主画布 DPR <= 1.25，兼顾清晰度与极致流畅度
    var rawDpr = window.devicePixelRatio || 1;
    var worldDpr = Math.min(1.25, rawDpr);
    var skyDpr = Math.min(1.5, rawDpr);

    var rect = (stageViewportEl || journeyShellEl).getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      worldCanvas.width = Math.round(rect.width * worldDpr);
      worldCanvas.height = Math.round(rect.height * worldDpr);
      state.cam.w = rect.width;
      state.cam.h = rect.height;
      state.cam.labelScale = Math.min(1.5, Math.max(1, rect.width / 1440));
      snapCameraImmediate();
    }

    if (minimapCanvas) {
      var mmRect = minimapCanvas.getBoundingClientRect();
      if (mmRect.width > 10 && mmRect.height > 10) {
        minimapCssW = mmRect.width;
        minimapCssH = mmRect.height;
        minimapCanvas.width = Math.round(mmRect.width * skyDpr);
        minimapCanvas.height = Math.round(mmRect.height * skyDpr);
      }
    }

    resizeCinema();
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
  }

  addWinListener("resize", resizeCanvases);
  var resizeObserver = new ResizeObserver(resizeCanvases);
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
      var zone = CampusMap.getZoneByAct(actObj.act);
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = String(actObj.act).padStart(2, "0");
      btn.dataset.label = zone.shortName;
      btn.setAttribute("aria-label", btn.textContent + " " + zone.shortName);
      actSelect.add(new Option(zone.actLabel, String(actObj.act)));
      btn.addEventListener("click", function () { navigateToAct(actObj.act); });
      btn.addEventListener("mouseenter", function () { state.hoverAct = actObj.act; });
      btn.addEventListener("mouseleave", function () { state.hoverAct = null; });
      actNavRailEl.appendChild(btn);
      navBtnElements.push({ act: actObj.act, el: btn });
    });
  }

  function syncHeaderAndNav() {
    var visitedCount = state.visitedActs.size;
    progressPillEl.textContent = visitedCount ? visitedCount + " / 8 幕" : "路线";
    progressPillEl.title = "已到访 " + visitedCount + " 个工位";

    for (var i = 0; i < navBtnElements.length; i++) {
      var item = navBtnElements[i];
      item.el.classList.toggle("active", item.act === (state.pendingActArrival || state.activeAct));
      item.el.classList.toggle("visited", state.visitedActs.has(item.act));
    }

    var prevAct = state.activeAct > 1 ? state.activeAct - 1 : 8;
    var nextAct = state.visitedActs.size === 0 ? 1 : (state.activeAct < 8 ? state.activeAct + 1 : 1);
    var nextZone = CampusMap.getZoneByAct(nextAct);

    dockPrevBtn.textContent = "← 上一幕 (第 " + prevAct + " 幕)";
    dockNextBtn.textContent =
      state.activeAct < 8
        ? "下一幕：" + (nextZone ? nextZone.shortName : "第 " + nextAct + " 幕") + " →"
        : "↻ 回到第一幕";
  }

  function syncCinemaHeader() {
    var actData = Spine40.getActByNumber(state.activeAct);
    var skyMod = getSkyModule(state.activeAct);
    if (!actData || !skyMod) return;

    lastPhaseDomKey = "";
    lastTimeTick10 = -1;
    actSelect.value = String(state.activeAct);
    cinemaActNameEl.textContent = actData.actTitle.split(" · ").at(-1);

    cinemaExpBtn.title = skyMod.toggleLabel;
    cinemaExpBtn.setAttribute("aria-pressed", String(state.experimentAlt));

    cinemaPhaseGroupEl.innerHTML = "";
    skyMod.phases.forEach(function (ph, idx) {
      var pBtn = document.createElement("button");
      pBtn.type = "button";
      pBtn.className = "phase-pill" + (idx === 0 ? " active" : "");
      pBtn.textContent = ph.label;
      pBtn.title = ph.title;
      pBtn.addEventListener("click", function () {
        state.cinemaTime = idx * state.PHASE_DURATION + 0.05;
      });
      cinemaPhaseGroupEl.appendChild(pBtn);
    });
  }

  function syncWorkbench() {
    var actData = Spine40.getActByNumber(state.activeAct);
    if (!actData) return;

    var zone = CampusMap.getZoneByAct(state.activeAct);
    buildingStopsTitleEl.textContent =
      (zone ? zone.shortName : actData.buildingName) + " · 主线章节（" + actData.stops.length + " 篇）";

    var validStop = actData.stops.find(function (s) { return s.id === state.selectedStopId; });
    if (!validStop) {
      validStop = actData.stops[0];
      state.selectedStopId = validStop.id;
    }

    stopsChipListEl.innerHTML = "";
    actData.stops.forEach(function (st) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "stop-chip";
      chip.dataset.id = st.id;
      var idxVal = st.num || st.index || 1;
      var numStr = idxVal < 10 ? "0" + idxVal : String(idxVal);
      var shortLabel = st.shortTitle || String(st.title || "").split("：")[0];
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
    var phaseKey = actNum + ":" + phaseIdx;
    if (phaseKey === lastPhaseDomKey) return;
    lastPhaseDomKey = phaseKey;
    var phaseBtns = cinemaPhaseGroupEl.children;
    for (var bi = 0; bi < phaseBtns.length; bi++) {
      phaseBtns[bi].classList.toggle("active", bi === phaseIdx);
      phaseBtns[bi].setAttribute("aria-pressed", String(bi === phaseIdx));
    }
    const act = Spine40.getActByNumber(actNum);
    const linked = act.phaseChapters[phaseIdx];
    const current = act.stops.find(stop => stop.id === state.selectedStopId);
    if (!linked.includes(current?.num)) {
      syncStopDetailCard(act.stops.find(stop => stop.num === linked[0]));
    }
    var curPh = skyMod.phases[phaseIdx];
    subTextEl.textContent = curPh.caption;
    shadow.getElementById("phaseTitle").textContent = curPh.title;
    shadow.getElementById("phaseDetail").textContent = curPh.subtitle;
  }

  function setChapters(open) {
    chapters.hidden = !open;
    chaptersBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      chapters.scrollTop = 0;
      shadow.getElementById("closeChapters").focus({ preventScroll: true });
    } else if (chapters.contains(shadow.activeElement)) {
      chaptersBtn.focus({ preventScroll: true });
    }
  }

  function setPaused(paused) {
    state.cinemaPaused = paused;
    cinemaPauseBtn.title = paused ? "播放" : "暂停";
    cinemaPauseBtn.setAttribute("aria-label", cinemaPauseBtn.title);
    workbench.classList.toggle("paused", paused);
  }

  function chapterTime(act, stop) {
    const index = act.phaseChapters.findIndex(group => group.includes(stop.num));
    return index * state.PHASE_DURATION;
  }

  function selectChapter(actNum, stop) {
    if (!state.cinemaOpen || actNum !== state.activeAct) {
      navigateToAct(actNum, stop);
      return;
    }
    if (stop.id !== state.selectedStopId) {
      state.cinemaTime = chapterTime(Spine40.getActByNumber(actNum), stop);
    }
    syncStopDetailCard(stop, true);
  }

  function openStationTheater(actNum, stop = null) {
    var actChanged = state.activeAct !== actNum;
    state.activeAct = actNum;
    if (!state.cinemaOpen) {
      returnFocus = shadow.activeElement;
      revealAt = performance.now() + (reduceMotion.matches ? 0 : 800);
    }
    state.cinemaOpen = true;
    state.dismissedAct = null;
    setPaused(false);
    computeIdealCamera();
    var zone = CampusMap.getZoneByAct(actNum);
    updateDirectionFromDelta(zone.x - state.hero.x, zone.y - state.hero.y);
    var deviceX = state.cam.targetOffsetX + zone.x * state.cam.targetScale;
    const monitor = workbench.querySelector(".monitor");
    workbench.style.setProperty("--origin", (deviceX - monitor.offsetLeft) / monitor.offsetWidth * 100 + "%");

    if (!state.visitedActs.has(actNum)) {
      state.visitedActs.add(actNum);
      saveVisitedActs();
    }

    var actData = Spine40.getActByNumber(actNum);
    if (actChanged) {
      stationTheaterDockEl.classList.remove("zoomed");
      zoomBtn.setAttribute("aria-pressed", "false");
      zoomBtn.setAttribute("aria-label", "放大");
    }
    if (stop || actChanged || !state.selectedStopId) {
      state.selectedStopId = stop?.id || actData.stops.find(s => s.num === actData.phaseChapters[0][0]).id;
      state.cinemaTime = stop ? chapterTime(actData, stop) : 0;
      state.experimentAlt = false;
    }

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
    var skyMod = getSkyModule(actNum);
    if (skyMod && skyMod.phases && skyMod.phases.length > 0) {
      var totalDur = skyMod.phases.length * state.PHASE_DURATION;
      var localT = Math.max(0, Math.min(totalDur - 0.001, state.cinemaTime));
      var phaseIdx = Math.min(skyMod.phases.length - 1, Math.floor(localT / state.PHASE_DURATION));
      syncCinemaPhaseDom(actNum, phaseIdx, skyMod);
    }

    resizeCinema();
  }

  function closeStationTheater(rememberDismiss) {
    if (!state.cinemaOpen) return;
    state.cinemaOpen = false;
    pullBackAt = performance.now() + (reduceMotion.matches ? 0 : 180);
    state.scrubbing = false;
    if (rememberDismiss) {
      state.dismissedAct = state.activeAct;
    }
    setChapters(false);
    for (const item of stageViewportEl.children) item.inert = false;
    returnFocus?.focus({ preventScroll: true });
    workbench.inert = true;
    workbench.setAttribute("aria-hidden", "true");
    journeyShellEl.classList.remove("theater-open");
    stationTheaterDockEl.setAttribute("aria-hidden", "true");
    state.hoverAct = null;
    syncHeaderAndNav();
  }

  function cancelArrival() {
    if (state.pendingActArrival) {
      state.pendingActArrival = null;
      state.pendingStop = null;
      syncHeaderAndNav();
      const act = Spine40.getActByNumber(state.activeAct);
      directory.select(act.act, act.stops.find(stop => stop.id === state.selectedStopId) || act.stops[0], true);
    }
  }

  function navigateToAct(actNum, stop = null) {
    var zone = CampusMap.getZoneByAct(actNum);
    if (!zone) return;

    var dist = Math.hypot(zone.watchX - state.hero.x, zone.watchY - state.hero.y);
    if (dist < 22) {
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
    directory.select(actNum, stop || Spine40.getActByNumber(actNum).stops[0], true);
    var path = CampusMap.findPath(state.hero.x, state.hero.y, zone.watchX, zone.watchY);
    state.waypoints = path && path.length > 0 ? path : [{ x: zone.watchX, y: zone.watchY }];
    updateStrollPrompt("前往" + zone.actLabel + " · " + zone.shortName + "…");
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
    var prev = state.activeAct > 1 ? state.activeAct - 1 : 8;
    navigateToAct(prev);
  }

  function goNextAct() {
    var next = state.visitedActs.size === 0 ? 1 : (state.activeAct < 8 ? state.activeAct + 1 : 1);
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
  filmViewport.addEventListener("lostpointercapture", function () { pan = null; });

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

  chaptersBtn.addEventListener("click", function () { setChapters(chapters.hidden); });
  shadow.getElementById("closeChapters").addEventListener("click", function () { setChapters(false); });
  stationTheaterDockEl.addEventListener("pointerdown", function (e) {
    if (!chaptersBtn.contains(e.target) && !chapters.hidden) setChapters(false);
  });

  cinemaScrubberEl.addEventListener("keydown", function (e) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    e.stopPropagation();
    var duration = getSkyModule(state.activeAct).phases.length * state.PHASE_DURATION;
    state.cinemaTime = Math.max(0, Math.min(duration - 0.02, state.cinemaTime + (e.key === "ArrowRight" ? 1 : -1)));
  });

  function seekFromPointerEvent(e) {
    var skyMod = getSkyModule(state.activeAct);
    if (!skyMod) return;
    var rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    var ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    var totalDur = skyMod.phases.length * state.PHASE_DURATION;
    state.cinemaTime = ratio * (totalDur - 0.02);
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
  cinemaScrubberEl.addEventListener("pointerup", function () { state.scrubbing = false; });
  cinemaScrubberEl.addEventListener("pointercancel", function () { state.scrubbing = false; });

  cinemaExpBtn.addEventListener("click", function () {
    state.experimentAlt = !state.experimentAlt;
    cinemaExpBtn.setAttribute("aria-pressed", String(state.experimentAlt));
    if (state.activeAct === 1 && state.experimentAlt) {
      state.cinemaTime = state.PHASE_DURATION * 1.8;
    }
  });

  function setView(mode) {
    state.viewMode = mode;
    overviewBtn.setAttribute("aria-pressed", String(mode === "overview"));
    viewModeBtn.setAttribute("aria-pressed", String(mode === "follow"));
  }

  viewModeBtn.addEventListener("click", function () { setView("follow"); });
  overviewBtn.addEventListener("click", function () { setView("overview"); });
  actSelect.addEventListener("change", function () { navigateToAct(Number(actSelect.value)); });

  function findHitZone(wx, wy) {
    var invScale = 1 / state.cam.scale;
    var labelRx = 19 * state.cam.labelScale * invScale;
    var labelRy = 16 * state.cam.labelScale * invScale;
    for (var i = 0; i < CampusMap.ZONES.length; i++) {
      var z = CampusMap.ZONES[i];
      if (Math.abs(wx - z.labelX) < labelRx && Math.abs(wy - z.labelY) < labelRy) return z;
      if (Math.hypot(wx - z.watchX, wy - z.watchY) < 52) return z;
      if (Math.hypot(wx - z.x, wy - z.y) < 62) return z;
      if (z.floor === "upper" && Math.abs(wx - z.x - 12) < 46 && wy > z.y - 118 && wy < z.y) return z;
    }
    return null;
  }

  worldCanvas.addEventListener("mousemove", function (e) {
    var rect = worldCanvas.getBoundingClientRect();
    var wpt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    var hit = state.cinemaOpen ? null : findHitZone(wpt.x, wpt.y);
    state.hoverAct = hit ? hit.act : null;
    worldCanvas.style.cursor = hit ? "pointer" : "default";
  });

  worldCanvas.addEventListener("mouseleave", function () {
    state.hoverAct = null;
  });

  worldCanvas.addEventListener("click", function (e) {
    var rect = worldCanvas.getBoundingClientRect();
    var sx = e.clientX - rect.left;
    var sy = e.clientY - rect.top;

    var wpt = screenToWorld(sx, sy);
    if (state.cinemaOpen) {
      closeStationTheater(true);
      return;
    }
    var hitZone = findHitZone(wpt.x, wpt.y);
    if (hitZone) {
      navigateToAct(hitZone.act);
      return;
    }

    // 点击普通走廊地面：关闭当前剧场并漫步过去
    closeStationTheater(true);
    cancelArrival();
    var path = CampusMap.findPath(state.hero.x, state.hero.y, wpt.x, wpt.y);
    if (path && path.length > 0) {
      state.waypoints = path;
    }
  });

  // 小地图点击寻路
  if (minimapCanvas) {
    minimapCanvas.addEventListener("click", function (e) {
      var rect = minimapCanvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      var lx = e.clientX - rect.left;
      var ly = e.clientY - rect.top;
      var wpt = CampusMap.minimapPointToWorld(lx, ly, rect.width, rect.height);
      var nearMmZone = CampusMap.getNearestZone(wpt.x, wpt.y);
      if (nearMmZone && Math.hypot(nearMmZone.watchX - wpt.x, nearMmZone.watchY - wpt.y) < 120) {
        navigateToAct(nearMmZone.act);
      } else {
        closeStationTheater(true);
        cancelArrival();
        state.waypoints = CampusMap.findPath(state.hero.x, state.hero.y, wpt.x, wpt.y);
      }
    });
  }

  addWinListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return;
    if (shadow.activeElement?.tagName === "INPUT") return;
    var activeEl = document.activeElement;
    if (activeEl && activeEl !== host && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT" || activeEl.isContentEditable)) return;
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
      state.keys.up = true; state.waypoints = []; cancelArrival(); e.preventDefault();
    } else if (k === "s" || k === "S" || k === "ArrowDown") {
      state.keys.down = true; state.waypoints = []; cancelArrival(); e.preventDefault();
    } else if (k === "a" || k === "A" || k === "ArrowLeft") {
      state.keys.left = true; state.waypoints = []; cancelArrival(); e.preventDefault();
    } else if (k === "d" || k === "D" || k === "ArrowRight") {
      state.keys.right = true; state.waypoints = []; cancelArrival(); e.preventDefault();
    } else if (k >= "1" && k <= "8") {
      navigateToAct(Number(k));
    } else if (k === "Escape") {
      if (!chapters.hidden) setChapters(false);
      else closeStationTheater(true);
    } else if (k === "e" || k === "E") {
      if (state.nearbyPromptAct && !state.cinemaOpen && state.waypoints.length === 0) {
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

  // 标签页隐藏时完全暂停 rAF，确保嵌入主站时后台零 CPU 占用
  addDocListener("visibilitychange", function () {
    state.tabHidden = document.hidden;
    if (!state.tabHidden && !rafId) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  });

  // ==========================================================================
  // 8 向像素「皮衣黄」平滑绘制（带方向滞回防抖 + 柔和落地投影）
  // ==========================================================================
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

  function drawHeroSprite(ctx) {
    var hx = Math.round(state.hero.x);
    var hy = Math.round(state.hero.y);
    var cell = HERO_SKIN.cell;
    var drawSize = HERO_SKIN.drawSize || cell;
    var footY = HERO_SKIN.footY;

    ctx.save();
    // 真实接地柔影（贴合 2:1 等距地坪，彻底移除浮空高亮大光圈）
    ctx.fillStyle = state.theme === "basalt" ? "rgba(0, 0, 0, 0.56)" : "rgba(28, 22, 16, 0.28)";
    ctx.beginPath();
    ctx.ellipse(hx, hy + 1, 14, 6.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // 4 帧步态（0=站立待机, 1/2/3=流畅步伐循环）
    var walkOrder = [1, 2, 3, 2];
    var frameCol = state.hero.moving
      ? walkOrder[Math.floor(state.hero.walkAnim * 6.5) % walkOrder.length]
      : 0;

    var dirRow = state.hero.dirRow % 8;

    if (heroImg && heroImg.complete && heroImg.naturalWidth > 0) {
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
        drawSize
      );
    }

    ctx.restore();
  }

  var reusableStateInfo = {
    hoverAct: null,
    targetAct: null,
    clearedActsSet: state.visitedActs,
    heroPos: state.hero
  };

  // ==========================================================================
  // 主帧循环（滞回按需触发剧场 + 后台暂停 + 剧场关闭时跳过天幕渲染）
  // ==========================================================================
  var lastTime = performance.now();
  var smoothedDt = 1 / 60;

  function tick(now) {
    if (disposed || state.tabHidden) {
      rafId = 0;
      return;
    }

    var rawDt = Math.max(0.001, Math.min(0.04, (now - lastTime) / 1000));
    lastTime = now;
    smoothedDt = smoothedDt * 0.72 + rawDt * 0.28;
    var dt = smoothedDt;
    var t = now / 1000;

    updateWorkshop(t, dt);
    if (state.cinemaOpen) drawCinema(now < revealAt ? 0 : dt);
    rafId = requestAnimationFrame(tick);
  }

  function updateWorkshop(t, dt) {
    var manualSpeed = 132;
    var basePathSpeed = 245;
    var moving = false;
    if (state.waypoints.length > 0) {
      var totalRemDist = 0;
      var px = state.hero.x;
      var py = state.hero.y;
      for (var wi = 0; wi < state.waypoints.length; wi++) {
        totalRemDist += Math.hypot(state.waypoints[wi].x - px, state.waypoints[wi].y - py);
        px = state.waypoints[wi].x;
        py = state.waypoints[wi].y;
      }
      var arrivalEase = totalRemDist < 28 ? Math.max(0.38, totalRemDist / 28) : 1.0;
      var remainStep = basePathSpeed * arrivalEase * dt;
      var moveDx = 0;
      var moveDy = 0;

      while (remainStep > 0.001 && state.waypoints.length > 0) {
        var target = state.waypoints[0];
        var segDx = target.x - state.hero.x;
        var segDy = target.y - state.hero.y;
        var segDist = Math.hypot(segDx, segDy);
        if (segDist <= remainStep) {
          state.hero.x = target.x;
          state.hero.y = target.y;
          moveDx += segDx;
          moveDy += segDy;
          remainStep -= segDist;
          state.waypoints.shift();
        } else {
          var ratio = remainStep / segDist;
          var stepX = segDx * ratio;
          var stepY = segDy * ratio;
          state.hero.x += stepX;
          state.hero.y += stepY;
          moveDx += stepX;
          moveDy += stepY;
          remainStep = 0;
        }
      }

      if (Math.hypot(moveDx, moveDy) > 0.02) {
        updateDirectionFromDelta(moveDx, moveDy);
      }
      moving = state.waypoints.length > 0;

      // 寻路抵达后推进镜头。
      if (!moving && state.pendingActArrival) {
        const stop = state.pendingStop;
        var arrivedAct = state.pendingActArrival;
        state.pendingActArrival = null;
        state.pendingStop = null;
        openStationTheater(arrivedAct, stop);
      }
    } else {
      var kx = (state.keys.right ? 1 : 0) - (state.keys.left ? 1 : 0);
      var ky = (state.keys.down ? 1 : 0) - (state.keys.up ? 1 : 0);
      if (kx !== 0 || ky !== 0) {
        var klen = Math.hypot(kx, ky);
        var nx = state.hero.x + (kx / klen) * manualSpeed * dt;
        var ny = state.hero.y + (ky / klen) * manualSpeed * dt;
        var clamped = CampusMap.clampWalkable(state.hero.x, state.hero.y, nx, ny);
        updateDirectionFromDelta(kx, ky);
        state.hero.x = clamped.x;
        state.hero.y = clamped.y;
        moving = true;
      }
    }

    state.hero.moving = moving;
    if (moving) state.hero.walkAnim += dt;

    // ------------------------------------------------------------------------
    // 工位感应区滞回检测（核心防闪烁：进入半径 52px + 停稳 0.22s 打开；离开 > 105px 收起）
    // ------------------------------------------------------------------------
    var nearest = CampusMap.getNearestZone(state.hero.x, state.hero.y);
    if (nearest && floorName.dataset.zone !== String(nearest.act)) {
      floorName.dataset.zone = nearest.act;
      floorName.textContent = nearest.subtitle.split(" · ")[0];
    }
    var distToNearest = nearest ? Math.hypot(state.hero.x - nearest.watchX, state.hero.y - nearest.watchY) : Infinity;

    // 若已远离之前手动关闭的工位，清除屏蔽标记
    if (state.dismissedAct !== null) {
      var disZone = CampusMap.getZoneByAct(state.dismissedAct);
      if (disZone && Math.hypot(state.hero.x - disZone.watchX, state.hero.y - disZone.watchY) > 105) {
        state.dismissedAct = null;
      }
    }

    if (state.cinemaOpen) {
      state.nearbyPromptAct = null;
      state.dwellTimer = 0;
    } else if (state.waypoints.length === 0 && nearest && distToNearest < 52) {
      state.nearbyPromptAct = nearest.act;
      if (state.dismissedAct === nearest.act) {
        updateStrollPrompt(nearest.actLabel + " · " + nearest.shortName + "　按 E 继续播放");
        state.dwellTimer = 0;
      } else if (!moving) {
        if (state.dwellAct !== nearest.act) {
          state.dwellAct = nearest.act;
          state.dwellTimer = 0;
        }
        state.dwellTimer += dt;
        if (state.dwellTimer >= 0.22) {
          state.dwellTimer = 0;
          openStationTheater(nearest.act);
        }
      } else {
        state.dwellTimer = 0;
        updateStrollPrompt(nearest.actLabel + " · " + nearest.shortName + "　停步后自动播放");
      }
    } else {
      state.nearbyPromptAct = null;
      state.dwellAct = null;
      state.dwellTimer = 0;
      if (state.waypoints.length === 0) {
        if (nearest && distToNearest < 140) {
          updateStrollPrompt("点击工位，走近后自动播放");
        } else {
          updateStrollPrompt("点击工位或按数字键 1–8");
        }
      }
    }

    const pullingBack = !state.cinemaOpen && t * 1000 < pullBackAt;
    const approach = state.cinemaOpen ? 1 - Math.max(0, revealAt - t * 1000) / 800 : 1;
    const speed = Math.min(1, Math.max(0.05, approach * 5)) * 9;
    var camLerp = reduceMotion.matches ? 1 : pullingBack ? 0 : 1 - Math.exp(-dt * speed);
    state.cam.monitorOpen = state.cinemaOpen || pullingBack;
    computeIdealCamera();
    state.cam.scale += (state.cam.targetScale - state.cam.scale) * camLerp;
    state.cam.offsetX += (state.cam.targetOffsetX - state.cam.offsetX) * camLerp;
    state.cam.offsetY += (state.cam.targetOffsetY - state.cam.offsetY) * camLerp;

    // 绘制 2.5D 高精像素世界画布
    var dpr = worldCanvas.width / Math.max(1, state.cam.w);
    worldCtx.save();
    worldCtx.scale(dpr, dpr);

    CampusMap.drawWorldGround(
      worldCtx,
      state.cam,
      state.theme,
      t,
      state.visitedActs,
      state.hoverAct,
      state.pendingActArrival
    );

    // 寻路虚线导引
    if (state.waypoints.length > 0) {
      worldCtx.save();
      worldCtx.translate(Math.round(state.cam.offsetX), Math.round(state.cam.offsetY));
      worldCtx.scale(state.cam.scale, state.cam.scale);
      worldCtx.strokeStyle = PALETTES[state.theme].accent;
      worldCtx.lineWidth = 2.4;
      worldCtx.setLineDash([7, 6]);
      worldCtx.lineDashOffset = -t * 32;
      worldCtx.beginPath();
      worldCtx.moveTo(state.hero.x, state.hero.y);
      for (var pi = 0; pi < state.waypoints.length; pi++) {
        worldCtx.lineTo(state.waypoints[pi].x, state.waypoints[pi].y);
      }
      worldCtx.stroke();
      worldCtx.restore();
    }

    reusableStateInfo.hoverAct = state.hoverAct ?? (moving ? null : state.activeAct);
    reusableStateInfo.targetAct = state.cinemaOpen ? state.activeAct : state.pendingActArrival;
    reusableStateInfo.heroPos = state.hero;
    CampusMap.drawWorldPropsAndBuildings(
      worldCtx,
      state.cam,
      state.theme,
      t,
      reusableStateInfo,
      drawHeroSprite
    );

    worldCtx.restore();

    if (!state.cinemaOpen && minimapCtx && minimapCanvas.parentElement.open && minimapCssW > 10 && minimapCssH > 10) {
      var mmDpr = minimapCanvas.width / minimapCssW;
      minimapCtx.save();
      minimapCtx.scale(mmDpr, mmDpr);
      minimapCtx.clearRect(0, 0, minimapCssW, minimapCssH);
      CampusMap.drawMinimap(
        minimapCtx,
        0,
        0,
        minimapCssW,
        minimapCssH,
        state.hero,
        state.activeAct,
        state.visitedActs,
        state.theme,
        true
      );
      minimapCtx.restore();
    }

  }

  function drawCinema(dt) {
    var skyMod = getSkyModule(state.activeAct);
    if (skyMod && skyMod.phases && skyMod.phases.length > 0) {
      var totalDur = skyMod.phases.length * state.PHASE_DURATION;
      if (!state.cinemaPaused && !state.scrubbing) {
        state.cinemaTime = (state.cinemaTime + dt) % totalDur;
      }
      var localT = Math.max(0, Math.min(totalDur - 0.001, state.cinemaTime));
      var phaseIdx = Math.min(skyMod.phases.length - 1, Math.floor(localT / state.PHASE_DURATION));
      var phaseProgress = (localT - phaseIdx * state.PHASE_DURATION) / state.PHASE_DURATION;

      var skyScaleX = skyCanvas.width / SKY_LOGICAL_W;
      var skyScaleY = skyCanvas.height / SKY_LOGICAL_H;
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
        state.experimentAlt
      );
      skyCtx.restore();

      var ratio = localT / totalDur;
      cinemaProgressBarEl.style.transform = "scaleX(" + ratio.toFixed(4) + ")";
      cinemaScrubberHeadEl.style.transform =
        "translate3d(" + (ratio * cachedScrubberW).toFixed(1) + "px, 0, 0)";

      var tick10 = Math.floor(localT * 10);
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
  resizeCanvases();
  syncHeaderAndNav();
  directory.select(1, Spine40.ACTS_DATA[0].stops[0], true);
  for (const link of [wikiJumpLinkEl, shadow.getElementById("readChapter")]) {
    link.addEventListener("click", function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
      if (typeof opts.onNavigate === "function") {
        e.preventDefault();
        opts.onNavigate(link.hash.slice(1));
      }
    });
  }

  function applyTheme(nextTheme) {
    var normalized = nextTheme === "basalt" || nextTheme === "dark" ? "basalt" : "porcelain";
    state.theme = normalized;
    screenPalette = getScreenPalette(normalized);
    directory.drawIcons(normalized);
    if (normalized === "basalt") {
      journeyShellEl.setAttribute("data-theme", "basalt");
    } else {
      journeyShellEl.removeAttribute("data-theme");
    }
  }

  applyTheme(initialTheme);
  rafId = requestAnimationFrame(tick);
  if (typeof opts.onReady === "function") {
    opts.onReady();
  }

  return {
    setTheme: applyTheme,
    navigateToAct: navigateToAct,
    dispose: function () {
      if (disposed) return;
      disposed = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      cinemaObserver.disconnect();
      resizeObserver.disconnect();
      for (var i = 0; i < winCleanups.length; i++) winCleanups[i]();
      for (var j = 0; j < docCleanups.length; j++) docCleanups[j]();
      winCleanups.length = 0;
      docCleanups.length = 0;
      shadow.innerHTML = "";
    },
  };

}
