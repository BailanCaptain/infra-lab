import { afterEach, expect, it, vi } from "vitest";
import { catalog, DEFAULT_MODEL_ID } from "../../../sim/modelspec/catalog";
import { evaluateDeployPlan } from "../../../sim/modelspec/deployCalculator";
import { fetchHubConfig, hubRepo, importConfig, withQuant } from "./importModel";

const q = catalog.find((m) => m.id === DEFAULT_MODEL_ID)!;
afterEach(() => vi.unstubAllGlobals());

it.each(catalog.map((m) => [m.name, m] as const))(
  "can import %s independently with identical layer shapes and rank memory",
  (_, m) => {
    const copy = importConfig(
      JSON.stringify({
        ...(m.raw as object),
        _name_or_path: "/private/secret",
        auto_map: { untrusted: "secret" },
      }),
    );
    expect(copy.spec.layers).toEqual(m.spec.layers);
    expect(JSON.stringify(copy.raw)).not.toContain("secret");
    const solve = (model: typeof q) =>
      evaluateDeployPlan({
        cardId: "a3-die64g",
        model: model.spec,
        tpSize: 4,
        dpSize: 2,
        enableEp: model.moe,
        weightPrecision: "w4a8",
      });
    const a = solve(m),
      b = solve(copy);
    expect(a.stages.map((s) => s.pointEstimateBytes)).toEqual(b.stages.map((s) => s.pointEstimateBytes));
    expect(a.fourQuestions.q2Capacity).toEqual(b.fourQuestions.q2Capacity);
  },
);
it("binds ModelSlim mixed precision to the correct text tower, including GDN QKV", () => {
  const mixed = withQuant(
    q,
    JSON.stringify({
      model_quant_type: "W4A8",
      "model.layers.0.linear_attn.in_proj_qkv.weight": "FLOAT",
      "model.layers.0.linear_attn.in_proj_z.weight": "W8A8",
    }),
  );
  expect(mixed.source.quantPrecisionMap?.layers[0]?.modules).toEqual({
    qkv_proj: "FLOAT",
    linear_z_proj: "W8A8",
  });
  expect(mixed.source.quantPrecisionMap?.layers[0]?.modules.linear_b_proj).toBeUndefined();
  expect(q.source.quantPrecisionMap).toBeUndefined();
  expect(() => withQuant(q, '{"model.layers.99.mlp.gate_proj.weight":"W4A8"}')).toThrow(/层号/);
  expect(() => withQuant(q, "{}")).toThrow(/ModelSlim/);
});
it("rejects unsupported, overlong and malformed configs", () => {
  expect(() => importConfig("null")).toThrow();
  expect(() => importConfig('{"model_type":"unsupported"}')).toThrow();
  expect(() => importConfig(" ".repeat(1024 * 1024 + 1))).toThrow(/MiB/);
});
it("pins the upstream revision, fetching only public config.json", async () => {
  const signal = new AbortController().signal;
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify(q.raw), { headers: { "X-Repo-Commit": q.origin.revision! } }),
    )
    .mockResolvedValueOnce(new Response("{}"));
  vi.stubGlobal("fetch", fetcher);
  const result = await fetchHubConfig("https://huggingface.co/Qwen/Qwen3.5-397B-A17B/", "main", signal);
  expect(fetcher).toHaveBeenCalledWith(
    "https://huggingface.co/Qwen/Qwen3.5-397B-A17B/resolve/main/config.json",
    { credentials: "omit", referrerPolicy: "no-referrer", signal },
  );
  expect(importConfig(result.json, result.origin).url).toEqual(q.url);
  await expect(fetchHubConfig("Qwen/Example", "main", signal)).rejects.toThrow(/提交号/);
  for (const uri of ["https://elsewhere.org/Qwen/Example", "../models", "abc/a?token=1", "org/abc/main"])
    expect(() => hubRepo(uri)).toThrow();
});

it("recovers a catalog revision only for identical public config and an exact trusted source", () => {
  for (const m of catalog.filter((entry) => entry.origin.revision)) {
    const origin = { ...m.origin, kind: "hub" as const };
    const json = JSON.stringify(m.raw);
    const same = importConfig(json, origin);
    expect(same.id, m.name).toBe(m.id);
    expect(same.origin.kind).toBe("hub");
    expect(importConfig(json, { ...origin, kind: "local" }).id).not.toBe(m.id);
    expect(importConfig(json, { ...origin, revision: "a".repeat(40) }).id).not.toBe(m.id);
    expect(importConfig(json, { ...origin, repo: "Someone/Other" }).id).not.toBe(m.id);
  }
  const bad = JSON.parse(JSON.stringify(q.raw));
  bad.text_config.hidden_size *= 2;
  expect(importConfig(JSON.stringify(bad), { ...q.origin, kind: "hub" }).id).not.toBe(q.id);
});

it("limits pasted text by UTF-8 byte length", () => {
  const json = JSON.stringify({ ...(q.raw as object), padding: "长".repeat(350_000) });
  expect(() => importConfig(json)).toThrow(/1 MiB/);
});
