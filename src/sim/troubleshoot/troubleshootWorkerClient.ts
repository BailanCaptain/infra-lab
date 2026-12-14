import { parseAscendStartupLog } from "../modelspec/startupLogParser";
import {
  guardMalformedMetricLinesForAnalyzer,
  hasMetricsTruncatedMarker,
  isMetricSampleLine,
} from "./evidenceLineMatcher";
import { analyzeTroubleshootInput, type LogAnalysisReport } from "./logAnalyzer";

export interface TroubleshootMalformedMetricsInfo {
  readonly malformedCount: number;
  readonly neutralizedCount: number;
  readonly sampleLine: string | null;
}

export interface TroubleshootAnalysisBundle {
  readonly report: LogAnalysisReport;
  readonly hasStartupLines: boolean;
  readonly canReconcile: boolean;
  readonly metricsTruncated: boolean;
  readonly malformedMetrics: TroubleshootMalformedMetricsInfo;
  readonly elapsedMs: number;
  readonly engine: "worker" | "sync";
}

export interface TroubleshootWorkerRequest {
  readonly seq: number;
  readonly buffer: ArrayBuffer;
}

export type TroubleshootWorkerResponse =
  | {
      readonly seq: number;
      readonly ok: true;
      readonly bundle: TroubleshootAnalysisBundle;
    }
  | {
      readonly seq: number;
      readonly ok: false;
      readonly error: string;
    };

export function inspectMalformedMetricLines(
  rawInput: string,
  guardedText: string,
): TroubleshootMalformedMetricsInfo {
  if (!rawInput) {
    return { malformedCount: 0, neutralizedCount: 0, sampleLine: null };
  }
  const rawLines = rawInput.split(/\r?\n/);
  const guardedLines = guardedText === rawInput ? null : guardedText.split(/\r?\n/);
  let malformedCount = 0;
  let neutralizedCount = 0;
  let sampleLine: string | null = null;

  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = rawLines[i] ?? "";
    const trimmed = rawLine.trim();
    const wasNeutralized = guardedLines !== null && guardedLines[i] !== rawLine;
    if (wasNeutralized) {
      neutralizedCount += 1;
    }
    const isVllmMetricAttempt = trimmed.startsWith("vllm:") && !isMetricSampleLine(rawLine);
    if (wasNeutralized || isVllmMetricAttempt) {
      malformedCount += 1;
      if (sampleLine === null) {
        sampleLine = trimmed.length > 96 ? `${trimmed.slice(0, 93)}...` : trimmed;
      }
    }
  }
  return { malformedCount, neutralizedCount, sampleLine };
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function runGuardedTroubleshootAnalysisSync(
  rawInput: string,
  engine: "worker" | "sync" = "sync",
): TroubleshootAnalysisBundle {
  const start = nowMs();
  const guardedText = guardMalformedMetricLinesForAnalyzer(rawInput);
  const report = analyzeTroubleshootInput(guardedText);
  const startupParse = rawInput.trim().length > 0 ? parseAscendStartupLog(rawInput) : null;
  const hasStartupLines = (startupParse?.matchedLines.length ?? 0) > 0;
  const canReconcile =
    rawInput.trim().length > 0 &&
    (hasStartupLines ||
      report.findings.some((f) => f.category === "memory") ||
      report.metrics.kvCacheUsageRatio !== undefined);
  const metricsTruncated = hasMetricsTruncatedMarker(rawInput);
  const malformedMetrics = inspectMalformedMetricLines(rawInput, guardedText);
  const elapsedMs = Math.max(0, Number((nowMs() - start).toFixed(2)));
  return {
    report,
    hasStartupLines,
    canReconcile,
    metricsTruncated,
    malformedMetrics,
    elapsedMs,
    engine,
  };
}

export function isTroubleshootWorkerSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof Worker === "function" &&
    typeof TextEncoder === "function" &&
    typeof TextDecoder === "function"
  );
}

