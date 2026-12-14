/**
 * Chromium 真实渲染几何门禁：检查 wiki/diagrams/*.svg 的画布越界、内框文字溢出、文字重叠、最小字号（≥12px），
 * 以及 PLATE 宽高比/透明靶心/引线歪斜与跨栏、纯矢量 z-order 遮挡箭头与连线横穿文字。
 * 用法：pnpm wiki:svg-geometry [diagram-id ...]
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

/**
 * 存量 CORE_26 页面配图对齐检查临时豁免清单（仅豁免新增对齐/宽高比/穿字/遮挡门禁，不豁免既有越界/重叠/字号检查）。
 * 对应 `src/content/wiki/toc.ts` 的 `CORE_26_IDS`，按 #3/#4 联动防白干规则冻结不动，待 #4 图文裁决单清零。
 */
export const FROZEN_CORE_26_ALIGN_ALLOWLIST: ReadonlySet<string> = new Set([
  // CORE_26 PLATEs (frozen pending #4)
  "ascend-fa-plate-cutaway",
  "continuous-batching-plate-revolving-bar",
  "hardware-plate-slot-die-cutaway",
  "hf-plate-folder-cutaway",
  "hf-plate-moe-cutaway",
  "mem-prof-plate-cutaway",
  "onboarding-plate-five-dims",
  "onboarding-plate-weight-fork",
  "quantization-plate-mc2-dispatch",
  "quantization-plate-scale-hook",
  "request-overview-plate-terrains",
  "request-plate-two-rounds",
  "roofline-plate-millstone-straw-hopper",
  // CORE_26 vector SVGs with pre-existing alignment defects (frozen pending #4)
  "attention-causal",
  "dp-fig-width-and-escort",
  "expert-parallel-assign-qwen3",
  "mem-prof-fig-external-interference",
  "prefill-fig-prompt-logprobs",
  "tensor-parallel-forward-qwen3",
]);

interface SvgDefect {
  file: string;
  issues: string[];
}

