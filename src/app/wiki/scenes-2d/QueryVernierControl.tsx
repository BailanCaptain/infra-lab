import { RotateCcw } from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { formatMathText } from "./MatrixPrimitives";
import { ATTENTION_Q_PRESETS, type AttentionQueryPreset } from "./scene2dMath";

const VERNIER_STOPS: readonly AttentionQueryPreset[] = [-2, 0, 2];

function snapVernier(clientX: number, rect: DOMRect): AttentionQueryPreset {
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  if (ratio < 0.33) return -2;
  if (ratio > 0.67) return 2;
  return 0;
}

export function QueryVernierControl({
  q0,
  testIdPrefix,
  ariaLabel,
  label,
  descriptions,
  showReset,
  onSelect,
  onReset,
}: {
  readonly q0: AttentionQueryPreset;
  readonly testIdPrefix: "attn" | "dcp";
  readonly ariaLabel: string;
  readonly label: string;
  readonly descriptions: Record<AttentionQueryPreset, string>;
  readonly showReset: boolean;
  readonly onSelect: (next: AttentionQueryPreset) => void;
  readonly onReset: () => void;
}) {
  const thumbPct = q0 === -2 ? 0 : q0 === 0 ? 50 : 100;

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect(snapVernier(event.clientX, event.currentTarget.getBoundingClientRect()));
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const next = snapVernier(event.clientX, event.currentTarget.getBoundingClientRect());
    if (next !== q0) onSelect(next);
  };

  return (
    <div className="wiki-s2d-toolbar">
      <fieldset className="wiki-s2d-control-group" aria-label={ariaLabel}>
        <span className="wiki-s2d-control-label">{label}</span>
        <div
          className="wiki-s2d-vernier"
          data-testid={`${testIdPrefix}-q-vernier`}
          title="左右拖动游标切换 q ∈ {−2, 0, 2}"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
        >
          <div className="wiki-s2d-vernier-rail">
            {VERNIER_STOPS.map((stop, idx) => (
              <span key={stop} className="wiki-s2d-vernier-tick" style={{ left: `${idx * 50}%` }} />
            ))}
            <span className="wiki-s2d-vernier-thumb" style={{ left: `${thumbPct}%` }} />
          </div>
        </div>
        {ATTENTION_Q_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className="wiki-s2d-keycap"
            data-testid={`${testIdPrefix}-q-preset-${preset}`}
            aria-pressed={q0 === preset}
            onClick={() => onSelect(preset)}
          >
            q = {formatMathText(preset)}
            {descriptions[preset]}
          </button>
        ))}
      </fieldset>
      {showReset && (
        <button type="button" className="wiki-s2d-reset-btn" onClick={onReset}>
          <RotateCcw size={12} />
          复位默认 q=2
        </button>
      )}
    </div>
  );
}
