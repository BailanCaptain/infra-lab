import { ArrowLeft, BookOpen, Box, Layers, Network, Play, RotateCw } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import "../../design/studio.css";
import { getTheme, subscribeTheme } from "../../design/theme";
import type { MountExperienceOptions, MountedExperience } from "../experiences/types";
import {
  buildHardwareNonDeployParams,
  buildModelExperienceParams,
  buildModelSwitchTo,
  buildModelTabTo,
  type ModelViewId,
  parseLegacyGlmSegment,
  parseQwenStep,
  type QwenVariant,
  resolveCatalogReturn,
  resolveLiteExperienceBackTarget,
  resolveLiteExperienceWikiContextLink,
  resolveModelEdition,
  resolveQwenVariant,
  syncGlmSegmentSearchParams,
  syncQwenStepSearchParams,
  syncQwenVariantSearchParams,
  withModelStageContext,
} from "../model/experienceFrameLite";
import { ModelExperienceHeader } from "../model/ModelExperienceHeader";
import { preloadGlmChain, preloadGlmOfficialConfig, prewarmDracoDecoder } from "../routePreload";

type DeployFrameModule = typeof import("../model/qwen-frame");

const MODEL_VIEWS = [
  { id: "play", title: "计算演示", icon: Play },
  { id: "model", title: "整个模型", icon: Box },
  { id: "layer", title: "单层结构", icon: Layers },
  { id: "arch", title: "二维架构", icon: Network },
] as const;

const READY_TIMEOUT_MS = 6000;

const ModelCatalogExplorer = lazy(async () => ({
  default: (await import("../model/ModelCatalogExplorer")).ModelCatalogExplorer,
}));
export function computeExperienceMountKey(opts: {
  readonly kind: "model" | "hardware";
  readonly edition: string;
  readonly viewId: string;
  readonly vendor: "ascend" | "nvidia";
  readonly hasHardwareDeploy: boolean;
  readonly reloadNonce: number;
}): string {
  if (opts.kind === "hardware") {
    return `hardware:${opts.vendor}:${opts.hasHardwareDeploy ? "deploy" : "browse"}:${opts.reloadNonce}`;
  }
  return opts.edition === "qwen3-8b"
    ? `qwen:${opts.viewId}:${opts.reloadNonce}`
    : `glm:${opts.viewId}:${opts.reloadNonce}`;
}

