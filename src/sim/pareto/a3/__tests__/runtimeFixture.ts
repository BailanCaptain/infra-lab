import { GLM52_BASELINE_SCRIPT, GLM52_CHALLENGE_ID } from "../glm52ChallengePreset";
import { runtimeAxis, runtimeJobs } from "../workbenchRuntime";
import { DEPLOYMENT_DEFAULTS, DUAL_DECODE, defaultRuntimeLoad } from "../workbenchSnapshots";
import { createPlayableSourceFromLedger } from "../workbenchV2Query";
import { hydratePoint, runPoint } from "../workloadSweepEngine";
export function runtimeFixture(topology: "pd" | "mixed") {
  const { concurrency, slo } = defaultRuntimeLoad(topology),
    axis = runtimeAxis("closed", concurrency);
  const { point } = runPoint(
    {
      jobId: "b3",
      experimentId: "b3",
      revision: 1,
      side: "A",
      tier: "full",
      seed: 42,
      slo,
      axes: [axis],
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        scriptText: GLM52_BASELINE_SCRIPT,
        overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE, topology, instanceCount: 1 },
      },
      jobs: runtimeJobs(32768),
    },
    axis,
  );
  return createPlayableSourceFromLedger(hydratePoint(point.id).ledger);
}
