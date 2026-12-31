import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Compass,
  Lock,
  MessageSquare,
  Microscope,
  Pin,
  Play,
  Sparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { signs, siteOf } from "../../content/town/catalogue";
import { actAt, actCenterpieceChapter, acts, atTime, chapterAt, contrast } from "../../content/town/course";
import { actNames, courtName } from "../../content/town/courts";
import { experiment, lessonNames, lessons } from "../../content/town/lessons";
import { anchorForChapter } from "../../content/town/npcAnchors";
import { inspectReading } from "../../content/town/probes";
import { type LabLearningIntentV1, wikiBackLink } from "../../content/wiki/labLearningIntent";
import { ACT_ENCLAVES } from "../../sim/town/enclaves";
import {
  isActUnlocked,
  isChapterCompleted,
  isChapterUnlocked,
  TOTAL_CHAPTERS,
} from "../../sim/town/progression";
import { LessonPanel } from "./LessonPanel";
import { Article, Citations, IndexButton, Library, sourceFor, Transfer } from "./Library";
import { activeChapterFor, type Guided, studies, type TourState } from "./tour";
import "./town-practice.css";

export function WikiLink({ id, label }: { id: string; label: string }) {
  return (
    <a href={`#/wiki/${id}`} className="town-link">
      {label}
      <ArrowUpRight size={14} />
    </a>
  );
}
function Contents({ tour, s }: Guided) {
  const [expanded, setExpanded] = useState(chapterAt(s.chapter).act);
  const { progression } = s;
  const unlockedCh = progression.unlockedChapter;
  return (
    <>
      <p className="town-scope">
        已点亮 {progression.completedChapters.length} / {TOTAL_CHAPTERS} 院　·　已访 {s.seen.length} / 8 幕
      </p>
      <IndexButton tour={tour} />
      <button type="button" className="town-link" onClick={() => tour.playChapterFilm(unlockedCh)}>
        {progression.freeRoam
          ? "从第 1 章源流开始"
          : `前往主线 #${String(unlockedCh).padStart(2, "0")} ${courtName(unlockedCh)}`}
        <ChevronRight size={14} />
      </button>
      {s.seen.length > 0 && s.mode !== "main" && isChapterUnlocked(progression, s.chapter) && (
        <button type="button" className="town-link" onClick={tour.resume}>
          继续第 {s.chapter} 章　{courtName(s.chapter)}
          <ChevronRight size={14} />
        </button>
      )}
      <div className="town-list">
        {acts.map((a) => {
          const actLocked = !isActUnlocked(progression, a.act);
          return (
            <div key={a.act}>
              <button
                type="button"
                className="town-act"
                data-locked={actLocked || undefined}
                aria-expanded={expanded === a.act}
                onClick={() => setExpanded(expanded === a.act ? 0 : a.act)}
              >
                <span>0{a.act}</span>
                {ACT_ENCLAVES[a.act - 1]?.name ?? actNames[a.act - 1]}
                <small>{actLocked ? "待解锁" : a.shortName}</small>
                {actLocked ? <Lock size={13} /> : s.seen.includes(a.act) && <Check size={14} />}
                <ChevronRight size={16} />
              </button>
              {expanded === a.act && (
                <div className="town-chapters">
                  {a.stops.map((stop) => {
                    const locked = !isChapterUnlocked(progression, stop.num);
                    const completed = isChapterCompleted(progression, stop.num);
                    const isMain = !progression.freeRoam && unlockedCh === stop.num;
                    return (
                      <button
                        type="button"
                        key={stop.id}
                        data-stop={stop.num}
                        data-locked={locked || undefined}
                        data-completed={completed || undefined}
                        data-main-target={isMain || undefined}
                        aria-current={s.mode === "main" && s.chapter === stop.num ? "step" : undefined}
                        title={locked ? `${stop.title}（待解锁，可开启右上角自由探索）` : stop.title}
                        onClick={() => {
                          if (locked) {
                            tour.onLockedBoundary?.(a.act);
                            return;
                          }
                          if (stop.num === actCenterpieceChapter(a.act)) {
                            tour.playAct(a.act, { play: false });
                          } else {
                            tour.openNpc(anchorForChapter(stop.num).id, stop.num);
                          }
                        }}
                      >
                        <span>{String(stop.num).padStart(2, "0")}</span>
                        {courtName(stop.num)}{" "}
                        <small
                          className="town-chapter-status"
                          data-state={completed ? "done" : isMain ? "main" : locked ? "locked" : undefined}
                        >
                          {completed ? (
                            <>
                              <Check size={12} aria-hidden="true" />
                              已点亮
                            </>
                          ) : isMain ? (
                            <>
                              <Compass size={12} aria-hidden="true" />
                              当前主线
                            </>
                          ) : locked ? (
                            <>
                              <Lock size={12} aria-hidden="true" />
                              待解锁
                            </>
                          ) : (
                            (stop.shortTitle ?? stop.title.split("：")[0])
                          )}
                        </small>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <h3>
        <Microscope size={16} />
        专题实验课
      </h3>
      <div className="town-list">
        {lessonNames.map((key) => (
          <button type="button" key={key} data-lesson={key} onClick={() => tour.openLesson(key)}>
            {lessons[key].title}
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
    </>
  );
}
function Evidence({
  s,
  tour,
  learningIntent,
}: Guided & { learningIntent?: LabLearningIntentV1 | null | undefined }) {
  const pin = s.pin!;
  const site = siteOf(pin);
  const chapter = chapterAt(site.chapter);
  const linkedPage = sourceFor(pin);
  const reading = inspectReading(pin, tour.projection?.time ?? 0, studies(s)[0], linkedPage);
  const court = courtName(site.chapter);
  const isCourt = site.kind === "court";
  const artisan = anchorForChapter(site.chapter);

  return (
    <div className="town-journal-stack">
      <div className="town-plaque-header">
        <span className="town-plaque-medal">
          第 {chapter.act} 幕 · #{String(site.chapter).padStart(2, "0")} {court}
        </span>
        <span className="town-plaque-court">{isCourt ? actNames[chapter.act - 1] : signs[site.kind]}</span>
      </div>
      {isCourt ? (
        <section className="town-analogy-card" aria-label="眼前溪谷机关与大模型推理机制对照">
          <div className="town-analogy-grid">
            <div className="town-analogy-col">
              <span className="town-analogy-kicker">眼前溪谷机关</span>
              <strong>{reading.label}</strong>
            </div>
            <span className="town-analogy-bridge" aria-hidden="true">
              ↔
            </span>
            <div className="town-analogy-col">
              <span className="town-analogy-kicker">大模型推理机制</span>
              <strong>{chapter.shortTitle ?? chapter.title.split("：")[0]}</strong>
            </div>
          </div>
          <p className="town-analogy-fact">{reading.fact}</p>
        </section>
      ) : (
        <div className="town-archive-intro">
          <h2>{reading.label}</h2>
          <p>{reading.fact}</p>
        </div>
      )}

      <div className="town-workshop-links">
        <Transfer site={site} learningIntent={learningIntent} />
        <div className="town-evidence-actions">
          <button
            type="button"
            className="town-action town-action-secondary"
            onClick={() => tour.openNpc(artisan.id, site.chapter)}
          >
            <MessageSquare size={14} />
            {artisan.name}的知识点
          </button>
          <Link className="town-action town-action-ghost" to={wikiBackLink(site.id, learningIntent)}>
            <BookOpen size={14} />
            完整词条
          </Link>
        </div>
      </div>
      <section className="town-workshop-chapters">
        <div>
          <h3>本幕章节与匠人</h3>
          <button type="button" onClick={() => tour.playChapterFilm(site.chapter)}>
            <Play size={13} />
            原地看动画
          </button>
        </div>
        <nav aria-label="本幕匠人知识点">
          {actAt(chapter.act).stops.map((stop) => {
            const npc = anchorForChapter(stop.num);
            const completed = isChapterCompleted(s.progression, stop.num);
            return (
              <button
                type="button"
                key={stop.id}
                title={stop.title}
                aria-current={stop.num === site.chapter ? "location" : undefined}
                onClick={() => tour.openNpc(npc.id, stop.num)}
              >
                <span>
                  #{String(stop.num).padStart(2, "0")} · {npc.name}
                  {completed && <Check size={13} aria-label="已研习" />}
                </span>
                {stop.shortTitle ?? stop.title.split("：")[0]}
              </button>
            );
          })}
        </nav>
      </section>
      {isCourt && (
        <section className="town-probe-meter" aria-label="实时探针读数与源码溯源">
          <div className="town-meter-head">
            <span className="town-meter-dot" aria-hidden="true" />
            <span>实时探针读数</span>
          </div>
          <code className="town-meter-value">{reading.value}</code>
          <div className="town-meter-formula">
            <span className="town-meter-formula-label">
              <Sparkles size={13} />
              推演公式与源码依据
            </span>
            <p>{reading.formula}</p>
            <Citations id={reading.source} mini />
          </div>
        </section>
      )}
      <Article s={s} tour={tour} />
    </div>
  );
}
function MainDetails({ s }: { s: TourState }) {
  const stopNum = activeChapterFor(s);
  const stop = chapterAt(stopNum);
  const a = actAt(s.trial?.origin.act ?? stop.act);
  const phase = s.trial?.origin.phase ?? atTime(s.main.time, a.steps.length).phase;
  const step = a.steps[phase]!;
  const test = s.trial ? contrast(s.trial.test) : null;
  return (
    <>
      <p className="town-scope">
        第 {stop.act} 幕　·　第 {stop.num} 章　·　第 {phase + 1}/{a.steps.length} 步
      </p>
      <h2>{test?.title ?? step.title}</h2>
      <p>{test?.subtitle ?? step.subtitle}</p>
      {test && (
        <p>
          对照窗按照同一教学样本回放。带有实测间隔的曲线沿用原始毫秒数，其他算例按每个工作单位 1 ms
          演示。非生成步骤按事件序号对齐。
        </p>
      )}
      <h3>{stop.title}</h3>
      <p>{stop.oneLineInsight}</p>
      <details>
        <summary>想一想</summary>
        <p>{stop.coreQuestion}</p>
      </details>
      {step.chapters.map((n) => (
        <WikiLink key={n} id={chapterAt(n).id} label={`第 ${n} 章　${chapterAt(n).title}`} />
      ))}
    </>
  );
}
function LessonDetails({ s }: { s: TourState }) {
  const data = experiment(s.lesson, s.inputs);
  const { phase } = atTime(s.courses[s.lesson].time, data.phases.length);
  const current = data.phases[phase]!;
  return (
    <>
      <h2>{current.title}</h2>
      <p>{current.subtitle}</p>
      <h3>动手验证</h3>
      <p>{current.practice}</p>
      {lessons[s.lesson].links.map(([id, label]) => (
        <WikiLink key={id} id={id!} label={label!} />
      ))}
    </>
  );
}
const titles = {
  index: "园区索引手账",
  contents: "溪谷八幕导览",
  details: "推演手账详解",
  probe: "溪谷工坊手账",
  experiment: "专题实验课",
};
export function Docks({
  tour,
  s,
  learningIntent,
}: Guided & { learningIntent?: LabLearningIntentV1 | null | undefined }) {
  if (!s.panel) return null;
  return (
    <aside className="town-dock" key={s.panel} aria-label={titles[s.panel]}>
      <header>
        {s.panel === "probe" && <Pin size={16} />}
        <b>{titles[s.panel]}</b>
        <button type="button" aria-label="收起侧栏" onClick={tour.close}>
          <X size={17} />
        </button>
      </header>
      <div className="town-dock-body" key={s.pin?.kind === "anchor" ? s.pin.index : s.pin?.chapter}>
        {s.panel === "index" && <Library tour={tour} />}
        {s.panel === "contents" && <Contents s={s} tour={tour} />}
        {s.panel === "probe" && s.pin && <Evidence s={s} tour={tour} learningIntent={learningIntent} />}
        {s.panel === "details" && (s.mode === "lesson" ? <LessonDetails s={s} /> : <MainDetails s={s} />)}
        {s.panel === "experiment" && <LessonPanel tour={tour} s={s} />}
        {(s.panel === "details" || s.panel === "experiment") && (
          <Transfer s={s} learningIntent={learningIntent} />
        )}
      </div>
    </aside>
  );
}
