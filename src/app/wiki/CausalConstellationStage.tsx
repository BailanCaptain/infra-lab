import { type PointerEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { PRIMARY_READING_STOP_IDS } from "../../content/wiki/reading-paths";
import type { RegistryEntry, WikiGraphEdge } from "../../content/wiki/schema";
import type { TocPart } from "../../content/wiki/toc";
import {
  buildConstellationLayout,
  CONSTELLATION_CX,
  CONSTELLATION_CY,
  CONSTELLATION_H,
  CONSTELLATION_W,
  type ConstellationLayout,
  type ConstellationNode,
  type ConstellationSectorId,
  classifyConstellationSpotlight,
  computeFilamentPath,
  FIELD_DUST_STARS,
  orientSpotlightFilament,
  SPINE_40_ORBITAL_LABELS,
  SPINE_40_TRAJECTORY_MAX_DIST,
  solveVisibleConstellationLabels,
} from "./causalConstellationLayout";

export interface ConstellationCameraHandle {
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly resetView: () => void;
  readonly focusNode: (id: string, targetZoom?: number) => void;
  readonly focusNebula: (sectorId: ConstellationSectorId | null) => void;
}

export interface CausalConstellationStageProps {
  readonly pages: readonly RegistryEntry[];
  readonly toc: readonly TocPart<RegistryEntry>[];
  readonly edges: readonly WikiGraphEdge[];
  readonly precomputedLayout?: ConstellationLayout | null | undefined;
  readonly graphReady: boolean;
  readonly filter: "all" | "spine-40" | "params";
  readonly nodeQuery: string;
  readonly focusId: string | undefined;
  readonly activeSectorId?: ConstellationSectorId | null | undefined;
  readonly externalHoverId?: string | null | undefined;
  readonly showReferenceNodes?: boolean | undefined;
  readonly immersive?: boolean | undefined;
  readonly paramHubIds: ReadonlySet<string>;
  readonly canonicalReadIds: ReadonlySet<string>;
  readonly onSelectFocus: (id: string) => void;
  readonly onClearFocus?: (() => void) | undefined;
  readonly onSelectSector?: ((sectorId: ConstellationSectorId | null) => void) | undefined;
  readonly onHoverNode?: ((id: string | null) => void) | undefined;
  readonly onZoomChange?: ((zoom: number) => void) | undefined;
  readonly cameraRef?: { current: ConstellationCameraHandle | null } | undefined;
}

const MIN_ZOOM = 0.65;
const MAX_ZOOM = 4.0;
const DRAG_CLICK_THRESHOLD_PX = 4;

interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface ConstellationCameraState {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

export interface ConstellationSvgProjection {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export interface ConstellationPanDragState {
  active: boolean;
  originX: number;
  originY: number;
  startX: number;
  startY: number;
  lastClientX: number;
  lastClientY: number;
  lastScale: number;
  panX: number;
  panY: number;
  moved: boolean;
}

type CameraState = ConstellationCameraState;

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(z.toFixed(3))));
}

export function applyConstellationZoom(
  prev: ConstellationCameraState,
  factor: number,
  opts?: {
    readonly projection?: ConstellationSvgProjection | undefined;
    readonly clientX?: number | undefined;
    readonly clientY?: number | undefined;
    readonly panDrag?: ConstellationPanDragState | undefined;
  },
): ConstellationCameraState | null {
  const nextZoom = clampZoom(prev.zoom * factor);
  if (Math.abs(nextZoom - prev.zoom) < 1e-4) return null;
  const projection = opts?.projection;
  const clientX = opts?.clientX;
  const clientY = opts?.clientY;
  let next: ConstellationCameraState;
  if (!projection || clientX === undefined || clientY === undefined) {
    const ratio = nextZoom / prev.zoom;
    next = {
      zoom: nextZoom,
      panX: Number((prev.panX * ratio).toFixed(1)),
      panY: Number((prev.panY * ratio).toFixed(1)),
    };
  } else {
    const { scale, offsetX, offsetY } = projection;
    const vx = (clientX - offsetX) / scale;
    const vy = (clientY - offsetY) / scale;
    const wx = (vx - CONSTELLATION_CX - prev.panX) / prev.zoom + CONSTELLATION_CX;
    const wy = (vy - CONSTELLATION_CY - prev.panY) / prev.zoom + CONSTELLATION_CY;
    next = {
      zoom: nextZoom,
      panX: Number((vx - CONSTELLATION_CX - (wx - CONSTELLATION_CX) * nextZoom).toFixed(1)),
      panY: Number((vy - CONSTELLATION_CY - (wy - CONSTELLATION_CY) * nextZoom).toFixed(1)),
    };
  }
  const pd = opts?.panDrag;
  if (pd?.active) {
    pd.panX = next.panX;
    pd.panY = next.panY;
    pd.startX = clientX ?? pd.lastClientX;
    pd.startY = clientY ?? pd.lastClientY;
    if (projection) pd.lastScale = projection.scale;
  }
  return next;
}

export function stepConstellationPanDrag(
  pd: ConstellationPanDragState,
  liveCamera: ConstellationCameraState,
  clientX: number,
  clientY: number,
  scale: number,
): ConstellationCameraState {
  if (!pd.moved && Math.hypot(clientX - pd.originX, clientY - pd.originY) >= DRAG_CLICK_THRESHOLD_PX) {
    pd.moved = true;
  }
  if (Math.abs(scale - pd.lastScale) > 1e-6) {
    pd.panX = liveCamera.panX;
    pd.panY = liveCamera.panY;
    pd.startX = pd.lastClientX;
    pd.startY = pd.lastClientY;
    pd.lastScale = scale;
  }
  const dx = (clientX - pd.startX) / scale;
  const dy = (clientY - pd.startY) / scale;
  pd.lastClientX = clientX;
  pd.lastClientY = clientY;
  return {
    zoom: liveCamera.zoom,
    panX: Number((pd.panX + dx).toFixed(1)),
    panY: Number((pd.panY + dy).toFixed(1)),
  };
}

function getSvgProjection(svg: SVGSVGElement): {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
} {
  const rect = svg.getBoundingClientRect();
  const scale = Math.min(rect.width / CONSTELLATION_W, rect.height / CONSTELLATION_H) || 1;
  const offsetX = rect.left + (rect.width - CONSTELLATION_W * scale) * 0.5;
  const offsetY = rect.top + (rect.height - CONSTELLATION_H * scale) * 0.5;
  return { scale, offsetX, offsetY };
}

function formatCameraTransform(cam: CameraState): string {
  return `translate(${(CONSTELLATION_CX + cam.panX).toFixed(1)} ${(CONSTELLATION_CY + cam.panY).toFixed(1)}) scale(${cam.zoom.toFixed(3)}) translate(${-CONSTELLATION_CX} ${-CONSTELLATION_CY})`;
}

const EMPTY_CONSTELLATION_LAYOUT: ConstellationLayout = {
  nodes: [],
  nodesById: new Map(),
  edges: [],
  ambientPath: "",
  skeletonEdgeIndices: [],
  coreTrajectoryPath: "",
  sectors: [],
  usedPrecomputed: false,
  inputHash: "",
};

