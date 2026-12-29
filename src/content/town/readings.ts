import {
  embedding,
  ids,
  intervalTrace,
  maskedAttention,
  output,
  percentages,
  pipeline,
  temperature,
  tokens,
  weights,
} from "../../sim/town/chain";
import {
  addresses,
  arrivals,
  fragments,
  poolState,
  referenceCount,
  type Study,
  turnoverAt,
} from "../../sim/town/demonstration";
import {
  bellAt,
  bottleneckAt,
  expertFlow,
  expertWeights,
  framesAt,
  milestoneMs,
  stageUnits,
} from "../../sim/town/equipment";
import {
  attentionScores,
  candidates,
  generatedIds,
  generatedTokens,
  keptMass,
  logits,
  nucleus,
  processedTokens,
  promptTokens,
  retry,
  startup,
  operatorTiming as timing,
} from "../../sim/town/examples";
import { defaults, measure } from "../../sim/town/samples";

type Tone = "X" | "W" | "P" | "Y" | "KV";
type Cell = number | string;
export type Row = { name: string; tone: Tone; values: Cell[]; active: number };
function row(name: string, tone: Tone, values: Cell[], active = -1): Row {
  return { name, tone, values, active };
}
const pct = (n: number) => `${Number((100 * n).toFixed(1))}%`;
const next = (s: Study, n: number) => Math.min(n - 1, Math.floor(n * s.progress));
const sample = measure(defaults.benchmark);
const hex = (n: number) => `0x${n.toString(16).toUpperCase().padStart(2, "0")}`;
const slots = Array.from({ length: 20 }, (_, i) =>
  fragments.some((id) => id === i) ? (i < 3 ? "A" : i < 10 ? "B" : "D") : "·",
);

