import { ArrowUpRight, Check, Search, Upload, X } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { fmtCount } from "../../sim/modelspec/analyze";
import { catalog, type Model } from "../../sim/modelspec/catalog";
import type { DeployPlanReport } from "../../sim/modelspec/deployCalculator";
import { classifyAttentionRecipe } from "../../sim/modelspec/inferenceFingerprint";
import { rankLocation } from "../../sim/modelspec/placement";
import { MAX_CUSTOM_CONFIG_BYTES } from "./catalogPlanLite";

type ArchFilter = "all" | "moe" | "dense" | "vlm";

function useModalDialogFocusRestore(
  dialogRef: RefObject<HTMLDialogElement | null>,
  returnFocusTo?: RefObject<HTMLElement | null> | undefined,
): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const returnFocusToRef = useRef(returnFocusTo);
  returnFocusToRef.current = returnFocusTo;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) {
      dialog.showModal();
    }
    return () => {
      if (dialog.open) {
        dialog.close();
      }
      const target = returnFocusToRef.current?.current ?? previousFocusRef.current;
      if (target && target.isConnected) {
        target.focus();
      }
    };
  }, [dialogRef]);
}

export function CatalogModelPicker({
  current,
  imported,
  returnFocusTo,
  onSelect,
  onClose,
}: {
  current: Model;
  imported: readonly Model[];
  returnFocusTo?: RefObject<HTMLElement | null> | undefined;
  onSelect: (model: Model) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileSeqRef = useRef(0);
  const importSeqRef = useRef(0);
  const [tab, setTab] = useState<"catalog" | "import">("catalog");
  const [query, setQuery] = useState("");
  const [arch, setArch] = useState<ArchFilter>("all");
  const [customName, setCustomName] = useState("");
  const [jsonText, setJsonText] = useState("");
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (tab === "import") {
      void import("./catalogPlan");
    }
  }, [tab]);

  useModalDialogFocusRestore(dialogRef, returnFocusTo);

  const allModels = useMemo(() => [...imported, ...catalog], [imported]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return allModels.filter((item) => {
      if (arch === "moe" && !item.moe) return false;
      if (arch === "dense" && item.moe) return false;
      if (arch === "vlm" && !item.spec.visionConfigOmitted) return false;
      if (!needle) return true;
      return (
        item.name.toLowerCase().includes(needle) ||
        item.id.toLowerCase().includes(needle) ||
        item.spec.modelType.toLowerCase().includes(needle) ||
        classifyAttentionRecipe(item.spec).toLowerCase().includes(needle)
      );
    });
  }, [allModels, arch, query]);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    const seq = ++fileSeqRef.current;
    // Immediately invalidate previous draft so selecting an oversized or failing file never leaves stale JSON submittable.
    setJsonText("");
    setError("");
    if (file.size > MAX_CUSTOM_CONFIG_BYTES) {
      setIsReadingFile(false);
      setError("配置文件超过 1 MiB 上限，请选择 config.json 文件。");
      return;
    }
    setIsReadingFile(true);
    try {
      const text = await file.text();
      if (fileSeqRef.current !== seq) return;
      if (new TextEncoder().encode(text).byteLength > MAX_CUSTOM_CONFIG_BYTES) {
        setJsonText("");
        setError("配置文件超过 1 MiB 上限，请选择 config.json 文件。");
        return;
      }
      setJsonText(text);
      setCustomName((prev) => (prev.trim() ? prev : file.name.replace(/\.json$/i, "")));
      setError("");
    } catch {
      if (fileSeqRef.current !== seq) return;
      setJsonText("");
      setError("读取本地文件失败，请重试。");
    } finally {
      if (fileSeqRef.current === seq) {
        setIsReadingFile(false);
      }
    }
  };

  const handleImport = async () => {
    if (isReadingFile || isImporting || !jsonText.trim()) return;
    const seq = ++importSeqRef.current;
    setIsImporting(true);
    try {
      const { importCustomCatalogModel } = await import("./catalogPlan");
      if (importSeqRef.current !== seq) return;
      const model = importCustomCatalogModel(jsonText, customName);
      setError("");
      onSelect(model);
    } catch (err) {
      if (importSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : "无法解析该 config.json。");
    } finally {
      if (importSeqRef.current === seq) {
        setIsImporting(false);
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="st-picker st-directory"
      aria-label="选择或导入模型"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="st-row">
        <h2>选择模型</h2>
        <button type="button" aria-label="关闭" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>
      <section className="mc-options" aria-label="模型来源">
        <button type="button" aria-pressed={tab === "catalog"} onClick={() => setTab("catalog")}>
          模型目录 ({allModels.length})
        </button>
        <button type="button" aria-pressed={tab === "import"} onClick={() => setTab("import")}>
          导入 config.json
        </button>
      </section>

      {tab === "catalog" ? (
        <>
          <div className="mc-search">
            <Search aria-hidden="true" />
            <input
              type="search"
              aria-label="搜索模型"
              placeholder="按名称、ID 或 model_type 过滤…"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
          </div>
          <div className="st-picker-meta">
            <section className="st-filters" aria-label="按架构过滤">
              {(
                [
                  ["all", "全部"],
                  ["moe", "MoE"],
                  ["dense", "Dense"],
                  ["vlm", "多模态 VLM"],
                ] as const
              ).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={arch === key} onClick={() => setArch(key)}>
                  {label}
                </button>
              ))}
            </section>
            <small>共 {filtered.length} 个模型</small>
          </div>
          <section className="st-options" aria-label="目录模型列表">
            {filtered.length === 0 ? (
              <div className="st-no-models">未找到匹配模型</div>
            ) : (
              filtered.map((item) => {
                const selected = item.id === current.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    aria-current={selected ? "true" : undefined}
                    onClick={() => onSelect(item)}
                  >
                    <span className="st-option-id">
                      {item.name}
                      <small>
                        {classifyAttentionRecipe(item.spec)} · {item.spec.numLayers} 层 ·{" "}
                        {item.moe ? "MoE" : "Dense"}
                        {item.spec.visionConfigOmitted ? " · 仅文本主干（不含视觉编码器 ViT）" : ""}
                      </small>
                    </span>
                    <span className="st-option-weight" data-has="true">
                      主干 {fmtCount(item.backbone)}
                    </span>
                    <span className="st-option-proof" data-has="true">
                      激活 {fmtCount(item.params.active)}
                    </span>
                    {selected ? <Check aria-hidden="true" /> : <span aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </section>
        </>
      ) : (
        <div className="st-import">
          <div className="st-row">
            <button type="button" className="st-file mc-btn" onClick={() => fileInputRef.current?.click()}>
              <Upload aria-hidden="true" />
              选择本地 JSON 文件
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              aria-label="选择本地 config.json 文件"
              tabIndex={-1}
              className="st-sr-file-input"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                void handleFile(file);
              }}
            />
            <small>支持 HuggingFace 标准 config.json（≤ 1 MiB）</small>
          </div>
          <label>
            显示名称（可选）
            <input
              type="text"
              placeholder="留空则使用 config.json 中的架构名"
              value={customName}
              onChange={(e) => setCustomName(e.currentTarget.value)}
            />
          </label>
          <label>
            粘贴 config.json 内容
            <textarea
              placeholder='{"model_type": "qwen3", "hidden_size": 4096, ...}'
              value={jsonText}
              onChange={(e) => {
                fileSeqRef.current += 1;
                setIsReadingFile(false);
                setJsonText(e.currentTarget.value);
              }}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="st-row">
            <button
              type="button"
              className="mc-primary"
              disabled={isReadingFile || isImporting || !jsonText.trim()}
              onClick={() => void handleImport()}
            >
              {isReadingFile ? "正在读取文件…" : isImporting ? "正在解析…" : "解析并查看结构"}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

export function RankLocatorDialog({
  plan,
  rank,
  hardwareHref,
  workbenchHref,
  workbenchNotice,
  returnFocusTo,
  onSelectRank,
  onClose,
}: {
  plan: DeployPlanReport;
  rank: number;
  hardwareHref: string | null;
  workbenchHref: string | null;
  workbenchNotice?: string | undefined;
  returnFocusTo?: RefObject<HTMLElement | null> | undefined;
  onSelectRank: (rank: number) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useModalDialogFocusRestore(dialogRef, returnFocusTo);

  const loc = rankLocation(plan, rank);
  const totalRanks = plan.fourQuestions.q2Capacity.currentTotalCards;
  const perNode = plan.placement.perNode;
  const diesPerCard = plan.card.diesPerPhysicalCard;
  const dieLabel = plan.card.family === "310P" ? "Chip" : "Die";
  const slotCount = Math.ceil(plan.card.maxRanksPerNode / diesPerCard);
  const nodeStart = loc.node * perNode;
  const nodeEnd = Math.min(totalRanks, nodeStart + perNode);

  const cards = Array.from({ length: slotCount }, (_, cardIdx) => ({
    cardId: `node-${loc.node}-card-${cardIdx}`,
    cardIdx,
    dies: Array.from({ length: diesPerCard }, (_, dieIdx) => {
      const physical = cardIdx * diesPerCard + dieIdx;
      const local = plan.placement.order?.indexOf(physical) ?? physical;
      const r = nodeStart + local;
      return {
        dieId: `node-${loc.node}-card-${cardIdx}-die-${dieIdx}`,
        rankIndex: local >= 0 && r < nodeEnd ? r : null,
      };
    }),
  }));

  return (
    <dialog
      ref={dialogRef}
      className="st-picker st-rank-dialog"
      aria-label="硬件槽位定位"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="st-row">
        <h2>硬件槽位定位</h2>
        <button type="button" aria-label="关闭" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>
      <section className="st-ranks" aria-label="节点物理卡与 Rank 映射">
        <div className="st-row">
          <strong>
            R{rank} · 节点 {loc.node} · 卡 {loc.card}
            {diesPerCard > 1 ? ` · ${dieLabel} ${loc.die}` : ""}
          </strong>
          <small>
            {plan.card.shortName} · TP{plan.inputSummary.tpSize}
            {plan.inputSummary.ppSize > 1 ? ` · PP${plan.inputSummary.ppSize}` : ""}
            {plan.inputSummary.dpSize > 1 ? ` · DP${plan.inputSummary.dpSize}` : ""}
            {plan.inputSummary.enableEp ? ` · EP${plan.inputSummary.epWorldSize}` : ""}
          </small>
        </div>
        <div className="st-chips" data-slots={slotCount}>
          {cards.map((card) => {
            const cardSelected = loc.card === card.cardIdx;
            const used = card.dies.some((d) => d.rankIndex !== null);
            return (
              <div key={card.cardId} data-used={String(used)} data-selected={String(cardSelected)}>
                <span>卡 {card.cardIdx}</span>
                <div>
                  {card.dies.map((d) =>
                    d.rankIndex !== null ? (
                      <button
                        key={d.dieId}
                        type="button"
                        data-group={Math.floor(d.rankIndex / Math.max(1, plan.inputSummary.tpSize)) % 4}
                        aria-pressed={d.rankIndex === rank}
                        onClick={() => onSelectRank(d.rankIndex!)}
                      >
                        R{d.rankIndex}
                      </button>
                    ) : (
                      <span key={d.dieId}>
                        <small>空闲</small>
                      </span>
                    ),
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="st-location">
          <span>
            R{rank}（DP {loc.dp} · PP {loc.pp} · TP {loc.tp}）
          </span>
          <span>
            节点 {loc.node} / 共 {plan.placement.nodes} 节点 · {plan.card.shortName}
          </span>
        </div>
      </section>
      {(!hardwareHref || !workbenchHref) && (
        <p role="status">{workbenchNotice ?? "当前部署超过硬件链接可表示的范围，无法完整交接。"}</p>
      )}
      <div className="st-row st-rank-dialog-actions">
        {hardwareHref ? (
          <Link className="mc-btn" to={hardwareHref}>
            打开 3D 硬件舞台
            <ArrowUpRight aria-hidden="true" />
          </Link>
        ) : (
          <button className="mc-btn" type="button" disabled>
            打开 3D 硬件舞台
          </button>
        )}
        {workbenchHref ? (
          <Link className="mc-btn st-save" to={workbenchHref} title={workbenchNotice}>
            带入工作台调参
            <ArrowUpRight aria-hidden="true" />
          </Link>
        ) : (
          <button className="mc-btn st-save" type="button" disabled>
            带入工作台调参
          </button>
        )}
      </div>
    </dialog>
  );
}
