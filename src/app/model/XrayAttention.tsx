import { fmtBytes } from "../../sim/modelspec/analyze";
import type { Model } from "../../sim/modelspec/catalog";
import { cedRows } from "../../sim/modelspec/deepseekV41";
import { attentionName } from "../../sim/modelspec/graph";
import type { InferenceFingerprint } from "../../sim/modelspec/inferenceFingerprint";
import type { AttentionSpec } from "../../sim/modelspec/types";
import { overviewConvGrouping } from "./layerIdentity";
import { ctx, mib, number } from "./XrayFacts";

type FingerprintProps = { m: Model; fp: InferenceFingerprint };

function FanIn({ a }: { a: AttentionSpec }) {
  const group = a.numHeads / a.numKvHeads;
  const n = Math.min(64, a.numKvHeads);
  const heads = Math.min(128, n * group);
  const unit = 640 / n;
  const tick = 640 / heads;
  return (
    <div className="xr-fan">
      <div>
        {a.numHeads} Q → {a.numKvHeads} KV · {a.headDim} 维 {a.outputGate && "· 门控"}{" "}
        {heads < a.numHeads && "· 分组示意"}
      </div>
      <svg
        viewBox="0 0 640 58"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${group} 个查询头共读一对 K/V`}
      >
        {Array.from({ length: heads }, (_, i) => {
          const x = (i + 0.5) * tick;
          return (
            <g key={x}>
              <path d={`M${x},14 L${(Math.floor((i * n) / heads) + 0.5) * unit},37`} />
              <rect
                x={tick * (i + 0.14)}
                y={1}
                width={tick * 0.72}
                height={13}
                rx={1}
                className="mx-svg-role-x"
              />
            </g>
          );
        })}
        {Array.from({ length: n }, (_, i) => unit * i).map((x) => (
          <rect
            key={x}
            x={x + unit * 0.045}
            y={37}
            width={unit * 0.91}
            height={20}
            rx={2}
            className="mx-svg-role-kv"
          />
        ))}
      </svg>
      <small>
        {group} 个 Q 头共读一对 K/V{a.msa && ` · MSA 另存块索引，每步选 ${a.msa.topK} 块 × ${a.msa.block}`}
        {a.qsa && ` · 索引池化 ${a.qsa.ratio}:1，检索预算 ${a.qsa.budget}`}
      </small>
    </div>
  );
}

function Latent({ a }: { a: AttentionSpec }) {
  const latent = a.kvLoraRank!;
  const rope = a.qkRopeHeadDim ?? 0;
  const ratio = a.indexKpool ?? a.compressedIndexer?.ratio;
  return (
    <div className="xr-latent">
      <div>
        {a.numHeads} 个 Q 头共读单潜向量 {ratio && ratio > 1 && `· 索引池化 ${ratio}:1`}
      </div>
      <div className="xr-vector" role="img" aria-label={`潜向量 ${latent} 维，RoPE ${rope} 维`}>
        <i style={{ flex: latent }} data-dim={latent} />
        {rope > 0 && <i style={{ flex: rope }} data-dim={rope} />}
      </div>
      <div>
        <b>c_KV · {latent} 维</b>
        <b>RoPE · {rope} 维</b>
      </div>
    </div>
  );
}

function Sources({ m, fp }: FingerprintProps) {
  const sources = fp.layers.kvSources;
  const rows = sources.map((index) => {
    const a = m.spec.layers[index]!.attention;
    const ratio = a.kvCompressRatio ?? 1;
    const { main, index: idx } = cedRows(a, true);
    return {
      index,
      ratio,
      bytes: (main + idx) / ratio,
      end: m.spec.layers.findLast((l) => l.attention.kvSourceLayer === index)?.index ?? index,
    };
  });
  const terms = new Map<number, number>();
  for (const { bytes } of rows) terms.set(bytes, (terms.get(bytes) ?? 0) + 1);
  const formula = Array.from(terms, ([bytes, n]) => `${n > 1 ? `${n}×` : ""}${bytes}`).join(" + ");
  const a3 = sources.reduce((sum, i) => {
    const a = m.spec.layers[i]!.attention;
    const r = cedRows(a, false);
    return sum + (r.main + r.index) / (a.kvCompressRatio ?? 1);
  }, 0);
  return (
    <div className="xr-ced">
      <div>
        {sources.length} 个全局 KV 源　<span>◆ 写入　┄ 供给到末层</span>
      </div>
      <div className="xr-sources">
        {rows.map(({ index, ratio, end }) => (
          <div key={index} style={{ flex: end - index + 1 }}>
            <b>
              L{index} · {ratio}:1
            </b>
            <i />
            <span>L{end}</span>
          </div>
        ))}
      </div>
      <small>
        A2/A3 {number(a3)} · A5/950 {formula} = {number(rows.reduce((sum, r) => sum + r.bytes, 0))} B/tok
      </small>
    </div>
  );
}

export function AttentionFigure({ m, fp, family }: FingerprintProps & { family: string }) {
  const { layers: l, cache: c } = fp;
  const linear = m.spec.layers.find((x) => x.attention.kind === "linear_kda")?.attention;
  const growing = m.spec.layers.find(
    (x) => x.attention.kind !== "linear_kda" && !x.attention.slidingWindow,
  )?.attention;
  const sample = growing ?? m.spec.layers[0]!.attention;
  const conv = linear?.linearConvKernelDim ?? 4;
  const budget = sample.sparseTopK ?? sample.compressedIndexer?.topK ?? sample.qsa?.budget;
  const history = Math.min(32768, c.maxTokens);
  const decode = c.decodeAt(history);
  const ced = l.kvSources.length > 0;
  const attention = ced ? (
    <Sources m={m} fp={fp} />
  ) : sample.kvLoraRank ? (
    <Latent a={sample} />
  ) : (
    <FanIn a={sample} />
  );
  return (
    <>
      <div className="xr-line">
        <h3>
          <em>01</em>注意力与缓存
        </h3>
        <span>{family} · auto · 单序列单逻辑副本架构对照值</span>
      </div>
      <div className="xr-duo">
        {linear && (
          <div className="xr-state">
            <i aria-hidden="true" />
            <div>
              {l.linearLayers} 层 {attentionName(linear)} · 定长 S<sub>t</sub>
              <b>
                {linear.linearNumValueHeads ?? linear.numHeads} × {linear.linearKeyHeadDim ?? linear.headDim}{" "}
                × {linear.linearValueHeadDim ?? linear.headDim}
              </b>
              <small>
                短卷积 ({conv}阶) {overviewConvGrouping(conv, 8).groupLabel} · 递推态不随 T 增长
              </small>
            </div>
          </div>
        )}
        {(!linear || growing) && attention}
        {!linear && (
          <div className="xr-annotation">
            {ced ? (
              <>
                <b>{l.indexSources.length} 层刷新索引</b>
                <div>{l.indexSources.map((i) => `L${i}`).join(" · ")}</div>
              </>
            ) : l.indexReuses.length ? (
              <>
                <b>
                  IndexCache · {l.indexSources.length} 层生成，{l.indexReuses.length} 层复用
                </b>
                <div>只复用 Top-K 位置，各层分别保留主 KV。</div>
              </>
            ) : l.windowLayers ? (
              <>
                <b>
                  {l.windowLayers} 层滑窗 · {l.physicalLayers - l.windowLayers} 层全局
                </b>
                <div>滑窗写满后仅全局 KV 和索引继续增长。</div>
              </>
            ) : (
              <>
                <b>
                  {ctx(history)} 上下文 · 存储 {mib(c.bytesAt(history))}
                </b>
                <div>
                  {budget || sample.msa
                    ? "索引占用额外容量，稀疏检索限制每步读取范围。"
                    : "各层按序列长度保存历史，每增加一个 token，缓存同步增长。"}
                </div>
              </>
            )}
            <small>
              {budget ? `Top-${budget} · ` : ""}
              {ctx(history)} 单步 Decode · 主 KV {fmtBytes(decode.mainBytes)}
              {decode.indexBytes > 0 && ` · 索引 ${fmtBytes(decode.indexBytes)}`}
            </small>
          </div>
        )}
      </div>
      <div className="xr-formula">
        <code>
          C(T) = {number(c.fixed)} + {number(c.slope)} T
          {c.windows.map((w) => ` + ${number(w.bytesPerToken)} min(T, ${w.size})`)} B
        </code>
        <span>
          固定 {mib(c.fixed)}
          {c.windows.map((w) => ` · 滑窗 ${w.size} 封顶 ${mib(w.size * w.bytesPerToken)}`)}
          {linear &&
            budget &&
            ` · Top-${budget} · ${ctx(history)} 每步主 KV 读取 ${fmtBytes(decode.mainBytes)}`}
          {c.bytes128k !== null
            ? ` · 128K 存储 ${mib(c.bytes128k)}`
            : ` · 128K 超限（上限 ${ctx(c.maxTokens)}）`}
        </span>
      </div>
    </>
  );
}
