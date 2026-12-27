import { Check, Copy, PanelRight, RotateCcw } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  type AscendCalcCardId,
  buildCurrentPlanCliHint,
  type DeployPlanReport,
  evaluateDeployPlanFast,
  GIB,
  MIB,
} from "../../sim/modelspec/deployCalculator";
import { useOptionalDockStage } from "./dockStageContext";
import { clearHighlight, publishHighlight } from "./highlightBus";
import type { LabSpecimenVariant } from "./labSpecimenVariant";
import "../../design/lab-specimen.css";

export const SIMULATED_CLI_HEADER = "# [simulated: 自定义推演值，非官方默认基线]";

export function formatSimulatedCliCommand(command: string): string {
  return `${SIMULATED_CLI_HEADER}\n${command.trim()}`;
}

export interface LabSpecimenState {
  readonly modelId: "qwen3-8b" | "qwen3-30b-a3b";
  readonly cardId: AscendCalcCardId;
  readonly tpSize: 1 | 2 | 4 | 8;
  readonly gpuMemoryUtilization: number;
  readonly maxModelLen: number;
  readonly maxNumBatchedTokens: number;
}

export const SPECIMEN_BASELINE: LabSpecimenState = {
  modelId: "qwen3-8b",
  cardId: "a2-64g",
  tpSize: 1,
  gpuMemoryUtilization: 0.88,
  maxModelLen: 16384,
  maxNumBatchedTokens: 4096,
};

export function resolveLabSpecimenWeightPrecision(cardId: AscendCalcCardId): "bf16" | "fp16" {
  return cardId === "310p-24g" ? "fp16" : "bf16";
}

interface SpecimenMetrics {
  readonly plan: DeployPlanReport;
  readonly cliCommand: string;
  readonly weightPrecision: "bf16" | "fp16";
  readonly autoAdaptedFp16: boolean;
  readonly totalHbmGiB: number;
  readonly requestedBudgetGiB: number;
  readonly headroomGiB: number;
  readonly weightsGiB: number;
  readonly activationGiB: number;
  readonly hcclGiB: number;
  readonly kvPoolGiB: number;
  readonly aclGraphGiB: number;
  readonly usableBlocks: number;
  readonly blockSize: number;
  readonly maxConcurrency: number;
  readonly isOom: boolean;
  readonly isHeadroomTight: boolean;
  readonly isModified: boolean;
}

export function computeLabSpecimenMetrics(
  state: LabSpecimenState,
  baseline: LabSpecimenState = SPECIMEN_BASELINE,
): SpecimenMetrics {
  const isMoe = state.modelId === "qwen3-30b-a3b";
  const weightPrecision = resolveLabSpecimenWeightPrecision(state.cardId);
  const autoAdaptedFp16 = state.cardId === "310p-24g";
  const plan = evaluateDeployPlanFast({
    model: state.modelId,
    cardId: state.cardId,
    tpSize: state.tpSize,
    ppSize: 1,
    dpSize: 1,
    enableEp: isMoe && state.tpSize > 1,
    weightPrecision,
    gpuMemoryUtilization: state.gpuMemoryUtilization,
    maxModelLen: state.maxModelLen,
    maxNumBatchedTokens: state.maxNumBatchedTokens,
    cudagraphMode: "FULL_DECODE_ONLY",
  });
  const cliCommand = buildCurrentPlanCliHint(plan);
  const totalBytes = Math.max(1, plan.totalHbmBytes);
  const weightsBytes = plan.stages[2].pointEstimateBytes;
  const activationBytes = plan.stages[3].pointEstimateBytes;
  const hcclBytes = plan.stages[4].pointEstimateBytes;
  const kvPoolBytes = Math.max(0, plan.stages[5].pointEstimateBytes);
  const aclGraphBytes = plan.aclGraphPointBytes;
  const q2 = plan.fourQuestions.q2Capacity;
  const safeMaxU = Math.min(0.98, Math.max(0.5, 1 - (aclGraphBytes + 512 * MIB) / totalBytes));
  const isOom = q2.oomStatus !== "fits";
  const isHeadroomTight = !isOom && (plan.headroomStatus !== "safe" || state.gpuMemoryUtilization > safeMaxU);
  const isModified = isStateModifiedFromBaseline(state, baseline);

  return {
    plan,
    cliCommand,
    weightPrecision,
    autoAdaptedFp16,
    totalHbmGiB: totalBytes / GIB,
    requestedBudgetGiB: plan.requestedBytes / GIB,
    headroomGiB: plan.unbudgetedHeadroomBytes / GIB,
    weightsGiB: weightsBytes / GIB,
    activationGiB: activationBytes / GIB,
    hcclGiB: hcclBytes / GIB,
    kvPoolGiB: kvPoolBytes / GIB,
    aclGraphGiB: aclGraphBytes / GIB,
    usableBlocks: q2.usableBlocksPoint,
    blockSize: q2.effectiveBlockSize,
    maxConcurrency: q2.maxConcurrencyPoint,
    isOom,
    isHeadroomTight,
    isModified,
  };
}

function clampAndSnap(raw: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, raw));
  const decimals = step < 1 ? Math.max(0, Math.ceil(-Math.log10(step))) : 0;
  return Number((Math.round(clamped / step) * step).toFixed(decimals));
}

interface SafeScrubbableProps {
  readonly label: string;
  readonly probeSymbol: string;
  readonly value: number;
  readonly baseline: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly pixelsPerStep?: number | undefined;
  readonly format: (value: number) => string;
  readonly onScrubLive: (next: number) => void;
  readonly onCommit: (next: number) => void;
  readonly onResetAll: () => void;
}

/**
 * Machined Vernier Scrubber:
 * - Direct horizontal drag-scrubbing with >=4px drag-intent threshold (zero dashed ◇ arming ceremony);
 * - Gentle click nudge (-1 step on left 40%, +1 step on right 60%) + full keyboard spinbutton control;
 * - Zero React commits during active scrub drag; syncs leaf DOM refs at 60fps and commits on release.
 */
/** Active drag counter across SafeScrubbableNumber instances to suppress noisy hover highlight broadcasts mid-scrub. */
let activeScrubDragCount = 0;

