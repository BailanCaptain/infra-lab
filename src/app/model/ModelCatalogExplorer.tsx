import { Box, ChevronLeft, ChevronsUpDown, Layers3, Network, Play, X } from "lucide-react";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { fmtCount } from "../../sim/modelspec/analyze";
import { catalog, type Model } from "../../sim/modelspec/catalog";
import { GIB } from "../../sim/modelspec/deploy/types";
import { getCatalogDraftLayerCount } from "../../sim/modelspec/draftWeights";
import type { ModelSpec } from "../../sim/modelspec/types";
import { CatalogModelPicker, RankLocatorDialog } from "./CatalogModelPicker";
import {
  buildBuiltinCatalogWorkbenchHandoff,
  buildCatalogHardwareFallbackHref,
  resolveBuiltinCatalogModelFromParams,
  resolveCatalogDeployPlan,
  resolveCatalogVersionNotice,
} from "./catalogPlanLite";
import { copyValidatedCatalogContextParams, resolveLiteExperienceBackTarget } from "./experienceFrameLite";
import { type ModelFocus, ModelStructure } from "./ModelStructure";
import "./modelCatalogExplorer.css";

function clampLayer(raw: string | null, spec: ModelSpec): number {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n) || n < 0) return 0;
  const maxIndex = spec.numLayers + getCatalogDraftLayerCount(spec) - 1;
  return Math.min(Math.max(0, maxIndex), n);
}

