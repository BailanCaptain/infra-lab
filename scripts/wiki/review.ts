import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import matter from "gray-matter";
import { z } from "zod";
import { markWorkspaceDirty } from "../../server/workspace-cache";
import { parseRawRef } from "../../src/content/wiki/schema";
import { runBuild } from "./build";
import { validateDropAssets } from "./drop-assets";
import { validateDropReceipt } from "./drop-receipt";
import { validateIntegration } from "./integration-check";
import { lineageSection } from "./lineage";
import { PAGE_DIRS, parsePage } from "./pages";
import { protectedParamSection } from "./params/pages";
import { retireReviewTasksInLock } from "./queue";
import {
  localFile,
  mirrorPublicIllustrations,
  optionalText,
  REGISTRY,
  replaceText,
  wikiContents,
} from "./review-files";
import {
  allowed,
  hash,
  listReviews,
  payloadSchema,
  type Review,
  readReview,
  reviewPath,
  type Write,
} from "./review-index";
import { verifyRevision } from "./revisions";
import { atomicText, digest, jobSchema, WorkflowStore } from "./workflow";

export {
  isEmptyReview,
  listReviewSummaries,
  listReviews,
  type Review,
  readReview,
  reviewSchema,
} from "./review-index";

type Validate = (root: string, repoRoots: Record<string, string>) => string[];
const encode = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * 全库派生文件：发布时由 runBuild 与本包的日志条目重新生成，不进待审包的 base 与 writes。
 * 2026-09-23 前每个包都带着这三份的整份新内容，批了一个包，其余包必然过期。旧包里有，只读不再发布。
 */
const DERIVED = new Set([REGISTRY, "wiki/index.md", "wiki/log.md"]);
const LOG = "wiki/log.md";

function save(root: string, review: Review): void {
  const file = localFile(root, reviewPath(review.id));
  mkdirSync(join(root, "wiki/_jobs/reviews"), { recursive: true });
  atomicText(file, encode(review));
}

/** Only additive relations can be combined with another proposal for the same page. */
function mergePageWrites(before: string, left: string, right: string, path: string): string {
  const old = matter(before),
    a = matter(left),
    b = matter(right);
  const withoutRelations = ({ relations: _relations, ...rest }: Record<string, unknown>) =>
    JSON.stringify(rest);
  const additive = (page: typeof old) =>
    (old.data.relations ?? []).every((r: unknown) =>
      (page.data.relations ?? []).some((n: unknown) => JSON.stringify(r) === JSON.stringify(n)),
    );
  const relationOnly = (page: typeof old) =>
    page.content === old.content &&
    withoutRelations(page.data) === withoutRelations(old.data) &&
    additive(page);
  if ((!relationOnly(a) && !relationOnly(b)) || !additive(a) || !additive(b))
    throw new Error(`同页变更冲突，需分别整合：${path}`);
  const main = relationOnly(a) ? b : a;
  const relations = new Map<string, unknown>();
  for (const r of [
    ...(main.data.relations ?? []),
    ...(a.data.relations ?? []),
    ...(b.data.relations ?? []),
  ]) {
    const key = `${r.kind}:${r.to}`;
    if (!relations.has(key)) relations.set(key, r);
  }
  return matter.stringify(main.content, { ...main.data, relations: [...relations.values()] });
}