function SafeScrubbableNumber({
  label,
  probeSymbol,
  value,
  baseline,
  min,
  max,
  step,
  pixelsPerStep = 7,
  format,
  onScrubLive,
  onCommit,
  onResetAll,
}: SafeScrubbableProps) {
  const pointerActiveRef = useRef(false);
  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const startValRef = useRef(value);
  const liveValRef = useRef(value);
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const valSpanRef = useRef<HTMLSpanElement | null>(null);

  liveValRef.current = value;

  useEffect(() => {
    return () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        activeScrubDragCount = Math.max(0, activeScrubDragCount - 1);
      }
    };
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    pointerActiveRef.current = true;
    draggingRef.current = false;
    startXRef.current = event.clientX;
    startValRef.current = liveValRef.current;
    publishHighlight({ source: "specimen", symbol: probeSymbol });
  };

  const handlePointerMove = (event: PointerEvent<HTMLSpanElement>) => {
    if (!pointerActiveRef.current) return;
    const dx = event.clientX - startXRef.current;
    if (!draggingRef.current && Math.abs(dx) >= 4) {
      draggingRef.current = true;
      activeScrubDragCount += 1;
      rootRef.current?.setAttribute("data-dragging", "true");
    }
    if (!draggingRef.current) return;
    const factor = event.shiftKey ? 0.25 : 1;
    const next = clampAndSnap(startValRef.current + (dx / pixelsPerStep) * factor * step, min, max, step);
    if (next !== liveValRef.current) {
      liveValRef.current = next;
      if (valSpanRef.current) valSpanRef.current.textContent = format(next);
      rootRef.current?.setAttribute("data-modified", Math.abs(next - baseline) > 1e-6 ? "true" : "false");
      onScrubLive(next);
    }
  };

  const stopDrag = (event: PointerEvent<HTMLSpanElement>) => {
    if (!pointerActiveRef.current) return;
    pointerActiveRef.current = false;
    const wasDragging = draggingRef.current;
    draggingRef.current = false;
    if (wasDragging) {
      activeScrubDragCount = Math.max(0, activeScrubDragCount - 1);
    }
    rootRef.current?.removeAttribute("data-dragging");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (wasDragging) {
      onCommit(liveValRef.current);
      return;
    }
    // Gentle single-click nudge (-1 left half, +1 right half) without requiring double ceremony.
    const rect = event.currentTarget.getBoundingClientRect();
    const dir = rect.width > 0 && event.clientX - rect.left < rect.width * 0.42 ? -1 : 1;
    const next = clampAndSnap(startValRef.current + dir * step, min, max, step);
    if (next !== liveValRef.current) {
      liveValRef.current = next;
      onCommit(next);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onResetAll();
      return;
    }
    const mult = event.shiftKey ? 5 : 1;
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      next = clampAndSnap(liveValRef.current + step * mult, min, max, step);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      next = clampAndSnap(liveValRef.current - step * mult, min, max, step);
    } else if (event.key === "Home") {
      next = min;
    } else if (event.key === "End") {
      next = max;
    } else if (event.key === "0" || event.key === "Backspace") {
      next = baseline;
    }
    if (next !== null) {
      event.preventDefault();
      liveValRef.current = next;
      onCommit(next);
    }
  };

  const isModified = Math.abs(value - baseline) > 1e-6;

  return (
    <span
      ref={rootRef}
      role="spinbutton"
      tabIndex={0}
      className="ls-scrub"
      data-modified={isModified ? "true" : undefined}
      aria-label={`${label}（水平拖拽或方向键微调，Shift 精调，双击或 Esc 复位为 ${format(baseline)}）`}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format(value)}
      title={`左右拖拽或方向键调节 ${label}（Shift 精调 · 双击/Esc 复位）`}
      onDoubleClick={() => {
        onCommit(baseline);
      }}
      onMouseEnter={() => {
        if (activeScrubDragCount === 0) publishHighlight({ source: "specimen", symbol: probeSymbol });
      }}
      onMouseLeave={() => {
        if (activeScrubDragCount === 0) clearHighlight("specimen");
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={stopDrag}
      onPointerCancel={stopDrag}
      onKeyDown={handleKeyDown}
    >
      <span ref={valSpanRef}>{format(value)}</span>
    </span>
  );
}

function useSpecimenDock(targetId: string, title: string) {
  const dockStage = useOptionalDockStage();
  const registerDockTarget = dockStage?.registerTarget;
  const toggleDockTarget = dockStage?.toggleDock;
  useEffect(() => {
    if (!registerDockTarget) return;
    return registerDockTarget({ id: targetId, kind: "specimen", title });
  }, [registerDockTarget, targetId, title]);
  const isDockedHere = Boolean(
    dockStage?.docked && dockStage.activeTargetId === targetId && dockStage.stageHost,
  );
  const toggleDock = useCallback(() => {
    toggleDockTarget?.(targetId);
  }, [toggleDockTarget, targetId]);
  const project = (content: ReactNode) => {
    if (isDockedHere && dockStage?.stageHost) {
      return (
        <>
          <div className="ls-docked-stub" data-testid="lab-specimen-docked-stub">
            <span className="ls-docked-stub-label">
              <PanelRight size={13} aria-hidden="true" />
              <span>{title} 已停靠至右侧分屏实验台</span>
            </span>
            <button type="button" className="ls-dock-btn" onClick={toggleDock}>
              <span>收回正文</span>
              <kbd className="wiki-kbd-chip">⌘\</kbd>
            </button>
          </div>
          {createPortal(content, dockStage.stageHost)}
        </>
      );
    }
    return content;
  };
  return { canDock: Boolean(dockStage?.canDock), isDockedHere, toggleDock, project };
}

const CARD_OPTIONS: ReadonlyArray<{ readonly id: AscendCalcCardId; readonly label: string }> = [
  { id: "a2-64g", label: "A2 · 64G" },
  { id: "a3-die64g", label: "A3 · 双芯128G" },
  { id: "310p-24g", label: "310P · 24G" },
];

interface KvSpecimenPreset {
  readonly targetId: string;
  readonly dockTitle: string;
  readonly nameplate: string;
  readonly ariaLabel: string;
  readonly baseline: LabSpecimenState;
}

export const KV_SPECIMEN_PRESETS: Record<
  "kv-memory" | "device-memory" | "tensor-parallel",
  KvSpecimenPreset
> = {
  "kv-memory": {
    targetId: "specimen-kv-memory",
    dockTitle: "HBM 显存游标卡尺",
    nameplate: "VERNIER CALIPER · HBM 1:1",
    ariaLabel: "HBM 显存预算游标卡尺",
    baseline: SPECIMEN_BASELINE,
  },
  "device-memory": {
    targetId: "specimen-device-memory",
    dockTitle: "单卡 HBM3 显存解剖卡尺",
    nameplate: "VERNIER CALIPER · HBM3 64G ANATOMY",
    ariaLabel: "单卡 HBM3 显存占用分层游标卡尺",
    baseline: {
      modelId: "qwen3-8b",
      cardId: "a2-64g",
      tpSize: 1,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 8192,
      maxNumBatchedTokens: 4096,
    },
  },
  "tensor-parallel": {
    targetId: "specimen-tensor-parallel",
    dockTitle: "TP 权重切分与 HCCL 卡尺",
    nameplate: "VERNIER CALIPER · TP WEIGHT & HCCL",
    ariaLabel: "Tensor Parallel 单卡权重切分与 HCCL 显存游标卡尺",
    baseline: {
      modelId: "qwen3-30b-a3b",
      cardId: "a2-64g",
      tpSize: 4,
      gpuMemoryUtilization: 0.88,
      maxModelLen: 16384,
      maxNumBatchedTokens: 4096,
    },
  },
};

function isStateModifiedFromBaseline(state: LabSpecimenState, baseline: LabSpecimenState): boolean {
  return (
    state.modelId !== baseline.modelId ||
    state.cardId !== baseline.cardId ||
    state.tpSize !== baseline.tpSize ||
    Math.abs(state.gpuMemoryUtilization - baseline.gpuMemoryUtilization) > 0.001 ||
    state.maxModelLen !== baseline.maxModelLen ||
    state.maxNumBatchedTokens !== baseline.maxNumBatchedTokens
  );
}

