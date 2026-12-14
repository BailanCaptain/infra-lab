import type { ThemeMode } from "../../design/theme";

export type ExperienceViewId = "play" | "model" | "layer" | "arch" | "hardware";
export type ExperienceVariant = "8b" | "30b-a3b";

export interface MountExperienceOptions {
  viewId: ExperienceViewId;
  params: URLSearchParams;
  theme: ThemeMode;
  baseUrl: string;
  onReady?: (() => void) | undefined;
  onNavigate?: ((href: string) => void) | undefined;
}

export interface MountedExperience {
  setTheme?: (theme: ThemeMode) => void;
  setVariant?: (variant: ExperienceVariant) => boolean;
  dispose: () => void;
}
