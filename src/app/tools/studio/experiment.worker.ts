import {
  candidateReplayTransfers,
  replayTransfers,
  runInBrowser,
  type WorkerInput,
  type WorkerReply,
} from "./browserExperiment";
import { replayCandidates } from "./candidateReplay";
import { runScan } from "./concurrencyScan";
import { runSizing } from "./sizing";

self.onmessage = (event: MessageEvent<WorkerInput>) => {
  let reply: WorkerReply;
  try {
    const input = event.data;
    const report = (done: number, total: number) => self.postMessage({ progress: { done, total } });
    if ("scan" in input) reply = { result: runScan(input.scan, report) };
    else if ("candidates" in input) reply = { result: replayCandidates(input.candidates, report) };
    else if ("sizing" in input) reply = { result: runSizing(input.sizing) };
    else reply = { result: runInBrowser(input) };
  } catch (e) {
    reply = { error: e instanceof Error ? e.message : "回放失败" };
  }
  const result = "result" in reply ? reply.result : null;
  const transfer =
    result && "mode" in result
      ? replayTransfers(result)
      : result && "levels" in result
        ? result.levels.map((r) => r.profile.timings.buffer)
        : result && "rows" in result
          ? candidateReplayTransfers(result)
          : [];
  self.postMessage(reply, { transfer });
};
