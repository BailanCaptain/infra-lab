import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM JS module without .d.ts
import * as deployProtocol from "../../../experiences/hardware/deploy-protocol.js";

const { normalizeDeployWireVersion, parseDeployParam } = deployProtocol;

import { workbenchEvalInputSchema } from "../../../packages/mcp/src/workbench-schema";
import {
  runDeployToolEvidenceWithProvenance,
  runDeterministicToolEvidenceWithProvenance,
  verifyToolEvidence,
} from "../../../server/tool-evidence";
import { getCatalogModel } from "../../sim/modelspec/catalog";
import { sanitizeVersionFieldValue } from "../../sim/pareto/a3/experimentFieldRegistry";
import { restoreExperiment } from "../../sim/pareto/a3/workbenchExperiment";
import { defaultRuntimeLoad } from "../../sim/pareto/a3/workbenchSnapshots";
import { resolveCatalogDeployPlan } from "../model/catalogPlanLite";
import { parseHardwareDeployOverlay } from "../model/hardwareDeployOverlay";
import { parseChatAnalysisPayload, resolveChatAnalysisExecutionVersion } from "../wiki/chat-history-runtime";
import { parseV25UrlParams } from "./workbench/v25/shell/urlCodecV25";
import {
  parseCalculatorQueryParams,
  parseDoctorQueryParams,
  resolveCalculatorQueryVersionProvenance,
  resolveDoctorQueryVersionProvenance,
} from "./workbenchHandoff";

const TWO_VER_WINDOW = ["v0.34.0", "main"] as const;

