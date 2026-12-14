export interface MountExperienceOptions {
  viewId: "play" | "model" | "layer" | "arch" | "hardware";
  params: URLSearchParams;
  theme: "porcelain" | "basalt";
  baseUrl: string;
  onReady?: (() => void) | undefined;
  onNavigate?: ((href: string) => void) | undefined;
}

export interface MountedExperience {
  setTheme?: (theme: "porcelain" | "basalt") => void;
  dispose: () => void;
}

export function mountGlmExperience(
  host: HTMLElement,
  opts: MountExperienceOptions,
): Promise<MountedExperience>;
