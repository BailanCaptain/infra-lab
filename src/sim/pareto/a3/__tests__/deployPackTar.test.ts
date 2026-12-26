import { expect, it } from "vitest";
import { deployPackTar } from "../deployPackTar";
import { GLM52_BASELINE_SCRIPT, GLM52_CHALLENGE_ID } from "../glm52ChallengePreset";
import { restoreExperiment, saveExperiment } from "../workbenchExperiment";
import { DEPLOYMENT_DEFAULTS, DUAL_DECODE, defaultRuntimeLoad } from "../workbenchSnapshots";
import { evaluateWorkbenchDeployment } from "../workbenchTrace";

const model = { presetId: GLM52_CHALLENGE_ID };
const load = defaultRuntimeLoad("pd");
function fixture(dual: boolean) {
  return evaluateWorkbenchDeployment({
    model,
    scriptText: `${GLM52_BASELINE_SCRIPT}\n# SECRET_TOKEN=private-data; $(touch /tmp/not-executed)`,
    overrides: { ...DEPLOYMENT_DEFAULTS, ...(dual ? DUAL_DECODE : {}) },
  });
}
it.each([true, false])("POSIX tar 校验和、权限、拓扑、端口、脱敏，双实例=%s", (dual) => {
  const report = fixture(dual),
    tar = deployPackTar(report);
  const read = (i: number, len: number) =>
    new TextDecoder().decode(tar.slice(i, i + len)).replace(/\0.*$/s, "");
  const files = new Map<string, string>();
  expect(tar.length % 512).toBe(0);
  for (let i = 0; i < tar.length - 1024; ) {
    const name = read(i, 100),
      size = parseInt(read(i + 124, 12), 8);
    const checksum = tar.slice(i, i + 512).reduce((s, b, k) => s + (k >= 148 && k < 156 ? 32 : b), 0);
    expect(parseInt(read(i + 148, 8), 8)).toBe(checksum);
    expect(read(i + 257, 6)).toBe("ustar");
    expect(parseInt(read(i + 100, 8), 8)).toBe(name.endsWith(".sh") ? 0o755 : 0o644);
    files.set(name, read(i + 512, size));
    i += 512 + Math.ceil(size / 512) * 512;
  }
  expect(tar.slice(-1024).every((v) => v === 0)).toBe(true);
  const text = [...files.values()].join("\n");
  expect(text).not.toMatch(/SECRET_TOKEN|private-data|not-executed|\/models\/GLM/);
  expect([...files.keys()].filter((k) => k.startsWith("launch/"))).toHaveLength(5);
  const ports = [...text.matchAll(/--port (\d+)/g)].map((m) => m[1]);
  expect(new Set(ports).size).toBe(5);
  expect(files.has("motor/env.json") && files.has("verification/acceptance.md")).toBe(true);
  expect(JSON.parse(files.get("motor/user_config.json")!).motor_deploy_config.d_instances_num).toBe(
    dual ? 2 : 1,
  );
  expect(JSON.parse(files.get("verification/expected-capacity.json")!).ranks).toHaveLength(80);
});
it("安全实验 JSON 只恢复结构化配置，拒绝二次注入与越界", () => {
  const a = fixture(true);
  const raw = saveExperiment(a, model, load, [{ arrivalMs: 0, input: 128, output: 16 }]);
  expect(raw).not.toMatch(/private-data|scriptText/);
  const restored = restoreExperiment(JSON.parse(raw));
  expect(restored.load).toEqual(load);
  expect(evaluateWorkbenchDeployment(restored).effectiveConfig).toEqual(a.effectiveConfig);
  const obj = JSON.parse(raw);
  obj.overrides.tpSize = "1;echo UNSAFE";
  expect(() => restoreExperiment(obj)).toThrow();
  obj.overrides.tpSize = 65536;
  expect(() => restoreExperiment(obj)).toThrow();
  expect(() => restoreExperiment({ ...JSON.parse(raw), scriptText: "echo" })).toThrow();
});
