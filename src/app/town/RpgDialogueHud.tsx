import { ArrowUpRight, BookOpen, Check, Library, Microscope, Play, SlidersHorizontal, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link } from "react-router";
import { siteAt } from "../../content/town/catalogue";
import { actNames } from "../../content/town/courts";
import { guildSlotForPage } from "../../content/town/guildPavilions";
import { rpgPracticeLink, type WorkshopLinkOverrides } from "../../content/town/handoff";
import { type Lesson, lessons } from "../../content/town/lessons";
import { type NpcStationDef, toNpcVisualAnchor } from "../../content/town/npcAnchors";
import { stationById } from "../../content/town/npcDialogue";
import { getReaderState, subscribeReader } from "../../content/wiki";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import type { ActId } from "../../sim/town/districts";
import { ACT_ENCLAVES } from "../../sim/town/enclaves";
import { type GuildPavilionId, pavilionForAct } from "../../sim/town/pavilions";
import {
  createRpgSession,
  evaluateRpgSession,
  formatMathMinus,
  mechanicOptionCount,
  type RpgEvalResult,
  type RpgInput,
  type RpgMechanicSpec,
  type RpgSessionState,
  stepRpgStation,
} from "../../sim/town/rpgStation";
import type { ShibaCompanionFrame } from "../../sim/town/shibaCompanion";
import type { View } from "../../viz2d/town/camera";
import { npcScreenAnchor } from "../../viz2d/town/npcStations";
import type { Tour } from "./tour";
import "../../design/town-rpg.css";

export interface RpgDialogueHudProps {
  readonly station?: NpcStationDef | null;
  readonly stationId?: string | null;
  readonly session?: RpgSessionState | null;
  readonly tour?: Tour;
  readonly enclaveCenter?: { readonly x: number; readonly z: number };
  readonly onInput?: (input: RpgInput, result: RpgEvalResult) => void;
  readonly onPlayActFlagship?: (act: ActId) => void;
  readonly onOpenLesson?: (lesson: Lesson) => void;
  readonly onOpenPavilion?: (pavilionId: GuildPavilionId, pageId?: string) => void;
  readonly onCompleteChapters?: (chapters: readonly number[]) => void;
  readonly onClose: () => void;
}

interface RenderedOption {
  readonly id: string;
  readonly label: string;
  readonly tag: string;
}

function optionsOf(spec: RpgMechanicSpec): { heading: string; list: RenderedOption[] } {
  switch (spec.kind) {
    case "tile-slot":
      return {
        heading: `榫卯拼槽 · ${spec.trayLabel}`,
        list: spec.options.map((o) => ({ id: o.id, label: o.label, tag: formatMathMinus(o.monoTag) })),
      };
    case "valve-tune":
      return {
        heading: `黄铜调谐阀 · ${spec.knobLabel}`,
        list: spec.stops.map((s) => ({ id: s.id, label: s.label, tag: formatMathMinus(s.valueMono) })),
      };
    case "pin-routing":
      return {
        heading: `引线插销板 · ${spec.boardLabel}`,
        list: spec.pins.map((p) => ({ id: p.id, label: p.label, tag: formatMathMinus(p.routeMono) })),
      };
    case "beat-forensic":
      return {
        heading: "现场取证 · 选择定界线索",
        list: spec.suspects.map((s) => ({ id: s.id, label: s.label, tag: formatMathMinus(s.logMono) })),
      };
    case "cozy-companion":
      return {
        heading: `溪谷小憩 · ${spec.companionName}`,
        list: spec.actions.map((a) => ({ id: a.id, label: a.label, tag: "按 E 互动" })),
      };
  }
}

function computeAnchoredPlacement(
  station: NpcStationDef,
  view: View,
  measuredHeight?: number,
  enclaveCenter?: { x: number; z: number },
  shiba?: ShibaCompanionFrame | null,
) {
  const anchor = npcScreenAnchor(toNpcVisualAnchor(station, enclaveCenter), view, shiba);
  if (!anchor.visible || view.w < 640 || view.h < 480) return null;
  const cardW = Math.min(472, view.w - 32);
  const estH = Math.min(view.h - 140, Math.max(320, measuredHeight ?? 360));
  const minimapClearX = view.w >= 1800 ? 336 : 254;
  const minimapClearY = view.w >= 1800 ? 250 : 192;
  const preferRight = anchor.x < view.w * 0.52;
  let x = preferRight ? anchor.x + 48 : anchor.x - cardW - 48;
  x = Math.max(16, Math.min(view.w - cardW - 16, x));
  let y = Math.max(64, Math.min(view.h - estH - 76, anchor.y - 44));
  if (x < minimapClearX && y < minimapClearY) {
    y = Math.max(64, Math.min(view.h - estH - 76, minimapClearY + 12));
  }
  return { x: Math.round(x), y: Math.round(y) };
}

