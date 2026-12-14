import { ArrowUpRight, Check, ChevronRight, Copy, RotateCcw, Terminal } from "lucide-react";
import { useState } from "react";
import type { Model } from "../../../sim/modelspec/catalog";
import { checkpointUrl } from "../../../sim/modelspec/modelslim";
import { copyTextToClipboard } from "../workbenchHandoff";
import { Compatibility } from "./Compatibility";
import { compareSnapshots } from "./compare";
import { PdTransfer } from "./PdTransfer";
import type { Workload } from "./performance";
import { matchesQuant, originLabel, type Plan, quant, type Solution, verdictText } from "./plan";
import type { Panel } from "./Settings";

export interface Snapshot {
  m: Model;
  s: Plan;
  out: Solution;
  w: Workload;
}
function Snippet({ code, title }: { code: string; title: string }) {
  const [status, set] = useState("");
  return (
    <section className="st-command">
      <div className="st-row">
        <strong>{title}</strong>
        <button type="button" onClick={async () => set((await copyTextToClipboard(code)) ? code : "error")}>
          <Copy />
          {status === code ? "已复制" : status === "error" ? "请手动复制" : "复制"}
        </button>
      </div>
      <pre>{code}</pre>
    </section>
  );
}
export function Review({
  m,
  s,
  out,
  panel,
}: {
  m: Model;
  s: Plan;
  out: Solution;
  panel: (p: Panel) => void;
}) {
  const map = m.source.quantPrecisionMap;
  const mapped = out.plans.flatMap((_, i) =>
    matchesQuant(m, i ? s.decode : s) ? [out.pd ? (i ? "Decode" : "Prefill") : "混部"] : [],
  );
  return (
    <div className="st-content">
      <div className="st-row">
        <h2>配置检查</h2>
        <span data-verdict={out.verdict}>{verdictText[out.verdict]}</span>
      </div>
      <p>
        {m.name} ·{" "}
        {s.split
          ? `Prefill ${quant[s.weightPrecision]} / Decode ${quant[s.decode.weightPrecision]}`
          : quant[s.weightPrecision]}{" "}
        · vLLM-Ascend {s.version}
      </p>
      <div className="st-actions">
        <button type="button" className="mc-btn" onClick={() => panel("脚本")}>
          <Terminal />
          反算已有命令
        </button>
        <button type="button" className="mc-btn" onClick={() => panel("排障")}>
          排查日志
        </button>
        <button type="button" className="mc-btn" onClick={() => panel("对账")}>
          启动日志对账
        </button>
      </div>
      <h3>模型与权重</h3>
      <p>
        {originLabel[m.origin.kind]}　{m.origin.repo}{" "}
        {m.url && (
          <a target="_blank" href={m.url} rel="noreferrer">
            {m.origin.revision?.slice(0, 12)} <ArrowUpRight />
          </a>
        )}
        {m.origin.checked && " · 核对于 " + m.origin.checked}
      </p>
      {m.quant?.repo && (
        <p>
          {m.quant.kind === "modelscope" ? (
            <>
              量化权重 · 已核对元数据　
              <a target="_blank" rel="noreferrer" href={checkpointUrl(m.quant)}>
                {m.quant.repo} @ {m.quant.revision.slice(0, 12)} <ArrowUpRight />
              </a>
            </>
          ) : (
            <>
              量化权重 · 用户声明　{m.quant.repo} @ {m.quant.revision}
            </>
          )}
        </p>
      )}
      {m.spec.visionConfigOmitted && <p>仅计算文本主干。视觉编码器、投影与多模态输入开销未计入。</p>}
      <p>
        {map
          ? mapped.length
            ? `ModelSlim · ${mapped.join("、")}采用模块精度。描述覆盖 ${Math.min(map.mappedLayerCount, m.spec.numLayers)} 个主干层${map.mappedLayerCount > m.spec.numLayers ? "和 " + (map.mappedLayerCount - m.spec.numLayers) + " 个草稿层" : ""}，共 ${map.mappedModuleCount.toLocaleString("zh-CN")} 个条目，${map.floatFallbackLayers.length} 层含浮点回退。${map.mappedLayerCount > m.spec.numLayers ? "草稿层仅在启用对应推理路径时计入。" : ""}${mapped.length < out.plans.length ? "另一侧按候选精度试算。" : ""}`
            : "当前精度与量化描述不一致，按候选精度试算。"
          : "按候选精度试算，尚未绑定量化权重与对应提交。"}
      </p>
      <Compatibility pools={out.support} />
      {out.pd && <PdTransfer pd={out.pd} />}
      <h3>约束与自动改写</h3>
      {out.checks.length ? (
        out.checks.map((f, i) => (
          <details key={f.pool + f.id} open={i === 0}>
            <summary>
              <ChevronRight />
              <span data-verdict={f.severity === "error" ? "blocked" : "warn"}>
                {f.pool} · {f.title}
              </span>
            </summary>
            <p>{f.message}</p>
            {f.remediation && <p>{f.remediation}</p>}
            <small>{f.sources.join(" · ")}</small>
          </details>
        ))
      ) : (
        <p>
          <Check /> 未发现已知规则冲突
        </p>
      )}
      {out.plans.flatMap((v, i) =>
        v.fourQuestions.q1Fit.silentRewrites.map((r) => (
          <details key={(i ? "decode" : "main") + r.id}>
            <summary>
              <ChevronRight />
              {out.pd ? (i ? "Decode · " : "Prefill · ") : ""}
              {r.title}
            </summary>
            <code>
              {r.param}　{r.fromValue} → {r.toValue}
            </code>
            <p>{r.message}</p>
          </details>
        )),
      )}
      <div className="st-actions">
        <button type="button" className="st-text" onClick={() => panel("显存")}>
          显存与推荐配置 <ChevronRight />
        </button>
        <button type="button" className="st-text" onClick={() => panel("调优")}>
          相关启动参数 <ChevronRight />
        </button>
      </div>
      <h3>启动命令草稿</h3>
      <div className="st-callout">
        {out.commands.some((c) => c.includes("MODEL_PATH")) ? "将 MODEL_PATH 换成实际权重路径。" : ""}
        以下命令对应单个实例。请核对权重、启动环境、服务端口和设备编号
        {out.nodes > 1 ? "，跨机部署还需配置分布式启动和网络" : ""}。这里不会执行命令。
      </div>
      {out.commands.map((code, i) => (
        <Snippet key={code} title={out.pd ? (i ? "Decode" : "Prefill") : "混部实例"} code={code} />
      ))}
      <button type="button" className="mc-primary" onClick={() => panel("命令")}>
        逐项检查与修正命令 <ChevronRight />
      </button>
    </div>
  );
}

