export interface MountExperienceOptions {
  viewId: "play" | "model" | "layer" | "arch" | "hardware";
  params: URLSearchParams;
  theme: "porcelain" | "basalt";
  baseUrl: string;
  siteMode?: boolean;
  onReady?: (() => void) | undefined;
  onNavigate?: ((href: string) => void) | undefined;
  onVariantChange?: ((variant: "8b" | "30b-a3b") => void) | undefined;
  onStepChange?: ((step: number) => void) | undefined;
}

export interface MountedExperience {
  setTheme?: (theme: "porcelain" | "basalt") => void;
  setVariant?: (variant: "8b" | "30b-a3b") => boolean;
  setStep?: (step: number) => boolean;
  dispose: () => void;
}

export function mountQwenExperience(
  host: HTMLElement,
  opts: MountExperienceOptions,
): Promise<MountedExperience>;
