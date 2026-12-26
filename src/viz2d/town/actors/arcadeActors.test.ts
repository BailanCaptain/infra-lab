import { describe, expect, it } from "vitest";
import { applyArcadeAction, createArcadeState, stepArcade } from "../../../sim/town/arcade";
import { wet } from "../../../sim/town/world";
import { arcadeCameraTarget, arcadeEntityWorldPos, projectArcadeScene } from "../arcadeStage";
import { crystalMaker } from "../crystal";
import { uniforms } from "../lighting";
import { lanes } from "../mechanisms";
import { Kit } from "../scene";
import { mountArcadeActors } from "./arcadeActors";

function stubPalette() {
  return {
    get: () => undefined,
    dispose: () => undefined,
  } as unknown as ConstructorParameters<typeof Kit>[0];
}

describe("arcadeActors & arcadeStage 3D waterway alignment", () => {
  it("keeps G1 giant rafts and decode skiffs strictly inside #17 North-South water lanes and shrinks 3D raft segments on slice", () => {
    let s = createArcadeState(1, true);
    for (let i = 0; i < 450; i++) s = stepArcade(s, 1 / 60);
    const raft = s.entities.find((e) => !e.done && e.kind === "prefill-raft")!;
    const skiff = s.entities.find((e) => !e.done && e.kind === "decode-skiff")!;
    expect(raft).toBeDefined();
    expect(skiff).toBeDefined();

    const raftW = arcadeEntityWorldPos(1, raft);
    const skiffW = arcadeEntityWorldPos(1, skiff);
    expect(skiffW.pos.x).toBeCloseTo(lanes[0], 4);
    expect(raftW.pos.x).toBeCloseTo(lanes[1], 4);
    expect(wet(skiffW.pos.x, skiffW.pos.z)).toBe(true);
    expect(wet(raftW.pos.x, raftW.pos.z)).toBe(true);
    expect(arcadeCameraTarget(1).x).toBeGreaterThan(0);

    const kit = new Kit(stubPalette(), uniforms());
    const rig = mountArcadeActors(kit, crystalMaker(kit));
    rig.update(s, 1.0);
    const beforeChunks = raft.chunksLeft;
    s = applyArcadeAction(s, { type: "slice-raft", entityId: raft.id });
    rig.update(s, 1.05);
    const afterRaft = s.entities.find((e) => e.id === raft.id)!;
    expect(afterRaft.chunksLeft).toBe(beforeChunks - 1);
    expect(rig.latest()?.levelId).toBe(1);
    kit.dispose();
  });

  it("renders G2 #18 crystal pool slots as compact micro-badges (#0..#15) and drives G3/G4/G5 3D actors cleanly", () => {
    let g2 = createArcadeState(2, true);
    g2 = stepArcade(g2, 1.0);
    const frame = projectArcadeScene(g2);
    const slotBadges = frame.hotspots.filter((h) => h.kind === "slot");
    expect(slotBadges).toHaveLength(16);
    expect(slotBadges.every((h) => h.compact === true && h.label.startsWith("#"))).toBe(true);

    const kit = new Kit(stubPalette(), uniforms());
    const rig = mountArcadeActors(kit);
    g2 = applyArcadeAction(g2, { type: "click-slot", slotIndex: 0 });
    rig.update(g2, 2.0);

    let g5 = createArcadeState(5, true);
    rig.update(g5, 3.0);
    g5 = applyArcadeAction(g5, { type: "inspect-beacon", rank: 3 });
    g5 = applyArcadeAction(g5, { type: "vent-headroom", delta: -8 });
    g5 = applyArcadeAction(g5, { type: "pull-restart" });
    expect(g5.phase).toBe("victory");
    rig.update(g5, 4.0);
    rig.update(null, 4.5);
    kit.dispose();
  });
});
