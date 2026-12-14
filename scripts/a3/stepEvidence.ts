import type {
  DeviceEvidence,
  KernelComparison,
  ProjectionProfile,
  ServiceMetrics,
  StepPoint,
} from "../../src/sim/pareto/a3/deviceSteps";
import { pins } from "../../src/sim/pareto/a3/stepSources";
import { readChange } from "./deviceTransfer";
import { readPublishedText } from "./labReports";
import { readBody } from "./publicBenchmarks";

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw Error("设备步时校验失败 · " + field);
}
function reader(lines: string[]) {
  const text = lines.join("\n");
  const must = (...values: string[]) => {
    for (const v of values) check(text.includes(v), v);
  };
  const read = (n: number, col: number, index = 0) => {
    const s = lines[n - 1]?.split("|").slice(1, -1)[col];
    const v = Number(s?.replaceAll(",", "").match(/-?\d+(?:\.\d+)?/g)?.[index]);
    check(Number.isFinite(v), "行 " + n + " 列 " + col);
    return v;
  };
  return { read, must };
}
export function releaseSteps(a: string[], b: string[], c: string[], raw: string): StepPoint[] {
  const { read: A } = reader(a),
    { read: B } = reader(b),
    { read: C } = reader(c);
  for (const text of [a, b, c])
    reader(text).must(
      "128-in / 100-out",
      "No-APC",
      "Ascend910_9362",
      "DP=2 / TP=8 / EP=16, K=4",
      "DP=4 / TP=4 / EP=16, K=2",
      "3×512",
      "3×256",
    );
  const data = JSON.parse(raw);
  check(
    data.hardware.world_size === 16 &&
      data.hardware.platform.includes("Ascend910_9362 @ 800 MHz") &&
      data.hardware.cann_version === "CANN 9.3.0-beta.1" &&
      data.hardware.platform.includes("8 × Dual-Die 910C"),
    "910C 规格",
  );
  check(
    data.model.id === "deepseek-ai/DeepSeek-V4.1-Flash" &&
      data.model.prefix_caching_enabled === false &&
      data.benchmark_standard.includes("ISL=128, OSL=100"),
    "模型与压测条件",
  );
  const rows: StepPoint[] = [];
  const add = (
    release: StepPoint["release"],
    dp: 2 | 4,
    concurrency: number,
    outputTps: number,
    tpotMs: number,
    ttftMs?: number,
    step?: number,
    rounds?: ServiceMetrics[],
  ) => {
    const service = { outputTps, tpotMs, ...(ttftMs !== undefined ? { ttftMs } : {}) };
    check(
      Object.values(service).every((n) => Number.isFinite(n) && n > 0),
      "服务原值",
    );
    if (step !== undefined) check(step > 0 && Number.isFinite(step), "设备原值");
    rows.push({
      dp,
      release,
      concurrency,
      service,
      ...(step !== undefined ? { verify: { batch: Math.ceil(concurrency / dp), ms: step } } : {}),
      ...(rounds ? { rounds } : {}),
    });
  };
  const verify = (line: number, batch: number) => {
    check(a[line - 1]!.includes("verify:t256:b" + batch + "`"), "verify 批次");
    const m = a[line - 1]!.match(/-> ([\d.]+) ms/);
    check(m, "verify 原值");
    return Number(m[1]);
  };
  // The first PR gives service data and small verify shapes. The two
  // following reports also reproduce its high-load device measurements.
  add(179, 2, 1, A(24, 4), A(24, 4, 1), A(24, 4, 2), verify(34, 1));
  add(179, 2, 10, A(25, 4), A(26, 4), undefined, verify(37, 5));
  add(179, 2, 64, A(29, 4), A(30, 4), A(31, 4), B(28, 2));
  add(179, 4, 10, A(25, 5), A(26, 5));
  add(179, 4, 32, A(27, 5), A(27, 5, 2));
  add(179, 4, 64, A(29, 5), A(30, 5), A(31, 5), B(38, 2));
  add(182, 2, 1, B(22, 3), B(22, 3, 1), B(22, 3, 2));
  add(182, 2, 10, B(23, 3), B(24, 3));
  add(182, 2, 64, B(26, 3), B(27, 3), B(27, 3, 2), B(28, 3));
  add(182, 4, 10, B(33, 3), B(33, 3, 2));
  add(182, 4, 32, B(34, 3), B(34, 3, 2));
  add(182, 4, 64, B(36, 3), B(37, 3), undefined, B(38, 3));
  const median = (xs: number[]) => {
    check(xs.length === 3 && xs.every((x) => x > 0 && Number.isFinite(x)), "三次复测");
    return [...xs].sort((m, n) => m - n)[1]!;
  };
  const report = data.wave4_pr185_benchmarks;
  for (const dp of [2, 4] as const) {
    const group = dp === 2 ? report.dp2_tp8_ep16_k4 : report.dp4_tp4_ep16_k2;
    const times = group.device_step_ms;
    const step = dp === 2 ? 38 : 28;
    check(B(step === 38 ? 28 : 38, 1) === 64 / dp && C(step, 1) === 64 / dp, "并发 64 验稿批次");
    if (dp === 2) {
      const row = group.B1_8reqs;
      check(
        row.output_tok_s === C(33, 4) && row.mean_tpot_ms === C(33, 4, 1) && row.mean_ttft_ms === C(33, 4, 2),
        "单流原值",
      );
      add(185, dp, 1, row.output_tok_s, row.mean_tpot_ms, row.mean_ttft_ms, times.verify_b1);
    }
    for (const concurrency of dp === 2 ? [10, 64] : [10, 32, 64]) {
      const x = group[concurrency === 64 ? "C64_3x512" : "C" + concurrency + "_3x256"];
      const output = median(x.rounds_output_tok_s),
        next = median(x.rounds_mean_tpot_ms);
      check(
        output === x.median_output_tok_s && next === x.median_mean_tpot_ms && x.median_mean_ttft_ms > 0,
        "复测中位数",
      );
      check(
        x.peak_output_tok_s === Math.max(...x.rounds_output_tok_s) &&
          x.best_mean_tpot_ms === Math.min(...x.rounds_mean_tpot_ms),
        "复测峰值",
      );
      const rounds = x.rounds_output_tok_s.map((outputTps: number, i: number) => ({
        outputTps,
        tpotMs: x.rounds_mean_tpot_ms[i],
      }));
      const t = times["verify_b" + Math.ceil(concurrency / dp)];
      // DP4 C10 does not publish a matching B3 shape. Do not use B4.
      check(Boolean(t) === (dp === 2 || concurrency !== 10), "验稿形状覆盖");
      add(185, dp, concurrency, output, next, x.median_mean_ttft_ms, t, rounds);
    }
    for (const r of rows.filter((x) => x.dp === dp)) {
      const column = r.release === 179 ? 2 : r.release === 182 ? 3 : 4;
      const line =
        r.concurrency === 1
          ? 33
          : r.concurrency === 10
            ? dp === 2
              ? 34
              : 23
            : r.concurrency === 32
              ? 25
              : dp === 2
                ? 36
                : 26;
      check(r.service.outputTps === C(line, column), "跨文档输出 " + line);
      if (r.concurrency === 64) {
        const shapeColumn = dp === 4 && r.release !== 179 ? 2 : 1;
        if (dp !== 2 || r.release !== 179) {
          check(c[step - 1]!.includes("prefill:b4"), "预填充批次");
          const prefill4 = C(step, column, shapeColumn);
          check(prefill4 > 0 && (r.release !== 185 || times.prefill_b4 === prefill4), "预填充 B4 原值");
          if (r.release === 179)
            check(prefill4 === B(38, 2, 1) && b[37]!.includes("(b4)"), "历史 DP4 预填充批次");
          r.prefill4Ms = prefill4;
        }
        check(
          r.verify?.ms === C(step, column) && r.service.tpotMs === C(line + 1, column),
          "高并发步时与时延",
        );
      }
    }
  }
  return rows;
}

