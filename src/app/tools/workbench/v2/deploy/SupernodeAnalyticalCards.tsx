import { ArrowLeftRight } from "lucide-react";
import { useRef, useState } from "react";
import {
  CLOUDMATRIX_384,
  type CollectiveKind,
  computeSupernodeEnvelope,
  type SupernodeCard,
} from "@/sim/modelspec/supernodeCards";

const comparisonTitle = "超节点互联对比";
const rankOptions = [
  2,
  4,
  8,
  16,
  32,
  64,
  128,
  256,
  CLOUDMATRIX_384.maxEp,
  CLOUDMATRIX_384.maxComparatorRanks,
];
const architecture950 =
  "https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/昇腾950%20NPU架构白皮书.pdf#page=15";

function DomainDetails({ card, standalone }: { card: SupernodeCard; standalone: boolean }) {
  if (card.id === "cloudmatrix-384")
    return (
      <>
        <p>
          48 个节点各装 8 颗昇腾 910C，每颗有 2 个计算晶粒。整套共 {card.physicalPackages} 颗 910C（
          {card.physicalComputeDies} 个计算晶粒）。每个晶粒配 64 GB 内存，带宽最高{" "}
          <span>{card.hbmBandwidthGBs / 1000} TB/s</span>。
        </p>
        <p>每个晶粒通过 7 条 224 Gbit/s 链路接入灵衢总线（UB）。两个晶粒合计单向 392 GB/s。</p>
        <p>
          <a href="https://arxiv.org/pdf/2506.12708v2#page=39" target="_blank" rel="noreferrer">
            华为云论文
          </a>
          中的 EP{card.maxEp} 解码实例用了 20 个节点、{card.maxEp} 个计算晶粒。
        </p>
        <p>
          在上方选择 {rankOptions[0]}–{card.maxComparatorRanks} 个 Rank，对比两种超节点的传输时间下界。
        </p>
      </>
    );
  return (
    <>
      {standalone ? (
        <p>
          <a href="https://www.hiascend.com/hardware/cluster?tag=900ai" target="_blank" rel="noreferrer">
            液冷超节点
          </a>
          的 16 个计算柜共装 1,024 颗昇腾 950DT。每颗配备 96 GB 内存，内存带宽最高 4 TB/s。单柜双向互联上限为{" "}
          <span>64 × 1.68 TB/s</span>。
        </p>
      ) : (
        card.devices.map((x) => (
          <p key={x.name}>
            <strong>
              {x.role} · {x.name}
            </strong>
            <br />
            {x.memory} {x.gb} GB / {x.gib} GiB · {(x.hbmBandwidthGBs / 1000).toFixed(1)} TB/s
          </p>
        ))
      )}
      <p>
        本次按{" "}
        <a href={architecture950} target="_blank" rel="noreferrer">
          950 架构白皮书表 3-1
        </a>
        的单芯片峰值计算。{card.ports} 个 <span>UB 2.0</span> 端口共 {card.lanes} 条通道，每条最高{" "}
        <span>{card.laneGbps} Gbit/s</span>。
      </p>
      <p>
        <span>{card.sharedPorts[0].interface}</span> 与 UB 共享 {card.sharedPorts[0].ports} 个端口。
        <br />
        <span>{card.sharedPorts[1].interface}</span>（双向）与 UB 共享 {card.sharedPorts[1].ports} 个端口。
      </p>
      {!standalone && <p>{card.capabilities.join(" · ")}</p>}
    </>
  );
}

export function SupernodeAnalyticalCards({ standalone = false }: { standalone?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [payload, setPayload] = useState(64);
  const [ranks, setRanks] = useState(8);
  const [kind, setKind] = useState<CollectiveKind>("all-reduce");
  const envelope = computeSupernodeEnvelope(payload, kind, ranks);
  const sentMiB = envelope.bytesPerRank / 2 ** 20;
  const displayedMiB = sentMiB.toFixed(3);
  const longest = Math.max(...envelope.domains.map((d) => d.idealTransferFloorMs));
  return (
    <>
      <button
        className="sn-trigger"
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <ArrowLeftRight size={16} aria-hidden="true" />
        {comparisonTitle}
      </button>
      <dialog className="sn-dialog" ref={dialog} aria-label={comparisonTitle}>
        <div className="sn-heading">
          <strong>{comparisonTitle}</strong>
          <button type="button" onClick={() => dialog.current?.close()}>
            关闭
          </button>
        </div>
        <div className="sn-controls">
          <label>
            集合通信
            <select value={kind} onChange={(e) => setKind(e.target.value as CollectiveKind)}>
              <option value="all-reduce">AllReduce</option>
              <option value="all-gather">AllGather</option>
              <option value="reduce-scatter">ReduceScatter</option>
              <option value="all-to-all">AllToAll</option>
            </select>
          </label>
          <label>
            完整张量
            <select value={payload} onChange={(e) => setPayload(Number(e.target.value))}>
              {[1, 8, 16, 32, 64, 128, 256, 512, 1024].map((v) => (
                <option value={v} key={v}>
                  {v} MiB
                </option>
              ))}
            </select>
          </label>
          <label>
            参与 Rank 数
            <select value={ranks} onChange={(e) => setRanks(Number(e.target.value))}>
              {rankOptions.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="sn-grid">
          {envelope.domains.map(({ card, oneWayGBs, idealTransferFloorMs }) => (
            <article key={card.id}>
              <div className="sn-name">
                <strong>
                  {standalone && card.id === "ascend-950-superpod" ? "Atlas 950 SuperPoD" : card.name}
                </strong>
                <span>{standalone ? "理论估算" : card.provenance}</span>
              </div>
              <p>
                <strong>
                  每个 Rank 对应{card.id === "cloudmatrix-384" ? "一个 910C 计算晶粒" : "一颗昇腾 950 芯片"}
                </strong>
                <br />
                双向峰值 <b>{card.bidirectionalGBs} GB/s</b> · 单向上限 <b>{oneWayGBs} GB/s</b>
              </p>
              <div className="sn-result">
                传输时间下界 <output>{(idealTransferFloorMs * 1000).toFixed(2)} μs</output>
              </div>
              <div className="sn-track" aria-hidden="true">
                <div style={{ width: `${(100 * idealTransferFloorMs) / longest}%` }} />
              </div>
              <DomainDetails card={card} standalone={standalone} />
            </article>
          ))}
        </div>
        <div className="sn-notes">
          <strong>
            每个 Rank 发送{" "}
            <b>
              {payload} MiB × {envelope.passes} × {ranks - 1}/{ranks}{" "}
              {Number(displayedMiB) === sentMiB ? "=" : "≈"} {displayedMiB} MiB
            </b>
          </strong>
          <p>
            {kind === "all-gather"
              ? "按聚合后的输出张量计算。"
              : kind === "all-to-all"
                ? "假设均匀分发，扣除本地分片。"
                : kind === "all-reduce"
                  ? "环形归约与收集各传一轮。"
                  : "按归约前的输入张量计算。"}
            用发送量除以单向带宽，分别估算两个域内的传输时间。
          </p>
          <p>{envelope.caveats.join("")}</p>
        </div>
      </dialog>
    </>
  );
}
