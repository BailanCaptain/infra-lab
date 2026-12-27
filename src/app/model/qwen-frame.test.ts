import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import {
  computeDeployArcsForNode,
  computeDeployRankShard,
  computeRearCrossNodeExits,
  parseDeployParam,
  // @ts-expect-error untyped pure ESM deploy protocol shared with experiences/hardware/viewer.js
} from "../../../experiences/hardware/deploy-protocol.js";
import { evaluateDeployPlan } from "../../sim/modelspec/deployCalculator";
import { computeExperienceMountKey, ExperiencePage } from "../pages/ExperiencePage";
import { parseCalculatorQueryParams } from "../tools/workbenchHandoff";
import {
  buildHardwareDeployHref,
  CARD_TO_3D_HARDWARE_MAP,
  computeHardwareNodeSlotLayout,
  encodeHardwareDeployOverlay,
  encodeHardwareDeployOverlayV2,
  type HardwareDeployOverlayPayload,
  type HardwareDeployOverlayPayloadV2,
  parseHardwareDeployOverlay,
} from "./hardwareDeployOverlay";
import {
  appendFromPageToExperienceRoute,
  buildHardwareExperienceParams,
  buildModelExperienceParams,
  buildModelSwitchTo,
  buildModelTabTo,
  parseHardwareLevel,
  parseQwenStep,
  resolveExperienceBackTarget,
  resolveExperienceWikiContextLink,
  resolveModelEdition,
  resolveQwenVariant,
  sanitizeAnchor,
  syncQwenStepSearchParams,
  syncQwenVariantSearchParams,
} from "./qwen-frame";

