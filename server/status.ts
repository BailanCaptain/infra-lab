import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { readBudget } from "../scripts/wiki/budget";
import { listGaps } from "../scripts/wiki/gap-ledger";
import {
  hasSecretHarnessArg,
  inspectApiKey,
  sanitizeHarnessArgs,
  stripUrlCredentials,
} from "../scripts/wiki/http-provider";
import { collectStepTerms } from "../scripts/wiki/lint";
import { answeredBy, MODEL_ID, modelSwitched, WORK_MODEL } from "../scripts/wiki/model-use";
import { loadPages } from "../scripts/wiki/pages";
import { listReviewSummaries } from "../scripts/wiki/review";
import {
  ANTHROPIC_VERSION_RE,
  CLAUDE_SETTING_SOURCES_RE,
  ENV_VAR_NAME_RE,
  harnessCommandSchema,
  readSyncConfig,
  stripRetiredLocalSyncConfigKeys,
  syncConfigSchema,
} from "../scripts/wiki/sync-config";
import { atomicText, WorkflowStore } from "../scripts/wiki/workflow";
import { CHAT_PROVIDERS, defaultModelForProvider } from "../src/content/wiki/chat-models";
import { findPageByName } from "../src/content/wiki/page-names";
import { checkLocalReader, checkWriter, HttpError, parseWikiUrl, readJson, send } from "./http";
import {
  getWorkspaceState,
  listReviewSummariesAsync,
  markWorkspaceDirty,
  readWorkspacePageSummaryForStatusAsync,
  tryFileStampAsync,
  type WorkspaceRuntimeState,
} from "./workspace-cache";

const json = (path: string): unknown =>
  existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
const pageIds = (root: string, dir: string) =>
  existsSync(join(root, "wiki", dir))
    ? readdirSync(join(root, "wiki", dir))
        .filter((name) => name.endsWith(".md"))
        .map((name) => name.slice(0, -3))
    : [];

/**
 * 面板「状态」页签的数据：把原本只能翻文件才知道的运行状态摆到明面上。
 * 只读、不起子进程、不调模型——每一项都是读本机已有的文件。要 git 才算得出的（哪些页的上游变了）
 * 不放这里，给命令。
 */