/** Exact child revisions stay immutable; a durable parent publishes their combined changes once. */
export async function prepareReviewBatch(root: string, revisions: string[]): Promise<Review> {
  const ids = z.array(hash).min(1).max(200).parse(revisions).sort();
  if (new Set(ids).size !== ids.length) throw new Error("批量审阅包含重复版本");
  return new WorkflowStore(root).locked(() => {
    const existing = listReviews(root).find((r) => JSON.stringify(r.payload.batch) === JSON.stringify(ids));
    if (existing) return existing;
    const children = ids.map((id) => readReview(root, id));
    const writes = new Map<string, Write>();
    const base: Record<string, string> = {},
      repoRoots: Record<string, string> = {};
    const dates = new Set<string>();
    for (const child of children) {
      if (child.state !== "pending" || child.payload.batch || child.payload.drop)
        throw new Error("只可批量批准普通待审版本；资料投喂包和已有批次需单独处理");
      checkBase(root, child);
      for (const [path, value] of Object.entries(child.payload.base)) {
        if (base[path] && base[path] !== value) throw new Error(`批次基线不一致：${path}`);
        base[path] = value;
      }
      for (const [repo, value] of Object.entries(child.payload.repoRoots)) {
        if (repoRoots[repo] && repoRoots[repo] !== value) throw new Error(`源码位置不一致：${repo}`);
        repoRoots[repo] = value;
      }
      if (child.payload.decision.revisions?.length && child.payload.decision.revisionDate)
        dates.add(child.payload.decision.revisionDate);
      for (const write of child.payload.writes) {
        if (DERIVED.has(write.path)) continue;
        const previous = writes.get(write.path);
        if (!previous || previous.after === write.after) {
          writes.set(write.path, { ...write });
          continue;
        }
        if (
          previous.before !== write.before ||
          !write.before ||
          !previous.after ||
          !write.after ||
          !/^wiki\/(concepts|params|sources)\//.test(write.path)
        )
          throw new Error(`批量文件冲突：${write.path}`);
        previous.after = mergePageWrites(write.before, previous.after, write.after, write.path);
      }
    }
    if (dates.size > 1) throw new Error("正文修订日期不同，需分批批准以保留历史");
    const decisions = children.map((r) => r.payload.decision);
    const payload = payloadSchema.parse({
      base,
      repoRoots,
      writes: [...writes.values()].sort((a, b) => a.path.localeCompare(b.path)),
      batch: ids,
      log: children.map((r) => r.payload.log ?? "").join(""),
      decision: {
        promoted: [...new Set(decisions.flatMap((d) => d.promoted))],
        merged: decisions.flatMap((d) => d.merged),
        rejected: decisions.flatMap((d) => d.rejected),
        contradictions: decisions.flatMap((d) => d.contradictions),
        revisions: decisions.flatMap((d) => d.revisions ?? []),
        revisionDate: [...dates][0],
      },
    });
    const review: Review = { id: digest(JSON.stringify(payload)), state: "pending", payload };
    save(root, review);
    return review;
  });
}

/** 只核对本包依赖的文件；库里别处的改动（别的页、别的草稿、手册）不让本包过期 */
function checkBase(root: string, review: Review): void {
  const writes = new Map(review.payload.writes.map((w) => [w.path, w]));
  for (const path of new Set([...Object.keys(review.payload.base), ...writes.keys()])) {
    if (DERIVED.has(path)) continue;
    const text = optionalText(root, path);
    const write = writes.get(path);
    if (review.state === "publishing" && write && (text === write.before || text === write.after)) continue;
    // 原始材料按内容寻址：别的包先存进了同一份，字节相同就不算冲突
    if (write && write.before === null && path.startsWith("wiki/raw/") && text === write.after) continue;
    if ((text === null ? undefined : digest(text)) !== review.payload.base[path])
      throw new Error(`基础内容发生变化：${path}；保留当前内容，需重新整合审阅`);
  }
}

/** 本包写出的正式页引用的原始材料：内容寻址、本不该变，变了说明证据被改，包要过期 */
function citedRaw(writes: Write[], before: Map<string, string>): string[] {
  const out = new Set<string>();
  for (const write of writes) {
    if (!write.after || !/^wiki\/(concepts|params|sources)\/[^/]+\.md$/.test(write.path)) continue;
    const page = parsePage(write.path.slice(5), write.after).page;
    const refs = [
      ...(page?.fm.sources ?? []).flatMap((ref) => parseRawRef(ref)?.path ?? []),
      ...(page?.fm.rawSources ?? []),
    ];
    for (const ref of refs) if (before.has(`wiki/${ref}`)) out.add(`wiki/${ref}`);
  }
  return [...out];
}

/** 在当时的 log.md 末尾追加本包条目；恢复发布时已追加过就不再追加 */
function appendLog(root: string, log: string): void {
  const current = optionalText(root, LOG) ?? "# Wiki log\n";
  if (current.includes(log)) return;
  replaceText(root, LOG, `${current.endsWith("\n") ? current : `${current}\n`}${log}`);
}

