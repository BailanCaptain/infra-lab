import type { ProjectionProfile as Profile } from "../../../sim/pareto/a3/deviceSteps";
import { auditProjection } from "../../../sim/pareto/a3/projectionAudit";
import { pins } from "../../../sim/pareto/a3/stepSources";
import { compactNumber as num } from "./perfFormat";

export default function ProjectionProfile({ value }: { value: Profile }) {
  const x = auditProjection(value);
  return (
    <>
      <p>
        910C · CANN 9.2.1 · W8A8 · MTP · 1P1D。单个 Decode rank 约 52 步的平均值。这里只核对 KPool 末尾的 BF16
        矩阵乘，不推算整机时延。
      </p>
      <div className="mc-scroll">
        <table aria-label="KPool 投影单次耗时">
          <thead>
            <tr>
              <th>M × K × N</th>
              <th>次数 / 步</th>
              <th>估计</th>
              <th>实测</th>
              <th>偏差</th>
            </tr>
          </thead>
          <tbody>
            {[x.split, x.fused].map((r) => (
              <tr key={r.count}>
                <th>{r.shape.join(" × ")}</th>
                <td>{r.count}</td>
                <td>{num(r.estimateUs)} μs</td>
                <td>{num(r.observed)} μs</td>
                <td>{num(r.errorPercent)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        {x.split.basis === "estimate" && x.fused.basis === "estimate"
          ? "两种形状都缺少匹配的算子样本，按带宽、算力和启动开销估算。"
          : ""}
        每步 11 层合计，融合前后矩阵乘耗时变化估计为 {num(x.estimatedMatmulDeltaUs)} μs，实测为{" "}
        {num(x.observedMatmulDeltaUs)} μs。
      </p>
      {!x.tpotConsistent && (
        <p>
          报告中 TPOT 的前后值相差 {num(x.tpotDeltaMs)} ms，差值栏为 {num(x.reportedTpotDeltaMs)}{" "}
          ms。该字段未参与校准。
        </p>
      )}
      <a href={pins["23457"].url} target="_blank" rel="noreferrer">
        投影 Profile 原表 ↗
      </a>
    </>
  );
}
