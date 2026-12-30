import { Settings2, Terminal } from "lucide-react";
import { useState } from "react";
import { ASCEND_CALC_CARDS, type AscendCalcCardId } from "@/sim/modelspec/deployCards";
import { computeEpExpertRange } from "@/sim/modelspec/placement";
import { GIB } from "@/sim/modelspec/workbenchCapacity";
import { formatExpertRangeTag } from "@/sim/modelspec/workbenchPlacement";
import type { PoolEditablePatch } from "@/sim/pareto/a3/pdPoolConfig";
import type { WorkbenchConfigOverrides } from "@/sim/pareto/a3/trace/types";
import type { RoleDeployment } from "@/sim/pareto/a3/workbenchContracts";
import {
  type DeploymentDie,
  type DeploymentPlanSnapshot,
  defaultDie,
} from "@/sim/pareto/a3/workbenchSnapshots";
import { ASCEND_TARGET_VERSIONS, type RuleVersion } from "@/sim/rules/types";
import type { SettingsDrawerTabId } from "../../v25/shell/SettingsDrawer";
import { buildIsolatedPoolPatch } from "../../workbenchDeployBridge";
import { type HbmCausalSegment, toHbmCausalSegment } from "./causalHover";

function compactCardLabel(cardId: AscendCalcCardId, fallbackShortName: string): string {
  switch (cardId) {
    case "a3-die64g":
      return "A3 · 64G/Die";
    case "a2-64g":
      return "A2 (910B) · 64G";
    case "a2-32g":
      return "A2 (910B4) · 32G";
    case "310p-24g":
      return "310P · 24G/Die";
    case "950dt-128g":
      return "950DT · 144G";
    case "950pr-128g":
      return "950PR · 128GB";
    default:
      return fallbackShortName;
  }
}

