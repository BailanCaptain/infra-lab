import { ChevronLeft, ChevronsUpDown, Network, Play, X } from "lucide-react";
import {
  type Dispatch,
  lazy,
  type SetStateAction,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useSearchParams } from "react-router";
import { catalog, getCatalogModel, type Model } from "../../sim/modelspec/catalog";
import { GIB } from "../../sim/modelspec/deploy/types";
import { getCatalogDraftLabel, getCatalogDraftLayerCount } from "../../sim/modelspec/draftWeights";
import { classifyAttentionRecipe } from "../../sim/modelspec/inferenceFingerprint";
import { isModelslimLoaded, modelslimLoader } from "../../sim/modelspec/modelslim";
import type { ModelSpec } from "../../sim/modelspec/types";
import { CatalogModelPicker, RankLocatorDialog } from "./CatalogModelPicker";
import {
  buildBuiltinCatalogWorkbenchHandoff,
  catalogDeployPlanKey,
  isBuiltinCatalogModel,
  loadCatalogCheckpoint,
  resolveBuiltinCatalogModelFromParams,
  resolveCatalogDeployPlan,
  resolveCatalogVersionNotice,
} from "./catalogPlanLite";
import {
  buildNativeTeachingHref,
  NATIVE_MODEL_IDS,
  resolveLiteExperienceBackTarget,
} from "./experienceFrameLite";
import { ModelExperienceHeader } from "./ModelExperienceHeader";
import { type ModelFocus, ModelStructure } from "./ModelStructure";
import "./modelCatalogExplorer.css";

// Keep the scene's rendering helpers out of the explorer's static closure.
const XrayComparison = lazy(() =>
  import("./XrayFacts").then(({ XrayComparison }) => ({ default: XrayComparison })),
);
const classicPairs = [
  ["qwen3-8b", "qwen3.5-397b-a17b", "Qwen3 8B ↔ 3.5 397B"],
  ["deepseek-v3-mla", "deepseek-v3.2", "DeepSeek V3 ↔ V3.2"],
  ["glm-5-3-flash", "glm-5.4", "GLM-5.3 Flash ↔ 5.4"],
  ["glm-5.4", "deepseek-v4-1-flash", "GLM-5.4 ↔ V4.1 Flash"],
] as const;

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

const sections = ["", "layer", "arch", "compute"];
const recipes = new Set(catalog.map((m) => classifyAttentionRecipe(m.spec)));

