import { capacityForStage, type DieCapacity } from "../../modelspec/workbenchCapacity";
import type { RankBinding, RoleDeployment } from "./workbenchContracts";
import type { WorkbenchConfigOverrides, WorkbenchDeploymentReport } from "./workbenchTrace";
import { computeEffectiveInputKey } from "./workbenchV2Deployment";

import type { Slo } from "./workbenchV25Contracts";

export interface RuntimeLoad {
  readonly kind: "closed" | "open";
  readonly concurrency: number;
  readonly qps: number;
  readonly slo: Slo;
}

export function defaultRuntimeLoad(topology: "pd" | "mixed"): RuntimeLoad {
  return {
    kind: "closed",
    concurrency: topology === "pd" ? 32 : 24,
    qps: 4,
    slo: {
      ttftMs: 3000,
      tpotMs: 50,
      e2elMs: null,
      maxItlMs: null,
      singleToken: "zeroForSlo",
      requireUntruncated: false,
    },
  };
}
export type ExperimentConfig = WorkbenchDeploymentReport["effectiveConfig"] & { readonly load: RuntimeLoad };
export const DUAL_DECODE = {
  decodeInstances: 2,
  decodeTpSize: 16,
  decodeDpSize: 1,
  decodeDpLocalSize: 1,
  decodeEnableEp: true,
} as const;
export const LARGE_EP = {
  decodeInstances: 1,
  decodeTpSize: 16,
  decodeDpSize: 2,
  decodeDpLocalSize: 1,
  decodeEnableEp: true,
} as const;
export const DEPLOYMENT_DEFAULTS = {
  topology: "pd",
  prefillInstances: 3,
  tpSize: 16,
  dpSize: 1,
  enableEp: true,
  maxModelLen: 32768,
  maxNumBatchedTokens: 4096,
  decodeMaxNumBatchedTokens: 2048,
  decodeMaxNumSeqs: 10,
  pdGatewayPolicy: "motor-kv-aware",
  ...LARGE_EP,
} as const satisfies WorkbenchConfigOverrides;

export interface DeploymentDie extends RankBinding {
  readonly key: string;
  readonly capacity: DieCapacity;
  readonly weights: RoleDeployment["plan"]["weightAnatomy"];
}
export interface DeploymentHost {
  readonly id: string;
  readonly label: string;
  readonly instanceId: string;
  readonly role: RoleDeployment;
  readonly nodeIndex: number;
  readonly dies: readonly DeploymentDie[];
}
export interface DeploymentPlanSnapshot {
  readonly key: string;
  readonly config: ExperimentConfig;
  readonly report: WorkbenchDeploymentReport;
  readonly hosts: readonly DeploymentHost[];
  readonly links: readonly { from: string; to: string; groupId: string }[];
}

export function deploymentSnapshot(
  report: WorkbenchDeploymentReport,
  load = defaultRuntimeLoad(report.effectiveConfig.topology),
): DeploymentPlanSnapshot {
  const hosts: DeploymentHost[] = [];
  const links: DeploymentPlanSnapshot["links"][number][] = [];
  const epGroups = new Map<string, Set<string>>();
  const byHost = new Map<string, DeploymentDie[]>();
  const capacities = new Map<string, DieCapacity>();
  for (const binding of report.rankBindings) {
    const role = report.roles.find((r) => r.role === binding.role)!;
    const id = binding.physicalHostId;
    let dies = byHost.get(id);
    if (!dies) {
      dies = [];
      byHost.set(id, dies);
      const ordinal = hosts.filter((h) => h.role === role).length + 1;
      const label =
        role.role === "mixed"
          ? `A${String(ordinal).padStart(2, "0")}`
          : (role.role === "decode" ? "D" : "P") + String(ordinal).padStart(2, "0");
      hosts.push({ id, label, role, instanceId: binding.instanceId, nodeIndex: binding.nodeIndex, dies });
    }
    const stageKey = `${binding.role}:${binding.ppStageIndex}`;
    let capacity = capacities.get(stageKey);
    if (!capacity) {
      capacity = capacityForStage(role.plan, binding.ppStageIndex);
      capacities.set(stageKey, capacity);
    }
    const weights =
      role.plan.fourQuestions.q2Capacity.ppStageSlices?.find((s) => s.stageIndex === binding.ppStageIndex)
        ?.weightAnatomy ?? role.plan.weightAnatomy;
    dies.push({ ...binding, capacity, weights, key: `${id}:${binding.cardIndex}:${binding.dieIndex}` });
    if (binding.epGroupId) {
      const nodes = epGroups.get(binding.epGroupId) ?? new Set<string>();
      nodes.add(id);
      epGroups.set(binding.epGroupId, nodes);
    }
  }
  for (const [groupId, group] of epGroups) {
    const nodes = [...group];
    for (let i = 1; i < nodes.length; i++) links.push({ from: nodes[i - 1]!, to: nodes[i]!, groupId });
  }
  return {
    report,
    config: { ...report.effectiveConfig, load },
    key: computeEffectiveInputKey(report),
    hosts,
    links,
  };
}

export function defaultDie(host: DeploymentHost) {
  return host.dies.find((d) => d.cardIndex === 2 && d.dieIndex === 0) ?? host.dies[0]!;
}
