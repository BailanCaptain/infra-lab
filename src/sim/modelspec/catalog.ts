import { analyzeParams } from "./analyze";
import { WAVE4_DEMO_PRESETS } from "./deployCalculator";
import { EXTENDED_MODEL_PRESETS, type ResolvedModelSource, resolveModelFromPreset } from "./modelResolution";
import { findSnapshot } from "./presets/snapshots";

export const DEFAULT_MODEL_ID = "qwen3.5-397b-a17b";

export interface ConfigOrigin {
  kind: "snapshot" | "excerpt" | "example" | "local" | "hub" | "estimate";
  repo?: string;
  revision?: string;
  checked?: string;
}
export function describeModel(id: string, source: ResolvedModelSource, origin: ConfigOrigin, raw: unknown) {
  const { spec } = source;
  const params = analyzeParams(spec);
  const moe = spec.layers.some((l) => l.mlp.kind === "moe");
  const url =
    origin.repo && origin.revision
      ? `https://huggingface.co/${origin.repo}/blob/${origin.revision}/config.json`
      : undefined;
  const tables = params.items.find((item) => item.id === "engram_tables")?.count ?? 0;
  return {
    id,
    name: source.displayName,
    source,
    origin,
    url,
    raw,
    spec,
    moe,
    params,
    tables,
    backbone: params.total - tables,
  };
}
export type Model = ReturnType<typeof describeModel> & {
  quant?:
    | { kind?: "local"; modules: string; repo?: string; revision?: string }
    | {
        kind: "modelscope";
        repo: string;
        revision: string;
        descriptionSha256: string;
      }
    | undefined;
};

export const catalog: Model[] = EXTENDED_MODEL_PRESETS.map((item) => {
  const id = item.id;
  const source = resolveModelFromPreset(id);
  const snapshot = findSnapshot(id);
  const raw = snapshot?.raw ?? item.rawConfig ?? WAVE4_DEMO_PRESETS.find((p) => p.id === id)?.config;
  const origin: ConfigOrigin = snapshot
    ? { kind: "snapshot", repo: snapshot.repo, revision: snapshot.revision, checked: snapshot.checked }
    : { kind: "example" };
  return describeModel(id, source, origin, raw);
}).sort(
  (a, b) =>
    Number(b.id === DEFAULT_MODEL_ID) - Number(a.id === DEFAULT_MODEL_ID) ||
    Number(a.origin.kind === "example") - Number(b.origin.kind === "example") ||
    b.params.total - a.params.total,
);
export const getCatalogModel = (id: string) => catalog.find((m) => m.id === id);
