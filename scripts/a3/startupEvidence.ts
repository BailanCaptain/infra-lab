import { evaluateDeployPlan } from "../../src/sim/modelspec/deployCalculator";
import { draftGatherPressure } from "../../src/sim/modelspec/runtimePressure";
import { startupPool } from "../../src/sim/modelspec/startupCapacity";
import { checkStartupSettings } from "../../src/sim/modelspec/startupIdentity";
import { loggedDeviceTotal, parseAscendStartupLog } from "../../src/sim/modelspec/startupLogParser";
import { shiftStartupBlocks } from "../../src/sim/modelspec/startupTransfer";
import {
  CALIBRATION_CONFIGS,
  getHistoricalModelslimFixture,
} from "../../src/sim/pareto/a3/calibrationFixtures";
import { profileEvidence } from "../../src/sim/pareto/a3/publishedReports";
import { HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB } from "../../src/sim/rules/hcclAccounting";
import type { MeasuredHistoricalVersion } from "../../src/sim/rules/types";
import { resolveHistoricalReplayVersion } from "../../src/sim/rules/versionNormalization";
import { archive, checkPilot } from "./labReports";

const HISTORICAL_MEASURED_VERSION: MeasuredHistoricalVersion = "v0.30.0";

function check(ok: unknown, where: string): asserts ok {
  if (!ok) throw Error("GLM-5.2 启动证据不符 · " + where);
}

const [attempts, rejected] = [
  {
    url: "https://github.com/yanceng305-collab/vllm-ascend-model-performance-control/releases/download/glm52-od-profile-16k-20260902-173728/final-evidence-20260902-173728.tar.gz",
    bytes: 182281,
    sha256: "881d372520d0bbc863a109162404b063d3cc95da60d0bf6ecdfb52d67cf75266",
  },
  {
    url: "https://github.com/yanceng305-collab/vllm-ascend-model-performance-control/releases/download/glm52-od-profile-16k-20260902-144217/evidence-20260902-144217.tar.gz",
    bytes: 26896,
    sha256: "3d41a2254317bc887787ee7969d121558309229a2034c0bd05150bfc81500f63",
  },
] as const;

export const earlier16k = {
  source: attempts,
  input: 16384,
  output: 1024,
  requests: 256,
  concurrency: 64,
  seconds: 2105.75,
  ttftMs: 380602.4,
  tpotMs: 85.52,
  outputTps: 124.49,
  perDp: [824, 823],
} as const;

// For failed runs, raw counts describe the allocator *before* capture
// or load failure. They never enter the benchmark corpus or service prior.
const launches = [
  { id: "initial", usage: 0.95, cap: 192, draft: 3, stage: "kv", raw: null },
  { id: "001", usage: 0.98, cap: 192, draft: 3, stage: "capture", raw: [703, 703] },
  { id: "002", usage: 0.97, cap: 96, draft: 3, stage: "load", raw: [648, 648] },
  { id: "002R", usage: 0.97, cap: 96, draft: 3, stage: "load", raw: [648, 648] },
  { id: "003", usage: 0.97, cap: 96, draft: 0, stage: "passed", raw: earlier16k.perDp.map((n) => n + 1) },
] as const;
type Launch = (typeof launches)[number];

export const studyRevision = "e97ca3547016645d3d38d6d770f81c6e13d332d8";
const checkedModel = getHistoricalModelslimFixture("glm-5.2", { revision: studyRevision });

export function startupPlan(draft: 0 | 3, usage: number, cap = 96, mapped = false, length = 70000) {
  return evaluateDeployPlan({
    model: mapped ? checkedModel.spec : CALIBRATION_CONFIGS["GLM-5.2"],
    ...(mapped ? { quantPrecisionMap: checkedModel.quantPrecisionMap } : {}),
    maxCudagraphCaptureSize: cap,
    cardId: "a3-die64g",
    version: resolveHistoricalReplayVersion(HISTORICAL_MEASURED_VERSION),
    weightPrecision: "w8a8_dynamic",
    tpSize: 8,
    dpSize: 2,
    enableEp: true,
    enableEplb: false,
    maxModelLen: length,
    maxNumSeqs: 48,
    maxNumBatchedTokens: 4096,
    cudagraphMode: "FULL_DECODE_ONLY",
    enforceEager: false,
    gpuMemoryUtilization: usage,
    totalDeviceGiB: 61.27,
    kvCacheDtype: "auto",
    numSpecTokens: draft,
    ...(draft ? { speculativeConfig: { method: "mtp", num_speculative_tokens: 3 } } : {}),
  });
}