// Wave 5 was collected after fixing the previous step-ratio experiment.
// DP4 reports *best* TPOT in two rows. Keep these values out of mean/median comparisons.
export function release191(lines: string[], history: readonly StepPoint[]): StepPoint[] {
  const { must, read } = reader(lines);
  must(
    "16× Huawei Ascend910_9362",
    "CANN 9.3.0-beta.1",
    "128-in / 100-out",
    "temperature=0.0",
    "No-APC",
    "DeepSeek-V4.1-Flash",
    "DP=2 / TP=8 / EP=16, K=4",
    "DP=4 / TP=4 / EP=16, K=2",
    "Wave 4",
    "Wave 5",
  );
  const output: StepPoint[] = [];
  for (const [dp, concurrency, line] of [
    [2, 1, 33],
    [2, 10, 29],
    [2, 64, 31],
    [4, 10, 42],
    [4, 32, 44],
    [4, 64, 46],
  ] as const) {
    const old = history.find((x) => x.release === 185 && x.dp === dp && x.concurrency === concurrency);
    check(old && old.service.ttftMs !== undefined, "留出基线");
    const label = lines[line - 1]!;
    const test = lines[line]!;
    const best = test.includes("Best Mean TPOT");
    check(
      label.includes(concurrency === 1 ? "B=1" : `C=${concurrency}`) &&
        (concurrency === 1
          ? label.includes("8 reqs")
          : label.includes("Median Output TPS") && label.includes(concurrency === 64 ? "3×512" : "3×256")),
      "留出测试条件",
    );
    check(best === (dp === 4 && concurrency >= 32) && test.includes("Mean TPOT / Mean TTFT"), "留出指标口径");
    const priorTpot = best ? Math.min(...old.rounds!.map((r) => r.tpotMs!)) : old.service.tpotMs;
    check(old.service.outputTps === read(line, 2) && priorTpot === read(line + 1, 2), "上一版吞吐与逐字时延");
    // The PR rounds one TTFT to "~245". The original report provides the more precise 243.1.
    if (dp === 2 && concurrency === 10)
      check(test.includes("~245") && old.service.ttftMs === 243.1, "历史首字近似值");
    else check(old.service.ttftMs === read(line + 1, 2, 1), "历史首字");
    const outputTps = read(line, 3),
      ttftMs = read(line + 1, 3, 1),
      tpot = read(line + 1, 3);
    check(
      [outputTps, ttftMs, tpot].every((n) => n > 0),
      "留出原值",
    );
    const row: StepPoint = {
      dp,
      concurrency,
      release: 191,
      service: { outputTps, ttftMs, ...(!best ? { tpotMs: tpot } : {}) },
      ...(best ? { bestTpotMs: tpot } : {}),
    };
    const times = lines[dp === 2 ? 35 : 48]!;
    const batch = Math.ceil(concurrency / dp);
    const pair = (key: string) => {
      const v = times.split("`" + key + "`")[1]?.match(/([\d.]+) -> ([\d.]+) ms/);
      check(v && Number(v[1]) > 0 && Number(v[2]) > 0, "留出设备计时 " + key);
      return [Number(v[1]), Number(v[2])] as const;
    };
    if (dp === 4 && concurrency === 10) {
      check(!old.verify && times.includes("verify:b3/b4"), "批次 b3 与 b4 披露不清");
    } else {
      const [prior, ms] = pair("verify:b" + batch);
      check(old.verify?.ms === prior && old.verify.batch === batch, "留出验证批次");
      row.verify = { batch, ms };
    }
    if (dp === 4 && concurrency === 64) {
      const [prior, ms] = pair("prefill:b4");
      check(old.prefill4Ms === prior, "留出预填充批次");
      row.prefill4Ms = ms;
    }
    output.push(row);
  }
  return output;
}

