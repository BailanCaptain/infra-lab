import { z } from "zod";
import {
  doctorAnalysisInputSchema,
  redactSensitiveText,
  runDeterministicToolEvidence,
  sanitizeDiagnosticText,
  TOOL_EVIDENCE_LIMITS,
} from "../../../server/tool-evidence";
import { runPdConfigDoctor, runSingleConfigDoctor } from "../../../src/sim/doctor/configDoctor";
import {
  buildCurrentPlanCliHint,
  GIB,
  resolveDoctorModelTraits,
} from "../../../src/sim/modelspec/deployCalculator";
import { parseAscendStartupLog, reconcileStartupLog } from "../../../src/sim/modelspec/startupLogParser";
import { stripTerminalControlSequences } from "../../../src/sim/shared/yamlRedactor";
import type { AgentWikiSource } from "./snapshot-wiki";
import { evaluateWorkbenchMcpTool, resolveExtendedDeployPlan } from "./workbench-eval";
import {
  CATALOG_PRESET_IDS,
  DEPLOY_INPUT_JSON_SCHEMA_PROPERTIES,
  RULE_VERSION_VALUES,
  WORKBENCH_INPUT_JSON_SCHEMA_PROPERTIES,
} from "./workbench-schema";

export const MAX_STARTUP_LOG_BYTES = 64 * 1024;

export function normalizeStartupLogText(raw: string): string {
  const stripped = stripTerminalControlSequences(raw).replace(/\r\n?/g, "\n").trim();
  if (!stripped) {
    throw new Error("Startup log must not be empty.");
  }
  if (
    stripped.length > MAX_STARTUP_LOG_BYTES ||
    Buffer.byteLength(stripped, "utf8") > MAX_STARTUP_LOG_BYTES
  ) {
    throw new Error(`Startup log exceeds UTF-8 byte limit (max ${MAX_STARTUP_LOG_BYTES} bytes).`);
  }
  const clean = sanitizeDiagnosticText(stripped);
  if ("blockedReasons" in clean) {
    throw new Error(`Startup log failed diagnostic sanitization (${clean.blockedReasons.join(", ")}).`);
  }
  const finalOut = redactSensitiveText(clean.text.trim());
  if (
    finalOut.length > MAX_STARTUP_LOG_BYTES ||
    Buffer.byteLength(finalOut, "utf8") > MAX_STARTUP_LOG_BYTES
  ) {
    throw new Error(`Startup log exceeds UTF-8 byte limit (max ${MAX_STARTUP_LOG_BYTES} bytes).`);
  }
  return finalOut;
}

