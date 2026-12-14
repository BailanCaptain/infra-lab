// Section numbers are public URL fragments. Keep gaps when retiring a lesson.
export const SCENE_SECTIONS = {
  "token-flow": [0, 1, 2, 3],
  "model-compute": [0, 2, 3],
  "parallel-mechanism": [0, 1, 2, 3, 5, 6, 7],
  "inference-mechanism": [0, 1, 2, 6],
  "collective-communication": [0, 1, 2, 3, 4, 5, 6, 7, 8],
} as const;

export type SceneLessonId = keyof typeof SCENE_SECTIONS;

/** Shared by the reader and the link checker, without loading the renderers. */
export function parseScene(source: string) {
  const match = /^([a-z-]+)(?::(\d+))?$/.exec(source.trim());
  if (!match || !Object.hasOwn(SCENE_SECTIONS, match[1]!)) return;
  const id = match[1] as SceneLessonId;
  if (match[2] === undefined) {
    if (id === "token-flow" || id === "collective-communication") return { id, section: undefined };
    return;
  }
  const section = Number(match[2]);
  const available: readonly number[] = SCENE_SECTIONS[id];
  if (available.includes(section)) return { id, section };
}

export function sceneAnchorIds(source: string): string[] {
  const scene = parseScene(source);
  if (!scene) return [];
  const { id, section } = scene;
  const anchor = `scene-${id}`;
  if (section !== undefined) return [`${anchor}-${section}`];
  return id === "token-flow" ? [anchor, ...SCENE_SECTIONS[id].map((n) => `${anchor}-${n}`)] : [anchor];
}