function parseRankParam(raw: string | null): number {
  const parsed = Math.trunc(Number(raw));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

const NATIVE_VIEW_IDS = ["model", "layer", "arch", "play"] as const;
const NATIVE_MODEL_IDS = new Set(["glm-5-3-flash", "qwen3-30b-a3b", "qwen3-8b"]);
const EXPLORER_MODES = [
  ["整个模型", Box],
  ["单层结构", Layers3],
  ["二维架构", Network],
  ["计算演示", Play],
] as const;

const SAFE_CATALOG_RETURN_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function buildNativeTeachingHref(model: Model, focus: ModelFocus, params: URLSearchParams): string {
  const sp = new URLSearchParams();
  const modelId = model.id;
  if (modelId === "glm-5-3-flash") {
    sp.set("model", "glm-5-3-flash");
    const rawViewId = NATIVE_VIEW_IDS[focus.view] ?? "play";
    const viewId = focus.layer === 45 ? "layer" : rawViewId;
    sp.set("view", viewId);
    if (
      viewId === "layer" &&
      (focus.layer === 0 || focus.layer === 3 || focus.layer === 4 || focus.layer === 45)
    ) {
      sp.set("layer", String(focus.layer));
    }
  } else if (modelId === "qwen3-30b-a3b") {
    sp.set("model", "qwen3-8b");
    sp.set("variant", "30b-a3b");
    sp.set("view", NATIVE_VIEW_IDS[focus.view] ?? "play");
  } else if (modelId === "qwen3-8b") {
    sp.set("model", "qwen3-8b");
    sp.set("variant", "8b");
    sp.set("view", NATIVE_VIEW_IDS[focus.view] ?? "play");
  } else {
    const usesMla = model.spec.layers.some(
      (l) => l.attention.kind === "mla" || l.attention.kvLoraRank !== undefined,
    );
    if (usesMla) {
      sp.set("model", "glm-5-3-flash");
      sp.set("view", NATIVE_VIEW_IDS[focus.view] ?? "play");
    } else if (model.moe) {
      sp.set("model", "qwen3-8b");
      sp.set("variant", "30b-a3b");
      sp.set("view", NATIVE_VIEW_IDS[focus.view] ?? "play");
    } else {
      sp.set("model", "qwen3-8b");
      sp.set("variant", "8b");
      sp.set("view", NATIVE_VIEW_IDS[focus.view] ?? "play");
    }
    if (SAFE_CATALOG_RETURN_ID_RE.test(modelId) && !modelId.startsWith("local-")) {
      sp.set("returnCatalogId", modelId);
    }
  }
  copyValidatedCatalogContextParams(sp, params);
  if (focus.layer > 0 && !sp.has("layer")) {
    sp.set("returnLayer", String(focus.layer));
  }
  const fromPage = params.get("fromPage")?.trim();
  if (fromPage) sp.set("fromPage", fromPage);
  const fromAnchor = params.get("fromAnchor")?.trim();
  if (fromAnchor) sp.set("fromAnchor", fromAnchor);
  const qs = sp.toString();
  return qs ? `/model?${qs}` : "/model";
}

function resetFocus(layer = 0): ModelFocus {
  return { layer, view: 0, step: 0, expert: null };
}

export function ModelCatalogExplorer() {
  const [params, setSearchParams] = useSearchParams();
  const paramsQuery = params.toString();
  const [catalogPlanMod, setCatalogPlanMod] = useState<typeof import("./catalogPlan") | null>(null);
  const [initial] = useState(() => resolveBuiltinCatalogModelFromParams(params));
  const [m, setModel] = useState<Model>(initial.model);
  const [imported, setImported] = useState<Model[]>([]);
  const [notice, setNotice] = useState(() => (params.get("customModel")?.trim() ? "" : initial.error));
  const [oversizedNoticeDismissedFor, setOversizedNoticeDismissedFor] = useState<string | null>(null);
  const [versionNoticeDismissedFor, setVersionNoticeDismissedFor] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [rankLocatorOpen, setRankLocatorOpen] = useState(false);
  const [selectedRank, setSelectedRank] = useState(() => parseRankParam(params.get("rank")));
  const [focus, setFocus] = useState<ModelFocus>(() =>
    resetFocus(clampLayer(params.get("layer"), initial.model.spec)),
  );

  const modelSwitchRef = useRef<HTMLButtonElement>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const lastSyncedQueryRef = useRef(paramsQuery);
  const modelRef = useRef(m);
  modelRef.current = m;
  const importedRef = useRef(imported);
  importedRef.current = imported;
  const focusRef = useRef(focus);
  focusRef.current = focus;

  const isCatalogModel = useMemo(() => catalog.some((c) => c.id === m.id), [m.id]);
  const customParamKey = useMemo(() => {
    const raw = params.get("customModel")?.trim();
    return raw ? `${raw}::${params.get("name") ?? ""}` : null;
  }, [params]);
  const hasCustomModelParam = Boolean(customParamKey);
  const [catalogPlanError, setCatalogPlanError] = useState<string | null>(null);
  const [settledCustomKey, setSettledCustomKey] = useState<string | null>(null);
  const needsFullCatalogPlan = hasCustomModelParam || !isCatalogModel || rankLocatorOpen;

  useEffect(() => {
    if (!needsFullCatalogPlan && catalogPlanError) {
      setCatalogPlanError(null);
    }
  }, [needsFullCatalogPlan, catalogPlanError]);

  useEffect(() => {
    if (!needsFullCatalogPlan || catalogPlanMod || catalogPlanError) return;
    let cancelled = false;
    void import("./catalogPlan")
      .then((mod) => {
        if (!cancelled) {
          setCatalogPlanMod(mod);
          setCatalogPlanError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCatalogPlanError("自定义模型解析模块加载失败，请刷新页面重试或切换内置模型。");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [needsFullCatalogPlan, catalogPlanMod, catalogPlanError]);

  const isCustomModelPending = Boolean(
    customParamKey && settledCustomKey !== customParamKey && !catalogPlanError,
  );
  const isCustomHandoffGated = Boolean(customParamKey && (isCustomModelPending || catalogPlanError));

  const deployPlanKey = [
    params.get("card") ?? "",
    params.get("kv") ?? "",
    params.get("precision") ?? "",
    params.get("version") ?? "",
    params.get("maxLen") ?? "",
    params.get("nz") ?? "",
    params.get("bs") ?? "",
    params.get("hcclBuff") ?? "",
    params.get("graphMax") ?? "",
    params.get("v2") ?? "",
    params.get("tp") ?? "",
    params.get("pp") ?? "",
    params.get("dp") ?? "",
    params.get("pcp") ?? "",
    params.get("dcp") ?? "",
    params.get("ep") ?? "",
    params.get("sharedExpertDp") ?? "",
    params.get("sharedEpDp") ?? "",
    params.get("eplb") ?? "",
    params.get("dynamic") ?? "",
    params.get("redundantExperts") ?? "",
    params.get("eplbRedundant") ?? "",
    params.get("specTokens") ?? "",
    params.get("specMethod") ?? "",
    params.get("vit") ?? "",
  ].join("\0");
  // biome-ignore lint/correctness/useExhaustiveDependencies: deployPlanKey captures every URL parameter read by resolveCatalogDeployPlan so layer/rank changes skip re-evaluating deployment
  const plan = useMemo(() => resolveCatalogDeployPlan(m, paramsRef.current), [m, deployPlanKey]);
  const totalCards = Math.max(1, plan.fourQuestions.q2Capacity.currentTotalCards);
  const rank = Math.max(0, Math.min(Math.trunc(selectedRank), totalCards - 1));

  const workbenchHandoff = useMemo(() => {
    if (isCustomHandoffGated) {
      return { href: "/tools", customModelOversized: false };
    }
    if (isCatalogModel) {
      return buildBuiltinCatalogWorkbenchHandoff(m, plan, params, rank);
    }
    if (catalogPlanMod) {
      return catalogPlanMod.buildCatalogWorkbenchHandoff(m, plan, params, rank);
    }
    return { href: "/tools", customModelOversized: false };
  }, [isCustomHandoffGated, isCatalogModel, catalogPlanMod, m, plan, params, rank]);

  const hardwareHref = useMemo(
    () =>
      rankLocatorOpen && catalogPlanMod
        ? catalogPlanMod.buildCatalogHardwareHref(m, plan, rank, params)
        : buildCatalogHardwareFallbackHref(plan, rank),
    [rankLocatorOpen, catalogPlanMod, m, plan, rank, params],
  );
  const fromPageRaw = params.get("fromPage")?.trim() || "";
  const [fromPageTitle, setFromPageTitle] = useState<string | null>(null);
  useEffect(() => {
    if (!fromPageRaw) {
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
        setFromPageTitle(found ? paramDisplay.pageDisplayTitle(found) : null);
      })
      .catch(() => {
        if (!cancelled) setFromPageTitle(null);
      });
    return () => {
      cancelled = true;
    };
  }, [fromPageRaw]);
  const backTarget = useMemo(
    () => (params.has("fromPage") ? resolveLiteExperienceBackTarget(params, fromPageTitle) : null),
    [params, fromPageTitle],
  );
  const nativeModelHref = useMemo(() => buildNativeTeachingHref(m, focus, params), [m, focus, params]);

  // Resolve ?customModel= deep links asynchronously once the full catalogPlan module loads
  const lastResolvedCustomRef = useRef<string | null>(null);
  useEffect(() => {
    const customKey = customParamKey;
    if (!customKey || !catalogPlanMod || lastResolvedCustomRef.current === customKey) return;
    lastResolvedCustomRef.current = customKey;
    const resolved = catalogPlanMod.resolveCatalogModelFromParams(params);
    const isCatalogResolved = catalog.some((c) => c.id === resolved.model.id);
    const matchedImported = isCatalogResolved
      ? null
      : (importedRef.current.find(
          (item) =>
            item.source.compactConfigJson === resolved.model.source.compactConfigJson &&
            item.name === resolved.model.name,
        ) ?? null);
    const nextModel = matchedImported ?? resolved.model;
    const nextLayer = clampLayer(params.get("layer"), nextModel.spec);
    if (nextModel.id !== modelRef.current.id) {
      modelRef.current = nextModel;
      setModel(nextModel);
      if (!isCatalogResolved && !matchedImported) {
        setImported((prev) => [nextModel, ...prev.filter((item) => item.id !== nextModel.id)]);
      }
      const nextFocus = resetFocus(nextLayer);
      focusRef.current = nextFocus;
      setFocus(nextFocus);
    }
    setSettledCustomKey(customKey);
    setNotice(resolved.error);
  }, [catalogPlanMod, customParamKey, params]);

  // Sync external URL changes (browser Back/Forward or deep links) without discarding in-memory `imported` models.
  useEffect(() => {
    if (paramsQuery === lastSyncedQueryRef.current) return;
    lastSyncedQueryRef.current = paramsQuery;
    const customRaw = params.get("customModel")?.trim();
    if (customRaw && !catalogPlanMod) {
      lastResolvedCustomRef.current = null;
      return;
    }
    const requestedId = params.get("id")?.trim();
    const inMemoryById =
      requestedId && !customRaw
        ? (importedRef.current.find((item) => item.id === requestedId) ?? null)
        : null;
    const resolved = inMemoryById
      ? { model: inMemoryById, error: "" }
      : customRaw && catalogPlanMod
        ? catalogPlanMod.resolveCatalogModelFromParams(params)
        : resolveBuiltinCatalogModelFromParams(params);
    if (customRaw) {
      lastResolvedCustomRef.current = `${customRaw}::${params.get("name") ?? ""}`;
    } else {
      lastResolvedCustomRef.current = null;
    }
    const isCatalogResolved = catalog.some((c) => c.id === resolved.model.id);
    const matchedImported = isCatalogResolved
      ? null
      : (inMemoryById ??
        importedRef.current.find(
          (item) =>
            item.source.compactConfigJson === resolved.model.source.compactConfigJson &&
            item.name === resolved.model.name,
        ) ??
        null);
    const nextModel = matchedImported ?? resolved.model;
    const nextLayer = clampLayer(params.get("layer"), nextModel.spec);
    const nextRank = parseRankParam(params.get("rank"));

    const modelChanged = nextModel.id !== modelRef.current.id;
    if (modelChanged) {
      modelRef.current = nextModel;
      setModel(nextModel);
      if (!isCatalogResolved && !matchedImported) {
        setImported((prev) => [nextModel, ...prev.filter((item) => item.id !== nextModel.id)]);
      }
      const nextFocus = resetFocus(nextLayer);
      focusRef.current = nextFocus;
      setFocus(nextFocus);
    } else if (nextLayer !== focusRef.current.layer) {
      const nextFocus = { ...focusRef.current, layer: nextLayer, step: 0, expert: null };
      focusRef.current = nextFocus;
      setFocus(nextFocus);
    }
    setSelectedRank(nextRank);
    setNotice(resolved.error);
  }, [catalogPlanMod, params, paramsQuery]);

  useEffect(() => {
    document.title = `${m.name} · 模型目录 · AI Infra`;
  }, [m.name]);

  const handleSelectModel = useCallback(
    (next: Model) => {
      const isCatalogNext = catalog.some((c) => c.id === next.id);
      modelRef.current = next;
      setModel(next);
      const nextFocus = resetFocus(0);
      focusRef.current = nextFocus;
      setFocus(nextFocus);
      setSelectedRank(0);
      setNotice("");
      setOversizedNoticeDismissedFor(null);
      setPickerOpen(false);
      if (!isCatalogNext) {
        setImported((prev) => [next, ...prev.filter((item) => item.id !== next.id)]);
      }

      const sp = new URLSearchParams(paramsRef.current);
      sp.set("catalog", "1");
      sp.delete("preset");
      sp.delete("customModel");
      sp.delete("name");
      sp.delete("layer");
      sp.delete("rank");
      sp.set("id", next.id);
      const nextQuery = sp.toString();
      if (nextQuery !== paramsRef.current.toString()) {
        lastSyncedQueryRef.current = nextQuery;
        setSearchParams(sp);
      }
    },
    [setSearchParams],
  );

  const handleSetFocus: Dispatch<SetStateAction<ModelFocus>> = useCallback(
    (action) => {
      const prev = focusRef.current;
      const next = typeof action === "function" ? action(prev) : action;
      focusRef.current = next;
      setFocus(next);
      if (next.layer !== prev.layer) {
        const sp = new URLSearchParams(paramsRef.current);
        sp.set("catalog", "1");
        if (next.layer > 0) sp.set("layer", String(next.layer));
        else sp.delete("layer");
        const nextQuery = sp.toString();
        if (nextQuery !== paramsRef.current.toString()) {
          lastSyncedQueryRef.current = nextQuery;
          setSearchParams(sp, { replace: true });
        }
      }
    },
    [setSearchParams],
  );

  const handleSelectRank = useCallback(
    (nextRank: number) => {
      const clamped = Math.max(0, Math.min(Math.trunc(nextRank), totalCards - 1));
      setSelectedRank(clamped);
      const sp = new URLSearchParams(paramsRef.current);
      sp.set("catalog", "1");
      if (clamped > 0) sp.set("rank", String(clamped));
      else sp.delete("rank");
      const nextQuery = sp.toString();
      if (nextQuery !== paramsRef.current.toString()) {
        lastSyncedQueryRef.current = nextQuery;
        setSearchParams(sp, { replace: true });
      }
    },
    [setSearchParams, totalCards],
  );

  const rawVersionParam = params.get("version")?.trim() ?? "";
  const versionRedirectNotice = useMemo(() => resolveCatalogVersionNotice(params), [params]);
  const activeNotice =
    catalogPlanError ||
    notice ||
    (versionRedirectNotice && versionNoticeDismissedFor !== rawVersionParam ? versionRedirectNotice : "") ||
    (oversizedNoticeDismissedFor === m.id ? "" : (workbenchHandoff.notice ?? ""));
  const visionAvailable = Boolean(plan.visionEncoderAvailable && plan.visionEncoderLedger);
  const visionLedger = plan.visionEncoderLedger ?? null;
  const includeVisionEncoder = Boolean(plan.inputSummary.includeVisionEncoder && visionAvailable);
  const draftCount = getCatalogDraftLayerCount(m.spec);
  const isNativeTeaching = NATIVE_MODEL_IDS.has(m.id);
  const vlmDisclosureText =
    includeVisionEncoder && visionLedger?.includedInBudget
      ? `含视觉编码器（ViT + EC-Cache +${(visionLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB/Die）`
      : "仅文本主干（不含视觉编码器 ViT 显存）";

  const handleToggleVision = useCallback(
    (nextVit: boolean) => {
      const sp = new URLSearchParams(paramsRef.current);
      sp.set("catalog", "1");
      if (nextVit) sp.set("vit", "1");
      else sp.delete("vit");
      const nextQuery = sp.toString();
      if (nextQuery !== paramsRef.current.toString()) {
        lastSyncedQueryRef.current = nextQuery;
        setSearchParams(sp, { replace: true });
      }
    },
    [setSearchParams],
  );

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mc st st-standalone"
      data-active-tab="model"
      data-testid="catalog-explorer"
    >
      <div className="mc-head">
        <div className="st-identity">
          {backTarget && (
            <Link className="mc-back-link" to={backTarget.to} aria-label="返回章节" title={backTarget.label}>
              <ChevronLeft />
            </Link>
          )}
          <button
            ref={modelSwitchRef}
            className="st-model-switch"
            type="button"
            disabled={isCustomModelPending}
            onClick={() => {
              if (!isCustomModelPending) setPickerOpen(true);
            }}
            aria-label={`选择部署模型，当前为 ${m.name}`}
            aria-haspopup="dialog"
            title={isCustomModelPending ? "正在解析自定义模型配置…" : m.name}
          >
            <span className="st-crumb">{m.name}</span>
            <ChevronsUpDown />
          </button>
          <span className="mc-head-sep" aria-hidden="true" />
          <div
            className="mc-head-meta"
            title={`主干参数 ${fmtCount(m.backbone)} · 每 token 激活 ${fmtCount(m.params.active)}`}
          >
            <span>
              {m.spec.numLayers}层{draftCount > 0 ? `+${draftCount}` : ""}
            </span>
            <span className="mc-head-dot" aria-hidden="true">
              ·
            </span>
            <span>
              {fmtCount(m.backbone)} / {fmtCount(m.params.active)}
            </span>
          </div>
        </div>
        <fieldset className="mx-modes mc-head-modes" aria-label="模型视图模式">
          {EXPLORER_MODES.map(([label, Icon], i) => (
            <button
              type="button"
              key={label}
              aria-pressed={focus.view === i}
              onClick={() => handleSetFocus((prev) => ({ ...prev, view: i }))}
            >
              <Icon aria-hidden="true" />
              {label}
            </button>
          ))}
        </fieldset>
        <div className="st-tools">
          {isCustomHandoffGated ? (
            <>
              <button
                type="button"
                className="mc-head-link"
                disabled
                aria-busy={isCustomModelPending || undefined}
                title={catalogPlanError ?? "正在解析自定义模型配置，解析完成后开放 3D 跳转"}
              >
                {catalogPlanError ? "3D 教学不可用" : "解析模型中…"}
              </button>
              <button
                type="button"
                className="mc-btn st-save"
                disabled
                aria-busy={isCustomModelPending || undefined}
                title={catalogPlanError ?? "正在解析自定义模型配置，解析完成后开放带入工作台"}
              >
                {catalogPlanError ? "带入不可用" : "解析中…"}
              </button>
            </>
          ) : (
            <>
              <Link
                className="mc-head-link"
                to={nativeModelHref}
                title={
                  isNativeTeaching
                    ? "打开该模型的 3D 逐层前向教学舞台"
                    : "当前模型暂无专属 3D 舞台，打开近似代表架构（Qwen3 / GLM）3D 前向并保留返回当前目录参数"
                }
                data-native-teaching={isNativeTeaching ? "true" : undefined}
                data-fallback={isNativeTeaching ? undefined : "true"}
              >
                {isNativeTeaching ? "3D 逐层教学模型" : "代表架构 3D 教学"}
              </Link>
              <Link
                className="mc-btn st-save"
                to={workbenchHandoff.href}
                title={workbenchHandoff.notice}
                data-custom-oversized={workbenchHandoff.customModelOversized ? "true" : undefined}
              >
                带入工作台
              </Link>
            </>
          )}
        </div>
      </div>

      {activeNotice && (
        <div className="st-notice" role="alert">
          <span>{activeNotice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => {
              if (catalogPlanError) setCatalogPlanError(null);
              else if (notice) setNotice("");
              else if (versionRedirectNotice && versionNoticeDismissedFor !== rawVersionParam) {
                setVersionNoticeDismissedFor(rawVersionParam);
              } else setOversizedNoticeDismissedFor(m.id);
            }}
          >
            <X />
          </button>
        </div>
      )}

      {visionAvailable && visionLedger ? (
        <div className="st-vlm-bar" role="status" data-testid="catalog-vlm-banner">
          <fieldset
            className="st-vlm-toggle"
            aria-label="多模态显存口径"
            data-testid="catalog-vlm-vit-toggle"
          >
            <button
              type="button"
              aria-pressed={!includeVisionEncoder}
              data-testid="catalog-vlm-mode-text"
              onClick={() => handleToggleVision(false)}
            >
              仅文本主干
            </button>
            <button
              type="button"
              aria-pressed={includeVisionEncoder}
              data-testid="catalog-vlm-mode-vit"
              onClick={() => handleToggleVision(true)}
            >
              含视觉编码器 (ViT + EC-Cache)
            </button>
          </fieldset>
          {m.spec.visionConfigOmitted && (
            <em className="mx-vlm-disclosure" data-testid="mx-vlm-text-only-disclosure">
              {vlmDisclosureText}
            </em>
          )}
          <span className="st-vlm-note">
            {includeVisionEncoder ? (
              <>
                PP-0 单 Die 已计入 <b>+{(visionLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB</b>
                （ViT {(visionLedger.weightsPerRankBytes / GIB).toFixed(2)} + 激活{" "}
                {(visionLedger.activationPeakBytes / GIB).toFixed(2)} + EC-Cache{" "}
                {(visionLedger.ecCachePoolBytes / GIB).toFixed(2)} GiB · {visionLedger.referenceImageEdge}px ≈{" "}
                {visionLedger.visualTokensPerImage} 视觉 token
                {visionLedger.epdKvToEcTransferRatio
                  ? ` · EPD E→P 较 KV 省 ${visionLedger.epdKvToEcTransferRatio.toFixed(1)}×`
                  : ""}
                ）
              </>
            ) : (
              <>
                当前仅按 <code>text_config</code> 核算语言主干；开启后将叠加约{" "}
                <b>+{(visionLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB/Die</b>（ViT 权重 + 激活 +
                EC-Cache），并在「带入工作台」时无损继承。
              </>
            )}
          </span>
        </div>
      ) : m.spec.visionConfigOmitted ? (
        <div className="st-vlm-bar" role="status" data-testid="catalog-vlm-banner">
          <em className="mx-vlm-disclosure" data-testid="mx-vlm-text-only-disclosure">
            {vlmDisclosureText}
          </em>
          <span className="st-vlm-note">
            当前显存与结构剖面仅覆盖语言主干（<code>text_config</code>）。
          </span>
        </div>
      ) : null}

      <div className="st-catalog">
        <ModelStructure
          key={m.id}
          m={m}
          plan={plan}
          rank={rank}
          select={handleSelectRank}
          focus={focus}
          setFocus={handleSetFocus}
          locate={() => {
            if (!isCustomHandoffGated) setRankLocatorOpen(true);
          }}
          preserveParams={params}
          hideHeader
        />
      </div>

      {pickerOpen && !isCustomModelPending && (
        <CatalogModelPicker
          current={m}
          imported={imported}
          returnFocusTo={modelSwitchRef}
          onSelect={handleSelectModel}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {rankLocatorOpen && !isCustomHandoffGated && (
        <RankLocatorDialog
          plan={plan}
          rank={rank}
          hardwareHref={hardwareHref}
          workbenchHref={workbenchHandoff.href}
          workbenchNotice={workbenchHandoff.notice}
          onSelectRank={handleSelectRank}
          onClose={() => setRankLocatorOpen(false)}
        />
      )}
    </main>
  );
}
