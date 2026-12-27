import { expect, type Locator, type Page } from "@playwright/test";

export interface ErrorCollectorOptions {
  readonly ignoreFailedResource?: boolean | undefined;
}

/**
 * Collects uncaught `pageerror` and `console.error` entries for a test page.
 */
export function attachErrorCollector(page: Page, opts?: ErrorCollectorOptions): string[] {
  const errors: string[] = [];
  const ignoreFailedResource = opts?.ignoreFailedResource === true;
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (ignoreFailedResource && text.includes("Failed to load resource")) return;
    errors.push(`console.error: ${text}`);
  });
  return errors;
}

/**
 * Returns a human-readable horizontal overflow diagnostic if `scrollWidth > innerWidth`,
 * or `null` when the viewport has zero horizontal overflow.
 */
export async function detectHorizontalOverflow(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const sw = document.documentElement.scrollWidth;
    if (sw <= vw) return null;
    const offenders = [...document.querySelectorAll("*")]
      .filter((el) => {
        if (el.getBoundingClientRect().right <= vw + 0.5) return false;
        let cur = el.parentElement;
        while (cur && cur !== document.documentElement) {
          const ov = getComputedStyle(cur).overflowX;
          if (ov === "auto" || ov === "scroll" || ov === "hidden" || ov === "clip") return false;
          cur = cur.parentElement;
        }
        return true;
      })
      .slice(0, 8)
      .map((el) => {
        const r = el.getBoundingClientRect();
        const cls = [...el.classList].join(".");
        return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}[w=${Math.round(r.width)},r=${Math.round(r.right)}]`;
      });
    return `scrollWidth=${sw} > innerWidth=${vw}; offenders: ${offenders.join(", ")}`;
  });
}

/**
 * Asserts the current page has zero horizontal document overflow at the active viewport width.
 */
export async function assertNoHorizontalOverflow(page: Page, contextLabel?: string): Promise<void> {
  const detail = await detectHorizontalOverflow(page);
  const label = contextLabel ?? `${page.url()}@${page.viewportSize()?.width ?? "?"}px`;
  expect(detail, `horizontal overflow on ${label} (${detail ?? ""})`).toBeNull();
}

/**
 * Scrubs an embedded `<WikiScene>` range slider to a target timestamp in seconds.
 */
export async function scrubScene(figure: Locator, seconds: number): Promise<void> {
  await figure.getByRole("slider").evaluate((el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) {
      setter.call(el, String(value));
    } else {
      (el as HTMLInputElement).value = String(value);
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, seconds);
}

/**
 * Verifies a cutaway `.webp` PLATE embedded inside `figure.wiki-diagram[data-diagram=...]`
 * decodes cleanly with natural and rendered dimensions exceeding 500x100px.
 */
export async function assertCutawayPlateLoaded(page: Page, diagramId: string): Promise<Locator> {
  const figure = page.locator(`figure.wiki-diagram[data-diagram="${diagramId}"]`);
  await expect(figure, `${diagramId} figure visible`).toBeVisible();
  await expect(figure, `${diagramId} status ok`).toHaveAttribute("data-status", "ok");
  await figure.scrollIntoViewIfNeeded();

  const metrics = await figure.evaluate(async (el) => {
    const img = el.querySelector("svg image");
    if (!img) return { found: false as const };
    const href = img.getAttribute("href") ?? img.getAttribute("xlink:href") ?? "";
    const rect = img.getBoundingClientRect();
    const resolvedUrl = new URL(href, document.baseURI).href;
    const decoded = await new Promise<{ ok: boolean; naturalWidth: number; naturalHeight: number }>(
      (resolve) => {
        const probe = new Image();
        probe.onload = () =>
          resolve({ ok: true, naturalWidth: probe.naturalWidth, naturalHeight: probe.naturalHeight });
        probe.onerror = () => resolve({ ok: false, naturalWidth: 0, naturalHeight: 0 });
        probe.src = resolvedUrl;
      },
    );
    return {
      found: true as const,
      href,
      renderedWidth: rect.width,
      renderedHeight: rect.height,
      ...decoded,
    };
  });

  expect(metrics.found, `${diagramId}: expected <svg><image>`).toBe(true);
  if (!metrics.found) return figure;
  expect(metrics.href, `${diagramId}: expected .webp href`).toMatch(/\.webp$/);
  expect(metrics.ok, `${diagramId}: failed to decode ${metrics.href}`).toBe(true);
  expect(metrics.naturalWidth, `${diagramId}: naturalWidth > 500`).toBeGreaterThan(500);
  expect(metrics.naturalHeight, `${diagramId}: naturalHeight > 100`).toBeGreaterThan(100);
  expect(metrics.renderedWidth, `${diagramId}: rendered bbox width > 500`).toBeGreaterThan(500);
  expect(metrics.renderedHeight, `${diagramId}: rendered bbox height > 100`).toBeGreaterThan(100);
  return figure;
}

/**
 * Verifies every `<text>` inside SVGs matching `selector` stays within the SVG `viewBox`.
 */
export async function assertSvgTextsInsideViewBox(
  page: Page,
  selector: string,
  label: string,
  tolerancePx = 2,
): Promise<void> {
  const result = await page.evaluate(
    ({ sel, tol }) => {
      const svgs = Array.from(document.querySelectorAll<SVGSVGElement>(sel));
      if (svgs.length === 0) {
        return { svgCount: 0, textCount: 0, overflows: [`No SVG matched selector: ${sel}`] };
      }
      let textCount = 0;
      const overflows: string[] = [];
      for (const [idx, svg] of svgs.entries()) {
        const vbAttr = svg.getAttribute("viewBox") ?? "";
        const [vx = 0, vy = 0, vw = 0, vh = 0] = vbAttr
          .trim()
          .split(/[\s,]+/)
          .map(Number);
        if (vw <= 0 || vh <= 0) {
          overflows.push(`SVG#${idx} missing valid viewBox: "${vbAttr}"`);
          continue;
        }
        const svgCtm = svg.getScreenCTM();
        for (const el of Array.from(svg.querySelectorAll("text"))) {
          const textVal = (el.textContent ?? "").trim();
          if (!textVal) continue;
          textCount += 1;
          const box = el.getBBox();
          if (box.width === 0 && box.height === 0) continue;
          const elCtm = el.getScreenCTM();
          let minX = box.x;
          let minY = box.y;
          let maxX = box.x + box.width;
          let maxY = box.y + box.height;
          if (svgCtm && elCtm) {
            const rel = svgCtm.inverse().multiply(elCtm);
            const corners = [
              new DOMPoint(box.x, box.y).matrixTransform(rel),
              new DOMPoint(box.x + box.width, box.y).matrixTransform(rel),
              new DOMPoint(box.x, box.y + box.height).matrixTransform(rel),
              new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(rel),
            ];
            minX = Math.min(...corners.map((p) => p.x));
            minY = Math.min(...corners.map((p) => p.y));
            maxX = Math.max(...corners.map((p) => p.x));
            maxY = Math.max(...corners.map((p) => p.y));
          }
          if (minX < vx - tol || minY < vy - tol || maxX > vx + vw + tol || maxY > vy + vh + tol) {
            overflows.push(
              `SVG#${idx} "${textVal}" bbox(${minX.toFixed(1)},${minY.toFixed(1)},${maxX.toFixed(1)},${maxY.toFixed(1)}) vs viewBox(${vx},${vy},${vw},${vh})`,
            );
          }
        }
      }
      return { svgCount: svgs.length, textCount, overflows };
    },
    { sel: selector, tol: tolerancePx },
  );

  expect(result.svgCount, `${label}: expected at least 1 SVG`).toBeGreaterThan(0);
  expect(result.textCount, `${label}: expected SVG <text> nodes`).toBeGreaterThan(0);
  expect(result.overflows, `${label}: SVG text overflow detected`).toEqual([]);
}

