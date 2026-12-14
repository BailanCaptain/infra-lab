import {
  createSimJsonLoader,
  createSyncedArrayBinding,
  SimDataLoadError,
  type SimJsonLoaderOptions,
} from "../shared/simJsonLoader";
import type { Model } from "./catalog";
import { expandTags, type SlimRecipe } from "./slimRecipe";

const modelslimAssetUrl = new URL("./presets/modelslim.json", import.meta.url);

export const modelslimLoader = createSimJsonLoader<readonly SlimRecipe[]>(
  "modelslim",
  modelslimAssetUrl,
  (raw) => {
    if (!Array.isArray(raw)) throw Error("公开权重目录格式无效");
    return raw as unknown as readonly SlimRecipe[];
  },
);

export const ensureModelslimLoaded = (opts?: SimJsonLoaderOptions): Promise<readonly SlimRecipe[]> =>
  modelslimLoader.ensureLoaded(opts);
export const isModelslimLoaded = (): boolean => modelslimLoader.isLoaded();
export const tryGetWeightCatalog = (opts?: SimJsonLoaderOptions): readonly SlimRecipe[] | null =>
  modelslimLoader.tryGet(opts);
export const getWeightCatalog = (opts?: SimJsonLoaderOptions): readonly SlimRecipe[] =>
  modelslimLoader.getOrThrow(opts);

export const weightCatalog: readonly SlimRecipe[] = createSyncedArrayBinding(
  modelslimLoader,
  () => modelslimLoader.tryGet() ?? [],
);

export function checkpoints(model: Model): SlimRecipe[] {
  if (model.origin.kind !== "snapshot" && model.origin.kind !== "hub") return [];
  const catalog = modelslimLoader.tryGet();
  return catalog
    ? catalog.filter((e) => e.model === model.id && e.baseRevision === model.origin.revision)
    : [];
}

export function checkpointUrl(e: Pick<SlimRecipe, "repo" | "revision">) {
  return `https://modelscope.cn/models/${e.repo}/files?Revision=${e.revision}`;
}

/** Public revision selection is restricted to the reviewed catalog.
 * An uploaded file with the same user-supplied URL is a local declaration. */
export function bindCheckpoint(model: Model, revision: string): Model {
  const catalog = modelslimLoader.tryGet();
  if (catalog === null) {
    throw (
      modelslimLoader.getError() ??
      new SimDataLoadError("modelslim", "公开权重校验目录尚未载入完成，请稍候或联网后重试。")
    );
  }
  const entry =
    model.origin.kind === "snapshot" || model.origin.kind === "hub"
      ? catalog.find(
          (e) => e.model === model.id && e.baseRevision === model.origin.revision && e.revision === revision,
        )
      : undefined;
  if (!entry) throw Error("权重提交与当前模型不匹配，或本版尚未收录该权重。");
  if (entry.duplicateKeys?.length) throw Error("分片中存在同名权重，暂不提供绑定。");
  const hint = expandTags(entry);
  return {
    ...model,
    quant: { kind: "modelscope", repo: entry.repo, revision, descriptionSha256: entry.descriptionSha256 },
    source: { ...model.source, quantPrecisionMap: hint.precisionMap, quantHint: hint },
  };
}