export function readStatus(root: string, syncConfigPath = join(root, "wiki/sync.config.json")) {
  const config =
    existsSync(syncConfigPath) || existsSync(syncConfigPath.replace(/\.json$/, ".local.json"))
      ? readSyncConfig(syncConfigPath)
      : undefined;
  const production = config?.mode === "production";
  let budget:
    | {
        limitUsd: number | null;
        chargedUsd: number;
        calls: number;
        maxCalls: number | null;
        paused: boolean;
        pauseReason?: string;
      }
    | undefined;
  let calls: ReturnType<typeof readBudget>["calls"] = [];
  try {
    const b = readBudget(root);
    calls = b.calls;
    const limitedCalls = b.calls.filter((call) => !call.accountingOnly);
    const unknown = limitedCalls.filter((call) => call.state === "unknown").at(-1);
    budget = {
      limitUsd: production ? null : b.policy.limitUsd,
      chargedUsd: production
        ? b.policy.priorChargedUsd + b.calls.reduce((sum, call) => sum + (call.costUsd ?? 0), 0)
        : b.chargedUsd,
      calls: production ? b.calls.length : limitedCalls.length,
      maxCalls: production ? null : b.policy.maxCalls,
      paused: production ? false : b.paused,
      ...(!production && b.paused && unknown
        ? { pauseReason: `${unknown.startedAt.slice(0, 10)} ${unknown.reason ?? ""}` }
        : {}),
    };
  } catch {
    budget = undefined; // 没建账本
  }

  // 账本从 2026-09-23 晚起记模型，更早的调用没有这项，不算进分母
  const recorded = calls.filter((call) => call.models && !call.billing);
  const switched = recorded.filter((call) => modelSwitched(call.models));
  const last = switched.at(-1);
  // CLI 没报换手、只是作答模型对不上时，按启动时的模型 → 实际作答模型记
  const hop = last?.models && {
    from: last.models.requested ?? "",
    to: answeredBy(last.models) ?? "",
    ...last.models.switches.at(-1),
  };
  const chatProvider = config?.chatProvider ?? "claude";
  const isHttpProvider = chatProvider === "openai-compatible" || chatProvider === "anthropic-compatible";
  const keyStatus =
    isHttpProvider || config?.apiKeyEnv
      ? inspectApiKey(chatProvider, config?.apiKeyEnv, config?.apiBaseUrl)
      : undefined;
  const externalCalls = calls.filter((c) => c.billing === "external").length;
  // Security boundary: NEVER return raw API keys or claudeEnv values here — only env var name and boolean hasApiKey.
  const models = {
    chatProvider,
    ...(config?.chatModel
      ? { chatModel: config.chatModel }
      : chatProvider !== "claude"
        ? { chatModel: defaultModelForProvider(chatProvider, WORK_MODEL) }
        : {}),
    codexCalls: calls.filter((c) => c.billing === "chatgpt").length,
    ...(externalCalls > 0 ? { externalCalls } : {}),
    workModel: config?.chatModel ?? defaultModelForProvider(chatProvider, WORK_MODEL),
    recorded: recorded.length,
    switched: switched.length,
    ...(config?.apiBaseUrl ? { apiBaseUrl: stripUrlCredentials(config.apiBaseUrl) } : {}),
    ...(keyStatus?.apiKeyEnv ? { apiKeyEnv: keyStatus.apiKeyEnv } : {}),
    ...(keyStatus !== undefined ? { hasApiKey: keyStatus.hasApiKey } : {}),
    ...(config?.anthropicVersion ? { anthropicVersion: config.anthropicVersion } : {}),
    ...(config?.claudeCli ? { claudeCli: config.claudeCli } : {}),
    ...(config?.claudeSettingSources !== undefined
      ? { claudeSettingSources: config.claudeSettingSources }
      : {}),
    ...(config?.codexAllowUserConfig ? { codexAllowUserConfig: config.codexAllowUserConfig } : {}),
    ...(config?.harnessCommand
      ? {
          harnessCommand: {
            command: config.harnessCommand.command,
            args: sanitizeHarnessArgs(config.harnessCommand.args ?? []),
          },
        }
      : {}),
    ...(last && hop ? { last: { at: last.startedAt, purpose: last.purpose, ...hop } } : {}),
  };
  const names = loadPages(join(root, "wiki"), { includeSlices: false }).pages.map((p) => p.fm);
  const gaps = listGaps(root);
  const terms = collectStepTerms();
  const termEntries = terms.map((term) => {
    const page = findPageByName(names, term);
    return { term, ...(page ? { id: page.id, title: page.title } : {}) };
  });
  const reviews = listReviewSummaries(root);
  return {
    mode: config?.mode ?? "test",
    budget,
    models,
    pages: {
      concepts: pageIds(root, "concepts").length,
      params: pageIds(root, "params").length,
      sources: pageIds(root, "sources").length,
    },
    todo: {
      pendingReviews: reviews.filter((r) => r.state === "pending" || r.state === "publishing").length,
      missingTerms: termEntries.filter((t) => !t.id).map((t) => t.term),
      termEntries,
      totalTerms: terms.length,
      gaps: gaps.length,
      closedGaps: 0,
      gapEntries: gaps.map((g) => ({
        key: g.key,
        question: g.question,
        state: g.state,
        count: g.count,
        pendingCount: g.pendingCount,
        threshold: g.threshold,
      })),
      /** 其中合并了不同说法的缺口（判为同一题的问法记成别名） */
      mergedGaps: gaps.filter((g) => Boolean(g.aliases?.length)).length,
    },
  };
}
export type WikiStatus = ReturnType<typeof readStatus>;

interface StatusRootCache {
  syncConfig?: { stamp: string; value: ReturnType<typeof readSyncConfig> | undefined };
  budget?: { stamp: string; value: ReturnType<typeof readBudget> | undefined };
  gaps?: { stamp: string; value: ReturnType<typeof listGaps> };
  termMatch?: {
    namesGen: number;
    termEntries: { term: string; id?: string; title?: string }[];
    missingTerms: string[];
    totalTerms: number;
  };
}

const statusCaches = new WeakMap<WorkspaceRuntimeState, StatusRootCache>();