export async function createReview(
  root: string,
  before: Map<string, string>,
  after: Map<string, string>,
  decision: Review["payload"]["decision"],
  repoRoots: Record<string, string> = {},
  dependencies: string[] = [],
  drop?: Review["payload"]["drop"],
): Promise<Review> {
  return new WorkflowStore(root).locked(() =>
    createReviewInLock(root, before, after, decision, repoRoots, dependencies, drop),
  );
}

/** Caller holds the shared workflow lock so deduplication and proposal creation are one transaction. */
export function createReviewInLock(
  root: string,
  before: Map<string, string>,
  after: Map<string, string>,
  decision: Review["payload"]["decision"],
  repoRoots: Record<string, string> = {},
  dependencies: string[] = [],
  drop?: Review["payload"]["drop"],
): Review {
  if (listReviews(root).some((r) => r.state === "publishing")) throw new Error("先恢复未完成的发布");
  const logBefore = before.get(LOG) ?? "";
  const logAfter = after.get(LOG) ?? logBefore;
  if (!logAfter.startsWith(logBefore)) throw new Error("整合只能在 log.md 末尾追加");
  const log = logAfter.slice(logBefore.length);
  const base = new Map([...before].filter(([path]) => !DERIVED.has(path)));
  const candidate = new Map([...after].filter(([path]) => !DERIVED.has(path)));
  for (const [path, text] of base) {
    if (!/^wiki\/(concepts|params|sources)\//.test(path)) continue;
    const section = lineageSection(text);
    if (section !== undefined && lineageSection(candidate.get(path) ?? "") !== section)
      throw new Error(`版本谱系为脚本产物，整合不能改写或删除：${path}`);
    const definition = protectedParamSection(text);
    if (definition !== undefined && protectedParamSection(candidate.get(path) ?? "") !== definition)
      throw new Error(`参数定义为脚本产物，整合不能改写或删除：${path}`);
  }
  const accepted = new Set([...decision.promoted, ...decision.merged.map((m) => m.from)]);
  const ids = [...accepted, ...decision.rejected.map((r) => r.id)];
  // 本批草稿无论晋升、合并还是被整合判掉，都是本包的依据；晋升与合并落到的正式页即使没改写，也是本包审的对象
  const targets = [...decision.promoted, ...decision.merged.map((m) => m.into)];
  const depends = new Set(
    [
      ...dependencies,
      ...ids.map((id) => `wiki/_drafts/${id}.md`),
      ...targets.flatMap((id) => PAGE_DIRS.map((dir) => `wiki/${dir}/${id}.md`)),
    ].filter((p) => base.has(p)),
  );
  const store = new WorkflowStore(root);
  for (const id of new Set(store.verifyDrafts(ids))) {
    const path = `wiki/_jobs/${id}.json`;
    const text = optionalText(root, path)!;
    const job = jobSchema.parse(JSON.parse(text));
    base.set(path, text);
    depends.add(path);
    candidate.set(
      path,
      job.input.targets.every((t) => accepted.has(t)) ? encode({ ...job, state: "integrated" }) : text,
    );
  }
  const writes = [...new Set([...base.keys(), ...candidate.keys()])]
    .sort()
    .filter((p) => base.get(p) !== candidate.get(p))
    .map((path) => ({ path, before: base.get(path) ?? null, after: candidate.get(path) ?? null }));
  for (const write of writes) if (write.before !== null) depends.add(write.path);
  for (const path of citedRaw(writes, base)) depends.add(path);
  const payload = payloadSchema.parse({
    base: Object.fromEntries([...depends].sort().map((path) => [path, digest(base.get(path)!)])),
    writes,
    decision,
    repoRoots,
    ...(log ? { log } : {}),
    ...(drop ? { drop } : {}),
  });
  if (payload.writes.some((w) => !allowed(w))) throw new Error("候选包含不允许的发布路径或操作");
  validateDropReceipt(root, payload.drop, payload.writes, payload.decision.revisions);
  const id = digest(JSON.stringify(payload));
  const record: Review = { id, state: "pending", payload };
  checkBase(root, record);
  if (existsSync(localFile(root, reviewPath(id)))) return readReview(root, id);
  save(root, record);
  markWorkspaceDirty(root, [reviewPath(record.id)]);
  return record;
}

function withTemp<T>(fn: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), "wiki-review-"));
  const within = relative(resolve(tmpdir()), resolve(root));
  if (!within.startsWith("wiki-review-") || within.includes("..")) throw new Error("非法审阅临时目录");
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Deterministic human-readable diff of the same bytes that approval will publish. */
export function reviewDiff(root: string, id: string): string {
  const review = readReview(root, id);
  return withTemp((temp) =>
    [...review.payload.writes]
      .sort(
        (a, b) =>
          Number(!/^wiki\/(concepts|sources|params)\//.test(a.path)) -
          Number(!/^wiki\/(concepts|sources|params)\//.test(b.path)),
      )
      .map((write) => {
        writeFileSync(join(temp, "before"), write.before ?? "");
        writeFileSync(join(temp, "after"), write.after ?? "");
        const result = spawnSync(
          "git",
          ["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--", "before", "after"],
          { cwd: temp, encoding: "utf8" },
        );
        if (result.status !== 0 && result.status !== 1) throw new Error(result.stderr || "diff 失败");
        return `\n${write.path} (${write.before === null ? "新增" : write.after === null ? "删除" : "更新"})\n${result.stdout}`;
      })
      .join(""),
  );
}

/** 在当前正式库上叠加本包、重建派生文件后整体校验：别的包先发布了什么，这里都算进去 */
function validateCandidate(root: string, review: Review, validate?: Validate): void {
  withTemp((stage) => {
    for (const [path, text] of wikiContents(root)) replaceText(stage, path, text);
    mirrorPublicIllustrations(root, stage);
    for (const write of review.payload.writes)
      if (!write.path.startsWith("wiki/_jobs/") && !DERIVED.has(write.path))
        replaceText(stage, write.path, write.after);
    if (review.payload.log) appendLog(stage, review.payload.log);
    if (runBuild(stage).problems) throw new Error("批准校验失败：叠加本包后页面 schema 有错");
    const touchedPages = review.payload.writes
      .filter((w) => /^wiki\/(concepts|params|sources)\//.test(w.path))
      .map((w) => w.path);
    const touchedDiagrams = [
      ...new Set(
        review.payload.writes
          .filter((w) => /^wiki\/diagrams\/.+\.(yaml|svg)$/.test(w.path))
          .map((w) =>
            w.path
              .split("/")
              .at(-1)!
              .replace(/\.(yaml|svg)$/, ""),
          ),
      ),
    ];
    const preservedRefs = new Map<string, Set<string>>();
    for (const w of review.payload.writes) {
      if (!w.before || !/^wiki\/(concepts|params|sources)\//.test(w.path)) continue;
      const parsed = parsePage(w.path.slice(5), w.before).page;
      if (parsed?.fm.sources.length) preservedRefs.set(w.path.slice(5), new Set(parsed.fm.sources));
    }
    const issues = validate
      ? validate(stage, review.payload.repoRoots)
      : validateIntegration(stage, review.payload.repoRoots, {
          publicRoot: join(root, "public"),
          touchedPages,
          touchedDiagrams,
          preservedRefs,
        });
    issues.push(
      ...validateDropAssets(
        stage,
        review.payload.writes.map((w) => w.path),
        !!review.payload.drop,
      ),
    );
    if (issues.length) throw new Error(`批准校验失败：\n${issues.join("\n")}`);
  });
}

/** A durable publishing state is written BEFORE the first mutation. Recovery resumes exactly this revision. */
export async function approveReview(
  root: string,
  id: string,
  deps: { validate?: Validate; afterWrite?: (path: string) => void } = {},
): Promise<Review> {
  return new WorkflowStore(root).locked(() => {
    const review = readReview(root, id);
    if (review.state === "published") return review;
    if (review.state === "rejected") throw new Error("该 revision 已驳回，不能批准或自动复活");
    if (listReviews(root).some((r) => r.id !== id && r.state === "publishing"))
      throw new Error("先恢复其他未完成的发布");
    for (const childId of review.payload.batch ?? []) {
      const child = readReview(root, childId);
      if (child.state !== "pending" && !(child.state === "published" && child.publishedBy === id))
        throw new Error(`批次子版本状态已变化：${childId}`);
    }
    checkBase(root, review);
    validateDropReceipt(root, review.payload.drop, review.payload.writes, review.payload.decision.revisions);
    for (const write of review.payload.writes) {
      // 发布会消费草稿；自动生成区保护针对保留下来的正式页。
      const officialPage = /^wiki\/(concepts|params|sources)\//.test(write.path);
      if (officialPage && write.before)
        for (const extract of [lineageSection, protectedParamSection]) {
          const section = extract(write.before);
          if (section !== undefined && extract(write.after ?? "") !== section)
            throw new Error(`自动生成区被修改：${write.path}`);
        }
      if (!officialPage || !write.before || !write.after) continue;
      const id = write.path.split("/").at(-1)!.slice(0, -3);
      verifyRevision(
        write.path.slice(5),
        write.before,
        write.after,
        review.payload.decision.revisions?.find((r) => r.id === id),
        review.payload.decision.revisionDate ?? "",
        {
          siblingWrites: review.payload.writes,
          factDispositions:
            review.payload.drop?.receipt?.protocol === 4
              ? review.payload.drop.receipt.factDispositions
              : undefined,
          skipFactDisposition: review.payload.drop?.protocol === 3,
        },
      );
    }
    validateCandidate(root, review, deps.validate);
    checkBase(root, review);
    review.state = "publishing";
    save(root, review);
    markWorkspaceDirty(root, [reviewPath(review.id)]);
    // Evidence and pages first; consumed drafts and job receipts last. Original bytes remain in the manifest.
    const priority = (w: Write) =>
      w.path.startsWith("wiki/raw/")
        ? 0
        : w.path.startsWith("wiki/_drafts/")
          ? 2
          : w.path.startsWith("wiki/_jobs/")
            ? 3
            : 1;
    for (const write of [...review.payload.writes].sort((a, b) => priority(a) - priority(b))) {
      if (DERIVED.has(write.path)) continue;
      const actual = optionalText(root, write.path);
      if (actual === write.after) continue;
      if (actual !== write.before) throw new Error(`发布期间内容被修改：${write.path}`);
      replaceText(root, write.path, write.after);
      deps.afterWrite?.(write.path);
    }
    if (review.payload.log) appendLog(root, review.payload.log);
    if (runBuild(root).problems) throw new Error("发布后重建注册表与目录失败");
    for (const write of review.payload.writes)
      if (!DERIVED.has(write.path) && optionalText(root, write.path) !== write.after)
        throw new Error(`发布后核对失败：${write.path}`);
    checkBase(root, review);
    for (const childId of review.payload.batch ?? []) {
      const child = readReview(root, childId);
      save(root, { ...child, state: "published", publishedBy: id });
    }
    review.state = "published";
    save(root, review);
    markWorkspaceDirty(root);
    return review;
  });
}

export async function rejectReview(root: string, id: string, reason: string): Promise<Review> {
  if (!reason.trim()) throw new Error("驳回需填写原因");
  return new WorkflowStore(root).locked(() => {
    const review = readReview(root, id);
    if (review.state === "rejected") return review;
    if (review.state !== "pending") throw new Error("只能驳回尚未批准的 revision");
    review.state = "rejected";
    review.reason = reason.trim();
    save(root, review);
    markWorkspaceDirty(root, [reviewPath(review.id)]);
    return review;
  });
}

/** User-authorized deduplication: retain the immutable proposal and stop automatic recompilation. */
export async function retireReview(root: string, id: string, reason: string): Promise<Review> {
  if (!reason.trim()) throw new Error("退役需填写原因");
  return new WorkflowStore(root).locked(() => {
    const review = readReview(root, id);
    if (review.state !== "pending" && review.state !== "rejected") throw new Error("只能退役未发布的审阅");
    retireReviewTasksInLock(root, id, reason);
    review.state = "rejected";
    review.reason = reason.trim();
    save(root, review);
    markWorkspaceDirty(root, [reviewPath(review.id), "_jobs/queue"]);
    return review;
  });
}
