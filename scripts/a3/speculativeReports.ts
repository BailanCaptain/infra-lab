import type { BenchmarkPoint, BenchmarkSeries } from "../../src/sim/pareto/a3/benchmarks";
import { combined, common, either, metric, ms, pair, point, row } from "./benchmarkRows";

export const speculationSources = {
  "23796": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/23796",
    sha256: "827c3ba34f14706e7ccf94774422e101ce04798dbeb546145ca5a414b060c2b2",
  },
  "24684": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/24684",
    sha256: "d2e9ca846de5391c14c91407282caf1dd8ea5f8e90e63b811602db28e3b089e4",
  },
  "25096": {
    url: "https://github.com/vllm-project/vllm-ascend/pull/25096",
    sha256: "bc145b1ad957191e4d20cc398df72113ee937a6a9456e928e10f457a43132aa0",
  },
};
const share = (s: string) => Number(metric(s.replace(/%$/, "")) + "e-2");
export function r91Speculation(lines: string[], idx: number, k: number): Partial<BenchmarkPoint> {
  const col = (offset: number) => row(lines, idx + offset, 5)[k]!;
  const counts = col(8);
  return {
    acceptedLength: metric(col(5)),
    speculation: {
      rounds: 1,
      policy: "unreported",
      interval: { basis: "aisbench", ms: metric(col(4)) },
      acceptedFraction: share(col(6)),
      fullRound: { verify: metric(col(7)), accepted: pair(counts, 0), proposed: pair(counts, 1) },
    },
  };
}

const tp16 = (draft: number) => combined({ ranks: 16, tp: 16, dp: 1, draft });
const cold = {
  ...common,
  input: 38912,
  output: 1024,
  prefix: "none",
  cards: 8,
  cardBasis: "full-node",
} as const;
export function sparseMtp(lines: string[], out: BenchmarkSeries[]) {
  for (const [i, name] of [
    "设备映射 + Gather",
    "设备映射 + 融合 C8",
    "CPU LRU 历史最优",
    "历史关闭 HiSparse",
  ].entries()) {
    const idx = 65 + i;
    const c = row(lines, idx, 8);
    const [trials, tpot] = c[1]!.split(/\s*→\s*/);
    out.push({
      ...cold,
      id: "glm53-c4-" + i,
      source: "23796",
      model: "GLM-5.3",
      quant: "W8A8C8",
      deployment: combined({ ranks: 16, tp: 16, ep: 16, dp: 1, draft: 4 }),
      core: "c410543",
      launch: { flashComm1: false, kv: "int8", maxTokens: 8192 },
      variant: name,
      notes:
        "A3 单节点 16 设备，TP16 EP16，MTP4，冷 KV。两轮各 4 条请求。" +
        (i < 2 ? "前两项为配对对照。" : "这是独立历史组，不能与前两项归因比较。"),
      points: [
        point(idx, 4, ms(metric(c[2])), metric(tpot), metric(c[6]), {
          requests: 4,
          acceptedLength: metric(c[5]),
          speculation: {
            cohort: i < 2 ? "c8" : "historical",
            policy: "natural",
            rounds: 2,
            interval: { basis: "server", ms: metric(c[3]) },
            tpotByRound: trials!.split("/").map((v) => metric(v.trim())),
          },
        }),
      ],
    });
  }
}

