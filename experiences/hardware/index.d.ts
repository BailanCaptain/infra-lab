export interface MountExperienceOptions {
  viewId: "play" | "model" | "layer" | "arch" | "hardware";
  params: URLSearchParams;
  theme: "porcelain" | "basalt";
  baseUrl: string;
  /** Use the same GLBs, camera and placement overlay inside the inference workbench. */
  embedded?: boolean;
  onRank?: (rank: number) => void;
  onGroups?: (types: string[]) => void;
  onLevel?: (level: number | "cluster" | "pd-overview") => void;
  onPool?: (role: "prefill" | "decode") => void;
  onReady?: (() => void) | undefined;
  onModelError?: (() => void) | undefined;
  onNavigate?: ((href: string) => void) | undefined;
}

export interface MountedExperience {
  updateDeployment: (params: URLSearchParams, rank: number) => boolean;
  syncNavigation?: (params: URLSearchParams) => boolean;
  selectRank: (rank: number) => void;
  showLevel: (level: number | "cluster" | "pd-overview") => void;
  setDeploymentLayer: (layer: "placement" | "memory" | "communication") => void;
  resetView: () => void;
  zoom: (factor: number) => void;
  setTheme?: (theme: "porcelain" | "basalt") => void;
  setVariant?: (variant: "8b" | "30b-a3b") => boolean;
  dispose: () => void;
}

export function mountHardwareExperience(
  host: HTMLElement,
  opts: MountExperienceOptions,
): Promise<MountedExperience>;
