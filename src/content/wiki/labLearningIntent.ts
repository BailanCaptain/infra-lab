import { ID_RE } from "./refs";
import type { wikiTargetVersion } from "./versionWindow";

/** Reading context only. Historical measurements never set an execution target. */
export interface LabLearningIntentV1 {
  version: 1;
  pageId: string;
  anchor?: string;
  targetVersion: ReturnType<typeof wikiTargetVersion>;
  caseId?: string;
  presetId?: string;
}

const key = "infra-lab:learning-intent:v1";
const isId = (x: unknown): x is string => typeof x === "string" && x.length <= 128 && ID_RE.test(x);

export function parseLearningIntent(raw: unknown): LabLearningIntentV1 | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const { version, pageId, anchor, targetVersion, caseId, presetId } = value;
    if (
      version !== 1 ||
      !isId(pageId) ||
      (targetVersion !== "v0.34.0" && targetVersion !== "main") ||
      (anchor !== undefined &&
        (typeof anchor !== "string" || !/^[\p{L}\p{M}\p{N}\p{Pc}-]{1,256}$/u.test(anchor))) ||
      (caseId !== undefined && !isId(caseId)) ||
      (presetId !== undefined &&
        (typeof presetId !== "string" ||
          presetId.length > 128 ||
          !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(presetId))) ||
      Object.keys(value).some(
        (k) => !["version", "pageId", "anchor", "targetVersion", "caseId", "presetId"].includes(k),
      )
    )
      return null;
    return value;
  } catch {
    return null;
  }
}

export function serializeLearningIntent(intent: LabLearningIntentV1) {
  const raw = JSON.stringify(intent);
  if (!parseLearningIntent(raw)) throw new Error("无效的工坊学习意图");
  return raw;
}

// History state travels with the navigation. Opening in a new tab still resolves ?node.
export function workshopLink(intent: LabLearningIntentV1) {
  return {
    to: `/journey?node=${encodeURIComponent(intent.pageId)}`,
    state: { labLearningIntent: serializeLearningIntent(intent) },
  };
}

export function wikiBackLink(pageId: string, intent?: LabLearningIntentV1 | null): string {
  const base = `/wiki/${encodeURIComponent(pageId)}`;
  if (!intent || intent.pageId !== pageId) return base;
  const ver = `?ver=${encodeURIComponent(intent.targetVersion)}`;
  const hash = intent.anchor ? `#${encodeURIComponent(intent.anchor)}` : "";
  return `${base}${ver}${hash}`;
}

// Optional one-shot transfer for hosts without history state. Never persist trace data.
type IntentStorage = Pick<Storage, "setItem" | "getItem" | "removeItem">;
export function storeLearningIntent(intent: LabLearningIntentV1, storage?: IntentStorage) {
  const raw = serializeLearningIntent(intent);
  try {
    (storage ?? sessionStorage).setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

export function takeLearningIntent(storage?: IntentStorage) {
  try {
    const target = storage ?? sessionStorage;
    const raw = target.getItem(key);
    target.removeItem(key);
    return parseLearningIntent(raw);
  } catch {
    return null;
  }
}
