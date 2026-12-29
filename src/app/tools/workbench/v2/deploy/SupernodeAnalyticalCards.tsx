import { useRef, useState } from "react";
import {
  type CollectiveKind,
  computeSupernodeEnvelope,
  type SupernodeCard,
} from "@/sim/modelspec/supernodeCards";

function DomainDetails({ card }: { card: SupernodeCard }) {
  if (card.id === "cloudmatrix-384")
    return (
      <>
        <p>
          {card.logicalDies} 个 {card.architecture} 逻辑 Die 在同一 UB-Mesh 域内互联，大规模专家并行参考上限为
          EP{card.maxEp}。
        </p>
        <p>
          每个 Die 配备 {card.hbmGiBPerDie} GiB HBM，内存带宽 {card.hbmBandwidthGBs / 1000} TB/s。
        </p>
        <p>链路按单 Die 的 {card.fabric} 双向参考值计算。</p>
      </>
    );
  return (
    <>
      {card.devices.map((x) => (
        <p key={x.name}>
          <strong>
            {x.role} · {x.name}
          </strong>
          <br />
          {x.memory} {x.gb} GB / {x.gib} GiB · {(x.hbmBandwidthGBs / 1000).toFixed(1)} TB/s
        </p>
      ))}
      <p>
        {card.fabric} · {card.lanes}×{card.laneGbps} Gbps · {card.ports} 个端口
        <br />
        {card.sharedPorts.map((p) => (
          <span key={p.interface}>
            {p.interface} 共享 {p.ports} 个端口
            <br />
          </span>
        ))}
      </p>
      <p>{card.capabilities.join(" · ")}</p>
    </>
  );
}

export function SupernodeAnalyticalCards({ standalone = false }: { standalone?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [payload, setPayload] = useState(64);
  const [ranks, setRanks] = useState(8);
  const [kind, setKind] = useState<CollectiveKind>("all-reduce");
  const envelope = computeSupernodeEnvelope(payload, kind, ranks);
  const longest = Math.max(...envelope.domains.map((d) => d.idealTransferFloorMs));
  return (
    <>
      <button
        className="sn-trigger"
        type="button"
        aria-haspopup="dialog"
        aria-label="SuperNode 对比 (analytical)"
        onClick={() => dialog.current?.showModal()}
      >
        SuperNode 对比{standalone && <span>analytical</span>}
      </button>
      <dialog className="sn-dialog" ref={dialog} aria-label="SuperNode 对比">
        <div className="sn-heading">
          <strong>超节点互联对比</strong>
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
            参与 Rank
            <select value={ranks} onChange={(e) => setRanks(Number(e.target.value))}>
              {[2, 4, 8, 16, 32, 64, 128, 256, 320, 384].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="sn-grid">
          {envelope.domains.map(({ card, oneWayGBs, idealTransferFloorMs }) => (
            <article key={card.id}>
              <div className="sn-name">
                <strong>{card.name}</strong>
                <span>{card.provenance}</span>
              </div>
              <p>
                双向 {card.bidirectionalGBs} GB/s · 单向上限 {oneWayGBs} GB/s
              </p>
              <div className="sn-result">
                理想传输下界 <output>{(idealTransferFloorMs * 1000).toFixed(2)} μs</output>
              </div>
              <div className="sn-track">
                <div style={{ width: (100 * idealTransferFloorMs) / longest + "%" }} />
              </div>
              <DomainDetails card={card} />
            </article>
          ))}
        </div>
        <div className="sn-notes">
          <strong>
            每 Rank 发送 {payload} MiB × {envelope.passes} × {ranks - 1}/{ranks} ={" "}
            {(envelope.bytesPerRank / 2 ** 20).toFixed(3)} MiB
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
