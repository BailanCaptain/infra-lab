import stylesCss from "./styles.css?raw";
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
  var portraitUrl = assetBase + "jensen_portrait_48.png";
  var initialTheme = opts.theme === "basalt" || opts.theme === "dark" ? "basalt" : "porcelain";

  var shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
  shadow.innerHTML =
    "<style>" +
    stylesCss +
    "</style>" +
    `<div class="journey-shell is-embedded" id="journeyShell">

    <!-- 顶部克制消色差通栏（对齐 infra-lab 48px 专著页眉，无浮盖、零印章） -->
    <header class="studio-header">
      <div class="topbar-brand">
        <div class="silicon-emblem" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <rect x="6" y="6" width="12" height="12" rx="2.5" stroke="currentColor" stroke-width="2" />
            <rect x="9.5" y="9.5" width="5" height="5" rx="1" fill="currentColor" />
            <path d="M9 2.5V6M15 2.5V6M9 18V21.5M15 18V21.5M2.5 9H6M2.5 15H6M18 9H21.5M18 15H21.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        </div>
        <div class="brand-text">
          <h1>大模型推理之旅</h1>
          <span class="brand-divider" aria-hidden="true">/</span>
          <span class="brand-sub">硅基算力工坊</span>
        </div>
        <span class="specimen-tag">2.5D 建筑剖面</span>
      </div>

      <div class="topbar-actions">
        <span class="status-badge" id="progressPill" title="已巡礼工位与涵盖主线章节">0 / 8 幕 · 0 / 40 篇</span>
        <span class="status-badge hero-badge" title="操控皮衣黄巡礼 8 大推理算力工位">
          <img src="${portraitUrl}" alt="皮衣黄头像" class="hero-avatar-icon" />
          <span>皮衣黄</span>
          <span class="hero-floor-chip" id="headerFloorChip">2F 挑台</span>
        </span>
        <button type="button" class="hud-btn" id="viewModeBtn" title="切换微缩全览或近景跟随视角">◎ 全览</button>
        <button type="button" class="hud-btn" id="themeToggleBtn" title="切换宣纸暖阳 / 玄武岩夜双主题">☀ 宣纸暖阳</button>
      </div>
    </header>

    <!-- 高透气居中留白工作区（告别满屏窒息感，左侧路线导览 + 右侧装裱式剖面展台） -->
    <main class="studio-workspace">

      <!-- 左栏：八幕顺行架构导览脊柱 + 建筑平面蓝图 -->
      <aside class="journey-rail" aria-label="八幕巡礼路线与平面导览">
        <div class="rail-header">
          <div class="rail-title-row">
            <span class="rail-title">巡礼路线 · 1→8 幕</span>
            <span class="rail-ratio" id="railRatioText">0/8</span>
          </div>
          <div class="rail-progress-track" aria-hidden="true">
            <div class="rail-progress-fill" id="railProgressFill"></div>
          </div>
        </div>

        <!-- 按建筑楼层分组（2F 暖木挑台 1~3 → 西侧阶梯 → 1F 超算中庭与洁净机房 4~8） -->
        <nav class="act-nav-rail" id="actNavRail" aria-label="八幕推理算力工位导航"></nav>

        <!-- 停靠式建筑平面蓝图小地图（不再浮在画面角落遮挡场景） -->
        <div class="rail-minimap-card">
          <div class="minimap-card-hdr">
            <span class="minimap-card-title">剖面平面 · 点击寻路</span>
            <span class="minimap-floor-tag" id="minimapFloorTag">2F</span>
          </div>
          <div class="minimap-canvas-wrap">
            <canvas id="minimapCanvas" aria-label="硅基算力工坊平面导览图"></canvas>
          </div>
        </div>
      </aside>

      <!-- 右栏：专著装裱式 2.5D 建筑剖面展台（独立可走实体模型，周围留足呼吸感） -->
      <section class="stage-card" aria-label="2.5D 硅基算力工坊建筑剖面展台">
        <div class="stage-viewport" id="stageViewport">
          <canvas id="worldCanvas" aria-label="大模型推理之旅 2.5D 硅基算力工坊"></canvas>

          <!-- 克制专著图版微标（剧场收起时静默展示，展开时平滑淡出） -->
          <div class="stage-plate-meta" aria-hidden="true">
            <span class="plate-code">PLATE 01</span>
            <span class="plate-sep">·</span>
            <span>双层硅基工坊剖面 · ISO 2:1</span>
          </div>
          <div class="stage-floor-meta" id="stageFloorMeta" aria-hidden="true">
            <span class="floor-live-dot"></span>
            <span id="stageFloorText">2F 暖木挑台 · 东翼</span>
          </div>

          <!-- ======================================================================
               顶部按需触发式全息机制推演剧场（置于展台上方，皮衣黄与当前工位清晰显露于下方）
               ====================================================================== -->
          <section
            class="station-theater-dock"
            id="stationTheaterDock"
            aria-label="工位全息机制推演剧场"
            aria-hidden="true"
          >
            <div class="theater-shell">
              <!-- 左栏：1:1 零拉伸 860×236 全中文机制动态推演天幕 -->
              <div class="cinema-pane">
                <div class="cinema-topbar">
                  <div class="cinema-topbar-row1">
                    <div class="cinema-title-wrap">
                      <span class="cinema-tag" id="cinemaTag">全息推演 · 第 1 幕</span>
                      <span class="cinema-act-name" id="cinemaActName">第一幕 · 一句话怎样变成一张矩阵</span>
                    </div>
                    <div class="cinema-controls">
                      <button type="button" class="cinema-exp-btn hidden" id="cinemaExpBtn">⚡ 交互对比</button>
                      <span class="cinema-time-readout" id="cinemaTimeReadout">00.0s / 15.6s</span>
                      <button type="button" class="cinema-ctrl-btn" id="cinemaPauseBtn">⏸ 暂停</button>
                      <button type="button" class="cinema-close-btn" id="cinemaCloseBtn" title="收起剧场继续漫步 (Esc)">✕ 继续漫步</button>
                    </div>
                  </div>
                  <div class="cinema-phase-row" id="cinemaPhaseGroup"></div>
                </div>

                <div class="cinema-canvas-wrap">
                  <canvas id="skyCinemaCanvas" width="860" height="236"></canvas>
                </div>

                <div class="cinema-scrubber" id="cinemaScrubber" title="点击或拖动任意位置回放推演帧">
                  <div class="scrubber-track">
                    <div class="scrubber-fill" id="cinemaProgressBar"></div>
                    <span class="scrubber-tick" style="left: 33.33%"></span>
                    <span class="scrubber-tick" style="left: 66.66%"></span>
                    <span class="scrubber-head" id="cinemaScrubberHead"></span>
                  </div>
                </div>

                <div class="cinema-subtitle-bar">
                  <span class="sub-phase-badge" id="subPhaseBadge">【分镜 1/3】</span>
                  <span id="subText">正在加载机制推演…</span>
                </div>
              </div>

              <!-- 右栏：本幕主线章节精读导览（贯通全书 40 篇 PRIMARY_READING_PATH，无答题干扰） -->
              <aside class="chapter-pane">
                <div class="chapter-hdr">
                  <h2 id="buildingStopsTitle">分词与嵌入工坊 · 主线章节（共 4 篇）</h2>
                  <span class="act-order-badge" id="actOrderBadge">1 / 8 幕</span>
                </div>

                <div class="stops-chip-list" id="stopsChipList"></div>

                <div class="stop-detail-box">
                  <div class="stop-detail-top">
                    <span class="stop-detail-title" id="stopDetailTitle">第 01 篇</span>
                    <a class="wiki-jump-link" id="wikiJumpLink" href="#/wiki/request-overview" target="_blank" rel="noopener">阅读源码正文 ↗</a>
                  </div>
                  <div class="stop-insight" id="stopInsight"></div>
                  <div class="stop-question-hint" id="stopQuestionHint"></div>
                </div>

                <div class="chapter-footer-nav">
                  <button type="button" class="dock-nav-btn" id="dockPrevBtn">← 上一幕工位</button>
                  <button type="button" class="dock-nav-btn primary" id="dockNextBtn">漫步前往下一幕 →</button>
                </div>
              </aside>
            </div>
          </section>
        </div>

        <!-- 展台底部一体式操控与提示底栏（停靠于画布之外，不遮挡一寸建筑剖面） -->
        <footer class="stage-footer">
          <div class="stroll-status">
            <span class="prompt-dot" id="promptDot"></span>
            <span class="stroll-text" id="strollPromptText">当前位于二层东翼入口 · 走向任意工位感应圈（或点击左侧 1~8 幕）触发全息机制推演</span>
          </div>

          <div class="stage-footer-right">
            <div class="walk-hint-inline">
              <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 漫步</span>
              <span class="dot">·</span>
              <span>点击地面寻路</span>
              <span class="dot">·</span>
              <span><kbd>1</kbd>~<kbd>8</kbd> 切幕</span>
            </div>
            <div class="step-controls-row">
              <button type="button" class="step-nav-btn" id="prevActBtn" title="漫步前往上一幕工位">← 上一幕</button>
              <button type="button" class="step-nav-btn primary" id="nextActBtn" title="按 1→8 顺序漫步前往下一幕">前往第一幕：分词与嵌入 →</button>
            </div>
          </div>
        </footer>
      </section>

    </main>

  </div>`;

  var PJ = {};
  registerSpine40(PJ);
  registerCampusProps(PJ);
  registerCampusMap(PJ);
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

  var HERO_SKIN = {
    id: "jensen",
    label: "皮衣黄",
    src: assetBase + "jensen_iso8_sheet.png",
    cell: 96,
    drawSize: 78,
    footY: 70,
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
    keys: { up: false, down: false, left: false, right: false },
    cam: {
      w: 1440,
      h: 900,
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
    selectedStopId: "request-overview",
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
  var railRatioTextEl = shadow.getElementById("railRatioText");
  var railProgressFillEl = shadow.getElementById("railProgressFill");
  var headerFloorChipEl = shadow.getElementById("headerFloorChip");
  var minimapFloorTagEl = shadow.getElementById("minimapFloorTag");
  var stageFloorTextEl = shadow.getElementById("stageFloorText");
  var viewModeBtn = shadow.getElementById("viewModeBtn");
  var themeToggleBtn = shadow.getElementById("themeToggleBtn");

  var prevActBtn = shadow.getElementById("prevActBtn");
  var nextActBtn = shadow.getElementById("nextActBtn");
  var dockPrevBtn = shadow.getElementById("dockPrevBtn");
  var dockNextBtn = shadow.getElementById("dockNextBtn");

  var strollPromptTextEl = shadow.getElementById("strollPromptText");
  var stationTheaterDockEl = shadow.getElementById("stationTheaterDock");

  var cinemaTagEl = shadow.getElementById("cinemaTag");
  var cinemaActNameEl = shadow.getElementById("cinemaActName");
  var cinemaPhaseGroupEl = shadow.getElementById("cinemaPhaseGroup");
  var cinemaExpBtn = shadow.getElementById("cinemaExpBtn");
  var cinemaTimeReadoutEl = shadow.getElementById("cinemaTimeReadout");
  var cinemaPauseBtn = shadow.getElementById("cinemaPauseBtn");
  var cinemaCloseBtn = shadow.getElementById("cinemaCloseBtn");

  var cinemaScrubberEl = shadow.getElementById("cinemaScrubber");
  var cinemaProgressBarEl = shadow.getElementById("cinemaProgressBar");
  var cinemaScrubberHeadEl = shadow.getElementById("cinemaScrubberHead");
  var subPhaseBadgeEl = shadow.getElementById("subPhaseBadge");
  var subTextEl = shadow.getElementById("subText");

  var buildingStopsTitleEl = shadow.getElementById("buildingStopsTitle");
  var actOrderBadgeEl = shadow.getElementById("actOrderBadge");
  var stopsChipListEl = shadow.getElementById("stopsChipList");
  var stopDetailTitleEl = shadow.getElementById("stopDetailTitle");
  var wikiJumpLinkEl = shadow.getElementById("wikiJumpLink");
  var stopInsightEl = shadow.getElementById("stopInsight");
  var stopQuestionHintEl = shadow.getElementById("stopQuestionHint");

  var SHORT_ACT_LABELS = {
    1: "1 分词嵌入",
    2: "2 注意力MoE",
    3: "3 投影采样",
    4: "4 首词流式",
    5: "5 分页KV",
    6: "6 达芬奇核",
    7: "7 PD超算",
    8: "8 显存排障"
  };

  var navBtnElements = [];
  var cachedScrubberW = 740;
  var cachedDockBottom = 320;
  var minimapCssW = 220;
  var minimapCssH = 128;
  var lastPhaseDomKey = "";
  var lastTimeTick10 = -1;
  var lastPromptText = "";
  var lastFloorKey = "";
  var rafId = 0;

  // ==========================================================================
  // 装裱式建筑剖面展台镜头计算（微缩模型居中留白呼吸感 + 顶部剧场展开时无遮挡让位）
  // ==========================================================================
  function computeIdealCamera() {
    var vw = state.cam.w;
    var vh = state.cam.h;
    var b = CampusMap.DIORAMA_BOUNDS || {
      minX: 235, maxX: 1655, minY: 14, maxY: 984,
      width: 1420, height: 970, centerX: 945, centerY: 499
    };

    // 全览模式：完整容纳双层建筑剖面模型，并在四周留出 5%~6% 专著画廊呼吸留白
    var fitScale = Math.min((vw * 0.90) / b.width, (vh * 0.89) / b.height);
    var scale = state.viewMode === "follow" ? fitScale * 1.48 : fitScale;

    var ox, oy;
    if (state.viewMode === "follow") {
      var focusX = state.hero.x;
      var focusY = state.hero.y;
      if (state.cinemaOpen) {
        var activeZ = CampusMap.getZoneByAct(state.activeAct);
        if (activeZ) {
          focusX = (state.hero.x + activeZ.x) * 0.5;
          focusY = (state.hero.y + activeZ.y) * 0.5;
        }
      }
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

    // 当顶部全息剧场展开时，确保皮衣黄全身与当前激活工位（设备+铭牌）完整清晰地位于剧场下沿之下
    if (state.cinemaOpen) {
      var safeTop = cachedDockBottom + 20;
      var safeBottom = vh - 18;
      var invScale = 1 / Math.max(0.45, scale);
      var heroTopWorld = state.hero.y - (HERO_SKIN.footY + 10);
      var heroBottomWorld = state.hero.y + 30;
      var focusTopWorld = heroTopWorld;
      var focusBottomWorld = heroBottomWorld;

      var activeZone = CampusMap.getZoneByAct(state.activeAct);
      if (activeZone) {
        var labelPadWorld = 18 * invScale;
        var zoneTopWorld = activeZone.labelBelow
          ? (activeZone.y - 72)
          : Math.min(activeZone.labelY - labelPadWorld, activeZone.y - 72);
        var zoneBottomWorld = activeZone.labelBelow
          ? (activeZone.labelY + labelPadWorld)
          : (activeZone.y + 24);
        focusTopWorld = Math.min(heroTopWorld, zoneTopWorld);
        focusBottomWorld = Math.max(heroBottomWorld, zoneBottomWorld);
      }

      var focusTopScreen = oy + focusTopWorld * scale;
      var focusBottomScreen = oy + focusBottomWorld * scale;
      var availH = Math.max(120, safeBottom - safeTop);
      var focusH = (focusBottomWorld - focusTopWorld) * scale;

      if (focusTopScreen < safeTop) {
        var desiredTop = safeTop + Math.min(28, Math.max(0, (availH - focusH) * 0.26));
        oy += desiredTop - focusTopScreen;
        focusBottomScreen = oy + focusBottomWorld * scale;
        if (focusBottomScreen > safeBottom) {
          oy -= (focusBottomScreen - safeBottom);
        }
      } else if (focusBottomScreen > safeBottom) {
        oy -= (focusBottomScreen - safeBottom);
        focusTopScreen = oy + focusTopWorld * scale;
        if (focusTopScreen < safeTop) {
          oy += (safeTop - focusTopScreen);
        }
      }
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

  function measureDockBottom() {
    var dockH = stationTheaterDockEl.offsetHeight;
    if (dockH > 100) cachedDockBottom = stationTheaterDockEl.offsetTop + dockH;
  }

  function resizeCanvases() {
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
      measureDockBottom();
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

    var sRect = skyCanvas.getBoundingClientRect();
    var sw = sRect.width > 10 ? sRect.width : SKY_LOGICAL_W;
    var sh = sRect.height > 10 ? sRect.height : SKY_LOGICAL_H;
    skyCanvas.width = Math.round(sw * skyDpr);
    skyCanvas.height = Math.round(sh * skyDpr);

    var scrRect = cinemaScrubberEl.getBoundingClientRect();
    if (scrRect.width > 10) cachedScrubberW = scrRect.width;

    measureDockBottom();
  }

  window.addEventListener("resize", resizeCanvases);
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(resizeCanvases).observe(stageViewportEl || journeyShellEl);
    new ResizeObserver(measureDockBottom).observe(stationTheaterDockEl);
  }

  // ==========================================================================
  // 导航栏与剧场面板状态同步（只在状态切换时更新 DOM，绝不每帧抖动）
  // ==========================================================================
  var SEMANTIC_VAR_MAP = {
    token: "var(--c-token)",
    weight: "var(--c-weight)",
    kv: "var(--c-kv)",
    hccl: "var(--c-comm)",
    alert: "var(--accent)"
  };

  function initNavButtonsOnce() {
    actNavRailEl.innerHTML = "";
    navBtnElements = [];

    function appendGroup(labelLeft, labelRight, actsFilter) {
      var group = document.createElement("div");
      group.className = "rail-floor-group";

      var hdr = document.createElement("div");
      hdr.className = "rail-floor-label";
      hdr.innerHTML = "<span>" + labelLeft + "</span><span>" + labelRight + "</span>";
      group.appendChild(hdr);

      Spine40.ACTS_DATA.forEach(function (actObj) {
        if (!actsFilter(actObj.act)) return;
        var zone = CampusMap.getZoneByAct(actObj.act);
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "act-pill-btn";
        btn.title = actObj.act + " · " + (zone ? zone.name : actObj.buildingName);
        if (zone && SEMANTIC_VAR_MAP[zone.semantic]) {
          btn.style.setProperty("--sem-dot", SEMANTIC_VAR_MAP[zone.semantic]);
        }
        var numStr = actObj.act < 10 ? "0" + actObj.act : String(actObj.act);
        var label = zone ? zone.shortName : (SHORT_ACT_LABELS[actObj.act] || actObj.buildingName);
        btn.innerHTML =
          '<span class="act-btn-left">' +
            '<span class="status-dot"></span>' +
            '<span class="act-num-mono">' + numStr + "</span>" +
            '<span class="act-name-txt">' + label + "</span>" +
          "</span>" +
          '<span class="act-doc-count">' + actObj.stops.length + "篇</span>";
        btn.addEventListener("click", function () {
          navigateToAct(actObj.act);
        });
        group.appendChild(btn);
        navBtnElements.push({ act: actObj.act, el: btn });
      });

      actNavRailEl.appendChild(group);
    }

    appendGroup("2F · 暖木挑台", "1–3 幕", function (a) { return a <= 3; });

    var stairCue = document.createElement("div");
    stairCue.className = "rail-stair-cue";
    stairCue.textContent = "西侧阶梯下行";
    actNavRailEl.appendChild(stairCue);

    appendGroup("1F · 超算中庭与洁净机房", "4–8 幕", function (a) { return a >= 4; });
  }

  function syncHeaderAndNav() {
    var visitedCount = state.visitedActs.size;
    var visitedStops = 0;
    Spine40.ACTS_DATA.forEach(function (a) {
      if (state.visitedActs.has(a.act)) visitedStops += a.stops.length;
    });
    progressPillEl.textContent = visitedCount + " / 8 幕 · " + visitedStops + " / 40 篇";
    if (railRatioTextEl) railRatioTextEl.textContent = visitedCount + "/8";
    if (railProgressFillEl) railProgressFillEl.style.width = ((visitedCount / 8) * 100).toFixed(1) + "%";

    for (var i = 0; i < navBtnElements.length; i++) {
      var item = navBtnElements[i];
      item.el.classList.toggle("active", item.act === state.activeAct && state.cinemaOpen);
      item.el.classList.toggle("visited", state.visitedActs.has(item.act));
    }

    var prevAct = state.activeAct > 1 ? state.activeAct - 1 : 8;
    var nextAct = state.visitedActs.size === 0 ? 1 : (state.activeAct < 8 ? state.activeAct + 1 : 1);
    var nextZone = CampusMap.getZoneByAct(nextAct);

    prevActBtn.textContent = "← 第 " + prevAct + " 幕";
    nextActBtn.textContent =
      state.visitedActs.size === 0
        ? "前往第一幕：分词与嵌入 →"
        : (state.activeAct < 8
            ? "下一幕：" + (nextZone ? nextZone.shortName : "第 " + nextAct + " 幕") + " →"
            : "↻ 回到第一幕起点");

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
    cinemaTagEl.textContent = "全息推演 · 第 " + state.activeAct + " 幕";
    cinemaActNameEl.textContent = actData.actTitle;

    if (cinemaExpBtn) {
      var expText = skyMod.toggleLabel || skyMod.expLabel;
      if (expText) {
        cinemaExpBtn.textContent = "⚡ " + expText;
        cinemaExpBtn.classList.remove("hidden");
        cinemaExpBtn.classList.toggle("active", state.experimentAlt);
      } else {
        cinemaExpBtn.classList.add("hidden");
      }
    }

    cinemaPhaseGroupEl.innerHTML = "";
    skyMod.phases.forEach(function (ph, idx) {
      var pBtn = document.createElement("button");
      pBtn.type = "button";
      pBtn.className = "phase-pill" + (idx === 0 ? " active" : "");
      pBtn.textContent = (idx + 1) + ". " + ph.title;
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
      (zone ? zone.name : actData.buildingName) + " · 主线章节（" + actData.stops.length + " 篇）";
    actOrderBadgeEl.textContent = state.activeAct + " / 8 幕";

    var validStop = actData.stops.find(function (s) { return s.id === state.selectedStopId; });
    if (!validStop) {
      validStop = actData.stops[0];
      state.selectedStopId = validStop.id;
    }

    stopsChipListEl.innerHTML = "";
    actData.stops.forEach(function (st) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "stop-chip" + (st.id === state.selectedStopId ? " active" : "");
      var idxVal = st.num || st.index || 1;
      var numStr = idxVal < 10 ? "0" + idxVal : String(idxVal);
      var shortLabel = st.shortTitle || String(st.title || "").split("：")[0];
      chip.innerHTML = '<span class="idx-pill">' + numStr + "</span><span>" + shortLabel + "</span>";
      chip.addEventListener("click", function () {
        state.selectedStopId = st.id;
        syncStopDetailCard(st);
        Array.from(stopsChipListEl.children).forEach(function (c, idx) {
          c.classList.toggle("active", actData.stops[idx].id === st.id);
        });
      });
      stopsChipListEl.appendChild(chip);
    });

    syncStopDetailCard(validStop);
  }

  function syncStopDetailCard(st) {
    var idxVal = st.num || st.index || 1;
    var numStr = idxVal < 10 ? "0" + idxVal : String(idxVal);
    stopDetailTitleEl.textContent = "第 " + numStr + " 篇 · " + st.title;
    wikiJumpLinkEl.href = "#/wiki/" + st.id;
    wikiJumpLinkEl.dataset.wikiId = st.id;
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
    }
    var curPh = skyMod.phases[phaseIdx];
    subPhaseBadgeEl.textContent =
      "【分镜 " + (phaseIdx + 1) + "/" + skyMod.phases.length + " · " + curPh.title + "】";
    subTextEl.textContent = curPh.subtitle;
    measureDockBottom();
  }

  function openStationTheater(actNum) {
    var actChanged = state.activeAct !== actNum;
    state.activeAct = actNum;
    state.cinemaOpen = true;
    state.dismissedAct = null;
    state.cinemaPaused = false;
    cinemaPauseBtn.textContent = "⏸ 暂停";

    if (!state.visitedActs.has(actNum)) {
      state.visitedActs.add(actNum);
      saveVisitedActs();
    }

    var actData = Spine40.getActByNumber(actNum);
    if (actData && actData.stops.length > 0 && (actChanged || !state.selectedStopId)) {
      state.selectedStopId = actData.stops[0].id;
      state.cinemaTime = 0;
      state.experimentAlt = false;
    }

    var activeZone = CampusMap.getZoneByAct(actNum);
    if (activeZone) {
      updateStrollPrompt("正在推演：" + activeZone.actLabel + " · " + activeZone.name + "（按 Esc 或点击空白地面继续漫步）");
    }

    journeyShellEl.classList.add("theater-open");
    stationTheaterDockEl.setAttribute("aria-hidden", "false");
    syncHeaderAndNav();
    syncCinemaHeader();
    syncWorkbench();

    // 在测量剧场下沿前立即同步当前分镜字幕（避免 1 行/2 行字幕切换导致高度少算 ~17px）
    var skyMod = getSkyModule(actNum);
    if (skyMod && skyMod.phases && skyMod.phases.length > 0) {
      var totalDur = skyMod.phases.length * state.PHASE_DURATION;
      var localT = Math.max(0, Math.min(totalDur - 0.001, state.cinemaTime));
      var phaseIdx = Math.min(skyMod.phases.length - 1, Math.floor(localT / state.PHASE_DURATION));
      syncCinemaPhaseDom(actNum, phaseIdx, skyMod);
    }

    // 浮层展开后立即更新 scrubber 宽度与剧场下沿高度，并预计算目标镜头
    var scrRect = cinemaScrubberEl.getBoundingClientRect();
    if (scrRect.width > 10) cachedScrubberW = scrRect.width;
    measureDockBottom();
    computeIdealCamera();
  }

  function closeStationTheater(rememberDismiss) {
    if (!state.cinemaOpen) return;
    state.cinemaOpen = false;
    if (rememberDismiss) {
      state.dismissedAct = state.activeAct;
    }
    journeyShellEl.classList.remove("theater-open");
    stationTheaterDockEl.setAttribute("aria-hidden", "true");
    syncHeaderAndNav();
  }

  function navigateToAct(actNum) {
    var zone = CampusMap.getZoneByAct(actNum);
    if (!zone) return;

    var dist = Math.hypot(zone.watchX - state.hero.x, zone.watchY - state.hero.y);
    if (dist < 22) {
      state.waypoints = [];
      state.pendingActArrival = null;
      openStationTheater(actNum);
      return;
    }

    // 漫步途中先平滑收起旧剧场，让玩家完整欣赏皮衣黄沿真实走廊与楼梯走到目标工位
    closeStationTheater(false);
    state.dismissedAct = null;
    state.pendingActArrival = actNum;
    var path = CampusMap.findPath(state.hero.x, state.hero.y, zone.watchX, zone.watchY);
    state.waypoints = path && path.length > 0 ? path : [{ x: zone.watchX, y: zone.watchY }];
    updateStrollPrompt("皮衣黄正在前往" + zone.actLabel + " · " + zone.name + "…");
  }

  function teleportToAct(actNum) {
    var zone = CampusMap.getZoneByAct(actNum);
    if (!zone) return;
    state.waypoints = [];
    state.pendingActArrival = null;
    state.hero.x = zone.watchX;
    state.hero.y = zone.watchY;
    state.hero.moving = false;
    state.hero.dirRow = 1;
    openStationTheater(actNum);
    snapCameraImmediate();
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

  prevActBtn.addEventListener("click", goPrevAct);
  nextActBtn.addEventListener("click", goNextAct);
  dockPrevBtn.addEventListener("click", goPrevAct);
  dockNextBtn.addEventListener("click", goNextAct);

  cinemaCloseBtn.addEventListener("click", function () {
    closeStationTheater(true);
  });

  cinemaPauseBtn.addEventListener("click", function () {
    state.cinemaPaused = !state.cinemaPaused;
    cinemaPauseBtn.textContent = state.cinemaPaused ? "▶ 播放" : "⏸ 暂停";
  });

  function seekFromPointerEvent(e) {
    var skyMod = getSkyModule(state.activeAct);
    if (!skyMod) return;
    var rect = cinemaScrubberEl.getBoundingClientRect();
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

  if (cinemaExpBtn) {
    cinemaExpBtn.addEventListener("click", function () {
      state.experimentAlt = !state.experimentAlt;
      cinemaExpBtn.classList.toggle("active", state.experimentAlt);
    });
  }

  viewModeBtn.addEventListener("click", function () {
    state.viewMode = state.viewMode === "overview" ? "follow" : "overview";
    viewModeBtn.textContent = state.viewMode === "overview" ? "◎ 全览" : "⌖ 近景跟随";
  });

  themeToggleBtn.addEventListener("click", function () {
    state.theme = state.theme === "porcelain" ? "basalt" : "porcelain";
    if (state.theme === "basalt") {
      journeyShellEl.setAttribute("data-theme", "basalt");
      themeToggleBtn.textContent = "☾ 玄武岩夜";
    } else {
      journeyShellEl.removeAttribute("data-theme");
      themeToggleBtn.textContent = "☀ 宣纸暖阳";
    }
  });

  function findHitZone(wx, wy) {
    var invScale = 1 / Math.max(0.55, state.cam.scale || 1);
    var labelRx = 64 * invScale;
    var labelRy = 16 * invScale;
    for (var i = 0; i < CampusMap.ZONES.length; i++) {
      var z = CampusMap.ZONES[i];
      if (Math.abs(wx - z.labelX) < labelRx && Math.abs(wy - z.labelY) < labelRy) return z;
      if (Math.hypot(wx - z.watchX, wy - z.watchY) < 52) return z;
      if (Math.hypot(wx - z.x, wy - z.y) < 62) return z;
    }
    return null;
  }

  worldCanvas.addEventListener("mousemove", function (e) {
    var rect = worldCanvas.getBoundingClientRect();
    var wpt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    var hit = findHitZone(wpt.x, wpt.y);
    state.hoverAct = hit ? hit.act : null;
  });

  worldCanvas.addEventListener("mouseleave", function () {
    state.hoverAct = null;
  });

  worldCanvas.addEventListener("click", function (e) {
    var rect = worldCanvas.getBoundingClientRect();
    var sx = e.clientX - rect.left;
    var sy = e.clientY - rect.top;

    var wpt = screenToWorld(sx, sy);
    var hitZone = findHitZone(wpt.x, wpt.y);
    if (hitZone) {
      navigateToAct(hitZone.act);
      return;
    }

    // 点击普通走廊地面：关闭当前剧场并漫步过去
    closeStationTheater(false);
    state.pendingActArrival = null;
    var path = CampusMap.findPath(state.hero.x, state.hero.y, wpt.x, wpt.y);
    if (path && path.length > 0) {
      state.waypoints = path;
    }
  });

  // 左侧停靠式建筑蓝图小地图点击寻路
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
        closeStationTheater(false);
        state.pendingActArrival = null;
        state.waypoints = CampusMap.findPath(state.hero.x, state.hero.y, wpt.x, wpt.y);
      }
    });
  }

  addWinListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var activeEl = document.activeElement;
    if (activeEl && activeEl !== host && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT" || activeEl.isContentEditable)) return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
    var k = e.key;
    if (k === "w" || k === "W" || k === "ArrowUp") {
      state.keys.up = true; state.waypoints = []; state.pendingActArrival = null; e.preventDefault();
    } else if (k === "s" || k === "S" || k === "ArrowDown") {
      state.keys.down = true; state.waypoints = []; state.pendingActArrival = null; e.preventDefault();
    } else if (k === "a" || k === "A" || k === "ArrowLeft") {
      state.keys.left = true; state.waypoints = []; state.pendingActArrival = null; e.preventDefault();
    } else if (k === "d" || k === "D" || k === "ArrowRight") {
      state.keys.right = true; state.waypoints = []; state.pendingActArrival = null; e.preventDefault();
    } else if (k >= "1" && k <= "8") {
      navigateToAct(Number(k));
    } else if (k === "Escape") {
      closeStationTheater(true);
    } else if (k === "e" || k === "E") {
      if (state.nearbyPromptAct && !state.cinemaOpen) {
        openStationTheater(state.nearbyPromptAct);
      }
    } else if (k === " " && state.cinemaOpen) {
      state.cinemaPaused = !state.cinemaPaused;
      cinemaPauseBtn.textContent = state.cinemaPaused ? "▶ 播放" : "⏸ 暂停";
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

    var dirRow = !state.hero.moving
      ? ((state.hero.dirRow >= 5) ? 7 : 1)
      : (state.hero.dirRow % 8);

    if (heroImg && heroImg.complete && heroImg.naturalWidth > 0) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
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

    // 紧贴脚下的克制微铭牌：皮衣黄（在全览缩放下依然清晰锐利）
    ctx.font = '700 12px "Noto Sans SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = state.theme === "basalt" ? "rgba(18, 22, 32, 0.90)" : "rgba(252, 251, 249, 0.94)";
    ctx.strokeStyle = state.theme === "basalt" ? "rgba(255, 255, 255, 0.20)" : "rgba(17, 19, 21, 0.18)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(hx - 23, hy + 6, 46, 17, 4);
    else ctx.rect(hx - 23, hy + 6, 46, 17);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = PALETTES[state.theme].ink;
    ctx.fillText("皮衣黄", hx, hy + 14.5);
    ctx.restore();
  }

  var reusableStateInfo = {
    activeAct: 1,
    hoverAct: null,
    cinemaOpen: false,
    nearbyPromptAct: null,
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

    var manualSpeed = 132;
    var basePathSpeed = 178;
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

      // 寻路抵达指定工位：立即展开该幕全息机制推演剧场
      if (!moving && state.pendingActArrival) {
        var arrivedAct = state.pendingActArrival;
        state.pendingActArrival = null;
        openStationTheater(arrivedAct);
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
    var distToNearest = nearest ? Math.hypot(state.hero.x - nearest.watchX, state.hero.y - nearest.watchY) : Infinity;

    // 若已远离之前手动关闭的工位，清除屏蔽标记
    if (state.dismissedAct !== null) {
      var disZone = CampusMap.getZoneByAct(state.dismissedAct);
      if (disZone && Math.hypot(state.hero.x - disZone.watchX, state.hero.y - disZone.watchY) > 105) {
        state.dismissedAct = null;
      }
    }

    if (state.cinemaOpen) {
      var openZone = CampusMap.getZoneByAct(state.activeAct);
      var distFromOpen = openZone ? Math.hypot(state.hero.x - openZone.watchX, state.hero.y - openZone.watchY) : Infinity;
      if (distFromOpen > 105) {
        closeStationTheater(false);
      }
      state.nearbyPromptAct = null;
      state.dwellTimer = 0;
    } else if (state.waypoints.length === 0 && nearest && distToNearest < 52) {
      state.nearbyPromptAct = nearest.act;
      if (state.dismissedAct === nearest.act) {
        updateStrollPrompt("已停留在" + nearest.actLabel + " · " + nearest.shortName + "（按 E 或点击重播推演）");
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
        updateStrollPrompt("进入感应区：" + nearest.actLabel + " · " + nearest.name + "（停步即播放机制推演）");
      }
    } else {
      state.nearbyPromptAct = null;
      state.dwellAct = null;
      state.dwellTimer = 0;
      if (state.waypoints.length === 0) {
        if (nearest && distToNearest < 140) {
          updateStrollPrompt("前方：" + nearest.actLabel + " · " + nearest.name + "（走近感应圈自动触发机制推演）");
        } else {
          updateStrollPrompt("自由漫步硅基算力工坊 · 走向任意工位感应圈（或点击上方 1~8 幕）播放全息推演");
        }
      }
    }

    // 与顶部剧场展开节奏同步的平滑镜头插值（剧场下放让位使用高响应阻尼，与 CSS 0.24s ease-out 同步，杜绝瞬时裁头）
    computeIdealCamera();
    var camDt = Math.max(dt, rawDt);
    var camLerp = 1 - Math.exp(-camDt * 7.5);
    var offsetYLerp = camLerp;
    if (state.cinemaOpen && state.cam.targetOffsetY > state.cam.offsetY + 0.5) {
      offsetYLerp = 1 - Math.exp(-camDt * 26);
    } else if (!state.cinemaOpen && state.cam.offsetY > state.cam.targetOffsetY + 0.5) {
      offsetYLerp = 1 - Math.exp(-camDt * 12);
    }
    state.cam.scale += (state.cam.targetScale - state.cam.scale) * camLerp;
    state.cam.offsetX += (state.cam.targetOffsetX - state.cam.offsetX) * camLerp;
    state.cam.offsetY += (state.cam.targetOffsetY - state.cam.offsetY) * offsetYLerp;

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
      state.activeAct,
      state.cinemaOpen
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

    reusableStateInfo.activeAct = state.activeAct;
    reusableStateInfo.hoverAct = state.hoverAct;
    reusableStateInfo.cinemaOpen = state.cinemaOpen;
    reusableStateInfo.nearbyPromptAct = state.nearbyPromptAct;
    reusableStateInfo.heroPos = state.hero;
    CampusMap.drawWorldPropsAndBuildings(
      worldCtx,
      state.cam,
      state.theme,
      t,
      reusableStateInfo,
      drawHeroSprite
    );

    // 同步页眉/展台/小地图的实时楼层指示（仅楼层变更时更新 DOM，零每帧开销）
    var curFloor = CampusMap.getFloorAtPoint(state.hero.x, state.hero.y);
    var floorKey = curFloor + ":" + (nearest ? nearest.act : 0);
    if (floorKey !== lastFloorKey) {
      lastFloorKey = floorKey;
      var chipLabel = curFloor === "upper" ? "2F 挑台" : (curFloor === "stairs" ? "西侧阶梯" : "1F 中庭");
      var mmTag = curFloor === "upper" ? "2F" : (curFloor === "stairs" ? "STAIR" : "1F");
      var stageLabel = curFloor === "upper"
        ? "2F 暖木挑台 · " + (nearest && nearest.floor === "upper" ? nearest.shortName : "巡礼廊道")
        : (curFloor === "stairs"
          ? "西侧 12 级阶梯 · 2F ↔ 1F"
          : "1F 超算中庭 · " + (nearest && nearest.floor === "lower" ? nearest.shortName : "洁净机房"));
      if (headerFloorChipEl) headerFloorChipEl.textContent = chipLabel;
      if (minimapFloorTagEl) minimapFloorTagEl.textContent = mmTag;
      if (stageFloorTextEl) stageFloorTextEl.textContent = stageLabel;
    }

    worldCtx.restore();

    // 绘制左侧停靠式建筑平面蓝图小地图（不再遮挡 2.5D 主展台画布）
    if (minimapCtx && minimapCanvas && minimapCssW > 10 && minimapCssH > 10) {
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

    // 性能优化核心：仅当剧场展开时逐帧绘制全息机制天幕（收起时 0% 渲染开销）
    if (state.cinemaOpen) {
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
        skyCtx.fillStyle = PALETTES[state.theme].elevated;
        skyCtx.fillRect(0, 0, SKY_LOGICAL_W, SKY_LOGICAL_H);
        skyMod.render(
          skyCtx,
          reusableSkyStageBox,
          phaseIdx,
          phaseProgress,
          t,
          state.theme,
          PALETTES[state.theme],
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
          cinemaTimeReadoutEl.textContent =
            (localT < 10 ? "0" : "") + localT.toFixed(1) + "s / " + totalDur.toFixed(1) + "s";
        }

        syncCinemaPhaseDom(state.activeAct, phaseIdx, skyMod);
      }
    }

    rafId = requestAnimationFrame(tick);
  }

  // ==========================================================================
  // 启动初始化（首屏 100% 干净全屏展示工坊，等玩家走近工位或点击再展开推演）
  // ==========================================================================
  initNavButtonsOnce();
  resizeCanvases();
  syncHeaderAndNav();
  if (wikiJumpLinkEl) {
    wikiJumpLinkEl.addEventListener("click", function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
      var targetId = wikiJumpLinkEl.dataset.wikiId;
      if (targetId && typeof opts.onNavigate === "function") {
        e.preventDefault();
        opts.onNavigate("/wiki/" + targetId);
      }
    });
  }

  function applyTheme(nextTheme) {
    var normalized = nextTheme === "basalt" || nextTheme === "dark" ? "basalt" : "porcelain";
    state.theme = normalized;
    if (normalized === "basalt") {
      journeyShellEl.setAttribute("data-theme", "basalt");
      if (themeToggleBtn) themeToggleBtn.textContent = "☾ 玄武岩夜";
    } else {
      journeyShellEl.removeAttribute("data-theme");
      if (themeToggleBtn) themeToggleBtn.textContent = "☀ 宣纸暖阳";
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
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      for (var i = 0; i < winCleanups.length; i++) winCleanups[i]();
      for (var j = 0; j < docCleanups.length; j++) docCleanups[j]();
      winCleanups.length = 0;
      docCleanups.length = 0;
      shadow.innerHTML = "";
    },
  };

}
