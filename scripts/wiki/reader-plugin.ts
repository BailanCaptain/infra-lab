import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { Plugin } from "vite";
import {
  type LockedEvidenceSnapshot,
  readLockedEvidenceSnapshot,
  readReaderSnapshot,
  readReaderSnapshotWithEvidenceLock,
} from "../../server/snapshot";
import { packCompiledNode } from "../../src/content/wiki/hast-pack";
import { extractReaderGraph } from "../../src/content/wiki/schema";
import { SLICE_DIR } from "../../src/content/wiki/slices";
import { DIAGRAM_DIR, diagramRefs } from "./diagrams";
import { buildAllLockedEvidence, getPageEvidenceCached, publishedRawPathsAsync } from "./evidence";
import { PAGE_DIRS } from "./pages";
import { emitStaticRawSnapshots, serveWikiRawPage } from "./raw-viewer";

/** dev 下 wiki 文件变了：页面收到后就地刷新快照，刷不到才整页重载（WikiPage 里监听同名事件） */
const WIKI_CHANGED = "wiki:changed";
const moduleId = "virtual:wiki-reader-snapshot";
const resolvedId = `\0${moduleId}`;
const pagePrefix = "virtual:wiki-reader-page/";
const diagramPrefix = "virtual:wiki-reader-diagram/";
const indexPrefix = "virtual:wiki-reader-index/";
const graphPrefix = "virtual:wiki-reader-graph/";
const evidencePrefix = "virtual:wiki-reader-evidence/";

