import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { evaluateDeployPlan } from "../../../sim/modelspec/deployCalculator";
import { extractStructuralHfConfig } from "../../../sim/modelspec/extractStructuralHfConfig";
import { extractStructuralHfConfigFast } from "../../../sim/modelspec/extractStructuralHfConfigFast";
import { buildLayerExecution } from "../../../sim/modelspec/layerExecution";
import { evaluateWorkbenchDeployment } from "../../../sim/pareto/a3/trace/deploymentEvaluator";
import { deploymentSnapshot } from "../../../sim/pareto/a3/workbenchSnapshots";
import { maxBlocksAcrossPagedStages } from "../../../sim/pareto/a3/workbenchV2Deployment";
import { LayerComputeStage } from "../../model/LayerComputeStage";
import { createPlaybackClockStore } from "./playbackClockStore";
import { HbmCapacityRuler } from "./v2/deploy/HbmCapacityRuler";

describe("playbackClockStore, LayerComputeStage M-P2-13/14, paged max blocks, and structural extractor parity", () => {
  it("playbackClockStore preserves immutable snapshot reference stability across seek, togglePlay, setDuration, and dispose", () => {
    const store = createPlaybackClockStore({ initialClockMs: 120, durationMs: 1000, initialSpeed: 2 });
    const snap0 = store.getSnapshot();
    expect(snap0).toEqual({ clockMs: 120, durationMs: 1000, playing: false, speed: 2 });
    expect(store.getSnapshot()).toBe(snap0);
    expect(store.getServerSnapshot()).toBe(snap0);

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    // Redundant setClock does not emit
    store.setClock(120);
    expect(notifications).toBe(0);

    // Seek clamps and pauses
    store.seek(1500);
    expect(store.getSnapshot().clockMs).toBe(1000);
    expect(store.getSnapshot().playing).toBe(false);
    expect(notifications).toBe(1);

    // togglePlay at end resets to 0
    store.togglePlay();
    expect(store.getSnapshot().clockMs).toBe(0);
    expect(store.getSnapshot().playing).toBe(true);

    store.setDuration(500);
    expect(store.getSnapshot().durationMs).toBe(500);
    store.seek(450);
    expect(store.getSnapshot().playing).toBe(false);
    expect(store.getSnapshot().clockMs).toBe(450);

    unsub();
    store.dispose();
    store.seek(10);
    expect(store.getSnapshot().clockMs).toBe(450);
  });

  it("GPT P2-6 & P3-1: playbackClockStore.stop() stays re-entrant across React 19 StrictMode effect remounts and HbmCapacityRuler preserves u=0.925 precision", () => {
    const store = createPlaybackClockStore({ initialClockMs: 50, durationMs: 1000, initialSpeed: 1 });
    // Simulate React 19 StrictMode: mount -> subscribe -> effect cleanup (stop) -> remount subscribe
    let calls = 0;
    const unsub1 = store.subscribe(() => {
      calls += 1;
    });
    store.setPlaying(true);
    expect(store.getSnapshot().playing).toBe(true);
    unsub1();
    store.stop();
    expect(store.getSnapshot().playing).toBe(false);

    // After StrictMode cleanup, re-subscribing and seeking/playing MUST still work (not frozen!)
    const unsub2 = store.subscribe(() => {
      calls += 1;
    });
    store.seek(320);
    expect(store.getSnapshot().clockMs).toBe(320);
    store.togglePlay();
    expect(store.getSnapshot().playing).toBe(true);
    expect(calls).toBeGreaterThanOrEqual(3);
    unsub2();
    store.stop();

    // GPT P3-1: HbmCapacityRuler preserves custom u=0.925 instead of rounding to 0.93 and falling back to 0.85
    const rep = evaluateWorkbenchDeployment({
      model: { presetId: "qwen3-8b" },
      overrides: {
        topology: "pd",
        tpSize: 2,
        decodeTpSize: 1,
        prefillInstances: 2,
        decodeInstances: 2,
        maxModelLen: 8192,
        decodeMaxModelLen: 8192,
        gpuMemoryUtilization: 0.925,
      },
    });
    const host = deploymentSnapshot(rep).hosts[0]!;
    const die = host.dies[0]!;
    const rulerHtml = renderToStaticMarkup(
      createElement(HbmCapacityRuler, { host, die, onChangeUtil: () => {} }),
    );
    expect(rulerHtml).toContain('<option value="0.925" selected="">0.925</option>');
    expect(rulerHtml).not.toContain('<option value="0.85" selected="">');
  });

  it("M-P2-13 & M-P2-14: LayerComputeStage distinguishes batched Decode / non-MatMul Norm from 1-row GEMV and renders MLA c_KV + k_pe", () => {
    const mlaModel = getCatalogModel("deepseek-v3.2") ?? getCatalogModel("glm-5-3-flash")!;
    const decodeExec = buildLayerExecution(mlaModel.spec, 0, {
      phase: "decode",
      prefillTokens: 512,
      decodeBatch: 16,
      contextLen: 1024,
      tp: 4,
      ep: 4,
      pp: 1,
      dp: 1,
      weightBytes: 1,
      kvBytes: 1,
    });
    expect(decodeExec.kvMode).toBe("mla");
    expect(decodeExec.mlaSplit?.latentDim).toBeGreaterThan(0);

    // Non-MatMul RMSNorm vector step -> must NOT be labeled as 1-row GEMV
    const normIdx = decodeExec.steps.findIndex((s) => s.unit === "vector");
    expect(normIdx).toBeGreaterThanOrEqual(0);
    const normHtml = renderToStaticMarkup(
      createElement(LayerComputeStage, {
        plan: decodeExec,
        stepIndex: normIdx,
        initialFraction: 0.5,
        inspectedRank: 0,
        onSelectStep: () => {},
      }),
    );
    expect(normHtml).not.toContain("单行 GEMV (1×H)");
    expect(normHtml).toContain("逐元素 / 归约");

    // Batched decode MatMul step (B=16) -> must label as 小批 GEMM rather than 1-row GEMV
    const matmulIdx = decodeExec.steps.findIndex((s) => s.unit === "cube");
    expect(matmulIdx).toBeGreaterThanOrEqual(0);
    const mlaHtml = renderToStaticMarkup(
      createElement(LayerComputeStage, {
        plan: decodeExec,
        stepIndex: matmulIdx,
        initialFraction: 0.5,
        inspectedRank: 0,
        onSelectStep: () => {},
      }),
    );
    expect(mlaHtml).toContain("小批 GEMM (B=16)");
    expect(mlaHtml).not.toContain("单行 GEMV (1×H)");
    expect(mlaHtml).toContain("c_KV");
  });

  it("#74 P2 #2: maxBlocksAcrossPagedStages returns max blocks across paged PP stages even when stage 0 has 0 paged layers", () => {
    const hybridModel = getCatalogModel("qwen3.5-397b-a17b") ?? getCatalogModel("kimi-k2.5")!;
    const plan = evaluateDeployPlan({
      model: hybridModel.spec,
      cardId: "a3-die64g",
      weightPrecision: "w4a8",
      tpSize: 4,
      dpSize: 1,
      ppSize: 4,
      enableEp: true,
      maxModelLen: 8192,
    });
    const q2 = plan.fourQuestions.q2Capacity;
    const blocks = maxBlocksAcrossPagedStages(q2, 4096);
    expect(blocks).toBeGreaterThan(0);
    if (q2.ppStageSlices && q2.ppStageSlices.length > 0) {
      const syntheticQ2 = {
        effectiveBlockSize: q2.effectiveBlockSize,
        ppStageSlices: [
          {
            ...q2.ppStageSlices[0]!,
            layout: {
              ...q2.ppStageSlices[0]!.layout,
              pagedLayerCount: 0,
              numPagedLayers: 0,
              bytesPerBlock: 0,
            },
          },
          ...q2.ppStageSlices,
        ],
      };
      expect(maxBlocksAcrossPagedStages(syntheticQ2, 4096)).toBe(blocks);
    }
  });

  it("extractStructuralHfConfig and extractStructuralHfConfigFast produce identical clean output and reject secret-like architectures", () => {
    const sample = {
      model_type: "qwen3",
      architectures: ["Qwen3ForCausalLM", "sk_live_secret1234567890", "api_key_leak"],
      hidden_size: 4096,
      intermediate_size: 12288,
      num_hidden_layers: 32,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      vocab_size: 151936,
      max_position_embeddings: 32768,
      _name_or_path: "/private/corp/secret-checkpoint",
    };
    const full = extractStructuralHfConfig(sample);
    const fast = extractStructuralHfConfigFast(sample);
    expect(fast).toEqual(full);
    expect(full.architectures).toEqual(["Qwen3ForCausalLM"]);
    expect(full._name_or_path).toBeUndefined();
  });
});