describe("Wave 1 9-ingress legacy version compatibility & P0-A provenance", () => {
  it.each(["v0.30.0", "v0.32.0rc"])(
    "redirects %s by default with the requested version for the banner",
    (version) => {
      for (const key of ["ver", "version"]) {
        const parsed = parseV25UrlParams(new URLSearchParams({ [key]: version }));
        expect(parsed.initialOverridesA.version).toBe("v0.34.0");
        expect(parsed.versionProvenanceA).toEqual({
          requestedVersion: version,
          effectiveVersion: "v0.34.0",
          versionSource: "legacy-redirect",
          wasLegacyRedirect: true,
        });
        expect(parsed.notice).toContain(version);
      }
    },
  );

  it("1. urlCodecV25: normalizes plain ?version=/?ver= and serialized wb.cfg.{a,b,bd}.version with independent A/B provenance", () => {
    const plain = parseV25UrlParams(new URLSearchParams("version=v0.30.0&tp=4"), {
      activeWindow: TWO_VER_WINDOW,
    });
    expect(plain.parseError).toBeNull();
    expect(plain.initialOverridesA.version).toBe("v0.34.0");
    expect(plain.versionProvenanceA).toEqual({
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });
    expect(plain.notice).toContain("v0.30.0");

    // Independent A/B provenance on serialized wb.cfg.a + wb.cfg.bd
    const cfg = JSON.stringify({
      a: { version: "v0.30.0", tpSize: 4 },
      bd: { version: "v0.32.0rc", tpSize: 8 },
    });
    const parsedCfg = parseV25UrlParams(new URLSearchParams(`wb.v=25&wb.cfg=${encodeURIComponent(cfg)}`), {
      activeWindow: TWO_VER_WINDOW,
    });
    expect(parsedCfg.parseError).toBeNull();
    expect(parsedCfg.initialOverridesA.version).toBe("v0.34.0");
    expect(parsedCfg.initialOverridesB?.version).toBe("v0.34.0");
    expect(parsedCfg.versionProvenanceA?.requestedVersion).toBe("v0.30.0");
    expect(parsedCfg.versionProvenanceA?.wasLegacyRedirect).toBe(true);
    expect(parsedCfg.versionProvenanceB?.requestedVersion).toBe("v0.32.0rc");
    expect(parsedCfg.versionProvenanceB?.wasLegacyRedirect).toBe(true);
    expect(parsedCfg.notice).toContain("方案 A");
    expect(parsedCfg.notice).toContain("方案 B");

    // Reject genuinely unknown version in wb.cfg
    const badCfg = JSON.stringify({ a: { version: "v9.99.0" } });
    const badParsed = parseV25UrlParams(new URLSearchParams(`wb.v=25&wb.cfg=${encodeURIComponent(badCfg)}`), {
      activeWindow: TWO_VER_WINDOW,
    });
    expect(badParsed.parseError?.code).toBe("INVALID_CONFIG_RECIPE");
  });

  it("2 & 3. experimentFieldRegistry + workbenchExperiment restoreExperiment redirect legacy versions & emit provenance", () => {
    const fieldRes = sanitizeVersionFieldValue("v0.30.0", {
      source: "url",
      activeWindow: TWO_VER_WINDOW,
    });
    expect(fieldRes.ok).toBe(true);
    if (fieldRes.ok) {
      expect(fieldRes.value).toBe("v0.34.0");
      expect(fieldRes.provenance.wasLegacyRedirect).toBe(true);
    }

    const restored = restoreExperiment(
      {
        format: "infra-lab/workbench-v2@1",
        model: { presetId: "qwen3-8b" },
        load: defaultRuntimeLoad("mixed"),
        overrides: {
          topology: "mixed",
          version: "v0.30.0",
          cardId: "a3-die64g",
          weightPrecision: "bf16",
          kvCacheDtype: "auto",
          tpSize: 1,
          dpSize: 1,
          ppSize: 1,
          pcpSize: 1,
          dcpSize: 1,
          enableEp: false,
          gpuMemoryUtilization: 0.9,
          maxModelLen: 8192,
          maxNumBatchedTokens: 2048,
          maxNumSeqs: 32,
          cudagraphMode: "FULL_DECODE_ONLY",
          weightNzMode: 0,
          instanceCount: 1,
          prefillInstances: 1,
          decodeInstances: 1,
          payloadGiBps: 40,
        },
      },
      { activeWindow: TWO_VER_WINDOW },
    );
    expect(restored.overrides.version).toBe("v0.34.0");
    expect(restored.versionProvenance).toEqual({
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });
  });

  it("5, 6, 8. workbenchHandoff, catalogPlanLite & experiences/hardware/deploy-protocol.js accept legacy wire versions & reject unknown", () => {
    const calcParams = new URLSearchParams("version=v0.30.0");
    const calc = parseCalculatorQueryParams(calcParams);
    expect(calc.version).toBe("v0.34.0");
    expect(calc.versionProvenance?.requestedVersion).toBe("v0.30.0");
    expect(resolveCalculatorQueryVersionProvenance(calcParams, TWO_VER_WINDOW)).toEqual({
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });

    const docParams = new URLSearchParams("ver=v0.32.0rc");
    const doc = parseDoctorQueryParams(docParams);
    expect(doc.version).toBe("v0.34.0");
    expect(doc.versionProvenance?.requestedVersion).toBe("v0.32.0rc");
    expect(resolveDoctorQueryVersionProvenance(docParams, TWO_VER_WINDOW)).toEqual({
      requestedVersion: "v0.32.0rc",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });
    // rfork must remain rejected on AscendTargetVersion-only query params
    expect(parseDoctorQueryParams(new URLSearchParams("ver=rfork")).version).toBeUndefined();

    const model = getCatalogModel("qwen3-8b")!;
    const plan = resolveCatalogDeployPlan(model, new URLSearchParams("version=v0.32.0rc"));
    expect(plan.version).toBe("v0.34.0");

    expect(normalizeDeployWireVersion("v0.30.0", ["v0.34.0", "main"])).toEqual({
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });
    expect(normalizeDeployWireVersion("v9.99.0", ["v0.34.0", "main"])).toBeNull();

    const wireV1 = btoa(
      JSON.stringify({
        v: 1,
        m: "qwen3-8b",
        c: "a3-die64g",
        tp: 1,
        pp: 1,
        dp: 1,
        ep: 0,
        r: 1,
        cg: 64,
        u: 0.9,
        w: 15,
        kv: 30,
        rt: 4,
        oom: "fits",
        vr: "v0.30.0",
      }),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(parseHardwareDeployOverlay(wireV1)?.calc?.version).toBe("v0.34.0");
    const decodedV1 = parseDeployParam(wireV1);
    expect(decodedV1?.ruleVersion).toBe("v0.34.0");
    expect(decodedV1?.versionProvenance?.requestedVersion).toBe("v0.30.0");
    const decodedV1TwoVer = parseDeployParam(wireV1, { activeWindow: TWO_VER_WINDOW });
    expect(decodedV1TwoVer?.ruleVersion).toBe("v0.34.0");
    expect(decodedV1TwoVer?.versionProvenance?.wasLegacyRedirect).toBe(true);

    // P2-06: deploy-protocol.js V2 `cc.vr` normalization & invalid rejection parity with TS
    const encodeWire = (obj: unknown) =>
      btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const validPool = {
      c: "a3-die64g",
      tp: 1,
      pp: 1,
      dp: 1,
      ep: 0,
      r: 1,
      cg: 64,
      u: 0.9,
      w: 15,
      kv: 30,
      rt: 4,
      oom: "fits",
    };
    const v2Invalid = parseDeployParam(
      encodeWire({ v: 2, m: "qwen3-8b", md: "s", pl: validPool, cc: { vr: "wrong" } }),
    );
    expect(v2Invalid).toBeNull();
    const v2Legacy = parseDeployParam(
      encodeWire({ v: 2, m: "qwen3-8b", md: "s", pl: validPool, cc: { vr: "v0.30.0" } }),
      { activeWindow: TWO_VER_WINDOW },
    );
    expect(v2Legacy?.ruleVersion).toBe("v0.34.0");
    expect(v2Legacy?.versionProvenance?.wasLegacyRedirect).toBe(true);
  });

  it("9. chat-history-runtime preserves persisted v0.30.0 analysis payloads & normalizes execution version without loss", () => {
    const saved = parseChatAnalysisPayload({
      kind: "doctor",
      command: "vllm serve Qwen/Qwen3-8B --tp 2",
      version: "v0.30.0",
    });
    expect(saved.version).toBe("v0.30.0");
    const execProv = resolveChatAnalysisExecutionVersion(saved, TWO_VER_WINDOW);
    expect(execProv).toEqual({
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });
  });

  it("Server tool-evidence & MCP schema normalize legacy wire inputs into separate provenance without mutating hashed receipts", () => {
    const deployRes = runDeployToolEvidenceWithProvenance(
      { model: "qwen3-8b", cardId: "a3-die64g", version: "v0.30.0" },
      { activeWindow: TWO_VER_WINDOW },
    );
    expect(deployRes.plan.version).toBe("v0.34.0");
    expect(deployRes.versionProvenance).toEqual({
      requestedVersion: "v0.30.0",
      effectiveVersion: "v0.34.0",
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    });
    expect(verifyToolEvidence(deployRes.evidence).ok).toBe(true);

    // P2-07: omitted version under 2-version window keeps evidence.keyMetrics.ruleVersion aligned with provenance
    const deployDefault = runDeployToolEvidenceWithProvenance(
      { model: "qwen3-8b", cardId: "a3-die64g" },
      { activeWindow: TWO_VER_WINDOW },
    );
    expect(deployDefault.versionProvenance.effectiveVersion).toBe("v0.34.0");
    expect(deployDefault.evidence.keyMetrics.ruleVersion).toBe("v0.34.0");
    expect(verifyToolEvidence(deployDefault.evidence).ok).toBe(true);

    const doctorRes = runDeterministicToolEvidenceWithProvenance(
      {
        kind: "doctor",
        command: "vllm serve Qwen/Qwen3-8B --tensor-parallel-size 2",
        version: "v0.32.0rc",
      },
      { activeWindow: TWO_VER_WINDOW },
    );
    expect(doctorRes.versionProvenance.effectiveVersion).toBe("v0.34.0");
    expect(doctorRes.versionProvenance.wasLegacyRedirect).toBe(true);
    expect(doctorRes.evidence.sanitizedInput.version).toBe("v0.32.0rc");
    expect(verifyToolEvidence(doctorRes.evidence).ok).toBe(true);

    // MCP broader wire schema accepts legacy versions and rejects unknown strings
    expect(
      workbenchEvalInputSchema.safeParse({ model: "qwen3-8b", cardId: "a3-die64g", version: "v0.30.0" })
        .success,
    ).toBe(true);
    expect(
      workbenchEvalInputSchema.safeParse({ model: "qwen3-8b", cardId: "a3-die64g", version: "v9.99.0" })
        .success,
    ).toBe(false);
  });
});
