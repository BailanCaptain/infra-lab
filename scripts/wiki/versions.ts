import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { parseRepoRef } from "../../src/content/wiki/schema";
import type { WikiPage } from "./pages";

/**
 * 单一版本真源（`wiki/versions.json`）加载器 + 跨版本核对工具。
 *
 * - `wiki/versions.json` 集中登记活跃双版本窗口（releases/v0.34.0、main）、例外 A（RFork）、例外 B（GLM-5.3-Flash）、例外 C（Ascend 910B3 实测）与退市版本；
 * - `crossCheck` / `compareRange` / `withVerified` 用于检查钉住源码行在目标版本是否漂移。
 */

const sha40Schema = z.string().regex(/^[0-9a-f]{40}$/, "commit 必须为 40 位小写十六进制 SHA");

const activeVersionEntrySchema = z
  .object({
    label: z.string().min(1),
    shortLabel: z.string().min(1),
    vllmRef: z.string().min(1),
    repos: z.object({
      "vllm-ascend": sha40Schema,
      vllm: sha40Schema,
    }),
  })
  .strict();

const retiredVersionEntrySchema = z
  .object({
    ref: z.string().min(1),
    versionPattern: z.string().min(1),
    repos: z.record(z.string().min(1), sha40Schema),
    matchShas: z.array(z.string().regex(/^[0-9a-f]{7,40}$/)).min(1),
  })
  .strict();