export function Compare({
  base,
  current,
  restore,
  clear,
}: {
  base: Snapshot;
  current: Snapshot;
  restore: () => void;
  clear: () => void;
}) {
  const sections = compareSnapshots(base, current);
  const [only, setOnly] = useState(false);
  const changes = sections.flatMap((s) => s.rows.filter((r) => r.changed));
  return (
    <div className="st-content">
      <div className="st-row">
        <h2>方案对比</h2>
        <button className="st-text" type="button" onClick={clear}>
          取消基准
        </button>
      </div>
      <p>
        {changes.length ? `${changes.length} 项差异` : "已固定当前方案，修改左侧参数即可对比。"}{" "}
        显存取每个池瓶颈流水段的单 Rank 估算。
      </p>
      <div className="st-row st-targets">
        <label>
          <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />
          只看不同
        </label>
        <button type="button" className="mc-btn" onClick={restore}>
          <RotateCcw />
          还原基准方案
        </button>
      </div>
      <div className="mc-scroll">
        <table className="st-compare">
          <thead>
            <tr>
              <th>对比项</th>
              <th>固定基准</th>
              <th>当前方案</th>
            </tr>
          </thead>
          {sections.map(({ title, rows }) => {
            const visible = only ? rows.filter((r) => r.changed) : rows;
            return visible.length ? (
              <tbody key={title}>
                <tr>
                  <th colSpan={3} scope="rowgroup">
                    {title}
                  </th>
                </tr>
                {visible.map((r) => (
                  <tr key={r.key} data-changed={r.changed}>
                    <td>{r.key}</td>
                    <td>{r.before}</td>
                    <td>{r.after}</td>
                  </tr>
                ))}
              </tbody>
            ) : null;
          })}
        </table>
      </div>
    </div>
  );
}
