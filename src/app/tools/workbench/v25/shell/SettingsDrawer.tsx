import { X } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AscendKnobSpec } from "../../../../../sim/knobs/types";
import { getCatalogModel } from "../../../../../sim/modelspec/catalog";
import { GIB } from "../../../../../sim/modelspec/deploy/types";
import type { WeightPrecision } from "../../../../../sim/modelspec/deployCalculator";
import { type AscendCalcCardId, getAscendCalcCard } from "../../../../../sim/modelspec/deployCards";
import {
  checkpoints,
  ensureModelslimLoaded,
  isModelslimLoaded,
} from "../../../../../sim/modelspec/modelslim";
import {
  isNativeFloat,
  KV_CACHE_DTYPES,
  kvDtypeBytes,
  WEIGHT_PRECISION_REGISTRY,
} from "../../../../../sim/modelspec/precisions";
import type { SlimRecipe } from "../../../../../sim/modelspec/slimRecipe";
import type { AisBenchImportResult } from "../../../../../sim/pareto/a3/aisBenchImport";
import type { PdGatewayPolicy } from "../../../../../sim/pareto/a3/pdEvents";
import {
  buildSmartXpydPatch,
  buildSyncDecodeFromPrefillPatch,
  type PdPoolRole,
  type PoolEditablePatch,
} from "../../../../../sim/pareto/a3/pdPoolConfig";
import { defaultRuntimeLoad } from "../../../../../sim/pareto/a3/workbenchSnapshots";
import type {
  WorkbenchConfigOverrides,
  WorkbenchDeploymentReport,
} from "../../../../../sim/pareto/a3/workbenchTrace";
import { DEFAULT_V25_SLO, type Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { ASCEND_TARGET_VERSIONS, type RuleVersion } from "../../../../../sim/rules/types";
import {
  formatVersionProvenanceNotice,
  formatVersionProvenanceSource,
  type VersionProvenance,
} from "../../../../../sim/rules/versionNormalization";
import type { ClassifiedScriptParam } from "../../types";
import { buildIsolatedPoolPatch, type WorkbenchModelPresetOption } from "../../workbenchDeployBridge";
import { ASCEND_CALC_CARDS, formatPrecisionLabel } from "../../workbenchSimBridge";
import { SettingsImportTab, SettingsSloTab } from "./SettingsDrawerTabs";
import { GOLDEN_RECIPE_CONFIGS_V25, type GoldenRecipeIdV25 } from "./urlCodecV25";

export type SettingsDrawerTabId = "model" | "slo" | "import";

export interface SettingsDrawerProps {
  readonly isOpen: boolean;
  readonly initialTab?: SettingsDrawerTabId;
  readonly initialPool?: PdPoolRole;
  readonly focusTarget?: "default" | "script";
  readonly highlightedKnobId?: string | null;
  readonly returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
  readonly modelPresets: readonly WorkbenchModelPresetOption[];
  readonly selectedModelId: string;
  readonly activeReport: WorkbenchDeploymentReport;
  readonly versionProvenance?: VersionProvenance | null;
  readonly scriptText: string;
  readonly rawTrafficCsv: string;
  readonly classifiedParams: readonly ClassifiedScriptParam[];
  readonly slo: Slo;
  readonly modern?: boolean;
  readonly onClose: () => void;
  readonly onSelectModelPreset: (presetId: string) => void;
  readonly onPatchDraftB: (patch: Partial<WorkbenchConfigOverrides>) => void;
  readonly onSwitchTopology: (topology: "mixed" | "pd") => void;
  readonly onLoadGoldenRecipe: (recipeId: GoldenRecipeIdV25) => void;
  readonly onChangeSlo: (next: Slo) => void;
  readonly onApplyScript: (nextScript: string) => string | null;
  readonly onImportConfigJson: (jsonText: string) => string | null;
  readonly onImportTrafficCsv: (csvText: string) => string | null;
  readonly onImportAisBench: (result: AisBenchImportResult) => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const PREFERRED_PRECISION_ORDER: readonly WeightPrecision[] = [
  "w8a8_dynamic",
  "w8a8",
  "bf16",
  "fp16",
  "w4a8",
  "fp8_block",
  "hif8",
  "mxfp8",
  "mxfp4",
  "w8a8sc_310p",
];

function buildPrecisionOptionsForFamily(
  family: ReturnType<typeof getAscendCalcCard>["family"],
  current: WeightPrecision,
): readonly { readonly value: WeightPrecision; readonly label: string }[] {
  const familySpecs = WEIGHT_PRECISION_REGISTRY.filter((spec) =>
    (spec.allowedFamilies as readonly string[]).includes(family),
  ).sort((a, b) => {
    const ia = PREFERRED_PRECISION_ORDER.indexOf(a.id);
    const ib = PREFERRED_PRECISION_ORDER.indexOf(b.id);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const opts = familySpecs.map((spec) => {
    const suffix =
      spec.id === "bf16" ||
      spec.id === "fp16" ||
      spec.id === "w4a8" ||
      spec.id === "fp8_block" ||
      isNativeFloat(spec.id)
        ? "（试算）"
        : "";
    const compactLabel =
      spec.id === "w8a8_dynamic"
        ? "W8A8 Dynamic（动态 INT8）"
        : spec.id === "w8a8"
          ? "W8A8（静态 INT8）"
          : spec.displayLabel;
    return { value: spec.id, label: `${compactLabel}${suffix}` };
  });
  if (opts.some((opt) => opt.value === current)) return opts;
  return [...opts, { value: current, label: `${formatPrecisionLabel(current)}（当前）` }];
}

function ensureNumericOption(presets: readonly number[], current: number): readonly number[] {
  if (!Number.isFinite(current) || presets.includes(current)) return presets;
  return [...presets, current].sort((a, b) => a - b);
}

function ensureFloatOption(presets: readonly number[], current: number, epsilon = 1e-4): readonly number[] {
  if (!Number.isFinite(current) || presets.some((v) => Math.abs(v - current) < epsilon)) return presets;
  return [...presets, current].sort((a, b) => a - b);
}

export function SettingsDrawer({
  isOpen,
  initialTab = "model",
  initialPool,
  focusTarget = "default",
  highlightedKnobId = null,
  returnFocusRef,
  modelPresets,
  selectedModelId,
  activeReport,
  versionProvenance = null,
  scriptText,
  rawTrafficCsv,
  classifiedParams,
  slo,
  modern = true,
  onClose,
  onSelectModelPreset,
  onPatchDraftB,
  onSwitchTopology,
  onLoadGoldenRecipe,
  onChangeSlo,
  onApplyScript,
  onImportConfigJson,
  onImportTrafficCsv,
  onImportAisBench,
}: SettingsDrawerProps): React.ReactElement | null {
  const [tab, setTab] = useState<SettingsDrawerTabId>(initialTab);
  const [editPool, setEditPool] = useState<PdPoolRole>(initialPool ?? "prefill");
  const [modelslimReady, setModelslimReady] = useState<boolean>(() => isModelslimLoaded());
  const [resolvedKnob, setResolvedKnob] = useState<AscendKnobSpec | null>(null);
  const [knobLookupState, setKnobLookupState] = useState<"idle" | "loading" | "found" | "not-found">("idle");
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef<boolean>(false);
  const pendingOpenFocusRef = useRef<"default" | "script" | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      if (initialPool) setEditPool(initialPool);
    }
  }, [isOpen, initialTab, initialPool]);

  useEffect(() => {
    if (!isOpen || modelslimReady) return;
    let alive = true;
    void ensureModelslimLoaded()
      .then(() => {
        if (alive) setModelslimReady(true);
      })
      .catch(() => {
        // Offline / test env without modelslim.json degrades gracefully to uniform estimates.
      });
    return () => {
      alive = false;
    };
  }, [isOpen, modelslimReady]);

  useEffect(() => {
    if (!isOpen || !highlightedKnobId) {
      setResolvedKnob(null);
      setKnobLookupState("idle");
      return;
    }
    let alive = true;
    setKnobLookupState("loading");
    const targetNorm = highlightedKnobId.trim().toLowerCase().replace(/^--/, "").replaceAll("-", "_");
    void import("../../../../../sim/knobs/ascendKnobCatalog")
      .then(({ ASCEND_KNOB_CATALOG }) => {
        if (!alive) return;
        const found =
          ASCEND_KNOB_CATALOG.find(
            (k) =>
              k.id.toLowerCase() === targetNorm ||
              k.name.toLowerCase().replace(/^--/, "").replaceAll("-", "_") === targetNorm,
          ) ?? null;
        setResolvedKnob(found);
        setKnobLookupState(found ? "found" : "not-found");
      })
      .catch(() => {
        if (alive) {
          setResolvedKnob(null);
          setKnobLookupState("not-found");
        }
      });
    return () => {
      alive = false;
    };
  }, [isOpen, highlightedKnobId]);

  const modelCheckpoints: readonly SlimRecipe[] = useMemo(() => {
    void modelslimReady;
    const cat = getCatalogModel(activeReport.model.id);
    return cat ? checkpoints(cat) : [];
  }, [activeReport.model.id, modelslimReady]);

  // Focus lock on open + exact trigger focus restoration on close (§2.1, P2-06)
  useEffect(() => {
    if (isOpen) {
      if (!wasOpenRef.current) {
        const active = typeof document !== "undefined" ? document.activeElement : null;
        previousFocusRef.current = active instanceof HTMLElement ? active : null;
        wasOpenRef.current = true;
        pendingOpenFocusRef.current =
          focusTarget === "script" && initialTab === "import" ? "script" : "default";
      }
      const pending = pendingOpenFocusRef.current;
      const dialog = dialogRef.current;
      if (pending && dialog) {
        if (pending === "script") {
          if (tab !== "import") return;
          const scriptBox = dialog.querySelector<HTMLElement>('[data-testid="wb25-script-textarea"]');
          if (scriptBox) {
            pendingOpenFocusRef.current = null;
            scriptBox.focus();
            return;
          }
        }
        pendingOpenFocusRef.current = null;
        const focusables = dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        focusables[0]?.focus();
      }
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      pendingOpenFocusRef.current = null;
      const target =
        previousFocusRef.current && previousFocusRef.current.isConnected
          ? previousFocusRef.current
          : (returnFocusRef?.current ?? null);
      previousFocusRef.current = null;
      target?.focus();
    }
  }, [isOpen, returnFocusRef, focusTarget, initialTab, tab]);

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
        return;
      }
      if (ev.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const cfg = activeReport.effectiveConfig;
  const model = activeReport.model;
  const isPd = cfg.topology === "pd";
  const editingDecode = isPd && editPool === "decode";
  const poolCardId = editingDecode ? (cfg.decodeCardId ?? cfg.cardId) : cfg.cardId;
  const poolPrecision = editingDecode
    ? (cfg.decodeWeightPrecision ?? cfg.weightPrecision)
    : cfg.weightPrecision;
  const poolTp = editingDecode ? (cfg.decodeTpSize ?? cfg.tpSize) : cfg.tpSize;
  const poolDp = editingDecode ? (cfg.decodeDpSize ?? cfg.dpSize) : cfg.dpSize;
  const poolPp = editingDecode ? (cfg.decodePpSize ?? cfg.ppSize) : cfg.ppSize;
  const poolPcp = editingDecode ? (cfg.decodePcpSize ?? cfg.pcpSize) : cfg.pcpSize;
  const poolDcp = editingDecode ? (cfg.decodeDcpSize ?? cfg.dcpSize) : cfg.dcpSize;
  const poolEp = editingDecode ? (cfg.decodeEnableEp ?? cfg.enableEp) : cfg.enableEp;
  const poolMaxLen = editingDecode ? (cfg.decodeMaxModelLen ?? cfg.maxModelLen) : cfg.maxModelLen;
  const poolBatch = editingDecode
    ? (cfg.decodeMaxNumBatchedTokens ?? cfg.maxNumBatchedTokens)
    : cfg.maxNumBatchedTokens;
  const poolUtil = editingDecode
    ? (cfg.decodeGpuMemoryUtilization ?? cfg.gpuMemoryUtilization)
    : cfg.gpuMemoryUtilization;
  const poolSeqs = editingDecode ? (cfg.decodeMaxNumSeqs ?? cfg.maxNumSeqs) : cfg.maxNumSeqs;
  const decodeMtpTokens = cfg.decodeNumSpecTokens ?? cfg.numSpecTokens ?? 0;

  const activeCard = getAscendCalcCard(poolCardId);
  const osVisibleHbmPreset =
    activeCard.typicalVisibleHbmGiB < activeCard.hbmGiB ? activeCard.typicalVisibleHbmGiB : null;
  const activePoolSupport = editingDecode
    ? (activeReport.ascendSupport?.decode ?? activeReport.ascendSupport?.primary ?? null)
    : (activeReport.ascendSupport?.primary ?? null);
  const visionAvailable = Boolean(activeReport.primaryPlan.visionEncoderAvailable);
  const visionLedger = activeReport.primaryPlan.visionEncoderLedger ?? null;
  const includeVisionEncoder = Boolean(cfg.includeVisionEncoder && visionAvailable);

  const precisionOptions = buildPrecisionOptionsForFamily(activeCard.family, poolPrecision);
  const tpOptions = ensureNumericOption([1, 2, 4, 8, 16], poolTp);
  const dpOptions = ensureNumericOption([1, 2, 4, 8], poolDp);
  const ppOptions = ensureNumericOption([1, 2, 4], poolPp);
  const pcpOptions = ensureNumericOption([1, 2, 4], poolPcp);
  const dcpOptions = ensureNumericOption([1, 2, 4], poolDcp);
  const batchOptions = ensureNumericOption([1024, 2048, 4096, 8192, 16384], poolBatch);
  const utilOptions = ensureFloatOption([0.85, 0.88, 0.9, 0.92, 0.94, 0.95], poolUtil);
  const matchedUtilOption = utilOptions.find((u) => Math.abs(u - poolUtil) < 1e-4) ?? poolUtil;
  const seqsOptions = ensureNumericOption([4, 8, 10, 16, 32, 64, 128], poolSeqs);
  const prefillInstanceOptions = ensureNumericOption([1, 2, 3, 4], cfg.prefillInstances);
  const decodeInstanceOptions = ensureNumericOption([1, 2, 3, 4], cfg.decodeInstances);
  const bwOptions = ensureNumericOption([10, 20, 40, 80], cfg.payloadGiBps);
  const patchActivePool = (patch: PoolEditablePatch) => {
    onPatchDraftB(buildIsolatedPoolPatch(activeReport, editingDecode ? "decode" : "prefill", patch));
  };

  return (
    <div className="wb25-drawer-overlay" data-testid="wb25-settings-backdrop">
      <button type="button" className="wb25-drawer-scrim" aria-label="关闭参数抽屉" onClick={onClose} />
      <aside
        ref={dialogRef}
        id="wb25-settings-drawer"
        className="wb25-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="模型、部署参数与 AISBench 导入"
        data-testid="wb25-settings-drawer"
      >
        <header className="wb25-drawer-head">
          <div>
            <h2 className="wb25-drawer-title">参数与实验条件</h2>
            <p className="wb25-drawer-subtitle wb25-mono">
              {model.displayName}
              {model.originRevision ? ` · rev ${model.originRevision.slice(0, 12)}` : ""}
            </p>
          </div>
          <button
            type="button"
            className="wb25-icon-btn"
            aria-label="关闭参数抽屉"
            data-testid="wb25-close-settings"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="wb25-drawer-tabs" role="tablist" aria-label="抽屉分栏">
          {(
            [
              ["model", "模型与部署"],
              ["slo", "SLO 阈值"],
              ["import", "脚本与导入"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`wb25-drawer-tab${tab === id ? " is-active" : ""}`}
              data-testid={`wb25-drawer-tab-${id}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="wb25-drawer-body">
          {tab === "model" && (
            <div className="wb25-drawer-section" data-testid="wb25-drawer-model-panel">
              {highlightedKnobId && (
                <div className="wb25-subblock" data-testid="wb25-knob-focus-card" role="status">
                  <div className="wb25-subblock-head">
                    <strong>
                      {knobLookupState === "not-found"
                        ? `未识别的参数 · ${highlightedKnobId}`
                        : `定位参数 · ${resolvedKnob ? resolvedKnob.name : highlightedKnobId}`}
                    </strong>
                  </div>
                  {resolvedKnob ? (
                    <p className="wb25-origin-disclosure">
                      <span>{resolvedKnob.summaryZh}</span>
                      <span className="wb25-mono">默认值：{resolvedKnob.defaultSummary}</span>
                    </p>
                  ) : knobLookupState === "not-found" ? (
                    <p className="wb25-origin-disclosure">
                      <span>
                        未在昇腾参数目录中找到「{highlightedKnobId}」，请检查参数名或在「脚本与导入」页签通过
                        vllm serve 启动脚本验证。
                      </span>
                    </p>
                  ) : (
                    <p className="wb25-origin-disclosure">
                      <span>正在查询参数目录中的 {highlightedKnobId} 规格…</span>
                    </p>
                  )}
                </div>
              )}

              {(model.spec.visionConfigOmitted || visionAvailable) && (
                <div
                  className="wb25-origin-disclosure"
                  role="status"
                  data-testid="wb25-vlm-text-only-disclosure"
                >
                  <strong>
                    {includeVisionEncoder
                      ? "含视觉编码器（ViT + EC-Cache 已计入）"
                      : "仅文本主干（不含视觉编码器 ViT 显存）"}
                  </strong>
                  <span>
                    {includeVisionEncoder && visionLedger ? (
                      <>
                        PP-0 单 Die 增量 +{(visionLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB（ViT{" "}
                        {(visionLedger.weightsPerRankBytes / GIB).toFixed(2)} + 激活{" "}
                        {(visionLedger.activationPeakBytes / GIB).toFixed(2)} + EC-Cache{" "}
                        {(visionLedger.ecCachePoolBytes / GIB).toFixed(2)} GiB）。
                      </>
                    ) : (
                      <>
                        当前模型含 <code>vision_config</code>，工作台仅按语言主干 <code>text_config</code>{" "}
                        核算权重与 KV 缓存，未计入 ViT 视觉塔权重与图像特征显存。
                      </>
                    )}
                  </span>
                  {visionAvailable && visionLedger && (
                    <label className="wb25-checkbox-row" style={{ marginTop: 4 }}>
                      <input
                        type="checkbox"
                        data-testid="wb25-vlm-vit-toggle"
                        checked={includeVisionEncoder}
                        onChange={(e) => onPatchDraftB({ includeVisionEncoder: e.target.checked })}
                      />
                      <span>
                        含视觉编码器 (ViT + EC-Cache · +
                        {(visionLedger.totalPerRankHbmDeltaBytes / GIB).toFixed(2)} GiB/Die)
                      </span>
                    </label>
                  )}
                </div>
              )}

              {model.originRepo && (
                <div className="wb25-origin-disclosure wb25-mono">
                  <span>来源仓库：{model.originRepo}</span>
                  {model.originRevision && <span>完整 Revision：{model.originRevision}</span>}
                </div>
              )}

              {/* Golden 5 scenario quick recipes */}
              <div className="wb25-subblock">
                <div className="wb25-subblock-head">
                  <strong>基准场景一键复现（S1–S5）</strong>
                </div>
                <div className="wb25-recipe-list">
                  {(["s1", "s2", "s3", "s4", "s5"] as const).map((rid) => (
                    <button
                      key={rid}
                      type="button"
                      className="wb25-recipe-btn"
                      data-testid={`wb25-recipe-${rid}`}
                      onClick={() => {
                        onLoadGoldenRecipe(rid);
                        onClose();
                      }}
                    >
                      {GOLDEN_RECIPE_CONFIGS_V25[rid].label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="wb25-field">
                <span>目标模型</span>
                <select
                  className="wb25-select-full"
                  data-testid="wb25-model-select"
                  value={selectedModelId}
                  onChange={(e) => onSelectModelPreset(e.target.value)}
                >
                  {modelPresets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName} ({p.badge})
                    </option>
                  ))}
                  {selectedModelId === "custom-hf-config" && (
                    <option value="custom-hf-config">{model.displayName} (自定义 config.json)</option>
                  )}
                </select>
              </label>

              {/* Topology */}
              <div className="wb25-field">
                <span>部署拓扑</span>
                <fieldset className="wb25-seg wb25-seg-full" aria-label="拓扑模式">
                  <button
                    type="button"
                    className="wb25-seg-btn"
                    aria-pressed={cfg.topology === "mixed"}
                    data-testid="wb25-topo-mixed"
                    onClick={() => onSwitchTopology("mixed")}
                  >
                    混部（Chunked Prefill）
                  </button>
                  <button
                    type="button"
                    className="wb25-seg-btn"
                    aria-pressed={cfg.topology === "pd"}
                    data-testid="wb25-topo-pd"
                    onClick={() => onSwitchTopology("pd")}
                  >
                    真非对称 P/D 分离 ({cfg.prefillInstances}P+{cfg.decodeInstances}D)
                  </button>
                </fieldset>
              </div>

              {/* Dual-Pool Independent Selector in PD Mode */}
              {isPd && (
                <div className="wb25-subblock wb25-dual-pool-bar" data-testid="wb25-dual-pool-switcher">
                  <div className="wb25-subblock-head">
                    <strong>独立池配置（P 与 D 互不覆盖）</strong>
                    <div className="wb25-pool-actions">
                      <button
                        type="button"
                        className="wb25-mini-action"
                        data-testid="wb25-sync-p-to-d"
                        title="将 Prefill 的机型、精度、并行度与上下文同步至 Decode 池"
                        onClick={() => onPatchDraftB(buildSyncDecodeFromPrefillPatch(activeReport))}
                      >
                        从 Prefill 同步 →
                      </button>
                      <button
                        type="button"
                        className="wb25-mini-action is-primary"
                        data-testid="wb25-smart-xpyd"
                        title="按当前模型自动推荐高算力 P 池与高 KV D 池的非对称 xPyD 组合"
                        onClick={() => onPatchDraftB(buildSmartXpydPatch(activeReport))}
                      >
                        智能 xPyD 推荐
                      </button>
                    </div>
                  </div>
                  <fieldset className="wb25-seg wb25-seg-full" aria-label="编辑目标池">
                    <button
                      type="button"
                      className="wb25-seg-btn"
                      aria-pressed={!editingDecode}
                      data-testid="wb25-edit-pool-prefill"
                      onClick={() => setEditPool("prefill")}
                    >
                      <strong className="wb25-pool-tab-title">Prefill 池</strong>
                      <span className="wb25-mono wb25-pool-tab-meta">
                        {cfg.prefillInstances}P · TP{cfg.tpSize}
                        {cfg.dpSize > 1 ? `·DP${cfg.dpSize}` : ""} · u={cfg.gpuMemoryUtilization.toFixed(2)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="wb25-seg-btn"
                      aria-pressed={editingDecode}
                      data-testid="wb25-edit-pool-decode"
                      onClick={() => setEditPool("decode")}
                    >
                      <strong className="wb25-pool-tab-title">Decode 池</strong>
                      <span className="wb25-mono wb25-pool-tab-meta">
                        {cfg.decodeInstances}D · TP{cfg.decodeTpSize ?? cfg.tpSize}
                        {(cfg.decodeDpSize ?? cfg.dpSize) > 1 ? `·DP${cfg.decodeDpSize ?? cfg.dpSize}` : ""} ·
                        u={(cfg.decodeGpuMemoryUtilization ?? cfg.gpuMemoryUtilization).toFixed(2)}
                      </span>
                    </button>
                  </fieldset>
                </div>
              )}

              <div className="wb25-field-grid">
                <label className="wb25-field">
                  <span>
                    {isPd ? (editingDecode ? "Decode 昇腾机型" : "Prefill 昇腾机型") : "昇腾机型"}
                    {activeCard.provenance ? " · analytical" : ""}
                  </span>
                  <select
                    className="wb25-select-full"
                    data-testid={editingDecode ? "wb25-decode-card-select" : "wb25-card-select"}
                    title={activeCard.specNote}
                    value={poolCardId}
                    onChange={(e) => patchActivePool({ cardId: e.target.value as AscendCalcCardId })}
                  >
                    {ASCEND_CALC_CARDS.map((card) => (
                      <option key={card.id} value={card.id}>
                        {card.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>{isPd ? (editingDecode ? "Decode 权重精度" : "Prefill 权重精度") : "权重精度"}</span>
                  <select
                    className="wb25-select-full"
                    data-testid={editingDecode ? "wb25-decode-precision-select" : "wb25-precision-select"}
                    value={poolPrecision}
                    onChange={(e) => patchActivePool({ weightPrecision: e.target.value as WeightPrecision })}
                  >
                    {precisionOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>KV 缓存精度{isPd ? "（双池）" : ""}</span>
                  <select
                    className="wb25-select-full"
                    data-testid="wb25-kv-select"
                    value={cfg.kvCacheDtype}
                    onChange={(e) =>
                      onPatchDraftB({ kvCacheDtype: e.target.value as typeof cfg.kvCacheDtype })
                    }
                  >
                    {KV_CACHE_DTYPES.filter(
                      (k) => !isNativeFloat(k) || activeCard.family === "A5" || k === cfg.kvCacheDtype,
                    ).map((k) => (
                      <option key={k} value={k}>
                        {k === "hif8" ? "HiF8" : k.toUpperCase()} · {kvDtypeBytes(k)} B/elem
                        {isNativeFloat(k) ? "（试算）" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="wb25-field">
                  <span>vLLM-Ascend 版本</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid="wb25-version-select"
                    value={cfg.version}
                    onChange={(e) => onPatchDraftB({ version: e.target.value as RuleVersion })}
                  >
                    {ASCEND_TARGET_VERSIONS.map((ver) => (
                      <option key={ver} value={ver}>
                        {ver}
                      </option>
                    ))}
                  </select>
                </label>

                {versionProvenance &&
                  (versionProvenance.wasLegacyRedirect || versionProvenance.versionSource !== "default") && (
                    <div
                      className="wb25-origin-disclosure wb25-mono"
                      role="status"
                      data-testid="wb25-version-provenance-banner"
                      data-legacy-redirect={versionProvenance.wasLegacyRedirect ? "true" : undefined}
                      data-version-source={versionProvenance.versionSource}
                    >
                      <span>
                        版本来源：{formatVersionProvenanceSource(versionProvenance.versionSource)}（
                        {versionProvenance.requestedVersion} → {versionProvenance.effectiveVersion}）
                      </span>
                      {formatVersionProvenanceNotice(versionProvenance) && (
                        <span>{formatVersionProvenanceNotice(versionProvenance)}</span>
                      )}
                    </div>
                  )}

                {osVisibleHbmPreset !== null &&
                  (() => {
                    const sameCardForHbm = (cfg.decodeCardId ?? cfg.cardId) === cfg.cardId;
                    const activePoolHbm = editingDecode
                      ? (cfg.decodeTotalDeviceGiB ?? (sameCardForHbm ? cfg.totalDeviceGiB : undefined))
                      : cfg.totalDeviceGiB;
                    const isNominalHbm =
                      activePoolHbm === undefined || Math.abs(activePoolHbm - activeCard.hbmGiB) < 1e-3;
                    const selectVal = isNominalHbm ? "nominal" : String(activePoolHbm);
                    return (
                      <label className="wb25-field">
                        <span>单芯显存口径</span>
                        <select
                          className="wb25-select-full wb25-mono"
                          data-testid="wb25-visible-hbm-select"
                          value={selectVal}
                          onChange={(e) =>
                            patchActivePool({
                              totalDeviceGiB:
                                e.target.value === "nominal" ? undefined : Number(e.target.value),
                            })
                          }
                        >
                          <option value="nominal">
                            {activeCard.provenance === "analytical" ? "模拟" : "标称"} {activeCard.hbmGiB} GiB
                          </option>
                          <option value={String(osVisibleHbmPreset)}>
                            {activeCard.provenance === "analytical" ? "假设可见" : "OS 实机可见"}{" "}
                            {osVisibleHbmPreset} GiB
                          </option>
                          {!isNominalHbm &&
                            activePoolHbm !== undefined &&
                            Math.abs(activePoolHbm - osVisibleHbmPreset) > 1e-3 && (
                              <option value={String(activePoolHbm)}>自定义可见 {activePoolHbm} GiB</option>
                            )}
                        </select>
                      </label>
                    );
                  })()}
              </div>

              {modelCheckpoints.length > 0 && (
                <label className="wb25-field">
                  <span>已核验 ModelSlim 权重（Fact #2）</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid="wb25-weight-rev-select"
                    value={cfg.weightRevision ?? ""}
                    onChange={(e) => {
                      const rev = e.target.value;
                      const matched = rev ? modelCheckpoints.find((cp) => cp.revision === rev) : undefined;
                      onPatchDraftB({
                        weightRevision: rev,
                        ...(matched?.hint.suggestedPrecision
                          ? { weightPrecision: matched.hint.suggestedPrecision }
                          : {}),
                      });
                    }}
                  >
                    <option value="">按均匀量化估算（未绑定检查点）</option>
                    {modelCheckpoints.map((cp) => (
                      <option key={cp.revision} value={cp.revision}>
                        {cp.repo.split("/").pop()} · {cp.revision.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {activePoolSupport && (
                <div className="wb25-origin-disclosure wb25-mono" data-testid="wb25-support-matrix-note">
                  <span>
                    支持矩阵（{isPd ? (editingDecode ? "Decode 池 · " : "Prefill 池 · ") : ""}Fact #4）：
                    {activePoolSupport.version} · {activePoolSupport.hardware} →{" "}
                    {activePoolSupport.unsupported
                      ? "含不支持项（仅容量估算，已禁导出）"
                      : activePoolSupport.a2Restricted
                        ? "特性列仅在 A3 核验"
                        : activePoolSupport.state}
                  </span>
                </div>
              )}

              {/* Parallelism (TP / DP / PP / EP / PCP / DCP) */}
              <div className="wb25-field-grid-4">
                <label className="wb25-field">
                  <span>TP</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-tp-select" : "wb25-tp-select"}
                    value={poolTp}
                    onChange={(e) => patchActivePool({ tpSize: Number(e.target.value) })}
                  >
                    {tpOptions.map((n) => (
                      <option
                        key={n}
                        value={n}
                        disabled={n !== poolTp && n * poolDp * poolPp * poolPcp > 128}
                      >
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>DP</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-dp-select" : "wb25-dp-select"}
                    value={poolDp}
                    onChange={(e) => patchActivePool({ dpSize: Number(e.target.value) })}
                  >
                    {dpOptions.map((n) => (
                      <option
                        key={n}
                        value={n}
                        disabled={n !== poolDp && poolTp * n * poolPp * poolPcp > 128}
                      >
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>PP</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-pp-select" : "wb25-pp-select"}
                    value={poolPp}
                    onChange={(e) => patchActivePool({ ppSize: Number(e.target.value) })}
                  >
                    {ppOptions.map((n) => (
                      <option
                        key={n}
                        value={n}
                        disabled={n !== poolPp && poolTp * poolDp * n * poolPcp > 128}
                      >
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>EP</span>
                  <select
                    className="wb25-select-full"
                    data-testid={editingDecode ? "wb25-decode-ep-select" : "wb25-ep-select"}
                    value={poolEp ? "on" : "off"}
                    onChange={(e) => patchActivePool({ enableEp: e.target.value === "on" })}
                  >
                    <option value="off">关</option>
                    <option value="on">开</option>
                  </select>
                </label>
              </div>

              <div className="wb25-field-grid">
                <label className="wb25-field">
                  <span>PCP (Prefill 上下文并行)</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-pcp-select" : "wb25-pcp-select"}
                    value={poolPcp}
                    onChange={(e) => patchActivePool({ pcpSize: Number(e.target.value) })}
                  >
                    {pcpOptions.map((n) => (
                      <option
                        key={n}
                        value={n}
                        disabled={n !== poolPcp && poolTp * poolDp * poolPp * n > 128}
                      >
                        PCP{n}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>DCP (Decode 上下文并行)</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-dcp-select" : "wb25-dcp-select"}
                    value={poolDcp}
                    onChange={(e) => patchActivePool({ dcpSize: Number(e.target.value) })}
                  >
                    {dcpOptions.map((n) => (
                      <option key={n} value={n}>
                        DCP{n}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {editingDecode && (
                <label className="wb25-field">
                  <span>Decode 专属投机解码 MTP (不影响 Prefill 显存)</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid="wb25-decode-mtp-select"
                    value={decodeMtpTokens}
                    onChange={(e) => patchActivePool({ numSpecTokens: Number(e.target.value) })}
                  >
                    <option value={0}>关闭（0 草稿步）</option>
                    <option value={1}>MTP-1（1 步投机校验）</option>
                    <option value={2}>MTP-2（2 步投机校验）</option>
                    <option value={3}>MTP-3（3 步投机校验）</option>
                  </select>
                </label>
              )}

              {/* Memory & Batch Budget */}
              <div className="wb25-field-grid">
                <label className="wb25-field">
                  <span>最大上下文 max-model-len</span>
                  <input
                    type="number"
                    min={512}
                    step={1024}
                    className="wb25-input wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-maxlen-input" : "wb25-maxlen-input"}
                    value={poolMaxLen}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 512) patchActivePool({ maxModelLen: Math.trunc(v) });
                    }}
                  />
                </label>

                <label className="wb25-field">
                  <span>批预算 max-num-batched-tokens</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-batch-select" : "wb25-batch-select"}
                    value={poolBatch}
                    onChange={(e) => patchActivePool({ maxNumBatchedTokens: Number(e.target.value) })}
                  >
                    {batchOptions.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>显存利用率 gpu-mem-util</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-util-select" : "wb25-util-select"}
                    value={matchedUtilOption.toFixed(4)}
                    onChange={(e) => patchActivePool({ gpuMemoryUtilization: Number(e.target.value) })}
                  >
                    {utilOptions.map((u) => (
                      <option key={u.toFixed(4)} value={u.toFixed(4)}>
                        {Number((u * 100).toFixed(2))}%
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>序列槽上限 max-num-seqs</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid={editingDecode ? "wb25-decode-seqs-select" : "wb25-seqs-select"}
                    value={poolSeqs}
                    onChange={(e) => patchActivePool({ maxNumSeqs: Number(e.target.value) })}
                  >
                    {seqsOptions.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="wb25-checkbox-row">
                <input
                  type="checkbox"
                  data-testid="wb25-srf-checkbox"
                  checked={Boolean(cfg.shortRequestFirst?.enabled)}
                  onChange={(e) =>
                    onPatchDraftB({
                      shortRequestFirst: {
                        enabled: e.target.checked,
                        thresholdTokens: cfg.shortRequestFirst?.thresholdTokens ?? 256,
                        maxLongWaitMs: cfg.shortRequestFirst?.maxLongWaitMs ?? 5000,
                      },
                    })
                  }
                />
                <span>启用短请求优先调度（SRF）</span>
              </label>

              {/* P/D Specific Settings */}
              {cfg.topology === "pd" && (
                <div className="wb25-subblock">
                  <div className="wb25-subblock-head">
                    <strong>P/D 分离实例与路由策略</strong>
                  </div>
                  <div className="wb25-field-grid">
                    <label className="wb25-field">
                      <span>P 实例台数</span>
                      <select
                        className="wb25-select-full wb25-mono"
                        data-testid="wb25-p-count-select"
                        value={cfg.prefillInstances}
                        onChange={(e) => onPatchDraftB({ prefillInstances: Number(e.target.value) })}
                      >
                        {prefillInstanceOptions.map((n) => (
                          <option key={n} value={n}>
                            {n}P
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="wb25-field">
                      <span>D 实例台数</span>
                      <select
                        className="wb25-select-full wb25-mono"
                        data-testid="wb25-d-count-select"
                        value={cfg.decodeInstances}
                        onChange={(e) => onPatchDraftB({ decodeInstances: Number(e.target.value) })}
                      >
                        {decodeInstanceOptions.map((n) => (
                          <option key={n} value={n}>
                            {n}D
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="wb25-field">
                      <span>KV 链路带宽 (GiB/s)</span>
                      <select
                        className="wb25-select-full wb25-mono"
                        data-testid="wb25-bw-select"
                        value={cfg.payloadGiBps}
                        onChange={(e) => onPatchDraftB({ payloadGiBps: Number(e.target.value) })}
                      >
                        {bwOptions.map((bw) => (
                          <option key={bw} value={bw}>
                            {bw} GiB/s
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="wb25-field">
                      <span>网关路由策略</span>
                      <select
                        className="wb25-select-full"
                        data-testid="wb25-gateway-policy-select"
                        value={cfg.pdGatewayPolicy}
                        onChange={(e) =>
                          onPatchDraftB({ pdGatewayPolicy: e.target.value as PdGatewayPolicy })
                        }
                      >
                        <option value="round-robin-proxy">轮询 Proxy</option>
                        <option value="motor-kv-aware">KV 感知均衡（教学模型）</option>
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "slo" && (
            <SettingsSloTab
              slo={slo}
              defaultSlo={modern ? defaultRuntimeLoad(cfg.topology).slo : DEFAULT_V25_SLO}
              onChangeSlo={onChangeSlo}
            />
          )}

          {tab === "import" && (
            <SettingsImportTab
              scriptText={scriptText}
              rawTrafficCsv={rawTrafficCsv}
              classifiedParams={classifiedParams}
              slo={slo}
              onApplyScript={onApplyScript}
              onImportConfigJson={onImportConfigJson}
              onImportTrafficCsv={onImportTrafficCsv}
              onImportAisBench={onImportAisBench}
            />
          )}
        </div>
      </aside>
    </div>
  );
}