export const versionRegistrySchema = z
  .object({
    schemaVersion: z.literal(1),
    baseline: z.string().min(1),
    activeWindow: z.array(z.string().min(1)).min(1),
    versions: z.record(z.string().min(1), activeVersionEntrySchema),
    exceptions: z
      .object({
        rfork: z
          .object({
            ref: z.string().min(1),
            label: z.string().min(1),
            shortLabel: z.string().min(1),
            baseline: z.string().min(1),
            repos: z.object({ "vllm-ascend": sha40Schema }),
            archivePins: z.record(z.string().min(1), sha40Schema),
          })
          .strict(),
        "glm-5-3-flash": z
          .object({
            ref: z.string().min(1),
            label: z.string().min(1),
            repos: z.object({
              "vllm-ascend": sha40Schema,
              vllm: sha40Schema,
            }),
          })
          .strict(),
        "ascend-910b3-measured": z
          .object({
            ref: z.string().min(1),
            label: z.string().min(1),
            repos: z.record(z.string().min(1), sha40Schema),
            protectedFiles: z.array(z.string().min(1)).optional(),
            allowedShas: z.array(z.string().regex(/^[0-9a-f]{7,40}$/)).optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    retired: z.array(retiredVersionEntrySchema).min(1),
  })
  .strict()
  .superRefine((reg, ctx) => {
    if (!reg.activeWindow.includes(reg.baseline)) {
      ctx.addIssue({
        code: "custom",
        path: ["baseline"],
        message: `baseline「${reg.baseline}」不在 activeWindow 中`,
      });
    }
    for (const ref of reg.activeWindow) {
      if (!Object.hasOwn(reg.versions, ref)) {
        ctx.addIssue({
          code: "custom",
          path: ["versions", ref],
          message: `activeWindow 中的「${ref}」缺少 versions 记录`,
        });
      }
    }
    reg.retired.forEach((entry, idx) => {
      try {
        // Validate each retired versionPattern compiles cleanly.
        new RegExp(entry.versionPattern, "i");
      } catch (err) {
        ctx.addIssue({
          code: "custom",
          path: ["retired", idx, "versionPattern"],
          message: `retired[${idx}].versionPattern 正则无效：${err instanceof Error ? err.message : String(err)}`,
        });
      }
    });
  });

export type VersionRegistry = z.infer<typeof versionRegistrySchema>;

const DEFAULT_VERSIONS_URL = new URL("../../wiki/versions.json", import.meta.url);

export function loadVersionRegistry(path: string | URL = DEFAULT_VERSIONS_URL): VersionRegistry {
  return versionRegistrySchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

export const VERSION_REGISTRY: VersionRegistry = loadVersionRegistry();

export function activeVersionWindow(reg: VersionRegistry = VERSION_REGISTRY): readonly string[] {
  return reg.activeWindow;
}

export function resolveVersionSha(
  repo: "vllm-ascend" | "vllm",
  ref: string,
  reg: VersionRegistry = VERSION_REGISTRY,
): string | undefined {
  const direct = reg.versions[ref]?.repos[repo];
  if (direct) return direct;
  if (repo === "vllm") {
    const matched = Object.values(reg.versions).find((entry) => entry.vllmRef === ref);
    if (matched) return matched.repos.vllm;
  }
  return undefined;
}

export function resolveCompanionVllmRef(
  ascendRef: string,
  reg: VersionRegistry = VERSION_REGISTRY,
): string | undefined {
  return reg.versions[ascendRef]?.vllmRef;
}

/**
 * 从 `wiki/versions.json` 的 `retired` 条目派生退市版本窗口正则，
 * 刻意只使用显式登记的 `matchShas`，避免把例外 B 仍在用的 `0fc695fc` 误标为退市。
 */
export function retiredWindowRegex(reg: VersionRegistry = VERSION_REGISTRY): RegExp {
  const parts: string[] = [];
  for (const entry of reg.retired) {
    parts.push(entry.versionPattern);
    for (const sha of entry.matchShas) {
      const escaped = sha.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const tailLen = Math.max(0, 40 - sha.length);
      parts.push(tailLen > 0 ? `${escaped}[0-9a-f]{0,${tailLen}}` : escaped);
    }
  }
  return new RegExp(`\\b(?:${parts.join("|")})\\b`, "i");
}

/**
 * 从 `wiki/versions.json` 的 `activeWindow` 派生现役版本标签与固定提交前缀正则，
 * 供 `fact-disposition.ts` 在混合版本段落中防止 `retired-window` 误删现役版本事实。
 */
export function activeWindowFactRegex(reg: VersionRegistry = VERSION_REGISTRY): RegExp {
  const parts: string[] = [];
  for (const ref of reg.activeWindow) {
    const entry = reg.versions[ref];
    const short = (entry?.shortLabel ?? ref.replace(/^releases\//, "")).trim();
    if (short) {
      const esc = short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      parts.push(esc);
      // Also match abbreviated minor version shorthand (e.g. `v0.34`, `v0.34+` for `v0.34.0`)
      const minorMatch = /^(v\d+\.\d+)\.\d+(?:rc\d*)?$/i.exec(short);
      if (minorMatch?.[1]) {
        const escMinor = minorMatch[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        parts.push(`${escMinor}(?:\\.\\d+)?(?:rc\\d*)?\\+?`);
      }
    }
    if (entry) {
      for (const sha of Object.values(entry.repos)) {
        const prefix = sha.slice(0, 8);
        parts.push(`${prefix}[0-9a-f]{0,32}`);
      }
    }
  }
  return new RegExp(`(?<![A-Za-z0-9_])(?:${parts.join("|")})(?![A-Za-z0-9_]|\\.\\d)`, "i");
}

export type Verdict = "same" | "moved" | "changed" | "gone";

export interface RangeResult {
  verdict: Verdict;
  /** moved 时，这段内容在目标版本里的起始行 */
  at?: number;
}

const norm = (line: string) => line.replace(/\s+$/, "");

export function compareRange(from: string[], start: number, end: number, to: string[] | null): RangeResult {
  if (!to) return { verdict: "gone" };
  const block = from.slice(start - 1, end).map(norm);
  const target = to.map(norm);
  const matchesAt = (i: number) => block.every((line, k) => target[i + k] === line);
  if (start - 1 + block.length <= target.length && matchesAt(start - 1)) return { verdict: "same" };
  // 全是空行的范围到处都能匹配上，搜到也不说明任何问题
  if (block.every((line) => line === "")) return { verdict: "changed" };
  for (let i = 0; i + block.length <= target.length; i++)
    if (matchesAt(i)) return { verdict: "moved", at: i + 1 };
  return { verdict: "changed" };
}

export interface VersionPair {
  repo: string;
  /** 页面来源钉住的那个提交（seeds 里的写法，可以是短号） */
  from: string;
  to: string;
  /** 目标版本在 seeds 里的 ref 名，写进 `verified` 的就是它 */
  toRef: string;
}

export interface PageCross {
  id: string;
  file: string;
  items: ({ source: string } & RangeResult)[];
  /** 这页钉在 from 上的来源，在目标版本里全都原样找得到 */
  holds: boolean;
}

export type ReadLines = (repo: string, commit: string, path: string) => string[] | null;

const samePin = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

export function crossCheck(pages: WikiPage[], pairs: VersionPair[], read: ReadLines): PageCross[] {
  const out: PageCross[] = [];
  for (const page of pages) {
    const items: PageCross["items"] = [];
    for (const source of page.fm.sources) {
      const ref = parseRepoRef(source);
      if (!ref) continue;
      const pair = pairs.find((p) => p.repo === ref.repo && samePin(p.from, ref.commit));
      if (!pair) continue;
      const before = read(ref.repo, ref.commit, ref.path);
      if (!before) continue; // 来源本身读不到是 wiki:audit 的事
      const start = ref.lineStart ?? 1;
      const end = ref.lineEnd ?? ref.lineStart ?? before.length;
      items.push({ source, ...compareRange(before, start, end, read(ref.repo, pair.to, ref.path)) });
    }
    if (items.length === 0) continue;
    out.push({
      id: page.fm.id,
      file: page.file,
      items,
      holds: items.every((i) => i.verdict === "same" || i.verdict === "moved"),
    });
  }
  return out;
}

/** 把 refs 并进 frontmatter 的 `verified`（没有就加在 evidence 前面）。支持流式与多行块式 YAML，保留原格式与换行符。 */
export function withVerified(text: string, refs: string[]): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(eol);
  const close = lines.indexOf("---", 1);
  if (lines[0] !== "---" || close < 0) throw new Error("页面缺 frontmatter");
  const at = lines.findIndex((line, i) => i > 0 && i < close && /^["']?verified["']?\s*:/.test(line));
  let end = at;
  let have: string[] = [];
  let wasBlockList = false;
  let itemIndent = "  ";
  if (at >= 0) {
    const rest = (lines[at] as string)
      .slice((lines[at] as string).indexOf(":") + 1)
      .replace(/#.*$/, "")
      .trim();
    if (rest.length === 0) {
      let cursor = at + 1;
      while (cursor < close) {
        const nextLine = lines[cursor] as string;
        if (/^["']?[A-Za-z0-9_-]+["']?\s*:/.test(nextLine)) break;
        if (/^\s*-\s+/.test(nextLine)) {
          wasBlockList = true;
          itemIndent = nextLine.slice(0, nextLine.indexOf("-"));
        }
        cursor++;
      }
      // Trim trailing blank lines so we don't eat spacing before the next key
      while (cursor - 1 > at && (lines[cursor - 1] as string).trim() === "") cursor--;
      end = cursor - 1;
    }
    const blockText = lines.slice(at, end + 1).join("\n");
    const parsed = parseYaml(blockText) as { verified?: unknown } | null;
    const raw = parsed?.verified;
    if (raw === null || raw === undefined) {
      have = [];
    } else if (Array.isArray(raw) && raw.every((x) => typeof x === "string")) {
      have = raw;
    } else {
      throw new Error(`verified 字段格式无效：${blockText}`);
    }
  }
  const merged = [...have, ...refs.filter((r) => !have.includes(r))];
  if (merged.length === have.length) return text;
  if (at >= 0) {
    const replacement = wasBlockList
      ? ["verified:", ...merged.map((r) => `${itemIndent}- ${r}`)]
      : [`verified: [${merged.map((r) => JSON.stringify(r)).join(", ")}]`];
    lines.splice(at, end - at + 1, ...replacement);
  } else {
    const line = `verified: [${merged.map((r) => JSON.stringify(r)).join(", ")}]`;
    const evidence = lines.findIndex((l, i) => i > 0 && i < close && l.startsWith("evidence:"));
    lines.splice(evidence >= 0 ? evidence : close, 0, line);
  }
  return lines.join(eol);
}
