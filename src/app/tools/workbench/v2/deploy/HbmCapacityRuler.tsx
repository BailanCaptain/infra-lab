import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { blocksAtLength } from "@/sim/modelspec/kvAdmission";
import { GIB } from "@/sim/modelspec/workbenchCapacity";
import type { DeploymentDie, DeploymentHost } from "@/sim/pareto/a3/workbenchSnapshots";
import { HBM_RULER_HEIGHT, placeRulerLabels, rulerSegments } from "@/viz2d/workbench/v2/rulerGeometry";
import { HBM_CAUSAL_SEGMENT_META, type HbmCausalSegment, toHbmCausalSegment } from "./causalHover";
import { parallelLabel } from "./ModelParallelTree";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const gib = (n: number) => (n / GIB).toFixed(2);
const fmt = (n: number) => n.toLocaleString("en-US");
const UTIL_PRESETS = [0.85, 0.88, 0.9, 0.92, 0.94, 0.95] as const;

export function HbmCapacityRuler({
  host,
  die,
  compare = false,
  siblingKvBytes = null,
  activeSegment = null,
  pinnedSegment = null,
  onHoverSegment,
  onTogglePinSegment,
  onChangeUtil,
}: {
  host: DeploymentHost;
  die: DeploymentDie;
  compare?: boolean;
  siblingKvBytes?: number | null;
  activeSegment?: HbmCausalSegment | null;
  pinnedSegment?: HbmCausalSegment | null;
  onHoverSegment?: (seg: HbmCausalSegment | null) => void;
  onTogglePinSegment?: (seg: HbmCausalSegment) => void;
  onChangeUtil?: (u: number) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(800);
  useIsomorphicLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const syncWidth = () => {
      const next = node.clientWidth;
      if (next > 0) resize((prev) => (prev === next ? prev : next));
    };
    syncWidth();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const c = die.capacity;
  const kvRatio = c.kv > 0 && siblingKvBytes && siblingKvBytes > 0 ? c.kv / siblingKvBytes : null;
  const poolUtil = c.hbm > 0 ? c.budget / c.hbm : 0.9;
  const roundedPoolUtil = Number(poolUtil.toFixed(4));
  const formatUtilOption = (u: number): string => {
    const fixed2 = Number(u.toFixed(2));
    return Math.abs(u - fixed2) < 1e-4 ? fixed2.toFixed(2) : String(Number(u.toFixed(4)));
  };
  const utilOptions = UTIL_PRESETS.some((v) => Math.abs(v - roundedPoolUtil) < 1e-4)
    ? [...UTIL_PRESETS]
    : [...UTIL_PRESETS, roundedPoolUtil].sort((a, b) => a - b);
  const matchedUtil = utilOptions.find((v) => Math.abs(v - roundedPoolUtil) < 1e-4) ?? utilOptions[0]!;
  const matchedUtilStr = formatUtilOption(matchedUtil);
  const { x, domain, segments } = rulerSegments(c, width);
  const oom = c.budgetGap > 0;
  const labels = placeRulerLabels(
    segments
      .filter((s) => s.bytes > 0 && !(oom && s.kind === "reserve"))
      .map((s) => {
        const span = s.right - s.left;
        const fullTitle = `${(s.kind === "runtime" ? "运行时 " : "") + gib(s.bytes)} GiB`;
        const fullWidth = fullTitle.length * 8 + 10;
        const useCompactReserve = s.kind === "reserve" && span < fullWidth + 8 && span >= 46;
        const title = useCompactReserve ? `${gib(s.bytes)}G` : fullTitle;
        return {
          key: s.kind,
          center: (s.left + s.right) / 2,
          span: s.kind === "runtime" ? 0 : span,
          width: useCompactReserve ? title.length * 7 + 4 : fullWidth,
        };
      }),
    width,
    8,
    Math.min(width, compare ? 335 : 365),
  );
  const rows = Math.max(1, ...labels.map((l) => l.row + 1));
  const hbmGiB = c.hbm / GIB;
  const tickStep = hbmGiB <= 32 ? 8 : hbmGiB <= 64 ? 16 : 32;
  const tickValues: number[] = [];
  for (let g = 0; g < hbmGiB; g += tickStep) tickValues.push(g);
  const calloutDropXs = labels.filter((l) => l.row >= 0).map((l) => l.center);
  const ticks = tickValues
    .map((n) => n * GIB)
    .filter(
      (n) =>
        n < c.budget &&
        x(c.budget - n) > 62 &&
        (n === 0 || !calloutDropXs.some((cx) => Math.abs(x(n) - cx) < 22)),
    );
  const demandOutside = domain > c.hbm;
  const hardAtEnd = x(domain - c.hbm) < 45;
  const narrowLimit = x(c.hbm - c.budget) < 94;
  const top = rows * 21 + (oom ? 52 : 25);
  const weights = die.weights;
  const limit = Math.round((1 - c.budget / c.hbm) * 100);

  const stage = host.role.plan.fourQuestions.q2Capacity.ppStageSlices?.find(
    (s) => s.stageIndex === die.ppStageIndex,
  );
  const blockSize = stage?.layout.blockSize ?? host.role.blockSizeTokens;
  const refTokens = Math.min(4096, host.role.maxModelLen);
  const refLabel = refTokens % 1024 === 0 ? `${refTokens / 1024}K` : `${fmt(refTokens)} tok`;
  const blocksPerRefReq = stage?.layout
    ? blocksAtLength(stage.layout, refTokens)
    : Math.max(1, Math.ceil(refTokens / Math.max(1, blockSize)));
  const linearLimit =
    stage && stage.perSeqFixedLinearStateBytes > 0
      ? Math.floor(c.kv / stage.perSeqFixedLinearStateBytes)
      : Number.POSITIVE_INFINITY;
  const perLaneReq =
    blocksPerRefReq > 0 ? Math.min(linearLimit, Math.floor(c.availableBlocks / blocksPerRefReq)) : 0;
  const roleType = host.role.role;
  const poolReq = perLaneReq * host.role.dpSize * host.role.instanceCount;
  const scheduleSlots = host.role.maxNumSeqs * host.role.dpSize * host.role.instanceCount;
  const showRatioBadge = kvRatio !== null && kvRatio > 1.2;

  return (
    <div
      ref={rootRef}
      className="wb2-ruler"
      data-testid={`wb2-ruler-${host.role.role}`}
      data-compare={compare}
      data-weight={c.weight}
      data-kv={c.kv}
      data-gap={c.budgetGap}
      data-overflow={c.physicalOverflow}
    >
      <div className="wb2-ruler-head">
        <strong className="wb2-ruler-name">
          {compare ? "对比" : "当前选中"} · {host.label} Card {die.cardIndex} / Die {die.dieIndex} （
          {parallelLabel(host.role)}）
        </strong>
        <div className="wb2-ruler-meta">
          {!compare && !oom && c.kv > 0 && (
            <span className="wb2-cap-note">
              按 {blockSize}-token 页块折算 {refLabel} 理论驻留 · 实测并发以运行压测为准
            </span>
          )}
          {onChangeUtil && (
            <label
              className="wb2-inline-u"
              title={`${roleType === "decode" ? "Decode" : roleType === "prefill" ? "Prefill" : "当前"} 池显存利用率 u`}
            >
              <span>u</span>
              <select
                aria-label={`${roleType === "decode" ? "Decode" : roleType === "prefill" ? "Prefill" : "当前"} 显存利用率`}
                data-testid={`wb2-ruler-u-${roleType}`}
                value={matchedUtilStr}
                onChange={(e) => onChangeUtil(Number(e.target.value))}
              >
                {utilOptions.map((u) => {
                  const label = formatUtilOption(u);
                  return (
                    <option key={label} value={label}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
        </div>
      </div>
      <div className="wb2-scale" ref={ref} style={{ height: top + HBM_RULER_HEIGHT }}>
        <div className="wb2-ticks" style={{ top: top - 21 }}>
          {ticks.map((n) => (
            <span key={n} style={{ left: x(n) }}>
              {n / GIB}
            </span>
          ))}
          <span
            className="wb2-budget"
            style={{ left: x(c.budget), transform: narrowLimit ? "translateX(-115%)" : "translateX(-50%)" }}
          >
            {gib(c.budget)}
            {oom ? " 预算" : ""}
          </span>
          <span
            className={oom ? "wb2-hard-limit" : ""}
            style={{
              left: x(c.hbm),
              top: oom ? -21 : 0,
              transform:
                hardAtEnd || (oom && x(domain - c.hbm) < 88) ? "translateX(-100%)" : "translateX(-50%)",
            }}
          >
            {(c.hbm / GIB).toFixed(1)} GiB{oom ? "（物理上限）" : ""}
          </span>
          {demandOutside && (
            <span className="wb2-demand" style={{ right: 0, transform: "none" }}>
              {gib(domain)} GiB
            </span>
          )}
        </div>
        <div
          className="wb2-track"
          style={{ top, height: HBM_RULER_HEIGHT }}
          data-testid="wb2-track"
          data-causal-active={activeSegment ?? ""}
        >
          {segments.map((s) => {
            const causal = toHbmCausalSegment(s.kind);
            const isHot = causal !== null && activeSegment === causal;
            const isDim = activeSegment !== null && causal !== activeSegment;
            const segMeta = causal ? HBM_CAUSAL_SEGMENT_META[causal] : null;
            if (!causal) {
              return (
                <i
                  key={s.kind}
                  className={`wb2-${s.kind}`}
                  data-hbm-seg={s.kind}
                  style={{ left: s.left, width: s.right - s.left }}
                />
              );
            }
            return (
              <button
                type="button"
                key={s.kind}
                className={`wb2-${s.kind}`}
                data-ruler-seg={causal}
                data-hbm-seg={causal}
                data-causal-active={isHot ? "true" : undefined}
                data-causal-dim={isDim ? "true" : undefined}
                aria-label={segMeta ? `${segMeta.fullLabel} ${gib(s.bytes)} GiB` : undefined}
                aria-pressed={pinnedSegment === causal}
                title={segMeta ? `${segMeta.fullLabel} · ${segMeta.deployFormula}` : undefined}
                style={{ left: s.left, width: s.right - s.left }}
                onMouseEnter={() => onHoverSegment?.(causal)}
                onMouseLeave={() => onHoverSegment?.(null)}
                onFocus={() => onHoverSegment?.(causal)}
                onBlur={() => onHoverSegment?.(null)}
                onClick={() => onTogglePinSegment?.(causal)}
              />
            );
          })}
          {oom && (
            <i
              className="wb2-gap"
              style={{
                left: x(c.budget),
                width: x(c.budgetGap),
                pointerEvents: "none",
                backgroundColor: "transparent",
                backgroundImage: `repeating-linear-gradient(135deg,transparent 0 5px,var(--wb-critical) 5px 6px),linear-gradient(to right, transparent ${x(Math.max(0, c.weight + c.runtime - c.budget))}px,var(--wb-critical-wash) 0)`,
              }}
            />
          )}
          {oom && <i className="wb2-physical" style={{ left: x(c.hbm), pointerEvents: "none" }} />}
        </div>
        {labels.map((l) => {
          const y = l.row < 0 ? top : 21 * l.row;
          const nearRightTick = l.row >= 0 && Math.abs(l.x - x(c.hbm)) < (oom ? 210 : 120);
          const detour = nearRightTick;
          const labelX = detour
            ? oom
              ? Math.max(62, Math.min(l.x, x(c.hbm) - 195))
              : Math.max(62, Math.min(l.x, x(c.budget) - 56))
            : l.x;
          const seg = segments.find((s) => s.kind === l.key)!;
          const bytes = seg.bytes;
          const compactInside =
            l.key === "reserve" && l.row < 0 && seg.right - seg.left < `${gib(bytes)} GiB`.length * 8 + 18;
          const causal = toHbmCausalSegment(l.key);
          const isHot = causal !== null && activeSegment === causal;
          if (!causal || l.row < 0) {
            return (
              <span
                key={l.key}
                data-hbm-seg-label={l.key}
                data-causal-active={isHot ? "true" : undefined}
                className="wb2-seg-label"
                style={{ left: labelX, top: y, pointerEvents: l.row < 0 ? "none" : undefined }}
              >
                {l.row >= 0 && (
                  <svg aria-hidden="true" width="1" height="1">
                    <path
                      d={
                        detour
                          ? oom
                            ? `M0 0 v${top - 19 - y} H${l.center - labelX} v7`
                            : `M0 0 v${top - 4 - y} H${l.center - labelX} v4`
                          : `M0 0 v5 H${l.center - labelX} V${top - y}`
                      }
                    />
                  </svg>
                )}
                {compactInside
                  ? `${gib(bytes)}G`
                  : `${l.key === "runtime" ? "运行时 " : ""}${gib(bytes)} GiB`}
              </span>
            );
          }
          return (
            <button
              type="button"
              key={l.key}
              data-hbm-seg-label={l.key}
              data-causal-active={isHot ? "true" : undefined}
              className="wb2-seg-label"
              style={{ left: labelX, top: y }}
              onMouseEnter={() => onHoverSegment?.(causal)}
              onMouseLeave={() => onHoverSegment?.(null)}
              onFocus={() => onHoverSegment?.(causal)}
              onBlur={() => onHoverSegment?.(null)}
              onClick={() => onTogglePinSegment?.(causal)}
            >
              {l.row >= 0 && (
                <svg aria-hidden="true" width="1" height="1">
                  <path
                    d={
                      detour
                        ? oom
                          ? `M0 0 v${top - 19 - y} H${l.center - labelX} v7`
                          : `M0 0 v${top - 4 - y} H${l.center - labelX} v4`
                        : `M0 0 H${l.center - labelX - 16} L${l.center - labelX} ${top - 12 - y}`
                    }
                  />
                </svg>
              )}
              {compactInside ? `${gib(bytes)}G` : `${l.key === "runtime" ? "运行时 " : ""}${gib(bytes)} GiB`}
            </button>
          );
        })}
      </div>
      <div className="wb2-breakdown">
        <span>
          <strong>权重 {gib(c.weight)}G</strong>
          {weights.routedExpertBytes > 0 && (
            <small className="wb2-formula">
              {" "}
              = 路由专家 {gib(weights.routedExpertBytes)}G + 其余 {gib(c.weight - weights.routedExpertBytes)}G
            </small>
          )}
        </span>
        {oom ? (
          <>
            <span>
              总需 <strong>{gib(c.demand)} GiB</strong> · 最低 KV {gib(c.minimumKv)} GiB · 缺{" "}
              {fmt(c.missingBlocks)} 块
            </span>
            <span>
              预算缺口 <strong>{gib(c.budgetGap)} GiB</strong> · 物理超出 {gib(c.physicalOverflow)} GiB
            </span>
          </>
        ) : (
          <div className="wb2-breakdown-right">
            <span className={`wb2-kv-pill is-${roleType}`}>
              <span>
                可用 KV <strong>{gib(c.kv)}G</strong> · {fmt(c.availableBlocks)} 块 →{" "}
                {roleType === "prefill" ? (
                  <>
                    {refLabel} 理论驻留 ≈ <strong>{fmt(poolReq)} 条</strong> · 单批预算{" "}
                    <strong>{fmt(host.role.maxNumBatchedTokens)} tok</strong>
                  </>
                ) : (
                  <>
                    {refLabel} 理论驻留 ≈ <strong>{fmt(poolReq)} 条</strong> · 调度席位上限{" "}
                    <strong>{fmt(scheduleSlots)} 槽</strong>
                  </>
                )}
              </span>
              {showRatioBadge && <span className="wb2-kv-mult">{kvRatio.toFixed(1)}×</span>}
            </span>
            <span className="wb2-formula">预留 {limit}%</span>
          </div>
        )}
      </div>
    </div>
  );
}
