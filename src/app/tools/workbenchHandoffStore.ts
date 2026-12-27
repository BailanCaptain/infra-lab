import type {
  AscendCalcCardId,
  DoctorModelTraitOverride,
  WeightPrecision,
} from "../../sim/modelspec/deployCalculator";
import type { AscendFamily, AscendTargetVersion } from "../../sim/rules";
import {
  needsYamlAstRedaction,
  sanitizeDiagnosticTextFast,
  stripTerminalControlSequences,
} from "../../sim/shared/fastCredentialRedactor";

const SAFE_WIKI_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,127}$/i;
const UNSAFE_ANCHOR_CHAR_RE = /[\r\n\0/\\=<>@"'`#:[\]{}\s]/;

function sanitizeWikiBackAnchor(rawAnchor: string | null | undefined): string | null {
  const clean = stripTerminalControlSequences(rawAnchor ?? "")
    .trim()
    .replace(/^#+/, "");
  if (!clean || clean.length > 128 || UNSAFE_ANCHOR_CHAR_RE.test(clean)) return null;
  if (needsYamlAstRedaction(clean) || sanitizeDiagnosticTextFast(clean).redactionCount > 0) return null;
  return clean;
}

export function preserveWikiBackParams(target: URLSearchParams, preserve?: URLSearchParams): void {
  if (!preserve) return;
  const fromPage = preserve.get("fromPage")?.trim();
  const safeAnchor = sanitizeWikiBackAnchor(preserve.get("fromAnchor"));
  if (fromPage && SAFE_WIKI_SLUG_RE.test(fromPage)) {
    target.set("fromPage", fromPage);
    if (safeAnchor) {
      target.set("fromAnchor", safeAnchor);
    }
  }
}

export interface ToolsBackTarget {
  pathname: string;
  hash: string;
  fromPage: string | null;
}

export function resolveToolsBackTarget(params: URLSearchParams): ToolsBackTarget {
  const rawPage = params.get("fromPage")?.trim() ?? "";
  if (!rawPage || !SAFE_WIKI_SLUG_RE.test(rawPage)) {
    return { pathname: "/wiki", hash: "", fromPage: null };
  }
  const safeAnchor = sanitizeWikiBackAnchor(params.get("fromAnchor"));
  return {
    pathname: `/wiki/${rawPage}`,
    hash: safeAnchor ? `#${safeAnchor}` : "",
    fromPage: rawPage,
  };
}

export interface DoctorHandoffPayload {
  readonly seq: number;
  readonly commandText: string;
  readonly topology?: "single" | "pd" | undefined;
  readonly decodeCommandText?: string | undefined;
  readonly decodeHardwareFamily?: AscendFamily | undefined;
  readonly hardwareFamily: AscendFamily;
  readonly cardId?: AscendCalcCardId | undefined;
  readonly weightPrecision?: WeightPrecision | undefined;
  readonly version: AscendTargetVersion;
  readonly sourceLabel: string;
  readonly modelId?: string | undefined;
  readonly modelTraitOverride?: DoctorModelTraitOverride | undefined;
}

function createHandoffChannel<T extends { readonly seq: number }>(notify: () => void) {
  let seq = 0;
  let payload: T | null = null;
  return {
    get: () => payload,
    send(input: Omit<T, "seq">): T {
      seq += 1;
      payload = { ...input, seq } as T;
      notify();
      return payload;
    },
    consume(expectedSeq?: number): T | null {
      if (!payload) return null;
      if (expectedSeq !== undefined && payload.seq !== expectedSeq) return null;
      const next = payload;
      payload = null;
      return next;
    },
  };
}

export function createWorkbenchHandoffStore() {
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const doctor = createHandoffChannel<DoctorHandoffPayload>(notify);

  return {
    getState: () => ({
      doctorPayload: doctor.get(),
    }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sendToDoctor: doctor.send,
    consumeDoctor: doctor.consume,
  };
}

export const workbenchHandoffStore = createWorkbenchHandoffStore();
