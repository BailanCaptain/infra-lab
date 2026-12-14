import { beforeEach, describe, expect, it, vi } from "vitest";
import { WORK_MODEL } from "./model-use";
import { RESTRICTED_OUTPUT_LIMIT_BYTES, restrictedArgs, runRestrictedClaude } from "./restricted-claude";

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), command: vi.fn() }));
vi.mock("./claude-cli", () => ({ spawnClaude: mocks.spawn, resolveClaudeCommand: mocks.command }));
const req = () => ({
  id: "a",
  cwd: "fixture",
  stdin: "clean input",
  args: restrictedArgs("rules", 1),
  timeoutMs: 1000,
  allowedWrites: [],
});
const success = { type: "result", is_error: false, result: "markdown", total_cost_usd: 0.2 };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.command.mockReturnValue({ command: "native", shell: false });
});
function transport(events: unknown[]) {
  mocks.spawn.mockImplementation(async (_req, onLine) => {
    for (const event of events) onLine(JSON.stringify(event));
    return { id: "a", ok: true, exitCode: 0, costUsd: 0.2, stderrTail: "" };
  });
}
describe("restricted CLI contract", () => {
  it("preserves the provider failure diagnostic without accepting it as a draft", async () => {
    mocks.spawn.mockImplementation(async (_req, onLine) => {
      onLine(
        JSON.stringify({ type: "result", is_error: true, result: "Usage limit reached", total_cost_usd: 0 }),
      );
      return { id: "a", ok: false, exitCode: 1, costUsd: 0, stderrTail: "", reason: "exit 1" };
    });
    const result = await runRestrictedClaude(req());
    expect(result).toMatchObject({ ok: false, reason: "exit 1: Usage limit reached", costUsd: 0 });
    expect(result.output).toBeUndefined();
  });
  it("returns text only after one successful final result", async () => {
    transport([success]);
    expect(await runRestrictedClaude(req())).toMatchObject({ ok: true, output: "markdown", costUsd: 0.2 });
  });
  it("preserves a CCR route as one argument without weakening the Drop execution profile", async () => {
    const model = "openrouter,qwen/qwen3-coder:free";
    transport([success]);
    const request = { ...req(), model, args: restrictedArgs("rules", 1, model) };
    expect(await runRestrictedClaude(request)).toMatchObject({ ok: true, output: "markdown" });
    const invoked = mocks.spawn.mock.calls[0]![0];
    expect(invoked.args[invoked.args.indexOf("--model") + 1]).toBe(model);
    expect(invoked.args[invoked.args.indexOf("--tools") + 1]).toBe("");
    expect(invoked.args[invoked.args.indexOf("--setting-sources") + 1]).toBe("");
  });
  it.each([
    [],
    [success, success],
    [{ ...success, is_error: true }],
    [{ type: "assistant", message: { content: [{ type: "tool_use", name: "Read" }] } }, success],
    [{ type: "assistant", message: { content: [null] } }, success],
    [{ ...success, result: "x".repeat(RESTRICTED_OUTPUT_LIMIT_BYTES + 1) }],
  ])("rejects malformed or tool-using streams", async (...events) => {
    transport(events);
    expect((await runRestrictedClaude(req())).ok).toBe(false);
  });
  it("refuses extra permissions and shell fallback without spawning", async () => {
    expect((await runRestrictedClaude({ ...req(), args: [...req().args, "--add-dir", "private"] })).ok).toBe(
      false,
    );
    mocks.command.mockReturnValue({ command: "claude", shell: true });
    expect((await runRestrictedClaude(req())).ok).toBe(false);
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});

// 用户 09-23 定：夜间任务固定用 Opus 5.5。夜间除复测以外的付费调用（诊断、判定、整合、交叉审视、抽检、编译）
// 都走这个受限启动器；不固定时用的是 CLI 自带的默认模型，CLI 一升级就可能悄悄换掉
describe("受限启动器固定作答模型", () => {
  it("参数里带 --model，值取 WORK_MODEL", () => {
    const args = restrictedArgs("rules", 1);
    expect(args[args.indexOf("--model") + 1]).toBe(WORK_MODEL);
    expect(WORK_MODEL).toBe("claude-opus-5-5[1m]");
  });
  it("缺了模型或换了模型的请求一律拒绝，不启动进程", async () => {
    const args = restrictedArgs("rules", 1);
    const at = args.indexOf("--model");
    for (const bad of [
      [...args.slice(0, at), ...args.slice(at + 2)],
      args.map((a, i) => (i === at + 1 ? "claude-opus-5" : a)),
    ]) {
      const result = await runRestrictedClaude({ ...req(), args: bad });
      expect(result).toMatchObject({ ok: false, reason: "受限编译配置不匹配" });
    }
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});
