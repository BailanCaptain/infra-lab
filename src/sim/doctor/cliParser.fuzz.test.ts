import { describe, expect, it } from "vitest";
import {
  cloneRecordWithUnsafeInts,
  normalizeShellContinuations,
  parseVllmServeCommand,
  setDottedRecordValue,
  stringifyJsonWithUnsafeInts,
} from "./cliParser";
import { runPdConfigDoctor, runSingleConfigDoctor } from "./configDoctor";
import { analyzePdUpgradeRadar, analyzeSingleUpgradeRadar } from "./upgradeRadar";

/** Deterministic Mulberry32 PRNG so all 1,200+ combinational fuzz cases are 100% reproducible. */
function createSeededRng(seed: number) {
  let state = seed >>> 0;
  const nextFloat = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, maxInclusive: number): number =>
    min + Math.floor(nextFloat() * (maxInclusive - min + 1));
  const bool = (prob = 0.5): boolean => nextFloat() < prob;
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)]!;
  return { nextFloat, int, bool, pick };
}

function quoteJsonForShell(rawJson: string, style: "single" | "double"): string {
  if (style === "single") {
    return `'${rawJson}'`;
  }
  const escaped = rawJson.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$");
  return `"${escaped}"`;
}

function formatFlagToken(
  rng: ReturnType<typeof createSeededRng>,
  flagName: string,
  rawValue: string,
): string[] {
  const useUnderscore = flagName.startsWith("--") && !flagName.includes(".") && rng.bool(0.25);
  const f = useUnderscore ? `--${flagName.slice(2).replace(/-/g, "_")}` : flagName;
  const quoteVal =
    rng.bool(0.3) && !rawValue.startsWith("'") && !rawValue.startsWith('"')
      ? rng.bool(0.5)
        ? `'${rawValue}'`
        : `"${rawValue}"`
      : rawValue;
  if (rng.bool(0.45)) {
    return [`${f}=${quoteVal}`];
  }
  return [f, quoteVal];
}

function joinTokensWithContinuationsAndComments(
  rng: ReturnType<typeof createSeededRng>,
  preambleLines: readonly string[],
  cmdTokens: readonly string[],
): string {
  const useCrlf = rng.bool(0.25);
  const nl = useCrlf ? "\r\n" : "\n";
  const lines: string[] = [];

  if (rng.bool(0.4)) {
    lines.push(`# fuzz-header seed-comment #tp=999 --port 9999`);
  }
  for (const pre of preambleLines) {
    if (rng.bool(0.25)) {
      lines.push(`  # between-statement comment`);
    }
    if (rng.bool(0.35)) {
      lines.push(`${pre}   # inline-export-comment`);
    } else {
      lines.push(pre);
    }
  }

  let curLine = cmdTokens[0] ?? "";
  for (let i = 1; i < cmdTokens.length; i += 1) {
    const tok = cmdTokens[i]!;
    if (rng.bool(0.38)) {
      const pad = " ".repeat(rng.int(1, 3));
      lines.push(`${curLine}${pad}\\`);
      curLine = `  ${tok}`;
    } else {
      curLine += `${rng.bool(0.2) ? "\t" : " "}${tok}`;
    }
  }
  if (rng.bool(0.35)) {
    curLine += ` # trailing-serve-comment --tensor-parallel-size 64`;
  }
  lines.push(curLine);
  return lines.join(nl);
}

const MODELS = [
  "Qwen/Qwen3-8B",
  "/models/Qwen3-30B-A3B",
  "Qwen/Qwen3-32B",
  "Qwen/Qwen3-235B-A22B",
  "deepseek-ai/DeepSeek-V3",
  "deepseek-ai/DeepSeek-V4.1-Flash",
  "zai-org/GLM-5.3-Flash",
] as const;

const CUDAGRAPH_MODES = ["NONE", "PIECEWISE", "FULL_DECODE_ONLY", "FULL", "FULL_AND_PIECEWISE"] as const;

