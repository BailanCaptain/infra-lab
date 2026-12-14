import {
  runGuardedTroubleshootAnalysisSync,
  type TroubleshootWorkerRequest,
  type TroubleshootWorkerResponse,
} from "./troubleshootWorkerClient";

const decoder = new TextDecoder("utf-8");

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<TroubleshootWorkerRequest>) => void) | null;
  postMessage: (message: TroubleshootWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<TroubleshootWorkerRequest>) => {
  const data = event.data;
  if (!data || typeof data.seq !== "number" || !(data.buffer instanceof ArrayBuffer)) return;
  try {
    const rawInput = decoder.decode(new Uint8Array(data.buffer));
    const bundle = runGuardedTroubleshootAnalysisSync(rawInput, "worker");
    workerScope.postMessage({ seq: data.seq, ok: true, bundle });
  } catch (err) {
    workerScope.postMessage({
      seq: data.seq,
      ok: false,
      error: err instanceof Error ? err.message : "Troubleshoot worker analysis failed",
    });
  }
};
