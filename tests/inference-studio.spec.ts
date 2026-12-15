import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { assertNoHorizontalOverflow, attachErrorCollector } from "./helpers/e2e-assertions";

const input = JSON.parse(readFileSync("src/sim/modelspec/presets/Qwen3-8B.config.json", "utf8"));
const config = {
  ...input,
  num_hidden_layers: 6,
  _name_or_path: "/private/source-model",
  auto_map: { AutoModel: "private.code" },
};
const file = (name: string, data: unknown) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(data)),
});
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function paste(page: Page, text: string) {
  await page.evaluate((value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  }, text);
}

test("本地模型与 ModelSlim 量化文件可保存、删除、撤销、导出和重载，导出只含结构字段", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?view=check");
  await button(page, "导入").click();
  const modal = page.getByRole("dialog");
  await page.getByTestId("calc-custom-config-input").fill("{");
  await button(page, "解析并使用").click();
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(page.locator(".st-crumb")).toContainText("Qwen3.5");
  await modal.getByLabel("选择模型配置文件").setInputFiles(file("config.json", config));
  await modal.getByLabel(/显示名称/).fill("局部模型 6L");
  await button(page, "解析并使用").click();
  await expect(page.locator(".st-crumb")).toContainText("局部模型 6L");
  await expect(page.locator(".st-settings")).toContainText("6 层");
  await button(page, "导入 ModelSlim 量化描述").click();
  const modules = {
    model_quant_type: "W8A8",
    "model.layers.0.self_attn.q_proj.weight": "W8A8",
    "model.layers.1.mlp.gate_proj.weight": "FLOAT",
    extra: "private.metadata",
  };
  await modal.getByLabel("选择量化描述文件").setInputFiles(file("quant_model_description.json", modules));
  await modal.getByText("量化权重版本（可选）").click();
  await modal.getByLabel("权重仓库").fill("example/text-w8a8");
  await modal.getByLabel("权重提交号").fill("d".repeat(40));
  await button(page, "应用量化描述").click();
  await expect(page.locator(".st-context")).toContainText("W8A8");
  await expect(page.locator(".st-middle")).toContainText("example/text-w8a8");
  await expect(page.locator(".st-middle")).toContainText("浮点回退");
  await button(page, "方案").click();
  await modal.getByLabel("方案名称").fill("测试 · 六层");
  await button(page, "保存到本机").click();
  await button(page, "删除 测试 · 六层").click();
  await button(page, "撤销删除").click();
  await expect(button(page, "载入")).toBeVisible();
  await button(page, "复制分享链接").click();
  await expect(modal).toContainText("请导出方案文件");
  const event = page.waitForEvent("download");
  await button(page, "导出 JSON").click();
  const data = readFileSync(await (await event).path(), "utf8");
  expect(data).toContain("example/text-w8a8");
  expect(data).not.toMatch(/private|_name_or_path|auto_map/);
  await page.goto("/#/tools?view=check&id=qwen3-32b");
  await expect(page.locator(".st-crumb")).toContainText("32B");
  await button(page, "方案").click();
  await modal.getByLabel("导入方案文件").setInputFiles(file("plan.json", JSON.parse(data)));
  await button(page, "载入方案").click();
  await expect(page.locator(".st-crumb")).toContainText("局部模型 6L");
  await expect(page.locator(".st-middle")).toContainText("example/text-w8a8");
  await page.locator(".st-crumb").click();
  await page.locator(".st-options button[aria-current=true]").click();
  await expect(page.locator(".st-middle")).toContainText("example/text-w8a8");
  await page.locator(".st-settings .st-more").filter({ hasText: "量化描述" }).click();
  await button(page, "解除绑定").click();
  await expect(page.locator(".st-middle")).not.toContainText("example/text-w8a8");
  expect(errors).toEqual([]);
});

