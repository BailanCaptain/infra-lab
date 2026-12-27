/**
 * Zod-free chat history persistence & state helpers used by `chat-controller.ts` / `assistant-context.tsx`.
 * Keeps `dist/index.html` preload free of the ~55 KB Zod bundle across all routes.
 */
import type { ChatProvider } from "../../content/wiki/chat-models";

export const CHAT_HISTORY_KEY = "wiki-chat-history-v1";

export type RuleVersionValue = "v0.30.0" | "v0.32.0rc" | "v0.34.0" | "main" | "rfork";
export type AscendFamilyValue = "A2" | "A3" | "310P" | "A5";
export type CardIdValue = "a2-64g" | "a2-32g" | "a3-die64g" | "310p-24g" | "950dt-128g";
export type WeightPrecisionValue =
  | "bf16"
  | "fp16"
  | "w8a8"
  | "w8a8_dynamic"
  | "w4a8"
  | "fp8_block"
  | "w8a8sc_310p";
export type KvCacheDtypeValue = "auto" | "int8" | "mxfp8";
export type CudagraphModeValue = "NONE" | "PIECEWISE" | "FULL_DECODE_ONLY" | "FULL" | "FULL_AND_PIECEWISE";

export interface DeployAnalysisPayload {
  kind: "deploy";
  model: string | Record<string, unknown>;
  cardId: CardIdValue;
  version?: RuleVersionValue | undefined;
  weightPrecision?: WeightPrecisionValue | undefined;
  activationDtype?: "bfloat16" | "float16" | undefined;
  kvCacheDtype?: KvCacheDtypeValue | undefined;
  blockSize?: number | undefined;
  userSpecifiedBlockSize?: boolean | undefined;
  weightNzMode?: 0 | 1 | 2 | undefined;
  tpSize?: number | undefined;
  ppSize?: number | undefined;
  dpSize?: number | undefined;
  dpLocalSize?: number | undefined;
  pcpSize?: number | undefined;
  dcpSize?: number | undefined;
  enableEp?: boolean | undefined;
  useV2ModelRunner?: boolean | undefined;
  userSpecifiedUseV2ModelRunner?: boolean | undefined;
  enableEplb?: boolean | undefined;
  dynamicEplb?: boolean | undefined;
  engramCpuOffload?: boolean | undefined;
  numSpecTokens?: number | undefined;
  speculativeConfig?: Record<string, unknown> | undefined;
  gpuMemoryUtilization?: number | undefined;
  maxModelLen?: number | undefined;
  autoMaxModelLen?: "auto" | "-1" | undefined;
  allowLongMaxModelLen?: boolean | undefined;
  hcclBuffsizeMiB?: number | undefined;
  maxNumBatchedTokens?: number | undefined;
  maxNumSeqs?: number | undefined;
  cudagraphMode?: CudagraphModeValue | undefined;
  cudagraphCaptureCount?: number | undefined;
  enforceEager?: boolean | undefined;
  decodeBatchSize?: number | undefined;
  prefillTokens?: number | undefined;
  decodeContextLen?: number | undefined;
}

export interface DoctorModelTraitOverride {
  isMoe?: boolean | undefined;
  useMla?: boolean | undefined;
  sfaDcpReplicatedIndexer?: boolean | undefined;
  isKdaHybrid?: boolean | undefined;
  isAllKda?: boolean | undefined;
  hasEngram?: boolean | undefined;
  derivedMaxPosition?: number | undefined;
  numExperts?: number | undefined;
  numExpertsPerTok?: number | undefined;
  numAttentionHeads?: number | undefined;
  numKvHeads?: number | undefined;
  headDim?: number | undefined;
}

export interface DoctorAnalysisPayload {
  kind: "doctor";
  command: string;
  decodeCommand?: string | undefined;
  mode?: "minimal" | "full" | undefined;
  hardwareFamily?: AscendFamilyValue | undefined;
  decodeHardwareFamily?: AscendFamilyValue | undefined;
  version?: RuleVersionValue | undefined;
  crossNodeRoce?: boolean | undefined;
  modelId?: string | undefined;
  modelTraitOverride?: DoctorModelTraitOverride | undefined;
}

export type ChatAnalysisPayload = DeployAnalysisPayload | DoctorAnalysisPayload;

export interface PendingChatAttachment {
  title: string;
  summary: string;
  sanitizedBlock: string;
  redactionCount?: number | undefined;
  suggestedQuestion?: string | undefined;
  analysis?: ChatAnalysisPayload | undefined;
}

export type TraceVersions =
  | {
      status: "found";
      commit: string;
      pins: { ref: string; contains: boolean; sameNumberCommit?: string | undefined }[];
      tags: string[];
      moreTags: number;
    }
  | { status: "no-local-clone" | "no-local-commit" | "error"; reason: string };

