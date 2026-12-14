import { readFileSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { pack, unpack } from "../../src/app/tools/studio/archive";
import { runExperiment } from "../../src/app/tools/studio/experiment";
import {
  benchmarkCommand,
  experimentForRun,
  readMeasurement,
  reconcile,
  scoreReplay,
} from "../../src/app/tools/studio/measurement";
import { defaultLoad } from "../../src/app/tools/studio/performance";
import { solve, starter } from "../../src/app/tools/studio/plan";
import { scaleNote } from "../../src/app/tools/studio/scaleNote";
import { runSizing } from "../../src/app/tools/studio/sizing";
import { shapeName } from "../../src/app/tools/studio/sizingPlan";
import { getCatalogModel } from "../../src/sim/modelspec/catalog";
import { bindCheckpoint, checkpoints, checkpointUrl } from "../../src/sim/modelspec/modelslim";
import { checkedStartupPool } from "../../src/sim/modelspec/startupCapacity";
import { parseAscendStartupLog } from "../../src/sim/modelspec/startupLogParser";
import { assessCapacity } from "../../src/sim/pareto/a3/capacitySweep";
import { describeExecution, type Execution } from "../../src/sim/pareto/a3/clockSupport";
import { maxTraceBytes, readRequestTrace } from "../../src/sim/pareto/a3/requestTrace";
import { assessScale, latencyWindow, scoreService } from "../../src/sim/pareto/a3/serviceWindow";
import {
  checkTransferSettings,
  readTransferProfile,
  type TransferProfile,
  type TransferSettings,
  transferData,
} from "../../src/sim/pareto/a3/transferProfile";

function readTrace(path: string) {
  if (statSync(path).size > maxTraceBytes) throw Error("请求轨迹文件超过 32 MiB");
  return readRequestTrace(readFileSync(path, "utf8"));
}

function readLink(path: string): TransferProfile {
  if (path === "memfabric-get" || path === "hccl-p2d") return path;
  if (statSync(path).size > 1024 * 1024) throw Error("传输曲线文件超过 1 MiB");
  return readTransferProfile(readFileSync(path, "utf8"));
}
function explainLink(profile: TransferProfile) {
  const { label, source, conditions } = transferData(profile);
  console.log(label, conditions);
  if (source) console.log("按相同字节量借用公开微基准，无本部署传输实测。", source);
  console.log("逐请求按总字节量插值，拒绝外推。倍速对照按比例改变整段传输时间。");
}

const usage = `pnpm -s perf:replay <工作台导出的 JSON> [--requests N | --jobs 请求轨迹.json | --bench 详细结果.json]
  [--paced] [--kv-sweep] [--conditional] [--kv-samples 采样上限] [--startup 启动日志] [--sweep] [--link-gibps 有效传输带宽] [--overhead-ms 固定交接耗时] [--link-profile memfabric-get|hccl-p2d|曲线.json] [--json]
  [--candidates] [--size [--layout-limit N] [--vary-concurrency]] [--prequeue] [--graph-padding] [--flashcomm1] [--fused-mc2 serial|overlap]
pnpm -s perf:replay --model qwen3.5-397b-a17b --list-weights [--json]
pnpm -s perf:replay --model qwen3.5-397b-a17b [--weights 40位提交号] [--plan]
pnpm -s perf:replay <方案文件> --command [--requests N]
--prequeue 提前提交一批。--graph-padding 按 MRv2 录图档位估算补齐行。--flashcomm1 和 --fused-mc2 仅用于相应 Qwen3.5 MoE 混部执行假设。\n这些选项不会改写启动命令。融合通信与计算分项用 serial 相加，或用 overlap 取较大者。\n--command 只生成压测命令，运行前请设置 BASE_URL、MODEL_ID 和 TOKENIZER。
--bench 按压测中的请求轨迹回放，未附同一部署标签的结果只能用于参考。
--candidates 使用相同的请求和总并发，对照当前配置与前 60 个静态候选。默认四轮，支持 --jobs 或 --paced。\n--size 在节点上限内比较布局。默认四轮固定长度闭环，最多 96 种。--requests 必须为总并发的整数倍。
--conditional 仅适用于混部诊断。容量下界不足时，假设启动成功回放；不允许绕过硬阻断。\n--kv-sweep 比较每个 DP 副本的可用 KV 块与多一个实例。--startup 用同一配置的启动日志收窄对照范围，不覆盖主预测。
--paced 按目标 QPS 等间隔发送。--sweep 固定整批请求，对比 0.5、1、2 倍跨池带宽。
普通回放省略请求数时按方案并发同时提交一轮。轨迹每条包含 arrivalMs、input 和 output。
--link-profile 按请求总字节数插值，禁止外推。本地文件为 [{"bytes":整数,"ms":正数},…]，耗时包含交接开销。与 --link-gibps、--overhead-ms 互斥。\n分池省略带宽和曲线时以目标 QPS 含预留所需的有效载荷带宽为假设。此值不代表实际网络。\n`;
const fmt = (n: number) => n.toFixed(2);
// Paired timings are browser-only scratch data for live re-scoring; never print them.
const omitTimings = (key: string, value: unknown) =>
  key === "profile" && (value as { timings?: unknown } | null)?.timings instanceof Float64Array
    ? undefined
    : value;
async function main() {
  const { values: v, positionals: p } = parseArgs({
    allowPositionals: true,
    options: {
      command: { type: "boolean" },
      bench: { type: "string" },
      model: { type: "string" },
      weights: { type: "string" },
      "list-weights": { type: "boolean" },
      plan: { type: "boolean" },
      requests: { type: "string" },
      jobs: { type: "string" },
      paced: { type: "boolean" },
      sweep: { type: "boolean" },
      size: { type: "boolean" },
      candidates: { type: "boolean" },
      "vary-concurrency": { type: "boolean" },
      "layout-limit": { type: "string" },
      "kv-sweep": { type: "boolean" },
      "kv-samples": { type: "string" },
      startup: { type: "string" },
      conditional: { type: "boolean" },
      prequeue: { type: "boolean" },
      "graph-padding": { type: "boolean" },
      flashcomm1: { type: "boolean" },
      "fused-mc2": { type: "string" },
      "link-profile": { type: "string" },
      "link-gibps": { type: "string" },
      "overhead-ms": { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (v.help || (!p.length && !v.model && !Object.keys(v).length)) {
    console.log(usage);
    return;
  }
  const base = v.model ? getCatalogModel(v.model) : undefined;
  if (v.model !== undefined && !base) throw Error("找不到模型 " + v.model);
  if (v["list-weights"]) {
    if (!base || p.length || Object.keys(v).some((k) => !["model", "list-weights", "json"].includes(k)))
      throw Error(usage);
    const items = checkpoints(base).map((e) => ({
      repo: e.repo,
      revision: e.revision,
      label: e.label,
      available: !e.duplicateKeys?.length,
      descriptionSha256: e.descriptionSha256,
      baseRevision: e.baseRevision,
      url: checkpointUrl(e),
    }));
    if (v.json) console.log(JSON.stringify(items, null, 2));
    else if (!items.length) console.log("没有已核对的公开量化权重。");
    else
      console.table(
        items.map(({ label, repo, revision, available }) => ({
          精度: label,
          仓库: repo,
          提交号: revision,
          状态: available ? "可绑定" : "存在同名张量，已隔离",
        })),
      );
    return;
  }
  if (v.weights !== undefined && !base) throw Error("--weights 需与 --model 配合使用，不能覆盖已有方案。");
  if (
    (v.paced && (v.jobs !== undefined || v.bench !== undefined)) ||
    (v.command && Object.keys(v).some((k) => !["model", "weights", "command", "requests"].includes(k))) ||
    [v.jobs, v.bench, v.requests].filter((x) => x !== undefined).length > 1
  )
    throw Error(usage);
  if (
    p.length !== Number(!v.model) ||
    (v.plan && Object.keys(v).some((k) => !["model", "weights", "plan"].includes(k)))
  )
    throw Error(usage);
  function load() {
    if (base) {
      const m = v.weights === undefined ? base : bindCheckpoint(base, v.weights);
      return { m, s: starter(m), w: defaultLoad, title: m.name };
    }
    return unpack(readFileSync(p[0]!, "utf8").replace(/^\uFEFF/, ""));
  }
  const config = load();
  if (v.plan) {
    console.log(pack(config, config.title));
    return;
  }
  if (v.command) {
    console.log(
      (await benchmarkCommand(config, v.requests === undefined ? undefined : Number(v.requests))).command,
    );
    return;
  }
  const network: TransferSettings = {
    ...(v["link-gibps"] !== undefined ? { payloadGiBps: Number(v["link-gibps"]) } : {}),
    ...(v["overhead-ms"] !== undefined ? { overheadMs: Number(v["overhead-ms"]) } : {}),
    ...(v["link-profile"] !== undefined ? { transferProfile: readLink(v["link-profile"]) } : {}),
  };
  checkTransferSettings(network);
  if (network.transferProfile !== undefined && !v.json) explainLink(network.transferProfile);
  if (v.candidates) {
    if (
      Object.keys(v).some(
        (k) =>
          ![
            "candidates",
            "model",
            "weights",
            "paced",
            "link-gibps",
            "link-profile",
            "overhead-ms",
            "requests",
            "json",
            "jobs",
          ].includes(k),
      )
    )
      throw Error("--candidates 仅支持固定部署搜索、统一传输条件及请求输入");
    const { runSearch } = await import("../../src/app/tools/studio/search");
    const { replayCandidates } = await import("../../src/app/tools/studio/candidateReplay");
    const { m, s, w } = config;
    const search = runSearch({ m, s, w, mode: "all", concurrent: w.concurrency, morePrecisions: false });
    const r = replayCandidates({
      configuration: config,
      rows: search.rows,
      ...network,
      ...(v.paced ? { arrival: "target" as const } : {}),
      ...(v.requests !== undefined ? { requests: Number(v.requests) } : {}),
      ...(v.jobs !== undefined ? { jobs: readTrace(v.jobs) } : {}),
    });
    if (v.json) {
      console.log(JSON.stringify({ search, ...r }, omitTimings, 2));
    } else {
      console.log(
        m.name,
        s.version,
        "固定总并发",
        w.concurrency,
        r.info.requests,
        "请求",
        r.info.arrival,
        w.percentile,
      );
      console.log(
        "候选总计",
        search.count,
        "已列",
        r.rows.length,
        "完成模拟",
        r.coverage,
        "所有情景通过",
        r.passing,
        "部分通过",
        r.conditional,
      );
      if (r.info.bands.length)
        console.log(
          r.info.inferred ? "按最大平均传输量反推链路下限和两倍值" : "指定统一净带宽",
          r.info.bands.map((v) => v.toFixed(6)).join(" / "),
          "GiB/s",
          "固定开销",
          r.info.overheadMs,
          "ms",
        );
      console.log(
        r.info.required === null
          ? "按到达时刻计入客户端等待。仅核对本批请求，不推断吞吐预留。"
          : "闭环要求达标 QPS ≥ " + fmt(r.info.required),
      );
      console.log("实验性回放，排序保持原静态搜索顺序。不可用作实测承诺。");
      for (const note of r.info.clockAssumptions) console.log("算子计价假设", note);
      for (const [i, link] of (r.info.bands.length ? r.info.bands : [null]).entries()) {
        if (link !== null) console.log("带宽", link, "GiB/s");
        console.table(
          [r.current, ...r.rows].map((t) => {
            const a = t.values[t.mode === "mixed" ? 0 : i];
            const label = { 候选: t.label, 精度: t.precision };
            if (!a) return { ...label, 说明: t.error };
            return {
              ...label,
              物理卡: t.error === null ? t.cards : undefined,
              "TTFT ms": fmt(a.score.firstMs),
              "TPOT ms": a.score.nextMs === null ? "—" : fmt(a.score.nextMs),
              "每卡 tok/s": fmt(a.outputPerCard),
              "达标 QPS": fmt(a.score.goodQps),
              通过: a.passes,
            };
          }),
        );
      }
    }
    return;
  }
  if (!v.size && v["vary-concurrency"]) throw Error("--vary-concurrency 仅适用于混部 --size");
  if (!v.size && v["layout-limit"] !== undefined) throw Error("--layout-limit 只与 --size 一起使用");
  if (
    v.size &&
    (v.conditional ||
      v.paced ||
      v.sweep ||
      v["kv-sweep"] ||
      v["kv-samples"] !== undefined ||
      v.startup !== undefined ||
      v.jobs !== undefined ||
      v.bench !== undefined)
  )
    throw Error("--size 使用固定并发的完整闭环负载，分池自动对照三档带宽");
  const bench = v.bench !== undefined ? readMeasurement(readFileSync(v.bench, "utf8")) : null;
  const audit = bench ? await reconcile(config, bench) : null;
  if (audit && !audit.canReplay)
    throw Error("无法按当前方案复测，请核对部署摘要、并发和请求时刻。" + audit.differences.join("、"));
  const fusedMc2 = v["fused-mc2"];
  if (fusedMc2 !== undefined && fusedMc2 !== "serial" && fusedMc2 !== "overlap")
    throw Error("--fused-mc2 只接受 serial 或 overlap");
  const execution: Execution = {
    ...(v.prequeue ? { prequeue: true } : {}),
    ...(v["graph-padding"] ? { graphPadding: true } : {}),
    ...(v.flashcomm1 ? { flashComm1: true } : {}),
    ...(fusedMc2 ? { fusedMc2 } : {}),
  };
  const common = {
    ...(Object.keys(execution).length ? { execution } : {}),
    ...(v.requests !== undefined ? { requests: Number(v.requests) } : {}),
    ...network,
  };
  if (v.size) {
    const report = runSizing({
      configuration: config,
      ...common,
      ...(v["vary-concurrency"] ? { varyConcurrency: true } : {}),
      ...(v["layout-limit"] !== undefined ? { maxLayouts: Number(v["layout-limit"]) } : {}),
    });
    if (v.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    const { info, result: t } = report;
    console.log(
      info.model,
      info.version,
      info.precision,
      "总并发",
      info.workload.concurrency,
      "请求数",
      info.requests,
      "含预留目标",
      fmt(t.required),
      "QPS",
      info.workload.percentile,
    );
    console.log(info.warning);
    for (const note of info.clockAssumptions) console.log("算子计价假设", note);
    console.log("已比对", t.rows.length + "/" + t.total, "种布局，满足模拟目标", t.passed, "种");
    if (!t.complete) console.log("仅对已采样布局排序，未验证其他组合。");
    if (!t.chosen) {
      if (!t.total) console.log("节点预算无法容纳一个完整布局。");
      else if (t.fastest)
        console.log(
          "时延合格时最高达标 QPS",
          fmt(t.fastest.score.goodQps),
          "仍缺",
          fmt(t.required - t.fastest.score.goodQps),
        );
      else console.log("已测布局均未满足时延和有效请求要求。");
    }
    if (t.mode === "pd") {
      if (t.assumed)
        console.log("由目标速率反推的带宽仅为连续传输的下限，有限请求还需等待首批预填充与末批解码。");
      for (const b of t.bands)
        console.log("净带宽", fmt(b.payloadGiBps), "GiB/s", b.chosen ? shapeName(b.chosen) : "无达标布局");
      console.log("三档带宽均符合", t.allLinks ? shapeName(t.allLinks) : "无");
    } else {
      console.log("混部执行假设", describeExecution(t.execution));
      if (t.alternative) {
        const alt = t.alternative;
        console.log("另试均分客户端，单副本并发覆盖", alt.rows.length + "/" + alt.total);
        const c = alt.chosen;
        if (c)
          console.log(
            "可选",
            c.instances,
            "副本",
            c.cards,
            "物理卡，每副本并发",
            c.perInstance,
            "总并发",
            c.concurrency,
            "达标 QPS",
            fmt(c.score.goodQps),
          );
        else console.log("所试并发档无满足条件的均分布局");
      }
      console.log("KV 区间内调度一致且满足目标", t.kvStableChoice ? shapeName(t.kvStableChoice) : "未确认");
    }
    if (!report.historical && report.observed.length) {
      console.log("历史单副本换算 · 同型号、同精度、同输入输出长度，假设每副本保持原并发且线性扩展");
      for (const { value: x, differences, unknown } of report.observed) {
        console.log(
          x.series,
          "每副本并发",
          x.concurrency,
          "时延",
          x.status,
          "联合达标 QPS",
          x.lowQps.toFixed(4),
          "至",
          x.highQps.toFixed(4),
          "固定总并发速率",
          x.fixed?.rate ?? "无法均分",
          "仅按总吞吐",
          x.nominal?.cards ?? "无",
          "卡",
          x.conservative
            ? `按下界 ${x.conservative.cards} 卡 / ${x.conservative.nodes} 节点 · 总并发 ${x.conservative.totalConcurrency}${x.conservative.withinBudget ? "" : " · 超出节点上限"}`
            : "下界无法确认规模",
        );
        console.log(
          "差异",
          differences.map((d) => d.field).join("、") || "无已知差异",
          "未核对",
          unknown.join("、"),
        );
      }
    }
    const h = report.historical;
    if (h) {
      for (const [name, ref] of [
        ["固定并发", h.fixed],
        ["调整并发", h.flexible],
      ] as const) {
        if (!ref) continue;
        console.log(name, ref.conflict ? "与历史曲线不符，需复核" : "历史对照", h.source);
        for (const x of ref.trials) {
          const v = x.reference?.value;
          if (!v) console.log("单副本并发", x.clients, "缺少同档或相邻实测，不做外推");
          else
            console.log(
              "单副本并发",
              x.clients,
              x.reference?.kind === "measured" ? "历史实测" : "历史插值",
              "TTFT ms",
              fmt(v.first),
              "TPOT ms",
              fmt(v.next),
              "tok/s",
              fmt(v.rate),
            );
        }
        if (ref.linearQps !== null)
          console.log("两版较低吞吐线性扩展约", fmt(ref.linearQps), "总 QPS，摘要无法核实同时达标率");
      }
      if (h.differences.length) console.log("参数差异", h.differences.join("、"));
      if (h.best)
        console.log(
          "仅按两版都满足时延的实测档线性扩展",
          h.best.activeCards,
          "物理卡，每副本并发",
          h.best.concurrency,
        );
      if (h.joint)
        console.log(
          "按两版请求等分、线性分位数估计达标速率下界",
          h.joint.cards,
          "物理卡，每副本并发",
          h.joint.concurrency,
        );
    }
    console.log("耗时余量只测试调度不变、全链路耗时等比例变化。负数表示需缩短时长。");
    if (t.mode === "mixed" && t.alternative?.chosen) {
      const c = t.alternative.chosen;
      console.log(
        "调整并发后候选的耗时余量",
        fmt((c.margin.factor - 1) * 100) + "%，限制项",
        c.margin.binding,
      );
    }
    console.table(
      t.rows.map((x) => ({
        布局: shapeName(x),
        节点: x.nodes,
        物理卡: x.cards,
        "TTFT ms": fmt(x.score.firstMs),
        "TPOT ms": x.score.nextMs === null ? "—" : fmt(x.score.nextMs),
        "每卡 tok/s": fmt(x.outputPerCard),
        "达标 QPS": fmt(x.score.goodQps),
        耗时余量: fmt((x.margin.factor - 1) * 100) + "%",
        限制项: x.margin.binding,
        模拟通过: x.fits,
        最少用卡: x === t.chosen ? "✓" : "",
      })),
    );
    return;
  }
  const r = runExperiment({
    ...common,
    ...(bench ? experimentForRun(config, bench) : { configuration: config }),
    ...(v.paced ? { arrival: "target" as const } : {}),
    ...(v.sweep ? { sweep: true } : {}),
    ...(v["kv-sweep"] ? { kvSweep: true } : {}),
    ...(v["kv-samples"] !== undefined ? { kvSamples: Number(v["kv-samples"]) } : {}),
    ...(v.conditional ? { conditional: true } : {}),
    ...(v.startup !== undefined
      ? {
          startup: checkedStartupPool(
            parseAscendStartupLog(readFileSync(v.startup, "utf8")),
            solve(config.m, config.s, config.w.isolated).plans[0]!,
          ),
        }
      : {}),
    ...(v.jobs !== undefined ? { jobs: readTrace(v.jobs) } : {}),
  });
  const comparison =
    bench && audit
      ? {
          ...audit,
          ttftMs: bench.ttftMs,
          tpotMs: bench.tpotMs,
          outputTps: bench.outputTps,
          signedErrorPct: scoreReplay(bench, r),
        }
      : null;
  const impact =
    r.mode === "mixed" && r.capacity ? assessCapacity(r.capacity, config.w, r.info.arrival) : null;
  const scale = r.mode === "pd" ? assessScale(r.result.sensitivity, config.w, r.info.arrival) : null;
  const service =
    r.mode === "mixed"
      ? scoreService(latencyWindow(r.result, r.info.arrival !== "burst"), config.w)
      : scale!.groups.find((x) => x.ratio === 1)!.scenarios[0]!.score;
  if (v.json) {
    // Paired timings are browser-only scratch data. The full request lists
    // are already present for the simulated link and its two alternatives.
    const report = {
      ...r,
      service,
      scale,
      ...(impact ? { impact } : {}),
      ...(comparison ? { comparison } : {}),
    };
    console.log(JSON.stringify(report, omitTimings, 2));
    return;
  }
  const { info } = r;
  console.log(
    info.model,
    info.version,
    info.weight,
    info.cards + " 物理卡",
    info.nodes + " 节点",
    info.requests + " 请求",
    "C" + info.clientConcurrency,
  );
  if (info.weightRevision)
    console.log(
      info.weightSource === "modelscope" ? "已核对量化元数据" : "本地声明的权重版本",
      info.weightRevision,
    );
  if (info.execution) console.log("混部执行假设", describeExecution(info.execution));
  if (r.mode === "mixed" && r.result.critical.graph) {
    const g = r.result.critical.graph;
    console.log(
      "最慢副本 · 关键路径补齐",
      g.paddedSteps,
      "步",
      g.extraRows,
      "行 · 形状未决",
      g.unknown,
      "步",
    );
  }
  console.log(info.warning);
  if (r.mode === "pd") {
    console.log(
      r.result.assumptions.curve
        ? "按曲线折算的等效带宽"
        : r.assumedLink
          ? "按目标折算的假设带宽"
          : "指定有效带宽",
      fmt(r.result.assumptions.payloadGiBps),
      "GiB/s",
      r.result.logical ? "按逻辑载荷" : "按整页冷传输",
      "共享链路串行，D 端按请求终长预留。",
    );
  }
  if (r.mode === "pd" && r.minimumGiBps === null)
    console.log("跨池固定开销占满目标传输预算，单独提高带宽无法满足目标。");
  const rows = r.mode === "mixed" ? [r.result] : [r.result.current, ...r.result.variants];
  console.table(
    rows.map((x) => {
      const t = info.arrival === "burst" ? x.ttftMs : latencyWindow(x, true).ttftMs;
      return {
        部署: "P" in x ? x.P + "P" + x.D + "D" : x.instances + " 实例",
        节点: "layout" in x ? x.layout.totalNodes : info.nodes,
        预算内: "withinBudget" in x ? x.withinBudget : info.nodes <= config.w.budget,
        "TTFT P50 / P95 ms": fmt(t.p50) + " / " + fmt(t.p95),
        ...(info.arrival === "burst"
          ? {}
          : { "服务端 TTFT P50 / P95 ms": fmt(x.ttftMs.p50) + " / " + fmt(x.ttftMs.p95) }),
        "TPOT P50 / P95 ms": x.tpotMs ? fmt(x.tpotMs.p50) + " / " + fmt(x.tpotMs.p95) : "—",
        "输出 tok/s": fmt(x.outputPerSecond),
        "每物理卡 tok/s": fmt(x.outputPerCard),
      };
    }),
  );
  console.log(
    "同时满足两项时延",
    service.pass + "/" + service.total,
    fmt(service.goodQps),
    "QPS",
    info.arrival === "burst" ? "从实际发送起算" : "从计划到达起算，含客户端等待",
  );
  if (r.mode === "mixed" && r.capacity && impact) {
    const c = r.capacity;
    console.log(
      c.basis === "plan" ? "按显存区间" : "按启动日志，仅核对容量，需同一部署",
      c.perDp ? c.perDp.map((n, i) => `DP${i} ${n} 块`).join("、") : c.low + "–" + c.high + " 块/DP",
      "满长最少",
      c.minimum,
      "已覆盖",
      impact.covered,
      "个可启动块数",
    );
    if (c.observedDp !== undefined) console.log(`只有 DP${c.observedDp} 的记录，其他副本按相同容量回放。`);
    if (c.startupRisk) console.log("较低容量时放不下一条满长请求。");
    if (!impact.complete)
      console.log("仍有未验证区间", c.missing.map((r) => r.low + "–" + r.high).join("、"));
    if (impact.changes) console.log("扩副本结论随 KV 容量变化。");
    console.table(
      impact.scenarios.flatMap((x) =>
        [x.main, x.more].flatMap((r) =>
          r
            ? [
                {
                  KV: x.low === x.high ? String(x.low) : x.low + "–" + x.high,
                  实例: r.instances,
                  节点: r.nodes,
                  物理卡: r.cards,
                  抢占: r.preemptions,
                  "TTFT ms": fmt(r.score.firstMs),
                  "TPOT ms": r.score.nextMs === null ? "—" : fmt(r.score.nextMs),
                  "每卡 tok/s": fmt(r.outputPerCard),
                  "达标 QPS": fmt(r.score.goodQps),
                  预算内: r.withinBudget,
                  满足目标: r.fits,
                },
              ]
            : [],
        ),
      ),
    );
  }
  if (scale) {
    for (const bin of scale.groups) console.log(bin.ratio + "× 带宽", scaleNote(bin));
    if (scale.agreement === "changes") console.log("扩容方向随带宽变化，先核实链路净带宽。");
  }
  if (r.mode === "pd" && v.sweep) {
    console.table(
      r.result.sensitivity.flatMap((x) =>
        x.scenarios.map((t, i) => ({
          "带宽 GiB/s": fmt(x.payloadGiBps),
          部署: t.P + "P" + t.D + "D",
          预算内: t.withinBudget,
          "达标 QPS": fmt(scale!.groups.find((g) => g.ratio === x.ratio)!.scenarios[i]!.score.goodQps),
          "TTFT P95 ms": fmt(t.profile.ttftMs.p95),
          "TPOT P95 ms": t.tpotMs ? fmt(t.tpotMs.p95) : "—",
          "链路占用 %": fmt(100 * t.linkBusyFraction),
          "输出 tok/s": fmt(t.outputPerSecond),
          "对同带宽原案 %": fmt(100 * (t.outputPerSecond / x.scenarios[0]!.outputPerSecond - 1)),
        })),
      ),
    );
  }
  if (comparison) {
    console.log(
      "本轮实测",
      comparison.differences.join("、") || "方案标签和负载一致，实际服务环境仍需核对。",
    );
    console.log("同时达标", comparison.good.pass + "/" + bench!.n, fmt(comparison.good.qps), "req/s");
    console.log(
      "按实测请求到达时刻回放的偏差 %，正值表示高估。原始吞吐含客户端计时，模拟窗口从首次到达算起。",
      comparison.signedErrorPct,
    );
  }
  if (r.mode === "mixed")
    console.log(
      "各实例累计耗时（ms）",
      Object.entries(r.result.basisMs)
        .map(([key, ms]) => key + "=" + fmt(ms))
        .join(" "),
    );
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
