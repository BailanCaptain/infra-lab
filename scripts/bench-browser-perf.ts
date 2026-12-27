/**
 * Full-site Chromium + Chrome DevTools Protocol (CDP) Performance Benchmark Suite.
 * Measures real production `dist/` builds served via `vite preview`:
 * - Network transfer KB (encoded & decoded, split by JS/CSS/Font/3D/Other + leak flags)
 * - FCP, LCP, Long Tasks (>50ms count, max ms, TBT)
 * - P95 Frame Time during active user interaction
 * - JS Heap Used (MB) across 20 SPA route transitions (with CDP GC before each reading)
 *
 * Usage:
 *   npx tsx scripts/bench-browser-perf.ts [--port=4187] [--out=path/to/report.json] [--label=before]
 */
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { type Browser, type CDPSession, chromium, type Page } from "@playwright/test";

export interface RoutePerfResult {
  readonly route: string;
  readonly label: string;
  readonly requests: number;
  readonly transferKB: number;
  readonly decodedKB: number;
  readonly jsKB: number;
  readonly cssKB: number;
  readonly fontKB: number;
  readonly media3dKB: number;
  readonly downloadedAssets: readonly string[];
  readonly flags: {
    readonly loadedZodTypes: boolean;
    readonly loadedMarkdownKatexJs: boolean;
    readonly loadedSimWorker: boolean;
    readonly loadedSweepWorker: boolean;
    readonly loadedUnifiedWorker: boolean;
  };
  readonly fcpMs: number | null;
  readonly lcpMs: number | null;
  readonly longTaskCount: number;
  readonly longTaskMaxMs: number;
  readonly tbtMs: number;
  readonly p95FrameMs: number;
  readonly frameSamples: number;
  readonly pageErrors: readonly string[];
}

export interface HeapTransitionResult {
  readonly transitions: number;
  readonly initialHeapMB: number;
  readonly midHeapMB: number;
  readonly finalHeapMB: number;
  readonly deltaMB: number;
  readonly samples: readonly { readonly step: number; readonly route: string; readonly heapMB: number }[];
}

export interface BrowserPerfReport {
  readonly label: string;
  readonly timestamp: string;
  readonly distSummary: {
    readonly indexCssKB: number;
    readonly indexPreloads: readonly string[];
    readonly totalJsKB: number;
    readonly totalWoff2Count: number;
    readonly largestChunks: readonly { readonly name: string; readonly kb: number }[];
  };
  readonly routes: readonly RoutePerfResult[];
  readonly heap20Transitions: HeapTransitionResult;
}

const ROUTES: readonly { readonly route: string; readonly label: string; readonly readySelector: string }[] =
  [
    { route: "/", label: "Home (/)", readySelector: '[data-testid="wiki-start-link"]' },
    { route: "/#/wiki", label: "Wiki TOC (/#/wiki)", readySelector: '[data-testid="knowledge-topics"]' },
    {
      route: "/#/wiki/attention-qkv",
      label: "Wiki Article (attention-qkv)",
      readySelector: '[data-testid="wiki-body"]',
    },
    {
      route: "/#/wiki/collective-communication",
      label: "Wiki Article (collective-communication)",
      readySelector: '[data-testid="wiki-body"]',
    },
    {
      route: "/#/wiki?view=graph",
      label: "Wiki Causal Graph",
      readySelector: ".wiki-shell, .constellation-stage, canvas",
    },
    { route: "/#/tools", label: "Workbench Act 01 (/#/tools)", readySelector: "#main-content, main" },
    {
      route: "/#/model",
      label: "Model 3D Stage (/#/model)",
      readySelector: ".experience-frame, canvas, main",
    },
    { route: "/#/model?catalog=1", label: "Model Catalog (/#/model?catalog=1)", readySelector: "main" },
    {
      route: "/#/hardware",
      label: "Hardware 3D (/#/hardware)",
      readySelector: ".experience-frame, canvas, main",
    },
  ];

const TRANSITION_RING = [
  "/",
  "/#/wiki/attention-qkv",
  "/#/wiki/collective-communication",
  "/#/wiki?view=graph",
  "/#/tools",
  "/#/model",
  "/#/model?catalog=1",
  "/#/hardware",
  "/#/wiki/linear-attention",
  "/#/wiki/kv-cache",
] as const;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function waitForServer(url: string, timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) resolve();
        else retry();
      });
      req.on("error", retry);
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`Timed out waiting for preview server at ${url}`));
      } else {
        setTimeout(attempt, 250);
      }
    };
    attempt();
  });
}

