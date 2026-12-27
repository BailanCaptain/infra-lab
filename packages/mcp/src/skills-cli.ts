import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";

export type SkillTarget = "claude" | "codex" | "cursor";

const TARGET_SUBDIRS: Readonly<Record<SkillTarget, readonly string[]>> = {
  claude: [".claude", "skills"],
  codex: [".agents", "skills"],
  cursor: [".cursor", "skills"],
};

export interface SkillsInstallResult {
  readonly target: SkillTarget;
  readonly destinationRoot: string;
  readonly installed: readonly string[];
  readonly skipped: readonly string[];
  readonly mcpConfigHint: string;
}

export interface SkillsCliIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export function isSkillTarget(raw: string): raw is SkillTarget {
  return raw === "claude" || raw === "codex" || raw === "cursor";
}

export function listBundledSkills(skillsSourceDir: string): string[] {
  if (!existsSync(skillsSourceDir)) return [];
  return readdirSync(skillsSourceDir)
    .filter((name) => {
      const full = join(skillsSourceDir, name);
      return statSync(full).isDirectory() && existsSync(join(full, "SKILL.md"));
    })
    .sort();
}

export function mcpSnippetForTarget(target: SkillTarget): string {
  if (target === "claude") {
    return "claude mcp add infra-lab -- npx -y @infra-lab/mcp";
  }
  if (target === "codex") {
    return "codex mcp add infra-lab -- npx -y @infra-lab/mcp";
  }
  return JSON.stringify(
    {
      mcpServers: {
        "infra-lab": {
          command: "npx",
          args: ["-y", "@infra-lab/mcp"],
        },
      },
    },
    null,
    2,
  );
}

function isPathInsideBase(baseReal: string, candidateReal: string): boolean {
  const rel = relative(baseReal, candidateReal);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function assertSafeTargetDir(resolvedBase: string, subdirs: readonly string[]): { baseReal: string; destinationRoot: string } {
  mkdirSync(resolvedBase, { recursive: true });
  const baseReal = realpathSync(resolvedBase);
  let cursor = resolvedBase;
  for (const seg of subdirs) {
    cursor = join(cursor, seg);
    let lst: ReturnType<typeof lstatSync> | null = null;
    try {
      lst = lstatSync(cursor);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err;
    }
    if (lst) {
      if (lst.isSymbolicLink()) {
        let targetReal: string;
        try {
          targetReal = realpathSync(cursor);
        } catch {
          throw new Error(`Refusing to follow dangling symlink inside --dir base: ${cursor}`);
        }
        if (!isPathInsideBase(baseReal, targetReal)) {
          throw new Error(`Refusing to follow symlink outside --dir base: ${cursor}`);
        }
      }
      const cursorReal = realpathSync(cursor);
      if (!isPathInsideBase(baseReal, cursorReal)) {
        throw new Error(`Resolved target path escapes --dir base: ${cursor}`);
      }
    }
  }
  mkdirSync(cursor, { recursive: true });
  const destReal = realpathSync(cursor);
  if (!isPathInsideBase(baseReal, destReal)) {
    throw new Error(`Destination directory escapes --dir base: ${cursor}`);
  }
  return { baseReal, destinationRoot: cursor };
}

export function installBundledSkills(opts: {
  readonly skillsSourceDir: string;
  readonly target: SkillTarget;
  readonly baseDir: string;
  readonly force?: boolean | undefined;
}): SkillsInstallResult {
  const skills = listBundledSkills(opts.skillsSourceDir);
  if (skills.length === 0) {
    throw new Error(`No bundled skills found in ${opts.skillsSourceDir}. Re-run mcp:build.`);
  }
  const resolvedBase = resolve(opts.baseDir);
  const { baseReal, destinationRoot } = assertSafeTargetDir(resolvedBase, TARGET_SUBDIRS[opts.target]);

  const installed: string[] = [];
  const skipped: string[] = [];

  for (const skillName of skills) {
    if (basename(skillName) !== skillName || skillName.includes("..")) {
      throw new Error(`Refusing unsafe skill directory name: ${skillName}`);
    }
    const src = join(opts.skillsSourceDir, skillName);
    const dst = join(destinationRoot, skillName);
    let dstExists = false;
    try {
      const lst = lstatSync(dst);
      if (lst.isSymbolicLink()) {
        throw new Error(`Refusing to overwrite symlink skill path: ${dst}`);
      }
      dstExists = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err;
    }
    if (dstExists && !opts.force) {
      skipped.push(dst);
      continue;
    }
    if (dstExists) {
      const dstReal = realpathSync(dst);
      if (!isPathInsideBase(baseReal, dstReal)) {
        throw new Error(`Skill destination escapes --dir base: ${dst}`);
      }
    }
    cpSync(src, dst, { recursive: true, force: true });
    installed.push(dst);
  }

  return {
    target: opts.target,
    destinationRoot,
    installed,
    skipped,
    mcpConfigHint: mcpSnippetForTarget(opts.target),
  };
}

const SKILLS_USAGE = [
  "Usage:",
  "  infra-lab-mcp skills list",
  "  infra-lab-mcp skills install --target <claude|codex|cursor> [--dir <path>] [--force] [--json]",
].join("\n");

export function runSkillsCli(
  argv: readonly string[],
  skillsSourceDir: string,
  io: SkillsCliIo = { out: (s) => console.log(s), err: (s) => console.error(s) },
): number {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    io.out(SKILLS_USAGE);
    return 0;
  }

  if (sub === "list") {
    const skills = listBundledSkills(skillsSourceDir);
    if (argv.includes("--json")) {
      io.out(JSON.stringify({ skills }, null, 2));
    } else if (skills.length === 0) {
      io.out("No bundled skills found.");
    } else {
      for (const s of skills) io.out(s);
    }
    return 0;
  }

  if (sub !== "install") {
    io.err(`Unknown skills subcommand: ${sub}\n${SKILLS_USAGE}`);
    return 2;
  }

  let rawTarget: string | undefined;
  let dir = process.cwd();
  let force = false;
  let json = false;

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      io.out(SKILLS_USAGE);
      return 0;
    }
    if (arg === "--force") {
      force = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--target" || arg.startsWith("--target=")) {
      rawTarget = arg === "--target" ? argv[++i] : arg.slice("--target=".length);
    } else if (arg === "--dir" || arg.startsWith("--dir=")) {
      const next = arg === "--dir" ? argv[++i] : arg.slice("--dir=".length);
      if (!next) {
        io.err(`Missing value for --dir\n${SKILLS_USAGE}`);
        return 2;
      }
      dir = next;
    } else {
      io.err(`Unknown option: ${arg}\n${SKILLS_USAGE}`);
      return 2;
    }
  }

  if (!rawTarget || !isSkillTarget(rawTarget)) {
    io.err(`--target must be one of: claude | codex | cursor\n${SKILLS_USAGE}`);
    return 2;
  }

  try {
    const result = installBundledSkills({
      skillsSourceDir,
      target: rawTarget,
      baseDir: dir,
      force,
    });
    if (json) {
      io.out(JSON.stringify(result, null, 2));
    } else {
      io.out(`Target: ${result.target} (${result.destinationRoot})`);
      for (const p of result.installed) io.out(`  + installed: ${p}`);
      for (const p of result.skipped) io.out(`  = skipped (already exists; pass --force to overwrite): ${p}`);
      io.out("");
      io.out("Register the zero-clone MCP server:");
      io.out(result.mcpConfigHint);
    }
    return 0;
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
