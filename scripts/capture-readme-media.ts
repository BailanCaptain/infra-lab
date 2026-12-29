/**
 * Deterministic High-DPI (2x Retina) Dual-Theme README Showcase Media Generator
 * (Playwright preview + FFmpeg libwebp / libwebp_anim / optional libx264 MP4).
 *
 * Usage (after `pnpm build`):
 *   pnpm media:readme --dry-run [--json]
 *   pnpm media:readme --preset hero --only hero-dual-theme-city --theme both
 *   pnpm media:readme [--preset legacy|readme|hero] [--stills-only] [--anim-only] [--mp4]
 *                     [--theme both|porcelain|basalt] [--only <id[,id...]>] [--port 4179]
 *                     [--out-dir docs/assets] [--base-url <url>]
 *
 * Set `FFMPEG_BIN` when a full FFmpeg build with `libwebp` + `libwebp_anim` encoders is installed
 * outside default `PATH`.
 *
 * Renders at 1440x900 @ deviceScaleFactor=2 (2880x1800 Retina master) across both Porcelain (light)
 * and Basalt (dark) themes with a deterministic `document.fonts.ready` + WebGL frame-settle barrier:
 *   - Static WebP masters: 1600w lanczos-downsampled from 2880x1800 @ quality=90
 *   - Animated WebP loops: 1280x800 @ 20fps bounded size budget (+ optional H.264 MP4 release asset)
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Browser, type BrowserContext, chromium, type Page } from "@playwright/test";
import { preview } from "vite";

export type CaptureTheme = "porcelain" | "basalt";
export type ThemeSelection = "both" | CaptureTheme;
export type CapturePreset = "hero" | "legacy";

export type HeroRecipeId =
  | "hero-dual-theme-city"
  | "wiki-dock-evidence"
  | "omnibox-doctor-handoff"
  | "workbench-two-act"
  | "model-3d-forward"
  | "hardware-5level-die";

export type LegacyAssetId =
  | "preview-cover"
  | "preview-reader"
  | "preview-galaxy"
  | "preview-journey"
  | "preview-model"
  | "preview-workbench"
  | "demo-workbench"
  | "demo-hardware";

export type CaptureAssetId = HeroRecipeId | LegacyAssetId;

export interface HeroCaptureRecipeSpec {
  readonly id: HeroRecipeId;
  readonly title: string;
  readonly route: string;
  readonly summary: string;
  readonly defaultAnimTheme: CaptureTheme;
  readonly supportsLiveThemeTransition: boolean;
  readonly usesWebGl: boolean;
  readonly stillThemes: readonly CaptureTheme[];
}

export interface LegacyCaptureSpec {
  readonly id: LegacyAssetId;
  readonly kind: "still" | "anim";
  readonly title: string;
  readonly route: string;
}

export interface CliOpts {
  readonly preset: CapturePreset;
  readonly port: number;
  readonly outDir: string;
  readonly stillsOnly: boolean;
  readonly animOnly: boolean;
  readonly dryRun: boolean;
  readonly help: boolean;
  readonly json: boolean;
  readonly mp4: boolean;
  readonly theme: ThemeSelection;
  readonly only: readonly CaptureAssetId[];
  readonly maxAnimBytes: number;
  readonly baseUrl: string | null;
}

export interface PlannedOutputAsset {
  readonly recipeId: CaptureAssetId;
  readonly kind: "still" | "anim" | "mp4";
  readonly theme: CaptureTheme | "dual-transition";
  readonly file: string;
  readonly outputSpec: string;
}

export interface CapturePlan {
  readonly preset: CapturePreset;
  readonly masterViewport: {
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
    readonly effectivePixels: string;
  };
  readonly outDir: string;
  readonly themes: readonly CaptureTheme[];
  readonly mode: "all" | "stills-only" | "anim-only";
  readonly mp4Enabled: boolean;
  readonly maxAnimBytes: number;
  readonly recipes: readonly (HeroCaptureRecipeSpec | LegacyCaptureSpec)[];
  readonly outputs: readonly PlannedOutputAsset[];
}

export const MASTER_VIEWPORT = { width: 1440, height: 900 } as const;
export const MASTER_DEVICE_SCALE_FACTOR = 2 as const;
export const STILL_WIDTH = 1600 as const;
export const STILL_QUALITY = 90 as const;
export const ANIM_WIDTH = 1280 as const;
export const ANIM_HEIGHT = 800 as const;
export const ANIM_FPS = 20 as const;
export const DEFAULT_MAX_ANIM_BYTES = 1200 * 1024;
const THEME_STORAGE_KEY = "infra-lab-theme";

export const HERO_CAPTURE_RECIPES: readonly HeroCaptureRecipeSpec[] = [
  {
    id: "hero-dual-theme-city",
    title: "3D Compute City + Spine-40 Ledger (Porcelain <-> Basalt)",
    route: "/#/home",
    summary:
      "Animated live Porcelain <-> Basalt theme transition over the 3D Inference City canvas and Spine-40 monograph ledger.",
    defaultAnimTheme: "porcelain",
    supportsLiveThemeTransition: true,
    usesWebGl: true,
    stillThemes: ["porcelain", "basalt"],
  },
  {
    id: "wiki-dock-evidence",
    title: "Wiki Ctrl+\\ Split-Screen Dock -> Source-Line Evidence Pane",
    route: "/#/wiki/tensor-parallel",
    summary:
      "Animated Ctrl+\\ split-screen docking of the inline 2D/3D mechanism scene followed by pinned upstream source-line inspection in EvidencePane.",
    defaultAnimTheme: "porcelain",
    supportsLiveThemeTransition: false,
    usesWebGl: true,
    stillThemes: ["porcelain", "basalt"],
  },
  {
    id: "omnibox-doctor-handoff",
    title: "Ctrl+K Omnibox CLI / EZ9999 Diagnosis -> Workbench Handoff",
    route: "/#/wiki/inference-troubleshooting",
    summary:
      "Animated Ctrl+K omnibox pasting `vllm serve` CLI and `EZ9999` fault signature into deterministic Config Doctor diagnosis and 1-click Workbench handoff.",
    defaultAnimTheme: "porcelain",
    supportsLiveThemeTransition: false,
    usesWebGl: false,
    stillThemes: ["porcelain", "basalt"],
  },
  {
    id: "workbench-two-act",
    title: "Unified Two-Act Inference Workbench v4 (Deploy -> Live Runtime)",
    route: "/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1",
    summary:
      "Act 01 per-rank HBM deployment ledger transitioning into Act 02 live step-level scheduler playback (`wb2-play`).",
    defaultAnimTheme: "porcelain",
    supportsLiveThemeTransition: false,
    usesWebGl: true,
    stillThemes: ["porcelain", "basalt"],
  },
  {
    id: "model-3d-forward",
    title: "18-Model Catalog Unified Layer Map -> GLM-5.3-Flash 3D Forward",
    route: "/#/model?catalog=1&id=qwen3-30b-a3b",
    summary:
      "18-model unified layer catalog for Qwen3-30B-A3B transitioning into live GLM-5.3-Flash (`/#/model?model=glm-5-3-flash`) 3D layer-by-layer forward playback.",
    defaultAnimTheme: "porcelain",
    supportsLiveThemeTransition: false,
    usesWebGl: true,
    stillThemes: ["porcelain", "basalt"],
  },
  {
    id: "hardware-5level-die",
    title: "5-Level Ascend Hardware Cutaway (Rack -> Atlas A3 Die AI Core)",
    route: "/#/hardware",
    summary:
      "Deployed Rank 0 handoff drilling through all 5 levels (01 Rack -> 02 Chassis -> 03 Board -> 04 Package -> 05 Die AI Core) across Basalt & Porcelain.",
    defaultAnimTheme: "basalt",
    supportsLiveThemeTransition: true,
    usesWebGl: true,
    stillThemes: ["porcelain", "basalt"],
  },
] as const;

export const LEGACY_CAPTURE_SPECS: readonly LegacyCaptureSpec[] = [
  { id: "preview-cover", kind: "still", title: "3D Compute City Cover", route: "/#/home" },
  {
    id: "preview-reader",
    kind: "still",
    title: "Source-Pinned Wiki Reader",
    route: "/#/wiki/kv-cache-memory-profiling",
  },
  {
    id: "preview-galaxy",
    kind: "still",
    title: "Knowledge Constellation Graph",
    route: "/#/wiki?view=graph",
  },
  { id: "preview-journey", kind: "still", title: "Valley Inference Workshop", route: "/#/journey" },
  {
    id: "preview-model",
    kind: "still",
    title: "Model Structure Catalog",
    route: "/#/model?catalog=1&id=qwen3-30b-a3b",
  },
  {
    id: "preview-workbench",
    kind: "still",
    title: "Inference Workbench Act 01",
    route: "/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1",
  },
  {
    id: "demo-workbench",
    kind: "anim",
    title: "Inference Workbench Act 01 -> Act 02 Loop",
    route: "/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1",
  },
  { id: "demo-hardware", kind: "anim", title: "5-Level Ascend Hardware Cutaway Loop", route: "/#/hardware" },
] as const;

const RECIPE_BY_ID = new Map<HeroRecipeId, HeroCaptureRecipeSpec>(
  HERO_CAPTURE_RECIPES.map((recipe) => [recipe.id, recipe]),
);
const LEGACY_BY_ID = new Map<LegacyAssetId, LegacyCaptureSpec>(
  LEGACY_CAPTURE_SPECS.map((spec) => [spec.id, spec]),
);

const VALID_RECIPE_IDS = HERO_CAPTURE_RECIPES.map((recipe) => recipe.id);
const VALID_LEGACY_IDS = LEGACY_CAPTURE_SPECS.map((spec) => spec.id);

function normalizePresetArg(raw: string): CapturePreset {
  const lower = raw.trim().toLowerCase();
  if (lower === "readme" || lower === "legacy") return "legacy";
  if (lower === "hero") return "hero";
  throw new Error(`Invalid --preset value "${raw}". Expected one of: legacy (or readme), hero.`);
}

function normalizeThemeArg(raw: string): ThemeSelection {
  const lower = raw.trim().toLowerCase();
  if (lower === "both" || lower === "all") return "both";
  if (lower === "porcelain" || lower === "light") return "porcelain";
  if (lower === "basalt" || lower === "dark") return "basalt";
  throw new Error(`Invalid --theme value "${raw}". Expected one of: both, porcelain, light, basalt, dark.`);
}

function parseOnlyTokens(raw: string, preset: CapturePreset): CaptureAssetId[] {
  const tokens = raw
    .split(/[,\s]+/)
    .map((part) => part.trim().replace(/\.webp$/i, ""))
    .filter(Boolean);
  const validIds: readonly string[] = preset === "legacy" ? VALID_LEGACY_IDS : VALID_RECIPE_IDS;
  if (tokens.length === 0) {
    throw new Error(`--only requires at least one ${preset} asset ID (${validIds.join(", ")}).`);
  }
  const resolved: CaptureAssetId[] = [];
  for (const token of tokens) {
    const ok =
      preset === "legacy"
        ? LEGACY_BY_ID.has(token as LegacyAssetId)
        : RECIPE_BY_ID.has(token as HeroRecipeId);
    if (!ok) {
      throw new Error(
        `Unknown --only asset "${token}" for preset "${preset}". Valid IDs: ${validIds.join(", ")}.`,
      );
    }
    resolved.push(token as CaptureAssetId);
  }
  return resolved;
}

export function parseArgs(argv: readonly string[]): CliOpts {
  // Default to "legacy" ("readme") so `pnpm media:readme` directly refreshes the 8 README-linked
  // docs/assets/{preview-*,demo-*}.webp showcase files; pass `--preset hero` for dual-theme hero recipes.
  let preset: CapturePreset = "legacy";
  let port = 4179;
  let outDir = "docs/assets";
  let stillsOnly = false;
  let animOnly = false;
  let dryRun = false;
  let help = false;
  let json = false;
  let mp4 = false;
  let theme: ThemeSelection = "both";
  let maxAnimBytes = DEFAULT_MAX_ANIM_BYTES;
  let baseUrl: string | null = null;
  const rawOnlyArgs: string[] = [];

  const requireNext = (flag: string, idx: number): string => {
    const next = argv[idx + 1];
    if (!next || next.startsWith("--")) {
      throw new Error(`Flag ${flag} requires a value.`);
    }
    return next;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--json") json = true;
    else if (arg === "--stills-only") stillsOnly = true;
    else if (arg === "--anim-only") animOnly = true;
    else if (arg === "--mp4") mp4 = true;
    else if (arg === "--preset") {
      preset = normalizePresetArg(requireNext(arg, i));
      i += 1;
    } else if (arg.startsWith("--preset=")) {
      preset = normalizePresetArg(arg.slice("--preset=".length));
    } else if (arg === "--port") {
      const parsed = Number(requireNext(arg, i));
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        throw new Error(`Invalid --port value "${argv[i + 1]}".`);
      }
      port = parsed;
      i += 1;
    } else if (arg === "--out-dir") {
      outDir = requireNext(arg, i);
      i += 1;
    } else if (arg === "--base-url") {
      baseUrl = requireNext(arg, i).replace(/\/$/, "");
      i += 1;
    } else if (arg === "--theme") {
      theme = normalizeThemeArg(requireNext(arg, i));
      i += 1;
    } else if (arg.startsWith("--theme=")) {
      theme = normalizeThemeArg(arg.slice("--theme=".length));
    } else if (arg === "--only") {
      rawOnlyArgs.push(requireNext(arg, i));
      i += 1;
    } else if (arg.startsWith("--only=")) {
      rawOnlyArgs.push(arg.slice("--only=".length));
    } else if (arg === "--max-anim-kb") {
      const kb = Number(requireNext(arg, i));
      if (!Number.isFinite(kb) || kb < 100) {
        throw new Error(`Invalid --max-anim-kb value "${argv[i + 1]}" (must be >= 100).`);
      }
      maxAnimBytes = Math.round(kb * 1024);
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument "${arg}". Run with --help for usage.`);
    }
  }

  if (stillsOnly && animOnly) {
    throw new Error("--stills-only and --anim-only cannot be combined.");
  }

  const onlySet = new Set<CaptureAssetId>();
  for (const rawOnly of rawOnlyArgs) {
    for (const id of parseOnlyTokens(rawOnly, preset)) onlySet.add(id);
  }

  return {
    preset,
    port,
    outDir,
    stillsOnly,
    animOnly,
    dryRun,
    help,
    json,
    mp4,
    theme,
    only: [...onlySet],
    maxAnimBytes,
    baseUrl,
  };
}

export function buildCapturePlan(opts: CliOpts): CapturePlan {
  const mode = opts.stillsOnly ? "stills-only" : opts.animOnly ? "anim-only" : "all";
  const outputs: PlannedOutputAsset[] = [];

  if (opts.preset === "legacy") {
    const legacyTheme: CaptureTheme = opts.theme === "basalt" ? "basalt" : "porcelain";
    const selected =
      opts.only.length > 0
        ? LEGACY_CAPTURE_SPECS.filter((spec) => opts.only.includes(spec.id))
        : [...LEGACY_CAPTURE_SPECS];
    const filtered = selected.filter((spec) => {
      if (opts.stillsOnly) return spec.kind === "still";
      if (opts.animOnly) return spec.kind === "anim";
      return true;
    });
    for (const spec of filtered) {
      if (spec.kind === "still") {
        outputs.push({
          recipeId: spec.id,
          kind: "still",
          theme: legacyTheme,
          file: join(opts.outDir, `${spec.id}.webp`),
          outputSpec: `${STILL_WIDTH}w WebP q=${STILL_QUALITY} (from ${MASTER_VIEWPORT.width * MASTER_DEVICE_SCALE_FACTOR}x${MASTER_VIEWPORT.height * MASTER_DEVICE_SCALE_FACTOR} Retina master)`,
        });
      } else {
        outputs.push({
          recipeId: spec.id,
          kind: "anim",
          theme: legacyTheme,
          file: join(opts.outDir, `${spec.id}.webp`),
          outputSpec: `${ANIM_WIDTH}x${ANIM_HEIGHT} @ ${ANIM_FPS}fps WebP (<= ${Math.round(opts.maxAnimBytes / 1024)} KB)`,
        });
        if (opts.mp4) {
          outputs.push({
            recipeId: spec.id,
            kind: "mp4",
            theme: legacyTheme,
            file: join(opts.outDir, `${spec.id}.mp4`),
            outputSpec: `${ANIM_WIDTH}x${ANIM_HEIGHT} @ ${ANIM_FPS}fps H.264 MP4 (crf=20, faststart)`,
          });
        }
      }
    }
    return {
      preset: "legacy",
      masterViewport: {
        width: MASTER_VIEWPORT.width,
        height: MASTER_VIEWPORT.height,
        deviceScaleFactor: MASTER_DEVICE_SCALE_FACTOR,
        effectivePixels: `${MASTER_VIEWPORT.width * MASTER_DEVICE_SCALE_FACTOR}x${MASTER_VIEWPORT.height * MASTER_DEVICE_SCALE_FACTOR}`,
      },
      outDir: opts.outDir,
      themes: [legacyTheme],
      mode,
      mp4Enabled: opts.mp4,
      maxAnimBytes: opts.maxAnimBytes,
      recipes: filtered,
      outputs,
    };
  }

  const themes: CaptureTheme[] = opts.theme === "both" ? ["porcelain", "basalt"] : [opts.theme];
  const recipes =
    opts.only.length > 0
      ? HERO_CAPTURE_RECIPES.filter((recipe) => opts.only.includes(recipe.id))
      : [...HERO_CAPTURE_RECIPES];

  for (const recipe of recipes) {
    if (!opts.animOnly) {
      for (const t of themes) {
        if (!recipe.stillThemes.includes(t)) continue;
        outputs.push({
          recipeId: recipe.id,
          kind: "still",
          theme: t,
          file: join(opts.outDir, `${recipe.id}-${t}.webp`),
          outputSpec: `${STILL_WIDTH}w WebP q=${STILL_QUALITY} (from ${MASTER_VIEWPORT.width * MASTER_DEVICE_SCALE_FACTOR}x${MASTER_VIEWPORT.height * MASTER_DEVICE_SCALE_FACTOR} Retina master)`,
        });
      }
    }
    if (!opts.stillsOnly) {
      const animTheme =
        opts.theme === "both" && recipe.supportsLiveThemeTransition
          ? "dual-transition"
          : opts.theme === "both"
            ? recipe.defaultAnimTheme
            : opts.theme;
      outputs.push({
        recipeId: recipe.id,
        kind: "anim",
        theme: animTheme,
        file: join(opts.outDir, `${recipe.id}.webp`),
        outputSpec: `${ANIM_WIDTH}x${ANIM_HEIGHT} @ ${ANIM_FPS}fps WebP (<= ${Math.round(opts.maxAnimBytes / 1024)} KB)`,
      });
      if (opts.mp4) {
        outputs.push({
          recipeId: recipe.id,
          kind: "mp4",
          theme: animTheme,
          file: join(opts.outDir, `${recipe.id}.mp4`),
          outputSpec: `${ANIM_WIDTH}x${ANIM_HEIGHT} @ ${ANIM_FPS}fps H.264 MP4 (crf=20, faststart)`,
        });
      }
    }
  }

  return {
    preset: "hero",
    masterViewport: {
      width: MASTER_VIEWPORT.width,
      height: MASTER_VIEWPORT.height,
      deviceScaleFactor: MASTER_DEVICE_SCALE_FACTOR,
      effectivePixels: `${MASTER_VIEWPORT.width * MASTER_DEVICE_SCALE_FACTOR}x${MASTER_VIEWPORT.height * MASTER_DEVICE_SCALE_FACTOR}`,
    },
    outDir: opts.outDir,
    themes,
    mode,
    mp4Enabled: opts.mp4,
    maxAnimBytes: opts.maxAnimBytes,
    recipes,
    outputs,
  };
}

export function formatHelpText(): string {
  const recipeLines = HERO_CAPTURE_RECIPES.map((r) => `  - ${r.id.padEnd(24)} ${r.title} (${r.route})`).join(
    "\n",
  );
  const legacyLines = LEGACY_CAPTURE_SPECS.map(
    (s) => `  - ${s.id.padEnd(24)} [${s.kind}] ${s.title} (${s.route})`,
  ).join("\n");
  return [
    "infra-lab README High-DPI Dual-Theme Media Capture Pipeline",
    "",
    "Usage:",
    "  pnpm media:readme [options]",
    "  pnpm exec tsx scripts/capture-readme-media.ts [options]",
    "",
    "Options:",
    "  --preset <legacy|readme|hero> Capture set: legacy/readme (default, 8 README-linked preview-*/demo-*.webp assets) or hero (6 dual-theme launch assets)",
    "  --dry-run                Print resolved capture plan without launching Chromium or FFmpeg",
    "  --only <id[,id...]>      Capture only the specified asset(s) (repeatable or comma-separated)",
    "  --theme <mode>           Theme selection: both (default), porcelain|light, basalt|dark",
    "  --stills-only            Capture only 2x Retina -> 1600w @q=90 static WebP stills",
    "  --anim-only              Capture only 1280x800 @20fps animated WebP (+ optional --mp4)",
    "  --mp4                    Also encode companion H.264 .mp4 release-page videos",
    "  --max-anim-kb <n>        Max animated WebP size budget in KB (default: 1200)",
    "  --port <n>               Local `vite preview` port (default: 4179)",
    "  --out-dir <path>         Output directory (default: docs/assets)",
    "  --base-url <url>         Use an already-running preview URL instead of starting `vite preview`",
    "  --json                   Emit machine-readable JSON for --dry-run",
    "  -h, --help               Show this help message",
    "",
    "Hero Preset Recipes (1440x900 @ 2x Retina = 2880x1800 master):",
    recipeLines,
    "",
    "Legacy README Preset Assets (`--preset legacy`, 1440x900 @ 2x Retina):",
    legacyLines,
    "",
  ].join("\n");
}