/**
 * Verifies no two `<text>` nodes inside SVGs matching `selector` overlap pairwise.
 */
export async function assertSvgTextsNoPairwiseCollision(
  page: Page,
  selector: string,
  label: string,
  opts?: { readonly textStartsWith?: string | undefined; readonly overlapPx?: number | undefined },
): Promise<void> {
  const result = await page.evaluate(
    ({ sel, prefix, overlapThreshold }) => {
      const svgs = Array.from(document.querySelectorAll<SVGSVGElement>(sel));
      if (svgs.length === 0) {
        return { svgCount: 0, textCount: 0, collisions: [`No SVG matched selector: ${sel}`] };
      }
      let textCount = 0;
      const collisions: string[] = [];
      for (const [idx, svg] of svgs.entries()) {
        const items = Array.from(svg.querySelectorAll("text"))
          .map((el) => ({
            text: (el.textContent ?? "").trim(),
            rect: el.getBoundingClientRect(),
          }))
          .filter(
            (item) =>
              item.text.length > 0 &&
              (!prefix || item.text.startsWith(prefix)) &&
              item.rect.width > 0.5 &&
              item.rect.height > 0.5,
          );
        textCount += items.length;

        for (let i = 0; i < items.length; i += 1) {
          for (let j = i + 1; j < items.length; j += 1) {
            const a = items[i];
            const b = items[j];
            if (!a || !b) continue;
            const overlapX = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
            const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
            if (overlapX > overlapThreshold && overlapY > overlapThreshold) {
              collisions.push(
                `SVG#${idx} "${a.text}" overlaps "${b.text}" (${overlapX.toFixed(1)}×${overlapY.toFixed(1)}px)`,
              );
            }
          }
        }
      }
      return { svgCount: svgs.length, textCount, collisions };
    },
    {
      sel: selector,
      prefix: opts?.textStartsWith ?? "",
      overlapThreshold: opts?.overlapPx ?? 1.5,
    },
  );

  expect(result.svgCount, `${label}: expected at least 1 SVG`).toBeGreaterThan(0);
  expect(result.textCount, `${label}: expected matching SVG <text> nodes`).toBeGreaterThan(0);
  expect(result.collisions, `${label}: SVG <text> pairwise collision detected`).toEqual([]);
}