// The small labels next to the physical device and the detailed trace use
// the same event cursor. No rasterized text or guessed latency multipliers.
export function west(s: Study): Row[] {
  const p = s.progress;
  const cells = poolState(s);
  switch (s.phase) {
    case 0: {
      const continuous = s.branch?.test === "paging" && !s.branch.side;
      const allocated = arrivals.filter((id) => cells[id]);
      return [
        row("地址 00–09", "P", slots.slice(0, 10)),
        row("地址 10–19", "P", slots.slice(10)),
        row("连续空段", "X", [5, 5, 4, "max 5 < 7"]),
        continuous
          ? row("等待", "W", ["14 空槽", "缺连续 7 槽"])
          : row("块表 KV", "KV", allocated.length ? allocated.map(hex) : ["等待写入"], allocated.length - 1),
      ];
    }
    case 1: {
      const ref = referenceCount(s);
      const [a, b, c, d] = addresses.map((id) => `P#${id}`) as [string, string, string, string];
      const second =
        p < 0.5 ? ["等待"] : [...(ref === 2 ? [a, b] : ["P#6", "P#7"]), p < 0.69 ? "…" : `${d} · 64t`];
      return [
        row("块长", "W", ["128 tokens"]),
        row("请求 A", "KV", [a, b, `${c} · 96t`]),
        row("请求 B", "KV", second),
        row("前缀", "Y", ["256 tokens", `ref = ${ref}`], 1),
      ];
    }
    case 2: {
      const owner = turnoverAt(p);
      return [
        row("Running", "Y", owner === "free" ? ["A", "C"] : ["A", owner, "C"]),
        row("Waiting", "P", [owner === "D" ? "∅" : "D"]),
        row("物理块", "KV", [hex(10), owner === "free" ? "归还" : owner]),
        row("C · Decode", "X", [owner === "B" ? "y₁" : "y₁ → y₂"]),
      ];
    }
    default:
      return interference(s);
  }
}
function interference(s: Study) {
  const { intervals, index } = intervalTrace(s);
  const heavy = intervals[5] === 80;
  return [
    row("混编", "X", heavy ? ["8K", "256 / 步"] : ["短输入"]),
    row("ITL 1–6", "KV", intervals.slice(0, 6), index),
    row("ITL 7–11", "KV", intervals.slice(6), index - 6),
    row("第 6 间隔", "Y", [`${intervals[5]} ms`, heavy ? "+61 ms" : "基线"]),
  ];
}
function memory(second: boolean) {
  const v = second ? retry : startup;
  return [
    row("可见容量", "X", [`${v.visible} GiB`, `u = ${v.utilization}`]),
    row("常驻 / GiB", "W", [v.runtime, v.weights, v.activations]),
    row("KV", "KV", [`${v.kv.toFixed(2)} GiB`]),
    row("录图余量", "Y", [`${v.margin.toFixed(2)} GiB`, v.fits[3] ? "4 / 4" : "3 / 4"]),
  ];
}
function temps(s: Study) {
  const values = percentages(s);
  return [
    row("T", "W", [temperature(s).toFixed(2)]),
    ...([0, 4] as const).map((start) =>
      row(
        "P",
        "Y",
        values.slice(start, start + 4).map((v, i) => `${candidates[i + start]!.word} ${pct(v)}`),
      ),
    ),
  ];
}
function overlap(s: Study, enabled: boolean) {
  const table = pipeline(enabled);
  const length = table[2]![2]!.end,
    now = stageUnits(s, s.progress, enabled);
  return [
    ...table.map((lane, i) =>
      row(
        ["搬入", "计算", "写回"][i]!,
        (["X", "W", "Y"] as const)[i]!,
        lane.map((t) => `${t.start}–${t.end}`),
        lane.findIndex((t) => now >= t.start && now < t.end),
      ),
    ),
    row("合计", "P", [`${length} 单位`, enabled ? "1.5×" : "1×"]),
  ];
}
function ab(s: Study) {
  const r = s.branch!;
  const b = r.side === 1;
  const t = r.token;
  switch (r.test) {
    case "lookup":
      return [
        row("输入", "X", tokens),
        row("已有 KV", "KV", b ? tokens.slice(0, 2) : ["∅"]),
        row(
          "查表",
          "W",
          ids.slice(b ? 2 : 0).map((i) => `#${i}`),
        ),
        row("结果", "Y", [b ? "1 × 6" : "3 × 6"]),
      ];
    case "heads":
      return [
        row("Q", "X", [0, 1, 2, 3, 4, 5, 6, 7]),
        row("KV", "KV", b ? [0, 1] : [0, 1, 2, 3, 4, 5, 6, 7]),
        row("相对容量", "Y", [b ? "25%" : "100%"]),
      ];
    case "temperature":
      return temps(s);
    case "reuse": {
      const sizes = b ? [4, 1, 1, 1] : [4, 5, 6, 7];
      return [
        row("每步投影", "X", sizes, t),
        row("生成", "Y", generatedTokens.slice(0, t)),
        row("总位置", "KV", [sizes.reduce((a, v) => a + v, 0)]),
      ];
    }
    case "stream": {
      const { frames, released } = framesAt(s, s.progress);
      return [
        row("输出", "X", generatedTokens, t - 1),
        row("SSE", "Y", (b ? ["。", "你呢", "？"] : generatedTokens).slice(0, frames)),
        row("已发 / 生成", "P", [released, t]),
        row("正文片段", "KV", [`${frames} / ${b ? 3 : 4}`]),
      ];
    }
    case "long":
      return interference(s);
    case "buffer":
      return overlap(s, b);
    case "reduce":
      return [
        row("P₀", "P", [3, 2]),
        row("P₁", "P", [5, 4]),
        row("R0", "Y", b ? [8] : [8, 6]),
        row("R1", "Y", b ? [6] : [8, 6]),
      ];
    case "partition":
      return [
        row("层序", "X", [1, 2, 3, 4], t),
        row("R0", "W", b ? ["L1", "L2"] : ["½", "½", "½", "½"]),
        row("R1", "W", b ? ["L3", "L4"] : ["½", "½", "½", "½"]),
      ];
    case "dispatch":
      return [
        row("请求", "X", b ? ["x"] : ["A", "B"]),
        row("路由", "P", b ? ["x → E₁", "x → E₃"] : ["A → R0", "B → R1"]),
        row("结果", "Y", b ? ["Σ wᵢEᵢ"] : ["Y₀", "Y₁"]),
      ];
    case "pd":
      return [
        row("Prefill", "X", ["L", b ? "P" : "P + D"]),
        row("Decode", "Y", ["C", b ? "D" : "P + D"]),
        row("KV", "KV", [b ? "预分配 → 拉取 → 释放" : "本地读写"]),
      ];
    case "startup":
      return memory(b);
    case "paging":
    case "prefix":
      return west(s);
  }
}

