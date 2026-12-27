import type { IncomingMessage, ServerResponse } from "node:http";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { DIAGRAM_DIR, diagramRefs, diagramSpecSchema, isNativeSvgSpec } from "../scripts/wiki/diagrams";
import { validateNativeSvg } from "../scripts/wiki/native-svg";
import { parsePage } from "../scripts/wiki/pages";
import {
  approveReview,
  prepareReviewBatch,
  readReview,
  rejectReview,
  reviewDiff,
} from "../scripts/wiki/review";
import { optionalText } from "../scripts/wiki/review-files";
import { ID_RE } from "../src/content/wiki/schema";
import { buildToc } from "../src/content/wiki/toc";

const revision = z.string().regex(/^[a-f0-9]{64}$/);
const approveInput = z.object({ revision }).strict();
const rejectInput = approveInput.extend({ reason: z.string().trim().min(1).max(2000) }).strict();

import { checkLocalReader, checkWriter, HttpError, parseWikiUrl, readJson, send } from "./http";
import { listReviewSummariesAsync, markWorkspaceDirty } from "./workspace-cache";

/** HTTP only transports existing revisions. CLI and HTTP call the same publisher. */
export async function handleReview(
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
): Promise<boolean> {
  const url = parseWikiUrl(req, res);
  if (!url) return true;
  const path = url.pathname;
  if (path !== "/api/wiki/reviews" && !path.startsWith("/api/wiki/reviews/")) return false;
  try {
    if (path === "/api/wiki/reviews") {
      if (req.method !== "GET") throw new HttpError(405, "需要 GET");
      checkLocalReader(req);
      send(res, 200, {
        reviews: await listReviewSummariesAsync(root),
      });
      return true;
    }
    // The caller names the exact revisions it selected; never include newly arriving drafts.
    if (path === "/api/wiki/reviews/batch/approve") {
      if (req.method !== "POST") throw new HttpError(405, "需要 POST");
      checkWriter(req);
      const { revisions } = z
        .object({ revisions: z.array(revision).min(1).max(200) })
        .strict()
        .parse(await readJson(req));
      const batch = await prepareReviewBatch(root, revisions);
      const result = await approveReview(root, batch.id);
      markWorkspaceDirty(root);
      send(res, 200, {
        batch: { id: result.id, state: result.state },
        reviews: revisions.map((id) => ({ id, state: "published" })),
      });
      return true;
    }
    const match = /^\/api\/wiki\/reviews\/([a-f0-9]{64})(?:\/(approve|reject))?$/.exec(path);
    if (!match) throw new HttpError(400, "需要完整的 revision 与合法操作");
    const id = match[1]!;
    const action = match[2];
    if (req.method !== (action ? "POST" : "GET")) throw new HttpError(405, action ? "需要 POST" : "需要 GET");
    if (!action) {
      checkLocalReader(req);
      const review = readReview(root, id);
      const placement = (path: string, text: string | null) => {
        if (!text) return "无此页";
        const page = parsePage(path.replace(/^wiki\//, ""), text).page;
        if (!page) return "未编排";
        return buildToc([page.fm])
          .flatMap((p) => p.sections.map((s) => `${p.title} → ${s.title} → ${page.fm.title}`))
          .join("；");
      };
      const placements = review.payload.drop
        ? review.payload.writes
            .filter((w) => /^wiki\/(concepts|sources|params)\/.*\.md$/.test(w.path))
            .map((w) => ({
              path: w.path,
              before: placement(w.path, w.before),
              after: placement(w.path, w.after),
            }))
        : [];
      const stagedSvgIds = new Set(
        review.payload.writes
          .filter((w) => w.path.endsWith(".svg") && w.after)
          .map((w) =>
            w.path
              .split("/")
              .at(-1)!
              .replace(/\.svg$/, ""),
          ),
      );
      const diagrams: Record<string, string> = {};
      for (const w of review.payload.writes) {
        if (!/^wiki\/(concepts|sources|params)\/[a-z0-9][a-z0-9-]*\.md$/.test(w.path)) continue;
        for (const text of [w.before, w.after]) {
          if (!text) continue;
          for (const ref of diagramRefs(text)) {
            if (!ID_RE.test(ref) || stagedSvgIds.has(ref) || ref in diagrams) continue;
            const yamlText = optionalText(root, `wiki/${DIAGRAM_DIR}/${ref}.yaml`);
            if (!yamlText) continue;
            let parsedSpec: ReturnType<typeof diagramSpecSchema.safeParse>;
            try {
              parsedSpec = diagramSpecSchema.safeParse(parseYaml(yamlText));
            } catch {
              continue;
            }
            if (!parsedSpec.success || parsedSpec.data.id !== ref) continue;
            const svg = optionalText(root, `wiki/${DIAGRAM_DIR}/${ref}.svg`);
            if (!svg) continue;
            if (isNativeSvgSpec(parsedSpec.data) && validateNativeSvg(svg, parsedSpec.data.size).length > 0) {
              continue;
            }
            diagrams[ref] = svg;
          }
        }
      }
      send(res, 200, { review, diff: reviewDiff(root, id), placements, diagrams });
      return true;
    }
    checkWriter(req);
    const input = (action === "approve" ? approveInput : rejectInput).parse(await readJson(req));
    if (input.revision !== id) throw new HttpError(400, "批准版本与所选 revision 不一致");
    const review =
      action === "approve"
        ? await approveReview(root, id)
        : await rejectReview(root, id, rejectInput.parse(input).reason);
    markWorkspaceDirty(root, action === "approve" ? undefined : [`_jobs/reviews/${review.id}.json`]);
    send(res, 200, { id: review.id, state: review.state, reason: review.reason });
  } catch (error) {
    const status =
      error instanceof HttpError
        ? error.status
        : error instanceof z.ZodError
          ? 400
          : (error as NodeJS.ErrnoException).code === "ENOENT"
            ? 404
            : 409;
    send(res, status, { error: error instanceof z.ZodError ? "请求或审阅记录不符合契约" : String(error) });
  }
  return true;
}
