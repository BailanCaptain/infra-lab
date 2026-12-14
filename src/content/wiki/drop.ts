import { z } from "zod";
import { CHAT_PROVIDERS } from "./chat-models";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
export const dropBudgetSchema = z
  .object({
    contextWindowTokens: z.number().int().positive(),
    outputReserveTokens: z.number().int().positive(),
    algorithm: z.literal(1),
  })
  .strict();
export const dropRangeSchema = z
  .object({
    id: z.string(),
    hash: sha,
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
  })
  .strict();
export const dropComparisonSchema = z
  .object({
    page: z.string(),
    quote: z.string().min(1),
    reason: z.string().min(1),
  })
  .strict();
export const dropProtocolSchema = z.union([z.literal(3), z.literal(4)]);
export type DropProtocol = z.infer<typeof dropProtocolSchema>;

export const factDispositionEntrySchema = z
  .object({
    pageId: z.string().min(1),
    baseHash: sha,
    candidateHash: sha,
    fact: z.string().min(1),
    context: z.string().min(1).optional(),
    // 前五项为工程事实五出口；scaffolding-pruned 是纯教学脚手架的非事实认定，须带 reason 且过硬事实守卫。
    outlet: z.enum([
      "retained",
      "superseded",
      "migrated",
      "moved-to-slice",
      "retired-window",
      "scaffolding-pruned",
    ]),
    verification: z.enum(["verbatim", "supersede-claim", "semantic-check"]),
    targetQuote: z.string().min(1).optional(),
    targetContext: z.string().min(1).optional(),
    claimOld: z.string().min(1).optional(),
    targetPage: z.string().min(1).optional(),
    targetAnchor: z.string().min(1).optional(),
    targetCandidateHash: sha.optional(),
    reason: z.string().min(1).max(2000).optional(),
    checkId: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((entry, ctx) => {
    const issue = (path: (keyof typeof entry)[], message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
    if (entry.outlet === "scaffolding-pruned") {
      if (entry.verification !== "semantic-check") {
        issue(["verification"], "scaffolding-pruned 必须经由 semantic-check 生成");
      }
      if (!entry.reason?.trim()) {
        issue(["reason"], "scaffolding-pruned 必须提供非空白 reason");
      }
      for (const forbidden of [
        "targetQuote",
        "targetContext",
        "targetPage",
        "targetAnchor",
        "targetCandidateHash",
        "claimOld",
      ] as const) {
        if (entry[forbidden] !== undefined) {
          issue([forbidden], `scaffolding-pruned 不得携带 ${forbidden}`);
        }
      }
    } else if (entry.outlet === "migrated") {
      if (!entry.targetPage?.trim()) issue(["targetPage"], "migrated 必须填写 targetPage");
      if (!entry.targetAnchor?.trim()) issue(["targetAnchor"], "migrated 必须填写 targetAnchor");
      if (!entry.targetQuote?.trim()) issue(["targetQuote"], "migrated 必须填写 targetQuote");
    } else if (entry.outlet === "superseded") {
      if (entry.verification !== "supersede-claim") {
        issue(["verification"], "superseded 必须来自 supersede-claim");
      }
      if (!entry.claimOld?.trim()) issue(["claimOld"], "superseded 必须携带 claimOld");
    } else if (entry.outlet === "retired-window" && !entry.reason?.trim()) {
      issue(["reason"], "retired-window 必须提供非空白退市原因");
    }
  });
export type FactDispositionEntry = z.infer<typeof factDispositionEntrySchema>;

const dropReceiptBaseFields = {
  baseline: sha,
  budget: dropBudgetSchema,
  resources: z.array(
    z
      .object({
        id: z.string(),
        path: z.string(),
        kind: z.enum(["source", "reference", "rule", "page", "candidate", "diagram"]),
        hash: sha,
        length: z.number().int().nonnegative(),
        origins: z.array(z.record(z.string())),
      })
      .strict(),
  ),
  requiredReads: z.array(z.string()),
  inputs: z.array(
    z
      .object({
        key: sha,
        stage: z.string(),
        rulesHash: sha,
        bytes: z.number().int(),
        limit: z.number().int(),
        requestedBytes: z.number().int().nonnegative(),
        savedBytes: z.number().int().nonnegative(),
        materials: z.array(dropRangeSchema),
      })
      .strict(),
  ),
  queries: z.array(
    z
      .object({
        query: z.string(),
        cursor: z.string().optional(),
        total: z.number().int(),
        ids: z.array(z.string()),
      })
      .strict(),
  ),
  inferredRelations: z
    .array(z.object({ a: z.string(), b: z.string(), note: z.string() }).strict())
    .optional(),
  decisions: z.array(
    z
      .object({
        topic: z.string(),
        topics: z.array(z.string()).optional(),
        evidence: z.array(z.string()).min(1),
        outcome: z.enum(["integrate", "covered", "out-of-scope"]),
        targets: z.array(z.string()),
        reason: z.string().min(1),
        comparisons: z.array(dropComparisonSchema),
      })
      .strict(),
  ),
  plans: z.array(
    z
      .object({
        path: z.string(),
        reason: z.string(),
        evidence: z.array(z.string()),
        comparisons: z.array(dropComparisonSchema),
      })
      .strict(),
  ),
  requiredChecks: z.array(z.string()),
  checks: z.array(
    z
      .object({
        id: z.string(),
        kind: z.enum(["page", "relation", "asset", "coordination", "coverage"]),
        pages: z.array(z.string()),
        asset: z.string().optional(),
        bindings: z.array(dropRangeSchema),
        inputs: z.array(sha).min(1),
        report: z.string().min(1),
      })
      .strict(),
  ),
};

export const dropReceiptV3Schema = z
  .object({
    protocol: z.literal(3),
    ...dropReceiptBaseFields,
  })
  .strict();

export const dropReceiptV4Schema = z
  .object({
    protocol: z.literal(4),
    ...dropReceiptBaseFields,
    factDispositions: z.array(factDispositionEntrySchema),
  })
  .strict();

export const dropReceiptSchema = z.discriminatedUnion("protocol", [dropReceiptV3Schema, dropReceiptV4Schema]);
export type DropBudget = z.infer<typeof dropBudgetSchema>;
export type DropRange = z.infer<typeof dropRangeSchema>;
export type DropReceipt = z.infer<typeof dropReceiptSchema>;
export const dropReviewSchema = z
  .object({
    id: z.string().uuid(),
    generation: z.number().int(),
    report: z.string(),
    protocol: dropProtocolSchema.optional(),
    receipt: dropReceiptSchema.optional(),
  })
  .strict()
  .refine(
    (d) =>
      (d.protocol !== undefined) === (d.receipt !== undefined) &&
      (d.receipt === undefined || d.protocol === d.receipt.protocol),
    "新 Drop 提案必须包含完整且协议一致的复核记录",
  );

export const dropItemSchema = z
  .object({
    name: z.string().trim().min(1).max(250),
    text: z.string().optional(),
    url: z.string().url().optional(),
    identity: z.string().trim().min(1).max(2000).optional(),
    version: z.string().trim().max(250).optional(),
  })
  .strict()
  .refine((i) => (i.text !== undefined) !== (i.url !== undefined), "每项需要文字或 URL 二选一");
export const dropInputSchema = z
  .object({
    key: z.string().min(1).max(200),
    why: z.string().max(4000).default(""),
    series: z.string().trim().max(250).optional(),
    previous: z.string().uuid().optional(),
    reintegrate: z.boolean().default(false),
    items: z.array(dropItemSchema).min(1),
  })
  .strict();
export const dropSourceSchema = z.object({
  item: z.number().int().nonnegative(),
  name: z.string(),
  sourceId: z.string(),
  revision: z.string(),
  identity: z.string().optional(),
  version: z.string().optional(),
  raw: z.string(),
  parsed: z.string(),
  url: z.string().optional(),
  receivedAt: z.string(),
  parser: z.string(),
  omissions: z.array(z.string()),
  purpose: z.string().optional(),
});
export const dropEditorialGuideSchema = z
  .object({
    page: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    text: z.string().min(1).max(200_000),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type DropEditorialGuide = z.infer<typeof dropEditorialGuideSchema>;

export const dropBatchSchema = z.object({
  schemaVersion: z.literal(2),
  id: z.string().uuid(),
  createdAt: z.string(),
  updatedAt: z.string(),
  why: z.string(),
  series: z.string().optional(),
  previous: z.string().uuid().optional(),
  fingerprint: z.string(),
  sources: z.array(dropSourceSchema),
  issues: z.array(z.object({ item: z.number(), name: z.string(), reason: z.string() })),
  state: z.enum([
    "collecting",
    "running",
    "needs-input",
    "failed",
    "cancelling",
    "cancelled",
    "review",
    "published",
    "rejected",
    "archived",
  ]),
  stage: z.string(),
  error: z.string().optional(),
  question: z.string().optional(),
  feedback: z.string().default(""),
  editorialGuides: z.array(dropEditorialGuideSchema).optional(),
  generation: z.number().int().default(0),
  ownerPid: z.number().optional(),
  token: z.string().optional(),
  selection: z
    .object({
      provider: z.enum(CHAT_PROVIDERS),
      model: z.string(),
      codexCli: z.string().optional(),
      codexAllowUserConfig: z.boolean().optional(),
      claudeCli: z.string().optional(),
      claudeSettingSources: z.string().optional(),
      apiBaseUrl: z.string().optional(),
      apiKeyEnv: z.string().optional(),
      anthropicVersion: z.string().optional(),
      harnessCommand: z.object({ command: z.string(), args: z.array(z.string()).default([]) }).optional(),
    })
    .optional(),
  protocol: dropProtocolSchema.optional(),
  budget: dropBudgetSchema.optional(),
  receipt: dropReceiptSchema.optional(),
  reviewId: z.string().optional(),
  reviews: z.array(z.string()).default([]),
  calls: z
    .array(
      z.object({
        key: z.string(),
        startedAt: z.string(),
        finishedAt: z.string().optional(),
        costUsd: z.number().optional(),
        usage: z.record(z.number()).optional(),
        error: z.string().optional(),
      }),
    )
    .default([]),
  report: z.string().optional(),
});
export type DropBatch = z.infer<typeof dropBatchSchema>;
export type DropSource = z.infer<typeof dropSourceSchema>;
export type DropItem = z.infer<typeof dropItemSchema>;
export const dropStates: Record<DropBatch["state"], string> = {
  collecting: "校对资料",
  running: "处理中",
  "needs-input": "需要补充",
  failed: "处理失败",
  cancelling: "取消处理中",
  cancelled: "已取消",
  review: "待审阅",
  published: "已发布",
  rejected: "已退回",
  archived: "无需变更",
};
