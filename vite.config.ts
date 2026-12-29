import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { wikiReaderPlugin } from "./scripts/wiki/reader-plugin";

/**
 * 构建期裁剪 @fontsource 与 KaTeX CSS 中冗余的传统 `.woff` / `.ttf` 回退源，仅保留 `.woff2`，
 * 同时从 `@fontsource/noto-sans-sc` 与 `@fontsource/noto-serif-sc` 中剔除已被 Inter Variable 覆盖的
 * `latin` / `latin-ext` / `cyrillic` / `vietnamese` `@font-face` 子集块。
 */
function stripLegacyFontFallbacksPlugin(): Plugin {
  return {
    name: "strip-legacy-font-fallbacks",
    enforce: "pre",
    apply: "build",
    transform(code, id) {
      const normalized = id.replace(/\\/g, "/");
      const isTargetFontCss =
        normalized.endsWith(".css") &&
        (normalized.includes("/node_modules/@fontsource/") ||
          normalized.includes("/node_modules/@fontsource-variable/") ||
          normalized.includes("/node_modules/katex/"));
      if (!isTargetFontCss || !code.includes("woff2")) return null;
      let cleaned = code.replace(
        /(format\(["']woff2["']\))(?:\s*,\s*url\([^)]+\)\s*format\(["'](?:woff|truetype)["']\))+/g,
        "$1",
      );
      const isNotoScCss =
        normalized.includes("/node_modules/@fontsource/noto-sans-sc/") ||
        normalized.includes("/node_modules/@fontsource/noto-serif-sc/");
      if (isNotoScCss) {
        cleaned = cleaned.replace(
          /\/\*\s*noto-(?:sans|serif)-sc-(?:latin|latin-ext|cyrillic|vietnamese)-[^*]+\*\/\s*@font-face\s*\{[^}]*\}\s*/g,
          "",
        );
      }
      return cleaned === code ? null : { code: cleaned, map: null };
    },
  };
}

/**
 * 构建期剥离 Three.js `DRACOLoader.js` 顶层 5 处 `new URL('../libs/draco/...', import.meta.url)`，
 * 阻止 Vite 资产发射器向 `dist/assets/` 复制约 1.28 MB 未使用的重复 Draco 解码器；
 * 全站 3D 加载点统一通过 `src/app/three/gltfLoader.ts` 指向 `BASE_URL + "draco/"` 单一 WASM 源。
 */
function stripBundledThreeDracoPlugin(): Plugin {
  return {
    name: "strip-bundled-three-draco",
    enforce: "pre",
    apply: "build",
    transform(code, id) {
      const normalized = id.replace(/\\/g, "/");
      if (!normalized.endsWith("/node_modules/three/examples/jsm/loaders/DRACOLoader.js")) {
        return null;
      }
      const cleaned = code.replace(
        /new URL\(\s*['"]\.\.\/libs\/draco\/[^'"]+['"]\s*,\s*import\.meta\.url\s*\)\.toString\(\)/g,
        '""',
      );
      return cleaned === code ? null : { code: cleaned, map: null };
    },
  };
}

/**
 * 构建期压缩发射到 `dist/assets/*.json` 的 `src/sim/` 大型仿真 JSON，去除缩进与冗余空白。
 */
function minifyEmittedSimJsonPlugin(): Plugin {
  return {
    name: "minify-emitted-sim-json",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== "asset" || !item.fileName.endsWith(".json")) continue;
        const origNames = item.originalFileNames ?? [];
        const isSimJson = origNames.some((name) => {
          const norm = name.replace(/\\/g, "/");
          return norm.startsWith("src/sim/") || norm.includes("/src/sim/");
        });
        if (!isSimJson) continue;
        const raw = typeof item.source === "string" ? item.source : Buffer.from(item.source).toString("utf8");
        try {
          item.source = JSON.stringify(JSON.parse(raw));
        } catch {
          // Leave malformed or non-JSON assets untouched.
        }
      }
    },
  };
}

