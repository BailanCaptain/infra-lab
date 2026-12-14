import { ArrowUpRight, Check } from "lucide-react";
import type { Model } from "../../../sim/modelspec/catalog";
import { bindCheckpoint, checkpoints, checkpointUrl } from "../../../sim/modelspec/modelslim";
import type { SlimRecipe } from "../../../sim/modelspec/slimRecipe";
import { ascendSupport } from "../../../sim/modelspec/support";
import type { Plan } from "./plan";
import { useSimDataHydration } from "./useSimDataHydration";

function detail(entry: SlimRecipe) {
  const tags = entry.patterns.map((p) => p.modules);
  const display = (x: string) => (x === "FLOAT" ? "浮点" : x.replace("_DYNAMIC", ""));
  const expert = tags.find((t) => t.experts)?.experts;
  const gdn = tags.find((t) => t.linear_z_proj)?.linear_z_proj;
  const lowRank = tags.find((t) => t.q_a_proj)?.q_a_proj;
  return [
    expert ? "路由专家 " + display(expert) : "",
    gdn ? "GDN Z 投影 " + display(gdn) : "",
    lowRank ? "Q 低秩投影 " + display(lowRank) : "",
    entry.extra?.kind === "rot" ? "旋转矩阵 " + entry.extra.bytes / 2 ** 20 + " MiB" : "",
    entry.summary.conditionalTables?.ple ? "PLE " + entry.summary.conditionalTables.ple.toUpperCase() : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function CheckpointList({
  current,
  plan,
  pool,
  busy,
  choose,
}: {
  current: Model;
  plan: Plan;
  pool: number;
  busy: boolean;
  choose: (m: Model) => void;
}) {
  const weightsHydration = useSimDataHydration(["modelslim"]);
  const canHaveCatalogWeights = current.origin.kind === "snapshot" || current.origin.kind === "hub";
  if (canHaveCatalogWeights && !weightsHydration.ready) {
    return (
      <section className="st-checkpoints" aria-label="公开权重版本">
        <h3>公开权重版本</h3>
        {weightsHydration.error ? (
          <p role="alert">
            {weightsHydration.error.message}
            <button type="button" className="st-text" onClick={weightsHydration.retry}>
              重试载入公开权重目录
            </button>
          </p>
        ) : (
          <p role="status">正在载入公开权重校验目录…</p>
        )}
      </section>
    );
  }
  const list = checkpoints(current);
  if (!list.length) return null;
  const active = pool ? plan.decode : plan;
  return (
    <section className="st-checkpoints" aria-label="公开权重版本">
      <h3>公开权重版本</h3>
      <p>已核对模型结构、量化描述和分片文件头。文件大小按索引张量统计，设备常驻显存按实际分片另算。</p>
      {list.map((entry) => {
        const selected = current.quant?.kind === "modelscope" && current.quant.revision === entry.revision;
        const precision = entry.hint.suggestedPrecision!;
        const listed = ascendSupport(
          current,
          plan.version,
          { ...active, weightPrecision: precision },
          plan.split,
        ).matching.some((x) => x.repo === entry.repo);
        const short = entry.revision.slice(0, 8);
        return (
          <div className="st-checkpoint" key={entry.revision}>
            <div>
              <a target="_blank" rel="noreferrer" href={checkpointUrl(entry)}>
                <strong>{entry.label}</strong> <code>{short}</code> <ArrowUpRight size={13} />
              </a>
              <small>
                {entry.repo} · {(entry.tensorBytes / 2 ** 30).toFixed(2)} GiB · {entry.files} 个分片
              </small>
              <small>{detail(entry)}</small>
              {entry.duplicateKeys?.length ? (
                <p role="note">分片有 {entry.duplicateKeys.length} 个同名张量，内容未确认，暂停绑定。</p>
              ) : !listed ? (
                <p role="note">当前引擎与硬件的版本表未列出这个权重示例。</p>
              ) : null}
            </div>
            {!entry.duplicateKeys?.length && (
              <button
                type="button"
                className="mc-btn"
                aria-label={"使用 " + entry.label + " 权重 " + short}
                disabled={busy || (selected && active.weightPrecision === precision)}
                onClick={() => choose(bindCheckpoint(current, entry.revision))}
              >
                {selected && active.weightPrecision === precision ? (
                  <>
                    <Check size={13} />
                    已应用
                  </>
                ) : selected ? (
                  "切回该精度"
                ) : (
                  "使用"
                )}
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