export interface WorkerLike {
  postMessage(message: TroubleshootWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: { data: TroubleshootWorkerResponse }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface TroubleshootWorkerClient {
  readonly isWorkerAvailable: () => boolean;
  readonly analyze: (rawInput: string) => Promise<{ seq: number; bundle: TroubleshootAnalysisBundle } | null>;
  readonly getLatestSeq: () => number;
  readonly dispose: () => void;
}

const UTF8_ENCODER = typeof TextEncoder === "function" ? new TextEncoder() : null;

export function createTroubleshootWorkerClient(workerFactory?: () => WorkerLike): TroubleshootWorkerClient {
  let worker: WorkerLike | null = null;
  let workerBroken = false;
  let latestSeq = 0;
  const pending = new Map<
    number,
    {
      rawInput: string;
      resolve: (value: { seq: number; bundle: TroubleshootAnalysisBundle } | null) => void;
    }
  >();

  const defaultFactory = (): WorkerLike =>
    new Worker(new URL("./troubleshoot.worker.ts", import.meta.url), {
      type: "module",
      name: "infer-troubleshoot-analyzer",
    }) as unknown as WorkerLike;

  const canUseWorker = (): boolean => {
    if (workerBroken) return false;
    if (workerFactory) return true;
    return isTroubleshootWorkerSupported();
  };

  const failAllPendingToSync = () => {
    for (const [seq, entry] of pending.entries()) {
      pending.delete(seq);
      if (seq < latestSeq) {
        entry.resolve(null);
      } else {
        entry.resolve({ seq, bundle: runGuardedTroubleshootAnalysisSync(entry.rawInput, "sync") });
      }
    }
  };

  const ensureWorker = (): WorkerLike | null => {
    if (!canUseWorker()) return null;
    if (worker) return worker;
    try {
      const created = workerFactory ? workerFactory() : defaultFactory();
      created.onmessage = (event) => {
        const msg = event.data;
        if (!msg || typeof msg.seq !== "number") return;
        const entry = pending.get(msg.seq);
        if (!entry) return;
        pending.delete(msg.seq);
        // Drop stale frames if a newer analysis request has already been issued.
        if (msg.seq < latestSeq) {
          entry.resolve(null);
          return;
        }
        if (msg.ok) {
          entry.resolve({ seq: msg.seq, bundle: msg.bundle });
        } else {
          entry.resolve({
            seq: msg.seq,
            bundle: runGuardedTroubleshootAnalysisSync(entry.rawInput, "sync"),
          });
        }
      };
      created.onerror = () => {
        workerBroken = true;
        try {
          created.terminate();
        } catch {
          // ignore
        }
        worker = null;
        failAllPendingToSync();
      };
      worker = created;
      return worker;
    } catch {
      workerBroken = true;
      return null;
    }
  };

  return {
    isWorkerAvailable: canUseWorker,
    getLatestSeq: () => latestSeq,
    analyze(rawInput: string) {
      latestSeq += 1;
      const seq = latestSeq;

      // Cancel any older in-flight promises immediately as stale (null)
      for (const [oldSeq, oldEntry] of pending.entries()) {
        if (oldSeq < seq) {
          pending.delete(oldSeq);
          oldEntry.resolve(null);
        }
      }

      const activeWorker = ensureWorker();
      if (!activeWorker || !UTF8_ENCODER) {
        const bundle = runGuardedTroubleshootAnalysisSync(rawInput, "sync");
        return Promise.resolve({ seq, bundle });
      }

      return new Promise<{ seq: number; bundle: TroubleshootAnalysisBundle } | null>((resolve) => {
        pending.set(seq, { rawInput, resolve });
        try {
          const encoded = UTF8_ENCODER.encode(rawInput);
          const buffer = encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
          activeWorker.postMessage({ seq, buffer }, [buffer]);
        } catch {
          pending.delete(seq);
          workerBroken = true;
          resolve({ seq, bundle: runGuardedTroubleshootAnalysisSync(rawInput, "sync") });
        }
      });
    },
    dispose() {
      for (const [seq, entry] of pending.entries()) {
        pending.delete(seq);
        entry.resolve(null);
      }
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        worker = null;
      }
    },
  };
}

export const troubleshootWorkerClient: TroubleshootWorkerClient = createTroubleshootWorkerClient();