function startPreviewServer(port: number): ChildProcess {
  const viteBin = path.resolve(process.cwd(), "node_modules/vite/bin/vite.js");
  return spawn(
    process.execPath,
    [viteBin, "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1"],
    {
      cwd: process.cwd(),
      stdio: "ignore",
    },
  );
}

function inspectDistSummary(): BrowserPerfReport["distSummary"] {
  const assetsDir = path.resolve(process.cwd(), "dist/assets");
  const htmlPath = path.resolve(process.cwd(), "dist/index.html");
  const html = fs.existsSync(htmlPath) ? fs.readFileSync(htmlPath, "utf8") : "";
  const preloads = [...html.matchAll(/<link\s+rel="modulepreload"[^>]*href="([^"]+)"/g)].map((m) => m[1]!);
  const indexCssHref = html.match(/<link\s+rel="stylesheet"[^>]*href="([^"]+)"/)?.[1];
  const indexCssFile = indexCssHref ? path.resolve(process.cwd(), "dist", indexCssHref) : "";
  const indexCssKB =
    indexCssFile && fs.existsSync(indexCssFile) ? round1(fs.statSync(indexCssFile).size / 1024) : 0;
  const entries = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [];
  let totalJsBytes = 0;
  let totalWoff2Count = 0;
  const jsChunks: { name: string; kb: number }[] = [];
  for (const name of entries) {
    const full = path.join(assetsDir, name);
    const size = fs.statSync(full).size;
    if (name.endsWith(".js")) {
      totalJsBytes += size;
      jsChunks.push({ name, kb: round1(size / 1024) });
    } else if (name.endsWith(".woff2")) {
      totalWoff2Count++;
    }
  }
  jsChunks.sort((a, b) => b.kb - a.kb);
  return {
    indexCssKB,
    indexPreloads: preloads,
    totalJsKB: round1(totalJsBytes / 1024),
    totalWoff2Count,
    largestChunks: jsChunks.slice(0, 15),
  };
}

async function installPerfObservers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const win = window as unknown as {
      __perfBench?: {
        fcpMs: number | null;
        lcpMs: number | null;
        longTasks: number[];
      };
    };
    const state = { fcpMs: null as number | null, lcpMs: null as number | null, longTasks: [] as number[] };
    win.__perfBench = state;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === "first-contentful-paint") {
            state.fcpMs = entry.startTime;
          }
        }
      }).observe({ type: "paint", buffered: true });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          state.lcpMs = entry.startTime;
        }
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > 50) state.longTasks.push(entry.duration);
        }
      }).observe({ type: "longtask", buffered: true });
    } catch {}
  });
}

async function sampleInteractionFrames(page: Page, route: string): Promise<{ p95Ms: number; count: number }> {
  await page.evaluate(`(() => {
    window.__frameDeltas = [];
    window.__frameStop = false;
    let last = performance.now();
    function tick(now) {
      if (window.__frameStop) return;
      window.__frameDeltas.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  })()`);

  if (route === "/" || route.startsWith("/#/wiki")) {
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 260);
      await page.waitForTimeout(120);
    }
    await page.mouse.wheel(0, -1200);
    await page.waitForTimeout(250);
  } else {
    await page.mouse.move(720, 450);
    await page.mouse.down();
    await page.mouse.move(860, 410, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(600);
  }

  const deltas = await page.evaluate(() => {
    const w = window as unknown as { __frameDeltas?: number[]; __frameStop?: boolean };
    w.__frameStop = true;
    return (w.__frameDeltas ?? []).slice(1);
  });
  return { p95Ms: round1(percentile(deltas, 95)), count: deltas.length };
}

