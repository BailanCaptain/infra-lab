import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseVllmServeCommand } from "../../sim/doctor/cliParser";
import { runPdConfigDoctor, runSingleConfigDoctor } from "../../sim/doctor/configDoctor";
import { analyzeSingleUpgradeRadar } from "../../sim/doctor/upgradeRadar";
import { analyzeKvPerToken } from "../../sim/modelspec/analyze";
import {
  buildCurrentPlanCliHint,
  evaluateDeployPlan,
  extractDoctorModelTraitsFromSpec,
  resolveDoctorModelTraits,
  WAVE4_DEMO_PRESETS,
} from "../../sim/modelspec/deployCalculator";
import { extractStructuralHfConfig, parseHfConfig } from "../../sim/modelspec/parseHfConfig";
import { parseAscendStartupLog, reconcileStartupLog } from "../../sim/modelspec/startupLogParser";
import { admissionFixture } from "../../sim/modelspec/testFixtures/swa";
import { estimateHcclDomainMemory } from "../../sim/rules/hcclAccounting";
import { analyzeTroubleshootInput } from "../../sim/troubleshoot/logAnalyzer";
import { judgeWarGameSubmission } from "../../sim/wargame/judge";
import { getWarGameScenario } from "../../sim/wargame/scenarios";
import { lazyWeight, weightAt } from "../../sim/weights";
import {
  buildCalculatorReturnToFromDeploy,
  buildHardwareDeployHrefFromCommand,
  computeHardwareNodeSlotLayout,
  extractPrimaryOverlayPayload,
  matchDeployPresetModelKey,
  parseHardwareDeployOverlayAny,
} from "../model/hardwareDeployOverlay";
import { toCouplingTraitOverride } from "./ConfigDoctorView";
import { DeployCalculatorView } from "./DeployCalculatorView";
import {
  buildCalculatorQueryParams,
  buildDeployChatAnalysis,
  buildDoctorShareLink,
  buildTroubleshootChatAnalysis,
  parseCalculatorQueryParams,
  parseCustomModelParam,
  parseDoctorQueryParams,
  serializeCustomModelForShare,
} from "./workbenchHandoff";

function extractDeployPayload(href: string | null) {
  expect(href).not.toBeNull();
  const qs = href!.slice(href!.indexOf("?") + 1);
  const params = new URLSearchParams(qs);
  const parsed = parseHardwareDeployOverlayAny(params.get("deploy"));
  expect(parsed).not.toBeNull();
  return extractPrimaryOverlayPayload(parsed!);
}

