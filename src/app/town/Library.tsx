import {
  ArrowUpRight,
  ChevronRight,
  Footprints,
  ListFilter,
  MapPin,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Link, useNavigate } from "react-router";
import {
  catalogue,
  mainSite,
  matches,
  type Sign,
  type Site,
  signs,
  siteOf,
  sites,
} from "../../content/town/catalogue";
import { courtName } from "../../content/town/courts";
import { type WorkshopLinkOverrides, workshopLink } from "../../content/town/handoff";
import { lessonSites } from "../../content/town/lessons";
import { sourceHref, sourceLabel, sourcesFor } from "../../content/town/sources";
import { ensurePageEvidence, getPageEvidence, getReaderState, subscribeReader } from "../../content/wiki";
import type { EvidenceEntry } from "../../content/wiki/evidence-schema";
import { type LabLearningIntentV1, wikiBackLink } from "../../content/wiki/labLearningIntent";
import { pageDisplayTitle } from "../../content/wiki/param-display";
import type { Probe } from "../../viz2d/town/probe";
import { activeChapterFor, type Guided, type TourState } from "./tour";

const kinds = Object.keys(signs) as Sign[];
const destination = (id: string) => `?node=${encodeURIComponent(id)}`;
export function Library({ tour }: Pick<Guided, "tour">) {
  const { pages } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
  const navigate = useNavigate();
  const library = useMemo(() => catalogue(pages), [pages]);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Sign | null>(null);
  const choices = library.filter((item) => (!kind || kind === item.site.kind) && matches(query, item.tokens));
  return (
    <>
      <div className="town-index-head">
        <button type="button" onClick={() => tour.panel("contents")}>
          <ListFilter size={15} />
          返回导览
        </button>
        <strong data-testid="coverage">
          {library.length} / {pages.length} 篇
        </strong>
      </div>
      <label className="town-lookup">
        <Search size={16} />
        <input
          type="search"
          placeholder="篇名、章节、参数或别名"
          aria-label="搜索园区节点"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              query ? setQuery("") : tour.close();
            }
            if (e.key === "Enter" && !e.nativeEvent.isComposing && choices[0])
              void navigate(destination(choices[0].site.id));
          }}
        />
      </label>
      <div className="town-kinds">
        {kinds.map((k) => (
          <button
            type="button"
            key={k}
            aria-pressed={kind === k}
            onClick={() => setKind(k === kind ? null : k)}
          >
            {signs[k]} <b>{library.filter((item) => item.site.kind === k).length}</b>
          </button>
        ))}
      </div>
      <p className="town-scope">匹配 {choices.length} 处　·　Ctrl K 全站搜索</p>
      <div className="town-results" key={kind + query}>
        {choices.map(({ site, title, page }) => (
          <Link
            key={site.id}
            data-page={site.id}
            data-kind={site.kind}
            to={destination(site.id)}
            title={page.summary}
          >
            <small>
              #{site.chapter}　{signs[site.kind]}
            </small>
            <span>{title}</span>
            <MapPin size={15} />
          </Link>
        ))}
      </div>
    </>
  );
}

export function sourceFor(pin: Probe) {
  const page = siteOf(pin);
  const reader = getReaderState();
  return reader.pages.find((p) => p.id === page.id);
}

function SourceLink({ item, detail = false }: { item: EvidenceEntry; detail?: boolean }) {
  const href = sourceHref(item);
  const label = detail ? item.ref : sourceLabel(item);
  if (!href) return <code>{label}</code>;
  return (
    <a data-source={item.kind} href={href} target="_blank" rel="noopener noreferrer">
      <code>{label}</code>
      <ArrowUpRight size={13} />
    </a>
  );
}

