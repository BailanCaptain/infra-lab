export interface MountPixelJourneyOptions {
  theme?: "porcelain" | "basalt" | undefined;
  baseUrl?: string | undefined;
  onReady?: (() => void) | undefined;
  onNavigate?: ((href: string) => void) | undefined;
}

export interface MountedPixelJourney {
  setTheme: (theme: "porcelain" | "basalt") => void;
  navigateToAct: (actNum: number) => void;
  dispose: () => void;
}

export function mountPixelJourney(
  host: HTMLElement,
  options?: MountPixelJourneyOptions,
): MountedPixelJourney;
