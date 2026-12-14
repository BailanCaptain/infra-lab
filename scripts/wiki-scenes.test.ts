import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { parseScene, SCENE_SECTIONS, sceneAnchorIds } from "../src/app/wiki/scene-ids";
import { SCENE_LESSONS } from "../src/app/wiki/scene-lessons";
import { mechanismSeconds } from "../src/app/wiki/scene-parallel-mechanisms";
import { clipPosition, expertAssignments, phaseAt } from "../src/app/wiki/scene-playback";
import { requestTeaching } from "../src/app/wiki/scene-teaching";

interface PartBlock {
  id: string;
  orient: "col" | "row" | "wl" | "wt" | "rod" | "bar";
  div: [number, number, number];
}

function tokenFocus(block: PartBlock): [number[], number[]] {
  const [x, y, z] = block.div;
  return block.orient === "row"
    ? [
        [0, 5, 0],
        [x, 6, z],
      ]
    : [
        [5, 0, 0],
        [6, y, z],
      ];
}

const moduleAt = (file: string) =>
  import(pathToFileURL(`${process.cwd()}/experiences/glm-flow/${file}.js`).href);
const config = JSON.parse(
  readFileSync(`${process.cwd()}/public/experiences/glm-flow/reference/official-config.json`, "utf8"),
).text_config;

describe("wiki scene entry points", () => {
  it("keeps all active section IDs aligned with the player's lesson metadata", () => {
    for (const id of Object.keys(SCENE_SECTIONS) as (keyof typeof SCENE_SECTIONS)[]) {
      expect(Object.keys(SCENE_LESSONS[id].steps).map(Number)).toEqual(SCENE_SECTIONS[id]);
      for (const section of SCENE_SECTIONS[id]) {
        expect(parseScene(`${id}:${section}`)).toEqual({ id, section });
        expect(sceneAnchorIds(`${id}:${section}`)).toEqual([`scene-${id}-${section}`]);
      }
    }
    expect(sceneAnchorIds("token-flow")).toEqual([
      "scene-token-flow",
      ...[0, 1, 2, 3].map((i) => `scene-token-flow-${i}`),
    ]);
    expect(sceneAnchorIds("collective-communication")).toEqual(["scene-collective-communication"]);
  });

  it("rejects retired sections instead of silently loading another scene", () => {
    for (const source of [
      "model-compute:1",
      "parallel-mechanism:4",
      "parallel-strategy",
      ...[0, 1, 2].map((n) => `parallel-strategy:${n}`),
      ...[3, 4, 5, 7].map((n) => `inference-mechanism:${n}`),
    ]) {
      expect(parseScene(source)).toBeUndefined();
      expect(sceneAnchorIds(source)).toEqual([]);
    }
  });
});

describe("continuous scene timeline", () => {
  it("fixed chapter clips never advance to a different concept", () => {
    for (const mode of SCENE_SECTIONS["parallel-mechanism"]) {
      const duration = mechanismSeconds(mode);
      expect(clipPosition(-1, mode, duration)).toEqual({ time: 0, step: mode, progress: 0 });
      expect(clipPosition(duration / 2, mode, duration)).toEqual({
        time: duration / 2,
        step: mode,
        progress: 0.5,
      });
      for (const time of [duration, duration + 1, duration * 2])
        expect(clipPosition(time, mode, duration)).toEqual({ time: duration, step: mode, progress: 1 });
    }
  });
  it("R1 distinguishes scheduling bookkeeping, verified output and unverified candidates", () => {
    expect(requestTeaching(0, 1).tensors[2]!.rows).toEqual([["4", "4"]]);
    expect(requestTeaching(2, 0.3).tensors[0]!.rows).toEqual([["y₀"]]);
    expect(requestTeaching(2, 0.6).tensors[1]!.rows).toEqual([["4", "5"]]);
    expect(requestTeaching(2, 1).tensors[1]!.rows).toEqual([["4", "5", "6", "7"]]);
  });
  it("clamps negative and invalid playhead positions", () => {
    expect(clipPosition(Number.NaN, 2, 32)).toEqual({ time: 0, step: 2, progress: 0 });
    expect(phaseAt(1)).toBe(3);
  });
  it("eight unique selected experts occupy six valid owner cards, including the source", () => {
    for (let source = 0; source < 16; source++) {
      const experts = expertAssignments(source);
      expect(new Set(experts.map((item) => item.expert)).size).toBe(8);
      expect(new Set(experts.map((item) => item.rank)).size).toBe(6);
      expect(experts.some((item) => item.rank === source)).toBe(true);
      for (const item of experts) {
        expect(Math.floor(item.expert / 18)).toBe(item.rank);
        expect(item.expert).toBeLessThan(288);
      }
    }
  });
});

describe("wiki scenes use the published master's tensors", () => {
  it("every referenced tensor exists", async () => {
    const [truth, model, flow, full] = await Promise.all([
      moduleAt("truth-spec"),
      moduleAt("model-spec"),
      moduleAt("flow-layout"),
      moduleAt("model-layout"),
    ]);
    for (const kind of ["model-compute", "token-flow"] as const) {
      const layout =
        kind === "model-compute"
          ? flow.layoutFlow(truth.layerSpec(config, 6, 0))
          : full.layoutModel(model.modelSpec(config, 6));
      const blocks: PartBlock[] = layout.blocks.map(flow.toWorld);
      for (const step of Object.values(SCENE_LESSONS[kind].steps)) {
        const selected = blocks.filter((b) => step.blocks.includes(b.id));
        expect(selected.map((b) => b.id).sort()).toEqual([...step.blocks].sort());
      }
    }
  });

  it("highlights the sixth token using shader cell coordinates, through every stream", async () => {
    const [truth, flow, lookModule, three] = await Promise.all([
      moduleAt("truth-spec"),
      moduleAt("flow-layout"),
      moduleAt("flow-look"),
      import("three"),
    ]);
    const layout = flow.layoutFlow(truth.layerSpec(config, 6, 0));
    const blocks: PartBlock[] = layout.blocks.map(flow.toWorld);
    for (const id of ["residual_in", "x_attn", "gate_ffn"]) {
      const block = blocks.find((b) => b.id === id)!;
      const look = lookModule.makeFlowLook();
      const mesh = look.addBlock(new three.Scene(), block);
      look.dimOne(id, 0.7);
      look.focus(id, tokenFocus(block), 0);
      const uniforms = mesh.material.uniforms;
      const inFocus = (cell: number[]) =>
        cell.every(
          (v, axis) =>
            v >= uniforms.uF0.value.getComponent(axis) && v <= uniforms.uF1.value.getComponent(axis),
        );
      const cell = [block.div[0] / 2, block.div[1] / 2, block.div[2] - 0.5];
      cell[block.orient === "row" ? 1 : 0] = 5.5;
      expect(inFocus(cell)).toBe(true);
      cell[block.orient === "row" ? 1 : 0] = 0.5;
      expect(inFocus(cell)).toBe(false);
      expect(uniforms.uDimIn.value).toBe(0);
      expect(uniforms.uDim.value).toBe(0.7);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  });
});
