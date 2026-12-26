import { X } from "lucide-react";
import { actAt, chapterAt, contrast } from "../../content/town/course";
import { courtName } from "../../content/town/courts";
import { type Row, readings } from "../../content/town/readings";
import type { Study } from "../../sim/town/demonstration";

export function OrthogonalMatrix({ rows }: { rows: readonly Row[] }) {
  return (
    <div className="town-matrix">
      {rows.map((r, n) => (
        <div
          key={r.name + (rows[n - 1]?.name === r.name ? "-next" : "")}
          data-channel={r.tone}
          className="town-row"
        >
          <span>{r.name}</span>
          {r.values.map((v, j) => (
            <b key={r.name + String(j)} data-live={j === r.active}>
              {String(v).replace(/-(?=\d)/g, "−")}
            </b>
          ))}
        </div>
      ))}
    </div>
  );
}

export interface LedgerDrawerProps {
  readonly studies: readonly Study[];
  readonly open: boolean;
  readonly shiftPeek?: boolean;
  readonly onClose: () => void;
}

/**
 * L3 按需硬核核验账本抽屉：
 * 默认收起，绝不遮挡溪谷像素戏剧舞台；按住 Shift 或点击「核验账本」按钮时滑出，
 * 完整保留 readings.ts 绑定算例、十六进制物理块号与 DESIGN.md §1.1 四维正交矩阵。
 */
export function LedgerDrawer({ studies, open, shiftPeek = false, onClose }: LedgerDrawerProps) {
  if ((!open && !shiftPeek) || studies.length === 0) return null;
  const primary = studies[0]!;
  const secondary = studies[1];
  const chapter = chapterAt(primary.chapter);
  const act = actAt(chapter.act);
  const step = act.steps[primary.phase] ?? act.steps[0]!;

  return (
    <aside className="town-ledger-drawer" aria-label="推理核验账本" data-testid="stage-ledger-drawer">
      <div className="town-ledger-head">
        <div>
          <span>#{primary.chapter} · 核验账本</span>{" "}
          <strong>{primary.branch ? contrast(primary.branch.test).title : courtName(primary.chapter)}</strong>
        </div>
        {!shiftPeek && (
          <button type="button" className="town-ledger-close" aria-label="收起核验账本" onClick={onClose}>
            <X size={14} />
          </button>
        )}
      </div>

      {secondary && primary.branch && secondary.branch ? (
        <>
          <p className="town-ledger-formula">
            A：{contrast(primary.branch.test).cases[0]}（{primary.branch.ms.toFixed(2)} ms）
          </p>
          <OrthogonalMatrix rows={readings(primary)} />
          <p className="town-ledger-formula">
            B：{contrast(secondary.branch.test).cases[1]}（{secondary.branch.ms.toFixed(2)} ms）
          </p>
          <OrthogonalMatrix rows={readings(secondary)} />
        </>
      ) : (
        <>
          <OrthogonalMatrix rows={readings(primary)} />
          <p className="town-ledger-formula">{step.subtitle}</p>
        </>
      )}
    </aside>
  );
}