const BROWSER_SCAN_EXPR = `(() => {
  const svg = document.querySelector("svg");
  if (!svg) return ["missing <svg> root"];
  const out = [];

  const vb = svg.viewBox && svg.viewBox.baseVal;
  const vw = vb && vb.width > 0 ? vb.width : Number(svg.getAttribute("width")) || 900;
  const vh = vb && vb.height > 0 ? vb.height : Number(svg.getAttribute("height")) || 600;
  const vx = vb ? vb.x : 0;
  const vy = vb ? vb.y : 0;

  const svgCtm = svg.getScreenCTM();
  function toRootBox(el) {
    const b = el.getBBox();
    if (b.width <= 0 && b.height <= 0) return null;
    const m = el.getScreenCTM();
    if (!svgCtm || !m) return { x: b.x, y: b.y, width: b.width, height: b.height };
    const rel = svgCtm.inverse().multiply(m);
    const pts = [
      new DOMPoint(b.x, b.y).matrixTransform(rel),
      new DOMPoint(b.x + b.width, b.y).matrixTransform(rel),
      new DOMPoint(b.x, b.y + b.height).matrixTransform(rel),
      new DOMPoint(b.x + b.width, b.y + b.height).matrixTransform(rel),
    ];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  const rects = Array.from(svg.querySelectorAll("rect"))
    .filter((r) => !r.closest("defs, clipPath, mask, pattern"))
    .map((r) => ({ el: r, box: toRootBox(r) }))
    .filter((r) => Boolean(r.box && r.box.width >= 36 && r.box.height >= 16));

  const texts = Array.from(svg.querySelectorAll("text")).filter(
    (t) => !t.closest("defs, clipPath, mask") && (t.textContent || "").trim().length > 0,
  );

  const textBoxes = [];

  for (const t of texts) {
    const label = (t.textContent || "").trim().slice(0, 32);
    const fsAttr = t.getAttribute("font-size") || window.getComputedStyle(t).fontSize;
    const fs = Number.parseFloat(fsAttr || "14");
    if (Number.isFinite(fs) && fs < 11.95) {
      out.push('font-size < 12px (' + fs + 'px): "' + label + '"');
    }
    const effScale = vw > 0 ? Math.min(1, 1080 / vw) : 1;
    const effFs = fs * effScale;
    if (Number.isFinite(effFs) && effFs < 10.95) {
      out.push(
        'effective desktop font-size < 11px (' + effFs.toFixed(1) + 'px @1080px, raw ' +
        fs + 'px in vw=' + vw + '): "' + label + '"',
      );
    }
    const tb = toRootBox(t);
    if (!tb) continue;
    textBoxes.push({ label, box: tb });

    if (
      tb.x < vx - 3.5 ||
      tb.y < vy - 3.5 ||
      tb.x + tb.width > vx + vw + 3.5 ||
      tb.y + tb.height > vy + vh + 3.5
    ) {
      out.push(
        'viewBox overflow [' + tb.x.toFixed(1) + ',' + tb.y.toFixed(1) + ' ' +
        tb.width.toFixed(1) + 'x' + tb.height.toFixed(1) + ' vs ' + vw + 'x' + vh + ']: "' + label + '"',
      );
    }

    const cx = tb.x + tb.width / 2;
    const cy = tb.y + tb.height / 2;
    const candidates = rects
      .filter(
        ({ box: rb }) =>
          cx >= rb.x + 1 && cx <= rb.x + rb.width - 1 && cy >= rb.y + 1 && cy <= rb.y + rb.height - 1,
      )
      .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height);

    const host = candidates[0];
    if (host) {
      const rb = host.box;
      if (rb.width >= 80 && rb.height >= 22) {
        if (tb.x < rb.x - 4.0 || tb.x + tb.width > rb.x + rb.width + 4.0) {
          out.push(
            'hostRect X overflow (text [' + tb.x.toFixed(1) + '..' + (tb.x + tb.width).toFixed(1) +
            '] vs rect [' + rb.x.toFixed(1) + '..' + (rb.x + rb.width).toFixed(1) + ']): "' + label + '"',
          );
        }
      }
    }
  }

  for (let i = 0; i < textBoxes.length; i++) {
    for (let j = i + 1; j < textBoxes.length; j++) {
      const a = textBoxes[i].box;
      const b = textBoxes[j].box;
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      const minH = Math.min(a.height, b.height);
      const minW = Math.min(a.width, b.width);
      if (ox > Math.min(14, minW * 0.4) && oy > minH * 0.45) {
        out.push(
          'text collision (' + ox.toFixed(1) + 'x' + oy.toFixed(1) + 'px): "' +
          textBoxes[i].label + '" <-> "' + textBoxes[j].label + '"',
        );
      }
    }
  }

  return out;
})()`;