// A frozen trace is a control, never a new natural-acceptance observation.
// The first comparison and the later fixed follow-up are separate builds.
export function sparseMtpResolver(lines: string[], out: BenchmarkSeries[]) {
  const fixed = lines[180]?.match(/mean MTP acceptance length ([0-9]+\.[0-9]+)/);
  const runs = [
    [30, "固定轨迹 · CPU LRU"],
    [31, "固定轨迹 · 设备映射"],
    [32, "常驻 · CPU LRU"],
    [33, "常驻 · 设备映射"],
    [99, "自然采样 · CPU LRU"],
    [100, "自然采样 · 设备映射"],
    [185, "固定轨迹复测 · 原始路径"],
    [186, "固定轨迹复测 · CPU LRU"],
    [187, "固定轨迹复测 · 设备映射"],
  ] as const;
  for (const [line, variant] of runs) {
    const idx = line - 1;
    const later = line >= 185,
      free = line === 99 || line === 100,
      resident = line === 32 || line === 33;
    const c = row(lines, idx, later ? 6 : free ? 10 : 9);
    const summary = later ? metric(fixed?.[1]) : metric(c[5]);
    const tpotByRound = c[1]!.split("/").map((v) => metric(v.trim()));
    const rate = later ? metric(c[5]) : pair(c[6]!, 0);
    out.push({
      ...cold,
      id: "glm52-mtp-" + line,
      source: "24684",
      model: "GLM-5.2",
      quant: "W4A8",
      ...(!later ? { cards: null, cardBasis: "unknown" as const } : {}),
      deployment: tp16(3),
      variant,
      input: resident ? 32768 : 38912,
      ...(line <= 33 ? { core: "65ada0c4" } : {}),
      notes:
        "GLM-5.2 W4A8，A3，TP16，MTP3。每轮 4 请求。" +
        (later ? "单节点。" : "本组未披露物理卡映射。") +
        (free
          ? "自然接受轨迹随运行变化。"
          : resident
            ? "32K 常驻，原始两组录图设置不同。"
            : later
              ? "后续固定轨迹复测，各路径均有相同的输出和 SSE 帧数。"
              : "固定逐请求草稿与输出，单独的 Profiler 采样不计入在线时延。"),
      points: [
        point(idx, 4, ms(metric(c[free ? 7 : 4])), metric(c[2]), rate, {
          requests: 4,
          acceptedLength: summary,
          speculation: {
            cohort: free ? "natural" : resident ? "resident" : later ? "fixed-followup" : "fixed",
            policy: free ? "natural" : "frozen",
            rounds: resident ? 1 : 2,
            tpotByRound,
            interval: { basis: "server", ms: metric(c[free ? 4 : 3]) },
          },
        }),
      ],
    });
  }
}
export function expertPooling(lines: string[], out: BenchmarkSeries[]) {
  for (const glm of [false, true]) {
    const line = glm ? 61 : 48;
    for (const arm of [0, 1]) {
      const points = [16, 32, 64].map((concurrency, i) => {
        const cell = (offset: number) => row(lines, line - 1 + offset, 4)[i + 1]!;
        const get = (offset: number) => either(cell(offset), arm);
        const fraction = share(
          cell(4)
            .split(/\s*→\s*/)
            [arm]!.split(" ")[0]!,
        );
        return point(line - 1, concurrency, ms(get(0)), get(1), get(3), {
          requests: concurrency,
          acceptedLength: get(5),
          speculation: {
            cohort: glm ? "glm-pool" : "ds-pool",
            rounds: 3,
            policy: "natural",
            acceptedFraction: fraction,
            meanE2eMs: ms(get(2)),
          },
        });
      });
      const tp = glm ? 16 : 8;
      out.push({
        ...common,
        id: (glm ? "glm53" : "ds41") + "-pool-" + arm,
        source: "25096",
        model: glm ? "GLM-5.3" : "DeepSeek-V4.1-Flash",
        quant: glm ? "W8A8C8" : "W4A8",
        deployment: combined({ ranks: tp, tp, ep: tp, dp: 1, draft: glm ? 3 : 7 }),
        core: glm ? "c410543d" : "62d4bc3c",
        revision: glm ? "6f871ddb" : "f9c6d739e",
        launch: glm ? { kv: "int8", fusedMc2: true } : { cann: "9.3.0.P253", fusedMc2: true },
        variant: arm ? "专家常驻 · P1E1" : "专家常驻 · 基线",
        cards: null,
        cardBasis: "unknown",
        input: null,
        inputKind: "short",
        output: glm ? 512 : 2048,
        notes:
          "同顺序 ShareGPT 输入，" +
          (glm ? "9–119 token，MTP3，MegaMoE。" : "4–796 token，DSpark7，融合 MC2。") +
          "每档三轮取均值。按整批从启动到最后一个输出计时。NPU 与物理卡映射未披露。",
        points,
      });
    }
  }
}
