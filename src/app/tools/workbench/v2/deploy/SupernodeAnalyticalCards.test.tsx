import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { parseV25UrlParams } from "../../v25/shell/urlCodecV25";
import { SupernodeAnalyticalCards } from "./SupernodeAnalyticalCards";

it("shows analytical provenance for both scale-up domains", () => {
  const html = renderToStaticMarkup(<SupernodeAnalyticalCards />);
  expect(html).toContain("CloudMatrix 384");
  expect(html).toContain("Ascend 950 SuperPoD (UB 2.0)");
  expect(html.match(/<span>analytical<\/span>/g)).toHaveLength(2);
  expect(html).toContain("共享 4 个端口");
});
it.each(["hif8", "mxfp8", "mxfp4"])(
  "keeps explicit %s precision and PR identity in both URL pools",
  (dtype) => {
    const url = new URLSearchParams({
      card: "950pr-128g",
      precision: dtype,
      kv: dtype,
      topology: "pd",
      "d.card": "ascend-950pr",
      "d.precision": dtype,
    });
    expect(parseV25UrlParams(url).initialOverridesA).toMatchObject({
      cardId: "950pr-128g",
      weightPrecision: dtype,
      kvCacheDtype: dtype,
      decodeCardId: "950pr-128g",
      decodeWeightPrecision: dtype,
    });
  },
);
