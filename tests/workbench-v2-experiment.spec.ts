import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { attachErrorCollector } from "./helpers/e2e-assertions";
import { setThemeMode } from "./helpers/v25-visual-metrics";

test.use({ viewport: { width: 1672, height: 941 } });
async function menu(page: Page, idx: number) {
  await page.locator(".wb5-menu>button").click();
  const items = page.getByRole("menuitem");
  await expect(items).toHaveCount(6);
  await items.nth(idx).click();
}
async function save(page: Page, idx: number) {
  const download = page.waitForEvent("download");
  await menu(page, idx);
  const file = await download;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}
function unpack(bytes: Buffer) {
  const files = new Map<string, string>();
  for (let i = 0; i < bytes.length - 1024; ) {
    const field = (start: number, end: number) =>
      bytes
        .subarray(i + start, i + end)
        .toString()
        .split("\0")[0]!;
    const name = field(0, 100),
      size = parseInt(field(124, 136), 8);
    expect(field(257, 263)).toBe("ustar");
    if (name.endsWith(".sh")) expect(parseInt(field(100, 108), 8)).toBe(0o755);
    files.set(name, field(512, 512 + size));
    i += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
test("全局实验菜单 · JSON 往返、归档、命令脱敏、无端口冲突", async ({ page }) => {
  test.setTimeout(130000);
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  const original = await save(page, 1);
  expect(original.name).toMatch(/\.json$/);
  const data = JSON.parse(original.bytes.toString());
  expect(data.format).toBe("infra-lab/workbench-v2@1");
  expect(data.overrides.decodeDpSize).toBe(2);
  expect(data.scriptText).toBeUndefined();
  await page.getByTestId("wb2-mixed").click();
  await menu(page, 0);
  const drawer = page.getByTestId("wb2-import");
  await expect(drawer).toBeVisible();
  await drawer
    .locator("input[type=file]")
    .setInputFiles({ name: original.name, mimeType: "application/json", buffer: original.bytes });
  await expect(drawer).toHaveCount(0);
  await expect(page.getByTestId("wb2-ruler-decode")).toContainText("EP32");
  const again = await save(page, 1);
  expect(JSON.parse(again.bytes.toString())).toEqual(data);
  await page.getByTestId("wb25-tab-live").click();
  await expect(page.getByTestId("wb2-conservation")).toBeVisible({ timeout: 40000 });
  const pack = await save(page, 2);
  expect(pack.name).toMatch(/\.tar$/);
  const files = unpack(pack.bytes);
  const scripts = [...files.entries()].filter(([k]) => k.startsWith("launch/"));
  expect(scripts).toHaveLength(5);
  const ports = new Set<string>();
  for (const [, text] of scripts) {
    expect(text).toContain('exec vllm serve "$MODEL_PATH"');
    expect(text).toContain("--kv-transfer-config");
    expect(text).not.toMatch(/\/models\/GLM|SECRET|api.key|https?:|[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/i);
    ports.add(text.match(/--port (\d+)/)![1]!);
    ports.add(text.match(/"kv_port":(\d+)/)![1]!);
  }
  expect(ports.size).toBe(10);
  expect(files.get("verification/acceptance.md")).toContain("上卡验证");
  expect(JSON.parse(files.get("motor/user_config.json")!).motor_deploy_config.p_instances_num).toBe(3);
  expect(JSON.parse(files.get("motor/env.json")!).motor_engine_decode_env).toBeTruthy();
  expect(JSON.parse(files.get("verification/expected-capacity.json")!).ranks).toHaveLength(80);
  console.log("USTAR", pack.bytes.length, [...files.keys()], Array.from(ports));
  await setThemeMode(page, "basalt");
  await page.locator(".wb5-menu>button").click();
  await expect(page.getByTestId("wb5-menu")).toHaveCSS("background-color", "rgb(34, 40, 54)");
  await page.getByRole("menuitem").first().click();
  await expect(drawer).toBeVisible();
  expect(errors).toEqual([]);
});

test("导入真机 AISBench · 真实仓库样例、JSON / CSV、拒绝口径冲突", async ({ page }) => {
  test.setTimeout(130000);
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  await menu(page, 3);
  await page.getByText("载入仓库真机样例").click();
  const result = page.getByTestId("wb5-reconcile");
  await expect(result).toContainText("GLM-5.3", { timeout: 45000 });
  await expect(result.getByRole("alert")).toContainText("模型");
  await expect(page.getByTestId("wb5-deviation").first()).toHaveText("—");
  await page.getByText("查看推演估算").click();
  await expect(page.getByTestId("wb5-report")).toBeVisible();
  await page.getByText("查看真机对账").click();
  await expect(result).toBeVisible();
  const close = async () => page.getByRole("button", { name: "关闭", exact: true }).click();
  await close();
  async function upload(name: string, raw: string) {
    await menu(page, 3);
    await page.getByRole("checkbox", { name: /已核对/ }).check();
    await page.getByLabel("真机 AISBench 文件").setInputFiles({
      name,
      mimeType: name.endsWith("json") ? "application/json" : "text/csv",
      buffer: Buffer.from(raw),
    });
    await expect(result).toBeVisible();
  }
  await upload(
    "perf.json",
    JSON.stringify({
      calculator: "default_perf",
      model: "GLM-5.2",
      concurrency: 32,
      summary: { TTFT: { Avg: 4200, P95: 6000 }, TPOT: { P95: 40 } },
    }),
  );
  await expect(result.getByRole("alert")).toHaveCount(0);
  await expect(page.getByTestId("wb5-deviation").first()).toContainText("%");
  console.log("AISBench", await result.innerText());
  await close();
  await upload("perf.csv", "Performance Parameters,Stage,Average,P95,N\nTTFT,total,2.50 s,6.50 s,72");
  await expect(result).toContainText("6,500");
  await expect(page.getByTestId("wb5-deviation").first()).toContainText("%");
  await close();
  await upload(
    "other.json",
    JSON.stringify({ window: "steady", boundary: "server", summary: { TTFT: { Avg: 100 } } }),
  );
  await expect(result.getByRole("alert")).toContainText("统计窗口");
  await expect(page.getByTestId("wb5-deviation").first()).toHaveText("—");
  expect(errors).toEqual([]);
});
