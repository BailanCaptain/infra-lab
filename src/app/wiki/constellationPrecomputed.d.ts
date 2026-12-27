declare module "virtual:wiki-constellation-layout" {
  export interface PrecomputedConstellationLayoutData {
    readonly revision: string;
    readonly solverVersion: number;
    readonly pageIds: readonly string[];
    readonly coords: readonly number[];
    readonly edgeCount: number;
    readonly inputHash: string;
  }

  const precomputed: PrecomputedConstellationLayoutData | null;
  export default precomputed;
}
