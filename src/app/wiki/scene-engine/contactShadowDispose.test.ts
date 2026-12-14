import * as T from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

function createMockAtlasGlbScene(): T.Group {
  const root = new T.Group();
  for (let i = 0; i < 8; i++) {
    const npu = new T.Group();
    npu.name = `Atlas_800T_A2_npu_${i}`;
    npu.userData = { kind: "npu" };
    const mesh = new T.Mesh(
      new T.BoxGeometry(0.4, 0.2, 0.4),
      new T.MeshStandardMaterial({ name: "PCB / jade enamel" }),
    );
    npu.add(mesh);
    root.add(npu);
  }
  return root;
}

vi.mock("./assetPool", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./assetPool")>();
  return {
    ...actual,
    loadOwnedGlbScene: vi.fn(async () => createMockAtlasGlbScene()),
  };
});

import { parallelHardware } from "../scene-parallel-hardware";
import { createContactShadowPlate, getProtectedSharedTextures } from "./assetPool";
import { disposeThreeTree } from "./rendererLifecycle";

function stubCanvasDocument() {
  const fakeCtx = {
    createRadialGradient: () => ({ addColorStop() {} }),
    fillStyle: "",
    fillRect() {},
  };
  const fakeDoc = {
    documentElement: {
      dataset: { theme: "porcelain" },
      getAttribute: () => "porcelain",
    },
    createElement: (tag: string) => {
      if (tag === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
        };
      }
      return {};
    },
  };
  vi.stubGlobal("document", fakeDoc);
}

describe("contactShadowTextureCache disposal safety", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("disposeThreeTree never disposes globally cached contact shadow textures even if shadow.mesh stays attached", () => {
    stubCanvasDocument();
    const plate = createContactShadowPlate(8, 5, "porcelain");
    const cachedTex = plate.mesh.material.map;
    expect(cachedTex).toBeInstanceOf(T.CanvasTexture);
    expect(Array.from(getProtectedSharedTextures())).toContain(cachedTex);

    const disposeCachedSpy = vi.spyOn(cachedTex!, "dispose");

    // Also attach an unshared mesh texture to verify normal textures are still disposed
    const ownedTex = new T.Texture();
    const disposeOwnedSpy = vi.spyOn(ownedTex, "dispose");
    const ownedMesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial({ map: ownedTex }));

    const group = new T.Group();
    group.add(plate.mesh, ownedMesh);

    disposeThreeTree(group);

    expect(disposeCachedSpy).not.toHaveBeenCalled();
    expect(disposeOwnedSpy).toHaveBeenCalledTimes(1);
    plate.dispose();
  });

  it("parallelHardware.dispose() detaches shadow.mesh and preserves the cached CanvasTexture across remounts", async () => {
    stubCanvasDocument();
    const probePlate = createContactShadowPlate(4, 4, "porcelain");
    const cachedTex = probePlate.mesh.material.map;
    expect(cachedTex).toBeInstanceOf(T.CanvasTexture);
    const disposeCachedSpy = vi.spyOn(cachedTex!, "dispose");
    probePlate.dispose();

    const ac = new AbortController();
    const hw = await parallelHardware(0, ac.signal);
    expect(hw).not.toBeNull();

    // Locate the contact shadow mesh added to hw.group before disposal
    const shadowMeshes: T.Mesh[] = [];
    hw!.group.traverse((obj) => {
      if (
        obj instanceof T.Mesh &&
        obj.material instanceof T.MeshBasicMaterial &&
        obj.material.map === cachedTex
      ) {
        shadowMeshes.push(obj);
      }
    });
    expect(shadowMeshes.length).toBeGreaterThan(0);

    hw!.dispose();

    // Belt-and-suspenders: shadow mesh was detached from group AND cached texture was never disposed
    for (const mesh of shadowMeshes) {
      expect(mesh.parent).toBeNull();
    }
    expect(disposeCachedSpy).not.toHaveBeenCalled();

    // Subsequent mount still receives the exact same live cached CanvasTexture
    const nextPlate = createContactShadowPlate(4, 4, "porcelain");
    expect(nextPlate.mesh.material.map).toBe(cachedTex);
    nextPlate.dispose();
  });
});
