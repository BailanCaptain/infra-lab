import { lazy, Suspense, useId, useState } from "react";

const PagedLab = lazy(async () => ({
  default: (await import("../wiki/LabSpecimen")).PagedAttentionLabSpecimen,
}));

interface ContiguousCell {
  readonly label: string;
  readonly span: number;
  readonly fill: string;
  readonly stroke: string;
  readonly textFill: string;
  readonly dashed?: boolean;
}

interface PagedCellBlock {
  readonly id: 0 | 1 | 2 | 3;
  readonly title: string;
  readonly subtitle: string;
  readonly used: number;
  readonly fill: string;
  readonly stroke: string;
  readonly badge?: string;
}

interface StepSpec {
  readonly id: number;
  readonly tab: string;
  readonly headline: string;
  readonly upperVerdict: string;
  readonly lowerVerdict: string;
  readonly contiguous: readonly ContiguousCell[];
  readonly blocks: readonly [PagedCellBlock, PagedCellBlock, PagedCellBlock, PagedCellBlock];
  readonly mode: "afterAC" | "admitE" | "shareF";
}

const STEPS: readonly StepSpec[] = [
  {
    id: 1,
    tab: "1. A、C 退场后的 16 格",
    headline:
      "短请求 A（3 词）与 C（3 词）退场后，16 格里明明空着 3 + 3 + 2 = 8 格；按每块 4 格切分后，0 号块和 2 号块完整空闲。",
    upperVerdict: "总空闲 8 格被 B、D 隔成三小段（3 格、3 格、2 格）",
    lowerVerdict: "0 号物理块、2 号物理块完整腾空（各 4 格），随时可借",
    mode: "afterAC",
    contiguous: [
      { label: "空 3 格", span: 3, fill: "#fff0e9", stroke: "#b54237", textFill: "#b54237", dashed: true },
      { label: "请求 B（在跑 4 格）", span: 4, fill: "#4c65b6", stroke: "#3a4f93", textFill: "#ffffff" },
      { label: "空 3 格", span: 3, fill: "#fff0e9", stroke: "#b54237", textFill: "#b54237", dashed: true },
      { label: "请求 D（在跑 4 格）", span: 4, fill: "#4c65b6", stroke: "#3a4f93", textFill: "#ffffff" },
      { label: "空 2", span: 2, fill: "#fff0e9", stroke: "#b54237", textFill: "#b54237", dashed: true },
    ],
    blocks: [
      {
        id: 0,
        title: "0 号物理块",
        subtitle: "空闲可借（0/4）",
        used: 0,
        fill: "#fbfaf6",
        stroke: "#b8bcb5",
      },
      {
        id: 1,
        title: "1 号物理块",
        subtitle: "请求 B（在跑 4/4）",
        used: 4,
        fill: "#4c65b6",
        stroke: "#3a4f93",
      },
      {
        id: 2,
        title: "2 号物理块",
        subtitle: "空闲可借（0/4）",
        used: 0,
        fill: "#fbfaf6",
        stroke: "#b8bcb5",
      },
      {
        id: 3,
        title: "3 号物理块",
        subtitle: "请求 D（在跑 4/4）",
        used: 4,
        fill: "#4c65b6",
        stroke: "#3a4f93",
      },
    ],
  },
  {
    id: 2,
    tab: "2. 接纳 5 词请求 E（跨块查表）",
    headline:
      "5 个词的请求 E 到达：连续存放侧凑不出连续 5 格只能干等；分块侧直接把 0 号块（前 4 词）和 2 号块（第 5 词，尾余 3 格）分给 E。",
    upperVerdict: "凑不出连续 5 格 → 请求 E 被挡在门外",
    lowerVerdict: "E 块表记 [ 0 号块, 2 号块 ]，算子隔着 B 原地跨块读取",
    mode: "admitE",
    contiguous: [
      { label: "空 3 格", span: 3, fill: "#fff0e9", stroke: "#b54237", textFill: "#b54237", dashed: true },
      { label: "请求 B（在跑 4 格）", span: 4, fill: "#4c65b6", stroke: "#3a4f93", textFill: "#ffffff" },
      { label: "空 3 格", span: 3, fill: "#fff0e9", stroke: "#b54237", textFill: "#b54237", dashed: true },
      { label: "请求 D（在跑 4 格）", span: 4, fill: "#4c65b6", stroke: "#3a4f93", textFill: "#ffffff" },
      { label: "空 2", span: 2, fill: "#fff0e9", stroke: "#b54237", textFill: "#b54237", dashed: true },
    ],
    blocks: [
      {
        id: 0,
        title: "0 号物理块",
        subtitle: "E 逻辑 0 块（词 1～4）",
        used: 4,
        fill: "#087f73",
        stroke: "#065f56",
      },
      {
        id: 1,
        title: "1 号物理块",
        subtitle: "请求 B（在跑 4/4）",
        used: 4,
        fill: "#4c65b6",
        stroke: "#3a4f93",
      },
      {
        id: 2,
        title: "2 号物理块",
        subtitle: "E 逻辑 1 块（词 5 · 余 3）",
        used: 1,
        fill: "#087f73",
        stroke: "#065f56",
      },
      {
        id: 3,
        title: "3 号物理块",
        subtitle: "请求 D（在跑 4/4）",
        used: 4,
        fill: "#4c65b6",
        stroke: "#3a4f93",
      },
    ],
  },
  {
    id: 3,
    tab: "3. D 退场后 F 共用 0 号块",
    headline:
      "D 退场腾空 3 号块后，请求 F 带着与 E 完全相同的前 4 个词进入并续写 2 个新词：F 的块表首项直接指向 0 号块（共用 ×2），新词写进 3 号块。",
    upperVerdict: "假设先搬移 B、排紧数据，E 和 F 的前 4 词仍各存一份",
    lowerVerdict: "E 与 F 块表首项共指 0 号满块（零复制），私有回答各写 2、3 号尾块",
    mode: "shareF",
    contiguous: [
      { label: "E 开头 4 词", span: 4, fill: "#9a4b86", stroke: "#7a3a6a", textFill: "#ffffff" },
      { label: "E", span: 1, fill: "#087f73", stroke: "#065f56", textFill: "#ffffff" },
      { label: "请求 B（4 格）", span: 4, fill: "#4c65b6", stroke: "#3a4f93", textFill: "#ffffff" },
      {
        label: "F 重复复制开头 4 词",
        span: 4,
        fill: "#fff0e9",
        stroke: "#b54237",
        textFill: "#8f3229",
        dashed: true,
      },
      { label: "F 2词", span: 2, fill: "#c78300", stroke: "#936300", textFill: "#ffffff" },
      { label: "空", span: 1, fill: "#fbfaf6", stroke: "#b8bcb5", textFill: "#66716d", dashed: true },
    ],
    blocks: [
      {
        id: 0,
        title: "0 号物理块",
        subtitle: "E、F 共同前 4 词（零拷贝）",
        used: 4,
        fill: "#9a4b86",
        stroke: "#7a3a6a",
        badge: "共用 ×2",
      },
      {
        id: 1,
        title: "1 号物理块",
        subtitle: "请求 B（在跑 4/4）",
        used: 4,
        fill: "#4c65b6",
        stroke: "#3a4f93",
      },
      {
        id: 2,
        title: "2 号物理块",
        subtitle: "E 私有尾块（占 1 格 · 余 3）",
        used: 1,
        fill: "#087f73",
        stroke: "#065f56",
      },
      {
        id: 3,
        title: "3 号物理块",
        subtitle: "F 私有尾块（占 2 格 · 余 2）",
        used: 2,
        fill: "#c78300",
        stroke: "#936300",
      },
    ],
  },
];