async function measureRoute(
  browser: Browser,
  baseUrl: string,
  target: (typeof ROUTES)[number],
): Promise<RoutePerfResult> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  await installPerfObservers(page);

  const cdp: CDPSession = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });

  const reqMap = new Map<
    string,
    { url: string; mimeType: string; encoded: number; decoded: number; type: string }
  >();
  cdp.on("Network.requestWillBeSent", (ev) => {
    reqMap.set(ev.requestId, {
      url: ev.request.url,
      mimeType: "",
      encoded: 0,
      decoded: 0,
      type: ev.type ?? "",
    });
  });
  cdp.on("Network.responseReceived", (ev) => {
    const rec = reqMap.get(ev.requestId);
    if (rec) {
      rec.mimeType = ev.response.mimeType || "";
      rec.type = ev.type || rec.type;
    }
  });
  cdp.on("Network.dataReceived", (ev) => {
    const rec = reqMap.get(ev.requestId);
    if (rec) {
      rec.decoded += ev.dataLength;
      rec.encoded += ev.encodedDataLength;
    }
  });
  cdp.on("Network.loadingFinished", (ev) => {
    const rec = reqMap.get(ev.requestId);
    if (rec && ev.encodedDataLength > rec.encoded) {
      rec.encoded = ev.encodedDataLength;
    }
  });

  await page.goto(`${baseUrl}${target.route}`, { waitUntil: "networkidle", timeout: 45_000 }).catch(() => {});
  await page
    .locator(target.readySelector)
    .first()
    .waitFor({ state: "visible", timeout: 20_000 })
    .catch(() => {});
  await page.waitForTimeout(900);

  const metrics = await page.evaluate(() => {
    const w = window as unknown as {
      __perfBench?: { fcpMs: number | null; lcpMs: number | null; longTasks: number[] };
    };
    const b = w.__perfBench ?? { fcpMs: null, lcpMs: null, longTasks: [] };
    const paints = performance.getEntriesByType("paint");
    const fcpEntry = paints.find((e) => e.name === "first-contentful-paint");
    return {
      fcpMs: b.fcpMs ?? fcpEntry?.startTime ?? null,
      lcpMs: b.lcpMs,
      longTasks: [...b.longTasks],
    };
  });

  const frameResult = await sampleInteractionFrames(page, target.route);

  let transferBytes = 0;
  let decodedBytes = 0;
  let jsBytes = 0;
  let cssBytes = 0;
  let fontBytes = 0;
  let media3dBytes = 0;
  const downloadedAssets: string[] = [];
  let loadedZodTypes = false;
  let loadedMarkdownKatexJs = false;
  let loadedSimWorker = false;
  let loadedSweepWorker = false;
  let loadedUnifiedWorker = false;

  for (const rec of reqMap.values()) {
    if (!rec.url.startsWith(baseUrl)) continue;
    const rel = rec.url.slice(baseUrl.length);
    const bytes = Math.max(rec.encoded, rec.decoded);
    transferBytes += rec.encoded || rec.decoded;
    decodedBytes += rec.decoded || rec.encoded;
    downloadedAssets.push(rel);
    if (/\/types-[A-Za-z0-9_-]+\.js(?:\?|$)/.test(rel)) loadedZodTypes = true;
    if (/\/markdown-katex-[A-Za-z0-9_-]+\.js(?:\?|$)/.test(rel)) loadedMarkdownKatexJs = true;
    if (/\/workbenchSim\.worker-/.test(rel)) loadedSimWorker = true;
    if (/\/workbenchSweep\.worker-/.test(rel)) loadedSweepWorker = true;
    if (/\/workbenchUnified\.worker-/.test(rel)) loadedUnifiedWorker = true;
    if (rel.endsWith(".js") || rec.mimeType.includes("javascript")) jsBytes += bytes;
    else if (rel.endsWith(".css") || rec.mimeType.includes("css")) cssBytes += bytes;
    else if (rel.endsWith(".woff2") || rec.mimeType.includes("font")) fontBytes += bytes;
    else if (/\.(?:glb|wasm|webp|png|jpg)(?:\?|$)/i.test(rel)) media3dBytes += bytes;
  }

  const longTasks = metrics.longTasks;
  const tbtMs = longTasks.reduce((sum, d) => sum + Math.max(0, d - 50), 0);

  await cdp.detach().catch(() => {});
  await context.close();

  return {
    route: target.route,
    label: target.label,
    requests: downloadedAssets.length,
    transferKB: round1(transferBytes / 1024),
    decodedKB: round1(decodedBytes / 1024),
    jsKB: round1(jsBytes / 1024),
    cssKB: round1(cssBytes / 1024),
    fontKB: round1(fontBytes / 1024),
    media3dKB: round1(media3dBytes / 1024),
    downloadedAssets,
    flags: {
      loadedZodTypes,
      loadedMarkdownKatexJs,
      loadedSimWorker,
      loadedSweepWorker,
      loadedUnifiedWorker,
    },
    fcpMs: metrics.fcpMs !== null ? round1(metrics.fcpMs) : null,
    lcpMs: metrics.lcpMs !== null ? round1(metrics.lcpMs) : null,
    longTaskCount: longTasks.length,
    longTaskMaxMs: longTasks.length ? round1(Math.max(...longTasks)) : 0,
    tbtMs: round1(tbtMs),
    p95FrameMs: frameResult.p95Ms,
    frameSamples: frameResult.count,
    pageErrors,
  };
}

async function readHeapMB(cdp: CDPSession): Promise<number> {
  await cdp.send("HeapProfiler.collectGarbage");
  await new Promise((r) => setTimeout(r, 120));
  const { metrics } = await cdp.send("Performance.getMetrics");
  const used = metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
  return round2(used / (1024 * 1024));
}

