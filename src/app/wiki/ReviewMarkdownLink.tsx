import type { ReactNode } from "react";
import { Link, useInRouterContext } from "react-router";
import { rewriteRelativeLink, routePathOf } from "../../content/wiki/index";

export const reviewPageId = (path: string) => path.split("/").at(-1)!.replace(/\.md$/, "");

export function ReviewMarkdownLink({
  href,
  currentId,
  children,
}: {
  href?: string | undefined;
  currentId?: string | undefined;
  children?: ReactNode;
}) {
  const inRouter = useInRouterContext();
  const to = rewriteRelativeLink(href ?? "", currentId);
  const rawMatch = /^\.\/wiki-raw\/sha256-([a-f0-9]{64})\.html\?lines=(\d+)(?:-(\d+))?(?:#L\d+)?$/.exec(to);
  if (rawMatch) {
    const apiHref = `/api/wiki/raw?ref=${encodeURIComponent(
      `raw:sha256-${rawMatch[1]}.md#L${rawMatch[2]}${rawMatch[3] ? `-L${rawMatch[3]}` : ""}`,
    )}`;
    return (
      <a href={apiHref} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  }
  const route = routePathOf(to);
  if (route && inRouter) {
    return <Link to={route}>{children}</Link>;
  }
  const external = /^https?:/i.test(to);
  return (
    <a href={to} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
      {children}
    </a>
  );
}
