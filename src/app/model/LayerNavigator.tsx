import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CSSProperties } from "react";
import { attentionName } from "../../sim/modelspec/graph";
import type { ModelSpec } from "../../sim/modelspec/types";
import { attentionColors, attentionFamily } from "./layerIdentity";

export function layerColor(a: ModelSpec["layers"][number]["attention"]) {
  return attentionColors[attentionFamily(a)];
}
export function LayerNavigator({
  spec,
  layer,
  choose,
}: {
  spec: ModelSpec;
  layer: number;
  choose: (i: number) => void;
}) {
  const last = spec.numLayers - 1;
  const mlp = spec.layers[layer]!.mlp;
  const name = attentionName(spec.layers[layer]!.attention);
  const tickCount = Math.min(5, spec.numLayers);
  const marks = Array.from({ length: tickCount }, (_, i) =>
    Math.round((i * last) / Math.max(tickCount - 1, 1)),
  );
  const left = (n: number) => ((n + 0.5) * 100) / spec.numLayers + "%";
  return (
    <div className="mx-ruler">
      <div className="mx-jump">
        <button type="button" aria-label="上一层" disabled={!layer} onClick={() => choose(layer - 1)}>
          <ChevronLeft />
        </button>
        <b>L{String(layer).padStart(2, "0")}</b>
        <button type="button" aria-label="下一层" disabled={layer >= last} onClick={() => choose(layer + 1)}>
          <ChevronRight />
        </button>
      </div>
      <div className="mx-scale">
        <fieldset className="mx-layer-list" aria-label="模型层序">
          {spec.layers.map((l) => (
            <button
              type="button"
              key={l.index}
              aria-label={`L${l.index}`}
              tabIndex={-1}
              aria-pressed={l.index === layer}
              title={`L${l.index} · ${attentionName(l.attention)} · ${l.mlp.kind}`}
              onClick={() => choose(l.index)}
              onPointerEnter={(e) => {
                if (e.buttons === 1 && e.pointerType === "mouse") choose(l.index);
              }}
              style={{ "--layer-hue": layerColor(l.attention) } as CSSProperties}
            />
          ))}
        </fieldset>
        <div className="mx-marks" aria-hidden="true">
          {marks.map((i) => (
            <span key={i} style={{ left: left(i) }}>
              {i}
            </span>
          ))}
        </div>
        <input
          aria-label="层号"
          type="range"
          min={0}
          max={last}
          value={layer}
          onChange={(e) => choose(e.target.valueAsNumber)}
        />
      </div>
      <div className="mx-layer-name">
        <strong>{name}</strong> · {mlp.kind === "moe" ? "MoE" : "Dense"}
      </div>
    </div>
  );
}

export function DepthLegend({
  spec,
  layer,
  choose,
}: {
  spec: ModelSpec;
  layer: number;
  choose: (n: number) => void;
}) {
  const families = new Map<string, { ids: number[]; hue: string }>();
  for (const { attention: a, index } of spec.layers) {
    const name = attentionName(a);
    const group = families.get(name);
    if (group) group.ids.push(index);
    else families.set(name, { ids: [index], hue: layerColor(a) });
  }
  return (
    <div className="mx-legend">
      <b>{spec.numLayers} 层主干</b>
      {[...families].map(([name, { ids, hue }]) => {
        const target = ids.find((id) => id > layer) ?? ids[0]!;
        const hint = `跳转到 ${name} 层 L${target}`;
        return (
          <button
            key={name}
            type="button"
            title={hint}
            aria-label={hint}
            aria-current={ids.includes(layer) ? "true" : undefined}
            onClick={() => choose(target)}
          >
            <i style={{ background: hue }} />
            {name} × {ids.length}
          </button>
        );
      })}
      {spec.numMtpLayers > 0 && <span>另有 {spec.numMtpLayers} 层草稿</span>}
    </div>
  );
}
