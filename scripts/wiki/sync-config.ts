import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  CHAT_PROVIDERS,
  type ChatProvider,
  defaultModelForProvider,
} from "../../src/content/wiki/chat-models";
import { MODEL_ID, WORK_MODEL } from "./model-use";
import { workflowPolicySchema } from "./workflow-policy";

export const ENV_VAR_NAME_RE = /^[A-Z_][A-Z0-9_]*$/;
export const CLAUDE_SETTING_SOURCES_RE = /^[a-zA-Z0-9,_-]*$/;
export const ANTHROPIC_VERSION_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export const harnessCommandSchema = z
  .object({
    command: z.string().trim().min(1),
    args: z.array(z.string()).default([]),
  })
  .strict();
export type HarnessCommand = z.infer<typeof harnessCommandSchema>;

export const syncConfigSchema = z
  .object({
    mode: z.enum(["test", "production"]).default("test"),
    seeds: z.string().default("wiki/seeds/vllm-ascend.yaml"),
    python: z.string().min(1).optional(),
    /** 本机 Codex 客户端路径。 */
    codexCli: z.string().min(1).optional(),
    /** 允许 Codex 读取本机用户配置（~/.codex），以支持自定义 Codex harness / 第三方提供商。 */
    codexAllowUserConfig: z.boolean().optional(),
    /** 本机 Claude Code / CCR 客户端路径（支持 Windows npm .cmd 包装器自动解包到 node + cli.js）。 */
    claudeCli: z.string().min(1).optional(),
    /** 透传给 Claude Code 的 --setting-sources（默认 ""，如 "user,local" 以启用 CCR / DeepSeek Anthropic 配置）。 */
    claudeSettingSources: z.string().regex(CLAUDE_SETTING_SOURCES_RE).optional(),
    /** 透传给 Claude Code 子进程的额外环境变量（放 sync.config.local.json，绝不暴露到 /api/wiki/status）。 */
    claudeEnv: z.record(z.string().regex(ENV_VAR_NAME_RE), z.string()).optional(),
    /** OpenAI 兼容或 Anthropic 兼容 HTTP API 根地址（如 https://api.deepseek.com/v1 或 http://127.0.0.1:3456）。 */
    apiBaseUrl: z
      .string()
      .url()
      .refine((u) => /^https?:\/\//i.test(u), "apiBaseUrl 仅支持 http/https 地址")
      .optional(),
    /** 存放 API 密钥的环境变量名（如 DEEPSEEK_API_KEY / OPENAI_API_KEY / ANTHROPIC_AUTH_TOKEN；绝不存明文密钥）。 */
    apiKeyEnv: z.string().regex(ENV_VAR_NAME_RE, "apiKeyEnv 必须是合法环境变量名").optional(),
    /** Anthropic 兼容接口版本头（默认 2023-06-01）。 */
    anthropicVersion: z.string().regex(ANTHROPIC_VERSION_RE).optional(),
    /** 自定义命令行 Harness（shell: false，stdin 传入 prompt，stdout 输出回复）。 */
    harnessCommand: harnessCommandSchema.optional(),
    paid: workflowPolicySchema.optional(),
    /** 全 Wiki 共用的模型；保留 chatModel 字段以兼容原配置 */
    chatModel: z.string().regex(MODEL_ID).optional(),
    chatProvider: z.enum(CHAT_PROVIDERS).default("claude"),
    /** 部署时填接入模型的实际可用窗口；不是知识库或单份材料的容量上限。 */
    contextWindowTokens: z.number().int().min(32768).max(4_000_000).default(128_000),
    outputReserveTokens: z.number().int().min(4096).max(128_000).default(16_384),
  })
  .strict()
  .transform((config) =>
    config.mode === "production"
      ? {
          ...config,
          paid: { accountingOnly: true as const },
        }
      : config,
  );

/**
 * Legacy nightly sync keys that may still sit in an existing developer's untracked
 * `wiki/sync.config.local.json`. Stripped ONLY from `.local.json` (never from shared
 * `wiki/sync.config.json`), while unknown typos in `.local.json` still fail strict parsing.
 */
export const RETIRED_LOCAL_SYNC_CONFIG_KEYS = [
  "fetch",
  "parameters",
  "maxNewParamPages",
  "github",
  "githubRepo",
  "patrolAgeDays",
  "checkUrls",
  "maxTasks",
  "reconcileBatches",
  "driftSample",
] as const;

export function stripRetiredLocalSyncConfigKeys(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const copy = { ...(raw as Record<string, unknown>) };
  for (const key of RETIRED_LOCAL_SYNC_CONFIG_KEYS) delete copy[key];
  return copy;
}

/** Shared defaults plus local overrides for model selection and machine-specific settings. */
export function readSyncConfig(path: string): z.output<typeof syncConfigSchema> {
  const read = (file: string) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
  const shared = read(path);
  syncConfigSchema.parse(shared);
  const local = stripRetiredLocalSyncConfigKeys(read(path.replace(/\.json$/, ".local.json")));
  syncConfigSchema.parse(local);
  return syncConfigSchema.parse({
    ...(shared as Record<string, unknown>),
    ...(local as Record<string, unknown>),
  });
}

export const isProduction = (root: string) =>
  readSyncConfig(join(root, "wiki/sync.config.json")).mode === "production";

export const configuredWorkflowPolicy = (root: string, limits: unknown) =>
  workflowPolicySchema.parse(isProduction(root) ? { accountingOnly: true } : limits);

export interface ModelSelectionConfig {
  provider: ChatProvider;
  model: string;
  codexCli?: string;
  codexAllowUserConfig?: boolean;
  claudeCli?: string;
  claudeSettingSources?: string;
  apiBaseUrl?: string;
  apiKeyEnv?: string;
  anthropicVersion?: string;
  harnessCommand?: HarnessCommand;
}

/** Non-secret selection metadata persisted in jobs/drops. Never includes API key values or claudeEnv secrets. */
export function selectedModel(root: string): ModelSelectionConfig {
  const config = readSyncConfig(join(root, "wiki/sync.config.json"));
  return {
    provider: config.chatProvider,
    model: config.chatModel ?? defaultModelForProvider(config.chatProvider, WORK_MODEL),
    ...(config.codexCli ? { codexCli: config.codexCli } : {}),
    ...(config.codexAllowUserConfig ? { codexAllowUserConfig: config.codexAllowUserConfig } : {}),
    ...(config.claudeCli ? { claudeCli: config.claudeCli } : {}),
    ...(config.claudeSettingSources !== undefined
      ? { claudeSettingSources: config.claudeSettingSources }
      : {}),
    ...(config.apiBaseUrl ? { apiBaseUrl: config.apiBaseUrl } : {}),
    ...(config.apiKeyEnv ? { apiKeyEnv: config.apiKeyEnv } : {}),
    ...(config.anthropicVersion ? { anthropicVersion: config.anthropicVersion } : {}),
    ...(config.harnessCommand ? { harnessCommand: config.harnessCommand } : {}),
  };
}

/** Read runtime-only claudeEnv overrides without serializing them into batches, reviews, or status endpoints. */
export function readClaudeEnv(root: string): Record<string, string> | undefined {
  const config = readSyncConfig(join(root, "wiki/sync.config.json"));
  return config.claudeEnv;
}