export function CausalConstellationStage({
  pages,
  toc,
  edges,
  precomputedLayout,
  graphReady,
  filter,
  nodeQuery,
  focusId,
  activeSectorId = null,
  externalHoverId = null,
  showReferenceNodes = false,
  immersive = true,
  paramHubIds,
  canonicalReadIds,
  onSelectFocus,
  onClearFocus,
  onSelectSector,
  onHoverNode,
  onZoomChange,
  cameraRef,
}: CausalConstellationStageProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const svgRef = useRef<SVGSVGElement | null>(null);
  const cameraGroupRef = useRef<SVGGElement | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [camera, setCamera] = useState<CameraState>({ zoom: 1, panX: 0, panY: 0 });
  const cameraStateRef = useRef<CameraState>(camera);

  const applyLiveCameraTransform = useCallback((next: CameraState) => {
    cameraStateRef.current = next;
    cameraGroupRef.current?.setAttribute("transform", formatCameraTransform(next));
  }, []);

  // Per-node custom drag offsets (world coordinates) & live rubber-band drag state
  const [dragOffsets, setDragOffsets] = useState<Readonly<Record<string, Point2D>>>({});
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const glideRafRef = useRef<number>(0);
  const wheelRafRef = useRef<number>(0);
  const pendingWheelRef = useRef<{ factor: number; clientX: number; clientY: number } | null>(null);
  const dragRafRef = useRef<number>(0);
  const pendingNodeDragRef = useRef<{ nodeId: string; x: number; y: number } | null>(null);
  const pendingPanClientRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const cachedProjectionRef = useRef<ConstellationSvgProjection | null>(null);
  const panDragRef = useRef<ConstellationPanDragState>({
    active: false,
    originX: 0,
    originY: 0,
    startX: 0,
    startY: 0,
    lastClientX: 0,
    lastClientY: 0,
    lastScale: 1,
    panX: 0,
    panY: 0,
    moved: false,
  });
  const nodeDragRef = useRef<{
    active: boolean;
    nodeId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
    deltaX: number;
    deltaY: number;
  }>({
    active: false,
    nodeId: "",
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
    deltaX: 0,
    deltaY: 0,
  });

  const layout = useMemo(() => {
    if (precomputedLayout !== undefined) return precomputedLayout ?? EMPTY_CONSTELLATION_LAYOUT;
    if (!graphReady && edges.length === 0) return EMPTY_CONSTELLATION_LAYOUT;
    return buildConstellationLayout(pages, toc, edges, paramHubIds);
  }, [precomputedLayout, graphReady, pages, toc, edges, paramHubIds]);

  // Fast 1-hop adjacency lookup for tactile elastic tug during node dragging
  const adjacencyById = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const e of layout.edges) {
      let aSet = map.get(e.from);
      if (!aSet) {
        aSet = new Set();
        map.set(e.from, aSet);
      }
      aSet.add(e.to);
      let bSet = map.get(e.to);
      if (!bSet) {
        bSet = new Set();
        map.set(e.to, bSet);
      }
      bSet.add(e.from);
    }
    return map;
  }, [layout.edges]);

  // Compute live star coordinates including settled drag offsets + active 1-hop elastic tug
  const livePosMap = useMemo(() => {
    const hasOffsets = Object.keys(dragOffsets).length > 0;
    const tugNeighbors = draggingNodeId ? adjacencyById.get(draggingNodeId) : undefined;
    const activeDragOff = draggingNodeId ? dragOffsets[draggingNodeId] : undefined;
    if (!hasOffsets) return null;

    const map = new Map<string, Point2D>();
    for (const n of layout.nodes) {
      const off = dragOffsets[n.id];
      let x = n.x + (off?.x ?? 0);
      let y = n.y + (off?.y ?? 0);
      if (draggingNodeId && n.id !== draggingNodeId && tugNeighbors?.has(n.id) && activeDragOff) {
        x += activeDragOff.x * 0.16;
        y += activeDragOff.y * 0.16;
      }
      map.set(n.id, { x, y });
    }
    return map;
  }, [layout.nodes, dragOffsets, draggingNodeId, adjacencyById]);

  const getPos = useCallback(
    (node: ConstellationNode): Point2D => livePosMap?.get(node.id) ?? { x: node.x, y: node.y },
    [livePosMap],
  );

  // Cancel any in-flight camera glide cleanly, optionally committing live DOM camera transform into React state
  const cancelGlide = useCallback((commit = true) => {
    if (glideRafRef.current) {
      cancelAnimationFrame(glideRafRef.current);
      glideRafRef.current = 0;
      if (commit) setCamera(cameraStateRef.current);
    }
  }, []);

  useEffect(() => {
    const invalidateProjection = () => {
      cachedProjectionRef.current = null;
    };
    window.addEventListener("resize", invalidateProjection);
    return () => {
      window.removeEventListener("resize", invalidateProjection);
      if (glideRafRef.current) {
        cancelAnimationFrame(glideRafRef.current);
        glideRafRef.current = 0;
      }
      if (wheelRafRef.current) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = 0;
      }
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = 0;
      }
    };
  }, []);

  useEffect(() => {
    onZoomChange?.(camera.zoom);
  }, [camera.zoom, onZoomChange]);

  const glideCameraTo = useCallback(
    (target: CameraState, durationMs = 320) => {
      cancelGlide(false);
      if (panDragRef.current.active) {
        panDragRef.current.active = false;
        setIsPanning(false);
      }
      const prefersReduced =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (prefersReduced || durationMs <= 0) {
        applyLiveCameraTransform(target);
        setCamera(target);
        return;
      }
      const start = cameraStateRef.current;
      const t0 = performance.now();
      const tick = (now: number) => {
        const u = Math.min(1, (now - t0) / durationMs);
        // Smooth cubic ease-out
        const ease = 1 - (1 - u) ** 3;
        const frameCam: CameraState = {
          zoom: Number((start.zoom + (target.zoom - start.zoom) * ease).toFixed(3)),
          panX: Number((start.panX + (target.panX - start.panX) * ease).toFixed(1)),
          panY: Number((start.panY + (target.panY - start.panY) * ease).toFixed(1)),
        };
        if (u < 1) {
          applyLiveCameraTransform(frameCam);
          glideRafRef.current = requestAnimationFrame(tick);
        } else {
          glideRafRef.current = 0;
          applyLiveCameraTransform(target);
          setCamera(target);
        }
      };
      glideRafRef.current = requestAnimationFrame(tick);
    },
    [cancelGlide, applyLiveCameraTransform],
  );

  const zoomAroundPoint = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      cancelGlide(false);
      const svg = svgRef.current;
      const projection = svg ? getSvgProjection(svg) : undefined;
      const next = applyConstellationZoom(cameraStateRef.current, factor, {
        projection,
        clientX,
        clientY,
        panDrag: panDragRef.current,
      });
      if (!next) return;
      applyLiveCameraTransform(next);
      setCamera(next);
    },
    [cancelGlide, applyLiveCameraTransform],
  );

  const focusNodeCamera = useCallback(
    (id: string, targetZoom = 1.75) => {
      const node = layout.nodesById.get(id);
      if (!node) return;
      const pt = getPos(node);
      const nextZoom = clampZoom(Math.max(cameraStateRef.current.zoom, targetZoom));
      // Shift slightly left when immersive so the floating right 340px Specimen Card never obscures the focused star
      const rightCardOffset = immersive ? -86 : 0;
      glideCameraTo({
        zoom: nextZoom,
        panX: Number(((CONSTELLATION_CX - pt.x) * nextZoom + rightCardOffset).toFixed(1)),
        panY: Number(((CONSTELLATION_CY - pt.y) * nextZoom).toFixed(1)),
      });
    },
    [layout.nodesById, getPos, immersive, glideCameraTo],
  );

  const focusNebulaCamera = useCallback(
    (sectorId: ConstellationSectorId | null) => {
      if (!sectorId) {
        glideCameraTo({ zoom: 1, panX: 0, panY: 0 });
        return;
      }
      const sec = layout.sectors.find((s) => s.spec.id === sectorId);
      if (!sec) return;
      const targetZoom = 1.48;
      glideCameraTo({
        zoom: targetZoom,
        panX: Number(((CONSTELLATION_CX - sec.cx) * targetZoom).toFixed(1)),
        panY: Number(((CONSTELLATION_CY - sec.cy) * targetZoom).toFixed(1)),
      });
    },
    [layout.sectors, glideCameraTo],
  );

  const resetView = useCallback(() => {
    setDragOffsets({});
    setDraggingNodeId(null);
    onSelectSector?.(null);
    glideCameraTo({ zoom: 1, panX: 0, panY: 0 });
  }, [glideCameraTo, onSelectSector]);

  // Expose camera controls cleanly to the unified 44px observatory command bar
  useEffect(() => {
    if (!cameraRef) return;
    cameraRef.current = {
      zoomIn: () => zoomAroundPoint(1.28),
      zoomOut: () => zoomAroundPoint(1 / 1.28),
      resetView,
      focusNode: focusNodeCamera,
      focusNebula: focusNebulaCamera,
    };
    return () => {
      if (cameraRef) cameraRef.current = null;
    };
  }, [cameraRef, zoomAroundPoint, resetView, focusNodeCamera, focusNebulaCamera]);

  // Non-passive wheel listener with rAF coalescing (1 projection + 1 camera commit per frame)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const flushWheel = () => {
      wheelRafRef.current = 0;
      const pending = pendingWheelRef.current;
      pendingWheelRef.current = null;
      if (!pending) return;
      zoomAroundPoint(pending.factor, pending.clientX, pending.clientY);
    };
    const onWheel = (e: globalThis.WheelEvent) => {
      if (!immersive && !e.ctrlKey && !e.metaKey && cameraStateRef.current.zoom <= 1.01) {
        return;
      }
      e.preventDefault();
      const intensity = Math.min(0.24, Math.max(0.06, Math.abs(e.deltaY) * 0.0014));
      const factor = e.deltaY < 0 ? 1 + intensity : 1 / (1 + intensity);
      const prev = pendingWheelRef.current;
      pendingWheelRef.current = {
        factor: prev ? prev.factor * factor : factor,
        clientX: e.clientX,
        clientY: e.clientY,
      };
      if (!wheelRafRef.current) {
        wheelRafRef.current = requestAnimationFrame(flushWheel);
      }
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      svg.removeEventListener("wheel", onWheel);
      if (wheelRafRef.current) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = 0;
      }
      pendingWheelRef.current = null;
    };
  }, [immersive, zoomAroundPoint]);

  const queryNorm = nodeQuery.trim().toLocaleLowerCase();
  const matchedIds = useMemo(() => {
    const out = new Set<string>();
    for (const p of pages) {
      const node = layout.nodesById.get(p.id);
      const modeOk =
        filter === "all" || (filter === "spine-40" && node?.isCore) || (filter === "params" && node?.isParam);
      if (!modeOk) continue;
      if (activeSectorId && node?.sectorId !== activeSectorId) continue;
      if (
        !queryNorm ||
        p.id.toLocaleLowerCase().includes(queryNorm) ||
        p.title.toLocaleLowerCase().includes(queryNorm) ||
        p.aliases.some((a) => a.toLocaleLowerCase().includes(queryNorm))
      ) {
        out.add(p.id);
      }
    }
    return out;
  }, [pages, filter, activeSectorId, queryNorm, layout.nodesById]);

  // Hovering on stage or hovering a neighbor chip in the specimen card highlights smoothly
  const activeId = hoveredId ?? focusId;
  const activeNode = activeId ? layout.nodesById.get(activeId) : undefined;
  const effectiveShowRef = Boolean(
    showReferenceNodes ||
      filter === "params" ||
      activeNode?.isReferenceArchive ||
      activeSectorId === "pavilion-reference",
  );

  const visibleNodeIds = useMemo(() => {
    const out = new Set<string>();
    for (const node of layout.nodes) {
      if (
        effectiveShowRef ||
        !node.isReferenceArchive ||
        node.id === activeId ||
        node.id === externalHoverId ||
        (queryNorm.length > 0 && matchedIds.has(node.id))
      ) {
        out.add(node.id);
      }
    }
    return out;
  }, [layout.nodes, effectiveShowRef, activeId, externalHoverId, queryNorm, matchedIds]);

  const visibleSectorCounts = useMemo(() => {
    const counts = new Map<ConstellationSectorId, number>();
    for (const node of layout.nodes) {
      if (!visibleNodeIds.has(node.id)) continue;
      counts.set(node.sectorId, (counts.get(node.sectorId) ?? 0) + 1);
    }
    return counts;
  }, [layout.nodes, visibleNodeIds]);

  const spotlight = useMemo(
    () => (graphReady ? classifyConstellationSpotlight(activeId, layout.edges) : null),
    [graphReady, activeId, layout.edges],
  );

  // Live sparse constellation skeleton path (recomputes only ~100 backbone edges on drag — kills 1,012-edge cobweb)
  const ambientPath = useMemo(() => {
    if (!livePosMap && visibleNodeIds.size === layout.nodes.length) return layout.ambientPath;
    const segs: string[] = [];
    for (const idx of layout.skeletonEdgeIndices) {
      const e = layout.edges[idx];
      if (!e || !visibleNodeIds.has(e.from) || !visibleNodeIds.has(e.to)) continue;
      if (!livePosMap) {
        segs.push(e.path);
      } else {
        const a = livePosMap.get(e.from);
        const b = livePosMap.get(e.to);
        if (!a || !b) continue;
        segs.push(computeFilamentPath(a.x, a.y, b.x, b.y, { curvature: 0.08 }));
      }
    }
    return segs.join(" ");
  }, [
    livePosMap,
    visibleNodeIds,
    layout.nodes.length,
    layout.ambientPath,
    layout.skeletonEdgeIndices,
    layout.edges,
  ]);

  // Live Spine-40 Local & Adjacent Trajectory (skips > 380px cross-center straight jumps)
  const coreTrajectoryPath = useMemo(() => {
    if (!livePosMap) return layout.coreTrajectoryPath;
    const pts: Point2D[] = [];
    for (const id of PRIMARY_READING_STOP_IDS) {
      const p = livePosMap.get(id);
      if (p) pts.push(p);
    }
    if (pts.length < 2) return "";
    const segs: string[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      if (Math.hypot(b.x - a.x, b.y - a.y) > SPINE_40_TRAJECTORY_MAX_DIST) continue;
      segs.push(computeFilamentPath(a.x, a.y, b.x, b.y, { curvature: 0.14 }));
    }
    return segs.join(" ");
  }, [livePosMap, layout.coreTrajectoryPath]);

  // 4-Level Continuous Zoom Semantic LOD + 1-Hop Neighbor Priority Boost + 2-Slot AABB Collision Culling
  const labelScale = 1 / Math.max(0.75, camera.zoom) ** 0.36;

  const visibleLabels = useMemo(
    () =>
      solveVisibleConstellationLabels({
        nodes: layout.nodes,
        visibleNodeIds,
        getPos,
        activeId,
        externalHoverId,
        spotlight,
        matchedIds,
        queryNorm,
        zoom: camera.zoom,
        panX: camera.panX,
        panY: camera.panY,
      }),
    [
      layout.nodes,
      visibleNodeIds,
      getPos,
      activeId,
      externalHoverId,
      spotlight,
      matchedIds,
      queryNorm,
      camera.zoom,
      camera.panX,
      camera.panY,
    ],
  );

  const flushPendingDragFrame = useCallback(() => {
    dragRafRef.current = 0;
    const pendingNode = pendingNodeDragRef.current;
    if (pendingNode) {
      pendingNodeDragRef.current = null;
      setDragOffsets((prev) => ({
        ...prev,
        [pendingNode.nodeId]: { x: pendingNode.x, y: pendingNode.y },
      }));
    }
    const pendingPan = pendingPanClientRef.current;
    if (pendingPan && panDragRef.current.active) {
      pendingPanClientRef.current = null;
      const svg = svgRef.current;
      const proj = cachedProjectionRef.current ?? (svg ? getSvgProjection(svg) : null);
      if (proj) {
        cachedProjectionRef.current = proj;
        applyLiveCameraTransform(
          stepConstellationPanDrag(
            panDragRef.current,
            cameraStateRef.current,
            pendingPan.clientX,
            pendingPan.clientY,
            proj.scale,
          ),
        );
      }
    }
  }, [applyLiveCameraTransform]);

  const handleSvgPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const projection = getSvgProjection(e.currentTarget);
    cachedProjectionRef.current = projection;
    const starEl = (e.target as Element)?.closest?.<Element>("[data-star-node]");
    if (starEl) {
      const nodeId = starEl.getAttribute("data-star-id");
      if (!nodeId) return;
      e.stopPropagation();
      cancelGlide();
      e.currentTarget.setPointerCapture(e.pointerId);
      const curOff = dragOffsets[nodeId] ?? { x: 0, y: 0 };
      nodeDragRef.current = {
        active: true,
        nodeId,
        startX: e.clientX,
        startY: e.clientY,
        origX: curOff.x,
        origY: curOff.y,
        moved: false,
        deltaX: 0,
        deltaY: 0,
      };
      return;
    }

    // Empty-space drag pans the galaxy smoothly
    cancelGlide();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsPanning(true);
    panDragRef.current = {
      active: true,
      originX: e.clientX,
      originY: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      lastScale: projection.scale,
      panX: cameraStateRef.current.panX,
      panY: cameraStateRef.current.panY,
      moved: false,
    };
  };

  const handleSvgPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;

    if (nodeDragRef.current.active) {
      const nd = nodeDragRef.current;
      const dxClient = e.clientX - nd.startX;
      const dyClient = e.clientY - nd.startY;
      if (!nd.moved && Math.hypot(dxClient, dyClient) < DRAG_CLICK_THRESHOLD_PX) return;
      if (!nd.moved) {
        nd.moved = true;
        setDraggingNodeId(nd.nodeId);
      }
      const proj = cachedProjectionRef.current ?? getSvgProjection(svg);
      cachedProjectionRef.current = proj;
      const worldFactor = 1 / (proj.scale * cameraStateRef.current.zoom);
      const nextDx = Number((nd.origX + dxClient * worldFactor).toFixed(1));
      const nextDy = Number((nd.origY + dyClient * worldFactor).toFixed(1));
      nd.deltaX = nextDx;
      nd.deltaY = nextDy;
      pendingNodeDragRef.current = { nodeId: nd.nodeId, x: nextDx, y: nextDy };
      if (!dragRafRef.current) {
        dragRafRef.current = requestAnimationFrame(flushPendingDragFrame);
      }
      return;
    }

    if (panDragRef.current.active) {
      pendingPanClientRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (!dragRafRef.current) {
        dragRafRef.current = requestAnimationFrame(flushPendingDragFrame);
      }
    }
  };

  const handleSvgPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (dragRafRef.current) {
      cancelAnimationFrame(dragRafRef.current);
      flushPendingDragFrame();
    }
    cachedProjectionRef.current = null;

    if (nodeDragRef.current.active) {
      const nd = nodeDragRef.current;
      nodeDragRef.current.active = false;
      setDraggingNodeId(null);
      if (!nd.moved) {
        onSelectFocus(nd.nodeId);
      }
      return;
    }

    if (panDragRef.current.active) {
      const wasMoved = panDragRef.current.moved;
      panDragRef.current.active = false;
      setIsPanning(false);
      if (wasMoved) {
        setCamera(cameraStateRef.current);
      } else {
        onClearFocus?.();
      }
    }
  };

  const transformAttr = formatCameraTransform(cameraStateRef.current);
  const glowFilterId = `${uid}-star-glow`;
  const arrowUpId = `${uid}-arrow-up`;
  const arrowDownId = `${uid}-arrow-down`;

  // Memoize static Layer 0 astrolabe geometry & field dust so focus/hover re-renders never rebuild 150+ static nodes
  const astrolabeLayer = useMemo(
    () => (
      <g className="constellation-astrolabe-layer" pointerEvents="none">
        <ellipse
          cx={CONSTELLATION_CX}
          cy={CONSTELLATION_CY}
          rx={245}
          ry={146}
          className="constellation-astrolabe-ring"
        />
        <ellipse
          cx={CONSTELLATION_CX}
          cy={CONSTELLATION_CY}
          rx={495}
          ry={292}
          className="constellation-astrolabe-ring"
        />
        <ellipse
          cx={CONSTELLATION_CX}
          cy={CONSTELLATION_CY}
          rx={745}
          ry={430}
          className="constellation-astrolabe-ring is-outer"
        />
        <path
          d={`M ${CONSTELLATION_CX - 760} ${CONSTELLATION_CY + 250} Q ${CONSTELLATION_CX} ${CONSTELLATION_CY - 80} ${CONSTELLATION_CX + 760} ${CONSTELLATION_CY - 250}`}
          className="constellation-astrolabe-ecliptic"
        />
        {Array.from({ length: 36 }, (_, k) => k * 10).map((deg) => {
          const angle = (deg * Math.PI) / 180;
          const isMajor = deg % 30 === 0;
          const innerRx = isMajor ? 724 : 736;
          const innerRy = isMajor ? 418 : 425;
          const outerRx = isMajor ? 756 : 748;
          const outerRy = isMajor ? 436 : 432;
          const x1 = Number((CONSTELLATION_CX + Math.cos(angle) * innerRx).toFixed(1));
          const y1 = Number((CONSTELLATION_CY + Math.sin(angle) * innerRy).toFixed(1));
          const x2 = Number((CONSTELLATION_CX + Math.cos(angle) * outerRx).toFixed(1));
          const y2 = Number((CONSTELLATION_CY + Math.sin(angle) * outerRy).toFixed(1));
          return (
            <line
              key={`az-${deg}`}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              className={`constellation-astrolabe-tick${isMajor ? " is-major" : ""}`}
            />
          );
        })}
        {FIELD_DUST_STARS.map((dust) => (
          <circle
            key={`dust-${dust.x}-${dust.y}`}
            cx={dust.x}
            cy={dust.y}
            r={dust.r}
            opacity={dust.opacity}
            className="constellation-field-dust"
          />
        ))}
      </g>
    ),
    [],
  );

  const hasSpotlight = Boolean(spotlight || activeSectorId || queryNorm.length > 0);
  const ambientStrokeWidth = Number((0.75 / Math.sqrt(Math.max(0.8, camera.zoom))).toFixed(2));
  const hiddenRefCount = layout.nodes.length - visibleNodeIds.size;

  return (
    <section
      className={`constellation-stage${immersive ? " is-immersive" : " is-compact"}${isPanning ? " is-panning" : ""}${draggingNodeId ? " is-dragging-node" : ""}`}
      data-testid="wiki-constellation-stage"
      data-reference-nodes-visible={effectiveShowRef ? "true" : "false"}
      aria-label="知识导览星图 · 星象全景"
    >
      <svg
        ref={svgRef}
        className="constellation-svg"
        viewBox={`0 0 ${CONSTELLATION_W} ${CONSTELLATION_H}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={
          hiddenRefCount > 0
            ? `知识导览星图，当前展示 ${visibleNodeIds.size} 个核心与机制节点（已收起 ${hiddenRefCount} 个参数与来源档案），共 ${layout.edges.length} 条因果连线`
            : `知识导览星图，包含 ${layout.nodes.length} 个篇章节点与 ${layout.edges.length} 条因果连线`
        }
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
        onPointerCancel={handleSvgPointerUp}
      >
        <defs>
          <filter id={glowFilterId} x="-70%" y="-70%" width="240%" height="240%">
            <feGaussianBlur stdDeviation="2.6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          {/* 6 Soft Radial Gradient Nebula Clouds (zero raw #hex, theme-reactive via CSS vars) */}
          {layout.sectors.map((sec) => (
            <radialGradient key={sec.spec.id} id={`${uid}-nebula-${sec.spec.id}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={sec.spec.colorVar} stopOpacity="1" />
              <stop offset="52%" stopColor={sec.spec.colorVar} stopOpacity="0.45" />
              <stop offset="100%" stopColor={sec.spec.colorVar} stopOpacity="0" />
            </radialGradient>
          ))}

          {/* Directional micro-arrowheads for 1-hop causal filaments (symmetric conflict/alternative edges use zero arrowheads) */}
          <marker
            id={arrowUpId}
            viewBox="0 0 8 8"
            refX="6.8"
            refY="4"
            markerWidth="5.5"
            markerHeight="5.5"
            orient="auto"
          >
            <path d="M1 1.4 L7 4 L1 6.6 z" fill="var(--cosmos-up)" />
          </marker>
          <marker
            id={arrowDownId}
            viewBox="0 0 8 8"
            refX="6.8"
            refY="4"
            markerWidth="5.5"
            markerHeight="5.5"
            orient="auto"
          >
            <path d="M1 1.4 L7 4 L1 6.6 z" fill="var(--cosmos-down)" />
          </marker>
        </defs>

        <g ref={cameraGroupRef} transform={transformAttr}>
          {/* Layer 0: Deep-Cosmos Celestial Astrolabe Grid & Deterministic Background Star Dust */}
          {astrolabeLayer}
          {/* Layer 1: 6 Organic Soft Radial Nebula Clouds + Quiet Typographic Watermarks */}
          <g className="constellation-nebulae">
            {layout.sectors.map((sec) => {
              const visibleCount = visibleSectorCounts.get(sec.spec.id) ?? 0;
              if (visibleCount === 0) return null;
              const isSelected = activeSectorId === sec.spec.id;
              const isDimmed = Boolean(activeSectorId && !isSelected);
              return (
                <g
                  key={sec.spec.id}
                  className={`constellation-nebula-group${isSelected ? " is-selected" : ""}${isDimmed ? " is-dimmed" : ""}`}
                >
                  <ellipse
                    cx={sec.cx}
                    cy={sec.cy}
                    rx={sec.rx}
                    ry={sec.ry}
                    fill={`url(#${uid}-nebula-${sec.spec.id})`}
                    className="constellation-nebula-cloud"
                  />
                  <text
                    x={sec.labelX}
                    y={sec.labelY}
                    textAnchor={sec.labelAnchor}
                    className="constellation-nebula-watermark"
                    style={{ fontSize: `${(11.2 * labelScale).toFixed(1)}px` }}
                  >
                    {sec.spec.shortLabel} · {visibleCount}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Layer 2: Sparse Constellation Skeleton (~100 backbone edges) + Core-26 Main-Sequence Trajectory */}
          {ambientPath && (
            <path
              d={ambientPath}
              fill="none"
              stroke="var(--cosmos-skeleton)"
              strokeWidth={ambientStrokeWidth}
              className={`constellation-ambient-web${hasSpotlight ? " is-dimmed" : ""}`}
            />
          )}
          {coreTrajectoryPath && (
            <path
              d={coreTrajectoryPath}
              fill="none"
              stroke="var(--cosmos-trajectory)"
              strokeWidth={Number((1.05 / Math.sqrt(Math.max(0.8, camera.zoom))).toFixed(2))}
              strokeDasharray="4 4.5"
              className={`constellation-core-trajectory${hasSpotlight ? " is-dimmed" : ""}`}
            />
          )}

          {/* Layer 3: Active 1-Hop Causal Filaments (Quadratic Bézier + Directional Micro-Arrowheads) */}
          {spotlight && (
            <g className="constellation-active-edges">
              {spotlight.activeEdges.map(({ edge, role }) => {
                if (!visibleNodeIds.has(edge.from) || !visibleNodeIds.has(edge.to)) return null;
                const aNode = layout.nodesById.get(edge.from);
                const bNode = layout.nodesById.get(edge.to);
                if (!aNode || !bNode) return null;
                const aPos = getPos(aNode);
                const bPos = getPos(bNode);
                const isEmphasized =
                  externalHoverId === edge.from ||
                  externalHoverId === edge.to ||
                  draggingNodeId === edge.from ||
                  draggingNodeId === edge.to;

                // Orient arrow along semantic flow: upstream foundation -> active -> downstream dependent;
                // symmetric conflict/alternative edges render as non-directional dashed curves without arrowheads.
                const oriented = orientSpotlightFilament({
                  role,
                  fromNode: aNode,
                  toNode: bNode,
                  fromPos: aPos,
                  toPos: bPos,
                });

                const d = computeFilamentPath(oriented.sx, oriented.sy, oriented.ex, oriented.ey, {
                  trimStart: oriented.trimStart,
                  trimEnd: oriented.trimEnd,
                });

                const stroke =
                  role === "upstream"
                    ? "var(--cosmos-up)"
                    : role === "downstream"
                      ? "var(--cosmos-down)"
                      : "var(--cosmos-conflict)";
                const markerEnd = !oriented.directional
                  ? undefined
                  : role === "upstream"
                    ? `url(#${arrowUpId})`
                    : `url(#${arrowDownId})`;
                const baseWidth = role === "conflict" ? 1.85 : 1.55;
                const strokeWidth = Number(
                  (
                    (isEmphasized ? baseWidth + 0.45 : baseWidth) /
                    Math.max(0.85, camera.zoom) ** 0.25
                  ).toFixed(2),
                );

                return (
                  <path
                    key={edge.key}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    strokeDasharray={role === "conflict" ? "4 3" : undefined}
                    markerEnd={markerEnd}
                    data-edge-role={role}
                    data-edge-kind={edge.kind}
                    data-edge-start={oriented.startId}
                    data-edge-end={oriented.endId}
                    opacity={externalHoverId && !isEmphasized ? 0.34 : 0.92}
                    filter={isEmphasized ? `url(#${glowFilterId})` : undefined}
                  />
                );
              })}
            </g>
          )}

          {/* Layer 4: 3-Tier Stars & Optical Diffraction Halos */}
          <g className="constellation-stars">
            {layout.nodes.map((node) => {
              if (!visibleNodeIds.has(node.id)) return null;
              const pos = getPos(node);
              const isActive = node.id === activeId;
              const isExtHover = node.id === externalHoverId;
              const isUp = spotlight?.upstreamIds.has(node.id) ?? false;
              const isDown = spotlight?.downstreamIds.has(node.id) ?? false;
              const isConflict = spotlight?.conflictIds.has(node.id) ?? false;
              const isNeighbor = isUp || isDown || isConflict;
              const isMatched = matchedIds.has(node.id);
              const isRead = canonicalReadIds.has(node.id);
              const isSuperHub = node.tier === "super-hub";

              const isSatellite = node.tier === "satellite";
              const isBridge = node.tier === "bridge";

              // Panoramic Overview: zero ghost-dimming! All 6 constellations shine with 3-magnitude depth.
              let opacity = isSuperHub ? 0.98 : isBridge ? 0.9 : camera.zoom >= 1.45 ? 0.78 : 0.58;
              if (spotlight) {
                if (isActive || isExtHover || isNeighbor) opacity = 1;
                else if (queryNorm && isMatched) opacity = 0.84;
                else opacity = isMatched ? 0.22 : 0.1;
              } else if (!isMatched) {
                opacity = 0.14;
              }

              const fill = isActive
                ? "var(--cosmos-active-star)"
                : isConflict
                  ? "var(--cosmos-conflict)"
                  : isUp
                    ? "var(--cosmos-up)"
                    : isDown
                      ? "var(--cosmos-down)"
                      : node.colorVar;

              const renderR = isActive
                ? node.r + 1.8
                : isExtHover
                  ? node.r + 1.4
                  : isNeighbor
                    ? node.r + 0.8
                    : node.r;
              const spikeArm = Number((renderR * (isActive ? 2.45 : 2.1)).toFixed(1));

              return (
                <a
                  key={node.id}
                  href={`#/wiki?view=graph&focus=${encodeURIComponent(node.id)}`}
                  data-star-node="1"
                  data-star-id={node.id}
                  data-star-tier={node.tier}
                  data-testid={`constellation-node-${node.id}`}
                  className={`constellation-star-node${isActive ? " is-active" : ""}${isNeighbor ? " is-neighbor" : ""}${isSuperHub ? " is-super-hub" : ""}${isSatellite ? " is-satellite" : ""}`}
                  style={{ opacity }}
                  tabIndex={isActive || node.isCore || isNeighbor ? 0 : -1}
                  aria-label={`${node.title}（${node.sectorLabel}）`}
                  onMouseEnter={() => {
                    if (!draggingNodeId) {
                      setHoveredId(node.id);
                      onHoverNode?.(node.id);
                    }
                  }}
                  onMouseLeave={() => {
                    if (!draggingNodeId) {
                      setHoveredId((cur) => (cur === node.id ? null : cur));
                      onHoverNode?.(null);
                    }
                  }}
                  onFocus={() => {
                    setHoveredId(node.id);
                    onHoverNode?.(node.id);
                  }}
                  onBlur={() => {
                    setHoveredId((cur) => (cur === node.id ? null : cur));
                    onHoverNode?.(null);
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    // Click selection handled on pointerup (<4px travel); keep keyboard Enter support here
                    if (e.detail === 0) onSelectFocus(node.id);
                  }}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    onSelectFocus(node.id);
                    focusNodeCamera(node.id);
                  }}
                >
                  {/* Generous invisible pointer hit target */}
                  <circle cx={pos.x} cy={pos.y} r={Math.max(10, renderR + 5)} fill="transparent" />

                  {/* Mag-1 Alpha double concentric orbital rings & 4-point compass diffraction spikes (✦) */}
                  {(isSuperHub || isActive || isExtHover) && (
                    <>
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r={isActive || isExtHover ? renderR + 7.2 : renderR + 4.4}
                        fill="none"
                        stroke={isActive || isExtHover ? "var(--cosmos-trajectory)" : fill}
                        strokeWidth={isActive || isExtHover ? "1.35" : "0.75"}
                        strokeDasharray={
                          isActive ? undefined : isSuperHub && !node.isCore ? "2.5 2.5" : undefined
                        }
                        opacity={isActive || isExtHover ? 0.92 : 0.44}
                      />
                      {isSuperHub && !isActive && (
                        <circle
                          cx={pos.x}
                          cy={pos.y}
                          r={renderR + 2.1}
                          fill="none"
                          stroke={fill}
                          strokeWidth="0.55"
                          opacity="0.34"
                        />
                      )}
                      <path
                        d={`M ${(pos.x - spikeArm).toFixed(1)} ${pos.y.toFixed(1)} L ${(pos.x + spikeArm).toFixed(1)} ${pos.y.toFixed(1)} M ${pos.x.toFixed(1)} ${(pos.y - spikeArm).toFixed(1)} L ${pos.x.toFixed(1)} ${(pos.y + spikeArm).toFixed(1)}`}
                        stroke={isActive ? "var(--cosmos-active-star)" : fill}
                        strokeWidth={isActive ? "1.05" : "0.8"}
                        strokeLinecap="round"
                        opacity={isActive || isExtHover ? 0.88 : 0.56}
                        pointerEvents="none"
                      />
                    </>
                  )}

                  {/* Luminous / Mineral Jewel Star Core */}
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={renderR}
                    fill={fill}
                    stroke={isRead ? "var(--cosmos-down)" : "var(--cosmos-star-sep)"}
                    strokeWidth={isRead ? "1.7" : isActive ? "1.5" : "0.85"}
                    filter={isActive || isExtHover || isSuperHub ? `url(#${glowFilterId})` : undefined}
                  />

                  {/* Crisp inner specular separation dot on Mag-1 / Active / Read stars */}
                  {(isSuperHub || isRead || isActive) && renderR >= 3.8 && (
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={Math.max(1.5, renderR * 0.32)}
                      fill="var(--cosmos-star-pin)"
                      opacity={isActive ? 0.98 : 0.9}
                    />
                  )}
                </a>
              );
            })}
          </g>

          {/* Layer 5: Zero-Ellipsis Optical Haloed Labels rendered ABOVE all stars & filaments */}
          <g className="constellation-labels" pointerEvents="none">
            {layout.nodes.map((node) => {
              const placed = visibleLabels.get(node.id);
              if (!placed) return null;
              const pos = getPos(node);
              const isActive = node.id === activeId;
              const isExtHover = node.id === externalHoverId;
              const isNeighbor = spotlight?.neighborIds.has(node.id) ?? false;
              const isEmphasized = isActive || isExtHover;

              return (
                <text
                  key={`lbl-${node.id}`}
                  x={pos.x}
                  y={placed.labelY}
                  textAnchor="middle"
                  data-label-id={node.id}
                  data-label-side={placed.side}
                  className={`constellation-star-label${isEmphasized ? " is-active" : isNeighbor ? " is-neighbor" : ""}`}
                  style={{ fontSize: `${placed.fontSize.toFixed(1)}px` }}
                >
                  {node.shortLabel}
                </text>
              );
            })}
          </g>
        </g>
      </svg>
    </section>
  );
}