export interface RpcMessage {
  jsonrpc: "2.0";
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface RpcReply {
  jsonrpc: "2.0";
  id: number | string;
  result?: unknown;
  error?: { code: number; message: string };
}

export const TOOLS = [
  {
    name: "wiki_search",
    description:
      "Search the source-pinned vLLM / vLLM-Ascend knowledge base (supports English and Chinese queries, CLI flags, env vars, error codes, and parameter names). Returns ranked page IDs, titles, asciiAliases, enSummary, summaries, repo paths, evidence levels, and verified release tags.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Concept, parameter, CLI flag, env var, error code, or engineering question.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum number of hits to return (default 5, max 50).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "wiki_get_page",
    description:
      "Retrieve the full pre-composed Markdown of a wiki page by canonical or legacy ID (including frontmatter pinned sources like repo@commit:path#Lstart-Lend and version slices), plus structured English metadata (asciiAliases and enSummary).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Canonical or legacy page ID from wiki_search." },
      },
      required: ["id"],
    },
  },
  {
    name: "wiki_neighbors",
    description:
      "Return typed bidirectional knowledge-graph edges for a wiki page (builds-on, variant-of, conflicts-with, alternative-to) with rationale notes to connect related mechanisms.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Canonical or legacy page ID." },
      },
      required: ["id"],
    },
  },
  {
    name: "ascend_plan_deploy",
    description: `Deterministic Ascend NPU memory, KV-cache capacity, HCCL buffer, and Roofline planner (zero hallucination). Accepts any of the ${CATALOG_PRESET_IDS.length} built-in model presets or a custom HuggingFace config.json object plus an Ascend card profile (a2-64g, a2-32g, a3-die64g, 310p-24g, 950dt-128g).`,
    inputSchema: {
      type: "object",
      properties: DEPLOY_INPUT_JSON_SCHEMA_PROPERTIES,
      required: ["model", "cardId"],
    },
  },
  {
    name: "ascend_lint_serve_cmd",
    description:
      "Deterministic static linter for vllm-ascend `vllm serve` commands (single-instance or Prefill/Decode disaggregation via command + decodeCommand). Detects hard errors, silent rewrites, warnings, env classifications, and effective overrides with upstream source anchors.",
    inputSchema: {
      type: "object",
      properties: {
        command: {
          type: "string",
          minLength: 1,
          maxLength: TOOL_EVIDENCE_LIMITS.maxCommandChars,
          description: "Single-instance or Prefill `vllm serve` command (may include env var prefixes).",
        },
        decodeCommand: {
          type: "string",
          minLength: 1,
          maxLength: TOOL_EVIDENCE_LIMITS.maxCommandChars,
          description: "Optional Decode `vllm serve` command for Prefill/Decode disaggregation linting.",
        },
        mode: { type: "string", enum: ["minimal", "full"] },
        hardwareFamily: { type: "string", enum: ["A2", "A3", "310P", "A5"] },
        decodeHardwareFamily: { type: "string", enum: ["A2", "A3", "310P", "A5"] },
        version: { type: "string", enum: [...RULE_VERSION_VALUES] },
        crossNodeRoce: { type: "boolean", description: "Whether ranks span multiple nodes over RoCE." },
        modelId: {
          type: "string",
          minLength: 1,
          maxLength: 120,
          description: "Optional catalog model preset ID (e.g. qwen3-8b, qwen3-30b-a3b, deepseek-v3.2).",
        },
        modelTraitOverride: {
          type: "object",
          additionalProperties: false,
          description: "Optional structural traits for custom models (MoE / MLA / head counts).",
          properties: {
            isMoe: { type: "boolean" },
            useMla: { type: "boolean" },
            sfaDcpReplicatedIndexer: { type: "boolean" },
            numExperts: { type: "integer", minimum: 1, maximum: 16_384 },
            numExpertsPerTok: { type: "integer", minimum: 1, maximum: 1_024 },
            numAttentionHeads: { type: "integer", minimum: 1, maximum: 4_096 },
            numKvHeads: { type: "integer", minimum: 1, maximum: 4_096 },
            headDim: { type: "integer", minimum: 1, maximum: 4_096 },
          },
        },
      },
      required: ["command"],
    },
  },
  {
    name: "ascend_reconcile_startup_log",
    description:
      "Reconcile a real vllm-ascend startup log against deterministic theoretical HBM budgets (weights, non-KV overhead, available KV memory, KV tokens, ACLGraph capture memory, and 1-u reserve) with automatic credential redaction and optional targetRank selection.",
    inputSchema: {
      type: "object",
      properties: {
        ...DEPLOY_INPUT_JSON_SCHEMA_PROPERTIES,
        logText: {
          type: "string",
          minLength: 1,
          maxLength: MAX_STARTUP_LOG_BYTES,
          description: "Real startup log snippet (UTF-8 max 65536 bytes).",
        },
        targetRank: {
          type: "string",
          minLength: 1,
          maxLength: 80,
          description: "Optional Worker/Rank label to reconcile against.",
        },
      },
      required: ["model", "cardId", "logText"],
    },
  },
  {
    name: "ascend_evaluate_workbench",
    description:
      "Run the exact infra-lab Inference Workbench evaluator for colocated (mixed) or Prefill/Decode (pd) topologies across all 43 catalog presets or a custom HuggingFace config.json. Returns per-rank HBM ledger (weight/activation/KV/reserve), 4-version ascendSupport() compatibility matrix (v0.30.0/v0.32.0rc/v0.34.0/main), simulation eligibility, and CLI/export blockers.",
    inputSchema: {
      type: "object",
      properties: WORKBENCH_INPUT_JSON_SCHEMA_PROPERTIES,
      required: ["model", "cardId"],
    },
  },
];