// Fetch the selected article's own revision, without importing all source
// excerpts into the journey. A late response cannot update another pin.
export const Citations = memo(function Citations({ id, mini = false }: { id: string; mini?: boolean }) {
  const { revision } = useSyncExternalStore(subscribeReader, getReaderState, getReaderState);
  const [data, set] = useState(() => getPageEvidence(id));
  const [failed, fail] = useState(false);
  useEffect(() => {
    let ignore = false;
    fail(false);
    ensurePageEvidence(id).then(
      (d) => {
        if (!ignore && d?.revision === revision) set(d);
      },
      () => {
        if (!ignore) fail(true);
      },
    );
    return () => {
      ignore = true;
    };
  }, [id, revision]);
  if (!data || data.pageId !== id || data.revision !== revision)
    return <code>{failed ? "可从正文查看来源" : id}</code>;
  const { lead, symbol, raw, entries } = sourcesFor(data);
  if (!lead) return <code>{id}</code>;
  if (mini)
    return (
      <div className="town-citations">
        <code>
          {sourceLabel(lead, true)}
          {symbol && (
            <>
              <br />
              {symbol}
            </>
          )}
        </code>
      </div>
    );
  const lines = lead.status === "ok" ? lead.lines : raw?.status === "ok" ? raw.lines : [];
  return (
    <div className="town-citations">
      <SourceLink item={lead} />
      {symbol && <code>{symbol}</code>}
      {raw && <SourceLink item={raw} />}
      {lines.length > 0 && (
        <pre>
          {lines
            .slice(0, 6)
            .map((l) => `${l.number}  ${l.text}`)
            .join("\n")}
        </pre>
      )}
      {entries.length > 1 && (
        <details>
          <summary>全部 {entries.length} 条来源</summary>
          {entries.map((item) => (
            <SourceLink key={item.ref} item={item} detail />
          ))}
        </details>
      )}
    </div>
  );
});
export function Article({
  s,
  tour,
  compact = false,
  learningIntent,
}: Guided & { compact?: boolean; learningIntent?: LabLearningIntentV1 | null | undefined }) {
  const pin = s.pin!;
  const site = siteOf(pin);
  const page = sourceFor(pin);
  if (!page) return <p role="alert">当前知识库版本未收录此页。</p>;
  return (
    <section data-node={site.id} data-kind={site.kind} className="town-article">
      {!compact && (
        <p className="town-scope">
          {signs[site.kind]}　·　#{site.chapter} {courtName(site.chapter)}
        </p>
      )}
      <h2>{pageDisplayTitle(page)}</h2>
      <p>{page.summary}</p>
      {!compact && (
        <Link className="town-link" to={wikiBackLink(page.id, learningIntent)}>
          打开知识库正文
          <ArrowUpRight size={15} />
        </Link>
      )}
      <div className="town-actions">
        <button type="button" onClick={() => tour.walk(site)}>
          <Footprints size={14} />
          步行前往
        </button>
        <button type="button" onClick={() => tour.panel("index")}>
          查看园区索引
          <ChevronRight size={14} />
        </button>
      </div>
      <h3>资料依据</h3>
      {page.verified?.length > 0 && <p className="town-scope">{page.verified.join(" · ")}</p>}
      <Citations key={site.id} id={site.id} />
    </section>
  );
}

export function Transfer({
  s,
  site: siteProp,
  learningIntent,
}: {
  s?: TourState;
  site?: Site;
  learningIntent?: LabLearningIntentV1 | null | undefined;
}) {
  const lesson = s && s.mode === "lesson" && !s.pin ? { key: s.lesson, inputs: s.inputs } : undefined;
  const site =
    siteProp ?? (s?.pin ? siteOf(s.pin) : mainSite(lesson ? lessonSites[lesson.key] : activeChapterFor(s!)));
  const overrides: WorkshopLinkOverrides | undefined =
    learningIntent && learningIntent.pageId === site.id
      ? {
          version: learningIntent.targetVersion,
          ...(learningIntent.presetId ? { preset: learningIntent.presetId } : {}),
        }
      : undefined;
  const url = workshopLink(site, lesson, overrides);
  const p = new URLSearchParams(url.split("?")[1]);
  const connector = p.get("connector");
  return (
    <section className="town-transfer">
      <a className="town-link" href={url}>
        <SlidersHorizontal size={15} />
        带参打开推理工作台
        <ArrowUpRight size={14} />
      </a>
      <small>
        {p.get("preset")}　·　
        {p.get("topology") === "pd"
          ? `1P ${p.get("dCount")}D${connector ? ` · ${connector}` : ""}`
          : `TP ${p.get("tp")} / PP ${p.get("pp")} / DP ${p.get("dp")}`}
      </small>
      {lesson && (
        <p className="town-scope">
          沿用可部署的模型预设。
          {lesson.key === "benchmark"
            ? lesson.inputs.benchmark.closed
              ? "移交输入、输出与闭环并发上限。"
              : "移交输入、输出、并发与到达率。"
            : lesson.key === "request"
              ? "移交输入长度与单请求负载。"
              : lesson.key === "network"
                ? "按参与卡数移交 TP。"
                : "移交精度与上下文长度。"}
          教学时钟留在本页。
        </p>
      )}
    </section>
  );
}
export function IndexButton({ tour }: Pick<Guided, "tour">) {
  return (
    <button type="button" className="town-index-open" onClick={() => tour.panel("index")}>
      <Search size={15} />
      园区索引 <span>{sites.length} 篇</span>
      <ChevronRight size={15} />
    </button>
  );
}