export function RpgDialogueHud({
  station: stationProp,
  stationId,
  session: controlledSession,
  tour,
  enclaveCenter,
  onInput,
  onPlayActFlagship,
  onOpenLesson,
  onOpenPavilion,
  onCompleteChapters,
  onClose,
}: RpgDialogueHudProps) {
  const station = useMemo(
    () => stationProp ?? (stationId ? (stationById(stationId) ?? null) : null),
    [stationProp, stationId],
  );
  const { pages } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
  const pageTitleById = useMemo(() => new Map(pages.map((p) => [p.id, pageDisplayTitle(p)])), [pages]);
  const cardRef = useRef<HTMLElement>(null);
  const cardHeightRef = useRef<number | undefined>(undefined);
  const lastViewRef = useRef<View | null>(null);
  const lastAnchorPosRef = useRef<string>("");
  const completedNotifiedRef = useRef<string | null>(null);
  const [internalSession, setInternalSession] = useState<RpgSessionState | null>(() =>
    station ? createRpgSession(station.id, station.mechanic) : null,
  );

  useEffect(() => {
    if (!station) {
      setInternalSession(null);
      completedNotifiedRef.current = null;
      return;
    }
    setInternalSession((prev) =>
      prev?.stationId === station.id ? prev : createRpgSession(station.id, station.mechanic),
    );
  }, [station]);

  const activeSession = useMemo(() => {
    if (!station) return null;
    if (controlledSession && controlledSession.stationId === station.id) return controlledSession;
    if (internalSession && internalSession.stationId === station.id) return internalSession;
    return createRpgSession(station.id, station.mechanic);
  }, [controlledSession, internalSession, station]);

  const evalResult = useMemo(
    () => (station && activeSession ? evaluateRpgSession(station.mechanic, activeSession) : null),
    [activeSession, station],
  );

  const dispatch = useCallback(
    (input: RpgInput) => {
      if (!station || !activeSession) return;
      if (tour && (controlledSession || tour.get().activeNpcId === station.id)) {
        const next = tour.stepRpg(input);
        if (next) {
          onInput?.(input, next);
        }
        return;
      }
      const next = stepRpgStation(station.mechanic, activeSession, input);
      setInternalSession(next.state);
      onInput?.(input, next);
      if (next.solved && station.spineChapters.length > 0 && completedNotifiedRef.current !== station.id) {
        completedNotifiedRef.current = station.id;
        onCompleteChapters?.(station.spineChapters);
      }
    },
    [activeSession, controlledSession, onCompleteChapters, onInput, station, tour],
  );

  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!station || !activeSession) return;
    const count = mechanicOptionCount(station.mechanic);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable=true]")) {
        return;
      }
      if (e.code === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      const digit = /^Digit([1-9])$/.exec(e.code);
      if (digit) {
        e.preventDefault();
        e.stopPropagation();
        const idx = Number(digit[1]) - 1;
        if (idx < count) {
          dispatchRef.current({ type: "select", index: idx });
        }
        return;
      }
      if (
        e.code === "KeyW" ||
        e.code === "KeyA" ||
        e.code === "KeyS" ||
        e.code === "KeyD" ||
        e.code === "ArrowUp" ||
        e.code === "ArrowDown"
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.code === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        dispatchRef.current({ type: "step", delta: -1 });
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        dispatchRef.current({ type: "step", delta: 1 });
      } else if (e.code === "KeyE") {
        if (e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.target instanceof HTMLButtonElement && e.target.classList.contains("town-rpg-opt")) {
          const optIdx = Number(e.target.dataset.optIndex);
          if (Number.isInteger(optIdx) && optIdx >= 0 && optIdx < count) {
            e.preventDefault();
            e.stopPropagation();
            dispatchRef.current({ type: "select", index: optIdx });
          }
          return;
        }
        const isUnrelatedControl =
          e.target instanceof HTMLAnchorElement || e.target instanceof HTMLButtonElement;
        if (!isUnrelatedControl) {
          e.preventDefault();
          e.stopPropagation();
          dispatchRef.current({ type: "confirm" });
        }
      } else if (
        (e.code === "Space" || e.code === "Enter") &&
        !(e.target instanceof HTMLAnchorElement || e.target instanceof HTMLButtonElement)
      ) {
        e.preventDefault();
        e.stopPropagation();
        dispatchRef.current({ type: "confirm" });
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [station, activeSession]);

  useLayoutEffect(() => {
    if (!station || !tour) return;
    lastAnchorPosRef.current = "";
    const applyPlacement = (v: View) => {
      lastViewRef.current = v;
      const el = cardRef.current;
      if (!el) return;
      const pos = computeAnchoredPlacement(
        station,
        v,
        cardHeightRef.current,
        enclaveCenter,
        tour.stage?.getShibaPose?.() ?? null,
      );
      const nextKey = pos ? `${pos.x},${pos.y}` : "none";
      if (nextKey === lastAnchorPosRef.current) return;
      lastAnchorPosRef.current = nextKey;
      if (!pos) {
        delete el.dataset.anchored;
        el.style.removeProperty("--rpg-x");
        el.style.removeProperty("--rpg-y");
        return;
      }
      el.dataset.anchored = "true";
      el.style.setProperty("--rpg-x", `${pos.x}px`);
      el.style.setProperty("--rpg-y", `${pos.y}px`);
    };
    const el = cardRef.current;
    const ro =
      el && typeof ResizeObserver === "function"
        ? new ResizeObserver((entries) => {
            const box = entries[0];
            if (!box) return;
            const nextH = Math.round(box.borderBoxSize?.[0]?.blockSize ?? box.contentRect.height);
            if (nextH > 0 && nextH !== cardHeightRef.current) {
              cardHeightRef.current = nextH;
              if (lastViewRef.current) applyPlacement(lastViewRef.current);
            }
          })
        : null;
    if (el && ro) ro.observe(el);
    const detach = tour.attach(applyPlacement);
    return () => {
      ro?.disconnect();
      detach();
    };
  }, [enclaveCenter, station, tour]);

  if (!station || !activeSession || !evalResult) return null;

  const { heading, list } = optionsOf(station.mechanic);
  const chapterBadge = station.spineChapters.length
    ? station.spineChapters.map((n) => `#${String(n).padStart(2, "0")}`).join("·")
    : `第${station.act}幕`;
  const primarySite = siteAt(station.primaryWikiId);
  let rpgOverrides: WorkshopLinkOverrides | undefined;
  if (station.mechanic.kind === "valve-tune" && activeSession.interactionCount > 0) {
    const selectedStop = station.mechanic.stops[activeSession.selectedIndex];
    if (station.id === "npc-a5-operator" && selectedStop) {
      const batchTokens =
        selectedStop.id === "chunk256"
          ? 256
          : selectedStop.id === "chunk1024"
            ? 1024
            : selectedStop.id === "chunk8k"
              ? 16384
              : undefined;
      if (batchTokens !== undefined) rpgOverrides = { batchTokens };
    } else if (station.id === "npc-a8-harbormaster" && selectedStop) {
      const u = selectedStop.id === "u085" ? 0.85 : selectedStop.id === "u092" ? 0.92 : undefined;
      if (u !== undefined) rpgOverrides = { u };
    }
  }
  const practice = primarySite ? rpgPracticeLink(primarySite, rpgOverrides) : null;
  const pavilionId = pavilionForAct(station.act).id;

  return (
    <section
      ref={cardRef}
      className="town-rpg-card"
      data-testid="rpg-dialogue-hud"
      data-station={station.id}
      data-solved={evalResult.solved || undefined}
      aria-label={`${station.roleTitle} ${station.name} 互动对话`}
    >
      <header className="town-rpg-head">
        <div className="town-rpg-persona">
          <span className="town-rpg-seal">
            0{station.act} {ACT_ENCLAVES[station.act - 1]?.name ?? actNames[station.act - 1]} · {chapterBadge}
          </span>
          <strong className="town-rpg-name">{station.name}</strong>
          <span className="town-rpg-role">
            {station.roleTitle} · {station.propLabel}
          </span>
          {evalResult.solved && (
            <span className="town-rpg-solved-pill" data-testid="rpg-solved-badge">
              <Check size={12} strokeWidth={2.8} />
              已悟透
            </span>
          )}
        </div>
        <button
          type="button"
          className="town-rpg-close"
          aria-label="结束交谈"
          title="关闭 · Esc"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </header>

      <p className="town-rpg-speech">{station.greeting}</p>

      <div className="town-rpg-toy">
        <div className="town-rpg-toy-head">
          <span>
            <SlidersHorizontal size={12} style={{ verticalAlign: "-1px", marginRight: 5 }} />
            {heading}
          </span>
          <span>键 1–{list.length} / E</span>
        </div>
        <div className="town-rpg-options">
          {list.map((opt, idx) => {
            const selected = activeSession.interactionCount > 0 && activeSession.selectedIndex === idx;
            return (
              <button
                key={opt.id}
                type="button"
                className="town-rpg-opt"
                data-opt-index={idx}
                data-testid={`rpg-option-${idx + 1}`}
                data-tone={selected ? evalResult.tone : undefined}
                aria-pressed={selected}
                onClick={() => dispatch({ type: "select", index: idx })}
              >
                <span className="town-rpg-opt-main">
                  <kbd className="town-rpg-kbd">{idx + 1}</kbd>
                  <span>{opt.label}</span>
                </span>
                <span className="town-rpg-opt-tag">{opt.tag}</span>
              </button>
            );
          })}
        </div>

        <div className="town-rpg-readout" data-tone={evalResult.tone} data-testid="rpg-live-readout">
          <code>{evalResult.readoutMono}</code>
          <p className="town-rpg-feedback">{evalResult.feedbackText}</p>
        </div>
      </div>

      {evalResult.solved && (
        <div className="town-rpg-takeaway" data-testid="rpg-takeaway">
          <p>{station.takeaway}</p>
          <code>{formatMathMinus(station.formulaMono)}</code>
        </div>
      )}

      {station.relatedWikiIds.length > 0 && (
        <nav className="town-rpg-related" aria-label="关联延伸馆藏">
          {station.relatedWikiIds.map((wikiId) => {
            const targetPavilionId = guildSlotForPage(wikiId)?.pavilionId ?? pavilionId;
            const label = pageTitleById.get(wikiId) ?? wikiId;
            return onOpenPavilion ? (
              <button
                key={wikiId}
                type="button"
                className="town-rpg-chip"
                title={label}
                onClick={() => onOpenPavilion(targetPavilionId, wikiId)}
              >
                <Library size={11} />
                {label}
              </button>
            ) : (
              <Link key={wikiId} className="town-rpg-chip" to={`/wiki/${wikiId}`} title={label}>
                <Library size={11} />
                {label}
              </Link>
            );
          })}
        </nav>
      )}

      <footer className="town-rpg-actions">
        {onPlayActFlagship && station.triggersFlagship && (
          <button
            type="button"
            className="town-rpg-btn town-rpg-btn--primary"
            data-testid="rpg-play-flagship"
            onClick={() => onPlayActFlagship(station.act)}
          >
            <Play size={13} />
            本幕主装置动画
          </button>
        )}
        {onOpenLesson && station.lessonKey && (
          <button
            type="button"
            className="town-rpg-btn"
            data-testid="rpg-open-lesson"
            onClick={() => onOpenLesson(station.lessonKey!)}
          >
            <Microscope size={13} />
            专题实验：{lessons[station.lessonKey].title}
          </button>
        )}
        <Link
          className={`town-rpg-btn${!station.triggersFlagship ? " town-rpg-btn--primary" : ""}`}
          to={`/wiki/${station.primaryWikiId}`}
        >
          <BookOpen size={13} />
          阅读正文
          <ArrowUpRight size={13} />
        </Link>
        {practice && (
          <a className="town-rpg-btn" href={practice.href}>
            {practice.label}
            <ArrowUpRight size={13} />
          </a>
        )}
        {onOpenPavilion && (
          <button
            type="button"
            className="town-rpg-btn"
            onClick={() =>
              onOpenPavilion(
                guildSlotForPage(station.primaryWikiId)?.pavilionId ?? pavilionId,
                station.primaryWikiId,
              )
            }
          >
            藏书亭
          </button>
        )}
      </footer>
    </section>
  );
}
