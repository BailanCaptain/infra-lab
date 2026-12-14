export interface MountExperienceOptions {
  viewId: "play" | "model" | "layer" | "arch" | "hardware";
  params: URLSearchParams;
  theme: "porcelain" | "basalt";
  baseUrl: string;
  onReady?: (() => void) | undefined;
  onNavigate?: ((href: string) => void) | undefined;
  onVariantChange?: ((variant: "8b" | "30b-a3b") => void) | undefined;
}

export interface MountedExperience {
  setTheme?: (theme: "porcelain" | "basalt") => void;
  setVariant?: (variant: "8b" | "30b-a3b") => boolean;
  dispose: () => void;
}

export function mountQwenExperience(
  host: HTMLElement,
  opts: MountExperienceOptions,
): Promise<MountedExperience>;
