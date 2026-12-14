import { useId, useState } from "react";
import { analyzeChange } from "../../../sim/pareto/a3/deviceTransfer";
import { registeredSteps } from "../../../sim/pareto/a3/registeredSteps";
import { pins } from "../../../sim/pareto/a3/stepSources";
import { compactNumber as num } from "./perfFormat";

const study = analyzeChange(registeredSteps.transfer);
function delta(v: number) {
  return (
    <td style={{ color: Math.abs(v) > 3 ? "var(--pf-warn)" : undefined }}>
      {v > 0 ? "+" : ""}
      {num(v)}%
    </td>
  );
}

export function TransferStudy() {
  const [active, open] = useState(false);
  const id = useId();
  return (
    <>
      <button
        className="fw-more"
        type="button"
        aria-expanded={active}
        aria-controls={id}
        onClick={() => open(!active)}
      >
        {active ? "收起" : "查看"}长输入与投机批次对照
      </button>
      <div id={id} hidden={!active}>
        <h3>知道一个长度的结果，能推到其他长度吗</h3>
        <p>
          910_9392 · DP2 TP8 ·
          同一构建切换索引算子。给定旧路径三档实测，新路径仅用一档的变化比例估算另外两档。每次都隐藏目标档的新路径结果。TPS
          沿用上游口径，未确认是否只含输出。
        </p>
        <div className="mc-scroll">
          <table aria-label="跨输入长度的预测误差">
            <thead>
              <tr>
                <th>已知 → 待估</th>
                <th>目标并发</th>
                <th>TTFT</th>
                <th>TPOT</th>
                <th>TPS</th>
              </tr>
            </thead>
            <tbody>
              {study.pairs.map((x) => (
                <tr key={`${x.from}-${x.to}`}>
                  <th>
                    {num(x.from)} → {num(x.to)}
                  </th>
                  <td>{x.concurrency}</td>
                  {delta(x.errors.ttftMs)}
                  {delta(x.errors.tpotMs)}
                  {delta(x.errors.reportedTps)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          三项均在 3% 内的有 {study.pairs.filter((x) => x.pass).length}/{study.pairs.length}{" "}
          组。若每项用固定倍率覆盖三档，首字最坏偏差至少 {num(study.minimum.ttftMs)}%，TPOT 至少{" "}
          {num(study.minimum.tpotMs)}%。
        </p>
        <p>
          <a href={pins["197"].url} target="_blank" rel="noreferrer">
            同构建对比 ↗
          </a>
          <a href={pins.wave8.url} target="_blank" rel="noreferrer">
            逐档数据 ↗
          </a>
        </p>
        <h3>投机批次上限改变了什么</h3>
        <p>
          另一组 16 Die 的 910C 报告，v1.6.9 到 Wave-9，DP2
          TP8。使用同一对设备计时，分别从旧版默认设置和取消批次上限的旧版结果换算新版输出。各列偏差均以新版实测为分母。
        </p>
        <div className="mc-scroll">
          <table aria-label="投机批次上限对照">
            <thead>
              <tr>
                <th>并发</th>
                <th>实测 tok/s/卡</th>
                <th>上限不同</th>
                <th>上限对齐</th>
                <th>沿用对齐旧值</th>
              </tr>
            </thead>
            <tbody>
              {study.speed.map((x) => (
                <tr key={x.concurrency}>
                  <th>{x.concurrency}</th>
                  <td>{num(x.truth)}</td>
                  {delta(x.mismatchedError)}
                  {delta(x.alignedError)}
                  {delta(x.baselineError)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          对齐上限后，按步时换算的平均绝对百分比误差 {num(study.outputMAPE.aligned)}%，直接沿用旧值{" "}
          {num(study.outputMAPE.baseline)}%。服务端未给出每一步实际使用的批次。
        </p>
        <a href={pins["244"].url} target="_blank" rel="noreferrer">
          批次设置和输出原表 ↗
        </a>
      </div>
    </>
  );
}
