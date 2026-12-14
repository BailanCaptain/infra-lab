import { inferEffectiveSpeculativeMethod } from "../../../sim/doctor/cliParser";
import { defaultSpeculativeMethod } from "../../../sim/modelspec/draftWeights";
import type { PoolDeployInput } from "../../../sim/modelspec/pdDeployCalculator";
import { allocation, fixed, matchesQuant, originLabel, quant, verdictText } from "./plan";
import type { Snapshot } from "./Review";

const yes = (x?: boolean) => (x ? "开" : "关");
const percent = (x: number) => Number((x * 100).toFixed(2)) + "%";
const auto = "自动";
type Fields = Record<string, string | number | undefined>;
interface Section {
  title: string;
  fields: Fields;
}
function instance(snapshot: Snapshot, side: PoolDeployInput, index: number): Fields {
  const { s, m, out } = snapshot;
  const report = out.plans[index]!;
  const mem = allocation(report);
  const spec = side.speculativeConfig;
  const proposer = spec
    ? inferEffectiveSpeculativeMethod(spec)
    : side.numSpecTokens
      ? defaultSpeculativeMethod(m.spec)
      : "";
  return {
    硬件: report.card.shortName,
    "TP / DP / PP": [side.tpSize, side.dpSize, side.ppSize].join(" / "),
    "PCP / DCP / 节点内 DP": [side.pcpSize, side.dcpSize, side.dpLocalSize ?? auto].join(" / "),
    设备顺序: side.visibleDevices?.join(", ") ?? auto,
    权重精度: quant[side.weightPrecision],
    逐模块折算: yes(matchesQuant(m, side)),
    索引缓存: side.indexerKvDtype ?? auto,
    "激活 / KV": (side.activationDtype ?? auto) + " / " + side.kvCacheDtype,
    "权重排布 NZ": side.weightNzMode ?? 1,
    "融合投影 MLAPO": yes(side.enableMlapo !== false),
    可见总显存: side.totalDeviceGiB === undefined ? "按标称" : side.totalDeviceGiB + " GiB",
    显存利用率: percent(side.gpuMemoryUtilization),
    "常驻权重 · GiB": fixed(mem.weight),
    "运行时 · GiB": fixed(mem.runtime),
    "KV 池 · GiB": fixed(mem.kv),
    "超预算 · GiB": mem.over > 0 ? fixed(mem.over) : undefined,
    满长并发范围: report.fourQuestions.q2Capacity.maxConcurrencyRange.map(fixed).join(" – "),
    "EP / 共享专家 DP": yes(side.enableEp) + " / " + yes(side.enableSharedExpertDp),
    "EPLB / 冗余专家":
      (side.dynamicEplb ? "动态" : yes(side.enableEplb)) + " / " + (side.numRedundantExperts ?? 0),
    最大序列长度: (!s.split && s.autoMaxModelLen) || side.maxModelLen,
    "每步 token 预算": side.maxNumBatchedTokens,
    序列数上限: side.maxNumSeqs,
    "KV 块大小": side.blockSize ?? auto,
    "HCCL 缓冲 · MiB": side.hcclBuffsizeMiB ?? auto,
    图模式: side.cudagraphMode,
    录图上限: side.maxCudagraphCaptureSize ?? "自动",
    录图尺寸: side.cudagraphCaptureSizes?.join("、") ?? "自动",
    "Model Runner V2": side.useV2ModelRunner === undefined ? auto : yes(side.useV2ModelRunner),
    投机解码: proposer ? proposer + " × " + (side.numSpecTokens ?? auto) : "关",
  };
}
function describe(snapshot: Snapshot): Section[] {
  const { m, s, w, out } = snapshot;
  return [
    {
      title: "服务与资源",
      fields: {
        模型: m.name,
        模型仓库: m.origin.repo,
        结构来源: originLabel[m.origin.kind],
        结构提交: m.origin.revision,
        "模型层数 / 隐藏维度": m.spec.numLayers + " / " + m.spec.hidden,
        量化权重: m.quant?.repo,
        权重提交: m.quant?.revision,
        量化描述: m.source.quantPrecisionMap?.mappedModuleCount,
        草稿模型: s.draft?.displayName,
        "vLLM-Ascend": s.version,
        部署模式: s.split ? `${s.instanceCount}P + ${s.decode.instanceCount}D` : `混部 × ${s.instanceCount}`,
        节点: out.nodes,
        物理卡: out.cards,
        Rank: out.ranks,
        静态检查: verdictText[out.verdict],
      },
    },
    {
      title: "负载与目标",
      fields: {
        请求长度: `${w.input} → ${w.output}`,
        "目标 QPS": w.qps,
        服务总并发: w.concurrency,
        "TTFT / TPOT": `${w.percentile} · ${w.first} / ${w.next} ms`,
        吞吐预留: w.reserve + "%",
        节点上限: w.budget,
        副本独占节点: s.split ? undefined : yes(w.isolated),
      },
    },
    { title: "混部 / Prefill", fields: instance(snapshot, s, 0) },
    { title: "Decode", fields: s.split ? instance(snapshot, s.decode, 1) : {} },
    {
      title: "跨池传输",
      fields: s.split
        ? {
            连接器: s.connector,
            "P 实例在途 tokens": s.inflight,
            "在途占用 · GiB": fixed(out.pd!.kvHandoffAccounting.prefillHeldWindowGiB),
          }
        : {},
    },
    {
      title: "Roofline 假设",
      fields: s.split
        ? {}
        : {
            "Prefill tokens": s.prefillTokens,
            "Decode 批大小": s.decodeBatchSize,
            "Decode 上下文": s.decodeContextLen,
          },
    },
  ];
}
export function compareSnapshots(base: Snapshot, current: Snapshot) {
  const a = describe(base),
    b = describe(current);
  // Show different attachments even when the filenames, names or counts agree.
  const attachments = [
    ["结构配置", base.m.source.compactConfigJson, current.m.source.compactConfigJson],
    [
      "模块精度分布",
      base.m.quant?.kind === "modelscope" ? base.m.quant.descriptionSha256 : base.m.quant?.modules,
      current.m.quant?.kind === "modelscope" ? current.m.quant.descriptionSha256 : current.m.quant?.modules,
    ],
    ["草稿配置", base.s.draft?.compactConfigJson, current.s.draft?.compactConfigJson],
    ["投机参数", JSON.stringify(base.s.speculativeConfig), JSON.stringify(current.s.speculativeConfig)],
    [
      "Decode 投机参数",
      base.s.split ? JSON.stringify(base.s.decode.speculativeConfig) : undefined,
      current.s.split ? JSON.stringify(current.s.decode.speculativeConfig) : undefined,
    ],
  ] as const;
  for (const [name, left, right] of attachments) {
    if (left !== right && left && right) {
      a[0]!.fields[name] = "基准配置";
      b[0]!.fields[name] = "内容不同";
    }
  }
  return a.map(({ title, fields }, i) => {
    const after = b[i]!.fields;
    const keys = [...new Set([...Object.keys(fields), ...Object.keys(after)])];
    const rows = keys
      .filter((k) => fields[k] !== undefined || after[k] !== undefined)
      .map((key) => ({
        key,
        before: fields[key] ?? "—",
        after: after[key] ?? "—",
        changed: fields[key] !== after[key],
      }));
    return { title, rows };
  });
}
