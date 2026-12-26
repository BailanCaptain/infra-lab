import {
  createSweepWorkerEngine,
  type SweepWorkerInboundMessage,
  type SweepWorkerOutboundMessage,
} from "../../../../sim/pareto/a3/workbenchWorkerRuntime";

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

const engine = createSweepWorkerEngine({
  yieldToEventLoop: createMacrotaskYield(),
});

let workChain: Promise<void> = Promise.resolve();

function emit(msg: SweepWorkerOutboundMessage, transfer?: ArrayBuffer[]): void {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, { transfer });
  } else {
    self.postMessage(msg);
  }
}

self.onmessage = (event: MessageEvent<SweepWorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  // Configure, cancel, release, and fast read-only queries execute immediately without waiting for `start`.
  if (
    msg.type === "configure" ||
    msg.type === "cancel" ||
    msg.type === "release" ||
    msg.type === "fetch-bundle" ||
    msg.type === "compile-clock"
  ) {
    void engine.handleMessage(msg, emit);
    return;
  }

  workChain = workChain
    .then(() => engine.handleMessage(msg, emit))
    .catch((err) => {
      const fallbackJobId = msg.type === "start" ? msg.input.jobId : msg.jobId;
      const fallbackRev = msg.type === "start" ? msg.input.revision : msg.revision;
      const fallbackSide = msg.type === "start" ? msg.input.side : "A";
      emit({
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
