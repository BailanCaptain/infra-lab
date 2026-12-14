import { analyzeChange, type DeviceChange } from "../../src/sim/pareto/a3/deviceTransfer";
import { pins } from "../../src/sim/pareto/a3/stepSources";
import { readPublishedText } from "./labReports";
import { readBody } from "./publicBenchmarks";

function check(value: unknown) {
  if (!value) throw Error("长输入或投机批次对照与原始报告不一致");
}
function value(lines: string[], line: number, column: number) {
  const cell = lines[line - 1]?.split("|")[column + 1];
  const v = Number(cell?.replaceAll(",", "").match(/[\d.]+/)?.[0]);
  check(Number.isFinite(v) && v > 0);
  return v;
}

export function extractChange(long: string[], short: string[], raw: string, notes: string): DeviceChange {
  const { model, hardware, zstep_main_commit, dp2_tp8_ep16: group } = JSON.parse(raw);
  check(
    zstep_main_commit === "ed80185" &&
      model.id === "deepseek-ai/DeepSeek-V4.1-Flash" &&
      model.prefix_caching_enabled === false &&
      hardware.platform.includes("Ascend910_9392") &&
      hardware.world_size === 16 &&
      hardware.platform.includes("8 x Dual-Die"),
  );
  check(
    ["DP=2 / TP=8 / EP=16", "DSpark K=4", "Same-build A/B", "idxtopk=1", "idxtopk=0"].every((s) =>
      long.join("\n").includes(s),
    ),
  );
  check(
    [
      "Ascend910_9392",
      "--max-prefill-chunk 2048",
      "--max-step-tokens 4096",
      "--spec-mixed-prefill",
      "16-Die",
    ].every((s) => notes.includes(s)),
  );
  const reports = [group.wave7_pr194_idxtopk_off, group.wave8_pr197_idxtopk_on];
  const field = (k: string, col: 1 | 2, line?: number): number => {
    const x = reports[col - 1][k];
    check(Number.isFinite(x) && x > 0);
    if (line !== undefined) check(value(long, line, col) === x);
    return x;
  };
  const lengths = (
    [
      ["l4k", 3746, 4],
      ["l8k", 7451, 2],
      ["l16k", 14892, 2],
    ] as const
  ).map(([name, input, concurrency], i) => {
    const line = [23, 26, 28][i]!;
    const batch = concurrency / 2,
      context = 4096 * 2 ** i;
    check(
      [name, `in=${input}`, `c=${concurrency}`, "Throughput"].every((v) => long[line - 1]!.includes(v)) &&
        long[line]!.includes("Mean TTFT"),
    );
    check(long[31 + i]!.includes(`graph:verify:t${context}:b${batch}`));
    const verify = `verify_t${context}_b${batch}_ms`;
    const m = (c: 1 | 2) => ({
      ttftMs: field(name + "_ttft_ms", c, line + 1),
      tpotMs: field(name + "_tpot_ms", c, i === 0 ? 25 : undefined),
      reportedTps: field(name + "_tps", c, line),
    });
    return {
      input,
      concurrency,
      before: m(1),
      after: m(2),
      verify: { batch, context, before: field(verify, 1, 32 + i), after: field(verify, 2, 32 + i) },
    };
  });
  check(long[29]!.includes("n=36") && long[29]!.includes("eager:prefill"));
  const prefill = { before: field("eager_prefill_ms", 1, 30), after: field("eager_prefill_ms", 2, 30) };
  check(
    ["DP=2 / TP=8 / EP=16", "K=4", "max_spec_batch_size", "16-Die Ascend 910C", "W4A8", "out tok/s"].every(
      (s) => short.join("\n").includes(s),
    ),
  );
  check(
    short[19]!.includes("spec0") && short[31]!.includes("spec0") && short[31]!.includes("Wave-9 Default"),
  );
  const speed = [1, 10, 32, 64].map((concurrency, i) => {
    const batch = Math.ceil(concurrency / 2);
    check(short[22 + i]!.includes(`graph:verify:t256:b${batch}`));
    check(short[33 + i]!.includes(concurrency === 1 ? "b1" : "c" + concurrency));
    return {
      concurrency,
      batch,
      beforeDefault: value(short, 34 + i, 1),
      beforeUncapped: value(short, 34 + i, 2),
      afterUncapped: value(short, 34 + i, 3),
      verifyBefore: value(short, 23 + i, 1),
      verifyAfter: value(short, 23 + i, 2),
    };
  });
  const result = { long: lengths, prefill, short: speed };
  analyzeChange(result);
  return result;
}
export async function readChange(cache?: string) {
  const [a, b, c, d] = await Promise.all([
    readBody("197", cache, pins["197"]),
    readBody("244", cache, pins["244"]),
    readPublishedText(pins.wave8, "zstep-wave8.json", cache),
    readPublishedText(pins.wave8Notes, "zstep-wave8.md", cache),
  ]);
  return extractChange(a, b, c, d);
}
export function showChange(r: ReturnType<typeof analyzeChange>) {
  const n = (v: number) => +v.toFixed(2);
  console.log("910_9392 · Wave-7 → 8，DP2 TP8，长输入。按一档服务变化估算另一档。TPS 沿用原报告口径。");
  console.table(
    r.pairs.map((x) => ({
      基准输入: x.from,
      目标输入: x.to,
      并发: x.concurrency,
      "TTFT %": n(x.errors.ttftMs),
      "TPOT %": n(x.errors.tpotMs),
      "TPS %": n(x.errors.reportedTps),
      三项通过: x.pass,
    })),
  );
  console.log(
    "所有档位共用一组系数时，最小最坏偏差 %",
    Object.fromEntries(Object.entries(r.minimum).map(([k, v]) => [k, n(v)])),
  );
  console.log("给定设备计时的诊断。预填充时间汇总 36 块，包含目标输入。");
  console.table(
    r.phases.map((p) => ({ 输入: p.input, "TTFT 偏差 %": n(p.ttftError), "TPOT 偏差 %": n(p.tpotError) })),
  );
  console.log(
    "另一个实验 · 910C v1.6.9 → Wave-9。输出按 8 张物理卡。基线验证计时来自 spec0，时延与序列分布未披露。",
  );
  console.table(
    r.speed.map((v) => ({
      并发: v.concurrency,
      每卡实测: n(v.truth),
      按步时换算: n(v.perCard),
      "上限不同偏差 %": n(v.mismatchedError),
      "上限一致偏差 %": n(v.alignedError),
      "直接沿用偏差 %": n(v.baselineError),
    })),
  );
}