function KvMemoryLabSpecimen({
  mode = "kv-memory",
}: {
  readonly mode?: "kv-memory" | "device-memory" | "tensor-parallel" | undefined;
}) {
  const preset = KV_SPECIMEN_PRESETS[mode];
  const [state, setState] = useState<LabSpecimenState>(preset.baseline);
  const [copied, setCopied] = useState(false);
  const stateRef = useRef<LabSpecimenState>(state);
  stateRef.current = state;
  useEffect(() => {
    setState(preset.baseline);
  }, [preset]);
  const dock = useSpecimenDock(preset.targetId, preset.dockTitle);

  const trenchRef = useRef<HTMLElement | null>(null);
  const deviationBarRef = useRef<HTMLDivElement | null>(null);
  const budgetTextRef = useRef<HTMLOutputElement | null>(null);
  const headroomTextRef = useRef<HTMLOutputElement | null>(null);
  const kvProseTextRef = useRef<HTMLOutputElement | null>(null);
  const kvValRef = useRef<HTMLOutputElement | null>(null);
  const blocksSubRef = useRef<HTMLSpanElement | null>(null);
  const concValRef = useRef<HTMLOutputElement | null>(null);
  const headroomValRef = useRef<HTMLOutputElement | null>(null);
  const aclSubRef = useRef<HTMLSpanElement | null>(null);
  const barWRef = useRef<HTMLDivElement | null>(null);
  const barActRef = useRef<HTMLDivElement | null>(null);
  const barHcclRef = useRef<HTMLDivElement | null>(null);
  const barKvRef = useRef<HTMLDivElement | null>(null);
  const barCutRef = useRef<HTMLDivElement | null>(null);
  const cliCodeRef = useRef<HTMLElement | null>(null);
  const liveCliRef = useRef<string>("");

  const metrics = useMemo(() => computeLabSpecimenMetrics(state, preset.baseline), [state, preset]);
  liveCliRef.current = metrics.cliCommand;

  /** 连续搓盘期间零 React Commit：直写叶子节点与 1:1 显存横截面条 */
  const syncLiveDom = useCallback(
    (draft: LabSpecimenState) => {
      const m = computeLabSpecimenMetrics(draft, preset.baseline);
      const modified = m.isModified;
      liveCliRef.current = m.cliCommand;
      if (trenchRef.current) {
        trenchRef.current.dataset.modified = modified ? "true" : "false";
      }
      if (deviationBarRef.current) {
        deviationBarRef.current.hidden = !modified;
      }
      if (budgetTextRef.current) budgetTextRef.current.textContent = `${m.requestedBudgetGiB.toFixed(2)} GiB`;
      if (headroomTextRef.current) headroomTextRef.current.textContent = `${m.headroomGiB.toFixed(2)} GiB`;
      if (kvProseTextRef.current) {
        kvProseTextRef.current.textContent = m.isOom ? "OOM（0.00 GiB）" : `${m.kvPoolGiB.toFixed(2)} GiB`;
      }
      if (kvValRef.current) {
        kvValRef.current.textContent = m.isOom ? "OOM 缺口" : `${m.kvPoolGiB.toFixed(2)} GiB`;
        kvValRef.current.style.color = m.isOom ? "var(--color-danger)" : "var(--color-kv)";
      }
      if (blocksSubRef.current) {
        blocksSubRef.current.textContent = m.isOom
          ? "预算不足以建立 KV 块池"
          : `${m.usableBlocks.toLocaleString()} 块 × ${m.blockSize} tok`;
      }
      if (concValRef.current) {
        concValRef.current.textContent = m.isOom ? "0 路" : `${m.maxConcurrency.toFixed(1)}×`;
      }
      if (headroomValRef.current) {
        headroomValRef.current.textContent = `${m.headroomGiB.toFixed(2)} GiB`;
        headroomValRef.current.style.color = m.isHeadroomTight ? "var(--color-accent)" : "var(--color-token)";
      }
      if (aclSubRef.current) {
        aclSubRef.current.textContent = `ACLGraph 需 ~${m.aclGraphGiB.toFixed(2)} GiB`;
      }
      const total = Math.max(0.01, m.totalHbmGiB);
      const pct = (v: number) => `${Math.max(0, Math.min(100, (v / total) * 100)).toFixed(2)}%`;
      if (barWRef.current) barWRef.current.style.width = pct(m.weightsGiB);
      if (barActRef.current) barActRef.current.style.width = pct(m.activationGiB);
      if (barHcclRef.current) barHcclRef.current.style.width = pct(m.hcclGiB);
      if (barKvRef.current) barKvRef.current.style.width = m.isOom ? "0%" : pct(m.kvPoolGiB);
      if (barCutRef.current)
        barCutRef.current.style.left = `${(draft.gpuMemoryUtilization * 100).toFixed(1)}%`;
      if (cliCodeRef.current) cliCodeRef.current.textContent = formatSimulatedCliCommand(m.cliCommand);
    },
    [preset],
  );

  const updatePatch = useCallback((patch: Partial<LabSpecimenState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetBaseline = useCallback(() => {
    setState(preset.baseline);
  }, [preset]);

  const handleCopyCli = () => {
    const payload = formatSimulatedCliCommand(liveCliRef.current);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(payload).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      });
    }
  };

  const total = Math.max(0.01, metrics.totalHbmGiB);
  const wPct = Math.min(100, (metrics.weightsGiB / total) * 100);
  const actPct = Math.min(100 - wPct, (metrics.activationGiB / total) * 100);
  const hcclPct = Math.min(100 - wPct - actPct, (metrics.hcclGiB / total) * 100);
  const kvPct = metrics.isOom
    ? 0
    : Math.min(100 - wPct - actPct - hcclPct, (metrics.kvPoolGiB / total) * 100);
  const quarterGiB = Math.round(total / 4);

  const caliperNode = (
    <section
      ref={trenchRef}
      className={`ls-trench${dock.isDockedHere ? " is-in-dock" : ""}`}
      data-testid="lab-specimen-root"
      data-modified={metrics.isModified ? "true" : "false"}
      aria-label={preset.ariaLabel}
      onKeyDown={(event) => {
        if (event.key === "Escape" && metrics.isModified) {
          event.preventDefault();
          resetBaseline();
        }
      }}
    >
      <header className="ls-head">
        <div className="ls-head-left">
          <span className="ls-nameplate">{preset.nameplate}</span>
          <span className="ls-title">
            {metrics.plan.spec.name} · {metrics.plan.card.shortName} · TP={state.tpSize}
            {metrics.autoAdaptedFp16 ? " · FP16" : ""}
          </span>
        </div>

        <div className="ls-controls-strip">
          <fieldset className="ls-seg" aria-label="推演模型">
            {(["qwen3-8b", "qwen3-30b-a3b"] as const).map((mid) => (
              <button
                key={mid}
                type="button"
                className="ls-seg-btn"
                aria-pressed={state.modelId === mid}
                onClick={() =>
                  updatePatch({
                    modelId: mid,
                    tpSize: mid === "qwen3-30b-a3b" && state.tpSize === 1 ? 4 : state.tpSize,
                  })
                }
              >
                {mid === "qwen3-8b" ? "Qwen3-8B" : "30B-A3B"}
              </button>
            ))}
          </fieldset>

          <fieldset className="ls-seg" aria-label="推演卡型">
            {CARD_OPTIONS.map((c) => (
              <button
                key={c.id}
                type="button"
                className="ls-seg-btn"
                aria-pressed={state.cardId === c.id}
                onClick={() => updatePatch({ cardId: c.id })}
              >
                {c.label}
              </button>
            ))}
          </fieldset>

          <fieldset className="ls-seg" aria-label="推演 TP">
            <span className="ls-seg-label">TP</span>
            {([1, 2, 4, 8] as const).map((tp) => (
              <button
                key={tp}
                type="button"
                className="ls-seg-btn"
                aria-pressed={state.tpSize === tp}
                onClick={() => updatePatch({ tpSize: tp })}
              >
                {tp}
              </button>
            ))}
          </fieldset>

          {dock.canDock && (
            <button
              type="button"
              className="ls-dock-btn"
              data-testid="lab-specimen-dock-btn"
              title="停靠至右侧分屏实验台 (⌘\)"
              onClick={dock.toggleDock}
            >
              <PanelRight size={12} aria-hidden="true" />
              <span>{dock.isDockedHere ? "收回" : "Dock ↗"}</span>
              <kbd className="wiki-kbd-chip">⌘\</kbd>
            </button>
          )}
        </div>
      </header>

      <div
        ref={deviationBarRef}
        className="ls-deviation-bar"
        data-testid="lab-specimen-deviation"
        role="status"
        hidden={!metrics.isModified}
      >
        <span>Δ 自定义推演 · 已偏离 v0.30.0 基线</span>
        <button
          type="button"
          className="ls-reset-btn"
          data-testid="lab-specimen-reset"
          onClick={resetBaseline}
        >
          <RotateCcw size={11} aria-hidden="true" />
          <span>Esc 复位</span>
        </button>
      </div>

      {metrics.autoAdaptedFp16 && (
        <div
          role="status"
          data-testid="lab-specimen-310p-fp16-notice"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            margin: "0 14px 10px",
            padding: "6px 10px",
            borderRadius: "var(--radius-field, 4px)",
            border: "1px solid var(--color-accent)",
            background: "var(--color-accent-soft)",
            color: "var(--color-ink)",
            fontSize: 12,
            lineHeight: 1.45,
          }}
        >
          <strong style={{ color: "var(--color-accent)", whiteSpace: "nowrap" }}>310P → FP16</strong>
          <span>已按 310P 硬件自动切为 FP16（昇腾 310P 原生不支持 BF16）</span>
        </div>
      )}

      <div className="ls-body">
        <fieldset className="ls-scrub-strip" aria-label="直接横向拖拽调节显存参数">
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="显存利用率 u"
              probeSymbol="gpu_memory_utilization"
              value={state.gpuMemoryUtilization}
              baseline={preset.baseline.gpuMemoryUtilization}
              min={0.5}
              max={0.98}
              step={0.01}
              format={(v) => `u = ${v.toFixed(2)}`}
              onScrubLive={(gpuMemoryUtilization) =>
                syncLiveDom({ ...stateRef.current, gpuMemoryUtilization })
              }
              onCommit={(gpuMemoryUtilization) => updatePatch({ gpuMemoryUtilization })}
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">
              预算{" "}
              <output ref={budgetTextRef} className="ls-output-val">
                {metrics.requestedBudgetGiB.toFixed(2)} GiB
              </output>
              {" · "}1−u{" "}
              <output ref={headroomTextRef} className="ls-output-val">
                {metrics.headroomGiB.toFixed(2)} GiB
              </output>
            </span>
          </span>
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="单步最大批预算 max_num_batched_tokens"
              probeSymbol="max_num_batched_tokens"
              value={state.maxNumBatchedTokens}
              baseline={preset.baseline.maxNumBatchedTokens}
              min={512}
              max={16384}
              step={512}
              format={(v) => `B = ${v.toLocaleString()}`}
              onScrubLive={(maxNumBatchedTokens) => syncLiveDom({ ...stateRef.current, maxNumBatchedTokens })}
              onCommit={(maxNumBatchedTokens) => updatePatch({ maxNumBatchedTokens })}
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">tok/step</span>
          </span>
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="最大上下文长度 max_model_len"
              probeSymbol="max_model_len"
              value={state.maxModelLen}
              baseline={preset.baseline.maxModelLen}
              min={2048}
              max={65536}
              step={2048}
              format={(v) => `L = ${v.toLocaleString()}`}
              onScrubLive={(maxModelLen) => syncLiveDom({ ...stateRef.current, maxModelLen })}
              onCommit={(maxModelLen) => updatePatch({ maxModelLen })}
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">
              → M_KV{" "}
              <output ref={kvProseTextRef} className="ls-output-val">
                {metrics.isOom ? "OOM（0.00 GiB）" : `${metrics.kvPoolGiB.toFixed(2)} GiB`}
              </output>
            </span>
          </span>
        </fieldset>

        <div className="ls-ruler-wrap">
          <div className="ls-ruler-scale" aria-hidden="true">
            <span style={{ left: "0%" }}>0</span>
            <span style={{ left: "25%" }}>{quarterGiB} GiB</span>
            <span style={{ left: "50%" }}>{quarterGiB * 2} GiB</span>
            <span style={{ left: "75%" }}>{quarterGiB * 3} GiB</span>
            <span style={{ left: "100%" }}>{Math.round(total)} GiB</span>
          </div>
          <div className="ls-bar-track" role="img" aria-label="单卡显存 1:1 比例切分条">
            <div
              ref={barWRef}
              className="ls-bar-seg"
              style={{ width: `${wPct.toFixed(2)}%`, background: "var(--color-weight)" }}
              title="常驻权重"
            >
              {wPct > 12 ? "权重" : ""}
            </div>
            <div
              ref={barActRef}
              className="ls-bar-seg"
              style={{ width: `${actPct.toFixed(2)}%`, background: "var(--color-token)" }}
              title="试跑激活峰"
            >
              {actPct > 10 ? "激活" : ""}
            </div>
            <div
              ref={barHcclRef}
              className="ls-bar-seg"
              style={{ width: `${hcclPct.toFixed(2)}%`, background: "var(--color-comm)" }}
              title="HCCL/非 Torch"
            >
              {hcclPct > 10 ? "HCCL" : ""}
            </div>
            <div
              ref={barKvRef}
              className="ls-bar-seg"
              style={{ width: `${kvPct.toFixed(2)}%`, background: "var(--color-kv)" }}
              title="Paged KV 块池"
            >
              {kvPct > 12 ? "KV 块池" : ""}
            </div>
            <div
              ref={barCutRef}
              className="ls-bar-cut"
              style={{ left: `${(state.gpuMemoryUtilization * 100).toFixed(1)}%` }}
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="ls-metrics">
          <div className="ls-metric-card">
            <span className="ls-metric-label">单卡可用 KV 池</span>
            <output
              ref={kvValRef}
              className="ls-metric-val"
              style={{ color: metrics.isOom ? "var(--color-danger)" : "var(--color-kv)" }}
            >
              {metrics.isOom ? "OOM 缺口" : `${metrics.kvPoolGiB.toFixed(2)} GiB`}
            </output>
            <span ref={blocksSubRef} className="ls-metric-sub">
              {metrics.isOom
                ? "预算不足以建立 KV 块池"
                : `${metrics.usableBlocks.toLocaleString()} 块 × ${metrics.blockSize} tok`}
            </span>
          </div>

          <div className="ls-metric-card">
            <span className="ls-metric-label">满长最大并发</span>
            <output ref={concValRef} className="ls-metric-val">
              {metrics.isOom ? "0 路" : `${metrics.maxConcurrency.toFixed(1)}×`}
            </output>
            <span className="ls-metric-sub">按 max_model_len 满载折算</span>
          </div>

          <div className="ls-metric-card">
            <span className="ls-metric-label">预算外 1 − u 余量</span>
            <output
              ref={headroomValRef}
              className="ls-metric-val"
              style={{ color: metrics.isHeadroomTight ? "var(--color-accent)" : "var(--color-token)" }}
            >
              {metrics.headroomGiB.toFixed(2)} GiB
            </output>
            <span ref={aclSubRef} className="ls-metric-sub">
              ACLGraph 需 ~{metrics.aclGraphGiB.toFixed(2)} GiB
            </span>
          </div>
        </div>

        <div className="ls-cli-bar">
          <div className="ls-cli-top">
            <span>SIMULATED CLI</span>
            <button
              type="button"
              className="ls-copy-btn"
              data-testid="lab-specimen-copy-cli"
              onClick={handleCopyCli}
            >
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              <span>{copied ? "已复制" : "复制 CLI"}</span>
            </button>
          </div>
          <pre className="ls-cli-code">
            <code ref={cliCodeRef}>{formatSimulatedCliCommand(metrics.cliCommand)}</code>
          </pre>
        </div>
      </div>
    </section>
  );

  return dock.project(caliperNode);
}

