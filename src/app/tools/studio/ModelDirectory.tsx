import { Check, ChevronRight, Search, X } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { catalog, type Model } from "../../../sim/modelspec/catalog";
import {
  ARCHIVE_CATALOG_MODEL_IDS,
  getPrimaryCatalogRank,
  selectVisibleCatalogModels,
} from "../../../sim/modelspec/catalogTier";
import { checkpoints } from "../../../sim/modelspec/modelslim";
import { ascendSupport } from "../../../sim/modelspec/support";
import { modelEvidence } from "../../../sim/pareto/a3/evidence";
import { matrixLabel } from "./Compatibility";
import {
  classifyModelFamily,
  formatArchitectureSignature,
  groupAndSortDirectoryRows,
  isDirectoryFiltering,
  parseSearchTerms,
} from "./modelCatalogGrouping";
import type { Plan } from "./plan";

const catalogIds = new Set(catalog.map((m) => m.id));

const tags = [
  ["a3", "A3 实测", "收录 A3 服务压测，含相关版本"],
  ["weights", "可选量化权重", "已核对结构、描述和分片头，且可以在工作台绑定"],
  ["supported", "版本矩阵已收录", "当前硬件和框架版本下，适配矩阵收录了该模型"],
] as const;
type Tag = (typeof tags)[number][0];

function modelRow(m: Model, plan: Plan, pool: number, isLocalOrEphemeral: boolean, catalogIndex: number) {
  const info = ascendSupport(m, plan.version, pool ? plan.decode : plan, plan.split);
  const proof = modelEvidence(m);
  const weights = checkpoints(m).filter((e) => !e.duplicateKeys?.length);
  const precisions = [...new Set(weights.map((e) => e.label))];
  const a3 = proof.a3.points > 0 || proof.a3.related > 0;
  const detail = proof.a3.points
    ? `A3 · ${proof.a3.points} 条`
    : proof.a3.related
      ? "A3 相关版本"
      : proof.otherPlatforms.length
        ? proof.otherPlatforms.join(" / ")
        : proof.traces
          ? "设备轨迹"
          : proof.comparisons
            ? "实验对照"
            : "—";
  const arch = formatArchitectureSignature(m);
  const family = classifyModelFamily(m, isLocalOrEphemeral);
  return {
    m,
    info,
    precisions,
    detail,
    arch,
    directA3: proof.a3.points,
    relatedA3: proof.a3.related,
    hasWeights: !!weights.length,
    supportState: info.state,
    isLocalOrEphemeral,
    catalogIndex,
    curatedRank: isLocalOrEphemeral ? undefined : getPrimaryCatalogRank(m.id),
    index: [
      m.id,
      m.name,
      m.origin.repo,
      m.origin.revision,
      m.spec.modelType,
      family.name,
      ...arch.searchKeywords,
      detail,
      ...precisions,
      ...weights.flatMap((e) => [e.repo, e.revision]),
    ]
      .join(" ")
      .toLowerCase(),
    flags: { a3, weights: !!weights.length, supported: info.state === "yes" },
  };
}
type Row = ReturnType<typeof modelRow>;

