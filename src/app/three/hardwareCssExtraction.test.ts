import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("hardware ShadowRoot stylesheet", () => {
  it("injects the Vite inline import without embedding CSS in the viewer entry", () => {
    const entry = readFileSync("experiences/hardware/index.js", "utf8");
    expect(entry).toContain('import hardwareStyles from "./hardware.css?inline"');
    expect(entry).toContain("styleEl.textContent = hardwareStyles");
    expect(entry).toContain("shadowRoot.append(styleEl, rootEl)");
    expect(entry).not.toMatch(/HARDWARE_STUDIO_CSS|:host|\.hw-root\b|styleEl\.textContent\s*\+=/);
  });

  it("retains host, theme, deploy overlay and embedded preview rules", () => {
    const css = readFileSync("experiences/hardware/hardware.css", "utf8");
    expect(css).toMatch(/:host\s*\{/);
    expect(css).toContain(":host-context(html.is-theme-switching)");
    expect(css).toMatch(/\.hw-root\s*\{[^}]*--bg-canvas:\s*var\(--color-canvas,\s*#f7f6f2\)/i);
    expect(css).toMatch(
      /\.hw-root\[data-theme="basalt"\]\s*\{[^}]*--bg-canvas:\s*var\(--color-canvas,\s*#0f1117\)/i,
    );
    expect(css).toContain(".hw-top-hud");
    expect(css).toContain("#deploy-banner[hidden]");
    expect(css).toContain('.hw-root[data-theme="basalt"] .deploy-rank-tag.is-oom');
    expect(css).toContain('.hw-root[data-embedded][data-theme="basalt"] #deploy-label-lines path');
  });
});
