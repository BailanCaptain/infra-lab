import type { Model } from "../../sim/modelspec/catalog";
import type { DeployPlanReport } from "../../sim/modelspec/deployCalculator";
import type { LayerGraph } from "../../sim/modelspec/graph";
import { LayerTensorBlueprint } from "./LayerTensorBlueprint";
import { ModelOverviewBlueprint } from "./ModelOverviewBlueprint";

export interface ModelBlueprintStageProps {
  readonly m: Model;
  readonly plan: DeployPlanReport;
  readonly graph: LayerGraph;
  readonly overview: boolean;
  readonly layer: number;
  readonly selected: number;
  readonly rank: number;
  readonly expert: number | null;
  readonly pick: (type: "op" | "layer" | "expert", n: number, target?: number) => void;
  readonly onClearExpert?: () => void;
  readonly onSelectRank: (r: number) => void;
  readonly onOpenLayerView: () => void;
  readonly onOpenCompute: (stepIndex: number) => void;
  readonly onLocateHardware: () => void;
}

export default function ModelScene({
  m,
  plan,
  graph,
  overview,
  layer,
  selected,
  rank,
  expert,
  pick,
  onClearExpert,
  onSelectRank,
  onOpenLayerView,
  onOpenCompute,
  onLocateHardware,
}: ModelBlueprintStageProps) {
  if (overview) {
    return (
      <ModelOverviewBlueprint
        m={m}
        plan={plan}
        graph={graph}
        layer={layer}
        rank={rank}
        expert={expert}
        onPickLayer={(n) => pick("layer", n)}
        onPickExpert={(n, target) => (n === null ? onClearExpert?.() : pick("expert", n, target))}
        onPickOp={(stepIndex) => pick("op", stepIndex)}
        onSelectRank={onSelectRank}
        onOpenLayerView={onOpenLayerView}
        onLocateHardware={onLocateHardware}
      />
    );
  }
  return (
    <LayerTensorBlueprint
      m={m}
      plan={plan}
      graph={graph}
      layer={layer}
      rank={rank}
      selected={selected}
      onSelectOp={(stepIndex) => pick("op", stepIndex)}
      onOpenCompute={onOpenCompute}
    />
  );
}