export interface Spine40OrbitalStageGroup {
  readonly id: string;
  readonly shortTitle: string;
  readonly ids: readonly string[];
  readonly offset: number;
  readonly colorVar: string;
}

export interface Spine40OrbitalStageProps {
  readonly stages: readonly Spine40OrbitalStageGroup[];
  readonly labelsById: ReadonlyMap<string, string>;
  readonly canonicalReadIds: ReadonlySet<string>;
  readonly recommendedId: string | undefined;
  readonly activeId?: string | undefined;
  readonly matchedIds?: ReadonlySet<string> | undefined;
  readonly onSelectNode: (id: string) => void;
}

/**
 * Tab 2 Dedicated Full-Width Spine-40 8-Act Dual-Horizon Orbital Constellation Map.
 * Splits the 8 Acts cleanly into two luminous horizons (Row 0: Acts 1–5 = 22 stops; Row 1: Acts 6–8 = 18 stops)
 * across x = 76..1604 with 4-tier staggered callsigns so all 40 stops and 8 act headers render with 0 overlap.
 */
export function Spine40OrbitalStage({
  stages,
  labelsById,
  canonicalReadIds,
  recommendedId,
  activeId,
  matchedIds,
  onSelectNode,
}: Spine40OrbitalStageProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const glowId = `${uid}-orb-glow`;

  const W = 1680;
  const H = 520;
  const ROW_SPLIT_Y = 262;
  const startX = 76;
  const endX = 1604;
  const splitStageIdx = Math.min(5, stages.length);
  const rows: ReadonlyArray<{
    readonly rowIdx: 0 | 1;
    readonly baseY: number;
    readonly horizonY: number;
    readonly rowStages: readonly Spine40OrbitalStageGroup[];
  }> = [
    { rowIdx: 0 as const, baseY: 0, horizonY: 140, rowStages: stages.slice(0, splitStageIdx) },
    { rowIdx: 1 as const, baseY: ROW_SPLIT_Y, horizonY: 402, rowStages: stages.slice(splitStageIdx) },
  ].filter((r) => r.rowStages.length > 0);

  interface OrbitalStar {
    readonly id: string;
    readonly rowIdx: 0 | 1;
    readonly baseY: number;
    readonly orderNum: number;
    readonly label: string;
    readonly x: number;
    readonly y: number;
    readonly tierSlot: 0 | 1 | 2 | 3;
    readonly colorVar: string;
    readonly isRead: boolean;
    readonly isNext: boolean;
    readonly isActive: boolean;
  }

  const stageBands: Array<{
    readonly id: string;
    readonly rowIdx: 0 | 1;
    readonly baseY: number;
    readonly shortTitle: string;
    readonly x0: number;
    readonly x1: number;
    readonly dividerX: number | null;
    readonly colorVar: string;
    readonly readCount: number;
    readonly total: number;
  }> = [];
  const stars: OrbitalStar[] = [];

  for (const row of rows) {
    const rowCount = row.rowStages.reduce((acc, s) => acc + s.ids.length, 0) || 1;
    const stepX = rowCount > 1 ? (endX - startX) / (rowCount - 1) : 0;
    let rowLocalIdx = 0;

    for (let sIdx = 0; sIdx < row.rowStages.length; sIdx++) {
      const st = row.rowStages[sIdx]!;
      const bandStartIdx = rowLocalIdx;
      let readCount = 0;

      for (let i = 0; i < st.ids.length; i++) {
        const id = st.ids[i]!;
        const orderNum = st.offset + i;
        const x = Number((startX + rowLocalIdx * stepX).toFixed(1));
        const phase = (rowLocalIdx / Math.max(1, rowCount - 1)) * Math.PI * 3.0;
        const y = Number((row.horizonY + Math.sin(phase) * 18).toFixed(1));
        const isRead = canonicalReadIds.has(id);
        if (isRead) readCount += 1;
        const label = SPINE_40_ORBITAL_LABELS[id] ?? labelsById.get(id) ?? id;
        const tierSlot = (rowLocalIdx % 4) as 0 | 1 | 2 | 3;
        stars.push({
          id,
          rowIdx: row.rowIdx,
          baseY: row.baseY,
          orderNum,
          label,
          x,
          y,
          tierSlot,
          colorVar: st.colorVar,
          isRead,
          isNext: id === recommendedId,
          isActive: id === activeId,
        });
        rowLocalIdx += 1;
      }

      const bandEndIdx = Math.max(bandStartIdx, rowLocalIdx - 1);
      const firstX = startX + bandStartIdx * stepX;
      const lastX = startX + bandEndIdx * stepX;
      const dividerX = sIdx > 0 ? Number((firstX - stepX * 0.5).toFixed(1)) : null;

      stageBands.push({
        id: st.id,
        rowIdx: row.rowIdx,
        baseY: row.baseY,
        shortTitle: st.shortTitle,
        x0: Number((sIdx === 0 ? startX - 28 : firstX - stepX * 0.44).toFixed(1)),
        x1: Number((sIdx === row.rowStages.length - 1 ? endX + 28 : lastX + stepX * 0.44).toFixed(1)),
        dividerX,
        colorVar: st.colorVar,
        readCount,
        total: st.ids.length,
      });
    }
  }

  const basePathSegs: string[] = [];
  const completedPathSegs: string[] = [];
  let rowWrapOut: OrbitalStar | undefined;
  let rowWrapIn: OrbitalStar | undefined;
  for (let i = 0; i < stars.length - 1; i++) {
    const a = stars[i]!;
    const b = stars[i + 1]!;
    if (a.rowIdx !== b.rowIdx) {
      rowWrapOut = a;
      rowWrapIn = b;
      continue;
    }
    const mx = Number(((a.x + b.x) * 0.5).toFixed(1));
    const seg = `M ${a.x} ${a.y} C ${mx} ${a.y} ${mx} ${b.y} ${b.x} ${b.y}`;
    basePathSegs.push(seg);
    if (a.isRead && (b.isRead || b.isNext)) {
      completedPathSegs.push(seg);
    }
  }

  return (
    <section
      className="constellation-orbital-stage"
      data-testid="wiki-constellation-stage"
      aria-label="八幕 40 篇顺读主线星轨"
    >
      <svg
        className="constellation-orbital-svg"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`八幕 40 篇顺读主线星轨，共 ${stars.length} 颗主干星标`}
      >
        <defs>
          <filter id={glowId} x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="2.6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Engraved Dual-Horizon Astrolabe & subtle field dust */}
        <g pointerEvents="none">
          {rows.map((row) => (
            <g key={`horizon-${row.rowIdx}`}>
              <line
                x1={32}
                y1={row.horizonY}
                x2={W - 32}
                y2={row.horizonY}
                className="constellation-astrolabe-ring"
              />
              <ellipse
                cx={W * 0.5}
                cy={row.horizonY}
                rx={800}
                ry={78}
                className="constellation-astrolabe-ring"
              />
            </g>
          ))}
          {rows.length > 1 && (
            <line
              x1={32}
              y1={ROW_SPLIT_Y}
              x2={W - 32}
              y2={ROW_SPLIT_Y}
              className="constellation-orbital-divider"
            />
          )}
          {FIELD_DUST_STARS.slice(0, 56).map((d) => (
            <circle
              key={`od-${d.x}-${d.y}`}
              cx={Number(((d.x / CONSTELLATION_W) * W).toFixed(1))}
              cy={Number(((d.y / CONSTELLATION_H) * H).toFixed(1))}
              r={d.r}
              opacity={d.opacity * 0.72}
              className="constellation-field-dust"
            />
          ))}
        </g>

        {/* 8 Act Orbit Headers & Meridian Dividers */}
        {stageBands.map((band) => {
          const bandHeight = band.rowIdx === 0 && rows.length > 1 ? ROW_SPLIT_Y - 10 : H - band.baseY - 12;
          return (
            <g key={band.id}>
              {band.dividerX !== null && (
                <line
                  x1={band.dividerX}
                  y1={band.baseY + 14}
                  x2={band.dividerX}
                  y2={band.baseY + bandHeight}
                  className="constellation-orbital-divider"
                />
              )}
              <circle cx={band.x0 + 8} cy={band.baseY + 24} r={3.8} fill={band.colorVar} />
              <text x={band.x0 + 18} y={band.baseY + 28} className="constellation-orbital-station-title">
                {band.shortTitle}
              </text>
              <text
                x={band.x1 - 4}
                y={band.baseY + 28}
                textAnchor="end"
                className="constellation-orbital-station-meta"
              >
                {band.readCount}/{band.total}
              </text>
            </g>
          );
        })}

        {/* Main-Sequence Orbital Curves + Row 0 -> Row 1 Wrap Cues */}
        {basePathSegs.length > 0 && (
          <path d={basePathSegs.join(" ")} fill="none" className="constellation-orbital-track" />
        )}
        {completedPathSegs.length > 0 && (
          <path
            d={completedPathSegs.join(" ")}
            fill="none"
            className="constellation-orbital-track is-read"
            filter={`url(#${glowId})`}
          />
        )}
        {rowWrapOut && rowWrapIn && (
          <g pointerEvents="none">
            <line
              x1={rowWrapOut.x + 8}
              y1={rowWrapOut.y}
              x2={Math.min(W - 22, rowWrapOut.x + 42)}
              y2={rowWrapOut.y}
              className={`constellation-orbital-wrap${rowWrapOut.isRead ? " is-read" : ""}`}
            />
            <text
              x={Math.min(W - 18, rowWrapOut.x + 44)}
              y={rowWrapOut.y - 6}
              textAnchor="end"
              className="constellation-orbital-wrap-label"
            >
              续第 6 幕 ↘
            </text>
            <line
              x1={Math.max(22, rowWrapIn.x - 42)}
              y1={rowWrapIn.y}
              x2={rowWrapIn.x - 8}
              y2={rowWrapIn.y}
              className={`constellation-orbital-wrap${rowWrapOut.isRead && (rowWrapIn.isRead || rowWrapIn.isNext) ? " is-read" : ""}`}
            />
            <text
              x={Math.max(18, rowWrapIn.x - 44)}
              y={rowWrapIn.y - 6}
              textAnchor="start"
              className="constellation-orbital-wrap-label"
            >
              ↘ 接第 5 幕
            </text>
          </g>
        )}

        {/* 40 Spine Stars with Dual-Row 4-Tier Collision-Free Staggered Callsigns */}
        {stars.map((s) => {
          const isDimmed = Boolean(matchedIds && !matchedIds.has(s.id));
          const r = s.isNext ? 7.6 : s.isActive ? 7.2 : s.isRead ? 6.4 : 5.6;
          const isAbove = s.tierSlot === 0 || s.tierSlot === 2;
          const isFar = s.tierSlot === 0 || s.tierSlot === 3;
          const labelY =
            s.tierSlot === 0
              ? s.baseY + 74
              : s.tierSlot === 2
                ? s.baseY + 104
                : s.tierSlot === 1
                  ? s.baseY + 182
                  : s.baseY + 224;
          const idxY = isAbove ? labelY - 13 : labelY + 13;
          const leaderStartY = isAbove ? s.y - r - 3 : s.y + r + 3;
          const leaderEndY = isAbove ? labelY + 5 : labelY - 12;
          const fill = s.isNext
            ? "var(--cosmos-trajectory)"
            : s.isActive
              ? "var(--cosmos-active-star)"
              : s.isRead
                ? "var(--cosmos-down)"
                : s.colorVar;
          const beaconStroke = s.isNext ? "var(--cosmos-trajectory)" : "var(--cosmos-active-star)";
          const spike = Number((r * 2.15).toFixed(1));
          return (
            <a
              key={s.id}
              href={`#/wiki?view=graph&focus=${encodeURIComponent(s.id)}`}
              className={`constellation-orbital-star${s.isNext ? " is-next" : ""}${s.isActive ? " is-active" : ""}${s.isRead ? " is-read" : ""}${isDimmed ? " is-dimmed" : ""}`}
              data-testid={`orbital-node-${s.id}`}
              aria-label={`顺读第 ${s.orderNum} 站：${s.label}`}
              onClick={(e) => {
                e.preventDefault();
                onSelectNode(s.id);
              }}
            >
              <circle cx={s.x} cy={s.y} r={16} fill="transparent" />
              {isFar && (
                <line
                  x1={s.x}
                  y1={Number(leaderStartY.toFixed(1))}
                  x2={s.x}
                  y2={Number(leaderEndY.toFixed(1))}
                  className="constellation-orbital-leader"
                />
              )}
              {(s.isNext || s.isActive) && (
                <>
                  <circle
                    cx={s.x}
                    cy={s.y}
                    r={r + 6.5}
                    fill="none"
                    stroke={beaconStroke}
                    strokeWidth="1.45"
                    strokeDasharray={s.isNext ? "3 2.5" : undefined}
                    className={s.isNext ? "constellation-orbital-beacon" : undefined}
                  />
                  <path
                    d={`M ${(s.x - spike).toFixed(1)} ${s.y} L ${(s.x + spike).toFixed(1)} ${s.y} M ${s.x} ${(s.y - spike).toFixed(1)} L ${s.x} ${(s.y + spike).toFixed(1)}`}
                    stroke={beaconStroke}
                    strokeWidth="0.95"
                    opacity="0.88"
                  />
                </>
              )}
              <circle
                cx={s.x}
                cy={s.y}
                r={r}
                fill={fill}
                stroke="var(--cosmos-star-sep)"
                strokeWidth="1.6"
                filter={s.isNext || s.isRead || s.isActive ? `url(#${glowId})` : undefined}
              />
              <circle
                cx={s.x}
                cy={s.y}
                r={Math.max(1.7, r * 0.34)}
                fill="var(--cosmos-star-pin)"
                opacity={s.isRead || s.isNext ? 0.96 : 0.78}
              />
              <text
                x={s.x}
                y={Number(labelY.toFixed(1))}
                textAnchor="middle"
                className="constellation-orbital-label"
              >
                {s.label}
              </text>
              <text
                x={s.x}
                y={Number(idxY.toFixed(1))}
                textAnchor="middle"
                className="constellation-orbital-num"
              >
                {String(s.orderNum).padStart(2, "0")}
              </text>
            </a>
          );
        })}
      </svg>
    </section>
  );
}

