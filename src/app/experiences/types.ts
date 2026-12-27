import type { ThemeMode } from "../../design/theme";

export type ExperienceViewId = "play" | "model" | "layer" | "arch" | "hardware";
export type ExperienceVariant = "8b" | "30b-a3b";

export interface PreloadedExperienceData {
  readonly glmConfig?: Promise<unknown> | undefined;
  readonly glmChain?: Promise<unknown> | undefined;
}

export interface MountExperienceOptions {
  viewId: ExperienceViewId;
  params: URLSearchParams;
  theme: ThemeMode;
  baseUrl: string;
  preloaded?: PreloadedExperienceData | undefined;
  onReady?: (() => void) | undefined;
  onNavigate?: ((href: string) => void) | undefined;
}

export interface MountedExperience {
  setTheme?: (theme: ThemeMode) => void;
  setVariant?: (variant: ExperienceVariant) => boolean;
  setStep?: (step: number | null) => boolean;
  setSegment?: (segment: number | null) => boolean;
  setLayer?: (layer: number) => boolean;
  syncNavigation?: (params: URLSearchParams) => boolean;
  dispose: () => void;
}