export function readings(s: Study): Row[] {
  if (s.branch) return ab(s);
  const i = s.phase,
    p = s.progress;
  switch (s.act) {
    case 1: {
      const r = next(s, 3),
        c = next(s, 4);
      if (i === 0)
        return [
          row("UTF-8", "X", ["E6 88 91", "E5 96 9C E6 AC A2", "E7 8C AB"], r),
          row("BPE", "W", tokens, r),
          row(
            "ID",
            "Y",
            ids.map((n) => `#${n}`),
            r,
          ),
        ];
      if (i === 1)
        return [
          row("W", "W", ["151936 × 4096"]),
          ...embedding.map((vector, n) =>
            row(`${tokens[n]} #${ids[n]}`, "X", vector, r === n ? next(s, 6) : -1),
          ),
        ];
      return [
        row(`X${r + 1}`, "X", embedding[r]!),
        row(
          `W · ${c + 1}`,
          "W",
          weights.map((line) => line[c]!),
        ),
        row(
          `Y${r + 1}`,
          "Y",
          output[r]!.map((n) => n.toFixed(2)),
          c,
        ),
      ];
    }
    case 2: {
      const r = next(s, 4);
      if (i === 0)
        return [
          row("位置", "X", promptTokens, r),
          row("RoPE", "W", ["R(m)Q", "R(n)K", "Δ = n − m"]),
          row(
            "打分",
            "P",
            attentionScores.map((v, j) => (j <= r ? v : "−∞")),
          ),
          row("Softmax", "Y", maskedAttention[r]!.map(pct)),
        ];
      if (i === 1)
        return [
          row("Q 头", "X", [32, "8 × 4"]),
          row("KV 组", "KV", [0, 1, 2, 3, 4, 5, 6, 7], next(s, 8)),
          row("存量", "Y", ["8 / 32", "25%"]),
        ];
      const flow = expertFlow(p);
      return [
        row("路由", "X", [1, 2, 3, 4, 5, 6]),
        row("阶段", "P", ["选路", "计算", "合流"], flow.merge > 0 ? 2 : flow.fire > 0 ? 1 : 0),
        row("Top-2", "W", [`E₂ × ${expertWeights[1]}`, `E₅ × ${expertWeights[4]}`]),
        row("合并", "Y", ["残差 + Σ wᵢEᵢ"], flow.merge === 1 ? 0 : -1),
      ];
    }
    case 3:
      if (!i)
        return [
          row("X 末行", "X", ["1 × 4096"]),
          row("LM Head", "W", ["4096 × 151936"]),
          row("示意分数", "Y", logits, next(s, 8)),
        ];
      if (i === 1) return temps(s);
      return [
        row("Top-p", "W", ["0.90", `${(100 * keptMass).toFixed(2)}%`]),
        row(
          "归一化",
          "P",
          nucleus.map((n) => n.short),
        ),
        row("抽样", "Y", [p < 0.8 ? "…" : "。 #1773"]),
      ];
    case 4:
      if (!i)
        return [
          row("输入", "X", promptTokens),
          row("并行前向", "KV", ["K₀…₃", "V₀…₃"]),
          row("首词", "Y", [generatedTokens[0]!]),
        ];
      if (i === 1)
        return [
          row("已算", "KV", processedTokens, next(s, 7)),
          row("待送回", "X", ["？"]),
          row("每位置", "P", ["144 KiB", "× 4096"]),
          row("仅 KV", "Y", ["576 MiB"]),
        ];
      if (i === 2)
        return [
          row("事件", "X", ["START", "TTFB", "TTFT", "TTFC"], bellAt(p)),
          row("ms", "Y", [...milestoneMs], bellAt(p)),
        ];
      return [
        row("ID", "X", generatedIds, next(s, 4)),
        row("反分词", "P", generatedTokens, next(s, 4)),
        row("SSE", "Y", ["。", "你呢", "？"], framesAt(s, p).frames - 1),
      ];
    case 5:
      return west(s);
    case 6:
      if (i === 0) {
        const { elapsed, transfer, ready } = bottleneckAt(p);
        return [
          row("GFLOP", "X", [100, 400]),
          row("访存 1 GB", "KV", ["2 ms", "2 ms"]),
          row("计算", "W", ["1 ms", "4 ms"]),
          row(
            "进度",
            "P",
            [
              `${elapsed.toFixed(1)} ms`,
              ready[1] ? "均完成" : transfer === 1 ? "等计算" : elapsed >= 1 ? "等访存" : "并行",
            ],
            1,
          ),
          row("下界", "Y", ["2 ms", "4 ms"], ready[1] ? 1 : ready[0] ? 0 : -1),
        ];
      }
      if (i === 1)
        return [
          row("权重", "W", ["BF16", "W8A8", "W4A8"]),
          row("字节 / 参数", "P", [2, 1, 0.5]),
          row("激活位宽", "X", [16, 8, 8]),
        ];
      if (i === 2)
        return [
          row("搬入", "X", ["GM", "MTE2", "L1", "MTE1", "L0A/B"]),
          row("矩阵", "W", ["Cube", "L0C", "FixPipe", "GM"]),
          row("向量", "Y", ["MTE2", "UB / Vector", "MTE3", "GM"]),
        ];
      return [
        ...overlap(s, true),
        row("910B3 v0.30.0", "Y", [
          `${timing.matmulSpeedup.toFixed(2)}× GEMM`,
          `${timing.segmentSpeedup.toFixed(2)}× 全段`,
        ]),
      ];
    case 7:
      if (i === 0)
        return [
          row("局部", "P", ["3, 2", "5, 4"]),
          row("归约", "Y", ["8, 6", "8, 6"]),
          row("收集", "KV", [3, 2, 5, 4]),
          row("互换", "X", ["3, 5", "2, 4"]),
        ];
      if (i === 1)
        return [
          row("X", "X", [1, 2]),
          row("列切分", "W", ["1, 1", "2, 1"]),
          row("Pᵣ", "P", ["3 × 2", "4 × 3"]),
          row("Y", "Y", [18]),
        ];
      if (i === 2)
        return [
          row("1–16", "X", ["A", "B", "C", "·"], next(s, 4)),
          row("17–32", "W", ["·", "A", "B", "C"], next(s, 4)),
          row("利用", "Y", ["6 / 8", "75%"]),
        ];
      if (i === 3)
        return [
          row("请求", "X", ["A", "B", "C", "D"]),
          row("副本 0", "P", ["A", "C"]),
          row("副本 1", "P", ["B", "D"]),
        ];
      if (i === 4)
        return [
          row("专家", "W", ["E₁", "E₃"]),
          row("Pᵣ", "P", ["4 × .75", "8 × .25"]),
          row("合回", "Y", [5]),
        ];
      return [
        row("P", "X", ["暂留", "确认后释放"]),
        row("D", "KV", ["预分配", "拉取", "排队"], next(s, 3)),
        row("连接器", "Y", ["MooncakeConnectorV1"]),
      ];
    case 8:
      if (!i || i === 2) return memory(i === 2);
      if (i === 1)
        return [
          row("Rank", "X", [0, 1, 2, 3]),
          row("录图 GiB", "W", startup.graph, 3),
          row("首错", "P", ["R3", "OOM"]),
          row("后续", "KV", ["R0–2", "EI0002"]),
        ];
      return [
        row(
          "2 s 窗",
          "X",
          sample.rows.map((r) => r.id),
        ),
        row(
          "TTFT",
          "P",
          sample.rows.map((r) => r.ttft),
          4,
        ),
        row("完成 / 达标", "Y", [`${sample.qps} QPS`, `${sample.goodput} QPS`]),
      ];
    default:
      throw RangeError("未知幕次");
  }
}
