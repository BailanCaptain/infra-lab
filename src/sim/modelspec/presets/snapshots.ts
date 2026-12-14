import { configs } from "./configFiles";
import manifest from "./manifest.json";

export const snapshots = manifest.map((entry) => {
  const raw = configs[entry.id];
  if (!raw) throw new Error(`缺少配置快照 ${entry.id}，请运行 pnpm models:check`);
  return {
    ...entry,
    raw,
    configUrl: `https://huggingface.co/${entry.repo}/blob/${entry.revision}/config.json`,
  };
});
export function findSnapshot(token: string) {
  const key = token.trim().toLowerCase();
  return snapshots.find(
    (s) =>
      s.id === key ||
      s.repo.toLowerCase() === key ||
      s.name.toLowerCase() === key ||
      s.repo.split("/")[1]!.toLowerCase() === key,
  );
}
export function requireSnapshot(id: string) {
  const snapshot = snapshots.find((s) => s.id === id);
  if (!snapshot) throw new Error(`未登记模型快照 ${id}`);
  return snapshot;
}
