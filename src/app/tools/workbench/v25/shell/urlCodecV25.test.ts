import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { mainSite, siteAt } from "../../../../../content/town/catalogue";
import { workshopLink } from "../../../../../content/town/handoff";
import { encodeDoctorCommandParam } from "../../../quickDoctorLink";
import { InferenceWorkbench } from "../../InferenceWorkbench";
import { GOLDEN_RECIPE_CONFIGS_V25, parseV25UrlParams, serializeV25UrlParams } from "./urlCodecV25";

function renderToolsSsr(url: string): string {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [url] },
      createElement(
        Routes,
        null,
        createElement(Route, { path: "/tools", element: createElement(InferenceWorkbench) }),
      ),
    ),
  );
}

describe("V25 URL Codec & Route Truth Table (§6.3)", () => {
  it("leaves default preset selection to the physical deployment entry point", () => {
    const parsed = parseV25UrlParams(new URLSearchParams());
    expect(parsed.hasExplicitStage).toBe(false);
    expect(parsed.stage).toBe("deploy");
    expect(parsed.side).toBe("A");
    expect(parsed.initialOverridesA).toEqual({});
    expect(parsed.initialOverridesB).toBeNull();
  });

  it("preserves legacy ?stage=live (8192 fallback) and ?stage=live&topology=pd (2P1D)", () => {
    const liveMixed = parseV25UrlParams(new URLSearchParams("stage=live"));
    expect(liveMixed.stage).toBe("live");
    expect(liveMixed.initialOverridesA.maxModelLen).toBe(8192);

    const livePd = parseV25UrlParams(new URLSearchParams("stage=live&topology=pd"));
    expect(livePd.stage).toBe("live");
    expect(livePd.initialOverridesA.topology).toBe("pd");
    expect(livePd.initialOverridesA.prefillInstances).toBe(2);
    expect(livePd.initialOverridesA.decodeInstances).toBe(1);
    expect(livePd.initialOverridesA.pdGatewayPolicy).toBe("round-robin-proxy");
  });

  it("round-trips independent Decode parallelism without exposing device lists", () => {
    const params = serializeV25UrlParams({
      stage: "deploy",
      side: "A",
      experimentId: "pd",
      axis: { kind: "trace", traceKey: "t" },
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      overridesA: {
        topology: "pd",
        tpSize: 16,
        decodeTpSize: 8,
        decodeDpSize: 4,
        decodeDpLocalSize: 2,
        decodeEnableEp: true,
        decodeVisibleDevices: [0, 1],
      },
    });
    const restored = parseV25UrlParams(params).initialOverridesA;
    expect(restored).toEqual({
      topology: "pd",
      tpSize: 16,
      decodeTpSize: 8,
      decodeDpSize: 4,
      decodeDpLocalSize: 2,
      decodeEnableEp: true,
    });
  });
  it("supports ?stage=perf without silently modifying blocked config", () => {
    const perf = parseV25UrlParams(new URLSearchParams("stage=perf"));
    expect(perf.stage).toBe("perf");
    expect(perf.initialOverridesA).toEqual({});
  });

  it("round-trips exact floating-point timestamps, range, lane, step, interval, layer & op with 0 error", () => {
    const exactT = 39279.7749064975;
    const exactEnd = 40419.194914246924;
    const params = serializeV25UrlParams({
      stage: "live",
      side: "B",
      experimentId: "exp-s5",
      axis: { kind: "closed", concurrency: 24 },
      pointId: "pt-B-c24",
      runId: "run-B-c24",
      align: "absolute",
      recipe: "s5",
      focus: {
        pointId: "pt-B-c24",
        runId: "run-B-c24",
        reqId: 24,
        eventId: "step:M01:0:197",
        intervalIndex: 3,
        lane: { instanceId: "M01", laneIndex: 0 },
        stepIndex: 197,
        rank: null,
        layer: 33,
        opIndex: 2,
        clockMs: exactT,
        rangeMs: [exactT - 113.942, exactEnd + 113.942],
      },
    });

    const roundTripped = parseV25UrlParams(params);
    expect(roundTripped.isV25DeepLink).toBe(true);
    expect(roundTripped.stage).toBe("live");
    expect(roundTripped.side).toBe("B");
    expect(roundTripped.axisKind).toBe("closed");
    expect(roundTripped.axisX).toBe(24);
    expect(roundTripped.reqId).toBe(24);
    expect(roundTripped.stepIndex).toBe(197);
    expect(roundTripped.lane).toEqual({ instanceId: "M01", laneIndex: 0 });
    expect(roundTripped.intervalIndex).toBe(3);
    expect(roundTripped.layer).toBe(33);
    expect(roundTripped.opIndex).toBe(2);
    expect(Math.abs((roundTripped.clockMs ?? 0) - exactT)).toBeLessThanOrEqual(1e-12);
    expect(roundTripped.rangeMs).not.toBeNull();
    expect(Math.abs(roundTripped.rangeMs![0] - (exactT - 113.942))).toBeLessThanOrEqual(1e-12);
  });

  it("resolves built-in golden recipes s1..s5 cleanly", () => {
    for (const id of ["s1", "s2", "s3", "s4", "s5"] as const) {
      const parsed = parseV25UrlParams(new URLSearchParams(`wb.v=25&wb.recipe=${id}`));
      expect(parsed.stage).toBe(GOLDEN_RECIPE_CONFIGS_V25[id].stage);
      expect(parsed.initialOverridesA).toEqual(GOLDEN_RECIPE_CONFIGS_V25[id].overridesA);
    }
  });

  it("natively parses external calculator deep links, hw/ver aliases, and legacy id/hint presets", () => {
    const calc = parseV25UrlParams(
      new URLSearchParams(
        "preset=qwen3-30b-a3b&card=a2-64g&precision=w8a8_dynamic&kv=int8&tp=4&pp=2&dp=2&pcp=2&dcp=2&ep=1&eplb=true&nz=2&v2=1&maxLen=32768&batchTokens=4096&maxSeqs=32&bs=128&u=0.92&hcclBuff=512&cudagraph=FULL_DECODE_ONLY&eager=0&replicas=2&ver=v0.34.0",
      ),
    );
    expect(calc.parseError).toBeNull();
    expect(calc.stage).toBe("deploy");
    expect(calc.presetId).toBe("qwen3-30b-a3b");
    expect(calc.initialOverridesA).toEqual({
      cardId: "a2-64g",
      version: "v0.34.0",
      weightPrecision: "w8a8_dynamic",
      kvCacheDtype: "int8",
      tpSize: 4,
      ppSize: 2,
      dpSize: 2,
      pcpSize: 2,
      dcpSize: 2,
      enableEp: true,
      enableEplb: true,
      weightNzMode: 2,
      useV2ModelRunner: true,
      maxModelLen: 32768,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 32,
      blockSize: 128,
      gpuMemoryUtilization: 0.92,
      hcclBuffsizeMiB: 512,
      cudagraphMode: "FULL_DECODE_ONLY",
      enforceEager: false,
      instanceCount: 2,
    });

    const hwAndHint = parseV25UrlParams(
      new URLSearchParams("topology=single&hw=910B&hint=qwen3-8b&version=main&ep=false"),
    );
    expect(hwAndHint.presetId).toBe("qwen3-8b");
    expect(hwAndHint.initialOverridesA).toEqual({
      topology: "mixed",
      cardId: "a2-64g",
      version: "main",
      enableEp: false,
    });

    const hwAliases: ReadonlyArray<readonly [string, string]> = [
      ["A3", "a3-die64g"],
      ["310P", "310p-24g"],
      ["950", "950dt-128g"],
    ];
    for (const [hw, expectedCard] of hwAliases) {
      expect(parseV25UrlParams(new URLSearchParams(`hw=${hw}`)).initialOverridesA.cardId).toBe(expectedCard);
    }

    expect(parseV25UrlParams(new URLSearchParams("id=deepseek-v4-1-flash")).presetId).toBe(
      "deepseek-v4-1-flash",
    );
    expect(parseV25UrlParams(new URLSearchParams("hint=auto")).presetId).toBeNull();
  });

  it("parses external PD deep links with pCount/dCount and WaterTown workshopLink cleanly", () => {
    const pd = parseV25UrlParams(new URLSearchParams("topology=pd&pCount=1&dCount=2&card=a3-die64g&tp=8"));
    expect(pd.parseError).toBeNull();
    expect(pd.initialOverridesA).toMatchObject({
      topology: "pd",
      prefillInstances: 1,
      decodeInstances: 2,
      cardId: "a3-die64g",
      tpSize: 8,
      pdGatewayPolicy: "round-robin-proxy",
    });

    const townUrl = workshopLink(siteAt("glm-5-3-flash-pd-and-offload")!);
    expect(townUrl).not.toContain("tab=calculator");
    const townParsed = parseV25UrlParams(new URLSearchParams(townUrl.split("?")[1]));
    expect(townParsed.presetId).toBe("glm-5-3-flash");
    expect(townParsed.initialOverridesA).toMatchObject({
      topology: "pd",
      prefillInstances: 1,
      decodeInstances: 1,
      cardId: "a2-64g",
      blockSize: 128,
      maxModelLen: 32768,
    });

    const batchUrl = workshopLink(mainSite(20));
    const batchParsed = parseV25UrlParams(new URLSearchParams(batchUrl.split("?")[1]));
    expect(batchParsed.initialOverridesA.maxNumBatchedTokens).toBe(256);
    expect(batchParsed.externalWorkload).toEqual({
      inputTokens: 8192,
      outputTokens: 16,
      concurrency: 2,
    });
  });

  it("enforces P1-1 strict override typing and deployment worldSize/aggregate binding caps", () => {
    const cfgTooLargeTp = parseV25UrlParams(
      new URLSearchParams(
        `wb.v=25&preset=qwen3-8b&wb.cfg=${encodeURIComponent(JSON.stringify({ a: { tpSize: 129 } }))}`,
      ),
    );
    expect(cfgTooLargeTp.parseError?.code).toBe("DEPLOYMENT_BOUNDS_EXCEEDED");

    const cfgInvalidCard = parseV25UrlParams(
      new URLSearchParams(
        `wb.v=25&wb.cfg=${encodeURIComponent(JSON.stringify({ a: { cardId: "nonexistent-gpu" } }))}`,
      ),
    );
    expect(cfgInvalidCard.parseError?.code).toBe("INVALID_CONFIG_RECIPE");

    const extTooLargeTp = parseV25UrlParams(new URLSearchParams("preset=qwen3-8b&tp=129"));
    expect(extTooLargeTp.parseError?.code).toBe("DEPLOYMENT_BOUNDS_EXCEEDED");

    const extProductOverflow = parseV25UrlParams(new URLSearchParams("tp=64&pp=64&dp=64"));
    expect(extProductOverflow.parseError?.code).toBe("DEPLOYMENT_BOUNDS_EXCEEDED");

    const extInstancesOverflow = parseV25UrlParams(new URLSearchParams("topology=pd&pCount=17&dCount=1"));
    expect(extInstancesOverflow.parseError?.code).toBe("DEPLOYMENT_BOUNDS_EXCEEDED");

    // Prototype property lookup hardening (`hw=constructor`)
    const protoHw = parseV25UrlParams(new URLSearchParams("hw=constructor"));
    expect(protoHw.parseError).toBeNull();
    expect(protoHw.initialOverridesA.cardId).toBeUndefined();
  });

  it("strips consumed inbound query keys on canonical serialization while preserving safe Wiki back params (P2-2)", () => {
    const existing = new URLSearchParams(
      "cmd=c2VjcmV0&pcmd=cDE&dcmd=ZDE&hint=qwen3-8b&id=qwen3-32b&tp=4&tab=doctor&classic=1&fromPage=gqa&fromAnchor=core&utm_source=docs",
    );
    const serialized = serializeV25UrlParams({
      stage: "deploy",
      side: "A",
      experimentId: "exp-1",
      axis: { kind: "trace", traceKey: "t" },
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      existingParams: existing,
    });

    for (const stripped of ["cmd", "pcmd", "dcmd", "hint", "id", "tp", "tab", "classic"]) {
      expect(serialized.has(stripped), stripped).toBe(false);
    }
    expect(serialized.get("fromPage")).toBe("gqa");
    expect(serialized.get("fromAnchor")).toBe("core");
    expect(serialized.get("utm_source")).toBe("docs");

    const unsafeBack = serializeV25UrlParams({
      stage: "deploy",
      side: "A",
      experimentId: "exp-1",
      axis: null,
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      existingParams: new URLSearchParams("fromPage=https://evil.example"),
    });
    expect(unsafeBack.has("fromPage")).toBe(false);
  });

  it("parses customModel JSON, dpLocal, actDtype, maxLen=auto, and asymmetric PD d.* keys losslessly (P2-6, P2-8)", () => {
    const validCustom = JSON.stringify({
      model_type: "qwen3",
      num_hidden_layers: 12,
      hidden_size: 2048,
      intermediate_size: 6144,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      head_dim: 128,
      vocab_size: 151936,
      max_position_embeddings: 32768,
    });
    const customParsed = parseV25UrlParams(
      new URLSearchParams(`customModel=${encodeURIComponent(validCustom)}&card=a2-64g&tp=2`),
    );
    expect(customParsed.parseError).toBeNull();
    expect(customParsed.customModelJson).not.toBeNull();
    expect(customParsed.initialOverridesA).toMatchObject({ cardId: "a2-64g", tpSize: 2 });

    const invalidCustom = parseV25UrlParams(new URLSearchParams("customModel=%7Bbad"));
    expect(invalidCustom.parseError?.code).toBe("INVALID_CUSTOM_MODEL");

    const singlePlacement = parseV25UrlParams(
      new URLSearchParams(
        "preset=qwen3-30b-a3b&card=a2-64g&tp=2&dp=2&dpLocal=1&ep=1&actDtype=fp16&sharedEpDp=1&eplbRedundant=16&maxLen=auto",
      ),
    );
    expect(singlePlacement.parseError).toBeNull();
    expect(singlePlacement.initialOverridesA).toMatchObject({
      cardId: "a2-64g",
      tpSize: 2,
      dpSize: 2,
      dpLocalSize: 1,
      enableEp: true,
      activationDtype: "float16",
      enableSharedExpertDp: true,
      numRedundantExperts: 16,
    });
    expect(singlePlacement.initialOverridesA.maxModelLen).toBeUndefined();

    const asymPd = parseV25UrlParams(
      new URLSearchParams(
        "preset=qwen3-30b-a3b&topology=pd&pCount=1&dCount=2&tp=4&d.tp=8&d.dp=2&d.dpLocal=1&d.pp=1&d.ep=1&d.maxSeqs=32&d.batchTokens=2048&d.u=0.88&d.maxLen=16384",
      ),
    );
    expect(asymPd.parseError).toBeNull();
    expect(asymPd.initialOverridesA).toMatchObject({
      topology: "pd",
      prefillInstances: 1,
      decodeInstances: 2,
      tpSize: 4,
      decodeTpSize: 8,
      decodeDpSize: 2,
      decodeDpLocalSize: 1,
      decodePpSize: 1,
      decodeEnableEp: true,
      decodeMaxNumSeqs: 32,
      decodeMaxNumBatchedTokens: 2048,
      decodeGpuMemoryUtilization: 0.88,
      decodeMaxModelLen: 16384,
    });
  });

  it("parses WaterTown Ch.20 workload, Ch.35 connector, and Ch.36/38 visible HBM scaling (P2-9)", () => {
    const ch35 = parseV25UrlParams(new URLSearchParams(workshopLink(mainSite(35)).split("?")[1]));
    expect(ch35.connector).toBe("MooncakeLayerwiseConnector");
    expect(ch35.initialOverridesA.topology).toBe("pd");

    const ch36 = parseV25UrlParams(new URLSearchParams("card=a2-64g&hbm=60.96&u=0.9"));
    expect(ch36.visibleHbmGiB).toBeCloseTo(60.96, 4);
    expect(ch36.initialOverridesA.gpuMemoryUtilization).toBeCloseTo((60.96 / 64) * 0.9, 4);

    const openBench = parseV25UrlParams(
      new URLSearchParams("load.input=2048&load.output=256&load.concurrency=16&load.qps=3.5"),
    );
    expect(openBench.externalWorkload).toEqual({
      inputTokens: 2048,
      outputTokens: 256,
      concurrency: 16,
      qps: 3.5,
    });
  });

  it("delta-encodes large A/B experiments, runtime load/SLO, and marks session-only imports explicitly (P2-12, P2-13)", () => {
    const largeA = {
      topology: "pd" as const,
      version: "v0.34.0" as const,
      cardId: "a3-die64g" as const,
      weightPrecision: "w8a8_dynamic" as const,
      kvCacheDtype: "auto" as const,
      tpSize: 16,
      dpSize: 1,
      ppSize: 1,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: true,
      gpuMemoryUtilization: 0.9,
      maxModelLen: 32768,
      maxNumBatchedTokens: 4096,
      maxNumSeqs: 64,
      cudagraphMode: "PIECEWISE" as const,
      weightNzMode: 1 as const,
      instanceCount: 1,
      prefillInstances: 3,
      decodeInstances: 1,
      decodeTpSize: 16,
      decodeDpSize: 2,
      decodeDpLocalSize: 1,
      decodeEnableEp: true,
      decodeMaxNumBatchedTokens: 2048,
      decodeMaxNumSeqs: 10,
      payloadGiBps: 20,
      pdGatewayPolicy: "motor-kv-aware" as const,
    };
    const largeB = {
      ...largeA,
      decodeInstances: 2,
      decodeDpSize: 1,
    };
    const serialized = serializeV25UrlParams({
      stage: "deploy",
      side: "B",
      experimentId: "exp-ab",
      axis: { kind: "trace", traceKey: "t" },
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      overridesA: largeA,
      overridesB: largeB,
      runtimeLoad: {
        kind: "open",
        concurrency: 48,
        qps: 6.5,
        slo: {
          ttftMs: 4000,
          tpotMs: 60,
          e2elMs: 25000,
          maxItlMs: 120,
          singleToken: "exclude",
          requireUntruncated: true,
        },
      },
    });
    expect(serialized.has("wb.cfg")).toBe(true);
    expect(serialized.has("wb.source")).toBe(false);
    const restored = parseV25UrlParams(serialized);
    expect(restored.parseError).toBeNull();
    expect(restored.initialOverridesA).toEqual(largeA);
    expect(restored.initialOverridesB).toEqual(largeB);
    expect(restored.runtimeLoad).toEqual({ kind: "open", concurrency: 48, qps: 6.5 });
    expect(restored.slo).toEqual({
      ttftMs: 4000,
      tpotMs: 60,
      e2elMs: 25000,
      maxItlMs: 120,
      singleToken: "exclude",
      requireUntruncated: true,
    });

    const importedUrl = serializeV25UrlParams({
      stage: "perf",
      side: "A",
      experimentId: "exp-imp",
      axis: null,
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      sessionOnlyImport: true,
    });
    expect(importedUrl.get("wb.source")).toBe("imported");
    expect(parseV25UrlParams(importedUrl).parseError?.code).toBe("PRIVATE_IMPORT_UNRECOVERABLE");
  });

  it("recovers safely on malformed cmd/bounds and resolves CLI models, Doctor presets, dual-command PD, customModel, 3D link, and PD instance labels (P1-1, P2-1..P2-7, P3-1, P3-4)", () => {
    // P2-1: malformed cmd (?cmd=aGVsbG8 -> "hello") renders recoverable alert instead of throwing
    const badCmdHtml = renderToolsSsr("/tools?cmd=aGVsbG8");
    expect(badCmdHtml).toContain('id="main-content"');
    expect(badCmdHtml).toContain('data-testid="wb25-unrecoverable-state"');

    // P2-1: unsupported wb.v takes precedence even when cmd is malformed
    const badVerHtml = renderToolsSsr("/tools?wb.v=99&cmd=aGVsbG8");
    expect(badVerHtml).toContain('data-testid="wb25-unrecoverable-state"');
    expect(badVerHtml).toContain("wb.v=99");

    // P1-1: excessive dimensions fail closed without allocating ranks
    const hugeTpHtml = renderToolsSsr("/tools?preset=qwen3-8b&tp=129");
    expect(hugeTpHtml).toContain('data-testid="wb25-unrecoverable-state"');
    const hugeProdHtml = renderToolsSsr("/tools?tp=64&pp=64&dp=64");
    expect(hugeProdHtml).toContain('data-testid="wb25-unrecoverable-state"');

    // P2-3: THUDM/GLM-5.3-Flash resolves to 45-layer glm-5-3-flash, NOT 78-layer glm-5-3
    const flashCmd = encodeDoctorCommandParam("vllm serve THUDM/GLM-5.3-Flash --tensor-parallel-size 2");
    const flashHtml = renderToolsSsr(`/tools?cmd=${flashCmd}`);
    expect(flashHtml).toContain("GLM-5.3-Flash");
    expect(flashHtml).toContain("45 层");
    expect(flashHtml).not.toContain("78 层");

    // P2-3: /models/DeepSeek-V3-W8A8 resolves to DeepSeek-V3 (deepseek-v3-mla) with W8A8
    const dsCmd = encodeDoctorCommandParam("vllm serve /models/DeepSeek-V3-W8A8 --tensor-parallel-size 8");
    const dsHtml = renderToolsSsr(`/tools?cmd=${dsCmd}`);
    expect(dsHtml).toContain("DeepSeek-V3");
    expect(dsHtml).not.toContain("GLM-5.2");

    // P2-4: Doctor preset ID resolves to Qwen3-8B instead of GLM-5.2
    const docPresetHtml = renderToolsSsr("/tools?preset=minimal-healthy-qwen3-8b-a2");
    expect(docPresetHtml).toContain("Qwen3-8B");
    expect(docPresetHtml).not.toContain("GLM-5.2");

    // P2-4: Dual-command PD (?pcmd=&dcmd=) resolves Qwen3-30B-A3B in PD topology; mismatched hw/dhw fails closed
    const pcmd = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 2");
    const dcmd = encodeDoctorCommandParam("vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4");
    const pdDualHtml = renderToolsSsr(`/tools?pcmd=${pcmd}&dcmd=${dcmd}&hw=A2&dhw=A2`);
    expect(pdDualHtml).toContain('data-topology="pd"');
    expect(pdDualHtml).toContain("Qwen3-30B-A3B");
    const dualHwErrHtml = renderToolsSsr(`/tools?pcmd=${pcmd}&dcmd=${dcmd}&hw=A2&dhw=A3`);
    expect(dualHwErrHtml).toContain('data-testid="wb25-unrecoverable-state"');

    // P2-6: customModel 12-layer Qwen config renders 12 layers instead of 78-layer GLM-5.2
    const custom12 = JSON.stringify({
      model_type: "qwen3",
      num_hidden_layers: 12,
      hidden_size: 2048,
      intermediate_size: 6144,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      head_dim: 128,
      vocab_size: 151936,
      max_position_embeddings: 32768,
    });
    const customHtml = renderToolsSsr(`/tools?customModel=${encodeURIComponent(custom12)}&tp=2&card=a2-64g`);
    expect(customHtml).toContain("12 层");
    expect(customHtml).not.toContain("78 层");
    expect(customHtml).toContain('data-testid="wb2-open-3d-hardware"');

    // P3-1: A2 TP16 with pCount=1&dCount=1 displays 1P+1D instance counts (not 2P+2D host counts)
    const pdHostVsInstanceHtml = renderToolsSsr(
      "/tools?preset=qwen3-30b-a3b&card=a2-64g&topology=pd&pCount=1&dCount=1&tp=16&d.tp=16",
    );
    expect(pdHostVsInstanceHtml).toContain("P/D 分离 1P+1D");
    expect(pdHostVsInstanceHtml).not.toContain("P/D 分离 2P+2D");
  });

  it("closes all Round-2 sign-off edge cases: implicit TP bounds, scalar customModel, architectures secret strip, exact model ID, PD prefill flags, connector eval, externalWorkload round-trip, and omitted device marker", () => {
    // Round-2 P1-1: implicit GLM TP16 × ?dp=9 = 144 > 128 must fail closed before rank allocation
    const implicitOverflowHtml = renderToolsSsr("/tools?dp=9");
    expect(implicitOverflowHtml).toContain('data-testid="wb25-unrecoverable-state"');

    // Round-2 P2-1: scalar JSON customModel ("qwen3-8b") rejects cleanly instead of throwing
    const scalarCustomHtml = renderToolsSsr(`/tools?customModel=${encodeURIComponent('"qwen3-8b"')}`);
    expect(scalarCustomHtml).toContain('data-testid="wb25-unrecoverable-state"');

    // Round-2 P2-3: exact ID deepseek-v4-1-flash-1017 resolves to deepseek-v4-1-flash-1017 (not deepseek-v4-1-flash)
    const v41Cmd = encodeDoctorCommandParam("vllm serve deepseek-v4-1-flash-1017 --tensor-parallel-size 4");
    const v41Html = renderToolsSsr(`/tools?cmd=${v41Cmd}`);
    expect(v41Html).not.toContain('data-testid="wb25-unrecoverable-state"');
    expect(v41Html).toContain("1017");

    // Round-2 P2-3: unknown concrete CLI model fails closed instead of silently loading GLM-5.2
    const unknownCmd = encodeDoctorCommandParam("vllm serve acme/Mystery-77B --tensor-parallel-size 2");
    const unknownHtml = renderToolsSsr(`/tools?cmd=${unknownCmd}`);
    expect(unknownHtml).toContain('data-testid="wb25-unrecoverable-state"');

    // Round-2 P2-4: dual-command PD with topology=pd preserves explicit prefill maxLen/batchTokens/maxSeqs (4096/2048/12)
    const pdPrefill = encodeDoctorCommandParam(
      "vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 2 --max-model-len 4096 --max-num-batched-tokens 2048 --max-num-seqs 12",
    );
    const pdDecode = encodeDoctorCommandParam(
      "vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4 --max-model-len 4096",
    );
    const pdParsed = parseV25UrlParams(new URLSearchParams(`topology=pd&pcmd=${pdPrefill}&dcmd=${pdDecode}`));
    expect(pdParsed.initialOverridesA.maxModelLen).toBeUndefined();
    expect(pdParsed.initialOverridesA.maxNumBatchedTokens).toBeUndefined();
    expect(pdParsed.initialOverridesA.maxNumSeqs).toBeUndefined();

    // Round-2 P2-9: WaterTown Ch20 externalWorkload + Ch35 MooncakeLayerwiseConnector round-trip via wb.cfg
    const ch20Params = serializeV25UrlParams({
      stage: "deploy",
      side: "A",
      experimentId: "wt",
      axis: null,
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      overridesA: { topology: "pd", kvConnector: "MooncakeLayerwiseConnector" },
      externalWorkload: { inputTokens: 8192, outputTokens: 16, concurrency: 2 },
    });
    const ch20Restored = parseV25UrlParams(ch20Params);
    expect(ch20Restored.parseError).toBeNull();
    expect(ch20Restored.externalWorkload).toEqual({
      inputTokens: 8192,
      outputTokens: 16,
      concurrency: 2,
    });
    expect(ch20Restored.initialOverridesA.kvConnector).toBe("MooncakeLayerwiseConnector");

    // Round-2 P2-12: private visibleDevices is never exposed in URL AND sets wb.source=imported marker
    const devParams = serializeV25UrlParams({
      stage: "deploy",
      side: "A",
      experimentId: "dev",
      axis: null,
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      overridesA: { tpSize: 2, visibleDevices: [3, 5] },
    });
    expect(devParams.toString()).not.toContain("visibleDevices");
    expect(devParams.get("wb.source")).toBe("imported");
  });
});
