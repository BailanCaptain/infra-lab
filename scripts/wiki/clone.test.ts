import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { planClone, worktreeDir } from "./clone";
import { parseSeeds } from "./ingest";

const repo = {
  url: "https://github.com/vllm-project/vllm-ascend",
  path: "tools/repos/vllm-ascend",
  refs: { main: "28bf3a2e", "releases/v0.23.0": "9b4b1e2a" },
};

describe("worktreeDir", () => {
  it("main 用仓库主目录，其它 ref 各自一份，ref 里的斜杠转成短横", () => {
    expect(worktreeDir(repo, "main")).toBe("tools/repos/vllm-ascend");
    expect(worktreeDir(repo, "releases/v0.23.0")).toBe("tools/repos/vllm-ascend@releases-v0.23.0");
  });
});

describe("planClone", () => {
  it("目录不存在时用完整克隆，绝不带 blob:none", () => {
    const plan = planClone(null, repo);
    expect(plan.clone).toEqual(["clone", "--no-checkout", repo.url, repo.path]);
    expect(plan.clone).not.toContain("--filter=blob:none");
    expect(plan.clone).not.toContain("--depth");
  });

  it("目录存在但不是 git 仓库（残留空目录）时，仍走克隆而不是当成已存在", () => {
    // Windows 上 rm -rf 可能清空内容却删不掉目录（Device or resource busy），
    // 判断依据必须是「是不是仓库」而不是「目录在不在」。
    const plan = planClone({ worktrees: [], isRepo: false }, repo);
    expect(plan.clone).toEqual(["clone", "--no-checkout", repo.url, repo.path]);
    expect(plan.reuseExistingDir).toBe(true);
  });

  it("克隆后要抓全部分支与 tag，否则跨 ref 查询会漏", () => {
    const plan = planClone(null, repo);
    expect(plan.fetch).toEqual([
      "fetch",
      "origin",
      "+refs/heads/*:refs/remotes/origin/*",
      "--tags",
      "--prune",
    ]);
  });

  it("已存在则不重新克隆，仍然刷新 refs", () => {
    const plan = planClone({ worktrees: ["tools/repos/vllm-ascend"], isRepo: true }, repo);
    expect(plan.clone).toBeNull();
    expect(plan.fetch[0]).toBe("fetch");
  });

  it("为每个缺失的非 main ref 建工作树", () => {
    const plan = planClone({ worktrees: ["tools/repos/vllm-ascend"], isRepo: true }, repo);
    expect(plan.addWorktrees).toEqual([
      { ref: "releases/v0.23.0", commit: "9b4b1e2a", dir: "tools/repos/vllm-ascend@releases-v0.23.0" },
    ]);
  });

  it("已存在的工作树不重复建", () => {
    const plan = planClone(
      { worktrees: ["tools/repos/vllm-ascend", "tools/repos/vllm-ascend@releases-v0.23.0"], isRepo: true },
      repo,
    );
    expect(plan.addWorktrees).toEqual([]);
    expect(plan).toHaveProperty("updateWorktrees", [
      { ref: "releases/v0.23.0", commit: "9b4b1e2a", dir: "tools/repos/vllm-ascend@releases-v0.23.0" },
    ]);
  });

  it("不回收该仓库上其他用途的工作树", () => {
    const plan = planClone({ worktrees: [repo.path, "tools/user-checkout"], isRepo: true }, repo);
    expect(plan.pruneWorktrees).toEqual([]);
  });

  it("回收不再被 seeds 引用的工作树", () => {
    const plan = planClone(
      { worktrees: ["tools/repos/vllm-ascend", "tools/repos/vllm-ascend@releases-v0.18.0"], isRepo: true },
      repo,
    );
    expect(plan.pruneWorktrees).toEqual(["tools/repos/vllm-ascend@releases-v0.18.0"]);
  });

  it("main 的工作树永不回收", () => {
    const plan = planClone({ worktrees: ["tools/repos/vllm-ascend"], isRepo: true }, repo);
    expect(plan.pruneWorktrees).toEqual([]);
  });

  it("main 要 checkout 到钉住的 commit", () => {
    const plan = planClone({ worktrees: ["tools/repos/vllm-ascend"], isRepo: true }, repo);
    expect(plan.checkoutMain).toEqual(["checkout", "--detach", "28bf3a2e"]);
  });

  it("为 seeds 声明的 pins 与 40 位独立提交生成 refs/wiki-pins 恢复计划，并在新克隆下救回脱离分支的固定提交", () => {
    const upstream = mkdtempSync(join(tmpdir(), "wiki-clone-up-"));
    const ws = mkdtempSync(join(tmpdir(), "wiki-clone-ws-"));
    try {
      execFileSync("git", ["init", "-q", "-b", "main", upstream]);
      execFileSync("git", ["-C", upstream, "config", "user.email", "t@example.com"]);
      execFileSync("git", ["-C", upstream, "config", "user.name", "t"]);
      execFileSync("git", ["-C", upstream, "config", "uploadpack.allowAnySHA1InWant", "true"]);

      writeFileSync(join(upstream, "main.py"), "main\n");
      execFileSync("git", ["-C", upstream, "add", "-A"]);
      execFileSync("git", ["-C", upstream, "commit", "-q", "-m", "main commit"]);
      const mainSha = execFileSync("git", ["-C", upstream, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim();

      // 创建一个随后删除分支的独立提交（模拟脱离分支/tag 的 db701c1f / ced6857a）
      execFileSync("git", ["-C", upstream, "checkout", "-q", "-b", "temp-pr"]);
      writeFileSync(join(upstream, "glm.py"), "glm5\n");
      execFileSync("git", ["-C", upstream, "add", "-A"]);
      execFileSync("git", ["-C", upstream, "commit", "-q", "-m", "pr commit"]);
      const pinSha = execFileSync("git", ["-C", upstream, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim();
      execFileSync("git", ["-C", upstream, "checkout", "-q", "main"]);
      execFileSync("git", ["-C", upstream, "branch", "-D", "temp-pr"]);

      const parsed = parseSeeds(
        [
          "repos:",
          "  demo:",
          `    url: "file://${upstream.replace(/\\/g, "/")}"`,
          "    path: tools/repos/demo",
          "    refs:",
          `      main: "${mainSha.slice(0, 8)}"`,
          "    pins:",
          `      glm-5-3-flash: "${pinSha}"`,
          "features: []",
          "",
        ].join("\n"),
      );
      const plan = planClone(null, parsed.repos.demo!) as ReturnType<typeof planClone> & {
        pinFetches?: { name: string; commit: string; refspec: string }[];
      };
      expect(plan.pinFetches).toEqual([
        {
          name: "glm-5-3-flash",
          commit: pinSha,
          refspec: `+${pinSha}:refs/wiki-pins/glm-5-3-flash`,
        },
      ]);

      // 在全新目录执行 plan.clone + plan.fetch 后，脱离分支的 pinSha 默认不可达；执行 pinFetches 后成功救回并锚定 refs/wiki-pins/glm-5-3-flash
      const targetDir = join(ws, "tools/repos/demo");
      execFileSync("git", plan.clone!, { cwd: ws });
      execFileSync("git", ["-C", targetDir, ...plan.fetch]);
      expect(() =>
        execFileSync("git", ["-C", targetDir, "cat-file", "-e", `${pinSha}^{commit}`], { stdio: "ignore" }),
      ).toThrow();

      for (const p of plan.pinFetches ?? []) {
        execFileSync("git", ["-C", targetDir, "fetch", "-q", "origin", p.refspec]);
      }
      expect(
        execFileSync("git", ["-C", targetDir, "rev-parse", "refs/wiki-pins/glm-5-3-flash"], {
          encoding: "utf8",
        }).trim(),
      ).toBe(pinSha);
    } finally {
      rmSync(upstream, { recursive: true, force: true });
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("缓存的 tools/repos 整体跨目录迁移（模拟 infer-lab → infra-lab 更名）后，wiki-clone 自动修复工作树绝对路径与未注册残留目录", () => {
    const upstream = mkdtempSync(join(tmpdir(), "wiki-clone-reloc-up-"));
    const oldWs = mkdtempSync(join(tmpdir(), "wiki-clone-infer-lab-"));
    const newWs = mkdtempSync(join(tmpdir(), "wiki-clone-infra-lab-"));
    const cloneScript = resolve(process.cwd(), "scripts/wiki-clone.ts");
    const tsxCli = resolve(process.cwd(), "node_modules/tsx/dist/cli.mjs");
    try {
      execFileSync("git", ["init", "-q", "-b", "main", upstream]);
      execFileSync("git", ["-C", upstream, "config", "user.email", "t@example.com"]);
      execFileSync("git", ["-C", upstream, "config", "user.name", "t"]);

      writeFileSync(join(upstream, "v1.py"), "v1\n");
      execFileSync("git", ["-C", upstream, "add", "-A"]);
      execFileSync("git", ["-C", upstream, "commit", "-q", "-m", "v1"]);
      const relSha = execFileSync("git", ["-C", upstream, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim();

      writeFileSync(join(upstream, "v2.py"), "v2\n");
      execFileSync("git", ["-C", upstream, "add", "-A"]);
      execFileSync("git", ["-C", upstream, "commit", "-q", "-m", "v2"]);
      const mainSha = execFileSync("git", ["-C", upstream, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim();

      const seedsContent = [
        "repos:",
        "  demo:",
        `    url: "file://${upstream.replace(/\\/g, "/")}"`,
        "    path: tools/repos/demo",
        "    refs:",
        `      main: "${mainSha.slice(0, 8)}"`,
        `      releases/v0.30.0: "${relSha.slice(0, 8)}"`,
        "features: []",
        "",
      ].join("\n");

      // 1. 先在旧路径（模拟 /work/infer-lab/infer-lab）首次执行 wiki-clone，生成带旧绝对路径的工作树
      const oldSeeds = join(oldWs, "seeds.yaml");
      writeFileSync(oldSeeds, seedsContent, "utf8");
      execFileSync(process.execPath, [tsxCli, cloneScript, "--seeds", oldSeeds], {
        cwd: oldWs,
        stdio: "pipe",
      });

      const oldWtDotGit = readFileSync(join(oldWs, "tools/repos/demo@releases-v0.30.0/.git"), "utf8");
      expect(oldWtDotGit.replace(/\\/g, "/")).toContain(oldWs.replace(/\\/g, "/"));

      // 2. 将整个 tools/repos 缓存复制到新路径（模拟 actions/cache 恢复到 /work/infra-lab/infra-lab）并销毁旧路径
      cpSync(join(oldWs, "tools/repos"), join(newWs, "tools/repos"), { recursive: true });
      rmSync(oldWs, { recursive: true, force: true });

      // 3. 在新路径再次执行 wiki-clone：必须无缝修复重定位工作树并成功退出 0
      const newSeeds = join(newWs, "seeds.yaml");
      writeFileSync(newSeeds, seedsContent, "utf8");
      execFileSync(process.execPath, [tsxCli, cloneScript, "--seeds", newSeeds], {
        cwd: newWs,
        stdio: "pipe",
      });

      const repairedDotGit = readFileSync(join(newWs, "tools/repos/demo@releases-v0.30.0/.git"), "utf8");
      expect(repairedDotGit.replace(/\\/g, "/")).toContain(newWs.replace(/\\/g, "/"));
      const wtHead = execFileSync(
        "git",
        ["-C", join(newWs, "tools/repos/demo@releases-v0.30.0"), "rev-parse", "HEAD"],
        {
          encoding: "utf8",
        },
      ).trim();
      expect(wtHead).toBe(relSha);

      // 4. 额外校验未注册残留目录兜底：若目标目录已被损坏成非 worktree 孤儿目录，wiki-clone 清理并重建成功
      const brokenDir = join(newWs, "tools/repos/demo@releases-v0.30.0");
      rmSync(brokenDir, { recursive: true, force: true });
      execFileSync("git", ["-C", join(newWs, "tools/repos/demo"), "worktree", "prune"]);
      mkdirSync(brokenDir, { recursive: true });
      writeFileSync(join(brokenDir, "orphan.txt"), "stale\n");
      execFileSync(process.execPath, [tsxCli, cloneScript, "--seeds", newSeeds], {
        cwd: newWs,
        stdio: "pipe",
      });
      const rebuiltHead = execFileSync("git", ["-C", brokenDir, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim();
      expect(rebuiltHead).toBe(relSha);
    } finally {
      rmSync(upstream, { recursive: true, force: true });
      rmSync(oldWs, { recursive: true, force: true });
      rmSync(newWs, { recursive: true, force: true });
    }
  });
});