function getStatusCache(root: string): StatusRootCache {
  const ws = getWorkspaceState(root);
  let cache = statusCaches.get(ws);
  if (!cache) {
    cache = {};
    statusCaches.set(ws, cache);
  }
  return cache;
}

/**
 * Async status reader for `GET /api/wiki/status`:
 * reuses `WorkspaceCache` frontmatter summary (zero `.md` re-reads / zero `structuredClone` after snapshot)
 * and stamp-caches config/budget/reviews while keeping env API key checks live.
 */
export async function readStatusAsync(
  root: string,
  syncConfigPath = join(root, "wiki/sync.config.json"),
): Promise<WikiStatus> {
  const cache = getStatusCache(root);
  const localConfigPath = syncConfigPath.replace(/\.json$/, ".local.json");
  const budgetPath = join(root, "wiki/_jobs/budget/account.json");
  const gapsPath = join(root, "wiki/_gaps.json");

  const [baseCfgStamp, localCfgStamp, budgetStamp, gapsStamp, pageSummary, reviews] = await Promise.all([
    tryFileStampAsync(syncConfigPath),
    tryFileStampAsync(localConfigPath),
    tryFileStampAsync(budgetPath),
    tryFileStampAsync(gapsPath),
    readWorkspacePageSummaryForStatusAsync(root),
    listReviewSummariesAsync(root),
  ]);

  const cfgStampKey = `${syncConfigPath}:${baseCfgStamp ?? "missing"}|${localCfgStamp ?? "missing"}`;
  let config: ReturnType<typeof readSyncConfig> | undefined;
  if (cache.syncConfig && cache.syncConfig.stamp === cfgStampKey) {
    config = cache.syncConfig.value;
  } else {
    config = baseCfgStamp || localCfgStamp ? readSyncConfig(syncConfigPath) : undefined;
    cache.syncConfig = { stamp: cfgStampKey, value: config };
  }

  const production = config?.mode === "production";
  let budgetRecord: ReturnType<typeof readBudget> | undefined;
  const budgetKey = budgetStamp ?? "missing";
  if (cache.budget && cache.budget.stamp === budgetKey) {
    budgetRecord = cache.budget.value;
  } else {
    try {
      budgetRecord = budgetStamp ? readBudget(root) : undefined;
    } catch {
      budgetRecord = undefined;
    }
    cache.budget = { stamp: budgetKey, value: budgetRecord };
  }

  let budget: WikiStatus["budget"];
  let calls: ReturnType<typeof readBudget>["calls"] = [];
  if (budgetRecord) {
    calls = budgetRecord.calls;
    const limitedCalls = budgetRecord.calls.filter((call) => !call.accountingOnly);
    const unknown = limitedCalls.filter((call) => call.state === "unknown").at(-1);
    budget = {
      limitUsd: production ? null : budgetRecord.policy.limitUsd,
      chargedUsd: production
        ? budgetRecord.policy.priorChargedUsd +
          budgetRecord.calls.reduce((sum, call) => sum + (call.costUsd ?? 0), 0)
        : budgetRecord.chargedUsd,
      calls: production ? budgetRecord.calls.length : limitedCalls.length,
      maxCalls: production ? null : budgetRecord.policy.maxCalls,
      paused: production ? false : budgetRecord.paused,
      ...(!production && budgetRecord.paused && unknown
        ? { pauseReason: `${unknown.startedAt.slice(0, 10)} ${unknown.reason ?? ""}` }
        : {}),
    };
  }

  const recorded = calls.filter((call) => call.models && !call.billing);
  const switched = recorded.filter((call) => modelSwitched(call.models));
  const last = switched.at(-1);
  const hop = last?.models && {
    from: last.models.requested ?? "",
    to: answeredBy(last.models) ?? "",
    ...last.models.switches.at(-1),
  };
  const chatProvider = config?.chatProvider ?? "claude";
  const isHttpProvider = chatProvider === "openai-compatible" || chatProvider === "anthropic-compatible";
  // Live check: NEVER cache process.env API key presence.
  const keyStatus =
    isHttpProvider || config?.apiKeyEnv
      ? inspectApiKey(chatProvider, config?.apiKeyEnv, config?.apiBaseUrl)
      : undefined;
  const externalCalls = calls.filter((c) => c.billing === "external").length;
  const models: WikiStatus["models"] = {
    chatProvider,
    ...(config?.chatModel
      ? { chatModel: config.chatModel }
      : chatProvider !== "claude"
        ? { chatModel: defaultModelForProvider(chatProvider, WORK_MODEL) }
        : {}),
    codexCalls: calls.filter((c) => c.billing === "chatgpt").length,
    ...(externalCalls > 0 ? { externalCalls } : {}),
    workModel: config?.chatModel ?? defaultModelForProvider(chatProvider, WORK_MODEL),
    recorded: recorded.length,
    switched: switched.length,
    ...(config?.apiBaseUrl ? { apiBaseUrl: stripUrlCredentials(config.apiBaseUrl) } : {}),
    ...(keyStatus?.apiKeyEnv ? { apiKeyEnv: keyStatus.apiKeyEnv } : {}),
    ...(keyStatus !== undefined ? { hasApiKey: keyStatus.hasApiKey } : {}),
    ...(config?.anthropicVersion ? { anthropicVersion: config.anthropicVersion } : {}),
    ...(config?.claudeCli ? { claudeCli: config.claudeCli } : {}),
    ...(config?.claudeSettingSources !== undefined
      ? { claudeSettingSources: config.claudeSettingSources }
      : {}),
    ...(config?.codexAllowUserConfig ? { codexAllowUserConfig: config.codexAllowUserConfig } : {}),
    ...(config?.harnessCommand
      ? {
          harnessCommand: {
            command: config.harnessCommand.command,
            args: sanitizeHarnessArgs(config.harnessCommand.args ?? []),
          },
        }
      : {}),
    ...(last && hop ? { last: { at: last.startedAt, purpose: last.purpose, ...hop } } : {}),
  };

  let termMatch = cache.termMatch;
  if (!termMatch || termMatch.namesGen !== pageSummary.namesGen) {
    const terms = collectStepTerms();
    const termEntries = terms.map((term) => {
      const page = findPageByName(pageSummary.validPageNames, term);
      return { term, ...(page ? { id: page.id, title: page.title } : {}) };
    });
    termMatch = {
      namesGen: pageSummary.namesGen,
      termEntries,
      missingTerms: termEntries.filter((t) => !t.id).map((t) => t.term),
      totalTerms: terms.length,
    };
    cache.termMatch = termMatch;
  }

  const gapsKey = gapsStamp ?? "missing";
  let gaps: ReturnType<typeof listGaps>;
  if (cache.gaps && cache.gaps.stamp === gapsKey) {
    gaps = cache.gaps.value;
  } else {
    gaps = gapsStamp ? listGaps(root) : [];
    cache.gaps = { stamp: gapsKey, value: gaps };
  }

  return {
    mode: config?.mode ?? "test",
    budget,
    models,
    pages: { ...pageSummary.pageCounts },
    todo: {
      pendingReviews: reviews.filter((r) => r.state === "pending" || r.state === "publishing").length,
      missingTerms: termMatch.missingTerms,
      termEntries: termMatch.termEntries,
      totalTerms: termMatch.totalTerms,
      gaps: gaps.length,
      closedGaps: 0,
      gapEntries: gaps.map((g) => ({
        key: g.key,
        question: g.question,
        state: g.state,
        count: g.count,
        pendingCount: g.pendingCount,
        threshold: g.threshold,
      })),
      mergedGaps: gaps.filter((g) => Boolean(g.aliases?.length)).length,
    },
  };
}