export interface DiagramSvgIssueReport {
  readonly svgCount: number;
  readonly textCount: number;
  readonly overflows: string[];
  readonly collisions: string[];
  readonly pageOverflow: boolean;
}

/**
 * Inspects every `.wiki-diagram svg` on the page for missing viewBox, container overflow,
 * `<text>` clipping against viewBox or enclosing `<rect>`, and pairwise `<text>` collisions.
 */
export async function collectDiagramSvgIssues(page: Page, pageId: string): Promise<DiagramSvgIssueReport> {
  const report = await page.evaluate(() => {
    const svgs = Array.from(document.querySelectorAll<SVGSVGElement>(".wiki-diagram svg"));
    const overflows: string[] = [];
    const collisions: string[] = [];
    let textCount = 0;

    for (const [idx, svg] of svgs.entries()) {
      const figure = svg.closest("figure.wiki-diagram");
      const diagramId = figure?.getAttribute("data-diagram") ?? `svg#${idx}`;
      const vbAttr = svg.getAttribute("viewBox") ?? "";
      const [vx = 0, vy = 0, vw = 0, vh = 0] = vbAttr
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (vw <= 0 || vh <= 0) {
        overflows.push(`${diagramId}: missing valid viewBox "${vbAttr}"`);
        continue;
      }

      const svgRect = svg.getBoundingClientRect();
      const scrollWrap = svg.closest<HTMLElement>(".wiki-diagram-svg");
      const wrapOverflowX = scrollWrap ? getComputedStyle(scrollWrap).overflowX : "";
      const isScrollableDiagram =
        Boolean(scrollWrap) && (wrapOverflowX === "auto" || wrapOverflowX === "scroll");
      const canvasEl = svg.closest(".wiki-diagram-canvas") ?? figure;
      const canvasRect = canvasEl?.getBoundingClientRect();
      if (svgRect.width <= 0 || svgRect.height <= 0) {
        overflows.push(`${diagramId}: zero SVG bounding rect`);
      }
      if (isScrollableDiagram && scrollWrap && canvasRect) {
        const wrapRect = scrollWrap.getBoundingClientRect();
        if (wrapRect.right > canvasRect.right + 4) {
          overflows.push(
            `${diagramId}: scroll wrapper right (${wrapRect.right.toFixed(1)}) overflows container (${canvasRect.right.toFixed(1)})`,
          );
        }
      } else if (!isScrollableDiagram && canvasRect && svgRect.right > canvasRect.right + 4) {
        overflows.push(
          `${diagramId}: SVG right (${svgRect.right.toFixed(1)}) overflows container (${canvasRect.right.toFixed(1)})`,
        );
      }

      const svgCtm = svg.getScreenCTM();
      const rects = Array.from(svg.querySelectorAll("rect"))
        .map((r) => ({
          rx: Number(r.getAttribute("x") ?? "0"),
          ry: Number(r.getAttribute("y") ?? "0"),
          rw: Number(r.getAttribute("width") ?? "0"),
          rh: Number(r.getAttribute("height") ?? "0"),
          fill: (r.getAttribute("fill") ?? "").trim().toLowerCase(),
        }))
        .filter((r) => r.fill !== "none" && r.rw >= 80 && r.rh >= 28 && r.rw < vw - 4);

      const texts = Array.from(svg.querySelectorAll("text"));
      const boxes: { text: string; left: number; top: number; right: number; bottom: number }[] = [];
      for (const el of texts) {
        const val = (el.textContent ?? "").trim();
        if (!val) continue;
        textCount += 1;
        const b = el.getBBox();
        if (b.width === 0 && b.height === 0) continue;
        const elCtm = el.getScreenCTM();
        let minX = b.x;
        let minY = b.y;
        let maxX = b.x + b.width;
        let maxY = b.y + b.height;
        if (svgCtm && elCtm) {
          const rel = svgCtm.inverse().multiply(elCtm);
          const corners = [
            new DOMPoint(b.x, b.y).matrixTransform(rel),
            new DOMPoint(b.x + b.width, b.y).matrixTransform(rel),
            new DOMPoint(b.x, b.y + b.height).matrixTransform(rel),
            new DOMPoint(b.x + b.width, b.y + b.height).matrixTransform(rel),
          ];
          minX = Math.min(...corners.map((p) => p.x));
          minY = Math.min(...corners.map((p) => p.y));
          maxX = Math.max(...corners.map((p) => p.x));
          maxY = Math.max(...corners.map((p) => p.y));
        }
        if (minX < vx - 3 || minY < vy - 3 || maxX > vx + vw + 3 || maxY > vy + vh + 3) {
          overflows.push(
            `${diagramId} "${val}" bbox(${minX.toFixed(1)},${minY.toFixed(1)},${maxX.toFixed(1)},${maxY.toFixed(1)}) vs viewBox(${vx},${vy},${vw},${vh})`,
          );
        }
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const host = rects
          .filter((rc) => cx >= rc.rx && cx <= rc.rx + rc.rw && cy >= rc.ry && cy <= rc.ry + rc.rh)
          .sort((a, b2) => a.rw * a.rh - b2.rw * b2.rh)[0];
        if (host && (minX < host.rx - 3 || maxX > host.rx + host.rw + 3)) {
          overflows.push(
            `${diagramId} "${val}" x[${minX.toFixed(1)}..${maxX.toFixed(1)}] overflows host rect x[${host.rx}..${host.rx + host.rw}]`,
          );
        }
        const r = el.getBoundingClientRect();
        if (r.width > 1 && r.height > 1) {
          boxes.push({
            text: val,
            left: r.left + 1.5,
            top: r.top + 1.5,
            right: r.right - 1.5,
            bottom: r.bottom - 1.5,
          });
        }
      }
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i];
          const b = boxes[j];
          if (!a || !b) continue;
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 3 && oy > 3) {
            collisions.push(
              `${diagramId}: "${a.text}" <-> "${b.text}" (${ox.toFixed(1)}x${oy.toFixed(1)}px)`,
            );
          }
        }
      }
    }

    return {
      svgCount: svgs.length,
      textCount,
      overflows,
      collisions,
      pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  });

  expect(report.svgCount, `${pageId}: expected >= 1 SVG diagram`).toBeGreaterThan(0);
  expect(report.textCount, `${pageId}: expected SVG text labels`).toBeGreaterThan(0);
  return {
    ...report,
    overflows: report.overflows.map((s) => `[${pageId}] ${s}`),
    collisions: report.collisions.map((s) => `[${pageId}] ${s}`),
  };
}

