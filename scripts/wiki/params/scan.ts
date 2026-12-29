import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { paramEntrySchema } from "../../../src/content/wiki/schema";
import { gitText } from "../git";

/**
 * 出现位置只留前几处给审阅者当线索，另记总数。位置清单原来是全量：`vllm_config` 一个名字在 main 上
 * 出现 2396 次，队列、基线、夜间报告 95% 以上的体积都是它（2026-09-22 一晚的队列多出 3.5 万行）。
 */
export const OCCURRENCE_SAMPLE = 5;

let cachedDefaultPython: { cmd: string; prefixArgs: string[] } | undefined;

function probePython312(cmd: string, prefixArgs: string[] = []): boolean {
  const probe = spawnSync(cmd, [...prefixArgs, "-c", "import sys; assert sys.version_info >= (3, 12)"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5_000,
  });
  return !probe.error && probe.status === 0;
}

export function resolvePythonCommand(explicit?: string): {
  cmd: string;
  prefixArgs: string[];
  label: string;
} {
  const chosen = explicit ?? process.env.WIKI_PYTHON;
  if (chosen) return { cmd: chosen, prefixArgs: [], label: chosen };
  if (!cachedDefaultPython) {
    const candidates: Array<{ cmd: string; prefixArgs: string[] }> =
      process.platform === "win32"
        ? [
            { cmd: "python", prefixArgs: [] },
            { cmd: "py", prefixArgs: ["-3.12"] },
            { cmd: "py", prefixArgs: ["-3"] },
            { cmd: "python3", prefixArgs: [] },
          ]
        : [
            { cmd: "python3.12", prefixArgs: [] },
            { cmd: "python3", prefixArgs: [] },
            { cmd: "python", prefixArgs: [] },
          ];
    cachedDefaultPython = candidates.find((c) => probePython312(c.cmd, c.prefixArgs)) ?? {
      cmd: "python",
      prefixArgs: [],
    };
  }
  const label = [cachedDefaultPython.cmd, ...cachedDefaultPython.prefixArgs].join(" ");
  return { ...cachedDefaultPython, label };
}

export function scanSources(files: Record<string, string>, python?: string) {
  const resolved = resolvePythonCommand(python);
  const result = spawnSync(
    resolved.cmd,
    [...resolved.prefixArgs, fileURLToPath(new URL("./scan.py", import.meta.url))],
    {
      input: JSON.stringify(files),
      encoding: "utf8",
      windowsHide: true,
      timeout: 60_000,
      maxBuffer: 64 << 20,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    },
  );
  if (result.error || result.status !== 0)
    throw new Error(
      `Python AST 扫描失败（解释器 ${resolved.label}；当前上游需要 Python 3.12+，可用 WIKI_PYTHON 或同步配置 python 指定）：${result.error?.message ?? result.stderr}`,
    );
  const rows = paramEntrySchema.array().parse(JSON.parse(result.stdout));
  const occurrences = new Map<string, { file: string; line: number }[]>();
  for (const [file, text] of Object.entries(files)) {
    for (const [i, line] of text.split(/\r?\n/).entries()) {
      for (const name of new Set(line.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [])) {
        const found = occurrences.get(name) ?? [];
        found.push({ file, line: i + 1 });
        occurrences.set(name, found);
      }
    }
  }
  return rows.map((row) => {
    const found = occurrences.get(row.name) ?? [];
    return { ...row, occurrences: found.slice(0, OCCURRENCE_SAMPLE), occurrenceCount: found.length };
  });
}

export function scanRepo(repo: string, revision: string, python?: string) {
  if (!/^[a-f0-9]{7,40}$/.test(revision)) throw new Error("扫描必须指定钉定 commit");
  const commit = gitText(repo, ["rev-parse", "--verify", `${revision}^{commit}`]).trim();
  const paths = gitText(repo, ["ls-tree", "-r", "--name-only", commit, "--", "vllm_ascend/"])
    .split(/\r?\n/)
    .filter((p) => p.endsWith(".py"));
  if (!paths.length) throw new Error("钉定源码没有 Python 文件");
  const files = Object.fromEntries(
    paths.map((path) => [path, gitText(repo, ["show", `${commit}:${path}`, "--"])]),
  );
  return { commit, entries: scanSources(files, python) };
}
