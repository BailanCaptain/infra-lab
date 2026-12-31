import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { fmtBytes, fmtCount } from "../../sim/modelspec/analyze";
import type { Model } from "../../sim/modelspec/catalog";
import type { DeployPlanReport } from "../../sim/modelspec/deployCalculator";
import { attentionName, type LayerGraph } from "../../sim/modelspec/graph";
import { expectedExpertCoverage } from "../../sim/modelspec/inferenceFingerprint";
import { LayerBarcode } from "./LayerBarcode";
import { routeSlotGrouping } from "./layerIdentity";
import {
  type ActiveLayerCrossSection,
  buildActiveLayerCrossSection,
  buildRankShardingMap,
  buildWholeModelLedger,
  type SublayerBankButton,
} from "./modelBlueprint";
import { AttentionFigure } from "./XrayAttention";
import { Metrics, percent, Ruler, useFingerprint } from "./XrayFacts";

interface OverviewProps {
  m: Model;
  plan: DeployPlanReport;
  graph: LayerGraph;
  layer: number;
  rank: number;
  expert: number | null;
  onPickLayer: (n: number) => void;
  onPickOp: (n: number) => void;
  onPickExpert: (n: number | null, target: number) => void;
  onSelectRank: (r: number) => void;
  onOpenLayerView: () => void;
  onLocateHardware: () => void;
}

function Banks({
  items,
  pick,
  kind,
}: {
  items: readonly SublayerBankButton[];
  pick: (n: number) => void;
  kind: "attn" | "ffn";
}) {
  return (
    <div className="xr-banks">
      {items.map((b) => (
        <button
          key={b.id}
          type="button"
          className={`mx-bp-bank-btn mx-${kind}-bank`}
          data-testid={`mx-${kind}-bank`}
          data-role={b.role}
          aria-label={`展开 ${b.opName}`}
          onClick={() => pick(b.opIndex)}
          title={`${b.opName} · ${b.shapeLabel}`}
        >
          <b>{b.shortLabel}</b>
        </button>
      ))}
    </div>
  );
}

function Dense({ cross }: { cross: ActiveLayerCrossSection }) {
  const h = cross.hiddenSize;
  const dim = cross.denseIntermediate;
  return (
    <div className="xr-dense">
      {[
        ["H", h],
        ["I", dim],
        ["H", h],
      ].map(([axis, width], i) => (
        <div key={["input", "weight", "output"][i]}>
          <i style={{ width: `${(100 * Number(width)) / Math.max(dim, h)}%` }} />
          <code>
            {axis} · {width}
          </code>
        </div>
      ))}
      <small>{cross.denseAct} · 本层前馈全部激活</small>
    </div>
  );
}

