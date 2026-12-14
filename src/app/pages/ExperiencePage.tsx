import { ArrowLeft, BookOpen, Box, Layers, Network, Play, RotateCw } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import "../../design/studio.css";
import { getTheme, subscribeTheme } from "../../design/theme";
import type { MountExperienceOptions, MountedExperience } from "../experiences/types";
import {
  buildHardwareExperienceParams,
  buildModelExperienceParams,
  buildModelSwitchTo,
  buildModelTabTo,
  type ModelViewId,
  parseLegacyGlmSegment,
  parseQwenStep,
  type QwenVariant,
  resolveExperienceBackTarget,
  resolveExperienceWikiContextLink,
  resolveModelEdition,
  resolveQwenVariant,
  syncQwenStepSearchParams,
  syncQwenVariantSearchParams,
} from "../model/qwen-frame";

const MODEL_VIEWS = [
  { id: "play", title: "计算演示", icon: Play },
  { id: "model", title: "整个模型", icon: Box },
  { id: "layer", title: "单层结构", icon: Layers },
  { id: "arch", title: "二维架构", icon: Network },
] as const;

const READY_TIMEOUT_MS = 6000;

const CatalogExplorer = lazy(async () => ({ default: (await import("../tools/studio/Studio")).Studio }));
export function ExperiencePage({ kind }: { kind: "model" | "hardware" }) {
  const [params] = useSearchParams();
  if (kind === "model" && params.get("catalog") === "1") {
    return (
      <Suspense fallback={<p>加载模型结构…</p>}>
        <CatalogExplorer key={params.toString()} modelOnly />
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
        : buildHardwareExperienceParams(params),
    [kind, edition, qwenVariant, view.id, legacySegment, qwenStep, glmLayer, params],
  );

  const experienceParamsQuery = experienceParams.toString();

  // For Qwen3, exclude `variant` and `qwenStep` from `mountKey` so step & variant changes happen in place without WebGL remounts.
  const [reloadNonce, setReloadNonce] = useState(0);
  const mountKey =
    kind === "hardware"
      ? `hardware:${experienceParamsQuery}:${reloadNonce}`
      : edition === "qwen3-8b"
        ? `qwen:${view.id}:${reloadNonce}`
        : `glm:${view.id}:${experienceParamsQuery}:${reloadNonce}`;

  const title =
    kind === "model"
      ? edition === "glm-5-3-flash"
        ? "GLM-5.3-Flash 模型计算"
        : qwenVariant === "30b-a3b"
          ? "Qwen3-30B-A3B 模型计算"
          : "Qwen3-8B 模型计算"
      : "硬件 3D";
  const viewTitle = kind === "model" ? view.title : "机柜与整机";
  const frameTitle = `${title} · ${viewTitle}`;
  const base = `/${kind}`;
  const location = useLocation();
  const backTarget = resolveExperienceBackTarget(params);
  const wikiContextLink = resolveExperienceWikiContextLink({ kind, params, backTarget });

  const hostRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef<MountedExperience | null>(null);
  const mountedKeyRef = useRef<string | null>(null);
  const mountSeqRef = useRef(0);
  const latestVariantRef = useRef<QwenVariant>(qwenVariant);
  latestVariantRef.current = qwenVariant;
  const latestStepRef = useRef<number | null>(qwenStep);
  latestStepRef.current = qwenStep;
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
      if (href.startsWith("#/")) {
        void navigate(href.slice(1));
        return;
      }
      if (href.startsWith("/")) {
        void navigate(href);
        return;
      }
      if (/^https?:\/\//i.test(href)) {
        window.open(href, "_blank", "noopener,noreferrer");
      }
    },
    [navigate],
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
    host.addEventListener("experience:variant-change", onVariantEvent);
    host.addEventListener("experience:step-change", onStepEvent);

    const isStale = () => disposed || mountSeqRef.current !== seq;
    const timeoutId = window.setTimeout(() => {
      if (!isStale()) setIsTimedOut(true);
    }, READY_TIMEOUT_MS);

    const initialTheme = getTheme();
    const initialVariant = latestVariantRef.current;
    const initialStep = latestStepRef.current;
    const mountOpts: MountExperienceOptions = {
      viewId: mountViewId,
      params: new URLSearchParams(latestParamsRef.current),
      theme: initialTheme,
      baseUrl: import.meta.env.BASE_URL,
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
          (instance as MountedExperience & { setStep?: (step: number | null) => boolean }).setStep?.(
            latestStepRef.current,
          );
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
    };
  }, [mountKey]);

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
        <header className="experience-toolbar">
          <div className="experience-heading">
            <div className="experience-heading-links">
              {kind === "model" && (
                <Link to="/model?catalog=1">
                  <Layers size={14} />
                  模型目录
                </Link>
              )}
              <Link
                to={backTarget.to}
                state={
                  params.has("studio") || params.get("fromTools") === "doctor" ? location.state : undefined
                }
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
            <h1>{kind === "model" ? "模型探索" : "硬件探索"}</h1>
          </div>
          {kind === "hardware" && (
            <span className="studio-telemetry-chip">42U CABINET · 5-LEVEL DISASSEMBLY</span>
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