function assertSyncPayload(toolName: string, value: unknown): unknown {
  if (
    value !== null &&
    typeof value === "object" &&
    "then" in (value as Record<string, unknown>) &&
    typeof (value as { then?: unknown }).then === "function"
  ) {
    throw new Error(`Internal error: tool ${toolName} returned an unawaited Promise.`);
  }
  return value;
}

function runSimTool(name: string, args: Record<string, unknown>): unknown {
  if (name === "ascend_evaluate_workbench") {
    return assertSyncPayload(name, evaluateWorkbenchMcpTool(args));
  }
  if (name === "ascend_plan_deploy") {
    const { evidence, plan } = resolveExtendedDeployPlan(args);
    return assertSyncPayload(name, {
      summary: evidence.summary,
      keyMetrics: evidence.keyMetrics,
      cliHint: redactSensitiveText(buildCurrentPlanCliHint(plan)),
      stages: plan.stages.map((s) => ({
        id: s.id,
        title: s.title,
        pointGiB: Number((s.pointEstimateBytes / GIB).toFixed(2)),
        lowGiB: Number((s.lowBytes / GIB).toFixed(2)),
        highGiB: Number((s.highBytes / GIB).toFixed(2)),
      })),
      hcclTotalMaterializedMiB: null,
      hcclConfiguredTotalMiB: Number(plan.hcclEstimate.totalConfiguredMiB.toFixed(1)),
      hcclConditionalReuseLowerBoundMiB: Number(plan.hcclEstimate.conditionalReuseLowerBoundMiB.toFixed(1)),
      blockers: plan.fourQuestions.q1Fit.blockers.map((b) => ({
        id: b.id,
        title: b.title,
        detail: b.message,
        ...(b.remediation ? { remediation: b.remediation } : {}),
        sources: b.sources,
      })),
      silentRewrites: plan.fourQuestions.q1Fit.silentRewrites.map((r) => ({
        id: r.id,
        title: r.title,
        param: r.param,
        fromValue: r.fromValue,
        toValue: r.toValue,
        detail: r.message,
        sources: r.sources,
      })),
    });
  }
  if (name === "ascend_lint_serve_cmd") {
    const checked = doctorAnalysisInputSchema.parse({ kind: "doctor", ...args });
    const evidence = runDeterministicToolEvidence(checked);
    const command = String(evidence.sanitizedInput.command ?? "");
    const decodeCommand =
      typeof evidence.sanitizedInput.decodeCommand === "string"
        ? evidence.sanitizedInput.decodeCommand
        : undefined;
    const safeModelId =
      typeof evidence.sanitizedInput.modelId === "string" ? evidence.sanitizedInput.modelId : undefined;
    const resolvedTraits = resolveDoctorModelTraits(safeModelId, checked.modelTraitOverride);
    const opts = {
      hardwareFamily: checked.hardwareFamily ?? ("A2" as const),
      version: checked.version ?? ("v0.30.0" as const),
      ...(checked.crossNodeRoce !== undefined ? { crossNodeRoce: checked.crossNodeRoce } : {}),
      ...(resolvedTraits ? { modelTraitOverride: resolvedTraits } : {}),
    };
    if (decodeCommand) {
      const report = runPdConfigDoctor(command, decodeCommand, {
        ...opts,
        ...(checked.decodeHardwareFamily ? { decodeHardwareFamily: checked.decodeHardwareFamily } : {}),
      });
      return assertSyncPayload(name, {
        summary: evidence.summary,
        keyMetrics: evidence.keyMetrics,
        findings: report.allFindings,
        crossInstanceFindings: report.crossInstanceFindings,
        prefill: {
          envClassifications: report.prefill.envClassifications,
          effectiveRewrites: report.prefill.effectiveRewrites,
        },
        decode: {
          envClassifications: report.decode.envClassifications,
          effectiveRewrites: report.decode.effectiveRewrites,
        },
      });
    }
    const report = runSingleConfigDoctor(command, { ...opts, mode: checked.mode ?? "full" });
    return assertSyncPayload(name, {
      summary: evidence.summary,
      keyMetrics: evidence.keyMetrics,
      findings: report.findings,
      effectiveRewrites: report.effectiveRewrites,
      envVars: report.envClassifications,
      unknownFlags: report.parsed.unknownFlags,
    });
  }
  const reconcileSchema = z.object({
    logText: z
      .string()
      .refine(
        (rawLogText) => Buffer.byteLength(rawLogText, "utf8") <= MAX_STARTUP_LOG_BYTES,
        `Startup log exceeds UTF-8 byte limit (max ${MAX_STARTUP_LOG_BYTES} bytes).`,
      )
      .transform((rawLogText) => rawLogText.trim())
      .refine((trimmed) => trimmed.length >= 1, "Startup log must not be empty."),
    targetRank: z.string().trim().min(1).max(80).optional(),
  });
  const { logText, targetRank } = reconcileSchema.parse(args);
  const { logText: _lt, targetRank: _tr, ...deployArgs } = args;
  const { plan } = resolveExtendedDeployPlan(deployArgs);
  const sanitizedLogText = normalizeStartupLogText(logText);
  const safeTargetRank = targetRank ? redactSensitiveText(targetRank) : undefined;
  const parsedLog = parseAscendStartupLog(
    sanitizedLogText,
    safeTargetRank ? { targetRank: safeTargetRank } : {},
  );
  if (safeTargetRank) {
    const matched =
      parsedLog.selectedRankLabel !== null &&
      parsedLog.selectedRankLabel.toLowerCase() === safeTargetRank.toLowerCase();
    if (!matched) {
      const detected =
        parsedLog.detectedRanks.length > 0 ? parsedLog.detectedRanks.join(", ") : "no rank labels detected";
      throw new Error(
        redactSensitiveText(
          `Requested targetRank="${safeTargetRank}" not found in startup log (detected: ${detected}).`,
        ),
      );
    }
  }
  const reconciliation = reconcileStartupLog(plan, parsedLog);
  return assertSyncPayload(name, {
    overallStatus: reconciliation.overallStatus,
    summary: redactSensitiveText(reconciliation.summary),
    selectedRankLabel: reconciliation.selectedRankLabel
      ? redactSensitiveText(reconciliation.selectedRankLabel)
      : null,
    detectedRanks: parsedLog.detectedRanks.map(redactSensitiveText),
    items: reconciliation.items.map((item) => ({
      ...item,
      summary: redactSensitiveText(item.summary),
      likelyRootCauses: item.likelyRootCauses.map(redactSensitiveText),
    })),
    logErrors: reconciliation.logErrors.map(redactSensitiveText),
    hcclAccountingNote: redactSensitiveText(reconciliation.hcclAccountingNote),
  });
}

