import { describe, expect, it } from "vitest";
// @ts-expect-error untyped ESM helper in experiences/hardware
import { computeInterNodeLinks, deploymentBands } from "../../../experiences/hardware/deploy-cluster.js";
import {
  computeDeployArcs,
  computeDeployRankShard,
  DEPLOY_MODEL_NAMES,
  parseDeployParam,
  // @ts-expect-error untyped pure ESM deploy protocol shared with experiences/hardware/viewer.js
} from "../../../experiences/hardware/deploy-protocol.js";
import { buildCurrentPlanCliHint, evaluateDeployPlan } from "../../sim/modelspec/deployCalculator";
import { resolveModelFromPreset } from "../../sim/modelspec/modelResolution";
import { evaluatePdDeployPlan } from "../../sim/modelspec/pdDeployCalculator";
import { parseCalculatorQueryParams } from "../tools/workbenchHandoff";
import {
  buildCalculatorReturnToFromDeploy,
  buildCalculatorReturnToFromDeployAny,
  buildHardwareDeployHref,
  buildHardwareDeployHrefFromCommand,
  buildOverlayV2FromPdReport,
  buildOverlayV2FromSinglePlan,
  canRestoreDeployModelOnReturn,
  computeEpExpertRange,
  computeHardwareNodeSlotLayout,
  computePpLayerRange,
  computeRankShardSummary,
  DEPLOY_MODEL_DISPLAY_NAMES,
  encodeHardwareDeployOverlay,
  encodeHardwareDeployOverlayV2,
  type HardwareDeployOverlayPayload,
  MAX_DEPLOY_OVERLAY_PARAM_CHARS,
  matchDeployPresetModelKey,
  parseHardwareDeployOverlay,
  parseHardwareDeployOverlayV2,
  resolveDeployModelStructuralSpec,
} from "./hardwareDeployOverlay";
import { resolveExperienceBackTarget, resolveExperienceWikiContextLink } from "./qwen-frame";