/**
 * 构建期向 `dist/index.html` 注入 Inter Latin Variable WOFF2 `<link rel="preload">` 提示，
 * 使用 Rollup 实际发射的带哈希文件名，消除首屏拉丁排版与等宽数字的 1 次 CSS→Font RTT。
 */
function preloadInterLatinFontPlugin(): Plugin {
  return {
    name: "preload-inter-latin-font",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return [];
        const interAsset = Object.values(bundle).find(
          (item) =>
            item.type === "asset" && /(?:^|\/)inter-latin-wght-normal[^/]*\.woff2$/.test(item.fileName),
        );
        if (!interAsset) return [];
        return [
          {
            tag: "link",
            attrs: {
              rel: "preload",
              as: "font",
              type: "font/woff2",
              crossorigin: "",
              href: `./${interAsset.fileName}`,
            },
            injectTo: "head",
          },
        ];
      },
    },
  };
}

/**
 * 构建期将 `src/sim/knobs/ascendKnobCatalog.ts` 中对 `../rules` 桶入口的 `VERIFIED_COMMITS` 引用
 * 定向到零副作用叶子 `../rules/types`，避免 `rules/index.ts` 顶层规则注册表把 `sim-rules` + `sim-modelspec`（~893 KiB）
 * 静态拖入 150+ 篇参数知识页的按需加载闭包。
 */
