import {
  createWorkbenchWorkerEngine,
  type WorkbenchWorkerRequest,
} from "../../../../sim/pareto/a3/workbenchTrace";

const engine = createWorkbenchWorkerEngine();
let queueChain: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<WorkbenchWorkerRequest>) => {
  const req = event.data;
  queueChain = queueChain
    .then(async () => {
      const { response, transfer } = await engine.execute(req);
      if (transfer.length > 0) {
        self.postMessage(response, { transfer });
      } else {
        self.postMessage(response);
      }
    })
    .catch((err) => {
      self.postMessage({
        requestId: req?.requestId ?? -1,
        kind: req?.command?.kind ?? "simulate",
        ok: false,
        error: err instanceof Error ? err.message : "推演 Worker 异常终止",
      });
    });
};
