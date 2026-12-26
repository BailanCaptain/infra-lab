import type { Location } from "react-router";

// Hash changes from the address bar (or a raw <a>) can all arrive with
// key "default". Give each such entry a separate identity without leaking
// URL contents into history state.
const directEntries = new WeakMap<Location, string>();
let serial = 0;

export function workbenchSessionKey(location: Location): string {
  const carried = (location.state as { studioSession?: string } | null)?.studioSession;
  if (typeof carried === "string" && carried && carried !== "default") return carried;
  if (location.key !== "default") return location.key;
  const existing = directEntries.get(location);
  if (existing) return existing;
  const key = `direct-${++serial}-${Math.random().toString(36).slice(2, 10)}`;
  directEntries.set(location, key);
  return key;
}