export interface RooflineSpecimenState {
  readonly chip: "a2" | "950dt";
  readonly precision: "BF16" | "W8A8";
  readonly mRows: number;
  readonly hiddenDim: number;
  readonly kvLen: number;
}

export const ROOFLINE_SPECIMEN_BASELINE: RooflineSpecimenState = {
  chip: "a2",
  precision: "BF16",
  mRows: 16,
  hiddenDim: 4096,
  kvLen: 4096,
};

export function computeRooflineSpecimenMetrics(state: RooflineSpecimenState) {
  const isW8 = state.precision === "W8A8";
  const bwTbs = state.chip === "950dt" ? 4.0 : 1.6;
  const peakTops = state.chip === "950dt" ? (isW8 ? 972 : 486) : isW8 ? 640 : 320;
  const ridge = peakTops / bwTbs;
  const flops = 2 * state.mRows * state.hiddenDim * state.hiddenDim;
  const weightBytes = (isW8 ? 1 : 2) * state.hiddenDim * state.hiddenDim;
  const actBytes = ((isW8 ? 1 : 2) + 2) * state.mRows * state.hiddenDim;
  const totalBytes = Math.max(1, weightBytes + actBytes);
  const intensity = flops / totalBytes;
  const achievedTops = Math.min(peakTops, intensity * bwTbs);
  const utilPct = (achievedTops / peakTops) * 100;
  const isComputeBound = intensity >= ridge;
  const weightSharePct = (weightBytes / totalBytes) * 100;
  const actSharePct = 100 - weightSharePct;
  const isModified =
    state.chip !== ROOFLINE_SPECIMEN_BASELINE.chip ||
    state.precision !== ROOFLINE_SPECIMEN_BASELINE.precision ||
    state.mRows !== ROOFLINE_SPECIMEN_BASELINE.mRows ||
    state.hiddenDim !== ROOFLINE_SPECIMEN_BASELINE.hiddenDim ||
    state.kvLen !== ROOFLINE_SPECIMEN_BASELINE.kvLen;
  const quantFlag = isW8 ? " --quantization ascend" : "";
  const cliCommand = `vllm serve Qwen/Qwen3-8B --max-num-batched-tokens ${Math.max(256, state.mRows * 16)} --max-model-len ${state.kvLen} --enable-mfu-metrics${quantFlag}`;
  return {
    bwTbs,
    peakTops,
    ridge,
    intensity,
    achievedTops,
    utilPct,
    isComputeBound,
    weightMiB: weightBytes / MIB,
    actMiB: actBytes / MIB,
    weightSharePct,
    actSharePct,
    unitLabel: isW8 ? "OP/B" : "FLOP/B",
    rateUnit: isW8 ? "TOP/s" : "TFLOP/s",
    isModified,
    cliCommand,
  };
}

