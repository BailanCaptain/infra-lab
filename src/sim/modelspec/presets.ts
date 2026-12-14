/** 兼容原有教学预设，配置及出处统一取自快照清单。 */
import { parseHfConfig } from "./parseHfConfig";
import { findSnapshot, requireSnapshot } from "./presets/snapshots";
import type { ModelSpec } from "./types";

export interface ModelPreset {
  id: string;
  name: string;
  hfRepo: string;
  configUrl: string;
  raw: unknown;
  /** 官方公布的参数量（用于 golden 测试与页面对照）[S] */
  official: { totalParams: number; nonEmbeddingParams?: number; activatedParams?: number; source: string };
}

function snapshotFields(id: string) {
  const { name, repo, configUrl, raw } = requireSnapshot(id);
  return { id, name, hfRepo: repo, configUrl, raw };
}
export const MODEL_PRESETS: ModelPreset[] = [
  {
    ...snapshotFields("qwen3-0.6b"),
    official: {
      totalParams: 0.6e9,
      nonEmbeddingParams: 0.44e9,
      source: "https://huggingface.co/Qwen/Qwen3-0.6B（模型卡：0.6B 总参数，0.44B 非 embedding）",
    },
  },
  {
    ...snapshotFields("qwen3-8b"),
    official: {
      totalParams: 8.2e9,
      nonEmbeddingParams: 6.95e9,
      source: "https://huggingface.co/Qwen/Qwen3-8B（模型卡：8.2B 总参数，6.95B 非 embedding）",
    },
  },
  {
    ...snapshotFields("qwen3-30b-a3b"),
    official: {
      totalParams: 30.5e9,
      activatedParams: 3.3e9,
      source: "https://huggingface.co/Qwen/Qwen3-30B-A3B（模型卡：30.5B 总参数，3.3B 激活参数）",
    },
  },
  {
    ...snapshotFields("qwen3-32b"),
    official: {
      totalParams: 32.8e9,
      nonEmbeddingParams: 31.2e9,
      source: "https://huggingface.co/Qwen/Qwen3-32B（模型卡：32.8B 总参数，31.2B 非 embedding）",
    },
  },
  {
    ...snapshotFields("qwen3-235b-a22b"),
    official: {
      totalParams: 235e9,
      activatedParams: 22e9,
      source: "https://huggingface.co/Qwen/Qwen3-235B-A22B（模型卡：235B 总参数，22B 激活参数）",
    },
  },
];

const cache = new Map<string, ModelSpec>();
export function getPresetSpec(id: string): ModelSpec {
  const hit = cache.get(id);
  if (hit) return hit;
  const p = findSnapshot(id);
  if (!p) throw new Error(`未知预设模型 ${id}`);
  const spec = parseHfConfig(p.raw, { id: p.id, name: p.name, sourceUrl: p.configUrl });
  cache.set(p.id, spec);
  return spec;
}
