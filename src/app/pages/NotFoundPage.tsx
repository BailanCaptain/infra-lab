import { ArrowRight, Network, Wrench } from "lucide-react";
import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <main className="course-content" id="main-content" tabIndex={-1}>
      <div className="eyebrow num">404</div>
      <h1>没有找到这个页面</h1>
      <p className="course-question">可以回到知识库主章节，或直接切入因果星图与工程工作台继续探索。</p>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <Link className="site-action" to="/?section=toc">
          进入知识库主章节
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
        <Link
          className="wiki-chip"
          to="/wiki?view=graph"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px" }}
        >
          <Network size={14} aria-hidden="true" />
          打开因果星图
        </Link>
        <Link
          className="wiki-chip"
          to="/tools"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px" }}
        >
          <Wrench size={14} aria-hidden="true" />
          进入工程工作台
        </Link>
      </div>
    </main>
  );
}