export function ModelCatalogExplorer() {
  const [url, setSearchParams] = useSearchParams();
  // The router transitions asynchronously. Commit a local selection immediately
  // so a second input cannot edit the prior view while navigation is pending.
  const [pending, setPending] = useState({ base: url, next: url });
  const params = pending.base === url ? pending.next : url;
  const [catalogPlanMod, setCatalogPlanMod] = useState<typeof import("./catalogPlan") | null>(null);
  const [imported, setImported] = useState<Model[]>([]);
  const [oversizedNoticeDismissedFor, setOversizedNoticeDismissedFor] = useState<string | null>(null);
  const [versionNoticeDismissedFor, setVersionNoticeDismissedFor] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [rankLocatorOpen, setRankLocatorOpen] = useState(false);
  const modelSwitchRef = useRef<HTMLButtonElement>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const [catalogPlanError, setCatalogPlanError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState("");
  const hasCustom = !!params.get("customModel")?.trim();
  const id = params.get("id") || params.get("preset");
  const needsFullCatalogPlan = hasCustom || id?.startsWith("local-") || rankLocatorOpen;
  const revision = params.get("weightRev");
  const checkpointReady = useSyncExternalStore(
    modelslimLoader.subscribe,
    isModelslimLoaded,
    isModelslimLoaded,
  );
  const [failedRevision, setFailedRevision] = useState<string | null>(null);
  useEffect(() => {
    if (hasCustom || checkpointReady) return;
    let cancelled = false;
    void loadCatalogCheckpoint(revision)?.catch(() => {
      if (!cancelled) setFailedRevision(revision);
    });
    return () => {
      cancelled = true;
    };
  }, [revision, hasCustom, checkpointReady]);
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

  // Only identity fields can change the resolved checkpoint. Moving a probe must
  // not parse config.json again or generate a new local id.
  const identity = new URLSearchParams();
  for (const k of ["id", "preset", "weightRev", "customModel", "name"])
    if (params.has(k)) identity.set(k, params.get(k)!);
  // With no identity, the remaining fields distinguish a bare catalog from
  // an older workbench handoff which lost its custom configuration.
  const modelKey = id?.trim() || hasCustom ? identity.toString() : params.toString();
  const resolver = hasCustom ? catalogPlanMod?.resolveCatalogModelFromParams : undefined;
  const result = useMemo(() => {
    const p = new URLSearchParams(modelKey);
    const local = imported.find((item) => item.id === p.get("id"));
    if (local && !p.has("customModel")) return { model: local, error: "", blocked: false };
    return resolver ? resolver(p) : resolveBuiltinCatalogModelFromParams(p, checkpointReady);
  }, [modelKey, imported, resolver, checkpointReady]);
  const m = result.model;
  const isCustomModelPending = hasCustom && !resolver && !catalogPlanError;
  const blocked = Boolean(result.blocked || (hasCustom && catalogPlanError));
  const isCustomHandoffGated = blocked || isCustomModelPending;
  const checkpointError =
    !checkpointReady && revision && revision === failedRevision
      ? "公开权重目录加载失败，当前按未绑定权重估算。请刷新重试。"
      : "";
  const notice = catalogPlanError || (dismissed === modelKey ? "" : checkpointError || result.error);
  const deployPlanKey = catalogDeployPlanKey(params);
  const plan = useMemo(
    () => resolveCatalogDeployPlan(m, new URLSearchParams(deployPlanKey)),
    [m, deployPlanKey],
  );
  const totalCards = Math.max(1, plan.fourQuestions.q2Capacity.currentTotalCards);
  const rank = Math.min(parseRankParam(params.get("rank")), totalCards - 1);
  const layer = clampLayer(params.get("layer"), m.spec);
  const view = Math.max(0, sections.indexOf(params.get("section") ?? ""));
  const [selection, setSelection] = useState({ model: m, layer, step: 0, expert: null as number | null });
  const focus: ModelFocus =
    selection.model === m && selection.layer === layer
      ? { view, layer, step: selection.step, expert: selection.expert }
      : { view, layer, step: 0, expert: null };
  const focusRef = useRef(focus);
  focusRef.current = focus;

  const update = useCallback(
    (sp: URLSearchParams, replace = true) => {
      if (sp.toString() === paramsRef.current.toString()) return;
      paramsRef.current = sp;
      setPending({ base: url, next: sp });
      setSearchParams(sp, { replace });
    },
    [setSearchParams, url],
  );

  const handleSetFocus: Dispatch<SetStateAction<ModelFocus>> = useCallback(
    (action) => {
      const prev = focusRef.current;
      const next = typeof action === "function" ? action(prev) : action;
      if (next === prev) return;
      focusRef.current = next;
      setSelection({ model: m, layer: next.layer, step: next.step, expert: next.expert });
      if (next.layer !== prev.layer || next.view !== prev.view) {
        const sp = new URLSearchParams(paramsRef.current);
        if (next.layer) sp.set("layer", String(next.layer));
        else sp.delete("layer");
        if (next.view) sp.set("section", sections[next.view]!);
        else sp.delete("section");
        update(sp);
      }
    },
    [m, update],
  );

  const handleSelectRank = useCallback(
    (r: number) => {
      const sp = new URLSearchParams(paramsRef.current);
      sp.set("rank", String(Math.max(0, Math.min(totalCards - 1, Math.trunc(r)))));
      update(sp);
    },
    [totalCards, update],
  );
  const isCatalogModel = isBuiltinCatalogModel(m);
  const workbenchHandoff = useMemo(() => {
    if (!isCustomHandoffGated) {
      if (isCatalogModel) return buildBuiltinCatalogWorkbenchHandoff(m, plan, params, rank);
      if (catalogPlanMod) return catalogPlanMod.buildCatalogWorkbenchHandoff(m, plan, params, rank);
    }
    return null;
  }, [isCustomHandoffGated, isCatalogModel, catalogPlanMod, m, plan, params, rank]);
  const handoffNotice =
    workbenchHandoff?.notice ??
    (needsFullCatalogPlan && !catalogPlanMod ? (catalogPlanError ?? "正在加载部署交接模块…") : undefined);
  const workbenchHref =
    handoffNotice || workbenchHandoff?.customModelOversized ? null : (workbenchHandoff?.href ?? null);
  const hardwareHref = useMemo(
    () =>
      rankLocatorOpen && catalogPlanMod && workbenchHref
        ? catalogPlanMod.buildCatalogHardwareHref(m, plan, rank, params)
        : null,
    [rankLocatorOpen, catalogPlanMod, workbenchHref, m, plan, rank, params],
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

  const nativeModelHref = !workbenchHref ? null : buildNativeTeachingHref(m, focus, params);
  const compareId = params.get("compare");
  const choices = useMemo(() => {
    if (!compareId || getCatalogModel(compareId)) return catalog;
    const { model } = resolveBuiltinCatalogModelFromParams(new URLSearchParams({ id: compareId }));
    return model.id === compareId ? [...catalog, model] : catalog;
  }, [compareId]);
  const second = choices.find((c) => c.id === compareId && c.id !== m.id);
  const comparing = view === 0 && !!second;
  function selectPair(next: Model, other?: Model) {
    const sp = new URLSearchParams(paramsRef.current);
    if (next.id !== m.id || isCustomHandoffGated) {
      for (const k of ["preset", "customModel", "name", "layer", "rank", "weightRev"]) sp.delete(k);
      sp.set("id", next.id);
      if (!isBuiltinCatalogModel(next))
        setImported((prev) => [next, ...prev.filter((item) => item.id !== next.id)]);
      setSelection({ model: next, layer: 0, step: 0, expert: null });
    }
    sp.delete("section");
    if (other && other.id !== next.id) sp.set("compare", other.id);
    else sp.delete("compare");
    setDismissed("");
    setPickerOpen(false);
    setOversizedNoticeDismissedFor(null);
    update(sp, false);
  }
  function toggleComparison() {
    const pair = classicPairs.find(([a, b]) => a === m.id || b === m.id) ?? classicPairs[0];
    selectPair(m, comparing ? undefined : getCatalogModel(pair[0] === m.id ? pair[1] : pair[0]));
  }
  useEffect(() => {
    document.title = isCustomHandoffGated ? "自定义模型 · AI Infra" : `${m.name} · 模型探索 · AI Infra`;
  }, [m.name, isCustomHandoffGated]);
  const rawVersionParam = params.get("version")?.trim() ?? "";
  const versionRedirectNotice = useMemo(() => resolveCatalogVersionNotice(params), [params]);
  const activeNotice =
    notice ||
    (versionRedirectNotice && versionNoticeDismissedFor !== rawVersionParam ? versionRedirectNotice : "") ||
    (oversizedNoticeDismissedFor === m.id ? "" : (workbenchHandoff?.notice ?? ""));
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
      update(sp);
    },
    [update],
  );

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mc st st-standalone"
      data-view={view}
      data-active-tab="model"
      data-testid="catalog-explorer"
    >
      <ModelExperienceHeader
        view={view}
        nativeHref={nativeModelHref}
        isNative={isNativeTeaching}
        onView={(v) => handleSetFocus((prev) => ({ ...prev, view: v }))}
      >
        <button
          type="button"
          aria-pressed={view === 2}
          onClick={() => handleSetFocus((prev) => ({ ...prev, view: 2 }))}
        >
          <Network />
          二维架构
        </button>
        <button
          type="button"
          aria-pressed={view === 3}
          onClick={() => handleSetFocus((prev) => ({ ...prev, view: 3 }))}
        >
          <Play />
          计算演示
        </button>
      </ModelExperienceHeader>
      <div className="mc-head">
        <div className="st-identity">
          {backTarget && (
            <Link className="mc-back-link" to={backTarget.to} aria-label="返回章节" title={backTarget.label}>
              <ChevronLeft />
            </Link>
          )}
          <div className="mc-title">
            {view === 0 && (
              <small>
                MODEL INFERENCE X-RAY　{catalog.length} 预设 / {recipes.size} 类架构
              </small>
            )}
            <div className="mc-name">
              <button
                ref={modelSwitchRef}
                type="button"
                className="st-model-switch"
                disabled={isCustomModelPending}
                onClick={() => setPickerOpen(true)}
                aria-label={isCustomHandoffGated ? "重新选择模型" : `选择部署模型，当前为 ${m.name}`}
                aria-haspopup="dialog"
              >
                <span className="st-crumb">{isCustomHandoffGated ? "自定义模型" : m.name}</span>
                <ChevronsUpDown />
              </button>
              {!isCustomHandoffGated && (
                <span className="mc-head-meta">
                  {classifyAttentionRecipe(m.spec)}　{m.spec.numLayers} 层
                  {draftCount > 0 && ` + ${getCatalogDraftLabel(m.spec)} ×${draftCount}`}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="st-tools">
          {!isCustomHandoffGated && (
            <span className="mc-context">
              {plan.selectedPool === "decode"
                ? "Decode · "
                : plan.selectedPool === "prefill"
                  ? "Prefill · "
                  : ""}
              {plan.card.family} · TP{plan.inputSummary.tpSize} DP{plan.inputSummary.dpSize} · R{rank}
            </span>
          )}
          {view === 0 && !isCustomHandoffGated && (
            <button className="mc-btn" type="button" aria-pressed={comparing} onClick={toggleComparison}>
              {comparing ? "退出对比" : "＋ 对比另一模型"}
            </button>
          )}
          {!workbenchHref ? (
            <button type="button" className="mc-btn st-save" disabled title={handoffNotice}>
              {isCustomModelPending || (!blocked && !catalogPlanMod) ? "解析中…" : "带入不可用"}
            </button>
          ) : (
            <Link className="mc-btn st-save" to={workbenchHref}>
              带入工作台
            </Link>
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
              else if (notice) setDismissed(modelKey);
              else if (versionRedirectNotice && versionNoticeDismissedFor !== rawVersionParam) {
                setVersionNoticeDismissedFor(rawVersionParam);
              } else setOversizedNoticeDismissedFor(m.id);
            }}
          >
            <X />
          </button>
        </div>
      )}

      {isCustomHandoffGated ? (
        <p className="st-notice">
          {isCustomModelPending ? "正在解析 config.json…" : "未能恢复自定义模型，请重新导入 config.json。"}
        </p>
      ) : comparing && second ? (
        <div className="st-catalog">
          <div className="mx-workspace xr-workspace">
            <Suspense
              fallback={
                <p role="status">
                  正在对照 {m.name} 与 {second.name}…
                </p>
              }
            >
              <XrayComparison
                classicPairs={classicPairs}
                primary={m}
                secondary={second}
                plan={plan}
                choices={choices}
                onPair={selectPair}
              />
            </Suspense>
          </div>
        </div>
      ) : (
        <>
          {plan.selectedPool === "decode" && m.spec.visionConfigOmitted ? (
            <div className="st-vlm-bar">Decode 池仅运行语言主干，视觉编码器由 Prefill 池承载。</div>
          ) : visionAvailable && visionLedger ? (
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
                    {(visionLedger.ecCachePoolBytes / GIB).toFixed(2)} GiB · {visionLedger.referenceImageEdge}
                    px ≈ {visionLedger.visualTokensPerImage} 视觉 token
                    {visionLedger.epdKvToEcTransferRatio
                      ? ` · EPD E→P 较 KV 省 ${visionLedger.epdKvToEcTransferRatio.toFixed(1)}×`
                      : ""}
                    ）
                  </>
                ) : (
                  <>
                    开启后 PP-0 另计 ViT 权重、激活及 EC-Cache，约{" "}
                    <b>+{(visionLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB/Die</b>。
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
              locate={() => setRankLocatorOpen(true)}
              preserveParams={params}
              hideHeader
              disableTeaching={!nativeModelHref}
            />
          </div>
        </>
      )}
      {pickerOpen && !isCustomModelPending && (
        <CatalogModelPicker
          current={m}
          imported={imported}
          returnFocusTo={modelSwitchRef}
          onSelect={(next) => selectPair(next, second)}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {rankLocatorOpen && !isCustomHandoffGated && (
        <RankLocatorDialog
          plan={plan}
          rank={rank}
          hardwareHref={hardwareHref}
          workbenchHref={workbenchHref}
          workbenchNotice={handoffNotice}
          onSelectRank={handleSelectRank}
          onClose={() => setRankLocatorOpen(false)}
        />
      )}
    </main>
  );
}
