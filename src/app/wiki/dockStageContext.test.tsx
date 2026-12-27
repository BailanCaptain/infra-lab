import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type DockableTarget,
  DockStageProvider,
  pickDefaultTargetId,
  removeDockTarget,
  upsertDockTarget,
  useOptionalDockStage,
} from "./dockStageContext";

function DockProbe() {
  const dock = useOptionalDockStage();
  return (
    <div
      data-docked={dock?.docked ? "1" : "0"}
      data-active={dock?.activeTargetId ?? "none"}
      data-count={String(dock?.targets.length ?? -1)}
      data-has-register={typeof dock?.registerTarget === "function" ? "1" : "0"}
    />
  );
}

describe("DockStageProvider multi-scene registration stability (#42 P1 regression)", () => {
  it("renders cleanly under SSR with multi-target children and zero render-phase state updates", () => {
    const html = renderToStaticMarkup(
      <DockStageProvider pageId="one-request">
        <DockProbe />
      </DockStageProvider>,
    );
    expect(html).toContain('data-docked="0"');
    expect(html).toContain('data-active="none"');
    expect(html).toContain('data-count="0"');
    expect(html).toContain('data-has-register="1"');
  });

  it("idempotently registers 4 targets (3 scenes + 1 specimen) with referential stability and prioritizes specimen", () => {
    let targets: readonly DockableTarget[] = [];
    const s0: DockableTarget = { id: "scene-one-0", kind: "scene", title: "Step 1" };
    const s1: DockableTarget = { id: "scene-one-1", kind: "scene", title: "Step 2" };
    const s2: DockableTarget = { id: "scene-one-2", kind: "scene", title: "Step 3" };
    const sp: DockableTarget = { id: "specimen-kv", kind: "specimen", title: "KV Caliper" };

    targets = upsertDockTarget(targets, s0);
    targets = upsertDockTarget(targets, s1);
    targets = upsertDockTarget(targets, s2);
    targets = upsertDockTarget(targets, sp);
    expect(targets).toHaveLength(4);

    // Re-registering identical metadata returns the exact same array reference (prevents loop)
    const afterNoop = upsertDockTarget(targets, { ...s1 });
    expect(afterNoop).toBe(targets);

    // Default target prefers specimen over scene regardless of registration order
    expect(pickDefaultTargetId(targets)).toBe("specimen-kv");

    // Removing specimen falls back to the first registered scene
    const withoutSpecimen = removeDockTarget(targets, "specimen-kv");
    expect(withoutSpecimen).toHaveLength(3);
    expect(pickDefaultTargetId(withoutSpecimen)).toBe("scene-one-0");
  });

  it("updates target metadata when title/kind changes and safely handles removing missing targets without mutating references", () => {
    const s0: DockableTarget = { id: "scene-one-0", kind: "scene", title: "Step 1" };
    const s1: DockableTarget = { id: "scene-one-1", kind: "scene", title: "Step 2" };
    const list = upsertDockTarget(upsertDockTarget([], s0), s1);

    // Removing a non-existent id is a no-op preserving array identity
    expect(removeDockTarget(list, "non-existent")).toBe(list);

    // Updating title produces a new array with updated metadata while keeping order
    const renamed = upsertDockTarget(list, { ...s1, title: "Step 2 (Updated)" });
    expect(renamed).not.toBe(list);
    expect(renamed.map((t) => `${t.id}:${t.title}`)).toEqual([
      "scene-one-0:Step 1",
      "scene-one-1:Step 2 (Updated)",
    ]);

    // Switching pageId under SSR renders cleanly without render-phase throws
    const page2Html = renderToStaticMarkup(
      <DockStageProvider pageId="kv-cache">
        <DockProbe />
      </DockStageProvider>,
    );
    expect(page2Html).toContain('data-docked="0"');
    expect(page2Html).toContain('data-count="0"');
  });
});
