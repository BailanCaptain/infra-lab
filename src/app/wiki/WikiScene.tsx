import { ArrowRight, Maximize2, Minimize2, PanelRight, Pause, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router";
import { CollectiveReadout } from "./CollectiveReadout";
import { CPReadout } from "./CPReadout";
import { useOptionalDockStage } from "./dockStageContext";
import { InferenceReadout } from "./InferenceReadout";
import { RequestReadout } from "./RequestReadout";
import { SPReadout } from "./SPReadout";
import { StableSceneText } from "./StableSceneContent";
import { collectiveFrame, collectiveSeconds, collectiveTeaching } from "./scene-collective";
import { SWIGLU_SECONDS, swigluTimeline } from "./scene-compute-data";
import {
  acquireCanvasSlot,
  cancelCanvasSlotReservation,
  clearFrozenSnapshot,
  releaseCanvasSlot,
  reserveCanvasSlot,
  setCanvasSlotPinned,
  touchCanvasSlot,
} from "./scene-engine/canvasSlotPool";
import { createFrameFuse, type GpuTier, probeGpuTier } from "./scene-engine/gpuFuse";
import { type SceneLessonId, sceneAnchorIds } from "./scene-ids";
import { inferenceFrame, inferenceLesson, inferenceTeaching } from "./scene-inference";
import { SCENE_LESSONS } from "./scene-lessons";
import {
  cpReadFrame,
  dcpMergeFrame,
  MECHANISM_GUIDES,
  MECHANISM_READING_KEYS,
  mechanismChapters,
  mechanismCue,
  mechanismFrame,
  mechanismSeconds,
  mechanismTeaching,
  spNormalization,
  spProjection,
} from "./scene-parallel-mechanisms";
import {
  DP_KIND,
  DP_PRESET_ORDER,
  DP_PRESETS,
  type DpExperiment,
  type DpPresetId,
  strategyCue,
  strategySemanticKey,
  strategyTeaching,
  TP_DEFAULT_FOCUS_CELL,
  TP_KIND,
  type TpCellSelection,
  tpCellContribution,
} from "./scene-parallel-strategy";
import { clipPosition, phaseAt } from "./scene-playback";
import {
  REQUEST_JOURNEY_SECONDS,
  REQUEST_JOURNEY_STARTS,
  REQUEST_SECONDS,
  requestJourneyPosition,
  requestState,
} from "./scene-request-data";
import { RESIDUAL_SECONDS, residualMotion } from "./scene-residual-data";
import { modelTeaching, requestTeaching, spatialTeaching } from "./scene-teaching";
import { isScene2DResolved, type Scene2DPlaybackHandle, Scene2DRouter } from "./scenes-2d/Scene2DRouter";
import {
  compute2DCanvasDataset,
  isMigrated2DScene,
  type Scene2DCanvasDataset,
} from "./scenes-2d/scene2dMath";
import {
  compute2DInferenceTeaching,
  compute2DMechanismCue,
  compute2DMechanismReference,
  compute2DMechanismTeaching,
} from "./scenes-2d/scene2dNarrative";
import { DEFAULT_SCENE_2D_STATE, type Scene2DLabState } from "./scenes-2d/scene2dState";
import { compute2DSemanticKey } from "./scenes-2d/semanticKey";
import "./WikiScene.css";
import "./WikiRequestScene.css";
import "./WikiInferenceScene.css";
import "./WikiCollectiveScene.css";

const IS_APPLE_PLATFORM =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const DOCK_SHORTCUT_LABEL = IS_APPLE_PLATFORM ? "⌘\\" : "Ctrl \\";
let nextSceneMountSeq = 0;

type View = {
  update(step: number): void;
  animate(progress: number): void;
  reset(): void;
  dispose(): void;
  setGpuTier?: (tier: GpuTier) => void;
  setTpFocus?: (cell: TpCellSelection) => void;
  setDpExperiment?: (exp: DpExperiment) => void;
};

export function dockedStubLabel(is2D: boolean): string {
  return is2D ? "交互机制实验台已在右侧分屏运行" : "交互 3D 实验台已在右侧分屏运行";
}

export function shouldProbeWebGLFuse(is2D: boolean): boolean {
  return !is2D;
}

export function sync2DHostDatasetDom(hostEl: HTMLDivElement | null, data: Scene2DCanvasDataset): void {
  if (!hostEl) return;
  const ds = hostEl.dataset;
  ds.step = data.step;
  ds.phase = data.phase;
  ds.progress = data.progress;
  ds.result = data.result;
  if (data.mechanism !== undefined) ds.mechanism = data.mechanism;
  else delete ds.mechanism;
  if (data.arrived !== undefined) ds.arrived = data.arrived;
  else delete ds.arrived;
  if (data.applied !== undefined) ds.applied = data.applied;
  else delete ds.applied;
  if (data.landed !== undefined) ds.landed = data.landed;
  else delete ds.landed;
}

export function WikiScene({ id, section }: { id: SceneLessonId; section?: number | undefined }) {
  const lesson = SCENE_LESSONS[id];
  const route = useLocation();
  const journey = id === "token-flow" && section === undefined;
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const position = useRef(0);
  const mechanism = id === "parallel-mechanism";
  const inference = id === "inference-mechanism";
  const cache = inference && section === 1;
  const collective = id === "collective-communication";
  const [mode, setMode] = useState(section ?? 0);
  const fixedStep = section ?? mode;
  const [tpFocus, setTpFocus] = useState<TpCellSelection>(TP_DEFAULT_FOCUS_CELL);
  const tpFocusRef = useRef(tpFocus);
  tpFocusRef.current = tpFocus;
  const [dpPresetId, setDpPresetId] = useState<DpPresetId>("A");
  const dpExperiment = DP_PRESETS[dpPresetId];
  const dpExperimentRef = useRef(dpExperiment);
  dpExperimentRef.current = dpExperiment;
  const spatial = id === "model-compute" && section === 2;
  const residual = id === "model-compute" && (section === 0 || section === 3);
  const is2D = isMigrated2DScene(id, section);
  const [labState, setLabState] = useState<Scene2DLabState>(DEFAULT_SCENE_2D_STATE);
  const labStateRef = useRef(labState);
  labStateRef.current = labState;
  const scene2DRef = useRef<Scene2DPlaybackHandle | null>(null);
  const patchLabState = useCallback(
    (patch: Partial<Scene2DLabState>) => setLabState((prev) => ({ ...prev, ...patch })),
    [],
  );
  const total = collective
    ? collectiveSeconds(fixedStep)
    : inference
      ? inferenceLesson(fixedStep).seconds
      : journey
        ? REQUEST_JOURNEY_SECONDS
        : mechanism
          ? mechanismSeconds(fixedStep)
          : spatial
            ? SWIGLU_SECONDS
            : residual
              ? RESIDUAL_SECONDS
              : REQUEST_SECONDS;
  const playback = journey ? requestJourneyPosition(time) : clipPosition(time, fixedStep, total);
  const { step, progress } = playback;
  const [status, setStatus] = useState(() =>
    is2D ? (isScene2DResolved(id, fixedStep) ? "ready" : "loading") : "waiting",
  );
  const handleScene2DReady = useCallback(() => {
    setStatus("ready");
  }, []);
  const handleScene2DError = useCallback(() => {
    setPlaying(false);
    setStatus("error");
  }, []);
  const [attempt, setAttempt] = useState(0);
  const [reloadModule, setReloadModule] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const expandedRef = useRef(false);
  expandedRef.current = expanded;
  const anchor = `scene-${id}${section === undefined ? "" : `-${section}`}`;
  const dockStage = useOptionalDockStage();
  const registerDockTarget = dockStage?.registerTarget;
  const dockTitle = section === undefined ? lesson.title : (lesson.steps[section]?.title ?? lesson.title);
  useEffect(() => {
    if (!registerDockTarget) return;
    return registerDockTarget({ id: anchor, kind: "scene", title: dockTitle, media: is2D ? "2d" : "webgl" });
  }, [registerDockTarget, anchor, dockTitle, is2D]);
  const isDockedHere = Boolean(
    dockStage?.docked && dockStage.activeTargetId === anchor && dockStage.stageHost,
  );
  const workbench = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const hostDetachCleanupRef = useRef<((detachingEl: HTMLDivElement) => void) | null>(null);
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null);
  const bindHost = useCallback((node: HTMLDivElement | null) => {
    const prev = host.current;
    if (prev && prev !== node) {
      hostDetachCleanupRef.current?.(prev);
    }
    host.current = node;
    setHostEl(node);
  }, []);
  const prevIdentityRef = useRef(`${id}:${section ?? "all"}`);
  useEffect(() => {
    const identity = `${id}:${section ?? "all"}`;
    if (prevIdentityRef.current === identity) return;
    prevIdentityRef.current = identity;
    setPlaying(false);
    setMode(section ?? 0);
    position.current = 0;
    semanticKeyRef.current = "";
    setTime(0);
    setLabState(DEFAULT_SCENE_2D_STATE);
    setStatus(is2D ? (isScene2DResolved(id, section ?? 0) ? "ready" : "loading") : "waiting");
  }, [id, section, is2D]);
  const readingHost = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<HTMLInputElement>(null);
  const timeTextRef = useRef<HTMLSpanElement>(null);
  const view = useRef<View | null>(null);
  const wakeMountRef = useRef<(() => void) | null>(null);
  const semanticKeyRef = useRef("");
  const mountSeqRef = useRef<number | null>(null);
  if (mountSeqRef.current === null) {
    mountSeqRef.current = ++nextSceneMountSeq;
  }
  const slotIdRef = useRef(`${id}:${section ?? "all"}:${mountSeqRef.current}`);
  slotIdRef.current = `${id}:${section ?? "all"}:${mountSeqRef.current}`;
  useEffect(() => {
    setCanvasSlotPinned(slotIdRef.current, expanded);
    if (!expanded) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const figure = workbench.current?.closest("figure");
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = overflow;
      figure?.style.removeProperty("min-height");
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [expanded]);
  const latest = useRef({ fixedStep, total });
  latest.current = { fixedStep, total };
  const locate = (seconds: number) => {
    return journey
      ? requestJourneyPosition(seconds)
      : clipPosition(seconds, latest.current.fixedStep, latest.current.total);
  };
  const computeSemanticKey = (nextStep: number, nextProgress: number) => {
    if (is2D) {
      return compute2DSemanticKey(id, nextStep, nextProgress, labStateRef.current);
    }
    if (mechanism && nextStep >= 2 && nextStep <= 3) {
      // The read cursor stops moving before the two DCP contributions are merged.
      if (nextStep === 3) {
        const merge = dcpMergeFrame(nextProgress);
        if (merge.enabled) return `merge:${merge.landed === 1}:${merge.weighted}:${merge.complete}`;
      }
      return [0, 1]
        .map((card) => {
          const read = cpReadFrame(nextStep, nextProgress, card);
          return `${read.phase}:${read.position}:${read.consumed}:${read.scored}:${read.weighted}`;
        })
        .join("|");
    }
    if (collective) {
      const f = collectiveFrame(nextStep, nextProgress);
      return `${f.action}:${f.arrived}:${f.applied}`;
    }
    if (inference) {
      const f = inferenceFrame(nextStep, nextProgress);
      return `${f.phase}:${f.landed}:${f.settled}:${Math.floor(f.local * 8)}`;
    }
    if (mechanism && nextStep === 1) {
      const norm = spNormalization(nextProgress);
      const projection = spProjection(nextProgress);
      return `${mechanismFrame(1, nextProgress).phase}:${norm.rows[0]}:${norm.landed === 1}:${norm.divided === 1}:${projection.row}`;
    }
    if (spatial) {
      const calculation = swigluTimeline(nextProgress);
      return `${calculation.phase}:${calculation.active}:${calculation.made}:${calculation.added}`;
    }
    if (id === "token-flow") {
      const req = requestState(nextStep, nextProgress);
      return [
        req.section,
        req.phase,
        req.handoff.phase,
        req.work === 1,
        req.stream?.done,
        req.stream?.generation?.layers,
        req.stream?.generation?.checked,
      ].join(":");
    }
    if (mechanism && nextStep >= TP_KIND) {
      return strategySemanticKey(nextStep, nextProgress, {
        tpFocus: tpFocusRef.current,
        dpExperiment: dpExperimentRef.current,
      });
    }
    if (residual) {
      const mt = modelTeaching(nextStep, nextProgress);
      return `${nextStep}:${residualMotion(nextStep, nextProgress).phase}|${mt.title}|${mt.equation}`;
    }
    return `${nextStep}:${phaseAt(nextProgress)}`;
  };
  const syncScrubberDom = (nextTime: number, nextStep: number, nextProgress: number) => {
    if (rangeRef.current) {
      rangeRef.current.value = String(nextTime);
      const label = lesson.steps[nextStep]?.label ?? "";
      rangeRef.current.setAttribute("aria-valuetext", `${label}，${Math.round(nextProgress * 100)}%`);
    }
    if (timeTextRef.current) {
      timeTextRef.current.textContent = `${Math.floor(nextTime)} / ${latest.current.total}s`;
    }
  };
  const sync2DFrameDom = (nextStep: number, nextProgress: number) => {
    scene2DRef.current?.updateContinuous(nextProgress);
    const lab = labStateRef.current;
    sync2DHostDatasetDom(
      host.current,
      compute2DCanvasDataset(id, nextStep, nextProgress, lab.attnQ0, {
        pcpMode: lab.pcpMode,
        pdArchMode: lab.pdArchMode,
        offloadHoldBarrier: lab.offloadHoldBarrier,
      }),
    );
  };
  const seek = (seconds: number, forceCommit = false) => {
    const next = locate(seconds);
    position.current = next.time;
    syncScrubberDom(next.time, next.step, next.progress);
    if (is2D) {
      sync2DFrameDom(next.step, next.progress);
    } else {
      touchCanvasSlot(slotIdRef.current);
      if (!view.current) wakeMountRef.current?.();
      view.current?.update(next.step);
      view.current?.animate(next.progress);
    }
    const nextKey = computeSemanticKey(next.step, next.progress);
    const hitBoundary = next.time === 0 || next.time === latest.current.total;
    if (forceCommit || hitBoundary || nextKey !== semanticKeyRef.current) {
      semanticKeyRef.current = nextKey;
      setTime(next.time);
    }
    if (next.time === latest.current.total) setPlaying(false);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: seek on navigation, not on every playback frame.
  useEffect(() => {
    if (!journey) return;
    const match = /^#scene-token-flow(?:-([0-3]))?$/.exec(route.hash);
    if (!match) return;
    const address = window.location.href;
    const openChapter = () => {
      seek(REQUEST_JOURNEY_STARTS[Number(match[1] ?? 0)]!, true);
      setPlaying(false);
    };
    openChapter();
    // Reopening the current fragment emits popstate without changing the router's hash.
    const reopen = () => {
      if (window.location.href === address) openChapter();
    };
    window.addEventListener("popstate", reopen);
    return () => window.removeEventListener("popstate", reopen);
  }, [route, journey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt & isDockedHere remount WebGL cleanly across inline/docked portal hosts.
  useLayoutEffect(() => {
    if (is2D) {
      if (isScene2DResolved(id, fixedStep)) setStatus("ready");
      return;
    }
    const element = host.current;
    if (!element) return;
    let effectDisposed = false;
    let disposing = false;
    let mounted = false;
    let mountAbort: AbortController | null = null;
    let activeView: View | null = null;
    const lost = (event: Event) => {
      if (disposing || effectDisposed || !activeView) return;
      if (event.target instanceof Node && !element.contains(event.target)) return;
      event.preventDefault();
      setStatus("error");
    };
    element.addEventListener("webglcontextlost", lost, true);
    const slotId = slotIdRef.current;
    const teardown = (resetStatus: boolean, releasePool = true, preserveSnapshot = false) => {
      cancelCanvasSlotReservation(slotId);
      if (!mounted && !mountAbort && !activeView) {
        if (releasePool && !preserveSnapshot) {
          releaseCanvasSlot(slotId, false);
        }
        if (!preserveSnapshot) clearFrozenSnapshot(element);
        return;
      }
      disposing = true;
      mounted = false;
      mountAbort?.abort();
      mountAbort = null;
      const previous = activeView;
      activeView = null;
      view.current = null;
      const finishDispose = () => {
        try {
          previous?.dispose();
        } finally {
          disposing = false;
        }
        if (resetStatus && !effectDisposed) {
          setStatus((current) => (current === "error" ? current : "waiting"));
        }
      };
      if (releasePool) {
        releaseCanvasSlot(slotId, preserveSnapshot, finishDispose);
      } else {
        finishDispose();
      }
    };
    const startMount = () => {
      if (effectDisposed || mounted || mountAbort) return;
      mounted = true;
      clearFrozenSnapshot(element);
      const controller = new AbortController();
      mountAbort = controller;
      // Free an unpinned WebGL context (or oldest pending mount) BEFORE allocating a new one so live contexts stay <= MAX.
      reserveCanvasSlot(slotId, () => {
        setPlaying(false);
        teardown(true, false, false);
      });
      setStatus("loading");
      let imported = false;
      const mount = async (): Promise<View | null> => {
        if (inference) {
          const { mountInferenceScene } = await import("./wiki-inference-renderer");
          imported = true;
          if (controller.signal.aborted || effectDisposed) return null;
          return mountInferenceScene(element, section!, controller.signal);
        }
        if (mechanism) {
          const { mountParallelMechanism } = await import("./wiki-parallel-mechanism-renderer");
          imported = true;
          if (controller.signal.aborted || effectDisposed) return null;
          return mountParallelMechanism(
            element,
            section ?? 0,
            controller.signal,
            (p) => {
              setPlaying(false);
              seek(p * latest.current.total);
            },
            {
              onTpFocusChange: (cell) => setTpFocus(cell),
              initialTpFocus: tpFocusRef.current,
              initialDpExperiment: dpExperimentRef.current,
            },
          );
        }
        if (id === "token-flow") {
          const { mountRequestScene } = await import("./wiki-request-renderer");
          imported = true;
          if (controller.signal.aborted || effectDisposed) return null;
          return mountRequestScene(element, controller.signal);
        }
        if (residual) {
          const { mountResidualScene } = await import("./wiki-residual-renderer");
          imported = true;
          if (controller.signal.aborted || effectDisposed) return null;
          return mountResidualScene(element, section!, controller.signal);
        }
        const { mountWikiModel } = await import("./wiki-scene-renderer");
        imported = true;
        if (controller.signal.aborted || effectDisposed || !readingHost.current) return null;
        const result = await mountWikiModel(element, controller.signal, readingHost.current, (p) =>
          seek(p * latest.current.total),
        );
        return result;
      };
      void mount()
        .then((result) => {
          if (!result) {
            if (mountAbort === controller) {
              cancelCanvasSlotReservation(slotId);
              mountAbort = null;
              mounted = false;
            }
            return;
          }
          if (controller.signal.aborted || effectDisposed || mountAbort !== controller) {
            if (mountAbort === controller) {
              cancelCanvasSlotReservation(slotId);
              mountAbort = null;
              mounted = false;
            }
            disposing = true;
            try {
              result.dispose();
            } finally {
              disposing = false;
            }
            return;
          }
          mountAbort = null;
          activeView = result;
          view.current = result;
          acquireCanvasSlot({
            id: slotId,
            host: element,
            pinned: expandedRef.current,
            evict: () => {
              setPlaying(false);
              teardown(true, false, false);
            },
          });
          const next = locate(position.current);
          result.update(next.step);
          result.animate(next.progress);
          syncScrubberDom(next.time, next.step, next.progress);
          setStatus("ready");
        })
        .catch(() => {
          if (mountAbort === controller) {
            cancelCanvasSlotReservation(slotId);
            mountAbort = null;
            mounted = false;
          }
          if (!controller.signal.aborted && !effectDisposed) {
            setReloadModule(!imported);
            setStatus("error");
          }
        });
    };
    const handleHostDetaching = (detachingEl: HTMLDivElement) => {
      if (detachingEl === element) {
        teardown(false, true, false);
      }
    };
    hostDetachCleanupRef.current = handleHostDetaching;
    wakeMountRef.current = startMount;
    let preloadIntersecting = false;
    const preloadObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        preloadIntersecting = entry.isIntersecting;
        if (preloadIntersecting) startMount();
      },
      { rootMargin: "900px 0px" },
    );
    const keepaliveObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (!entry.isIntersecting && !expandedRef.current) {
          preloadIntersecting = false;
          teardown(true, true, true);
        }
      },
      { rootMargin: "1500px 0px" },
    );
    preloadObserver.observe(element);
    keepaliveObserver.observe(element);
    return () => {
      effectDisposed = true;
      if (hostDetachCleanupRef.current === handleHostDetaching) {
        hostDetachCleanupRef.current = null;
      }
      wakeMountRef.current = null;
      preloadObserver.disconnect();
      keepaliveObserver.disconnect();
      element.removeEventListener("webglcontextlost", lost, true);
      teardown(false, true, false);
      clearFrozenSnapshot(element);
    };
  }, [id, attempt, section, isDockedHere]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: locate uses the current section ref; time is advanced independently by the player.
  useEffect(() => {
    const next = locate(position.current);
    view.current?.update(step);
    view.current?.animate(next.progress);
    syncScrubberDom(next.time, next.step, next.progress);
  }, [step, total]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sync scrubber & 2D DOM when host remounts across portal dock/undock.
  useEffect(() => {
    if (!hostEl) return;
    const next = locate(position.current);
    syncScrubberDom(next.time, next.step, next.progress);
    if (is2D) {
      sync2DFrameDom(next.step, next.progress);
    }
  }, [hostEl, isDockedHere, is2D]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: locate reads the latest fixed section without restarting the animation loop.
  useEffect(() => {
    if (!playing || status !== "ready" || !hostEl) return;
    let frame = 0,
      last = 0,
      publishedRead = semanticKeyRef.current,
      visible = false;
    const frameRing = new Float64Array(120);
    const frameSort = new Float64Array(120);
    let ringLen = 0;
    let ringIdx = 0;
    let ringSum = 0;
    const hostTier = host.current?.dataset.gpuTier;
    const initialTier =
      hostTier === "L0" || hostTier === "L1" || hostTier === "L2" || hostTier === "L3"
        ? hostTier
        : probeGpuTier();
    const fuse = shouldProbeWebGLFuse(is2D)
      ? createFrameFuse(initialTier, (tier) => {
          if (host.current) host.current.dataset.gpuTier = tier;
          view.current?.setGpuTier?.(tier);
        })
      : null;
    if (fuse && host.current) host.current.dataset.gpuTier = fuse.getTier();
    const tick = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) {
        last = 0;
        return;
      }
      if (!last) last = now;
      // Keep wall-clock speed on slow frames; visibility changes reset last separately.
      if (now > last) {
        const dt = now - last;
        if (ringLen === frameRing.length) {
          ringSum -= frameRing[ringIdx]!;
        } else {
          ringLen += 1;
        }
        frameRing[ringIdx] = dt;
        ringSum += dt;
        ringIdx = (ringIdx + 1) % frameRing.length;
        position.current = Math.min(total, position.current + (dt / 1000) * speed);
        last = now;
        const drawStart = performance.now();
        const next = locate(position.current);
        if (is2D) {
          sync2DFrameDom(next.step, next.progress);
        } else {
          view.current?.update(next.step);
          view.current?.animate(next.progress);
        }
        fuse?.recordFrame(performance.now() - drawStart);
        syncScrubberDom(next.time, next.step, next.progress);
        // Zero React commits between discrete semantic transitions; publish only when
        // caption/readout semantics change or playback completes.
        const readKey = computeSemanticKey(next.step, next.progress);
        if (readKey !== publishedRead || next.time === total) {
          if (host.current && ringLen > 10) {
            const average = ringSum / ringLen;
            host.current.dataset.playbackFps = (1000 / average).toFixed(1);
            for (let i = 0; i < ringLen; i++) frameSort[i] = frameRing[i]!;
            const slice = frameSort.subarray(0, ringLen);
            slice.sort();
            host.current.dataset.playbackP95 = slice[Math.floor(ringLen * 0.95)]!.toFixed(1);
          }
          semanticKeyRef.current = readKey;
          publishedRead = readKey;
          setTime(next.time);
        }
        if (next.time === total) {
          setPlaying(false);
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    const resume = () => {
      if (visible && !document.hidden && !frame) frame = requestAnimationFrame(tick);
      else if (!visible || document.hidden) {
        cancelAnimationFrame(frame);
        frame = 0;
        last = 0;
      }
    };
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (!entry) return;
      visible = entry.isIntersecting;
      resume();
    });
    observer.observe(hostEl);
    document.addEventListener("visibilitychange", resume);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", resume);
    };
  }, [playing, speed, status, total, hostEl, is2D]);
  useEffect(() => {
    if (mechanism && fixedStep === TP_KIND) {
      view.current?.setTpFocus?.(tpFocus);
    }
  }, [mechanism, fixedStep, tpFocus]);
  useEffect(() => {
    if (mechanism && fixedStep === DP_KIND) {
      view.current?.setDpExperiment?.(dpExperiment);
    }
  }, [mechanism, fixedStep, dpExperiment]);
  const current = lesson.steps[step]!;
  const isStrategy = mechanism && step >= TP_KIND && step <= 7;
  const { attnQ0, pdArchMode, offloadHoldBarrier, pcpMode } = labState;
  const textSizes = useMemo(() => {
    const textLabState = { ...DEFAULT_SCENE_2D_STATE, attnQ0, pdArchMode, offloadHoldBarrier, pcpMode };
    const frames = Array.from({ length: 101 }, (_, i) => i / 100).flatMap((p) =>
      collective
        ? [collectiveTeaching(step, p)]
        : inference
          ? [
              is2D
                ? compute2DInferenceTeaching(step, p, {
                    q0: attnQ0,
                    pdArchMode,
                    offloadHoldBarrier,
                  })
                : inferenceTeaching(step, p),
            ]
          : isStrategy
            ? [strategyTeaching(step, p)]
            : mechanism
              ? [is2D ? compute2DMechanismTeaching(step, p, textLabState) : mechanismTeaching(step, p)]
              : id === "model-compute"
                ? [spatial ? spatialTeaching(p) : modelTeaching(step, p)]
                : [0, 1, 2, 3].map((part) => requestTeaching(part, p)),
    );
    const cues = isStrategy
      ? Array.from({ length: 101 }, (_, i) => strategyCue(step, i / 100))
      : mechanism
        ? Array.from({ length: 101 }, (_, i) =>
            is2D ? compute2DMechanismCue(step, i / 100, textLabState) : mechanismCue(step, i / 100),
          )
        : [];
    return {
      title: [...new Set(frames.map((f) => f.title))],
      equation: [...new Set(frames.map((f) => f.equation))],
      detail: [...new Set(frames.map((f) => f.detail))],
      cueTitle: [...new Set(cues.map((f) => f.title))],
      cueDetail: [...new Set(cues.map((f) => f.detail))],
    };
  }, [
    collective,
    inference,
    isStrategy,
    mechanism,
    id,
    spatial,
    step,
    is2D,
    attnQ0,
    pdArchMode,
    offloadHoldBarrier,
    pcpMode,
  ]);
  const teaching = collective
    ? collectiveTeaching(step, progress)
    : inference
      ? is2D
        ? compute2DInferenceTeaching(step, progress, {
            q0: labState.attnQ0,
            pdArchMode: labState.pdArchMode,
            offloadHoldBarrier: labState.offloadHoldBarrier,
          })
        : inferenceTeaching(step, progress)
      : isStrategy
        ? strategyTeaching(step, progress, { tpFocus, dpExperiment })
        : mechanism
          ? is2D
            ? compute2DMechanismTeaching(step, progress, labState)
            : mechanismTeaching(step, progress)
          : id === "model-compute"
            ? spatial
              ? spatialTeaching(progress)
              : modelTeaching(step, progress)
            : requestTeaching(step, progress);
  const phase = collective
    ? collectiveFrame(step, progress).action
    : inference
      ? inferenceFrame(step, progress).phase
      : mechanism
        ? mechanismFrame(step, progress).phase
        : spatial
          ? swigluTimeline(progress).phase
          : residual
            ? residualMotion(step, progress).phase
            : phaseAt(progress);
  const request = id === "token-flow" ? requestState(step, progress) : null;
  const cue = isStrategy
    ? strategyCue(step, progress, { tpFocus, dpExperiment })
    : mechanism
      ? is2D
        ? compute2DMechanismCue(step, progress, labState)
        : mechanismCue(step, progress)
      : null;
  const mechRef = mechanism
    ? is2D
      ? compute2DMechanismReference(step, progress, labState)
      : { guide: MECHANISM_GUIDES[step]!, readingKey: MECHANISM_READING_KEYS[step]! }
    : null;
  const guide = mechRef?.guide ?? null;
  const readingKey = mechRef?.readingKey ?? null;
  const tpTrace = mechanism && step === TP_KIND ? tpCellContribution(tpFocus.row, tpFocus.col) : null;
  const s2dData = is2D
    ? compute2DCanvasDataset(id, step, progress, labState.attnQ0, {
        pcpMode: labState.pcpMode,
        pdArchMode: labState.pdArchMode,
        offloadHoldBarrier: labState.offloadHoldBarrier,
      })
    : null;
  const is2DCpScene = is2D && mechanism && step >= 2 && step <= 3;
  const workbenchNode = (
    <div
      ref={workbench}
      className={`wiki-scene-workbench${isDockedHere ? " is-in-dock" : ""}`}
      data-expanded={expanded || undefined}
      data-kind={id}
      data-media={is2D ? "2d" : "webgl"}
      data-cache={cache || undefined}
      data-journey={journey || undefined}
      data-spatial={spatial || undefined}
      data-residual={residual || undefined}
    >
      {section === undefined && (
        <nav
          className={journey ? "wiki-request-chapters" : "wiki-scene-steps"}
          aria-label={journey ? "请求全程阶段" : "图解步骤"}
        >
          {Object.values(lesson.steps).map((item, index) => (
            <button
              type="button"
              key={item.label}
              aria-pressed={step === index}
              onClick={() => {
                if (collective) {
                  latest.current.fixedStep = index;
                  setMode(index);
                  if (index !== step) patchLabState({ collectiveSelection: null });
                  seek(0, true);
                  setPlaying(true);
                } else seek(REQUEST_JOURNEY_STARTS[index]!);
              }}
            >
              {!collective && <span>{String(index + 1).padStart(2, "0")}</span>}
              {item.label}
            </button>
          ))}
        </nav>
      )}
      <div className="wiki-scene-player">
        <button
          type="button"
          className="wiki-scene-play"
          disabled={status !== "ready"}
          onClick={(event) => {
            if (position.current >= total) seek(0, true);
            if (!playing) {
              touchCanvasSlot(slotIdRef.current);
              event.currentTarget
                .closest(journey ? ".wiki-scene-workbench" : ".wiki-scene-player")
                ?.scrollIntoView({ block: "start", behavior: "instant" });
            } else {
              setTime(position.current);
            }
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
          {playing ? "暂停" : time >= total ? "重新播放" : "连续播放"}
        </button>
        <input
          ref={rangeRef}
          type="range"
          min={0}
          max={total}
          step={0.05}
          defaultValue={time}
          aria-label="图解播放进度"
          aria-valuetext={`${current.label}，${Math.round(progress * 100)}%`}
          onChange={(event) => seek(Number(event.target.value))}
          onPointerUp={() => setTime(position.current)}
          onBlur={() => setTime(position.current)}
        />
        <span ref={timeTextRef} className="wiki-scene-time">
          {Math.floor(time)} / {total}s
        </span>
        <select
          aria-label="播放速度"
          value={speed}
          onChange={(event) => setSpeed(Number(event.target.value))}
        >
          <option value={0.5}>0.5×</option>
          <option value={1}>1×</option>
          <option value={2}>2×</option>
        </select>
        {dockStage?.canDock && !expanded && (
          <button
            type="button"
            className="wiki-scene-dock"
            data-testid={`scene-dock-${anchor}`}
            title={`停靠至右侧分屏实验台 (${DOCK_SHORTCUT_LABEL})`}
            aria-label={isDockedHere ? "收回正文内嵌" : "停靠实验台"}
            onClick={() => dockStage.toggleDock(anchor)}
          >
            <PanelRight size={14} aria-hidden="true" />
            <span>{isDockedHere ? "收回正文" : "停靠实验台"}</span>
            <kbd className="wiki-kbd-chip">{DOCK_SHORTCUT_LABEL}</kbd>
          </button>
        )}
        {(mechanism || inference || collective) && !isDockedHere && (
          <button
            type="button"
            className="wiki-scene-expand"
            aria-label={expanded ? "退出放大观看" : "放大观看图解"}
            onClick={() => {
              if (expanded) {
                setExpanded(false);
              } else {
                const figure = workbench.current?.closest("figure");
                if (figure) figure.style.minHeight = `${figure.offsetHeight}px`;
                setExpanded(true);
              }
            }}
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            {expanded ? "退出放大" : "放大观看"}
          </button>
        )}
      </div>
      {cue && !is2D && (
        <div className="wiki-mechanism-live">
          <strong>
            <StableSceneText text={cue.title} alternatives={textSizes.cueTitle} />
          </strong>
          <span>
            <StableSceneText text={cue.detail} alternatives={textSizes.cueDetail} />
          </span>
        </div>
      )}
      <div className="wiki-scene-layout">
        <div className="wiki-scene-visual">
          <div className="wiki-scene-canvas-viewport" tabIndex={mechanism && !is2D ? 0 : undefined}>
            {/* biome-ignore lint/a11y/useSemanticElements: this group contains spatial controls rather than form fields. */}
            <div
              ref={bindHost}
              className={is2D ? "wiki-scene-canvas wiki-scene-canvas-2d" : "wiki-scene-canvas"}
              role="group"
              data-step={s2dData?.step}
              data-phase={s2dData?.phase}
              data-progress={s2dData?.progress}
              data-result={s2dData?.result}
              data-mechanism={s2dData?.mechanism}
              data-arrived={s2dData?.arrived}
              data-applied={s2dData?.applied}
              data-landed={s2dData?.landed}
              style={
                is2D || inference || collective
                  ? { background: "var(--scene-paper)", color: "var(--scene-ink)" }
                  : undefined
              }
              aria-label={`${lesson.title} ${is2D ? "二维交互机制图" : "可拖动旋转的三维图"}`}
            >
              {is2D && (
                <Scene2DRouter
                  id={id}
                  step={step}
                  progress={progress}
                  labState={labState}
                  onPatchLabState={patchLabState}
                  playbackRef={scene2DRef}
                  onSceneReady={handleScene2DReady}
                  onSceneError={handleScene2DError}
                  onSeek={(p) => {
                    setPlaying(false);
                    seek(p * total, true);
                  }}
                />
              )}
            </div>
          </div>
          {!is2D && status !== "ready" && (
            <div className="wiki-scene-loading" role="status">
              <span>{status === "error" ? "图解暂未载入，步骤讲解仍可阅读。" : "正在准备交互图解…"}</span>
              {status === "error" && (
                <button
                  type="button"
                  onClick={() => {
                    // Browsers cache rejected ES module imports until the document reloads.
                    if (reloadModule) {
                      location.reload();
                      return;
                    }
                    setStatus("loading");
                    setAttempt(attempt + 1);
                  }}
                >
                  重新加载
                </button>
              )}
            </div>
          )}
          <div className="wiki-scene-tools">
            <span>
              {is2D
                ? "直接点击参数预设、矩阵行或阶段按钮核对因果与数值 · 支持随时一键复位默认算例"
                : inference || collective
                  ? inference && section === 1
                    ? "拖动旋转 · 同一张 NPU，同一处缓存"
                    : "上方看卡内数据与收发 · 下方展开同一份内容 · 可拖动旋转"
                  : id === "token-flow"
                    ? "拖动轻转视角 · 当前步骤从所属模块展开"
                    : mechanism && section === 7
                      ? "拖动旋转 · 点击 NPU 卡或下方矩阵跳步 · 梅紫弧为跨机 RDMA，靛蓝弧为机内 HCCS"
                      : spatial
                        ? "拖动旋转 · 点输出或选择通道，追踪计算关系"
                        : "拖动旋转 · 观察数据形状与计算结果"}
            </span>
            <button
              type="button"
              onClick={() => {
                if (is2D) {
                  setPlaying(false);
                  if (collective && section === undefined) {
                    latest.current = { fixedStep: 0, total: collectiveSeconds(0) };
                    setMode(0);
                  }
                  setLabState(DEFAULT_SCENE_2D_STATE);
                  seek(0, true);
                } else {
                  setTpFocus(TP_DEFAULT_FOCUS_CELL);
                  setDpPresetId("A");
                  view.current?.reset();
                }
              }}
              aria-label="复位图解视角"
            >
              <RotateCcw size={13} />
              复位
            </button>
          </div>
        </div>
        <div
          className="wiki-scene-explanation"
          style={{
            background: "var(--scene-paper)",
            color: "var(--scene-ink)",
            borderColor: "var(--scene-line)",
          }}
        >
          {collective && (
            <CollectiveReadout
              kind={step}
              progress={progress}
              onSeek={(p) => {
                setPlaying(false);
                seek(p * total);
              }}
            />
          )}
          {inference && (
            <InferenceReadout
              kind={step}
              progress={progress}
              q0={labState.attnQ0}
              pdArchMode={labState.pdArchMode}
              offloadHoldBarrier={labState.offloadHoldBarrier}
              onSeek={(p) => {
                setPlaying(false);
                seek(p * total);
              }}
            />
          )}
          {guide && cue && (
            <>
              <nav className="wiki-mechanism-chapters" aria-label="并行图解阶段">
                {mechanismChapters(step).map((chapter, i) => (
                  <button
                    key={chapter.label}
                    type="button"
                    aria-pressed={i === cue.chapter}
                    onClick={() => {
                      setPlaying(false);
                      seek(chapter.start + 0.001);
                    }}
                  >
                    <span>{i + 1}</span>
                    {chapter.label}
                  </button>
                ))}
              </nav>
              {step === 1 ? (
                <SPReadout progress={progress} />
              ) : step >= 2 && step <= 3 ? (
                <CPReadout kind={step} progress={progress} q0={labState.attnQ0} pcpMode={labState.pcpMode} />
              ) : tpTrace ? (
                <section className="wiki-tp-inspector" aria-label="四卡部分和追踪">
                  <div className="wiki-tp-inspector-head">
                    <span>追踪「{tpTrace.token}」行输出格</span>
                    {tpFocus.row !== TP_DEFAULT_FOCUS_CELL.row ||
                    tpFocus.col !== TP_DEFAULT_FOCUS_CELL.col ? (
                      <button type="button" onClick={() => setTpFocus(TP_DEFAULT_FOCUS_CELL)}>
                        恢复默认算例
                      </button>
                    ) : (
                      <span>4 卡原位求和</span>
                    )}
                  </div>
                  <fieldset className="wiki-tp-col-bar" aria-label="选择追踪输出通道">
                    {[0, 1, 2, 3].map((col) => (
                      <button
                        key={col}
                        type="button"
                        aria-pressed={tpFocus.col === col}
                        onClick={() => setTpFocus({ row: tpFocus.row, col })}
                      >
                        通道{col}
                      </button>
                    ))}
                  </fieldset>
                  <div className="wiki-tp-inspector-eq" data-testid="tp-cell-trace">
                    {tpTrace.equation}
                  </div>
                </section>
              ) : step === DP_KIND ? (
                <section className="wiki-dp-presets" aria-label="历史单前端选组反事实预设">
                  <div className="wiki-dp-presets-head">
                    <span>队列负载预设（4W+R）</span>
                    {dpPresetId !== "A" && (
                      <button type="button" onClick={() => setDpPresetId("A")}>
                        复位默认
                      </button>
                    )}
                  </div>
                  <fieldset className="wiki-dp-preset-bar" aria-label="切换 DP 选组实验预设">
                    {DP_PRESET_ORDER.map((presetKey) => {
                      const preset = DP_PRESETS[presetKey];
                      return (
                        <button
                          key={presetKey}
                          type="button"
                          data-testid={`dp-preset-${presetKey}`}
                          aria-pressed={dpPresetId === presetKey}
                          onClick={() => setDpPresetId(presetKey)}
                        >
                          {preset.label.split(" · ")[0]}
                        </button>
                      );
                    })}
                  </fieldset>
                  <div className="wiki-dp-preset-meta">{dpExperiment.summary}</div>
                </section>
              ) : null}
            </>
          )}
          <span className="wiki-compute-step" hidden={mechanism || inference || collective}>
            {journey && <span className="wiki-request-current">{current.label} · </span>}
            {String(spatial ? (phase === 0 ? 1 : phase === 3 ? 3 : 2) : phase + 1).padStart(2, "0")} /{" "}
            {spatial ? "03" : "04"} · {spatial ? "当前结构区" : "当前步骤"}
          </span>
          <h4 data-phase={phase} hidden={inference || collective || is2DCpScene}>
            <StableSceneText
              text={cue?.title ?? teaching.title}
              alternatives={cue ? textSizes.cueTitle : textSizes.title}
            />
          </h4>
          {cue && !is2DCpScene && (
            <p className="wiki-mechanism-action">
              <StableSceneText text={cue.detail} alternatives={textSizes.cueDetail} />
            </p>
          )}
          {request && <RequestReadout state={request} />}
          {spatial && <div ref={readingHost} className="wiki-compute-reading" />}
          {(spatial || mechanism) && teaching ? (
            <details className="wiki-compute-reference" open={status === "error" ? true : undefined}>
              <summary>{mechanism ? "对象归属、数值与条件说明" : "计算规则与维度"}</summary>
              {mechanism && guide && (
                <aside className="wiki-mechanism-object" aria-label="图中对象与分工">
                  <p>{guide.object}</p>
                  <dl>
                    <div>
                      <dt>留在卡里</dt>
                      <dd>{guide.fixed}</dd>
                    </div>
                    <div>
                      <dt>跨卡传递</dt>
                      <dd>{guide.moving}</dd>
                    </div>
                  </dl>
                </aside>
              )}
              {mechanism && readingKey && (
                <>
                  <strong>{readingKey.sample}</strong>
                  <p>
                    {readingKey.meaning} {readingKey.labels}
                  </p>
                </>
              )}
              <div className="wiki-scene-equation" data-testid="scene-equation">
                <StableSceneText text={teaching.equation} alternatives={textSizes.equation} />
              </div>
              <p>{teaching.detail}</p>
              {mechanism && readingKey && <p>{readingKey.example}</p>}
              {guide && <p>{guide.outcome}</p>}
              <div className="wiki-scene-shape">{current.shape}</div>
            </details>
          ) : (
            teaching &&
            !inference &&
            !collective && (
              <div className="wiki-scene-equation" data-testid="scene-equation">
                <StableSceneText text={teaching.equation} alternatives={textSizes.equation} />
              </div>
            )
          )}
          {!spatial && !mechanism && !inference && !collective && (
            <p>
              <StableSceneText text={teaching?.detail ?? current.text} alternatives={textSizes.detail} />
            </p>
          )}
          {residual && (
            <p className="wiki-residual-example-note">
              本图每路为一个 token 的完整四通道示例向量；实际每路宽 4096。这里示意四路已不同的某层，第 0
              层入口的四路是同一词向量的副本。 pre、comb、post 为给定教学系数；实际由入口计算。γ = 1，忽略 ε。
            </p>
          )}
          {!spatial && !mechanism && <div className="wiki-scene-shape">{current.shape}</div>}
        </div>
      </div>
    </div>
  );
  return (
    <figure
      className="wiki-scene"
      id={anchor}
      data-testid={anchor}
      data-ready={status === "ready"}
      data-playing={playing && status === "ready"}
      data-kind={id}
      data-media={is2D ? "2d" : "webgl"}
      data-cache={cache || undefined}
      data-journey={journey || undefined}
      data-spatial={spatial || undefined}
      data-residual={residual || undefined}
    >
      <figcaption>
        {journey &&
          sceneAnchorIds(id)
            .slice(1)
            .map((alias) => <span key={alias} id={alias} className="wiki-request-anchor" />)}
        <span className="wiki-scene-kicker">
          交互图解 ·{" "}
          {mechanism || collective
            ? "硬件与分工"
            : inference && step > 0
              ? "缓存与硬件"
              : id === "token-flow"
                ? "请求与数据"
                : "模型内部"}
        </span>
        <h3>
          {section === undefined ? lesson.title : current.title}
          {mechanism && step === DP_KIND && <span className="wiki-scene-badge">历史双机算例·单前端</span>}
        </h3>
        {guide && <p>{guide.purpose}</p>}
        {section === undefined && <p>{lesson.intro}</p>}
      </figcaption>
      {isDockedHere && dockStage?.stageHost ? (
        <>
          <div className="wiki-scene-docked-stub" data-testid={`scene-docked-stub-${anchor}`}>
            <span className="wiki-scene-docked-stub-label">
              <PanelRight size={13} aria-hidden="true" />
              <span>{dockedStubLabel(is2D)}</span>
            </span>
            <button type="button" className="wiki-scene-dock" onClick={() => dockStage.undock()}>
              <span>收回正文</span>
              <kbd className="wiki-kbd-chip">{DOCK_SHORTCUT_LABEL}</kbd>
            </button>
          </div>
          {createPortal(
            <div
              className="wiki-scene is-docked-portal"
              data-ready={status === "ready"}
              data-playing={playing && status === "ready"}
              data-kind={id}
              data-media={is2D ? "2d" : "webgl"}
              data-cache={cache || undefined}
              data-journey={journey || undefined}
              data-spatial={spatial || undefined}
              data-residual={residual || undefined}
            >
              {workbenchNode}
            </div>,
            dockStage.stageHost,
          )}
        </>
      ) : (
        workbenchNode
      )}
      {!mechanism && (
        <p className="wiki-scene-note">
          {id === "model-compute"
            ? section === 2
              ? "使用正文注明的 4→6→4 教学算例，逐步保留两位小数；空间展开表示数学依赖，不表示芯片的物理布局或执行时序。"
              : "使用正文注明的教学算例；空间展开表示数学依赖，不表示芯片的物理布局或执行时序。"
            : is2D && inference && step === 2 && labState.pdArchMode === "hybrid"
              ? "混合线性注意力 / 循环状态对照分支：每块 2 个位置；定长递推状态 S₃ 随有效 KV(p0..p2) 一并交接至 D 端，对 p3 执行单次 S₃ → S₄ 更新并采样首词，避免不可逆状态重复更新。"
              : (current.note ?? lesson.note)}
        </p>
      )}
      {collective && (
        <div className="wiki-scene-related">
          <span>在推理中使用</span>
          {[
            ["tensor-parallel", "TP：加齐部分和"],
            ["sequence-parallel", "SP：分片与收集"],
            ["expert-parallel", "EP：分发与回收"],
          ].map(([page, label]) => (
            <Link key={page} to={`/wiki/${page}`}>
              {label}
              <ArrowRight size={12} />
            </Link>
          ))}
        </div>
      )}
    </figure>
  );
}
