/**
 * Deterministic README showcase media generator (Playwright preview + FFmpeg libwebp/libwebp_anim).
 *
 * Usage (after `pnpm build`):
 *   pnpm exec tsx scripts/capture-readme-media.ts [--stills-only] [--anim-only] [--port 4179] [--out-dir docs/assets]
 *
 * Set `FFMPEG_BIN` when a full FFmpeg build with `libwebp` + `libwebp_anim` encoders is installed
 * outside default `PATH`.
 *
 * Outputs 6 crisp 1440x900 `.webp` stills + 2 bounded (`<=650 KB`) 960x540 animated `.webp` loops
 * directly against built `dist/` static preview without mutating any repository source code.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { preview } from "vite";

interface CliOpts {
  readonly port: number;
  readonly outDir: string;
  readonly stillsOnly: boolean;
  readonly animOnly: boolean;
  readonly baseUrl: string | null;
}

const MAX_ANIM_BYTES = 650 * 1024;
const STILL_VIEWPORT = { width: 1440, height: 900 } as const;
const ANIM_VIEWPORT = { width: 1600, height: 900 } as const;

function parseArgs(argv: readonly string[]): CliOpts {
  let port = 4179;
  let outDir = "docs/assets";
  let stillsOnly = false;
  let animOnly = false;
  let baseUrl: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--stills-only") stillsOnly = true;
    else if (arg === "--anim-only") animOnly = true;
    else if (arg === "--port" && argv[i + 1]) port = Number(argv[++i]);
    else if (arg === "--out-dir" && argv[i + 1]) outDir = argv[++i]!;
    else if (arg === "--base-url" && argv[i + 1]) baseUrl = argv[++i]!;
  }
  return { port, outDir, stillsOnly, animOnly, baseUrl };
}

const FFMPEG_BIN = process.env.FFMPEG_BIN?.trim() || "ffmpeg";

function assertFfmpegAvailable(): void {
  const res = spawnSync(FFMPEG_BIN, ["-hide_banner", "-encoders"], { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(
      `Failed to execute FFmpeg (${FFMPEG_BIN}). Install FFmpeg with libwebp/libwebp_anim or set FFMPEG_BIN=<path>.`,
    );
  }
  const encoders = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
  const hasLibwebp = /\blibwebp\b/.test(encoders);
  const hasLibwebpAnim = /\blibwebp_anim\b/.test(encoders);
  if (!hasLibwebp || !hasLibwebpAnim) {
    throw new Error(
      `FFmpeg (${FFMPEG_BIN}) is missing required WebP encoders (libwebp=${hasLibwebp}, libwebp_anim=${hasLibwebpAnim}). Set FFMPEG_BIN=<path-to-full-ffmpeg>.`,
    );
  }
}

function runFfmpeg(args: readonly string[]): void {
  const res = spawnSync(FFMPEG_BIN, ["-y", "-loglevel", "error", ...args], { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`ffmpeg (${FFMPEG_BIN}) failed (${res.status}): ${res.stderr}`);
  }
}

function encodeStillWebp(pngPath: string, webpPath: string): number {
  runFfmpeg(["-i", pngPath, "-c:v", "libwebp", "-quality", "86", "-compression_level", "6", webpPath]);
  return statSync(webpPath).size;
}

function encodeBoundedAnimWebp(
  webmPath: string,
  webpPath: string,
  trimStartSec = 0,
): { size: number; quality: number } {
  const qualityLadder = [74, 64, 54, 44, 36];
  const trimArgs = trimStartSec > 0.05 ? ["-ss", trimStartSec.toFixed(2)] : [];
  for (const q of qualityLadder) {
    runFfmpeg([
      ...trimArgs,
      "-i",
      webmPath,
      "-vf",
      "fps=12,scale=960:540:flags=lanczos",
      "-c:v",
      "libwebp_anim",
      "-loop",
      "0",
      "-lossless",
      "0",
      "-q:v",
      String(q),
      "-compression_level",
      "6",
      "-preset",
      "drawing",
      webpPath,
    ]);
    const size = statSync(webpPath).size;
    if (size <= MAX_ANIM_BYTES) return { size, quality: q };
  }
  const finalSize = statSync(webpPath).size;
  throw new Error(
    `Animated WebP ${webpPath} exceeded ${MAX_ANIM_BYTES} bytes (${finalSize} bytes) even at lowest quality.`,
  );
}

async function startPreviewServer(port: number): Promise<{ url: string; stop: () => Promise<void> }> {
  if (!existsSync(resolve("dist/index.html"))) {
    throw new Error("Missing built dist/index.html — run `pnpm build` before capturing README media.");
  }
  const server = await preview({
    preview: {
      host: "127.0.0.1",
      port,
      strictPort: true,
    },
  });
  const url = server.resolvedUrls?.local[0]?.replace(/\/$/, "") ?? `http://127.0.0.1:${port}`;
  return {
    url,
    stop: async () => {
      await server.close();
    },
  };
}

async function waitFontsAndPaint(page: Page): Promise<void> {
  await page.evaluate(() =>
    document.fonts.ready.then(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    ),
  );
}

async function captureStills(baseUrl: string, outDir: string, tempDir: string): Promise<void> {
  const browser = await chromium.launch({ args: ["--proxy-bypass-list=<-loopback>"] });
  try {
    const context = await browser.newContext({ viewport: STILL_VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();

    const shoot = async (name: string, setup: () => Promise<void>) => {
      await setup();
      await waitFontsAndPaint(page);
      const rawPng = join(tempDir, `${name}.png`);
      const outWebp = join(outDir, `${name}.webp`);
      await page.screenshot({ path: rawPng, animations: "disabled" });
      const bytes = encodeStillWebp(rawPng, outWebp);
      console.log(`[still] ${name}.webp -> ${(bytes / 1024).toFixed(1)} KB`);
    };

    await shoot("preview-cover", async () => {
      await page.goto(`${baseUrl}/#/home`);
      await page.locator('[data-testid="city-scene"][data-scene-ready="true"]').waitFor({ timeout: 30_000 });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
    });

    await shoot("preview-reader", async () => {
      await page.goto(`${baseUrl}/#/wiki/kv-cache-memory-profiling`);
      await page.getByTestId("wiki-body").waitFor({ timeout: 20_000 });
      await page.waitForTimeout(400);
    });

    await shoot("preview-galaxy", async () => {
      await page.goto(`${baseUrl}/#/wiki?view=graph`);
      await page.getByTestId("wiki-constellation-stage").locator("svg").first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(500);
    });

    await shoot("preview-journey", async () => {
      await page.goto(`${baseUrl}/#/journey`);
      await page
        .locator('[data-testid="pixel-journey-host"][data-ready="true"]')
        .waitFor({ timeout: 45_000 });
      await page.waitForTimeout(600);
    });

    await shoot("preview-model", async () => {
      await page.goto(`${baseUrl}/#/model?catalog=1&id=qwen3-30b-a3b`);
      await page.locator(".mx-workspace").first().waitFor({ timeout: 25_000 });
      await page.waitForTimeout(400);
    });

    await shoot("preview-workbench", async () => {
      await page.goto(`${baseUrl}/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1`);
      await page.getByTestId("wb2-deployment").waitFor({ timeout: 25_000 });
      await page.waitForTimeout(500);
    });

    await context.close();
  } finally {
    await browser.close();
  }
}

async function captureAnimations(baseUrl: string, outDir: string, tempDir: string): Promise<void> {
  const browser = await chromium.launch({ args: ["--proxy-bypass-list=<-loopback>"] });
  try {
    const recordClip = async (name: string, run: (page: Page, markReady: () => void) => Promise<void>) => {
      const videoDir = join(tempDir, `vid-${name}`);
      mkdirSync(videoDir, { recursive: true });
      const context = await browser.newContext({
        viewport: ANIM_VIEWPORT,
        deviceScaleFactor: 1,
        recordVideo: { dir: videoDir, size: ANIM_VIEWPORT },
      });
      const recordStartMs = Date.now();
      let trimStartSec = 0;
      const markReady = () => {
        if (trimStartSec === 0) {
          trimStartSec = Math.max(0, (Date.now() - recordStartMs) / 1000 + 0.15);
        }
      };
      const page = await context.newPage();
      await run(page, markReady);
      const video = page.video();
      await page.close();
      const webmPath = await video!.path();
      await context.close();
      const outWebp = join(outDir, `${name}.webp`);
      const { size, quality } = encodeBoundedAnimWebp(webmPath, outWebp, trimStartSec);
      console.log(
        `[anim]  ${name}.webp -> ${(size / 1024).toFixed(1)} KB (q=${quality}, trim=${trimStartSec.toFixed(2)}s)`,
      );
    };

    await recordClip("demo-workbench", async (page, markReady) => {
      await page.goto(`${baseUrl}/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1`);
      await page.getByTestId("wb2-deployment").waitFor({ timeout: 25_000 });
      await waitFontsAndPaint(page);
      await page.waitForTimeout(350);
      markReady();
      await page.waitForTimeout(1800);
      await page.getByTestId("wb25-tab-live").click();
      await page.locator('[data-testid="tools-workbench"][data-stage="live"]').waitFor({ timeout: 20_000 });
      await page.getByTestId("wb2-runtime").waitFor({ state: "visible", timeout: 20_000 });
      await page.waitForTimeout(3400);
    });

    // Resolve a real ?deploy=...&level=2&rank=0 URL from Workbench's 3D hardware handoff link
    // so Level 2 renders actual Rank 0 shard placement before drilling into Level 4 AI Core.
    const resolveDeployedHardwareUrl = async (): Promise<string> => {
      const ctx = await browser.newContext({ viewport: ANIM_VIEWPORT, deviceScaleFactor: 1 });
      try {
        const helperPage = await ctx.newPage();
        await helperPage.goto(
          `${baseUrl}/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1`,
        );
        await helperPage.getByTestId("wb2-deployment").waitFor({ timeout: 25_000 });
        const hwLink = helperPage.getByTestId("wb2-open-3d-hardware");
        await hwLink.waitFor({ state: "visible", timeout: 15_000 });
        const href = await hwLink.getAttribute("href");
        if (!href) throw new Error("wb2-open-3d-hardware link has no href.");
        const qIdx = href.indexOf("?");
        const rawQuery = qIdx >= 0 ? href.slice(qIdx + 1) : "";
        const params = new URLSearchParams(rawQuery);
        params.set("level", "2");
        if (!params.has("rank")) params.set("rank", "0");
        return `${baseUrl}/#/hardware?${params.toString()}`;
      } finally {
        await ctx.close();
      }
    };
    const deployedHardwareUrl = await resolveDeployedHardwareUrl();

    await recordClip("demo-hardware", async (page, markReady) => {
      await page.goto(deployedHardwareUrl);
      const frame = page.locator('.experience-frame[data-ready="true"]');
      await frame.waitFor({ timeout: 30_000 });
      await frame.locator("#loading").waitFor({ state: "hidden", timeout: 30_000 });
      await waitFontsAndPaint(page);
      await page.waitForTimeout(450);
      markReady();
      await page.waitForTimeout(1400);
      await frame.locator("#spread").press("End");
      await page.waitForTimeout(1800);
      await frame.locator('[data-level="4"]').click();
      await page.waitForTimeout(2400);
    });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  assertFfmpegAvailable();
  const outDir = resolve(opts.outDir);
  mkdirSync(outDir, { recursive: true });
  const tempDir = mkdtempSync(join(tmpdir(), "infra-lab-media-"));
  const server = opts.baseUrl ? null : await startPreviewServer(opts.port);
  const baseUrl = opts.baseUrl ?? server!.url;

  try {
    if (!opts.animOnly) await captureStills(baseUrl, outDir, tempDir);
    if (!opts.stillsOnly) await captureAnimations(baseUrl, outDir, tempDir);
  } finally {
    if (server) await server.stop();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

void main();
