import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DIAGRAM_VISUAL_FACTS, SCENE_VISUAL_FACTS } from "../../content/wiki/visual-facts";
import { COLLECTIVE_INPUT, COLLECTIVE_SUM, COLLECTIVES } from "./scene-collective";
import { FFN } from "./scene-compute-data";
import { sceneAnchorIds } from "./scene-ids";
import {
  ATTENTION,
  ATTENTION_OUTPUT,
  ATTENTION_TOTAL,
  INFERENCE_LESSONS,
  KV_BLOCKS,
  kvOwnership,
  kvRow,
  kvSlot,
  pdHandoff,
} from "./scene-inference";
import { OFFLOAD_C_DATA, OFFLOAD_DATA, OFFLOAD_LESSON, offloadState } from "./scene-optimization";
import {
  DCP_EXAMPLE,
  DCP_OUTPUT,
  DCP_WEIGHTS,
  PARTITIONS,
  PCP_EXAMPLE,
  PCP_QUERIES,
  ppActivations,
  SP_PARTIALS,
  SP_RMS,
  SP_SUM,
} from "./scene-parallel-mechanisms";
import {
  DP_INPUT,
  DP_OUTPUT,
  DP_PRESETS,
  DP_REQUESTS,
  EP_EXPERTS,
  EP_OUTPUT,
  EP_ROUTED,
  EP_WEIGHTS,
  TP_PARTIALS,
  TP_SUM,
  TP_W,
  TP_X,
  tpCellContribution,
} from "./scene-parallel-strategy";
import {
  REQUEST_EDGES,
  REQUEST_INPUT,
  REQUEST_JOURNEY_SECONDS,
  REQUEST_OUTPUT_BATCHES,
  REQUEST_STRUCTURE,
} from "./scene-request-data";
import { RESIDUAL_EXAMPLE } from "./scene-residual-data";

const repoRoot = process.cwd();
const conceptsDir = resolve(repoRoot, "wiki/concepts");

function scanLiveWikiScenes(): { pageId: string; scene: string }[] {
  const entries: { pageId: string; scene: string }[] = [];
  for (const file of readdirSync(conceptsDir).sort()) {
    if (!file.endsWith(".md")) continue;
    const pageId = file.slice(0, -3);
    const md = readFileSync(resolve(conceptsDir, file), "utf8");
    const re = /```wiki-scene\r?\n([^\r\n]+)\r?\n```/g;
    for (const match of md.matchAll(re)) {
      const scene = match[1]?.trim();
      if (scene) entries.push({ pageId, scene });
    }
  }
  return entries;
}

/** 提取 SVG 中所有 <text> 元素的纯文本内容，用于精确计数与逐格校验 */
function extractSvgTextNodes(svg: string): string[] {
  const out: string[] = [];
  for (const match of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) {
    const plain = (match[1] ?? "").replace(/<[^>]+>/g, "").trim();
    if (plain.length > 0) out.push(plain);
  }
  return out;
}

