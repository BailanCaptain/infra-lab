import { Check, ChevronRight, Gamepad2, Pause, PictureInPicture2, Play, RotateCcw, X } from "lucide-react";
import { courtName } from "../../content/town/courts";
import { challenge, challenges, faults, gameSeconds, keyMoments } from "../../content/town/games";
import { type Report, replay, type Tick } from "../../sim/town/replay";
import { insetHeight, insetRight, insetTop, insetWidth } from "../../viz2d/town/inset";
import { type Guided, Playhead } from "./Projection";
import { isPlaying } from "./tour";

export function GameList({ tour, s, details }: Guided & { details?: boolean }) {
  return (
    <>
      <h3>
        <Gamepad2 size={17} />
        跨院挑战 <small>{s.completed.length} / 5</small>
      </h3>
      <div className={details ? "town-list town-levels" : "town-list"}>
        {challenges.map((g) => (
          <button type="button" key={g.id} data-game={g.id} onClick={() => tour.openGame(g.id)}>
            <span>0{g.id}</span>
            {details ? (
              <span>
                <b>{g.title}</b>
                <small>{g.goal}</small>
              </span>
            ) : (
              g.title
            )}
            {s.completed.includes(g.id) ? <Check size={16} /> : <ChevronRight size={16} />}
          </button>
        ))}
      </div>
    </>
  );
}

