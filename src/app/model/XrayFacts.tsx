import { useMemo } from "react";
import { fmtCount } from "../../sim/modelspec/analyze";
import type { Model } from "../../sim/modelspec/catalog";
import type { DeployPlanReport } from "../../sim/modelspec/deploy/types";
import { attentionName } from "../../sim/modelspec/graph";
import {
  deriveInferenceFingerprint,
  type InferenceFingerprint,
} from "../../sim/modelspec/inferenceFingerprint";
import type { AttentionSpec } from "../../sim/modelspec/types";

export const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
export const mib = (bytes: number) => `${number(bytes / 2 ** 20)} MiB`;
export const percent = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;
export const ctx = (tokens: number) => (tokens % 1024 === 0 ? `${tokens / 1024}K` : number(tokens));

export function useFingerprint(m: Model, plan: DeployPlanReport) {
  return useMemo(() => {
    const s = plan.inputSummary;
    // A shared architecture baseline, independent of per-rank KV quantization and paging.
    return deriveInferenceFingerprint(m.spec, {
      family: plan.card.family,
      tp: s.tpSize,
      dp: s.dpSize,
      pcp: s.pcpSize,
      ep: s.enableEp,
      sharedExpertDp: !!s.enableSharedExpertDp,
      eplb: !!s.enableEplb,
      redundantExperts: s.numRedundantExperts ?? 0,
    });
  }, [m, plan]);
}

export function layerRole(a: AttentionSpec) {
  if (a.isKvSource) return "source";
  if (a.kind === "linear_kda") return "linear";
  if (a.reusedIndexFrom !== undefined) return "reuse";
  if (a.slidingWindow) return "window";
  return "global";
}

function split(m: Model, fp: InferenceFingerprint) {
  const groups = m.spec.layers.find((l) => l.attention.v41)?.attention.v41?.groups;
  if (groups) return { value: `TP ≤ ${groups}`, note: `${groups} 个输出组 · 共享 KV 复制` };
  const heads = fp.parallel.kvHeads;
  if (!heads) return { value: "定长态", note: "仅递推层，无全局 KV 头" };
  const latent = m.spec.layers.some((l) => l.attention.kvLoraRank !== undefined);
  return {
    value: `TP > ${heads}`,
    note: latent ? "单潜向量无法沿头切分" : `${heads} 个 KV 头 · 超出后复制`,
  };
}

export function Metrics({ m, fp }: { m: Model; fp: InferenceFingerprint }) {
  const { weights: w, cache: c, layers: l } = fp;
  const point = split(m, fp);
  return (
    <dl className="xr-metrics">
      <div>
        <dt>主干总参数</dt>
        <dd title={number(w.backbone)}>{fmtCount(w.backbone)}</dd>
        <small>
          {w.routed ? `路由专家 ${fmtCount(w.routed)} · ${percent(w.routedFraction)}` : "全稠密前馈"}
        </small>
      </div>
      <div>
        <dt>单 token 结构激活</dt>
        <dd title={number(w.active)}>
          {fmtCount(w.active)} <span>{percent(w.activeFraction)}</span>
        </dd>
        <small>
          {l.steps === l.physicalLayers
            ? `${l.physicalLayers} 物理层 · 单遍执行`
            : `${l.steps} 次访问 · 折算 ${fmtCount(w.activeVisits)}`}
        </small>
      </div>
      <div>
        <dt>单序列长期 KV 斜率</dt>
        <dd>
          {number(c.slope)} <span>B/tok</span>
        </dd>
        <small>
          {c.bytes32k !== null && `32K · ${mib(c.bytes32k)}　`}上限 {ctx(c.maxTokens)}
        </small>
      </div>
      <div>
        <dt>首个并行切分拐点</dt>
        <dd>{point.value}</dd>
        <small>{point.note}</small>
      </div>
    </dl>
  );
}

export function Ruler({ fp, current }: { fp: InferenceFingerprint; current: number }) {
  return (
    <ol className="xr-ruler" aria-label="TP 切分与 KV 副本倍率">
      {fp.parallel.tp.map(({ tp, valid, replicas, reason }) => (
        <li
          key={tp}
          data-state={!valid ? "illegal" : replicas === 1 ? "sweet" : "copy"}
          aria-current={tp === current ? "step" : undefined}
          title={`TP ${tp} · ${valid ? (replicas === null ? "无全局 KV" : `组内 ${replicas} 份 KV`) : reason}`}
        >
          <span>{tp}</span>
          <i />
          <b>{valid ? (replicas === null ? "—" : `×${replicas}`) : "×"}</b>
        </li>
      ))}
    </ol>
  );
}

