import * as THREE from "three";
import { expect, it, vi } from "vitest";
import { capacityLedger, GIB } from "@/sim/modelspec/workbenchCapacity";
import { DEPLOYMENT_DEFAULTS, deploymentSnapshot } from "@/sim/pareto/a3/workbenchSnapshots";
import { evaluateWorkbenchDeployment } from "@/sim/pareto/a3/workbenchTrace";
import { buildCutawayChassis } from "./buildCutawayChassis";
import { BLADE_BASE, BLADE_HEIGHT, buildNpuBlades } from "./buildNpuBlades";
import { ChassisParts, sceneMaterials } from "./sceneMaterials";

it("presents eight rising broad faces with two independently raycast Dies on each blade", () => {
  const host = deploymentSnapshot(evaluateWorkbenchDeployment({ overrides: DEPLOYMENT_DEFAULTS })).hosts[0]!;
  const root = new THREE.Group();
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#ffffff" }));
  try {
    const parts = new ChassisParts(root, sceneMaterials({} as HTMLCanvasElement));
    const targets = buildNpuBlades(parts, host, true);
    parts.finish();
    root.updateMatrixWorld(true);
    const proxies = targets.map((t) => t.proxy);
    expect(proxies).toHaveLength(16);
    for (const target of targets) {
      const { proxy, die } = target;
      const box = new THREE.Box3().setFromObject(proxy);
      const size = box.getSize(new THREE.Vector3());
      expect(size.z).toBeGreaterThan(2 * size.x);
      const above = proxy.position.clone();
      above.y += 10;
      const ray = new THREE.Raycaster(above, new THREE.Vector3(0, -1, 0));
      expect(ray.intersectObjects(proxies, false)[0]?.object).toBe(proxy);
      if (die.cardIndex === 0) {
        const near = proxy.position.clone();
        near.x -= 5;
        ray.set(near, new THREE.Vector3(1, 0, 0));
        expect(ray.intersectObjects(proxies, false)[0]?.object).toBe(proxy);
      } else {
        const prior = targets.find(
          (t) => t.die.cardIndex === die.cardIndex - 1 && t.die.dieIndex === die.dieIndex,
        )!;
        expect(target.top.y).toBeGreaterThan(prior.top.y);
        expect(proxy.position.x - prior.proxy.position.x).toBeGreaterThan(size.x);
      }
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it("builds 16 distinct pick volumes, batched fins and exact dashed physical overflow above the case", () => {
  const host = deploymentSnapshot(evaluateWorkbenchDeployment({ overrides: DEPLOYMENT_DEFAULTS })).hosts[0]!;
  const root = new THREE.Group();
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#ffffff" }));
  try {
    const mat = sceneMaterials({} as HTMLCanvasElement);
    const parts = new ChassisParts(root, mat);
    buildCutawayChassis(parts);
    const targets = buildNpuBlades(parts, {
      ...host,
      dies: host.dies.map((die, index) =>
        index === 5
          ? {
              ...die,
              capacity: capacityLedger({
                ...die.capacity,
                weight: 54.2 * GIB,
                runtime: 3.4 * GIB,
                kv: 0,
                minimumKv: 12.8 * GIB,
              }),
            }
          : die,
      ),
    });
    parts.finish();
    expect(targets).toHaveLength(16);
    expect(new Set(targets.map((t) => t.anchor.x)).size).toBe(16);
    expect(root.children.some((child) => child instanceof THREE.InstancedMesh && child.count >= 68)).toBe(
      true,
    );
    const cages = root.children.filter(
      (c): c is THREE.LineSegments =>
        c instanceof THREE.LineSegments && c.material instanceof THREE.LineDashedMaterial,
    );
    expect(cages).toHaveLength(1);
    const cage = cages[0]!;
    expect(cage.geometry.getAttribute("lineDistance").count).toBe(24);
    const box = new THREE.Box3().setFromObject(cage);
    expect(box.min.y).toBeCloseTo(BLADE_BASE + BLADE_HEIGHT, 6);
    expect(box.max.y - box.min.y).toBeCloseTo((BLADE_HEIGHT * 6.4) / 64, 6);
    expect(cage.position.x).toBe(targets[5]!.anchor.x);
  } finally {
    vi.unstubAllGlobals();
  }
});