const visibleGiB = [61.27 - 0.005, 61.28 + 0.005] as const;
export function projectedPools(bytesPerBlock: number) {
  // No later pilot throughput, concurrency log or timing in this calculation.
  return earlier16k.perDp.map((blocks) =>
    shiftStartupBlocks({ blocks, bytesPerBlock, from: 0.97, to: 0.95, visibleGiB }),
  );
}
export function startupStudy() {
  const q = startupPlan(0, 0.97).fourQuestions.q2Capacity;
  const mtp = startupPlan(3, 0.98).fourQuestions.q2Capacity;
  const m = mtp.kvBytesPerBlock;
  const band = projectedPools(q.kvBytesPerBlock);
  const read = startupPool(
    parseAscendStartupLog(profileEvidence.pilot.capacity),
    67000,
    Math.ceil(67000 / 128),
  );
  check(read.kind === "bounded", "后续 DP0 满长区间");
  const saved = band[0]!;
  const shift = (blocks: number, from: number, to: number) =>
    shiftStartupBlocks({ blocks, from, to, visibleGiB, bytesPerBlock: m });
  const rows = launches.map((run) => {
    const r = startupPlan(run.draft, run.usage, run.cap);
    const mapped = startupPlan(run.draft, run.usage, run.cap, true);
    // Historical A3 GLM-5.2 runs executed on MRv1; active v0.34.0 plans exclude MRv1 DP-padding draftGather.
    const historicalDraftGather =
      run.draft > 0 ? draftGatherPressure(mapped.spec, 4096, 48, 8, run.draft) : undefined;
    const stage = (i: number) => mapped.stages[i]!.pointEstimateBytes / 2 ** 30;
    const c = r.fourQuestions.q2Capacity;
    const actual = run.raw ? Math.min(...run.raw) - 1 : null;
    return {
      ...run,
      planned: c.usableBlocksPoint,
      actual,
      relative: actual === null ? null : 100 * (c.usableBlocksPoint / actual - 1),
      weightGiB: r.stages[2].pointEstimateBytes / 2 ** 30,
      loadedGiB: run.draft ? 49.9988 : 48.3131,
      mapped: {
        planned: mapped.fourQuestions.q2Capacity.usableBlocksPoint,
        rawGiB: stage(5),
        weights: stage(2),
        activation: stage(3),
        nonTorch: stage(4),
        graphs: mapped.graphCapture.count,
        graphGiB: stage(6) - HCCL_PROFILE_RUN_UNDERESTIMATION_BUFFER_MIB / 1024,
        allocationMiB: historicalDraftGather?.largeAllocationMiB ?? null,
        capacity: mapped.fourQuestions.q2Capacity.oomStatus,
        headroom: mapped.headroomStatus,
        errorPct:
          actual === null ? null : 100 * (mapped.fourQuestions.q2Capacity.usableBlocksPoint / actual - 1),
      },
    };
  });
  return {
    rows,
    mappedPilot: startupPlan(0, 0.95, 96, true, 67000).fourQuestions.q2Capacity.usableBlocksPoint,
    bytesPerBlock: q.kvBytesPerBlock,
    draftBytesPerBlock: m,
    needed: (mtp.blocksPerMaxSeq * m) / 2 ** 30,
    band,
    read,
    compatible: read.low <= saved.low && saved.high <= read.high,
    // Initial launch printed recommended lengths (69504,69632), i.e. raw
    // block counts 543/544. This is a reverse check, not a future test.
    reverse: shift(703, 0.98, 0.95),
    changedCapture: shift(648, 0.97, 0.98),
  };
}

