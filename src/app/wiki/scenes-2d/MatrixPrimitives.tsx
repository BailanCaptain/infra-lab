import type { CSSProperties, ReactNode } from "react";
import { formatMathNumber, type MatrixRole, type MonographPalette } from "./useMonographPalette";

/** Replace any ASCII hyphen before digits or infinity with typographic U+2212 `−`. */
export function formatMathText(input: string | number): string {
  if (typeof input === "number") return formatMathNumber(input);
  return formatMathNumber(input).replace(/-(?=\d|\.|∞)/g, "\u2212");
}

export interface OpticalCellProps {
  readonly value: number | string | null | undefined;
  readonly tone: MatrixRole;
  readonly palette: MonographPalette;
  readonly empty?: boolean;
  readonly receiving?: boolean;
  readonly focused?: boolean;
  readonly partialFrame?: boolean;
  readonly stagedAddon?: string | undefined;
  readonly valueClassName?: string;
  readonly title?: string;
  readonly onClick?: () => void;
}

/**
 * 4D Orthogonal Matrix Cell (Section 3.2 Monograph Spec):
 * - Hue encodes computational role ONLY (never card/request ownership, never magnitude washout)
 * - Unicode U+2212 `−` encodes negative sign; explicit `0` encodes computed zero
 * - Open 4-corner blueprint bracket encodes empty / unwritten receiver slot
 * - 2px Vermilion focus ring (`palette.focus`) encodes user-selected inspection focus
 */
export function OpticalCell({
  value,
  tone,
  palette,
  empty = false,
  receiving = false,
  focused = false,
  partialFrame = false,
  stagedAddon,
  valueClassName,
  title,
  onClick,
}: OpticalCellProps) {
  const isEmpty = empty || value === null || value === undefined || value === "";
  const rc = palette.roles[tone];
  const style: CSSProperties = isEmpty
    ? ({
        backgroundColor: palette.paper,
        color: palette.emptySlot,
        borderColor: receiving ? rc.ink : "transparent",
        "--s2d-bracket-ink": receiving ? rc.ink : palette.emptySlot,
        "--s2d-focus-ink": palette.focus,
      } as CSSProperties)
    : ({
        backgroundColor: rc.fill,
        color: palette.ink,
        borderColor: partialFrame ? "transparent" : palette.gridInk,
        borderStyle: "solid",
        "--s2d-focus-ink": palette.focus,
      } as CSSProperties);

  const Tag = onClick ? "button" : "div";
  const formatted = isEmpty ? "" : formatMathText(value);

  return (
    <Tag
      type={onClick ? "button" : undefined}
      className={[
        "wiki-s2d-cell",
        isEmpty ? "is-empty" : "is-written",
        !isEmpty && partialFrame ? "is-partial-dashed" : "",
        receiving ? "is-receiving" : "",
        focused ? "is-focused" : "",
        stagedAddon ? "has-staged" : "",
        onClick ? "is-clickable" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-role={tone}
      data-partial-frame={!isEmpty && partialFrame ? "4-3" : undefined}
      data-zero={!isEmpty && formatted === "0" ? "true" : undefined}
      style={style}
      title={title ? formatMathText(title) : undefined}
      onClick={onClick}
    >
      {!isEmpty && partialFrame && (
        <svg
          className="wiki-s2d-partial-dash-svg"
          aria-hidden="true"
          preserveAspectRatio="none"
          width="100%"
          height="100%"
        >
          <rect
            x="0.75"
            y="0.75"
            rx="2"
            fill="none"
            stroke={rc.ink}
            strokeWidth="1.25"
            strokeDasharray="4 3"
          />
        </svg>
      )}
      {isEmpty && !stagedAddon ? (
        <span className="wiki-s2d-receiver-corners" aria-hidden="true" />
      ) : (
        <span className={valueClassName ? `wiki-s2d-cell-num ${valueClassName}` : "wiki-s2d-cell-num"}>
          {formatted}
          {stagedAddon && (
            <em className="wiki-s2d-staged-addon" style={{ color: palette.comm }}>
              {formatMathText(stagedAddon)}
            </em>
          )}
        </span>
      )}
    </Tag>
  );
}

/** Outer matrix-group completion frame (4D axis #4: 1.5px dashed partial vs 1.5px solid complete). */
export function MatrixGroupFrame({
  tone,
  completion,
  palette,
  className,
  children,
}: {
  readonly tone: MatrixRole;
  readonly completion: "partial" | "complete" | "empty";
  readonly palette: MonographPalette;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const borderColor =
    completion === "complete"
      ? palette.roles[tone].ink
      : completion === "partial"
        ? palette.roles.partial.ink
        : palette.emptySlot;
  return (
    <div
      className={className ? `wiki-s2d-matrix-group ${className}` : "wiki-s2d-matrix-group"}
      data-completion={completion}
      style={{
        borderColor,
        borderStyle: completion === "complete" ? "solid" : "dashed",
      }}
    >
      {children}
    </div>
  );
}

export function RoleLegendChip({
  tone,
  label,
  palette,
  dashed = false,
}: {
  readonly tone: MatrixRole;
  readonly label: string;
  readonly palette: MonographPalette;
  readonly dashed?: boolean;
}) {
  const rc = palette.roles[tone];
  return (
    <span className="wiki-s2d-legend-chip">
      <i
        aria-hidden="true"
        style={{
          backgroundColor: rc.fill,
          borderColor: rc.ink,
          borderStyle: dashed ? "dashed" : "solid",
        }}
      />
      <span>{formatMathText(label)}</span>
    </span>
  );
}

export function OpticalSectionFrame({
  tone,
  palette,
  dashed = false,
  active = false,
  header,
  badge,
  children,
}: {
  readonly tone?: MatrixRole;
  readonly palette: MonographPalette;
  readonly dashed?: boolean;
  readonly active?: boolean;
  readonly header: ReactNode;
  readonly badge?: ReactNode;
  readonly children: ReactNode;
}) {
  const accent = tone ? palette.roles[tone].ink : palette.outlineInk;
  const frameEdge = active ? accent : palette.structLine;
  return (
    <section
      className={`wiki-s2d-panel${active ? " is-active" : ""}${dashed ? " is-dashed" : ""}`}
      style={{
        borderTopColor: frameEdge,
        borderRightColor: frameEdge,
        borderBottomColor: frameEdge,
        borderLeftColor: accent,
      }}
    >
      <header className="wiki-s2d-panel-head">
        <div className="wiki-s2d-panel-title">{header}</div>
        {badge && <div className="wiki-s2d-panel-badge">{badge}</div>}
      </header>
      {children}
    </section>
  );
}
