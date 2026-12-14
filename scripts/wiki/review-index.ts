// The snapshot reader runs inside Vite. Keep the publication/lint pipeline out of its dependency graph.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { dropReviewSchema } from "../../src/content/wiki/drop";
import { assertDropProtocol } from "./drop-receipt";
import { integrationSchema } from "./ingest";
import { localFile, REGISTRY, readByStamp } from "./review-files";
import { digest, jobSchema } from "./workflow";

export const hash = z.string().regex(/^[a-f0-9]{64}$/);
const writeSchema = z
  .object({ path: z.string(), before: z.string().nullable(), after: z.string().nullable() })
  .strict();
export const payloadSchema = z
  .object({
    base: z.record(hash),
    writes: z.array(writeSchema),
    decision: integrationSchema,
    repoRoots: z.record(z.string()),
    /** 本包要在 log.md 末尾追加的条目；发布时追加到当时的 log.md（2026-09-23 前的包直接带整份 log.md） */
    log: z.string().optional(),
    batch: z.array(hash).min(1).max(200).optional(),
    drop: dropReviewSchema.optional(),
  })
  .strict();
export const reviewSchema = z
  .object({
    id: hash,
    state: z.enum(["pending", "publishing", "published", "rejected"]),
    payload: payloadSchema,
    reason: z.string().optional(),
    publishedBy: hash.optional(),
  })
  .strict();
export type Review = z.infer<typeof reviewSchema>;
/** No publication action remains; unresolved contradiction findings still need review. */
export function isEmptyReview(review: Review): boolean {
  return (
    review.payload.writes.length === 0 &&
    !review.payload.log &&
    !review.payload.decision.contradictions?.length
  );
}
export type Write = z.infer<typeof writeSchema>;
export const reviewPath = (id: string) => `wiki/_jobs/reviews/${hash.parse(id)}.json`;

export function allowed(write: Write): boolean {
  const { path, before, after } = write;
  if (/^wiki\/diagrams\/[a-z0-9]+(?:-[a-z0-9]+)*\.(yaml|svg)$/.test(path)) return after !== null;
  if (/^wiki\/slices\/[a-z0-9]+(?:-[a-z0-9]+)*\.yaml$/.test(path)) return after !== null;
  if (path === REGISTRY || path === "wiki/index.md" || path === "wiki/log.md") return after !== null;
  if (/^wiki\/(concepts|params|sources)\/[a-z0-9][a-z0-9-]*\.md$/.test(path)) return after !== null;
  if (/^wiki\/_drafts\/[a-z0-9][a-z0-9-]*\.md$/.test(path)) return before !== null && after === null;
  if (/^wiki\/raw\/sha256-([a-f0-9]{64})\.md$/.test(path))
    return before === null && after !== null && path === `wiki/raw/sha256-${digest(after)}.md`;
  if (/^wiki\/_jobs\/[a-f0-9]{64}\.json$/.test(path) && before && after) {
    const old = jobSchema.parse(JSON.parse(before));
    const next = jobSchema.parse(JSON.parse(after));
    return (
      old.state === "draft" &&
      !old.screening?.blocked &&
      path === `wiki/_jobs/${old.id}.json` &&
      JSON.stringify({ ...old, state: "integrated" }) === JSON.stringify(next)
    );
  }
  return false;
}

/** The revision hash covers the complete proposal, including job transitions and validation inputs. */
export function readReview(root: string, id: string): Review {
  const record = reviewSchema.parse(JSON.parse(readFileSync(localFile(root, reviewPath(id)), "utf8")));
  if (record.id !== id || digest(JSON.stringify(record.payload)) !== id)
    throw new Error("待审 revision 内容已改变");
  assertDropProtocol(root, record.payload.drop);
  const paths = new Set<string>();
  for (const write of record.payload.writes) {
    localFile(root, write.path);
    if (
      paths.has(write.path) ||
      !allowed(write) ||
      write.before === write.after ||
      record.payload.base[write.path] !== (write.before === null ? undefined : digest(write.before))
    )
      throw new Error(`非法发布 manifest：${write.path}`);
    paths.add(write.path);
  }
  return record;
}

export function listReviews(root: string): Review[] {
  const dir = localFile(root, "wiki/_jobs/reviews");
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((p) => /^[a-f0-9]{64}\.json$/.test(p))
        .sort()
        .map((p) => readReview(root, p.slice(0, -5)))
    : [];
}

function summarizeReview({ id, state, reason, payload }: Review) {
  return {
    id,
    state,
    reason,
    decision: payload.decision,
    files: payload.writes.map((w) => w.path),
    batchable: !payload.batch && !payload.drop,
  };
}
/** Read-only listings avoid reparsing every historical proposal; publishers still read and validate originals. */
export function listReviewSummaries(root: string) {
  const dir = localFile(root, "wiki/_jobs/reviews");
  const names = existsSync(dir)
    ? readdirSync(dir)
        .filter((p) => /^[a-f0-9]{64}\.json$/.test(p))
        .sort()
    : [];
  return structuredClone(
    readByStamp("review-summaries", dir, names, (name) =>
      summarizeReview(readReview(root, name.slice(0, -5))),
    ),
  );
}
