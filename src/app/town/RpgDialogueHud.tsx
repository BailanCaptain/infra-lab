import { ArrowUpRight, BookOpen, Check, Library, Lightbulb, Play, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { mainSite, siteAt } from "../../content/town/catalogue";
import { chapterAt } from "../../content/town/course";
import { actNames } from "../../content/town/courts";
import { guildSlotForPage } from "../../content/town/guildPavilions";
import { insightSections } from "../../content/town/insightSections";
import { type Lesson, lessons } from "../../content/town/lessons";
import { type NpcStationDef, toNpcVisualAnchor } from "../../content/town/npcAnchors";
import { stationById } from "../../content/town/npcDialogue";
import { getReaderState, subscribeReader } from "../../content/wiki";
import { headingSlug } from "../../content/wiki/anchors";
import { type LabLearningIntentV1, wikiBackLink } from "../../content/wiki/labLearningIntent";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import type { ActId } from "../../sim/town/districts";
import { type GuildPavilionId, pavilionForAct } from "../../sim/town/pavilions";
import { formatMathMinus } from "../../sim/town/rpgStation";
import type { ShibaCompanionFrame } from "../../sim/town/shibaCompanion";
import type { View } from "../../viz2d/town/camera";
import { npcScreenAnchor } from "../../viz2d/town/npcStations";
import { Transfer } from "./Library";
import type { Tour } from "./tour";
import "../../design/town-rpg.css";

export interface RpgDialogueHudProps {
  readonly station?: NpcStationDef | null;
  readonly stationId?: string | null;
  readonly chapter?: number;
  readonly learningIntent?: LabLearningIntentV1 | null;
  readonly tour?: Tour;
  readonly enclaveCenter?: { readonly x: number; readonly z: number };
  readonly onPlayActFlagship?: (act: ActId) => void;
  readonly onOpenLesson?: (lesson: Lesson) => void;
  readonly onOpenPavilion?: (pavilionId: GuildPavilionId, pageId?: string) => void;
  readonly onClose: () => void;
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
  const cardW = Math.min(496, view.w - 32);
  const estH = Math.min(view.h - 140, measuredHeight ?? 480);
  const minimapClearX = view.w >= 1800 ? 336 : 254;
  const minimapClearY = view.w >= 1800 ? 250 : 192;
  const preferRight = anchor.x < view.w * 0.52;
  let x = preferRight ? anchor.x + 48 : anchor.x - cardW - 48;
  x = Math.max(16, Math.min(view.w - cardW - 16, x));
  let y = Math.max(64, Math.min(view.h - estH - 76, anchor.y - 44));
  if (x < minimapClearX && y < minimapClearY) {
    if (view.h - estH - 76 > minimapClearY) y = minimapClearY + 8;
    else x = minimapClearX;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

export function RpgDialogueHud({
  station: stationProp,
  stationId,
  chapter,
  learningIntent,
  tour,
  enclaveCenter,
  onPlayActFlagship,
  onOpenLesson,
  onOpenPavilion,
  onClose,
}: RpgDialogueHudProps) {
  const station = stationProp ?? (stationId ? stationById(stationId) : null);
  const { pages } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
  const pageTitleById = useMemo(() => new Map(pages.map((p) => [p.id, pageDisplayTitle(p)])), [pages]);
  const cardRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const comparisonId = useId();
  const cardHeightRef = useRef<number | undefined>(undefined);
  const lastViewRef = useRef<View | null>(null);
  const lastAnchorPosRef = useRef("");

  useEffect(() => {
    if (!station) return;
    const card = cardRef.current;
    const previousFocus = document.activeElement;
    card?.focus({ preventScroll: true });
    function onKeyDown(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable=true]"))
        return;
      if (e.code === "Escape" || e.code === "KeyE") {
        if (!e.repeat) onClose();
      } else if (e.code === "ArrowUp" || e.code === "ArrowDown") {
        bodyRef.current?.scrollBy({ top: e.code === "ArrowUp" ? -64 : 64 });
      } else if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
        const actions = card?.querySelectorAll<HTMLElement>("footer a, footer button");
        if (!actions?.length) return;
        const current =
          document.activeElement instanceof HTMLElement
            ? Array.from(actions).indexOf(document.activeElement)
            : -1;
        const next = e.code === "ArrowRight" ? current + 1 : Math.max(0, current) - 1;
        actions[(next + actions.length) % actions.length]?.focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (document.activeElement === document.body && previousFocus instanceof HTMLElement) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [station, onClose]);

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

  if (!station) return null;
  const site =
    chapter && station.spineChapters.includes(chapter) ? mainSite(chapter) : siteAt(station.primaryWikiId)!;
  const pavilionId = guildSlotForPage(site.id)?.pavilionId ?? pavilionForAct(station.act).id;
  const topic = chapterAt(site.chapter);
  const title =
    site.kind === "court" ? (topic.shortTitle ?? topic.title.split("：")[0]) : pageTitleById.get(site.id);
  const chapters = station.spineChapters.map((n) => `#${String(n).padStart(2, "0")}`).join(" · ");
  const related = station.relatedWikiIds.map((id) => (id === site.id ? station.primaryWikiId : id));
  const section = insightSections[site.id];
  const wikiTo = wikiBackLink(site.id, learningIntent);
  const rows = station.comparisons;

  return (
    <section
      ref={cardRef}
      className="town-rpg-card"
      data-testid="rpg-dialogue-hud"
      data-station={station.id}
      tabIndex={-1}
      aria-label={`${station.roleTitle} ${station.name} · 推理小知识点`}
    >
      <header className="town-rpg-head">
        <span className="town-rpg-seal">
          {actNames[station.act - 1]} {chapters}
        </span>
        <strong className="town-rpg-name">{station.name}</strong>
        <span className="town-rpg-role" title={station.propLabel}>
          {station.roleTitle}
        </span>
        <span className="town-rpg-solved-pill" data-testid="rpg-solved-badge">
          <Check size={13} strokeWidth={2.8} />
          已研习
        </span>
        <button
          type="button"
          className="town-rpg-close"
          aria-label="结束交谈"
          title="关闭 · Esc / E"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>

      <div ref={bodyRef} className="town-rpg-body" key={site.id}>
        <p className="town-rpg-speech">{station.greeting}</p>
        <div className="town-rpg-takeaway" data-testid="rpg-takeaway">
          <h2>
            <Lightbulb size={16} />
            推理小知识点 <span>{title}</span>
          </h2>
          <p>{station.takeaway}</p>
        </div>
        <h3 className="town-rpg-speech" id={comparisonId}>
          {station.comparisonLabel}
        </h3>
        <dl
          className="town-rpg-ledger"
          aria-labelledby={comparisonId}
          data-columns={rows.length === 2 ? 2 : 1}
        >
          {rows.map(({ label, value, detail }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <code>{formatMathMinus(value)}</code>
                <span>{detail}</span>
              </dd>
            </div>
          ))}
        </dl>
        <code className="town-rpg-formula">{formatMathMinus(station.formulaMono)}</code>
        {section && (
          <Link
            className="town-rpg-section"
            to={`${wikiTo.split("#")[0]}#${encodeURIComponent(headingSlug(section))}`}
          >
            <BookOpen size={14} />
            {section}
            <ArrowUpRight size={13} />
          </Link>
        )}
        <nav className="town-rpg-related" aria-label="关联延伸馆藏">
          {related.map((id) => {
            const label = pageTitleById.get(id) ?? id;
            return onOpenPavilion ? (
              <button
                key={id}
                type="button"
                className="town-rpg-chip"
                title={label}
                onClick={() => onOpenPavilion(guildSlotForPage(id)?.pavilionId ?? pavilionId, id)}
              >
                <Library size={12} />
                {label}
              </button>
            ) : (
              <Link key={id} className="town-rpg-chip" to={wikiBackLink(id, learningIntent)}>
                {label}
              </Link>
            );
          })}
        </nav>
        {(station.triggersFlagship || station.lessonKey) && (
          <div className="town-rpg-related">
            {onPlayActFlagship && station.triggersFlagship && (
              <button
                type="button"
                className="town-rpg-chip"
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
                className="town-rpg-chip"
                data-testid="rpg-open-lesson"
                onClick={() => onOpenLesson(station.lessonKey!)}
              >
                专题实验 · {lessons[station.lessonKey].title}
              </button>
            )}
          </div>
        )}
      </div>
      <footer className="town-rpg-actions">
        <Transfer site={site} learningIntent={learningIntent} inline />
        <Link className="town-rpg-btn" to={wikiTo}>
          阅读正文 <ArrowUpRight size={13} />
        </Link>
        {onOpenPavilion && (
          <button type="button" className="town-rpg-btn" onClick={() => onOpenPavilion(pavilionId, site.id)}>
            <Library size={14} />
            藏书亭
          </button>
        )}
      </footer>
    </section>
  );
}
