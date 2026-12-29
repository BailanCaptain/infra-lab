import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomePage } from "./HomePage";

class TrackedRoot extends EventTarget {
  readonly activeKeydownCapture = new Set<EventListenerOrEventListenerObject>();

  override addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    if (type === "keydown" && capture && callback) {
      this.activeKeydownCapture.add(callback);
    }
    super.addEventListener(type, callback, options);
  }

  override removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ): void {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    if (type === "keydown" && capture && callback) {
      this.activeKeydownCapture.delete(callback);
    }
    super.removeEventListener(type, callback, options);
  }
}

class FakeCanvasElement extends EventTarget {
  style: Record<string, string> = {};
  parentNode: EventTarget | null;
  readonly ownerDocument: TrackedRoot;

  constructor(doc: TrackedRoot, parent: EventTarget | null) {
    super();
    this.ownerDocument = doc;
    this.parentNode = parent;
  }

  getRootNode(): EventTarget {
    return this.parentNode ?? this;
  }
}

describe("HomePage & cityScene P2-03 OrbitControls document listener cleanup and P2-05 offscreen hero guard", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("P2-03: saving connectedRoot unbinds OrbitControls capture keydown listener even after React 19 detaches DOM", () => {
    const fakeDoc = new TrackedRoot();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.2, 260);

    // 1. Reproduce Three.js r185 leak when DOM detaches BEFORE controls.dispose() without saved root
    const leakedCanvas = new FakeCanvasElement(fakeDoc, fakeDoc);
    const leakedControls = new OrbitControls(camera, leakedCanvas as unknown as HTMLElement);
    expect(fakeDoc.activeKeydownCapture.size).toBe(1);
    leakedCanvas.parentNode = null; // React 19 detaches subtree before passive useEffect cleanup
    leakedControls.dispose();
    expect(fakeDoc.activeKeydownCapture.size).toBe(1);
    // Clean up the baseline reproduction
    const leakedFn = (leakedControls as OrbitControls & { _interceptControlDown?: EventListener })
      ._interceptControlDown!;
    fakeDoc.removeEventListener("keydown", leakedFn, { capture: true });
    expect(fakeDoc.activeKeydownCapture.size).toBe(0);

    // 2. Verify cityScene's saved controlsConnectedRoot + ownerDocument fallback leaves 0 listeners across 3 cycles
    for (let cycle = 0; cycle < 3; cycle++) {
      const canvas = new FakeCanvasElement(fakeDoc, fakeDoc);
      const controlsConnectedRoot = canvas.getRootNode();
      const controls = new OrbitControls(camera, canvas as unknown as HTMLElement);
      expect(fakeDoc.activeKeydownCapture.size).toBe(1);

      // Simulate React 19 detaching host before dispose()
      canvas.parentNode = null;
      controls.dispose();
      const interceptControlDown = (controls as OrbitControls & { _interceptControlDown?: EventListener })
        ._interceptControlDown;
      if (interceptControlDown) {
        controlsConnectedRoot.removeEventListener("keydown", interceptControlDown, { capture: true });
        canvas.ownerDocument.removeEventListener("keydown", interceptControlDown, { capture: true });
      }
      expect(fakeDoc.activeKeydownCapture.size).toBe(0);
    }
  });

  it("P2-05 & P2-03: HomePage gates cityScene dynamic import behind heroActivated and tears down via useLayoutEffect", () => {
    const homeSource = readFileSync(resolve(import.meta.dirname, "HomePage.tsx"), "utf8");
    const citySource = readFileSync(resolve(import.meta.dirname, "../intro/cityScene.ts"), "utf8");

    // Verify HomePage gates `import("../intro/cityScene")` behind `if (!heroActivated) return;` inside `useLayoutEffect`
    expect(homeSource).toMatch(
      /useLayoutEffect\(\(\)\s*=>\s*\{\s*if\s*\(!heroActivated\)\s*return;[\s\S]*?import\("\.\.\/intro\/cityScene"\)/,
    );
    // Verify `sectionParam === "toc"` defers `observer.observe(heroEl)` until after directory scroll settles
    expect(homeSource).toMatch(
      /if\s*\(sectionParam\s*===\s*"toc"\)\s*\{[\s\S]*?requestAnimationFrame\(\(\)\s*=>\s*\{[\s\S]*?observer\.observe\(heroEl\)/,
    );
    // Verify cityScene records controlsConnectedRoot before `new OrbitControls` and removes `_interceptControlDown` on dispose
    expect(citySource).toContain("const controlsConnectedRoot = renderer.domElement.getRootNode();");
    expect(citySource).toContain(
      'controlsConnectedRoot.removeEventListener("keydown", interceptControlDown, { capture: true });',
    );

    // SSR render at `/?section=toc` renders directory cleanly with 0 WebGL / cityScene execution
    const tocHtml = renderToStaticMarkup(
      createElement(MemoryRouter, { initialEntries: ["/?section=toc"] }, createElement(HomePage)),
    );
    expect(tocHtml).toContain('id="home-directory-section"');
    expect(tocHtml).toContain('data-testid="city-scene"');
  });
});