function printDryRunPlan(plan: CapturePlan, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  console.log("[dry-run] infra-lab README High-DPI Dual-Theme Media Capture Plan");
  console.log(`  Preset : ${plan.preset}`);
  console.log(
    `  Master : ${plan.masterViewport.width}x${plan.masterViewport.height} @ ${plan.masterViewport.deviceScaleFactor}x (${plan.masterViewport.effectivePixels} Retina)`,
  );
  console.log(`  Themes : ${plan.themes.join(", ")}`);
  console.log(`  Mode   : ${plan.mode}${plan.mp4Enabled ? " + mp4" : ""}`);
  console.log(`  OutDir : ${plan.outDir}`);
  console.log(`  Recipes: ${plan.recipes.length} selected (${plan.outputs.length} planned outputs)`);
  for (const recipe of plan.recipes) {
    console.log(`  • ${recipe.id} [${recipe.route}] — ${recipe.title}`);
    for (const out of plan.outputs.filter((item) => item.recipeId === recipe.id)) {
      console.log(`      [${out.kind.padEnd(5)} | ${out.theme.padEnd(15)}] ${out.file}  (${out.outputSpec})`);
    }
  }
}

const FFMPEG_BIN = process.env.FFMPEG_BIN?.trim() || "ffmpeg";

