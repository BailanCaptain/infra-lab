import type { Model } from "./catalog";
import manifest from "./presets/manifest.json";

// Never resolve a local display name to a real, measured checkpoint. Dates
// in a public model name are retained as differences for the same family.
const byRepo = new Map(manifest.map((x) => [x.repo, x.name]));

export function publicModelName(m: Model): string | undefined {
  const { repo, revision, kind } = m.origin;
  return repo &&
    revision &&
    /^[a-f0-9]{40}$/.test(revision) &&
    (kind === "snapshot" || kind === "hub" || kind === "excerpt")
    ? byRepo.get(repo)
    : undefined;
}