const BROWSER_ALIGN_SCAN_EXPR = `(async () => {
  const svg = document.querySelector("svg");
  if (!svg) return [];
  const out = [];
  const vb = svg.viewBox && svg.viewBox.baseVal;
  const vw = vb && vb.width > 0 ? vb.width : Number(svg.getAttribute("width")) || 900;
  const svgCtm = svg.getScreenCTM();
  if (!svgCtm) return out;
  const rootInv = svgCtm.inverse();
  const toRootPt = (el, x, y) => {
    const m = el.getScreenCTM();
    if (!m) return { x, y };
    return new DOMPoint(x, y).matrixTransform(rootInv.multiply(m));
  };
  const toRootBox = (el) => {
    const b = el.getBBox();
    if (b.width <= 0 && b.height <= 0) return null;
    const pts = [
      toRootPt(el, b.x, b.y),
      toRootPt(el, b.x + b.width, b.y),
      toRootPt(el, b.x, b.y + b.height),
      toRootPt(el, b.x + b.width, b.y + b.height),
    ];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  };
  const vis = (el) => !el.closest("defs, marker, clipPath, mask, pattern, symbol");
  const imgEl = svg.querySelector("image");

  if (imgEl) {
    // ---- PLATE checks: aspect ratio, transparent target dot, leader skew & callout column ----
    const href = imgEl.getAttribute("href") || imgEl.getAttribute("xlink:href") || "";
    const ix = Number(imgEl.getAttribute("x") || "0");
    const iy = Number(imgEl.getAttribute("y") || "0");
    const iwBox = Number(imgEl.getAttribute("width") || "0");
    const ihBox = Number(imgEl.getAttribute("height") || "0");
    const par = (imgEl.getAttribute("preserveAspectRatio") || "xMidYMid meet").trim();

    if (href && iwBox > 0 && ihBox > 0) {
      const imgUrl = href.startsWith("data:") || href.startsWith("file:") || href.startsWith("http")
        ? href
        : href.startsWith("./")
          ? "/" + href.slice(2)
          : href;
      const loaded = await new Promise((resolve) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = imgUrl;
      });
      if (!loaded) {
        out.push("plate <image> failed to load: " + href);
      } else {
        const nw = loaded.naturalWidth;
        const nh = loaded.naturalHeight;
        const sc = Math.min(iwBox / nw, ihBox / nh);
        const dw = nw * sc;
        const dh = nh * sc;
        const ox = ix + (iwBox - dw) / 2;
        const oy = iy + (ihBox - dh) / 2;
        const gapX = (iwBox - dw) / 2;
        const gapY = (ihBox - dh) / 2;
        const maxGap = Math.max(gapX, gapY);
        if (!par.includes("none") && maxGap > 1.5) {
          out.push(
            "plate <image> aspect mismatch (box " + iwBox + "x" + ihBox + " vs webp " + nw + "x" + nh +
            ", meet gap " + maxGap.toFixed(1) + "px > 1.5px)",
          );
        }
        const canvas = document.createElement("canvas");
        canvas.width = nw;
        canvas.height = nh;
        const ctx = canvas.getContext("2d");
        let pixels = null;
        if (ctx) {
          ctx.drawImage(loaded, 0, 0);
          pixels = ctx.getImageData(0, 0, nw, nh).data;
        }
        const circles = Array.from(svg.querySelectorAll("circle")).filter(vis).map((c) => {
          const p = toRootPt(c, c.cx.baseVal.value, c.cy.baseVal.value);
          return {
            x: p.x,
            y: p.y,
            r: c.r.baseVal.value,
            col: (c.getAttribute("stroke") || c.getAttribute("fill") || "").trim().toLowerCase(),
          };
        });
        if (pixels) {
          for (const c of circles) {
            if (c.r < 3.5 || c.r > 6.5) continue;
            if (c.x < ix - 12 || c.x > ix + iwBox + 12 || c.y < iy - 12 || c.y > iy + ihBox + 12) continue;
            if (c.x < ox || c.x > ox + dw || c.y < oy || c.y > oy + dh) {
              out.push("plate target dot in letterbox (" + Math.round(c.x) + "," + Math.round(c.y) + ")");
              continue;
            }
            let maxAlpha = 0;
            for (let dx = -1; dx <= 1; dx++) {
              for (let dy = -1; dy <= 1; dy++) {
                const px = Math.floor((c.x + dx - ox) / sc);
                const py = Math.floor((c.y + dy - oy) / sc);
                if (px >= 0 && px < nw && py >= 0 && py < nh) {
                  const a = pixels[(py * nw + px) * 4 + 3];
                  if (a > maxAlpha) maxAlpha = a;
                }
              }
            }
            if (maxAlpha < 40) {
              out.push(
                "plate target dot on transparent background (" + Math.round(c.x) + "," + Math.round(c.y) +
                ", alpha=" + maxAlpha + ")",
              );
            }
          }
        }
        // Leader skew & callout column checks
        const badges = circles.filter((c) => c.r >= 6.5 && (c.y < iy || c.y > iy + ihBox)).map((c) => ({
          ...c,
          band: c.y < iy ? "top" : "bot",
          colX0: 0,
          colX1: vw,
        }));
        for (const band of ["top", "bot"]) {
          const bs = badges.filter((b) => b.band === band).sort((a, b) => a.x - b.x);
          for (let i = 0; i < bs.length; i++) {
            bs[i].colX0 = Math.max(0, bs[i].x - 14);
            bs[i].colX1 = i + 1 < bs.length ? bs[i + 1].x - 12 : vw;
          }
        }
        const leaders = [];
        for (const el of Array.from(svg.querySelectorAll("line, path, polyline")).filter(vis)) {
          const cs = getComputedStyle(el);
          if (el.tagName === "path" && cs.fill !== "none") continue;
          let len = 0;
          try { len = el.getTotalLength(); } catch { continue; }
          if (!(len > 20)) continue;
          const p0 = el.getPointAtLength(0);
          const p1 = el.getPointAtLength(len);
          const A = toRootPt(el, p0.x, p0.y);
          const B = toRootPt(el, p1.x, p1.y);
          if (el.tagName === "line") {
            const dx = Math.abs(A.x - B.x);
            const dy = Math.abs(A.y - B.y);
            if ((dx > 0.2 && dx <= 4 && dy > 15) || (dy > 0.2 && dy <= 4 && dx > 15)) {
              out.push(
                "plate leader skew (" + Math.min(dx, dy).toFixed(1) + "px): " +
                Math.round(A.x) + "," + Math.round(A.y) + "->" + Math.round(B.x) + "," + Math.round(B.y),
              );
            }
          }
          const col = (el.getAttribute("stroke") || "").trim().toLowerCase();
          if (!col) continue;
          let band = null;
          let outer = null;
          if (Math.min(A.y, B.y) <= iy + 15 && Math.max(A.y, B.y) > iy + 15) {
            band = "top";
            outer = A.y < B.y ? A : B;
          } else if (Math.max(A.y, B.y) >= iy + ihBox - 15 && Math.min(A.y, B.y) < iy + ihBox - 15) {
            band = "bot";
            outer = A.y > B.y ? A : B;
          }
          if (band && outer) leaders.push({ band, ox: outer.x, oy: outer.y, col });
        }
        for (const band of ["top", "bot"]) {
          const matched = [];
          for (const ld of leaders.filter((l) => l.band === band)) {
            const cands = badges.filter((b) => b.band === band && b.col === ld.col);
            if (cands.length === 1) {
              const b = cands[0];
              matched.push({ b, ld });
              if (ld.ox < b.colX0 - 2 || ld.ox > b.colX1 + 2) {
                out.push(
                  "plate leader outside callout column (" + band + " " + ld.col + " ox=" + Math.round(ld.ox) +
                  " vs [" + Math.round(b.colX0) + ".." + Math.round(b.colX1) + "])",
                );
              }
            }
          }
          for (let i = 0; i < matched.length; i++) {
            for (let j = i + 1; j < matched.length; j++) {
              const a = matched[i];
              const b = matched[j];
              if ((a.b.x < b.b.x && a.ld.ox > b.ld.ox + 2) || (a.b.x > b.b.x && a.ld.ox < b.ld.ox - 2)) {
                out.push(
                  "plate leader columns swapped (" + band + " " + a.ld.col + "@" + Math.round(a.ld.ox) +
                  " <-> " + b.ld.col + "@" + Math.round(b.ld.ox) + ")",
                );
              }
            }
          }
        }
      }
    }
    return out;
  }

  // ---- Pure-vector checks: z-order occluded arrowhead & connector crossing text ----
  const all = Array.from(svg.querySelectorAll("rect, line, path, polyline, text")).filter(vis);
  const opaqueRects = [];
  const textList = [];
  all.forEach((el, idx) => {
    if (el.tagName === "rect") {
      const cs = getComputedStyle(el);
      const fo = Number.parseFloat(el.getAttribute("fill-opacity") ?? cs.fillOpacity ?? "1");
      const op = Number.parseFloat(el.getAttribute("opacity") ?? cs.opacity ?? "1");
      const b = toRootBox(el);
      if (b && cs.fill && cs.fill !== "none" && fo * op >= 0.7) {
        opaqueRects.push({ idx, b });
      }
    } else if (el.tagName === "text") {
      const txt = (el.textContent || "").trim();
      const b = txt ? toRootBox(el) : null;
      if (b && b.width >= 16 && b.height >= 8) {
        textList.push({ idx, b, txt: txt.slice(0, 28) });
      }
    }
  });

  all.forEach((el, idx) => {
    if (el.tagName !== "line" && el.tagName !== "path" && el.tagName !== "polyline") return;
    const cs = getComputedStyle(el);
    if (el.tagName === "path" && cs.fill !== "none") return;
    const me = el.getAttribute("marker-end") || cs.markerEnd;
    const ms = el.getAttribute("marker-start") || cs.markerStart;
    const hasEnd = Boolean(me && me !== "none");
    const hasStart = Boolean(ms && ms !== "none");
    let len = 0;
    try { len = el.getTotalLength(); } catch { return; }
    if (!(len >= 12)) return;

    if (hasEnd || hasStart) {
      const checkTip = (pt, which) => {
        for (const r of opaqueRects) {
          if (
            r.idx > idx &&
            pt.x > r.b.x + 2 &&
            pt.x < r.b.x + r.b.width - 2 &&
            pt.y > r.b.y + 2 &&
            pt.y < r.b.y + r.b.height - 2
          ) {
            out.push(
              "arrowhead occluded by later rect (" + which + " at " + Math.round(pt.x) + "," + Math.round(pt.y) + ")",
            );
            break;
          }
        }
      };
      if (hasEnd) {
        const b = el.getPointAtLength(len);
        checkTip(toRootPt(el, b.x, b.y), "end");
      }
      if (hasStart) {
        const a = el.getPointAtLength(0);
        checkTip(toRootPt(el, a.x, a.y), "start");
      }
    }

    const dash = (el.getAttribute("stroke-dasharray") || cs.strokeDasharray || "none").trim();
    const sw = Number.parseFloat(cs.strokeWidth || "1") || 1;
    const op = Number.parseFloat(el.getAttribute("opacity") ?? cs.opacity ?? "1");
    const st = (el.getAttribute("stroke") || cs.stroke || "").toLowerCase();
    const isMutedGrid = st.includes("ece9df") || st.includes("d8d8cf") || st.includes("236, 233") || st.includes("216, 216");
    const checkCross = hasEnd || hasStart || (dash === "none" && sw > 1.2 && op >= 0.5 && !isMutedGrid && len >= 24);
    if (!checkCross) return;

    const steps = Math.min(200, Math.max(8, Math.ceil(len / 3)));
    const pts = [];
    for (let i = 1; i < steps; i++) {
      const q = el.getPointAtLength((len * i) / steps);
      pts.push(toRootPt(el, q.x, q.y));
    }
    for (const t of textList) {
      const shielded = opaqueRects.some(
        (r) =>
          r.idx > idx &&
          r.b.x <= t.b.x + 2 &&
          r.b.x + r.b.width >= t.b.x + t.b.width - 2 &&
          r.b.y <= t.b.y + 2 &&
          r.b.y + r.b.height >= t.b.y + t.b.height - 2,
      );
      if (shielded) continue;
      let hits = 0;
      for (const p of pts) {
        if (p.x > t.b.x + 3 && p.x < t.b.x + t.b.width - 3 && p.y > t.b.y + 3 && p.y < t.b.y + t.b.height - 3) {
          hits++;
        }
      }
      if (hits >= 2) {
        out.push('connector crosses text: "' + t.txt + '"');
      }
    }
  });

  return out;
})()`;

