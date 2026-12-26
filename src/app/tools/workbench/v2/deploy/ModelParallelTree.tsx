import { computeEpExpertRange } from "@/sim/modelspec/placement";
import { GIB } from "@/sim/modelspec/workbenchCapacity";
import { formatExpertRangeTag } from "@/sim/modelspec/workbenchPlacement";
import type { RoleDeployment } from "@/sim/pareto/a3/workbenchContracts";
import {
  type DeploymentDie,
  type DeploymentPlanSnapshot,
  defaultDie,
} from "@/sim/pareto/a3/workbenchSnapshots";

const EP_DOT_KEYS = Array.from({ length: 16 }, (_, n) => `dot-${n}`);

export function parallelLabel(role: RoleDeployment) {
  return (
    (role.dpSize > 1 ? `DP${role.dpSize} · ` : "") +
    "TP" +
    role.tpSize +
    (role.enableEp ? ` · EP${role.plan.inputSummary.epWorldSize}` : "") +
    (role.ppSize > 1 ? ` · PP${role.ppSize}` : "")
  );
}

export function ModelParallelTree({
  plan,
  selected,
  onPick,
}: {
  plan: DeploymentPlanSnapshot;
  selected: DeploymentDie;
  onPick: (die: DeploymentDie) => void;
}) {
  const { spec } = plan.report.model;
  const role = plan.report.roles.find((r) => r.role === selected.role)!;
  const { inputSummary } = role.plan;
  const weights = selected.weights;
  const firstMoe = spec.layers.findIndex((l) => l.mlp.kind === "moe");
  const layer = spec.layers[Math.max(0, firstMoe)];
  const moe = layer?.mlp.kind === "moe" ? layer.mlp : null;
  const dense = firstMoe < 0 ? spec.numLayers : firstMoe;
  const moeCount = spec.layers.filter((l) => l.mlp.kind === "moe").length;
  const group = plan.hosts.filter((h) => h.instanceId === selected.instanceId).flatMap((h) => h.dies);
  const tp = group.filter((d) => d.tpGroupId === selected.tpGroupId);
  const ep = group.filter(
    (d) => d.epGroupId === selected.epGroupId && d.ppStageIndex === selected.ppStageIndex,
  );
  const expertRangeObj = (rank: number) => {
    if (!moe || !role.enableEp) return null;
    return computeEpExpertRange(moe.numExperts, inputSummary.epWorldSize, rank);
  };
  const expertRange = (rank: number) => {
    const r = expertRangeObj(rank);
    if (!r || !moe) return "";
    return formatExpertRangeTag([r.startExpert, r.endExpert + 1], moe.numExperts);
  };
  const selectedTpIdx = Math.max(
    0,
    tp.findIndex((d) => d.key === selected.key),
  );
  const activeTpCenterPct = tp.length > 0 ? ((selectedTpIdx + 0.5) / tp.length) * 100 : 50;
  const activeTpCalloutPct = Math.min(84, Math.max(16, activeTpCenterPct));
  const attnGiB = (weights.attentionBytes / GIB).toFixed(1);
  const selectedEpRange = expertRangeObj(selected.memory.ep);
  const selectedEpCount = selectedEpRange ? selectedEpRange.endExpert - selectedEpRange.startExpert + 1 : 0;

  const renderFallbackSlices = (items: DeploymentDie[], kind: "tp" | "ep") => (
    <div
      className="wb2-slices"
      style={{ gridTemplateColumns: `repeat(${Math.min(8, items.length)},minmax(0,1fr))` }}
    >
      {items.map((d) => (
        <button
          key={d.key}
          type="button"
          data-testid={`wb2-${kind}${d.memory[kind]}`}
          aria-pressed={d.key === selected.key}
          title={
            "Card " +
            d.cardIndex +
            " · Die " +
            d.dieIndex +
            " · Rank " +
            d.rank +
            (kind === "ep" ? ` · ${expertRange(d.memory.ep)}` : "")
          }
          onClick={() => onPick(d)}
        >
          {kind.toUpperCase()}
          {d.memory[kind]}
        </button>
      ))}
    </div>
  );

  const renderTpMatrix = () => {
    if (tp.length > 16) return renderFallbackSlices(tp, "tp");
    const lastIdx = tp.length - 1;
    return (
      <div className="wb2-tp-visual">
        <div className="wb2-tp-callout-rail" aria-hidden="true">
          <span className="wb2-tp-callout" style={{ left: `${activeTpCalloutPct}%` }}>
            TP{selected.memory.tp} · 1/{role.tpSize}
          </span>
          <i className="wb2-tp-stem" style={{ left: `${activeTpCenterPct}%` }} />
        </div>
        <div className="wb2-tp-bar" style={{ gridTemplateColumns: `repeat(${tp.length}, minmax(0, 1fr))` }}>
          {tp.map((d) => {
            const active = d.key === selected.key;
            return (
              <button
                key={d.key}
                type="button"
                className="wb2-tp-slice"
                data-testid={`wb2-tp${d.memory.tp}`}
                aria-pressed={active}
                aria-label={`TP${d.memory.tp}`}
                title={`Card ${d.cardIndex} · Die ${d.dieIndex} · Rank ${d.rank} · TP${d.memory.tp}`}
                onClick={() => onPick(d)}
              />
            );
          })}
        </div>
        <div className="wb2-tp-ticks" aria-hidden="true">
          {tp.map((d, i) => {
            const active = i === selectedTpIdx;
            const major = i === 0 || i === lastIdx || i % 4 === 0;
            const nearActive = !active && Math.abs(i - selectedTpIdx) === 1;
            return (
              <span
                key={d.key}
                className="wb2-tp-tick"
                data-active={active}
                data-major={major && !nearActive}
                style={{ left: `${((i + 0.5) / tp.length) * 100}%` }}
              >
                {d.memory.tp}
              </span>
            );
          })}
        </div>
      </div>
    );
  };

  const renderEpMatrix = () => {
    const denseEp = ep.length > 16;
    const cols = Math.min(8, ep.length);
    const maxDots = denseEp ? 8 : 16;
    return (
      <div
        className="wb2-ep-grid"
        data-dense={denseEp}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {ep.map((d) => {
          const active = d.key === selected.key;
          const r = expertRangeObj(d.memory.ep);
          const count = r ? r.endExpert - r.startExpert + 1 : 0;
          const dotCount = Math.max(1, Math.min(maxDots, count));
          return (
            <button
              key={d.key}
              type="button"
              className="wb2-ep-cell"
              data-testid={`wb2-ep${d.memory.ep}`}
              aria-pressed={active}
              title={`Card ${d.cardIndex} · Die ${d.dieIndex} · Rank ${d.rank} · ${expertRange(d.memory.ep)}`}
              onClick={() => onPick(d)}
            >
              <span className="wb2-ep-label">EP{d.memory.ep}</span>
              <span className="wb2-ep-dots" aria-hidden="true">
                {EP_DOT_KEYS.slice(0, dotCount).map((dotKey) => (
                  <i key={dotKey} className="wb2-ep-dot" />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const renderEpContrast = () => {
    if (!moe) return null;
    if (plan.report.roles.length > 1) {
      return (
        <div className="wb2-ep-compare">
          {plan.report.roles.map((r) => {
            const rHosts = plan.hosts.filter((h) => h.role === r);
            const repDie = rHosts[0] ? defaultDie(rHosts[0]) : undefined;
            const epWorld = r.enableEp ? r.plan.inputSummary.epWorldSize : r.tpSize;
            const diesPerInst = r.nodesPerInstance * (rHosts[0]?.dies.length ?? 0);
            const expPerDie = r.enableEp ? Math.round(moe.numExperts / epWorld) : moe.numExperts;
            const expGiB = repDie ? (repDie.weights.routedExpertBytes / GIB).toFixed(1) : "0.0";
            const label = r.role === "prefill" ? "Prefill" : "Decode";
            const epTag = r.enableEp ? `EP${epWorld}` : `TP${r.tpSize}`;
            const cross = r.nodesPerInstance > 1;
            return (
              <div key={r.role} className={`wb2-ep-compare-row is-${r.role}`}>
                <i className="wb2-ep-compare-dot" aria-hidden="true" />
                <span>
                  <b>
                    {label} {epTag}：
                  </b>
                  {r.enableEp ? (
                    <>
                      {cross
                        ? `跨 ${r.nodesPerInstance} 机 ${diesPerInst} 芯平摊`
                        : `单机 ${diesPerInst} 芯分 ${moe.numExperts} 专家`}{" "}
                      → 每芯{cross ? "仅" : ""}装 <b>{expPerDie} 个</b>（
                      <span className="wb2-mono">{expGiB}G</span>）
                    </>
                  ) : (
                    <>
                      专家随 TP{r.tpSize} 切分（<span className="wb2-mono">{expGiB} GiB</span>）
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      );
    }
    const expWorld = role.enableEp ? inputSummary.epWorldSize : role.tpSize;
    const expPerDie = role.enableEp ? Math.round(moe.numExperts / expWorld) : moe.numExperts;
    const expGiB = (weights.routedExpertBytes / GIB).toFixed(1);
    const weightPct = Math.round((selected.capacity.weight / selected.capacity.hbm) * 100);
    return (
      <div className="wb2-ep-compare">
        <div className="wb2-ep-compare-row is-prefill">
          <i className="wb2-ep-compare-dot" aria-hidden="true" />
          <span>
            <b>混部 {role.enableEp ? `EP${expWorld}` : `TP${role.tpSize}`}：</b>
            {role.enableEp ? (
              <>
                单机 {group.length} 芯分 {moe.numExperts} 专家 → 每芯装 <b>{expPerDie} 个</b>（
                <span className="wb2-mono">{expGiB}G</span> · 权重占 {weightPct}%）
              </>
            ) : (
              <>
                路由专家 <span className="wb2-mono">{expGiB} GiB</span> · 常驻权重占 {weightPct}%
              </>
            )}
          </span>
        </div>
      </div>
    );
  };

  return (
    <aside className="wb2-tree">
      <h2>模型结构与并行切分</h2>
      {plan.report.roles.length > 1 ? (
        <div className="wb2-pools">
          {plan.report.roles.map((r) => (
            <button
              type="button"
              key={r.role}
              data-testid={`wb25-pool-${r.role}`}
              aria-pressed={r === role}
              onClick={() => {
                const h = plan.hosts.find((item) => item.role === r);
                if (h) onPick(defaultDie(h));
              }}
            >
              <b>{r.role === "prefill" ? "Prefill" : "Decode"} 池</b>
              <span>{parallelLabel(r)}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="wb2-sub">
          混部 · {parallelLabel(role)} · {group.length} Ranks
        </div>
      )}
      <div className="wb2-layer">
        <b>Embedding</b>词表嵌入
      </div>
      {dense > 0 && (
        <div className="wb2-layer">
          <b>L0–L{dense - 1}</b>Dense 层（×{dense}）
        </div>
      )}
      <div className="wb2-layer wb2-layer-main">
        {moe && (
          <div className="wb2-moe-head">
            <b>
              L{firstMoe}–L{spec.numLayers - 1} · MoE 主干（×{moeCount}）
            </b>
            <span className="wb2-moe-tag">
              每层按 TP{role.tpSize}
              {role.enableEp ? ` + EP${inputSummary.epWorldSize}` : ""} 切分
            </span>
          </div>
        )}
        <div className="wb2-matrix">
          <div className="wb2-matrix-head">
            <strong>
              {layer?.attention.kind.toUpperCase()} 注意力权重矩阵 ·{" "}
              {tp.length > 1 ? `${tp.length} 等份竖切` : "整芯承载"}
            </strong>
            <span className="wb2-metric-pill">
              TP{role.tpSize} · {attnGiB} GiB/Die
            </span>
          </div>
          {renderTpMatrix()}
          <div className="wb2-matrix-caption">
            <span>
              {tp.length > 1 ? `${tp.length - 1} 条竖切虚线平分注意力权重矩阵` : "单芯承载完整注意力权重矩阵"}
            </span>
            <span className="wb2-mono">
              每芯分摊 1/{role.tpSize} = {attnGiB} GiB
            </span>
          </div>
        </div>
        {moe && moe.numSharedExperts > 0 && (
          <div className="wb2-shared">
            <span>
              <strong>共享专家 FFN</strong> · 全芯协同
            </span>
            <span className="wb2-mono">TP{selected.memory.tp} · 每芯常驻</span>
          </div>
        )}
        {moe && (
          <div className="wb2-matrix">
            <div className="wb2-matrix-head">
              <strong>
                Top-{moe.topK} Router · {moe.numExperts} 路由专家{role.enableEp ? "池切分" : ""}
              </strong>
              {role.enableEp && (
                <span className="wb2-metric-pill">
                  {ep.length} 组 × {selectedEpCount} 专家
                </span>
              )}
            </div>
            {role.enableEp ? renderEpMatrix() : <div className="wb2-ep-fallback">专家随 TP 切分</div>}
            {renderEpContrast()}
          </div>
        )}
        <div className="wb2-current" data-selected-shard="true" data-testid="wb2-binding">
          <span>
            Card {selected.cardIndex} · Die {selected.dieIndex} → Rank {selected.rank} · TP
            {selected.memory.tp}
            {selected.epGroupId ? ` / EP${selected.memory.ep}` : ""}
          </span>
          {selected.epGroupId && <span className="wb2-ep-range"> {expertRange(selected.memory.ep)}</span>}
        </div>
      </div>
      {spec.numMtpLayers > 0 && (
        <div className="wb2-layer">
          <b>L{spec.numLayers} MTP</b>多词预测层（×{spec.numMtpLayers}）
        </div>
      )}
      <div className="wb2-layer">
        <b>LM Head</b>输出头
      </div>
    </aside>
  );
}
