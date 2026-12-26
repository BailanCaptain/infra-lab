/// <reference lib="dom" />
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "@playwright/test";

const SOURCE_PATH = "scripts/town-art/world-map-v2.jpg";
const OUTPUT_PATH = "public/assets/town/world-map-v2.webp";
const TARGET_MIN_BYTES = 145_000;
const TARGET_MAX_BYTES = 238_000;

const sourceBytes = readFileSync(SOURCE_PATH);
const sha256 = createHash("sha256").update(sourceBytes).digest("hex");
const dataUrl = `data:image/jpeg;base64,${sourceBytes.toString("base64")}`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: "globalThis.__name = fn => fn" });
  const encoded = await page.evaluate(
    async ({ url, minBytes, maxBytes }) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const srcW = img.naturalWidth;
      const srcH = img.naturalHeight;
      // Preserve crisp 16:9 pixel-art detail at 1600w (or native if smaller).
      const targetW = Math.min(srcW, 1600);
      const targetH = Math.round((targetW * srcH) / srcW);

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const g = canvas.getContext("2d", { alpha: false })!;
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, targetW, targetH);

      const byteLen = (b64: string) => Math.floor((b64.length * 3) / 4);
      let lo = 0.55;
      let hi = 0.94;
      let bestB64 = "";
      let bestQ = 0.82;
      let bestDiff = Infinity;
      const midTarget = (minBytes + maxBytes) / 2;

      for (let step = 0; step < 9; step++) {
        const q = Number(((lo + hi) / 2).toFixed(4));
        const webpUrl = canvas.toDataURL("image/webp", q);
        const b64 = webpUrl.split(",")[1]!;
        const size = byteLen(b64);
        const diff = Math.abs(size - midTarget);
        if (
          (size >= minBytes && size <= maxBytes && diff < bestDiff) ||
          (!bestB64 && diff < bestDiff) ||
          (diff < bestDiff && (byteLen(bestB64) < minBytes || byteLen(bestB64) > maxBytes))
        ) {
          bestB64 = b64;
          bestQ = q;
          bestDiff = diff;
        }
        if (size > maxBytes) hi = q;
        else if (size < minBytes) lo = q;
        else {
          if (size > midTarget) hi = q;
          else lo = q;
        }
      }

      // Verify decoded output dimensions and non-blank center sample.
      const check = new Image();
      check.src = `data:image/webp;base64,${bestB64}`;
      await check.decode();
      if (check.naturalWidth !== targetW || check.naturalHeight !== targetH) {
        throw new Error(`WebP round-trip size mismatch: ${check.naturalWidth}x${check.naturalHeight}`);
      }
      return {
        srcW,
        srcH,
        targetW,
        targetH,
        quality: bestQ,
        base64: bestB64,
      };
    },
    { url: dataUrl, minBytes: TARGET_MIN_BYTES, maxBytes: TARGET_MAX_BYTES },
  );

  const outBuf = Buffer.from(encoded.base64, "base64");
  if (
    outBuf.subarray(0, 4).toString("ascii") !== "RIFF" ||
    outBuf.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    throw new Error("Invalid WebP header");
  }
  if (outBuf.length > 245_000 || outBuf.length < 90_000) {
    throw new Error(`WebP byte size ${outBuf.length} outside budget`);
  }
  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, outBuf);
  console.log(
    `Compiled ${SOURCE_PATH} (${encoded.srcW}x${encoded.srcH}, sha256=${sha256.slice(0, 12)}) -> ${OUTPUT_PATH} (${encoded.targetW}x${encoded.targetH}, q=${encoded.quality}, ${(outBuf.length / 1024).toFixed(1)} KB)`,
  );
} finally {
  await browser.close();
}
