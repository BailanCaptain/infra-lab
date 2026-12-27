import {
  createWorkbenchWorkerEngine,
  type WorkbenchWorkerRequest,
} from "../../../../sim/pareto/a3/workbenchTrace";
import {
  createSweepWorkerEngine,
  type SweepWorkerInboundMessage,
  type SweepWorkerOutboundMessage,
} from "../../../../sim/pareto/a3/workbenchWorkerRuntime";

type UnifiedWorkerInboundMessage = WorkbenchWorkerRequest | SweepWorkerInboundMessage;

/**
 * Macrotask yield via MessageChannel so incoming `cancel` commands are delivered
 * promptly between cooperative 64-step / 4 ms simulation slices (§4.4).
 */
function createMacrotaskYield(): () => Promise<void> {
  if (typeof MessageChannel !== "undefined") {
    const channel = new MessageChannel();
    const pending: (() => void)[] = [];
    channel.port1.onmessage = () => {
      const resolve = pending.shift();
      if (resolve) resolve();
    };
    return () =>
      new Promise<void>((resolve) => {
        pending.push(resolve);
        channel.port2.postMessage(null);
      });
  }
  return () => new Promise<void>((resolve) => setTimeout(resolve, 0));
}

// Lazily instantiate only the engine needed by this OS worker thread so sim and sweep
// workers share one built bundle & browser script cache with zero cross-engine memory overhead.
let simEngine: ReturnType<typeof createWorkbenchWorkerEngine> | null = null;
let simQueueChain: Promise<void> = Promise.resolve();

let sweepEngine: ReturnType<typeof createSweepWorkerEngine> | null = null;
let sweepWorkChain: Promise<void> = Promise.resolve();

function getSimEngine(): ReturnType<typeof createWorkbenchWorkerEngine> {
  if (!simEngine) simEngine = createWorkbenchWorkerEngine();
  return simEngine;
}

function getSweepEngine(): ReturnType<typeof createSweepWorkerEngine> {
  if (!sweepEngine) {
    sweepEngine = createSweepWorkerEngine({
      yieldToEventLoop: createMacrotaskYield(),
    });
  }
  return sweepEngine;
}

function emitSweep(msg: SweepWorkerOutboundMessage, transfer?: ArrayBuffer[]): void {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, { transfer });
  } else {
    self.postMessage(msg);
  }
}

function isWorkbenchSimRequest(msg: UnifiedWorkerInboundMessage): msg is WorkbenchWorkerRequest {
  return "command" in msg && "requestId" in msg;
}

self.onmessage = (event: MessageEvent<UnifiedWorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (isWorkbenchSimRequest(msg)) {
    const engine = getSimEngine();
    simQueueChain = simQueueChain
      .then(async () => {
        const { response, transfer } = await engine.execute(msg);
        if (transfer.length > 0) {
          self.postMessage(response, { transfer });
        } else {
          self.postMessage(response);
        }
      })
      .catch((err) => {
        self.postMessage({
          requestId: msg.requestId ?? -1,
          kind: msg.command?.kind ?? "simulate",
          ok: false,
          error: err instanceof Error ? err.message : "推演 Worker 异常终止",
        });
      });
    return;
  }

  const engine = getSweepEngine();
  // Configure, cancel, release, and fast read-only queries execute immediately without waiting for `start`.
  if (
    msg.type === "configure" ||
    msg.type === "cancel" ||
    msg.type === "release" ||
    msg.type === "fetch-bundle" ||
    msg.type === "compile-clock"
  ) {
    void engine.handleMessage(msg, emitSweep);
    return;
  }

  sweepWorkChain = sweepWorkChain
    .then(() => engine.handleMessage(msg, emitSweep))
    .catch((err) => {
      const fallbackJobId = msg.type === "start" ? msg.input.jobId : msg.jobId;
      const fallbackRev = msg.type === "start" ? msg.input.revision : msg.revision;
      const fallbackSide = msg.type === "start" ? msg.input.side : "A";
      emitSweep({
        type: "error",
        jobId: fallbackJobId,
        revision: fallbackRev,
        side: fallbackSide,
        pointId: msg.type === "hydrate" ? msg.pointId : null,
        code: "INTERNAL_ERROR",
        message: err instanceof Error ? err.message : "扫描 Worker 异常终止",
      });
    });
};
