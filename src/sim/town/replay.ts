// Structured-clone-safe messages. Keep the engines and their large model
// catalogues out of the render graph and the main-thread journey chunk.
export type GameId = 1 | 2 | 3 | 4 | 5;
export type Choice = "A" | "B" | "C" | "D";
export interface Settings {
  id: GameId;
  budget: number;
  extra: 0 | 1 | 2;
  tokens: 256 | 257;
  share: boolean;
  docks: 1 | 2;
  utilization: number;
  source: number;
  cause: Choice | null;
}
export const starting = (id: GameId): Settings => ({
  id,
  budget: 1536,
  extra: 0,
  tokens: 256,
  share: true,
  docks: 1,
  utilization: 96,
  source: -1,
  cause: null,
});
export const protocol = 1;
export interface GameRequest {
  protocol: typeof protocol;
  requestVersion: number;
  settings: Settings;
}
export type GameReply = Pick<GameRequest, "protocol" | "requestVersion"> &
  ({ result: Report } | { error: string });
export interface Reading {
  name: string;
  value: number;
  unit: string;
  ok?: boolean;
}
// An iteration carries its own start and per-request cursor for random
// access. Rebuilding a preempted request must rewind its physical progress.
export interface Voyage {
  phase: "prefill" | "decode" | "rebuild" | "waiting" | "pending" | "complete";
  computed: number;
  rows: number;
  work: number;
}
export interface Tick {
  iteration?: { start: number; index: number; jobs: Voyage[] };
  end: number;
  label: string;
  pages?: number[];
  pageRefs?: number[];
  tables?: { owner: string; pages: number[] }[];
  refs?: number;
  waiting?: number;
  running?: number;
  evicted?: number;
  rows?: number;
  sourceHeld?: number;
  shipment?: [start: number, end: number];
  outage?: number;
}
export interface Report {
  id: GameId;
  passed: boolean;
  trace: Tick[];
  readings: Reading[];
  evidence: string[];
  itl?: { start: number; limit: number; intervals: number[] };
  checks?: { label: string; passed: boolean; detail: string }[];
  logs?: string[];
  command?: string;
}
export function replay(report: Report, p: number) {
  const end = report.trace.at(-1)!.end;
  const now = Math.min(1, Math.max(0, p)) * end;
  const tick = report.trace.find((step) => step.end > now) ?? report.trace.at(-1)!;
  return { id: report.id, now, end, tick, itl: report.itl };
}
export type Replay = ReturnType<typeof replay>;
export function validReply(reply: GameReply, current: number) {
  return reply.protocol === protocol && reply.requestVersion === current;
}