export function kernelComparison(lines: string[]): KernelComparison[] {
  const { must, read: r } = reader(lines);
  must(
    "Ascend910_9392",
    "3fe213c",
    "5cfa2fe",
    "ec5e5d6",
    "910C",
    "43 次",
    "86 次",
    "CANN 9.3.0-beta.1",
    "P99_ITL",
    "ignore_eos=true",
  );
  check(
    lines[280]?.includes("c10") && lines[280].includes("P99_ITL") && lines[276]?.includes("30 req"),
    "短输入客户端指标",
  );
  const trial = (n: number, dp: 2 | 4, concurrency: 1 | 10) => {
    const col = concurrency === 1 ? 4 : 5;
    check(
      lines[n - 1]!.includes("DP" + dp + " TP" + 16 / dp + " K4") && lines[n - 1]!.includes("Pass"),
      "通过语义验证的启动行",
    );
    // C10 provides P99 inter-token latency, not request TPOT.
    return {
      outputTps: r(n, col),
      ttftMs: r(n, col, 1),
      ...(concurrency === 1 ? { tpotMs: r(n, col, 2) } : {}),
    };
  };
  const result: KernelComparison[] = [];
  for (const concurrency of [1, 10] as const)
    for (const dp of [2, 4] as const) {
      const line = 323 + Number(dp === 4) + 2 * Number(concurrency === 10);
      const name = concurrency === 1 ? "b1" : "c10";
      check(
        lines[line - 1]!.includes(name) &&
          lines[line - 1]!.includes("DP=" + dp + "/TP=" + 16 / dp) &&
          lines[line - 1]!.includes(dp === 2 ? "base" : "opt23"),
        "算子分组",
      );
      function arm(index: number, ids: number[]) {
        const runs = ids.map((n) => trial(n, dp, concurrency));
        check(
          runs.every((x) => x.outputTps > 0 && x.ttftMs > 0 && (!("tpotMs" in x) || x.tpotMs! > 0)),
          "正吞吐与时延",
        );
        return { megaUs: r(line, 2, index), matmulUs: r(line, 3, index), summedMs: r(line, 4, index), runs };
      }
      const prior = arm(0, dp === 2 ? [283, 284] : [287]);
      const next = arm(1, dp === 2 ? [289, 290] : [292, 293]);
      check(Math.abs(next.summedMs - prior.summedMs - r(line, 5)) < 0.001, "算子总时差");
      result.push({ dp, concurrency, prior, next });
    }
  return result;
}
export function projectionProfile(lines: string[]): ProjectionProfile {
  const { must, read: r } = reader(lines);
  must(
    "Atlas 910C",
    "GLM-5.3-Flash W8A8",
    "CANN 9.2.1",
    "DP12/TP4/EP48",
    "MTP enabled",
    "52-53 decode steps",
    "11 indexer layers",
    "[4,4096] x [128,4096]",
    "[4,4096] x [256,4096]",
  );
  const time = (line: number, col: number) => {
    const m = lines[line - 1]!.split("|")[col + 1]?.match(/(?:@|x) ([\d.]+) us = (\d+) us/);
    check(m && Math.abs(Number(m[1]) * (col === 1 ? 22 : 11) - Number(m[2])) <= 0.6, "单步核计时");
    return Number(m[1]);
  };
  check(r(52, 1) === 22 && r(53, 2) === 11 && r(54, 1) === 22 && r(54, 2) === 11, "调用次数");
  check(Math.abs(r(43, 2) - r(43, 1) - r(43, 3)) < 1e-7, "ITL 差值");
  return {
    split: { matmulUs: time(52, 1), castUs: time(54, 1), totalUs: r(56, 1) },
    fused: { matmulUs: time(53, 2), castUs: time(54, 2), totalUs: r(56, 2) },
    itl: [r(43, 1), r(43, 2)],
    tpot: [r(44, 1), r(44, 2)],
    reportedTpotDelta: r(44, 3),
  };
}
export async function extractSteps(cache?: string): Promise<DeviceEvidence> {
  const fetchOne = (id: "179" | "182" | "185" | "191" | "92" | "23457") => readBody(id, cache, pins[id]);
  const [a, b, c, raw, ev, glm, wave, transfer] = await Promise.all([
    fetchOne("179"),
    fetchOne("182"),
    fetchOne("185"),
    readPublishedText(pins.raw, "zstep-185.json", cache),
    fetchOne("92"),
    fetchOne("23457"),
    fetchOne("191"),
    readChange(cache),
  ]);
  const zstep = releaseSteps(a, b, c, raw);
  return {
    zstep,
    holdout: release191(wave, zstep),
    transfer,
    ablation: kernelComparison(ev),
    kpool: projectionProfile(glm),
  };
}
