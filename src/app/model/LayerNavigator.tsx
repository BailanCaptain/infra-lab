import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CSSProperties } from "react";
import { getCatalogDraftLayerCount, resolveCatalogLayerSpec } from "../../sim/modelspec/draftWeights";
import { attentionName } from "../../sim/modelspec/graph";
import type { ModelSpec } from "../../sim/modelspec/types";
import { attentionColorVars, attentionFamily } from "./layerIdentity";

export function layerColor(a: ModelSpec["layers"][number]["attention"]) {
  return attentionColorVars[attentionFamily(a)];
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
  const draftCount = getCatalogDraftLayerCount(spec);
  const lastBackbone = spec.numLayers - 1;
  const maxLayer = spec.numLayers + draftCount - 1;
  const resolved = resolveCatalogLayerSpec(spec, layer) ?? resolveCatalogLayerSpec(spec, 0)!;
  const mlp = resolved.layer.mlp;
  const name = attentionName(resolved.layer.attention);
  const tickCount = Math.min(5, spec.numLayers);
  const marks = Array.from({ length: tickCount }, (_, i) =>
    Math.round((i * lastBackbone) / Math.max(tickCount - 1, 1)),
  );
  const left = (n: number) => ((n + 0.5) * 100) / spec.numLayers + "%";
  const draftPrefix = spec.bundledDspark ? (spec.bundledDspark.kind === "dfly" ? "DFLY" : "DSpark") : "MTP";
  return (
    <div className="mx-ruler">
      <div className="mx-jump">
        <button type="button" aria-label="上一层" disabled={!layer} onClick={() => choose(layer - 1)}>
          <ChevronLeft />
        </button>
        <b>L{String(layer).padStart(2, "0")}</b>
        <button
          type="button"
          aria-label="下一层"
          disabled={layer >= maxLayer}
          onClick={() => choose(layer + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="mx-scale">
        <fieldset className="mx-layer-list" aria-label="模型主干层序">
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
          max={lastBackbone}
          value={Math.min(layer, lastBackbone)}
          onChange={(e) => choose(e.target.valueAsNumber)}
        />
      </div>
      {draftCount > 0 && (
        <fieldset className="mx-draft-pills" aria-label="投机草稿层">
          {Array.from({ length: draftCount }, (_, offset) => {
            const draftIdx = spec.numLayers + offset;
            const active = draftIdx === layer;
            return (
              <button
                key={draftIdx}
                type="button"
                className="mx-draft-pill"
                data-testid="mx-draft-layer-btn"
                data-draft-index={draftIdx}
                aria-pressed={active}
                title={`L${draftIdx} · ${draftPrefix} 投机草稿层（不计入主干层序）`}
                onClick={() => choose(draftIdx)}
              >
                L{draftIdx} · {draftPrefix}
              </button>
            );
          })}
        </fieldset>
      )}
      <div className="mx-layer-name">
        <strong>{name}</strong> · {mlp.kind === "moe" ? "MoE" : "Dense"}
        {resolved.isDraft && <em className="mx-draft-tag">{draftPrefix} 草稿</em>}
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
  const draftCount = getCatalogDraftLayerCount(spec);
  const draftPrefix = spec.bundledDspark ? (spec.bundledDspark.kind === "dfly" ? "DFLY" : "DSpark") : "MTP";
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
      {draftCount > 0 && (
        <button
          type="button"
          className="mx-legend-draft"
          title={`跳转到 ${draftPrefix} 草稿层 L${spec.numLayers}`}
          aria-current={layer >= spec.numLayers ? "true" : undefined}
          onClick={() => choose(spec.numLayers)}
        >
          另有 {draftCount} 层 {draftPrefix} 草稿 (L{spec.numLayers}
          {draftCount > 1 ? `–L${spec.numLayers + draftCount - 1}` : ""})
        </button>
      )}
    </div>
  );
}
