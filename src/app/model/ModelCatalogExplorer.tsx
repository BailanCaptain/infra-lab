import { ChevronLeft, ChevronsUpDown, X } from "lucide-react";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { catalog, type Model } from "../../sim/modelspec/catalog";
import { CatalogModelPicker, RankLocatorDialog } from "./CatalogModelPicker";
import {
  buildCatalogHardwareHref,
  buildCatalogWorkbenchHandoff,
  resolveCatalogDeployPlan,
  resolveCatalogModelFromParams,
} from "./catalogPlan";
import { type ModelFocus, ModelStructure } from "./ModelStructure";
import { resolveExperienceBackTarget } from "./qwen-frame";
import "./modelCatalogExplorer.css";

function clampLayer(raw: string | null, numLayers: number): number {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(numLayers - 1, n);
}

function parseRankParam(raw: string | null): number {
  const parsed = Math.trunc(Number(raw));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function resetFocus(layer = 0): ModelFocus {
  return { layer, view: 0, step: 0, expert: null };
}

export function ModelCatalogExplorer() {
  const [params, setSearchParams] = useSearchParams();
  const paramsQuery = params.toString();
  const [initial] = useState(() => resolveCatalogModelFromParams(params));
  const [m, setModel] = useState<Model>(initial.model);
  const [imported, setImported] = useState<Model[]>(() =>
    catalog.some((c) => c.id === initial.model.id) ? [] : [initial.model],
  );
  const [notice, setNotice] = useState(initial.error);
  const [oversizedNoticeDismissedFor, setOversizedNoticeDismissedFor] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [rankLocatorOpen, setRankLocatorOpen] = useState(false);
  const [selectedRank, setSelectedRank] = useState(() => parseRankParam(params.get("rank")));
  const [focus, setFocus] = useState<ModelFocus>(() =>
    resetFocus(clampLayer(params.get("layer"), initial.model.spec.numLayers)),
  );

  const modelSwitchRef = useRef<HTMLButtonElement>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const lastSyncedQueryRef = useRef(paramsQuery);
  const modelRef = useRef(m);
  modelRef.current = m;
  const importedRef = useRef(imported);
  importedRef.current = imported;
  const focusRef = useRef(focus);
  focusRef.current = focus;

  const plan = useMemo(() => resolveCatalogDeployPlan(m, params), [m, params]);
  const totalCards = Math.max(1, plan.fourQuestions.q2Capacity.currentTotalCards);
  const rank = Math.max(0, Math.min(Math.trunc(selectedRank), totalCards - 1));

  const workbenchHandoff = useMemo(
    () => buildCatalogWorkbenchHandoff(m, plan, params, rank),
    [m, plan, params, rank],
  );
  const hardwareHref = useMemo(
    () => buildCatalogHardwareHref(m, plan, rank, params),
    [m, plan, rank, params],
  );
  const backTarget = useMemo(
    () => (params.has("fromPage") ? resolveExperienceBackTarget(params) : null),
    [params],
  );

  // Sync external URL changes (browser Back/Forward or deep links) without discarding in-memory `imported` models.
  useEffect(() => {
    if (paramsQuery === lastSyncedQueryRef.current) return;
    lastSyncedQueryRef.current = paramsQuery;
    const requestedId = params.get("id")?.trim();
    const inMemoryById =
      requestedId && !params.get("customModel")?.trim()
        ? (importedRef.current.find((item) => item.id === requestedId) ?? null)
        : null;
    const resolved = inMemoryById
      ? { model: inMemoryById, error: "" }
      : resolveCatalogModelFromParams(params);
    const isCatalogResolved = catalog.some((c) => c.id === resolved.model.id);
    const matchedImported = isCatalogResolved
      ? null
      : (inMemoryById ??
        importedRef.current.find(
          (item) =>
            item.source.compactConfigJson === resolved.model.source.compactConfigJson &&
            item.name === resolved.model.name,
        ) ??
        null);
    const nextModel = matchedImported ?? resolved.model;
    const nextLayer = clampLayer(params.get("layer"), nextModel.spec.numLayers);
    const nextRank = parseRankParam(params.get("rank"));

    const modelChanged = nextModel.id !== modelRef.current.id;
    if (modelChanged) {
      modelRef.current = nextModel;
      setModel(nextModel);
      if (!isCatalogResolved && !matchedImported) {
        setImported((prev) => [nextModel, ...prev.filter((item) => item.id !== nextModel.id)]);
      }
      const nextFocus = resetFocus(nextLayer);
      focusRef.current = nextFocus;
      setFocus(nextFocus);
    } else if (nextLayer !== focusRef.current.layer) {
      const nextFocus = { ...focusRef.current, layer: nextLayer, step: 0, expert: null };
      focusRef.current = nextFocus;
      setFocus(nextFocus);
    }
    setSelectedRank(nextRank);
    setNotice(resolved.error);
  }, [params, paramsQuery]);

  useEffect(() => {
    document.title = `${m.name} · 模型目录 · AI Infra`;
  }, [m.name]);

  const handleSelectModel = useCallback(
    (next: Model) => {
      const isCatalogNext = catalog.some((c) => c.id === next.id);
      modelRef.current = next;
      setModel(next);
      const nextFocus = resetFocus(0);
      focusRef.current = nextFocus;
      setFocus(nextFocus);
      setSelectedRank(0);
      setNotice("");
      setOversizedNoticeDismissedFor(null);
      setPickerOpen(false);
      if (!isCatalogNext) {
        setImported((prev) => [next, ...prev.filter((item) => item.id !== next.id)]);
      }

      const sp = new URLSearchParams(paramsRef.current);
      sp.set("catalog", "1");
      sp.delete("preset");
      sp.delete("customModel");
      sp.delete("name");
      sp.delete("layer");
      sp.delete("rank");
      sp.set("id", next.id);
      const nextQuery = sp.toString();
      if (nextQuery !== paramsRef.current.toString()) {
        lastSyncedQueryRef.current = nextQuery;
        setSearchParams(sp);
      }
    },
    [setSearchParams],
  );

  const handleSetFocus: Dispatch<SetStateAction<ModelFocus>> = useCallback(
    (action) => {
      const prev = focusRef.current;
      const next = typeof action === "function" ? action(prev) : action;
      focusRef.current = next;
      setFocus(next);
      if (next.layer !== prev.layer) {
        const sp = new URLSearchParams(paramsRef.current);
        sp.set("catalog", "1");
        if (next.layer > 0) sp.set("layer", String(next.layer));
        else sp.delete("layer");
        const nextQuery = sp.toString();
        if (nextQuery !== paramsRef.current.toString()) {
          lastSyncedQueryRef.current = nextQuery;
          setSearchParams(sp, { replace: true });
        }
      }
    },
    [setSearchParams],
  );

  const handleSelectRank = useCallback(
    (nextRank: number) => {
      const clamped = Math.max(0, Math.min(Math.trunc(nextRank), totalCards - 1));
      setSelectedRank(clamped);
      const sp = new URLSearchParams(paramsRef.current);
      sp.set("catalog", "1");
      if (clamped > 0) sp.set("rank", String(clamped));
      else sp.delete("rank");
      const nextQuery = sp.toString();
      if (nextQuery !== paramsRef.current.toString()) {
        lastSyncedQueryRef.current = nextQuery;
        setSearchParams(sp, { replace: true });
      }
    },
    [setSearchParams, totalCards],
  );

  const activeNotice =
    notice || (oversizedNoticeDismissedFor === m.id ? "" : (workbenchHandoff.notice ?? ""));

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mc st st-standalone"
      data-active-tab="model"
      data-testid="catalog-explorer"
    >
      <div className="mc-head">
        <div className="st-identity">
          {backTarget && (
            <Link to={backTarget.to} aria-label="返回章节" title={backTarget.label}>
              <ChevronLeft />
            </Link>
          )}
          <button
            ref={modelSwitchRef}
            className="st-model-switch"
            type="button"
            onClick={() => setPickerOpen(true)}
            aria-label={`选择部署模型，当前为 ${m.name}`}
            aria-haspopup="dialog"
            title={m.name}
          >
            <span className="st-crumb">{m.name}</span>
            <ChevronsUpDown />
          </button>
        </div>
        <strong>模型探索</strong>
        <div className="st-tools">
          <Link className="mc-btn" to="/model">
            教学模型
          </Link>
          <Link
            className="mc-btn st-save"
            to={workbenchHandoff.href}
            title={workbenchHandoff.notice}
            data-custom-oversized={workbenchHandoff.customModelOversized ? "true" : undefined}
          >
            带入工作台
          </Link>
        </div>
      </div>

      {activeNotice && (
        <div className="st-notice" role="alert">
          <span>{activeNotice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => {
              if (notice) setNotice("");
              else setOversizedNoticeDismissedFor(m.id);
            }}
          >
            <X />
          </button>
        </div>
      )}

      <div className="st-catalog">
        <ModelStructure
          key={m.id}
          m={m}
          plan={plan}
          rank={rank}
          select={handleSelectRank}
          focus={focus}
          setFocus={handleSetFocus}
          locate={() => setRankLocatorOpen(true)}
        />
      </div>

      {pickerOpen && (
        <CatalogModelPicker
          current={m}
          imported={imported}
          returnFocusTo={modelSwitchRef}
          onSelect={handleSelectModel}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {rankLocatorOpen && (
        <RankLocatorDialog
          plan={plan}
          rank={rank}
          hardwareHref={hardwareHref}
          workbenchHref={workbenchHandoff.href}
          workbenchNotice={workbenchHandoff.notice}
          onSelectRank={handleSelectRank}
          onClose={() => setRankLocatorOpen(false)}
        />
      )}
    </main>
  );
}
