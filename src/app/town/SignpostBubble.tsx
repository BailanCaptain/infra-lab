import { X } from "lucide-react";
import { districtMeta, signpostArmsWithLabels } from "../../content/town/atlasMap";
import type { ActId, WaypointTarget } from "../../sim/town/districts";
import { signpostById, walkDistanceMetres } from "../../sim/town/signposts";
import type { Point, World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import { signpostScreenAnchor } from "../../viz2d/town/signposts";

export interface SignpostBubbleProps {
  signpostId: string | null;
  hoveredSignpostId?: string | null;
  view: View | null;
  world?: World | null;
  heroPoint: Point;
  activeWaypoint: WaypointTarget | null;
  mainlineChapter?: number | undefined;
  maxUnlockedAct?: ActId | undefined;
  suppressed?: boolean;
  onSelectArm: (target: WaypointTarget, walkImmediately: boolean) => void;
  onClose?: () => void;
}

export function SignpostBubble({
  signpostId,
  hoveredSignpostId,
  view,
  world,
  heroPoint,
  activeWaypoint,
  mainlineChapter,
  maxUnlockedAct,
  suppressed = false,
  onSelectArm,
  onClose,
}: SignpostBubbleProps) {
  if (suppressed || !view) return null;
  const activeId = signpostId ?? hoveredSignpostId;
  if (!activeId) return null;
  const post = signpostById(activeId);
  if (!post) return null;

  const anchor = signpostScreenAnchor(post, view);
  if (!anchor.visible) return null;
  const arms = signpostArmsWithLabels(post.id);
  const title = `${districtMeta(post.act).shortName}岔路木牌`;
  const is2k = view.w >= 1800;
  const halfW = is2k ? 172 : 140;
  const estHeight = (is2k ? 54 : 46) + arms.length * (is2k ? 40 : 34);
  const flipBelow = anchor.y < Math.max(210, estHeight + 28);
  const clampedX = Math.round(Math.max(halfW + 12, Math.min(view.w - halfW - 12, anchor.x)));
  const clampedY = flipBelow
    ? Math.round(Math.max(16, Math.min(view.h - estHeight - 28, anchor.y)))
    : Math.round(Math.max(estHeight + 24, Math.min(view.h - 24, anchor.y)));

  return (
    <aside
      className="town-signpost-bubble"
      data-testid={`signpost-bubble-${post.id}`}
      data-pinned={signpostId === post.id || undefined}
      data-placement={flipBelow ? "below" : "above"}
      aria-label={`${title}指引`}
      style={{
        left: `${clampedX}px`,
        top: `${clampedY}px`,
      }}
    >
      <div className="town-signpost-header">
        <span className="town-signpost-title">• {title}</span>
        {signpostId && onClose && (
          <button type="button" className="town-signpost-close" aria-label="收起木路牌" onClick={onClose}>
            <X size={13} />
          </button>
        )}
      </div>
      {arms.map((arm) => {
        const dist = walkDistanceMetres(world, heroPoint, arm.target.point, maxUnlockedAct);
        const pinned = activeWaypoint?.id === arm.target.id;
        const isMainline =
          mainlineChapter !== undefined &&
          (arm.target.chapter === mainlineChapter ||
            (arm.target.chapter === undefined &&
              activeWaypoint?.chapter === mainlineChapter &&
              arm.target.act === activeWaypoint.act));
        return (
          <button
            key={arm.key}
            type="button"
            className="town-signpost-arm"
            data-pinned={pinned || undefined}
            data-mainline={isMainline || undefined}
            title="点击设为路标并沿步道自动前往"
            onClick={() => onSelectArm(arm.target, true)}
          >
            <span>
              {arm.arrow} {arm.label}
            </span>
            <span className="town-signpost-dist">{dist}m</span>
          </button>
        );
      })}
    </aside>
  );
}
