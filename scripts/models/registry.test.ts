import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { snapshots } from "../../src/sim/modelspec/presets/snapshots";
import { boundedJson, fetchSnapshot, missingModels } from "./hub";
import {
  checksum,
  filename,
  install,
  loadRegistry,
  repoName,
  type Snapshot,
  validateManifest,
} from "./registry";
import { inspectConfig } from "./verify";

const { configUrl: _, raw, ...pin } = snapshots.find((s) => s.id === "qwen3-8b")!;
const sample: Snapshot = { ...pin, raw };

it("pins the commit actually served and never fetches model code", async () => {
  const urls: string[] = [];
  const request: typeof fetch = async (url) => {
    urls.push(String(url));
    return Response.json(raw, { headers: { "x-repo-commit": pin.revision } });
  };
  const result = await fetchSnapshot(pin.repo, { request });
  expect(urls).toEqual(["https://huggingface.co/Qwen/Qwen3-8B/resolve/main/config.json"]);
  expect(result).toMatchObject({ id: pin.id, sha256: pin.sha256, revision: pin.revision });
  await expect(fetchSnapshot(pin.repo, { request, revision: "1".repeat(40) })).rejects.toThrow(
    "X-Repo-Commit",
  );
  await expect(fetchSnapshot(pin.repo, { request: async () => Response.json(raw) })).rejects.toThrow(
    "X-Repo-Commit",
  );
  await expect(fetchSnapshot(pin.repo, { request, revision: "../main" })).rejects.toThrow("revision");
  for (const bad of [
    "../test",
    "a/b/c",
    "org/aux",
    "org/.",
    "a/..",
    "https://example.org/example",
    "a/b?raw",
  ]) {
    expect(() => repoName(bad)).toThrow();
  }
});
it("limits sizes on both Content-Length and the actual decoded stream", async () => {
  await expect(boundedJson(new Response("{}", { headers: { "Content-Length": "300" } }), 5)).rejects.toThrow(
    "大小限制",
  );
  await expect(boundedJson(new Response('{"abc":"abcdef"}'), 5)).rejects.toThrow("大小限制");
  await expect(boundedJson(Response.json([1]))).rejects.toThrow("对象");
  await expect(boundedJson(new Response("", { status: 404 }))).rejects.toThrow("404");
});
it("hashes JSON values and array order, checks duplicate keys and valid dates", () => {
  expect(checksum({ b: [4, 5], a: { n: 5, x: 1 } })).toBe(checksum({ a: { x: 1, n: 5 }, b: [4, 5] }));
  expect(checksum({ b: [4, 5] })).not.toBe(checksum({ b: [5, 4] }));
  expect(() => checksum({ invalid: Infinity })).toThrow();
  expect(() => validateManifest([{ ...pin, checked: "2026-02-30" }])).toThrow("核验日期");
  expect(() => validateManifest([{ ...pin, revision: "main" }])).toThrow("commit");
  expect(() => validateManifest([pin, { ...pin, id: "other", name: "x", repo: "Other/Qwen3-8B" }])).toThrow(
    "重名",
  );
});
it("installs only validated pins and catches stale, orphaned or modified files without network access", () => {
  const dir = mkdtempSync(join(tmpdir(), "lab-snapshots-"));
  try {
    install(dir, [], [sample]);
    const loaded = loadRegistry(dir);
    expect(loaded).toEqual([sample]);
    expect(() => install(dir, loaded, [{ ...sample, repo: "Else/Fake" }])).toThrow("复用");
    expect(() => install(dir, loaded, [{ ...sample, sha256: "0".repeat(64) }])).toThrow("同一版本");
    const text = readFileSync(join(dir, "configFiles.ts"), "utf8");
    writeFileSync(join(dir, "configFiles.ts"), text + "//changed");
    expect(() => loadRegistry(dir)).toThrow("configFiles");
    writeFileSync(join(dir, "configFiles.ts"), text);
    const file = join(dir, filename(pin));
    const original = readFileSync(file);
    writeFileSync(file, "{}");
    expect(() => loadRegistry(dir)).toThrow("SHA-256");
    writeFileSync(file, original);
    writeFileSync(join(dir, "stray.config.json"), "{}");
    expect(() => loadRegistry(dir)).toThrow("未登记");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("blocks unknown structural fields during catalog admission", () => {
  expect(inspectConfig(raw)).toMatchObject({ layers: 36, total: 8190735360 });
  expect(() => inspectConfig({ ...raw, new_tensor_dim: 512 })).toThrow("new_tensor_dim");
  expect(() => inspectConfig({ ...raw, mtp_use_dedicated_embeddings: true })).toThrow(
    "mtp_use_dedicated_embeddings",
  );
});
it("expands group entries, combines device evidence and retains retirement status", () => {
  const table =
    "version,model,hardware,state\nv1,Qwen3-Dense,A2/A3,yes\nv1,DeepSeek-V3/3.1,A3,retired\nv2,Qwen3-Dense,310P,yes";
  const results = missingModels(table, [sample]);
  expect(results).toHaveLength(7);
  expect(results.find((s) => s.repo === "Qwen/Qwen3-4B")?.coverage).toEqual(["v1 A2/A3 yes", "v2 310P yes"]);
  expect(results.find((s) => s.repo === "deepseek-ai/DeepSeek-V3.1")?.coverage).toEqual(["v1 A3 retired"]);
  expect(missingModels(table, [sample], "v2")).toHaveLength(5);
  expect(() => missingModels(table, [sample], "v3")).toThrow("版本未登记");
});