export function ModelDirectory({
  current,
  imported,
  plan,
  pool,
  hydrationVersion,
  onSelect,
}: {
  current: Model;
  imported: Model[];
  plan: Plan;
  pool: number;
  hydrationVersion?: string | undefined;
  onSelect: (m: Model) => void;
}) {
  const [query, search] = useState("");
  const [filters, filter] = useState<Tag[]>([]);
  const [showArchive, setShowArchive] = useState(false);
  const terms = parseSearchTerms(query);
  const filtering = isDirectoryFiltering(query, filters);
  // biome-ignore lint/correctness/useExhaustiveDependencies: hydrationVersion invalidates memoized evidence/checkpoint flags in place when lazy JSON datasets arrive without remounting or clearing user input.
  const all = useMemo(() => {
    const importedIds = new Set(imported.map((m) => m.id));
    const seen = new Set<string>();
    const entries: { model: Model; isLocalOrEphemeral: boolean }[] = [];
    const pushUnique = (model: Model, isLocalOrEphemeral: boolean) => {
      if (seen.has(model.id)) return;
      seen.add(model.id);
      entries.push({ model: model.id === current.id ? current : model, isLocalOrEphemeral });
    };
    if (!importedIds.has(current.id) && !catalogIds.has(current.id)) {
      pushUnique(current, true);
    }
    for (const item of imported) pushUnique(item, true);
    const visibleCatalog = selectVisibleCatalogModels(catalog, {
      includeArchive: showArchive,
      activeModelId: current.id,
    });
    for (const item of visibleCatalog) pushUnique(item, false);
    return entries.map((entry, idx) => modelRow(entry.model, plan, pool, entry.isLocalOrEphemeral, idx));
  }, [current, imported, plan, pool, showArchive, hydrationVersion]);
  const groups = useMemo(() => groupAndSortDirectoryRows(all), [all]);
  const matches = all.filter(
    (row) => terms.every((t) => row.index.includes(t)) && filters.every((k) => row.flags[k]),
  );
  const device = all.find((r) => r.m.id === current.id)!.info.hardware;
  const renderRow = ({ m, info, precisions, detail, arch, flags }: Row) => (
    <button type="button" key={m.id} aria-current={m.id === current.id} onClick={() => onSelect(m)}>
      <span className="st-option-id">
        {m.name}
        <small>{arch.summary}</small>
        <small>{arch.origin}</small>
      </span>
      <small className="st-option-weight" data-has={!!precisions.length}>
        {precisions.join(" / ") || "—"}
      </small>
      <small className="st-option-proof" data-has={flags.a3}>
        {detail}
      </small>
      <em data-mark={info.state}>{matrixLabel(info)}</em>
      {m.id === current.id ? <Check /> : <ChevronRight />}
    </button>
  );
  return (
    <>
      <div className="mc-search">
        <Search />
        <input
          type="search"
          aria-label="搜索模型"
          placeholder="模型、架构、量化精度或提交号"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <div className="st-picker-meta">
        <div className="st-filters">
          {tags.map(([k, label, title]) => {
            const active = filters.includes(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={active}
                title={title}
                onClick={() => filter((prev) => (active ? prev.filter((t) => t !== k) : [...prev, k]))}
              >
                {active && <Check />}
                {label}
              </button>
            );
          })}
        </div>
        <small aria-live="polite">
          {matches.length} / {all.length} 个模型
        </small>
      </div>
      <div className="st-directory-head" aria-hidden="true">
        <span>模型与结构</span>
        <span>可选权重</span>
        <span>公开记录</span>
        <span>
          {device} · {plan.version}
        </span>
      </div>
      <div className="st-options">
        {filtering
          ? matches.map(renderRow)
          : groups.map((group) => (
              <Fragment key={group.id}>
                <h3 className="st-family-heading">
                  <span>{group.name}</span>
                  <small>{group.rows.length} 个模型</small>
                </h3>
                {group.rows.map(renderRow)}
              </Fragment>
            ))}
        {!matches.length && (
          <div className="st-no-models">
            <p>没有符合当前条件的模型</p>
            <button
              type="button"
              className="st-text"
              onClick={() => {
                search("");
                filter([]);
              }}
            >
              <X />
              清除筛选
            </button>
            {!showArchive && (
              <button type="button" className="st-text" onClick={() => setShowArchive(true)}>
                展开历史归档与边缘小规格 ({ARCHIVE_CATALOG_MODEL_IDS.length})
              </button>
            )}
          </div>
        )}
      </div>
      <div className="st-archive-bar">
        <button
          type="button"
          className="st-text st-archive-toggle"
          aria-expanded={showArchive}
          onClick={() => setShowArchive((prev) => !prev)}
        >
          {showArchive
            ? `收起历史归档与边缘小规格 (${ARCHIVE_CATALOG_MODEL_IDS.length})`
            : `显示历史归档与边缘小规格 (${ARCHIVE_CATALOG_MODEL_IDS.length})`}
        </button>
      </div>
    </>
  );
}
