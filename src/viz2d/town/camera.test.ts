import { describe, expect, it } from "vitest";
import { actCenterpieceChapter } from "../../content/town/course";
import { ACT_ENCLAVES } from "../../sim/town/enclaves";
import { parkViews, point, sin } from "../../sim/town/world";
import { Camera } from "./camera";
import { instrument } from "./probe";

const enclave = {
  center: point(-33, -26 * sin),
  bounds: [-38.8, -32.8, -27.2, -20] as const,
  elevation: 0,
};

describe("画卷与 3D 舞台共用广场取景比例", () => {
  it.each([
    [2560, 1384],
    [1707, 923],
    [960, 500],
  ])("%i×%i 展开画卷只平移，主体保持可见，收起回到原位", (w, h) => {
    const camera = new Camera();
    camera.resize(w, h);
    camera.setSafeInsets({ bottom: 112 });
    camera.frameEnclave(enclave);
    camera.finish();
    const compact = camera.view;

    const film = { bottom: 458, fitBottom: 112 };
    expect(camera.setSafeInsets(film)).toBe(true);
    expect(camera.target.z).toBe(compact.z);
    expect(camera.view).toEqual(compact);
    camera.finish();
    const expanded = camera.view;
    expect(expanded.y).toBeGreaterThan(compact.y);
    const subjectY = (enclave.center.y - expanded.y) * expanded.z;
    expect(subjectY).toBeGreaterThan(0);
    expect(subjectY).toBeLessThan(h - film.bottom);
    expect(camera.setSafeInsets(film)).toBe(false);
    expect(camera.frameEnclave(enclave)).toBe(false);

    camera.setSafeInsets({ bottom: 112 });
    camera.finish();
    expect(camera.view).toEqual(compact);
  });

  it("仅改变 fitBottom 也会重新取景，显式 0 和省略时不同", () => {
    const camera = new Camera();
    camera.resize(1280, 800);
    camera.setSafeInsets({ bottom: 458 });
    camera.frameEnclave(enclave);
    const fitted = camera.target.z;
    expect(camera.setSafeInsets({ bottom: 458, fitBottom: 0 })).toBe(true);
    expect(camera.target.z).toBeGreaterThan(fitted);
    expect(camera.setSafeInsets({ bottom: 458 })).toBe(true);
    expect(camera.target.z).toBe(fitted);
  });

  it("广场原已完整入镜时，画卷开合保留就近取景的缩放", () => {
    const camera = new Camera();
    camera.resize(1280, 800);
    camera.setSafeInsets({ bottom: 112 });
    camera.select("neighborhood", enclave.center);
    camera.finish();
    expect(camera.frameEnclave(enclave)).toBe(false);
    const original = camera.view;
    camera.setSafeInsets({ bottom: 458, fitBottom: 112 });
    expect(camera.target.z).toBe(original.z);
    camera.setSafeInsets({ bottom: 112 });
    expect(camera.target.z).toBe(original.z);
  });

  it("真实八幕在矮窗口 (1280×600 / 1440×550) 展开画卷时主装置保持在可见带内，且 1024×960 开合往返零漂移", () => {
    for (const [w, h, bottom] of [
      [1280, 600, 424],
      [1440, 550, 390],
      [1024, 960, 440],
    ] as const) {
      for (const enc of ACT_ENCLAVES) {
        const ch = actCenterpieceChapter(enc.act);
        const subject = parkViews[ch] ?? instrument(ch);
        const [x0, z0, x1, z1] = enc.plazaBounds;
        const target = {
          center: enc.cameraFocusPoint,
          subject,
          spanX: x1 - x0,
          spanZ: z1 - z0,
          bounds: enc.plazaBounds,
          elevation: enc.elevation,
        };
        const camera = new Camera();
        camera.resize(w, h);
        camera.setSafeInsets({ bottom: 108 });
        camera.frameEnclave(target);
        camera.finish();
        const before = camera.view;

        camera.setSafeInsets({ bottom, fitBottom: 108 });
        camera.finish();
        const open = camera.view;
        expect(open.z).toBeCloseTo(before.z, 6);
        const subjectScreenY = (subject.y - open.y) * open.z;
        expect(subjectScreenY).toBeGreaterThanOrEqual(16);
        expect(subjectScreenY).toBeLessThan(h - bottom);

        camera.setSafeInsets({ bottom: 108 });
        camera.finish();
        expect(camera.view.x).toBeCloseTo(before.x, 6);
        expect(camera.view.y).toBeCloseTo(before.y, 6);
        expect(camera.view.z).toBeCloseTo(before.z, 6);
      }
    }
  });
});