describe("cliParser deterministic combinational fuzzing (1,200+ seeded cases)", () => {
  it("Suite 1: 600 combinational single-command cases (continuations, comments, exports, quotes, nested JSON & 20+ digit BigInt)", () => {
    const rng = createSeededRng(0x20261128);

    for (let caseIdx = 0; caseIdx < 600; caseIdx += 1) {
      const model = rng.pick(MODELS);
      const tp = rng.pick([1, 2, 4, 8, 16]);
      const pp = rng.pick([1, 2, 3, 4]);
      const dp = rng.pick([1, 2, 4, 8]);
      const dpLocal =
        dp > 1 && rng.bool(0.4) ? rng.pick([1, 2].filter((v) => v <= dp && dp % v === 0)) : undefined;
      const port = rng.int(8000, 9200);
      const maxLen = rng.pick([4096, 8192, 16384, 32768, 65536]);
      const u = Number((0.75 + rng.int(0, 20) * 0.01).toFixed(2));
      const cgMode = rng.pick(CUDAGRAPH_MODES);
      const enableEp = rng.bool(0.5);
      const enforceEager = rng.bool(0.25);

      // 20+ digit unsafe BigInt literal (> Number.MAX_SAFE_INTEGER)
      const highDigits = `${rng.int(100000, 999999)}${rng.int(10000000, 99999999)}${rng.int(10000000, 99999999)}`;
      expect(highDigits.length).toBeGreaterThanOrEqual(22);
      const expectedBigInt = BigInt(highDigits);

      const preamble: string[] = [];
      const expectedEnv: Record<string, string> = {};
      const visCount = Math.min(16, tp * pp * (dpLocal ?? 1));
      const visDevs = Array.from({ length: visCount }, (_, i) => i);

      if (rng.bool(0.65)) {
        const devStr = visDevs.join(",");
        const qStyle = rng.pick(["none", "single", "double"] as const);
        const rhs = qStyle === "single" ? `'${devStr}'` : qStyle === "double" ? `"${devStr}"` : devStr;
        preamble.push(`export ASCEND_RT_VISIBLE_DEVICES=${rhs}`);
        expectedEnv.ASCEND_RT_VISIBLE_DEVICES = devStr;
      }

      const hcclBuf = rng.pick(["256", "512", "1024"]);
      const inlineHccl = rng.bool(0.35);
      if (!inlineHccl) {
        if (rng.bool(0.5)) {
          preamble.push(`export HCCL_BUFFSIZE=${hcclBuf} HCCL_OP_EXPANSION_MODE="AIV"`);
          expectedEnv.HCCL_BUFFSIZE = hcclBuf;
          expectedEnv.HCCL_OP_EXPANSION_MODE = "AIV";
        } else {
          preamble.push(`HCCL_BUFFSIZE=${hcclBuf}`);
          preamble.push(`export HCCL_BUFFSIZE`);
          expectedEnv.HCCL_BUFFSIZE = hcclBuf;
        }
      } else {
        expectedEnv.HCCL_BUFFSIZE = hcclBuf;
      }

      if (rng.bool(0.25)) {
        preamble.push(`export TEMP_UNSET_VAR="will_be_removed"`);
        preamble.push(`unset TEMP_UNSET_VAR`);
      }

      const entryStyle = rng.int(0, 4);
      const tokens: string[] = [];
      if (inlineHccl) {
        tokens.push(`HCCL_BUFFSIZE=${hcclBuf}`);
      }
      if (rng.bool(0.2)) {
        tokens.push("nohup");
      }
      if (entryStyle === 0) {
        tokens.push("vllm", "serve", rng.bool(0.3) ? `"${model}"` : model);
      } else if (entryStyle === 1) {
        tokens.push("vllm", "serve", ...formatFlagToken(rng, "--model", model));
      } else if (entryStyle === 2) {
        tokens.push(
          "python3",
          "-m",
          "vllm.entrypoints.openai.api_server",
          ...formatFlagToken(rng, "--model", model),
        );
      } else if (entryStyle === 3) {
        tokens.push("python", "-m", "vllm.entrypoints.cli.main", "serve", model);
      } else {
        tokens.push("env", "VLLM_USE_V2_MODEL_RUNNER=1", "vllm", "serve", model);
        expectedEnv.VLLM_USE_V2_MODEL_RUNNER = "1";
      }

      // Optional early overridden TP flag to verify last-flag-wins semantics
      if (rng.bool(0.25)) {
        tokens.push(...formatFlagToken(rng, "-tp", "1"));
      }
      tokens.push(...formatFlagToken(rng, rng.bool(0.5) ? "-tp" : "--tensor-parallel-size", String(tp)));
      tokens.push(...formatFlagToken(rng, rng.bool(0.5) ? "-pp" : "--pipeline-parallel-size", String(pp)));
      tokens.push(...formatFlagToken(rng, rng.bool(0.5) ? "-dp" : "--data-parallel-size", String(dp)));
      if (dpLocal !== undefined) {
        tokens.push(...formatFlagToken(rng, "--data-parallel-size-local", String(dpLocal)));
      }
      tokens.push(...formatFlagToken(rng, "--max-model-len", String(maxLen)));
      tokens.push(...formatFlagToken(rng, "--gpu-memory-utilization", u.toFixed(2)));
      tokens.push(...formatFlagToken(rng, "--port", String(port)));
      tokens.push(...formatFlagToken(rng, "--served-model-name", `served#tag-${caseIdx}`));
      if (enableEp) tokens.push("--enable-expert-parallel");
      if (enforceEager) tokens.push("--enforce-eager");
      const compJsonStyle = rng.bool(0.5) ? "single" : "double";
      const compJson = `{"cudagraph_mode":"${cgMode}"}`;
      tokens.push(
        ...formatFlagToken(rng, "--compilation-config", quoteJsonForShell(compJson, compJsonStyle)),
      );

      const addJsonStyle = rng.bool(0.5) ? "single" : "double";
      const npuGraphEx = rng.bool(0.5);
      const staticKernel = rng.bool(0.5);
      const addJson = `{"ascend_compilation_config":{"enable_npugraph_ex":${npuGraphEx},"enable_static_kernel":${staticKernel}},"weight_nz_mode":1}`;
      tokens.push(...formatFlagToken(rng, "--additional-config", quoteJsonForShell(addJson, addJsonStyle)));

      if (rng.bool(0.45)) {
        tokens.push(
          ...formatFlagToken(
            rng,
            "--additional-config.ascend_compilation_config.enable_super_kernel",
            "true",
          ),
        );
      }

      // Nested --kv-transfer-config carrying a 22-digit unsafe BigInt literal & # inside JSON string
      const kvJsonStyle = rng.bool(0.5) ? "single" : "double";
      const kvRole = rng.pick(["kv_producer", "kv_consumer", "kv_both"] as const);
      const kvJson = `{"kv_connector":"MooncakeConnectorV1","kv_role":"${kvRole}","kv_connector_extra_config":{"session_seed":${highDigits},"tag":"pool#node-${caseIdx}","prefill":{"tp_size":${tp},"dp_size":${dp}},"decode":{"tp_size":${tp},"dp_size":${dp},"pp_size":1}}}`;
      tokens.push(...formatFlagToken(rng, "--kv-transfer-config", quoteJsonForShell(kvJson, kvJsonStyle)));

      const fullScript = joinTokensWithContinuationsAndComments(rng, preamble, tokens);
      const normalizedCont = normalizeShellContinuations(fullScript);
      expect(normalizedCont.length).toBeGreaterThan(0);

      const parsed = parseVllmServeCommand(fullScript);
      expect(
        parsed.parseDiagnostics.filter((d) => d.severity === "error"),
        `case #${caseIdx}:\n${fullScript}`,
      ).toEqual([]);
      expect(parsed.model).toBe(model);
      expect(parsed.servedModelName).toBe(`served#tag-${caseIdx}`);
      expect(parsed.port).toBe(port);
      expect(parsed.couplingInput.tpSize).toBe(tp);
      expect(parsed.couplingInput.ppSize).toBe(pp);
      expect(parsed.couplingInput.dpSize).toBe(dp);
      expect(parsed.dataParallelSizeLocal).toBe(dpLocal);
      expect(parsed.couplingInput.maxModelLen).toBe(maxLen);
      expect(parsed.gpuMemoryUtilization).toBeCloseTo(u, 4);
      expect(parsed.couplingInput.enableExpertParallel).toBe(enableEp ? true : undefined);
      expect(parsed.enforceEager).toBe(enforceEager);
      expect(parsed.couplingInput.cudagraphMode).toBe(cgMode);
      expect(parsed.couplingInput.kvConnector).toBe("MooncakeConnectorV1");
      expect(parsed.couplingInput.kvRole).toBe(kvRole);

      for (const [envKey, envVal] of Object.entries(expectedEnv)) {
        expect(parsed.envVars[envKey], `case #${caseIdx} env ${envKey}`).toBe(envVal);
      }
      expect(parsed.envVars.TEMP_UNSET_VAR).toBeUndefined();
      if (expectedEnv.ASCEND_RT_VISIBLE_DEVICES !== undefined) {
        expect(parsed.visibleDevices).toEqual(visDevs);
      }

      // Verify 22+ digit BigInt precision survives cloneRecordWithUnsafeInts & stringifyJsonWithUnsafeInts
      expect(parsed.kvTransferConfig).not.toBeNull();
      const clonedKv = cloneRecordWithUnsafeInts(parsed.kvTransferConfig!);
      setDottedRecordValue(
        clonedKv,
        ["kv_connector_extra_config", "patched_bigint"],
        Number(expectedBigInt + 7n),
        expectedBigInt + 7n,
      );
      const serializedKv = stringifyJsonWithUnsafeInts(clonedKv);
      expect(serializedKv).toContain(`"session_seed":${expectedBigInt.toString()}`);
      expect(serializedKv).toContain(`"patched_bigint":${(expectedBigInt + 7n).toString()}`);
      expect(serializedKv).toContain(`"tag":"pool#node-${caseIdx}"`);

      // Single-instance ConfigDoctor & UpgradeRadar never throw on any fuzzed command
      const doc = runSingleConfigDoctor(fullScript, {
        mode: "full",
        hardwareFamily: "A3",
        version: "v0.30.0",
      });
      expect(doc.parsed.model).toBe(model);
      if (enforceEager) {
        expect(doc.effectiveInput.cudagraphMode).toBe("NONE");
      }
      const radar = analyzeSingleUpgradeRadar(parsed, { fromVersion: "v0.23.0", toVersion: "v0.30.0" });
      if (radar.recommendedSingleCommand) {
        const reparsedMigrated = parseVllmServeCommand(radar.recommendedSingleCommand);
        expect(reparsedMigrated.model).toBe(model);
      }
    }
  });

  it("Suite 2: 320 combinational PD dual-command cases (aligned vs mismatched TP/DP/PP/block_size/dtype & migration)", () => {
    const rng = createSeededRng(0x50442026);

    for (let caseIdx = 0; caseIdx < 320; caseIdx += 1) {
      const model = rng.pick([
        "/models/Qwen3-30B-A3B-W8A8",
        "deepseek-ai/DeepSeek-V4.1-Flash",
        "zai-org/GLM-5.3-Flash",
      ] as const);
      const pTp = rng.pick([2, 4, 8]);
      const validDTps = [1, 2, 4, 8].filter((d) => pTp % d === 0);
      const injectTpMismatch = rng.bool(0.25);
      const dTp = injectTpMismatch ? 3 : rng.pick(validDTps);
      const pDp = rng.pick([1, 2, 4]);
      const dDp = rng.pick([1, 2, 4]);
      const injectDecodePpError = rng.bool(0.2);
      const dPp = injectDecodePpError ? 2 : 1;
      const injectBlockMismatch = rng.bool(0.2);
      const pBlock = 128;
      const dBlock = injectBlockMismatch ? 64 : 128;

      const extraObj = {
        prefill: { tp_size: pTp, dp_size: pDp, pp_size: 1 },
        decode: { tp_size: dTp, dp_size: dDp, pp_size: dPp },
      };
      const pKvJson = JSON.stringify({
        kv_connector: "MooncakeConnectorV1",
        kv_role: "kv_producer",
        kv_connector_extra_config: extraObj,
      });
      const dKvJson = JSON.stringify({
        kv_connector: "MooncakeConnectorV1",
        kv_role: "kv_consumer",
        kv_connector_extra_config: extraObj,
      });

      const pCmd = joinTokensWithContinuationsAndComments(
        rng,
        [
          `export ASCEND_RT_VISIBLE_DEVICES=${Array.from({ length: Math.min(16, pTp * pDp) }, (_, i) => i).join(",")}`,
        ],
        [
          "vllm",
          "serve",
          model,
          ...formatFlagToken(rng, "-tp", String(pTp)),
          ...formatFlagToken(rng, "-dp", String(pDp)),
          ...formatFlagToken(rng, "--block-size", String(pBlock)),
          "--enable-expert-parallel",
          ...formatFlagToken(rng, "--quantization", "w8a8_dynamic"),
          ...formatFlagToken(
            rng,
            "--kv-transfer-config",
            quoteJsonForShell(pKvJson, rng.bool(0.5) ? "single" : "double"),
          ),
        ],
      );

      const dCmd = joinTokensWithContinuationsAndComments(
        rng,
        [
          `export ASCEND_RT_VISIBLE_DEVICES=${Array.from({ length: Math.min(16, dTp * dDp * dPp) }, (_, i) => i).join(",")}`,
        ],
        [
          "vllm",
          "serve",
          model,
          ...formatFlagToken(rng, "-tp", String(dTp)),
          ...formatFlagToken(rng, "-pp", String(dPp)),
          ...formatFlagToken(rng, "-dp", String(dDp)),
          ...formatFlagToken(rng, "--block-size", String(dBlock)),
          "--enable-expert-parallel",
          ...formatFlagToken(rng, "--quantization", "w8a8_dynamic"),
          ...formatFlagToken(
            rng,
            "--kv-transfer-config",
            quoteJsonForShell(dKvJson, rng.bool(0.5) ? "single" : "double"),
          ),
          ...formatFlagToken(rng, "--additional-config", `'{"recompute_scheduler_enable":true}'`),
        ],
      );

      const pdReport = runPdConfigDoctor(pCmd, dCmd, {
        hardwareFamily: "A3",
        decodeHardwareFamily: "A3",
        version: "v0.30.0",
      });

      expect(pdReport.prefill.parsed.couplingInput.kvRole).toBe("kv_producer");
      expect(pdReport.decode.parsed.couplingInput.kvRole).toBe("kv_consumer");
      if (injectTpMismatch) {
        expect(pdReport.errors.some((e) => e.id === "d4-mooncake-tp-p-divisible-tp-d")).toBe(true);
      }
      if (injectBlockMismatch) {
        expect(pdReport.errors.some((e) => e.id === "pd-block-size-mismatch")).toBe(true);
      }

      const pdRadar = analyzePdUpgradeRadar(pdReport.prefill.parsed, pdReport.decode.parsed, {
        fromVersion: "v0.23.0",
        toVersion: "v0.30.0",
      });
      if (pdRadar.recommendedPdCommands) {
        expect(parseVllmServeCommand(pdRadar.recommendedPdCommands.prefillCommand).model).toBe(model);
        expect(parseVllmServeCommand(pdRadar.recommendedPdCommands.decodeCommand).model).toBe(model);
      }
    }
  });
  it("Suite 3: 300 adversarial boundary & malformed fuzz cases (unterminated quotes, broken JSON, proto-pollution, 30-digit ints, shell expansions)", () => {
    const rng = createSeededRng(0xbadc0ffe);

    for (let caseIdx = 0; caseIdx < 300; caseIdx += 1) {
      const mode = caseIdx % 10;
      let raw = "";

      if (mode === 0) {
        // Unterminated single or double quote after continuations
        const q = rng.bool(0.5) ? "'" : '"';
        raw = `export HCCL_BUFFSIZE=512 \\\n&& vllm serve Qwen/Qwen3-8B --additional-config ${q}{"weight_nz_layout_enable":true`;
      } else if (mode === 1) {
        // Malformed / truncated nested JSON
        raw = `vllm serve Qwen/Qwen3-8B --additional-config '{"ascend_compilation_config":{"enable_npugraph_ex":true,' --tp ${rng.int(1, 8)}`;
      } else if (mode === 2) {
        // Prototype pollution attempts via dotted flags and JSON keys
        raw = [
          `vllm serve Qwen/Qwen3-8B`,
          `--additional-config.__proto__.polluted_fuzz_${caseIdx}=1`,
          `--additional-config.constructor.prototype.polluted_fuzz_${caseIdx}=1`,
          `--kv-transfer-config '{"__proto__":{"polluted_json":true},"kv_connector":"MooncakeConnectorV1","kv_role":"kv_producer"}'`,
        ].join(" \\\n  ");
      } else if (mode === 3) {
        // Missing flag value at end of command or before another flag
        const danglingFlag = rng.pick([
          "--tensor-parallel-size",
          "--additional-config",
          "--max-model-len",
          "--port",
        ] as const);
        raw = `vllm serve Qwen/Qwen3-8B ${danglingFlag}`;
      } else if (mode === 4) {
        // Extreme 30-digit integers on CLI and inside JSON
        const giant = `${rng.int(100000, 999999)}${"9".repeat(26)}`;
        raw = `vllm serve Qwen/Qwen3-8B --max-model-len=${giant} --additional-config '{"eplb_config":{"num_redundant_experts":${giant}}}'`;
      } else if (mode === 5) {
        // Empty / non-numeric ASCEND_RT_VISIBLE_DEVICES & duplicate device IDs
        const badDev = rng.pick(["", "0,gpu1,2", "0,1,1,2", " , "] as const);
        raw = `export ASCEND_RT_VISIBLE_DEVICES="${badDev}"\nvllm serve Qwen/Qwen3-8B -tp 2`;
      } else if (mode === 6) {
        // Parameter expansion fallbacks ${VAR:-default}, ${VAR:=assigned}, ${VAR:+alt}
        const defTp = rng.pick([2, 4, 8]);
        raw = [
          `export BASE_TP=${defTp}`,
          `unset MISSING_PP`,
          `vllm serve \${MODEL_OVERRIDE:-Qwen/Qwen3-32B} -tp \${BASE_TP:-1} -pp \${MISSING_PP:=2} \${BASE_TP:+--enable-prefix-caching}`,
        ].join("\n");
      } else if (mode === 7) {
        // Background `&` subshell isolation + AND-OR short-circuiting (`false && ...`, `true || ...`)
        raw = [
          `export GLOBAL_K=keep`,
          `GLOBAL_K=bg_leak export BG_ONLY=1 &`,
          `false && export NEVER_SET=1`,
          `true || export ALSO_NEVER=1`,
          `vllm serve Qwen/Qwen3-8B -tp 4`,
        ].join("\n");
      } else if (mode === 8) {
        // Redirections `2>&1`, `> serve.log`, `>> /tmp/out.log` mixed with continuations
        raw = `vllm serve Qwen/Qwen3-8B \\\n  -tp 2 --port 8010 > /tmp/vllm_${caseIdx}.log 2>&1`;
      } else {
        // Comments with tricky `#` inside single/double quotes vs real end-of-line comments
        raw = [
          `# top comment`,
          `export MY_TAG="v1#hash#inside" # real comment`,
          `vllm serve 'Qwen/Qwen3-8B' --served-model-name="m#${caseIdx}" -tp 2 # end comment`,
        ].join("\r\n");
      }

      const parsed = parseVllmServeCommand(raw);
      expect(Object.prototype).not.toHaveProperty(`polluted_fuzz_${caseIdx}`);
      expect(Object.prototype).not.toHaveProperty("polluted_json");

      if (mode === 0) {
        expect(parsed.parseDiagnostics.some((d) => d.code === "parse-unterminated-quote")).toBe(true);
      } else if (mode === 1) {
        expect(parsed.parseDiagnostics.some((d) => d.code === "parse-invalid-json")).toBe(true);
      } else if (mode === 3) {
        expect(parsed.parseDiagnostics.some((d) => d.code === "parse-missing-flag-value")).toBe(true);
      } else if (mode === 6) {
        expect(parsed.model).toBe("Qwen/Qwen3-32B");
        expect(parsed.couplingInput.ppSize).toBe(2);
        expect(parsed.enablePrefixCaching).toBe(true);
      } else if (mode === 7) {
        expect(parsed.envVars.GLOBAL_K).toBe("keep");
        expect(parsed.envVars.BG_ONLY).toBeUndefined();
        expect(parsed.envVars.NEVER_SET).toBeUndefined();
        expect(parsed.envVars.ALSO_NEVER).toBeUndefined();
      } else if (mode === 8) {
        expect(parsed.port).toBe(8010);
        expect(parsed.unknownFlags).toEqual([]);
      } else if (mode === 9) {
        expect(parsed.envVars.MY_TAG).toBe("v1#hash#inside");
        expect(parsed.servedModelName).toBe(`m#${caseIdx}`);
        expect(parsed.couplingInput.tpSize).toBe(2);
      }

      // Doctor & Radar must also remain crash-free on malformed/adversarial inputs
      expect(() =>
        runSingleConfigDoctor(raw, { mode: "full", hardwareFamily: "A2", version: "v0.30.0" }),
      ).not.toThrow();
      expect(() =>
        analyzeSingleUpgradeRadar(raw, { fromVersion: "v0.23.0", toVersion: "v0.30.0" }),
      ).not.toThrow();
    }
  });
});