function ExpertField({
  m,
  sharedExpertDp,
  expert,
  layer,
  onPickExpert,
}: OverviewProps & { sharedExpertDp: boolean }) {
  const [tokens, setTokens] = useState(1);
  const target =
    m.spec.layers[layer]?.mlp.kind === "moe" ? layer : m.spec.layers.find((l) => l.mlp.kind === "moe")!.index;
  const mlp = m.spec.layers[target]!.mlp;
  if (mlp.kind !== "moe") return null;
  const { numExperts: e, topK: k, numSharedExperts: shared } = mlp;
  const fraction = expectedExpertCoverage(k, e, tokens);
  const hit = Math.round(fraction * e);
  const width = mlp.routedHidden ?? m.spec.hidden;
  const grouping = routeSlotGrouping(k);
  // A permutation keeps the illustrative set nested as N rises. The grid
  // contains exactly hit active cells even for nonstandard expert counts.
  const stride = e % 37 === 0 ? 1 : 37;
  const count = Math.min(e, 1024);
  const start = Math.floor((expert ?? 0) / 1024) * 1024;
  return (
    <>
      <div className="xr-line">
        <h3>
          <em>02</em>路由专家　
          <b>
            Top-{k} / {e}
          </b>{" "}
          <small>
            {percent(k / e)} {grouping.groupLabel}
          </small>
        </h3>
        <label className="xr-slider">
          <span>均匀路由期望覆盖示意</span>
          <input
            aria-label="参与路由的 token 数"
            title="1–128 tokens"
            type="range"
            min={1}
            max={128}
            value={tokens}
            onChange={(ev) => setTokens(ev.target.valueAsNumber)}
          />
          <b>{tokens} tok</b>
        </label>
      </div>
      <div className="xr-duo xr-routing">
        <div>
          <fieldset
            className="xr-grid"
            style={{ height: Math.min(168, Math.max(66, Math.ceil(count / 32) * 6)) }}
            aria-label={`每格一个专家，期望覆盖约 ${hit} 个`}
          >
            {Array.from({ length: Math.min(count, e - start) }, (_, offset) => {
              const i = offset + start;
              return (
                <button
                  type="button"
                  key={i}
                  aria-pressed={expert === i}
                  tabIndex={-1}
                  data-active={(i * stride) % e < hit || undefined}
                  aria-label={`查询 E${i}`}
                  title={`E${i} · 查询归属`}
                  onClick={() => onPickExpert(i, target)}
                />
              );
            })}
          </fieldset>
          <div className="xr-grid-key">
            <span>E{start}</span>
            <span>每行 32 个 · 点格查询归属</span>
            <span>E{Math.min(e, start + count) - 1}</span>
          </div>
        </div>
        <div className="xr-experts">
          <div>
            <strong>{percent(fraction)}</strong> ≈ {hit} / {e}{" "}
            <code>
              1 − (1 − {k}/{e})<sup>N</sup>
            </code>
          </div>
          <div>
            {shared > 0 ? (
              <>
                <i className="xr-shared" />
                常驻共享专家 ×{shared} · {sharedExpertDp ? "共享专家 DP" : "TP 路径"} · 不占 Top-K
              </>
            ) : (
              "无共享专家"
            )}
          </div>
          <label>
            在 L{target} 查专家 E
            <input
              type="number"
              min={0}
              max={e - 1}
              value={expert ?? ""}
              placeholder={`0–${e - 1}`}
              aria-label="专家编号"
              onChange={(ev) => {
                const i = ev.target.valueAsNumber;
                if (!ev.target.value) onPickExpert(null, target);
                else if (Number.isInteger(i) && i >= 0 && i < e) onPickExpert(i, target);
              }}
            />
          </label>
          {expert !== null && (
            <code className="mx-matrix-weights">
              Gate / Up {width} × {mlp.moeIntermediate}　Down {mlp.moeIntermediate} × {width}
            </code>
          )}
        </div>
      </div>
    </>
  );
}

function WeightLedger({ m, plan, rank }: Pick<OverviewProps, "m" | "plan" | "rank">) {
  const [logical, setLogical] = useState(false);
  const ledger = useMemo(() => buildWholeModelLedger(m, plan, rank), [m, plan, rank]);
  const segments = logical ? ledger.logicalSegments : ledger.physicalSegments;
  return (
    <section className="xr-ledger">
      <div className="xr-line">
        <strong>
          {logical
            ? `逻辑主干 · ${fmtCount(ledger.logicalTotalParams)}`
            : `${ledger.physicalRankLabel} · ${fmtBytes(ledger.physicalTotalBytes)}`}
        </strong>
        <div className="xr-pairs">
          <button type="button" aria-pressed={!logical} onClick={() => setLogical(false)}>
            单卡权重
          </button>
          <button type="button" aria-pressed={logical} onClick={() => setLogical(true)}>
            逻辑参数
          </button>
        </div>
      </div>
      <div className="xr-stack">
        {segments.map((seg) => (
          <i
            key={seg.id}
            style={{ width: `${100 * seg.share}%` }}
            data-tone={seg.tone}
            title={`${seg.label} · ${seg.formatted}`}
          />
        ))}
      </div>
      <div className="xr-items">
        {segments.map((seg) => (
          <span key={seg.id}>
            <i data-tone={seg.tone} />
            {seg.shortLabel} <b>{seg.formatted}</b>
          </span>
        ))}
      </div>
      {!logical && (
        <small>
          当前 Rank · 分页 KV {fmtBytes(ledger.rankKvBytesPerToken)}/tok · 固定状态{" "}
          {fmtBytes(ledger.rankStateBytesPerSeq)}/序列 {ledger.linearStatePooledInBlocks && "（块池管理）"}
        </small>
      )}
    </section>
  );
}