describe("WS2: 新增预设模型键、单卡权重/KV切分透视与单命令直跳 3D", () => {
  it.each(["hif8", "mxfp8", "mxfp4"] as const)(
    "keeps PR identity and %s in both overlay decoders",
    (dtype) => {
      const cardId = "950pr-128g";
      const calc = { weightPrecision: dtype, kvCacheDtype: dtype };
      const plan = evaluateDeployPlan({ model: "qwen3-8b", cardId, ...calc });
      const encoded = encodeHardwareDeployOverlayV2(
        buildOverlayV2FromSinglePlan(plan, { modelKey: "qwen3-8b", calc }),
      );
      expect(parseHardwareDeployOverlayV2(encoded)).toMatchObject({
        pool: { cardId, cardGiB: 119.21, weightPrecision: dtype },
        calc,
      });
      expect(parseDeployParam(encoded)).toMatchObject({
        cardId,
        targetModel: "ascend-950dt",
        cardGiB: 119.21,
      });
    },
  );
  it("uses the checkpoint head and conditional memory dimensions in the hardware overlay", () => {
    expect(resolveDeployModelStructuralSpec("deepseek-v4-1-flash")).toMatchObject({
      numLayers: 40,
      headDim: 512,
      cedKvHeadDim: 512,
      cedKvSourceCount: 4,
      qkRopeHeadDim: 64,
      engramLayerCount: 2,
      numExperts: 384,
    });
  });

  it("never maps a different Flash, Pro or GLM version to a legacy teaching preset", () => {
    for (const other of [
      "DeepSeek-V4-Flash",
      "DeepSeek-V4-Flash-0731",
      "DeepSeek-V4-Pro",
      "DeepSeek-V4.2-Flash",
      "DeepSeek-V4.1-Flash-9999",
      "GLM-5.3",
      "DeepSeek-V3.1",
      "DeepSeek-R1",
    ]) {
      expect(matchDeployPresetModelKey(other), other).toBeNull();
    }
    expect(matchDeployPresetModelKey("deepseek-ai/DeepSeek-V4.1-Flash-1017")).toBe("deepseek-v4-1-flash");
  });

  it("支持 qwen3-32b 与 qwen3-30b-a3b 紧凑编解码（<=1024 字符）及算账台无损往返，并兼容旧 wire key 重定向", () => {
    expect(DEPLOY_MODEL_DISPLAY_NAMES["qwen3-32b"]).toBe("Qwen3-32B");
    expect(DEPLOY_MODEL_DISPLAY_NAMES["qwen3-30b-a3b"]).toBe("Qwen3-30B-A3B");

    for (const modelKey of ["qwen3-32b", "qwen3-30b-a3b"] as const) {
      const payload: HardwareDeployOverlayPayload = {
        modelKey,
        cardId: "a3-die64g",
        tp: 8,
        pp: 2,
        dp: 1,
        ep: modelKey === "qwen3-30b-a3b",
        totalRanks: 16,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 16.4,
        kvGiB: 35.2,
        runtimeGiB: 4.8,
        oomStatus: "fits",
        calc: {
          weightPrecision: "w8a8_dynamic",
          maxModelLen: 32768,
        },
      };
      const encoded = encodeHardwareDeployOverlay(payload);
      expect(encoded.length).toBeLessThanOrEqual(MAX_DEPLOY_OVERLAY_PARAM_CHARS);
      const parsed = parseHardwareDeployOverlay(encoded);
      expect(parsed?.modelKey).toBe(modelKey);
      expect(canRestoreDeployModelOnReturn(parsed!)).toBe(true);

      const href = buildHardwareDeployHref(payload, new URLSearchParams("fromPage=moe"));
      const hwParams = new URLSearchParams(href.slice("#/hardware?".length));
      expect(hwParams.get("customModel")).toBeNull();
      const returnTo = buildCalculatorReturnToFromDeploy(parsed!, hwParams);
      expect(returnTo).toContain(`preset=${modelKey}`);
      expect(returnTo).toContain("fromPage=moe");
    }

    expect(DEPLOY_MODEL_NAMES["qwen3-32b"]).toBe("Qwen3-32B");
    expect(DEPLOY_MODEL_NAMES["qwen3-30b-a3b"]).toBe("Qwen3-30B-A3B");

    // P2-08 & P2-09: Legacy v2 wire with redirected m/pid strips stale weightRevision, cliModelName, and displayName
    const baseV2Encoded = encodeHardwareDeployOverlayV2({
      v: 2,
      mode: "single",
      modelKey: "qwen3-30b-a3b",
      modelDisplayName: "Qwen3-235B-A22B",
      pool: {
        cardId: "a3-die64g",
        tp: 8,
        pp: 2,
        dp: 1,
        pcp: 1,
        dcp: 1,
        ep: true,
        totalRanks: 16,
        instanceCount: 1,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 14.0,
        kvGiB: 36.0,
        runtimeGiB: 4.5,
        oomStatus: "fits",
      },
      calc: {
        presetId: "qwen3-235b-a22b",
        weightRevision: "abc123def456",
        cliModelName: "Qwen/Qwen3-235B-A22B",
      },
    });
    const mutatedWireObj = JSON.parse(Buffer.from(baseV2Encoded, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    mutatedWireObj.m = "qwen3-235b-a22b";
    const legacyV2Wire = Buffer.from(JSON.stringify(mutatedWireObj), "utf8").toString("base64url");
    const parsedLegacyV2 = parseHardwareDeployOverlayV2(legacyV2Wire);
    expect(parsedLegacyV2?.modelKey).toBe("qwen3-30b-a3b");
    expect(parsedLegacyV2?.modelDisplayName).toBeUndefined();
    expect(parsedLegacyV2?.calc?.weightRevision).toBeUndefined();
    expect(parsedLegacyV2?.calc?.cliModelName).toBeUndefined();
    expect(buildCalculatorReturnToFromDeployAny(parsedLegacyV2!)).not.toContain("weightRev=");
  });

  it("computePpLayerRange 与 computeRankShardSummary 严格遵循余数层规则、KV 复制、MLA 潜向量、MoE EP 与双芯槽位", () => {
    // 1. PP 余层规则：61 层 PP=2 -> [31, 30]；94 层 PP=4 -> [23, 24, 24, 23]
    expect(computePpLayerRange(61, 2, 0)).toMatchObject({ startLayer: 0, endLayer: 30, layerCount: 31 });
    expect(computePpLayerRange(61, 2, 1)).toMatchObject({ startLayer: 31, endLayer: 60, layerCount: 30 });
    expect([0, 1, 2, 3].map((s) => computePpLayerRange(94, 4, s).layerCount)).toEqual([23, 24, 24, 23]);

    // 2. Qwen3-30B-A3B (numKvHeads=4, 128E, 48L) 在 A3 双 Die (TP=8, PP=2, EP=true) -> KV 头复制 + 双 Die 映射 + EP 专家容量
    const qwen30Payload: HardwareDeployOverlayPayload = {
      modelKey: "qwen3-30b-a3b",
      cardId: "a3-die64g",
      tp: 8,
      pp: 2,
      dp: 1,
      ep: true,
      totalRanks: 16,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 15.2,
      kvGiB: 36.1,
      runtimeGiB: 5.1,
      oomStatus: "fits",
    };
    const r3 = computeRankShardSummary(qwen30Payload, 3);
    expect(r3.physicalSlotIndex).toBe(1);
    expect(r3.dieIndexInSlot).toBe(1);
    expect(r3.hardwareSlotLabel).toContain("双芯模组 npu1 · Die 1");
    expect(r3.hardwareSlotLabel).toContain("ACU2 · 设备预算 64 GiB");
    const reversedA3 = computeRankShardSummary(
      { ...qwen30Payload, visibleDevices: Array.from({ length: 16 }, (_, i) => 15 - i) },
      0,
    );
    expect(reversedA3.hardwareSlotLabel).toContain("npu7 · Die 1（ACU8 · 设备预算 64 GiB）");
    expect(r3.groupBadge).toBe("DP 副本 #0 · PP 段 #0 · TP 秩 #3");
    expect(r3.ppSummary).toContain("第 0–23 层（共 24/48 层 + 输入词表 embed_tokens）");
    expect(r3.tpSummary).toContain("QKV / GateUp 按列切 1/8");
    expect(r3.tpSummary).toContain("O / Down 按行切 1/8");
    expect(r3.kvHeadReplicated).toBe(true);
    expect(r3.kvReplicationNotice).toContain("KV 头复制 (TP > numKvHeads)");
    expect(r3.kvReplicationNotice).toContain("KV1");
    expect(r3.moeSummary).toContain("EP 开启（EP 域=8）");
    expect(r3.moeSummary).toContain("E48–E63（容量 16 个/卡");
    expect(r3.collectiveSummary).toContain("TP 组内 All-Reduce");
    expect(r3.collectiveSummary).toContain("EP 组内 All-to-All 或 MC2");
    expect(r3.collectiveSummary).toContain("PP 段间 P2P");
    expect(r3.topologyBoundaryNote).toContain("不冒充交换芯片物理走线");

    // 3. DeepSeek-V3 MLA 在跨机 A2 (TP=8, PP=2, DP=2, EP=true -> 32 Ranks) -> MLA 潜向量全卡驻留 + 共享专家 + 跨机提示
    const dsMultiNode: HardwareDeployOverlayPayload = {
      modelKey: "deepseek-v3-mla",
      cardId: "a2-64g",
      tp: 8,
      pp: 2,
      dp: 2,
      ep: true,
      totalRanks: 32,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 22.0,
      kvGiB: 28.0,
      runtimeGiB: 6.0,
      oomStatus: "fits",
    };
    const r24 = computeRankShardSummary(dsMultiNode, 24);
    expect(r24.isMultiNode).toBe(true);
    expect(r24.isLocalNodeRank).toBe(false);
    expect(r24.nodeIndex).toBe(3);
    expect(r24.dpReplica).toBe(1);
    expect(r24.ppStage).toBe(1);
    expect(r24.tpRank).toBe(0);
    expect(r24.ppSummary).toContain("第 31–60 层（共 30/61 层 + final_norm / lm_head");
    expect(r24.mlaLatentNotice).toContain("MLA 潜向量全卡驻留");
    expect(r24.moeSummary).toContain("EP 开启（EP 域=16）");
    expect(r24.moeSummary).toContain("容量 16 个/卡");
    expect(r24.moeSummary).toContain("1 个共享专家各卡常驻");

    // 4. 310P Duo 双芯标卡 + EP 关闭 MoE
    const duoMoeNoEp = computeRankShardSummary(
      {
        modelKey: "qwen3-30b-a3b",
        cardId: "310p-24g",
        tp: 4,
        pp: 1,
        dp: 1,
        ep: false,
        totalRanks: 4,
        cardGiB: 24,
        u: 0.85,
        weightGiB: 8.5,
        kvGiB: 6.2,
        runtimeGiB: 5.1,
        oomStatus: "fits",
      },
      2,
    );
    expect(duoMoeNoEp.hardwareSlotLabel).toContain("PCIe 标卡 card1 · Chip 0");
    expect(duoMoeNoEp.hardwareSlotLabel).toContain("第 2 张 · 设备预算 24 GiB");
    expect(duoMoeNoEp.kvHeadReplicated).toBe(false);
    expect(duoMoeNoEp.kvSummary).toContain("持有 1/4 个 KV 头（KV2）");
    expect(duoMoeNoEp.moeSummary).toContain("EP 关闭：全部 128 个路由专家均驻留本卡");
  });

  it("buildHardwareDeployHrefFromCommand 支持单条合格 vllm serve 命令并严格拒绝多命令、未知模型/卡型或越界并行度", () => {
    for (const [cmd, expectedKey] of [
      ["vllm serve Qwen/Qwen3-0.6B -tp 1", "qwen3-0.6b"],
      ["vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2", "qwen3-8b"],
      ["vllm serve /models/Qwen3-30B-A3B -tp 4 --enable-expert-parallel", "qwen3-30b-a3b"],
      ["vllm serve Qwen/Qwen3-32B -tp 4 --gpu-memory-utilization 0.9", "qwen3-32b"],
      [
        "vllm serve deepseek-ai/DeepSeek-V3 -tp 8 -pp 2 --enable-expert-parallel --quantization w8a8_dynamic",
        "deepseek-v3-mla",
      ],
    ] as const) {
      const href = buildHardwareDeployHrefFromCommand(cmd, { hardwareFamily: "A3" });
      expect(href, cmd).not.toBeNull();
      const sp = new URLSearchParams(href!.slice("#/hardware?".length));
      const parsed = parseHardwareDeployOverlay(sp.get("deploy"));
      expect(parsed?.modelKey).toBe(expectedKey);
      expect(parsed?.cardId).toBe("a3-die64g");
    }

    // 多命令合写、占位符、未知模型、缺失卡型、越界并行度 (>64 或 totalRanks>4096)、未知量化一律返回 null
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 1\nvllm serve Qwen/Qwen3-32B -tp 2", {
        cardId: "a2-64g",
      }),
    ).toBeNull();
    expect(buildHardwareDeployHrefFromCommand("vllm serve <model> -tp 2", { cardId: "a2-64g" })).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve meta-llama/Llama-4-Scout -tp 4", { cardId: "a2-64g" }),
    ).toBeNull();
    expect(buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 2")).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-32B -tp 16", { cardId: "a3-die64g" }),
    ).not.toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-32B -tp 65", { cardId: "a3-die64g" }),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-32B -tp 64 --data-parallel-size 65", {
        cardId: "a3-die64g",
      }),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B --quantization bitsandbytes", {
        cardId: "a2-64g",
      }),
    ).toBeNull();
  });

  it("resolveExperienceWikiContextLink 为 /model 与 /hardware 提供不重复的对应原理页链接且不改动 resolveExperienceBackTarget", () => {
    const mDefault = new URLSearchParams("");
    expect(resolveExperienceBackTarget(mDefault, null)).toEqual({ to: "/wiki", label: "返回主章节" });
    expect(
      resolveExperienceWikiContextLink({
        kind: "model",
        params: mDefault,
        backTarget: resolveExperienceBackTarget(mDefault, null),
      }),
    ).toMatchObject({ pageId: "request-overview", to: "/wiki/request-overview" });

    const mMoe = new URLSearchParams("variant=30b-a3b");
    expect(resolveExperienceWikiContextLink({ kind: "model", params: mMoe })?.pageId).toBe("moe");

    const mGlm = new URLSearchParams("model=glm-5-3-flash");
    expect(resolveExperienceWikiContextLink({ kind: "model", params: mGlm })?.pageId).toBe("glm-5-3-flash");

    // 当 fromPage 已指向 request-overview 时，自动切换到互补页避免顶栏重复
    const fromOverview = new URLSearchParams("fromPage=request-overview");
    const backOverview = resolveExperienceBackTarget(fromOverview, null);
    expect(backOverview.to).toBe("/wiki/request-overview");
    expect(
      resolveExperienceWikiContextLink({ kind: "model", params: fromOverview, backTarget: backOverview })
        ?.pageId,
    ).toBe("gqa");

    // 硬件默认 -> hardware-devices；携带 TP>1 deploy -> tensor-parallel
    expect(
      resolveExperienceWikiContextLink({ kind: "hardware", params: new URLSearchParams("") })?.pageId,
    ).toBe("hardware-devices");
    const tpHref = buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-32B -tp 4", {
      cardId: "a2-64g",
    })!;
    const hwTpParams = new URLSearchParams(tpHref.slice("#/hardware?".length));
    expect(resolveExperienceWikiContextLink({ kind: "hardware", params: hwTpParams })?.pageId).toBe(
      "tensor-parallel",
    );
    // L4 晶粒数据流视角 -> memory-hierarchy-and-data-movement；L0 机柜背面视角 -> cluster-infrastructure-and-storage
    expect(
      resolveExperienceWikiContextLink({
        kind: "hardware",
        params: new URLSearchParams("vendor=ascend&model=atlas-800t-a2&level=4&flow=decode"),
      })?.pageId,
    ).toBe("memory-hierarchy-and-data-movement");
    expect(
      resolveExperienceWikiContextLink({
        kind: "hardware",
        params: new URLSearchParams("vendor=ascend&model=atlas-800t-a2&level=0&rear=1"),
      })?.pageId,
    ).toBe("cluster-infrastructure-and-storage");
  });

  it("Red-Team #2–#5: 严格校验全局 DP、阻断拓扑、Shell 拼接/$VAR/非法 dtype/未声明量化/自定义 PP 分段与往返边界", () => {
    // 蒸馏模型与混淆变体严格拒绝
    expect(matchDeployPresetModelKey("DeepSeek-R1-Distill-Qwen-32B")).toBeNull();
    expect(matchDeployPresetModelKey("deepseek-ai/DeepSeek-R1-0528-Qwen3-8B")).toBeNull();
    expect(matchDeployPresetModelKey("Qwen/Qwen2.5-32B")).toBeNull();

    // #3: 全局 --data-parallel-size 4 + --data-parallel-size-local 1 必须保持全局 dp=4, totalRanks=32
    const dpHref = buildHardwareDeployHrefFromCommand(
      "vllm serve Qwen/Qwen3-32B -tp 8 --data-parallel-size 4 --data-parallel-size-local 1",
      { cardId: "a3-die64g" },
    );
    expect(dpHref).not.toBeNull();
    const dpParsed = parseHardwareDeployOverlay(
      new URLSearchParams(dpHref!.slice("#/hardware?".length)).get("deploy"),
    );
    expect(dpParsed).toMatchObject({ tp: 8, pp: 1, dp: 4, totalRanks: 32 });
    expect(
      buildHardwareDeployHrefFromCommand(
        "vllm serve Qwen/Qwen3-32B -tp 8 --data-parallel-size 4 --data-parallel-size-local 3",
        { cardId: "a3-die64g" },
      ),
    ).toBeNull();

    // MRV2 is the only active runner on v0.34.0+: VLLM_USE_V2_MODEL_RUNNER=0 raises ValueError (blocked),
    // while VLLM_USE_V2_MODEL_RUNNER=1 is redundant (warns, still boots with the same PCP link).
    const pcpCommand = "vllm serve Qwen/Qwen3-8B -tp 2 --prefill-context-parallel-size 2";
    const pcpHref = buildHardwareDeployHrefFromCommand(pcpCommand, { cardId: "a2-64g" });
    expect(pcpHref).not.toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand(`VLLM_USE_V2_MODEL_RUNNER=0 ${pcpCommand}`, { cardId: "a2-64g" }),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand(`VLLM_USE_V2_MODEL_RUNNER=1 ${pcpCommand}`, { cardId: "a2-64g" }),
    ).toBe(pcpHref);

    // #4: 耦合规则阻断（DCP>TP、可见卡数不足、310P 缺 float16）一律返回 null
    for (const blockedCmd of [
      "vllm serve Qwen/Qwen3-8B -tp 1 --decode-context-parallel-size 8",
      "ASCEND_RT_VISIBLE_DEVICES=0,1 vllm serve Qwen/Qwen3-32B -tp 4",
    ]) {
      expect(buildHardwareDeployHrefFromCommand(blockedCmd, { cardId: "a2-64g" }), blockedCmd).toBeNull();
    }
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 2", { cardId: "310p-24g" }),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 2 --dtype float16", {
        cardId: "310p-24g",
      }),
    ).not.toBeNull();

    // #5: Shell 拼接、未展开变量、非法 dtype、隐式/不支持量化后缀、VLLM_PP_LAYER_PARTITION、越界 max-model-len 一律返回 null
    const unexpandedBraceVar = ["$", "{TP_SIZE}"].join("");
    for (const invalidCmd of [
      "vllm serve Qwen/Qwen3-8B -tp 2 || echo fallback",
      "vllm serve Qwen/Qwen3-8B -tp 2 && echo done",
      "vllm serve Qwen/Qwen3-8B -tp 2; echo done",
      "vllm serve Qwen/Qwen3-8B -tp 2 | tee serve.log",
      "echo boot\nvllm serve Qwen/Qwen3-8B -tp 2",
      "vllm serve $MODEL -tp 2",
      `vllm serve Qwen/Qwen3-8B -tp ${unexpandedBraceVar}`,
      "vllm serve Qwen/Qwen3-8B -tp 2 --dtype potato",
      "vllm serve Qwen/Qwen3-8B -tp 2 --dtype float32",
      "vllm serve Qwen/Qwen3-8B-AWQ -tp 2",
      "vllm serve Qwen/Qwen3-8B-GPTQ -tp 2",
      "vllm serve Qwen/Qwen3-8B-W8A8 -tp 2",
      "vllm serve deepseek-ai/DeepSeek-R1-Distill-Qwen-32B -tp 4",
      "VLLM_PP_LAYER_PARTITION=15,21 vllm serve Qwen/Qwen3-8B -tp 2 -pp 2",
      "vllm serve Qwen/Qwen3-8B -tp 2 --max-model-len 32",
    ]) {
      expect(buildHardwareDeployHrefFromCommand(invalidCmd, { cardId: "a2-64g" }), invalidCmd).toBeNull();
    }

    // 显式声明受支持的 ModelSlim --quantization ascend 与运行参数正常透传并完成 round-trip
    const validQuantHref = buildHardwareDeployHrefFromCommand(
      "VLLM_USE_V2_MODEL_RUNNER=1 vllm serve Qwen/Qwen3-8B-W8A8 -tp 2 --quantization ascend --max-num-batched-tokens 4096 --max-num-seqs 128 --enforce-eager",
      { cardId: "a2-64g" },
    );
    expect(validQuantHref).not.toBeNull();
    const validQuantParsed = parseHardwareDeployOverlay(
      new URLSearchParams(validQuantHref!.slice("#/hardware?".length)).get("deploy"),
    );
    expect(validQuantParsed?.calc).toMatchObject({
      weightPrecision: "w8a8",
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 128,
      cudagraphMode: "NONE",
      version: "v0.34.0",
    });
    expect(validQuantParsed?.calc?.useV2ModelRunner).toBeUndefined();
  });

  it("Red-Team #6: hardwareDeployOverlay 与 deploy-protocol.js 同步满足 EP 商余切分、纯稠密 PP 段、零维 RoPE MLA 与 PCP 通信语义", () => {
    const makeViewerCompute =
      (customModelJson: string | null) => (plan: Record<string, unknown>, rankIdx: number) =>
        computeDeployRankShard(plan, rankIdx, undefined, customModelJson) as Record<string, unknown>;

    // 1. EP 专家区间严格遵循 expert_map_manager.py 商数+余数（E=10, EP=4 -> 3, 3, 2, 2；Rank 2 为 E6–E7 而非 E6–E8）
    expect(
      [0, 1, 2, 3].map((r) => {
        const rng = computeEpExpertRange(10, 4, r);
        return [rng.count, rng.startExpert, rng.endExpert];
      }),
    ).toEqual([
      [3, 0, 2],
      [3, 3, 5],
      [2, 6, 7],
      [2, 8, 9],
    ]);

    const customMoe10Json = JSON.stringify({
      model_type: "qwen3_moe",
      vocab_size: 151936,
      hidden_size: 2048,
      intermediate_size: 6144,
      moe_intermediate_size: 1536,
      num_hidden_layers: 16,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      n_routed_experts: 10,
      num_experts_per_tok: 2,
      first_k_dense_replace: 8,
    });
    const hybridPayload: HardwareDeployOverlayPayload = {
      modelKey: "custom-moe",
      cardId: "a2-64g",
      tp: 2,
      pp: 2,
      dp: 2,
      ep: true,
      totalRanks: 8,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 8,
      kvGiB: 20,
      runtimeGiB: 3,
      oomStatus: "fits",
    };
    const viewerHybrid = makeViewerCompute(customMoe10Json);
    const viewerHybridPlan = {
      modelKey: "custom-moe",
      totalRanks: 8,
      ranksPerNode: 8,
      diesPerSlot: 1,
      partPrefix: "npu",
      cardGiB: 64,
      nodeCount: 1,
      tp: 2,
      pp: 2,
      dp: 2,
      pcp: 1,
      dcp: 1,
      ep: true,
    };

    // 2. 纯稠密 PP 段 0（第 0–7 层 < first_k_dense_replace=8）：Rank 0 不驻留任何路由/共享专家，也不报 EP All-to-All
    const tsStage0 = computeRankShardSummary(hybridPayload, 0, customMoe10Json);
    const jsStage0 = viewerHybrid(viewerHybridPlan, 0);
    expect(tsStage0.routedExpertsOnRank).toBe(0);
    expect(tsStage0.moeSummary).toContain("全为稠密 FFN 层");
    expect(tsStage0.moeSummary).not.toContain("E0");
    expect(tsStage0.collectiveSummary).not.toContain("EP 组内");
    expect(String(jsStage0.moeText)).toContain("全为稠密 FFN 层");
    expect(String(jsStage0.moeText)).not.toContain("E0");
    expect(String(jsStage0.commText)).not.toContain("EP 组内");
    expect(String(jsStage0.ppBudgetNote)).toContain("瓶颈 PP 段");

    // PP 段 1（第 8–15 层全为 MoE，EP=4）：Rank 6 对应 dpReplica=1, ppStage=1, tpRank=0 -> epRank=2 -> E6–E7（2 个专家）
    const tsStage1Rank6 = computeRankShardSummary(hybridPayload, 6, customMoe10Json);
    const jsStage1Rank6 = viewerHybrid(viewerHybridPlan, 6);
    expect(tsStage1Rank6.epRank).toBe(2);
    expect(tsStage1Rank6.routedExpertsOnRank).toBe(2);
    expect(tsStage1Rank6.moeSummary).toContain("E6–E7");
    expect(tsStage1Rank6.moeSummary).not.toContain("E6–E8");
    expect(tsStage1Rank6.collectiveSummary).toContain("EP 组内 All-to-All 或 MC2");
    expect(String(jsStage1Rank6.moeText)).toContain("E6–E7");
    expect(String(jsStage1Rank6.moeText)).not.toContain("E6–E8");

    // 3. 零维 RoPE MLA (qk_rope_head_dim=0) 与 PCP-only (TP=1, PP=1, DP=1, PCP=2) 集合通信语义
    const zeroRopeMlaJson = JSON.stringify({
      model_type: "deepseek_v3",
      vocab_size: 129280,
      hidden_size: 4096,
      intermediate_size: 11008,
      num_hidden_layers: 12,
      num_attention_heads: 32,
      num_key_value_heads: 32,
      kv_lora_rank: 512,
      qk_nope_head_dim: 128,
      qk_rope_head_dim: 0,
      v_head_dim: 128,
    });
    const pcpOnlyPayload: HardwareDeployOverlayPayload = {
      modelKey: "custom-mla",
      cardId: "a2-64g",
      tp: 1,
      pp: 1,
      dp: 1,
      ep: false,
      totalRanks: 2,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 10,
      kvGiB: 20,
      runtimeGiB: 3,
      oomStatus: "fits",
      calc: { pcp: 2 },
    };
    const tsZeroRope = computeRankShardSummary(pcpOnlyPayload, 1, zeroRopeMlaJson);
    const jsZeroRope = makeViewerCompute(zeroRopeMlaJson)(
      {
        modelKey: "custom-mla",
        totalRanks: 2,
        ranksPerNode: 8,
        diesPerSlot: 1,
        partPrefix: "npu",
        cardGiB: 64,
        nodeCount: 1,
        tp: 1,
        pp: 1,
        dp: 1,
        pcp: 2,
        dcp: 1,
        ep: false,
      },
      1,
    );
    expect(tsZeroRope.kvSummary).toContain("c_KV(512)");
    expect(tsZeroRope.kvSummary).not.toContain("k_R(");
    expect(String(jsZeroRope.kvText)).toContain("c_KV(512)");
    expect(String(jsZeroRope.kvText)).not.toContain("k_R(");

    expect(tsZeroRope.collectiveSummary).toContain("PCP 上下文并行");
    expect(tsZeroRope.collectiveSummary).not.toContain("无跨卡集合通信");
    expect(String(jsZeroRope.commText)).toContain("PCP 上下文并行");
    expect(String(jsZeroRope.commText)).not.toContain("零跨卡集合通信");

    // 4. 多机节点切换：computeDeployRankShard 精确映射远端节点 Rank（如 16..31）并标明所在节点
    const remoteRank16 = computeDeployRankShard(
      {
        modelKey: "deepseek-v3-mla",
        totalRanks: 32,
        ranksPerNode: 8,
        diesPerSlot: 1,
        partPrefix: "npu",
        cardGiB: 64,
        nodeCount: 4,
        tp: 8,
        pp: 2,
        dp: 2,
        pcp: 1,
        dcp: 1,
        ep: true,
      },
      16,
      2,
    ) as Record<string, unknown>;
    expect(remoteRank16.nodeIdx).toBe(2);
    expect(remoteRank16.isLocal).toBe(true);
    expect(String(remoteRank16.multiNodeNote)).toContain("节点 #2（R16–R23）");

    // 5. 即使遗留链接仍携带 fromTools=doctor，顶栏返回也统一指向干净的 /tools?...（无 tab=doctor / tab=calculator）
    const doctorHref = buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 2", {
      hardwareFamily: "A2",
      version: "v0.34.0",
    });
    expect(doctorHref).not.toBeNull();
    const doctorParams = new URLSearchParams(`${doctorHref!.slice("#/hardware?".length)}&fromTools=doctor`);
    const doctorBack = resolveExperienceBackTarget(doctorParams, null);
    expect(doctorBack.to.startsWith("/tools?")).toBe(true);
    expect(doctorBack.to).not.toContain("tab=doctor");
    expect(doctorBack.to).not.toContain("tab=calculator");
    expect(doctorBack.to).toContain("preset=qwen3-8b");
    expect(doctorBack.label).toBe("返回推理工作台");

    // 6. 拒绝 --kv-cache-memory-bytes 覆盖与 DeepSeek-V3.2 误映射；保留 --data-parallel-size-local 多机布局
    expect(
      buildHardwareDeployHrefFromCommand(
        "vllm serve Qwen/Qwen3-30B-A3B -tp 4 --enable-expert-parallel --kv-cache-memory-bytes 1048576",
        { hardwareFamily: "A2", version: "v0.34.0" },
      ),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand(
        "vllm serve deepseek-ai/DeepSeek-V3.2 -tp 8 -pp 4 --enable-expert-parallel",
        {
          hardwareFamily: "A3",
          version: "v0.34.0",
        },
      ),
    ).toBeNull();

    const dpLocalHref = buildHardwareDeployHrefFromCommand(
      "vllm serve Qwen/Qwen3-30B-A3B -tp 4 --enable-expert-parallel --data-parallel-size 2 --data-parallel-size-local 1",
      { hardwareFamily: "A2", version: "v0.34.0" },
    );
    expect(dpLocalHref).not.toBeNull();
    const dpLocalDecoded = parseHardwareDeployOverlay(
      new URLSearchParams(dpLocalHref!.slice("#/hardware?".length)).get("deploy"),
    );
    expect(dpLocalDecoded?.calc?.dpLocal).toBe(1);
    const dpLocalLayout = computeHardwareNodeSlotLayout(dpLocalDecoded!);
    expect(dpLocalLayout.totalRanks).toBe(8);
    expect(dpLocalLayout.ranksPerNode).toBe(4);
    expect(dpLocalLayout.nodeCount).toBe(2);
    expect(dpLocalLayout.localActiveRanks).toBe(4);

    // 7. 带引号的 --kv-cache-memory-bytes / --num-gpu-blocks-override 同样拒绝；3D -> 算账台 -> 3D 保持 dpLocal 多机节点数
    expect(
      buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-8B -tp 2 '--kv-cache-memory-bytes' 1048576", {
        hardwareFamily: "A2",
        version: "v0.34.0",
      }),
    ).toBeNull();
    expect(
      buildHardwareDeployHrefFromCommand('vllm serve Qwen/Qwen3-8B -tp 2 "--num-gpu-blocks-override=512"', {
        hardwareFamily: "A2",
        version: "v0.34.0",
      }),
    ).toBeNull();

    const calcReturnUrl = buildCalculatorReturnToFromDeploy(dpLocalDecoded!);
    const calcReturnParams = new URLSearchParams(calcReturnUrl.slice("/tools?".length));
    expect(calcReturnParams.get("dpLocal")).toBe("1");

    // 8. 算账台可复制/交接启动命令同样保留 --data-parallel-size-local，确保 3D -> 算账台 -> 体检台 -> 3D 节点数一致；
    //    切换模板清空 dpLocal 时不再从旧 URL 回填，且扩 TP 超过单机上限时自动清除失效 dpLocal
    const parsedCalcReturn = parseCalculatorQueryParams(calcReturnParams);
    expect(parsedCalcReturn.dpLocalSize).toBe(1);
    const calcPlan = evaluateDeployPlan({
      model: "qwen3-30b-a3b",
      cardId: "a2-64g",
      tpSize: parsedCalcReturn.tpSize ?? 4,
      dpSize: parsedCalcReturn.dpSize ?? 2,
      ...(parsedCalcReturn.dpLocalSize !== undefined ? { dpLocalSize: parsedCalcReturn.dpLocalSize } : {}),
      enableEp: Boolean(parsedCalcReturn.enableEp),
    });
    expect(calcPlan.inputSummary.dpLocalSize).toBe(1);
    const rebuilt3dHref = buildHardwareDeployHref(
      {
        ...dpLocalDecoded!,
        calc: { ...dpLocalDecoded!.calc, dpLocal: calcPlan.inputSummary.dpLocalSize },
      },
      calcReturnParams,
    );
    const rebuiltDecoded = parseHardwareDeployOverlay(
      new URLSearchParams(rebuilt3dHref.slice("#/hardware?".length)).get("deploy"),
    );
    expect(rebuiltDecoded?.calc?.dpLocal).toBe(1);
    expect(computeHardwareNodeSlotLayout(rebuiltDecoded!).nodeCount).toBe(2);

    const calcCli = buildCurrentPlanCliHint(calcPlan);
    expect(calcCli).toContain("--data-parallel-size-local 1");
    const doctor3dHref = buildHardwareDeployHrefFromCommand(calcCli, {
      hardwareFamily: "A2",
      version: "v0.34.0",
    });
    expect(doctor3dHref).not.toBeNull();
    const doctor3dDecoded = parseHardwareDeployOverlay(
      new URLSearchParams(doctor3dHref!.slice("#/hardware?".length)).get("deploy"),
    );
    expect(computeHardwareNodeSlotLayout(doctor3dDecoded!).nodeCount).toBe(2);

    // Template reset clears dpLocal -> neither 3D href nor CLI resurrects stale dpLocal=1 from calcReturnParams
    const reset3dHref = buildHardwareDeployHref(
      {
        ...dpLocalDecoded!,
        calc: { ...dpLocalDecoded!.calc, dpLocal: undefined },
      },
      calcReturnParams,
    );
    const resetDecoded = parseHardwareDeployOverlay(
      new URLSearchParams(reset3dHref.slice("#/hardware?".length)).get("deploy"),
    );
    expect(resetDecoded?.calc?.dpLocal).toBeUndefined();
    expect(computeHardwareNodeSlotLayout(resetDecoded!).nodeCount).toBe(1);

    // Raising TP from 2 to 8 on A2 (8 ranks/node) invalidates dpLocal=2 (16 ranks/node) cleanly
    const overNodePlan = evaluateDeployPlan({
      model: "qwen3-30b-a3b",
      cardId: "a2-64g",
      tpSize: 8,
      dpSize: 4,
      dpLocalSize: 2,
      enableEp: true,
    });
    expect(overNodePlan.inputSummary.dpLocalSize).toBeUndefined();
    expect(buildCurrentPlanCliHint(overNodePlan)).not.toContain("--data-parallel-size-local");

    // Backward compatibility: legacy 950dt-128g URLs carrying cg=128 still decode cleanly alongside cg=144
    const updated950Encoded = encodeHardwareDeployOverlay({
      modelKey: "qwen3-8b",
      cardId: "950dt-128g",
      tp: 4,
      pp: 1,
      dp: 1,
      ep: false,
      totalRanks: 4,
      cardGiB: 144,
      u: 0.9,
      weightGiB: 4.0,
      kvGiB: 120.0,
      runtimeGiB: 2.0,
      oomStatus: "fits",
    });
    const updated950 = parseHardwareDeployOverlay(updated950Encoded);
    expect(updated950?.cardId).toBe("950dt-128g");
    expect(updated950?.cardGiB).toBe(144);
    const legacy950Wire = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(updated950Encoded, "base64url").toString("utf8")),
        cg: 128,
      }),
      "utf8",
    ).toString("base64url");
    const legacy950 = parseHardwareDeployOverlay(legacy950Wire);
    expect(legacy950?.cardId).toBe("950dt-128g");
    expect(legacy950?.cardGiB).toBe(128);
    expect(parseHardwareDeployOverlay(encodeHardwareDeployOverlay(legacy950!))?.cardGiB).toBe(128);
  });

  it("S2 Bugs 2A–2D：支持 1..64 并行档位、DeepSeek-V4.1-Flash/GLM-5.3-Flash + export 前导、阻断红柱透视、自定义混合层掩码与 PCP 弧线双端一致", () => {
    const makeViewerEnv = (customModelJson: string | null) => ({
      parseDeployParam: (raw: string) => parseDeployParam(raw) as Record<string, unknown> | null,
      computeDeployRankShard: (plan: Record<string, unknown>, rankIdx: number) =>
        computeDeployRankShard(plan, rankIdx, undefined, customModelJson) as Record<string, unknown>,
      computeDeployArcs: (plan: Record<string, unknown>) =>
        computeDeployArcs(plan) as Array<{ fromRank: number; toRank: number; kind: string }>,
    });

    // Bug 2A: Atlas 800I A3 16-Die TP=16, multi-node DP=32, non-power-of-2 PP=3/6 round-trip in TS & viewer.js
    const a3Tp16Payload = {
      modelKey: "qwen3-32b" as const,
      cardId: "a3-die64g" as const,
      tp: 16,
      pp: 3,
      dp: 16,
      ep: false,
      totalRanks: 16 * 3 * 16,
      cardGiB: 64 as const,
      u: 0.9,
      weightGiB: 2.1,
      kvGiB: 50.0,
      runtimeGiB: 3.2,
      oomStatus: "fits" as const,
      calc: { pcp: 1, dcp: 1 },
    };
    const encodedA3 = encodeHardwareDeployOverlay(a3Tp16Payload);
    const decodedA3 = parseHardwareDeployOverlay(encodedA3);
    expect(decodedA3).not.toBeNull();
    expect(decodedA3?.tp).toBe(16);
    expect(decodedA3?.pp).toBe(3);
    expect(decodedA3?.dp).toBe(16);
    const viewerBase = makeViewerEnv(null);
    const viewerPlanA3 = viewerBase.parseDeployParam(encodedA3);
    expect(viewerPlanA3).not.toBeNull();
    expect(viewerPlanA3?.localRanks).toBe(16);
    expect(viewerPlanA3?.nodeCount).toBe(48);

    const calcReturnTo = buildCalculatorReturnToFromDeploy(decodedA3!);
    const calcBackOverrides = parseCalculatorQueryParams(
      new URLSearchParams(calcReturnTo.slice("/tools?".length)),
    );
    expect(calcBackOverrides).toMatchObject({ tpSize: 16, ppSize: 3, dpSize: 16 });

    // Bug 2B: Custom config.json with hybrid layer_types + kda + csa2 + engram agrees between TS and viewer.js
    const hybridCustomJson = JSON.stringify({
      model_type: "qwen3",
      hidden_size: 4096,
      intermediate_size: 12288,
      num_hidden_layers: 12,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      vocab_size: 151936,
      index_topk: 1024,
      use_engram: true,
      engram_layers: [1, 5],
      layer_types: ["linear_kda", "linear_kda", "linear_kda", "full_attention"],
    });
    const hybridPayload = {
      modelKey: "custom-dense" as const,
      cardId: "a2-64g" as const,
      tp: 2,
      pp: 1,
      dp: 1,
      ep: false,
      totalRanks: 2,
      cardGiB: 64 as const,
      u: 0.9,
      weightGiB: 8.0,
      kvGiB: 40.0,
      runtimeGiB: 4.0,
      oomStatus: "fits" as const,
    };
    const tsHybridShard = computeRankShardSummary(hybridPayload, 0, hybridCustomJson);
    const viewerHybrid = makeViewerEnv(hybridCustomJson);
    const viewerHybridPlan = viewerHybrid.parseDeployParam(encodeHardwareDeployOverlay(hybridPayload))!;
    const vHybridShard = viewerHybrid.computeDeployRankShard(viewerHybridPlan, 0);
    expect(tsHybridShard.kvSummary).toContain("KDA");
    expect(vHybridShard.kvText).toContain("KDA");
    expect(tsHybridShard.moeSummary).toContain("Engram");
    expect(vHybridShard.moeText).toContain("Engram");

    // Bug 2C: export preamble + DeepSeek-V4.1-Flash + GLM-5.3-Flash + allowBlocked OOM/errors preview
    const dsV4Cmd = `export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3\nexport HCCL_OP_EXPANSION_MODE="AIV"\nvllm serve deepseek-ai/DeepSeek-V4.1-Flash -tp 4 --enable-expert-parallel --quantization w8a8_dynamic`;
    const dsV4Href = buildHardwareDeployHrefFromCommand(dsV4Cmd, {
      hardwareFamily: "A3",
      allowBlocked: true,
    });
    expect(dsV4Href).not.toBeNull();
    expect(
      parseHardwareDeployOverlay(new URLSearchParams(dsV4Href!.slice("#/hardware?".length)).get("deploy"))
        ?.modelKey,
    ).toBe("deepseek-v4-1-flash");

    const glm5Cmd = `export HCCL_BUFFSIZE=1024\nvllm serve zai-org/GLM-5.3-Flash -tp 8 --enable-expert-parallel --quantization w8a8_dynamic`;
    const glm5Href = buildHardwareDeployHrefFromCommand(glm5Cmd, {
      hardwareFamily: "A3",
      allowBlocked: true,
    });
    expect(glm5Href).not.toBeNull();
    expect(
      parseHardwareDeployOverlay(new URLSearchParams(glm5Href!.slice("#/hardware?".length)).get("deploy"))
        ?.modelKey,
    ).toBe("glm-5-3-flash");

    const blockedOomCmd = `export ASCEND_RT_VISIBLE_DEVICES=0\nvllm serve deepseek-ai/DeepSeek-V3 -tp 1 --gpu-memory-utilization 0.90`;
    const blockedHref = buildHardwareDeployHrefFromCommand(blockedOomCmd, {
      hardwareFamily: "A2",
      allowBlocked: true,
    });
    expect(blockedHref).not.toBeNull();
    expect(
      parseHardwareDeployOverlay(new URLSearchParams(blockedHref!.slice("#/hardware?".length)).get("deploy"))
        ?.oomStatus,
    ).not.toBe("fits");

    // Bug 2D: Communication arc parity across TP + PCP + PP + DP/EP (especially tp=2, pcp=2 cross-TP PCP arcs!)
    for (const topo of [
      { tp: 1, pcp: 4, pp: 1, dp: 2, ep: false, cardId: "a2-64g" as const },
      { tp: 2, pcp: 2, pp: 2, dp: 1, ep: false, cardId: "a2-64g" as const },
      { tp: 4, pcp: 2, pp: 1, dp: 2, ep: true, cardId: "a3-die64g" as const },
      { tp: 16, pcp: 1, pp: 1, dp: 1, ep: false, cardId: "a3-die64g" as const },
    ]) {
      const p = {
        modelKey: "qwen3-30b-a3b" as const,
        cardId: topo.cardId,
        tp: topo.tp,
        pp: topo.pp,
        dp: topo.dp,
        ep: topo.ep,
        totalRanks: topo.tp * topo.pcp * topo.pp * topo.dp,
        cardGiB: 64 as const,
        u: 0.9,
        weightGiB: 8,
        kvGiB: 32,
        runtimeGiB: 4,
        oomStatus: "fits" as const,
        calc: { pcp: topo.pcp },
      };
      const tsArcs = computeHardwareNodeSlotLayout(p).arcs;
      const vPlan = viewerBase.parseDeployParam(encodeHardwareDeployOverlay(p))!;
      const vArcs = viewerBase.computeDeployArcs(vPlan);
      expect(vArcs).toEqual(tsArcs);
    }

    // Explicitly verify tp=2, pcp=2 emits BOTH intra-TP (0->1, 2->3) and cross-TP PCP (0->2, 1->3) arcs
    const tp2Pcp2Layout = computeHardwareNodeSlotLayout({
      modelKey: "qwen3-8b",
      cardId: "a2-64g",
      tp: 2,
      pp: 1,
      dp: 1,
      ep: false,
      totalRanks: 4,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 8,
      kvGiB: 32,
      runtimeGiB: 4,
      oomStatus: "fits",
      calc: { pcp: 2 },
    });
    expect(tp2Pcp2Layout.arcs).toEqual([
      { fromRank: 0, toRank: 1, kind: "tp" },
      { fromRank: 2, toRank: 3, kind: "tp" },
      { fromRank: 0, toRank: 2, kind: "pcp" },
      { fromRank: 1, toRank: 3, kind: "pcp" },
    ]);
  });

  it("Red-Team B1 P1-1, P1-2, P2-5, P2-7, P2-8, P3-2 & P3-3: DeepSeek-V4.1-Flash/GLM-5.3-Flash checkpoint weights, PP>L, visibleDevices, qwen3_next interval, strict wire schema & 100% TS/JS copy parity", () => {
    const makeViewerEnv = (customModelJson: string | null) => ({
      parseDeployParam: (raw: string) => parseDeployParam(raw) as Record<string, unknown> | null,
      computeDeployRankShard: (plan: Record<string, unknown>, rankIdx: number) =>
        computeDeployRankShard(plan, rankIdx, undefined, customModelJson) as Record<string, unknown>,
    });
    const viewer = makeViewerEnv(null);

    // P1-1: DeepSeek-V4.1-Flash-1017 on a3-die64g TP8+EP -> all 40 MoE layers (first_k_dense_replace=0), 384 experts, top-6, weights_exceed_budget
    const dsHref = buildHardwareDeployHrefFromCommand(
      "vllm serve deepseek-ai/DeepSeek-V4.1-Flash-1017 -tp 8 --enable-expert-parallel --max-model-len 2048",
      { cardId: "a3-die64g", allowBlocked: true },
    );
    expect(dsHref).not.toBeNull();
    const dsDecoded = parseHardwareDeployOverlay(
      new URLSearchParams(dsHref!.slice("#/hardware?".length)).get("deploy"),
    )!;
    // BF16 text weights alone exceed 128 GiB per rank, before replicated tensors.
    expect(dsDecoded.weightGiB).toBeGreaterThan((551_880_835_184 * 2) / 8 / 2 ** 30);
    expect(dsDecoded.weightGiB).toBeCloseTo(130.002, 3);
    expect(dsDecoded.oomStatus).toBe("weights_exceed_budget");
    const dsRank0 = computeRankShardSummary(dsDecoded, 0);
    expect(dsRank0.moeSummary).toContain("共 384 专家每词激活 Top-6");
    expect(dsRank0.moeSummary).not.toContain("层稠密");

    // P1-2: GLM-5.3-Flash text checkpoint on a3-die64g TP8, 0 KV, weights_exceed_budget
    const glmHref = buildHardwareDeployHrefFromCommand(
      "vllm serve zai-org/GLM-5.3-Flash -tp 8 --max-model-len 2048 --max-num-batched-tokens 512 --max-num-seqs 8 --gpu-memory-utilization 0.99 --enforce-eager",
      { cardId: "a3-die64g", allowBlocked: true },
    );
    expect(glmHref).not.toBeNull();
    const glmDecoded = parseHardwareDeployOverlay(
      new URLSearchParams(glmHref!.slice("#/hardware?".length)).get("deploy"),
    )!;
    expect(glmDecoded.weightGiB).toBeCloseTo(73.5, 3);
    expect(glmDecoded.kvGiB).toBe(0);
    expect(glmDecoded.oomStatus).toBe("weights_exceed_budget");

    // P2-5: Qwen3-0.6B (28 layers) with PP=32 blocks Q1 and never references PP 段 #32
    const pp32Plan = evaluateDeployPlan({ model: "qwen3-0.6b", cardId: "a2-64g", ppSize: 32 });
    expect(pp32Plan.fourQuestions.q1Fit.verdict).toBe("blocked");
    expect(pp32Plan.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-pp-exceeds-layers")).toBe(true);
    const pp32Payload: HardwareDeployOverlayPayload = {
      modelKey: "qwen3-0.6b",
      cardId: "a2-64g",
      tp: 1,
      pp: 32,
      dp: 1,
      ep: false,
      totalRanks: 32,
      cardGiB: 64,
      u: 0.92,
      weightGiB: 0.4,
      kvGiB: 50,
      runtimeGiB: 2,
      oomStatus: "fits",
      q1Blocked: true,
    };
    const pp32Rank31Ts = computeRankShardSummary(pp32Payload, 31);
    const pp32Rank31Js = viewer.computeDeployRankShard(
      viewer.parseDeployParam(encodeHardwareDeployOverlay(pp32Payload))!,
      31,
    );
    expect(pp32Rank31Ts.collectiveSummary).not.toContain("#32");
    expect(pp32Rank31Js.commText).toBe(pp32Rank31Ts.collectiveSummary);

    // P2-7: ASCEND_RT_VISIBLE_DEVICES=6,7 maps Rank 0 -> npu6 in BOTH TS and viewer.js
    const vdHref = buildHardwareDeployHrefFromCommand(
      "ASCEND_RT_VISIBLE_DEVICES=6,7 vllm serve Qwen/Qwen3-8B -tp 2",
      { cardId: "a2-64g" },
    )!;
    const vdRaw = new URLSearchParams(vdHref.slice("#/hardware?".length)).get("deploy")!;
    const vdPayload = parseHardwareDeployOverlay(vdRaw)!;
    const vdTs0 = computeRankShardSummary(vdPayload, 0);
    const vdJs0 = viewer.computeDeployRankShard(viewer.parseDeployParam(vdRaw)!, 0);
    expect(vdTs0.hardwareSlotLabel).toContain("物理模组 npu6");
    expect(vdJs0.slotLabel).toBe(vdTs0.hardwareSlotLabel);
    expect(vdJs0.slotIdx).toBe(6);

    // P2-8: qwen3_next interval 1 vs 0 TS/JS parity
    for (const interval of [1, 0] as const) {
      const nextJson = JSON.stringify({
        model_type: "qwen3_next",
        hidden_size: 1024,
        intermediate_size: 2048,
        vocab_size: 32000,
        num_hidden_layers: 4,
        num_attention_heads: 8,
        num_key_value_heads: 2,
        head_dim: 128,
        linear_num_value_heads: 4,
        linear_num_key_heads: 1,
        linear_key_head_dim: 128,
        linear_value_head_dim: 128,
        full_attention_interval: interval,
      });
      const p: HardwareDeployOverlayPayload = {
        modelKey: "custom-kda",
        cardId: "a2-64g",
        tp: 1,
        pp: 1,
        dp: 1,
        ep: false,
        totalRanks: 1,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 1,
        kvGiB: 50,
        runtimeGiB: 2,
        oomStatus: "fits",
      };
      const tsS = computeRankShardSummary(p, 0, nextJson);
      const vEnv = makeViewerEnv(nextJson);
      const jsS = vEnv.computeDeployRankShard(vEnv.parseDeployParam(encodeHardwareDeployOverlay(p))!, 0);
      expect(jsS.tpText).toBe(tsS.tpSummary);
      expect(jsS.kvText).toBe(tsS.kvSummary);
    }

    // P3-2: Strict wire validator parity between TS and viewer.js
    const baseValidWire = JSON.parse(
      Buffer.from(encodeHardwareDeployOverlay(vdPayload), "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    for (const badPatch of [
      { qb: "0" },
      { bs: 15 },
      { pr: "typo" },
      { sm: "stale" },
      { ho: "1" },
      { hr: "0" },
      { nz: 3 },
      { v2: "1" },
    ]) {
      const encodedBad = Buffer.from(JSON.stringify({ ...baseValidWire, ...badPatch }), "utf8").toString(
        "base64url",
      );
      expect(parseHardwareDeployOverlay(encodedBad)).toBeNull();
      expect(viewer.parseDeployParam(encodedBad)).toBeNull();
    }
    const explicitFalseHr = Buffer.from(
      JSON.stringify({ ...baseValidWire, oom: "headroom_risk", hr: 0 }),
      "utf8",
    ).toString("base64url");
    expect(parseHardwareDeployOverlay(explicitFalseHr)?.headroomRisk).toBeUndefined();
    expect(viewer.parseDeployParam(explicitFalseHr)?.headroomRisk).toBe(false);

    // P3-3: 100% literal rank-detail copy parity across presets, cards, and topologies
    for (const sample of [
      { modelKey: "qwen3-0.6b" as const, cardId: "a2-64g" as const, tp: 1, pp: 1, dp: 1, ep: false },
      { modelKey: "qwen3-8b" as const, cardId: "310p-24g" as const, tp: 2, pp: 2, dp: 2, ep: false },
      { modelKey: "qwen3-30b-a3b" as const, cardId: "a3-die64g" as const, tp: 8, pp: 1, dp: 2, ep: true },
      {
        modelKey: "deepseek-v4-1-flash" as const,
        cardId: "a3-die64g" as const,
        tp: 4,
        pp: 2,
        dp: 2,
        ep: true,
      },
      { modelKey: "glm-5-3-flash" as const, cardId: "950dt-128g" as const, tp: 4, pp: 1, dp: 2, ep: true },
      { modelKey: "deepseek-v3-mla" as const, cardId: "a2-64g" as const, tp: 2, pp: 1, dp: 1, ep: false },
      { modelKey: "qwen3-32b" as const, cardId: "a2-64g" as const, tp: 2, pp: 1, dp: 2, ep: false },
    ]) {
      const totalRanks = sample.tp * sample.pp * sample.dp;
      const cardGiB = sample.cardId === "310p-24g" ? 24 : sample.cardId === "950dt-128g" ? 144 : 64;
      const payload: HardwareDeployOverlayPayload = {
        ...sample,
        totalRanks,
        cardGiB,
        u: 0.9,
        weightGiB: 10,
        kvGiB: 20,
        runtimeGiB: 3,
        oomStatus: "fits",
      };
      const vPlan = viewer.parseDeployParam(encodeHardwareDeployOverlay(payload))!;
      for (const r of [0, Math.min(totalRanks - 1, 1), totalRanks - 1]) {
        const tsR = computeRankShardSummary(payload, r);
        const jsR = viewer.computeDeployRankShard(vPlan, r);
        expect(jsR.slotLabel).toBe(tsR.hardwareSlotLabel);
        expect(jsR.multiNodeNote).toBe(tsR.multiNodeNote);
        expect(jsR.groupBadge).toBe(tsR.groupBadge);
        expect(jsR.ppText).toBe(tsR.ppSummary);
        expect(jsR.tpText).toBe(tsR.tpSummary);
        expect(jsR.kvText).toBe(tsR.kvSummary);
        expect(jsR.moeText).toBe(tsR.moeSummary);
        expect(jsR.commText).toBe(tsR.collectiveSummary);
        expect(jsR.boundaryNote).toBe(tsR.topologyBoundaryNote);
      }
    }

    // Round-2 B1 (2d): 2-expert custom qwen3_moe without explicit num_experts_per_tok resolves to Top-2 (never Top-8) in both TS and viewer.js
    const twoExpertCustomJson = JSON.stringify({
      model_type: "qwen3_moe",
      hidden_size: 2048,
      intermediate_size: 6144,
      moe_intermediate_size: 1536,
      num_hidden_layers: 12,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      vocab_size: 151936,
      num_experts: 2,
    });
    const customMoePayload: HardwareDeployOverlayPayload = {
      modelKey: "custom-moe",
      cardId: "a2-64g",
      tp: 2,
      pp: 1,
      dp: 1,
      ep: true,
      totalRanks: 2,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 4,
      kvGiB: 30,
      runtimeGiB: 2,
      oomStatus: "fits",
    };
    const tsTwoExp = computeRankShardSummary(customMoePayload, 0, twoExpertCustomJson);
    const viewerTwoExp = makeViewerEnv(twoExpertCustomJson);
    const jsTwoExp = viewerTwoExp.computeDeployRankShard(
      viewerTwoExp.parseDeployParam(encodeHardwareDeployOverlay(customMoePayload))!,
      0,
    );
    expect(tsTwoExp.moeSummary).toContain("共 2 专家每词激活 Top-2");
    expect(jsTwoExp.moeText).toBe(tsTwoExp.moeSummary);

    // Invalid string / negative customModel fields fall back cleanly to baseSpec identically in TS and viewer.js
    const badCustomJson = JSON.stringify({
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
    });
    const tsBadCustom = computeRankShardSummary(customMoePayload, 0, badCustomJson);
    const viewerBadCustom = makeViewerEnv(badCustomJson);
    const jsBadCustom = viewerBadCustom.computeDeployRankShard(
      viewerBadCustom.parseDeployParam(encodeHardwareDeployOverlay(customMoePayload))!,
      0,
    );
    expect(jsBadCustom.moeText).toBe(tsBadCustom.moeSummary);

    // Round-3 P2-4: Custom CED/MLA model with head_dim=64, kv_lora_rank=64, qk_rope_head_dim=16 displays 64 维 (not hardcoded 512 维)
    const customCed64Json = JSON.stringify({
      model_type: "deepseek_v41",
      hidden_size: 512,
      intermediate_size: 1536,
      moe_intermediate_size: 512,
      num_hidden_layers: 40,
      num_attention_heads: 8,
      head_dim: 64,
      kv_lora_rank: 64,
      q_lora_rank: 128,
      qk_nope_head_dim: 48,
      qk_rope_head_dim: 16,
      v_head_dim: 64,
      kv_source_layer_ids: [2, 8, 14, 20],
      index_topk: 64,
      index_head_dim: 64,
      index_n_heads: 8,
      n_routed_experts: 16,
      num_experts_per_tok: 2,
      n_shared_experts: 1,
      vocab_size: 32000,
    });
    const customMlaPayload: HardwareDeployOverlayPayload = {
      modelKey: "custom-mla",
      cardId: "a3-die64g",
      tp: 4,
      pp: 1,
      dp: 1,
      ep: true,
      totalRanks: 4,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 2,
      kvGiB: 20,
      runtimeGiB: 2,
      oomStatus: "fits",
    };
    const tsCed64 = computeRankShardSummary(customMlaPayload, 0, customCed64Json);
    const viewerCed64 = makeViewerEnv(customCed64Json);
    const jsCed64 = viewerCed64.computeDeployRankShard(
      viewerCed64.parseDeployParam(encodeHardwareDeployOverlay(customMlaPayload))!,
      0,
    );
    expect(tsCed64.kvSummary).toContain("64 维（含 16 维 RoPE）");
    expect(tsCed64.kvSummary).not.toContain("512 维");
    expect(jsCed64.kvText).toBe(tsCed64.kvSummary);

    // Round-4 P2-6: Malformed engram_layers=[1,"11",21,31] rejected identically in TS and shipped viewer.js (falls back to generic custom-mla)
    const malformedEngramJson = JSON.stringify({
      ...JSON.parse(customCed64Json),
      use_engram: true,
      engram_layers: [1, "11", 21, 31],
    });
    const tsBadEngram = computeRankShardSummary(customMlaPayload, 0, malformedEngramJson);
    const viewerBadEngram = makeViewerEnv(malformedEngramJson);
    const jsBadEngram = viewerBadEngram.computeDeployRankShard(
      viewerBadEngram.parseDeployParam(encodeHardwareDeployOverlay(customMlaPayload))!,
      0,
    );
    expect(tsBadEngram.kvSummary).not.toContain("CED 4 源");
    expect(jsBadEngram.kvText).toBe(tsBadEngram.kvSummary);

    // Round-5 P2-3: Top-level engram_vocab_size=100000 shadows engram_config={vocab_size:0} identically in TS and viewer.js (40 layers)
    const shadowedEngramJson = JSON.stringify({
      ...JSON.parse(customCed64Json),
      use_engram: true,
      engram_vocab_size: 100000,
      engram_config: { vocab_size: 0 },
    });
    const tsShadowEngram = computeRankShardSummary(customMlaPayload, 0, shadowedEngramJson);
    const viewerShadowEngram = makeViewerEnv(shadowedEngramJson);
    const jsShadowEngram = viewerShadowEngram.computeDeployRankShard(
      viewerShadowEngram.parseDeployParam(encodeHardwareDeployOverlay(customMlaPayload))!,
      0,
    );
    expect(tsShadowEngram.ppSummary).toContain("共 40/40 层");
    expect(jsShadowEngram.ppText).toBe(tsShadowEngram.ppSummary);

    // Active window: v0.34.0, and main all round-trip in TS overlay AND shipped viewer.js
    for (const ver of ["v0.34.0", "main"] as const) {
      const href = buildHardwareDeployHrefFromCommand("vllm serve Qwen/Qwen3-32B -tp 4", {
        cardId: "a2-64g",
        version: ver,
      });
      expect(href, `expected non-null deploy href for ${ver}`).not.toBeNull();
      const token = new URLSearchParams(href!.slice("#/hardware?".length)).get("deploy");
      expect(token).not.toBeNull();
      const parsedTs = parseHardwareDeployOverlay(token);
      expect(parsedTs).not.toBeNull();
      expect(parsedTs?.calc?.version ?? "v0.34.0").toBe(ver);
      const parsedJs = viewerShadowEngram.parseDeployParam(token!);
      expect(parsedJs, `viewer.js must accept vr=${ver}`).not.toBeNull();
      expect(parsedJs?.tp).toBe(4);
    }
  });

  it("P2-7: buildCalculatorReturnToFromDeployAny 无损往返异构 PD（1P×TP4 + 2D×TP8）全部双池参数", () => {
    const model = resolveModelFromPreset("qwen3-30b-a3b");
    const pdReport = evaluatePdDeployPlan({
      model,
      connector: "MooncakeLayerwiseConnector",
      prefill: {
        cardId: "a3-die64g",
        instanceCount: 1,
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "int8",
        tpSize: 4,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: true,
        gpuMemoryUtilization: 0.88,
        maxModelLen: 16384,
        maxNumBatchedTokens: 4096,
        maxNumSeqs: 32,
        cudagraphMode: "PIECEWISE",
      },
      decode: {
        cardId: "a3-die64g",
        instanceCount: 2,
        weightPrecision: "w8a8_dynamic",
        kvCacheDtype: "int8",
        tpSize: 8,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        dcpSize: 2,
        enableEp: true,
        gpuMemoryUtilization: 0.92,
        maxModelLen: 16384,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 128,
        cudagraphMode: "PIECEWISE",
      },
    });
    const v2 = buildOverlayV2FromPdReport(pdReport, {
      modelKey: "qwen3-30b-a3b",
      calc: {
        weightPrecision: "w8a8_dynamic",
        activationDtype: "bfloat16",
        kvCacheDtype: "int8",
        maxModelLen: 16384,
        maxNumBatchedTokens: 4096,
        maxNumSeqs: 32,
      },
    });
    const encoded = encodeHardwareDeployOverlayV2(v2);
    expect(encoded.length).toBeLessThanOrEqual(MAX_DEPLOY_OVERLAY_PARAM_CHARS);
    const decoded = parseHardwareDeployOverlayV2(encoded);
    expect(decoded).not.toBeNull();

    const returnHref = buildCalculatorReturnToFromDeployAny(
      decoded!,
      new URLSearchParams("fromPage=pd-disaggregation&fromAnchor=kv-handoff"),
    );
    expect(returnHref.startsWith("/tools?")).toBe(true);
    const q = new URLSearchParams(returnHref.slice("/tools?".length));
    expect(q.get("topology")).toBe("pd");
    expect(q.get("preset")).toBe("qwen3-30b-a3b");
    expect(q.get("card")).toBe("a3-die64g");
    expect(q.get("precision")).toBe("w8a8_dynamic");
    expect(q.get("actDtype")).toBe("bf16");
    expect(q.get("kv")).toBe("int8");
    expect(q.get("pCount")).toBe("1");
    expect(q.get("dCount")).toBe("2");
    expect(q.get("tp")).toBe("4");
    expect(q.get("pp")).toBe("1");
    expect(q.get("dp")).toBe("1");
    expect(q.get("ep")).toBe("1");
    expect(q.get("u")).toBe("0.88");
    expect(q.get("maxLen")).toBe("16384");
    expect(q.get("batchTokens")).toBe("4096");
    expect(q.get("maxSeqs")).toBe("32");

    // Asymmetric decode pool settings preserved losslessly via d.* contract
    expect(q.get("d.tp")).toBe("8");
    expect(q.get("d.pp")).toBe("1");
    expect(q.get("d.dp")).toBe("1");
    expect(q.get("d.dcp")).toBe("2");
    expect(q.get("d.ep")).toBe("1");
    expect(q.get("d.u")).toBe("0.92");
    expect(q.get("d.maxLen")).toBe("16384");
    expect(q.get("d.batchTokens")).toBe("2048");
    expect(q.get("d.maxSeqs")).toBe("128");
    expect(q.get("connector")).toBe("MooncakeLayerwiseConnector");
    expect(q.get("fromPage")).toBe("pd-disaggregation");
    expect(q.get("fromAnchor")).toBe("kv-handoff");
  });

  it("C2.3 & C2.4: GLM-5.3-Flash 层区间感知 KDA+MLA 描述与 deploy-cluster 跨机 DP 链路/非负运行态带", () => {
    // 1. GLM-5.3-Flash PP=15 -> stage 0 holds L0-L2 (pure KDA), stage 1 holds L3-L5 (1 MLA + 2 KDA)
    const glmPp15Payload: HardwareDeployOverlayPayload = {
      modelKey: "glm-5-3-flash",
      cardId: "950dt-128g",
      tp: 4,
      pp: 15,
      dp: 1,
      ep: true,
      totalRanks: 60,
      cardGiB: 144,
      u: 0.9,
      weightGiB: 28,
      kvGiB: 80,
      runtimeGiB: 10,
      oomStatus: "fits",
    };
    const stage0 = computeRankShardSummary(glmPp15Payload, 0);
    expect(stage0.kvSummary).toContain("全为 KDA 线性层（3 层）");
    expect(stage0.kvSummary).not.toContain("MLA 潜向量全卡驻留");
    expect(stage0.mlaLatentNotice).toBeNull();

    const stage1 = computeRankShardSummary(glmPp15Payload, 4);
    expect(stage1.kvSummary).toContain("MLA 潜向量全卡驻留");
    expect(stage1.kvSummary).toContain("2 层 KDA 线性层");
    expect(stage1.kvSummary).toContain("其余 1 层为 MLA");

    // 2. deploy-cluster computeInterNodeLinks must include non-zero PP stage DP links (node 1 <-> node 3)
    const links = computeInterNodeLinks(
      { tp: 4, pp: 2, dp: 2, pcp: 1, ep: false, ranksPerNode: 4, totalRanks: 16 },
      4,
      { moe: 0 },
    );
    const dpPairs = links
      .filter((l: { kind: string }) => l.kind === "dp")
      .map((l: { fromNode: number; toNode: number }) => `${l.fromNode}-${l.toNode}`)
      .sort();
    expect(dpPairs).toEqual(["0-2", "1-3"]);

    // 3. deploymentBands clamps runtime band to >= 0 when postKvGiB exceeds rtGiB
    const bands = deploymentBands(
      { wGiB: 10, rtGiB: 2, kvGiB: 20, postKvGiB: 5, C: 64, usedGiB: 32 },
      { weight: "w", runtime: "rt", kv: "kv", reserve: "res" },
      false,
    );
    expect(bands[1]?.[0]).toBe(0);
  });

  it("preserves explicit 950PR over generic A5 family and aligns MXFP4/MXFP8/HiF8 command-to-3D precision with Workbench", () => {
    const prHref = buildHardwareDeployHrefFromCommand(
      "vllm serve /950PR/GLM-5.3-Flash -tp 4 --enable-expert-parallel",
      { hardwareFamily: "A5", allowBlocked: true },
    );
    expect(prHref).not.toBeNull();
    const prDecoded = parseHardwareDeployOverlay(new URLSearchParams(prHref!.split("?")[1]).get("deploy"));
    expect(prDecoded).toMatchObject({
      cardId: "950pr-128g",
      cardGiB: 119.21,
    });

    for (const [repo, expectedPrecision] of [
      ["Qwen/Qwen3-8B-MXFP4", "mxfp4"],
      ["Eco-Tech/Qwen3-8B-w4a4-mxfp4", "mxfp4"],
      ["Qwen/Qwen3-8B-FP8", "fp8_block"],
      ["Qwen/Qwen3-8B-MXFP8", "mxfp8"],
      ["Qwen/Qwen3-8B-MX-FP8", "mxfp8"],
      ["Qwen/Qwen3-8B-HiF8", "hif8"],
    ] as const) {
      const href = buildHardwareDeployHrefFromCommand(`vllm serve ${repo} --quantization ascend`, {
        cardId: "950pr-128g",
        allowBlocked: true,
      });
      expect(href, repo).not.toBeNull();
      const decoded = parseHardwareDeployOverlay(new URLSearchParams(href!.split("?")[1]).get("deploy"));
      expect(decoded?.calc?.weightPrecision, repo).toBe(expectedPrecision);
    }
  });
});