export interface ParamAstrolabeItem {
  readonly id: string;
  readonly label: string;
  readonly note: string;
  readonly kind?: string | undefined;
}

export interface ParamBlastRadiusAstrolabeProps {
  readonly focusId: string;
  readonly flag: string;
  readonly tag: string;
  readonly foundations: readonly ParamAstrolabeItem[];
  readonly dependents: readonly ParamAstrolabeItem[];
  readonly siblings: readonly ParamAstrolabeItem[];
  readonly onInspectNode: (id: string) => void;
}

/** Natural multi-line SVG <tspan> wrapper — NEVER truncates or adds "...". */
function splitSvgLines(text: string, maxUnits: number): readonly string[] {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    units += text.charCodeAt(i) > 0x2e80 ? 1.0 : 0.56;
  }
  if (units <= maxUnits) return [text];

  // Prefer natural separator split (" / ", " 与 ", "：", " ") near midpoint
  const mid = Math.floor(text.length * 0.52);
  let bestSplit = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 3; i < text.length - 3; i++) {
    const ch = text[i];
    if (ch === " " || ch === "/" || ch === "、" || ch === "：" || ch === "与") {
      const dist = Math.abs(i - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestSplit = ch === " " || ch === "/" ? i : i + 1;
      }
    }
  }
  if (bestSplit > 0) {
    const first = text.slice(0, bestSplit).trim();
    const second = text
      .slice(bestSplit)
      .replace(/^[\s/]+/, "")
      .trim();
    if (first && second) return [first, second];
  }
  return [text];
}