interface CompareProps {
  classicPairs: readonly (readonly [string, string, string])[];
  primary: Model;
  secondary: Model;
  choices: readonly Model[];
  plan: DeployPlanReport;
  onPair: (a: Model, b: Model) => void;
}

function recipeSummary(m: Model) {
  const counts = new Map<string, number>();
  for (const { attention: a } of m.spec.layers) {
    const name = a.isKvSource
      ? "CED 源"
      : a.isKvSource === false
        ? a.kvSourceLayer !== undefined
          ? "跨层共享"
          : "仅局部"
        : a.reusedIndexFrom !== undefined
          ? "复用索引"
          : attentionName(a);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([label, n]) => `${n} ${label}`).join(" · ");
}

export function XrayComparison({ primary, secondary, choices, plan, onPair, classicPairs }: CompareProps) {
  const a = useFingerprint(primary, plan);
  const b = useFingerprint(secondary, plan);
  const scale = Math.max(a.cache.bytesAt(131072), b.cache.bytesAt(131072));
  const depth = Math.max(a.layers.physicalLayers, b.layers.physicalLayers);
  const diff = b.cache.bytesAt(32768) - a.cache.bytesAt(32768);
  const model = (id: string) => choices.find((m) => m.id === id)!;
  const bothLegal = a.cache.bytes32k !== null && b.cache.bytes32k !== null;
  return (
    <section className="xr-compare" aria-label="双模型同尺对照">
      <div className="xr-pairs">
        <span>经典对照</span>
        {classicPairs.map(([left, right, label]) => (
          <button
            type="button"
            key={label}
            aria-pressed={primary.id === left && secondary.id === right}
            onClick={() => onPair(model(left), model(right))}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="xr-columns">
        {(
          [
            [primary, a],
            [secondary, b],
          ] as const
        ).map(([m, fp], i) => {
          const { cache, weights, layers } = fp;
          const point = split(m, fp);
          return (
            <article key={m.id}>
              <div className="xr-col-name">
                <span>{i ? "B" : "A"}</span>
                {i ? (
                  <select
                    aria-label="对比模型"
                    value={m.id}
                    onChange={(e) => onPair(primary, model(e.target.value))}
                  >
                    {choices
                      .filter((c) => c.id !== primary.id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                ) : (
                  <strong>{m.name}</strong>
                )}
              </div>
              <section>
                <h3>
                  主干 {fmtCount(weights.backbone)}　单步 {fmtCount(weights.active)}
                </h3>
                <div className="xr-scale" data-tone="weight">
                  <i style={{ width: `${weights.activeFraction * 100}%` }} />
                </div>
                <small>
                  结构激活 {percent(weights.activeFraction)} · {layers.steps} 次主干访问
                </small>
              </section>
              <section>
                <h3>
                  {fp.recipe}　{layers.physicalLayers} 层
                </h3>
                <div className="xr-strip" role="img" aria-label={recipeSummary(m)}>
                  {m.spec.layers.map((l) => (
                    <i
                      data-role={layerRole(l.attention)}
                      key={l.index}
                      title={`L${l.index} · ${attentionName(l.attention)}`}
                      style={{ width: `${100 / depth}%` }}
                    />
                  ))}
                </div>
                <small>{recipeSummary(m)}</small>
              </section>
              <section>
                <h3>逻辑缓存　{number(cache.slope)} B/tok</h3>
                <small>
                  固定 {mib(cache.fixed)} · 窗口封顶 {mib(cache.windowCap)} · 上限 {ctx(cache.maxTokens)}
                </small>
                {[32768, 131072].map((t) => {
                  const bytes = cache.bytesAt(t);
                  const projected = t > cache.maxTokens;
                  return (
                    <div className="xr-sample" key={t}>
                      <div>
                        {ctx(t)} {projected && "· 超限外推"} <b>{mib(bytes)}</b>
                      </div>
                      <div
                        className="xr-scale"
                        data-scale-bytes={scale}
                        data-projected={projected || undefined}
                      >
                        <i style={{ width: `${scale ? (bytes * 100) / scale : 0}%` }} />
                      </div>
                    </div>
                  );
                })}
              </section>
              <section>
                <h3>
                  {point.value}　{point.note}
                </h3>
                <Ruler fp={fp} current={plan.inputSummary.tpSize} />
              </section>
            </article>
          );
        })}
      </div>
      <div className="xr-line">
        <strong>
          32K{!bothLegal && "（含外推）"} · B 比 A{" "}
          {diff === 0 ? "相同" : `${diff > 0 ? "多" : "少"} ${mib(Math.abs(diff))}`}
        </strong>
        <span>
          {plan.card.family} · auto · 单序列单逻辑副本 · 虚线缓存为外推 · TP 下标为副本数，红叉为不可切分
        </span>
      </div>
    </section>
  );
}
