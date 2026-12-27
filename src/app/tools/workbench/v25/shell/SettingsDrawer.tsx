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
import { WEIGHT_PRECISION_REGISTRY } from "../../../../../sim/modelspec/precisions";
import type { SlimRecipe } from "../../../../../sim/modelspec/slimRecipe";
import type { AisBenchImportResult } from "../../../../../sim/pareto/a3/aisBenchImport";
import type { PdGatewayPolicy } from "../../../../../sim/pareto/a3/pdEvents";
import type {
  WorkbenchConfigOverrides,
  WorkbenchDeploymentReport,
} from "../../../../../sim/pareto/a3/workbenchTrace";
import type { Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import type { RuleVersion } from "../../../../../sim/rules/types";
import type { ClassifiedScriptParam } from "../../types";
import {
  ASCEND_CALC_CARDS,
  formatPrecisionLabel,
  type WorkbenchModelPresetOption,
} from "../../workbenchSimBridge";
import { SettingsImportTab, SettingsSloTab } from "./SettingsDrawerTabs";
import { GOLDEN_RECIPE_CONFIGS_V25, type GoldenRecipeIdV25 } from "./urlCodecV25";

export type SettingsDrawerTabId = "model" | "slo" | "import";

export interface SettingsDrawerProps {
  readonly isOpen: boolean;
  readonly initialTab?: SettingsDrawerTabId;
  readonly highlightedKnobId?: string | null;
  readonly returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
  readonly modelPresets: readonly WorkbenchModelPresetOption[];
  readonly selectedModelId: string;
  readonly activeReport: WorkbenchDeploymentReport;
  readonly scriptText: string;
  readonly rawTrafficCsv: string;
  readonly classifiedParams: readonly ClassifiedScriptParam[];
  readonly slo: Slo;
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
      spec.id === "bf16" || spec.id === "fp16" || spec.id === "w4a8" || spec.id === "fp8_block"
        ? "（试算）"
        : "";
    return { value: spec.id, label: `${spec.displayLabel}${suffix}` };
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
  highlightedKnobId = null,
  returnFocusRef,
  modelPresets,
  selectedModelId,
  activeReport,
  scriptText,
  rawTrafficCsv,
  classifiedParams,
  slo,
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
  const [modelslimReady, setModelslimReady] = useState<boolean>(() => isModelslimLoaded());
  const [resolvedKnob, setResolvedKnob] = useState<AscendKnobSpec | null>(null);
  const [knobLookupState, setKnobLookupState] = useState<"idle" | "loading" | "found" | "not-found">("idle");
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef<boolean>(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
    }
  }, [isOpen, initialTab]);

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
      }
      wasOpenRef.current = true;
      const dialog = dialogRef.current;
      if (dialog) {
        const focusables = dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        focusables[0]?.focus();
      }
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const target =
        previousFocusRef.current && previousFocusRef.current.isConnected
          ? previousFocusRef.current
          : (returnFocusRef?.current ?? null);
      previousFocusRef.current = null;
      target?.focus();
    }
  }, [isOpen, returnFocusRef]);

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
  const activeCard = getAscendCalcCard(cfg.cardId);
  const osVisibleHbmPreset =
    activeCard.typicalVisibleHbmGiB < activeCard.hbmGiB ? activeCard.typicalVisibleHbmGiB : null;
  const primarySupport = activeReport.ascendSupport?.primary ?? null;
  const visionAvailable = Boolean(activeReport.primaryPlan.visionEncoderAvailable);
  const visionLedger = activeReport.primaryPlan.visionEncoderLedger ?? null;
  const includeVisionEncoder = Boolean(cfg.includeVisionEncoder && visionAvailable);

  const precisionOptions = buildPrecisionOptionsForFamily(activeCard.family, cfg.weightPrecision);
  const tpOptions = ensureNumericOption([1, 2, 4, 8, 16], cfg.tpSize);
  const dpOptions = ensureNumericOption([1, 2, 4, 8], cfg.dpSize);
  const ppOptions = ensureNumericOption([1, 2, 4], cfg.ppSize);
  const batchOptions = ensureNumericOption([1024, 2048, 4096, 8192, 16384], cfg.maxNumBatchedTokens);
  const utilOptions = ensureFloatOption([0.85, 0.88, 0.9, 0.92, 0.94, 0.95], cfg.gpuMemoryUtilization);
  const matchedUtilOption =
    utilOptions.find((u) => Math.abs(u - cfg.gpuMemoryUtilization) < 1e-4) ?? cfg.gpuMemoryUtilization;
  const seqsOptions = ensureNumericOption([4, 8, 16, 32, 64, 128], cfg.maxNumSeqs);
  const prefillInstanceOptions = ensureNumericOption([1, 2, 3, 4], cfg.prefillInstances);
  const decodeInstanceOptions = ensureNumericOption([1, 2, 3, 4], cfg.decodeInstances);
  const bwOptions = ensureNumericOption([10, 20, 40, 80], cfg.payloadGiBps);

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

              <div className="wb25-field-grid">
                <label className="wb25-field">
                  <span>昇腾机型</span>
                  <select
                    className="wb25-select-full"
                    data-testid="wb25-card-select"
                    value={cfg.cardId}
                    onChange={(e) => onPatchDraftB({ cardId: e.target.value as AscendCalcCardId })}
                  >
                    {ASCEND_CALC_CARDS.map((card) => (
                      <option key={card.id} value={card.id}>
                        {card.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>权重精度</span>
                  <select
                    className="wb25-select-full"
                    data-testid="wb25-precision-select"
                    value={cfg.weightPrecision}
                    onChange={(e) => onPatchDraftB({ weightPrecision: e.target.value as WeightPrecision })}
                  >
                    {precisionOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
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
                    <option value="v0.30.0">v0.30.0</option>
                    <option value="v0.32.0rc">v0.32.0rc</option>
                    <option value="v0.34.0">v0.34.0</option>
                    <option value="main">main</option>
                  </select>
                </label>

                {osVisibleHbmPreset !== null && (
                  <label className="wb25-field">
                    <span>单芯显存口径</span>
                    <select
                      className="wb25-select-full wb25-mono"
                      data-testid="wb25-visible-hbm-select"
                      value={cfg.totalDeviceGiB !== undefined ? String(cfg.totalDeviceGiB) : "nominal"}
                      onChange={(e) =>
                        onPatchDraftB({
                          totalDeviceGiB: e.target.value === "nominal" ? undefined : Number(e.target.value),
                        })
                      }
                    >
                      <option value="nominal">标称 {activeCard.hbmGiB} GiB</option>
                      <option value={String(osVisibleHbmPreset)}>OS 实机可见 {osVisibleHbmPreset} GiB</option>
                      {cfg.totalDeviceGiB !== undefined &&
                        Math.abs(cfg.totalDeviceGiB - osVisibleHbmPreset) > 1e-3 && (
                          <option value={String(cfg.totalDeviceGiB)}>
                            自定义可见 {cfg.totalDeviceGiB} GiB
                          </option>
                        )}
                    </select>
                  </label>
                )}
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

              {primarySupport && (
                <div className="wb25-origin-disclosure wb25-mono" data-testid="wb25-support-matrix-note">
                  <span>
                    支持矩阵（Fact #4）：{primarySupport.version} · {primarySupport.hardware} →{" "}
                    {primarySupport.unsupported
                      ? "含不支持项（仅容量估算，已禁导出）"
                      : primarySupport.a2Restricted
                        ? "特性列仅在 A3 核验"
                        : primarySupport.state}
                  </span>
                </div>
              )}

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
                    P/D 分离
                  </button>
                </fieldset>
              </div>

              {/* Parallelism */}
              <div className="wb25-field-grid-4">
                <label className="wb25-field">
                  <span>TP</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid="wb25-tp-select"
                    value={cfg.tpSize}
                    onChange={(e) => onPatchDraftB({ tpSize: Number(e.target.value) })}
                  >
                    {tpOptions.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>DP</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid="wb25-dp-select"
                    value={cfg.dpSize}
                    onChange={(e) => onPatchDraftB({ dpSize: Number(e.target.value) })}
                  >
                    {dpOptions.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>PP</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid="wb25-pp-select"
                    value={cfg.ppSize}
                    onChange={(e) => onPatchDraftB({ ppSize: Number(e.target.value) })}
                  >
                    {ppOptions.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="wb25-field">
                  <span>EP</span>
                  <select
                    className="wb25-select-full"
                    data-testid="wb25-ep-select"
                    value={cfg.enableEp ? "on" : "off"}
                    onChange={(e) => onPatchDraftB({ enableEp: e.target.value === "on" })}
                  >
                    <option value="off">关</option>
                    <option value="on">开</option>
                  </select>
                </label>
              </div>

              {/* Memory & Batch Budget */}
              <div className="wb25-field-grid">
                <label className="wb25-field">
                  <span>最大上下文 max-model-len</span>
                  <input
                    type="number"
                    min={512}
                    step={1024}
                    className="wb25-input wb25-mono"
                    data-testid="wb25-maxlen-input"
                    value={cfg.maxModelLen}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 512) onPatchDraftB({ maxModelLen: Math.trunc(v) });
                    }}
                  />
                </label>

                <label className="wb25-field">
                  <span>批预算 max-num-batched-tokens</span>
                  <select
                    className="wb25-select-full wb25-mono"
                    data-testid="wb25-batch-select"
                    value={cfg.maxNumBatchedTokens}
                    onChange={(e) => onPatchDraftB({ maxNumBatchedTokens: Number(e.target.value) })}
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
                    data-testid="wb25-util-select"
                    value={matchedUtilOption.toFixed(4)}
                    onChange={(e) => onPatchDraftB({ gpuMemoryUtilization: Number(e.target.value) })}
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
                    data-testid="wb25-seqs-select"
                    value={cfg.maxNumSeqs}
                    onChange={(e) => onPatchDraftB({ maxNumSeqs: Number(e.target.value) })}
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

          {tab === "slo" && <SettingsSloTab slo={slo} onChangeSlo={onChangeSlo} />}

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