export function ExperiencePage({ kind }: { kind: "model" | "hardware" }) {
  const [params] = useSearchParams();
  if (kind === "model" && params.get("catalog") === "1") {
    return (
      <Suspense fallback={<p>加载模型结构…</p>}>
        <ModelCatalogExplorer />
      </Suspense>
    );
  }
  return <NativeExperience kind={kind} />;
}
function NativeExperience({ kind }: { kind: "model" | "hardware" }) {
  const navigate = useNavigate();
  const [params, setSearchParams] = useSearchParams();
  const view = MODEL_VIEWS.find((item) => item.id === params.get("view")) ?? MODEL_VIEWS[0];
  const viewId: ModelViewId | "hardware" = kind === "model" ? view.id : "hardware";

  const edition = resolveModelEdition(params);
  const qwenVariant = resolveQwenVariant(params);
  const legacySegment = parseLegacyGlmSegment(params);
  const qwenStep = parseQwenStep(params);
  const glmLayer = params.get("layer");
  const hasHardwareDeploy = kind === "hardware" && params.has("deploy");
  const fromPageRaw = params.get("fromPage")?.trim() || "";

  const [deployFrameMod, setDeployFrameMod] = useState<DeployFrameModule | null>(null);
  const [fromPageTitle, setFromPageTitle] = useState<string | null>(null);

  useEffect(() => {
    if (!hasHardwareDeploy || deployFrameMod) return;
    let cancelled = false;
    // Overlap hardware experience module + Draco WASM prewarm while `qwen-frame` loads.
    prewarmDracoDecoder(import.meta.env.BASE_URL);
    void import("../../../experiences/hardware/index.js").catch(() => {});
    void import("../model/qwen-frame")
      .then((mod) => {
        if (!cancelled) setDeployFrameMod(mod);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error("[ExperiencePage] Failed to load deploy frame helper:", error);
          setIsTimedOut(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hasHardwareDeploy, deployFrameMod]);

  useEffect(() => {
    if (!fromPageRaw || hasHardwareDeploy) {
      setFromPageTitle(null);
      return;
    }
    let cancelled = false;
    void Promise.all([
      import("virtual:wiki-home-directory-meta"),
      import("../../content/wiki/reader-bootstrap"),
      import("../../content/wiki/param-display"),
    ])
      .then(([homeMeta, bootstrap, paramDisplay]) => {
        if (cancelled) return;
        const canonical = bootstrap.resolveKnownWikiRouteId(fromPageRaw) ?? fromPageRaw;
        const found = homeMeta.pages.find(
          (p) => p.id === canonical || p.id === fromPageRaw || p.legacyIds?.includes(fromPageRaw),
        );
        if (found) {
          setFromPageTitle(paramDisplay.pageDisplayTitle(found));
          return;
        }
        if (bootstrap.getBootstrapReaderMeta().mode === "local") {
          void import("../../content/wiki/index").then((wikiIdx) => {
            if (cancelled) return;
            const liveCanonical = wikiIdx.resolvePageId(fromPageRaw) ?? fromPageRaw;
            const livePage = wikiIdx.findByAlias(liveCanonical);
            setFromPageTitle(livePage ? paramDisplay.pageDisplayTitle(livePage) : null);
          });
        } else {
          setFromPageTitle(null);
        }
      })
      .catch(() => {
        if (!cancelled) setFromPageTitle(null);
      });
    return () => {
      cancelled = true;
    };
  }, [fromPageRaw, hasHardwareDeploy]);

  const waitForDeployFrame = hasHardwareDeploy && !deployFrameMod;

  const experienceParams = useMemo(
    () =>
      kind === "model"
        ? buildModelExperienceParams({
            edition,
            variant: qwenVariant,
            viewId: view.id,
            segment: legacySegment,
            step: qwenStep,
            layer: glmLayer,
          })
        : deployFrameMod
          ? deployFrameMod.buildHardwareExperienceParams(params)
          : buildHardwareNonDeployParams(params),
    [kind, edition, qwenVariant, view.id, legacySegment, qwenStep, glmLayer, params, deployFrameMod],
  );

  // Keep WebGL instances mounted in place across navigation params (Qwen step/variant, GLM segment/layer,
  // Hardware level/rear/flow/pool/node/rank/deploy) so URL transitions never trigger full WebGL teardowns.
  const [reloadNonce, setReloadNonce] = useState(0);
  const hwVendorKey = params.get("vendor") === "nvidia" ? "nvidia" : "ascend";
  const mountKey = computeExperienceMountKey({
    kind,
    edition,
    viewId: view.id,
    vendor: hwVendorKey,
    hasHardwareDeploy,
    reloadNonce,
  });

  const stageName =
    edition === "glm-5-3-flash" ? "GLM-5.3-Flash" : qwenVariant === "30b-a3b" ? "Qwen3-30B-A3B" : "Qwen3-8B";
  const title = kind === "model" ? `${stageName} 模型计算` : "硬件 3D";
  const viewTitle = kind === "model" ? view.title : "机柜与整机";
  const frameTitle = `${title} · ${viewTitle}`;
  const base = `/${kind}`;
  const location = useLocation();
  const backTarget = useMemo(
    () =>
      deployFrameMod && hasHardwareDeploy
        ? deployFrameMod.resolveExperienceBackTarget(params)
        : resolveLiteExperienceBackTarget(params, fromPageTitle),
    [deployFrameMod, hasHardwareDeploy, params, fromPageTitle],
  );
  const wikiContextLink = useMemo(
    () =>
      deployFrameMod && hasHardwareDeploy
        ? deployFrameMod.resolveExperienceWikiContextLink({ kind, params, backTarget })
        : resolveLiteExperienceWikiContextLink({ kind, params, backTarget }),
    [deployFrameMod, hasHardwareDeploy, kind, params, backTarget],
  );
  const catalogReturn = useMemo(
    () => (kind === "model" ? resolveCatalogReturn({ edition, variant: qwenVariant, params }) : null),
    [kind, edition, qwenVariant, params],
  );

  const hostRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef<MountedExperience | null>(null);
  const mountedKeyRef = useRef<string | null>(null);
  const mountSeqRef = useRef(0);
  const latestVariantRef = useRef<QwenVariant>(qwenVariant);
  latestVariantRef.current = qwenVariant;
  const latestStepRef = useRef<number | null>(qwenStep);
  latestStepRef.current = qwenStep;
  const latestGlmSegmentRef = useRef<number | null>(legacySegment);
  latestGlmSegmentRef.current = legacySegment;
  const parsedGlmLayer = glmLayer && /^(0|3|4|45)$/.test(glmLayer) ? Number(glmLayer) : 0;
  const latestGlmLayerRef = useRef<number>(parsedGlmLayer);
  latestGlmLayerRef.current = parsedGlmLayer;
  const latestParamsRef = useRef<URLSearchParams>(experienceParams);
  latestParamsRef.current = experienceParams;
  const latestMountMetaRef = useRef({ kind, edition, viewId });
  latestMountMetaRef.current = { kind, edition, viewId };
  const handleNavigateRef = useRef<(href: string) => void>(() => {});
  const setSearchParamsRef = useRef(setSearchParams);
  setSearchParamsRef.current = setSearchParams;

  const [isReady, setIsReady] = useState(false);
  const [isTimedOut, setIsTimedOut] = useState(false);

  const handleNavigate = useCallback(
    (href: string) => {
      if (!href) return;
      if (href.startsWith("#/") || href.startsWith("/")) {
        const to = href.startsWith("#/") ? href.slice(1) : href;
        void navigate(kind === "model" ? withModelStageContext(to, params) : to);
        return;
      }
      if (/^https?:\/\//i.test(href)) {
        window.open(href, "_blank", "noopener,noreferrer");
      }
    },
    [kind, navigate, params],
  );
  handleNavigateRef.current = handleNavigate;

  // Dispose synchronously in layout phase before React unmounts or replaces the host container.
  useLayoutEffect(() => {
    const seq = ++mountSeqRef.current;
    const expectedKey = mountKey;
    return () => {
      if (mountSeqRef.current === seq) {
        mountSeqRef.current += 1;
      }
      if (mountedKeyRef.current === expectedKey || mountedRef.current) {
        const instance = mountedRef.current;
        mountedRef.current = null;
        mountedKeyRef.current = null;
        try {
          instance?.dispose();
        } catch {
          // Ignore teardown errors during rapid route transitions.
        }
      }
    };
  }, [mountKey]);

  // Dynamically import and mount the native ShadowRoot experience module (strictly keyed by `mountKey`).
  useEffect(() => {
    if (waitForDeployFrame) return;
    const host = hostRef.current;
    if (!host) return;
    const seq = mountSeqRef.current;
    const { kind: mountKind, edition: mountEdition, viewId: mountViewId } = latestMountMetaRef.current;
    let disposed = false;
    setIsReady(false);
    setIsTimedOut(false);

    if (mountedRef.current) {
      const prev = mountedRef.current;
      mountedRef.current = null;
      mountedKeyRef.current = null;
      try {
        prev.dispose();
      } catch {
        // Ignore teardown errors for superseded instances.
      }
    }

    const onVariantEvent = (event: Event) => {
      if (mountKind !== "model" || mountEdition !== "qwen3-8b") return;
      const detail = (event as CustomEvent<{ variant?: unknown }>).detail;
      const next = detail?.variant;
      if (next !== "8b" && next !== "30b-a3b") return;
      setSearchParamsRef.current((prev) => syncQwenVariantSearchParams(prev, next), { replace: true });
    };
    const onStepEvent = (event: Event) => {
      if (mountKind !== "model" || mountEdition !== "qwen3-8b" || mountViewId !== "play") return;
      const detail = (event as CustomEvent<{ step?: unknown }>).detail;
      const raw = detail?.step;
      const nextStep = typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 16 ? raw : null;
      setSearchParamsRef.current(
        (prev) => {
          const curStep = parseQwenStep(prev);
          if (curStep === nextStep) return prev;
          return syncQwenStepSearchParams(prev, nextStep);
        },
        { replace: true },
      );
    };
    const onGlmStateEvent = (event: Event) => {
      if (mountKind !== "model" || mountEdition !== "glm-5-3-flash") return;
      const detail = (event as CustomEvent<{ viewId?: unknown; segment?: unknown; layer?: unknown }>).detail;
      if (detail?.viewId === "play") {
        const raw = detail.segment;
        const nextSeg =
          typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 40 ? raw : null;
        setSearchParamsRef.current(
          (prev) => {
            const curSeg = parseLegacyGlmSegment(prev);
            if (curSeg === nextSeg) return prev;
            return syncGlmSegmentSearchParams(prev, nextSeg);
          },
          { replace: true },
        );
      } else if (
        detail?.viewId === "layer" &&
        typeof detail.layer === "number" &&
        Number.isInteger(detail.layer)
      ) {
        const layerStr = String(detail.layer);
        setSearchParamsRef.current(
          (prev) => {
            if (prev.get("layer") === layerStr) return prev;
            const next = new URLSearchParams(prev);
            next.set("layer", layerStr);
            return next;
          },
          { replace: true },
        );
      }
    };
    host.addEventListener("experience:variant-change", onVariantEvent);
    host.addEventListener("experience:step-change", onStepEvent);
    host.addEventListener("experience:state", onGlmStateEvent);

    const isStale = () => disposed || mountSeqRef.current !== seq;
    const timeoutId = window.setTimeout(() => {
      if (!isStale()) setIsTimedOut(true);
    }, READY_TIMEOUT_MS);

    const initialTheme = getTheme();
    const initialVariant = latestVariantRef.current;
    const initialStep = latestStepRef.current;
    const initialGlmSegment = latestGlmSegmentRef.current;
    const initialGlmLayer = latestGlmLayerRef.current;
    const baseUrl = import.meta.env.BASE_URL;

    // Overlap experience module import with binary/JSON asset fetches while keeping strict `isStale()` guards.
    let preloadedData: MountExperienceOptions["preloaded"];
    if (mountKind === "hardware") {
      prewarmDracoDecoder(baseUrl);
    } else if (mountEdition === "glm-5-3-flash") {
      const glmConfig = preloadGlmOfficialConfig(baseUrl);
      const glmChain = mountViewId === "play" ? preloadGlmChain(baseUrl) : undefined;
      void glmConfig.catch(() => {});
      void glmChain?.catch(() => {});
      preloadedData = { glmConfig, ...(glmChain ? { glmChain } : {}) };
    }

    const mountOpts: MountExperienceOptions = {
      viewId: mountViewId,
      params: new URLSearchParams(latestParamsRef.current),
      theme: initialTheme,
      baseUrl,
      ...(preloadedData ? { preloaded: preloadedData } : {}),
      onReady: () => {
        if (isStale()) return;
        window.clearTimeout(timeoutId);
        setIsTimedOut(false);
        setIsReady(true);
      },
      onNavigate: (href: string) => handleNavigateRef.current(href),
    };

    const mountPromise: Promise<MountedExperience | null> =
      mountKind === "hardware"
        ? import("../../../experiences/hardware/index.js").then((mod) =>
            isStale() ? null : mod.mountHardwareExperience(host, mountOpts),
          )
        : mountEdition === "glm-5-3-flash"
          ? import("../../../experiences/glm-flow/index.js").then((mod) =>
              isStale() ? null : mod.mountGlmExperience(host, mountOpts),
            )
          : import("../../../experiences/qwen-flow/index.js").then((mod) =>
              isStale() ? null : mod.mountQwenExperience(host, mountOpts),
            );

    mountPromise
      .then((instance) => {
        if (!instance) return;
        if (isStale()) {
          try {
            instance.dispose();
          } catch {
            // Ignore late dispose errors for superseded mounts.
          }
          return;
        }
        mountedRef.current = instance;
        mountedKeyRef.current = mountKey;
        const currentTheme = getTheme();
        if (currentTheme !== initialTheme) {
          instance.setTheme?.(currentTheme);
        }
        if (
          mountKind === "model" &&
          mountEdition === "qwen3-8b" &&
          latestVariantRef.current !== initialVariant
        ) {
          const handled = instance.setVariant?.(latestVariantRef.current);
          if (handled === false) {
            setReloadNonce((n) => n + 1);
          }
        }
        if (
          mountKind === "model" &&
          mountEdition === "qwen3-8b" &&
          mountViewId === "play" &&
          latestStepRef.current !== initialStep
        ) {
          instance.setStep?.(latestStepRef.current);
        }
        if (mountKind === "model" && mountEdition === "glm-5-3-flash") {
          if (mountViewId === "play" && latestGlmSegmentRef.current !== initialGlmSegment) {
            instance.setSegment?.(latestGlmSegmentRef.current);
          } else if (mountViewId === "layer" && latestGlmLayerRef.current !== initialGlmLayer) {
            instance.setLayer?.(latestGlmLayerRef.current);
          }
        }
        if (mountKind === "hardware") {
          const curParams = latestParamsRef.current;
          if (curParams.toString() !== mountOpts.params.toString()) {
            instance.syncNavigation?.(new URLSearchParams(curParams));
          }
        }
      })
      .catch((error: unknown) => {
        if (isStale()) return;
        window.clearTimeout(timeoutId);
        console.error("[ExperiencePage] Failed to mount experience:", error);
        setIsTimedOut(true);
      });

    return () => {
      disposed = true;
      window.clearTimeout(timeoutId);
      host.removeEventListener("experience:variant-change", onVariantEvent);
      host.removeEventListener("experience:step-change", onStepEvent);
      host.removeEventListener("experience:state", onGlmStateEvent);
    };
  }, [mountKey, waitForDeployFrame]);

  // In-place GLM segment & layer navigation without WebGL teardown.
  useEffect(() => {
    if (kind !== "model" || edition !== "glm-5-3-flash") return;
    if (mountedKeyRef.current !== mountKey) return;
    const instance = mountedRef.current;
    if (!instance) return;
    if (view.id === "play") {
      instance.setSegment?.(legacySegment);
    } else if (view.id === "layer") {
      instance.setLayer?.(parsedGlmLayer);
    }
  }, [kind, edition, view.id, legacySegment, parsedGlmLayer, mountKey]);

  // In-place Hardware level/rear/flow/pool/node/rank/deploy sync without WebGL teardown.
  useEffect(() => {
    if (kind !== "hardware" || waitForDeployFrame) return;
    if (mountedKeyRef.current !== mountKey) return;
    const instance = mountedRef.current;
    if (!instance) return;
    const handled = instance.syncNavigation?.(new URLSearchParams(experienceParams));
    if (handled === false) {
      setReloadNonce((n) => n + 1);
    }
  }, [kind, waitForDeployFrame, experienceParams, mountKey]);

  // In-place Qwen3 8B <-> 30B-A3B variant swap without WebGL teardown.
  useEffect(() => {
    if (kind !== "model" || edition !== "qwen3-8b") return;
    if (mountedKeyRef.current !== mountKey) return;
    const instance = mountedRef.current;
    if (!instance) return;
    const handled = instance.setVariant?.(qwenVariant);
    if (handled === false) {
      setReloadNonce((n) => n + 1);
    }
  }, [kind, edition, qwenVariant, mountKey]);

  // In-place Qwen3 `?step=` navigation (Back/Forward or deep link) without WebGL teardown.
  useEffect(() => {
    if (kind !== "model" || edition !== "qwen3-8b" || view.id !== "play") return;
    if (mountedKeyRef.current !== mountKey) return;
    const instance = mountedRef.current as
      | (MountedExperience & { setStep?: (step: number | null) => boolean })
      | null;
    if (!instance) return;
    instance.setStep?.(qwenStep);
  }, [kind, edition, view.id, qwenStep, mountKey]);

  // Native porcelain <-> basalt optical theme sync.
  useEffect(() => {
    const syncTheme = () => {
      mountedRef.current?.setTheme?.(getTheme());
    };
    syncTheme();
    return subscribeTheme(syncTheme);
  }, []);

  useEffect(() => {
    document.title = `${kind === "model" ? "模型探索" : "硬件探索"} · AI Infra`;
  }, [kind]);

  const handleRetryActive = useCallback(() => {
    setIsTimedOut(false);
    setReloadNonce((n) => n + 1);
  }, []);

  return (
    <div className="reader-experience">
      <main className={`experience-page experience-${kind}`} id="main-content" tabIndex={-1}>
        {catalogReturn && <ModelExperienceHeader {...catalogReturn} stageName={stageName} />}
        <header className="experience-toolbar">
          <div className="experience-heading">
            <div className="experience-heading-links">
              <Link
                to={backTarget.to}
                state={params.has("studio") ? location.state : undefined}
                data-testid="experience-back-link"
              >
                <ArrowLeft size={14} />
                {backTarget.label}
              </Link>
              {backTarget.secondary && (
                <Link
                  to={backTarget.secondary.to}
                  data-testid="experience-back-secondary"
                  className="experience-back-secondary"
                >
                  {backTarget.secondary.label}
                </Link>
              )}
              {wikiContextLink && (
                <Link
                  to={wikiContextLink.to}
                  data-testid="experience-wiki-context-link"
                  className="experience-wiki-context-link"
                >
                  <BookOpen size={13} aria-hidden="true" />
                  <span>{wikiContextLink.label}</span>
                </Link>
              )}
            </div>
            {kind === "hardware" && <h1>硬件探索</h1>}
          </div>
          {kind === "hardware" && (
            <span className="studio-telemetry-chip">
              {backTarget.deploymentNotice ?? "单击 3D 部件逐级拆解 · 拖拽旋转 · 滚轮缩放"}
            </span>
          )}
          {kind === "model" && (
            <div className="experience-toolbar-controls">
              <nav className="experience-model-switch" aria-label="模型架构切换">
                <Link
                  aria-current={edition === "qwen3-8b" && qwenVariant === "8b" ? "page" : undefined}
                  to={buildModelSwitchTo({
                    base,
                    targetEdition: "qwen3-8b",
                    targetVariant: "8b",
                    viewId: view.id,
                    params,
                  })}
                >
                  <span>
                    <span className="experience-model-role">标准基座：</span>Qwen3-8B
                  </span>
                </Link>
                <Link
                  aria-current={edition === "qwen3-8b" && qwenVariant === "30b-a3b" ? "page" : undefined}
                  to={buildModelSwitchTo({
                    base,
                    targetEdition: "qwen3-8b",
                    targetVariant: "30b-a3b",
                    viewId: view.id,
                    params,
                  })}
                >
                  <span>
                    <span className="experience-model-role">MoE 对照：</span>Qwen3-30B-A3B
                  </span>
                </Link>
                <Link
                  aria-current={edition === "glm-5-3-flash" ? "page" : undefined}
                  to={buildModelSwitchTo({
                    base,
                    targetEdition: "glm-5-3-flash",
                    viewId: view.id,
                    params,
                  })}
                >
                  <span>
                    <span className="experience-model-role">异构旗舰：</span>GLM-5.3-Flash
                  </span>
                </Link>
              </nav>
              <nav className="experience-tabs" aria-label="演示视图">
                {MODEL_VIEWS.map((item) => (
                  <Link
                    key={item.id}
                    aria-current={view.id === item.id ? "page" : undefined}
                    to={buildModelTabTo({
                      base,
                      viewId: item.id,
                      edition,
                      params,
                    })}
                  >
                    <item.icon size={16} strokeWidth={1.6} aria-hidden="true" />
                    <span>{item.title}</span>
                  </Link>
                ))}
              </nav>
            </div>
          )}
        </header>
        <div
          className="experience-viewport"
          data-loading={!isReady ? "true" : undefined}
          data-timeout={isTimedOut ? "true" : undefined}
        >
          <section
            key={mountKey}
            ref={hostRef}
            className="experience-frame"
            data-ready={isReady ? "true" : undefined}
            aria-label={frameTitle}
          />
          {!isReady && (
            <div
              className={
                isTimedOut
                  ? "experience-loading-veil experience-loading-veil-interactive"
                  : "experience-loading-veil"
              }
              role="status"
              aria-live="polite"
            >
              {!isTimedOut && (
                <div className="experience-progress-track" aria-hidden="true">
                  <span className="experience-progress-fill" />
                </div>
              )}
              {isTimedOut ? (
                <div className="experience-retry-pill">
                  <span>舞台响应较慢</span>
                  <button type="button" className="experience-retry-btn" onClick={handleRetryActive}>
                    <RotateCw size={14} aria-hidden="true" />
                    <span>重新加载</span>
                  </button>
                </div>
              ) : (
                <span className="experience-loading-pill">
                  <span className="experience-loading-dot" aria-hidden="true" />
                  {kind === "model" ? `正在准备「${viewTitle}」…` : "正在载入硬件三维舞台…"}
                </span>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
