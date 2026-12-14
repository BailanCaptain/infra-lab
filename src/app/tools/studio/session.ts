import type { Location } from "react-router";
import type { Model } from "../../../sim/modelspec/catalog";
import type { ModelFocus } from "../../model/ModelStructure";
import type { Configuration } from "./archive";
import type { Snapshot } from "./Review";

export interface StudioSession extends Configuration {
  base: Snapshot | undefined;
  imported: Model[];
  side: number;
  rank: number;
  focus: ModelFocus;
}

// Hash changes from the address bar (or a raw <a>) can all arrive with
// key "default". Give each such entry a separate identity, including when
// two URLs specify the same view but a different model. Don't use the URL
// as a history-state key: it may contain a pasted configuration.
const directEntries = new WeakMap<Location, string>();
let serial = 0;
export function studioSessionKey(location: Location) {
  const carried = location.state?.studioSession;
  if (typeof carried === "string" && carried && carried !== "default") return carried;
  if (location.key !== "default") return location.key;
  const existing = directEntries.get(location);
  if (existing) return existing;
  const key = `direct-${++serial}-${Math.random().toString(36).slice(2, 10)}`;
  directEntries.set(location, key);
  return key;
}

// Private drafts are retained in this JS context only. History contains an
// opaque navigation key, never a pasted command, file or quantization map.
const sessions = new Map<string, StudioSession>();
export function readSession(key: string) {
  return sessions.get(key);
}
export function rememberSession(key: string, state: StudioSession) {
  sessions.delete(key);
  sessions.set(key, state);
  if (sessions.size > 3) sessions.delete(sessions.keys().next().value!);
}

export function resetFocus(layer = 0): ModelFocus {
  return { view: 0, layer, step: 0, expert: null };
}
