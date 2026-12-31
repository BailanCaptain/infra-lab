import { rackDevices, SUPERPODS } from "./superpod-catalog.js";

const pod = SUPERPODS["atlas-950"];
const blades = rackDevices(pod, "compute");
const nodesPerRow = blades.length * 2 * pod.wings;

// Like the 3D overlay, use the explicit device order only if it covers
// the whole local group. Each 950 slot represents one NPU, numbered from 1.
function localSlots(plan, node) {
  const count = Math.min(plan.ranksPerNode, plan.totalRanks - node * plan.ranksPerNode);
  return Array.from({ length: count }, (_, i) =>
    plan.visibleDevices?.length >= count ? plan.visibleDevices[i] : i % 8,
  );
}

export function deploymentBlade(plan, node, rank) {
  const index = node % blades.length;
  const rack = Math.floor((node % nodesPerRow) / blades.length);
  const local = rank === null ? 0 : rank - node * plan.ranksPerNode;
  const slots = localSlots(plan, node);
  return {
    selected: { type: "compute", index: rack },
    index,
    device: blades[index],
    blade: "npu",
    module: (slots[local] ?? slots[0]) + 1,
  };
}

// Larger plans reuse one representative row. Stay in the current group
// when turning a physical cabinet position back into a logical node.
export function nodeForBlade(plan, currentNode, rack, index, blade) {
  if (blade !== "npu" || index < 0 || index >= blades.length) return null;
  const group = Math.floor(currentNode / nodesPerRow);
  const node = group * nodesPerRow + rack * blades.length + index;
  return node < plan.nodeCount ? node : null;
}

export function rankForModule(plan, node, module) {
  const local = localSlots(plan, node).indexOf(module - 1);
  return local < 0 ? null : node * plan.ranksPerNode + local;
}
