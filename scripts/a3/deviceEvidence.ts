import { a3DeviceReports, singleDeviceNonTorchGiB } from "../../src/sim/modelspec/deviceMemory";
import { loggedDeviceTotal, parseAscendStartupLog } from "../../src/sim/modelspec/startupLogParser";
import { readBody } from "./publicBenchmarks";

const pins = {
  "11380": "ec6270ec6e1520e00658aea99518a0bbb4aea6be5cf04115c83b3e846173a5dd",
  "21134": "00bf52dc92944feae65766655f5af1207fef68c11289d14ad38f6ded65eff2a3",
  "25514": "305fb6287aeee334e04f816658b281e1d76d694f37add81fe63c8aa626eb960a",
};

export async function checkDevices(refresh: boolean, cache?: string) {
  for (const { id, url, free, total, utilization, budget } of a3DeviceReports) {
    if (
      !(free > 0 && free <= total && total <= 64) ||
      (budget !== null && Math.abs(total * utilization - budget) > 0.0051)
    )
      throw Error("可见显存或实例预算不一致 " + id);
    if (!refresh) continue;
    const lines = await readBody(id, cache, { url, sha256: pins[id] });
    const body = lines.join("\n");
    if (!/\bA3\b|910c/i.test(body)) throw Error("未标明 A3 或 910C " + id);
    const tokens = [...body.matchAll(/Free memory on device \(([\d.]+)\/([\d.]+) GiB\)/gi)];
    if (!tokens.length || tokens.some((m) => Number(m[1]) !== free || Number(m[2]) !== total))
      throw Error("设备快照有出入 " + id);
    if (budget === null) continue;
    // A comparison may include multiple launches for the same worker label
    // (#11380). Verify each snapshot. Never merge processes into one boot.
    for (const row of lines.filter((x) => /Free memory on device/i.test(x))) {
      const log = parseAscendStartupLog(row.replaceAll("*", ""));
      if (
        id === "21134" &&
        (!/world_size=1 rank=0/.test(body) || log.nonTorchIncreaseGiB !== singleDeviceNonTorchGiB.A3)
      )
        throw Error("A3 单进程参考值有出入 " + id);
      const seen = loggedDeviceTotal(log);
      if (
        !seen ||
        !("value" in seen) ||
        seen.value !== total ||
        log.gpuMemoryUtilization !== utilization ||
        log.requestedMemoryGiB !== budget
      )
        throw Error("启动日志与样本不符 " + id);
    }
  }
  console.table(
    a3DeviceReports.map((r) => ({
      来源: r.id,
      "空闲 GiB": r.free,
      "可见 GiB": r.total,
      利用率: r.utilization,
      "预算 GiB": r.budget,
      "按标称多算 GiB": r.budget === null ? "—" : ((64 - r.total) * r.utilization).toFixed(2),
    })),
  );
  console.log(
    refresh ? "已复核三份公开原文。" : "仅核对本地记录。",
    "显存口径样本，不能确认其他设备的总量或服务可运行性。",
  );
}