function validateAttempt(raw: string, run: Launch) {
  const report = parseAscendStartupLog(raw);
  const plan = startupPlan(run.draft, run.usage, run.cap, true);
  const q = plan.fourQuestions.q2Capacity;
  checkStartupSettings(report, plan.inputSummary);
  const first = report.launchSettings?.find((v) => v.tensor_parallel_size !== undefined);
  check(
    first?.max_model_len === 70000 &&
      first.data_parallel_size === 2 &&
      first.enable_expert_parallel &&
      first.gpu_memory_utilization === run.usage &&
      (first.num_speculative_tokens ?? 0) === run.draft &&
      first.max_num_batched_tokens === 4096 &&
      first.max_num_seqs === 48 &&
      first.enforce_eager !== true &&
      raw.includes("'max_cudagraph_capture_size': " + run.cap + ",") &&
      raw.includes("GLM-5.2-w8a8"),
    run.id + " 参数",
  );
  check(
    q.blocksPerMaxSeq === 547 &&
      report.rankSnapshots.length === 16 &&
      new Set(report.rankSnapshots.map((r) => r.dpRank + "/" + r.tpRank)).size === 16,
    run.id + " ranks",
  );
  check(
    report.rankSnapshots.every((r) => r.weightsGiB === (run.draft ? 49.9988 : 48.3131)),
    run.id + " 权重",
  );
  const ready = raw.indexOf("Application startup complete.");
  const oom = raw.indexOf("NPU out of memory");
  const observed = startupPool(report, 70000, q.blocksPerMaxSeq, 2);
  if (run.stage === "kv") {
    check(
      ready < 0 &&
        oom < 0 &&
        report.detectedErrors.length === 2 &&
        report.detectedErrors.some((e) => e.includes("69504")) &&
        report.detectedErrors.some((e) => e.includes("69632")) &&
        observed.kind === "conflict" &&
        raw.includes(
          "(" + Number(((547 * q.kvBytesPerBlock) / 2 ** 30).toFixed(2)) + " GiB KV cache is needed",
        ),
      "初次 KV 拒绝",
    );
    return;
  }
  // Isolate allocator rows *only* for a forensic check on failed starts.
  // No caller may use those rows as a successful serving result.
  const captures = Array.from(
    raw.matchAll(/Capturing CUDA graphs \(decode, FULL\).{0,128}?\d+\/(\d+)/g),
    (m) => Number(m[1]),
  );
  check(captures.length > 0 && captures.every((n) => n === plan.graphCapture.count), run.id + " 录图尺寸数");
  const scoped = raw
    .split("\n")
    .filter((x) => /EngineCore_DP\d+ pid=\d+/.test(x) && /KV cache size:|Maximum concurrency for/.test(x));
  const before = startupPool(parseAscendStartupLog(scoped.join("\n")), 70000, q.blocksPerMaxSeq, 2);
  check(
    before.kind === "bounded" &&
      before.basis === "both" &&
      before.perDp?.every((n, i) => n + 1 === run.raw[i]),
    run.id + " 分配块",
  );
  if (run.stage === "passed") {
    check(
      ready >= 0 &&
        oom < 0 &&
        observed.kind === "bounded" &&
        observed.perDp?.join() === earlier16k.perDp.join() &&
        report.maxConcurrency === 1.51 &&
        raw.includes("'enable_prefix_caching': False") &&
        raw.includes("'async_scheduling': True") &&
        raw.includes("'multistream_overlap_shared_expert': True"),
      "003 启动",
    );
  } else {
    check(oom >= 0 && observed.kind === "conflict", run.id + " OOM 隔离");
    if (run.stage === "capture") {
      check(
        ready < 0 &&
          raw.slice(0, oom).includes("Capturing CUDA graphs (decode, FULL)") &&
          report.allocationFailures?.some((x) => x.kind === "capture" && x.requestMiB === 18),
        "图捕获失败",
      );
      return;
    }
    const historicalDraftGather =
      run.draft > 0 ? draftGatherPressure(plan.spec, 4096, 48, 8, run.draft) : undefined;
    check(
      ready >= 0 &&
        oom > ready &&
        raw.includes("vector core execution is abnormal") &&
        report.allocationFailures?.some(
          (x) =>
            x.kind === "draft-gather" &&
            x.requestMiB === 304 &&
            x.requestMiB === historicalDraftGather?.largeAllocationMiB,
        ),
      run.id + " 负载失败",
    );
  }
  const total = loggedDeviceTotal(report);
  check(
    total && "value" in total && total.value === 61.27 && "upper" in total && total.upper === 61.28,
    run.id + " HBM",
  );
  for (const rank of report.rankSnapshots) {
    check(
      rank.torchPeakIncreaseGiB !== null && rank.nonTorchIncreaseGiB !== null && rank.aclGraphGiB !== null,
      run.id + " 分项",
    );
    const within = (v: number, low: number, high: number) => v >= low && v <= high;
    check(
      run.draft
        ? within(rank.torchPeakIncreaseGiB, 0.43, 0.46) &&
            rank.nonTorchIncreaseGiB === 1.5 &&
            within(rank.aclGraphGiB, 0.57, 0.59)
        : rank.torchPeakIncreaseGiB === 0.26 &&
            within(rank.nonTorchIncreaseGiB, 1.48, 1.49) &&
            within(rank.aclGraphGiB, 0.35, 0.37),
      run.id + " 激活、非 Torch、图",
    );
  }
}

