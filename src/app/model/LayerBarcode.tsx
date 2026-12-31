import { ChevronDown, ChevronUp } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { resolveCatalogLayerSpec } from "../../sim/modelspec/draftWeights";
import { attentionName } from "../../sim/modelspec/graph";
import type { InferenceFingerprint } from "../../sim/modelspec/inferenceFingerprint";
import type { ModelSpec } from "../../sim/modelspec/types";
import { layerRole } from "./XrayFacts";

export function layerShortcut(
  event: Pick<KeyboardEvent, "key" | "target">,
  layer: number,
  total: number,
  origin: number | null,
) {
  const target = event.target as HTMLElement;
  if (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return undefined;
  return {
    ArrowUp: layer - 1,
    ArrowDown: layer + 1,
    Home: 0,
    End: total - 1,
    Escape: origin ?? layer,
  }[event.key];
}

export function LayerBarcode({
  spec,
  fp,
  layer,
  choose,
  open,
}: {
  spec: ModelSpec;
  fp: InferenceFingerprint;
  layer: number;
  choose: (n: number) => void;
  open: () => void;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const [origin, setOrigin] = useState<number | null>(null);
  const ref = useRef<HTMLFieldSetElement>(null);
  const n = spec.numLayers;
  const total = n + (fp.draft?.layers ?? 0);
  const loop = spec.executionSchedule;
  const inspected = preview ?? layer;
  const current = resolveCatalogLayerSpec(spec, inspected)!;
  const a = current.layer.attention;
  const index = a.reusedIndexFrom ?? a.v41?.indexLayer;
  const donor = a.kvSourceLayer ?? a.kvSharedFrom;
  const labels = new Set([0, Math.floor(n / 2), n - 1]);
  if (loop && loop.cycles > 1) {
    labels.delete(Math.floor(n / 2));
    labels.add(loop.prelude);
    labels.add(loop.prelude + loop.loopLayers - 1);
  }
  const focus = (i: number) => ref.current?.querySelector<HTMLButtonElement>(`[data-layer="${i}"]`)?.focus();
  function pin(i: number) {
    setPreview(null);
    setOrigin(origin ?? layer);
    choose(i);
  }
  function keys(e: KeyboardEvent<HTMLFieldSetElement>) {
    const next = layerShortcut(e, layer, total, origin);
    if (next === undefined) return;
    e.preventDefault();
    const target = Math.min(total - 1, Math.max(0, next));
    pin(target);
    if (e.key === "Escape") setOrigin(null);
    focus(target);
  }
  function bar(i: number) {
    const l = resolveCatalogLayerSpec(spec, i)!;
    const name = attentionName(l.layer.attention);
    const refresh = fp.layers.indexSources.includes(i);
    const source = fp.layers.kvSources.includes(i);
    return (
      <button
        key={i}
        type="button"
        data-layer={i}
        aria-label={`L${i}`}
        tabIndex={i === layer ? 0 : -1}
        aria-pressed={i === layer}
        data-hover={preview === i || undefined}
        data-role={l.isDraft ? "draft" : layerRole(l.layer.attention)}
        data-trace={(inspected !== i && (i === index || i === donor)) || undefined}
        title={`L${i} · ${l.tag ?? name} · ${l.layer.mlp.kind}${refresh ? " · 生成索引" : ""}${source ? " · 写入全局 KV" : ""}`}
        onPointerEnter={() => setPreview(i)}
        onClick={() => {
          if (layer === i && origin !== null) open();
          else pin(i);
        }}
      >
        {labels.has(i) && <span>L{i}</span>}
        <i />
        <i data-moe={l.layer.mlp.kind === "moe" || undefined} />
        <i data-index={refresh ? "write" : fp.layers.indexReuses.includes(i) ? "read" : undefined} />
        {source && <b>◆ L{i}</b>}
      </button>
    );
  }
  return (
    <fieldset className="xr-barcode" aria-label="层序条码" onKeyDown={keys} ref={ref}>
      <div className="xr-jump">
        <button type="button" aria-label="上一层" disabled={layer === 0} onClick={() => pin(layer - 1)}>
          <ChevronUp />
        </button>
        <label>
          L
          <input
            type="number"
            aria-label="层号"
            min={0}
            max={total - 1}
            value={layer}
            onChange={(e) => {
              const x = e.target.valueAsNumber;
              if (Number.isInteger(x) && x >= 0 && x < total) pin(x);
            }}
          />
        </label>
        <button
          type="button"
          aria-label="下一层"
          disabled={layer === total - 1}
          onClick={() => pin(layer + 1)}
        >
          <ChevronDown />
        </button>
      </div>
      <div className="xr-rails" onPointerLeave={() => setPreview(null)}>
        <div className="xr-backbone" style={{ minHeight: Math.max(300, n * 4) }}>
          {spec.layers.map((l) => bar(l.index))}
          {loop && loop.cycles > 1 && (
            <div
              className="xr-loop"
              style={{ top: `${(loop.prelude * 100) / n}%`, height: `${(loop.loopLayers * 100) / n}%` }}
            >
              <b>×{loop.cycles}</b>
            </div>
          )}
        </div>
        {fp.draft && (
          <div className="xr-tail">
            {Array.from({ length: fp.draft.layers }, (_, i) => bar(n + i))}
            <span>
              {fp.draft.kind} ×{fp.draft.layers}
            </span>
          </div>
        )}
      </div>
      <output className="xr-preview">
        <b>
          L{inspected} · {current.isDraft ? fp.draft?.kind : attentionName(a).split(" · ")[0]}
        </b>
        <span>
          {current.layer.mlp.kind === "moe" ? "MoE" : "Dense"}
          {donor !== undefined && donor !== inspected ? ` ← L${donor} KV` : ""}
        </span>
        {index !== undefined && index !== inspected ? (
          <span>索引 ← L{index}</span>
        ) : (
          fp.layers.indexSources.includes(inspected) && <span>生成索引</span>
        )}
      </output>
    </fieldset>
  );
}
