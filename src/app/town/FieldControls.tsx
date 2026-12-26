import { Check, ChevronRight, Link2, Link2Off, Minus, Plus, Ship, Unplug } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { challenge, challenges, faults } from "../../content/town/games";
import { errorStamp, firstError } from "../../content/town/probes";
import { land, lookout } from "../../sim/town/park";
import { type Point, UNIT } from "../../sim/town/world";
import { extensions, gauge, instrument, lockClock, mooring, projectAt, towers } from "../../viz2d/town/probe";
import type { Guided } from "./Projection";
import { screenPoint, type Tour } from "./tour";

type Position = {
  tour: Tour;
  point: Point;
  edge: "left" | "right" | "below";
  length: number;
  children: ReactNode;
};

// The device fixes the origin. Let the browser lay out the label outward
// from that point so neither zooming nor opening a dock requires getBBox.
function Handle({ tour, point, edge, length, children }: Position) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    let previous = "";
    return tour.attach((view) => {
      const p = screenPoint(point, view);
      const x = Math.round(p.x),
        y = Math.round(p.y);
      const px = Math.round(Math.max(13, length * view.z * UNIT));
      const key = `${x} ${y} ${px}`;
      if (key === previous) return;
      previous = key;
      node.hidden = x < 0 || y < 0 || x > view.w || y > view.h;
      node.style.transform = `translate(${x}px, ${y}px)`;
      node.style.setProperty("--lead", `${px}px`);
    });
  }, [tour, point, length]);
  return (
    <div ref={ref} className="town-handle" data-edge={edge}>
      <div className="town-switch">{children}</div>
    </div>
  );
}

const plinths = lookout.map(([x, z, rise]) => projectAt(x, land(x, z) + rise, z + 0.83));
function Beacons({ tour, s }: Guided) {
  const {
    result,
    settings: { source, cause },
  } = s.game!;
  const line = firstError(result?.logs, source);
  return (
    <>
      {plinths.map((point, rank) => (
        <Handle tour={tour} point={point} edge="below" length={0.27} key={point.x}>
          <button
            type="button"
            aria-label={`检查 ${rank} 号灯塔`}
            aria-pressed={source === rank}
            onClick={() => tour.tune({ source: rank })}
          >
            <span>R{rank}</span>
            {source === rank && <Check size={14} />}
          </button>
        </Handle>
      ))}
      <Handle tour={tour} point={towers[0]!} edge="left" length={0.79}>
        <div className="town-logbook">
          <b>{source >= 0 ? `Rank ${source} · 首条错误` : "哪盏灯先熄灭？"}</b>
          {source >= 0 ? (
            <code>{line ? errorStamp(line) : "读取日志中…"}</code>
          ) : (
            <span>指向灯塔比对时间，点击选中首错卡。</span>
          )}
          {source >= 0 && (
            <>
              <select
                aria-label="现场诊断"
                value={cause ?? ""}
                onChange={(e) => {
                  const pick = faults.find(([value]) => value === e.currentTarget.value);
                  if (pick) tour.tune({ cause: pick[0] });
                }}
              >
                <option value="" disabled>
                  选择故障原因
                </option>
                {faults.map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => tour.watch(37)}>
                去船坞调水位 <ChevronRight size={14} />
              </button>
            </>
          )}
        </div>
      </Handle>
    </>
  );
}