function ensureNumChoices(presets: readonly number[], current: number): readonly number[] {
  return presets.includes(current) ? presets : [...presets, current].sort((a, b) => a - b);
}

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
  activeSegment = null,
  onHoverSegment,
  onPatch,
  onOpenSettings,
}: {
  plan: DeploymentPlanSnapshot;
  selected: DeploymentDie;
  onPick: (die: DeploymentDie) => void;
  activeSegment?: HbmCausalSegment | null;
  onHoverSegment?: (seg: HbmCausalSegment | null) => void;
  onPatch?: (patch: WorkbenchConfigOverrides) => void;
  onOpenSettings?: (opts?: {
    readonly tab?: SettingsDrawerTabId;
    readonly pool?: "prefill" | "decode";
    readonly focus?: "default" | "script";
  }) => void;
}) {
  const { spec } = plan.report.model;
  const role = plan.report.roles.find((r) => r.role === selected.role)!;
  const { inputSummary } = role.plan;
  const weights = selected.weights;
  const firstMoe = spec.layers.findIndex((l) => l.mlp.kind === "moe");
  const layer = spec.layers[Math.max(0, firstMoe)];
  const moe = layer?.mlp.kind === "moe" ? layer.mlp : null;
  const moeCount = spec.layers.filter((l) => l.mlp.kind === "moe").length;
  const dense = Math.max(0, spec.numLayers - moeCount);
  const attnKinds = Array.from(
    new Set(
      spec.layers.map((l) => (l.attention.kind === "linear_kda" ? "KDA" : l.attention.kind.toUpperCase())),
    ),
  );
  const attentionKindLabel = attnKinds.join(" + ") || (layer?.attention.kind.toUpperCase() ?? "ATTN");
  const totalExpertsWithEplb = (r: RoleDeployment) => {
    if (!moe) return 0;
    const redundant =
      r.enableEp && r.plan.inputSummary.enableEplb ? (r.plan.inputSummary.numRedundantExperts ?? 0) : 0;
    return moe.numExperts + redundant;
  };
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
  const [hoveredTreeNode, setHoveredTreeNode] = useState<string | null>(null);
  const causalActiveAttr = (nodeId: string, matchesExternalSegment: boolean): "true" | undefined =>
    hoveredTreeNode !== null
      ? hoveredTreeNode === nodeId
        ? "true"
        : undefined
      : matchesExternalSegment
        ? "true"
        : undefined;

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
    const denseEp = ep.length >= 16;
    const cols = denseEp ? Math.min(8, ep.length) : Math.min(4, ep.length);
    return (
      <div
        className="wb2-ep-grid"
        data-dense={denseEp}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {ep.map((d) => {
          const active = d.key === selected.key;
          const r = expertRangeObj(d.memory.ep);
          const rangeCompact = r ? `${r.startExpert}–${r.endExpert}` : "";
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
              {!denseEp && rangeCompact && <span className="wb2-ep-sub">{rangeCompact}</span>}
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
            const totalExp = totalExpertsWithEplb(r);
            const expPerDie = r.enableEp ? Math.ceil(totalExp / Math.max(1, epWorld)) : totalExp;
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
    const totalExp = totalExpertsWithEplb(role);
    const expPerDie = role.enableEp ? Math.ceil(totalExp / Math.max(1, expWorld)) : totalExp;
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
    <aside
      className="wb2-tree"
      aria-label="模型结构与并行切分"
      data-causal-segment={activeSegment ?? ""}
      onPointerOver={(e) => {
        const segEl = e.target instanceof Element ? e.target.closest("[data-causal-seg]") : null;
        setHoveredTreeNode(segEl?.getAttribute("data-tree-node") ?? null);
        onHoverSegment?.(toHbmCausalSegment(segEl?.getAttribute("data-causal-seg")));
      }}
      onPointerLeave={() => {
        setHoveredTreeNode(null);
        onHoverSegment?.(null);
      }}
      onFocus={(e) => {
        const segEl = e.target instanceof Element ? e.target.closest("[data-causal-seg]") : null;
        setHoveredTreeNode(segEl?.getAttribute("data-tree-node") ?? null);
        onHoverSegment?.(toHbmCausalSegment(segEl?.getAttribute("data-causal-seg")));
      }}
      onBlur={(e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        setHoveredTreeNode(null);
        onHoverSegment?.(null);
      }}
    >
      <div className="wb2-tree-head">
        <h2>模型结构与并行切分</h2>
        {onOpenSettings && (
          <div className="wb2-tree-actions">
            <button
              type="button"
              className="wb2-tool"
              aria-haspopup="dialog"
              data-testid="wb2-tree-open-settings"
              title="打开全部部署参数（含 S1–S5 基准场景、ModelSlim 检查点、PCP/DCP、批预算与网关策略）"
              onClick={() =>
                onOpenSettings({
                  tab: "model",
                  pool: selected.role === "decode" ? "decode" : "prefill",
                })
              }
            >
              <Settings2 size={12} aria-hidden="true" />
              <span>参数</span>
            </button>
            <button
              type="button"
              className="wb2-tool"
              aria-haspopup="dialog"
              data-testid="wb2-tree-open-script"
              title="导入或重新解析整套基线 vllm serve 启动脚本（覆盖当前草稿）、config.json 与真机遥测"
              onClick={() =>
                onOpenSettings({
                  tab: "import",
                  pool: selected.role === "decode" ? "decode" : "prefill",
                  focus: "script",
                })
              }
            >
              <Terminal size={12} aria-hidden="true" />
              <span>脚本</span>
            </button>
          </div>
        )}
      </div>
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
      ) : !onPatch ? (
        <div className="wb2-sub">
          混部 · {parallelLabel(role)} · {group.length} Ranks
        </div>
      ) : null}
      {onPatch &&
        (() => {
          const isPd = plan.report.roles.length > 1;
          const poolKey = selected.role === "decode" ? "decode" : "prefill";
          const scopeLabel = isPd ? (poolKey === "decode" ? "D 池" : "P 池") : "混部";
          const MAX_POOL_RANKS = 128;
          const rolePcp =
            poolKey === "decode" ? (plan.config.decodePcpSize ?? plan.config.pcpSize) : plan.config.pcpSize;
          const tpChoices = ensureNumChoices([1, 2, 4, 8, 16], role.tpSize);
          const dpChoices = ensureNumChoices([1, 2, 4, 8], role.dpSize);
          const ppChoices = ensureNumChoices([1, 2, 4], role.ppSize);
          const exceedsRankCap = (nextTp: number, nextDp: number, nextPp: number) =>
            nextTp * nextDp * rolePcp * nextPp > MAX_POOL_RANKS;
          const patchCurrentPool = (patch: PoolEditablePatch) => {
            const nextTp = patch.tpSize ?? role.tpSize;
            const nextDp = patch.dpSize ?? role.dpSize;
            const nextPp = patch.ppSize ?? role.ppSize;
            if (exceedsRankCap(nextTp, nextDp, nextPp)) return;
            onPatch(buildIsolatedPoolPatch(plan.report, poolKey, patch));
          };
          return (
            <div className="wb2-tree-quick" data-testid="wb2-tree-quick-controls">
              <div className="wb2-tree-quick-row">
                <span className={`wb2-tree-scope is-${role.role}`}>{scopeLabel}</span>
                <select
                  className="wb2-tree-select is-card"
                  data-testid="wb2-tree-card-select"
                  aria-label={isPd ? `${scopeLabel}机型` : "部署机型"}
                  title={`当前${scopeLabel}昇腾计算卡：${role.plan.card.name}`}
                  value={role.plan.card.id}
                  onChange={(e) => patchCurrentPool({ cardId: e.target.value as AscendCalcCardId })}
                >
                  {ASCEND_CALC_CARDS.map((card) => (
                    <option key={card.id} value={card.id}>
                      {compactCardLabel(card.id, card.shortName)}
                    </option>
                  ))}
                </select>
                <select
                  className="wb2-tree-select is-version wb2-mono"
                  data-testid="wb2-tree-version-select"
                  aria-label="左栏 vLLM-Ascend 版本"
                  title="全局 vLLM-Ascend 版本基线与支持矩阵规则"
                  value={plan.config.version}
                  onChange={(e) => onPatch({ version: e.target.value as RuleVersion })}
                >
                  {ASCEND_TARGET_VERSIONS.map((ver) => (
                    <option key={ver} value={ver}>
                      {ver}
                    </option>
                  ))}
                </select>
              </div>
              <div className="wb2-tree-quick-grid">
                <select
                  className="wb2-tree-select wb2-mono"
                  data-testid="wb2-tree-tp-select"
                  aria-label={`左栏 ${scopeLabel} TP`}
                  title={`${scopeLabel}张量并行度 TP`}
                  value={role.tpSize}
                  onChange={(e) => patchCurrentPool({ tpSize: Number(e.target.value) })}
                >
                  {tpChoices.map((n) => (
                    <option
                      key={n}
                      value={n}
                      disabled={n !== role.tpSize && exceedsRankCap(n, role.dpSize, role.ppSize)}
                    >
                      TP{n}
                    </option>
                  ))}
                </select>
                <select
                  className="wb2-tree-select wb2-mono"
                  data-testid="wb2-tree-dp-select"
                  aria-label={`左栏 ${scopeLabel} DP`}
                  title={`${scopeLabel}数据并行度 DP`}
                  value={role.dpSize}
                  onChange={(e) => patchCurrentPool({ dpSize: Number(e.target.value) })}
                >
                  {dpChoices.map((n) => (
                    <option
                      key={n}
                      value={n}
                      disabled={n !== role.dpSize && exceedsRankCap(role.tpSize, n, role.ppSize)}
                    >
                      DP{n}
                    </option>
                  ))}
                </select>
                <select
                  className="wb2-tree-select wb2-mono"
                  data-testid="wb2-tree-pp-select"
                  aria-label={`左栏 ${scopeLabel} PP`}
                  title={`${scopeLabel}流水线并行度 PP`}
                  value={role.ppSize}
                  onChange={(e) => patchCurrentPool({ ppSize: Number(e.target.value) })}
                >
                  {ppChoices.map((n) => (
                    <option
                      key={n}
                      value={n}
                      disabled={n !== role.ppSize && exceedsRankCap(role.tpSize, role.dpSize, n)}
                    >
                      PP{n}
                    </option>
                  ))}
                </select>
                {moe ? (
                  <button
                    type="button"
                    className="wb2-tree-ep-btn wb2-mono"
                    data-testid="wb2-tree-ep-toggle"
                    aria-pressed={role.enableEp}
                    title={`切换${scopeLabel}专家并行（EP 派生规模 = DP × TP）`}
                    onClick={() => patchCurrentPool({ enableEp: !role.enableEp })}
                  >
                    {role.enableEp ? `EP${inputSummary.epWorldSize}` : "EP关"}
                  </button>
                ) : (
                  <span className="wb2-tree-ranks-chip wb2-mono" title={`${scopeLabel}单实例总 Rank 数`}>
                    {group.length}R
                  </span>
                )}
              </div>
            </div>
          );
        })()}
      <div
        className="wb2-layer"
        data-tree-node="embed"
        data-causal-seg="weight"
        data-causal-active={causalActiveAttr("embed", activeSegment === "weight")}
      >
        <b>Embedding</b>
        <span>词表嵌入</span>
      </div>
      {dense > 0 && (
        <div
          className="wb2-layer"
          data-tree-node="dense"
          data-causal-seg="weight"
          data-causal-active={causalActiveAttr("dense", activeSegment === "weight")}
        >
          <b>{firstMoe === dense ? `L0–L${dense - 1}` : "Dense"}</b>
          <span>Dense 层（×{dense}）</span>
        </div>
      )}
      <div className="wb2-layer wb2-layer-main">
        {moe && (
          <div className="wb2-moe-head">
            <b>
              {firstMoe + moeCount === spec.numLayers ? `L${firstMoe}–L${spec.numLayers - 1}` : "MoE"} · MoE
              主干（×{moeCount}）
            </b>
            <span className="wb2-moe-tag">
              每层按 TP{role.tpSize}
              {role.enableEp ? ` + EP${inputSummary.epWorldSize}` : ""} 切分
            </span>
          </div>
        )}
        <div
          className="wb2-matrix"
          data-tree-node="attn"
          data-causal-seg="weight"
          data-causal-active={causalActiveAttr("attn", activeSegment === "weight" || activeSegment === "kv")}
        >
          <div className="wb2-matrix-head">
            <strong>
              {attentionKindLabel} 注意力权重矩阵 · {tp.length > 1 ? `${tp.length} 等份竖切` : "整芯承载"}
            </strong>
            <span className="wb2-metric-pill">
              {activeSegment === "kv"
                ? `KV · ${(selected.capacity.kv / GIB).toFixed(1)} GiB/Die`
                : `TP${role.tpSize} · ${attnGiB} GiB/Die`}
            </span>
          </div>
          {renderTpMatrix()}
          <div className="wb2-matrix-caption">
            <span>
              {activeSegment === "kv"
                ? `单 Die 可用 ${selected.capacity.availableBlocks.toLocaleString("en-US")} 个 Paged KV 块`
                : tp.length > 1
                  ? `${tp.length - 1} 条竖切虚线平分注意力权重矩阵`
                  : "单芯承载完整注意力权重矩阵"}
            </span>
            <span className="wb2-mono">
              每芯分摊 1/{role.tpSize} = {attnGiB} GiB
            </span>
          </div>
        </div>
        {moe && moe.numSharedExperts > 0 && (
          <div
            className="wb2-shared"
            data-tree-node="shared"
            data-causal-seg="weight"
            data-causal-active={causalActiveAttr("shared", activeSegment === "weight")}
          >
            <span>
              <strong>共享专家 FFN</strong> · 全芯协同
            </span>
            <span className="wb2-mono">TP{selected.memory.tp} · 每芯常驻</span>
          </div>
        )}
        {moe && (
          <div
            className="wb2-matrix"
            data-tree-node="router"
            data-causal-seg="weight"
            data-causal-active={causalActiveAttr(
              "router",
              activeSegment === "weight" || activeSegment === "activation",
            )}
          >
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
        <div
          className="wb2-current"
          data-selected-shard="true"
          data-testid="wb2-binding"
          data-causal-active={
            hoveredTreeNode === null &&
            (activeSegment === "kv" || activeSegment === "activation" || activeSegment === "reserve")
              ? "true"
              : undefined
          }
        >
          <span>
            Card {selected.cardIndex} · Die {selected.dieIndex} → Rank {selected.rank} · TP
            {selected.memory.tp}
            {selected.epGroupId ? ` / EP${selected.memory.ep}` : ""}
          </span>
          {activeSegment === "kv" ? (
            <span className="wb2-ep-range">KV {(selected.capacity.kv / GIB).toFixed(2)} GiB</span>
          ) : activeSegment === "activation" ? (
            <span className="wb2-ep-range">
              激活/运行时 {(selected.capacity.runtime / GIB).toFixed(2)} GiB
            </span>
          ) : activeSegment === "reserve" ? (
            <span className="wb2-ep-range">
              预算外预留 {((selected.capacity.hbm - selected.capacity.budget) / GIB).toFixed(2)} GiB
            </span>
          ) : (
            selected.epGroupId && <span className="wb2-ep-range"> {expertRange(selected.memory.ep)}</span>
          )}
        </div>
      </div>
      {spec.numMtpLayers > 0 && (
        <div
          className="wb2-layer"
          data-tree-node="mtp"
          data-causal-seg="weight"
          data-causal-active={causalActiveAttr("mtp", activeSegment === "weight")}
        >
          <b>L{spec.numLayers} MTP</b>
          <span>多词预测层（×{spec.numMtpLayers}）</span>
        </div>
      )}
      <div
        className="wb2-layer"
        data-tree-node="lmhead"
        data-causal-seg="weight"
        data-causal-active={causalActiveAttr("lmhead", activeSegment === "weight")}
      >
        <b>LM Head</b>
        <span>输出头</span>
      </div>
    </aside>
  );
}