function RooflineLabSpecimen() {
  const [state, setState] = useState<RooflineSpecimenState>(ROOFLINE_SPECIMEN_BASELINE);
  const [copied, setCopied] = useState(false);
  const stateRef = useRef<RooflineSpecimenState>(state);
  stateRef.current = state;
  const dock = useSpecimenDock("specimen-roofline", "Roofline 算术强度标尺");

  const trenchRef = useRef<HTMLElement | null>(null);
  const deviationBarRef = useRef<HTMLDivElement | null>(null);
  const proseIntensityRef = useRef<HTMLOutputElement | null>(null);
  const proseRegimeRef = useRef<HTMLOutputElement | null>(null);
  const intensityValRef = useRef<HTMLOutputElement | null>(null);
  const ridgeSubRef = useRef<HTMLSpanElement | null>(null);
  const topsValRef = useRef<HTMLOutputElement | null>(null);
  const utilSubRef = useRef<HTMLSpanElement | null>(null);
  const weightPctValRef = useRef<HTMLOutputElement | null>(null);
  const bytesSubRef = useRef<HTMLSpanElement | null>(null);
  const barWRef = useRef<HTMLDivElement | null>(null);
  const barActRef = useRef<HTMLDivElement | null>(null);
  const cliCodeRef = useRef<HTMLElement | null>(null);
  const liveCliRef = useRef("");

  const m = useMemo(() => computeRooflineSpecimenMetrics(state), [state]);
  liveCliRef.current = m.cliCommand;

  const syncLiveDom = useCallback((draft: RooflineSpecimenState) => {
    const next = computeRooflineSpecimenMetrics(draft);
    liveCliRef.current = next.cliCommand;
    if (trenchRef.current) trenchRef.current.dataset.modified = next.isModified ? "true" : "false";
    if (deviationBarRef.current) deviationBarRef.current.hidden = !next.isModified;
    if (proseIntensityRef.current) {
      proseIntensityRef.current.textContent = `${next.intensity.toFixed(1)} ${next.unitLabel}`;
    }
    if (proseRegimeRef.current) {
      proseRegimeRef.current.textContent = next.isComputeBound ? "算力平顶区" : "HBM 带宽斜坡区";
    }
    if (intensityValRef.current) {
      intensityValRef.current.textContent = `${next.intensity.toFixed(1)} ${next.unitLabel}`;
      intensityValRef.current.style.color = next.isComputeBound
        ? "var(--color-token)"
        : "var(--color-accent)";
    }
    if (ridgeSubRef.current) {
      ridgeSubRef.current.textContent = `脊点 ${next.ridge.toFixed(1)} ${next.unitLabel}`;
    }
    if (topsValRef.current) {
      topsValRef.current.textContent = `${next.achievedTops.toFixed(1)} ${next.rateUnit}`;
    }
    if (utilSubRef.current) {
      utilSubRef.current.textContent = `屋顶利用率 ${next.utilPct.toFixed(1)}% (峰值 ${next.peakTops})`;
    }
    if (weightPctValRef.current) weightPctValRef.current.textContent = `${next.weightSharePct.toFixed(1)}%`;
    if (bytesSubRef.current) {
      bytesSubRef.current.textContent = `权重 ${next.weightMiB.toFixed(1)}M / 激活 ${next.actMiB.toFixed(2)}M`;
    }
    if (barWRef.current) barWRef.current.style.width = `${next.weightSharePct.toFixed(2)}%`;
    if (barActRef.current) barActRef.current.style.width = `${next.actSharePct.toFixed(2)}%`;
    if (cliCodeRef.current) cliCodeRef.current.textContent = formatSimulatedCliCommand(next.cliCommand);
  }, []);

  const updatePatch = useCallback((patch: Partial<RooflineSpecimenState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  }, []);
  const resetBaseline = useCallback(() => setState(ROOFLINE_SPECIMEN_BASELINE), []);

  const handleCopyCli = () => {
    const payload = formatSimulatedCliCommand(liveCliRef.current);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(payload).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      });
    }
  };

  const caliperNode = (
    <section
      ref={trenchRef}
      className={`ls-trench${dock.isDockedHere ? " is-in-dock" : ""}`}
      data-testid="lab-specimen-root"
      data-variant="roofline"
      data-modified={m.isModified ? "true" : "false"}
      aria-label="Roofline 算术强度游标卡尺"
      onKeyDown={(event) => {
        if (event.key === "Escape" && m.isModified) {
          event.preventDefault();
          resetBaseline();
        }
      }}
    >
      <header className="ls-head">
        <div className="ls-head-left">
          <span className="ls-nameplate">VERNIER CALIPER · ROOFLINE</span>
          <span className="ls-title">
            {state.chip === "950dt" ? "昇腾 950DT" : "Atlas 800T A2"} · {state.precision}
          </span>
        </div>
        <div className="ls-controls-strip">
          <fieldset className="ls-seg" aria-label="芯片带宽标尺">
            {(["a2", "950dt"] as const).map((chip) => (
              <button
                key={chip}
                type="button"
                className="ls-seg-btn"
                aria-pressed={state.chip === chip}
                onClick={() => updatePatch({ chip })}
              >
                {chip === "a2" ? "A2 · 1.6TB/s" : "950DT · 4.0TB/s"}
              </button>
            ))}
          </fieldset>
          <fieldset className="ls-seg" aria-label="矩阵精度">
            {(["BF16", "W8A8"] as const).map((precision) => (
              <button
                key={precision}
                type="button"
                className="ls-seg-btn"
                aria-pressed={state.precision === precision}
                onClick={() => updatePatch({ precision })}
              >
                {precision}
              </button>
            ))}
          </fieldset>
          {dock.canDock && (
            <button
              type="button"
              className="ls-dock-btn"
              data-testid="lab-specimen-dock-btn"
              title="停靠至右侧分屏实验台 (⌘\)"
              onClick={dock.toggleDock}
            >
              <PanelRight size={12} aria-hidden="true" />
              <span>{dock.isDockedHere ? "收回" : "Dock ↗"}</span>
              <kbd className="wiki-kbd-chip">⌘\</kbd>
            </button>
          )}
        </div>
      </header>
      <div
        ref={deviationBarRef}
        className="ls-deviation-bar"
        data-testid="lab-specimen-deviation"
        role="status"
        hidden={!m.isModified}
      >
        <span>Δ 自定义推演 · 已偏离 v0.30.0 基线</span>
        <button
          type="button"
          className="ls-reset-btn"
          data-testid="lab-specimen-reset"
          onClick={resetBaseline}
        >
          <RotateCcw size={11} aria-hidden="true" />
          <span>Esc 复位</span>
        </button>
      </div>

      <div className="ls-body">
        <fieldset className="ls-scrub-strip" aria-label="直接横向拖拽调节 Roofline 参数">
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="批词元行数 M"
              probeSymbol="max_num_batched_tokens"
              value={state.mRows}
              baseline={ROOFLINE_SPECIMEN_BASELINE.mRows}
              min={1}
              max={512}
              step={1}
              format={(v) => `M = ${v}`}
              onScrubLive={(mRows) => syncLiveDom({ ...stateRef.current, mRows })}
              onCommit={(mRows) => updatePatch({ mRows })}
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">tokens/step</span>
          </span>
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="投影维度 H"
              probeSymbol="hidden_size"
              value={state.hiddenDim}
              baseline={ROOFLINE_SPECIMEN_BASELINE.hiddenDim}
              min={2048}
              max={8192}
              step={1024}
              format={(v) => `H = ${v}`}
              onScrubLive={(hiddenDim) => syncLiveDom({ ...stateRef.current, hiddenDim })}
              onCommit={(hiddenDim) => updatePatch({ hiddenDim })}
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">hidden</span>
          </span>
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="目标上下文长度 max_model_len"
              probeSymbol="max_model_len"
              value={state.kvLen}
              baseline={ROOFLINE_SPECIMEN_BASELINE.kvLen}
              min={512}
              max={32768}
              step={512}
              format={(v) => `L = ${v.toLocaleString()}`}
              onScrubLive={(kvLen) => syncLiveDom({ ...stateRef.current, kvLen })}
              onCommit={(kvLen) => updatePatch({ kvLen })}
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">
              → I{" "}
              <output
                ref={proseIntensityRef}
                className="ls-output-val"
              >{`${m.intensity.toFixed(1)} ${m.unitLabel}`}</output>
              {" · "}
              <output ref={proseRegimeRef} className="ls-output-val">
                {m.isComputeBound ? "算力平顶区" : "HBM 带宽斜坡区"}
              </output>
            </span>
          </span>
        </fieldset>
        <div className="ls-bar-track" role="img" aria-label="HBM 搬运中权重与激活流量比例条">
          <div
            ref={barWRef}
            className="ls-bar-seg"
            style={{ width: `${m.weightSharePct.toFixed(2)}%`, background: "var(--color-weight)" }}
          >
            {m.weightSharePct > 18 ? "权重搬运" : ""}
          </div>
          <div
            ref={barActRef}
            className="ls-bar-seg"
            style={{ width: `${m.actSharePct.toFixed(2)}%`, background: "var(--color-token)" }}
          >
            {m.actSharePct > 14 ? "激活" : ""}
          </div>
        </div>
        <div className="ls-metrics">
          <div className="ls-metric-card">
            <span className="ls-metric-label">单步算术强度 I</span>
            <output
              ref={intensityValRef}
              className="ls-metric-val"
              style={{ color: m.isComputeBound ? "var(--color-token)" : "var(--color-accent)" }}
            >
              {`${m.intensity.toFixed(1)} ${m.unitLabel}`}
            </output>
            <span ref={ridgeSubRef} className="ls-metric-sub">
              {`脊点 ${m.ridge.toFixed(1)} ${m.unitLabel}`}
            </span>
          </div>
          <div className="ls-metric-card">
            <span className="ls-metric-label">理想可达算力</span>
            <output ref={topsValRef} className="ls-metric-val">
              {`${m.achievedTops.toFixed(1)} ${m.rateUnit}`}
            </output>
            <span ref={utilSubRef} className="ls-metric-sub">
              {`屋顶利用率 ${m.utilPct.toFixed(1)}% (峰值 ${m.peakTops})`}
            </span>
          </div>
          <div className="ls-metric-card">
            <span className="ls-metric-label">HBM 权重流量占比</span>
            <output ref={weightPctValRef} className="ls-metric-val">
              {`${m.weightSharePct.toFixed(1)}%`}
            </output>
            <span ref={bytesSubRef} className="ls-metric-sub">
              {`权重 ${m.weightMiB.toFixed(1)}M / 激活 ${m.actMiB.toFixed(2)}M`}
            </span>
          </div>
        </div>
        <div className="ls-cli-bar">
          <div className="ls-cli-top">
            <span>SIMULATED CLI</span>
            <button
              type="button"
              className="ls-copy-btn"
              data-testid="lab-specimen-copy-cli"
              onClick={handleCopyCli}
            >
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              <span>{copied ? "已复制" : "复制 CLI"}</span>
            </button>
          </div>
          <pre className="ls-cli-code">
            <code ref={cliCodeRef}>{formatSimulatedCliCommand(m.cliCommand)}</code>
          </pre>
        </div>
      </div>
    </section>
  );

  return dock.project(caliperNode);
}