function Measures({ result }: { result: Report }) {
  return (
    <dl className="town-score">
      {result.readings.map((r) => (
        <div key={r.name} data-channel={r.ok === undefined ? "P" : r.ok ? "Y" : "X"}>
          <dt>{r.name}</dt>
          <dd>
            {Number(r.value.toFixed(2))} {r.unit}
            {r.ok === undefined ? "" : r.ok ? " ✓" : " ×"}
          </dd>
        </div>
      ))}
    </dl>
  );
}
function BlockTables({ tick, extension }: { tick: Tick; extension: boolean }) {
  if (!tick.tables) return null;
  const owners = tick.tables[0]?.owner === "seed" ? ["预热"] : ["A", "B"];
  return (
    <section className="town-page-table" aria-label="当前物理块表">
      <h3>本步块表　·　物理页号</h3>
      {owners.map((owner) => {
        const pages = tick.tables!.find((t) => t.owner === (owner === "预热" ? "seed" : owner))?.pages;
        return (
          <div className="town-token-strip" key={owner} data-owner={owner}>
            <b>{owner}</b>
            {pages?.map((id, i) => {
              const refs = tick.pageRefs?.[tick.pages!.indexOf(id)] ?? 1;
              return (
                <span
                  key={id}
                  title={`L${i} → P${id} · ref = ${refs}`}
                  data-channel={id >= 16 ? "W" : refs === 2 ? "Y" : "KV"}
                >
                  {id}
                </span>
              );
            }) ?? <small>未占用</small>}
          </div>
        );
      })}
      <p className="town-scope">
        {extension
          ? "金色标出外接页。织架每路两线，分别接入第 9 页和第 8 页。"
          : "青绿色标出同时被两张块表引用的页。"}
      </p>
    </section>
  );
}
function Controls({ tour, s }: Guided) {
  const game = s.game!;
  const { id, budget, extra, tokens, share, docks, source, cause, utilization } = game.settings;
  switch (id) {
    case 1:
      return (
        <label className="town-dial">
          每步词预算<b>{budget} tokens</b>
          <input
            type="range"
            aria-label="每步词预算"
            min={64}
            max={1536}
            step={32}
            value={budget}
            onChange={(e) => tour.tune({ budget: e.currentTarget.valueAsNumber })}
          />
        </label>
      );
    case 2:
      return (
        <div className="town-actions">
          外接池
          {([0, 1, 2] as const).map((n) => (
            <button type="button" aria-pressed={n === extra} key={n} onClick={() => tour.tune({ extra: n })}>
              {n ? `+ ${n}` : "关闭"} · {16 + n} 格
            </button>
          ))}
        </div>
      );
    case 3:
      return (
        <div className="town-actions">
          {([256, 257] as const).map((t) => (
            <button
              type="button"
              aria-pressed={tokens === t}
              key={t}
              onClick={() => tour.tune({ tokens: t })}
            >
              {t} 词
            </button>
          ))}
          <label>
            <input
              type="checkbox"
              checked={share}
              onChange={(e) => tour.tune({ share: e.currentTarget.checked })}
            />
            共享完整块
          </label>
        </div>
      );
    case 4:
      return (
        <div className="town-actions">
          接收端
          {([1, 2] as const).map((n) => (
            <button type="button" key={n} aria-pressed={docks === n} onClick={() => tour.tune({ docks: n })}>
              {n} 个 D 码头
            </button>
          ))}
        </div>
      );
    case 5:
      return (
        <>
          <details className="town-logs">
            <summary>展开四卡原始日志</summary>
            {game.result?.logs?.map((line) => (
              <code key={line}>{line}</code>
            ))}
          </details>
          <h3>首错卡</h3>
          <div className="town-actions">
            {[0, 1, 2, 3].map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={n === source}
                onClick={() => tour.tune({ source: n })}
              >
                Rank {n}
              </button>
            ))}
          </div>
          <h3>根因</h3>
          <div className="town-list">
            {faults.map(([key, name]) => (
              <button
                type="button"
                key={key}
                aria-pressed={cause === key}
                onClick={() => tour.tune({ cause: key })}
              >
                {name}
                {cause === key && <Check size={15} />}
              </button>
            ))}
          </div>
          <label className="town-dial">
            显存水闸 u<b>{(utilization / 100).toFixed(2)}</b>
            <input
              type="range"
              min={80}
              max={98}
              step={1}
              value={utilization}
              aria-label="显存水闸"
              onChange={(e) => tour.tune({ utilization: e.currentTarget.valueAsNumber })}
            />
          </label>
        </>
      );
  }
}
export function GamePanel({ tour, s }: Guided) {
  const game = s.game!;
  const { settings, result, error, site } = game;
  const g = challenge(settings.id);
  return (
    <div className="town-game" data-level={g.id}>
      <p className="town-scope">
        挑战 {g.id} / 5　·　{g.tag}
      </p>
      <h2>{g.title}</h2>
      <p>{g.goal}</p>
      <div className="town-actions">
        {g.path.map((n) => (
          <button type="button" key={n} aria-pressed={site === n} onClick={() => tour.watch(n)}>
            {courtName(n)}
          </button>
        ))}
      </div>
      <hr />
      <Controls tour={tour} s={s} />
      {error ? (
        <p role="alert">
          {error}{" "}
          <button type="button" onClick={() => tour.tune({})}>
            重试
          </button>
        </p>
      ) : result && !game.assessing ? (
        <>
          <Measures result={result} />
          <p role="status" data-passed={result.passed}>
            {result.passed ? "通关成功" : "继续调整"}　·　{g.tag}
          </p>
          {(g.id === 2 || g.id === 3) && (
            <BlockTables tick={replay(result, game.time / gameSeconds).tick} extension={g.id === 2} />
          )}
          <div className="town-actions">
            {keyMoments(result).map(({ label, site, time }) => (
              <button
                key={label}
                type="button"
                title={courtName(site)}
                onClick={() => {
                  tour.watch(site);
                  tour.seek(time);
                }}
              >
                <RotateCcw size={14} /> {label}
              </button>
            ))}
          </div>
          {result.checks && (
            <details>
              <summary>判卷记录与重启命令</summary>
              {result.checks.map((c) => (
                <p key={c.label}>
                  {c.passed ? "✓" : "×"} {c.label}　{c.detail}
                </p>
              ))}
              <code>{result.command}</code>
            </details>
          )}
          <h3>验证依据</h3>
          {result.evidence.map((t) => (
            <p key={t}>{t}</p>
          ))}
        </>
      ) : (
        <p role="status">正在演算…</p>
      )}
      <div className="town-actions">
        <button type="button" onClick={() => tour.openGame(g.id)}>
          <RotateCcw size={14} />
          重新挑战
        </button>
        <button
          type="button"
          className="town-action"
          onClick={() => {
            const next = challenges.at(g.id);
            if (next) tour.openGame(next.id);
            else tour.panel("contents");
          }}
        >
          {g.id < 5 ? "下一关" : "全部挑战"} <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
export function Chase({ tour, s }: Guided) {
  const { site, settings, pip } = s.game!,
    g = challenge(settings.id);
  const index = site === g.downstream ? g.chapter : g.downstream;
  if (!pip) return null;
  return (
    <button
      type="button"
      className="town-inset"
      data-testid="downstream"
      aria-label={`跟随${courtName(index)}`}
      style={{ width: insetWidth, height: insetHeight, top: insetTop, right: insetRight }}
      onClick={() => tour.watch(index)}
    >
      <span>下游追踪　·　{courtName(index)} ↗</span>
    </button>
  );
}
export function GameTimeline({ tour, s }: Guided) {
  const { time, result, pip } = s.game!;
  const f = result ? replay(result, time / gameSeconds) : null;
  const running = isPlaying(s);
  const units = f?.id === 3 || f?.id === 5 ? " 幕内刻度" : " ms";
  return (
    <section className="town-timeline" aria-label="关卡回放">
      {f && (
        <div className="town-subtitle">
          {f.tick.label}
          {f.tick.rows !== undefined ? `　·　本步 ${f.tick.rows} 词` : ""}
          {f.tick.pages ? `　·　${f.tick.pages.length} 块` : ""}
          {f.tick.refs ? `　·　ref = ${f.tick.refs}` : ""}
          {f.tick.sourceHeld !== undefined ? `　·　P 保留 ${f.tick.sourceHeld} 块` : ""}
        </div>
      )}
      <div className="town-hud town-transport">
        <button
          type="button"
          disabled={!f}
          onClick={tour.toggle}
          aria-label={running ? "暂停回放" : "播放回放"}
        >
          {running ? (
            <Pause size={15} />
          ) : time === gameSeconds ? (
            <RotateCcw size={15} />
          ) : (
            <Play size={15} />
          )}
          <kbd>P</kbd>
        </button>
        <Playhead tour={tour} s={s} label="回放进度" disabled={!f} />
        {f && (
          <time>
            {Number(f.now.toFixed(2))} / {Number(f.end.toFixed(2))}
            {units}
          </time>
        )}
        <button type="button" aria-pressed={pip} aria-label="下游追踪窗" onClick={tour.follow}>
          <PictureInPicture2 size={15} />
          <kbd>F</kbd>
        </button>
        <button type="button" aria-pressed={s.panel === "challenge"} onClick={() => tour.panel("challenge")}>
          <Gamepad2 size={16} />
          关卡
        </button>
        <button type="button" aria-label="退出关卡" onClick={tour.exitGame}>
          <X size={16} />
        </button>
      </div>
    </section>
  );
}
