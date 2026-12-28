import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runWikiLineageCli, selectLineageRepoName, sortLineageRefEntries } from "../wiki-lineage";
import { buildParamPage } from "./params/pages";
import { scanSources } from "./params/scan";
import { wikiFixture } from "./test-fixture";

const fixtures: ReturnType<typeof wikiFixture>[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.cleanup();
});

describe("wiki:lineage git errors", () => {
  it("publishes lineage at teaching pins even when origin/main has removed the field", () => {
    const f = wikiFixture();
    fixtures.push(f);
    const source = "class ExampleConfig:\n    limit: int = 1\n";
    f.write("repo/vllm_ascend/config.py", source);
    const commit = f.commit("teaching definition");
    const entry = scanSources({ "vllm_ascend/config.py": source })[0]!;
    f.write(
      "wiki/params/limit.md",
      buildParamPage({ repo: "r", ref: "main", commit, entry, date: "2026-11-10", pageId: "limit" }),
    );
    f.write(
      "seeds.yaml",
      `repos:\n  r:\n    url: https://example.test/r\n    path: repo\n    refs: {main: ${commit}}\nfeatures: []\n`,
    );
    f.write("repo/vllm_ascend/config.py", "class ExampleConfig:\n    other: int = 2\n");
    const tip = f.commit("patrol removal");
    f.git(["update-ref", "refs/remotes/origin/main", tip]);
    const result = f.cli("wiki-lineage-apply", ["--seeds", "seeds.yaml"]);
    expect(result.status, result.stderr).toBe(0);
    const page = readFileSync(join(f.root, "wiki/params/limit.md"), "utf8");
    expect(page).toContain(`| main | 有 | \`${commit.slice(0, 8)}\` |`);
    expect(page).not.toContain(`| main | 无 | \`${tip.slice(0, 8)}\` |`);
  });
  it("fails without emitting absence for an invalid ref, but accepts grep no-match", () => {
    const f = wikiFixture();
    fixtures.push(f);
    f.write("repo/vllm_ascend/a.py", "known = 1\n");
    const sha = f.commit("initial");
    f.git(["update-ref", "refs/remotes/origin/main", sha]);
    f.write(
      "seeds.yaml",
      `repos:\n  r:\n    url: https://example.test/r\n    path: repo\n    refs: {main: ${sha}}\nfeatures: []\n`,
    );
    const failed = f.cli("wiki-lineage", ["known", "--refs", "does-not-exist", "--seeds", "seeds.yaml"]);
    expect(failed.status).toBe(1);
    expect(failed.stdout).not.toContain("| does-not-exist | 无 |");
    expect(failed.stderr).toContain("does-not-exist");
    const absent = runWikiLineageCli(["not_present", "--refs", "main", "--seeds", "seeds.yaml"], {
      root: f.root,
    });
    expect(absent.status, absent.stderr).toBe(0);
    expect(absent.stdout).toContain("| main | 无 |");
  });

  it("explicitly selects vllm-ascend over first key in multi-repo seeds and orders presence [baseline, ..., main]", () => {
    expect(selectLineageRepoName({ vllm: {}, "vllm-ascend": {} })).toBe("vllm-ascend");
    expect(() => selectLineageRepoName({ vllm: {}, other: {} })).toThrow(/vllm-ascend/);
    expect(
      sortLineageRefEntries(
        [
          ["main", "dddd"],
          ["releases/v0.34.0", "cccc"],
          ["releases/v0.30.0", "aaaa"],
          ["releases/v0.32.0rc", "bbbb"],
        ],
        ["releases/v0.30.0", "releases/v0.32.0rc", "releases/v0.34.0", "main"],
        "releases/v0.30.0",
      ).map(([r]) => r),
    ).toEqual(["releases/v0.30.0", "releases/v0.32.0rc", "releases/v0.34.0", "main"]);
    expect(
      sortLineageRefEntries(
        [
          ["main", "dddd"],
          ["releases/v0.34.0", "cccc"],
        ],
        ["releases/v0.34.0", "main"],
        "releases/v0.34.0",
      ).map(([r]) => r),
    ).toEqual(["releases/v0.34.0", "main"]);

    const f = wikiFixture();
    fixtures.push(f);
    const source = "class ExampleConfig:\n    limit: int = 1\n";
    f.write("repo/vllm_ascend/config.py", source);
    const baseCommit = f.commit("baseline");
    f.write("repo/vllm_ascend/config.py", `${source}    extra: int = 2\n`);
    const mainCommit = f.commit("main");
    f.git(["update-ref", "refs/remotes/origin/main", mainCommit]);
    const entry = scanSources({ "vllm_ascend/config.py": source })[0]!;
    f.write(
      "wiki/params/limit.md",
      buildParamPage({
        repo: "vllm-ascend",
        ref: "releases/v0.34.0",
        commit: baseCommit,
        entry,
        date: "2026-12-28",
        pageId: "limit",
      }),
    );
    // Deliberately put `vllm` first and `main` before `releases/v0.34.0`
    f.write(
      "multi-seeds.yaml",
      [
        "repos:",
        "  vllm:",
        "    url: https://example.test/vllm",
        "    path: nonexistent-vllm",
        `    refs: {main: ${mainCommit}}`,
        "  vllm-ascend:",
        "    url: https://example.test/vllm-ascend",
        "    path: repo",
        `    refs: {main: ${mainCommit}, "releases/v0.34.0": ${baseCommit}}`,
        "features: []",
        "",
      ].join("\n"),
    );
    const res = runWikiLineageCli(
      ["limit", "--seeds", "multi-seeds.yaml", "--page", "wiki/params/limit.md", "--json"],
      { root: f.root },
    );
    expect(res.status, res.stderr).toBe(0);
    const json = JSON.parse(res.stdout) as {
      presence: Array<{ ref: string; commit: string; files: number }>;
    };
    expect(json.presence.map((p) => p.ref)).toEqual(["releases/v0.34.0", "main"]);
    expect(json.presence.map((p) => p.files)).toEqual([1, 1]);

    // P3-03: vllm's `releases/v0.32.0` stays ordered before `main` even though activeWindow uses `releases/v0.32.0rc`
    const vllmSorted = sortLineageRefEntries(
      [
        ["main", "dddd"],
        ["releases/v0.34.0", "cccc"],
        ["releases/v0.32.0", "bbbb"],
        ["releases/v0.30.0", "aaaa"],
      ],
      ["releases/v0.30.0", "releases/v0.32.0rc", "releases/v0.34.0", "main"],
      "releases/v0.30.0",
    );
    expect(vllmSorted.map(([ref]) => ref)).toEqual([
      "releases/v0.30.0",
      "releases/v0.32.0",
      "releases/v0.34.0",
      "main",
    ]);
  });
});