const optionalUrlField = z
  .string()
  .trim()
  .refine((v) => {
    if (v === "") return true;
    if (!/^https?:\/\//i.test(v) || !URL.canParse(v)) return false;
    const parsed = new URL(v);
    return !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
  }, "apiBaseUrl 必须是无凭据、无查询参数的 http/https 地址")
  .optional();

const safeHarnessCommandSchema = harnessCommandSchema.refine(
  (cmd) => !hasSecretHarnessArg(cmd.args),
  "harnessCommand.args 不得包含明文 API 密钥、令牌或含凭据 URL（请改用环境变量）",
);

const modelSelectionSchema = z
  .object({
    chatProvider: z.enum(CHAT_PROVIDERS),
    chatModel: z.string().trim().min(1).max(200).regex(MODEL_ID, "模型名格式不正确"),
    apiBaseUrl: optionalUrlField,
    apiKeyEnv: z
      .string()
      .trim()
      .refine((v) => v === "" || ENV_VAR_NAME_RE.test(v), "apiKeyEnv 必须是合法环境变量名")
      .optional(),
    anthropicVersion: z
      .string()
      .trim()
      .refine((v) => v === "" || ANTHROPIC_VERSION_RE.test(v), "anthropicVersion 格式不正确")
      .optional(),
    claudeCli: z.string().trim().optional(),
    claudeSettingSources: z
      .string()
      .trim()
      .refine((v) => CLAUDE_SETTING_SOURCES_RE.test(v), "claudeSettingSources 格式不正确")
      .optional(),
    codexAllowUserConfig: z.boolean().optional(),
    harnessCommand: safeHarnessCommandSchema.nullable().optional(),
  })
  .strict();

/** Only model & non-secret provider connection fields can be changed from the status panel. Never accepts raw API keys or starts a model. */
export async function saveChatModel(root: string, input: unknown) {
  const selection = modelSelectionSchema.parse(input);
  return new WorkflowStore(root).locked(() => {
    const path = join(root, "wiki/sync.config.local.json");
    const rawCurrent = json(path) ?? {};
    const strippedCurrent = stripRetiredLocalSyncConfigKeys(rawCurrent);
    if (!strippedCurrent || typeof strippedCurrent !== "object" || Array.isArray(strippedCurrent)) {
      throw new Error("sync.config.local.json 必须是 JSON 对象");
    }
    const current = strippedCurrent as Record<string, unknown>;
    const next: Record<string, unknown> = {
      ...current,
      chatProvider: selection.chatProvider,
      chatModel: selection.chatModel,
    };
    const applyOptionalString = (key: "apiBaseUrl" | "apiKeyEnv" | "anthropicVersion" | "claudeCli") => {
      const value = selection[key];
      if (value === undefined) return;
      if (value === "") delete next[key];
      else next[key] = value;
    };
    applyOptionalString("apiBaseUrl");
    applyOptionalString("apiKeyEnv");
    applyOptionalString("anthropicVersion");
    applyOptionalString("claudeCli");
    if (selection.claudeSettingSources !== undefined) {
      if (selection.claudeSettingSources === "") delete next.claudeSettingSources;
      else next.claudeSettingSources = selection.claudeSettingSources;
    }
    if (selection.codexAllowUserConfig !== undefined) {
      if (!selection.codexAllowUserConfig) delete next.codexAllowUserConfig;
      else next.codexAllowUserConfig = true;
    }
    if (selection.harnessCommand !== undefined) {
      if (selection.harnessCommand === null) delete next.harnessCommand;
      else next.harnessCommand = selection.harnessCommand;
    }
    syncConfigSchema.parse({ ...((json(join(root, "wiki/sync.config.json")) as object) ?? {}), ...next });
    atomicText(path, `${JSON.stringify(next, null, 2)}\n`);
    markWorkspaceDirty(root, ["sync.config.local.json"]);
    return selection;
  });
}

export async function handleStatus(
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
): Promise<boolean> {
  const url = parseWikiUrl(req, res);
  if (!url) return true;
  const pathname = url.pathname;
  if (pathname === "/api/wiki/status/model") {
    try {
      if (req.method !== "POST") throw new HttpError(405, "需要 POST");
      checkWriter(req);
      send(res, 200, await saveChatModel(root, await readJson(req)));
    } catch (error) {
      send(res, error instanceof HttpError ? error.status : error instanceof z.ZodError ? 400 : 503, {
        error: error instanceof z.ZodError ? "请选择接入方式，并填写有效模型名" : String(error),
      });
    }
    return true;
  }
  if (pathname !== "/api/wiki/status") return false;
  if (req.method !== "GET") send(res, 405, { error: "需要 GET" });
  else
    try {
      checkLocalReader(req);
      send(res, 200, await readStatusAsync(root));
    } catch (error) {
      send(res, error instanceof HttpError ? error.status : 503, { error: String(error) });
    }
  return true;
}