describe("GPT-6.2-Astra Cross-Workbench Audit Regressions (P1 & P2)", () => {
  it("P1-1 & P1-9: validates maxModelLen <= maxPosition, batchedTokens >= maxSeqs, GQA divisibility, and finite inputs", () => {
    const overCtx = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a2-64g",
      tpSize: 4,
      maxModelLen: 131072,
    });
    expect(overCtx.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(
      overCtx.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-max-model-len-exceeds-pos-embeddings"),
    ).toBe(true);

    const badBatch = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a2-64g",
      tpSize: 1,
      maxNumBatchedTokens: 256,
      maxNumSeqs: 512,
    });
    expect(badBatch.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(
      badBatch.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-batched-tokens-lt-max-seqs"),
    ).toBe(true);

    const nanUtil = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a2-64g",
      gpuMemoryUtilization: Number.NaN,
    });
    expect(nanUtil.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(Number.isFinite(nanUtil.fourQuestions.q2Capacity.kvPoolPointBytes)).toBe(true);

    expect(() =>
      parseHfConfig({
        model_type: "qwen3",
        hidden_size: 4096,
        num_hidden_layers: 2,
        num_attention_heads: 32,
        num_key_value_heads: 3,
        head_dim: 128,
        intermediate_size: 12288,
        vocab_size: 151936,
      }),
    ).toThrow(/整除/);

    expect(() =>
      parseHfConfig({
        model_type: "qwen3",
        hidden_size: 4096,
        num_hidden_layers: 2,
        num_attention_heads: 32,
        num_key_value_heads: 8,
        head_dim: -128,
        intermediate_size: 12288,
        vocab_size: 151936,
      }),
    ).toThrow(/head_dim/);

    const sc2 = getWarGameScenario("910b3-u090-aclgraph-oom");
    const badCase2 = `${sc2.initialCommand.replace("0.95", "0.88")} --max-num-batched-tokens 128 --max-num-seqs 512`;
    expect(
      judgeWarGameSubmission({
        scenarioId: "910b3-u090-aclgraph-oom",
        selectedOptionId: "C",
        commandText: badCase2,
      }).passed,
    ).toBe(false);
  });

  it("P1-2 & P1-3: preserves exact cardId (a2-32g) and weightPrecision (w8a8 / w4a8 / fp8_block) across CLI -> 3D handoff", () => {
    const planA2_32 = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a2-32g",
      weightPrecision: "bf16",
      tpSize: 1,
      maxModelLen: 4096,
      gpuMemoryUtilization: 0.92,
    });
    const cliA2 = buildCurrentPlanCliHint(planA2_32);
    const p32 = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(cliA2, {
        cardId: "a2-32g",
        hardwareFamily: "A2",
        allowBlocked: true,
      }),
    );
    expect(p32.cardId).toBe("a2-32g");
    expect(p32.cardGiB).toBe(32);

    const planStaticW8 = evaluateDeployPlan({
      model: "Qwen3-30B-A3B",
      cardId: "a2-64g",
      weightPrecision: "w8a8",
      tpSize: 4,
      enableEp: true,
      maxModelLen: 4096,
    });
    const pStaticW8 = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(buildCurrentPlanCliHint(planStaticW8), {
        cardId: "a2-64g",
        weightPrecisionOverride: "w8a8",
        allowBlocked: true,
      }),
    );
    expect(pStaticW8.calc?.weightPrecision).toBe("w8a8");
    expect(pStaticW8.weightGiB).toBeCloseTo(planStaticW8.stages[2].pointEstimateBytes / 1024 ** 3, 2);

    const planFp8 = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "950dt-128g",
      weightPrecision: "fp8_block",
      tpSize: 4,
      maxModelLen: 4096,
    });
    const cliFp8 = buildCurrentPlanCliHint(planFp8);
    expect(cliFp8).toContain("--quantization fp8");
    const pFp8 = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(cliFp8, { hardwareFamily: "A5", allowBlocked: true }),
    );
    expect(pFp8.calc?.weightPrecision).toBe("fp8_block");
  });

  it("P1-4, P1-5, P1-6 & P1-8: detects PD checkpoint mismatch, bills MLA INT8 at 640 B, accounts shared_expert_dp, and 0-indexes DeepSeek moe_layer_freq", () => {
    const kvP = `'{"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer","kv_connector_extra_config":{"prefill":{"tp_size":1,"dp_size":1},"decode":{"tp_size":1,"dp_size":1,"pp_size":1}}}'`;
    const kvD = kvP.replace("kv_producer", "kv_consumer");
    const pdMismatch = runPdConfigDoctor(
      `vllm serve Qwen/Qwen3-8B -tp 1 --kv-transfer-config ${kvP}`,
      `vllm serve Qwen/Qwen3-32B -tp 1 --kv-transfer-config ${kvD}`,
      { hardwareFamily: "A2", decodeHardwareFamily: "A2", version: "v0.30.0" },
    );
    expect(pdMismatch.hasBlockers).toBe(true);
    expect(pdMismatch.errors.some((e) => e.id === "pd-model-checkpoint-mismatch")).toBe(true);

    const mlaC8 = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      tpSize: 8,
      ppSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      kvCacheDtype: "int8",
    });
    expect(mlaC8.wave4Arch.mla?.latentBytesPerTokenPerLayer).toBe(640);

    const pSharded = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(
        `vllm serve deepseek-ai/DeepSeek-V3 -tp 8 -pp 2 --enable-expert-parallel --quantization ascend --max-model-len 4096`,
        { hardwareFamily: "A3", allowBlocked: true },
      ),
    );
    const pReplicated = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(
        `vllm serve deepseek-ai/DeepSeek-V3 -tp 8 -pp 2 --enable-expert-parallel --quantization ascend --max-model-len 4096 --additional-config '{"enable_shared_expert_dp":true}'`,
        { hardwareFamily: "A3", allowBlocked: true },
      ),
    );
    expect(pReplicated.weightGiB).toBeGreaterThan(pSharded.weightGiB + 1.0);

    const dsBase = WAVE4_DEMO_PRESETS.find((d) => d.id === "deepseek-v3-mla")!.config;
    const dsFreq2 = parseHfConfig({
      ...dsBase,
      model_type: "deepseek_v2",
      num_hidden_layers: 4,
      first_k_dense_replace: 1,
      moe_layer_freq: 2,
    });
    expect(dsFreq2.layers.map((l) => l.mlp.kind)).toEqual(["dense", "dense", "moe", "dense"]);
  });

  it("P2 fixes: HCCL_BUFFSIZE, throughput parity, auto maxModelLen, visibleDevices slot 3, UTC offsets, global_rank, 64-bit lazyWeight, and CASE-05 bounds", () => {
    const lowBuff = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(
        "HCCL_BUFFSIZE=200 vllm serve Qwen/Qwen3-30B-A3B -tp 4 --enable-expert-parallel --quantization ascend",
        { hardwareFamily: "A2", allowBlocked: true },
      ),
    );
    const highBuff = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(
        "HCCL_BUFFSIZE=1024 vllm serve Qwen/Qwen3-30B-A3B -tp 4 --enable-expert-parallel --quantization ascend",
        { hardwareFamily: "A2", allowBlocked: true },
      ),
    );
    // A2 EP4 uses ALLGATHER. The explicit buffers ignore HCCL_BUFFSIZE.
    expect(highBuff.runtimeGiB).toBe(lowBuff.runtimeGiB);
    expect(highBuff.calc?.hcclBuffsizeMiB).toBe(1024);
    expect(lowBuff.calc?.hcclBuffsizeMiB).toBe(200);
    // A3 warms MC2. HCCL_BUFFSIZE applies to send and receive on this path.
    const mc2 = (size: number) =>
      extractDeployPayload(
        buildHardwareDeployHrefFromCommand(
          `HCCL_BUFFSIZE=${size} vllm serve Qwen/Qwen3-30B-A3B -tp 4 --enable-expert-parallel --quantization ascend`,
          { cardId: "a3-die64g", allowBlocked: true },
        ),
      );
    const delta = mc2(1024).runtimeGiB - mc2(200).runtimeGiB;
    expect(delta).toBeGreaterThan(0.4);
    expect(delta).toBeCloseTo((2 * (1024 - 200)) / 1024, 2);

    const thrImplicit = extractDeployPayload(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B --performance-mode throughput", {
        hardwareFamily: "A5",
      }),
    );
    const thrExplicit = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(
        "vllm serve Qwen/Qwen3-8B --max-num-batched-tokens 4096 --max-num-seqs 512",
        { hardwareFamily: "A5" },
      ),
    );
    expect(thrImplicit.kvGiB).toBe(thrExplicit.kvGiB);

    const autoLen = extractDeployPayload(
      buildHardwareDeployHrefFromCommand(
        "ASCEND_RT_VISIBLE_DEVICES=6,7 vllm serve Qwen/Qwen3-8B -tp 2 --max-model-len auto --block-size 64",
        { hardwareFamily: "A3" },
      ),
    );
    expect(autoLen.calc?.maxModelLen).toBeUndefined();
    expect(autoLen.calc?.blockSize).toBe(64);
    expect(buildCalculatorReturnToFromDeploy(autoLen)).toContain("bs=64");
    const slotLayout = computeHardwareNodeSlotLayout(autoLen);
    expect(slotLayout.slots[0]?.active).toBe(false);
    expect(slotLayout.slots[3]?.active).toBe(true);

    const radar = analyzeSingleUpgradeRadar(
      parseVllmServeCommand('VLLM_ASCEND_ENABLE_NZ=0 vllm serve Qwen/Qwen3-8B --compilation-config "$GRAPH"'),
      { fromVersion: "v0.23.0", toVersion: "v0.30.0" },
    );
    expect(radar.recommendedSingleCommand).toContain("--compilation-config");

    const ckptOnly = reconcileStartupLog(
      evaluateDeployPlan({ model: "Qwen3-8B", cardId: "a2-64g", tpSize: 4 }),
      parseAscendStartupLog("Checkpoint size: 16 GiB"),
    );
    expect(ckptOnly.byKey.weights.status).toBe("missing");

    const utcDiag = analyzeTroubleshootInput(
      [
        "2026-05-01T10:00:00+08:00 (Worker_TP0 pid=510) global_rank=5 RuntimeError: NPU out of memory",
        "2026-05-01T03:00:00+00:00 [Rank 1] EI0006 Notify wait execute timeout",
      ].join("\n"),
    );
    expect(utcDiag.firstFaultVerdict.rank).toBe(5);
    expect(utcDiag.firstFaultVerdict.timelineEvents?.find((e) => e.rank === 1)?.kind).toBe(
      "confirmed-cascade",
    );

    const bigW = lazyWeight("embedding", [262144, 32768], ["vocab", "hidden"], 0.02);
    expect(weightAt(bigW, 0, 0)).not.toBe(weightAt(bigW, 131072, 0));

    const sc5 = getWarGameScenario("exit-137-cgroup-sigkill");
    const badDevs5 = sc5.initialCommand
      .replace("CUDA_VISIBLE_DEVICES=0,1,2,3", "ASCEND_RT_VISIBLE_DEVICES=16,17,18,19")
      .replace("--shm-size=64m", "--shm-size=16g")
      .replace("--memory=32g", "--memory=128g");
    expect(
      judgeWarGameSubmission({
        scenarioId: "exit-137-cgroup-sigkill",
        selectedOptionId: "B",
        commandText: badDevs5,
      }).passed,
    ).toBe(false);

    const singleEagerOverride = runSingleConfigDoctor(
      `vllm serve Qwen/Qwen3-8B --enforce-eager --compilation-config '{"cudagraph_mode":"FULL_AND_PIECEWISE"}'`,
      { mode: "full", hardwareFamily: "A2", version: "v0.30.0" },
    );
    expect(singleEagerOverride.effectiveInput.cudagraphMode).toBe("NONE");
  });

  it("Red-Team B1 P1-3, P2-6 & P2-9: 3D->Calculator round-trip for GLM-5.3-Flash & DeepSeek-V4.1-Flash, HCCL 1,250 vs 450 MiB, and >4096-rank share/3D cap", () => {
    // P1-3: Doctor -> 3D -> 去部署算账台微调 -> 3D preserves glm-5-3-flash & deepseek-v4-1-flash (never resets to qwen3-8b)
    for (const [cmd, expectedKey] of [
      [
        "vllm serve zai-org/GLM-5.3-Flash -tp 8 --enable-expert-parallel --quantization w8a8_dynamic",
        "glm-5-3-flash",
      ],
      [
        "vllm serve deepseek-ai/DeepSeek-V4.1-Flash-1017 -tp 4 --data-parallel-size 4 --enable-expert-parallel --quantization w8a8_dynamic",
        "deepseek-v4-1-flash",
      ],
    ] as const) {
      const href3d = buildHardwareDeployHrefFromCommand(cmd, {
        hardwareFamily: "A3",
        allowBlocked: true,
      })!;
      const payload = extractDeployPayload(href3d);
      expect(payload.modelKey).toBe(expectedKey);

      const returnTo = buildCalculatorReturnToFromDeploy(payload);
      const calcParams = new URLSearchParams(returnTo.slice("/tools?".length));
      expect(parseCalculatorQueryParams(calcParams).presetId).toBe(expectedKey);

      const html = renderToStaticMarkup(
        createElement(DeployCalculatorView, { mode: "full", searchParams: calcParams }),
      );
      const hrefMatch =
        /data-testid="calc-open-3d-hardware"[^>]*href="([^"]+)"|href="([^"]+)"[^>]*data-testid="calc-open-3d-hardware"/.exec(
          html,
        );
      expect(hrefMatch).not.toBeNull();
      const rawHref = (hrefMatch![1] ?? hrefMatch![2] ?? "").replace(/&amp;/g, "&");
      const roundTripPayload = extractDeployPayload(rawHref);
      expect(roundTripPayload.modelKey).toBe(expectedKey);
    }

    // P2-6: Distinguish 7 configured groups (1,250 MiB with nested group_name) vs 450 MiB conditional reuse lower bound
    const plan30B = evaluateDeployPlan({
      model: "qwen3-30b-a3b",
      cardId: "a2-64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 4,
      dpSize: 1,
      enableEp: true,
      version: "v0.30.0",
    });
    expect(plan30B.hcclEstimate.configuredGroupCount).toBe(7);
    expect(plan30B.hcclEstimate.totalConfiguredMiB).toBe(1250);
    expect(plan30B.hcclEstimate.conditionalReuseLowerBoundMiB).toBe(450);
    expect(plan30B.hcclEstimate.nestedGroupNamePreventsCrossNameReuse).toBe(true);
    expect(plan30B.stages[4].notes[0]).toContain("1,250 MiB");
    expect(plan30B.stages[4].notes[0]).toContain("450 MiB");
    const withNestedKey = estimateHcclDomainMemory(
      {
        hardwareFamily: "A2",
        tpSize: 4,
        dpSize: 1,
        isMoe: true,
        enableExpertParallel: true,
        preserveNestedGroupNameInKey: true,
      },
      "v0.30.0",
    );
    expect(withNestedKey.uniqueMaterializedGroups).toHaveLength(7);
    expect(withNestedKey.totalMaterializedMiB).toBe(1250);

    // P2-9: TP16 * PP4 * DP64 * PCP2 = 8,192 (> 4,096) preserves share URL dims & renders 3D rank cap notice instead of broken link
    const share8192 = buildCalculatorQueryParams({
      presetId: "qwen3-32b",
      cardId: "a3-die64g",
      tpSize: 16,
      ppSize: 4,
      dpSize: 64,
      pcpSize: 2,
      dcpSize: 2,
    });
    expect(share8192.get("tp")).toBe("16");
    expect(share8192.get("pp")).toBe("4");
    expect(share8192.get("dp")).toBe("64");
    expect(share8192.get("pcp")).toBe("2");
    expect(share8192.get("dcp")).toBe("2");
    expect(parseCalculatorQueryParams(share8192)).toMatchObject({
      tpSize: 16,
      ppSize: 4,
      dpSize: 64,
      pcpSize: 2,
      dcpSize: 2,
    });
    const html8192 = renderToStaticMarkup(
      createElement(DeployCalculatorView, { mode: "full", searchParams: share8192 }),
    );
    expect(html8192).toContain('data-testid="calc-open-3d-hardware-cap-notice"');
    expect(html8192).toContain("4,096");
    expect(html8192).toContain("8,192");
    expect(html8192).not.toContain('data-testid="calc-open-3d-hardware"');
  });

  it("Red-Team Round-2 B1 (2a, 2b, 2c): DeepSeek-V4.1-Flash 40-MoE OOM + 4-source CED shared KV, GLM-5.3-Flash preset vs official-config.json 1:1 parity, and strict numeric string/negative rejection", () => {
    // On the real 40-layer checkpoint the weights alone exceed the budget.
    const dsPresetCfg = WAVE4_DEMO_PRESETS.find((p) => p.id === "deepseek-v4-1-flash")!.config;
    const dsSpec = parseHfConfig(dsPresetCfg);
    expect(dsSpec.layers.every((l) => l.mlp.kind === "moe")).toBe(true);

    const dsTightInput = {
      cardId: "a3-die64g",
      tpSize: 4,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      enforceEager: true,
      gpuMemoryUtilization: 0.75,
      maxModelLen: 2048,
      maxNumSeqs: 8,
      maxNumBatchedTokens: 512,
    } as const;
    const dsTightPlan = evaluateDeployPlan({ ...dsTightInput, model: "deepseek-v4-1-flash" });
    expect(dsTightPlan.fourQuestions.q2Capacity.oomStatus).toBe("weights_exceed_budget");
    const boundary = evaluateDeployPlan({ ...dsTightInput, model: admissionFixture }).fourQuestions
      .q2Capacity;
    expect(boundary.oomStatus).toBe("non_kv_exceeds_budget");
    expect(boundary.usableBlocksPoint).toBe(0);
    expect(boundary.totalKvTokenSlotsPoint).toBe(0);
    expect(dsTightPlan.fourQuestions.q2Capacity.usableBlocksPoint).toBe(0);
    expect(dsTightPlan.fourQuestions.q2Capacity.totalKvTokenSlotsPoint).toBe(0);

    // 2a(2): 4 shared main-KV sources [2, 8, 14, 20] (2:1 on first 3, 1:1 on 4th) + Ascend cache_config.py physical pool stride
    const dsKvBreakdown = analyzeKvPerToken(dsSpec);
    expect(dsKvBreakdown.bytesPerToken).toBe(2885); // 3 * 577 + 1154 = 2,885 B/tok (NOT 40 * 1,282 = 51,280 B/tok)

    const dsFitA3 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    expect(dsFitA3.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(dsFitA3.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(540_928); // get_deepseek_v41_pool_bytes_per_block == 3*131072 + 147712
    expect(dsFitA3.fourQuestions.q2Capacity.perTokenPagedKvBytes).toBe(4226);

    const dsFitA5 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "950dt-128g",
      tpSize: 8,
      dpSize: 1,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    expect(dsFitA5.fourQuestions.q2Capacity.oomStatus).toBe("fits");
    expect(dsFitA5.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(462_848); // A5 packed cache: 3*131072 + 69632
    expect(dsFitA5.fourQuestions.q2Capacity.perTokenPagedKvBytes).toBe(3616);

    // 2b: GLM-5.3-Flash preset and bundled official-config.json upload match 100% on KV capacity & stages
    const officialGlmRaw = JSON.parse(
      readFileSync("public/experiences/glm-flow/reference/official-config.json", "utf8"),
    );
    const glmCommonInput = {
      cardId: "a3-die64g" as const,
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic" as const,
    };
    const glmFromPreset = evaluateDeployPlan({ ...glmCommonInput, model: "glm-5-3-flash" });
    const glmFromUpload = evaluateDeployPlan({ ...glmCommonInput, model: officialGlmRaw });
    const glmFromCompact = evaluateDeployPlan({
      ...glmCommonInput,
      model: extractStructuralHfConfig(officialGlmRaw),
    });
    expect(analyzeKvPerToken(glmFromPreset.spec).bytesPerToken).toBe(11_968); // 11 * (1024 + 128*2/4) = 11 * 1088 logical payload
    expect(glmFromPreset.fourQuestions.q2Capacity.effectiveBlockSize).toBe(640); // auto hybrid alignment: 128 * ceil(542720 / 131072) = 640
    expect(glmFromPreset.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(8_314_880); // 12 * 655360 + 11 * 40960 physical page-padded BlockPool (no MTP)
    expect(glmFromPreset.fourQuestions.q2Capacity.perTokenPagedKvBytes).toBe(12_992);
    expect(glmFromUpload.fourQuestions.q2Capacity.perTokenPagedKvBytes).toBe(
      glmFromPreset.fourQuestions.q2Capacity.perTokenPagedKvBytes,
    );
    expect(glmFromUpload.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(
      glmFromPreset.fourQuestions.q2Capacity.kvBytesPerBlock,
    );
    expect(glmFromUpload.fourQuestions.q2Capacity.usableBlocksPoint).toBe(
      glmFromPreset.fourQuestions.q2Capacity.usableBlocksPoint,
    );
    expect(glmFromUpload.fourQuestions.q2Capacity.totalKvTokenSlotsPoint).toBe(
      glmFromPreset.fourQuestions.q2Capacity.totalKvTokenSlotsPoint,
    );
    expect(glmFromCompact.fourQuestions.q2Capacity.totalKvTokenSlotsPoint).toBe(
      glmFromPreset.fourQuestions.q2Capacity.totalKvTokenSlotsPoint,
    );
    expect(glmFromUpload.stages.map((s) => s.pointEstimateBytes)).toEqual(
      glmFromPreset.stages.map((s) => s.pointEstimateBytes),
    );

    // 2c: Explicit invalid string or negative dimensions throw instead of silently falling back to defaults
    expect(() =>
      parseHfConfig({
        model_type: "qwen3_moe",
        hidden_size: 2048,
        intermediate_size: 6144,
        moe_intermediate_size: 1536,
        num_hidden_layers: 12,
        num_attention_heads: 16,
        num_key_value_heads: 4,
        vocab_size: 151936,
        num_experts: 2,
        num_experts_per_tok: "8",
      }),
    ).toThrow(/num_experts_per_tok/);
    expect(() =>
      parseHfConfig({
        model_type: "deepseek_v3",
        hidden_size: 7168,
        intermediate_size: 18432,
        moe_intermediate_size: 2048,
        num_hidden_layers: 4,
        num_attention_heads: 128,
        vocab_size: 129280,
        n_routed_experts: 256,
        kv_lora_rank: "-64",
      }),
    ).toThrow(/kv_lora_rank/);

    // Round-3 P1-1: DeepSeek-V4.1-Flash admission includes 1 compressor block + 10 SWA groups * 1,025 blocks = 11,275 (> 11,264 usable)
    const dsR3Admission = evaluateDeployPlan({
      model: admissionFixture,
      cardId: "a3-die64g",
      tpSize: 16,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      enforceEager: true,
      gpuMemoryUtilization: 0.5886,
      maxModelLen: 131_072,
      maxNumBatchedTokens: 131_072,
      maxNumSeqs: 1,
    });
    expect(dsR3Admission.fourQuestions.q2Capacity.usableBlocksPoint).toBe(11_264);
    expect(dsR3Admission.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(11_275);
    expect(dsR3Admission.fourQuestions.q2Capacity.oomStatus).toBe("insufficient_for_single_max_len_seq");

    // Round-3 P1-2: GLM-5.3-Flash 1M-token full history at 640-tok hybrid block requires >= 13,661,347,840 B physical BlockPool and rejects tight u=0.42
    const glmR3LongUpload = evaluateDeployPlan({
      model: officialGlmRaw,
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      enforceEager: true,
      gpuMemoryUtilization: 0.42,
      maxModelLen: 1_048_576,
      maxNumBatchedTokens: 512,
      maxNumSeqs: 1,
    });
    const glmR3LongPreset = evaluateDeployPlan({
      model: "glm-5-3-flash",
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      enforceEager: true,
      gpuMemoryUtilization: 0.42,
      maxModelLen: 1_048_576,
      maxNumBatchedTokens: 512,
      maxNumSeqs: 1,
    });
    expect(
      glmR3LongUpload.fourQuestions.q2Capacity.blocksPerMaxSeq *
        glmR3LongUpload.fourQuestions.q2Capacity.kvBytesPerBlock,
    ).toBeGreaterThanOrEqual(13_661_347_840);
    expect(glmR3LongUpload.fourQuestions.q2Capacity.oomStatus).toBe("insufficient_for_single_max_len_seq");
    expect(glmR3LongPreset.fourQuestions.q2Capacity.oomStatus).toBe("insufficient_for_single_max_len_seq");

    // Round-3 P2-2: Generic kvCacheDtype="int8" does NOT alter pinned CED hardware layouts (540,928 on A3; 462,848 on A5)
    const dsInt8A3 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      kvCacheDtype: "int8",
    });
    const dsInt8A5 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "950dt-128g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      kvCacheDtype: "int8",
    });
    expect(dsInt8A3.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(540_928);
    expect(dsInt8A5.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(462_848);

    // Round-3 P2-3: Non-integer elements in kv_source_layer_ids (e.g. ["2", 8, 14, 20]) throw instead of mutating on round-trip
    expect(() =>
      parseHfConfig({
        ...dsPresetCfg,
        text_config: { ...(dsPresetCfg.text_config as object), kv_source_layer_ids: ["2", 8, 14, 20] },
      }),
    ).toThrow(/kv_source_layer_ids/);

    // Round-7 P1-1 & P1-2: GLM startup validation blocks explicit nulls (not just false/invalid) AND preserves all guard fields + nulls across share round-trip
    const glmPresetCfg = extractStructuralHfConfig(officialGlmRaw);
    const applyGlmOverride = (override: Record<string, unknown>) =>
      glmPresetCfg.text_config && typeof glmPresetCfg.text_config === "object"
        ? { ...glmPresetCfg, text_config: { ...(glmPresetCfg.text_config as object), ...override } }
        : { ...glmPresetCfg, ...override };
    const evalGlm = (modelJson: string) =>
      evaluateDeployPlan({
        model: JSON.parse(modelJson) as Record<string, unknown>,
        cardId: "a3-die64g",
        weightPrecision: "w8a8_dynamic",
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        enforceEager: true,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
      });

    for (const override of [
      { index_kpool_always_select_tail: false },
      { index_kpool_always_select_tail: null },
      { index_dsa_use_layernorm: false },
      { index_dsa_use_layernorm: null },
      { index_kpool_compress: false },
      { index_kpool_compress: null },
      { hres_vwnstyle: false },
      { hres_vwnstyle: null },
      { mhc_no_norm_weight: true },
      { scoring_func: null },
      { scoring_func: "linear" },
      { index_kpool: null },
    ]) {
      const rawJson = JSON.stringify(applyGlmOverride(override));
      const direct = evalGlm(rawJson);
      expect(direct.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(direct.fourQuestions.q2Capacity.feasible).toBe(false);
      expect(direct.fourQuestions.q4Recommendation.feasible).toBe(false);

      const shared = serializeCustomModelForShare(rawJson);
      expect(shared.ok).toBe(true);
      if (shared.ok) {
        const reopenedJson = parseCustomModelParam(new URLSearchParams({ customModel: shared.compact }));
        expect(reopenedJson).not.toBeNull();
        const reopened = evalGlm(reopenedJson!);
        expect(reopened.fourQuestions.q1Fit.verdict).toBe("blocked");
        expect(reopened.fourQuestions.q2Capacity.feasible).toBe(false);
        expect(reopened.fourQuestions.q4Recommendation.feasible).toBe(false);
        expect(reopened.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(
          direct.fourQuestions.q2Capacity.kvBytesPerBlock,
        );
      }
    }

    // Round-8 P1-1: Unserializable non-scalar or over-length startup guard overrides refuse share instead of silently dropping blockers
    for (const unshareable of [
      { scoring_func: ["sigmoid"] },
      { hres_vwnstyle: {} },
      { scoring_func: "x".repeat(121) },
    ]) {
      const rawJson = JSON.stringify(applyGlmOverride(unshareable));
      const direct = evalGlm(rawJson);
      expect(direct.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(direct.fourQuestions.q2Capacity.feasible).toBe(false);
      expect(direct.fourQuestions.q4Recommendation.feasible).toBe(false);
      expect(serializeCustomModelForShare(rawJson).ok).toBe(false);
    }

    // Round-8 P1-2: GLM KDA constructor checks (head_dim=128, conv_kernel in [2,4], gate_lower_bound in [-5,0)) block direct & shared plans
    for (const kdaOverride of [
      { linear_attn_config: { head_dim: 64, num_heads: 64, short_conv_kernel_size: 4 } },
      { linear_attn_config: { head_dim: 128, num_heads: 64, short_conv_kernel_size: 5 } },
      {
        linear_attn_config: { head_dim: 128, num_heads: 64, short_conv_kernel_size: 4, gate_lower_bound: 0 },
      },
    ]) {
      const rawJson = JSON.stringify(applyGlmOverride(kdaOverride));
      const direct = evalGlm(rawJson);
      expect(direct.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(direct.fourQuestions.q2Capacity.feasible).toBe(false);
      expect(direct.fourQuestions.q4Recommendation.feasible).toBe(false);
      const shared = serializeCustomModelForShare(rawJson);
      expect(shared.ok).toBe(true);
      if (shared.ok) {
        const reopenedJson = parseCustomModelParam(new URLSearchParams({ customModel: shared.compact }));
        expect(reopenedJson).not.toBeNull();
        const reopened = evalGlm(reopenedJson!);
        expect(reopened.fourQuestions.q1Fit.verdict).toBe("blocked");
        expect(reopened.fourQuestions.q2Capacity.feasible).toBe(false);
        expect(reopened.fourQuestions.q4Recommendation.feasible).toBe(false);
      }
    }

    // Round-8 P1-3: Explicit mlp_layer_types takes precedence over first_k_dense_replace=45 (retaining 42 sparse MoE layers -> single 64 GiB die OOMs)
    const rawGlmObj = JSON.parse(JSON.stringify(officialGlmRaw)) as Record<string, unknown>;
    if (rawGlmObj.text_config && typeof rawGlmObj.text_config === "object") {
      (rawGlmObj.text_config as Record<string, unknown>).first_k_dense_replace = 45;
    } else {
      rawGlmObj.first_k_dense_replace = 45;
    }
    const mlpOverrideSpec = parseHfConfig(rawGlmObj);
    expect(mlpOverrideSpec.layers.filter((l) => l.mlp.kind === "moe")).toHaveLength(42);
    const singleDieGlm = evaluateDeployPlan({
      model: rawGlmObj,
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 1,
      dpSize: 1,
      enableEp: false,
      enforceEager: true,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 8192,
    });
    expect(singleDieGlm.fourQuestions.q1Fit.verdict).toBe("blocked");

    // Round-8 P2-4: Flattened top-level GLM KDA config (without linear_attn_config) imports cleanly at 128/64/4
    const flatGlmObj = JSON.parse(JSON.stringify(officialGlmRaw)) as Record<string, unknown>;
    const flatScope =
      flatGlmObj.text_config && typeof flatGlmObj.text_config === "object"
        ? (flatGlmObj.text_config as Record<string, unknown>)
        : flatGlmObj;
    delete flatScope.linear_attn_config;
    flatScope.linear_head_dim = 128;
    flatScope.linear_num_heads = 64;
    flatScope.linear_conv_kernel_dim = 4;
    const flatGlmPlan = evaluateDeployPlan({ ...glmCommonInput, model: flatGlmObj });
    expect(flatGlmPlan.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(8_314_880);

    // Round-8 P2-5: Short GLM layer_types does NOT modulo-repeat across 45 layers (only layer 0 is KDA -> 44 * 655360 + 44 * 40960 = 30,638,080 B/block)
    const shortLtObj = applyGlmOverride({
      layer_types: ["linear_attention", "deepseek_sparse_attention"],
    });
    const shortLtSpec = parseHfConfig(shortLtObj);
    expect(shortLtSpec.layers.filter((l) => l.attention.kind === "linear_kda")).toHaveLength(1);
    const shortLtPlan = evaluateDeployPlan({ ...glmCommonInput, model: shortLtObj });
    expect(shortLtPlan.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(30_638_080);

    // Round-9 P1-1: Deduplicating set-like layer arrays & full ModelSpec parity check preserves all 4 KV source layers & CED blocker across share
    const dsDupSources = {
      ...dsPresetCfg,
      text_config: {
        ...(dsPresetCfg.text_config as object),
        kv_source_layer_ids: [...Array.from({ length: 512 }, () => 2), 8, 14, 20],
        compress_ratios: Array.from({ length: 40 }, (_, i) => (i === 20 ? 3 : i < 2 ? 0 : i < 20 ? 2 : 1)),
      },
    };
    const dsDupRawJson = JSON.stringify(dsDupSources);
    const dsDupDirect = evaluateDeployPlan({
      model: dsDupSources,
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
    });
    expect(dsDupDirect.spec.layers.filter((l) => l.attention.isKvSource)).toHaveLength(4);
    expect(dsDupDirect.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(
      dsDupDirect.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-ced-block-size-indivisible"),
    ).toBe(true);
    const dsDupShared = serializeCustomModelForShare(dsDupRawJson);
    expect(dsDupShared.ok).toBe(true);
    if (dsDupShared.ok) {
      const dsDupReopenedJson = parseCustomModelParam(
        new URLSearchParams({ customModel: dsDupShared.compact }),
      );
      const dsDupReopened = evaluateDeployPlan({
        model: JSON.parse(dsDupReopenedJson!) as Record<string, unknown>,
        cardId: "a3-die64g",
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
      });
      expect(dsDupReopened.spec.layers.filter((l) => l.attention.isKvSource)).toHaveLength(4);
      expect(dsDupReopened.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(dsDupReopened.fourQuestions.q2Capacity.feasible).toBe(false);
      expect(dsDupReopened.fourQuestions.q4Recommendation.feasible).toBe(false);
    }

    // Round-9 P1-2, P1-3 & P2-1: Omitting GLM n_routed_experts keeps 288 experts / 42 MoE layers; generic mlp_only_layers / moe_layer_freq do not override GLM decoder; empty mlp_layer_types=[] yields 45 MoE layers
    const glmNoExperts = JSON.parse(JSON.stringify(officialGlmRaw)) as Record<string, unknown>;
    delete (glmNoExperts.text_config as Record<string, unknown>).n_routed_experts;
    const glmNoExpertsSingleDie = evaluateDeployPlan({
      model: glmNoExperts,
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 1,
      dpSize: 1,
      enableEp: false,
      enforceEager: true,
    });
    expect(glmNoExpertsSingleDie.spec.layers.filter((l) => l.mlp.kind === "moe")).toHaveLength(42);
    expect(glmNoExpertsSingleDie.fourQuestions.q2Capacity.oomStatus).toBe("weights_exceed_budget");

    for (const moeIgnoreOverride of [
      { mlp_only_layers: Array.from({ length: 42 }, (_, i) => i + 3) },
      { mlp_layer_types: null, first_k_dense_replace: 3, moe_layer_freq: 45 },
    ]) {
      const glmMoeIgnorePlan = evaluateDeployPlan({
        model: applyGlmOverride(moeIgnoreOverride),
        cardId: "a3-die64g",
        weightPrecision: "w8a8_dynamic",
        tpSize: 1,
        dpSize: 1,
        enableEp: false,
        enforceEager: true,
      });
      expect(glmMoeIgnorePlan.spec.layers.filter((l) => l.mlp.kind === "moe")).toHaveLength(42);
      expect(glmMoeIgnorePlan.fourQuestions.q2Capacity.oomStatus).toBe("weights_exceed_budget");
    }

    const glmEmptyMlpTypes = parseHfConfig(applyGlmOverride({ mlp_layer_types: [] }));
    expect(glmEmptyMlpTypes.layers.filter((l) => l.mlp.kind === "moe")).toHaveLength(45);

    // Round-9 P1-4, P1-5 & P1-6: GLM KDA num_heads precedence & null guard, hidden_act=null guard, and omitted index_n_heads / index_head_dim guards
    const kda63Json = JSON.stringify(
      applyGlmOverride({
        linear_attn_config: { head_dim: 128, num_heads: 63, short_conv_kernel_size: 4 },
        linear_num_key_heads: 64,
        linear_num_value_heads: 64,
      }),
    );
    expect(evalGlm(kda63Json).fourQuestions.q1Fit.verdict).toBe("blocked");
    const kda63Shared = serializeCustomModelForShare(kda63Json);
    expect(kda63Shared.ok).toBe(true);
    if (kda63Shared.ok) {
      const reopened63 = evalGlm(
        parseCustomModelParam(new URLSearchParams({ customModel: kda63Shared.compact }))!,
      );
      expect(reopened63.fourQuestions.q1Fit.verdict).toBe("blocked");
    }

    const buildGlmWithoutField = (fieldToDelete: string) => {
      const cloned = JSON.parse(JSON.stringify(glmPresetCfg)) as Record<string, unknown>;
      delete (cloned.text_config as Record<string, unknown>)[fieldToDelete];
      return cloned;
    };
    for (const badGlmCfg of [
      applyGlmOverride({ linear_attn_config: { head_dim: 128, num_heads: null, short_conv_kernel_size: 4 } }),
      applyGlmOverride({ hidden_act: null }),
      buildGlmWithoutField("index_n_heads"),
      buildGlmWithoutField("index_head_dim"),
    ]) {
      const rawJson = JSON.stringify(badGlmCfg);
      const direct = evalGlm(rawJson);
      expect(direct.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(direct.fourQuestions.q2Capacity.feasible).toBe(false);
      expect(direct.fourQuestions.q4Recommendation.feasible).toBe(false);
      const shared = serializeCustomModelForShare(rawJson);
      expect(shared.ok).toBe(true);
      if (shared.ok) {
        const reopened = evalGlm(
          parseCustomModelParam(new URLSearchParams({ customModel: shared.compact }))!,
        );
        expect(reopened.fourQuestions.q1Fit.verdict).toBe("blocked");
        expect(reopened.fourQuestions.q2Capacity.feasible).toBe(false);
        expect(reopened.fourQuestions.q4Recommendation.feasible).toBe(false);
      }
    }

    // Round-9 P1-7 & P1-8: Quantized GLM + --dtype float16 AND --speculative-config num_speculative_tokens=8 preserve blockers across Doctor -> 3D -> Calculator
    for (const blockedCmd of [
      "vllm serve zai-org/GLM-5.3-Flash -tp 8 -dp 2 --enable-expert-parallel --quantization w8a8_dynamic --dtype float16",
      `vllm serve zai-org/GLM-5.3-Flash -tp 8 -dp 2 --enable-expert-parallel --quantization w8a8_dynamic --speculative-config '{"method":"mtp","num_speculative_tokens":8}'`,
    ]) {
      expect(buildHardwareDeployHrefFromCommand(blockedCmd, { cardId: "a3-die64g" })).toBeNull();
      const allowHref = buildHardwareDeployHrefFromCommand(blockedCmd, {
        cardId: "a3-die64g",
        allowBlocked: true,
      });
      const payload = extractDeployPayload(allowHref);
      expect(payload.q1Blocked).toBe(true);
      const returnTo = buildCalculatorReturnToFromDeploy(payload);
      const calcParams = new URLSearchParams(returnTo.slice("/tools?".length));
      const parsedCalc = parseCalculatorQueryParams(calcParams);
      const returnedPlan = evaluateDeployPlan({
        model: parsedCalc.presetId!,
        cardId: parsedCalc.cardId!,
        weightPrecision: parsedCalc.weightPrecision!,
        ...(parsedCalc.activationDtype ? { activationDtype: parsedCalc.activationDtype } : {}),
        ...(parsedCalc.numSpecTokens !== undefined ? { numSpecTokens: parsedCalc.numSpecTokens } : {}),
        tpSize: parsedCalc.tpSize!,
        ppSize: parsedCalc.ppSize ?? 1,
        dpSize: parsedCalc.dpSize ?? 1,
        enableEp: parsedCalc.enableEp ?? false,
      });
      expect(returnedPlan.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(returnedPlan.fourQuestions.q2Capacity.feasible).toBe(false);
      expect(returnedPlan.fourQuestions.q4Recommendation.feasible).toBe(false);
    }

    // Round-10 P1-1..P1-8 & P2-1..P2-5: Doctor GLM W8A8+FP16 blocker, spec.dtype=float16, rms_norm_eps=1e-5, KDA num_heads=4097, index_topk=0+index_kpool=null, intermediate_size=null, n_routed_experts=0, n_routed_experts=4+omitted topk, literal SPARSE, moe_layer_freq=513, ngram specConfig round-trip, and shipped viewer.js parity
    const glmFp16Doc = runSingleConfigDoctor(
      "vllm serve zai-org/GLM-5.3-Flash -tp 8 -dp 2 --enable-expert-parallel --quantization w8a8_dynamic --dtype float16",
      { mode: "full", hardwareFamily: "A3" },
    );
    expect(glmFp16Doc.hasBlockers).toBe(true);
    expect(glmFp16Doc.errors.map((e) => e.id)).toContain("doc-glm-kda-requires-bf16");

    expect(parseHfConfig(buildGlmWithoutField("rms_norm_eps")).rmsNormEps).toBe(1e-5);
    expect(
      parseHfConfig(applyGlmOverride({ mlp_layer_types: ["SPARSE"] })).layers.filter(
        (l) => l.mlp.kind === "moe",
      ),
    ).toHaveLength(0);
    expect(
      parseHfConfig(
        applyGlmOverride({ mlp_layer_types: null, first_k_dense_replace: 3, moe_layer_freq: 513 }),
      ).layers.filter((l) => l.mlp.kind === "moe"),
    ).toHaveLength(42);

    const kda4097Json = JSON.stringify(
      applyGlmOverride({
        linear_attn_config: { head_dim: 128, num_heads: 4097, short_conv_kernel_size: 4 },
      }),
    );
    expect(evalGlm(kda4097Json).fourQuestions.q1Fit.verdict).toBe("blocked");
    const kda4097Shared = serializeCustomModelForShare(kda4097Json);
    expect(kda4097Shared.ok).toBe(true);
    if (kda4097Shared.ok) {
      expect(
        evalGlm(parseCustomModelParam(new URLSearchParams({ customModel: kda4097Shared.compact }))!)
          .fourQuestions.q1Fit.verdict,
      ).toBe("blocked");
    }

    const nExp4NoTopk = buildGlmWithoutField("num_experts_per_tok");
    (nExp4NoTopk.text_config as Record<string, unknown>).n_routed_experts = 4;
    for (const r10BadCfg of [
      applyGlmOverride({ dtype: "float16" }),
      applyGlmOverride({ index_topk: 0, index_kpool: null }),
      applyGlmOverride({ intermediate_size: null }),
      applyGlmOverride({ n_routed_experts: 0 }),
      nExp4NoTopk,
    ]) {
      const rawJson = JSON.stringify(r10BadCfg);
      const direct = evalGlm(rawJson);
      expect(direct.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(direct.fourQuestions.q2Capacity.feasible).toBe(false);
      expect(direct.fourQuestions.q4Recommendation.feasible).toBe(false);
      const shared = serializeCustomModelForShare(rawJson);
      expect(shared.ok).toBe(true);
      if (shared.ok) {
        const reopened = evalGlm(
          parseCustomModelParam(new URLSearchParams({ customModel: shared.compact }))!,
        );
        expect(reopened.fourQuestions.q1Fit.verdict).toBe("blocked");
        expect(reopened.fourQuestions.q2Capacity.feasible).toBe(false);
        expect(reopened.fourQuestions.q4Recommendation.feasible).toBe(false);
      }
    }

    // Round-10 P1-8: Qwen3-8B ngram speculative_config preserves method:"ngram" and prompt_lookup_max:4 across Doctor -> 3D -> Calculator -> CLI
    const ngramHref = buildHardwareDeployHrefFromCommand(
      `vllm serve Qwen/Qwen3-8B -tp 8 --speculative-config '{"method":"ngram","num_speculative_tokens":2,"prompt_lookup_max":4}'`,
      { cardId: "a3-die64g" },
    );
    expect(ngramHref).not.toBeNull();
    const ngramPayload = extractDeployPayload(ngramHref);
    const ngramReturn = buildCalculatorReturnToFromDeploy(ngramPayload);
    const parsedNgramCalc = parseCalculatorQueryParams(
      new URLSearchParams(ngramReturn.slice("/tools?".length)),
    );
    expect(parsedNgramCalc.speculativeConfig).toEqual({
      method: "ngram",
      num_speculative_tokens: 2,
      prompt_lookup_max: 4,
    });
    const ngramPlan = evaluateDeployPlan({
      model: parsedNgramCalc.presetId!,
      cardId: parsedNgramCalc.cardId!,
      tpSize: parsedNgramCalc.tpSize!,
      ...(parsedNgramCalc.numSpecTokens !== undefined
        ? { numSpecTokens: parsedNgramCalc.numSpecTokens }
        : {}),
      ...(parsedNgramCalc.speculativeConfig ? { speculativeConfig: parsedNgramCalc.speculativeConfig } : {}),
    });
    expect(ngramPlan.spec.numMtpLayers).toBe(0);
    expect(ngramPlan.fourQuestions.q1Fit.verdict).toBe("pass");
    const ngramCli = buildCurrentPlanCliHint(ngramPlan);
    expect(ngramCli).toContain('"method":"ngram"');
    expect(ngramCli).toContain('"prompt_lookup_max":4');
    expect(ngramCli).not.toContain('"method":"mtp"');

    // Round-10 P2-5: Shipped viewer.js rank-0 readout matches Calculator on omitted n_routed_experts (42 MoE / 288 exp) and empty layout arrays (45L / 288 exp)
    const viewerSrc = readFileSync("experiences/hardware/viewer.js", "utf8");
    const startIdx = viewerSrc.indexOf("const DEPLOY_MODEL_SPECS=");
    const endIdx = viewerSrc.indexOf("function computeDeployRankShard");
    const resolveCode = viewerSrc.slice(startIdx, endIdx);
    const evalViewerCustom = (customJson: string) => {
      const fn = new Function(
        "rawJson",
        `const entry=new URLSearchParams('?customModel='+encodeURIComponent(rawJson));const window={parent:null};${resolveCode};return resolveCustomSpecOverride(DEPLOY_MODEL_SPECS['custom-mla']);`,
      );
      return fn(customJson) as {
        L: number;
        moe: number;
        nExp: number;
        moeMask: number[] | null;
        linearMask: number[];
      };
    };
    const vOmittedExp = evalViewerCustom(JSON.stringify(buildGlmWithoutField("n_routed_experts")));
    expect(vOmittedExp.L).toBe(45);
    expect(vOmittedExp.moe).toBe(1);
    expect(vOmittedExp.nExp).toBe(288);
    expect(vOmittedExp.moeMask?.filter(Boolean)).toHaveLength(42);
    const vEmptyArrays = evalViewerCustom(
      JSON.stringify(applyGlmOverride({ layer_types: [], mlp_layer_types: [] })),
    );
    expect(vEmptyArrays.L).toBe(45);
    expect(vEmptyArrays.nExp).toBe(288);
    expect(vEmptyArrays.linearMask.filter(Boolean)).toHaveLength(0);
    expect(vEmptyArrays.moeMask?.filter(Boolean)).toHaveLength(45);
  });

  it("Round-11 P1-1..P1-9 & P2-1..P2-4: GLM-5 rejection, BF16 activation round-trip, ngram range check, Doctor trait parity, all-KDA assertions, rope_parameters, V4.1 ngram admission, GLM 640-tok + 12th MTP slot, and small-window + checkpoint path preservation", () => {
    const officialGlmRaw = JSON.parse(
      readFileSync("public/experiences/glm-flow/reference/official-config.json", "utf8"),
    );
    const glmPresetCfg = extractStructuralHfConfig(officialGlmRaw);
    const applyGlmOverride = (override: Record<string, unknown>) =>
      glmPresetCfg.text_config && typeof glmPresetCfg.text_config === "object"
        ? { ...glmPresetCfg, text_config: { ...(glmPresetCfg.text_config as object), ...override } }
        : { ...glmPresetCfg, ...override };

    // P1-1: zai-org/GLM-5 (78L / 256E) must NOT match glm-5-3-flash (45L / 288E)
    expect(matchDeployPresetModelKey("zai-org/GLM-5")).toBeNull();
    expect(matchDeployPresetModelKey("THUDM/GLM-5-W8A8")).toBeNull();
    expect(matchDeployPresetModelKey("zai-org/GLM-5.3-Flash")).toBe("glm-5-3-flash");
    expect(
      buildHardwareDeployHrefFromCommand(
        "vllm serve zai-org/GLM-5 -tp 8 -dp 2 --enable-expert-parallel --quantization w8a8_dynamic",
        { cardId: "a3-die64g" },
      ),
    ).toBeNull();

    // P1-2: Checkpoint dtype="float16" + explicit activationDtype="bfloat16" emits --dtype bfloat16 & survives share/3D; BF16 weight without explicit activationDtype gives B/F/F and omits --dtype bfloat16
    const fp16CheckpointGlm = applyGlmOverride({ dtype: "float16" });
    const explicitBf16W8 = evaluateDeployPlan({
      model: fp16CheckpointGlm,
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      activationDtype: "bfloat16",
    });
    expect(explicitBf16W8.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    expect(explicitBf16W8.fourQuestions.q2Capacity.feasible).toBe(true);
    expect(explicitBf16W8.fourQuestions.q4Recommendation.feasible).toBe(true);
    expect(buildCurrentPlanCliHint(explicitBf16W8)).toContain("--dtype bfloat16");
    const sharedBf16Params = buildCalculatorQueryParams({
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      activationDtype: "bfloat16",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
    });
    expect(sharedBf16Params.get("actDtype")).toBe("bf16");
    expect(parseCalculatorQueryParams(sharedBf16Params).activationDtype).toBe("bfloat16");

    const implicitBf16Weight = evaluateDeployPlan({
      model: fp16CheckpointGlm,
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "bf16",
    });
    expect(implicitBf16Weight.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(implicitBf16Weight.fourQuestions.q2Capacity.feasible).toBe(false);
    expect(implicitBf16Weight.fourQuestions.q4Recommendation.feasible).toBe(false);
    expect(buildCurrentPlanCliHint(implicitBf16Weight)).not.toContain("--dtype bfloat16");

    // P1-3: prompt_lookup_min=5 > prompt_lookup_max=4 rejected by Doctor, strict handoff, and Calculator
    const badNgramCmd = `vllm serve Qwen/Qwen3-8B -tp 8 --speculative-config '{"method":"ngram","num_speculative_tokens":2,"prompt_lookup_min":5,"prompt_lookup_max":4}'`;
    const badNgramDoc = runSingleConfigDoctor(badNgramCmd, { mode: "full", hardwareFamily: "A3" });
    expect(badNgramDoc.hasBlockers).toBe(true);
    expect(badNgramDoc.errors.length).toBeGreaterThan(0);
    expect(buildHardwareDeployHrefFromCommand(badNgramCmd, { cardId: "a3-die64g" })).toBeNull();
    const badNgramCalc = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a3-die64g",
      tpSize: 8,
      numSpecTokens: 2,
      speculativeConfig: {
        method: "ngram",
        num_speculative_tokens: 2,
        prompt_lookup_min: 5,
        prompt_lookup_max: 4,
      },
    });
    expect(badNgramCalc.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(badNgramCalc.fourQuestions.q2Capacity.feasible).toBe(false);
    expect(badNgramCalc.fourQuestions.q4Recommendation.feasible).toBe(false);

    // P1-4: ConfigDoctorView handoff traits preserve hasKda=false (no false doc-glm-kda-requires-bf16) AND linearNumHeads=63 (flags TP8 indivisibility)
    const noKdaGlmPlan = evaluateDeployPlan({
      model: applyGlmOverride({ layer_types: [] }),
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "fp16",
      activationDtype: "float16",
    });
    expect(noKdaGlmPlan.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    const noKdaCouplingOverride = toCouplingTraitOverride(
      resolveDoctorModelTraits("glm-5-3-flash", extractDoctorModelTraitsFromSpec(noKdaGlmPlan.spec)),
    );
    const noKdaDocReport = runSingleConfigDoctor(buildCurrentPlanCliHint(noKdaGlmPlan), {
      mode: "full",
      hardwareFamily: "A3",
      ...(noKdaCouplingOverride ? { modelTraitOverride: noKdaCouplingOverride } : {}),
    });
    expect(noKdaDocReport.errors.map((e) => e.id)).not.toContain("doc-glm-kda-requires-bf16");

    const kda63Spec = parseHfConfig(
      applyGlmOverride({ linear_attn_config: { head_dim: 128, num_heads: 63, short_conv_kernel_size: 4 } }),
    );
    const kda63CouplingOverride = toCouplingTraitOverride(
      resolveDoctorModelTraits("glm-5-3-flash", extractDoctorModelTraitsFromSpec(kda63Spec)),
    );
    const kda63DocReport = runSingleConfigDoctor(
      "vllm serve zai-org/GLM-5.3-Flash -tp 8 -dp 2 --enable-expert-parallel --quantization ascend",
      {
        mode: "full",
        hardwareFamily: "A3",
        ...(kda63CouplingOverride ? { modelTraitOverride: kda63CouplingOverride } : {}),
      },
    );
    expect(kda63DocReport.errors.map((e) => e.id)).toContain("doc-glm-kda-heads-tp-indivisible");

    // P1-5 & P1-7: Model-level config startup errors (all-KDA index_kpool=null, rope_parameters partial_rotary_factor=0) give B/F/F direct & shared
    const all45Kda = Array.from({ length: 45 }, () => "linear_attention");
    for (const r11BadCfg of [
      applyGlmOverride({ layer_types: all45Kda, index_kpool: null, index_topk: 2048 }),
      applyGlmOverride({ rope_parameters: { rope_type: "default", partial_rotary_factor: 0 } }),
    ]) {
      const rawJson = JSON.stringify(r11BadCfg);
      const direct = evaluateDeployPlan({
        model: JSON.parse(rawJson) as Record<string, unknown>,
        cardId: "a3-die64g",
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
        enforceEager: true,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
      });
      expect(direct.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(direct.fourQuestions.q2Capacity.feasible).toBe(false);
      expect(direct.fourQuestions.q4Recommendation.feasible).toBe(false);
      const shared = serializeCustomModelForShare(rawJson);
      expect(shared.ok).toBe(true);
      if (shared.ok) {
        const reopenedJson = parseCustomModelParam(new URLSearchParams({ customModel: shared.compact }))!;
        const reopened = evaluateDeployPlan({
          model: JSON.parse(reopenedJson) as Record<string, unknown>,
          cardId: "a3-die64g",
          tpSize: 8,
          dpSize: 2,
          enableEp: true,
          weightPrecision: "w8a8_dynamic",
          enforceEager: true,
          gpuMemoryUtilization: 0.9,
          maxModelLen: 8192,
        });
        expect(reopened.fourQuestions.q1Fit.verdict).toBe("blocked");
        expect(reopened.fourQuestions.q2Capacity.feasible).toBe(false);
        expect(reopened.fourQuestions.q4Recommendation.feasible).toBe(false);
      }
    }

    // P1-6: All-KDA num_attention_heads=63 + num_key_value_heads=null + 64 KDA heads blocks TP8 (calc-tp-q-heads-indivisible) direct & shared, and never recommends indivisible TP8
    const allKda63AttnJson = JSON.stringify(
      applyGlmOverride({ layer_types: all45Kda, num_attention_heads: 63, num_key_value_heads: null }),
    );
    const allKda63Direct = evaluateDeployPlan({
      model: JSON.parse(allKda63AttnJson) as Record<string, unknown>,
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      enforceEager: true,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 8192,
    });
    expect(allKda63Direct.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(
      allKda63Direct.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-tp-q-heads-indivisible"),
    ).toBe(true);
    expect(allKda63Direct.fourQuestions.q4Recommendation.recommendedTp).not.toBe(8);
    const allKda63Shared = serializeCustomModelForShare(allKda63AttnJson);
    expect(allKda63Shared.ok).toBe(true);
    if (allKda63Shared.ok) {
      const allKda63ReopenedJson = parseCustomModelParam(
        new URLSearchParams({ customModel: allKda63Shared.compact }),
      )!;
      const allKda63Reopened = evaluateDeployPlan({
        model: JSON.parse(allKda63ReopenedJson) as Record<string, unknown>,
        cardId: "a3-die64g",
        tpSize: 8,
        dpSize: 2,
        enableEp: true,
        weightPrecision: "w8a8_dynamic",
        enforceEager: true,
        gpuMemoryUtilization: 0.9,
        maxModelLen: 8192,
      });
      expect(allKda63Reopened.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(
        allKda63Reopened.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-tp-q-heads-indivisible"),
      ).toBe(true);
      expect(allKda63Reopened.fourQuestions.q4Recommendation.recommendedTp).not.toBe(8);
    }

    // P1-8 & R12-S2: DeepSeek-V4.1 with method:"ngram" and 5 tokens on MRV1 (v0.30.0) or MRV2 (main) does NOT allocate .mtp. draft SWA cache (22,539 <= 23,511 usable), while v0.30.0 + MRV2 blocks ngram
    const dsNgramAdmission = evaluateDeployPlan({
      model: admissionFixture,
      cardId: "a3-die64g",
      version: "v0.30.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 16,
      dpSize: 2,
      enableEp: true,
      enforceEager: true,
      gpuMemoryUtilization: 0.685,
      maxModelLen: 262144,
      maxNumBatchedTokens: 131072,
      maxNumSeqs: 1,
      numSpecTokens: 5,
      speculativeConfig: { method: "ngram", num_speculative_tokens: 5 },
      useV2ModelRunner: false,
      allowLongMaxModelLen: true,
    });
    expect(dsNgramAdmission.fourQuestions.q2Capacity.usableBlocksPoint).toBe(23511);
    expect(dsNgramAdmission.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(22539);
    expect(dsNgramAdmission.fourQuestions.q2Capacity.oomStatus).toBe("tight_budget_oom_risk");
    expect(dsNgramAdmission.fourQuestions.q2Capacity.feasible).toBe(true);
    expect(dsNgramAdmission.fourQuestions.q1Fit.verdict).toBe("warn");
    expect(
      dsNgramAdmission.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-oom-stage6-single-seq"),
    ).toBe(false);

    const dsNgramMrv2V030 = evaluateDeployPlan({
      model: admissionFixture,
      cardId: "a3-die64g",
      version: "v0.30.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 16,
      dpSize: 2,
      enableEp: true,
      enforceEager: true,
      gpuMemoryUtilization: 0.685,
      maxModelLen: 262144,
      maxNumBatchedTokens: 131072,
      maxNumSeqs: 1,
      numSpecTokens: 5,
      speculativeConfig: { method: "ngram", num_speculative_tokens: 5 },
      useV2ModelRunner: true,
      allowLongMaxModelLen: true,
    });
    expect(dsNgramMrv2V030.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(dsNgramMrv2V030.fourQuestions.q2Capacity.feasible).toBe(false);
    expect(dsNgramMrv2V030.fourQuestions.q4Recommendation.feasible).toBe(false);

    const dsNgramMrv2Main = evaluateDeployPlan({
      model: admissionFixture,
      cardId: "a3-die64g",
      version: "main",
      weightPrecision: "w8a8_dynamic",
      tpSize: 16,
      dpSize: 2,
      enableEp: true,
      enforceEager: true,
      gpuMemoryUtilization: 0.685,
      maxModelLen: 262144,
      maxNumBatchedTokens: 131072,
      maxNumSeqs: 1,
      numSpecTokens: 5,
      speculativeConfig: { method: "ngram", num_speculative_tokens: 5 },
      useV2ModelRunner: true,
      allowLongMaxModelLen: true,
    });
    expect(dsNgramMrv2Main.fourQuestions.q1Fit.verdict).toBe("warn");
    expect(dsNgramMrv2Main.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(22539);

    // P1-9 & P2-2: GLM-5.3-Flash TP8 with 3 MTP tokens auto-aligns blockSize=640 and counts the 12th MTP slot -> 8,355,840 B/block (13,056 B/tok)
    const glmMtpAuto = evaluateDeployPlan({
      model: "glm-5-3-flash",
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      numSpecTokens: 3,
      maxModelLen: 133120,
    });
    expect(glmMtpAuto.fourQuestions.q2Capacity.effectiveBlockSize).toBe(640);
    expect(glmMtpAuto.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(8_355_840);
    expect(glmMtpAuto.fourQuestions.q2Capacity.perTokenPagedKvBytes).toBe(13_056);

    const glmMtpExplicit640 = evaluateDeployPlan({
      model: "glm-5-3-flash",
      cardId: "a3-die64g",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      blockSize: 640,
      userSpecifiedBlockSize: true,
      numSpecTokens: 3,
    });
    expect(glmMtpExplicit640.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(8_355_840);

    // P2-1 & P2-4: Strict handoff preserves max-model-len=256 / max-num-batched-tokens=128 AND checkpoint path /srv/models/Qwen3-8B in rendered Calculator CLI
    const pathAndWindowHref = buildHardwareDeployHrefFromCommand(
      "vllm serve /srv/models/Qwen3-8B -tp 8 --max-model-len 256 --max-num-batched-tokens 128 --max-num-seqs 16",
      { cardId: "a2-64g" },
    );
    const pathPayload = extractDeployPayload(pathAndWindowHref);
    const calcReturnHref = buildCalculatorReturnToFromDeploy(pathPayload);
    const calcReturnParams = new URLSearchParams(calcReturnHref.slice("/tools?".length));
    expect(calcReturnParams.get("maxLen")).toBe("256");
    expect(calcReturnParams.get("batchTokens")).toBe("128");
    expect(calcReturnParams.get("modelName")).toBe("/srv/models/Qwen3-8B");
    const renderedCalcHtml = renderToStaticMarkup(
      createElement(DeployCalculatorView, { mode: "full", searchParams: calcReturnParams }),
    );
    expect(renderedCalcHtml).toContain("vllm serve /srv/models/Qwen3-8B -tp 8");
    expect(renderedCalcHtml).toContain("--max-model-len 256");
    expect(renderedCalcHtml).toContain("--max-num-batched-tokens 128");
    expect(renderedCalcHtml).toContain("--max-num-seqs 16");
  });

  it("Round-12 P1-4, S1, S2, S3, S4-calc: Doctor KDA share round-trip, SpeculativeConfig Pydantic validation, MRV2 spec support, [ngram] inference, and derivedMaxPosition bound", () => {
    // Replay P1-4: Doctor share serializer preserves modelType, hasKda: false, and linearNumHeads: 63
    const emptyKdaTraits = { modelType: "glm5_next", hasKda: false, numAttentionHeads: 64 };
    const shareNoKda = buildDoctorShareLink({
      topology: "single",
      hardwareFamily: "A3",
      decodeHardwareFamily: "A3",
      version: "v0.30.0",
      modelHint: "auto",
      crossNodeRoce: false,
      sharedTraitOverride: emptyKdaTraits,
      commandText: "vllm serve /mnt/glm5-no-kda -tp 8 --dtype float16",
      prefillCommandText: "",
      decodeCommandText: "",
    });
    expect(shareNoKda.ok).toBe(true);
    if (shareNoKda.ok) {
      const qs = new URLSearchParams(shareNoKda.url.slice(shareNoKda.url.indexOf("?") + 1));
      const parsedNoKda = parseDoctorQueryParams(qs);
      expect(parsedNoKda.sharedTraitOverride?.modelType).toBe("glm5_next");
      expect(parsedNoKda.sharedTraitOverride?.hasKda).toBe(false);
      const reopenedNoKdaDoc = runSingleConfigDoctor(parsedNoKda.sharedCommand!, {
        mode: "full",
        hardwareFamily: "A3",
        version: "v0.30.0",
        modelTraitOverride: toCouplingTraitOverride(
          resolveDoctorModelTraits(undefined, parsedNoKda.sharedTraitOverride),
        ),
      });
      expect(reopenedNoKdaDoc.errors.some((f) => f.id === "doc-glm-kda-requires-bf16")).toBe(false);
    }

    const share63Kda = buildDoctorShareLink({
      topology: "single",
      hardwareFamily: "A3",
      decodeHardwareFamily: "A3",
      version: "v0.30.0",
      modelHint: "auto",
      crossNodeRoce: false,
      sharedTraitOverride: {
        modelType: "glm5_next",
        hasKda: true,
        linearNumHeads: 63,
        numAttentionHeads: 64,
      },
      commandText: "vllm serve /mnt/glm5-kda63 -tp 8 --dtype bfloat16",
      prefillCommandText: "",
      decodeCommandText: "",
    });
    expect(share63Kda.ok).toBe(true);
    if (share63Kda.ok) {
      const qs63 = new URLSearchParams(share63Kda.url.slice(share63Kda.url.indexOf("?") + 1));
      const parsed63 = parseDoctorQueryParams(qs63);
      expect(parsed63.sharedTraitOverride?.linearNumHeads).toBe(63);
      const reopened63Doc = runSingleConfigDoctor(parsed63.sharedCommand!, {
        mode: "full",
        hardwareFamily: "A3",
        version: "v0.30.0",
        modelTraitOverride: toCouplingTraitOverride(
          resolveDoctorModelTraits(undefined, parsed63.sharedTraitOverride),
        ),
      });
      expect(reopened63Doc.errors.some((f) => f.id === "doc-glm-kda-heads-tp-indivisible")).toBe(true);
    }

    // S1: Integer string coercion ("2") passes, while prompt_lookup_min:0, uppercase "NGRAM", method:"[ngram]", omitted num_speculative_tokens, suffix_decoding_min_token_prob:1.5 fail across single + P/D + strict handoff + Calculator
    const coercedOk = runSingleConfigDoctor(
      'vllm serve Qwen/Qwen3-8B -tp 4 --speculative-config \'{"method":"ngram","num_speculative_tokens":"2","prompt_lookup_min":"1","prompt_lookup_max":"4"}\'',
      { mode: "full", hardwareFamily: "A2", version: "v0.30.0" },
    );
    expect(coercedOk.errors.some((f) => f.id === "parse-invalid-json-flag")).toBe(false);

    for (const badSpec of [
      '{"method":"ngram","num_speculative_tokens":2,"prompt_lookup_min":0,"prompt_lookup_max":4}',
      '{"method":"NGRAM","num_speculative_tokens":2}',
      '{"method":"[ngram]","num_speculative_tokens":2}',
      '{"method":"ngram","prompt_lookup_max":4}',
      '{"method":"suffix","num_speculative_tokens":2,"suffix_decoding_min_token_prob":1.5}',
    ]) {
      const cmd = `vllm serve Qwen/Qwen3-8B -tp 4 --speculative-config '${badSpec}'`;
      expect(runSingleConfigDoctor(cmd, { mode: "full", hardwareFamily: "A2" }).hasBlockers).toBe(true);
      expect(
        runPdConfigDoctor(cmd, "vllm serve Qwen/Qwen3-8B -tp 4", { hardwareFamily: "A2" }).hasBlockers,
      ).toBe(true);
      expect(buildHardwareDeployHrefFromCommand(cmd, { cardId: "a2-64g" })).toBeNull();
      const calcBad = evaluateDeployPlan({
        model: "Qwen3-8B",
        cardId: "a2-64g",
        tpSize: 4,
        speculativeConfig: JSON.parse(badSpec) as Record<string, unknown>,
      });
      expect(calcBad.fourQuestions.q1Fit.verdict).toBe("blocked");
      expect(calcBad.fourQuestions.q2Capacity.feasible).toBe(false);
    }

    // S2: MRV2 + ngram raises NotImplementedError on v0.30.0 (Doctor + P/D + strict handoff), passes on main
    const mrv2NgramCmd =
      'VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 4 --speculative-config \'{"method":"ngram","num_speculative_tokens":3}\'';
    expect(
      runSingleConfigDoctor(mrv2NgramCmd, { mode: "full", hardwareFamily: "A2", version: "v0.30.0" })
        .hasBlockers,
    ).toBe(true);
    expect(
      buildHardwareDeployHrefFromCommand(mrv2NgramCmd, { cardId: "a2-64g", version: "v0.30.0" }),
    ).toBeNull();
    expect(
      runSingleConfigDoctor(mrv2NgramCmd, { mode: "full", hardwareFamily: "A2", version: "main" })
        .hasBlockers,
    ).toBe(false);
    expect(
      buildHardwareDeployHrefFromCommand(mrv2NgramCmd, { cardId: "a2-64g", version: "main" }),
    ).not.toBeNull();

    // S3: model:"[ngram]" infers method="ngram" -> DeepSeek 22,539 blocks & GLM MRV1 8,314,880 B/block (not 8,355,840)
    const dsBracketNgram = evaluateDeployPlan({
      model: admissionFixture,
      cardId: "a3-die64g",
      version: "v0.30.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 16,
      dpSize: 2,
      enableEp: true,
      enforceEager: true,
      gpuMemoryUtilization: 0.685,
      maxModelLen: 262144,
      maxNumBatchedTokens: 131072,
      maxNumSeqs: 1,
      speculativeConfig: { model: "[ngram]", num_speculative_tokens: 5 },
      useV2ModelRunner: false,
      allowLongMaxModelLen: true,
    });
    expect(dsBracketNgram.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(22539);

    const glmBracketNgram = evaluateDeployPlan({
      model: "glm-5-3-flash",
      cardId: "a3-die64g",
      version: "v0.30.0",
      tpSize: 8,
      dpSize: 2,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      speculativeConfig: { model: "[ngram]", num_speculative_tokens: 3 },
      useV2ModelRunner: false,
    });
    expect(glmBracketNgram.fourQuestions.q2Capacity.kvBytesPerBlock).toBe(8_314_880);

    // S4-calc: Spec with hasRopeScaling=true and derivedMaxPosition=81920 blocks maxModelLen=131072 unless allowLongMaxModelLen=true
    const qwenBaseSpec = parseHfConfig({
      model_type: "qwen3",
      hidden_size: 4096,
      intermediate_size: 12288,
      num_hidden_layers: 36,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      vocab_size: 151936,
      max_position_embeddings: 40960,
      rope_scaling: { rope_type: "linear", factor: 2 },
    });
    const specWithDerived = { ...qwenBaseSpec, hasRopeScaling: true, derivedMaxPosition: 81920 };
    const overDerived = evaluateDeployPlan({
      model: specWithDerived,
      cardId: "a2-64g",
      tpSize: 4,
      maxModelLen: 131072,
    });
    expect(overDerived.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(overDerived.fourQuestions.q2Capacity.feasible).toBe(false);
    expect(overDerived.fourQuestions.q4Recommendation.feasible).toBe(false);
  });

  it("Round-12 S5, S6, H1-H6: allowLongMaxModelLen CLI & round-trip, path-segment disambiguation, overlong/unknown/glob CLI guards, auto max-model-len, and HCCL_BUFFSIZE round-trip", () => {
    // S5: allowLongMaxModelLen emits VLLM_ALLOW_LONG_MAX_MODEL_LEN=1 and round-trips through CLI -> 3D -> Calculator
    const longPlan = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a2-64g",
      tpSize: 4,
      maxModelLen: 131072,
      allowLongMaxModelLen: true,
    });
    expect(longPlan.fourQuestions.q1Fit.verdict).toBe("pass");
    const longCli = buildCurrentPlanCliHint(longPlan);
    expect(longCli).toContain("VLLM_ALLOW_LONG_MAX_MODEL_LEN=1");
    expect(runSingleConfigDoctor(longCli, { mode: "full", hardwareFamily: "A2" }).hasBlockers).toBe(false);
    const long3dHref = buildHardwareDeployHrefFromCommand(longCli, { cardId: "a2-64g" });
    const longPayload = extractDeployPayload(long3dHref);
    expect(longPayload.calc?.allowLongMaxModelLen).toBe(true);
    const longReturnQs = new URLSearchParams(
      buildCalculatorReturnToFromDeploy(longPayload).slice("/tools?".length),
    );
    expect(longReturnQs.get("allowLongLen")).toBe("1");
    expect(parseCalculatorQueryParams(longReturnQs).allowLongMaxModelLen).toBe(true);
    const longHtml = renderToStaticMarkup(
      createElement(DeployCalculatorView, { mode: "full", searchParams: longReturnQs }),
    );
    expect(longHtml).toContain("VLLM_ALLOW_LONG_MAX_MODEL_LEN=1");

    // S6: buildDeployChatAnalysis preserves blockSize, userSpecifiedBlockSize, activationDtype, pcpSize, dpLocalSize, hcclBuffsizeMiB
    const chatAnalysis = buildDeployChatAnalysis({
      model: "qwen3-8b",
      cardId: "a2-64g",
      tpSize: 2,
      dpSize: 4,
      dpLocalSize: 2,
      pcpSize: 1,
      blockSize: 32,
      userSpecifiedBlockSize: true,
      activationDtype: "bfloat16",
      hcclBuffsizeMiB: 500,
    });
    expect(chatAnalysis?.blockSize).toBe(32);
    expect(chatAnalysis?.userSpecifiedBlockSize).toBe(true);
    expect(chatAnalysis?.activationDtype).toBe("bfloat16");
    expect(chatAnalysis?.dpLocalSize).toBe(2);
    expect(chatAnalysis?.hcclBuffsizeMiB).toBe(500);

    // H1: Path-segment checkpoint disambiguation: /srv/Qwen3-32B/Qwen3-8B rejected in strict 3D handoff, while cliParser selects innermost Qwen3-8B
    expect(matchDeployPresetModelKey("/srv/Qwen3-32B/Qwen3-8B")).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve /srv/Qwen3-32B/Qwen3-8B -tp 4", { cardId: "a2-64g" }),
    ).toBeNull();
    const segParsed = parseVllmServeCommand("vllm serve /srv/Qwen3-32B/Qwen3-8B -tp 4");
    expect(segParsed.couplingInput.numAttentionHeads).toBe(32);

    // H2: Overlong cliModelName (>240 chars) is rejected in strict handoff
    const overlongPath = `/srv/${"a".repeat(245)}/Qwen3-8B`;
    expect(
      buildHardwareDeployHrefFromCommand(`vllm serve ${overlongPath} -tp 4`, { cardId: "a2-64g" }),
    ).toBeNull();

    // H3: Shell glob / metacharacters in cliModelName are POSIX single-quoted
    const globPlan = evaluateDeployPlan({
      model: "Qwen3-8B",
      cliModelName: "/srv/checkpoints/[ab]/Qwen3-8B",
      cardId: "a2-64g",
      tpSize: 4,
    });
    expect(buildCurrentPlanCliHint(globPlan)).toContain("vllm serve '/srv/checkpoints/[ab]/Qwen3-8B' -tp 4");

    // H4: Unknown / model-defining CLI flags (--hf-overrides, --enable-lora, --load-format dummy) rejected in strict handoff
    expect(
      buildHardwareDeployHrefFromCommand(
        "vllm serve Qwen/Qwen3-8B -tp 4 --hf-overrides '{\"num_hidden_layers\":80}'",
        { cardId: "a2-64g" },
      ),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 4 --enable-lora", {
        cardId: "a2-64g",
      }),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 4 --load-format dummy", {
        cardId: "a2-64g",
      }),
    ).toBeNull();

    // H5 & H6: --max-model-len auto / -1 AND HCCL_BUFFSIZE=500 round-trip cleanly through 3D -> Calculator -> rendered CLI
    const autoHcclHref = buildHardwareDeployHrefFromCommand(
      "HCCL_BUFFSIZE=500 vllm serve Qwen/Qwen3-8B -tp 4 --max-model-len auto",
      { cardId: "a2-64g" },
    );
    const autoHcclPayload = extractDeployPayload(autoHcclHref);
    expect(autoHcclPayload.calc?.maxModelLen).toBeUndefined();
    expect(autoHcclPayload.calc?.autoMaxModelLen).toBe("auto");
    expect(autoHcclPayload.calc?.hcclBuffsizeMiB).toBe(500);
    const autoHcclReturnQs = new URLSearchParams(
      buildCalculatorReturnToFromDeploy(autoHcclPayload).slice("/tools?".length),
    );
    expect(autoHcclReturnQs.get("maxLen")).toBe("auto");
    expect(autoHcclReturnQs.get("hcclBuff")).toBe("500");
    const autoHcclHtml = renderToStaticMarkup(
      createElement(DeployCalculatorView, { mode: "full", searchParams: autoHcclReturnQs }),
    );
    expect(autoHcclHtml).toContain("HCCL_BUFFSIZE=500");
    expect(autoHcclHtml).toContain("--max-model-len auto");

    const moeHccl200Href = buildHardwareDeployHrefFromCommand(
      "HCCL_BUFFSIZE=200 vllm serve Qwen/Qwen3-30B-A3B -tp 4 --enable-expert-parallel --quantization ascend",
      { cardId: "a2-64g" },
    );
    const moeHccl1024Href = buildHardwareDeployHrefFromCommand(
      "HCCL_BUFFSIZE=1024 vllm serve Qwen/Qwen3-30B-A3B -tp 4 --enable-expert-parallel --quantization ascend",
      { cardId: "a2-64g" },
    );
    const moeP200 = extractDeployPayload(moeHccl200Href);
    const moeP1024 = extractDeployPayload(moeHccl1024Href);
    expect(moeP200.runtimeGiB).toBe(moeP1024.runtimeGiB);
    expect(moeP200.calc?.hcclBuffsizeMiB).toBe(200);
    expect(moeP1024.calc?.hcclBuffsizeMiB).toBe(1024);
    const moeRet200 = buildCalculatorReturnToFromDeploy(moeP200);
    const moeRet1024 = buildCalculatorReturnToFromDeploy(moeP1024);
    expect(moeRet200).not.toBe(moeRet1024);
    expect(
      renderToStaticMarkup(
        createElement(DeployCalculatorView, {
          mode: "full",
          searchParams: new URLSearchParams(moeRet200.slice("/tools?".length)),
        }),
      ),
    ).toContain("HCCL_BUFFSIZE=200");
    expect(
      renderToStaticMarkup(
        createElement(DeployCalculatorView, {
          mode: "full",
          searchParams: new URLSearchParams(moeRet1024.slice("/tools?".length)),
        }),
      ),
    ).toContain("HCCL_BUFFSIZE=1024");

    // Round-13 P1 #1–#11 & P2 #2 regressions
    // P1 #1: Doctor allowBlocked=true STILL rejects model-defining overrides (--hf-overrides, --revision, 253-char path)
    expect(
      buildHardwareDeployHrefFromCommand(
        `vllm serve Qwen/Qwen3-8B -tp 8 --hf-overrides '{"num_hidden_layers":16}'`,
        { cardId: "a3-die64g", allowBlocked: true },
      ),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 8 --revision v1", {
        cardId: "a3-die64g",
        allowBlocked: true,
      }),
    ).toBeNull();
    const overlongPath253 = `/srv/${"model-snapshots/".repeat(15)}Qwen3-8B`;
    expect(
      buildHardwareDeployHrefFromCommand(`vllm serve ${overlongPath253} -tp 8`, {
        cardId: "a3-die64g",
        allowBlocked: true,
      }),
    ).toBeNull();

    // P1 #2: /srv/Qwen3-32B/Llama-3.1-8B declines rather than matching parent Qwen3-32B
    expect(matchDeployPresetModelKey("/srv/Qwen3-32B/Llama-3.1-8B")).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve /srv/Qwen3-32B/Llama-3.1-8B -tp 8", {
        cardId: "a3-die64g",
      }),
    ).toBeNull();

    // P1 #3: --enable-eplb preserved across 3D -> Calculator -> CLI; --served-model-name and --load-format pt declined
    const eplbHref = buildHardwareDeployHrefFromCommand(
      "vllm serve Qwen/Qwen3-30B-A3B -tp 8 --enable-expert-parallel --quantization ascend --enable-eplb",
      { cardId: "a2-64g" },
    );
    const eplbPayload = extractDeployPayload(eplbHref);
    const eplbReturnUrl = buildCalculatorReturnToFromDeploy(eplbPayload);
    expect(eplbReturnUrl).toContain("eplb=1");
    const eplbCalcHtml = renderToStaticMarkup(
      createElement(DeployCalculatorView, {
        mode: "full",
        searchParams: new URLSearchParams(eplbReturnUrl.slice("/tools?".length)),
      }),
    );
    expect(eplbCalcHtml).toContain("--enable-eplb");
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 8 --served-model-name qwen-prod", {
        cardId: "a2-64g",
      }),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 8 --load-format pt", {
        cardId: "a2-64g",
      }),
    ).toBeNull();

    // P1 #4: --max-model-len auto --max-model-len 8192 uses final explicit 8192
    const autoThen8192Href = buildHardwareDeployHrefFromCommand(
      "vllm serve Qwen/Qwen3-8B -tp 8 --max-model-len auto --max-model-len 8192",
      { cardId: "a2-64g" },
    );
    const autoThen8192Return = buildCalculatorReturnToFromDeploy(extractDeployPayload(autoThen8192Href));
    expect(autoThen8192Return).toContain("maxLen=8192");
    expect(autoThen8192Return).not.toContain("maxLen=auto");

    // P1 #5 & P2 #2: --max-model-len 64 stays 64 in launch command, and maxLen=auto/-1 displays in rendered input
    const len64Plan = evaluateDeployPlan({ model: "qwen3-8b", cardId: "a2-64g", tpSize: 8, maxModelLen: 64 });
    expect(len64Plan.inputSummary.maxModelLen).toBe(64);
    expect(buildCurrentPlanCliHint(len64Plan)).toContain("--max-model-len 64");
    expect(autoHcclHtml).toContain('value="auto"');

    // P1 #6: n_positions: 16384 alongside max_position_embeddings: 40960 takes minimum 16,384 (blocks 32,768)
    const qwenCheckedIn = JSON.parse(
      readFileSync("src/sim/modelspec/presets/Qwen3-8B.config.json", "utf8"),
    ) as Record<string, unknown>;
    const qwenWithNPos = {
      ...qwenCheckedIn,
      n_positions: 16384,
      max_position_embeddings: 40960,
    };
    const nPosDirect = evaluateDeployPlan({
      model: qwenWithNPos,
      cardId: "a3-die64g",
      tpSize: 8,
      maxModelLen: 32768,
    });
    expect(nPosDirect.fourQuestions.q1Fit.verdict).toBe("blocked");
    const nPosShared = serializeCustomModelForShare(JSON.stringify(qwenWithNPos));
    expect(nPosShared.ok).toBe(true);
    if (nPosShared.ok) {
      const nPosReopened = evaluateDeployPlan({
        model: JSON.parse(
          parseCustomModelParam(new URLSearchParams({ customModel: nPosShared.compact }))!,
        ) as Record<string, unknown>,
        cardId: "a3-die64g",
        tpSize: 8,
        maxModelLen: 32768,
      });
      expect(nPosReopened.fourQuestions.q1Fit.verdict).toBe("blocked");
    }

    // P1 #7: LongRoPE auto-fit starts at original_max_position_embeddings=2048 (16 blocks at B=128)
    const longRopeCfg = {
      ...qwenCheckedIn,
      max_position_embeddings: 8192,
      original_max_position_embeddings: 2048,
      rope_scaling: { rope_type: "longrope", factor: 4 },
    };
    const longRopeAuto = evaluateDeployPlan({
      model: longRopeCfg,
      cardId: "a3-die64g",
      tpSize: 8,
      autoMaxModelLen: "auto",
    });
    expect(longRopeAuto.inputSummary.maxModelLen).toBe(2048);
    expect(longRopeAuto.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(16);

    // P1 #8, #9, #10, #11: SpeculativeConfig extra="forbid", suffix tree depth, lax "2.0", and invalid field preservation
    for (const badSpec of [
      { method: "ngram", num_speculative_tokens: 2, prompt_lookup_mni: 4 },
      { method: "ngram", num_speculative_tokens: 2, draft_sample_method: "banana" },
      { method: "ngram", num_speculative_tokens: 2, use_heterogeneous_vocab: true },
      { method: "draft_model", model: "Qwen/Qwen3-0.6B", num_speculative_tokens: null },
    ]) {
      expect(
        evaluateDeployPlan({
          model: "qwen3-8b",
          cardId: "a3-die64g",
          tpSize: 8,
          speculativeConfig: badSpec,
        }).fourQuestions.q1Fit.verdict,
      ).toBe("blocked");
    }
    const suffixValid = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a3-die64g",
      version: "v0.30.0",
      tpSize: 8,
      useV2ModelRunner: false,
      speculativeConfig: { method: "suffix", suffix_decoding_max_tree_depth: 6 },
    });
    expect(suffixValid.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    expect(suffixValid.inputSummary.numSpecTokens).toBe(6);

    const laxTwoZero = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a3-die64g",
      version: "v0.30.0",
      tpSize: 8,
      useV2ModelRunner: false,
      speculativeConfig: { method: "ngram", num_speculative_tokens: "2.0" },
    });
    expect(laxTwoZero.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    expect(laxTwoZero.inputSummary.numSpecTokens).toBe(2);

    const badMinStr = { method: "ngram", num_speculative_tokens: 2, prompt_lookup_min: "invalid" };
    const sharedBadSpecQs = buildCalculatorQueryParams({
      presetId: "qwen3-8b",
      cardId: "a3-die64g",
      tpSize: 8,
      speculativeConfig: badMinStr,
    });
    const parsedBadSpec = parseCalculatorQueryParams(sharedBadSpecQs);
    expect(parsedBadSpec.speculativeConfig).toBeDefined();
    expect(parsedBadSpec.speculativeConfig?.prompt_lookup_min).toBe("invalid");
    expect(
      evaluateDeployPlan({
        model: "qwen3-8b",
        cardId: "a3-die64g",
        tpSize: 8,
        speculativeConfig: parsedBadSpec.speculativeConfig!,
      }).fourQuestions.q1Fit.verdict,
    ).toBe("blocked");
  });

  it("Round-14 regressions: main SpeculativeConfig fields, CLI hyphen keys, 3-int batch schedule, specTokens/specConfig sync", () => {
    // R14-P1-1: main MRV2 EAGLE-3 with disable_lookahead_block_hashes: true passes Doctor, Calculator, and strict 3D handoff
    const eagleMainCmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"eagle3","model":"Qwen/Qwen3-8B-Eagle3","num_speculative_tokens":3,"disable_lookahead_block_hashes":true}'`;
    const eagleMainDoc = runSingleConfigDoctor(eagleMainCmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "main",
    });
    expect(eagleMainDoc.errors).toHaveLength(0);
    expect(eagleMainDoc.hasBlockers).toBe(false);
    const eagleMainPlan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "main",
      tpSize: 2,
      useV2ModelRunner: true,
      speculativeConfig: {
        method: "eagle3",
        model: "Qwen/Qwen3-8B-Eagle3",
        num_speculative_tokens: 3,
        disable_lookahead_block_hashes: true,
      },
    });
    expect(eagleMainPlan.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    expect(
      buildHardwareDeployHrefFromCommand(eagleMainCmd, {
        cardId: "a2-64g",
        version: "main",
      }),
    ).not.toBeNull();
    // Still rejected as unknown field on v0.30.0
    const eagleV030Doc = runSingleConfigDoctor(eagleMainCmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    expect(eagleV030Doc.errors.length).toBeGreaterThan(0);

    // R14-P1-2: CLI hyphen-to-underscore normalization in --speculative-config (vllm/engine/arg_utils.py#L1951-L1953)
    const hyphenCmd = `VLLM_USE_V2_MODEL_RUNNER=0 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"ngram","num_speculative_tokens":2,"prompt-lookup-max":4}'`;
    const hyphenDoc = runSingleConfigDoctor(hyphenCmd, {
      mode: "full",
      hardwareFamily: "A2",
      version: "v0.30.0",
    });
    expect(hyphenDoc.errors).toHaveLength(0);
    expect(hyphenDoc.parsed.speculativeConfig).toEqual({
      method: "ngram",
      num_speculative_tokens: 2,
      prompt_lookup_max: 4,
    });

    // R14-P1-3: num_speculative_tokens_per_batch_size requires 3 integers per tuple
    for (const badSchedule of [[[1, 4]], [[1, 4, "bad"]]]) {
      const badSchedSpec = {
        method: "ngram",
        num_speculative_tokens: 2,
        num_speculative_tokens_per_batch_size: badSchedule,
      };
      const badSchedPlan = evaluateDeployPlan({
        model: "qwen3-8b",
        cardId: "a2-64g",
        version: "v0.30.0",
        tpSize: 2,
        useV2ModelRunner: false,
        speculativeConfig: badSchedSpec,
      });
      expect(badSchedPlan.fourQuestions.q1Fit.verdict).toBe("blocked");
      const badSchedCmd = `VLLM_USE_V2_MODEL_RUNNER=0 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '${JSON.stringify(badSchedSpec)}'`;
      expect(
        buildHardwareDeployHrefFromCommand(badSchedCmd, {
          cardId: "a2-64g",
          version: "v0.30.0",
        }),
      ).toBeNull();
    }
    const validSchedSpec = {
      method: "ngram",
      num_speculative_tokens: 4,
      num_speculative_tokens_per_batch_size: [
        [1, 8, 4],
        [9, 32, 2],
      ],
    };
    const validSchedPlan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      speculativeConfig: validSchedSpec,
    });
    expect(validSchedPlan.fourQuestions.q1Fit.verdict).not.toBe("blocked");

    // R14-P1-4: Reopening Calculator URL with specTokens=4 & specConfig num_speculative_tokens:2 (and reversed) stays consistent
    const q4vs2 = parseCalculatorQueryParams(
      new URLSearchParams(
        "tab=calculator&preset=qwen3-8b&card=a2-64g&tp=2&v2=0&version=v0.30.0&specTokens=4&specConfig=%7B%22method%22%3A%22ngram%22%2C%22num_speculative_tokens%22%3A2%7D",
      ),
    );
    const plan4vs2 = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      numSpecTokens: q4vs2.numSpecTokens!,
      speculativeConfig: q4vs2.speculativeConfig!,
    });
    expect(plan4vs2.inputSummary.numSpecTokens).toBe(4);
    expect(buildCurrentPlanCliHint(plan4vs2)).toContain('"num_speculative_tokens":4');
    expect(buildCurrentPlanCliHint(plan4vs2)).not.toContain('"num_speculative_tokens":2');

    const q2vs4 = parseCalculatorQueryParams(
      new URLSearchParams(
        "tab=calculator&preset=qwen3-8b&card=a2-64g&tp=2&v2=0&version=v0.30.0&specTokens=2&specConfig=%7B%22method%22%3A%22ngram%22%2C%22num_speculative_tokens%22%3A4%7D",
      ),
    );
    const plan2vs4 = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      numSpecTokens: q2vs4.numSpecTokens!,
      speculativeConfig: q2vs4.speculativeConfig!,
    });
    expect(plan2vs4.inputSummary.numSpecTokens).toBe(2);
    expect(buildCurrentPlanCliHint(plan2vs4)).toContain('"num_speculative_tokens":2');
    expect(buildCurrentPlanCliHint(plan2vs4)).not.toContain('"num_speculative_tokens":4');
  });

  it("Round-15 regressions: supported_options gating, FLy/synthetic cross-checks, batch schedule invariants, 17-row round-trip, short maxLen, __proto__, MTP aliases, Pydantic bool coercion, pre-parsed version parity", () => {
    // R15-P1-1: per-speculator supported_options on main
    for (const wrongOptCfg of [
      { method: "eagle3", model: "Qwen/Qwen3-8B-Eagle3", num_speculative_tokens: 3, xpress_topc: 4 },
      { method: "eagle3", model: "Qwen/Qwen3-8B-Eagle3", num_speculative_tokens: 3, speculator_options: {} },
      { method: "ngram", num_speculative_tokens: 2, draft_lm_head_quantization: "fp8" },
    ]) {
      const cmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '${JSON.stringify(wrongOptCfg)}'`;
      expect(
        runSingleConfigDoctor(cmd, { mode: "full", hardwareFamily: "A2", version: "main" }).errors.length,
      ).toBeGreaterThan(0);
      expect(
        evaluateDeployPlan({
          model: "qwen3-8b",
          cardId: "a2-64g",
          version: "main",
          tpSize: 2,
          useV2ModelRunner: true,
          speculativeConfig: wrongOptCfg,
        }).fourQuestions.q1Fit.verdict,
      ).toBe("blocked");
      expect(buildHardwareDeployHrefFromCommand(cmd, { cardId: "a2-64g", version: "main" })).toBeNull();
    }

    // R15-P1-2: Calculator validates FLy against URL-overridden specTokens
    const flyBlocked = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "main",
      tpSize: 2,
      useV2ModelRunner: true,
      numSpecTokens: 2,
      speculativeConfig: {
        method: "eagle3",
        model: "Qwen/Qwen3-8B-Eagle3",
        num_speculative_tokens: 3,
        rejection_sample_method: "fly",
        fly_window_size: 2,
      },
    });
    expect(flyBlocked.fourQuestions.q1Fit.verdict).toBe("blocked");
    const flyPass = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "main",
      tpSize: 2,
      useV2ModelRunner: true,
      numSpecTokens: 3,
      speculativeConfig: {
        method: "eagle3",
        model: "Qwen/Qwen3-8B-Eagle3",
        num_speculative_tokens: 2,
        rejection_sample_method: "fly",
        fly_window_size: 2,
      },
    });
    expect(flyPass.fourQuestions.q1Fit.verdict).not.toBe("blocked");

    // R15-P1-3: synthetic_acceptance_rates length mismatch blocked even when specTokens overrides
    const synthMismatch = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      numSpecTokens: 4,
      speculativeConfig: {
        method: "ngram",
        num_speculative_tokens: 2,
        rejection_sample_method: "synthetic",
        synthetic_acceptance_rates: [0.9, 0.5],
      },
    });
    expect(synthMismatch.fourQuestions.q1Fit.verdict).toBe("blocked");

    // R15-P1-4: dynamic batch schedule reversed, overlap, missing start=1, empty list rejected
    for (const badSched of [
      [[4, 1, 2]],
      [
        [1, 3, 2],
        [2, 4, 1],
      ],
      [[2, 3, 1]],
      [],
    ]) {
      const cfg = {
        method: "ngram",
        num_speculative_tokens: 2,
        num_speculative_tokens_per_batch_size: badSched,
      };
      const cmd = `VLLM_USE_V2_MODEL_RUNNER=0 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '${JSON.stringify(cfg)}'`;
      expect(
        runSingleConfigDoctor(cmd, { mode: "full", hardwareFamily: "A2" }).errors.length,
      ).toBeGreaterThan(0);
      expect(
        evaluateDeployPlan({
          model: "qwen3-8b",
          cardId: "a2-64g",
          version: "v0.30.0",
          tpSize: 2,
          useV2ModelRunner: false,
          speculativeConfig: cfg,
        }).fourQuestions.q1Fit.verdict,
      ).toBe("blocked");
      expect(buildHardwareDeployHrefFromCommand(cmd, { cardId: "a2-64g" })).toBeNull();
    }

    // R15-P1-5: 17-row batch schedule survives Calculator, strict 3D handoff, and share reopen
    const rows17 = Array.from({ length: 17 }, (_, idx) => [idx + 1, idx + 1, 2]);
    const sched17Cfg = {
      method: "ngram",
      num_speculative_tokens: 2,
      num_speculative_tokens_per_batch_size: rows17,
    };
    const sched17Plan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      speculativeConfig: sched17Cfg,
    });
    expect(sched17Plan.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    const sched17Cmd = `VLLM_USE_V2_MODEL_RUNNER=0 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '${JSON.stringify(sched17Cfg)}'`;
    expect(buildHardwareDeployHrefFromCommand(sched17Cmd, { cardId: "a2-64g" })).not.toBeNull();
    const sched17Qs = buildCalculatorQueryParams({
      presetId: "qwen3-8b",
      cardId: "a2-64g",
      tpSize: 2,
      speculativeConfig: sched17Cfg,
    });
    const parsed17 = parseCalculatorQueryParams(sched17Qs);
    expect(parsed17.speculativeConfig?.num_speculative_tokens_per_batch_size).toEqual(rows17);

    // R15-P1-6: short maxLen=8 and maxLen=63 round-trip faithfully via Calculator query params
    for (const shortLen of [8, 63, 64]) {
      const qs = buildCalculatorQueryParams({
        presetId: "qwen3-8b",
        cardId: "a2-64g",
        tpSize: 2,
        maxModelLen: shortLen,
      });
      expect(parseCalculatorQueryParams(qs).maxModelLen).toBe(shortLen);
    }

    // R15-P1-8: __proto__ JSON key is NOT dropped during CLI normalization
    const protoCmd = `vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"ngram","num_speculative_tokens":2,"__proto__":1}'`;
    expect(
      runSingleConfigDoctor(protoCmd, { mode: "full", hardwareFamily: "A2" }).errors.length,
    ).toBeGreaterThan(0);

    // R15-P1-9: main MTP aliases step5_mtp & nemotron3_5_transcribe_mtp
    for (const alias of ["step5_mtp", "nemotron3_5_transcribe_mtp"]) {
      const mtpCmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve zai-org/GLM-5.3-Flash -tp 16 --enable-expert-parallel --quantization ascend --speculative-config '{"method":"${alias}","num_speculative_tokens":1}'`;
      expect(
        runSingleConfigDoctor(mtpCmd, { mode: "full", hardwareFamily: "A3", version: "main" }).errors,
      ).toHaveLength(0);
      expect(
        buildHardwareDeployHrefFromCommand(mtpCmd, { cardId: "a3-die64g", version: "main" }),
      ).not.toBeNull();
      expect(
        runSingleConfigDoctor(mtpCmd, { mode: "full", hardwareFamily: "A3", version: "v0.30.0" }).errors
          .length,
      ).toBeGreaterThan(0);
    }

    // R15-P1-10: Pydantic boolean coercion in schedule tuple and fly_entropy_threshold
    const boolTupleCmd = `VLLM_USE_V2_MODEL_RUNNER=0 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"ngram","num_speculative_tokens":2,"num_speculative_tokens_per_batch_size":[[true,4,2]]}'`;
    expect(runSingleConfigDoctor(boolTupleCmd, { mode: "full", hardwareFamily: "A2" }).errors).toHaveLength(
      0,
    );
    expect(buildHardwareDeployHrefFromCommand(boolTupleCmd, { cardId: "a2-64g" })).not.toBeNull();
    const boolFlyCmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"eagle3","model":"Qwen/Qwen3-8B-Eagle3","num_speculative_tokens":3,"rejection_sample_method":"fly","fly_entropy_threshold":true}'`;
    expect(
      runSingleConfigDoctor(boolFlyCmd, { mode: "full", hardwareFamily: "A2", version: "main" }).errors,
    ).toHaveLength(0);
    expect(
      buildHardwareDeployHrefFromCommand(boolFlyCmd, { cardId: "a2-64g", version: "main" }),
    ).not.toBeNull();

    // R15-P2-1: buildHardwareDeployHrefFromCommand parity between raw command string and default-parsed ParsedVllmServeCommand under version="main"
    const eagleMainParityCmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"eagle3","model":"Qwen/Qwen3-8B-Eagle3","num_speculative_tokens":3,"disable_lookahead_block_hashes":true}'`;
    const mainStrHref = buildHardwareDeployHrefFromCommand(eagleMainParityCmd, {
      cardId: "a2-64g",
      version: "main",
    });
    const mainPreParsedHref = buildHardwareDeployHrefFromCommand(parseVllmServeCommand(eagleMainParityCmd), {
      cardId: "a2-64g",
      version: "main",
    });
    expect(mainStrHref).not.toBeNull();
    expect(mainPreParsedHref).toBe(mainStrHref);

    // R16-P1-1: Rendered Calculator URL reopen preserves maxLen=8 and maxLen=63 into CLI (no silent 32768 fallback)
    for (const shortLen of [8, 63, 64]) {
      const qs = buildCalculatorQueryParams({
        presetId: "qwen3-8b",
        cardId: "a2-64g",
        tpSize: 2,
        maxModelLen: shortLen,
      });
      const renderedHtml = renderToStaticMarkup(
        createElement(DeployCalculatorView, { mode: "full", searchParams: qs }),
      );
      expect(renderedHtml).toContain(`--max-model-len ${shortLen}`);
    }

    // R16-P1-2: Omitted num_speculative_tokens with specTokens merge matches CLI behavior in both directions
    const flyOmittedBlocked = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "main",
      tpSize: 2,
      useV2ModelRunner: true,
      numSpecTokens: 2,
      speculativeConfig: {
        method: "eagle3",
        model: "Qwen/Qwen3-8B-Eagle3",
        rejection_sample_method: "fly",
        fly_window_size: 2,
      },
    });
    expect(flyOmittedBlocked.fourQuestions.q1Fit.verdict).toBe("blocked");
    const ngramOmittedPass = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      numSpecTokens: 2,
      speculativeConfig: { method: "ngram" },
    });
    expect(ngramOmittedPass.fourQuestions.q1Fit.verdict).not.toBe("blocked");

    // R16-P1-3: Plain DFlash model rejects xpress_topc on main
    const plainDflashXpressCmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"dflash","model":"z-lab/Qwen3-8B-DFlash-b16","num_speculative_tokens":3,"xpress_topc":4}'`;
    expect(
      runSingleConfigDoctor(plainDflashXpressCmd, { mode: "full", hardwareFamily: "A2", version: "main" })
        .errors.length,
    ).toBeGreaterThan(0);
    expect(
      buildHardwareDeployHrefFromCommand(plainDflashXpressCmd, { cardId: "a2-64g", version: "main" }),
    ).toBeNull();

    // R16-P1-4: Omitting num_speculative_tokens with empty synthetic rates or length=0 is rejected
    for (const impossibleSyn of [
      {
        method: "eagle3",
        model: "Qwen/Qwen3-8B-Eagle3",
        rejection_sample_method: "synthetic",
        synthetic_acceptance_rates: [],
      },
      {
        method: "eagle3",
        model: "Qwen/Qwen3-8B-Eagle3",
        rejection_sample_method: "synthetic",
        synthetic_acceptance_length: 0,
      },
    ]) {
      const impossibleCmd = `vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '${JSON.stringify(impossibleSyn)}'`;
      expect(
        runSingleConfigDoctor(impossibleCmd, { mode: "full", hardwareFamily: "A2" }).errors.length,
      ).toBeGreaterThan(0);
      expect(buildHardwareDeployHrefFromCommand(impossibleCmd, { cardId: "a2-64g" })).toBeNull();
    }

    // R16-P2-1: Pydantic scalar boolean coercion num_speculative_tokens: true -> 1
    const boolScalarCmd = `VLLM_USE_V2_MODEL_RUNNER=0 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"ngram","num_speculative_tokens":true}'`;
    expect(
      runSingleConfigDoctor(boolScalarCmd, { mode: "full", hardwareFamily: "A2", version: "v0.30.0" }).errors,
    ).toHaveLength(0);
    expect(
      buildHardwareDeployHrefFromCommand(boolScalarCmd, { cardId: "a2-64g", version: "v0.30.0" }),
    ).not.toBeNull();
  });

  it("Round-17 regressions: 42-row eagle3 hint preservation, XPress leaf checkpoint vs vocab bound, and session_id Ask handoff isolation", async () => {
    // R17-P1-1: 42-row schedule + model (<=512B raw -> >512B after merging specTokens) keeps eagle3 without falling back to ngram
    const sched42 = Array.from({ length: 42 }, (_, idx) => [idx + 1, idx + 1, 2]);
    const spec42Cfg = {
      method: "eagle3",
      model: "Qwen/Qwen3-8B-Eagle3",
      num_speculative_tokens_per_batch_size: sched42,
    };
    expect(JSON.stringify(spec42Cfg).length).toBeLessThanOrEqual(512);
    const plan42 = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      numSpecTokens: 2,
      speculativeConfig: spec42Cfg,
    });
    expect(JSON.stringify(plan42.inputSummary.speculativeConfig).length).toBeGreaterThan(512);
    expect(plan42.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    const cli42 = buildCurrentPlanCliHint(plan42);
    expect(cli42).toContain('"method":"eagle3"');
    expect(cli42).toContain('"num_speculative_tokens":2');
    expect(cli42).not.toContain('"method":"ngram"');
    expect(
      runSingleConfigDoctor(cli42, { mode: "full", hardwareFamily: "A2", version: "v0.30.0" }).errors,
    ).toEqual([]);
    const qs42 = buildCalculatorQueryParams({
      presetId: "qwen3-8b",
      cardId: "a2-64g",
      tpSize: 2,
      numSpecTokens: 2,
      speculativeConfig: spec42Cfg,
    });
    expect(parseCalculatorQueryParams(qs42).speculativeConfig?.method).toBe("eagle3");

    // R17-P1-2: Parent directory xpress-eval must not unlock xpress_topc on DFlash leaf, while opaque /models/drafter under dflash allows it
    const parentSpoofCmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"dflash","model":"/models/xpress-eval/Qwen3-8B-DFlash-b16","xpress_topc":4,"num_speculative_tokens":1}'`;
    expect(
      runSingleConfigDoctor(parentSpoofCmd, { mode: "full", hardwareFamily: "A2", version: "main" }).errors
        .length,
    ).toBeGreaterThan(0);
    expect(
      buildHardwareDeployHrefFromCommand(parentSpoofCmd, { cardId: "a2-64g", version: "main" }),
    ).toBeNull();
    expect(
      evaluateDeployPlan({
        model: "qwen3-8b",
        cardId: "a2-64g",
        version: "main",
        tpSize: 2,
        useV2ModelRunner: true,
        speculativeConfig: {
          method: "dflash",
          model: "/models/xpress-eval/Qwen3-8B-DFlash-b16",
          xpress_topc: 4,
          num_speculative_tokens: 1,
        },
      }).fourQuestions.q1Fit.verdict,
    ).toBe("blocked");

    const opaqueDrafterCmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"dflash","model":"/models/drafter","xpress_topc":4,"num_speculative_tokens":1}'`;
    expect(
      runSingleConfigDoctor(opaqueDrafterCmd, { mode: "full", hardwareFamily: "A2", version: "main" }).errors,
    ).toHaveLength(0);
    expect(
      buildHardwareDeployHrefFromCommand(opaqueDrafterCmd, { cardId: "a2-64g", version: "main" }),
    ).not.toBeNull();
    expect(
      evaluateDeployPlan({
        model: "qwen3-8b",
        cardId: "a2-64g",
        version: "main",
        tpSize: 2,
        useV2ModelRunner: true,
        speculativeConfig: {
          method: "dflash",
          model: "/models/drafter",
          xpress_topc: 4,
          num_speculative_tokens: 1,
        },
      }).fourQuestions.q1Fit.verdict,
    ).not.toBe("blocked");

    // R17-P2-3: xpress_topc must not exceed vocab_size / draft_vocab_size (both custom config & known preset CLI)
    const custom32kModel = {
      model_type: "qwen3",
      hidden_size: 4096,
      num_hidden_layers: 36,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      intermediate_size: 12288,
      vocab_size: 32000,
    };
    expect(
      evaluateDeployPlan({
        model: custom32kModel,
        cardId: "a2-64g",
        version: "main",
        tpSize: 2,
        useV2ModelRunner: true,
        speculativeConfig: {
          method: "dflash",
          model: "/models/drafter",
          xpress_topc: 32000,
          num_speculative_tokens: 1,
        },
      }).fourQuestions.q1Fit.verdict,
    ).not.toBe("blocked");
    expect(
      evaluateDeployPlan({
        model: custom32kModel,
        cardId: "a2-64g",
        version: "main",
        tpSize: 2,
        useV2ModelRunner: true,
        speculativeConfig: {
          method: "dflash",
          model: "/models/drafter",
          xpress_topc: 32001,
          num_speculative_tokens: 1,
        },
      }).fourQuestions.q1Fit.verdict,
    ).toBe("blocked");

    const topcOverQwen3Cmd = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"dflash","model":"/models/drafter","xpress_topc":151937,"num_speculative_tokens":1}'`;
    expect(
      runSingleConfigDoctor(topcOverQwen3Cmd, { mode: "full", hardwareFamily: "A2", version: "main" }).errors
        .length,
    ).toBeGreaterThan(0);

    // R17-P1-6: Troubleshoot -> Ask redacts session_id secrets cleanly without leaking raw values
    const diffSessPayload = buildTroubleshootChatAnalysis(
      [
        "2026-04-12 10:00:00 session_id=s1-alpha-secret [Rank 0] RuntimeError: NPU out of memory",
        "2026-04-12 10:00:01 session_id=s2-beta-secret [Rank 1] HCCL Error: EI0006 Notify wait execute timeout",
      ].join("\n"),
    );
    expect(diffSessPayload).toBeDefined();
    expect(diffSessPayload!.rawInput).not.toContain("s1-alpha-secret");
    expect(diffSessPayload!.rawInput).not.toContain("s2-beta-secret");
    expect(diffSessPayload!.rawInput).toContain("[REDACTED");
    const { runDeterministicToolEvidence, verifyToolEvidence } = await import(
      "../../../server/tool-evidence"
    );
    const diffSessEv = runDeterministicToolEvidence(diffSessPayload!);
    expect(verifyToolEvidence(diffSessEv).ok).toBe(true);

    const sameSessPayload = buildTroubleshootChatAnalysis(
      [
        "2026-04-12 10:00:00 session_id=s1-alpha-secret [Rank 0] RuntimeError: NPU out of memory",
        "2026-04-12 10:00:01 session_id=s1-alpha-secret [Rank 1] HCCL Error: EI0006 Notify wait execute timeout",
      ].join("\n"),
    );
    const sameSessEv = runDeterministicToolEvidence(sameSessPayload!);
    expect(sameSessEv.sanitizedInput.rawInput).not.toContain("s1-alpha-secret");
    expect(verifyToolEvidence(sameSessEv).ok).toBe(true);
  });

  it("Round-18 regressions: 42-row Ask array preservation, 64-row Calc+3D round-trip, HF hub cache XPress blocking, 3D cross-run frame isolation, and session delimiters", async () => {
    const { runDeterministicToolEvidence, verifyToolEvidence } = await import(
      "../../../server/tool-evidence"
    );
    const { deriveHardwareFaultFrame } = await import("./troubleshootHardwareModel");

    // R18-P1-1: 42-row eagle3 config via buildDeployChatAnalysis + MCP tool-evidence preserves numeric schedule array
    const sched42 = Array.from({ length: 42 }, (_, idx) => [idx + 1, idx + 1, 2]);
    const deployAsk42 = buildDeployChatAnalysis({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      numSpecTokens: 2,
      speculativeConfig: {
        method: "eagle3",
        model: "Qwen/Qwen3-8B-Eagle3",
        num_speculative_tokens_per_batch_size: sched42,
      },
    });
    expect(deployAsk42).toBeDefined();
    const deployEv42 = runDeterministicToolEvidence(deployAsk42!);
    expect(deployEv42.keyMetrics.q1Verdict).not.toBe("blocked");
    expect(
      Array.isArray(
        (deployEv42.sanitizedInput.speculativeConfig as Record<string, unknown>)
          .num_speculative_tokens_per_batch_size,
      ),
    ).toBe(true);
    expect(verifyToolEvidence(deployEv42).ok).toBe(true);

    // R18-P1-2: 64-row (~761B raw -> ~788B merged) eagle3 survives URL round-trip, Calculator render, and strict 3D handoff
    const sched64 = Array.from({ length: 64 }, (_, idx) => [idx + 1, idx + 1, 2]);
    const cfg64 = {
      method: "eagle3",
      model: "/mnt/checkpoints/production/drafts/experiment-set-1/Qwen3-8B-Eagle3",
      num_speculative_tokens_per_batch_size: sched64,
    };
    const plan64 = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      numSpecTokens: 2,
      speculativeConfig: cfg64,
    });
    expect(plan64.fourQuestions.q1Fit.verdict).not.toBe("blocked");
    const qs64 = buildCalculatorQueryParams({
      presetId: "qwen3-8b",
      cardId: "a2-64g",
      tpSize: 2,
      numSpecTokens: 2,
      speculativeConfig: plan64.inputSummary.speculativeConfig,
    });
    expect(parseCalculatorQueryParams(qs64).speculativeConfig?.method).toBe("eagle3");
    const rendered64 = renderToStaticMarkup(
      createElement(DeployCalculatorView, { mode: "full", searchParams: qs64 }),
    )
      .replace(/&quot;/g, '"')
      .replace(/&#x27;/g, "'");
    expect(rendered64).toContain('"method":"eagle3"');
    expect(rendered64).not.toContain('"method":"ngram"');
    const cli64 = buildCurrentPlanCliHint(plan64);
    const strict3d64 = buildHardwareDeployHrefFromCommand(cli64, { cardId: "a2-64g", version: "v0.30.0" });
    expect(strict3d64).not.toBeNull();
    expect(extractDeployPayload(strict3d64).calc?.speculativeConfig?.method).toBe("eagle3");

    // R18-P1-3: Hugging Face hub cache flattened `models--xpress-eval--Qwen3-8B-DFlash-b16` must NOT unlock xpress_topc
    const hfCachePlainDflash = `VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B -tp 2 --speculative-config '{"method":"dflash","model":"/root/.cache/huggingface/hub/models--xpress-eval--Qwen3-8B-DFlash-b16/snapshots/0123456789abcdef0123456789abcdef01234567","xpress_topc":4,"num_speculative_tokens":1}'`;
    expect(
      runSingleConfigDoctor(hfCachePlainDflash, { mode: "full", hardwareFamily: "A2", version: "main" })
        .errors.length,
    ).toBeGreaterThan(0);
    expect(
      buildHardwareDeployHrefFromCommand(hfCachePlainDflash, { cardId: "a2-64g", version: "main" }),
    ).toBeNull();
    expect(
      evaluateDeployPlan({
        model: "qwen3-8b",
        cardId: "a2-64g",
        version: "main",
        tpSize: 2,
        useV2ModelRunner: true,
        speculativeConfig: {
          method: "dflash",
          model:
            "models--xpress-eval--Qwen3-8B-DFlash-b16/snapshots/0123456789abcdef0123456789abcdef01234567",
          xpress_topc: 4,
          num_speculative_tokens: 1,
        },
      }).fourQuestions.q1Fit.verdict,
    ).toBe("blocked");

    // R18-P2-3: 3D fault frame stays neutral or isolated when conflicting instances share ASCEND_RT_VISIBLE_DEVICES
    const crossRunFrameReport = analyzeTroubleshootInput(
      [
        "2026-04-12 10:00:00 instance=inst-a ASCEND_RT_VISIBLE_DEVICES=2,3 [Rank 0] RuntimeError: NPU out of memory",
        "2026-04-12 10:00:01 instance=inst-b ASCEND_RT_VISIBLE_DEVICES=2,3 [Rank 1] RuntimeError: NPU out of memory",
      ].join("\n"),
    );
    const hwFrame = deriveHardwareFaultFrame(crossRunFrameReport, "a2-64g", 99);
    expect(hwFrame.rankUnits.find((u) => u.rank === 3)?.state).not.toBe("root-cause");

    // R19-P1-2 & R19-P1-3: CI_JOB_TOKENS_PROD, DB_PASSWORD=abc]def & session_id redacted completely in Ask + MCP
    const askLeakCheck = buildTroubleshootChatAnalysis(
      [
        "2026-04-12 10:00:00 CI_JOB_TOKENS_PROD=ci-leak-999 DB_PASSWORD=abc]def_pw (session_id=s1-sec) [Rank 0] RuntimeError: NPU out of memory",
        "2026-04-12 10:00:01 session_id=s1-sec [Rank 1] HCCL Error: EI0006 Notify wait execute timeout",
      ].join("\n"),
    );
    expect(askLeakCheck).toBeDefined();
    for (const secret of ["ci-leak-999", "abc]def_pw", "def_pw", "s1-sec"]) {
      expect(askLeakCheck!.rawInput).not.toContain(secret);
    }
    expect(verifyToolEvidence(runDeterministicToolEvidence(askLeakCheck!)).ok).toBe(true);

    // R19-P1-4: Merged >2048B speculativeConfig (2025B raw -> 2052B merged) is blocked upfront instead of returning pass with dropped CLI/URL
    const overLimitCfg = {
      method: "eagle3",
      model: "/mnt/checkpoints/production/drafts/experiment-set-1/Qwen3-8B-Eagle3",
      num_speculative_tokens_per_batch_size: sched64,
      draft_load_config: {
        ignore_patterns: Array.from(
          { length: 26 },
          (_, i) => `checkpoint_shard_partition_weights_${String(i).padStart(4, "0")}*.bin`,
        ),
      },
    };
    expect(JSON.stringify(overLimitCfg).length).toBeGreaterThan(2020);
    expect(JSON.stringify(overLimitCfg).length).toBeLessThanOrEqual(2048);
    const overLimitPlan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      version: "v0.30.0",
      tpSize: 2,
      useV2ModelRunner: false,
      numSpecTokens: 2,
      speculativeConfig: overLimitCfg,
    });
    expect(overLimitPlan.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(buildCurrentPlanCliHint(overLimitPlan)).toContain('"method":"eagle3"');

    // R19-P1-7: 82KB log keeps middle INFO engine starting boundary in Ask excerpt so cascadeRankCount stays 0
    const noisePad = Array.from(
      { length: 900 },
      (_, idx) => `2026-04-12 10:00:00 INFO step=${idx} normal healthy worker heartbeat ${"x".repeat(36)}`,
    ).join("\n");
    const longRestartAsk = buildTroubleshootChatAnalysis(
      [
        "2026-04-12 09:59:59 pid=100 run_id=run-a [Rank 0] INFO warmup start",
        noisePad,
        "2026-04-12 10:00:01 pid=100 run_id=run-a [Rank 0] RuntimeError: NPU out of memory",
        noisePad.slice(0, 10000),
        "2026-04-12 10:00:02 pid=100 run_id=run-a INFO engine starting",
        noisePad,
        "2026-04-12 10:00:03 pid=100 run_id=run-a [Rank 1] HCCL Error: EI0006 Notify wait execute timeout",
      ].join("\n"),
    );
    expect(longRestartAsk).toBeDefined();
    expect(longRestartAsk!.rawInput).toContain("INFO engine starting");
    expect(runDeterministicToolEvidence(longRestartAsk!).keyMetrics.cascadeRankCount).toBe(0);

    // R19-P2-4: Multi-instance mix stays logical-only neutral; single-instance ASCEND_RT_VISIBLE_DEVICES=2,3 paints slot 3 root-cause
    const multiInstReport = analyzeTroubleshootInput(
      [
        "2026-04-12 10:00:00 instance=inst-a ASCEND_RT_VISIBLE_DEVICES=2,3 [Rank 0] RuntimeError: NPU out of memory",
        "2026-04-12 10:00:01 instance=inst-b ASCEND_RT_VISIBLE_DEVICES=2,3 [Rank 1] RuntimeError: NPU out of memory",
        "2026-04-12 10:00:02 instance=inst-a ASCEND_RT_VISIBLE_DEVICES=2,3 [Rank 1] RuntimeError: NPU out of memory",
      ].join("\n"),
    );
    expect(deriveHardwareFaultFrame(multiInstReport, "a2-64g", 99).mappingMode).toBe("logical-only");
    const singleInstSlot3Report = analyzeTroubleshootInput(
      [
        "export ASCEND_RT_VISIBLE_DEVICES=2,3",
        "2026-04-12 10:00:00 [Rank 0] RuntimeError: NPU out of memory",
        "2026-04-12 10:00:02 [Rank 1] RuntimeError: NPU out of memory",
      ].join("\n"),
    );
    const slot3Frame = deriveHardwareFaultFrame(singleInstSlot3Report, "a2-64g", 99);
    expect(slot3Frame.rankUnits.find((u) => u.rank === 3)?.state).toBe("root-cause");

    // R19-P1-1: Shipped viewer.js parseDeployParam decodes >1024-char strict3d64 param instead of returning null
    const viewerSrc = readFileSync("experiences/hardware/viewer.js", "utf8");
    const specsStart = viewerSrc.indexOf("const DEPLOY_CARDS={");
    const parseEnd = viewerSrc.indexOf("let deploySession=parseDeployParam(");
    expect(specsStart).toBeGreaterThan(0);
    expect(parseEnd).toBeGreaterThan(specsStart);
    const makeViewerEnv = new Function(
      "customModelJson",
      `
      const entry = new URLSearchParams(customModelJson ? ('?customModel=' + encodeURIComponent(customModelJson)) : '');
      const window = { parent: null };
      ${viewerSrc.slice(specsStart, parseEnd)}
      return { parseDeployParam, computeDeployRankShard };
    `,
    ) as (customModelJson: string | null) => {
      parseDeployParam: (raw: string) => Record<string, unknown> | null;
      computeDeployRankShard: (plan: Record<string, unknown>, rankIdx: number) => Record<string, unknown>;
    };
    const deployParam64 = new URLSearchParams(strict3d64!.split("?")[1] ?? "").get("deploy") ?? "";
    expect(deployParam64.length).toBeGreaterThan(1024);
    expect(deployParam64.length).toBeLessThanOrEqual(4096);
    const viewer64 = makeViewerEnv(null);
    const parsedViewer64 = viewer64.parseDeployParam(deployParam64);
    expect(parsedViewer64).not.toBeNull();
    expect(viewer64.computeDeployRankShard(parsedViewer64!, 0)).toBeDefined();
  });
});
