/** Reader targets. Historical verification pins must never become execution targets. */
export const BASELINE_VERIFIED_TAG = "releases/v0.34.0" as const;
export const WIKI_VERSION_WINDOW = [BASELINE_VERIFIED_TAG, "main"] as const;

export function wikiTargetVersion(id: string, verified: readonly string[] = []) {
  const rfork = id === "rfork" || id.startsWith("rfork-");
  const mainOnly = verified.includes("main") && !verified.includes(BASELINE_VERIFIED_TAG);
  return rfork || mainOnly || id === "npu-op-timeout-seconds-b0b26172f243" ? "main" : "v0.34.0";
}
