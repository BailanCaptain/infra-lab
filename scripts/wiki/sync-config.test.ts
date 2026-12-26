import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readSyncConfig } from "./sync-config";

const dir = () => mkdtempSync(join(tmpdir(), "wiki-sync-config-"));

it("只有共享配置时照原样解析默认字段", () => {
  const d = dir();
  writeFileSync(join(d, "sync.config.json"), JSON.stringify({ contextWindowTokens: 64_000 }));
  expect(readSyncConfig(join(d, "sync.config.json"))).toMatchObject({
    mode: "test",
    seeds: "wiki/seeds/vllm-ascend.yaml",
    contextWindowTokens: 64_000,
  });
  expect(readSyncConfig(join(d, "sync.config.json")).python).toBeUndefined();
});

it("carries the machine-specific Codex executable into the shared model selection", () => {
  const d = dir();
  writeFileSync(
    join(d, "sync.config.local.json"),
    JSON.stringify({ chatProvider: "codex", codexCli: process.execPath }),
  );
  expect(readSyncConfig(join(d, "sync.config.json")).codexCli).toBe(process.execPath);
});

it("旁边的 sync.config.local.json 盖在共享配置上——本机的解释器路径放那里，不进仓库", () => {
  const d = dir();
  writeFileSync(join(d, "sync.config.json"), JSON.stringify({ mode: "production" }));
  writeFileSync(join(d, "sync.config.local.json"), JSON.stringify({ python: "C:/envs/wiki/python.exe" }));
  expect(readSyncConfig(join(d, "sync.config.json"))).toMatchObject({
    mode: "production",
    python: "C:/envs/wiki/python.exe",
    paid: { accountingOnly: true },
  });
});

it("共享 sync.config.json 严格拒绝已退役夜间字段；本机 sync.config.local.json 兼容剥离旧夜间键但仍拦截未知拼写错误", () => {
  const d = dir();
  for (const legacyField of [
    { fetch: true },
    { parameters: true },
    { maxNewParamPages: 5 },
    { github: true },
    { githubRepo: "vllm-project/vllm-ascend" },
    { patrolAgeDays: 30 },
    { checkUrls: true },
    { maxTasks: 3 },
    { reconcileBatches: 2 },
    { driftSample: 5 },
  ]) {
    writeFileSync(join(d, "sync.config.json"), JSON.stringify(legacyField));
    writeFileSync(join(d, "sync.config.local.json"), "{}");
    expect(() => readSyncConfig(join(d, "sync.config.json"))).toThrow();
  }

  // Existing developer machine with legacy nightly keys in untracked sync.config.local.json keeps working
  writeFileSync(join(d, "sync.config.json"), JSON.stringify({ mode: "production" }));
  writeFileSync(
    join(d, "sync.config.local.json"),
    JSON.stringify({
      chatProvider: "codex",
      chatModel: "gpt-6-astra",
      fetch: true,
      parameters: true,
      maxNewParamPages: 5,
      github: true,
      githubRepo: "vllm-project/vllm-ascend",
      patrolAgeDays: 30,
      checkUrls: true,
      maxTasks: 0,
      reconcileBatches: 0,
      driftSample: 0,
    }),
  );
  const parsed = readSyncConfig(join(d, "sync.config.json"));
  expect(parsed).toMatchObject({
    mode: "production",
    chatProvider: "codex",
    chatModel: "gpt-6-astra",
  });
  expect("maxTasks" in parsed).toBe(false);
  expect("fetch" in parsed).toBe(false);

  // Unknown typos in sync.config.local.json must still fail strict validation
  writeFileSync(join(d, "sync.config.local.json"), JSON.stringify({ pyhton: "typo", maxTasks: 0 }));
  expect(() => readSyncConfig(join(d, "sync.config.json"))).toThrow();
});

it("问答模型 chatModel 可以写在本机覆盖里；不像模型名的值直接报错", () => {
  const d = dir();
  writeFileSync(join(d, "sync.config.json"), "{}");
  expect(readSyncConfig(join(d, "sync.config.json")).chatModel).toBeUndefined();
  writeFileSync(join(d, "sync.config.local.json"), JSON.stringify({ chatModel: "claude-fable-5-1" }));
  expect(readSyncConfig(join(d, "sync.config.json")).chatModel).toBe("claude-fable-5-1");
  writeFileSync(
    join(d, "sync.config.local.json"),
    JSON.stringify({ chatProvider: "claude", chatModel: "openrouter,qwen/qwen3-coder:free" }),
  );
  expect(readSyncConfig(join(d, "sync.config.json"))).toMatchObject({
    chatProvider: "claude",
    chatModel: "openrouter,qwen/qwen3-coder:free",
  });
  writeFileSync(join(d, "sync.config.local.json"), JSON.stringify({ chatModel: "--tools x" }));
  expect(() => readSyncConfig(join(d, "sync.config.json"))).toThrow();
});
