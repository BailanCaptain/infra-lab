import {
  ArrowUpRight,
  BookOpen,
  Compass,
  Footprints,
  MessageSquare,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { siteAt } from "../../content/town/catalogue";
import {
  buildGuildCatalogues,
  filterGuildItems,
  GUILD_SHELF_LABELS,
  type GuildCatalogueItem,
  type GuildShelfKind,
  guildSlotForPage,
} from "../../content/town/guildPavilions";
import { anchorForChapter, NPC_ANCHORS } from "../../content/town/npcAnchors";
import { sourcesFor } from "../../content/town/sources";
import { getPageEvidence, getReaderState, subscribeReader } from "../../content/wiki";
import { type LabLearningIntentV1, wikiBackLink } from "../../content/wiki/labLearningIntent";
import type { GuildPavilionId } from "../../sim/town/pavilions";
import { Citations, Transfer } from "./Library";
import "./town-practice.css";

function GuildPavilionCrestSvg() {
  return (
    <svg viewBox="0 0 24 24" width="42" height="42" shapeRendering="crispEdges" aria-hidden="true">
      {/* Golden brass finial */}
      <rect x="11" y="1" width="2" height="2" fill="#e8be62" />
      <rect x="10" y="3" width="4" height="1" fill="#c89544" />
      {/* Cerulean-slate tiered hip roof with warm cedar ridge & eaves */}
      <rect x="7" y="4" width="10" height="2" fill="#88acc6" />
      <rect x="4" y="6" width="16" height="2" fill="#6e91ad" />
      <rect x="2" y="8" width="20" height="2" fill="#577792" />
      <rect x="2" y="10" width="20" height="1" fill="#d4b68c" />
      {/* Timber columns & warm interior backdrop */}
      <rect x="4" y="11" width="16" height="9" fill="#4a311e" />
      <rect x="4" y="11" width="2" height="9" fill="#8b5e39" />
      <rect x="18" y="11" width="2" height="9" fill="#8b5e39" />
      {/* Colorful pixel book spines on library shelves */}
      <rect x="7" y="12" width="2" height="3" fill="#d96a48" />
      <rect x="9" y="12" width="2" height="3" fill="#5aa8a4" />
      <rect x="11" y="12" width="2" height="3" fill="#e8be62" />
      <rect x="13" y="12" width="2" height="3" fill="#7c96c2" />
      <rect x="15" y="12" width="2" height="3" fill="#d88c66" />
      <rect x="6" y="15" width="12" height="1" fill="#c8a274" />
      {/* Open luminous parchment scroll & warm desk lamp on counter */}
      <rect x="7" y="17" width="6" height="2" fill="#fff2d2" />
      <rect x="14" y="16" width="2" height="2" fill="#ffdf86" />
      <rect x="14" y="18" width="2" height="1" fill="#c89544" />
      {/* Dressed bluestone plinth */}
      <rect x="3" y="20" width="18" height="2" fill="#b8b09c" />
      <rect x="2" y="22" width="20" height="1" fill="#8f8775" />
    </svg>
  );
}

export interface GuildPavilionDrawerProps {
  open: boolean;
  pavilionId: GuildPavilionId;
  initialPageId?: string | null;
  learningIntent?: LabLearningIntentV1 | null;
  onSelectPavilion?: (id: GuildPavilionId, pageId?: string) => void;
  onOpenNpc?: (stationId: string, chapter: number) => void;
  onLocateCourt?: (chapter: number, item: GuildCatalogueItem) => void;
  onWalkToPavilion?: (pavilionId: GuildPavilionId, item?: GuildCatalogueItem) => void;
  onClose: () => void;
}

export function GuildPavilionDrawer({
  open,
  pavilionId,
  initialPageId,
  learningIntent,
  onSelectPavilion,
  onLocateCourt,
  onOpenNpc,
  onWalkToPavilion,
  onClose,
}: GuildPavilionDrawerProps) {
  const { pages } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
  const catalogues = useMemo(() => buildGuildCatalogues(pages), [pages]);

  const [activeId, setActiveId] = useState<GuildPavilionId>(pavilionId);
  const [shelf, setShelf] = useState<GuildShelfKind | "all">("all");
  const [query, setQuery] = useState("");
  const [selectedPageId, setSelectedPageId] = useState<string | null>(initialPageId ?? null);

  useEffect(() => {
    const slot = initialPageId ? guildSlotForPage(initialPageId) : undefined;
    setActiveId(slot?.pavilionId ?? pavilionId);
    setSelectedPageId(slot?.pageId ?? null);
    setShelf(slot?.shelf ?? "all");
    setQuery("");
  }, [initialPageId, pavilionId]);

  const current = useMemo(
    () => catalogues.find((c) => c.pavilion.id === activeId) ?? catalogues[0],
    [catalogues, activeId],
  );

  const visibleItems = useMemo(
    () => (current ? filterGuildItems(current, shelf, query) : []),
    [current, shelf, query],
  );

  const crossPavilionMatches = useMemo(() => {
    if (!query.trim() || visibleItems.length > 0 || !current) return [];
    const hits: {
      pavilionId: GuildPavilionId;
      districtName: string;
      act: number;
      item: GuildCatalogueItem;
    }[] = [];
    for (const cat of catalogues) {
      if (cat.pavilion.id === current.pavilion.id) continue;
      for (const item of filterGuildItems(cat, "all", query)) {
        hits.push({
          pavilionId: cat.pavilion.id,
          districtName: cat.lore.districtName,
          act: cat.pavilion.act,
          item,
        });
        if (hits.length >= 6) return hits;
      }
    }
    return hits;
  }, [catalogues, current, query, visibleItems.length]);

  const selectedItem = useMemo(() => {
    if (!current) return null;
    if (selectedPageId) {
      const match = visibleItems.find((i) => i.pageId === selectedPageId);
      if (match) return match;
    }
    return visibleItems[0] ?? null;
  }, [current, visibleItems, selectedPageId]);
  const selectedSite = useMemo(
    () => (selectedItem ? (siteAt(selectedItem.pageId) ?? null) : null),
    [selectedItem],
  );

  const selectedTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && current) selectedTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [open, current]);
  const selectedBook = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && selectedItem) selectedBook.current?.scrollIntoView({ block: "nearest" });
  }, [open, selectedItem]);

  const artisan =
    selectedItem &&
    (NPC_ANCHORS.find((npc) => npc.primaryWikiId === selectedItem.pageId) ??
      anchorForChapter(selectedItem.chapter));

  if (!open || !current) return null;

  const totalAcrossPark = catalogues.reduce((sum, c) => sum + c.allItems.length, 0);
  const switchDistrict = (nextId: GuildPavilionId) => {
    setActiveId(nextId);
    setSelectedPageId(null);
    onSelectPavilion?.(nextId);
  };

  return (
    <aside
      className="town-pavilion-drawer"
      aria-label={`${current.lore.title} · 分区行会藏书亭`}
      data-pavilion={current.pavilion.id}
    >
      <header className="town-pavilion-header">
        <div className="town-pavilion-crest" aria-hidden="true">
          <GuildPavilionCrestSvg />
        </div>
        <div className="town-pavilion-heading">
          <div className="town-pavilion-kicker">
            <span>
              第 {current.pavilion.act} 幕 · {current.lore.keeperTitle}
            </span>
            <span>· 全园 {totalAcrossPark} 篇</span>
          </div>
          <h2 className="town-pavilion-title">{current.lore.title}</h2>
          <p className="town-pavilion-motto">{current.lore.motto}</p>
        </div>
        <button type="button" className="town-pavilion-close" onClick={onClose} aria-label="关闭藏书亭">
          <X size={16} />
        </button>
      </header>

      <div className="town-pavilion-districts" role="tablist" aria-label="八幕行会藏书亭切换">
        {catalogues.map((cat) => (
          <button
            key={cat.pavilion.id}
            type="button"
            ref={cat.pavilion.id === current.pavilion.id ? selectedTab : null}
            role="tab"
            className="town-pavilion-pill"
            aria-selected={cat.pavilion.id === current.pavilion.id}
            onClick={() => switchDistrict(cat.pavilion.id)}
          >
            {cat.pavilion.act}.{cat.lore.districtName} ({cat.allItems.length})
          </button>
        ))}
      </div>

      <div className="town-pavilion-controls">
        <label className="town-pavilion-search">
          <Search size={15} />
          <input
            type="search"
            placeholder={`在${current.lore.title}搜索篇名、章号或参数…`}
            aria-label="搜索藏书亭词条"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                if (query) setQuery("");
                else onClose();
              }
            }}
          />
        </label>

        <div className="town-pavilion-shelves">
          <button
            type="button"
            className="town-pavilion-shelf-tab"
            aria-pressed={shelf === "all"}
            onClick={() => setShelf("all")}
          >
            全部 <b>{current.allItems.length}</b>
          </button>
          <button
            type="button"
            className="town-pavilion-shelf-tab"
            aria-pressed={shelf === "main"}
            onClick={() => setShelf("main")}
          >
            主线 <b>{current.mainCourts.length}</b>
          </button>
          <button
            type="button"
            className="town-pavilion-shelf-tab"
            aria-pressed={shelf === "topic"}
            onClick={() => setShelf("topic")}
          >
            书架 <b>{current.topicShelf.length}</b>
          </button>
          <button
            type="button"
            className="town-pavilion-shelf-tab"
            aria-pressed={shelf === "valve"}
            onClick={() => setShelf("valve")}
          >
            参数阀 <b>{current.valveBench.length}</b>
          </button>
        </div>
      </div>

      <div className="town-pavilion-body">
        <div className="town-pavilion-list" role="listbox" aria-label="藏书目录">
          {visibleItems.length === 0 ? (
            <div className="town-pavilion-empty">
              <p>
                本架未匹配到「{query}」
                {crossPavilionMatches.length > 0
                  ? "，在其余分亭找到以下关联词条："
                  : "，可切换上方其余七幕分亭检索。"}
              </p>
              {crossPavilionMatches.map(({ pavilionId: targetPav, act, districtName, item }) => (
                <button
                  key={item.pageId}
                  type="button"
                  className="town-pavilion-item"
                  onClick={() => {
                    setQuery("");
                    setActiveId(targetPav);
                    setShelf(item.shelf);
                    setSelectedPageId(item.pageId);
                    onSelectPavilion?.(targetPav, item.pageId);
                  }}
                >
                  <span className="town-pavilion-badge" data-shelf={item.shelf}>
                    第 {act} 幕 {districtName} · #{item.chapter} {GUILD_SHELF_LABELS[item.shelf]}
                  </span>
                  <strong className="town-pavilion-item-title">{item.title}</strong>
                </button>
              ))}
            </div>
          ) : (
            visibleItems.map((item) => {
              const active = selectedItem?.pageId === item.pageId;
              return (
                <button
                  key={item.pageId}
                  type="button"
                  ref={active ? selectedBook : null}
                  role="option"
                  aria-selected={active}
                  data-shelf={item.shelf}
                  className="town-pavilion-item"
                  onClick={() => setSelectedPageId(item.pageId)}
                >
                  <span className="town-pavilion-badge" data-shelf={item.shelf}>
                    {item.shelf === "main" ? (
                      <Compass size={12} />
                    ) : item.shelf === "valve" ? (
                      <SlidersHorizontal size={12} />
                    ) : (
                      <BookOpen size={12} />
                    )}
                    #{item.chapter} {item.isBenchmarkDossier ? "实测档案" : GUILD_SHELF_LABELS[item.shelf]}
                  </span>
                  <strong className="town-pavilion-item-title">{item.title}</strong>
                </button>
              );
            })
          )}
        </div>

        {selectedItem && (
          <section key={selectedItem.pageId} className="town-pavilion-detail" data-page={selectedItem.pageId}>
            <div className="town-pavilion-detail-meta">
              <span>
                #{selectedItem.chapter} {selectedItem.chapterName}
              </span>
              <span>· {GUILD_SHELF_LABELS[selectedItem.shelf]}</span>
            </div>
            <h3>{selectedItem.title}</h3>
            <div className="town-pavilion-actions">
              {selectedSite && <Transfer site={selectedSite} learningIntent={learningIntent} />}
              <Link className="town-pavilion-cta" to={wikiBackLink(selectedItem.pageId, learningIntent)}>
                阅读正文
                <ArrowUpRight size={14} />
              </Link>
            </div>
            <p className="town-pavilion-summary">{selectedItem.page.summary}</p>
            <div className="town-pavilion-actions">
              {onOpenNpc && artisan && (
                <button
                  type="button"
                  className="town-pavilion-btn"
                  onClick={() => onOpenNpc(artisan.id, selectedItem.chapter)}
                >
                  <MessageSquare size={14} />
                  {artisan.name}的知识点
                </button>
              )}
              {onLocateCourt && (
                <button
                  type="button"
                  className="town-pavilion-btn"
                  onClick={() => onLocateCourt(selectedItem.chapter, selectedItem)}
                >
                  <Compass size={14} />
                  定位 #{selectedItem.chapter} 院
                </button>
              )}
              {onWalkToPavilion && (
                <button
                  type="button"
                  className="town-pavilion-btn"
                  onClick={() => onWalkToPavilion(current.pavilion.id, selectedItem)}
                >
                  <Footprints size={14} />
                  步行至本亭
                </button>
              )}
            </div>
            <div className="town-pavilion-footer">
              <span className="town-pavilion-footer-pill">
                第 {current.pavilion.act} 幕 · #{String(selectedItem.chapter).padStart(2, "0")}{" "}
                {selectedItem.chapterName}
              </span>
              <span className="town-pavilion-footer-pill" data-shelf={selectedItem.shelf}>
                {selectedItem.isBenchmarkDossier ? "实测档案" : GUILD_SHELF_LABELS[selectedItem.shelf]}
              </span>
            </div>
            {(() => {
              const ev = getPageEvidence(selectedItem.pageId);
              return ev && sourcesFor(ev).lead ? (
                <div className="town-pavilion-citations">
                  <Citations key={selectedItem.pageId} id={selectedItem.pageId} mini />
                </div>
              ) : null;
            })()}
          </section>
        )}
      </div>
    </aside>
  );
}
