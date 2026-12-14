import { readFileSync } from "node:fs";
import {
  type Clock,
  type Job,
  type Limits,
  type StepSample,
  simulate,
  withSamples,
} from "../../src/sim/pareto/a3/events";
import { compiledA3Clock } from "../../src/sim/pareto/a3/stepClock";

type Stack = "qwen-base" | "qwen-fused" | "glm-base" | "glm-fused";
interface Scenario {
  stack: Stack;
  limits: Omit<Limits, "dp" | "cards">;
  jobs: Job[];
  clientConcurrency?: number;
  profile?: { stack: Stack; samples: StepSample[] };
  phaseScale?: { prefill: number; decode: number };
}

function run(s: Scenario) {
  if (
    !["qwen-base", "qwen-fused", "glm-base", "glm-fused"].includes(s.stack) ||
    s.limits.budget > 8192 ||
    s.limits.maxSeqs > 64 ||
    (s.profile && s.profile.stack !== s.stack)
  )
    throw new Error("Unsupported #22911 configuration or mismatched profile");
  const qwen = s.stack.startsWith("qwen-");
  const limits = { ...s.limits, dp: qwen ? 2 : 1, cards: qwen ? 4 : 8 };
  const prior = compiledA3Clock(qwen ? "qwen" : "glm");
  const scale = s.phaseScale;
  const fallback: Clock = scale
    ? (batch, dp) => ({ ms: prior(batch, dp).ms * (batch.chunks.length ? scale.prefill : scale.decode) })
    : prior;
  const clock = s.profile ? withSamples(s.profile.samples, fallback, { dp: limits.dp }) : fallback;
  return simulate(limits, s.jobs, clock, { clientConcurrency: s.clientConcurrency ?? s.jobs.length });
}

interface Case {
  stack: Stack;
  phaseScale?: Scenario["phaseScale"];
  input: number;
  output: number;
  requests: number;
  concurrency: number;
}
function bench({ stack, input, output, requests, concurrency, phaseScale }: Case) {
  // No KV pool size was reported. Disable KV pressure only for this controlled comparison.
  const maxLength = input + output;
  const { requests: _, ...summary } = run({
    stack,
    ...(phaseScale && { phaseScale }),
    limits: { budget: 8192, maxSeqs: 64, blockSize: 128, blocks: 64 * Math.ceil(maxLength / 128), maxLength },
    jobs: Array.from({ length: requests }, () => ({ input, output, arrivalMs: 0 })),
    clientConcurrency: concurrency,
  });
  return summary;
}

const arg = process.argv[2];
if (!arg) throw new Error("Provide a scenario JSON file or --bench");
const data = JSON.parse(readFileSync(arg === "--bench" ? 0 : arg, "utf8"));
console.log(JSON.stringify(arg === "--bench" ? data.map(bench) : run(data), null, 2));
