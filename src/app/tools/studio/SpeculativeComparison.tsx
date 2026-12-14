import type { BenchmarkSeries } from "../../../sim/pareto/a3/benchmarks";
import { getCorpusOrEmpty } from "../../../sim/pareto/a3/corpus";
import { speculativeComparison } from "../../../sim/pareto/a3/speculativeComparison";
import { compactNumber as num } from "./perfFormat";

const policy = { natural: "自然采样", frozen: "固定轨迹", unreported: "未披露采样方式" };
const pct = (v: number) => (v > 0 ? "+" : "") + num(v, 2) + "%";
export function SpeculativeComparison({
  series,
  concurrency,
}: {
  series: BenchmarkSeries;
  concurrency: number;
}) {
  const audit = speculativeComparison(getCorpusOrEmpty().series, series, concurrency);
  if (!audit) return null;
  const { measurements, alternatives } = audit;
  const base = measurements[0]!;
  const rows = [...measurements, ...alternatives.map((x) => x.arm)];
  const server = base.interval?.basis === "server";
  const client = base.interval?.basis === "aisbench";
  const reversal = alternatives.find((x) => x.step && x.step.intervalChangePct * x.changePct.tpot < 0);
  const first = alternatives[0];
  return (
    <details className="pf-peers pf-speculation">
      <summary>
        投机解码 ·{" "}
        {reversal
          ? "步耗时和 TPOT 变化方向相反"
          : client
            ? "整轮接受计数与稳态时延"
            : policy[base.policy] + " · " + base.rounds + " 轮"}
      </summary>
      <p>
        {client ? (
          "接受长度来自整轮验证计数，AISBench 时延只统计稳态。"
        ) : (
          <>
            并发 {concurrency}，每组 {base.rounds} 轮，每轮 {base.requests} 个请求。
            {base.policy === "frozen"
              ? "固定逐请求输出轨迹，不能据此推断自然采样的接受率。"
              : "平均接受长度包含额外提交的 token，接受率仅计算草稿。"}
          </>
        )}
      </p>
      <div className="mc-scroll">
        <table aria-label="投机解码实测对照">
          <thead>
            <tr>
              <th>{client ? "轮次" : "实测路径"}</th>
              {base.interval && <th>{server ? "每步耗时" : "AISBench ITL"} ms</th>}
              {base.acceptedFraction !== undefined && <th>接受率</th>}
              <th>接受长度</th>
              <th>TPOT ms</th>
              {base.meanE2eMs !== undefined && <th>端到端 s</th>}
              <th>输出 tok/s</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id + "-" + r.repeat}>
                <td>{r.repeat !== undefined ? "第 " + r.repeat + " 轮" : r.variant}</td>
                {r.interval && <td>{num(r.interval.ms, 3)}</td>}
                {r.acceptedFraction !== undefined && <td>{num(100 * r.acceptedFraction, 2)}%</td>}
                <td>{num(r.acceptedLength, 3)}</td>
                <td>{num(r.tpotMs, 3)}</td>
                {r.meanE2eMs !== undefined && <td>{num(r.meanE2eMs / 1000, 3)}</td>}
                <td>{num(r.outputTps, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {first && <p>相对第一行的变化（按表内均值计算）</p>}
      {alternatives.map((x) => (
        <p key={x.arm.id}>
          <strong>{x.arm.variant}</strong>　TTFT {pct(x.changePct.ttft)}，TPOT {pct(x.changePct.tpot)}
          ，服务输出 {pct(x.changePct.output)}。
          {x.step && (
            <>
              每步耗时 {pct(x.step.intervalChangePct)}，平均接受长度 {pct(x.changePct.acceptedLength)}。
              若接受长度保持在 {num(base.acceptedLength, 3)}，按对照组实测步耗时折算约{" "}
              {num(x.step.sameLengthTpotMs, 2)} ms/token。要追平基准 TPOT，平均每步约需提交{" "}
              <strong>{num(x.step.breakEvenLength, 3)}</strong> 个 token。
            </>
          )}
        </p>
      ))}
      {rows.map((r) =>
        r.fullRound ? (
          <p key={r.repeat}>
            第 {r.repeat} 轮验证 {r.fullRound.verify} 次，接受 {r.fullRound.accepted} / {r.fullRound.proposed}{" "}
            个草稿 token。按 ITL 除以接受长度，与实测 TPOT 相差 {pct(r.gapToTpotPct!)}。
          </p>
        ) : null,
      )}
      {base.tpotByRound && base.rounds > 1 && (
        <p>
          按表中顺序列出逐轮 TPOT（ms/token）　
          {rows.map((r) => r.tpotByRound?.map((x) => num(x, 3)).join(" / ")).join("　·　")}
        </p>
      )}
      <p>
        {server
          ? "时长除以平均接受长度只用于核对两组实测，均值相除与逐请求平均有差异。"
          : client
            ? "两个窗口覆盖的请求可能不同，不用于反推服务步耗时。"
            : "报告未给出服务步耗时与物理卡映射，只列整批输出。"}{" "}
        这些结果不参与新部署预测。
      </p>
    </details>
  );
}
