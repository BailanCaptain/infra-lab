import { ArrowUpRight } from "lucide-react";
import type { AscendSupport, SupportMark } from "../../../sim/modelspec/support";

const marks: Record<SupportMark, string> = {
  yes: "支持",
  no: "不支持",
  retired: "停止维护",
  experimental: "实验支持",
  unverified: "尚未验证",
  unknown: "未列明",
};
export function matrixLabel(info: AscendSupport) {
  return info.state === "yes" ? "矩阵已收录" : info.state === "unknown" ? "未匹配矩阵" : marks[info.state];
}
export function supportLabel(info: AscendSupport) {
  if (info.unsupported) return "存在不支持项";
  if (info.state !== "yes") return matrixLabel(info);
  return info.weights ? "有权重示例" : "查适配记录";
}
function Source({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} rel="noreferrer" target="_blank">
      {label} <ArrowUpRight />
    </a>
  );
}
function PoolEvidence({ pool, info }: { pool: string; info: AscendSupport }) {
  const { state, hardware, features, a2Restricted, weights, guide, mode, matching, weightMark } = info;
  const groups = (["no", "unverified", "experimental", "unknown", "yes"] as const)
    .map((value) => ({
      state: value,
      keys: features.filter((f) => f.state === value).map((f) => f.key),
    }))
    .filter((x) => x.keys.length);
  const retired = state === "retired";
  return (
    <div className="st-evidence">
      <div className="st-row">
        <strong>
          {pool}
          {hardware} · {info.model ?? "当前模型"}
        </strong>
        <Source href={info.source} label="支持矩阵" />
      </div>
      <p data-mark={state}>
        {retired
          ? "该模型已停止维护，历史参数仅供复现。"
          : state === "unknown"
            ? "未匹配到该模型和硬件的矩阵记录，仍可估算显存与结构。"
            : "模型适配 · " + marks[state]}
        {guide && (
          <>
            　<Source href={guide} label={retired ? "维护公告" : "部署指南"} />
          </>
        )}
      </p>
      {state !== "unknown" && !retired && (
        <>
          {a2Restricted && <p>此表将 A2 与 A3 并列，特性列仅适用于 A3。A2 请按部署指南逐项核对。</p>}
          <div className="st-weight-source">
            <strong>{mode}</strong>
            {weights ? (
              <>
                <Source href={weights.href} label={weights.repo} />
                <Source href={weights.source} label="指南示例" />
              </>
            ) : (
              <span data-mark={weightMark}>
                {weightMark === "unknown"
                  ? "暂未收录对应权重示例"
                  : "精度栏 · " + marks[weightMark] + "，未匹配权重示例"}
              </span>
            )}
          </div>
          {!weights && matching.length > 0 && (
            <p>该硬件另有 {matching.map((x) => x.precision).join("、")} 示例。</p>
          )}
          {!a2Restricted &&
            groups.map((g) => (
              <div key={g.state} className="st-marks" data-mark={g.state}>
                <span>{marks[g.state]}</span>
                <code>{g.keys.join(" · ")}</code>
              </div>
            ))}
        </>
      )}
    </div>
  );
}
export function Compatibility({ pools }: { pools: AscendSupport[] }) {
  const { env, version } = pools[0]!;
  return (
    <section aria-label="昇腾适配记录">
      <div className="st-row st-version-heading">
        <h3>昇腾适配记录</h3>
        <small>
          {version} · {env.commit.slice(0, 8)}
        </small>
      </div>
      {pools.map((info, i) => (
        <PoolEvidence
          key={i ? "D" : "P"}
          pool={pools.length > 1 ? (i ? "Decode · " : "Prefill · ") : ""}
          info={info}
        />
      ))}
      {pools.some((x) => x.state === "yes" || x.state === "experimental") && (
        <p>矩阵按单项标注。示例只用于核对权重格式，未校验当前提交、量化细节和启动参数能否一起运行。</p>
      )}
      <details className="st-proof">
        <summary>
          配套环境 · vLLM {env.vllm} · CANN {env.cann.split("_")[0]}
        </summary>
        <p>
          镜像构建基线为 vLLM {env.vllm}、CANN {env.cann}。依赖清单指定 PyTorch {env.torch}、torch-npu{" "}
          {env.npu}、Transformers {env.transformers}。驱动和固件需另行核对。
        </p>
        <div className="st-actions">
          {[...new Map(pools.map((x) => [x.hardware, x.env.image])).entries()].map(([key, href]) => (
            <Source key={key} href={href} label={key + " 镜像"} />
          ))}
          <Source href={env.dependencies} label="依赖清单" />
        </div>
        <p>版本名对应上述提交的文档与构建文件。配置检查使用各条规则注明的源码快照。</p>
      </details>
    </section>
  );
}
