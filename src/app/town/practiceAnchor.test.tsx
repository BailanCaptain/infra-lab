import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { siteAt } from "../../content/town/catalogue";
import { insightSections } from "../../content/town/insightSections";
import { headingSlug } from "../../content/wiki/anchors";
import { parseLearningIntent, workshopLink } from "../../content/wiki/labLearningIntent";
import { resolveLiteExperienceBackTarget } from "../model/experienceFrameLite";
import { resolveToolsBackTarget } from "../tools/workbenchHandoffStore";
import { Transfer } from "./Library";
import { initial } from "./tour";

function practiceUrl(transfer: ReactElement) {
  const html = renderToStaticMarkup(transfer);
  const href = html.match(/href="#([^"]+)"/)![1]!;
  return new URL(href.replaceAll("&amp;", "&"), "http://localhost");
}

describe("工坊实践入口保留原文章小节", () => {
  it.each([
    ["tensor-parallel", "/tools", "stage", "deploy"],
    ["paged-attention", "/tools", "stage", "live"],
    ["inference-benchmarking", "/tools", "stage", "perf"],
    ["attention-qkv", "/model", "step", "8"],
    ["moe", "/model", "variant", "30b-a3b"],
    ["hf-model-anatomy", "/model", "catalog", "1"],
    ["hardware-devices", "/hardware", "level", "2"],
  ])("%s 经 %s 返回同一小节", (pageId, path, field, value) => {
    const anchor = headingSlug(insightSections[pageId]!);
    const { state } = workshopLink({ version: 1, pageId, anchor, targetVersion: "main" });
    const intent = parseLearningIntent(state.labLearningIntent);
    const { pathname, searchParams } = practiceUrl(
      <Transfer site={siteAt(pageId)!} learningIntent={intent} />,
    );
    expect(pathname).toBe(path);
    expect(searchParams.get(field)).toBe(value);
    expect(searchParams.get("fromPage")).toBe(pageId);
    expect(searchParams.getAll("fromAnchor")).toEqual([anchor]);
    if (path === "/tools") {
      expect(resolveToolsBackTarget(searchParams)).toMatchObject({
        pathname: `/wiki/${pageId}`,
        hash: `#${anchor}`,
      });
    } else {
      expect(resolveLiteExperienceBackTarget(searchParams).to).toBe(`/wiki/${pageId}#${anchor}`);
    }
  });

  const intent = { version: 1, pageId: "request-journey", targetVersion: "main" } as const;

  it("专题实验保留输入和 128 字符锚点", () => {
    const anchor = "节".repeat(128);
    const { searchParams } = practiceUrl(
      <Transfer
        s={{ ...initial(), mode: "lesson", lesson: "request" }}
        learningIntent={{ ...intent, anchor }}
      />,
    );
    expect(searchParams.get("load.concurrency")).toBe("1");
    expect(resolveToolsBackTarget(searchParams).hash).toBe(`#${anchor}`);
  });

  it("切换到其他文章后不再沿用原锚点", () => {
    const { searchParams } = practiceUrl(
      <Transfer site={siteAt("moe")!} learningIntent={{ ...intent, anchor: "首字" }} inline />,
    );
    expect(searchParams.get("fromPage")).toBe("moe");
    expect(searchParams.has("fromAnchor")).toBe(false);
  });

  it.each(["", "../other", "小节&stage=live", "标题\u0000", "a".repeat(129)])(
    "丢弃无效锚点 %j，仍能返回原文",
    (anchor) => {
      const { searchParams } = practiceUrl(
        <Transfer site={siteAt(intent.pageId)!} learningIntent={{ ...intent, anchor }} />,
      );
      expect(searchParams.has("fromAnchor")).toBe(false);
      expect(resolveToolsBackTarget(searchParams)).toMatchObject({
        pathname: "/wiki/request-journey",
        hash: "",
      });
    },
  );
});