test("公开 Hub 只请求 config.json，保留完整提交号，未知架构不替换当前部署", async ({ page }) => {
  const requested: string[] = [];
  const sha = "0123456789abcdef0123456789abcdef01234567";
  await page.route("https://huggingface.co/**", async (route) => {
    requested.push(route.request().url());
    await route.fulfill({
      contentType: "application/json",
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "X-Repo-Commit",
        "X-Repo-Commit": sha,
      },
      json: config,
    });
  });
  await page.goto("/#/tools?view=model");
  await page.locator(".st-crumb").click();
  await button(page, "本地配置").click();
  await page.getByLabel(/显示名称/).fill("上个文件的名称");
  await page
    .getByLabel("选择量化描述文件")
    .setInputFiles(file("quant_model_description.json", { unknown: true }));
  await expect(button(page, "清除量化描述")).toBeVisible();
  await button(page, "Hugging Face").click();
  await expect(button(page, "清除量化描述")).toHaveCount(0);
  await page.getByLabel("公开模型仓库").fill("example/Experiment-6L");
  await button(page, "解析并使用").click();
  await expect(page.locator(".st-crumb")).toContainText("Experiment-6L");
  await expect(page.getByRole("link", { name: "配置 01234567" })).toHaveAttribute(
    "href",
    "https://huggingface.co/example/Experiment-6L/blob/" + sha + "/config.json",
  );
  await button(page, "二维架构").click();
  await expect(page.locator(".mx-layer-list button")).toHaveCount(6);
  await button(page, "L5").click();
  await expect(page.getByLabel("层号")).toHaveValue("5");
  await page.locator(".mx-op").first().click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator(".mx-op").nth(1)).toHaveAttribute("aria-pressed", "true");
  expect(requested).toEqual(["https://huggingface.co/example/Experiment-6L/resolve/main/config.json"]);
  await paste(page, '{"hidden_size":128,"model_type":"unknown_architecture","num_hidden_layers":2}');
  await button(page, "解析并使用").click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".st-crumb")).toContainText("Experiment-6L");
  await expect(page.getByLabel("层号")).toHaveValue("5");
});

