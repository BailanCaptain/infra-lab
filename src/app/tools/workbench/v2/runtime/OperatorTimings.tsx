import type { OperatorFacts } from "@/sim/pareto/a3/workbenchOperatorFacts";
import { barrierGeometry, barrierLabels } from "@/viz2d/workbench/v2/barrierGeometry";

const fmt = (v: number) => (v < 0.1 ? v.toFixed(3) : v.toFixed(2));
const expertId = (n: number) => `E${String(n).padStart(3, "0")}`;
type Props = { facts: OperatorFacts };

export function LayerCost({ facts: f }: Props) {
  const cost = barrierLabels(Math.round((f.criticalMs - f.commMs) * 1e6), Math.round(f.criticalMs * 1e6));
  const computePct = f.criticalMs > 0 ? Math.round(((f.criticalMs - f.commMs) / f.criticalMs) * 100) : 0;
  const commPct = Math.max(0, 100 - computePct);
  const attnPct = f.criticalMs > 0 ? Math.round((f.totals.attention / f.criticalMs) * 100) : 0;
  const labels = {
    attention: f.plan.attentionName,
    reduce: "TP",
    router: "Router",
    dispatch: "Dispatch",
    ffn: f.route ? "MoE 慢卡" : "FFN",
    combine: "Combine",
    other: "其余",
  };
  const parts = f.split.filter((p) => p.ms > 0);
  const totalMs = parts.reduce((sum, p) => sum + p.ms, 0) || f.criticalMs;
  const legendParts = parts.filter((p) => (totalMs > 0 ? p.ms / totalMs < 0.24 : true));
  const shownLegend = legendParts.length > 0 ? legendParts : parts;
  return (
    <article
      className="wb2-node wb4-cost"
      data-testid="wb4-cost"
      data-ms={f.criticalMs}
      data-mean={f.meanRankMs}
    >
      <h3>
        L{f.slice.layerIndex} 单层同步关键路径 · {fmt(f.criticalMs)} ms
        <small>
          {f.plan.attentionName} 注意力占 {attnPct}% · {f.route ? "MoE 受慢卡决定" : "Dense 对称计算"}
        </small>
      </h3>
      <div className="wb4-parts">
        {parts.map((p) => {
          const share = totalMs > 0 ? p.ms / totalMs : 0;
          const pct = Math.round(share * 100);
          const inline = share >= 0.24;
          return (
            <span
              key={p.key}
              data-key={p.key}
              data-ms={p.ms}
              data-comm={p.ops.every((o) => o.family === "comm")}
              data-inline={inline}
              title={p.ops.map((o) => `${o.title} · ${fmt(o.durationMs)} ms`).join("\n")}
              style={{ flexGrow: totalMs > 0 ? share * 100 : 1 }}
            >
              {inline ? (
                <b>
                  {p.key === "attention" ? `${labels[p.key]} 注意力` : labels[p.key]} {fmt(p.ms)} ms ({pct}%)
                </b>
              ) : null}
            </span>
          );
        })}
      </div>
      <div className="wb4-parts-legend">
        {shownLegend.map((p) => (
          <span key={p.key} data-key={p.key} data-comm={p.ops.every((o) => o.family === "comm")}>
            <i aria-hidden="true" />
            {labels[p.key]} <b>{fmt(p.ms)}ms</b>
          </span>
        ))}
      </div>
      <div className="wb4-cost-key">
        <span>
          计算 <b>{cost.compute} ms</b> ({computePct}%)
        </span>
        <span>
          通信 <b>{cost.wait} ms</b> ({commPct}%)
        </span>
        <span>
          FFN 平均 Rank <b>{fmt(f.meanRankMs)} ms</b>
          {f.route ? (
            <>
              {" "}
              · 慢卡 <em className="wb4-cost-slow">{fmt(f.totals.ffn)} ms</em>
            </>
          ) : null}
        </span>
      </div>
    </article>
  );
}

