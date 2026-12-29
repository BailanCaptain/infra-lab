import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { VersionSlice } from "../../../src/content/wiki/slices";
import { BASELINE_VERIFIED_TAG } from "../../../src/content/wiki/versionWindow";

export function compareVersions(dataDir: string, args: string[]) {
  const json = args.includes("--json");
  const rest = args.filter((x) => x !== "--json");
  if (rest.length && (rest.length !== 2 || rest[0] !== "--page"))
    throw new Error("Usage: compare-versions [--page <id>] [--json]");
  const slices: VersionSlice[] = JSON.parse(readFileSync(join(dataDir, "versions.json"), "utf8"));
  const from = BASELINE_VERIFIED_TAG.replace("releases/", "");
  const to = "main";
  const pages = (rest[1] ? [rest[1]] : ["async-scheduling", "acl-graph", "kv_trace"]).map((query) => {
    const id = query.replaceAll("_", "-");
    const slice =
      slices.find((s) => s.pageId === id) ??
      slices.find((s) => s.pageId.replace(/-[a-f0-9]{12}$/, "") === id);
    if (!slice || !slice.versions.includes(BASELINE_VERIFIED_TAG) || !slice.versions.includes(to))
      throw new Error("No v0.34.0 / main comparison for this page.");
    const { pageId, verified } = slice;
    return {
      pageId,
      verified,
      source: `wiki/slices/${pageId}.yaml`,
      summary: slice.summary,
      rows: slice.matrix.map(({ aspect, cells }) => ({
        aspect,
        baseline: cells[BASELINE_VERIFIED_TAG],
        main: cells[to],
      })),
      sources: slice.sources,
    };
  });
  if (json) return JSON.stringify({ from, to, pages });
  return [
    `${from} → ${to} · Wiki 版本对照（--page <id> 指定专题）`,
    ...pages.flatMap((p) => [
      `\n${p.source}  ${p.summary}`,
      `  verified: ${p.verified.join(", ")}`,
      ...p.rows.map((r) => `${r.aspect}\n  ${from}  ${r.baseline}\n  ${to}     ${r.main}`),
      ...p.sources.map((s, i) => `  [${i + 1}] ${s}`),
    ]),
  ].join("\n");
}
