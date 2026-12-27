import { X } from "lucide-react";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { districtMeta, signpostArmsWithLabels } from "../../content/town/atlasMap";
import type { ActId, WaypointTarget } from "../../sim/town/districts";
import { type SignpostNode, signpostById } from "../../sim/town/signposts";
import type { Point, World } from "../../sim/town/world";
import type { View } from "../../viz2d/town/camera";
import { signpostScreenAnchor } from "../../viz2d/town/signposts";
import { cachedWalkDistanceMetres, type TownLiveStore } from "./liveStore";
import type { Tour } from "./tour";

export interface SignpostBubbleProps {
  signpostId: string | null;
  hoveredSignpostId?: string | null;
  view?: View | null;
  tour?: Tour;
  liveStore?: TownLiveStore;
  world?: World | null;
  heroPoint?: Point;
  activeWaypoint: WaypointTarget | null;
  mainlineChapter?: number | undefined;
  maxUnlockedAct?: ActId | undefined;
  suppressed?: boolean;
  onSelectArm: (target: WaypointTarget, walkImmediately: boolean) => void;
  onClose?: () => void;
}

const NOOP_SUBSCRIBE = () => () => {};

function computeSignpostPlacement(post: SignpostNode, armCount: number, view: View) {
  const anchor = signpostScreenAnchor(post, view);
  if (!anchor.visible) return null;
  const is2k = view.w >= 1800;
  const halfW = is2k ? 172 : 140;
  const estHeight = (is2k ? 54 : 46) + armCount * (is2k ? 40 : 34);
  const flipBelow = anchor.y < Math.max(210, estHeight + 28);
  const clampedX = Math.round(Math.max(halfW + 12, Math.min(view.w - halfW - 12, anchor.x)));
  const clampedY = flipBelow
    ? Math.round(Math.max(16, Math.min(view.h - estHeight - 28, anchor.y)))
    : Math.round(Math.max(estHeight + 24, Math.min(view.h - 24, anchor.y)));
  return { clampedX, clampedY, flipBelow };
}

export function SignpostBubble({
  signpostId,
  hoveredSignpostId,
  view,
  tour,
  liveStore,
  world,
  heroPoint,
  activeWaypoint,
  mainlineChapter,
  maxUnlockedAct,
  suppressed = false,
  onSelectArm,
  onClose,
}: SignpostBubbleProps) {
  const bubbleRef = useRef<HTMLElement>(null);
  const activeId = suppressed ? null : (signpostId ?? hoveredSignpostId ?? null);
  const post = activeId ? signpostById(activeId) : undefined;
  const arms = post ? signpostArmsWithLabels(post.id) : [];

  // Subscribe to quantized 0.5 m hero cell updates ONLY while a signpost is actually shown.
  useSyncExternalStore(
    post && liveStore ? liveStore.subscribeCell : NOOP_SUBSCRIBE,
    () => (post && liveStore ? liveStore.getHeroCellKey() : ""),
    () => "",
  );

  useLayoutEffect(() => {
    if (!post || !tour) return;
    const place = (v: View) => {
      const el = bubbleRef.current;
      if (!el) return;
      const placement = computeSignpostPlacement(post, arms.length, v);
      if (!placement) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.dataset.placement = placement.flipBelow ? "below" : "above";
      el.style.left = `${placement.clampedX}px`;
      el.style.top = `${placement.clampedY}px`;
    };
    return tour.attach(place);
  }, [arms.length, post, tour]);

  if (!post) return null;

  const initialView = view ?? tour?.projection?.view ?? liveStore?.getView() ?? null;
  if (!initialView) return null;
  const placement = computeSignpostPlacement(post, arms.length, initialView);
  if (!placement && !tour) return null;

  const liveHeroPoint = liveStore ? liveStore.getTelemetry().worldPoint : heroPoint;
  if (!liveHeroPoint) return null;

  const title = `${districtMeta(post.act).shortName}岔路木牌`;

  return (
    <aside
      ref={bubbleRef}
      className="town-signpost-bubble"
      data-testid={`signpost-bubble-${post.id}`}
      data-pinned={signpostId === post.id || undefined}
      data-placement={placement?.flipBelow ? "below" : "above"}
      hidden={!placement}
      aria-label={`${title}指引`}
      style={
        placement
          ? {
              left: `${placement.clampedX}px`,
              top: `${placement.clampedY}px`,
            }
          : undefined
      }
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
        const dist = cachedWalkDistanceMetres(world, liveHeroPoint, arm.target.point, maxUnlockedAct);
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
