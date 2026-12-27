/// <reference lib="dom" />
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "@playwright/test";
import { GUILD_PAVILIONS } from "../../src/sim/town/pavilions";
import { WAYPOINTS } from "../../src/sim/town/waypoints";
import { cos, height, sin, UNIT } from "../../src/sim/town/world";
import { Camera } from "../../src/viz2d/town/camera";

const OUTPUT_PATH = "src/content/town/world-map-v2.webp";
const WIDTH = 1600;
const HEIGHT = 900;
const TARGET_MIN_BYTES = 145_000;
const TARGET_MAX_BYTES = 235_000;
const HARD_MAX_BYTES = 238_000;

async function isReachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function resolveBaseUrl(): Promise<{ baseUrl: string; server: ChildProcess | null }> {
  if (process.env.TOWN_MAP_URL) {
    return { baseUrl: process.env.TOWN_MAP_URL.replace(/#.*$/, ""), server: null };
  }
  for (const port of [5174, 5173, 4173]) {
    const candidate = `http://127.0.0.1:${port}/`;
    if (await isReachable(candidate)) return { baseUrl: candidate, server: null };
  }
  const port = 4179;
  const server = spawn(
    "pnpm",
    ["exec", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      stdio: "ignore",
      shell: process.platform === "win32",
      env: { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: "true" },
    },
  );
  const candidate = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await isReachable(candidate)) return { baseUrl: candidate, server };
    await new Promise((r) => setTimeout(r, 400));
  }
  server.kill();
  throw new Error(`Timed out waiting for temporary Vite server at ${candidate}`);
}

const cam = new Camera();
cam.resize(WIDTH, HEIGHT);
cam.select("overview");
cam.finish();
const overviewView = cam.view;
const spanX = WIDTH / (overviewView.z * UNIT);
const spanY = HEIGHT / (overviewView.z * UNIT);

const { baseUrl, server } = await resolveBaseUrl();
const browser = await chromium.launch({
  channel: "chromium",
  args: ["--enable-gpu", "--enable-unsafe-swiftshader"],
});

