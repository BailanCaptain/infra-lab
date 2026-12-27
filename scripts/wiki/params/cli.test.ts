import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runWikiBuildParamPagesCli } from "../../wiki-build-param-pages";
import { runWikiIngestCli } from "../../wiki-ingest";
import { runWikiLintCli } from "../../wiki-lint";
import { wikiFixture } from "../test-fixture";
import { buildParamPage, paramId } from "./pages";
import { scanSources } from "./scan";

it("plans canonical mapped ids and skips reference identities through the real ingestion CLI", async () => {
  const f = wikiFixture();
  try {
    const source = "class ExampleConfig:\n    limit: int = 1\n";
    const entry = scanSources({ "config.py": source })[0]!;
    const data = { repo: "r", ref: "main", commit: "a".repeat(40), entries: [entry] };
    f.write("params.json", JSON.stringify(data));
    f.write(
      "wiki/params/legacy-limit.md",
      buildParamPage({ ...data, entry, date: "2026-10-08", pageId: "legacy-limit" }),
    );
    const bindings = [
      {
        repo: "r",
        file: entry.file,
        class: entry.class,
        json_path: entry.json_path,
        pageId: "legacy-limit",
        role: "definition",
      },
    ];
    f.write("wiki/params/identities.json", JSON.stringify({ schemaVersion: 1, bindings }));
    for (const [idx, name] of ["limit", "legacy-limit", paramId(entry)].entries()) {
      const result =
        idx === 0
          ? f.cli("wiki-ingest", ["--params", name, "--input", "params.json", "--dry-run"])
          : await runWikiIngestCli(["--params", name, "--input", "params.json", "--dry-run"], {
              root: f.root,
            });
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ targets: ["legacy-limit"], modelStarted: false });
    }
    const other = scanSources({ "other.py": "class OtherConfig:\n    limit: int = 2\n" })[0]!;
    f.write("params.json", JSON.stringify({ ...data, entries: [entry, other] }));
    const disambiguated = await runWikiIngestCli(
      ["--params", "legacy-limit", "--input", "params.json", "--dry-run"],
      { root: f.root },
    );
    expect(disambiguated.status, disambiguated.stderr).toBe(0);
    expect(JSON.parse(disambiguated.stdout)).toMatchObject({ targets: ["legacy-limit"] });
    const unmapped = await runWikiIngestCli(
      ["--params", paramId(other), "--input", "params.json", "--dry-run"],
      { root: f.root },
    );
    expect(unmapped.status).not.toBe(0);
    expect(unmapped.stderr).toContain("旧参数页需要明确身份映射");
    f.write("params.json", JSON.stringify(data));
    bindings[0]!.role = "reference";
    f.write("wiki/params/identities.json", JSON.stringify({ schemaVersion: 1, bindings }));
    const reference = await runWikiIngestCli(["--params", "limit", "--input", "params.json", "--dry-run"], {
      root: f.root,
    });
    expect(reference.status, reference.stderr).toBe(0);
    expect(JSON.parse(reference.stdout)).toMatchObject({
      targets: [],
      skippedReferences: ["limit"],
      modelStarted: false,
    });
  } finally {
    f.cleanup();
  }
});

it("builds one verified skeleton via the real CLI and preserves prose on an idempotent refresh", () => {
  const f = wikiFixture();
  try {
    const source = "class ExampleConfig:\n    limit: int = 1\n";
    f.write("repo/vllm_ascend/config.py", source);
    const commit = f.commit("config (#1)");
    f.git(["tag", "v1"]);
    const entries = scanSources({ "vllm_ascend/config.py": source });
    f.write("params.json", JSON.stringify({ repo: "r", ref: "main", commit, entries }));
    f.write(
      "seeds.yaml",
      `repos:\n  r:\n    url: https://example.test/r\n    path: repo\n    refs: {main: ${commit}}\nfeatures: []\n`,
    );
    const args = ["--input", "params.json", "--seeds", "seeds.yaml", "--only", "limit"];
    if (process.platform === "win32") args.push("--out", "WIKI/PARAMS");
    const first = f.cli("wiki-build-param-pages", args);
    expect(first.status, first.stderr).toBe(0);
    const file = `wiki/_drafts/${paramId(entries[0]!)}.md`;
    const body = readFileSync(join(f.root, file), "utf8").replace(
      "骨架，待补：为什么存在。",
      "保留人工解释。[D]",
    );
    f.write(file, body);
    const second = runWikiBuildParamPagesCli(args, { root: f.root });
    expect(second.status, second.stderr).toBe(0);
    expect(readFileSync(join(f.root, file), "utf8")).toBe(body);
    expect(body).toContain("## 版本谱系");
    expect(body).toContain("ExampleConfig.limit");
    expect(body).toContain("| main | 有 |");
    f.write("repo/vllm_ascend/config.py", source.replace("= 1", "= 2"));
    const patrolCommit = f.commit("later patrol snapshot");
    f.write(
      "params.json",
      JSON.stringify({
        repo: "r",
        ref: "main",
        commit: patrolCommit,
        entries: scanSources({ "vllm_ascend/config.py": source.replace("= 1", "= 2") }),
      }),
    );
    const mismatch = runWikiBuildParamPagesCli(args, { root: f.root });
    expect(mismatch.status).not.toBe(0);
    expect(mismatch.stderr).toContain("扫描提交不匹配教学 seeds 钉点");
    expect(readFileSync(join(f.root, file), "utf8")).toBe(body);
    const lint = runWikiLintCli([], { root: f.root });
    expect(lint.status, lint.stderr + lint.stdout).toBe(0);
  } finally {
    f.cleanup();
  }
});
