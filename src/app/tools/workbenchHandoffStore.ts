import type {
  AscendCalcCardId,
  DoctorModelTraitOverride,
  WeightPrecision,
} from "../../sim/modelspec/deployCalculator";
import type { AscendFamily, AscendTargetVersion } from "../../sim/rules";
import { sanitizeDiagnosticText } from "../../sim/shared/diagnosticSanitizer";
import { stripTerminalControlSequences } from "../../sim/shared/yamlRedactor";

const SAFE_WIKI_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,127}$/i;
const UNSAFE_ANCHOR_CHAR_RE = /[\r\n\0/\\=<>@"'`#]/;

function sanitizeWikiBackAnchor(rawAnchor: string | null | undefined): string | null {
  const clean = stripTerminalControlSequences(rawAnchor ?? "")
    .trim()
    .replace(/^#+/, "");
  if (!clean || clean.length > 128 || UNSAFE_ANCHOR_CHAR_RE.test(clean)) return null;
  if (sanitizeDiagnosticText(clean).redactionCount > 0) return null;
  return clean;
}

export type WorkbenchTabId = "calculator" | "doctor" | "troubleshoot" | "wargame";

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

export function applyControlledTabQueryUpdate(
  activeTab: WorkbenchTabId,
  ownerTab: WorkbenchTabId,
  currentParams: URLSearchParams,
  nextTabParams: URLSearchParams,
): URLSearchParams | null {
  if (activeTab !== ownerTab) return null;
  const merged = new URLSearchParams();
  merged.set("tab", ownerTab);
  preserveWikiBackParams(merged, currentParams);
  for (const [k, v] of nextTabParams.entries()) {
    if (k === "tab" || k === "fromPage" || k === "fromAnchor") continue;
    merged.set(k, v);
  }
  return merged.toString() === currentParams.toString() ? null : merged;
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

export interface ReconcileHandoffPayload {
  readonly seq: number;
  readonly logText: string;
  readonly sourceLabel: string;
  readonly cardId?: AscendCalcCardId | undefined;
  readonly tpSize?: number | undefined;
  readonly hasStartupLines?: boolean | undefined;
}

export interface TroubleshootHandoffPayload {
  readonly seq: number;
  readonly logText: string;
  readonly attachedCommand?: string | undefined;
  readonly sourceLabel: string;
}

export interface KnobsHandoffPayload {
  readonly seq: number;
  readonly commandText?: string | undefined;
  readonly baseCommandText?: string | undefined;
  readonly initialSelections?: Readonly<Record<string, string | number | boolean>> | undefined;
  readonly focusKnobIds?: readonly string[] | undefined;
  readonly searchQuery?: string | undefined;
  readonly hardwareFamily?: AscendFamily | undefined;
  readonly version?: AscendTargetVersion | undefined;
  readonly sourceLabel: string;
}

export interface CalculatorConfigHandoffPayload {
  readonly seq: number;
  readonly configJsonText: string;
  readonly sourceLabel: string;
}

export interface CalculatorScriptHandoffPayload {
  readonly seq: number;
  readonly topology: "colocated" | "pd";
  readonly scriptText?: string | undefined;
  readonly prefillScriptText?: string | undefined;
  readonly decodeScriptText?: string | undefined;
  readonly cardId?: AscendCalcCardId | undefined;
  readonly decodeCardId?: AscendCalcCardId | undefined;
  readonly version?: AscendTargetVersion | undefined;
  readonly configJsonText?: string | undefined;
  readonly sourceLabel: string;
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
    consume(lastConsumedSeq = 0): T | null {
      if (!payload || payload.seq <= lastConsumedSeq) return null;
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
  const reconcile = createHandoffChannel<ReconcileHandoffPayload>(notify);
  const troubleshoot = createHandoffChannel<TroubleshootHandoffPayload>(notify);
  const knobs = createHandoffChannel<KnobsHandoffPayload>(notify);
  const calculatorConfig = createHandoffChannel<CalculatorConfigHandoffPayload>(notify);
  const calculatorScript = createHandoffChannel<CalculatorScriptHandoffPayload>(notify);

  return {
    getState: () => ({
      doctorPayload: doctor.get(),
      reconcilePayload: reconcile.get(),
      troubleshootPayload: troubleshoot.get(),
      knobsPayload: knobs.get(),
      calculatorConfigPayload: calculatorConfig.get(),
      calculatorScriptPayload: calculatorScript.get(),
    }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sendToDoctor: doctor.send,
    consumeDoctor: doctor.consume,
    sendToReconcile: reconcile.send,
    consumeReconcile: reconcile.consume,
    sendToTroubleshoot: troubleshoot.send,
    consumeTroubleshoot: troubleshoot.consume,
    sendToKnobs: knobs.send,
    consumeKnobs: knobs.consume,
    sendToCalculatorConfig: calculatorConfig.send,
    consumeCalculatorConfig: calculatorConfig.consume,
    sendToCalculatorScript: calculatorScript.send,
    consumeCalculatorScript: calculatorScript.consume,
  };
}

export const workbenchHandoffStore = createWorkbenchHandoffStore();
