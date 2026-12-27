import { describe, expect, it, vi } from "vitest";
import { type ArtSource, palette, reliefFromPixels } from "./atlas";

function referenceReliefBytes(src: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const p = new Uint8ClampedArray(src);
  const lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = (p[4 * i]! + p[4 * i + 1]! * 2 + p[4 * i + 2]!) / 1020;
  const step = w >= 128 && h >= 128 ? 2 : 1;
  const at = (x: number, y: number) => lum[((x + w) % w) + ((y + h) % h) * w]!;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (x + w * y),
        a = at(x - step, y) - at(x + step, y),
        b = at(x, y + step) - at(x, y - step);
      const n = 1 / Math.hypot(a, b, 0.36);
      p[i] = 127.5 * (1 + a * n);
      p[i + 1] = 127.5 * (1 + b * n);
      p[i + 2] = 127.5 * (1 + 0.36 * n);
      const local = 0.25 * (at(x + step, y) + at(x - step, y) + at(x, y + step) + at(x, y - step));
      p[i + 3] = 17 * Math.round(15 * Math.max(0.18, Math.min(1, 0.94 + 1.95 * (at(x, y) - local))));
    }
  return new Uint8Array(p.buffer);
}

describe("atlas.ts single-pass tile quantization & relief caching", () => {
  it("reliefFromPixels matches the reference in-place Uint8ClampedArray output bit-for-bit", () => {
    const w = 16;
    const h = 12;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      src[4 * i] = (i * 37 + 19) & 255;
      src[4 * i + 1] = (i * 73 + 53) & 255;
      src[4 * i + 2] = (i * 113 + 97) & 255;
      src[4 * i + 3] = 255;
    }
    const expected = referenceReliefBytes(src, w, h);
    const tex = reliefFromPixels(src, w, h);
    const actual = tex.image.data as Uint8Array;
    expect(actual.length).toBe(expected.length);
    expect(Array.from(actual)).toEqual(Array.from(expected));
    tex.dispose();
  });

  it("quantizes and samples each wrapped material tile once across albedo + relief in either order", () => {
    let drawImageCalls = 0;
    let getImageDataCalls = 0;
    let putImageDataCalls = 0;

    const origDocument = globalThis.document;
    const fakeCreate = vi.fn(() => {
      let buf = new Uint8ClampedArray(0);
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          canvas,
          drawImage: () => {
            drawImageCalls++;
            buf = new Uint8ClampedArray(canvas.width * canvas.height * 4);
            for (let i = 0; i < buf.length; i += 4) {
              buf[i] = (i * 13) & 255;
              buf[i + 1] = (i * 29) & 255;
              buf[i + 2] = (i * 47) & 255;
              buf[i + 3] = 255;
            }
          },
          getImageData: () => {
            getImageDataCalls++;
            return { data: new Uint8ClampedArray(buf), width: canvas.width, height: canvas.height };
          },
          putImageData: (img: { data: Uint8ClampedArray }) => {
            putImageDataCalls++;
            buf = new Uint8ClampedArray(img.data);
          },
        }),
      };
      return canvas;
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { createElement: fakeCreate },
    });

    try {
      const dummyImg = {} as HTMLImageElement;
      const art: ArtSource = {
        surfaces: dummyImg,
        foliage: dummyImg,
        ground: dummyImg,
        companions: dummyImg,
        tech: dummyImg,
        workshops: dummyImg,
      };
      const pal = palette(art);

      // Order 1: albedo first, then relief -> 1 drawImage, 1 getImageData, 1 putImageData total!
      const cedarAlbedo = pal.get("cedar", false);
      const cedarRelief = pal.get("cedar", true);
      expect(cedarAlbedo).not.toBe(cedarRelief);
      expect(drawImageCalls).toBe(1);
      expect(getImageDataCalls).toBe(1);
      expect(putImageDataCalls).toBe(1);

      // Order 2: relief first, then albedo -> still 1 drawImage, 1 getImageData, 1 putImageData!
      const stoneRelief = pal.get("stone", true);
      const stoneAlbedo = pal.get("stone", false);
      expect(stoneAlbedo).not.toBe(stoneRelief);
      expect(drawImageCalls).toBe(2);
      expect(getImageDataCalls).toBe(2);
      expect(putImageDataCalls).toBe(2);

      // Repeat lookups hit texture cache with 0 work
      expect(pal.get("cedar", false)).toBe(cedarAlbedo);
      expect(pal.get("cedar", true)).toBe(cedarRelief);
      expect(drawImageCalls).toBe(2);
      expect(getImageDataCalls).toBe(2);

      pal.dispose();
    } finally {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: origDocument,
      });
    }
  });
});
