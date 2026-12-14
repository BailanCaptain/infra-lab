import { useMemo, useRef, useState } from "react";
import {
  readTransferProfile,
  type TransferReference,
  type TransferSample,
  type TransferSettings,
  transferData,
} from "../../../sim/pareto/a3/transferProfile";
import "./transferSource.css";

type Mode = "rate" | "local" | TransferReference;
type Local = { samples: readonly TransferSample[]; name: string } | { error: string };

export function useTransferSource(active: boolean, rate: string, overhead = "") {
  const [mode, setMode] = useState<Mode>("rate");
  const [local, setLocal] = useState<Local>();
  const generation = useRef(0);
  function choose(next: Mode) {
    generation.current++;
    setMode(next);
    setLocal(undefined);
  }
  async function read(file: File) {
    const run = ++generation.current;
    setLocal({ error: "正在读取传输曲线…" });
    try {
      if (file.size > 1024 * 1024) throw Error("传输曲线文件超过 1 MiB。");
      const samples = readTransferProfile(await file.text());
      if (run === generation.current) setLocal({ name: file.name, samples });
    } catch (e) {
      if (run === generation.current)
        setLocal({ error: e instanceof Error ? e.message : "无法读取所选曲线。" });
    }
  }
  const settings = useMemo<TransferSettings>(() => {
    if (!active) return {};
    if (mode === "local") return local && "samples" in local ? { transferProfile: local.samples } : {};
    if (mode !== "rate") return { transferProfile: mode };
    return {
      ...(rate ? { payloadGiBps: Number(rate) } : {}),
      ...(overhead ? { overheadMs: Number(overhead) } : {}),
    };
  }, [mode, local, rate, overhead, active]);
  const error = !active
    ? null
    : mode === "local" && !settings.transferProfile
      ? local && "error" in local
        ? local.error
        : "请先选择传输曲线文件。"
      : mode === "rate" &&
          ((rate && (!Number.isFinite(Number(rate)) || Number(rate) <= 0)) ||
            !Number.isFinite(Number(overhead)) ||
            Number(overhead) < 0)
        ? "请填写正数带宽和非负开销。"
        : null;
  return { mode, choose, read, local, settings, error };
}
type Source = ReturnType<typeof useTransferSource>;
export function TransferSource({ link }: { link: Source }) {
  const file = useRef<HTMLInputElement>(null);
  return (
    <>
      <label className="st-transfer-mode">
        传输计时
        <select value={link.mode} onChange={(e) => link.choose(e.target.value as Mode)}>
          <option value="rate">固定带宽</option>
          <option value="memfabric-get">参考 · MemFabric get</option>
          <option value="hccl-p2d">参考 · HCCL P → D</option>
          <option value="local">本地曲线</option>
        </select>
      </label>
      {link.mode === "local" && (
        <>
          <input
            hidden
            ref={file}
            aria-label="传输曲线 JSON"
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void link.read(f);
            }}
          />
          <button type="button" className="st-text" onClick={() => file.current?.click()}>
            选择传输曲线 JSON
          </button>
        </>
      )}
    </>
  );
}

export function TransferNote({ link }: { link: Source }) {
  if (link.mode === "rate") return null;
  if (link.settings.transferProfile === undefined)
    return (
      <p className="st-transfer-note">
        只在本页读取。文件为 JSON 数组，每点包含 bytes 和 ms，按字节数递增，耗时含交接开销。
      </p>
    );
  const { label, samples, source, conditions } = transferData(link.settings.transferProfile);
  const toMiB = (n: number) => Number((n / 2 ** 20).toPrecision(7));
  return (
    <p className="st-transfer-note">
      {source ? (
        <a href={source} target="_blank" rel="noreferrer">
          {label} 原始数据 ↗
        </a>
      ) : (
        link.local && "name" in link.local && link.local.name
      )}{" "}
      · {samples.length} 点 · {toMiB(samples[0]!.bytes)}–{toMiB(samples.at(-1)!.bytes)} MiB。{conditions}
      {source && "公开微基准只用于对照。"}按每请求交接总量插值，超出范围停止推算。
    </p>
  );
}