function Actuators({ tour, s }: Guided) {
  const { settings, site, result } = s.game!;
  const { id, budget, extra, tokens, share, docks, utilization } = settings;
  if (id === 5 && site === 37)
    return (
      <Handle tour={tour} point={gauge} edge="right" length={0.69}>
        <div className="town-logbook">
          <label>
            显存水闸 <b>{(utilization / 100).toFixed(2)}</b>
            <input
              type="range"
              aria-label="船坞水位"
              min={80}
              max={98}
              value={utilization}
              onChange={(e) => tour.tune({ utilization: e.currentTarget.valueAsNumber })}
            />
          </label>
          <span>留给录图　{100 - utilization}%</span>
          <button type="button" onClick={() => tour.watch(40)}>
            回灯塔检查重启 <ChevronRight size={14} />
          </button>
        </div>
      </Handle>
    );
  if (site !== challenge(id).chapter) return null;
  switch (id) {
    case 1:
      return (
        <Handle tour={tour} point={lockClock} edge="left" length={0.49}>
          <div className="town-logbook">
            <label>
              船闸步预算 <b>{budget} 词</b>
              <input
                type="range"
                min={64}
                max={1536}
                step={32}
                value={budget}
                aria-label="船闸步预算"
                onChange={(e) => tour.tune({ budget: e.currentTarget.valueAsNumber })}
              />
            </label>
            <div className="town-thresholds">
              {["短 ITL", "长 TTFT"].map((name, i) => {
                const m = result?.readings[i];
                return (
                  <span key={name} data-ok={m?.ok}>
                    {name} <b>{m ? `${Number(m.value.toFixed(2))} ms` : "…"}</b>
                  </span>
                );
              })}
            </div>
          </div>
        </Handle>
      );
    case 2:
      return extensions.map(({ position, index }) => (
        <Handle key={position.y} tour={tour} point={position} edge="right" length={0.55}>
          <button
            type="button"
            onClick={() => tour.linkSocket(index)}
            aria-pressed={extra > index}
            title={index ? "第二格与第一格串联" : "断开首格会同时断开第二格"}
          >
            {extra > index ? <Unplug size={14} /> : <Plus size={14} />}
            {extra > index ? "断开" : "接入"}第 {17 + index} 格
          </button>
        </Handle>
      ));
    case 3:
      return (
        <>
          <Handle tour={tour} point={instrument(21)} edge="left" length={1.25}>
            <button type="button" aria-pressed={share} onClick={() => tour.tune({ share: !share })}>
              {share ? <Link2 size={16} /> : <Link2Off size={16} />}
              {share ? "已共享" : "开启共享"}
            </button>
          </Handle>
          <Handle tour={tour} point={instrument(21)} edge="right" length={1.25}>
            <button
              type="button"
              aria-pressed={tokens === 257}
              onClick={() => tour.tune({ tokens: tokens === 256 ? 257 : 256 })}
            >
              {tokens === 256 ? <Plus size={14} /> : <Minus size={14} />}
              {tokens === 256 ? "追加一词" : "撤回一词"}
            </button>
          </Handle>
        </>
      );
    case 4:
      return (
        <Handle tour={tour} point={mooring} edge="right" length={0.56}>
          <button
            type="button"
            aria-pressed={docks === 2}
            onClick={() => tour.tune({ docks: docks === 1 ? 2 : 1 })}
          >
            <Ship size={16} />
            {docks === 1 ? "开放第二泊位" : "关闭第二泊位"}
          </button>
        </Handle>
      );
    case 5:
      return <Beacons tour={tour} s={s} />;
  }
}

export function FieldControls({ tour, s }: Guided) {
  const { settings, site } = s.game!;
  const result = s.game!.assessing ? null : s.game!.result;
  const g = challenge(settings.id);
  if (s.panel && s.panel !== "challenge") return null;
  return (
    <section className="town-field-controls" aria-label="现场操作">
      <Actuators tour={tour} s={s} />
      {!s.panel && (
        <div className="town-objective">
          <b>
            {g.id} / 5　{g.title}
          </b>
          <span>{g.goal}</span>
          {result && (
            <div className="town-readouts" data-solved={result.passed}>
              {result.readings.slice(0, 2).map((m) => (
                <span key={m.name}>
                  {m.name} {Number(m.value.toFixed(2))} {m.unit}
                </span>
              ))}
            </div>
          )}
          {result?.passed ? (
            <button
              type="button"
              onClick={() => {
                const next = challenges.at(g.id);
                if (next) tour.openGame(next.id);
                else tour.panel("games");
              }}
            >
              已通关　{g.id < 5 ? "继续下一关" : "查看全部关卡"}
              <ChevronRight size={14} />
            </button>
          ) : (
            site !== g.chapter && (
              <button type="button" onClick={() => tour.watch(g.chapter)}>
                返回操作现场
                <ChevronRight size={14} />
              </button>
            )
          )}
        </div>
      )}
    </section>
  );
}
