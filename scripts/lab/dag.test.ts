import { describe, expect, it } from "vitest";
import { buildLabDagNodes, LAB_COMMAND_TARGETS } from "../lab";
import { executeDag, type LabTaskNode, resolveDagOrder, resolveDagWaves } from "./dag";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("scripts/lab/dag — Topological Parallel Wave Execution", () => {
  it("executes independent root nodes concurrently in parallel waves and waits for all deps before downstream", async () => {
    let active = 0;
    let maxActive = 0;
    const finished: string[] = [];

    const makeNode = (id: string, deps: readonly string[], sleepMs: number): LabTaskNode<null> => ({
      id,
      description: id,
      deps,
      run: async () => {
        active += 1;
        if (active > maxActive) maxActive = active;
        await delay(sleepMs);
        active -= 1;
        finished.push(id);
        return { ok: true, detail: `done:${id}` };
      },
    });

    const nodes = [
      makeNode("root-a", [], 45),
      makeNode("root-b", [], 45),
      makeNode("root-c", [], 45),
      makeNode("join", ["root-a", "root-b", "root-c"], 10),
    ];

    const report = await executeDag(nodes, ["join"], null);
    expect(report.ok).toBe(true);
    expect(report.waves).toEqual([["root-a", "root-b", "root-c"], ["join"]]);
    expect(report.order).toEqual(["root-a", "root-b", "root-c", "join"]);
    expect(report.steps.map((s) => `${s.id}:${s.status}`)).toEqual([
      "root-a:ok",
      "root-b:ok",
      "root-c:ok",
      "join:ok",
    ]);
    // True concurrency proof: all 3 roots ran simultaneously and join finished strictly last
    expect(maxActive).toBe(3);
    expect(finished.at(-1)).toBe("join");
  });

  it("enforces maxConcurrency cap across wide parallel waves", async () => {
    let active = 0;
    let maxActive = 0;

    const nodes: LabTaskNode<null>[] = ["n1", "n2", "n3", "n4", "n5"].map((id) => ({
      id,
      description: id,
      deps: [],
      run: async () => {
        active += 1;
        if (active > maxActive) maxActive = active;
        await delay(25);
        active -= 1;
        return { ok: true };
      },
    }));

    const report = await executeDag(nodes, ["n1", "n2", "n3", "n4", "n5"], null, { maxConcurrency: 2 });
    expect(report.ok).toBe(true);
    expect(maxActive).toBe(2);
    expect(report.steps).toHaveLength(5);
    expect(report.steps.every((s) => s.status === "ok")).toBe(true);
  });

  it("fails fast on upstream failure and marks unstarted downstream nodes skipped without running them", async () => {
    const executed: string[] = [];
    const nodes: LabTaskNode<null>[] = [
      {
        id: "fast-fail",
        description: "fails",
        deps: [],
        run: async () => {
          executed.push("fast-fail");
          await delay(10);
          return { ok: false, detail: "boom" };
        },
      },
      {
        id: "sibling-ok",
        description: "ok",
        deps: [],
        run: async () => {
          executed.push("sibling-ok");
          await delay(20);
          return { ok: true };
        },
      },
      {
        id: "downstream",
        description: "depends on both",
        deps: ["fast-fail", "sibling-ok"],
        run: async () => {
          executed.push("downstream");
          return { ok: true };
        },
      },
    ];

    const report = await executeDag(nodes, ["downstream"], null);
    expect(report.ok).toBe(false);
    expect(executed).not.toContain("downstream");
    const byId = new Map(report.steps.map((s) => [s.id, s]));
    expect(byId.get("fast-fail")?.status).toBe("failed");
    expect(byId.get("fast-fail")?.detail).toBe("boom");
    expect(byId.get("downstream")?.status).toBe("skipped");
    expect(byId.get("downstream")?.detail).toBe("upstream failed");
  });

  it("resolves real pnpm lab check, verify & build graphs into parallel waves without mutating via wiki:build in check/verify", () => {
    const labNodes = buildLabDagNodes(process.cwd());
    const checkWaves = resolveDagWaves(labNodes, LAB_COMMAND_TARGETS.check);
    expect(checkWaves).toHaveLength(1);
    expect(checkWaves[0]?.map((n) => n.id)).toEqual([
      "typecheck",
      "lint",
      "check:deps",
      "check:content",
      "wiki:diagrams:check",
      "wiki:lint",
    ]);
    expect(checkWaves.flat().map((n) => n.id)).not.toContain("wiki:build");

    const verifyWaves = resolveDagWaves(labNodes, LAB_COMMAND_TARGETS.verify);
    expect(verifyWaves).toHaveLength(2);
    expect(verifyWaves[0]?.map((n) => n.id)).toEqual([
      "typecheck",
      "lint",
      "check:deps",
      "check:content",
      "wiki:diagrams:check",
      "wiki:lint",
    ]);
    expect(verifyWaves[1]?.map((n) => n.id)).toEqual(["test:unit"]);
    expect(verifyWaves.flat().map((n) => n.id)).not.toContain("wiki:build");

    const buildWaves = resolveDagWaves(labNodes, LAB_COMMAND_TARGETS.build);
    expect(buildWaves[0]?.map((n) => n.id)).toEqual(["check:deps", "typecheck", "wiki:build"]);
    expect(buildWaves[1]?.map((n) => n.id)).toEqual(["snapshot:warm"]);
    expect(buildWaves[2]?.map((n) => n.id)).toEqual(["vite:build"]);

    expect(() =>
      resolveDagOrder(
        [
          { id: "a", description: "A", deps: ["b"], run: () => ({ ok: true }) },
          { id: "b", description: "B", deps: ["a"], run: () => ({ ok: true }) },
        ],
        ["a"],
      ),
    ).toThrow(/依赖环/);
    expect(() => resolveDagOrder([], ["missing"])).toThrow(/未知的 DAG 任务节点/);
  });
});
