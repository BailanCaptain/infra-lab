import {
  lookupTransfer,
  memfabricReport,
  type TransferSample,
  transferData,
  transferReferences,
} from "../../src/sim/pareto/a3/transferProfile";
import { readPublishedText } from "./labReports";

const hccl = transferReferences["hccl-p2d"];
const memRead = transferReferences["memfabric-get"];
const { blockBytes, blocks, putUs } = memfabricReport;
const put = blocks.map((b, i) => ({ bytes: b * blockBytes, ms: putUs[i]! / 1000 }));

// These curves measure different operations. Never pool their points or infer
// latency for a held-out endpoint from the nearest remaining measurement.
export function transferHoldout(samples: readonly TransferSample[]) {
  transferData(samples);
  if (samples.length < 3) throw Error("至少需要三个测点才能留出中间档位");
  const tests = samples.slice(1, -1).map(({ bytes, ms }) => {
    const train = samples.filter((p) => p.bytes !== bytes);
    const prediction = lookupTransfer(train, bytes);
    if (!prediction || prediction.exact) throw Error("传输验证意外命中原始测点或越界");
    return { bytes, observedMs: ms, predictedMs: prediction.ms, ape: Math.abs(prediction.ms / ms - 1) * 100 };
  });
  const errors = tests.map((t) => t.ape);
  return {
    tests,
    mean: errors.reduce((a, b) => a + b) / errors.length,
    worst: Math.max(...errors),
    within: errors.filter((x) => x <= 3).length,
  };
}
export const linkAudits = () => [
  { name: memRead.label, ...transferHoldout(memRead.samples) },
  { name: "MemFabric · put (对照)", ...transferHoldout(put) },
  { name: hccl.label, ...transferHoldout(hccl.samples) },
];

export function verifyHccl(rows: unknown) {
  if (!Array.isArray(rows) || rows.length !== hccl.samples.length) throw Error("HCCL 传输测点不完整");
  for (const [i, { bytes, ms }] of hccl.samples.entries()) {
    const r = rows[i],
      bw = r?.bw_gbps;
    // The source prints milliseconds to 3 decimal places and GB/s to 2.
    // All rows admit binary MiB and decimal GB/s jointly, including 64 KiB.
    if (
      !r ||
      r.payload_mb * 2 ** 20 !== bytes ||
      r.median_ms !== ms ||
      !Number.isFinite(bw) ||
      bytes < (ms - 0.0005) * (bw - 0.005) * 1e6 ||
      bytes > (ms + 0.0005) * (bw + 0.005) * 1e6
    )
      throw Error("HCCL 传输量、时延或速率单位不一致，行 " + (i + 1));
  }
}
async function verifySources(cache?: string) {
  const [md, json] = await Promise.all([
    readPublishedText(
      {
        url: memfabricReport.url,
        sha256: "7ce8c930084b499854242f825188ff2b1b1fdac9426ac9d6a2de4e8d7c3f3904",
      },
      "memfabric.md",
      cache,
    ),
    readPublishedText(
      { url: hccl.source, sha256: "ab2d150747f9a55df6e18852d26b6936b703acfdaeee2c8011e71b277a42a191" },
      "hccl-p2d.json",
      cache,
    ),
  ]);
  // The elapsed times are transcribed from the figure, not contained in the README.
  const match = md.match(/(\d+)x(\d+)K \+ (\d+)x(\d+)K = (\d+)KB .*?共(\d+)个离散地址/);
  if (!match || !md.includes("./doc/source/a3_latency.png")) throw Error("无法核对 A3 时延图");
  const [l1, k1, l2, k2, size, addresses] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (
    l1 * k1 + l2 * k2 !== size ||
    size * 1024 !== blockBytes ||
    l1 + l2 !== addresses ||
    addresses !== memfabricReport.addresses
  )
    throw Error("MemFabric 模拟块大小不一致");
  const data = JSON.parse(json);
  if (!data.cluster?.device_name?.includes("910C")) throw Error("未标明 910C 设备");
  verifyHccl(data.exp1b_crossnode_hccl?.scaling);
}
export async function checkLinks(refresh: boolean, cache?: string) {
  if (refresh) await verifySources(cache);
  console.log("传输微基准，逐个留出内部档位，端点不外推。误差只针对传输耗时。");
  console.table(
    linkAudits().map((a) => ({
      操作: a.name,
      验证数: a.tests.length,
      "平均绝对百分比误差 %": a.mean.toFixed(3),
      "最差 %": a.worst.toFixed(3),
      "≤3%": a.within,
    })),
  );
  if (refresh) console.log("已核对文档与 JSON 的摘要、块大小和 HCCL 全部档位。");
  console.log("MemFabric 时延值由原图手工转录。", memfabricReport.figure);
  console.log("HCCL 双机传输中位数。", hccl.source);
}