export type TraceView =
  | { status: "searching" }
  | { status: "failed"; reason: string }
  | { status: "skipped"; reason: string }
  | {
      status: "done";
      scope: { repos: string[]; since: string };
      complete: boolean;
      candidates: {
        repo: string;
        number: number;
        kind: "issue" | "pr";
        url: string;
        title: string;
        state: string;
        versions?: TraceVersions | undefined;
        docs?:
          | {
              url: string;
              version: string;
              reason?: string | undefined;
              mappings: {
                pinnedRef?: string | undefined;
                matchesPinned: boolean;
                localPath?: string | undefined;
                reason?: string | undefined;
              }[];
            }[]
          | undefined;
        linkedPrs?: { number: number; url: string; basis: string; versions: TraceVersions }[] | undefined;
      }[];
    };

export interface AnswerQualityDecision {
  satisfied: boolean | null;
  classification:
    | "covered"
    | "answer-error"
    | "missing-knowledge"
    | "retrieval-miss"
    | "outdated"
    | "undetermined";
  reason: string;
  answerQuote: string;
  evidence: { pageId: string; quote: string }[];
}

export type AnswerQualityView =
  | { status: "checking" }
  | { status: "unavailable"; reason: string }
  | { status: "checked"; jobId: string; revision: string; decision: AnswerQualityDecision };

export interface Msg {
  key: string;
  role: "user" | "agent";
  text: string;
  status?: "pending" | "complete" | "interrupted" | "failed" | undefined;
  uncited?: boolean | undefined;
  uncovered?: boolean | undefined;
  citationReason?: string | undefined;
  reading?: string[] | undefined;
  answerId?: string | undefined;
  revision?: string | undefined;
  online?: boolean | undefined;
  versionNotice?: string | undefined;
  toolNotice?: string | undefined;
  gapNotice?: string | undefined;
  trace?: TraceView | undefined;
  model?:
    | {
        provider?: ChatProvider | undefined;
        requested?: string | undefined;
        answeredBy?: string | undefined;
        switched: boolean;
        switches: { event: string; from: string; to: string; reason?: string | undefined }[];
      }
    | undefined;
  related?: { id: string; title: string; href: string; note: string }[] | undefined;
  quality?: AnswerQualityView | undefined;
  rawDraft?: string | undefined;
  retryAttachment?: PendingChatAttachment | undefined;
}

export interface ChatHistory {
  version: 1;
  msgs: Msg[];
  input: string;
  sessionId?: string | undefined;
}

/** 问答接口非 200 时给读者看的话：带上后端 JSON 里的说明（如 409「会话正在回答」），去掉 Error: 前缀 */
export function chatHttpError(status: number, body: string): string {
  let detail = "";
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string")
      detail = parsed.error.replace(/^\w*Error:\s*/, "").trim();
  } catch {
    // 不是 JSON（例如代理返回的网页）：只报状态码
  }
  return detail ? `服务返回 ${status}：${detail}` : `服务返回 ${status}`;
}

export function interruptMessage(msg: Msg): Msg {
  return {
    ...msg,
    status: "interrupted",
    trace:
      msg.trace?.status === "searching"
        ? { status: "failed", reason: "回答中断，未收到搜索结果" }
        : msg.trace,
    quality:
      msg.quality?.status === "checking"
        ? { status: "unavailable", reason: "回答中断，未收到核对结果" }
        : msg.quality,
  };
}

export function settleFailedMessage(msg: Msg): Msg {
  const { answerId: _unusedAnswerId, ...rest } = msg;
  return {
    ...rest,
    status: "failed",
    trace:
      msg.trace?.status === "searching"
        ? { status: "failed", reason: "回答出错，未收到搜索结果" }
        : msg.trace,
    quality:
      msg.quality?.status === "checking"
        ? { status: "unavailable", reason: "回答出错，未收到核对结果" }
        : msg.quality,
  };
}

export function settleCompletedMessage(msg: Msg): Msg {
  const { retryAttachment: _unusedRetry, rawDraft: _unusedDraft, ...rest } = msg;
  return {
    ...rest,
    status: "complete",
    trace:
      msg.trace?.status === "searching"
        ? { status: "failed", reason: "连接结束，未收到搜索结果" }
        : msg.trace,
    quality:
      msg.quality?.status === "checking"
        ? { status: "unavailable", reason: "独立核对未完成，未收到核对结果" }
        : msg.quality,
  };
}

const VALID_ROLES = new Set(["user", "agent"]);
const VALID_STATUSES = new Set(["pending", "complete", "interrupted", "failed"]);

