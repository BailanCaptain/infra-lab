import type { BenchReport, TrafficWindow } from "../../../sim/pareto/a3/measurements";
import type { RequestTrace } from "../../../sim/pareto/a3/requestTrace";
import type { WorkerInput as ExperimentTaskInput, RunProgress, WorkerReply } from "./browserExperiment";
import type { SearchInput, SearchResult } from "./search";

export type StudioTaskKind = "search" | "experiment" | "measurement" | "traffic";

export type StudioWorkerRequest =
  | { readonly id: number; readonly kind: "search"; readonly payload: SearchInput }
  | { readonly id: number; readonly kind: "experiment"; readonly payload: ExperimentTaskInput }
  | { readonly id: number; readonly kind: "measurement"; readonly payload: File }
  | { readonly id: number; readonly kind: "traffic"; readonly payload: File };

export type MeasurementImportOutput = { readonly report: BenchReport } | { readonly window: TrafficWindow };

export type ExperimentTaskOutput = Extract<WorkerReply, { result: unknown }>["result"];

export type StudioTaskPayloadMap = {
  search: SearchInput;
  experiment: ExperimentTaskInput;
  measurement: File;
  traffic: File;
};

export type StudioTaskResultMap = {
  search: SearchResult;
  experiment: ExperimentTaskOutput;
  measurement: MeasurementImportOutput;
  traffic: RequestTrace;
};

export type StudioWorkerProgressMessage = {
  readonly id: number;
  readonly kind: "experiment";
  readonly type: "progress";
  readonly progress: RunProgress;
};

export type StudioWorkerResultMessage<K extends StudioTaskKind = StudioTaskKind> =
  | {
      readonly id: number;
      readonly kind: K;
      readonly type: "result";
      readonly ok: true;
      readonly result: StudioTaskResultMap[K];
    }
  | {
      readonly id: number;
      readonly kind: K;
      readonly type: "result";
      readonly ok: false;
      readonly error: string;
    };

export type StudioWorkerResponse = StudioWorkerProgressMessage | StudioWorkerResultMessage;