/** Embed metadata, bodies and identity from one consistent lock-free read; deduplicate shared SVGs across chunks. */
export function wikiReaderPlugin(): Plugin {
  let root = process.cwd();
  let outDir = resolve(root, "dist");
  let isBuild = false;
  let lockedPublishedRawPaths: Set<string> | undefined;
  let lockedSearchIndex: { revision: string; json: string } | undefined;
  let lockedGraph: { revision: string; json: string } | undefined;
  let lockedEvidenceSnapshot: LockedEvidenceSnapshot | undefined;
  const revisions = new Map<
    string,
    {
      pages: Map<string, string>;
      diagrams: Map<string, string>;
      searchIndex: string;
      searchIndexJson: string;
      graph: string;
      graphJson: string;
      lockedEvidence: LockedEvidenceSnapshot;
    }
  >();
  return {
    name: "wiki-reader-snapshot",
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
      isBuild = config.command === "build";
    },
    resolveId(id) {
      return id === moduleId ||
        id.startsWith(pagePrefix) ||
        id.startsWith(diagramPrefix) ||
        id.startsWith(indexPrefix) ||
        id.startsWith(graphPrefix) ||
        id.startsWith(evidencePrefix)
        ? `\0${id}`
        : undefined;
    },
    async load(id) {
      if (id.startsWith(`\0${pagePrefix}`)) {
        const [revision, page] = id.slice(pagePrefix.length + 1).split("/");
        const source = revisions.get(revision!)?.pages.get(page!);
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${diagramPrefix}`)) {
        const [revision, diagramId] = id.slice(diagramPrefix.length + 1).split("/");
        const source = revisions.get(revision!)?.diagrams.get(diagramId!);
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${indexPrefix}`)) {
        const revision = id.slice(indexPrefix.length + 1);
        const source = revisions.get(revision)?.searchIndex;
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${graphPrefix}`)) {
        const revision = id.slice(graphPrefix.length + 1);
        const source = revisions.get(revision)?.graph;
        if (!source) throw new Error("知识库版本已更新，请刷新页面。");
        return source;
      }
      if (id.startsWith(`\0${evidencePrefix}`)) {
        const [revision, page] = id.slice(evidencePrefix.length + 1).split("/");
        const entry = revisions.get(revision!);
        if (!entry) throw new Error("知识库版本已更新，请刷新页面。");
        // 与 HTTP 中间件共用同一个进程内异步缓存服务（同键在途去重，不阻塞事件循环）。
        const pack = await getPageEvidenceCached(root, entry.lockedEvidence, page!);
        if (!pack) throw new Error("未找到对应知识库页面。");
        return `export default ${JSON.stringify(pack)};`;
      }
      if (id !== resolvedId) return;
      const { reader: snapshot, locked } = await readReaderSnapshotWithEvidenceLock(root);
      lockedEvidenceSnapshot = locked;
      // 同一份无锁一致性快照共享 pageTexts；分片异步计算并预热证据白名单缓存。
      lockedPublishedRawPaths = await publishedRawPathsAsync(root, locked);
      const texts = new Map(snapshot.pageTexts.map((page) => [page.file, page]));
      const diagramById = new Map(snapshot.diagrams.map((d) => [d.id, d.svg]));
      const pageRefsMap = new Map<string, string[]>();
      const diagramRefCount = new Map<string, number>();
      for (const page of snapshot.registry.pages) {
        const { text } = texts.get(page.file)!;
        const uniqueRefs = [...new Set(diagramRefs(text))].filter((ref) => diagramById.has(ref));
        pageRefsMap.set(page.id, uniqueRefs);
        for (const ref of uniqueRefs) {
          diagramRefCount.set(ref, (diagramRefCount.get(ref) ?? 0) + 1);
        }
      }
      // Deduplicate any SVG referenced by >= 2 pages into its own shared virtual module (zero duplicate chunk bytes).
      const sharedDiagramModules = new Map<string, string>();
      for (const [diagId, count] of diagramRefCount) {
        if (count >= 2) {
          sharedDiagramModules.set(diagId, `export default ${JSON.stringify(diagramById.get(diagId)!)};`);
        }
      }
      const modules = new Map<string, string>();
      const loaders = snapshot.registry.pages.map((page) => {
        const { text, compiled } = texts.get(page.file)!;
        const refs = pageRefsMap.get(page.id) ?? [];
        const sharedRefs = refs.filter((ref) => sharedDiagramModules.has(ref));
        const inlineDiagrams = refs
          .filter((ref) => !sharedDiagramModules.has(ref))
          .map((ref) => ({ id: ref, svg: diagramById.get(ref)! }));
        // Keep compiled Markdown as data so Vite does not transform its entire tree as JavaScript.
        const payload = JSON.stringify({
          revision: snapshot.revision,
          file: page.file,
          ...(isBuild && compiled ? {} : { text }),
          ...(compiled ? { packedCompiled: packCompiledNode(compiled) } : {}),
          sources: page.sources,
          ...(page.rawSources ? { rawSources: page.rawSources } : {}),
          relations: page.relations,
          backlinks: page.backlinks,
          diagrams: inlineDiagrams,
        });
        if (sharedRefs.length > 0) {
          const imports = sharedRefs
            .map(
              (ref, idx) =>
                `import _d${idx} from ${JSON.stringify(`${diagramPrefix}${snapshot.revision}/${ref}`)};`,
            )
            .join("\n");
          const sharedEntries = sharedRefs
            .map((ref, idx) => `{id:${JSON.stringify(ref)},svg:_d${idx}}`)
            .join(",");
          modules.set(
            page.id,
            `${imports}\nconst _p=JSON.parse(${JSON.stringify(payload)});_p.diagrams=[..._p.diagrams,${sharedEntries}];export default _p;`,
          );
        } else {
          modules.set(page.id, `export default JSON.parse(${JSON.stringify(payload)});`);
        }
        return `${JSON.stringify(page.id)}:()=>import(${JSON.stringify(`${pagePrefix}${snapshot.revision}/${page.id}`)}).then(m=>m.default)`;
      });
      const lightRegistry = {
        ...snapshot.registry,
        pages: snapshot.registry.pages.map(
          ({
            sources: _sources,
            rawSources: _rawSources,
            relations: _relations,
            backlinks: _backlinks,
            ...light
          }) => light,
        ),
      };
      const indexPayload = JSON.stringify(snapshot.searchIndex);
      lockedSearchIndex = { revision: snapshot.revision, json: indexPayload };
      const graphPayload = JSON.stringify(extractReaderGraph(snapshot.revision, snapshot.registry.pages));
      lockedGraph = { revision: snapshot.revision, json: graphPayload };
      revisions.set(snapshot.revision, {
        pages: modules,
        diagrams: sharedDiagramModules,
        searchIndex: `export default ${indexPayload};`,
        searchIndexJson: indexPayload,
        graph: `export default ${graphPayload};`,
        graphJson: graphPayload,
        lockedEvidence: locked,
      });
      // Retain the previous dev generation for imports already in flight.
      while (revisions.size > 2) revisions.delete(revisions.keys().next().value!);
      const fetchIndexExpr = `fetch(${JSON.stringify(`./wiki-search/index-${snapshot.revision}.json`)}).then(r=>{if(!r.ok)throw new Error("检索索引加载失败，请检查连接后重试。");return r.json();},()=>{throw new Error("检索索引加载失败，请检查连接后重试。");})`;
      const loadIndexExpr = isBuild
        ? `()=>${fetchIndexExpr}`
        : `()=>typeof window==="undefined"?import(${JSON.stringify(`${indexPrefix}${snapshot.revision}`)}).then(m=>m.default):${fetchIndexExpr}`;
      const fetchGraphExpr = `fetch(${JSON.stringify(`./wiki-graph/graph-${snapshot.revision}.json`)}).then(r=>{if(!r.ok)throw new Error("知识图谱加载失败，请检查连接后重试。");return r.json();},()=>{throw new Error("知识图谱加载失败，请检查连接后重试。");})`;
      const loadGraphExpr = isBuild
        ? `()=>${fetchGraphExpr}`
        : `()=>typeof window==="undefined"?import(${JSON.stringify(`${graphPrefix}${snapshot.revision}`)}).then(m=>m.default):${fetchGraphExpr}`;
      const buildRevLiteral = JSON.stringify(snapshot.revision);
      const fetchEvidenceExpr = `(id,rev)=>fetch(rev===${buildRevLiteral}?"./wiki-evidence/"+rev+"/"+encodeURIComponent(id)+".json":"/api/wiki/evidence?page="+encodeURIComponent(id)+"&revision="+encodeURIComponent(rev)).then(r=>{if(!r.ok)throw new Error("证据资料加载失败，请检查连接后重试。");return r.json();},()=>{throw new Error("证据资料加载失败，请检查连接后重试。");})`;
      const manifestJson = JSON.stringify({
        revision: snapshot.revision,
        registry: lightRegistry,
        skipped: snapshot.skipped,
        ...(isBuild ? {} : { diagrams: snapshot.diagrams }),
      });
      if (isBuild) {
        return `export default ${manifestJson};\nconst pages={${loaders.join(",")}};export const loadPage=id=>pages[id]();export const loadSearchIndex=${loadIndexExpr};export const loadWikiGraph=${loadGraphExpr};export const loadPageEvidence=${fetchEvidenceExpr};`;
      }
      const evLoaders = snapshot.registry.pages.map(
        (page) =>
          `${JSON.stringify(page.id)}:()=>import(${JSON.stringify(`${evidencePrefix}${snapshot.revision}/${page.id}`)}).then(m=>m.default)`,
      );
      return `export default ${manifestJson};\nconst pages={${loaders.join(",")}};const evPages={${evLoaders.join(",")}};export const loadPage=id=>pages[id]();export const loadSearchIndex=${loadIndexExpr};export const loadWikiGraph=${loadGraphExpr};export const loadPageEvidence=(id,rev)=>typeof window==="undefined"&&rev===${buildRevLiteral}&&evPages[id]?evPages[id]():(${fetchEvidenceExpr})(id,rev);`;
    },
    configureServer(server) {
      void readReaderSnapshot(root).catch((error) =>
        server.config.logger.warn(`知识库预热未完成：${String(error)}`),
      );
      const wiki = join(root, "wiki");
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.startsWith("/wiki-evidence/")) {
          const pathname = new URL(req.url, "http://127.0.0.1").pathname;
          const m = /^\/wiki-evidence\/([a-f0-9]{64})\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/.exec(pathname);
          if (!m) {
            res.writeHead(404, {
              "content-type": "text/plain; charset=utf-8",
              "x-content-type-options": "nosniff",
            });
            res.end("未找到对应页面的证据资料。");
            return;
          }
          const entry = revisions.get(m[1]!);
          let json: string | undefined;
          try {
            // 允许读取仍保留的锁定旧版本；取不到该版本时落到下方 404。
            const locked = entry?.lockedEvidence ?? (await readLockedEvidenceSnapshot(root));
            if (locked.revision === m[1]) {
              const pack = await getPageEvidenceCached(root, locked, m[2]!);
              if (pack) json = JSON.stringify(pack);
            }
          } catch {
            res.writeHead(503, {
              "content-type": "text/plain; charset=utf-8",
              "x-content-type-options": "nosniff",
            });
            res.end("知识库快照或证据资料暂不可用，请稍后重试。");
            return;
          }
          if (!json) {
            res.writeHead(404, {
              "content-type": "text/plain; charset=utf-8",
              "x-content-type-options": "nosniff",
            });
            res.end("知识库版本已更新或页面不存在，请刷新页面。");
            return;
          }
          res.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          });
          res.end(json);
          return;
        }
        if (req.url?.startsWith("/wiki-search/")) {
          const pathname = new URL(req.url, "http://127.0.0.1").pathname;
          const m = /^\/wiki-search\/index-([a-f0-9]{64})\.json$/.exec(pathname);
          if (!m) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            res.end("未找到对应版本的检索索引。");
            return;
          }
          let json = revisions.get(m[1]!)?.searchIndexJson;
          if (!json) {
            const snapshot = await readReaderSnapshot(root);
            if (snapshot.revision === m[1]) json = JSON.stringify(snapshot.searchIndex);
          }
          if (!json) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            res.end("知识库版本已更新，请刷新页面。");
            return;
          }
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(json);
          return;
        }
        if (req.url?.startsWith("/wiki-graph/")) {
          const pathname = new URL(req.url, "http://127.0.0.1").pathname;
          const m = /^\/wiki-graph\/(?:graph-)?([a-f0-9]{64})\.json$/.exec(pathname);
          if (!m) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            res.end("未找到对应版本的知识图谱。");
            return;
          }
          let json = revisions.get(m[1]!)?.graphJson;
          if (!json) {
            const snapshot = await readReaderSnapshot(root);
            if (snapshot.revision === m[1]) {
              json = JSON.stringify(extractReaderGraph(snapshot.revision, snapshot.registry.pages));
            }
          }
          if (!json) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
            res.end("知识库版本已更新，请刷新页面。");
            return;
          }
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(json);
          return;
        }
        if (!req.url?.startsWith("/wiki-raw/")) return next();
        let url: URL;
        try {
          url = new URL(req.url, "http://127.0.0.1");
        } catch {
          res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
          res.end("非法请求地址。");
          return;
        }
        try {
          const snapshot = await readReaderSnapshot(root);
          const published = await publishedRawPathsAsync(root, snapshot);
          if (!serveWikiRawPage(req.method, url, res, wiki, published)) next();
        } catch {
          res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
          res.end("知识库快照暂不可用，请稍后重试。");
        }
      });
      const watched = [...PAGE_DIRS, "raw", DIAGRAM_DIR, SLICE_DIR];
      server.watcher.add([join(wiki, "HANDBOOK.md"), ...watched.map((dir) => join(wiki, dir))]);
      let pending: ReturnType<typeof setTimeout> | undefined;
      const changed = (_event: string, file: string) => {
        const path = relative(wiki, file).replace(/\\/g, "/");
        const inWatched = watched.some((dir) => path.startsWith(`${dir}/`));
        // 图或版本切片改了也要刷：正文没动但画面/版本矩阵变了，页面上仍应实时更新
        const relevant =
          path === "HANDBOOK.md" ||
          (inWatched &&
            (path.endsWith(".md") ||
              path.startsWith(`${DIAGRAM_DIR}/`) ||
              (path.startsWith(`${SLICE_DIR}/`) && path.endsWith(".yaml"))));
        if (!relevant) return;
        const module = server.moduleGraph.getModuleById(resolvedId);
        if (module) server.moduleGraph.invalidateModule(module);
        // 一次发布会连着写好几个文件。逐个文件整页重载，读者会在批准途中被反复刷掉——
        // 面板状态丢了，在途的批准请求也断了。攒成一次通知，由页面自己就地换数据。
        clearTimeout(pending);
        pending = setTimeout(() => server.ws.send({ type: "custom", event: WIKI_CHANGED }), 250);
      };
      server.watcher.on("all", changed);
      server.httpServer?.once("close", () => {
        clearTimeout(pending);
        server.watcher.off("all", changed);
      });
    },
    async writeBundle(options) {
      const targetOut = options.dir ? resolve(root, options.dir) : outDir;
      const snapshot =
        lockedPublishedRawPaths && lockedSearchIndex && lockedGraph
          ? undefined
          : await readReaderSnapshot(root);
      const published = lockedPublishedRawPaths ?? (await publishedRawPathsAsync(root, snapshot!));
      const searchEntry = lockedSearchIndex ?? {
        revision: snapshot!.revision,
        json: JSON.stringify(snapshot!.searchIndex),
      };
      const graphEntry = lockedGraph ?? {
        revision: snapshot!.revision,
        json: JSON.stringify(extractReaderGraph(snapshot!.revision, snapshot!.registry.pages)),
      };
      emitStaticRawSnapshots(join(root, "wiki"), targetOut, published);
      const searchDir = join(targetOut, "wiki-search");
      mkdirSync(searchDir, { recursive: true });
      writeFileSync(join(searchDir, `index-${searchEntry.revision}.json`), searchEntry.json, "utf8");
      const graphDir = join(targetOut, "wiki-graph");
      mkdirSync(graphDir, { recursive: true });
      writeFileSync(join(graphDir, `graph-${graphEntry.revision}.json`), graphEntry.json, "utf8");
      const lockedEvidence = lockedEvidenceSnapshot ?? (await readLockedEvidenceSnapshot(root));
      const evidenceDir = join(targetOut, "wiki-evidence", lockedEvidence.revision);
      mkdirSync(evidenceDir, { recursive: true });
      for (const [pageId, pack] of buildAllLockedEvidence(root, lockedEvidence)) {
        writeFileSync(join(evidenceDir, `${pageId}.json`), JSON.stringify(pack), "utf8");
      }
    },
  };
}