function Placement({ plan, rank, expert, layer, onSelectRank, onLocateHardware }: OverviewProps) {
  const [page, setPage] = useState<number | null>(null);
  const sharding = useMemo(
    () => buildRankShardingMap(plan, layer, rank, expert, 12, page),
    [plan, layer, rank, expert, page],
  );
  return (
    <section className="xr-placement">
      <div className="xr-line">
        <span>
          {sharding.cardName} · TP {sharding.tpSize} / PP {sharding.ppSize} / DP {sharding.dpSize} ·{" "}
          {sharding.worldSize} Ranks
        </span>
        {sharding.expertOwnerLocationLabel && (
          <output className="mx-expert-owner-callout" data-testid="mx-expert-owner-callout">
            {sharding.expertOwnerLocationLabel}
          </output>
        )}
        <button type="button" className="st-text" onClick={onLocateHardware}>
          定位到硬件
          <ArrowUpRight />
        </button>
      </div>
      <div className="xr-ranks">
        {sharding.totalPages > 1 && (
          <button
            type="button"
            aria-label="上一组物理卡"
            disabled={sharding.pageIndex === 0}
            onClick={() => setPage(sharding.pageIndex - 1)}
          >
            <ChevronLeft />
          </button>
        )}
        {sharding.visibleCards.flatMap((card) =>
          card.slots.map((slot) => {
            const label = `Rank ${slot.rank}，节点 ${slot.node} 卡 ${slot.card} ${slot.dieUnitLabel} ${slot.die}，${slot.qShardLabel}，${slot.kvShardLabel}，${slot.ffnShardLabel}`;
            return (
              <button
                type="button"
                key={slot.rank}
                className="mx-bp-rank-slot"
                title={label}
                aria-label={label}
                data-testid={`mx-rank-slot-${slot.rank}`}
                data-owner={slot.isExpertOwner || undefined}
                aria-pressed={slot.isSelectedRank}
                onClick={() => onSelectRank(slot.rank)}
              >
                R{slot.rank}
              </button>
            );
          }),
        )}
        {sharding.totalPages > 1 && (
          <button
            type="button"
            aria-label="下一组物理卡"
            disabled={sharding.pageIndex + 1 >= sharding.totalPages}
            onClick={() => setPage(sharding.pageIndex + 1)}
          >
            <ChevronRight />
          </button>
        )}
      </div>
      {sharding.placementNote && <small>{sharding.placementNote}</small>}
    </section>
  );
}

