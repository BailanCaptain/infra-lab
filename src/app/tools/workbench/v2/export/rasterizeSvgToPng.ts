/* ==========================================================================
   2x Retina Offscreen Canvas SVG -> PNG Rasterizer & Safe Blob Downloader
   Uses UTF-8 data URI encoding so standalone SVGs never taint the Canvas
   across Chromium, Safari, Firefox, or file:// origins.
   ========================================================================== */

export interface RasterizedPngResult {
  readonly blob: Blob;
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly scale: number;
}

export function parseSvgDimensions(svgMarkup: string): { readonly width: number; readonly height: number } {
  const rootTag = /<svg\b[^>]*>/i.exec(svgMarkup)?.[0] ?? "";
  if (rootTag) {
    const widthMatch = /\bwidth=["'](\d+(?:\.\d+)?)["']/i.exec(rootTag);
    const heightMatch = /\bheight=["'](\d+(?:\.\d+)?)["']/i.exec(rootTag);
    if (widthMatch && heightMatch) {
      const width = Number(widthMatch[1]);
      const height = Number(heightMatch[1]);
      if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
        return { width: Math.round(width), height: Math.round(height) };
      }
    }
    const viewBoxMatch =
      /\bviewBox=["']\s*[-+]?\d+(?:\.\d+)?[\s,]+[-+]?\d+(?:\.\d+)?[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*["']/i.exec(
        rootTag,
      );
    if (viewBoxMatch) {
      const width = Number(viewBoxMatch[1]);
      const height = Number(viewBoxMatch[2]);
      if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
        return { width: Math.round(width), height: Math.round(height) };
      }
    }
  }
  return { width: 1120, height: 640 };
}

export function svgToDataUri(svgMarkup: string): string {
  const safe =
    typeof (svgMarkup as string & { toWellFormed?: () => string }).toWellFormed === "function"
      ? (svgMarkup as string & { toWellFormed: () => string }).toWellFormed()
      : svgMarkup.replace(
          /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
          "\uFFFD",
        );
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safe)}`;
}

/**
 * Rasterize a standalone SVG XML document into a crisp 2x Retina PNG Blob.
 */
export async function rasterizeSvgToPng(
  svgMarkup: string,
  options?: { readonly scale?: number; readonly backgroundHex?: string },
): Promise<RasterizedPngResult> {
  const scale = options?.scale ?? 2;
  const { width, height } = parseSvgDimensions(svgMarkup);
  const pixelWidth = Math.round(width * scale);
  const pixelHeight = Math.round(height * scale);

  const img = new Image();
  img.decoding = "sync";
  const src = svgToDataUri(svgMarkup);

  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("SVG 矢量化光栅渲染失败，请检查浏览器 Canvas 支持。"));
    img.src = src;
  });

  const canvas = document.createElement("canvas");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("无法获取离屏 Canvas 2D 渲染上下文。");
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (options?.backgroundHex) {
    ctx.fillStyle = options.backgroundHex;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  }
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error("Canvas 导出 PNG Blob 失败（可能受跨域限制）。"));
      },
      "image/png",
      1,
    );
  });

  return {
    blob,
    logicalWidth: width,
    logicalHeight: height,
    pixelWidth,
    pixelHeight,
    scale,
  };
}

export function slugifyExportName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "experiment";
}

export function buildExportFilename(prefix: string, modelName: string, extension: string): string {
  return `infra-lab-${slugifyExportName(prefix)}-${slugifyExportName(modelName)}.${extension}`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