/**
 * Asserts every `.wiki-diagram svg` on the page is free of text clipping, box overflows,
 * pairwise collisions, and horizontal page overflow.
 */
export async function assertDiagramSvgsClean(page: Page, pageId: string): Promise<void> {
  const report = await collectDiagramSvgIssues(page, pageId);
  expect(report.pageOverflow, `${pageId}: horizontal page overflow`).toBe(false);
  expect(report.overflows, `${pageId}: SVG overflows`).toEqual([]);
  expect(report.collisions, `${pageId}: SVG text collisions`).toEqual([]);
}

/**
 * Expands the collapsed `对照源码` details section and asserts the 4-version matrix
 * (`v0.30.0`, `v0.32.0rc`, `v0.34.0`, `main`) renders inside a valid table.
 */
export async function expandAndVerifySourceMatrix(page: Page, pageId: string): Promise<Locator> {
  const details = page
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: "对照源码" }) })
    .first();
  const summary = details.locator("summary").first();
  await expect(summary, `${pageId}: 对照源码 summary visible`).toBeVisible();
  await summary.scrollIntoViewIfNeeded();
  if ((await details.getAttribute("open")) === null) {
    await summary.click();
  }
  await expect(details, `${pageId}: 对照源码 expanded`).toHaveAttribute("open", "");
  await expect(details, `${pageId}: contains v0.30.0`).toContainText("v0.30.0");
  await expect(details, `${pageId}: contains v0.32.0rc`).toContainText("v0.32.0rc");
  await expect(details, `${pageId}: contains v0.34.0`).toContainText("v0.34.0");
  await expect(details, `${pageId}: contains main`).toContainText("main");
  const versionMatrixCount = await details.locator("table").filter({ hasText: "v0.30.0" }).count();
  expect(versionMatrixCount, `${pageId}: expected 4-column version matrix table`).toBeGreaterThan(0);
  return details;
}