function validateHistoryRuntime(raw: unknown): ChatHistory {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("无效的聊天记录格式");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.msgs) || typeof obj.input !== "string") {
    throw new Error("聊天记录缺少必需字段");
  }
  if (obj.sessionId !== undefined && typeof obj.sessionId !== "string") {
    throw new Error("聊天记录 sessionId 无效");
  }
  const msgs: Msg[] = obj.msgs.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("聊天消息格式无效");
    }
    const m = item as Record<string, unknown>;
    if (
      typeof m.key !== "string" ||
      typeof m.role !== "string" ||
      !VALID_ROLES.has(m.role) ||
      typeof m.text !== "string"
    ) {
      throw new Error("聊天消息缺少 key/role/text");
    }
    if (m.status !== undefined && (typeof m.status !== "string" || !VALID_STATUSES.has(m.status))) {
      throw new Error("聊天消息 status 无效");
    }
    const copy: Record<string, unknown> = { ...m };
    if (copy.rawDraft !== undefined && typeof copy.rawDraft !== "string") {
      delete copy.rawDraft;
    }
    if (
      copy.retryAttachment !== undefined &&
      (!copy.retryAttachment ||
        typeof copy.retryAttachment !== "object" ||
        typeof (copy.retryAttachment as Record<string, unknown>).title !== "string" ||
        typeof (copy.retryAttachment as Record<string, unknown>).summary !== "string" ||
        typeof (copy.retryAttachment as Record<string, unknown>).sanitizedBlock !== "string")
    ) {
      delete copy.retryAttachment;
    }
    if (copy.reading !== undefined) {
      if (!Array.isArray(copy.reading)) {
        delete copy.reading;
      } else {
        copy.reading = copy.reading.filter((entry): entry is string => typeof entry === "string");
      }
    }
    if (copy.related !== undefined) {
      if (!Array.isArray(copy.related)) {
        delete copy.related;
      } else {
        const validRelated = copy.related.filter((entry) => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
          const r = entry as Record<string, unknown>;
          return (
            typeof r.id === "string" &&
            typeof r.title === "string" &&
            typeof r.href === "string" &&
            typeof r.note === "string"
          );
        });
        if (validRelated.length > 0) copy.related = validRelated;
        else delete copy.related;
      }
    }
    if (copy.quality !== undefined) {
      const q = copy.quality;
      const isValidQuality = (() => {
        if (!q || typeof q !== "object" || Array.isArray(q)) return false;
        const qo = q as Record<string, unknown>;
        if (qo.status === "checking") return true;
        if (qo.status === "unavailable") return typeof qo.reason === "string";
        if (qo.status === "checked") {
          const dec = qo.decision;
          if (!dec || typeof dec !== "object" || Array.isArray(dec)) return false;
          const d = dec as Record<string, unknown>;
          return (
            typeof d.classification === "string" &&
            typeof d.reason === "string" &&
            (d.satisfied === null || typeof d.satisfied === "boolean")
          );
        }
        return false;
      })();
      if (!isValidQuality) delete copy.quality;
    }
    if (copy.trace !== undefined) {
      const t = copy.trace;
      const isValidTrace = (() => {
        if (!t || typeof t !== "object" || Array.isArray(t)) return false;
        const to = t as Record<string, unknown>;
        if (to.status === "searching") return true;
        if (to.status === "failed" || to.status === "skipped") return typeof to.reason === "string";
        if (to.status === "done") {
          const sc = to.scope;
          return Boolean(
            sc &&
              typeof sc === "object" &&
              !Array.isArray(sc) &&
              Array.isArray((sc as Record<string, unknown>).repos) &&
              typeof (sc as Record<string, unknown>).since === "string" &&
              Array.isArray(to.candidates),
          );
        }
        return false;
      })();
      if (!isValidTrace) delete copy.trace;
    }
    return copy as unknown as Msg;
  });
  return {
    version: 1,
    msgs,
    input: obj.input,
    ...(obj.sessionId !== undefined ? { sessionId: obj.sessionId } : {}),
  };
}

export function readChatHistory(storage: Pick<Storage, "getItem">): ChatHistory {
  const raw = storage.getItem(CHAT_HISTORY_KEY);
  const saved = raw ? validateHistoryRuntime(JSON.parse(raw)) : { version: 1 as const, msgs: [], input: "" };
  const interrupted = saved.msgs.some((msg) => msg.status === "pending");
  return {
    ...saved,
    sessionId: interrupted ? undefined : saved.sessionId,
    msgs: saved.msgs.map((msg) =>
      msg.status === "pending"
        ? interruptMessage(msg)
        : msg.status === "failed"
          ? settleFailedMessage(msg)
          : msg.status === "interrupted"
            ? interruptMessage(msg)
            : msg.quality?.status === "checking" || msg.trace?.status === "searching"
              ? settleCompletedMessage(msg)
              : msg,
    ),
  };
}

export function writeChatHistory(storage: Pick<Storage, "setItem">, value: ChatHistory) {
  storage.setItem(CHAT_HISTORY_KEY, JSON.stringify(value));
}