async function main(): Promise<void> {
  const diagramsDir = join(process.cwd(), "wiki", "diagrams");
  const filterIds = new Set(process.argv.slice(2).map((s) => s.replace(/\.svg$/i, "")));
  const allSvgs = readdirSync(diagramsDir)
    .filter((f) => f.endsWith(".svg"))
    .filter((f) => filterIds.size === 0 || filterIds.has(f.slice(0, -4)))
    .sort();

  if (allSvgs.length === 0) {
    console.error("未匹配到待检查的 SVG 图文件");
    process.exit(1);
  }

  const root = process.cwd();
  const fontUrl = (rel: string) => pathToFileURL(join(root, rel)).href;
  const stageHtml = `<!doctype html><html><head><meta charset="utf-8">
    <link rel="stylesheet" href="${fontUrl("node_modules/@fontsource-variable/inter/index.css")}">
    <link rel="stylesheet" href="${fontUrl("node_modules/@fontsource/noto-sans-sc/400.css")}">
    <link rel="stylesheet" href="${fontUrl("node_modules/@fontsource/noto-sans-sc/500.css")}">
    <link rel="stylesheet" href="${fontUrl("node_modules/@fontsource/noto-sans-sc/700.css")}">
    <link rel="stylesheet" href="${fontUrl("node_modules/@fontsource/jetbrains-mono/400.css")}">
    <link rel="stylesheet" href="${fontUrl("node_modules/@fontsource/jetbrains-mono/700.css")}">
    <style>
      :root {
        --font-sans: "Inter Variable", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
        --font-mono: "JetBrains Mono", "Consolas", "Menlo", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", monospace;
      }
      body { margin: 0; padding: 0; background: #fbfaf6; font-family: var(--font-sans); }
      svg { font-family: var(--font-sans); }
    </style></head><body id="stage"></body></html>`;

  const inlineLocalImages = (markup: string): string =>
    markup.replace(
      /(<image\b[^>]*\b(?:href|xlink:href)=["'])(\.\/wiki-illustrations\/[^"']+)(["'])/gi,
      (full, prefix: string, relHref: string, suffix: string) => {
        const diskPath = normalize(join(root, "public", relHref.slice(2)));
        if (!diskPath.startsWith(root) || !existsSync(diskPath)) return full;
        const mimeType = diskPath.endsWith(".png") ? "image/png" : "image/webp";
        const b64 = readFileSync(diskPath).toString("base64");
        return `${prefix}data:${mimeType};base64,${b64}${suffix}`;
      },
    );

  const stageDir = mkdtempSync(join(tmpdir(), "wiki-svg-geo-"));
  const stageFile = join(stageDir, "stage.html");
  writeFileSync(stageFile, stageHtml, "utf8");

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
  const defects: SvgDefect[] = [];

  try {
    await page.goto(pathToFileURL(stageFile).href, { waitUntil: "load" });
    for (const file of allSvgs) {
      const svgMarkup = inlineLocalImages(readFileSync(join(diagramsDir, file), "utf8"));
      await page.evaluate(async (markup) => {
        const stage = document.getElementById("stage");
        if (stage) {
          stage.innerHTML = markup;
          stage.getBoundingClientRect();
        }
        const svgEl = document.querySelector("svg");
        if (svgEl) {
          for (const t of Array.from(svgEl.querySelectorAll("text"))) t.getBBox();
        }
        await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      }, svgMarkup);

      const issues = (await page.evaluate(BROWSER_SCAN_EXPR)) as string[];
      const diagramId = file.slice(0, -4);
      if (!FROZEN_CORE_26_ALIGN_ALLOWLIST.has(diagramId)) {
        const alignIssues = (await page.evaluate(BROWSER_ALIGN_SCAN_EXPR)) as string[];
        issues.push(...alignIssues);
      }
      if (issues.length > 0) {
        defects.push({ file, issues });
      }
    }
  } finally {
    await browser.close();
    rmSync(stageDir, { recursive: true, force: true });
  }

  if (defects.length > 0) {
    for (const d of defects) {
      console.error(`x wiki/diagrams/${d.file}:`);
      for (const issue of d.issues) {
        console.error(`  - ${issue}`);
        if (process.env.GITHUB_ACTIONS === "true") {
          console.error(`::error file=wiki/diagrams/${d.file}::${issue}`);
        }
      }
    }
    console.error(
      `\nSVG 几何检查失败：${defects.length} / ${allSvgs.length} 张图存在越界、重叠、字号或对齐违例`,
    );
    process.exit(1);
  }

  console.log(
    `ok SVG 几何检查通过（${allSvgs.length} 张图零越界、零碰撞、字号 ≥12px；非 CORE_26 全量通过对齐/宽高比/遮挡/穿字门禁，冻结豁免 CORE_26 ${FROZEN_CORE_26_ALIGN_ALLOWLIST.size} 张）`,
  );
}

void main();
