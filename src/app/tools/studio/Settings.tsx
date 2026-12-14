import { Box, ChevronRight, MemoryStick, Plus, Settings2, Terminal } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Model } from "../../../sim/modelspec/catalog";
import { ASCEND_CALC_CARDS, getAscendCalcCard } from "../../../sim/modelspec/deployCards";
import { checkpoints } from "../../../sim/modelspec/modelslim";
import { ascendSupport } from "../../../sim/modelspec/support";
import { ASCEND_TARGET_VERSIONS } from "../../../sim/rules/types";
import { supportLabel } from "./Compatibility";
import { originLabel, type Plan, patchPool, precisions, quant } from "./plan";

export type Panel = "显存" | "参数" | "脚本" | "对账" | "搜索" | "命令" | "排障" | "案例" | "调优" | "方案";
export function Settings({
  modelSelector,
  m,
  s,
  tab,
  pool,
  change,
  select,
  switchPool,
  switchPage,
  panel,
  open,
}: {
  modelSelector: ReactNode;
  m: Model;
  s: Plan;
  tab: number;
  pool: number;
  change: (patch: Partial<Plan>) => void;
  select: (rank: number) => void;
  switchPool: (i: number) => void;
  switchPage: (i: number) => void;
  panel: (next: Panel) => void;
  open: (next: "目录" | "本地配置" | "ModelSlim") => void;
}) {
  const [expanded, expand] = useState(false);
  const available = checkpoints(m).filter((e) => !e.duplicateKeys?.length).length;
  const active = pool ? s.decode : s;
  const usage = Number((active.gpuMemoryUtilization * 100).toFixed(2));
  const info = ascendSupport(m, s.version, active, s.split);
  const update = (fields: Parameters<typeof patchPool>[2]) => change(patchPool(s, pool, fields));
  const options = precisions.includes(active.weightPrecision)
    ? precisions
    : [...precisions, active.weightPrecision];
  const lengths = [
    ...new Set(
      [2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144]
        .filter((l) => l < m.spec.maxPosition)
        .concat(m.spec.maxPosition, active.maxModelLen),
    ),
  ].sort((a, b) => a - b);
  function parallel(decode: boolean) {
    const side = decode ? s.decode : s;
    return (
      <div className="st-selectrow">
        {(["tpSize", "dpSize", ...(s.split ? ["instanceCount" as const] : [])] as const).map((k, i) => (
          <label key={k}>
            {s.split ? ["TP", "DP", "实例数"][i] : i ? "数据并行 DP" : "张量并行 TP"}
            <select
              aria-label={(decode ? "D " : "") + (i === 2 ? "实例数" : i ? "DP" : "TP")}
              value={side[k]}
              onChange={(e) => {
                const value = +e.target.value;
                change(decode ? { decode: { ...s.decode, [k]: value } } : { [k]: value });
                switchPool(decode ? 1 : 0);
              }}
            >
              {[
                ...new Set([
                  ...(i === 2 ? [1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 32, 64] : [1, 2, 4, 8, 16, 32, 64]),
                  side[k],
                ]),
              ]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n}>{n}</option>
                ))}
            </select>
          </label>
        ))}
      </div>
    );
  }
  return (
    <aside className="st-settings" data-expanded={expanded}>
      <section className="st-model-config">
        <div className="st-row">
          <strong>
            <Box />
            部署模型
          </strong>
          <button type="button" onClick={() => open("本地配置")}>
            <Plus />
            导入
          </button>
        </div>
        <div className="st-choice">
          {modelSelector}
          <button
            className="st-compact"
            type="button"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            <Settings2 />
            {expanded ? "收起参数" : "部署参数"}
          </button>
        </div>
        <div className="st-row st-specs">
          <small
            title={m.origin.revision ? originLabel[m.origin.kind] + " · " + m.origin.revision : undefined}
          >
            {m.moe ? "MoE" : "Dense"} · {m.spec.numLayers} 层 ·{" "}
            {m.origin.revision ? <code>{m.origin.revision.slice(0, 8)}</code> : originLabel[m.origin.kind]}
          </small>
          <button
            type="button"
            onClick={() => {
              switchPage(1);
              expand(false);
            }}
          >
            结构 <ChevronRight />
          </button>
        </div>
        {s.split && (
          <fieldset className="mc-options st-edit-pool" aria-label="编辑资源池">
            {["Prefill", "Decode"].map((name, i) => (
              <button type="button" key={name} aria-pressed={pool === i} onClick={() => switchPool(i)}>
                编辑 {name}
              </button>
            ))}
          </fieldset>
        )}
        <div className="st-label st-row">
          权重精度
          <button
            type="button"
            className="st-more st-quant-source"
            onClick={() => open("ModelSlim")}
            title="选择公开权重版本或导入 ModelSlim 量化描述"
            aria-label={m.source.quantPrecisionMap ? "查看量化描述" : "导入 ModelSlim 量化描述"}
          >
            {m.quant?.kind === "modelscope"
              ? active.weightPrecision === m.source.quantHint?.suggestedPrecision
                ? "权重 · " + m.quant.revision.slice(0, 8)
                : "候选精度 · 未采用权重"
              : m.source.quantPrecisionMap
                ? `量化描述 · ${m.source.quantPrecisionMap.mappedModuleCount} 模块`
                : available
                  ? "可选权重 " + available + " 份"
                  : "量化描述"}
            <ChevronRight />
          </button>
        </div>
        <div className="mc-options">
          {options.map((k) => (
            <button
              type="button"
              key={k}
              aria-pressed={k === active.weightPrecision}
              onClick={() => update({ weightPrecision: k })}
            >
              {quant[k]}
            </button>
          ))}
        </div>
        <div className="st-row st-support">
          <label htmlFor="st-version">vLLM-Ascend</label>
          <button
            type="button"
            data-mark={info.unsupported ? "no" : info.state}
            onClick={() => {
              switchPage(3);
              expand(false);
            }}
          >
            {supportLabel(info)}
            <ChevronRight />
          </button>
        </div>
        <select
          id="st-version"
          aria-label="vLLM-Ascend 规则版本"
          value={s.version}
          onChange={(e) => change({ version: e.target.value as Plan["version"] })}
        >
          {ASCEND_TARGET_VERSIONS.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </section>
      <section>
        <strong>
          <Settings2 />
          部署配置
        </strong>
        <label>
          目标硬件
          <select
            data-testid="calc-card"
            value={active.cardId}
            onChange={(e) => {
              update({ cardId: e.target.value as Plan["cardId"] });
              select(0);
            }}
          >
            {ASCEND_CALC_CARDS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id === "a3-die64g" ? "Atlas A3 · 64 GiB / Die" : c.shortName}
              </option>
            ))}
          </select>
        </label>
        <div className="st-label">部署模式</div>
        <div className="mc-options">
          {["混部", "P/D 分离"].map((v, i) => (
            <button
              type="button"
              aria-pressed={s.split === !!i}
              key={v}
              onClick={() => {
                change({ split: !!i });
                switchPool(0);
                if (tab !== 4 && tab !== 2) switchPage(0);
              }}
            >
              {v}
            </button>
          ))}
        </div>
        {s.split && <h4 data-selected={pool === 0}>Prefill</h4>}
        {parallel(false)}
        {s.split && (
          <>
            <h4 data-selected={pool === 1}>Decode</h4>
            {parallel(true)}
          </>
        )}
        {m.moe && (
          <label className="st-row st-check">
            专家并行 EP
            <input
              type="checkbox"
              checked={active.enableEp}
              onChange={(e) => update({ enableEp: e.target.checked })}
            />
          </label>
        )}
      </section>
      <section>
        <strong>
          <MemoryStick />
          显存参数
        </strong>
        <label>
          最大序列长度
          <select
            value={(!pool && s.autoMaxModelLen) || active.maxModelLen}
            onChange={(e) => update({ maxModelLen: +e.target.value })}
          >
            {!pool && s.autoMaxModelLen && <option value={s.autoMaxModelLen}>{s.autoMaxModelLen}</option>}
            {lengths.map((n) => (
              <option value={n} key={n}>
                {n.toLocaleString("en-US")} tokens
              </option>
            ))}
          </select>
        </label>
        <div className="st-row st-label">
          显存基数
          <button
            type="button"
            className="st-more"
            aria-label="调整单设备显存基数"
            onClick={() => panel("显存")}
          >
            {active.totalDeviceGiB === undefined
              ? "标称 " + getAscendCalcCard(active.cardId).hbmGiB
              : "可见 " + Number(active.totalDeviceGiB.toFixed(4))}{" "}
            GiB
            <ChevronRight />
          </button>
        </div>
        <label>
          <span className="st-row">
            显存利用率 <code>{usage}%</code>
          </span>
          <input
            type="range"
            min={10}
            max={99}
            style={{ backgroundSize: `${(Math.min(99, Math.max(10, usage)) - 10) / 0.89}% 100%` }}
            value={Math.round(usage)}
            onChange={(e) => update({ gpuMemoryUtilization: +e.target.value / 100 })}
          />
        </label>
      </section>
      <section className="st-config-actions">
        <button type="button" className="st-more" onClick={() => panel("参数")}>
          <Settings2 />
          高级参数
          <ChevronRight />
        </button>
        <button type="button" className="st-more" onClick={() => panel("脚本")}>
          <Terminal />
          导入启动命令
          <ChevronRight />
        </button>
        <small className="st-paste">
          <kbd>Ctrl V</kbd> 粘贴配置、命令或日志
        </small>
      </section>
    </aside>
  );
}
