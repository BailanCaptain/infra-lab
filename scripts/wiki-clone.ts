/**
 * pnpm wiki:clone --seeds wiki/seeds/vllm-ascend.yaml
 *
 * 按种子里的 repos 完整克隆到 tools/repos/<name>，抓齐全部分支与 tag，
 * 再为每个被引用的非 main ref 建一份工作树。规划逻辑在 wiki/clone.ts（有测试），
 * 这里只做 IO。
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { type CloneState, planClone, worktreeDir } from "./wiki/clone";
import { DEFAULT_REF, parseSeeds } from "./wiki/ingest";

const i = process.argv.indexOf("--seeds");
const seedsPath = process.argv[i + 1];
if (i < 0 || !seedsPath) {
  console.error("用法：pnpm wiki:clone --seeds wiki/seeds/<name>.yaml");
  process.exit(2);
}

const git = (args: string[], cwd?: string) =>
  execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "inherit"] })
    .toString()
    .trim();

const seeds = parseSeeds(readFileSync(seedsPath, "utf8"));

for (const [name, repo] of Object.entries(seeds.repos)) {
  const mainDir = checkedPath(repo.path);
  const isRepo = existsSync(join(mainDir, ".git")) || existsSync(join(mainDir, "HEAD"));
  if (isRepo) {
    const candidates = discoverCandidateWorktrees(
      mainDir,
      Object.keys(repo.refs).map((ref) => checkedPath(worktreeDir(repo, ref))),
    );
    repairRelocatedWorktrees(mainDir, candidates);
  }
  const state: CloneState | null = existsSync(mainDir)
    ? { worktrees: isRepo ? listWorktrees(mainDir) : [], isRepo }
    : null;
  const plan = planClone(state, repo);

  // Check all existing targets before any checkout. Do not carry user edits across pins.
  if (isRepo) {
    for (const path of [repo.path, ...plan.updateWorktrees.map((w) => w.dir), ...plan.pruneWorktrees]) {
      const dir = checkedPath(path);
      if (git(["status", "--porcelain", "--untracked-files=all"], dir)) {
        throw new Error(`工作树有未提交修改，未切换版本：${dir}`);
      }
    }
  }

  if (plan.clone) {
    console.log(`克隆 ${name} ← ${repo.url}（完整克隆：跨 ref 查询要求不能用 blob:none）`);
    if (plan.reuseExistingDir) {
      if (readdirSync(mainDir).length) throw new Error(`克隆目标不是仓库且目录非空，保留原内容：${mainDir}`);
      // 目标目录已存在但不是仓库（Windows 上 rm -rf 清空了内容却删不掉目录本身）：
      // 克隆到旁边再把内容搬进去，不依赖能否删除目标目录。
      const tmp = checkedPath(`${mainDir}.tmp-${Date.now()}`);
      git(["clone", "--no-checkout", repo.url, tmp]);
      for (const entry of readdirSync(tmp)) renameSync(join(tmp, entry), join(mainDir, entry));
      rmSync(tmp, { recursive: true, force: true });
    } else {
      mkdirSync(dirname(mainDir), { recursive: true });
      git(plan.clone);
    }
  }
  git(plan.fetch, mainDir);
  for (const p of plan.pinFetches) {
    if (!hasCommit(mainDir, p.commit)) {
      console.log(`↓ 按完整哈希拉取独立提交 ${name}@${p.name} ← ${p.commit.slice(0, 12)}`);
      git(["fetch", "origin", p.refspec], mainDir);
    }
    if (!hasCommit(mainDir, p.commit)) {
      throw new Error(`${name} 的固定提交 ${p.name} (${p.commit}) 拉取后仍不是本地可达 commit`);
    }
    git(["update-ref", `refs/wiki-pins/${p.name}`, p.commit], mainDir);
  }
  // Validate every desired pin before changing any working tree.
  for (const [ref, commit] of Object.entries(repo.refs)) {
    const kind = git(["cat-file", "-t", commit], mainDir);
    if (kind !== "commit") throw new Error(`${name}@${ref} 的 pin ${commit} 不是 commit`);
  }
  git(plan.checkoutMain, mainDir);

  const head = git(["rev-parse", "HEAD"], mainDir);
  const wantMain = repo.refs[DEFAULT_REF];
  if (!wantMain || !head.startsWith(wantMain)) {
    console.error(`x ${name} HEAD ${head.slice(0, 8)} ≠ 钉住的 ${wantMain}`);
    process.exit(1);
  }
  console.log(`ok ${name}@${DEFAULT_REF} → ${head.slice(0, 8)}  ${mainDir}`);

  for (const w of plan.addWorktrees) {
    const dir = checkedPath(w.dir);
    // 校验 sha 确实是 commit。写错成 blob / tree 的 sha 时 `worktree add` 只会报
    // 「invalid reference」，看不出是 seeds 写错了（2026-09-11 实际踩过：从一条
    // promisor 报错里抄了个 blob sha 当 commit）。
    const kind = git(["cat-file", "-t", w.commit], mainDir);
    if (kind !== "commit") {
      console.error(`x seeds 里 ${name} 的 ref ${w.ref} 指向 ${w.commit}，那是一个 ${kind} 而不是 commit`);
      process.exit(1);
    }
    if (existsSync(dir)) {
      console.log(`! 清理未注册残留工作树目录 ${dir}`);
      rmSync(dir, { recursive: true, force: true });
      try {
        git(["worktree", "prune"], mainDir);
      } catch {
        // Ignore prune warnings before re-adding the worktree.
      }
    }
    console.log(`+ 工作树 ${name}@${w.ref} → ${w.commit}`);
    git(["worktree", "add", "--detach", dir, w.commit], mainDir);
    console.log(`ok ${name}@${w.ref} → ${w.commit}  ${dir}`);
  }

  for (const w of plan.updateWorktrees) {
    const dir = checkedPath(w.dir);
    git(["checkout", "--detach", w.commit], dir);
    const actual = git(["rev-parse", "HEAD"], dir);
    if (!actual.startsWith(w.commit)) throw new Error(`${name}@${w.ref} 未切换到 ${w.commit}`);
    console.log(`ok ${name}@${w.ref} → ${actual.slice(0, 8)}  ${dir}`);
  }

  for (const dir of plan.pruneWorktrees) {
    console.log(`- 回收不再引用的工作树 ${dir}`);
    git(["worktree", "remove", checkedPath(dir)], mainDir);
  }
}

function hasCommit(cwd: string, commit: string): boolean {
  try {
    return (
      execFileSync("git", ["cat-file", "-t", commit], { cwd, stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim() === "commit"
    );
  } catch {
    return false;
  }
}

function checkedPath(path: string): string {
  const dir = resolve(process.cwd(), path);
  const rel = relative(process.cwd(), dir);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`工作树路径不在项目内：${dir}`);
  return dir;
}

function discoverCandidateWorktrees(mainDir: string, desiredDirs: readonly string[]): string[] {
  const found = new Set<string>();
  const parentDir = dirname(mainDir);
  const siblingPrefix = `${basename(mainDir)}@`;
  if (existsSync(parentDir)) {
    for (const entry of readdirSync(parentDir)) {
      if (!entry.startsWith(siblingPrefix)) continue;
      const full = join(parentDir, entry);
      if (isWorktreeCandidateDir(full)) found.add(full);
    }
  }
  for (const dir of desiredDirs) {
    if (dir !== mainDir && isWorktreeCandidateDir(dir)) found.add(dir);
  }
  return [...found];
}

function isWorktreeCandidateDir(dir: string): boolean {
  const dotGit = join(dir, ".git");
  try {
    return existsSync(dotGit) && statSync(dotGit).isFile();
  } catch {
    return false;
  }
}

/**
 * 修复因缓存跨目录恢复（例如仓库更名 infer-lab → infra-lab）而失效的 git worktree 绝对路径。
 * 当主仓库与关联工作树同时整体迁移到新根路径时，先将 `<wt>/.git` 与 `<main>/.git/worktrees/<id>/gitdir`
 * 同步重写到当前物理路径，再调用 `git worktree repair` 与 `git worktree prune` 完成校验与清理。
 */
