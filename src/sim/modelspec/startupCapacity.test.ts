import { describe, expect, it } from "vitest";
import { startupPool } from "./startupCapacity";
import { parseAscendStartupLog } from "./startupLogParser";

describe("startup KV block inversion", () => {
  const line =
    "(EngineCore_DP0 pid=105580) INFO [kv_cache_utils.py:2147] Maximum concurrency for 67,000 tokens per request: 1.37x";
  const read = (data: string) => startupPool(parseAscendStartupLog(data), 67000, 524);
  it("preserves startup rounding and accounts for exactly one null block", () => {
    expect(read(line)).toEqual({ kind: "bounded", basis: "rounded", low: 715, point: 717, high: 719 });
    const tokens = Math.floor((718 / 524) * 67000);
    const msg =
      "(EngineCore_DP0 pid=105580) INFO [kv_cache_utils.py:2146] NPU KV cache size: " +
      tokens.toLocaleString("en-US") +
      " tokens";
    expect(read(line + "\n" + msg)).toEqual({
      kind: "bounded",
      basis: "both",
      low: 717,
      point: 717,
      high: 717,
    });
    expect(read(msg)).toEqual({ kind: "bounded", basis: "tokens", low: 717, point: 717, high: 717 });
  });
  it("rejects mixed launches, stale layouts and unavailable precision", () => {
    expect(read("")).toMatchObject({ kind: "unavailable" });
    for (const msg of [
      line.replace("67,000", "66,000"),
      line + "\n" + line.replace("1.37", "1.25"),
      line + "\nGPU KV cache size: 300,000 tokens",
      line + "\n(EngineCore_DP0 pid=105580) GPU KV cache size: 300,000 tokens",
      line.replace("1.37", "1.3"),
      "CPU KV cache size: 1,000 tokens",
    ])
      expect(read(msg).kind, msg).toBe("conflict");
  });
  it("round trips nonaligned contexts and printed boundaries", () => {
    for (const len of [128, 129, 4021, 65536, 67000, 192573, 524288]) {
      const b = Math.ceil(len / 128);
      for (const n of [b + 1, b + 37, 2 * b + 13, 200 * b + 205]) {
        const r = n / b;
        const calc = (t: number | null) =>
          startupPool(
            {
              maxConcurrency: +r.toFixed(2),
              maxConcurrencyModelLen: len,
              kvCacheTokens: t,
              matchedLines: [],
            },
            len,
            b,
          );
        const band = calc(null);
        if (band.kind !== "bounded") throw Error(band.reason);
        expect(band.low).toBeLessThanOrEqual(n - 1);
        expect(band.high).toBeGreaterThanOrEqual(n - 1);
        expect(calc(Math.floor(r * len))).toMatchObject({
          kind: "bounded",
          low: n - 1,
          high: n - 1,
          point: n - 1,
        });
      }
    }
  });
});

describe("separating engine snapshots by DP lane", () => {
  const boot =
    "(EngineCore_DP0 pid=256) GPU KV cache size: 105,447 tokens, Maximum concurrency for 70,000 tokens per request: 1.51x";
  const peer = boot.replace("DP0 pid=256", "DP1 pid=227").replace("105,447", "105,575");
  const read = (text: string, dp = 2) => startupPool(parseAscendStartupLog(text), 70000, 547, dp);
  it("recovers both private pools at the same rounded concurrency, independent of log order", () => {
    for (const text of [
      [boot, peer],
      [peer, boot],
      [peer, boot, boot],
    ]) {
      expect(read(text.join("\n"))).toMatchObject({
        kind: "bounded",
        basis: "both",
        point: 823,
        low: 823,
        high: 823,
        perDp: [823, 824],
      });
    }
  });
  it("does not combine fresh and stale launches, pool ids or inconsistent worker records", () => {
    for (const data of [
      peer.replace("DP1", "DP2"),
      peer.replace("DP1", "DP0"),
      boot.replace("pid=256", "pid=800"),
      peer.replace("1.51x", "1.21x"),
      peer.split("105,575")[0] + "105,575 tokens",
    ]) {
      expect(read(boot + "\n" + data).kind, data).toBe("conflict");
    }
    expect(read(boot + "\n" + peer, 1).kind).toBe("conflict");
    expect(read(boot + "\n" + peer, 3).kind).toBe("conflict");
  });
  it("identifies a KV launch rejection, deduplicates traceback copies and rejects an earlier nominal pool", () => {
    const failed =
      "(EngineCore_DP1 pid=268) ERROR ValueError: To serve at least one request with the model's max seq len (70000), (6.3 GiB KV cache is needed, which is larger than the available KV cache memory (6.26 GiB). Based on the available memory, the estimated maximum model length is 69504.";
    const report = parseAscendStartupLog(failed + "\n" + failed);
    expect(report.detectedErrors).toHaveLength(1);
    expect(report.detectedErrors[0]).toMatch(/70000.*6\.3.*6\.26.*69504/);
    expect(report.hasAnyMetric).toBe(true);
    expect(read(boot + "\n" + failed).kind).toBe("conflict");
    expect(read(boot + "\nNPU out of memory").kind).toBe("conflict");
  });
});
