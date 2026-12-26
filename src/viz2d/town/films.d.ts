// Pure Canvas2D vector mechanism film modules cohesive inside src/viz2d/town/films/.
declare module "*/films/sky-cinema-1to4.js" {
  export function registerSkyCinema1To4(registry: Record<string, unknown>): void;
}
declare module "*/films/sky-cinema-5to8.js" {
  export function registerSkyCinema5To8(registry: Record<string, unknown>): void;
}
declare module "*/films/workshop-drawing.js" {
  export type FrameBox = { x: number; y: number; w: number; h: number };
  export type FilmTheme = "porcelain" | "basalt";
  export type Scene = (drawing: Drawing, progress: number, sample: unknown) => void;
  export class Drawing {
    render(
      ctx: CanvasRenderingContext2D,
      box: FrameBox,
      theme: FilmTheme,
      palette: undefined,
      draw: Scene,
      progress: number,
      sample: unknown,
    ): void;
  }
}
declare module "*/films/workshop-devices.js" {
  import type { Scene } from "*/films/workshop-drawing.js";
  export const requestScenes: Scene[];
  export const hardwareScenes: Scene[];
  export const networkScenes: Scene[];
}
declare module "*/films/workshop-benchmark.js" {
  import type { Scene } from "*/films/workshop-drawing.js";
  export const benchmarkScenes: Scene[];
}
declare module "*/films/workshop-comparison.js" {
  import type { FilmTheme, FrameBox } from "*/films/workshop-drawing.js";
  export function drawComparison(
    ctx: CanvasRenderingContext2D,
    box: FrameBox,
    theme: FilmTheme,
    palette: undefined,
    act: number,
    phase: number,
  ): void;
  export function comparisonFor(act: number, phase: number): unknown;
}
declare module "*/films/cinema-examples.js" {
  export const logits: readonly number[];
  export function softmax(values: readonly number[], temperature: number): number[];
}
declare module "*/films/workshop-sample.js" {
  export const defaults: Record<string, unknown>;
}