function assertFfmpegAvailable(requireMp4: boolean): void {
  const res = spawnSync(FFMPEG_BIN, ["-hide_banner", "-encoders"], { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(
      `Failed to execute FFmpeg (${FFMPEG_BIN}). Install FFmpeg with libwebp/libwebp_anim or set FFMPEG_BIN=<path>.`,
    );
  }
  const encoders = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
  const hasLibwebp = /\blibwebp\b/.test(encoders);
  const hasLibwebpAnim = /\blibwebp_anim\b/.test(encoders);
  const hasLibx264 = /\blibx264\b/.test(encoders);
  if (!hasLibwebp || !hasLibwebpAnim || (requireMp4 && !hasLibx264)) {
    throw new Error(
      `FFmpeg (${FFMPEG_BIN}) is missing required encoders (libwebp=${hasLibwebp}, libwebp_anim=${hasLibwebpAnim}, libx264=${hasLibx264}). Set FFMPEG_BIN=<path-to-full-ffmpeg>.`,
    );
  }
}

function runFfmpeg(args: readonly string[]): void {
  const res = spawnSync(FFMPEG_BIN, ["-y", "-loglevel", "error", ...args], { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`ffmpeg (${FFMPEG_BIN}) failed (${res.status}): ${res.stderr}`);
  }
}

function encodeRetinaStillWebp(pngPath: string, webpPath: string): number {
  runFfmpeg([
    "-i",
    pngPath,
    "-vf",
    `scale=${STILL_WIDTH}:-2:flags=lanczos`,
    "-c:v",
    "libwebp",
    "-quality",
    String(STILL_QUALITY),
    "-compression_level",
    "6",
    webpPath,
  ]);
  return statSync(webpPath).size;
}

function encodeBoundedAnimWebp(
  webmPath: string,
  webpPath: string,
  maxBytes: number,
  trimStartSec = 0,
): { size: number; quality: number } {
  const qualityLadder = [82, 74, 66, 58, 50, 42, 34];
  const trimArgs = trimStartSec > 0.05 ? ["-ss", trimStartSec.toFixed(2)] : [];
  for (const q of qualityLadder) {
    runFfmpeg([
      ...trimArgs,
      "-i",
      webmPath,
      "-vf",
      `fps=${ANIM_FPS},scale=${ANIM_WIDTH}:${ANIM_HEIGHT}:flags=lanczos`,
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
    if (size <= maxBytes) return { size, quality: q };
  }
  const finalSize = statSync(webpPath).size;
  throw new Error(
    `Animated WebP ${webpPath} exceeded ${maxBytes} bytes (${finalSize} bytes) even at lowest quality.`,
  );
}

function encodeReleaseMp4(webmPath: string, mp4Path: string, trimStartSec = 0): number {
  const trimArgs = trimStartSec > 0.05 ? ["-ss", trimStartSec.toFixed(2)] : [];
  runFfmpeg([
    ...trimArgs,
    "-i",
    webmPath,
    "-vf",
    `fps=${ANIM_FPS},scale=${ANIM_WIDTH}:${ANIM_HEIGHT}:flags=lanczos`,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "20",
    "-movflags",
    "+faststart",
    mp4Path,
  ]);
  return statSync(mp4Path).size;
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

async function createThemedContext(
  browser: Browser,
  theme: CaptureTheme,
  videoDir?: string,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: MASTER_VIEWPORT,
    deviceScaleFactor: MASTER_DEVICE_SCALE_FACTOR,
    colorScheme: theme === "basalt" ? "dark" : "light",
    ...(videoDir ? { recordVideo: { dir: videoDir, size: MASTER_VIEWPORT } } : {}),
  });
  await context.addInitScript(
    ({ key, mode }: { key: string; mode: CaptureTheme }) => {
      try {
        window.localStorage.setItem(key, mode);
      } catch {
        // Ignore restricted storage contexts.
      }
      if (document.documentElement) {
        document.documentElement.dataset.theme = mode;
      }
    },
    { key: THEME_STORAGE_KEY, mode: theme },
  );
  return context;
}

/**
 * Deterministic font-ready + image-decode + WebGL frame-settle barrier.
 * Guarantees crisp webfonts and settled Three.js / WebGL frames before capture.
 */
async function waitForDeterministicFrame(page: Page, settleFrames = 4): Promise<void> {
  await page.evaluate(async (frames: number) => {
    await document.fonts.ready;

    const visibleImages = Array.from(document.querySelectorAll("img")).filter((img) => {
      const rect = img.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    await Promise.all(
      visibleImages.map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => {}))),
    );

    for (let i = 0; i < frames; i += 1) {
      await new Promise<void>((resolveFrame) => {
        requestAnimationFrame(() => resolveFrame());
      });
    }

    const canvases = Array.from(document.querySelectorAll("canvas")).filter((canvas) => {
      const rect = canvas.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && canvas.width > 0 && canvas.height > 0;
    });
    if (canvases.length > 0) {
      // Allow at least 2 additional compositor ticks after WebGL/Canvas buffers settle.
      for (let i = 0; i < 2; i += 1) {
        await new Promise<void>((resolveFrame) => {
          requestAnimationFrame(() => resolveFrame());
        });
      }
    }
  }, settleFrames);
}

async function toggleLiveTheme(page: Page, targetTheme: CaptureTheme): Promise<void> {
  const current = await page.evaluate(() => document.documentElement.dataset.theme ?? "porcelain");
  if (current === targetTheme) return;
  const toggleBtn = page.getByTestId("theme-toggle");
  await toggleBtn.waitFor({ state: "visible", timeout: 10_000 });
  await toggleBtn.click();
  await page.waitForFunction(
    (expected: string) => document.documentElement.dataset.theme === expected,
    targetTheme,
    { timeout: 10_000 },
  );
  await waitForDeterministicFrame(page, 4);
}

async function resolveDeployedHardwareUrl(
  browser: Browser,
  baseUrl: string,
  theme: CaptureTheme,
  initialLevel: "0" | "2" = "0",
): Promise<string> {
  const ctx = await createThemedContext(browser, theme);
  try {
    const helperPage = await ctx.newPage();
    await helperPage.goto(`${baseUrl}/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1`);
    await helperPage.getByTestId("wb2-deployment").first().waitFor({ timeout: 25_000 });
    const hwLink = helperPage.getByTestId("wb2-open-3d-hardware").first();
    await hwLink.waitFor({ state: "visible", timeout: 15_000 });
    const href = await hwLink.getAttribute("href");
    if (!href) throw new Error("wb2-open-3d-hardware link has no href.");
    const qIdx = href.indexOf("?");
    const rawQuery = qIdx >= 0 ? href.slice(qIdx + 1) : "";
    const params = new URLSearchParams(rawQuery);
    params.set("level", initialLevel);
    if (!params.has("rank")) params.set("rank", "0");
    return `${baseUrl}/#/hardware?${params.toString()}`;
  } finally {
    await ctx.close();
  }
}

async function openFirstCodeSourceEvidence(page: Page): Promise<boolean> {
  const sourcesDetails = page.getByTestId("wiki-sources");
  if ((await sourcesDetails.count()) === 0) return false;
  await sourcesDetails.scrollIntoViewIfNeeded();
  const isOpen = await sourcesDetails.evaluate((el) => el.hasAttribute("open"));
  if (!isOpen) {
    await sourcesDetails.locator("summary").first().click();
  }
  // Prefer a pinned upstream repo source (`repo@commit:path`) over external web links.
  const codeSourceBtn = sourcesDetails
    .locator("li")
    .filter({ hasText: /@[0-9a-f]{7,}:/i })
    .locator('[data-testid^="source-item-open-"]')
    .first();
  const targetBtn =
    (await codeSourceBtn.count()) > 0
      ? codeSourceBtn
      : sourcesDetails.locator('[data-testid^="source-item-open-"]').first();
  if ((await targetBtn.count()) === 0) return false;
  await targetBtn.waitFor({ state: "visible", timeout: 10_000 });
  await targetBtn.click();
  await page.getByTestId("evidence-pane").waitFor({ state: "visible", timeout: 10_000 });
  return true;
}

async function prepareRecipeStill(
  page: Page,
  recipeId: HeroRecipeId,
  baseUrl: string,
  deployedHardwareUrl?: string,
): Promise<void> {
  switch (recipeId) {
    case "hero-dual-theme-city": {
      await page.goto(`${baseUrl}/#/home`);
      await page.locator('[data-testid="city-scene"][data-scene-ready="true"]').waitFor({ timeout: 30_000 });
      await page.keyboard.press("Escape");
      await waitForDeterministicFrame(page, 6);
      return;
    }
    case "wiki-dock-evidence": {
      await page.goto(`${baseUrl}/#/wiki/tensor-parallel`);
      await page.getByTestId("wiki-body").waitFor({ timeout: 20_000 });
      await page.keyboard.press("Control+\\");
      await page.getByTestId("wiki-dock-stage").waitFor({ state: "visible", timeout: 15_000 });
      await waitForDeterministicFrame(page, 6);
      return;
    }
    case "omnibox-doctor-handoff": {
      await page.goto(`${baseUrl}/#/wiki/inference-troubleshooting`);
      await page.getByTestId("wiki-body").waitFor({ timeout: 20_000 });
      await page.getByTestId("wiki-quick-search-trigger").click();
      const input = page.getByTestId("wiki-quick-search-input");
      await input.waitFor({ state: "visible", timeout: 10_000 });
      await input.fill(
        "vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4 --gpu-memory-utilization 0.92",
      );
      await page.getByTestId("wiki-quick-search-intent-card").waitFor({ state: "visible", timeout: 10_000 });
      await waitForDeterministicFrame(page, 4);
      return;
    }
    case "workbench-two-act": {
      await page.goto(`${baseUrl}/#/tools?stage=deploy&preset=qwen3-30b-a3b&card=a3-die64g&tp=4&ep=1`);
      await page.getByTestId("wb2-deployment").first().waitFor({ timeout: 25_000 });
      await waitForDeterministicFrame(page, 6);
      return;
    }
    case "model-3d-forward": {
      await page.goto(`${baseUrl}/#/model?catalog=1&id=qwen3-30b-a3b`);
      await page.getByTestId("catalog-explorer").waitFor({ timeout: 25_000 });
      await waitForDeterministicFrame(page, 6);
      return;
    }
    case "hardware-5level-die": {
      await page.goto(deployedHardwareUrl ?? `${baseUrl}/#/hardware`);
      const frame = page.locator('.experience-frame[data-ready="true"]');
      await frame.waitFor({ timeout: 30_000 });
      await frame.locator("#loading").waitFor({ state: "hidden", timeout: 30_000 });
      await waitForDeterministicFrame(page, 6);
      return;
    }
  }
}

async function prepareLegacyStill(page: Page, assetId: LegacyAssetId, baseUrl: string): Promise<void> {
  switch (assetId) {
    case "preview-cover":
      await prepareRecipeStill(page, "hero-dual-theme-city", baseUrl);
      return;
    case "preview-reader": {
      await page.goto(`${baseUrl}/#/wiki/kv-cache-memory-profiling`);
      await page.getByTestId("wiki-body").first().waitFor({ timeout: 20_000 });
      const opened = await openFirstCodeSourceEvidence(page);
      if (opened) {
        await page.evaluate(() => {
          window.scrollTo(0, 0);
          document.querySelector('[data-testid="wiki-body"]')?.scrollTo(0, 0);
        });
      }
      await waitForDeterministicFrame(page, 6);
      return;
    }
    case "preview-galaxy":
      await page.goto(`${baseUrl}/#/wiki?view=graph`);
      await page
        .getByTestId("wiki-constellation-stage")
        .first()
        .locator("svg")
        .first()
        .waitFor({ timeout: 20_000 });
      await waitForDeterministicFrame(page, 6);
      return;
    case "preview-journey":
      await page.goto(`${baseUrl}/#/journey`);
      await page
        .locator('[data-testid="pixel-journey-host"][data-ready="true"]')
        .waitFor({ timeout: 45_000 });
      await waitForDeterministicFrame(page, 6);
      return;
    case "preview-model":
      await prepareRecipeStill(page, "model-3d-forward", baseUrl);
      return;
    case "preview-workbench":
      await prepareRecipeStill(page, "workbench-two-act", baseUrl);
      return;
    default:
      throw new Error(`Legacy asset "${assetId}" is not a static still.`);
  }
}

async function runRecipeAnimation(
  page: Page,
  recipeId: HeroRecipeId,
  baseUrl: string,
  markReady: () => void,
  allowThemeTransition: boolean,
  deployedHardwareUrl?: string,
): Promise<void> {
  switch (recipeId) {
    case "hero-dual-theme-city": {
      await prepareRecipeStill(page, "hero-dual-theme-city", baseUrl);
      markReady();
      await page.waitForTimeout(1400);
      if (allowThemeTransition) {
        await toggleLiveTheme(page, "basalt");
        await page.waitForTimeout(1600);
        await toggleLiveTheme(page, "porcelain");
        await page.waitForTimeout(1000);
      }
      await page.getByTestId("home-jump-directory").click();
      await page.getByTestId("home-directory-section").waitFor({ state: "visible", timeout: 10_000 });
      await waitForDeterministicFrame(page, 4);
      await page.waitForTimeout(1200);
      return;
    }
    case "wiki-dock-evidence": {
      await page.goto(`${baseUrl}/#/wiki/tensor-parallel`);
      await page.getByTestId("wiki-body").waitFor({ timeout: 20_000 });
      await waitForDeterministicFrame(page, 4);
      markReady();
      await page.waitForTimeout(800);
      await page.keyboard.press("Control+\\");
      await page.getByTestId("wiki-dock-stage").waitFor({ state: "visible", timeout: 15_000 });
      await waitForDeterministicFrame(page, 6);
      await page.waitForTimeout(1600);
      // Opening EvidencePane intentionally undocks the split-screen stage (WikiPage.tsx) to show pinned lines.
      const openedEvidence = await openFirstCodeSourceEvidence(page);
      if (openedEvidence) {
        await waitForDeterministicFrame(page, 4);
        await page.waitForTimeout(1600);
      }
      return;
    }
    case "omnibox-doctor-handoff": {
      await page.goto(`${baseUrl}/#/wiki/inference-troubleshooting`);
      await page.getByTestId("wiki-body").waitFor({ timeout: 20_000 });
      await waitForDeterministicFrame(page, 4);
      markReady();
      await page.waitForTimeout(700);
      await page.getByTestId("wiki-quick-search-trigger").click();
      const input = page.getByTestId("wiki-quick-search-input");
      await input.waitFor({ state: "visible", timeout: 10_000 });
      await input.fill("EZ9999");
      await page.waitForTimeout(900);
      await input.fill(
        "vllm serve Qwen/Qwen3-30B-A3B --tensor-parallel-size 4 --gpu-memory-utilization 0.92",
      );
      const intentCard = page.getByTestId("wiki-quick-search-intent-card");
      await intentCard.waitFor({ state: "visible", timeout: 10_000 });
      await waitForDeterministicFrame(page, 4);
      await page.waitForTimeout(1400);
      await intentCard.click();
      await page.getByTestId("wb2-deployment").waitFor({ timeout: 25_000 });
      await waitForDeterministicFrame(page, 6);
      await page.waitForTimeout(1500);
      return;
    }
    case "workbench-two-act": {
      await prepareRecipeStill(page, "workbench-two-act", baseUrl);
      markReady();
      await page.waitForTimeout(1600);
      await page.getByTestId("wb25-tab-live").first().click();
      await page.locator('[data-testid="tools-workbench"][data-stage="live"]').waitFor({ timeout: 20_000 });
      await page.getByTestId("wb2-runtime").first().waitFor({ state: "visible", timeout: 20_000 });
      const playBtn = page.getByTestId("wb2-play").first();
      await playBtn.waitFor({ state: "visible", timeout: 15_000 });
      await page.waitForFunction(
        () => {
          const btn = document.querySelector<HTMLButtonElement>('[data-testid="wb2-play"]');
          return Boolean(btn && !btn.disabled);
        },
        undefined,
        { timeout: 15_000 },
      );
      await playBtn.click();
      await waitForDeterministicFrame(page, 6);
      await page.waitForTimeout(2800);
      return;
    }
    case "model-3d-forward": {
      await prepareRecipeStill(page, "model-3d-forward", baseUrl);
      markReady();
      await page.waitForTimeout(1400);
      await page.goto(`${baseUrl}/#/model?model=glm-5-3-flash`);
      const frame = page.locator('.experience-frame[data-ready="true"]');
      await frame.waitFor({ timeout: 35_000 });
      await waitForDeterministicFrame(page, 6);
      const playBtn = frame.locator("#play");
      if ((await playBtn.count()) > 0 && (await playBtn.isVisible())) {
        await playBtn.click();
      }
      await page.waitForTimeout(2600);
      return;
    }
    case "hardware-5level-die": {
      await prepareRecipeStill(page, "hardware-5level-die", baseUrl, deployedHardwareUrl);
      const frame = page.locator('.experience-frame[data-ready="true"]');
      markReady();
      await page.waitForTimeout(900);
      await frame.locator('[data-level="1"]').click();
      await waitForDeterministicFrame(page, 4);
      await page.waitForTimeout(900);
      await frame.locator('[data-level="2"]').click();
      await waitForDeterministicFrame(page, 4);
      await frame.locator("#spread").press("End");
      await page.waitForTimeout(1100);
      await frame.locator('[data-level="3"]').click();
      await waitForDeterministicFrame(page, 4);
      await page.waitForTimeout(900);
      await frame.locator('[data-level="4"]').click();
      await waitForDeterministicFrame(page, 6);
      await page.waitForTimeout(1300);
      if (allowThemeTransition) {
        await toggleLiveTheme(page, "porcelain");
        await page.waitForTimeout(1100);
      }
      return;
    }
  }
}

async function captureStills(
  browser: Browser,
  plan: CapturePlan,
  baseUrl: string,
  outDir: string,
  tempDir: string,
  deployedHardwareUrl?: string,
): Promise<void> {
  if (plan.preset === "legacy") {
    const theme = plan.themes[0] ?? "porcelain";
    const context = await createThemedContext(browser, theme);
    try {
      for (const spec of plan.recipes as readonly LegacyCaptureSpec[]) {
        if (spec.kind !== "still") continue;
        const page = await context.newPage();
        try {
          await prepareLegacyStill(page, spec.id, baseUrl);
          const rawPng = join(tempDir, `${spec.id}.png`);
          const outWebp = join(outDir, `${spec.id}.webp`);
          await page.screenshot({ path: rawPng, animations: "disabled" });
          const bytes = encodeRetinaStillWebp(rawPng, outWebp);
          console.log(
            `[still] ${spec.id}.webp (${theme}, 2x->${STILL_WIDTH}w) -> ${(bytes / 1024).toFixed(1)} KB`,
          );
        } finally {
          await page.close();
        }
      }
    } finally {
      await context.close();
    }
    return;
  }

  for (const theme of plan.themes) {
    const context = await createThemedContext(browser, theme);
    try {
      for (const recipe of plan.recipes as readonly HeroCaptureRecipeSpec[]) {
        if (!recipe.stillThemes.includes(theme)) continue;
        // Isolate every recipe in a fresh page so modals/docks cannot leak across screenshots.
        const page = await context.newPage();
        try {
          await prepareRecipeStill(page, recipe.id, baseUrl, deployedHardwareUrl);
          const outName = `${recipe.id}-${theme}`;
          const rawPng = join(tempDir, `${outName}.png`);
          const outWebp = join(outDir, `${outName}.webp`);
          await page.screenshot({ path: rawPng, animations: "disabled" });
          const bytes = encodeRetinaStillWebp(rawPng, outWebp);
          console.log(
            `[still] ${outName}.webp (${theme}, 2x->${STILL_WIDTH}w) -> ${(bytes / 1024).toFixed(1)} KB`,
          );
        } finally {
          await page.close();
        }
      }
    } finally {
      await context.close();
    }
  }
}

async function captureAnimations(
  browser: Browser,
  plan: CapturePlan,
  baseUrl: string,
  outDir: string,
  tempDir: string,
  deployedHardwareUrl?: string,
): Promise<void> {
  if (plan.preset === "legacy") {
    const theme = plan.themes[0] ?? "porcelain";
    for (const spec of plan.recipes as readonly LegacyCaptureSpec[]) {
      if (spec.kind !== "anim") continue;
      const mappedRecipe: HeroRecipeId =
        spec.id === "demo-workbench" ? "workbench-two-act" : "hardware-5level-die";
      const videoDir = join(tempDir, `vid-${spec.id}`);
      mkdirSync(videoDir, { recursive: true });
      const context = await createThemedContext(browser, theme, videoDir);
      let webmPath = "";
      let trimStartSec = 0;
      try {
        const recordStartMs = Date.now();
        const markReady = () => {
          if (trimStartSec === 0) {
            trimStartSec = Math.max(0, (Date.now() - recordStartMs) / 1000 + 0.15);
          }
        };
        const page = await context.newPage();
        await runRecipeAnimation(page, mappedRecipe, baseUrl, markReady, false, deployedHardwareUrl);
        const video = page.video();
        await page.close();
        webmPath = await video!.path();
      } finally {
        await context.close();
      }
      const outWebp = join(outDir, `${spec.id}.webp`);
      const { size, quality } = encodeBoundedAnimWebp(webmPath, outWebp, plan.maxAnimBytes, trimStartSec);
      console.log(
        `[anim]  ${spec.id}.webp (${ANIM_WIDTH}x${ANIM_HEIGHT}@${ANIM_FPS}fps, q=${quality}, trim=${trimStartSec.toFixed(2)}s) -> ${(size / 1024).toFixed(1)} KB`,
      );
      if (plan.mp4Enabled) {
        const outMp4 = join(outDir, `${spec.id}.mp4`);
        const mp4Bytes = encodeReleaseMp4(webmPath, outMp4, trimStartSec);
        console.log(`[mp4]   ${spec.id}.mp4 -> ${(mp4Bytes / 1024).toFixed(1)} KB`);
      }
    }
    return;
  }

  for (const recipe of plan.recipes as readonly HeroCaptureRecipeSpec[]) {
    const startTheme: CaptureTheme = plan.themes.length === 1 ? plan.themes[0]! : recipe.defaultAnimTheme;
    const allowThemeTransition = plan.themes.length > 1 && recipe.supportsLiveThemeTransition;
    const videoDir = join(tempDir, `vid-${recipe.id}`);
    mkdirSync(videoDir, { recursive: true });
    const context = await createThemedContext(browser, startTheme, videoDir);
    let webmPath = "";
    let trimStartSec = 0;
    try {
      const recordStartMs = Date.now();
      const markReady = () => {
        if (trimStartSec === 0) {
          trimStartSec = Math.max(0, (Date.now() - recordStartMs) / 1000 + 0.15);
        }
      };
      const page = await context.newPage();
      await runRecipeAnimation(
        page,
        recipe.id,
        baseUrl,
        markReady,
        allowThemeTransition,
        deployedHardwareUrl,
      );
      const video = page.video();
      await page.close();
      webmPath = await video!.path();
    } finally {
      await context.close();
    }

    const outWebp = join(outDir, `${recipe.id}.webp`);
    const { size, quality } = encodeBoundedAnimWebp(webmPath, outWebp, plan.maxAnimBytes, trimStartSec);
    console.log(
      `[anim]  ${recipe.id}.webp (${ANIM_WIDTH}x${ANIM_HEIGHT}@${ANIM_FPS}fps, q=${quality}, trim=${trimStartSec.toFixed(2)}s) -> ${(size / 1024).toFixed(1)} KB`,
    );

    if (plan.mp4Enabled) {
      const outMp4 = join(outDir, `${recipe.id}.mp4`);
      const mp4Bytes = encodeReleaseMp4(webmPath, outMp4, trimStartSec);
      console.log(`[mp4]   ${recipe.id}.mp4 -> ${(mp4Bytes / 1024).toFixed(1)} KB`);
    }
  }
}

export async function runCli(argv: readonly string[]): Promise<void> {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(formatHelpText());
    return;
  }

  const plan = buildCapturePlan(opts);
  if (opts.dryRun) {
    printDryRunPlan(plan, opts.json);
    return;
  }

  assertFfmpegAvailable(opts.mp4);
  const outDir = resolve(opts.outDir);
  mkdirSync(outDir, { recursive: true });
  const tempDir = mkdtempSync(join(tmpdir(), "infra-lab-media-"));
  let server: { url: string; stop: () => Promise<void> } | null = null;
  let browser: Browser | null = null;

  try {
    server = opts.baseUrl ? null : await startPreviewServer(opts.port);
    const baseUrl = opts.baseUrl ?? server!.url;
    browser = await chromium.launch({ args: ["--proxy-bypass-list=<-loopback>"] });

    const needsHardwareUrl = plan.recipes.some(
      (r) => r.id === "hardware-5level-die" || r.id === "demo-hardware",
    );
    const deployedHardwareUrl = needsHardwareUrl
      ? await resolveDeployedHardwareUrl(browser, baseUrl, plan.themes[0] ?? "basalt", "0")
      : undefined;

    if (!opts.animOnly) {
      await captureStills(browser, plan, baseUrl, outDir, tempDir, deployedHardwareUrl);
    }
    if (!opts.stillsOnly) {
      await captureAnimations(browser, plan, baseUrl, outDir, tempDir, deployedHardwareUrl);
    }
  } finally {
    if (browser) await browser.close();
    if (server) await server.stop();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

const isMainModule =
  typeof process.argv[1] === "string" && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(`[media:readme] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
