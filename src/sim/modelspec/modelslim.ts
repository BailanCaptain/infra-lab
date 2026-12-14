import type { Model } from "./catalog";
import data from "./presets/modelslim.json";
import { expandTags, type SlimRecipe } from "./slimRecipe";

export const weightCatalog: readonly SlimRecipe[] = data as unknown as SlimRecipe[];

export function checkpoints(model: Model) {
  if (model.origin.kind !== "snapshot" && model.origin.kind !== "hub") return [];
  return weightCatalog.filter((e) => e.model === model.id && e.baseRevision === model.origin.revision);
}
export function checkpointUrl(e: Pick<SlimRecipe, "repo" | "revision">) {
  return `https://modelscope.cn/models/${e.repo}/files?Revision=${e.revision}`;
}
/** Public revision selection is restricted to the reviewed catalog.
 * An uploaded file with the same user-supplied URL is a local declaration. */
export function bindCheckpoint(model: Model, revision: string): Model {
  const entry = checkpoints(model).find((e) => e.revision === revision);
  if (!entry) throw Error("权重提交与当前模型不匹配，或本版尚未收录该权重。");
  if (entry.duplicateKeys?.length) throw Error("分片中存在同名权重，暂不提供绑定。");
  const hint = expandTags(entry);
  return {
    ...model,
    quant: { kind: "modelscope", repo: entry.repo, revision, descriptionSha256: entry.descriptionSha256 },
    source: { ...model.source, quantPrecisionMap: hint.precisionMap, quantHint: hint },
  };
}