export interface PagedSpecimenState {
  readonly blockSize: 16 | 64 | 128;
  readonly enablePrefixCaching: boolean;
  readonly numSeqs: number;
  readonly seqLen: number;
  readonly sharedPrefix: number;
}

export const PAGED_SPECIMEN_BASELINE: PagedSpecimenState = {
  blockSize: 128,
  enablePrefixCaching: true,
  numSeqs: 32,
  seqLen: 1800,
  sharedPrefix: 512,
};

/** Qwen3-8B BF16 GQA (36 层 × 8 KV 头 × 128 维 × K/V × 2B = 147,456 B/tok → 128 tok = 18 MiB/块) */
const QWEN3_8B_KV_BYTES_PER_TOKEN = 36 * 8 * 128 * 2 * 2;

export function computePagedSpecimenMetrics(state: PagedSpecimenState) {
  const blocksPerSeq = Math.ceil(state.seqLen / state.blockSize);
  // KVCacheManager.get_computed_blocks reserves the last prompt token for logits.
  const sharedBlocks = state.enablePrefixCaching
    ? Math.floor(Math.min(state.sharedPrefix, state.seqLen - 1) / state.blockSize)
    : 0;
  const savedBlocks = Math.max(0, state.numSeqs - 1) * sharedBlocks;
  const unsharedBlocks = state.numSeqs * blocksPerSeq;
  const physicalBlocks = Math.max(1, unsharedBlocks - savedBlocks);
  const blockMiB = (state.blockSize * QWEN3_8B_KV_BYTES_PER_TOKEN) / MIB;
  const totalKvGiB = (physicalBlocks * blockMiB) / 1024;
  const tailWasteTokensPerSeq = blocksPerSeq * state.blockSize - state.seqLen;
  const totalCapacityTokens = physicalBlocks * state.blockSize;
  const totalWasteTokens = state.numSeqs * tailWasteTokensPerSeq;
  const wastePct = totalCapacityTokens > 0 ? (totalWasteTokens / totalCapacityTokens) * 100 : 0;
  const sharedPct = unsharedBlocks > 0 ? (savedBlocks / unsharedBlocks) * 100 : 0;
  const activeTokens = Math.max(0, totalCapacityTokens - totalWasteTokens - sharedBlocks * state.blockSize);
  const sharedBarPct =
    totalCapacityTokens > 0 ? ((sharedBlocks * state.blockSize) / totalCapacityTokens) * 100 : 0;
  const activeBarPct = totalCapacityTokens > 0 ? (activeTokens / totalCapacityTokens) * 100 : 0;
  const wasteBarPct = Math.max(0, 100 - sharedBarPct - activeBarPct);
  const isModified =
    state.blockSize !== PAGED_SPECIMEN_BASELINE.blockSize ||
    state.enablePrefixCaching !== PAGED_SPECIMEN_BASELINE.enablePrefixCaching ||
    state.numSeqs !== PAGED_SPECIMEN_BASELINE.numSeqs ||
    state.seqLen !== PAGED_SPECIMEN_BASELINE.seqLen ||
    state.sharedPrefix !== PAGED_SPECIMEN_BASELINE.sharedPrefix;
  const prefixFlag = state.enablePrefixCaching ? " --enable-prefix-caching" : " --no-enable-prefix-caching";
  const cliCommand = `vllm serve Qwen/Qwen3-8B --block-size ${state.blockSize} --max-num-seqs ${state.numSeqs} --max-model-len ${Math.max(2048, state.seqLen)}${prefixFlag}`;
  return {
    blocksPerSeq,
    sharedBlocks,
    savedBlocks,
    physicalBlocks,
    blockMiB,
    totalKvGiB,
    tailWasteTokensPerSeq,
    wastePct,
    sharedPct,
    sharedBarPct,
    activeBarPct,
    wasteBarPct,
    isModified,
    cliCommand,
  };
}