describe("qwen-frame 路由与状态解析", () => {
  it("resolveModelEdition 默认路由到 Qwen3-8B，并 100% 兼容 GLM 旧深链与显式参数", () => {
    expect(resolveModelEdition(new URLSearchParams(""))).toBe("qwen3-8b");
    expect(resolveModelEdition(new URLSearchParams("view=layer"))).toBe("qwen3-8b");
    expect(resolveModelEdition(new URLSearchParams("model=qwen3-8b"))).toBe("qwen3-8b");
    expect(resolveModelEdition(new URLSearchParams("model=glm-5-3-flash"))).toBe("glm-5-3-flash");

    // 兼容历史 Wiki 深链（未传 model，但携带合法 1..40 整数 segment）与历史课程「打开 GLM 计算演示」（experience=1）
    expect(resolveModelEdition(new URLSearchParams("view=play&segment=28"))).toBe("glm-5-3-flash");
    expect(resolveModelEdition(new URLSearchParams("segment=1"))).toBe("glm-5-3-flash");
    expect(resolveModelEdition(new URLSearchParams("segment=40"))).toBe("glm-5-3-flash");
    expect(resolveModelEdition(new URLSearchParams("experience=1"))).toBe("glm-5-3-flash");
    expect(resolveModelEdition(new URLSearchParams("experience=1&model=qwen3-8b"))).toBe("qwen3-8b");

    // 非法 segment 不误判为 GLM；显式 model=qwen3-8b 优先于 segment
    expect(resolveModelEdition(new URLSearchParams("segment=0"))).toBe("qwen3-8b");
    expect(resolveModelEdition(new URLSearchParams("segment=41"))).toBe("qwen3-8b");
    expect(resolveModelEdition(new URLSearchParams("segment=2.5"))).toBe("qwen3-8b");
    expect(resolveModelEdition(new URLSearchParams("segment=abc"))).toBe("qwen3-8b");
    expect(resolveModelEdition(new URLSearchParams("model=qwen3-8b&segment=28"))).toBe("qwen3-8b");
  });

  it("resolveQwenVariant 严格限定 8b 或 30b-a3b", () => {
    expect(resolveQwenVariant(new URLSearchParams(""))).toBe("8b");
    expect(resolveQwenVariant(new URLSearchParams("variant=8b"))).toBe("8b");
    expect(resolveQwenVariant(new URLSearchParams("variant=30b-a3b"))).toBe("30b-a3b");
    expect(resolveQwenVariant(new URLSearchParams("variant=unknown"))).toBe("8b");
  });

  it("parseHardwareLevel 严格校验 0..4 整数，拦截小数、负数与 NaN", () => {
    expect(parseHardwareLevel(new URLSearchParams("level=0"), false)).toBe(0);
    expect(parseHardwareLevel(new URLSearchParams("level=2"), false)).toBe(2);
    expect(parseHardwareLevel(new URLSearchParams("level=4"), false)).toBe(4);

    // 拦截非法值，一律回退 0
    expect(parseHardwareLevel(new URLSearchParams("level=2.5"), false)).toBe(0);
    expect(parseHardwareLevel(new URLSearchParams("level=-1"), false)).toBe(0);
    expect(parseHardwareLevel(new URLSearchParams("level=5"), false)).toBe(0);
    expect(parseHardwareLevel(new URLSearchParams("level=NaN"), false)).toBe(0);
    expect(parseHardwareLevel(new URLSearchParams("level=abc"), false)).toBe(0);
    expect(parseHardwareLevel(new URLSearchParams("level="), true)).toBe(0);

    // 未传 level 时按是否 npu 模块视图决定默认值
    expect(parseHardwareLevel(new URLSearchParams(""), false)).toBe(0);
    expect(parseHardwareLevel(new URLSearchParams(""), true)).toBe(3);
  });

  it("resolveExperienceBackTarget 支持章节返回、Wiki fromPage/fromAnchor 原路返回与非法页兜底", () => {
    expect(resolveExperienceBackTarget(new URLSearchParams("fromPage=attention-qkv"), { id: "03" })).toEqual({
      to: "/chapters/03",
      label: "返回第 03 章",
    });

    const wikiBack = resolveExperienceBackTarget(new URLSearchParams("fromPage=attention-qkv"), null);
    expect(wikiBack.to).toBe("/wiki/attention-qkv");
    expect(wikiBack.label).toMatch(/^返回「.+」$/);

    const withAnchor = resolveExperienceBackTarget(
      new URLSearchParams("fromPage=attention-qkv&fromAnchor=%23%23kv-cache%00%0a"),
      null,
    );
    expect(withAnchor.to).toBe("/wiki/attention-qkv#kv-cache");

    expect(resolveExperienceBackTarget(new URLSearchParams("fromPage=non-existent-page-999"), null)).toEqual({
      to: "/wiki",
      label: "返回主章节",
    });
    expect(resolveExperienceBackTarget(new URLSearchParams(""), null)).toEqual({
      to: "/wiki",
      label: "返回主章节",
    });
  });

  it("sanitizeAnchor 清洗首字符 # 与非法控制字符", () => {
    expect(sanitizeAnchor("##section-1\u0000\u001f")).toBe("section-1");
    expect(sanitizeAnchor("  #gqa-4-1  ")).toBe("gqa-4-1");
    expect(sanitizeAnchor("")).toBe("");
    expect(sanitizeAnchor(null)).toBe("");
  });

  it("appendFromPageToExperienceRoute 仅为 /model 与 /hardware 内部链接自动附加 fromPage 并保留原参", () => {
    expect(appendFromPageToExperienceRoute("/model?view=play&segment=28", "mla")).toBe(
      "/model?view=play&segment=28&fromPage=mla",
    );
    expect(appendFromPageToExperienceRoute("/hardware?vendor=ascend&level=3", "hbm")).toBe(
      "/hardware?vendor=ascend&level=3&fromPage=hbm",
    );
    expect(appendFromPageToExperienceRoute("/model", "attention-qkv")).toBe("/model?fromPage=attention-qkv");
    expect(appendFromPageToExperienceRoute("/model?view=play&fromPage=already", "mla")).toBe(
      "/model?view=play&fromPage=already",
    );
    expect(appendFromPageToExperienceRoute("/wiki/kv-cache#hbm", "mla")).toBe("/wiki/kv-cache#hbm");
    expect(appendFromPageToExperienceRoute("/model?view=play", undefined)).toBe("/model?view=play");
  });

  it("buildModelExperienceParams 与顶栏切换链接保留 fromPage/fromAnchor 且正确路由双模型", () => {
    expect(
      buildModelExperienceParams({
        edition: "qwen3-8b",
        variant: "8b",
        viewId: "play",
      }).toString(),
    ).toBe("site=1&view=play&variant=8b");

    expect(
      buildModelExperienceParams({
        edition: "qwen3-8b",
        variant: "30b-a3b",
        viewId: "layer",
      }).toString(),
    ).toBe("site=1&view=layer&variant=30b-a3b");

    expect(
      buildModelExperienceParams({
        edition: "glm-5-3-flash",
        variant: "8b",
        viewId: "play",
        segment: 28,
      }).toString(),
    ).toBe("site=1&segment=28");

    expect(
      buildModelExperienceParams({
        edition: "glm-5-3-flash",
        variant: "8b",
        viewId: "layer",
        layer: "3",
      }).toString(),
    ).toBe("site=1&layer=3");

    const params = new URLSearchParams("view=play&fromPage=attention-qkv&fromAnchor=gqa&variant=30b-a3b");
    const tabHref = buildModelTabTo({
      base: "/model",
      viewId: "layer",
      edition: "qwen3-8b",
      params,
    });
    expect(tabHref).toContain("view=layer");
    expect(tabHref).toContain("fromPage=attention-qkv");
    expect(tabHref).toContain("fromAnchor=gqa");
    expect(tabHref).toContain("variant=30b-a3b");

    const switchToGlm = buildModelSwitchTo({
      base: "/model",
      targetEdition: "glm-5-3-flash",
      viewId: "layer",
      params,
    });
    expect(switchToGlm).toContain("model=glm-5-3-flash");
    expect(switchToGlm).toContain("view=layer");
    expect(switchToGlm).toContain("fromPage=attention-qkv");
    expect(switchToGlm).toContain("fromAnchor=gqa");

    // 显式指定 targetVariant 时精确切换 8b 与 30b-a3b，不再把 30B-A3B 误标为 8B
    const switchExplicit8b = buildModelSwitchTo({
      base: "/model",
      targetEdition: "qwen3-8b",
      targetVariant: "8b",
      viewId: "layer",
      params,
    });
    expect(switchExplicit8b).not.toContain("variant=30b-a3b");
    expect(switchExplicit8b).toContain("view=layer");
    expect(switchExplicit8b).toContain("fromPage=attention-qkv");

    const switchExplicit30b = buildModelSwitchTo({
      base: "/model",
      targetEdition: "qwen3-8b",
      targetVariant: "30b-a3b",
      viewId: "layer",
      params: new URLSearchParams("view=play&fromPage=moe"),
    });
    expect(switchExplicit30b).toContain("variant=30b-a3b");
    expect(switchExplicit30b).toContain("view=layer");
    expect(switchExplicit30b).toContain("fromPage=moe");
  });

  it("syncQwenVariantSearchParams 保留其余查询参数并按需写回 variant", () => {
    const synced30b = syncQwenVariantSearchParams(new URLSearchParams("view=play&fromPage=moe"), "30b-a3b");
    expect(synced30b.get("variant")).toBe("30b-a3b");
    expect(synced30b.get("fromPage")).toBe("moe");
    const syncedDefault8b = syncQwenVariantSearchParams(new URLSearchParams("view=play"), "8b");
    expect(syncedDefault8b.has("variant")).toBe(false);
    const syncedExplicit8b = syncQwenVariantSearchParams(
      new URLSearchParams("view=play&variant=30b-a3b"),
      "8b",
    );
    expect(syncedExplicit8b.get("variant")).toBe("8b");
  });

  it("Track 3C (#9): deploy 参数紧凑编解码与严格防篡改范围校验", () => {
    const sample: HardwareDeployOverlayPayload = {
      modelKey: "qwen3-30b-a3b",
      cardId: "a3-die64g",
      tp: 4,
      pp: 1,
      dp: 1,
      ep: true,
      totalRanks: 4,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 14.52,
      kvGiB: 38.4,
      runtimeGiB: 4.85,
      oomStatus: "fits",
      calc: {
        subMode: "static",
        weightPrecision: "bf16",
        kvCacheDtype: "int8",
        weightNzMode: 2,
        pcp: 1,
        dcp: 2,
        maxModelLen: 65536,
        cudagraphMode: "FULL_DECODE_ONLY",
        useV2ModelRunner: true,
        version: "main",
      },
    };
    const encoded = encodeHardwareDeployOverlay(sample);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    const decoded = parseHardwareDeployOverlay(encoded);
    expect(decoded).toMatchObject({
      modelKey: "qwen3-30b-a3b",
      cardId: "a3-die64g",
      tp: 4,
      pp: 1,
      dp: 1,
      ep: true,
      totalRanks: 4,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 14.52,
      kvGiB: 38.4,
      runtimeGiB: 4.85,
      oomStatus: "fits",
    });
    expect(decoded?.calc).toMatchObject({
      weightPrecision: "bf16",
      kvCacheDtype: "int8",
      weightNzMode: 2,
      dcp: 2,
      maxModelLen: 65536,
      cudagraphMode: "FULL_DECODE_ONLY",
      useV2ModelRunner: true,
      version: "main",
    });

    const b64 = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj), "utf8")
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

    // 拦截伪造 cardGiB（310p-24g 标称单芯 24 GiB，篡改为 64 GiB 必须拒绝）
    expect(
      parseHardwareDeployOverlay(
        b64({
          v: 1,
          m: "qwen3-8b",
          c: "310p-24g",
          tp: 2,
          pp: 1,
          dp: 1,
          ep: 0,
          r: 2,
          cg: 64,
          u: 0.9,
          w: 8,
          kv: 8,
          rt: 2,
          oom: "fits",
        }),
      ),
    ).toBeNull();
    // 拦截 totalRanks 与 tp*pp*dp*pcp 不一致
    expect(
      parseHardwareDeployOverlay(
        b64({
          v: 1,
          m: "qwen3-8b",
          c: "a2-64g",
          tp: 2,
          pp: 1,
          dp: 1,
          ep: 0,
          r: 8,
          cg: 64,
          u: 0.9,
          w: 8,
          kv: 40,
          rt: 4,
          oom: "fits",
        }),
      ),
    ).toBeNull();
    // 拦截未知卡型、未知模型枚举、越界 u 与负数显存
    expect(
      parseHardwareDeployOverlay(
        b64({
          v: 1,
          m: "evil-xss",
          c: "a2-64g",
          tp: 1,
          pp: 1,
          dp: 1,
          ep: 0,
          r: 1,
          cg: 64,
          u: 0.9,
          w: 8,
          kv: 40,
          rt: 4,
          oom: "fits",
        }),
      ),
    ).toBeNull();
    expect(
      parseHardwareDeployOverlay(
        b64({
          v: 1,
          m: "qwen3-8b",
          c: "a2-64g",
          tp: 1,
          pp: 1,
          dp: 1,
          ep: 0,
          r: 1,
          cg: 64,
          u: 1.5,
          w: 8,
          kv: 40,
          rt: 4,
          oom: "fits",
        }),
      ),
    ).toBeNull();
    expect(
      parseHardwareDeployOverlay(
        b64({
          v: 1,
          m: "qwen3-8b",
          c: "a2-64g",
          tp: 1,
          pp: 1,
          dp: 1,
          ep: 0,
          r: 1,
          cg: 64,
          u: 0.9,
          w: -1,
          kv: 40,
          rt: 4,
          oom: "fits",
        }),
      ),
    ).toBeNull();
    expect(parseHardwareDeployOverlay("not-valid-base64!!!")).toBeNull();
    expect(parseHardwareDeployOverlay("a".repeat(1200))).toBeNull();
  });

  it("Track 3C (#9): 卡型到 3D 机型、A3 双裸片 / 310P 双芯 PCIe 槽位及跨机截断精确映射", () => {
    expect(CARD_TO_3D_HARDWARE_MAP["a2-64g"].hardwareModel).toBe("atlas-800t-a2");
    expect(CARD_TO_3D_HARDWARE_MAP["a2-32g"].hardwareModel).toBe("atlas-800t-a2");
    expect(CARD_TO_3D_HARDWARE_MAP["a3-die64g"].hardwareModel).toBe("atlas-800i-a3");
    expect(CARD_TO_3D_HARDWARE_MAP["310p-24g"].hardwareModel).toBe("atlas-800-3000");
    expect(CARD_TO_3D_HARDWARE_MAP["950dt-128g"].hardwareModel).toBe("ascend-950dt");

    // A3 双芯模组：TP=4 占用 npu0 [R0,R1] 与 npu1 [R2,R3]，其余 6 颗物理模组空闲，整机可容 16 Ranks
    const a3Tp4 = computeHardwareNodeSlotLayout({
      modelKey: "qwen3-30b-a3b",
      cardId: "a3-die64g",
      tp: 4,
      pp: 1,
      dp: 1,
      ep: true,
      totalRanks: 4,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 15,
      kvGiB: 36,
      runtimeGiB: 5,
      oomStatus: "fits",
    });
    expect(a3Tp4.ranksPerNode).toBe(16);
    expect(a3Tp4.isMultiNode).toBe(false);
    expect(a3Tp4.activePhysicalSlotCount).toBe(2);
    expect(a3Tp4.slots[0]?.active).toBe(true);
    expect(a3Tp4.slots[0]?.dies.map((d) => [d.rankIndex, d.active])).toEqual([
      [0, true],
      [1, true],
    ]);
    expect(a3Tp4.slots[1]?.dies.map((d) => [d.rankIndex, d.active])).toEqual([
      [2, true],
      [3, true],
    ]);
    expect(a3Tp4.slots[2]?.active).toBe(false);
    expect(a3Tp4.arcs).toEqual([
      { fromRank: 0, toRank: 1, kind: "tp" },
      { fromRank: 1, toRank: 2, kind: "tp" },
      { fromRank: 2, toRank: 3, kind: "tp" },
    ]);

    // 310P 4 张双芯 PCIe 卡：card0(-1) 与 card2(+1) 下层卡向外侧 X 偏移引出，整机 8 Ranks
    const duo8 = computeHardwareNodeSlotLayout({
      modelKey: "qwen3-8b",
      cardId: "310p-24g",
      tp: 4,
      pp: 2,
      dp: 1,
      ep: false,
      totalRanks: 8,
      cardGiB: 24,
      u: 0.85,
      weightGiB: 4.2,
      kvGiB: 7.5,
      runtimeGiB: 8.1,
      oomStatus: "fits",
    });
    expect(duo8.ranksPerNode).toBe(8);
    expect(duo8.activePhysicalSlotCount).toBe(4);
    expect(duo8.slots.map((s) => [s.partSuffix, s.displacedOutwardX])).toEqual([
      ["card0", -1],
      ["card1", 0],
      ["card2", 1],
      ["card3", 0],
    ]);
    expect(duo8.arcs.some((a) => a.kind === "pp" && a.fromRank === 0 && a.toRank === 4)).toBe(true);

    // 跨机 32 Ranks 在单机 8 Ranks (A2) 下诚实标记 nodeCount=4、本机激活 8 Ranks
    const multiNode = computeHardwareNodeSlotLayout({
      modelKey: "deepseek-v3-mla",
      cardId: "a2-64g",
      tp: 8,
      pp: 2,
      dp: 2,
      ep: true,
      totalRanks: 32,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 22,
      kvGiB: 28,
      runtimeGiB: 6,
      oomStatus: "fits",
    });
    expect(multiNode.isMultiNode).toBe(true);
    expect(multiNode.nodeCount).toBe(4);
    expect(multiNode.localActiveRanks).toBe(8);
  });

  it("Track 3C (#9): evaluateDeployPlan -> 3D 硬件透传默认 level=2 与返回推理工作台往返", () => {
    const baselinePlan = evaluateDeployPlan({
      model: "qwen3-8b",
      cardId: "a2-64g",
      tpSize: 1,
      ppSize: 1,
      dpSize: 1,
      enableEp: false,
    });
    expect(baselinePlan.fourQuestions.q2Capacity.currentTotalCards).toBe(1);
    expect(baselinePlan.fourQuestions.q2Capacity.oomStatus).toBe("fits");

    const href = buildHardwareDeployHref(
      {
        modelKey: "qwen3-30b-a3b",
        cardId: "a3-die64g",
        tp: 4,
        pp: 2,
        dp: 1,
        ep: true,
        totalRanks: 8,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 8.1,
        kvGiB: 42.3,
        runtimeGiB: 4.5,
        oomStatus: "fits",
        calc: {
          weightPrecision: "w8a8_dynamic",
          kvCacheDtype: "int8",
          maxModelLen: 65536,
          cudagraphMode: "FULL_DECODE_ONLY",
        },
      },
      new URLSearchParams("fromPage=mla&fromAnchor=kv-compress"),
    );
    expect(href.startsWith("#/hardware?")).toBe(true);
    const hwParams = new URLSearchParams(href.slice("#/hardware?".length));
    expect(hwParams.get("model")).toBe("atlas-800i-a3");

    // 省略 level 时合法 deploy 默认展开 level=2；篡改 deploy 回退 level=0 且不透传
    const paramsNoLevel = new URLSearchParams(`deploy=${hwParams.get("deploy")}`);
    expect(parseHardwareLevel(paramsNoLevel, false)).toBe(2);
    const nativeHwParams = buildHardwareExperienceParams(paramsNoLevel);
    expect(nativeHwParams.get("level")).toBe("2");
    expect(nativeHwParams.get("model")).toBe("atlas-800i-a3");
    expect(nativeHwParams.get("deploy")).toBe(hwParams.get("deploy"));

    const tamperedParams = buildHardwareExperienceParams(new URLSearchParams("deploy=tampered_bad_payload"));
    expect(tamperedParams.toString()).toBe("site=1&vendor=ascend&level=0");

    // 背面视角深链 rear=1 仅在 level<=2 时透传，level=3/4 及非法值被过滤
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=ascend&model=atlas-800i-a3&level=1&rear=1"),
      ).toString(),
    ).toBe("site=1&vendor=ascend&level=1&rear=1&model=atlas-800i-a3");
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=nvidia&model=h100-nvl-pcie&level=0&rear=1"),
      ).toString(),
    ).toBe("site=1&vendor=nvidia&level=0&rear=1&model=h100-nvl-pcie");
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=ascend&model=atlas-800i-a3&level=2&rear=1"),
      ).toString(),
    ).toBe("site=1&vendor=ascend&level=2&rear=1&model=atlas-800i-a3");
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=ascend&model=atlas-800i-a3&level=3&rear=1"),
      ).toString(),
    ).toBe("site=1&vendor=ascend&level=3&model=atlas-800i-a3");
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=ascend&model=atlas-800i-a3&level=4&rear=1"),
      ).toString(),
    ).toBe("site=1&vendor=ascend&level=4&model=atlas-800i-a3");
    expect(
      buildHardwareExperienceParams(new URLSearchParams("vendor=ascend&view=npu&rear=1")).toString(),
    ).toBe("site=1&vendor=ascend&level=3");
    expect(
      buildHardwareExperienceParams(new URLSearchParams("vendor=ascend&level=1&rear=bad")).toString(),
    ).toBe("site=1&vendor=ascend&level=1");

    // L4 晶粒层数据流深链 flow 仅在 level=4 且命中白名单 (decode|l2|interconnect) 时透传
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=ascend&model=ascend-950dt&level=4&flow=l2"),
      ).toString(),
    ).toBe("site=1&vendor=ascend&level=4&flow=l2&model=ascend-950dt");
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=nvidia&model=dgx-b200&level=4&flow=interconnect"),
      ).toString(),
    ).toBe("site=1&vendor=nvidia&level=4&flow=interconnect&model=dgx-b200");
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=ascend&model=atlas-800t-a2&level=2&flow=decode"),
      ).toString(),
    ).toBe("site=1&vendor=ascend&level=2&model=atlas-800t-a2");
    expect(
      buildHardwareExperienceParams(
        new URLSearchParams("vendor=ascend&model=atlas-800t-a2&level=4&flow=invalid"),
      ).toString(),
    ).toBe("site=1&vendor=ascend&level=4&model=atlas-800t-a2");

    // 顶栏返回：章节优先 > deploy 跳回算账台还原全部参数（并保留旁侧 Wiki 返回入口）
    expect(resolveExperienceBackTarget(hwParams, { id: "05" })).toEqual({
      to: "/chapters/05",
      label: "返回第 05 章",
    });
    const back = resolveExperienceBackTarget(hwParams, null);
    expect(back.label).toBe("返回推理工作台");
    expect(back.to.startsWith("/tools?")).toBe(true);
    expect(back.to).not.toContain("tab=calculator");
    expect(back.to).not.toContain("tab=doctor");
    expect(back.secondary?.to).toBe("/wiki/mla#kv-compress");

    const calcRoundTrip = parseCalculatorQueryParams(new URLSearchParams(back.to.slice("/tools?".length)));
    expect(calcRoundTrip).toMatchObject({
      presetId: "qwen3-30b-a3b",
      cardId: "a3-die64g",
      tpSize: 4,
      ppSize: 2,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      weightPrecision: "w8a8_dynamic",
      kvCacheDtype: "int8",
      maxModelLen: 65536,
      cudagraphMode: "FULL_DECODE_ONLY",
    });

    // Review closures: explicit PP=1 & DP=1 preserved for non-unit presets (deepseek-v3-mla), and customModel preserved on return
    const dsHref = buildHardwareDeployHref({
      modelKey: "deepseek-v3-mla",
      cardId: "a2-64g",
      tp: 8,
      pp: 1,
      dp: 1,
      ep: true,
      totalRanks: 8,
      cardGiB: 64,
      u: 0.9,
      weightGiB: 42,
      kvGiB: 12,
      runtimeGiB: 4,
      oomStatus: "fits",
    });
    const dsBack = resolveExperienceBackTarget(new URLSearchParams(dsHref.slice("#/hardware?".length)), null);
    const dsBackParams = new URLSearchParams(dsBack.to.slice("/tools?".length));
    expect(dsBackParams.get("pp")).toBe("1");
    expect(dsBackParams.get("dp")).toBe("1");

    const customJson = JSON.stringify({
      model_type: "qwen3",
      hidden_size: 2048,
      intermediate_size: 6144,
      num_hidden_layers: 24,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      vocab_size: 151936,
      max_position_embeddings: 32768,
    });
    const customHref = buildHardwareDeployHref(
      {
        modelKey: "custom-dense",
        cardId: "a2-64g",
        tp: 1,
        pp: 1,
        dp: 1,
        ep: false,
        totalRanks: 1,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 4,
        kvGiB: 48,
        runtimeGiB: 3,
        oomStatus: "fits",
      },
      undefined,
      customJson,
    );
    const customHwParams = new URLSearchParams(customHref.slice("#/hardware?".length));
    const nativeCustomParams = buildHardwareExperienceParams(customHwParams);
    expect(nativeCustomParams.get("customModel")).not.toBeNull();
    expect(JSON.parse(nativeCustomParams.get("customModel")!)).toMatchObject({
      model_type: "qwen3",
      hidden_size: 2048,
      num_hidden_layers: 24,
    });
    const customBack = resolveExperienceBackTarget(customHwParams, null);
    expect(customBack.label).toBe("返回推理工作台");
    expect(new URLSearchParams(customBack.to.slice("/tools?".length)).get("customModel")).toBe(customJson);

    // Missing customModel on custom-* key honestly indicates custom model cannot be auto-restored
    customHwParams.delete("customModel");
    expect(resolveExperienceBackTarget(customHwParams, null).label).toContain("超长自定义模型需重新粘贴");

    // Session audit P1-2, P2-12 & P2-13: customModel strips unrelated secrets, DP>1 without EP emits dp arcs, and headroomOverflow round-trips alongside oomStatus
    const dirtyCustomJson = JSON.stringify({
      model_type: "qwen3",
      hidden_size: 2048,
      intermediate_size: 6144,
      num_hidden_layers: 24,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      vocab_size: 151936,
      token: "AUDITMARK",
      _name_or_path: "/private/AUDITMARK",
    });
    const sanitizedHref = buildHardwareDeployHref(
      {
        modelKey: "custom-dense",
        cardId: "310p-24g",
        tp: 1,
        pp: 1,
        dp: 2,
        ep: false,
        totalRanks: 2,
        cardGiB: 24,
        u: 0.95,
        weightGiB: 1.2,
        kvGiB: 10.5,
        runtimeGiB: 13.4,
        oomStatus: "insufficient_for_single_max_len_seq",
        headroomOverflow: true,
      },
      undefined,
      dirtyCustomJson,
    );
    expect(sanitizedHref).not.toContain("AUDITMARK");
    const sanParams = new URLSearchParams(sanitizedHref.slice("#/hardware?".length));
    expect(sanParams.get("customModel") ?? "").not.toContain("AUDITMARK");
    const parsedOverlay = parseHardwareDeployOverlay(sanParams.get("deploy"));
    expect(parsedOverlay).not.toBeNull();
    expect(parsedOverlay!.oomStatus).toBe("insufficient_for_single_max_len_seq");
    expect(parsedOverlay!.headroomOverflow).toBe(true);
    const dpLayout = computeHardwareNodeSlotLayout(parsedOverlay!);
    expect(dpLayout.arcs).toEqual([{ fromRank: 0, toRank: 1, kind: "dp" }]);
  });

  it("parseQwenStep 严格校验 1..16 整数步骤号，透传至 play 子帧并驱动步骤级双向原理跳转", () => {
    expect(parseQwenStep(new URLSearchParams("step=1"))).toBe(1);
    expect(parseQwenStep(new URLSearchParams("step=6"))).toBe(6);
    expect(parseQwenStep(new URLSearchParams("step=12"))).toBe(12);
    expect(parseQwenStep(new URLSearchParams("step=16"))).toBe(16);

    // 拦截 0（默认整模型总览不透传）、越界、小数、负数与非数字
    expect(parseQwenStep(new URLSearchParams(""))).toBeNull();
    expect(parseQwenStep(new URLSearchParams("step=0"))).toBeNull();
    expect(parseQwenStep(new URLSearchParams("step=17"))).toBeNull();
    expect(parseQwenStep(new URLSearchParams("step=-1"))).toBeNull();
    expect(parseQwenStep(new URLSearchParams("step=6.5"))).toBeNull();
    expect(parseQwenStep(new URLSearchParams("step=abc"))).toBeNull();

    // 仅在 Qwen play 视图透传合法 &step=，layer/model/arch 与 GLM 不透传
    expect(
      buildModelExperienceParams({
        edition: "qwen3-8b",
        variant: "8b",
        viewId: "play",
        step: 6,
      }).toString(),
    ).toBe("site=1&view=play&variant=8b&step=6");
    expect(
      buildModelExperienceParams({
        edition: "qwen3-8b",
        variant: "30b-a3b",
        viewId: "play",
        step: 12,
      }).toString(),
    ).toBe("site=1&view=play&variant=30b-a3b&step=12");
    expect(
      buildModelExperienceParams({
        edition: "qwen3-8b",
        variant: "8b",
        viewId: "layer",
        step: 6,
      }).toString(),
    ).toBe("site=1&view=layer&variant=8b");
    expect(
      buildModelExperienceParams({
        edition: "qwen3-8b",
        variant: "8b",
        viewId: "play",
        step: 0,
      }).toString(),
    ).toBe("site=1&view=play&variant=8b");

    // 顶栏视图切换与 Qwen 8B <-> 30B-A3B 架构切换保留 step，切至 GLM 不透传 Qwen step
    const stepParams = new URLSearchParams("view=play&step=12&fromPage=mlp-residual-norm");
    expect(
      buildModelTabTo({
        base: "/model",
        viewId: "layer",
        edition: "qwen3-8b",
        params: stepParams,
      }),
    ).toContain("step=12");
    const switchTo30b = buildModelSwitchTo({
      base: "/model",
      targetEdition: "qwen3-8b",
      targetVariant: "30b-a3b",
      viewId: "play",
      params: stepParams,
    });
    expect(switchTo30b).toContain("variant=30b-a3b");
    expect(switchTo30b).toContain("step=12");
    expect(switchTo30b).toContain("fromPage=mlp-residual-norm");

    const switchToGlm = buildModelSwitchTo({
      base: "/model",
      targetEdition: "glm-5-3-flash",
      viewId: "play",
      params: stepParams,
    });
    expect(switchToGlm).not.toContain("step=");

    // Wiki 正文深链自动附加 fromPage 并保留 step 与 variant
    expect(appendFromPageToExperienceRoute("/model?view=play&step=6", "rope")).toBe(
      "/model?view=play&step=6&fromPage=rope",
    );
    expect(appendFromPageToExperienceRoute("/model?variant=30b-a3b&view=play&step=12", "moe")).toBe(
      "/model?variant=30b-a3b&view=play&step=12&fromPage=moe",
    );

    // 步骤感知反向原理链接：直接打开 step=6 指向 rope，若已来自 fromPage=rope 则自动去重切至互补页
    const ropeDirect = resolveExperienceWikiContextLink({
      kind: "model",
      params: new URLSearchParams("view=play&step=6"),
      backTarget: resolveExperienceBackTarget(new URLSearchParams("view=play&step=6"), null),
    });
    expect(ropeDirect?.pageId).toBe("rope");

    const ropeWithBack = resolveExperienceWikiContextLink({
      kind: "model",
      params: new URLSearchParams("view=play&step=6&fromPage=rope"),
      backTarget: resolveExperienceBackTarget(new URLSearchParams("view=play&step=6&fromPage=rope"), null),
    });
    expect(ropeWithBack?.pageId).not.toBe("rope");
    expect(ropeWithBack?.pageId).toBe("request-overview");

    // Step 12 区分 8B (mlp-residual-norm) 与 30B-A3B (moe)
    expect(
      resolveExperienceWikiContextLink({
        kind: "model",
        params: new URLSearchParams("view=play&step=12"),
      })?.pageId,
    ).toBe("mlp-residual-norm");
    expect(
      resolveExperienceWikiContextLink({
        kind: "model",
        params: new URLSearchParams("variant=30b-a3b&view=play&step=12"),
      })?.pageId,
    ).toBe("moe");
  });

  it("Overlay v2 与 level=cluster / pd-overview 透传、自动默认层级与 viewer.js v2/多机解析一致", () => {
    const clusterV2: HardwareDeployOverlayPayloadV2 = {
      v: 2,
      mode: "single",
      modelKey: "deepseek-v3-mla",
      modelDisplayName: "DeepSeek-V3",
      pool: {
        cardId: "a2-64g",
        tp: 8,
        pp: 2,
        dp: 1,
        pcp: 1,
        dcp: 1,
        ep: true,
        enableSharedExpertDp: true,
        totalRanks: 16,
        instanceCount: 1,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 22.5,
        kvGiB: 30.1,
        runtimeGiB: 4.2,
        oomStatus: "fits",
        ppStageBars: [
          {
            stage: 0,
            wGiB: 22.5,
            kvGiB: 30.1,
            anatomy: {
              attn: 3.1,
              dense: 1.8,
              routed: 14.2,
              eplb: 0,
              shared: 0.8,
              embed: 1.6,
              norm: 0.2,
              scale: 0.5,
              nz: 0.3,
              engram: 0,
            },
          },
          {
            stage: 1,
            wGiB: 20.1,
            kvGiB: 32.5,
            anatomy: {
              attn: 3.0,
              dense: 0,
              routed: 14.2,
              eplb: 0,
              shared: 0.8,
              embed: 1.1,
              norm: 0.2,
              scale: 0.5,
              nz: 0.3,
              engram: 0,
            },
          },
        ],
      },
    };
    const encodedCluster = encodeHardwareDeployOverlayV2(clusterV2);
    const clusterParams = new URLSearchParams(`deploy=${encodedCluster}`);
    expect(parseHardwareLevel(clusterParams, false)).toBe("cluster");
    expect(parseHardwareLevel(new URLSearchParams(`level=cluster&deploy=${encodedCluster}`), false)).toBe(
      "cluster",
    );
    // Reject mismatched pd-overview on single-pool overlay
    expect(parseHardwareLevel(new URLSearchParams(`level=pd-overview&deploy=${encodedCluster}`), false)).toBe(
      0,
    );
    const clusterNativeParams = buildHardwareExperienceParams(
      new URLSearchParams(`deploy=${encodedCluster}&rear=1&node=1`),
    );
    expect(clusterNativeParams.get("level")).toBe("cluster");
    expect(clusterNativeParams.get("rear")).toBe("1");
    expect(clusterNativeParams.get("node")).toBe("1");
    expect(clusterNativeParams.get("deploy")).toBe(encodedCluster);

    const pdV2: HardwareDeployOverlayPayloadV2 = {
      v: 2,
      mode: "pd",
      modelKey: "deepseek-v3-mla",
      connector: "MooncakeConnectorV1",
      transferDirection: "d-pull",
      kvHeadMergeRatio: 1,
      singleReqTransferMiB: 256.5,
      pdCrossBlocked: true,
      prefill: {
        cardId: "a3-die64g",
        tp: 4,
        pp: 1,
        dp: 2,
        pcp: 1,
        dcp: 1,
        ep: true,
        totalRanks: 8,
        instanceCount: 2,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 18.4,
        kvGiB: 34.0,
        runtimeGiB: 4.1,
        oomStatus: "fits",
      },
      decode: {
        cardId: "a2-64g",
        tp: 8,
        pp: 2,
        dp: 1,
        pcp: 1,
        dcp: 1,
        ep: true,
        totalRanks: 16,
        instanceCount: 4,
        cardGiB: 64,
        u: 0.92,
        weightGiB: 18.4,
        kvGiB: 36.8,
        runtimeGiB: 3.4,
        oomStatus: "fits",
      },
    };
    const encodedPd = encodeHardwareDeployOverlayV2(pdV2);
    expect(parseHardwareLevel(new URLSearchParams(`deploy=${encodedPd}`), false)).toBe("pd-overview");
    expect(parseHardwareLevel(new URLSearchParams(`level=pd-overview&deploy=${encodedPd}`), false)).toBe(
      "pd-overview",
    );
    expect(parseHardwareLevel(new URLSearchParams(`level=cluster&deploy=${encodedPd}`), false)).toBe(0);
    const pdNativeParams = buildHardwareExperienceParams(
      new URLSearchParams(`deploy=${encodedPd}&pool=decode`),
    );
    expect(pdNativeParams.get("level")).toBe("pd-overview");
    expect(pdNativeParams.get("pool")).toBe("decode");
    expect(pdNativeParams.get("model")).toBe("atlas-800t-a2");
    expect(pdNativeParams.get("deploy")).toBe(encodedPd);
    const pdPrefillParams = buildHardwareExperienceParams(
      new URLSearchParams(`deploy=${encodedPd}&pool=prefill`),
    );
    expect(pdPrefillParams.get("model")).toBe("atlas-800i-a3");
    expect(
      resolveExperienceWikiContextLink({
        kind: "hardware",
        params: new URLSearchParams(`deploy=${encodedPd}`),
      })?.pageId,
    ).toBe("pd-disaggregation");
    expect(resolveExperienceBackTarget(new URLSearchParams(`deploy=${encodedPd}`), null).to).toContain(
      "topology=pd",
    );

    // Verify deploy-protocol.js parses v2 single + PD, builds per-node arcs for Node #1 (R8..R15), and computes rear RoCE exits
    const viewerEnv = {
      parseDeployParam: (raw: string) => parseDeployParam(raw) as Record<string, unknown> | null,
      computeDeployRankShard: (plan: Record<string, unknown>, rankIdx: number, activeNodeIdx?: number) =>
        computeDeployRankShard(plan, rankIdx, activeNodeIdx) as Record<string, unknown>,
      computeDeployArcsForNode: (plan: Record<string, unknown>, nodeStart: number, nodeEnd: number) =>
        computeDeployArcsForNode(plan, nodeStart, nodeEnd) as Array<{
          fromRank: number;
          toRank: number;
          kind: string;
        }>,
      computeRearCrossNodeExits: (
        plan: Record<string, unknown>,
        nodeIdx: number,
        session: Record<string, unknown> | null,
      ) =>
        computeRearCrossNodeExits(plan, nodeIdx, session) as Array<{
          kind: string;
          dir: string;
          label: string;
        }>,
    };

    const parsedClusterJs = viewerEnv.parseDeployParam(encodedCluster);
    expect(parsedClusterJs).not.toBeNull();
    expect(parsedClusterJs?.version).toBe(2);
    expect(parsedClusterJs?.mode).toBe("single");
    const poolJs = parsedClusterJs?.pool as Record<string, unknown>;
    expect(poolJs.nodeCount).toBe(2);
    expect((poolJs.ppStageBars as unknown[]).length).toBe(2);
    const node1Arcs = viewerEnv.computeDeployArcsForNode(poolJs, 8, 16);
    expect(node1Arcs[0]).toEqual({ fromRank: 8, toRank: 9, kind: "tp" });
    expect(node1Arcs[node1Arcs.length - 1]).toEqual({ fromRank: 14, toRank: 15, kind: "tp" });
    const node1Exits = viewerEnv.computeRearCrossNodeExits(poolJs, 1, parsedClusterJs);
    expect(node1Exits.some((x) => x.kind === "pp" && x.label.includes("Node #0"))).toBe(true);
    const r8Shard = viewerEnv.computeDeployRankShard(poolJs, 8, 1);
    expect(String(r8Shard.multiNodeNote)).toContain("3D 舞台当前渲染节点 #1（R8–R15）");
    expect((r8Shard.anatomy as Record<string, number>).routed).toBe(14.2);

    const parsedPdJs = viewerEnv.parseDeployParam(encodedPd);
    expect(parsedPdJs).not.toBeNull();
    expect(parsedPdJs?.version).toBe(2);
    expect(parsedPdJs?.mode).toBe("pd");
    expect(parsedPdJs?.pdCrossBlocked).toBe(true);
    expect(parsedPdJs?.connector).toBe("MooncakeConnectorV1");
    const prefillJs = (parsedPdJs as Record<string, unknown>).prefill as Record<string, unknown>;
    const decodeJs = (parsedPdJs as Record<string, unknown>).decode as Record<string, unknown>;
    expect(prefillJs.targetModel).toBe("atlas-800i-a3");
    expect(decodeJs.targetModel).toBe("atlas-800t-a2");
    const pdExits = viewerEnv.computeRearCrossNodeExits(prefillJs, 0, parsedPdJs);
    expect(pdExits.some((x) => x.kind === "oom" && x.label.includes("跨池阻断"))).toBe(true);

    // MoE EP=off + DP=2 cross-node emits active MoE cross-DP comm exit (not passive DP)
    const moeEpOffDp2: HardwareDeployOverlayPayloadV2 = {
      v: 2,
      mode: "single",
      modelKey: "deepseek-v3-mla",
      pool: {
        cardId: "a2-64g",
        tp: 8,
        pp: 1,
        dp: 2,
        pcp: 1,
        dcp: 1,
        ep: false,
        totalRanks: 16,
        instanceCount: 1,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 20,
        kvGiB: 30,
        runtimeGiB: 4,
        oomStatus: "fits",
      },
    };
    const parsedMoeEpOff = viewerEnv.parseDeployParam(encodeHardwareDeployOverlayV2(moeEpOffDp2));
    const moeExits = viewerEnv.computeRearCrossNodeExits(
      (parsedMoeEpOff as Record<string, unknown>).pool as Record<string, unknown>,
      0,
      parsedMoeEpOff,
    );
    expect(moeExits.some((x) => x.kind === "ep" && x.label.includes("MoE DP"))).toBe(true);
  });

  it("syncQwenStepSearchParams 与 ExperiencePage 原地切步契约：同步 ?step= 且不触发 WebGL 重挂载", () => {
    const base = new URLSearchParams("view=play&variant=30b-a3b&fromPage=moe");
    const step12 = syncQwenStepSearchParams(base, 12);
    expect(step12.get("step")).toBe("12");
    expect(step12.get("variant")).toBe("30b-a3b");
    expect(step12.get("fromPage")).toBe("moe");

    const backToWhole = syncQwenStepSearchParams(step12, null);
    expect(backToWhole.has("step")).toBe(false);
    expect(backToWhole.get("variant")).toBe("30b-a3b");
    expect(syncQwenStepSearchParams(step12, 0).has("step")).toBe(false);
    expect(syncQwenStepSearchParams(step12, 17).has("step")).toBe(false);

    // computeExperienceMountKey stays invariant across step/variant/segment/layer/level changes,
    // and only rotates on view/edition/vendor/deploy-mode/reloadNonce changes
    const qwenPlayKey = computeExperienceMountKey({
      kind: "model",
      edition: "qwen3-8b",
      viewId: "play",
      vendor: "ascend",
      hasHardwareDeploy: false,
      reloadNonce: 0,
    });
    expect(qwenPlayKey).toBe("qwen:play:0");
    expect(
      computeExperienceMountKey({
        kind: "model",
        edition: "qwen3-8b",
        viewId: "play",
        vendor: "ascend",
        hasHardwareDeploy: false,
        reloadNonce: 1,
      }),
    ).toBe("qwen:play:1");
    expect(
      computeExperienceMountKey({
        kind: "model",
        edition: "glm-5-3-flash",
        viewId: "layer",
        vendor: "ascend",
        hasHardwareDeploy: false,
        reloadNonce: 0,
      }),
    ).toBe("glm:layer:0");
    expect(
      computeExperienceMountKey({
        kind: "hardware",
        edition: "qwen3-8b",
        viewId: "hardware",
        vendor: "ascend",
        hasHardwareDeploy: true,
        reloadNonce: 0,
      }),
    ).toBe("hardware:ascend:deploy:0");
    expect(
      computeExperienceMountKey({
        kind: "hardware",
        edition: "qwen3-8b",
        viewId: "hardware",
        vendor: "nvidia",
        hasHardwareDeploy: false,
        reloadNonce: 0,
      }),
    ).toBe("hardware:nvidia:browse:0");

    // ExperiencePage SSR renders native mount host (.experience-frame) with zero <iframe> tags
    for (const [entry, kind] of [
      ["/model", "model"],
      ["/hardware", "hardware"],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(MemoryRouter, { initialEntries: [entry] }, createElement(ExperiencePage, { kind })),
      );
      expect(html, entry).not.toMatch(/<iframe\b/i);
      expect(html, entry).toContain("experience-frame");
    }
  });

  it("P2-7: 携带遗留 studio=local=1 标记与有效异构 PD deploy 时不覆盖无损返回链接，保留双池参数、rank 与 fromPage", () => {
    const asymmetricPd: HardwareDeployOverlayPayloadV2 = {
      v: 2,
      mode: "pd",
      modelKey: "qwen3-30b-a3b",
      connector: "MooncakeConnectorV1",
      prefill: {
        cardId: "a3-die64g",
        tp: 4,
        pp: 1,
        dp: 1,
        pcp: 1,
        dcp: 1,
        ep: true,
        totalRanks: 4,
        instanceCount: 1,
        cardGiB: 64,
        u: 0.9,
        weightGiB: 15,
        kvGiB: 36,
        runtimeGiB: 4,
        oomStatus: "fits",
        maxModelLen: 8192,
        maxNumBatchedTokens: 4096,
        maxNumSeqs: 32,
      },
      decode: {
        cardId: "a3-die64g",
        tp: 8,
        pp: 1,
        dp: 1,
        pcp: 1,
        dcp: 1,
        ep: true,
        totalRanks: 8,
        instanceCount: 2,
        cardGiB: 64,
        u: 0.92,
        weightGiB: 8,
        kvGiB: 45,
        runtimeGiB: 4,
        oomStatus: "fits",
        maxModelLen: 8192,
        maxNumBatchedTokens: 2048,
        maxNumSeqs: 128,
      },
      calc: {
        weightPrecision: "w8a8_dynamic",
        maxModelLen: 8192,
      },
    };
    const encoded = encodeHardwareDeployOverlayV2(asymmetricPd);
    const params = new URLSearchParams({
      deploy: encoded,
      studio: "local=1",
      rank: "7",
      fromPage: "pd-disaggregation",
      fromAnchor: "pool-sizing",
    });

    const back = resolveExperienceBackTarget(params, null);
    expect(back.label).toBe("返回推理工作台");
    expect(back.to).not.toBe("/tools?local=1");
    expect(back.secondary?.to).toBe("/wiki/pd-disaggregation#pool-sizing");

    const returned = new URLSearchParams(back.to.slice("/tools?".length));
    expect(returned.get("topology")).toBe("pd");
    expect(returned.get("preset")).toBe("qwen3-30b-a3b");
    expect(returned.get("pCount")).toBe("1");
    expect(returned.get("dCount")).toBe("2");
    expect(returned.get("tp")).toBe("4");
    expect(returned.get("d.tp")).toBe("8");
    expect(returned.get("d.maxSeqs")).toBe("128");
    expect(returned.get("rank")).toBe("7");
    expect(returned.get("fromPage")).toBe("pd-disaggregation");
    expect(returned.get("fromAnchor")).toBe("pool-sizing");

    // Real non-local studio params still take precedence when present
    const richStudioParams = new URLSearchParams({
      deploy: encoded,
      studio: "wb.v=25&preset=qwen3-30b-a3b&wb.side=B",
      rank: "5",
    });
    const richBack = resolveExperienceBackTarget(richStudioParams, null);
    const richQuery = new URLSearchParams(richBack.to.slice("/tools?".length));
    expect(richQuery.get("wb.v")).toBe("25");
    expect(richQuery.get("preset")).toBe("qwen3-30b-a3b");
    expect(richQuery.get("wb.side")).toBe("B");
    expect(richQuery.get("rank")).toBe("5");
  });

  it("#30 P2-2: GLM-5.3-Flash preserves MTP layer=45 in buildModelExperienceParams and buildModelTabTo", () => {
    const expParams = buildModelExperienceParams({
      edition: "glm-5-3-flash",
      variant: "8b",
      viewId: "layer",
      layer: "45",
    });
    expect(expParams.get("layer")).toBe("45");

    const tabHref = buildModelTabTo({
      base: "/model",
      viewId: "layer",
      edition: "glm-5-3-flash",
      params: new URLSearchParams("model=glm-5-3-flash&view=layer&layer=45"),
    });
    expect(tabHref).toContain("layer=45");
  });
});