export default function PagedMicroPoolView() {
  const uid = useId().replace(/:/g, "");
  const [stepIdx, setStepIdx] = useState(1);
  const [selectedWordIdx, setSelectedWordIdx] = useState(4);
  const [labLoaded, setLabLoaded] = useState(false);

  const cur = STEPS[stepIdx]!;
  const logicalBlockIdx = Math.floor(selectedWordIdx / 4);
  const slotInBlock = selectedWordIdx % 4;
  const mappedBlock = logicalBlockIdx === 0 ? 0 : 2;

  const trackX = 16;
  const trackW = 828;
  const cellW = trackW / 16;

  return (
    <section className="pmp-root" data-testid="paged-micro-pool" aria-label="16 格显存分块与块表点选推演">
      <div className="pmp-topbar">
        <span className="pmp-heading">16 格显存亲手对比（点击步骤切换）：</span>
        <div className="pmp-steps" role="tablist" aria-label="16 格分块推演步骤">
          {STEPS.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={idx === stepIdx}
              className={`pmp-step-btn${idx === stepIdx ? " is-active" : ""}`}
              onClick={() => setStepIdx(idx)}
            >
              {item.tab}
            </button>
          ))}
        </div>
      </div>

      <p className="pmp-summary">{cur.headline}</p>

      <div className="pmp-svg-wrap">
        <svg
          viewBox="0 0 860 260"
          width="860"
          height="260"
          role="img"
          aria-label={`16 格显存对比：${cur.tab}`}
          className="pmp-svg"
        >
          <defs>
            <marker
              id={`arr-teal-${uid}`}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#087f73" />
            </marker>
            <marker
              id={`arr-plum-${uid}`}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#9a4b86" />
            </marker>
          </defs>

          <text x="16" y="20" fontSize="13.5" fontWeight="700" fill="#17211f">
            ✕ 传统连续存放（同一条 16 格显存）
          </text>
          <text x="844" y="20" textAnchor="end" fontSize="12.5" fontWeight="600" fill="#b54237">
            {cur.upperVerdict}
          </text>

          {(() => {
            let slotCursor = 0;
            return cur.contiguous.map((seg) => {
              const x = trackX + slotCursor * cellW + 1.5;
              const w = seg.span * cellW - 3;
              const key = `${cur.id}-${slotCursor}-${seg.label}`;
              slotCursor += seg.span;
              return (
                <g key={key}>
                  <rect
                    x={x}
                    y={30}
                    width={w}
                    height={38}
                    rx={4}
                    fill={seg.fill}
                    stroke={seg.stroke}
                    strokeWidth={1.5}
                    strokeDasharray={seg.dashed ? "5 3" : undefined}
                  />
                  <text
                    x={x + w / 2}
                    y={54}
                    textAnchor="middle"
                    fontSize="12.5"
                    fontWeight="600"
                    fill={seg.textFill}
                  >
                    {seg.label}
                  </text>
                </g>
              );
            });
          })()}

          {cur.mode === "admitE" && (
            <g>
              <rect
                x="16"
                y="73"
                width={5 * cellW - 3}
                height="22"
                rx="4"
                fill="#fff0e9"
                stroke="#b54237"
                strokeWidth="1.4"
                strokeDasharray="4 2"
              />
              <text
                x={16 + (5 * cellW - 3) / 2}
                y="88"
                textAnchor="middle"
                fontSize="12"
                fontWeight="700"
                fill="#b54237"
              >
                ✕ 新请求 E（需连续 5 格）
              </text>
              <text x={24 + 5 * cellW} y="88" fontSize="12" fill="#4d5652">
                ← 装不进上方任何一段空隙（3 格、3 格、2 格）
              </text>
            </g>
          )}

          <line x1="16" y1="104" x2="844" y2="104" stroke="#d8d8cf" strokeWidth="1" />

          <text x="16" y="126" fontSize="13.5" fontWeight="700" fill="#17211f">
            ✓ PagedAttention 等长分块（0 号～3 号物理块，每块 4 格）
          </text>
          <text x="844" y="126" textAnchor="end" fontSize="12.5" fontWeight="600" fill="#087f73">
            {cur.lowerVerdict}
          </text>

          {cur.mode === "afterAC" && (
            <text x="16" y="156" fontSize="12.5" fill="#66716d">
              点击「2. 接纳 5 词请求 E」，看 E 怎样用同一行里的两个块号，找到不相邻的 0 号块和 2 号块。
            </text>
          )}

          {cur.mode === "admitE" && (
            <g>
              <rect
                x="24"
                y="136"
                width="214"
                height="26"
                rx="4"
                fill="#ddf4ef"
                stroke="#087f73"
                strokeWidth="1.3"
              />
              <text x="131" y="153" textAnchor="middle" fontSize="12" fontWeight="700" fill="#065f56">
                E 逻辑 0 块（词 1～4）→ 0 号块
              </text>
              <path
                d="M 131 162 L 115 184"
                fill="none"
                stroke="#087f73"
                strokeWidth="1.7"
                markerEnd={`url(#arr-teal-${uid})`}
              />

              <rect
                x="254"
                y="136"
                width="206"
                height="26"
                rx="4"
                fill="#ddf4ef"
                stroke="#087f73"
                strokeWidth="1.3"
              />
              <text x="357" y="153" textAnchor="middle" fontSize="12" fontWeight="700" fill="#065f56">
                E 逻辑 1 块（词 5）→ 2 号块
              </text>
              <path
                d="M 357 162 C 357 176, 520 172, 536 184"
                fill="none"
                stroke="#087f73"
                strokeWidth="1.7"
                markerEnd={`url(#arr-teal-${uid})`}
              />
            </g>
          )}

          {cur.mode === "shareF" && (
            <g>
              <rect
                x="24"
                y="136"
                width="206"
                height="26"
                rx="4"
                fill="#f7e7f2"
                stroke="#9a4b86"
                strokeWidth="1.4"
              />
              <text x="127" y="153" textAnchor="middle" fontSize="12" fontWeight="700" fill="#7a3a6a">
                E 块表：[ 0 号块, 2 号块 ]
              </text>
              <path
                d="M 96 162 L 96 184"
                fill="none"
                stroke="#9a4b86"
                strokeWidth="1.8"
                markerEnd={`url(#arr-plum-${uid})`}
              />

              <rect
                x="246"
                y="136"
                width="224"
                height="26"
                rx="4"
                fill="#f7e7f2"
                stroke="#9a4b86"
                strokeWidth="1.4"
              />
              <text x="358" y="153" textAnchor="middle" fontSize="12" fontWeight="700" fill="#7a3a6a">
                F 块表：[ 0 号块（共用）, 3 号块 ]
              </text>
              <path
                d="M 296 162 C 240 178, 152 174, 134 184"
                fill="none"
                stroke="#9a4b86"
                strokeWidth="1.8"
                markerEnd={`url(#arr-plum-${uid})`}
              />
              <path
                d="M 424 162 C 472 176, 710 170, 742 184"
                fill="none"
                stroke="#c78300"
                strokeWidth="1.6"
                markerEnd={`url(#arr-teal-${uid})`}
              />
            </g>
          )}

          {cur.blocks.map((blk, bIdx) => {
            const bx = 16 + bIdx * 210;
            const bw = 198;
            const slotW = (bw - 20) / 4;
            const isLookupBlock = cur.mode !== "afterAC" && blk.id === mappedBlock;
            return (
              <g key={`${cur.id}-blk-${blk.id}`}>
                <rect
                  x={bx}
                  y={188}
                  width={bw}
                  height={68}
                  rx={6}
                  fill="#ffffff"
                  stroke={isLookupBlock ? "#087f73" : blk.stroke}
                  strokeWidth={isLookupBlock ? 2 : 1.4}
                />
                <text x={bx + 10} y={206} fontSize="12.5" fontWeight="700" fill="#17211f">
                  {blk.title}
                </text>
                {blk.badge && (
                  <g>
                    <rect x={bx + bw - 64} y={193} width={56} height={17} rx={4} fill="#9a4b86" />
                    <text
                      x={bx + bw - 36}
                      y={205}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill="#ffffff"
                    >
                      {blk.badge}
                    </text>
                  </g>
                )}
                {[0, 1, 2, 3].map((s) => {
                  const sx = bx + 8 + s * (slotW + 1.5);
                  const filled = s < blk.used;
                  const isHit = isLookupBlock && s === slotInBlock;
                  return (
                    <g key={s}>
                      <rect
                        x={sx}
                        y={212}
                        width={slotW}
                        height={22}
                        rx={3}
                        fill={filled ? blk.fill : "#fbfaf6"}
                        stroke={isHit ? "#17211f" : filled ? blk.stroke : "#c5c5bb"}
                        strokeWidth={isHit ? 2 : 1.1}
                        strokeDasharray={filled ? undefined : "3 2"}
                      />
                      <text
                        x={sx + slotW / 2}
                        y={227}
                        textAnchor="middle"
                        fontSize="11.5"
                        fontWeight="700"
                        fill={filled ? "#ffffff" : "#8a928f"}
                      >
                        {s + 1}
                      </text>
                    </g>
                  );
                })}
                <text x={bx + 10} y={249} fontSize="11.5" fill="#4d5652">
                  {blk.subtitle}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="pmp-lookup-bar">
        <span className="pmp-lookup-prompt">
          {cur.mode === "afterAC"
            ? "请求 E 尚未入池，点选一个词接纳 E 并查表："
            : "点选请求 E 的词位置核对查表寻址："}
        </span>
        <div className="pmp-word-pills">
          {[0, 1, 2, 3, 4].map((wIdx) => (
            <button
              key={wIdx}
              type="button"
              className="pmp-word-btn"
              aria-pressed={cur.mode !== "afterAC" && wIdx === selectedWordIdx}
              onClick={() => {
                setSelectedWordIdx(wIdx);
                if (cur.mode === "afterAC") setStepIdx(1);
              }}
            >
              第 {wIdx + 1} 词
            </button>
          ))}
        </div>
        {cur.mode !== "afterAC" && (
          <span className="pmp-lookup-result">
            第 <strong>{selectedWordIdx + 1}</strong> 词 →{" "}
            <strong>
              逻辑 {logicalBlockIdx} 号块第 {slotInBlock + 1} 格
            </strong>{" "}
            → 查块表直读{" "}
            <strong>
              {mappedBlock} 号物理块第 {slotInBlock + 1} 格
            </strong>
          </span>
        )}
      </div>
      <details
        className="pmp-lab"
        onToggle={(event) => {
          if (event.currentTarget.open) setLabLoaded(true);
        }}
      >
        <summary>自由实验 · 改变块长、并发和共享前缀，看看能省多少显存</summary>
        {labLoaded && (
          <Suspense fallback={<p>正在加载实验…</p>}>
            <PagedLab />
          </Suspense>
        )}
      </details>
    </section>
  );
}