test("同一模型从演示到二维、专家、物理卡、整机，再回到固定基准", async ({ page }) => {
  test.setTimeout(140000);
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  const board = page.getByTestId("hardware-workspace");
  await expect(board).toHaveAttribute("data-mode", "ready", { timeout: 45000 });
  await button(page, "固定对比基准").click();
  await button(page, "模型结构").click();
  await button(page, "计算演示").click();
  const time = page.getByLabel("计算步骤");
  await page.getByLabel("播放速度").selectOption("2");
  await button(page, "播放").click();
  await expect.poll(async () => Number(await time.inputValue())).toBeGreaterThan(0.2);
  await button(page, "暂停").click();
  const n = await time.inputValue();
  await page.waitForTimeout(450);
  await expect(time).toHaveValue(n);
  await button(page, "下一步").click();
  await expect.poll(async () => Number(await time.inputValue())).toBeGreaterThan(+n);
  await button(page, "单层结构").click();
  await page.getByLabel("专家编号").fill("211");
  await button(page, "二维架构").click();
  await button(page, "模型探索").click();
  await expect(page.getByTestId("catalog-explorer").locator(".mx-flow")).toBeVisible();
  await expect(page.getByLabel("专家编号")).toHaveValue("211");
  await button(page, "带入工作台").click();
  await button(page, "定位到硬件").click();
  await expect(board).toHaveAttribute("data-mode", "ready", { timeout: 45000 });
  const rank = page.locator(".st-ranks");
  await expect(rank).toContainText(/R3.*卡 1.*Die 1/);
  await page.getByTestId("calc-open-3d-hardware").click();
  await expect(page.getByTestId("deploy-rank-pill-3")).toHaveAttribute("aria-pressed", "true", {
    timeout: 45000,
  });
  await page.getByTestId("experience-back-link").click();
  await expect(rank).toContainText(/R3.*卡 1.*Die 1/);
  await expect(button(page, "方案对比")).toBeVisible();
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("工作台粘贴命令、报错和参数名都只打开预览，Esc 返回后才决定是否应用", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?view=check");
  const dialog = page.getByRole("dialog");
  await expect(page.locator(".st-crumb")).toBeVisible();
  const cmd = "vllm serve Qwen/Qwen3-8B -tp 4 --max-model-len 8192";
  await paste(page, cmd);
  await expect(page.getByTestId("calc-script-single-textarea")).toHaveValue(cmd);
  await button(page, "解析命令").click();
  await expect(page.locator(".st-import-summary")).toContainText("TP 4");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".st-crumb")).toContainText("397B");
  const log = "2026-04-12 10:12:35.402 ERROR [Worker_TP0] [Rank 0] EI0006 Getting socket times out!";
  await paste(page, log);
  await expect(page.getByTestId("troubleshoot-log-input")).toHaveValue(log);
  await expect(dialog.locator(".wt-rank-evidence [data-state=root-cause]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await paste(page, "HCCL_BUFFSIZE=300");
  await expect(dialog.locator(".st-tune")).toContainText("HCCL_BUFFSIZE");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(page.url()).not.toMatch(/HCCL|Worker|EI0006|serve/);
  await paste(page, cmd);
  await button(page, "解析命令").click();
  await button(page, "应用到工作台").click();
  await expect(page.locator(".st-crumb")).toHaveText("Qwen3-8B");
  await expect(page.locator(".st-settings").getByLabel("TP", { exact: true })).toHaveValue("4");
  await expect(page.getByLabel("最大序列长度")).toHaveValue("8192");
  expect(errors).toEqual([]);
});

test("小屏深色双池修改只影响所选资源池，方案对比可以还原", async ({ page }) => {
  await page.setViewportSize({ width: 359, height: 844 });
  await page.goto("/#/tools");
  await page.getByTestId("theme-toggle").click();
  await button(page, "部署参数").click();
  await button(page, "P/D 分离").click();
  await button(page, "编辑 Decode").click();
  await page.getByTestId("calc-card").selectOption("a2-64g");
  await page.locator(".st-settings").getByRole("button", { name: "W8A8", exact: true }).click();
  await button(page, "编辑 Prefill").click();
  await expect(page.getByTestId("calc-card")).toHaveValue("a3-die64g");
  await expect(
    page.locator(".st-settings").getByRole("button", { name: "W4A8", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await button(page, "收起参数").click();
  await button(page, "固定对比基准").click();
  await button(page, "部署参数").click();
  await page.locator(".st-settings").getByRole("button", { name: "BF16", exact: true }).click();
  await button(page, "收起参数").click();
  await button(page, "方案对比").click();
  await page.getByLabel("只看不同").check();
  const compare = page.locator(".st-compare");
  await expect(compare).toContainText("W4A8");
  await expect(compare).toContainText("BF16");
  await assertNoHorizontalOverflow(page);
  await button(page, "还原基准方案").click();
  await button(page, "性能分析").click();
  await expect(page.getByTestId("capacity-plan")).toContainText("跨池净荷");
  await assertNoHorizontalOverflow(page);
});

test("异步搜索可查看七阶段核算后应用候选，未校准的时延不作为筛选依据", async ({ page }) => {
  test.setTimeout(180000);
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?view=performance");
  await button(page, "搜索部署方案").click();
  await page.getByLabel("候选部署模式").selectOption("single");
  await button(page, "搜索候选").click();
  await expect(page.locator(".st-search-plans [role=status]")).toContainText("种候选", { timeout: 120000 });
  const modal = page.getByRole("dialog");
  await expect(modal.locator("tbody button").first()).toBeVisible();
  await modal.getByText("逐项核对显存与 KV 块").first().click();
  await expect(modal.locator(".wt-calc-stages")).toBeVisible();
  await button(page, "应用到工作台").click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator(".st-inspect")).not.toContainText("存在阻断");
  expect(errors).toEqual([]);
});

test("双池比较从无卡的吞吐下限到参考速率与带宽试算", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 359, height: 844 });
  await page.goto("/#/tools?view=performance&topology=pd");
  const panel = page.getByRole("region", { name: "双池扩容比较" });
  const rows = panel.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText(/1P \+ 1D.*40,960.*1,280/);
  await expect(rows.nth(1)).toContainText(/2P \+ 1D.*20,480.*1,280/);
  await expect(rows.nth(2)).toContainText(/1P \+ 2D.*40,960.*640/);
  await panel.getByText("已有参考吞吐，按处理能力比较").click();
  await panel.getByLabel("单个 P 输入").fill("20480");
  await panel.getByLabel("单个 D 输出").fill("1280");
  await expect(panel.getByRole("status")).toContainText("2P + 1D，共 3 个节点");
  await panel.getByLabel("跨池有效带宽").fill("0.8");
  await expect(panel.getByRole("status")).toContainText("单独增加实例无法达标");
  await panel.getByLabel("跨池有效带宽").fill("8");
  await button(page, "试算 2P 1D").click();
  await expect(panel.getByRole("status")).toContainText("现有实例的吞吐已够");
  await expect(rows.first()).toContainText("2P + 1D");
  await expect(panel.getByLabel("单个 P 输入")).toHaveValue("20480");
  await expect
    .poll(() => panel.locator(".mc-scroll").evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBe(0);
  await page.getByLabel("输入长度", { exact: true }).fill("4096");
  await expect(panel.getByLabel("单个 P 输入")).toHaveValue("");
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("切换版本、模型和硬件时保留适配范围与来源，停止维护提示不受显存结论影响", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?view=check");
  const info = page.getByRole("region", { name: "昇腾适配记录" });
  const version = page.getByLabel("vLLM-Ascend 规则版本");
  await expect(info).toContainText("Eco-Tech/Qwen3.5-397B-A17B-w4a8-mtp");
  await expect(info.locator('[data-mark="unverified"]')).toContainText("PIECEWISE");
  await expect(info.getByRole("link", { name: "支持矩阵" })).toHaveAttribute(
    "href",
    /4fdaeb39.{32}\/docs\/source.*#L149$/,
  );
  await page.getByTestId("calc-card").selectOption("a2-64g");
  await expect(info).toContainText("特性列仅适用于 A3");
  await expect(info).not.toContainText("PIECEWISE");
  await version.selectOption("v0.30.0");
  await expect(info).toContainText("CANN 9.2.1");
  await expect(info).toContainText("PIECEWISE");
  await page.locator(".st-crumb").click();
  const archiveToggle = page.getByRole("button", { name: /显示历史归档与边缘小规格/ });
  if (await archiveToggle.isVisible()) {
    await archiveToggle.click();
  }
  const model = page.locator(".st-options button").filter({ hasText: "DeepSeek-V3.2" });
  await expect(model).toContainText("停止维护");
  await model.click();
  await expect(version).toHaveValue("v0.30.0");
  await expect(page.getByTestId("calc-card")).toHaveValue("a2-64g");
  await expect(info).toContainText("该模型已停止维护");
  await expect(info.getByRole("link", { name: "维护公告" })).toHaveAttribute(
    "href",
    /c09d3e20.*DeepSeek-V3.2.md$/,
  );
  await expect(page.locator(".st-inspect")).toContainText("停止维护");
  expect(errors).toEqual([]);
});

test("按单设备显存基数复算两池，窄屏可操作，日志只带入总量", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(
    "/#/tools?view=performance&topology=pd&id=qwen3-8b&tp=2&load.input=1024&load.output=16&load.concurrency=4&load.budget=4",
  );
  await button(page, "调整单设备显存基数").click();
  const table = page.getByRole("table", { name: "显存预算对照" });
  await expect(table).toContainText("57.60");
  await expect(table).toContainText("55.14");
  await page.setViewportSize({ width: 359, height: 844 });
  const sample = button(page, "按样本试算");
  await expect(sample).toBeInViewport({ ratio: 1 });
  await sample.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Decode", exact: true }).click();
  await expect(sample).toBeVisible();
  const value = page.getByLabel("设备可见总量 · GiB");
  await value.fill("128");
  await expect(dialog.getByRole("alert")).toContainText("不超过 64");
  await expect(button(page, "按输入试算")).toBeDisabled();
  await value.fill("60.96");
  await button(page, "按输入试算").click();
  await expect(table).toContainText("54.86");
  await expect(table.locator('tr[data-current="true"]')).toContainText("60.96");
  await dialog.getByRole("button", { name: "Prefill", exact: true }).click();
  await expect(table.locator('tr[data-current="true"]')).toContainText("61.27");
  await assertNoHorizontalOverflow(page);
  await button(page, "用启动日志对账").click();
  const log = page.getByTestId("calc-log-input");
  const line = "Free memory on device (59.04/61.28 GiB) on startup.";
  await log.fill(line + "\nFree memory on device (60.89/61.27 GiB) on startup.");
  await expect(dialog).toContainText("存在多种设备总量");
  await expect(button(page, "用日志总量试算")).toHaveCount(0);
  await log.fill(line);
  await button(page, "用日志总量试算").click();
  await expect(dialog).toContainText("已采用该总量");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await button(page, "查看显存明细").click();
  await expect(table.locator('tr[data-current="true"]')).toContainText("61.28");
  await button(page, "恢复标称").click();
  await expect(table.locator('tr[data-current="true"]')).toContainText("标称");
  expect(errors).toEqual([]);
});

test("硬件模型加载失败时保留真实卡位，重试恢复最新 Rank", async ({ page }) => {
  test.setTimeout(90000);
  const exceptions: Error[] = [];
  page.on("pageerror", (e) => exceptions.push(e));
  let release = () => {};
  const pending = new Promise<void>((r) => {
    release = r;
  });
  let first = true;
  await page.route("**/experiences/whole/assets/atlas-800i-a3.glb*", async (route) => {
    if (!first) return route.continue();
    first = false;
    await pending;
    await route.fulfill({ status: 404, body: "test unavailable" });
  });
  await page.goto("/#/tools", { waitUntil: "domcontentloaded" });
  const board = page.getByTestId("hardware-workspace");
  const status = page.locator(".st-board-status");
  const level = page.getByLabel("硬件层级");
  try {
    await expect(status).toContainText("正在载入");
    await expect(board).toHaveAttribute("data-mode", "wait");
    await expect(level).toBeDisabled();
    await button(page, "Rank 3").click();
    await expect(status).toContainText("R3 · 卡 1 / Die 1");
  } finally {
    release();
  }
  await expect(board).toHaveAttribute("data-mode", "flat");
  await expect(level).toBeDisabled();
  await expect(status).not.toContainText("fetch");
  await expect(button(page, "放大")).toHaveCount(0);
  await button(page, "Rank 6").click();
  await expect(status).toContainText("R6 · 卡 3 / Die 0");
  await button(page, "重试载入硬件").click();
  await expect(board).toHaveAttribute("data-mode", "ready", { timeout: 45000 });
  await expect(status).toHaveCount(0);
  await expect(level).toBeEnabled();
  await expect(button(page, "Rank 6").first()).toHaveAttribute("aria-pressed", "true");
  await expect(board.locator(".deploy-rank-tag.is-selected")).toHaveText("R6");
  await button(page, "显存").click();
  await expect(board).toHaveAttribute("data-layer", "memory");
  await assertNoHorizontalOverflow(page);
  expect(exceptions).toEqual([]);
});

test("模型目录筛选实测与可绑定产物，侧栏直达相关记录，保留分析分区", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools");
  const picker = page.locator(".st-model-switch");
  await picker.click();
  const box = page.getByRole("dialog", { name: "选择部署模型" });
  const search = box.getByRole("searchbox", { name: "搜索模型" });
  await search.fill("glm w8a8c8");
  const rows = box.locator(".st-options > button");
  await box.getByRole("button", { name: "A3 实测", exact: true }).click();
  await box.getByRole("button", { name: "可选量化权重", exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("W8A8 / W8A8C8");
  await expect(rows.first()).toContainText("A3 · 40 条");
  await search.fill("Kimi-K3");
  await box.getByRole("button", { name: "清除筛选" }).click();
  await search.fill("GLM-5.2");
  await rows.first().click();
  await expect(box).toBeHidden();
  const proof = page.locator(".st-evidence-link");
  await expect(proof).toHaveText("A3 实测 · 40 条记录");
  await proof.click();
  await expect(page).toHaveURL(/analysis=evidence/);
  await expect(button(page, "公开实测")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".pf-library select").first().locator("option:checked")).toContainText("GLM-5.2");
  await button(page, "负载分析").click();
  await expect(page).not.toHaveURL(/analysis=evidence/);
  await page.goBack();
  await expect(proof).toHaveText("A3 实测 · 40 条记录");
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("切换到性能分析时，等待模块下载期间就释放旧的硬件画布", async ({ page }) => {
  await page.goto("/#/tools");
  await expect(page.getByTestId("hardware-workspace")).toBeAttached();
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chunk = /\/PerformanceView(?:-[\w-]+\.js|\.tsx)(?:\?.*)?$/;
  await page.route(chunk, async (route) => {
    await pending;
    await route.continue();
  });
  const request = page.waitForRequest(chunk);
  try {
    await button(page, "性能分析").click();
    await request;
    await expect(page.getByTestId("hardware-workspace")).toHaveCount(0);
    await expect(button(page, "性能分析")).toHaveAttribute("aria-pressed", "true");
  } finally {
    release();
  }
  await expect(button(page, "负载分析")).toHaveAttribute("aria-pressed", "true");
});

test("GLM 权重、插件版本和索引缓存开关共同决定独立索引层的字节数", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?preset=glm-5.3&rev=ba32f8c19c8738e2c57c71798c601d477a7bf844");
  await button(page, "导入 ModelSlim 量化描述").click();
  await button(page, "使用 W8A8C8 权重 4449d7b6").click();
  const modal = page.locator(".st-advanced");
  const state = modal.getByRole("status").filter({ hasText: "独立索引层" });
  const index = modal.getByRole("combobox", { name: "稀疏索引缓存", exact: true });
  await button(page, "高级参数").click();
  await expect(state).toContainText("INT8 命中 0 层");
  await index.selectOption("int8");
  await expect(state).toContainText("2,730 B");
  await modal.getByRole("combobox", { name: "KV Cache 精度", exact: true }).selectOption("int8");
  await expect(state).toContainText("21 层。每个 token 共 2,730 B");
  await button(page, "应用参数").click();
  await expect(modal).toBeHidden();
  await page.getByLabel("vLLM-Ascend 规则版本").selectOption("v0.30.0");
  await button(page, "高级参数").click();
  await expect(index).toHaveValue("int8");
  await expect(state).toContainText("16 层。每个 token 共 3,360 B");
  await button(page, "应用参数").click();
  await expect(modal).toBeHidden();
  await button(page, "配置检查").click();
  await expect(page.locator(".st-middle")).toContainText("--attention-config.indexer_kv_dtype int8");
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("工作台和硬件模块共用可见显存、预算外录图及超额口径", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto("/#/tools?hbm=61.34");
  const layer = page.locator(".st-board[data-mode=ready]");
  await expect(layer).toHaveAttribute("data-layer", "memory", { timeout: 45000 });
  const rank = layer.locator(".deploy-rank-tag.is-selected");
  const values = page.locator(".st-inspect .st-line:not(.st-budget) code");
  const parts = (await values.allTextContents()).map((s) => s.split(" ")[0]);
  expect(parts.length).toBe(4);
  const title = await rank.getAttribute("title");
  expect(title).toContain("61.34 GiB");
  for (const value of parts) expect(title).toContain(value);
  await expect(page.locator(".st-post-kv")).toContainText("计入预留");
  await page.getByTestId("calc-open-3d-hardware").click();
  await expect(page.locator(".deploy-shard-badge.is-slot")).toContainText("可见 61.34 GiB", {
    timeout: 45000,
  });
  await page.getByTestId("experience-back-link").click();
  await expect(layer).toHaveAttribute("data-mode", "ready", { timeout: 45000 });
  await button(page, "BF16").click();
  await expect(page.locator(".st-inspect .st-kv")).toContainText("预计超出预算");
  await expect(rank).toHaveAttribute("title", /运行时 [1-9].*KV 0\.00/s);
  await expect(page.locator(".st-overflow-key")).toBeVisible();
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});