/**
 * Tab 3 Dedicated Radial Ego-Centric Parameter Blast-Radius Astrolabe.
 * Generous 1160×368 viewBox with zero "..." truncation and multi-line <tspan> center flag.
 */
export function ParamBlastRadiusAstrolabe({
  focusId,
  flag,
  tag,
  foundations,
  dependents,
  siblings,
  onInspectNode,
}: ParamBlastRadiusAstrolabeProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const glowId = `${uid}-param-glow`;
  const arrowUpId = `${uid}-p-up`;
  const arrowDownId = `${uid}-p-dn`;

  const W = 1160;
  const H = 372;
  const cx = 580;
  const cy = 164;

  const shownFoundations = foundations.slice(0, 6);
  const shownDependents = dependents.slice(0, 6);
  const shownSiblings = siblings.slice(0, 4);

  const fanPoints = (count: number, side: "left" | "right") => {
    const out: Point2D[] = [];
    if (count === 0) return out;
    const minAngle = -0.64;
    const maxAngle = 0.56;
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.45 : i / (count - 1);
      const a = minAngle + t * (maxAngle - minAngle);
      const rx = 226 + (i % 2 === 0 ? 14 : -10);
      const ry = 136;
      const x = side === "left" ? cx - Math.cos(a) * rx : cx + Math.cos(a) * rx;
      const y = cy + Math.sin(a) * ry;
      out.push({ x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) });
    }
    return out;
  };

  const leftPts = fanPoints(shownFoundations.length, "left");
  const rightPts = fanPoints(shownDependents.length, "right");
  const bottomPts = shownSiblings.map((_, i) => {
    const spread = Math.min(620, Math.max(240, (shownSiblings.length - 1) * 210));
    const t = shownSiblings.length === 1 ? 0.5 : i / (shownSiblings.length - 1);
    return {
      x: Number((cx - spread * 0.5 + t * spread).toFixed(1)),
      y: 306,
    };
  });

  // Clean 2-line split for compound flags like "--max-num-batched-tokens / --max-model-len" (ZERO "...")
  const centerFlagLines = flag.includes(" / ")
    ? flag
        .split(" / ")
        .map((part) => part.trim())
        .filter(Boolean)
    : splitSvgLines(flag, 26);

  return (
    <section
      className="constellation-param-astrolabe"
      data-testid="wiki-constellation-stage"
      aria-label={`参数 ${flag} 因果影响半径星盘`}
    >
      <svg
        className="constellation-param-svg"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`${flag} 因果影响半径，包含 ${shownFoundations.length} 项前置机制、${shownDependents.length} 项牵动指标与 ${shownSiblings.length} 项风险约束`}
      >
        <defs>
          <filter id={glowId} x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="2.8" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <marker
            id={arrowUpId}
            viewBox="0 0 8 8"
            refX="6.5"
            refY="4"
            markerWidth="5.5"
            markerHeight="5.5"
            orient="auto"
          >
            <path d="M1 1.4 L7 4 L1 6.6 z" fill="var(--cosmos-up)" />
          </marker>
          <marker
            id={arrowDownId}
            viewBox="0 0 8 8"
            refX="6.5"
            refY="4"
            markerWidth="5.5"
            markerHeight="5.5"
            orient="auto"
          >
            <path d="M1 1.4 L7 4 L1 6.6 z" fill="var(--cosmos-down)" />
          </marker>
        </defs>

        {/* Concentric Engraved Astrolabe Range Rings + Quadrant Headers */}
        <g pointerEvents="none">
          <circle cx={cx} cy={cy} r={82} className="constellation-astrolabe-ring" />
          <circle cx={cx} cy={cy} r={168} className="constellation-astrolabe-ring" />
          <ellipse cx={cx} cy={cy} rx={322} ry={154} className="constellation-astrolabe-ring is-outer" />
          <line x1={cx - 350} y1={cy} x2={cx + 350} y2={cy} className="constellation-astrolabe-tick" />
          <line x1={cx} y1={24} x2={cx} y2={H - 26} className="constellation-astrolabe-tick" />
          <text x={30} y={30} className="constellation-param-quadrant is-up">
            前置与底层机制 ({foundations.length})
          </text>
          <text x={W - 30} y={30} textAnchor="end" className="constellation-param-quadrant is-down">
            牵动的性能与容量 ({dependents.length})
          </text>
          <text x={cx} y={H - 12} textAnchor="middle" className="constellation-param-quadrant is-conflict">
            {siblings.length > 0 ? `互斥 / 替代与覆盖风险 (${siblings.length})` : "无直接互斥参数"}
          </text>
        </g>

        {/* Upstream Foundation Rays & Stars (Left — 325px margin, ZERO truncation) */}
        {shownFoundations.map((item, idx) => {
          const pt = leftPts[idx]!;
          const d = computeFilamentPath(pt.x, pt.y, cx, cy, { trimStart: 9, trimEnd: 22, curvature: 0.1 });
          const lines = splitSvgLines(item.label, 22);
          return (
            <a
              key={`pf-${item.id}`}
              href={`#/wiki?view=graph&focus=${encodeURIComponent(item.id)}`}
              className="constellation-param-orbit-node"
              aria-label={`前置机制：${item.label}`}
              onClick={(e) => {
                e.preventDefault();
                onInspectNode(item.id);
              }}
            >
              <path
                d={d}
                fill="none"
                stroke="var(--cosmos-up)"
                strokeWidth="1.6"
                markerEnd={`url(#${arrowUpId})`}
                opacity="0.86"
              />
              <circle cx={pt.x} cy={pt.y} r={14} fill="transparent" />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={6.4}
                fill="var(--cosmos-up)"
                stroke="var(--cosmos-star-sep)"
                strokeWidth="1.6"
              />
              <circle cx={pt.x} cy={pt.y} r={2.2} fill="var(--cosmos-star-pin)" />
              <text
                x={pt.x - 14}
                y={lines.length > 1 ? pt.y - 3 : pt.y + 4.5}
                textAnchor="end"
                className="constellation-param-node-label"
              >
                {lines.map((line, lIdx) => (
                  <tspan key={`${item.id}-l-${line}`} x={pt.x - 14} dy={lIdx === 0 ? 0 : 15}>
                    {line}
                  </tspan>
                ))}
              </text>
            </a>
          );
        })}

        {/* Downstream Dependent Rays & Stars (Right — 325px margin, ZERO truncation) */}
        {shownDependents.map((item, idx) => {
          const pt = rightPts[idx]!;
          const d = computeFilamentPath(cx, cy, pt.x, pt.y, { trimStart: 22, trimEnd: 11, curvature: 0.1 });
          const lines = splitSvgLines(item.label, 22);
          return (
            <a
              key={`pd-${item.id}`}
              href={`#/wiki?view=graph&focus=${encodeURIComponent(item.id)}`}
              className="constellation-param-orbit-node"
              aria-label={`牵动下游：${item.label}`}
              onClick={(e) => {
                e.preventDefault();
                onInspectNode(item.id);
              }}
            >
              <path
                d={d}
                fill="none"
                stroke="var(--cosmos-down)"
                strokeWidth="1.6"
                markerEnd={`url(#${arrowDownId})`}
                opacity="0.88"
              />
              <circle cx={pt.x} cy={pt.y} r={14} fill="transparent" />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={6.4}
                fill="var(--cosmos-down)"
                stroke="var(--cosmos-star-sep)"
                strokeWidth="1.6"
              />
              <circle cx={pt.x} cy={pt.y} r={2.2} fill="var(--cosmos-star-pin)" />
              <text
                x={pt.x + 14}
                y={lines.length > 1 ? pt.y - 3 : pt.y + 4.5}
                textAnchor="start"
                className="constellation-param-node-label"
              >
                {lines.map((line, lIdx) => (
                  <tspan key={`${item.id}-r-${line}`} x={pt.x + 14} dy={lIdx === 0 ? 0 : 15}>
                    {line}
                  </tspan>
                ))}
              </text>
            </a>
          );
        })}

        {/* Bottom Conflict / Sibling Risk Arcs (symmetric non-directional dashed curves, ZERO truncation) */}
        {shownSiblings.map((item, idx) => {
          const pt = bottomPts[idx]!;
          const d = computeFilamentPath(cx, cy, pt.x, pt.y, { trimStart: 24, trimEnd: 9, curvature: 0.12 });
          const prefix = item.kind === "conflicts-with" ? "互斥 · " : "替代 · ";
          const fullLabel = `${prefix}${item.label}`;
          return (
            <a
              key={`ps-${item.id}`}
              href={`#/wiki?view=graph&focus=${encodeURIComponent(item.id)}`}
              className="constellation-param-orbit-node"
              aria-label={`风险项：${fullLabel}`}
              onClick={(e) => {
                e.preventDefault();
                onInspectNode(item.id);
              }}
            >
              <path
                d={d}
                fill="none"
                stroke="var(--cosmos-conflict)"
                strokeWidth="1.65"
                strokeDasharray="4 3"
                opacity="0.9"
              />
              <circle cx={pt.x} cy={pt.y} r={14} fill="transparent" />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={6}
                fill="var(--cosmos-conflict)"
                stroke="var(--cosmos-star-sep)"
                strokeWidth="1.6"
              />
              <text
                x={pt.x}
                y={pt.y + 19}
                textAnchor="middle"
                className="constellation-param-node-label is-conflict"
              >
                {fullLabel}
              </text>
            </a>
          );
        })}

        {/* Central Selected Parameter Ego Star with 2-Line <tspan> Flag */}
        <g data-testid={`param-astrolabe-center-${focusId}`}>
          <circle
            cx={cx}
            cy={cy}
            r={25}
            fill="none"
            stroke="var(--cosmos-trajectory)"
            strokeWidth="1.2"
            opacity="0.54"
          />
          <circle
            cx={cx}
            cy={cy}
            r={18.5}
            fill="none"
            stroke="var(--cosmos-trajectory)"
            strokeWidth="0.65"
            opacity="0.36"
          />
          <path
            d={`M ${cx - 30} ${cy} L ${cx + 30} ${cy} M ${cx} ${cy - 30} L ${cx} ${cy + 30}`}
            stroke="var(--cosmos-trajectory)"
            strokeWidth="1.05"
            opacity="0.74"
          />
          <circle
            cx={cx}
            cy={cy}
            r={13}
            fill="var(--cosmos-trajectory)"
            stroke="var(--cosmos-star-sep)"
            strokeWidth="2.2"
            filter={`url(#${glowId})`}
          />
          <circle cx={cx} cy={cy} r={4.6} fill="var(--cosmos-star-pin)" />
          <text x={cx} y={cy - 24} textAnchor="middle" className="constellation-param-center-tag">
            {tag}
          </text>
          <text x={cx} y={cy + 38} textAnchor="middle" className="constellation-param-center-flag">
            {centerFlagLines.map((line, lIdx) => (
              <tspan key={`cf-${line}`} x={cx} dy={lIdx === 0 ? 0 : 17}>
                {line}
              </tspan>
            ))}
          </text>
        </g>
      </svg>
    </section>
  );
}