export async function verifyStartups(cache?: string) {
  const [files, initial] = await Promise.all([
    archive(
      attempts,
      "glm52-boot0.tar.gz",
      attempts.bytes,
      /\/(?:startup-attempt-00[123]R?\.log|environment\.txt|runtime-identity\.txt|benchmark-command\.txt|capacity-gate\.txt|optimization-summary\.txt|attempt-003\/benchmark-16k\/run2\.log)$/,
      10,
      cache,
      6 * 1024 * 1024,
    ),
    archive(rejected, "glm52-boot1.tar.gz", rejected.bytes, /\/startup\.log$/, 1, cache),
    checkPilot(cache),
  ]);
  const file = (name: string) => {
    const value = files.get("final-evidence-20260902-173728/" + name);
    check(value, name);
    return value;
  };
  for (const run of launches) {
    const data =
      run.id === "initial"
        ? initial.get("evidence-20260902-144217/startup.log")
        : file("attempt-" + run.id.slice(0, 3) + "/startup-attempt-" + run.id + ".log");
    check(data, run.id);
    validateAttempt(data, run);
  }
  check(
    file("environment.txt").includes("HCCL_BUFFSIZE=200") &&
      file("environment.txt").includes("VLLM_ASCEND_ENABLE_MLAPO=1") &&
      file("runtime-identity.txt").includes("vllm=0.24.0") &&
      file("runtime-identity.txt").includes("nightly-releases-v0.24.0rc-a3"),
    "运行版本",
  );
  check(
    file("capacity-gate.txt").includes("concurrency 1.18x") &&
      file("optimization-summary.txt").includes("all 256 requests failed"),
    "摘要与原始容量冲突",
  );
  const cmd = file("benchmark-command.txt"),
    row = earlier16k;
  for (const flag of [
    "--request-rate inf",
    "--random-range-ratio 0",
    "--ignore-eos",
    "--random-input-len " + row.input,
    "--random-output-len " + row.output,
    "--max-concurrency " + row.concurrency,
    "--num-prompts " + row.requests,
  ])
    check(cmd.includes(flag), "16K " + flag);
  const stats = file("attempt-003/benchmark-16k/run2.log").split("\n");
  for (const [metric, expected] of Object.entries({
    "Successful requests": row.requests,
    "Failed requests": 0,
    "Total input tokens": row.requests * row.input,
    "Total generated tokens": row.requests * row.output,
    "Output token throughput (tok/s)": row.outputTps,
    "Benchmark duration (s)": row.seconds,
    "Mean TTFT (ms)": row.ttftMs,
    "Mean TPOT (ms)": row.tpotMs,
  })) {
    const hit = stats.filter((x) => x.startsWith(metric + ":"));
    check(hit.length === 1 && Number(hit[0]!.split(":")[1]) === expected, "16K " + metric);
  }
}

export async function checkStartups(refresh: boolean, cache?: string) {
  if (refresh) await verifyStartups(cache);
  const d = startupStudy();
  check(d.compatible && Math.abs(d.needed - 6.3) <= 0.005, "容量留出检验");
  console.table(
    d.rows.map(({ id, usage, cap, draft, stage, planned, actual, relative, mapped }) => ({
      id,
      usage,
      cap,
      draft,
      stage,
      planned,
      actual,
      errorPct: relative?.toFixed(2) ?? "—",
      mapped: mapped.planned,
      mappedPct: mapped.errorPct?.toFixed(2) ?? "—",
      graphs: mapped.graphs,
    })),
  );
  console.table(
    d.rows.map(({ id, mapped: m }) => ({
      id,
      权重: m.weights.toFixed(3),
      激活: m.activation.toFixed(3),
      非Torch: m.nonTorch.toFixed(3),
      图池: m.graphGiB.toFixed(3),
      KV: m.rawGiB.toFixed(3),
      聚合申请MiB: m.allocationMiB ?? "—",
      容量状态: m.capacity,
      余量: m.headroom,
    })),
  );
  console.log(
    "分项单位 GiB。mapped 使用同名公开权重",
    studyRevision.slice(0, 8),
    "和 v0.34.0 规则，原报告未提供权重哈希。仅按参数推 64K 可用块",
    d.mappedPilot,
  );
  console.log("早期 16K → 64K 容量预测", d.band, "后续仅 DP0 可核对", d.read.low, d.read.high);
  console.log("同档逆向校验（原始块）", d.reverse, "改变图档", d.changedCapture, "实际 703，超出范围");
  console.log(
    refresh ? "三份固定归档通过校验" : "只复算固定摘要，未下载归档",
    "· 失败运行不计入吞吐样本，003 采用引擎原文 1.51x，摘要 1.18x 有冲突。",
  );
}
