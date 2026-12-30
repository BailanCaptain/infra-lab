import type { ReactNode } from "react";
import { Link } from "react-router";
import "./modelExperienceHeader.css";

interface CatalogHeader {
  view: number;
  onView: (view: 0 | 1) => void;
  nativeHref: string | null;
  isNative: boolean;
  children?: ReactNode;
}

interface StageHeader {
  catalogHref: string;
  stageName: string;
  returnLabel: string | null;
}

const modes = [
  { id: 0, label: "架构图谱", buttonLabel: "整个模型" },
  { id: 1, label: "单层剖面", buttonLabel: "单层结构" },
] as const;

/** Catalog changes are local. The native stage always links back to the source model and layer. */
export function ModelExperienceHeader(props: CatalogHeader | StageHeader) {
  const stage = "catalogHref" in props;
  return (
    <header className="model-experience-header">
      <div className="model-experience-row">
        <h1>模型探索</h1>
        <nav aria-label="模型视图模式" className="model-experience-modes">
          {modes.map(({ id, label, buttonLabel }) => {
            const content = (
              <>
                <span aria-hidden="true">0{id + 1}</span>
                {label}
              </>
            );
            return stage ? (
              <Link key={id} to={id === 0 ? props.catalogHref : `${props.catalogHref}&section=layer`}>
                {content}
              </Link>
            ) : (
              <button
                key={id}
                type="button"
                aria-label={buttonLabel}
                aria-pressed={props.view === id}
                onClick={() => props.onView(id)}
              >
                {content}
              </button>
            );
          })}
          {stage ? (
            <span aria-current="page">
              <span aria-hidden="true">03</span>3D 数值流
            </span>
          ) : props.nativeHref ? (
            <Link
              to={props.nativeHref}
              aria-label="3D 数值流"
              title={props.isNative ? "3D 逐层教学模型" : "代表架构 3D 教学"}
              data-native-teaching={props.isNative ? "true" : undefined}
              data-fallback={props.isNative ? undefined : "true"}
            >
              <span aria-hidden="true">03</span>3D 数值流
              {!props.isNative && <span className="model-experience-example">代表架构</span>}
            </Link>
          ) : (
            <button type="button" disabled title="当前模型配置暂时无法交接">
              <span aria-hidden="true">03</span>3D 数值流
            </button>
          )}
        </nav>
        {stage ? (
          <div className="model-experience-source">
            {props.returnLabel ? (
              <>
                <span>代表架构 3D 教学 · 当前演示 {props.stageName}</span>
                <Link to={props.catalogHref}>返回 {props.returnLabel} →</Link>
              </>
            ) : (
              props.stageName
            )}
          </div>
        ) : props.children ? (
          <div className="model-experience-tools">{props.children}</div>
        ) : null}
      </div>
    </header>
  );
}
