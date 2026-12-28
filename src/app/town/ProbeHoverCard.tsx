import { memo } from "react";
import { signs, siteOf } from "../../content/town/catalogue";
import { inspectReading } from "../../content/town/probes";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import type { Study } from "../../sim/town/demonstration";
import type { Probe } from "../../viz2d/town/probe";
import { Citations, sourceFor } from "./Library";

export interface ProbeHoverCardProps {
  readonly pin: Probe;
  readonly sealChapter: string;
  readonly time: number;
  readonly study: Study | undefined;
  readonly expanded: boolean;
}

/**
 * Lazy-loaded hover probe card body so `StageOverlay` never statically imports
 * `Library.tsx` / `content/wiki` (`wiki-snapshot`) on cold `/#/journey` mount.
 */
export const ProbeHoverCard = memo(function ProbeHoverCard({
  pin,
  sealChapter,
  time,
  study,
  expanded,
}: ProbeHoverCardProps) {
  const page = pin.kind === "anchor" ? sourceFor(pin) : null;
  const spot = page
    ? { label: signs[siteOf(pin).kind], value: pageDisplayTitle(page), formula: page.summary }
    : inspectReading(pin, time, study);

  return (
    <div className="town-reading">
      <div className="town-plaque-seal">
        <span className="town-plaque-badge">{sealChapter}</span>
        <strong>{spot.label}</strong>
      </div>
      <b className="town-plaque-value">{spot.value}</b>
      <span className="town-plaque-hint">点击展开手账 · 按住 Shift 速览公式</span>
      {expanded && (
        <div className="town-evidence">
          {spot.formula}
          <Citations id={siteOf(pin).id} mini />
        </div>
      )}
    </div>
  );
});
