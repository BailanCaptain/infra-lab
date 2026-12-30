import { Lock, X } from "lucide-react";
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
  freeRoam?: boolean;
  suppressed?: boolean;
  onSelectArm: (target: WaypointTarget, walkImmediately: boolean) => void;
  onLockedArm?: (blockedAct: ActId) => void;
  onBubbleHoverChange?: (hovering: boolean) => void;
  onClose?: () => void;
}

const NOOP_SUBSCRIBE = () => () => {};

function estimateBubbleBox(armCount: number, viewW: number): { w: number; h: number } {
  const is2k = viewW >= 1800;
  return {
    w: is2k ? 324 : 284,
    h: (is2k ? 50 : 44) + armCount * (is2k ? 36 : 32),
  };
}

export function computeSignpostPlacement(
  post: SignpostNode,
  boxW: number,
  boxH: number,
  view: View,
): { clampedX: number; clampedY: number; caretOffsetX: number; flipBelow: boolean } | null {
  const anchor = signpostScreenAnchor(post, view);
  if (!anchor.visible) return null;

  const halfW = Math.max(122, boxW * 0.5);
  const topGap = 10;
  const botGap = 10;
  const margin = 14;
  // Flip below the stone plinth when placing above the brass finial would clip the top viewport edge.
  const flipBelow = anchor.y - topGap - boxH < margin && anchor.footY + botGap + boxH <= view.h - margin;

  let clampedX = Math.max(halfW + margin, Math.min(view.w - halfW - margin, anchor.x));
  let clampedY = flipBelow
    ? Math.max(margin, Math.min(view.h - boxH - margin, anchor.footY))
    : Math.max(boxH + topGap + margin, Math.min(view.h - margin, anchor.y));

  // Avoid colliding with top-left MinimapHud (220x162 at 18,16) when signpost projects near top-left.
  const boxTop = flipBelow ? clampedY + botGap : clampedY - topGap - boxH;
  const boxLeft = clampedX - halfW;
  if (boxLeft < 248 && boxTop < 182) {
    if (anchor.footY + botGap <= view.h - boxH - margin && anchor.footY + botGap >= 182) {
      return {
        clampedX: Math.round(clampedX),
        clampedY: Math.round(anchor.footY),
        caretOffsetX: Math.round(Math.max(-(halfW - 18), Math.min(halfW - 18, anchor.x - clampedX))),
        flipBelow: true,
      };
    }
    clampedX = Math.min(view.w - halfW - margin, Math.max(clampedX, 250 + halfW));
  }

  // Avoid bottom-left LiveGuideCard (~620x126) when flipped below near bottom-left.
  const finalBottom = flipBelow ? clampedY + botGap + boxH : clampedY - topGap;
  if (clampedX - halfW < 640 && finalBottom > view.h - 138 && !flipBelow) {
    clampedY = Math.max(boxH + topGap + margin, view.h - 138);
  }

  const caretOffsetX = Math.max(-(halfW - 18), Math.min(halfW - 18, anchor.x - clampedX));
  return {
    clampedX: Math.round(clampedX),
    clampedY: Math.round(clampedY),
    caretOffsetX: Math.round(caretOffsetX),
    flipBelow,
  };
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
  freeRoam = true,
  suppressed = false,
  onSelectArm,
  onLockedArm,
  onBubbleHoverChange,
  onClose,
}: SignpostBubbleProps) {
  const bubbleRef = useRef<HTMLElement>(null);
  const measuredSizeRef = useRef<{ w: number; h: number } | null>(null);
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
    return () => {
      onBubbleHoverChange?.(false);
    };
  }, [onBubbleHoverChange]);

  useLayoutEffect(() => {
    if (!post) {
      measuredSizeRef.current = null;
      return;
    }
    const applyPlacement = (v: View) => {
      const el = bubbleRef.current;
      if (!el) return;
      const fallback = estimateBubbleBox(arms.length, v.w);
      const boxW = measuredSizeRef.current?.w || el.offsetWidth || fallback.w;
      const boxH = measuredSizeRef.current?.h || el.offsetHeight || fallback.h;
      const placement = computeSignpostPlacement(post, boxW, boxH, v);
      if (!placement) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.dataset.placement = placement.flipBelow ? "below" : "above";
      el.style.left = `${placement.clampedX}px`;
      el.style.top = `${placement.clampedY}px`;
      el.style.setProperty("--signpost-caret-x", `${placement.caretOffsetX}px`);
    };

    const el = bubbleRef.current;
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver === "function") {
      const measure = () => {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (w > 0 && h > 0) {
          measuredSizeRef.current = { w, h };
          const curView = view ?? tour?.projection?.view ?? liveStore?.getView() ?? null;
          if (curView) applyPlacement(curView);
        }
      };
      measure();
      ro = new ResizeObserver(measure);
      ro.observe(el);
    }

    const detach = tour ? tour.attach(applyPlacement) : undefined;
    return () => {
      ro?.disconnect();
      detach?.();
    };
  }, [arms.length, liveStore, post, tour, view]);

  if (!post) return null;

  const initialView = view ?? tour?.projection?.view ?? liveStore?.getView() ?? null;
  if (!initialView) return null;
  const est = measuredSizeRef.current ?? estimateBubbleBox(arms.length, initialView.w);
  const placement = computeSignpostPlacement(post, est.w, est.h, initialView);
  if (!placement && !tour) return null;

  const liveHeroPoint = liveStore ? liveStore.getTelemetry().worldPoint : heroPoint;
  if (!liveHeroPoint) return null;

  const title = `${districtMeta(post.act).shortName}岔路木牌`;
  const isPinned = signpostId === post.id;

  return (
    <aside
      ref={bubbleRef}
      className="town-signpost-bubble"
      data-testid={`signpost-bubble-${post.id}`}
      data-pinned={isPinned || undefined}
      data-placement={placement?.flipBelow ? "below" : "above"}
      hidden={!placement}
      aria-label={`${title}指引`}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerEnter={() => onBubbleHoverChange?.(true)}
      onPointerLeave={() => onBubbleHoverChange?.(false)}
      onFocusCapture={() => onBubbleHoverChange?.(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          onBubbleHoverChange?.(false);
        }
      }}
      style={
        placement
          ? ({
              left: `${placement.clampedX}px`,
              top: `${placement.clampedY}px`,
              "--signpost-caret-x": `${placement.caretOffsetX}px`,
            } as React.CSSProperties)
          : undefined
      }
    >
      <div className="town-signpost-header">
        <span className="town-signpost-title">• {title}</span>
        {onClose && (
          <button type="button" className="town-signpost-close" aria-label="收起木路牌" onClick={onClose}>
            <X size={13} />
          </button>
        )}
      </div>
      {arms.map((arm) => {
        const armLocked = !freeRoam && maxUnlockedAct !== undefined && arm.target.act > maxUnlockedAct;
        const dist = armLocked
          ? null
          : cachedWalkDistanceMetres(world, liveHeroPoint, arm.target.point, maxUnlockedAct);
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
            data-locked={armLocked || undefined}
            aria-disabled={armLocked || undefined}
            title={
              armLocked
                ? `第 ${arm.target.act} 幕尚未解锁，请先顺流完成当前主线站`
                : "点击设为路标并沿步道自动前往"
            }
            onClick={() => {
              if (armLocked) {
                onLockedArm?.(arm.target.act);
                return;
              }
              onSelectArm(arm.target, true);
            }}
          >
            <span>
              {arm.arrow} {arm.label}
            </span>
            {armLocked ? (
              <span className="town-signpost-dist town-signpost-dist--locked">
                <Lock size={11} />第{arm.target.act}幕
              </span>
            ) : (
              <span className="town-signpost-dist">{dist}m</span>
            )}
          </button>
        );
      })}
    </aside>
  );
}