function decoupleAscendKnobCatalogRulesBarrelPlugin(): Plugin {
  return {
    name: "decouple-ascend-knob-catalog-rules-barrel",
    enforce: "pre",
    apply: "build",
    transform(code, id) {
      const normalized = id.replace(/\\/g, "/");
      if (!normalized.endsWith("/src/sim/knobs/ascendKnobCatalog.ts")) {
        return null;
      }
      const cleaned = code.replace(
        /import\s*\{\s*VERIFIED_COMMITS\s*\}\s*from\s*["']\.\.\/rules["']\s*;/,
        'import { VERIFIED_COMMITS } from "../rules/types";',
      );
      return cleaned === code ? null : { code: cleaned, map: null };
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [
    stripLegacyFontFallbacksPlugin(),
    stripBundledThreeDracoPlugin(),
    decoupleAscendKnobCatalogRulesBarrelPlugin(),
    minifyEmittedSimJsonPlugin(),
    preloadInterLatinFontPlugin(),
    wikiReaderPlugin(),
    react({ include: /\.(js|jsx|ts|tsx)$/ }),
    tailwindcss(),
  ],
  resolve: { alias: { "@": "/src" } },
  // 问答服务在 server/，dev 下经代理走同源，避免 CORS
  server: {
    host: "127.0.0.1",
    // Build artifacts, receipts and cloned sources are not frontend inputs.
    watch: {
      ignored: [
        "**/preview-dist/**",
        "**/tools/wiki-runtime/**",
        "**/tools/repos/**",
        "**/tools/corpus/**",
        "**/wiki/_jobs/**",
        // Scratch dirs at the repo root (hundreds of MB), never imported by the app.
        "**/tmp/**",
        "**/.tmp/**",
      ],
    },
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.WIKI_SERVER_PORT ?? 8790}`,
        // 后端的写入保护要求 Origin 与 Host 一致（server/http.ts checkWriter）。
        // 代理会把 Host 换成后端地址，浏览器里点「批准」就永远 403；这里把读者看到的 Host 原样带过去。
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq, req) => {
            if (req.headers.host) proxyReq.setHeader("host", req.headers.host);
          });
          // 仅运行 pnpm dev（未起 dev:server）时，将连接拒绝转为显式未启动标记（区分纯静态部署），避免 502 污染浏览器控制台。
          proxy.on("error", (_err, _req, res) => {
            if ("writeHead" in res && !res.headersSent) {
              res.writeHead(200, {
                "content-type": "text/plain; charset=utf-8",
                "x-wiki-backend-offline": "1",
                "x-wiki-backend-reason": "service-down",
                "cache-control": "no-store",
              });
              res.end("service-down");
            } else if ("end" in res && !("writableEnded" in res && res.writableEnded)) {
              res.end();
            }
          });
        },
      },
    },
  },
  // vite preview（PLAYWRIGHT_PREVIEW=1）对齐纯静态 GitHub Pages 语义，不继承 server.proxy，避免对未启动的 127.0.0.1:8790 打印 ECONNREFUSED
  preview: {
    host: "127.0.0.1",
    proxy: {},
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1500,
    assetsInlineLimit: (filePath) => (filePath.endsWith(".woff2") ? false : undefined),
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /node_modules[\\/](?:react|react-dom|react-router|scheduler)[\\/]/,
              priority: 40,
            },
            {
              name: "three-vendor",
              test: /node_modules[\\/]three[\\/]/,
              priority: 35,
            },
            {
              name: "markdown-katex",
              test: /node_modules[\\/](?:katex[\\/]dist[\\/]katex(?:\.min)?\.m?js|rehype-katex|remark-|rehype-|unified|react-markdown|micromark|mdast-|hast-|unist-|vfile|property-information|space-separated-tokens|comma-separated-tokens|html-url-attributes|decode-named-character-reference|character-entities|zwitch|longest-streak|ccount|markdown-table|bail|trough|devlop|is-plain-obj|trim-lines|escape-string-regexp)/,
              priority: 30,
            },
            {
              name: "sim-trait-contract",
              test: /[\\/]src[\\/]sim[\\/]shared[\\/]doctorTraitContract\.ts$/,
              priority: 32,
            },
            {
              name: "sim-redactor-fast",
              test: /[\\/]src[\\/]sim[\\/]shared[\\/](?:redactorCore|fastCredentialRedactor)\.ts$/,
              priority: 32,
            },
            {
              name: "model-scene-leaf",
              test: /[\\/]src[\\/]app[\\/]model[\\/](?:layerIdentity|layerFlow|layerLayout)\.ts$/,
              priority: 31,
            },
            {
              name: "wb-scene-leaf",
              test: /[\\/]src[\\/]viz2d[\\/]workbench[\\/]v2[\\/](?:leaderLayout|ridgeLabels)\.ts$/,
              priority: 31,
            },
            {
              name: "sim-yaml-ast",
              test: /[\\/]src[\\/]sim[\\/]shared[\\/](?:yamlAstRedactor|yamlRedactor|diagnosticSanitizer)\.ts$|node_modules[\\/]yaml[\\/]/,
              priority: 30,
            },
            {
              name: "sim-demo-presets",
              test: /[\\/]src[\\/]sim[\\/]modelspec[\\/]demoPresets\.ts$/,
              priority: 30,
            },
            {
              name: "sim-supernode-cards",
              test: /[\\/]src[\\/]sim[\\/]modelspec[\\/]supernodeCards\.ts$/,
              priority: 30,
            },
            {
              name: "sim-modelspec",
              test: /[\\/]src[\\/]sim[\\/]modelspec[\\/](?!(?:extractStructuralHfConfig|customConfigResolution|demoPresets|supernodeCards)\.ts$)/,
              priority: 26,
            },
            {
              name: "sim-modelspec-extract",
              test: /[\\/]src[\\/]sim[\\/]modelspec[\\/](?:extractStructuralHfConfig|customConfigResolution)\.ts$/,
              priority: 25,
            },
            {
              name: "sim-catalog",
              test: /[\\/]src[\\/]sim[\\/]catalog[\\/]/,
              priority: 28,
            },
            {
              name: "sim-rules-types",
              test: /[\\/]src[\\/]sim[\\/]rules[\\/]types\.ts/,
              priority: 28,
            },
            {
              name: "wiki-snapshot",
              test: /virtual:wiki-reader-snapshot/,
              priority: 28,
            },
            {
              name: "city-meta",
              test: /[\\/]src[\\/]app[\\/]intro[\\/]city\.json$/,
              priority: 30,
            },
            {
              name: "home-directory-meta",
              test: /virtual:wiki-home-directory-meta/,
              priority: 30,
            },
            {
              name: "sim-rules",
              test: /[\\/]src[\\/]sim[\\/]rules[\\/]/,
              priority: 22,
            },
            {
              name: "sim-doctor",
              test: /[\\/]src[\\/]sim[\\/]doctor[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
  worker: { format: "es" },
});