export function ModelOverviewBlueprint(props: OverviewProps) {
  const { m, plan, layer, graph, rank, expert, onPickLayer, onPickOp, onOpenLayerView } = props;
  const { spec } = m;
  const fp = useFingerprint(m, plan);
  const { layers: l, draft, weights: w, parallel: p } = fp;
  const cross = useMemo(() => buildActiveLayerCrossSection(m, graph, layer), [m, graph, layer]);
  const loop = spec.executionSchedule;
  const families = new Map<string, number[]>();
  for (const x of spec.layers) {
    const name = attentionName(x.attention);
    if (!families.has(name)) families.set(name, []);
    families.get(name)!.push(x.index);
  }
  return (
    <div className="mx-overview-blueprint" data-testid="mx-overview-blueprint">
      <Metrics m={m} fp={fp} />
      {w.tables > 0 && (
        <div className="xr-memory">
          另计 {spec.engram?.kind === "ple" ? "PLE" : "Engram"} 条件记忆表 <b>{fmtCount(w.tables)}</b> ·{" "}
          {w.hostBytes > 0
            ? `主机驻留 ${fmtBytes(w.hostBytes)} / 份（cpuOffload），不计入 NPU HBM 权重`
            : "NPU 驻留"}{" "}
          · 含表合计 {fmtCount(w.total)}
        </div>
      )}
      <div className="xr-spread">
        <LayerBarcode spec={spec} fp={fp} layer={layer} choose={onPickLayer} open={onOpenLayerView} />
        <div className="xr-main">
          <div className="xr-index">
            {Array.from(families, ([name, ids]) => {
              const target = ids.find((i) => i > layer) ?? ids[0]!;
              return (
                <button
                  type="button"
                  key={name}
                  aria-label={`跳转到 ${name} 层 L${target}`}
                  aria-pressed={ids.includes(layer)}
                  onClick={() => onPickLayer(target)}
                >
                  {name} × {ids.length}
                </button>
              );
            })}
            {l.linearLayers > 0 &&
              l.linearLayers < l.physicalLayers &&
              l.linearLayers % (l.physicalLayers - l.linearLayers) === 0 && (
                <b>递推 / 全局 {l.linearLayers / (l.physicalLayers - l.linearLayers)}:1</b>
              )}
            {loop && loop.cycles > 1 && (
              <b>
                L{loop.prelude}–{loop.prelude + loop.loopLayers - 1} ×{loop.cycles} 循环
              </b>
            )}
            <span>
              {l.denseLayers > 0 && `${l.denseLayers} Dense　`}
              {l.moeLayers > 0 && `${l.moeLayers} MoE`}
            </span>
            {l.indexReuses.length > 0 && <span className="xr-index-key">紫轨　实块生成 · 虚线复用</span>}
            <button type="button" className="st-text" onClick={onOpenLayerView}>
              单层剖面 L{layer} →
            </button>
          </div>
          <section>
            <AttentionFigure m={m} fp={fp} family={plan.card.family} />
          </section>
          <section>
            {fp.experts ? (
              <ExpertField {...props} sharedExpertDp={p.sharedExpertDp} />
            ) : (
              <>
                <h3>
                  <em>02</em>稠密前馈　H → I → H
                </h3>
                <Dense cross={cross} />
              </>
            )}
          </section>
          <section>
            <div className="xr-line">
              <h3>
                <em>03</em>TP 切分与 KV 副本
              </h3>
              <span>
                实线 无复制　虚线 组内副本　<span className="xr-error">× 不可切分</span>　当前 TP{" "}
                {plan.inputSummary.tpSize}
              </span>
            </div>
            <Ruler fp={fp} current={plan.inputSummary.tpSize} />
            {fp.experts && (
              <small className={p.epStatus === "error" ? "xr-error" : undefined}>
                {p.epStatus === "off"
                  ? "EP 关闭 · 路由专家按张量切分"
                  : `EP ${p.epSize} · ${p.epStatus === "error" ? "专家槽位不满足并行约束" : p.epStatus === "warning" ? "不能整除，负载不均" : "均匀切分"} · 最重 Rank ${p.expertsPerRank} 个专家槽`}
              </small>
            )}
          </section>
        </div>
      </div>
      <section className="xr-probe">
        <div className="xr-line">
          <strong>
            L{layer} · {cross.draftTag} {cross.attentionTitle} / {cross.ffnKind === "moe" ? "MoE" : "Dense"} ·{" "}
            {fmtCount(cross.totalParams)}
          </strong>
          <Banks kind="attn" items={cross.attentionBanks} pick={onPickOp} />
          <Banks kind="ffn" items={cross.ffnBanks} pick={onPickOp} />
        </div>
        <div className="xr-line">
          <small>点层锁定，再点展开 · ↑ ↓ 换层 · Esc 复原 · 点算子查看张量</small>
          {draft && (
            <button type="button" onClick={() => onPickLayer(spec.numLayers)}>
              尾部 {draft.kind} ×{draft.layers} · 另计 {fmtCount(draft.parameters)}
              {draft.maxDraftTokens !== null && ` · 最多 ${draft.maxDraftTokens} 个候选`} →
            </button>
          )}
        </div>
      </section>
      <Placement key={`${rank}-${expert}-${layer}`} {...props} />
      <WeightLedger m={m} plan={plan} rank={rank} />
      <details>
        <summary>配置来源与统计范围　＋</summary>
        <p>
          {spec.modelType} · {m.origin.repo ?? m.name}{" "}
          {m.url && (
            <a href={m.url} target="_blank" rel="noreferrer">
              配置 {m.origin.revision?.slice(0, 8)}
            </a>
          )}
        </p>
        <p>
          单 token 结构激活按模型参数计数，循环访问折算按逐层访问次数加权。两者均不代表 HBM
          流量。逻辑缓存不含分页填充、并行复制、投机页或调度预留。单卡部署估算另见上方权重账本。
        </p>
        <p>
          缓存按单序列、单逻辑副本对照。F 含递推态、卷积和辅助状态，S 为主 KV 和索引的长期增量，各窗口按
          min(T, L) 计费。Decode 读取量按单步估算。
        </p>
        <p>
          TP 尺按当前 DP、PCP 和 EP 条件检查形状。普通 GQA 的组内 KV 副本数为 max(1, TP / KV
          头数)。每格代表一个路由专家，点亮数量按均匀独立选择的期望值取整，不表示实际命中。
        </p>
        <details>
          <summary>查看配置字段</summary>
          <pre>{JSON.stringify(m.raw, null, 2)}</pre>
        </details>
      </details>
    </div>
  );
}