const SUPPORTED_MCP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

function negotiateMcpProtocolVersion(requested: unknown): string {
  if (
    typeof requested === "string" &&
    (SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested;
  }
  return SUPPORTED_MCP_PROTOCOL_VERSIONS[0];
}

export function handleRpc(msg: RpcMessage, wikiSource: AgentWikiSource): RpcReply | undefined {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    const rawId =
      msg && typeof msg === "object" && "id" in msg ? ((msg as { id?: number | string }).id ?? null) : null;
    return {
      jsonrpc: "2.0",
      id: rawId as number | string,
      error: { code: -32600, message: "Invalid JSON-RPC request" },
    };
  }
  if (msg.id === undefined) return undefined;
  const getWiki = typeof wikiSource === "function" ? wikiSource : () => wikiSource;
  const reply = (result: unknown): RpcReply => ({ jsonrpc: "2.0", id: msg.id as number | string, result });
  const text = (value: unknown, isError = false) =>
    reply({
      content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
      isError,
    });

  if (msg.method === "initialize") {
    return reply({
      protocolVersion: negotiateMcpProtocolVersion(msg.params?.protocolVersion),
      capabilities: { tools: {} },
      serverInfo: { name: "infra-lab", version: "0.1.0" },
      instructions:
        "Read-only vLLM & Huawei Ascend (vLLM-Ascend) knowledge and deterministic inference engineering server (7 tools: 3 wiki tools + 4 deterministic Ascend calculators). For HBM accounting, 4-version compatibility, PD topology, serve CLI linting, or startup log reconciliation across all 43 catalog models or custom HF config.json, call ascend_plan_deploy, ascend_evaluate_workbench, ascend_lint_serve_cmd, or ascend_reconcile_startup_log first. For mechanisms, parameters, version differences, and multi-card troubleshooting, call wiki_search, wiki_get_page, and wiki_neighbors and preserve pinned commit anchors and version boundaries.",
    });
  }
  if (msg.method === "ping") return reply({});
  if (msg.method === "tools/list") return reply({ tools: TOOLS });
  if (msg.method === "tools/call") {
    const name = String(msg.params?.name ?? "");
    const rawArgs = msg.params?.arguments ?? {};
    if (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs)) {
      return text("Tool arguments must be a JSON object.", true);
    }
    const args = rawArgs as Record<string, unknown>;
    try {
      if (name === "wiki_search") {
        if (typeof args.query !== "string" || !args.query.trim()) {
          return text("Missing non-empty query argument.", true);
        }
        const limit = args.limit === undefined ? 5 : z.number().int().min(1).max(50).parse(args.limit);
        return text(getWiki().search(args.query, limit));
      }
      if (name === "wiki_neighbors") {
        if (typeof args.id !== "string" || !args.id.trim()) {
          return text("Missing non-empty id argument.", true);
        }
        const edges = getWiki().neighbors(args.id);
        return edges
          ? text(edges)
          : text(`Page not found for id "${redactSensitiveText(args.id)}"; search with wiki_search first.`, true);
      }
      if (name === "wiki_get_page") {
        if (typeof args.id !== "string" || !args.id.trim()) {
          return text("Missing non-empty id argument.", true);
        }
        const page = getWiki().getPage(args.id);
        if (!page) {
          return text(
            `Page not found for id "${redactSensitiveText(args.id)}"; search with wiki_search first.`,
            true,
          );
        }
        return reply({
          content: [
            { type: "text", text: page.text },
            {
              type: "text",
              text: JSON.stringify(
                {
                  id: page.id,
                  title: page.title,
                  file: page.file,
                  evidence: page.evidence,
                  verified: page.verified,
                  asciiAliases: page.asciiAliases,
                  enSummary: page.enSummary,
                },
                null,
                2,
              ),
            },
          ],
          isError: false,
        });
      }
      if (
        name === "ascend_plan_deploy" ||
        name === "ascend_lint_serve_cmd" ||
        name === "ascend_reconcile_startup_log" ||
        name === "ascend_evaluate_workbench"
      ) {
        return text(runSimTool(name, args));
      }
      return text(`Unknown tool: ${redactSensitiveText(name)}`, true);
    } catch (error) {
      const msgText =
        error instanceof z.ZodError
          ? error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          : error instanceof Error
            ? error.message
            : String(error);
      return text(`Validation or calculation failed: ${redactSensitiveText(msgText)}`, true);
    }
  }
  return {
    jsonrpc: "2.0",
    id: msg.id,
    error: { code: -32601, message: `Unsupported method: ${redactSensitiveText(msg.method)}` },
  };
}