export function PagedAttentionLabSpecimen() {
  const [state, setState] = useState<PagedSpecimenState>(PAGED_SPECIMEN_BASELINE);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const stateRef = useRef<PagedSpecimenState>(state);
  stateRef.current = state;
  const dock = useSpecimenDock("specimen-paged-attention", "PagedAttention 块表标尺");

  const trenchRef = useRef<HTMLElement | null>(null);
  const deviationBarRef = useRef<HTMLDivElement | null>(null);
  const proseBlocksRef = useRef<HTMLOutputElement | null>(null);
  const proseWasteRef = useRef<HTMLOutputElement | null>(null);
  const blocksValRef = useRef<HTMLOutputElement | null>(null);
  const kvSubRef = useRef<HTMLSpanElement | null>(null);
  const wasteValRef = useRef<HTMLOutputElement | null>(null);
  const tailSubRef = useRef<HTMLSpanElement | null>(null);
  const savedValRef = useRef<HTMLOutputElement | null>(null);
  const savedSubRef = useRef<HTMLSpanElement | null>(null);
  const barSharedRef = useRef<HTMLDivElement | null>(null);
  const barActiveRef = useRef<HTMLDivElement | null>(null);
  const barWasteRef = useRef<HTMLDivElement | null>(null);
  const cliCodeRef = useRef<HTMLElement | null>(null);
  const liveCliRef = useRef("");

  const m = useMemo(() => computePagedSpecimenMetrics(state), [state]);
  liveCliRef.current = m.cliCommand;

  const syncLiveDom = useCallback((draft: PagedSpecimenState) => {
    const next = computePagedSpecimenMetrics(draft);
    liveCliRef.current = next.cliCommand;
    if (trenchRef.current) trenchRef.current.dataset.modified = next.isModified ? "true" : "false";
    if (deviationBarRef.current) deviationBarRef.current.hidden = !next.isModified;
    if (proseBlocksRef.current)
      proseBlocksRef.current.textContent = `${next.physicalBlocks.toLocaleString()} 块`;
    if (proseWasteRef.current) proseWasteRef.current.textContent = `${next.tailWasteTokensPerSeq} tok`;
    if (blocksValRef.current) blocksValRef.current.textContent = `${next.physicalBlocks.toLocaleString()} 块`;
    if (kvSubRef.current) {
      kvSubRef.current.textContent = `${next.totalKvGiB.toFixed(2)} GiB (${next.blockMiB.toFixed(2)} MiB/块)`;
    }
    if (wasteValRef.current) wasteValRef.current.textContent = `${next.wastePct.toFixed(1)}%`;
    if (tailSubRef.current) {
      tailSubRef.current.textContent = `尾块余 ${next.tailWasteTokensPerSeq} / ${draft.blockSize} tok`;
    }
    if (savedValRef.current) savedValRef.current.textContent = `${next.savedBlocks.toLocaleString()} 块`;
    if (savedSubRef.current) {
      savedSubRef.current.textContent = `节省 KV 空间 ${next.sharedPct.toFixed(1)}%`;
    }
    if (barSharedRef.current) barSharedRef.current.style.width = `${next.sharedBarPct.toFixed(2)}%`;
    if (barActiveRef.current) barActiveRef.current.style.width = `${next.activeBarPct.toFixed(2)}%`;
    if (barWasteRef.current) barWasteRef.current.style.width = `${next.wasteBarPct.toFixed(2)}%`;
    if (cliCodeRef.current) cliCodeRef.current.textContent = formatSimulatedCliCommand(next.cliCommand);
  }, []);

  const updatePatch = useCallback((patch: Partial<PagedSpecimenState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  }, []);
  const resetBaseline = useCallback(() => setState(PAGED_SPECIMEN_BASELINE), []);

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard.writeText(formatSimulatedCliCommand(liveCliRef.current));
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
    setTimeout(() => setCopyStatus("idle"), 2000);
  };

  const caliperNode = (
    <section
      ref={trenchRef}
      className={`ls-trench${dock.isDockedHere ? " is-in-dock" : ""}`}
      data-testid="lab-specimen-root"
      data-variant="paged-attention"
      data-modified={m.isModified ? "true" : "false"}
      aria-label="PagedAttention 物理块表游标卡尺"
      onKeyDown={(event) => {
        if (event.key === "Escape" && m.isModified) {
          event.preventDefault();
          resetBaseline();
        }
      }}
    >
      <header className="ls-head">
        <div className="ls-head-left">
          <span className="ls-nameplate">VERNIER CALIPER · PAGED BLOCKS</span>
          <span className="ls-title">Qwen3-8B (BF16) · block_size={state.blockSize}</span>
        </div>
        <div className="ls-controls-strip">
          <fieldset className="ls-seg" aria-label="物理块大小 block_size">
            <span className="ls-seg-label">Block</span>
            {([16, 64, 128] as const).map((blockSize) => (
              <button
                key={blockSize}
                type="button"
                className="ls-seg-btn"
                aria-pressed={state.blockSize === blockSize}
                onClick={() => updatePatch({ blockSize })}
              >
                {blockSize === 128 ? "128 (昇腾默认)" : `${blockSize}`}
              </button>
            ))}
          </fieldset>
          <fieldset className="ls-seg" aria-label="前缀缓存开关">
            {([true, false] as const).map((enablePrefixCaching) => (
              <button
                key={String(enablePrefixCaching)}
                type="button"
                className="ls-seg-btn"
                aria-pressed={state.enablePrefixCaching === enablePrefixCaching}
                onClick={() => updatePatch({ enablePrefixCaching })}
              >
                {enablePrefixCaching ? "共享开启" : "关闭共享"}
              </button>
            ))}
          </fieldset>
          {dock.canDock && (
            <button
              type="button"
              className="ls-dock-btn"
              data-testid="lab-specimen-dock-btn"
              title="停靠至右侧分屏实验台 (⌘\)"
              onClick={dock.toggleDock}
            >
              <PanelRight size={12} aria-hidden="true" />
              <span>{dock.isDockedHere ? "收回" : "Dock ↗"}</span>
              <kbd className="wiki-kbd-chip">⌘\</kbd>
            </button>
          )}
        </div>
      </header>
      <div
        ref={deviationBarRef}
        className="ls-deviation-bar"
        data-testid="lab-specimen-deviation"
        role="status"
        hidden={!m.isModified}
      >
        <span>已修改实验参数</span>
        <button
          type="button"
          className="ls-reset-btn"
          data-testid="lab-specimen-reset"
          onClick={resetBaseline}
        >
          <RotateCcw size={11} aria-hidden="true" />
          <span>Esc 复位</span>
        </button>
      </div>

      <div className="ls-body">
        <p className="pmp-summary">
          左右拖动数字或用方向键微调。假设单卡上每条提示词一样长，相同前缀已有完整块可复用。即使提示词完全相同，也要重算末词所在的块。试试关闭共享，看物理块数怎样变化。
        </p>
        <fieldset className="ls-scrub-strip" aria-label="直接横向拖拽调节 PagedAttention 参数">
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="并发请求数 max_num_seqs"
              probeSymbol="max_num_seqs"
              value={state.numSeqs}
              baseline={PAGED_SPECIMEN_BASELINE.numSeqs}
              min={1}
              max={256}
              step={1}
              format={(v) => `并发 ${v}`}
              onScrubLive={(numSeqs) => syncLiveDom({ ...stateRef.current, numSeqs })}
              onCommit={(numSeqs) => updatePatch({ numSeqs })}
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">条请求</span>
          </span>
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="每条序列长度"
              probeSymbol="max_model_len"
              value={state.seqLen}
              baseline={PAGED_SPECIMEN_BASELINE.seqLen}
              min={256}
              max={16384}
              step={8}
              format={(v) => `每条 ${v.toLocaleString()}`}
              onScrubLive={(seqLen) => syncLiveDom({ ...stateRef.current, seqLen })}
              onCommit={(seqLen) =>
                updatePatch({ seqLen, sharedPrefix: Math.min(state.sharedPrefix, seqLen) })
              }
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">词</span>
          </span>
          <span className="ls-scrub-field">
            <SafeScrubbableNumber
              label="公共系统前缀长度"
              probeSymbol="enable_prefix_caching"
              value={state.sharedPrefix}
              baseline={Math.min(state.seqLen, PAGED_SPECIMEN_BASELINE.sharedPrefix)}
              min={0}
              max={state.seqLen}
              step={8}
              format={(v) => `公共前缀 ${v.toLocaleString()} 词`}
              onScrubLive={(sharedPrefix) => syncLiveDom({ ...stateRef.current, sharedPrefix })}
              onCommit={(sharedPrefix) => updatePatch({ sharedPrefix })}
              onResetAll={resetBaseline}
            />
            <span className="ls-scrub-meta">
              →{" "}
              <output
                ref={proseBlocksRef}
                className="ls-output-val"
              >{`${m.physicalBlocks.toLocaleString()} 块`}</output>
              {" · 尾块余 "}
              <output
                ref={proseWasteRef}
                className="ls-output-val"
              >{`${m.tailWasteTokensPerSeq} tok`}</output>
            </span>
          </span>
        </fieldset>
        <div className="ls-bar-track" role="img" aria-label="物理块池中共享前缀、私有有效块与尾块碎片比例条">
          <div
            ref={barSharedRef}
            className="ls-bar-seg"
            style={{ width: `${m.sharedBarPct.toFixed(2)}%`, background: "var(--color-token)" }}
          >
            {m.sharedBarPct > 12 ? "共享前缀" : ""}
          </div>
          <div
            ref={barActiveRef}
            className="ls-bar-seg"
            style={{ width: `${m.activeBarPct.toFixed(2)}%`, background: "var(--color-kv)" }}
          >
            {m.activeBarPct > 18 ? "私有有效 KV 块" : ""}
          </div>
          <div
            ref={barWasteRef}
            className="ls-bar-seg"
            style={{ width: `${m.wasteBarPct.toFixed(2)}%`, background: "var(--color-weight)" }}
          >
            {m.wasteBarPct > 12 ? "尾碎片" : ""}
          </div>
        </div>
        <div className="ls-metrics">
          <div className="ls-metric-card">
            <span className="ls-metric-label">预计占用物理块</span>
            <output ref={blocksValRef} className="ls-metric-val" style={{ color: "var(--color-kv)" }}>
              {`${m.physicalBlocks.toLocaleString()} 块`}
            </output>
            <span ref={kvSubRef} className="ls-metric-sub">
              {`${m.totalKvGiB.toFixed(2)} GiB (${m.blockMiB.toFixed(2)} MiB/块)`}
            </span>
          </div>
          <div className="ls-metric-card">
            <span className="ls-metric-label">尾块内部碎片率</span>
            <output ref={wasteValRef} className="ls-metric-val" style={{ color: "var(--color-weight)" }}>
              {`${m.wastePct.toFixed(1)}%`}
            </output>
            <span ref={tailSubRef} className="ls-metric-sub">
              {`尾块余 ${m.tailWasteTokensPerSeq} / ${state.blockSize} tok`}
            </span>
          </div>
          <div className="ls-metric-card">
            <span className="ls-metric-label">前缀共享省下物理块</span>
            <output ref={savedValRef} className="ls-metric-val" style={{ color: "var(--color-token)" }}>
              {`${m.savedBlocks.toLocaleString()} 块`}
            </output>
            <span ref={savedSubRef} className="ls-metric-sub">
              {`节省 KV 空间 ${m.sharedPct.toFixed(1)}%`}
            </span>
          </div>
        </div>
        <div className="ls-cli-bar">
          <div className="ls-cli-top">
            <span>模拟命令 · 昇腾常规配置下，16 和 64 可能被改回 128</span>
            <button
              type="button"
              className="ls-copy-btn"
              data-testid="lab-specimen-copy-cli"
              onClick={handleCopyCli}
            >
              {copyStatus === "copied" ? (
                <Check size={12} aria-hidden="true" />
              ) : (
                <Copy size={12} aria-hidden="true" />
              )}
              <span>
                {copyStatus === "copied"
                  ? "已复制"
                  : copyStatus === "failed"
                    ? "请手动复制下方命令"
                    : "复制命令"}
              </span>
            </button>
          </div>
          <pre className="ls-cli-code">
            <code ref={cliCodeRef}>{formatSimulatedCliCommand(m.cliCommand)}</code>
          </pre>
        </div>
      </div>
    </section>
  );

  return dock.project(caliperNode);
}

export function LabSpecimen({
  variant = "kv-memory",
}: {
  readonly variant?: LabSpecimenVariant | undefined;
}) {
  if (variant === "roofline") return <RooflineLabSpecimen />;
  return <KvMemoryLabSpecimen key={variant} mode={variant} />;
}
