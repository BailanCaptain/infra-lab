import { signpostArmsWithLabels } from "../../content/town/atlasMap";
import type { WaypointTarget } from "../../sim/town/districts";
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
  suppressed?: boolean;
  onSelectArm: (target: WaypointTarget, walkImmediately: boolean) => void;
}

export function SignpostBubble({
  signpostId,
  hoveredSignpostId,
  view,
  world,
  heroPoint,
  activeWaypoint,
  suppressed = false,
  onSelectArm,
}: SignpostBubbleProps) {
  if (suppressed || !view) return null;
  const activeId = hoveredSignpostId ?? signpostId;
  if (!activeId) return null;
  const post = signpostById(activeId);
  if (!post) return null;

  const anchor = signpostScreenAnchor(post, view);
  if (!anchor.visible) return null;
  const arms = signpostArmsWithLabels(post.id);

  return (
    <aside
      className="town-signpost-bubble"
      data-testid={`signpost-bubble-${post.id}`}
      aria-label="岔路口木路牌指引"
      style={{
        left: `${Math.round(Math.max(110, Math.min(view.w - 110, anchor.x)))}px`,
        top: `${Math.round(Math.max(68, anchor.y))}px`,
      }}
    >
      {arms.map((arm) => {
        const dist = walkDistanceMetres(world, heroPoint, arm.target.point);
        const pinned = activeWaypoint?.id === arm.target.id;
        return (
          <button
            key={arm.key}
            type="button"
            className="town-signpost-arm"
            data-pinned={pinned || undefined}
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
