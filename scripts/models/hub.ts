import { matrixRepos } from "../../src/sim/modelspec/support/identity";
import { COMMIT, checksum, type Raw, repoName, type Snapshot } from "./registry";

const LIMIT = 2 * 1024 * 1024;
export async function boundedText(response: Response, limit = LIMIT) {
  if (!response.ok || !response.body) throw new Error("HTTP " + response.status);
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body.cancel();
    throw new Error("响应超过大小限制");
  }
  const reader = response.body.getReader();
  let size = 0;
  const decoder = new TextDecoder("utf8", { fatal: true });
  let value = "";
  try {
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.byteLength;
      if (size > limit) throw new Error("响应超过大小限制");
      value += decoder.decode(chunk, { stream: true });
    }
    value += decoder.decode();
  } finally {
    await reader.cancel();
  }
  return value;
}

export async function boundedJson(response: Response, limit = LIMIT) {
  const data: unknown = JSON.parse(await boundedText(response, limit));
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("JSON 须为对象");
  return data as Raw;
}

/** Only the public config is fetched. No model code or weights are evaluated. */
export async function fetchSnapshot(
  repo: string,
  options: {
    revision?: string | undefined;
    id?: string | undefined;
    name?: string | undefined;
    request?: typeof fetch;
  } = {},
): Promise<Snapshot> {
  const base = repoName(repo);
  const ref = options.revision ?? "main";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(ref) || ref.includes("..")) throw new Error("无效 revision");
  const response = await (options.request ?? fetch)(
    `https://huggingface.co/${repo}/resolve/${ref}/config.json`,
    {
      signal: AbortSignal.timeout(30000),
      headers: { Accept: "application/json" },
      credentials: "omit",
    },
  );
  const revision = response.headers.get("x-repo-commit");
  const raw = await boundedJson(response);
  if (!revision || !COMMIT.test(revision) || (COMMIT.test(ref) && ref !== revision))
    throw new Error(`${repo} 未返回匹配的 X-Repo-Commit`);
  const checked = new Date().toISOString().slice(0, 10);
  return {
    id: options.id ?? base.toLowerCase(),
    name: options.name ?? base,
    repo,
    revision,
    checked,
    sha256: checksum(raw),
    raw,
  };
}

export function missingModels(matrix: string, snapshots: Snapshot[], version?: string) {
  const existing = new Set(snapshots.map((m) => m.repo));
  const entries = matrix
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(","));
  if (version && !entries.some(([v]) => v === version)) throw new Error(`版本未登记 ${version}`);
  const candidates = new Map<string, Set<string>>();
  for (const [v, name, hardware, state] of entries) {
    if (version && version !== v) continue;
    if (!name || !v || !hardware || !state) throw Error("适配矩阵字段缺失");
    for (const repo of matrixRepos(name)) {
      if (existing.has(repo)) continue;
      const coverage = candidates.get(repo) ?? new Set<string>();
      coverage.add(`${v} ${hardware} ${state}`);
      candidates.set(repo, coverage);
    }
  }
  return [...candidates].map(([repo, status]) => ({ repo, coverage: [...status] }));
}