async function measureHeap20Transitions(browser: Browser, baseUrl: string): Promise<HeapTransitionResult> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("HeapProfiler.enable");

  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle", timeout: 45_000 }).catch(() => {});
  await page.waitForTimeout(500);
  const initialHeapMB = await readHeapMB(cdp);
  const samples: { step: number; route: string; heapMB: number }[] = [
    { step: 0, route: "/", heapMB: initialHeapMB },
  ];

  let midHeapMB = initialHeapMB;
  for (let step = 1; step <= 20; step++) {
    const route = TRANSITION_RING[step % TRANSITION_RING.length]!;
    await page.goto(`${baseUrl}${route}`, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(350);
    if (step === 10 || step === 20 || step % 5 === 0) {
      const heapMB = await readHeapMB(cdp);
      samples.push({ step, route, heapMB });
      if (step === 10) midHeapMB = heapMB;
    }
  }

  const finalHeapMB = samples.at(-1)?.heapMB ?? initialHeapMB;
  await cdp.detach().catch(() => {});
  await context.close();

  return {
    transitions: 20,
    initialHeapMB,
    midHeapMB,
    finalHeapMB,
    deltaMB: round2(finalHeapMB - initialHeapMB),
    samples,
  };
}

function formatSummaryTable(report: BrowserPerfReport): string {
  const lines: string[] = [
    `=== Chromium CDP Performance Report (${report.label}) ===`,
    `dist/index.html preloads: ${report.distSummary.indexPreloads.join(", ")}`,
    `dist/index.css: ${report.distSummary.indexCssKB} KB | total JS: ${report.distSummary.totalJsKB} KB | woff2: ${report.distSummary.totalWoff2Count}`,
    "",
    "| Route | Reqs | Wire KB | JS KB | CSS KB | FCP ms | LCP ms | LT>50ms (TBT) | P95 Frame | Zod | MkKatex | Workers | Errs |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|:---:|:---:|:---:|---:|",
  ];
  for (const r of report.routes) {
    const workers =
      [
        r.flags.loadedUnifiedWorker ? "Uni" : "",
        r.flags.loadedSimWorker ? "Sim" : "",
        r.flags.loadedSweepWorker ? "Swp" : "",
      ]
        .filter(Boolean)
        .join("+") || "no";
    lines.push(
      `| ${r.label} | ${r.requests} | ${r.transferKB} | ${r.jsKB} | ${r.cssKB} | ${r.fcpMs ?? "-"} | ${r.lcpMs ?? "-"} | ${r.longTaskCount} (${r.tbtMs}ms) | ${r.p95FrameMs}ms | ${r.flags.loadedZodTypes ? "YES" : "no"} | ${r.flags.loadedMarkdownKatexJs ? "YES" : "no"} | ${workers} | ${r.pageErrors.length} |`,
    );
  }
  const h = report.heap20Transitions;
  lines.push(
    "",
    `20-Route JS Heap: initial=${h.initialHeapMB} MB -> step10=${h.midHeapMB} MB -> step20=${h.finalHeapMB} MB (delta=${h.deltaMB >= 0 ? "+" : ""}${h.deltaMB} MB)`,
  );
  return lines.join("\n");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let port = 4187;
  let outPath = "";
  let label = "snapshot";
  let externalUrl = "";
  for (const arg of args) {
    if (arg.startsWith("--port=")) port = Number(arg.slice("--port=".length));
    else if (arg.startsWith("--out=")) outPath = arg.slice("--out=".length);
    else if (arg.startsWith("--label=")) label = arg.slice("--label=".length);
    else if (arg.startsWith("--url=")) externalUrl = arg.slice("--url=".length).replace(/\/$/, "");
  }

  let serverProc: ChildProcess | null = null;
  const baseUrl = externalUrl || `http://127.0.0.1:${port}`;
  try {
    if (!externalUrl) {
      serverProc = startPreviewServer(port);
      await waitForServer(baseUrl);
    }
    const browser = await chromium.launch({
      headless: true,
      args: ["--proxy-bypass-list=<-loopback>"],
    });
    try {
      const distSummary = inspectDistSummary();
      const routes: RoutePerfResult[] = [];
      for (const target of ROUTES) {
        routes.push(await measureRoute(browser, baseUrl, target));
      }
      const heap20Transitions = await measureHeap20Transitions(browser, baseUrl);
      const report: BrowserPerfReport = {
        label,
        timestamp: new Date().toISOString(),
        distSummary,
        routes,
        heap20Transitions,
      };
      console.log(formatSummaryTable(report));
      if (outPath) {
        const resolved = path.resolve(process.cwd(), outPath);
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, JSON.stringify(report, null, 2), "utf8");
        console.log(`\nSaved JSON report to ${resolved}`);
      }
    } finally {
      await browser.close();
    }
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