function repairRelocatedWorktrees(mainDir: string, candidateDirs: readonly string[]): void {
  const worktreesAdminRoot = join(mainDir, ".git", "worktrees");
  const repairableDirs: string[] = [];
  for (const wtDir of candidateDirs) {
    const dotGitFile = join(wtDir, ".git");
    try {
      const content = readFileSync(dotGitFile, "utf8");
      const m = /^gitdir:\s*(.+)$/m.exec(content);
      if (m?.[1]) {
        const rawTarget = m[1].trim().replace(/\\/g, "/");
        const wtIdMatch = /\/\.git\/worktrees\/([^/]+)\/?$/.exec(rawTarget);
        const wtId = wtIdMatch?.[1];
        if (wtId) {
          const adminDir = join(worktreesAdminRoot, wtId);
          if (existsSync(adminDir) && statSync(adminDir).isDirectory()) {
            const wantAdminPosix = adminDir.replace(/\\/g, "/");
            const wantDotGitPosix = dotGitFile.replace(/\\/g, "/");
            if (rawTarget !== wantAdminPosix) {
              writeFileSync(dotGitFile, `gitdir: ${wantAdminPosix}\n`, "utf8");
            }
            const adminGitdirFile = join(adminDir, "gitdir");
            const curBacklink = existsSync(adminGitdirFile)
              ? readFileSync(adminGitdirFile, "utf8").trim().replace(/\\/g, "/")
              : "";
            if (curBacklink !== wantDotGitPosix) {
              writeFileSync(adminGitdirFile, `${wantDotGitPosix}\n`, "utf8");
            }
          }
        }
      }
      repairableDirs.push(wtDir);
    } catch {
      // Ignore unreadable individual worktree entries; orphan guard handles them later.
    }
  }

  for (const wtDir of repairableDirs) {
    try {
      execFileSync("git", ["worktree", "repair", wtDir], {
        cwd: mainDir,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      // Individual stale/broken dirs should not abort repair of other valid worktrees.
    }
  }

  try {
    execFileSync("git", ["worktree", "prune"], {
      cwd: mainDir,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    // Ignore non-fatal prune warnings.
  }
}

/** `git worktree list --porcelain` 的 worktree 行，转成相对仓库根的 posix 路径。 */
function listWorktrees(mainDir: string): string[] {
  const out = git(["worktree", "list", "--porcelain"], mainDir);
  const root = process.cwd().replace(/\\/g, "/");
  return out
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length).trim().replace(/\\/g, "/"))
    .map((p) => (p.toLowerCase().startsWith(root.toLowerCase()) ? p.slice(root.length + 1) : p));
}