describe("visual-facts · A0 16 景全量真状态提取与核心 SVG 视觉守恒护栏", () => {
  it("全量覆盖现役 14 篇共 16 处 wiki-scene（9 WebGL + 7 2D），完整公共锚点与源码符号 1:1 校验", () => {
    const live = scanLiveWikiScenes();
    expect(live).toHaveLength(16);
    expect(new Set(live.map((e) => e.pageId)).size).toBe(14);
    expect(SCENE_VISUAL_FACTS).toHaveLength(16);

    expect(SCENE_VISUAL_FACTS.filter((f) => f.mediaDecision === "webgl")).toHaveLength(9);
    expect(SCENE_VISUAL_FACTS.filter((f) => f.mediaDecision === "2d-migration")).toHaveLength(7);

    const livePairs = new Set(live.map((e) => `${e.pageId}::${e.scene}`));
    const registeredPairs = new Set(SCENE_VISUAL_FACTS.map((f) => `${f.pageId}::${f.scene}`));
    expect(registeredPairs).toEqual(livePairs);

    for (const fact of SCENE_VISUAL_FACTS) {
      expect(sceneAnchorIds(fact.scene)).toEqual(fact.anchors);
      expect(fact.evidence.length).toBeGreaterThan(0);
      for (const ref of fact.evidence) {
        expect(ref.startsWith("local-scene:")).toBe(true);
        const [relPath, symbol] = ref.slice("local-scene:".length).split("#");
        expect(relPath).toBeTruthy();
        expect(symbol).toBeTruthy();
        const absPath = resolve(repoRoot, relPath!);
        expect(existsSync(absPath), `missing evidence file ${relPath}`).toBe(true);
        const source = readFileSync(absPath, "utf8");
        expect(source, `missing symbol "${symbol}" in ${relPath}`).toContain(symbol!);
      }
    }
  });

  it("核对 #1 token-flow、#2/#3 mHC residual、#4 SwiGLU FFN 完整真状态", () => {
    const tf = SCENE_VISUAL_FACTS.find((f) => f.scene === "token-flow")!;
    const tfIn = tf.inputs as { tokens: string[]; structureIds: string[] };
    expect(REQUEST_INPUT).toEqual(tfIn.tokens);
    expect(REQUEST_STRUCTURE.map((n) => n.id)).toEqual(tfIn.structureIds);
    expect(REQUEST_EDGES).toHaveLength(tf.checkpoints[0]!.expected as number);
    expect(REQUEST_JOURNEY_SECONDS).toBe(tf.checkpoints[1]!.expected);
    expect(REQUEST_OUTPUT_BATCHES).toEqual((tf.output as { batches: unknown }).batches);

    const mhc0 = SCENE_VISUAL_FACTS.find((f) => f.scene === "model-compute:0")!;
    const mhc0In = mhc0.inputs as { streams: number[][]; pre: number[] };
    expect(RESIDUAL_EXAMPLE.input).toEqual(mhc0In.streams);
    expect(RESIDUAL_EXAMPLE.pre).toEqual(mhc0In.pre);
    expect(RESIDUAL_EXAMPLE.merged).toEqual(mhc0.checkpoints[0]!.expected);
    expect(RESIDUAL_EXAMPLE.rms).toBe(mhc0.checkpoints[1]!.expected);
    expect(RESIDUAL_EXAMPLE.normalized).toEqual((mhc0.output as { normalized: number[] }).normalized);

    const mhc3 = SCENE_VISUAL_FACTS.find((f) => f.scene === "model-compute:3")!;
    const mhc3In = mhc3.inputs as { comb: number[][]; post: number[]; delta: number[] };
    expect(RESIDUAL_EXAMPLE.comb).toEqual(mhc3In.comb);
    expect(RESIDUAL_EXAMPLE.post).toEqual(mhc3In.post);
    expect(RESIDUAL_EXAMPLE.delta).toEqual(mhc3In.delta);
    expect(RESIDUAL_EXAMPLE.mixed).toEqual(mhc3.checkpoints[0]!.expected);
    expect(RESIDUAL_EXAMPLE.output).toEqual((mhc3.output as { streams: number[][] }).streams);

    const ffn = SCENE_VISUAL_FACTS.find((f) => f.scene === "model-compute:2")!;
    expect(FFN.input).toEqual((ffn.inputs as { x: number[] }).x);
    expect(FFN.gate).toEqual(ffn.checkpoints[0]!.expected);
    expect(FFN.up).toEqual(ffn.checkpoints[1]!.expected);
    expect(FFN.silu).toEqual(ffn.checkpoints[2]!.expected);
    expect(FFN.product).toEqual(ffn.checkpoints[3]!.expected);
    expect(FFN.output).toEqual(ffn.output);
  });

  it("核对 #5 Attention、#6 Block Table、#7 PD、#8 Offload、#9 Collective 完整真状态", () => {
    const attn = SCENE_VISUAL_FACTS.find((f) => f.scene === "inference-mechanism:0")!;
    expect(ATTENTION.query).toEqual((attn.inputs as { query: number[] }).query);
    expect(ATTENTION_TOTAL).toBeCloseTo(8, 6);
    const expectedAttnOut = attn.output as number[];
    for (let i = 0; i < ATTENTION_OUTPUT.length; i++) {
      expect(ATTENTION_OUTPUT[i]).toBeCloseTo(expectedAttnOut[i]!, 6);
    }

    const bt = SCENE_VISUAL_FACTS.find((f) => f.scene === "inference-mechanism:1")!;
    expect(KV_BLOCKS).toEqual((bt.inputs as { blockTable: number[] }).blockTable);
    expect(kvSlot(6)).toBe(10);
    expect(kvRow(6)).toEqual(bt.checkpoints[0]!.expected);
    const ownExp = bt.checkpoints[1]!.expected as {
      initial: number[];
      shared: number[];
      afterA: number[];
      afterB: number[];
    };
    expect(kvOwnership(0.05).refs).toEqual(ownExp.initial);
    expect(kvOwnership(0.66).refs).toEqual(ownExp.shared);
    expect(kvOwnership(0.83).refs).toEqual(ownExp.afterA);
    expect(kvOwnership(1.0).refs).toEqual(ownExp.afterB);

    const pd = SCENE_VISUAL_FACTS.find((f) => f.scene === "inference-mechanism:2")!;
    expect([...INFERENCE_LESSONS[2].stages]).toEqual(pd.checkpoints[0]!.expected);
    expect(pdHandoff(1.0)).toEqual((pd.output as { finalHandoff: unknown }).finalHandoff);

    const off = SCENE_VISUAL_FACTS.find((f) => f.scene === "inference-mechanism:6")!;
    const offIn = off.inputs as { npuData: number[][]; overwriteC: number[][] };
    expect(OFFLOAD_DATA).toEqual(offIn.npuData);
    expect(OFFLOAD_C_DATA).toEqual(offIn.overwriteC);
    expect([...OFFLOAD_LESSON.stages]).toEqual(off.checkpoints[0]!.expected);
    const offEnd = offloadState(1.0);
    expect({
      hostReady: offEnd.hostReady,
      reclaimed: offEnd.reclaimed,
      allocated: offEnd.allocated,
      loaded: offEnd.loaded,
      ready: offEnd.ready,
      resumed: offEnd.resumed,
    }).toEqual((off.output as { finalState: unknown }).finalState);

    const col = SCENE_VISUAL_FACTS.find((f) => f.scene === "collective-communication")!;
    expect(COLLECTIVE_INPUT).toEqual((col.inputs as { inputGrid: number[][] }).inputGrid);
    expect(COLLECTIVES.map((c) => c.name)).toEqual(col.checkpoints[0]!.expected);
    expect(COLLECTIVE_SUM).toEqual((col.output as { sum: number[] }).sum);
  });

  it("逐格核对 #10 PP、#11 SP、#12 PCP、#13 DCP、#14 TP、#15 DP、#16 EP 全量矩阵与预设", () => {
    const pp = SCENE_VISUAL_FACTS.find((f) => f.scene === "parallel-mechanism:0")!;
    const ppIn = pp.inputs as { groups: number[][]; layer0: number[][] };
    expect(PARTITIONS[0]!.groups).toEqual(ppIn.groups);
    expect(ppActivations(0)).toEqual(ppIn.layer0);
    expect(ppActivations(2)).toEqual(pp.checkpoints[0]!.expected);
    expect(ppActivations(8)).toEqual((pp.output as { layer8: number[][] }).layer8);

    const sp = SCENE_VISUAL_FACTS.find((f) => f.scene === "parallel-mechanism:1")!;
    expect(SP_PARTIALS).toEqual((sp.inputs as { partials: number[][][] }).partials);
    expect(SP_SUM).toEqual(sp.checkpoints[0]!.expected);
    expect(SP_RMS[0]).toBeCloseTo(5, 6);
    expect(SP_RMS[2]).toBeCloseTo(5, 6);

    const pcp = SCENE_VISUAL_FACTS.find((f) => f.scene === "parallel-mechanism:2")!;
    expect(PCP_QUERIES).toEqual((pcp.inputs as { pairedQueries: number[][] }).pairedQueries);
    const contiguous = [
      [0, 1, 2, 3],
      [4, 5, 6, 7],
    ].map((qs) => qs.reduce((s, q) => s + q + 1, 0));
    const paired = PCP_QUERIES.map((qs) => qs.reduce((s, q) => s + q + 1, 0));
    expect({ contiguous, paired }).toEqual(pcp.checkpoints[0]!.expected);
    expect(PCP_EXAMPLE.outputs).toEqual((pcp.output as { outputs: number[][] }).outputs);

    const dcp = SCENE_VISUAL_FACTS.find((f) => f.scene === "parallel-mechanism:3")!;
    expect(DCP_EXAMPLE).toEqual(dcp.checkpoints[0]!.expected);
    expect(DCP_WEIGHTS).toEqual(dcp.checkpoints[1]!.expected);
    expect(DCP_OUTPUT).toBe(25);

    const tp = SCENE_VISUAL_FACTS.find((f) => f.scene === "parallel-mechanism:5")!;
    const tpIn = tp.inputs as { x: number[][]; w: number[][] };
    expect(TP_X).toEqual(tpIn.x);
    expect(TP_W).toEqual(tpIn.w);
    expect(TP_PARTIALS).toEqual(tp.checkpoints[0]!.expected);
    expect(TP_SUM).toEqual(tp.output);
    const focus = tpCellContribution(3, 2);
    expect({ parts: focus.parts, sum: focus.sum }).toEqual(tp.checkpoints[1]!.expected);

    const dp = SCENE_VISUAL_FACTS.find((f) => f.scene === "parallel-mechanism:6")!;
    const dpIn = dp.inputs as { requests: typeof DP_REQUESTS; dpInput: number[][][] };
    expect(DP_REQUESTS).toEqual(dpIn.requests);
    expect(DP_INPUT).toEqual(dpIn.dpInput);
    expect(DP_OUTPUT).toEqual((dp.output as { dpOutput: number[][][] }).dpOutput);
    const actualPresets = Object.fromEntries(
      Object.entries(DP_PRESETS).map(([k, v]) => [
        k,
        v.assignments.map((a) => ({ g: a.groupId, sb: [...a.scoresBefore], sa: [...a.scoresAfter] })),
      ]),
    );
    expect(actualPresets).toEqual(dp.checkpoints[0]!.expected);

    const ep = SCENE_VISUAL_FACTS.find((f) => f.scene === "parallel-mechanism:7")!;
    const epIn = ep.inputs as { experts: typeof EP_EXPERTS; weights: number[] };
    expect(EP_EXPERTS).toEqual(epIn.experts);
    expect(EP_WEIGHTS).toEqual(epIn.weights);
    expect(EP_ROUTED).toEqual(ep.checkpoints[0]!.expected);
    expect(EP_OUTPUT).toEqual((ep.output as { rows: number[][] }).rows);
  });

  it("按节点精确次数与数值频次校验首批核心 SVG 与正文不变量", () => {
    for (const item of DIAGRAM_VISUAL_FACTS) {
      const content = readFileSync(resolve(repoRoot, item.file), "utf8");
      for (const token of item.mustContain ?? []) {
        expect(content, `${item.diagramId} missing "${token}"`).toContain(token);
      }
      for (const forbidden of item.mustNotContain ?? []) {
        expect(content, `${item.diagramId} contains forbidden "${forbidden}"`).not.toContain(forbidden);
      }
      if (item.exactTextCounts) {
        const textNodes = extractSvgTextNodes(content);
        for (const { text, count } of item.exactTextCounts) {
          const actual = textNodes.filter((t) => t === text).length;
          expect(actual, `${item.diagramId} exact <text> count for "${text}"`).toBe(count);
        }
      }
      if (item.mustContainProse || item.mustNotContainProse) {
        const prose = readFileSync(resolve(conceptsDir, `${item.pageId}.md`), "utf8");
        for (const token of item.mustContainProse ?? []) {
          expect(prose, `${item.pageId}.md missing "${token}"`).toContain(token);
        }
        for (const forbidden of item.mustNotContainProse ?? []) {
          expect(prose, `${item.pageId}.md contains forbidden "${forbidden}"`).not.toContain(forbidden);
        }
      }
    }
  });
});
