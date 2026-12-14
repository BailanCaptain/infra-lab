import { Check, Upload } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { inferEffectiveSpeculativeMethod } from "../../../sim/doctor/cliParser";
import { ASCEND_CALC_CARDS } from "../../../sim/modelspec/deployCards";
import { defaultSpeculativeMethod } from "../../../sim/modelspec/draftWeights";
import type { PoolDeployInput } from "../../../sim/modelspec/pdDeployCalculator";
import { readDraft } from "./archive";
import type { DetailProps } from "./Details";
import { readJsonFile } from "./importModel";
import { allocation, fixed, normalizeExperts, type Plan, quant, solve, verdictText } from "./plan";
import { parseDevices } from "./route";

const graphModes = ["NONE", "PIECEWISE", "FULL_DECODE_ONLY", "FULL", "FULL_AND_PIECEWISE"] as const;
const methods = ["", "mtp", "dspark", "eagle3", "draft_model"];
const parallel = [
  ["tpSize", "张量并行 TP"],
  ["dpSize", "数据并行 DP"],
  ["ppSize", "流水线 PP"],
  ["pcpSize", "Prefill 切分 PCP"],
  ["dcpSize", "Decode 切分 DCP"],
  ["dpLocalSize", "节点内 DP"],
] as const;
export default function Advanced({ pool, current, change, panel }: DetailProps) {
  const { m, s } = current;
  const [draft, edit] = useState(s);
  const [message, fail] = useState("");
  const [reading, busy] = useState(false);
  const state = useDeferredValue(draft);
  const preview = useMemo(() => solve(m, state, current.w.isolated), [m, state, current.w.isolated]);
  const side = pool ? draft.decode : draft;
  const report = preview.plans[pool]!;
  const mem = allocation(report);
  const method = side.speculativeConfig
    ? inferEffectiveSpeculativeMethod(side.speculativeConfig)
    : side.numSpecTokens
      ? defaultSpeculativeMethod(report.spec)
      : "";
  function patch(update: Partial<PoolDeployInput>) {
    const changed = normalizeExperts({ ...side, ...update });
    if (pool) edit({ ...draft, decode: { ...changed, enforceEager: changed.cudagraphMode === "NONE" } });
    else {
      const p = Object.assign({}, draft, changed);
      if (!changed.enableEp) {
        delete p.enableEplb;
        delete p.enableSharedExpertDp;
        delete p.dynamicEplb;
      }
      if (!changed.enableEplb) delete p.numRedundantExperts;
      if (update.maxModelLen) delete p.autoMaxModelLen;
      edit(p);
    }
  }
  function updateSpec(method: string, count: number) {
    const config = method
      ? {
          ...(method === inferEffectiveSpeculativeMethod(side.speculativeConfig ?? {})
            ? side.speculativeConfig
            : {}),
          method,
          num_speculative_tokens: count,
        }
      : undefined;
    patch({ speculativeConfig: config, numSpecTokens: config ? count : undefined });
  }
  function number(
    label: string,
    value: number | undefined,
    set: (v: number) => void,
    max = 1048576,
    min = 1,
    step = 1,
    optional = false,
  ) {
    return (
      <label key={label}>
        {label}
        <input
          aria-label={label}
          key={pool}
          type="number"
          step={step}
          min={min}
          max={max}
          required={!optional}
          placeholder={optional ? "自动" : undefined}
          defaultValue={value ?? ""}
          onChange={(e) => {
            const n = e.target.valueAsNumber;
            if (optional && !e.target.value) {
              set(0);
              return;
            }
            if (Number.isFinite(n) && e.target.validity.valid) set(n);
          }}
        />
      </label>
    );
  }
  return (
    <form
      className="st-form st-advanced"
      data-testid="calc-advanced-controls"
      onSubmit={(e) => {
        e.preventDefault();
        change(draft);
        panel(null);
      }}
    >
      {draft.split && (
        <>
          <p>当前编辑 {pool ? "Decode" : "Prefill"} 参数。下方的传输配置和草稿模型由两池共用。</p>
          <div className="st-fields">
            <label>
              目标硬件
              <select
                value={side.cardId}
                onChange={(e) => patch({ cardId: e.target.value as Plan["cardId"] })}
              >
                {ASCEND_CALC_CARDS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.shortName}
                  </option>
                ))}
              </select>
            </label>
            {number("实例数", side.instanceCount, (n) => patch({ instanceCount: n }), 256)}
            <label>
              KV 传输连接器
              <select
                value={draft.connector}
                onChange={(e) => edit({ ...draft, connector: e.target.value as Plan["connector"] })}
              >
                {["MooncakeConnectorV1", "MooncakeLayerwiseConnector", "NixlConnector"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            {number("每个 P 实例在途 tokens", draft.inflight, (n) => edit({ ...draft, inflight: n }), 1e9, 0)}
          </div>
        </>
      )}
      <strong>并行与放置</strong>
      <div className="st-fields">
        {!draft.split &&
          number("服务副本数", draft.instanceCount, (n) => edit({ ...draft, instanceCount: n }), 100000)}
        {parallel.map(([key, label]) =>
          number(label, side[key], (n) => patch({ [key]: n || undefined }), 64, 1, 1, key === "dpLocalSize"),
        )}
        {m.moe && (
          <>
            <label>
              <input
                type="checkbox"
                checked={side.enableEp}
                onChange={(e) => patch({ enableEp: e.target.checked })}
              />
              专家并行 EP
            </label>
            {side.enableEp && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={!!side.enableSharedExpertDp}
                    onChange={(e) => patch({ enableSharedExpertDp: e.target.checked })}
                  />
                  共享专家 DP
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!side.enableEplb}
                    onChange={(e) => patch({ enableEplb: e.target.checked })}
                  />
                  专家负载均衡 EPLB
                </label>
                {side.enableEplb &&
                  number(
                    "冗余专家数",
                    side.numRedundantExperts ?? 0,
                    (n) => patch({ numRedundantExperts: n }),
                    4096,
                    0,
                  )}
              </>
            )}
          </>
        )}
      </div>
      <label>
        本节点可见设备顺序 · ASCEND_RT_VISIBLE_DEVICES
        <input
          key={pool}
          placeholder="留空按连续编号放置，如 0,1,2,3"
          defaultValue={side.visibleDevices?.join(",") ?? ""}
          onChange={(e) => {
            const raw = e.target.value.trim().replaceAll(" ", "");
            const ids = parseDevices(raw);
            e.target.setCustomValidity(raw && !ids ? "请用逗号分隔不重复的设备编号。" : "");
            if (ids || !raw) patch({ visibleDevices: ids });
          }}
        />
      </label>
      <strong>精度与显存</strong>
      <div className="st-fields">
        <label>
          权重精度
          <select
            value={side.weightPrecision}
            onChange={(e) => patch({ weightPrecision: e.target.value as Plan["weightPrecision"] })}
          >
            {Object.entries(quant).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          激活 dtype
          <select
            value={side.activationDtype ?? ""}
            onChange={(e) =>
              patch({ activationDtype: (e.target.value as "bfloat16" | "float16") || undefined })
            }
          >
            <option value="">自动</option>
            <option>bfloat16</option>
            <option>float16</option>
          </select>
        </label>
        <label>
          KV Cache 精度
          <select
            value={side.kvCacheDtype}
            onChange={(e) => patch({ kvCacheDtype: e.target.value as Plan["kvCacheDtype"] })}
          >
            <option>auto</option>
            <option>int8</option>
            <option>mxfp8</option>
          </select>
        </label>
        {(report.indexerLayout || side.indexerKvDtype) && (
          <label>
            稀疏索引缓存
            <select
              value={side.indexerKvDtype ?? "auto"}
              onChange={(e) => patch({ indexerKvDtype: e.target.value === "int8" ? "int8" : undefined })}
            >
              <option value="auto">模型默认</option>
              <option value="int8">int8</option>
            </select>
          </label>
        )}
        {report.indexerLayout && report.indexerLayout.basis !== "unsupported" && (
          <div className="st-index-cache" role="status">
            <strong>
              独立索引层 {report.indexerLayout.owners} · 复用 {report.indexerLayout.reused} 层
            </strong>
            <span>
              {report.indexerLayout.basis === "unfiltered" ? "按无逐层过滤试算，" : ""}INT8 命中{" "}
              {report.indexerLayout.int8} 层。每个 token 共{" "}
              {report.indexerLayout.bytesPerToken.toLocaleString("en-US")} B 索引缓存
              {report.indexerLayout.savedPerToken > 0
                ? "，比 BF16 少 " + report.indexerLayout.savedPerToken.toLocaleString("en-US") + " B"
                : ""}
              。主 KV 精度单独设置。
            </span>
          </div>
        )}
        <label>
          权重排布 NZ
          <select
            value={side.weightNzMode ?? 1}
            onChange={(e) => patch({ weightNzMode: +e.target.value as 0 | 1 | 2 })}
          >
            <option value="1">1 · 按需</option>
            <option value="2">2 · 强制 NZ</option>
            <option value="0">0 · 关闭</option>
          </select>
        </label>
        {report.spec.layers.some((l) => l.attention.kind === "dsa" && l.attention.qLoraRank) &&
          (report.card.family === "A3" || report.card.family === "A2") && (
            <label>
              <input
                type="checkbox"
                checked={side.enableMlapo !== false}
                onChange={(e) => patch({ enableMlapo: e.target.checked })}
              />
              融合投影 MLAPO
              {report.weightAnatomy.sfaProjectionBytes ? (
                <small>本段副本 +{(report.weightAnatomy.sfaProjectionBytes / 2 ** 30).toFixed(2)} GiB</small>
              ) : null}
            </label>
          )}
        {number(
          "显存利用率",
          side.gpuMemoryUtilization,
          (n) => patch({ gpuMemoryUtilization: n }),
          0.99,
          0.1,
          0.0001,
        )}
        {number(
          "Block size",
          side.blockSize,
          (n) => patch({ blockSize: n || undefined, userSpecifiedBlockSize: n > 0 }),
          1024,
          16,
          1,
          true,
        )}
        {number(
          "HCCL 缓冲区 MiB",
          side.hcclBuffsizeMiB,
          (n) => patch({ hcclBuffsizeMiB: n || undefined }),
          65536,
          1,
          1,
          true,
        )}
      </div>
      <strong>调度与图模式</strong>
      <div className="st-fields">
        {number("最大序列长度", side.maxModelLen, (n) => patch({ maxModelLen: n }))}
        {number("max_num_batched_tokens", side.maxNumBatchedTokens, (n) => patch({ maxNumBatchedTokens: n }))}
        {number("max_num_seqs", side.maxNumSeqs, (n) => patch({ maxNumSeqs: n }), 65536)}
        <label>
          图模式
          <select
            value={side.cudagraphMode}
            onChange={(e) => patch({ cudagraphMode: e.target.value as Plan["cudagraphMode"] })}
          >
            {graphModes.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        {side.cudagraphMode !== "NONE" && (
          <>
            {number(
              "录图上限（token）",
              side.maxCudagraphCaptureSize,
              (n) => patch({ maxCudagraphCaptureSize: n || undefined }),
              1048576,
              1,
              1,
              true,
            )}
            <label>
              自定义录图尺寸
              <input
                key={pool}
                type="text"
                defaultValue={side.cudagraphCaptureSizes?.join(", ") ?? ""}
                placeholder="自动，例 1, 8, 32"
                onChange={(e) => {
                  const field = e.currentTarget;
                  const value = field.value.trim();
                  const list = value ? value.split(/[,，]/).map((x) => x.trim()) : [];
                  const valid = list.every((x) => /^\d+$/.test(x) && Number(x) >= 1 && Number(x) <= 1048576);
                  field.setCustomValidity(valid ? "" : "用逗号分隔 1 到 1048576 之间的整数。");
                  if (valid) patch({ cudagraphCaptureSizes: list.length ? list.map(Number) : undefined });
                }}
              />
            </label>
          </>
        )}
        <label>
          Model Runner V2
          <select
            value={String(side.useV2ModelRunner ?? "auto")}
            onChange={(e) =>
              patch({ useV2ModelRunner: e.target.value === "auto" ? undefined : e.target.value === "true" })
            }
          >
            <option value="auto">随规则版本</option>
            <option value="true">开启</option>
            <option value="false">关闭</option>
          </select>
        </label>
        {!draft.split && (
          <label>
            <input
              type="checkbox"
              checked={!!draft.autoMaxModelLen}
              onChange={(e) => edit({ ...draft, autoMaxModelLen: e.target.checked ? "auto" : undefined })}
            />
            启动时自动确定长度
          </label>
        )}
      </div>
      <strong>投机解码</strong>
      <div className="st-fields">
        <label>
          方法
          <select value={method} onChange={(e) => updateSpec(e.target.value, side.numSpecTokens || 1)}>
            {[...new Set([...methods, method])].map((k) => (
              <option key={k} value={k}>
                {k || "关闭"}
              </option>
            ))}
          </select>
        </label>
        {method && number("草稿步数", side.numSpecTokens ?? 1, (n) => updateSpec(method, n), 64)}
      </div>
      {(method || draft.draft) && (
        <div className="st-row">
          <label className="st-file mc-btn">
            <Upload />
            导入草稿模型 config.json
            <input
              type="file"
              className="sr-only"
              accept=".json,application/json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                busy(true);
                fail("");
                try {
                  const value = readDraft(await readJsonFile(file));
                  edit((prev) => ({ ...prev, draft: value }));
                } catch (err) {
                  fail(err instanceof Error ? err.message : "无法读取配置");
                } finally {
                  busy(false);
                }
              }}
            />
          </label>
          {draft.draft && (
            <button type="button" onClick={() => edit({ ...draft, draft: undefined })}>
              {draft.draft.displayName} · 移除
            </button>
          )}
        </div>
      )}
      {side.cudagraphMode !== "NONE" &&
        (report.graphCapture.error ? (
          <p role="alert">{report.graphCapture.error}</p>
        ) : (
          <p>
            目标模型预计录图 {report.graphCapture.count} 档，混合 {report.graphCapture.mixedTokens.length}{" "}
            档，独立解码 {report.graphCapture.decodeTokens.length} 档。
            {report.draftGather &&
              `空闲 DP 补跑时，MTP 词表聚合单份可能达到 ${(report.draftGather.gatherBytes / 2 ** 20).toFixed(1)} MiB。`}
          </p>
        ))}
      {!report.graphCapture.error &&
        report.card.family === "A3" &&
        report.inputSummary.mc2TokensCapacity !== null && (
          <p>
            普通 EP 的 MC2 上限为 {report.inputSummary.mc2TokensCapacity} token。按各 DP
            中最大的批次判断，超过时切到 AllToAll。融合路径另算。
          </p>
        )}
      {message && <p role="alert">{message}</p>}
      {!draft.split && (
        <>
          <strong>Roofline 分析假设</strong>
          <p>仅用于计算强度分析，不改变业务负载和启动命令。</p>
          <div className="st-fields">
            {number("Prefill tokens", draft.prefillTokens, (n) => edit({ ...draft, prefillTokens: n }))}
            {number(
              "Decode 批大小",
              draft.decodeBatchSize,
              (n) => edit({ ...draft, decodeBatchSize: n }),
              65536,
            )}
            {number("Decode 上下文", draft.decodeContextLen, (n) => edit({ ...draft, decodeContextLen: n }))}
          </div>
        </>
      )}
      <div className="st-sticky st-row">
        <span>
          <b data-verdict={preview.verdict}>{verdictText[preview.verdict]}</b>　{preview.cards} 卡 · 权重{" "}
          {fixed(mem.weight)} GiB · KV {fixed(mem.kv)} GiB / Rank
        </span>
        <button type="submit" className="mc-primary" disabled={reading}>
          <Check />
          应用参数
        </button>
      </div>
    </form>
  );
}
