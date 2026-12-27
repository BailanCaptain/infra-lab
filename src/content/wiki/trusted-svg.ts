/**
 * Unforgeable runtime registry for build-plugin-sanitized SVG diagram records.
 * Only Vite build-generated virtual modules call `registerBuildTrustedSvg`; untrusted JSON payloads
 * from `/api/wiki/*`, `ReviewPane`, or raw strings can never register entries here and always fall
 * back to full client-side `sanitizeDiagram` (`DOMParser` + whitelist + `XMLSerializer`).
 */

export const TRUSTED_SVG_SCOPE_PLACEHOLDER = "__WIKI_SVG_SCOPE__";

export interface BuildTrustedSvgRecord {
  readonly trustedSvg: string;
  readonly hasScopedIds: boolean;
  readonly sourceHash: string;
}

const trustedSvgByContent = new Map<string, BuildTrustedSvgRecord>();

/**
 * Called solely by build-emitted virtual wiki page / shared diagram modules.
 * Returns `trustedSvg` unchanged so existing `Map<string, string>` & `validateReaderPage`
 * contracts remain 100% compatible without duplicating raw SVG bytes in the bundle.
 */
export function registerBuildTrustedSvg(
  trustedSvg: string,
  hasScopedIds: boolean,
  sourceHash: string,
): string {
  if (!trustedSvgByContent.has(trustedSvg)) {
    trustedSvgByContent.set(trustedSvg, { trustedSvg, hasScopedIds, sourceHash });
  }
  return trustedSvg;
}

/** Look up a verified build-stamped SVG record (returns `undefined` for any untrusted string). */
export function lookupBuildTrustedSvg(svg: string | undefined): BuildTrustedSvgRecord | undefined {
  return svg ? trustedSvgByContent.get(svg) : undefined;
}

/** Test-only helper to clear registered trusted SVG records. */
export function clearBuildTrustedSvgRegistryForTest(): void {
  trustedSvgByContent.clear();
}
