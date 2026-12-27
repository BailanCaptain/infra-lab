/**
 * pnpm wiki:stale --seeds wiki/seeds/<name>.yaml [--fetch] [--ids]
 *
 * 报出「引用的上游代码已经变了」的页，并给出可直接喂给
 * `pnpm wiki:ingest --only <ids>` 的 id 列表。
 *
 * 判据是「这页引用的文件变了」，不是「仓库有新提交」——上游每天几十个提交，
 * 绝大多数跟某一页无关；按引用路径过滤才能把重跑压到该跑的那几页。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { worktreeDir } from "./wiki/clone";
import { GitError, gitText } from "./wiki/git";
import { parseSeeds, type Seeds } from "./wiki/ingest";
import { loadPages } from "./wiki/pages";
import { findStale, refOfCommit, staleIds } from "./wiki/stale";

function manyArgs(name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < process.argv.length; i++) {
    if (process.argv[i] === name && process.argv[i + 1]) out.push(process.argv[i + 1]!);
  }
  return out;
}

const root = process.cwd();
const explicitSeeds = manyArgs("--seeds");
const seedsPaths = (() => {
  if (explicitSeeds.length > 0) return explicitSeeds;
  const dir = join(root, "wiki/seeds");
  if (existsSync(dir)) {
    const all = readdirSync(dir)
      .filter((f) => /\.ya?ml$/.test(f))
      .sort()
      .map((f) => `wiki/seeds/${f}`);
    if (all.length > 0) return all;
  }
  return ["wiki/seeds/vllm-ascend.yaml"];
})();

const parsedSeedsList: Array<{ path: string; seeds: Seeds }> = seedsPaths.map((p) => ({
  path: p,
  seeds: parseSeeds(readFileSync(p, "utf8")),
}));

const mergedRepos: Seeds["repos"] = {};
const featureOwner = new Map<string, string>();
for (const { path, seeds } of parsedSeedsList) {
  for (const [name, repo] of Object.entries(seeds.repos)) {
    const existing = mergedRepos[name];
    if (!existing) {
      mergedRepos[name] = {
        ...repo,
        refs: { ...repo.refs },
        ...(repo.pins ? { pins: { ...repo.pins } } : {}),
      };
    } else {
      for (const [ref, sha] of Object.entries(repo.refs)) {
        if (existing.refs[ref] && existing.refs[ref] !== sha) {
          throw new Error(`仓库 ${name} 的 ${ref} 在不同 seeds 中钉点不一致`);
        }
        existing.refs[ref] = sha;
      }
    }
  }
  for (const f of seeds.features) {
    if (!featureOwner.has(f.id)) featureOwner.set(f.id, path);
  }
}

/** repo 名 → 该 repo 任意一份工作树（git 元数据是共享的，用哪份都行） */
const repoDir: Record<string, string> = {};
for (const [name, r] of Object.entries(mergedRepos)) {
  const firstRef = Object.keys(r.refs)[0];
  if (firstRef) repoDir[name] = resolve(root, worktreeDir(r, firstRef));
}

const git = (repo: string, args: string[]): string => {
  const dir = repoDir[repo];
  if (!dir) throw new Error(`来源仓库未配置：${repo}，尚未验证是否过期`);
  return gitText(dir, args);
};

if (process.argv.includes("--fetch")) {
  for (const repo of Object.keys(repoDir)) {
    process.stderr.write(`fetch ${repo}…\n`);
    git(repo, ["fetch", "--all", "--tags", "--prune"]);
  }
}

/** commit → ref 名：先认 seeds 钉点，再按祖先关系（见 refOfCommit） */
const refOf = (repo: string, commit: string): string | undefined => {
  const r = mergedRepos[repo];
  if (!r) return undefined;
  return refOfCommit(r.refs, commit, (c, ref) => {
    try {
      git(repo, ["merge-base", "--is-ancestor", c, `origin/${ref}`]);
      return true;
    } catch (error) {
      // 退出码 1 才是「不是祖先」。别的（分支读不到、commit 不存在）必须报出来，
      // 否则这页会被当成「不归这条分支管」悄悄跳过，最后打印一句「都没变」。
      if (error instanceof GitError && error.status === 1) return false;
      throw error;
    }
  });
};

const { pages } = loadPages(join(root, "wiki"));
const stale = findStale(pages, refOf, {
  tipOf: (repo, ref) => git(repo, ["rev-parse", "--short", `origin/${ref}`]).trim() || undefined,
  changedFiles: (repo, from, to, paths) =>
    git(repo, ["diff", "--name-only", `${from}..${to}`, "--", ...paths])
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0),
});

if (process.argv.includes("--ids")) {
  console.log(staleIds(stale));
} else if (stale.length === 0) {
  console.log(`扫了 ${pages.length} 页，引用的上游代码都没变。`);
} else {
  console.log(`扫了 ${pages.length} 页，${stale.length} 页引用的上游代码已经变了：\n`);
  for (const s of stale) {
    for (const d of s.drift) {
      console.log(`  ${s.id.padEnd(28)} ${d.ref} ${d.pinned}→${d.tip}  ${d.changed.length} 个文件变过`);
      for (const c of d.changed.slice(0, 3)) console.log(`${" ".repeat(32)}${c}`);
      if (d.changed.length > 3) console.log(`${" ".repeat(32)}… 另 ${d.changed.length - 3} 个`);
    }
  }
  const bySeed = new Map<string, string[]>();
  const unmapped: string[] = [];
  for (const s of stale) {
    const owner = featureOwner.get(s.id);
    if (owner) {
      const list = bySeed.get(owner) ?? [];
      list.push(s.id);
      bySeed.set(owner, list);
    } else if (seedsPaths.length === 1) {
      const list = bySeed.get(seedsPaths[0]!) ?? [];
      list.push(s.id);
      bySeed.set(seedsPaths[0]!, list);
    } else {
      unmapped.push(s.id);
    }
  }
  if (bySeed.size > 0) {
    console.log("");
    for (const [seedFile, ids] of bySeed) {
      console.log(`重跑这些页：pnpm wiki:ingest --seeds ${seedFile} --only ${ids.join(",")}`);
    }
  }
  if (unmapped.length > 0) {
    console.log(`\n未登记在 seeds feature 清单中的过期页：${unmapped.join(",")}`);
  }
}
