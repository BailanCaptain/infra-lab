import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { blocksAtLength } from "@/sim/modelspec/kvAdmission";
import { GIB } from "@/sim/modelspec/workbenchCapacity";
import type { DeploymentDie, DeploymentHost } from "@/sim/pareto/a3/workbenchSnapshots";
import { HBM_RULER_HEIGHT, placeRulerLabels, rulerSegments } from "@/viz2d/workbench/v2/rulerGeometry";
import { parallelLabel } from "./ModelParallelTree";

const gib = (n: number) => (n / GIB).toFixed(2);
const fmt = (n: number) => n.toLocaleString("en-US");
export function HbmCapacityRuler({
  host,
  die,
  compare = false,
}: {
  host: DeploymentHost;
  die: DeploymentDie;
  compare?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(800);
  const [kvRatio, setKvRatio] = useState<number | null>(null);
  useEffect(() => {
    const node = ref.current!;
    const observer = new ResizeObserver(() => resize(Math.max(1, node.clientWidth)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const c = die.capacity;
  useLayoutEffect(() => {
    const container = rootRef.current?.closest(".wb2-capacity");
    if (!container) {
      setKvRatio(null);
      return;
    }
    const sibling = container.querySelector<HTMLElement>(
      `.wb2-ruler[data-compare="${compare ? "false" : "true"}"]`,
    );
    const otherKv = Number(sibling?.getAttribute("data-kv") ?? "0");
    if (c.kv > 0 && otherKv > 0) {
      setKvRatio(c.kv / otherKv);
    } else {
      setKvRatio(null);
    }
  }, [c.kv, compare]);
  const { x, domain, segments } = rulerSegments(c, width);
  const oom = c.budgetGap > 0;
  const labels = placeRulerLabels(
    segments
      .filter((s) => s.bytes > 0 && !(oom && s.kind === "reserve"))
      .map((s) => {
        const title = `${(s.kind === "runtime" ? "运行时 " : "") + gib(s.bytes)} GiB`;
        return {
          key: s.kind,
          center: (s.left + s.right) / 2,
          span: s.kind === "runtime" ? 0 : s.right - s.left,
          width: title.length * 8 + 10,
        };
      }),
    width,
    8,
    Math.min(width, compare ? 335 : 365),
  );
  const rows = Math.max(1, ...labels.map((l) => l.row + 1));
  const ticks = [0, 16, 32, 48].map((n) => n * GIB).filter((n) => n < c.budget && x(c.budget - n) > 62);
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
  const poolReq =
    roleType === "decode"
      ? perLaneReq * host.role.dpSize * (host.role.nodesPerInstance > 1 ? 1 : host.role.instanceCount)
      : perLaneReq * host.role.dpSize;
  const scheduleSlots =
    host.role.maxNumSeqs * host.role.dpSize * (host.role.nodesPerInstance > 1 ? 1 : host.role.instanceCount);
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
      {!compare && !oom && c.kv > 0 && (
        <span className="wb2-cap-note">
          按 {blockSize}-token 页块折算 {refLabel} 理论驻留 · 实际达标并发由运行压测确定
        </span>
      )}
      <strong className="wb2-ruler-name">
        {compare ? "对比" : "当前选中"} · {host.label} Card {die.cardIndex} / Die {die.dieIndex} （
        {parallelLabel(host.role)}）
      </strong>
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
        <div className="wb2-track" style={{ top, height: HBM_RULER_HEIGHT }} data-testid="wb2-track">
          {segments.map((s) => (
            <i key={s.kind} className={`wb2-${s.kind}`} style={{ left: s.left, width: s.right - s.left }} />
          ))}
          {oom && (
            <i
              className="wb2-gap"
              style={{
                left: x(c.budget),
                width: x(c.budgetGap),
                backgroundColor: "transparent",
                backgroundImage: `repeating-linear-gradient(135deg,transparent 0 5px,var(--wb-critical) 5px 6px),linear-gradient(to right, transparent ${x(Math.max(0, c.weight + c.runtime - c.budget))}px,var(--wb-critical-wash) 0)`,
              }}
            />
          )}
          {oom && <i className="wb2-physical" style={{ left: x(c.hbm) }} />}
        </div>
        {labels.map((l) => {
          const y = l.row < 0 ? top : 21 * l.row;
          const detour = oom && l.row >= 0 && Math.abs(l.x - x(c.hbm)) < 210;
          const labelX = detour ? Math.max(62, Math.min(l.x, x(c.hbm) - 195)) : l.x;
          const bytes = segments.find((s) => s.kind === l.key)!.bytes;
          return (
            <span
              key={l.key}
              data-hbm-seg-label={l.key}
              className="wb2-seg-label"
              style={{ left: labelX, top: y }}
            >
              {l.row >= 0 && (
                <svg aria-hidden="true" width="1" height="1">
                  <path
                    d={
                      detour
                        ? `M0 0 v${top - 19 - y} H${l.center - labelX} v7`
                        : `M0 0 H${l.center - labelX - 16} L${l.center - labelX} ${top - 12 - y}`
                    }
                  />
                </svg>
              )}
              {l.key === "runtime" ? "运行时 " : ""}
              {gib(bytes)} GiB
            </span>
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
