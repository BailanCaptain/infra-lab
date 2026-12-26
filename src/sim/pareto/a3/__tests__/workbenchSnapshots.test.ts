import { describe, expect, it } from "vitest";
import { computeEpExpertRange } from "../../../modelspec/placement";
import { GIB } from "../../../modelspec/workbenchCapacity";
import { DEPLOYMENT_DEFAULTS, DUAL_DECODE, defaultDie, deploymentSnapshot } from "../workbenchSnapshots";
import { evaluateWorkbenchDeployment, parseWorkbenchScript } from "../workbenchTrace";

const make = (patch = {}) =>
  deploymentSnapshot(evaluateWorkbenchDeployment({ overrides: { ...DEPLOYMENT_DEFAULTS, ...patch } }));
describe("A3 dual-pool physical deployment", () => {
  it.each([
    [2, 16],
    [4, 8],
  ])("binds DP%i TP%i to one 32-Die EP group", (dp, tp) => {
    const plan = make({ decodeDpSize: dp, decodeTpSize: tp, decodeDpLocalSize: dp! / 2 });
    expect(plan.hosts.map((h) => h.label)).toEqual(["P01", "P02", "P03", "D01", "D02"]);
    const dies = plan.hosts.flatMap((h) => h.dies);
    expect(new Set(dies.map((d) => d.key)).size).toBe(80);
    expect(new Set(dies.map((d) => `${d.physicalHostId}:${d.cardIndex}`)).size).toBe(40);
    expect(plan.links).toHaveLength(1);
    const d = dies.filter((d) => d.role === "decode");
    expect(new Set(d.map((d) => d.instanceId)).size).toBe(1);
    expect(new Set(d.map((d) => d.epGroupId))).toEqual(new Set([plan.links[0]!.groupId]));
    expect(new Set(d.map((d) => d.memory.ep)).size).toBe(32);
    expect(new Set(d.map((d) => d.tpGroupId)).size).toBe(dp);
    expect(new Set(d.map((d) => d.dpGroupId)).size).toBe(tp);
    expect(d.reduce((n, die) => n + computeEpExpertRange(256, 32, die.memory.ep).count, 0)).toBe(256);
    expect(d.every((die) => die.deviceIndex === 2 * die.cardIndex + die.dieIndex)).toBe(true);
    expect(plan.report.canBoot).toBe(true);
    expect(plan.report.canSimulateLive).toBe(false);
    expect(plan.report.blockerKind).toBe("unsupported-clock");
    const p = defaultDie(plan.hosts[0]!);
    expect(p.memory).toMatchObject({ rank: 4, die: 0, ep: 4, tp: 4 });
    expect(p.capacity.weight / GIB).toBeCloseTo(47.13, 2);
    if (tp === 16) expect(d[0]!.capacity.weight / GIB).toBeCloseTo(25.71, 2);
    expect(d[0]!.capacity.kv).toBeGreaterThan(3 * p.capacity.kv);
    for (const die of dies) {
      const c = die.capacity;
      expect((c.weight + c.runtime + c.kv + c.reserve) / GIB).toBeCloseTo(64, 7);
      expect(c.availableBlocks).toBe(
        plan.hosts.find((h) => h.id === die.physicalHostId)!.role.usableBlocksPerLane,
      );
    }
  });
  it("does not bridge two independent Decode instances and changes the identity", () => {
    const plan = make(DUAL_DECODE);
    expect(plan.links).toEqual([]);
    const d = plan.hosts.filter((h) => h.role.role === "decode");
    expect(d.map((h) => h.instanceId)).toEqual(["D01", "D02"]);
    expect(new Set(d.flatMap((h) => h.dies.map((d) => d.epGroupId))).size).toBe(2);
    expect(plan.report.canSimulateLive).toBe(true);
    expect(plan.key).not.toBe(make().key);
    expect(make({ decodeTpSize: 8, decodeDpSize: 4, decodeDpLocalSize: 2 }).key).not.toBe(make().key);
  });
  it("resolves short serve flags without executing the command", () => {
    const parsed = parseWorkbenchScript(
      "vllm serve ./model --tp 16 --enable-ep --max-model-len 71680 --dtype bfloat16 --custom-knob 1",
    );
    expect(parsed.extractedOverrides).toMatchObject({ tpSize: 16, enableEp: true, maxModelLen: 71680 });
    expect(parsed.unmodeledParams.map((p) => p.name).join()).toContain("custom-knob");
  });
});