try {
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    sessionStorage.setItem("infra-lab-gpu-tier", "L0");
  });
  const targetUrl = `${baseUrl}?bake=${Date.now()}#/journey?free=1`;
  await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="pixel-journey-host"][data-ready="true"]', { timeout: 45_000 });
  await page.waitForSelector('.town-world canvas[data-backend="webgl2"]', { timeout: 45_000 });
  const activeGpuTier = await page.evaluate(() => sessionStorage.getItem("infra-lab-gpu-tier"));
  if (activeGpuTier !== "L0") {
    throw new Error(
      `Expected infra-lab-gpu-tier === "L0" for full-canopy bake, got ${String(activeGpuTier)}`,
    );
  }

  // Strip ALL DOM overlays, minimap, HUDs & site header so the 3D WebGL2 overview fills exact 1600x900 1:1.
  await page.addStyleTag({
    content: `
      .reader-header,
      .town > :not(.town-viewport),
      .town-viewport > :not(.town-field),
      .town-field > :not(.town-world) { display: none !important; }
      .town, .town-viewport, .town-field, .town-world {
        position: fixed !important;
        inset: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        margin: 0 !important;
        padding: 0 !important;
      }
    `,
  });
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.waitForTimeout(400);
  await page.keyboard.press("1");
  await page.waitForTimeout(800);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const canvasBox = await page.locator('.town-world canvas[data-backend="webgl2"]').boundingBox();
  if (!canvasBox || Math.round(canvasBox.width) !== WIDTH || Math.round(canvasBox.height) !== HEIGHT) {
    throw new Error(`Unexpected WebGL2 canvas size: ${JSON.stringify(canvasBox)}`);
  }

  const rawPng = await page.locator('.town-world canvas[data-backend="webgl2"]').screenshot({
    animations: "disabled",
  });
  const rawUrl = `data:image/png;base64,${rawPng.toString("base64")}`;

  // Apply warm vintage parchment-atlas finish & subtle cartographic frame with zero geometric warp.
  await page.addScriptTag({ content: "globalThis.__name = fn => fn" });
  const encoded = await page.evaluate(
    async ({ url, width, height, minBytes, maxBytes }) => {
      const img = new Image();
      img.src = url;
      await img.decode();

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const g = canvas.getContext("2d", { alpha: false })!;
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, width, height);

      // Gentle warm parchment sepia-sunlit glaze (preserves 1:1 pixel coordinates)
      g.globalCompositeOperation = "soft-light";
      g.fillStyle = "rgba(255, 232, 186, 0.24)";
      g.fillRect(0, 0, width, height);

      // Soft warm cartography edge vignette
      g.globalCompositeOperation = "source-over";
      const vig = g.createRadialGradient(
        width * 0.5,
        height * 0.5,
        height * 0.34,
        width * 0.5,
        height * 0.5,
        width * 0.62,
      );
      vig.addColorStop(0, "rgba(44, 28, 16, 0)");
      vig.addColorStop(1, "rgba(44, 28, 16, 0.26)");
      g.fillStyle = vig;
      g.fillRect(0, 0, width, height);

      // Crisp antique walnut + brass inner border frame
      g.strokeStyle = "rgba(74, 48, 28, 0.68)";
      g.lineWidth = 8;
      g.strokeRect(4, 4, width - 8, height - 8);
      g.strokeStyle = "rgba(218, 178, 108, 0.72)";
      g.lineWidth = 2;
      g.strokeRect(12, 12, width - 24, height - 24);

      const byteLen = (b64: string) => Math.floor((b64.length * 3) / 4);
      let lo = 0.4;
      let hi = 0.94;
      let bestB64 = "";
      let bestQ = 0.72;
      let bestDiff = Infinity;
      const midTarget = (minBytes + maxBytes) / 2;

      for (let step = 0; step < 11; step++) {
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
        else if (size > midTarget) hi = q;
        else lo = q;
      }

      const check = new Image();
      check.src = `data:image/webp;base64,${bestB64}`;
      await check.decode();
      if (check.naturalWidth !== width || check.naturalHeight !== height) {
        throw new Error(`WebP round-trip mismatch: ${check.naturalWidth}x${check.naturalHeight}`);
      }
      return { base64: bestB64, quality: bestQ };
    },
    {
      url: rawUrl,
      width: WIDTH,
      height: HEIGHT,
      minBytes: TARGET_MIN_BYTES,
      maxBytes: TARGET_MAX_BYTES,
    },
  );

  const outBuf = Buffer.from(encoded.base64, "base64");
  if (outBuf.length > HARD_MAX_BYTES) {
    throw new Error(`Baked world-map-v2.webp exceeds ${HARD_MAX_BYTES} bytes: ${outBuf.length}`);
  }
  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, outBuf);

  console.log(
    `Baked 1:1 live 3D world map -> ${OUTPUT_PATH} (${WIDTH}x${HEIGHT}, q=${encoded.quality}, ${(outBuf.length / 1024).toFixed(1)} KB)`,
  );
  console.log(
    `Calibration (1:1 overview): spanX=${spanX.toFixed(4)}m, spanY=${spanY.toFixed(4)}m -> u = 0.5 + x / ${spanX.toFixed(4)}, v = 0.5 + (z * ${sin.toFixed(6)} - y * ${cos.toFixed(6)}) / ${spanY.toFixed(4)}`,
  );
  const uv = (x: number, z: number) => {
    const y = height(x, z);
    const u = 0.5 + x / spanX;
    const v = 0.5 + (z * sin - y * cos) / spanY;
    return `(${u.toFixed(4)}, ${v.toFixed(4)})`;
  };
  console.log("Guild Pavilions UV:", GUILD_PAVILIONS.map((p) => `${p.id}=${uv(p.x, p.z)}`).join(" "));
  console.log("Waypoints UV:", WAYPOINTS.map((w) => `${w.id}=${uv(w.x, w.z)}`).join(" "));
} finally {
  await browser.close();
  server?.kill();
}
