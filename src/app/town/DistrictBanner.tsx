import { districtMeta } from "../../content/town/atlasMap";
import type { ActId } from "../../sim/town/districts";

export interface DistrictBannerEvent {
  act: ActId;
  firstVisit?: boolean;
  key: number;
}

export interface DistrictBannerProps {
  banner: DistrictBannerEvent | null;
  visitedActs?: readonly number[];
  suppressed?: boolean;
}

export function DistrictBanner({ banner, visitedActs, suppressed = false }: DistrictBannerProps) {
  if (!banner || suppressed) return null;
  const meta = districtMeta(banner.act);
  const visitedDistrictCount = visitedActs?.length ?? 1;

  return (
    <div
      key={banner.key}
      className="town-district-banner"
      data-testid="district-entry-banner"
      data-act={banner.act}
      role="status"
      aria-live="polite"
    >
      <div className="town-district-kicker">
        <span>{meta.englishKicker}</span>
        {banner.firstVisit && <span className="town-district-new">✦ 新聚落发现</span>}
      </div>
      <div className="town-district-rule">
        <h2>{meta.rpgTitle}</h2>
      </div>
      <p className="town-district-sub">
        {meta.elevationLabel}　·　{meta.biomeFlavor}　·　本幕含 {meta.chapters.length} 院（已踏足{" "}
        {visitedDistrictCount}/8 幕）
      </p>
    </div>
  );
}
