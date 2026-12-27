import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";

const registry = JSON.parse(readFileSync("src/content/wiki/registry.json", "utf8")) as {
  pages: { id: string; title: string }[];
};

const ROUTE_SEQUENCE = [
  "one-request",
  "glm-5-3-flash-two-node",
  "collective-communication",
  "chunked-prefill",
  "one-request",
  "glm-5-3-flash-two-node",
  "collective-communication",
  "chunked-prefill",
] as const;

test("长页首次打开与再次切回零报错且导航耗时受控", async ({ page }, info) => {
  const errors = attachErrorCollector(page, { ignoreFailedResource: true });
  // Measure the article bundle without a different API publication changing it mid-sample.
  await page.route("**/api/wiki/pages", (route) => route.abort());
  await page.goto("/#/wiki/request-overview");
  await expect(page.getByTestId("wiki-body")).toBeVisible();
  const samples: { id: string; pass: "cold" | "warm"; ms: number }[] = [];
  for (const [idx, id] of ROUTE_SEQUENCE.entries()) {
    const start = performance.now();
    await page.evaluate((targetId) => {
      location.hash = `/wiki/${targetId}`;
    }, id);
    await expect(page.locator(".wiki-article h1")).toHaveText(registry.pages.find((p) => p.id === id)!.title);
    await expect(page.getByTestId("wiki-body")).toBeVisible();
    await page
      .getByTestId("wiki-body")
      .evaluate(
        () =>
          new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      );
    const ms = Math.round(performance.now() - start);
    samples.push({ id, pass: idx < 4 ? "cold" : "warm", ms });
  }
  expect(samples).toHaveLength(ROUTE_SEQUENCE.length);
  for (const sample of samples) {
    expect(sample.ms, `${sample.id} (${sample.pass}) finite non-negative`).toBeGreaterThanOrEqual(0);
    expect(sample.ms, `${sample.id} (${sample.pass}) upper bound`).toBeLessThan(15_000);
  }
  const warmMax = Math.max(...samples.filter((s) => s.pass === "warm").map((s) => s.ms));
  expect(warmMax, "warm revisit latency budget").toBeLessThan(8_000);
  expect(errors).toEqual([]);
  await info.attach("navigation.json", {
    body: JSON.stringify(samples, null, 2),
    contentType: "application/json",
  });
});
