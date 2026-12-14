import { ensureCorpusLoaded } from "../../../sim/pareto/a3/corpus";
import { ensureKernelsLoaded } from "../../../sim/pareto/a3/kernels";
import {
  candidateReplayTransfers,
  type WorkerInput as ExperimentTaskInput,
  replayTransfers,
  runInBrowser,
} from "./browserExperiment";
import { replayCandidates } from "./candidateReplay";
import { runScan } from "./concurrencyScan";
import { runSearch, type SearchInput, type SearchResult } from "./search";
import { runSizing } from "./sizing";
import type { ExperimentTaskOutput } from "./studioWorkerProtocol";

export async function executeSearchTask(input: SearchInput): Promise<SearchResult> {
  // runSearch uses static memory sizing + analytical roofline physics — zero JSON fetches required.
  return runSearch(input);
}

export async function executeExperimentTask(
  input: ExperimentTaskInput,
  report: (done: number, total: number) => void,
): Promise<{ result: ExperimentTaskOutput; transfer: ArrayBuffer[] }> {
  if ("sizing" in input) {
    await Promise.all([ensureKernelsLoaded(), ensureCorpusLoaded()]);
  } else {
    await ensureKernelsLoaded();
  }
  const result: ExperimentTaskOutput =
    "scan" in input
      ? runScan(input.scan, report)
      : "candidates" in input
        ? replayCandidates(input.candidates, report)
        : "sizing" in input
          ? runSizing(input.sizing)
          : runInBrowser(input);

  const transfer =
    "mode" in result
      ? replayTransfers(result)
      : "levels" in result
        ? result.levels.map((r) => r.profile.timings.buffer)
        : "rows" in result
          ? candidateReplayTransfers(result)
          : [];
  return { result, transfer };
}