export function ResourceTable({ facts: f }: Props) {
  const rows = [
    {
      label: "相对 FFN 算力",
      title: "各卡双 Die 中较慢一侧的 FFN 计算时长（按峰值归一化）",
      values: f.cards.map((c) => c.computeNs),
    },
    {
      label: "相对权重读取",
      title: "同形专家的权重读取量按激活专家数估算（按峰值归一化）",
      values: f.cards.map((c) => (f.route ? c.active + f.shared : 1)),
    },
    {
      label: "相对通信量",
      title: "目标卡接收的跨卡分派次数，不含卡内路由（按峰值归一化）",
      values: f.cards.map((c) => (f.ep > 1 ? c.remote : 0)),
    },
  ];
  const otherCards = f.cards.filter((c) => c.index !== f.slow.index);
  const otherAvgPct =
    f.slow.computeNs > 0 && otherCards.length > 0
      ? Math.round(
          (otherCards.reduce((s, c) => s + c.computeNs / f.slow.computeNs, 0) / otherCards.length) * 100,
        )
      : 100;
  return (
    <article className="wb2-node wb4-resources">
      <h3>
        各卡相对 FFN 算力 / 权重读取 / 通信量 <small>推演估算 · 各行以峰值为 100%</small>
      </h3>
      <table>
        <thead>
          <tr>
            <th>指标</th>
            <th>均值</th>
            {f.cards.map((c) => {
              const isSlow = !!f.route && c.index === f.slow.index;
              return (
                <th key={c.index} data-slow={isSlow}>
                  C{c.card}
                  {isSlow ? " (慢卡)" : ""}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const peak = Math.max(...row.values);
            const avg = row.values.reduce((s, v) => s + v, 0) / row.values.length;
            return (
              <tr key={row.label} title={row.title}>
                <th>{row.label}</th>
                {[avg, ...row.values].map((n, i) => {
                  const isSlowCol = !!f.route && i > 0 && f.cards[i - 1]!.index === f.slow.index;
                  return (
                    <td
                      key={i === 0 ? "mean" : f.cards[i - 1]!.index}
                      data-slow={isSlowCol}
                      style={{ "--load": `${peak ? (17 * n) / peak : 0}%` } as React.CSSProperties}
                    >
                      {peak ? `${Math.round((n / peak) * 100)}%` : "—"}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="wb4-rx-banner" data-moe={!!f.route}>
        {f.route ? (
          <>
            <strong>木桶诊断：</strong>Card {f.slow.card}{" "}
            {f.peakExpert ? (
              <>
                热点 <b>{expertId(f.peakExpert.id)}</b>{" "}
              </>
            ) : null}
            达 <b>100%</b>（余卡均值 ~{otherAvgPct}%），拖慢同步；
            <em>可尝试开启 EPLB 缓解热点（需核对冗余专家显存与迁移开销）。</em>
          </>
        ) : (
          "Dense 前馈层各卡权重与计算完全对称，无跨卡热点专家导致的同步空等。"
        )}
      </p>
    </article>
  );
}

export function BarrierChart({ facts: f }: Props) {
  const ranks = f.cards.flatMap((c) => c.ranks);
  const geometry = barrierGeometry(
    ranks.map((r) => r.computeNs),
    100,
  );
  const labels = geometry.map((g) => barrierLabels(g.compute, g.limit));
  const slow = geometry.find((r) => r.wait === 0),
    idle = geometry.reduce((a, b) => (a.wait > b.wait ? a : b));
  return (
    <article className="wb2-node wb4-barrier" data-testid="wb4-barrier" data-ns={geometry[0]?.limit}>
      <h3>
        各 Rank 完成时间与 Barrier 空等 <small>FFN 同步线 {labels[0]!.limit} ms · 种子推演</small>
      </h3>
      <div className="wb4-barrier-body">
        <div className="wb4-bars">
          {geometry.map(({ i, compute, wait, limit, filled, empty }) => (
            <div
              key={ranks[i]!.binding.rank}
              data-rank={ranks[i]!.binding.rank}
              data-card-start={i > 0 && ranks[i - 1]!.binding.cardIndex !== ranks[i]!.binding.cardIndex}
              data-compute={compute}
              data-wait={wait}
              data-limit={limit}
              title={
                "Card " +
                ranks[i]!.binding.cardIndex +
                " · Die " +
                ranks[i]!.binding.dieIndex +
                "　计算 " +
                labels[i]!.compute +
                " ms + 空等 " +
                labels[i]!.wait +
                " ms"
              }
            >
              <div className="wb4-bar">
                <i style={{ height: `${empty}%` }}>{empty > 23 ? labels[i]!.wait : ""}</i>
                <b style={{ height: `${filled}%` }}>{filled > 22 ? labels[i]!.compute : ""}</b>
              </div>
              <span>R{ranks[i]!.binding.rank}</span>
            </div>
          ))}
        </div>
        <p>
          <b>计算 + 空等</b>
          <br />R{ranks[slow?.i ?? 0]!.binding.rank} 最晚完成
          <br />R{ranks[idle.i]!.binding.rank} 空等 {labels[idle.i]!.wait} ms
        </p>
      </div>
    </article>
  );
}
