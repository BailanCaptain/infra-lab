import { expect, type Page, test } from "@playwright/test";
import { assertNoHorizontalOverflow, attachErrorCollector } from "./helpers/e2e-assertions";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const tools = "/#/tools?view=performance";

test("先核对当前方案，闭环模拟与同并发历史对照分开，固定并发不借用扩容后的速率", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  const current = page.getByRole("region", { name: "当前方案的服务要求" });
  const fixed = page.getByRole("region", { name: "固定总并发下的历史换算" });
  const trial = page.getByRole("region", { name: "当前方案模拟" });
  const simulated = trial.getByRole("region", { name: "模拟结果" });
  await expect(current).toContainText("1 副本 · 总并发 8");
  await expect(current).toContainText("320.00");
  await expect(current).toContainText("53.34");
  await expect(simulated).toHaveCount(0);
  await expect(fixed).toContainText("4 副本 × 并发 2");
  await expect(fixed).toContainText("0.633 – 0.724 QPS");
  await expect(fixed).toContainText("上界都低于目标");
  await expect(page.locator(".st-replicas")).toContainText("总并发从 8 改为 96");
  await button(page, "模拟当前方案").click();
  await expect(simulated).toContainText("无卡模拟");
  await expect(simulated).toContainText("时延达标 · 吞吐不足");
  const provenance = simulated.getByRole("region", { name: "算子耗时来源" });
  await expect(provenance).toContainText("14.81%");
  await provenance.getByRole("button", { name: /模型估算/ }).click();
  const top = provenance.locator("tbody tr").first();
  await expect(top).toContainText("grouped_matmul_swiglu_quant_v2");
  await expect(top).toContainText("13.14%");
  await provenance.getByRole("button", { name: /相近算子/ }).click();
  await expect(top).toContainText("MoeDistributeCombineV2");
  await expect(top).toContainText("vllm0.23.0rc1");
  await page.setViewportSize({ width: 320, height: 844 });
  await expect
    .poll(() => provenance.locator(".mc-scroll").evaluate((n) => n.scrollWidth - n.clientWidth))
    .toBe(0);
  await page.setViewportSize({ width: 1280, height: 768 });
  await provenance.getByRole("button", { name: "收起来源明细" }).click();
  await expect(simulated).toContainText("32 请求");
  await expect(simulated.locator(".pf-contrast")).toContainText("历史对照 · 单副本并发 8");
  await expect(simulated.locator(".pf-contrast")).toContainText("39.09 tok/s/卡");
  await expect(simulated.locator(".pf-contrast")).toContainText("EPLB");
  await expect(simulated).not.toContainText("64.25 tok/s/卡");
  await page.getByLabel("TTFT 上限").fill("1");
  await expect(simulated).toContainText("时延超限 · 吞吐不足");
  await expect(simulated).toContainText("0 / 32 请求");
  await expect(fixed).toContainText("都超出时延目标");
  await page.getByLabel("TTFT 上限").fill("6000");
  await trial.locator("summary").first().click();
  await expect(trial.getByRole("region", { name: "混部副本对照" })).toBeVisible();
  await page.getByLabel("单实例并发").fill("7");
  await expect(simulated).toHaveCount(0);
  await expect(fixed).toContainText("没有能均分到实测档的组合");
  await button(page, "模拟当前方案").click();
  await expect(simulated).toContainText("28 请求");
  await expect(simulated.locator(".pf-contrast")).toHaveCount(0);
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  await button(page, "收起模拟结果").click();
  await expect(simulated).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("三图联动、超限档与服务目标分离，恢复示例会清除手选档位", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  const curves = page.getByTestId("load-curves");
  await expect(curves.locator(".lc-line")).toHaveCount(3);
  await expect(curves.locator(".lc-limit")).toHaveCount(2);
  const pinned = curves.getByRole("button", { name: "查看 8 并发", exact: true });
  await expect(pinned).toHaveAttribute("aria-pressed", "true");
  await expect(curves.locator(".lc-read").first()).toContainText("39.09");
  await expect(curves).toContainText("与当前单副本并发相同");
  await expect(curves).toContainText("扩容试算用 16");
  const target = page.getByLabel("单实例并发");
  const selected = page.locator(".st-replicas");
  await button(page, "查看 8 并发").click();
  await expect(selected).toContainText("单副本并发 8");
  await curves.getByRole("slider").press("ArrowLeft");
  await expect(selected).toContainText("单副本并发 4");
  await button(page, "查看 64 并发").click();
  await expect(curves).toContainText("时延超限");
  await expect(selected).toContainText("并发 64 的双版时延超限");
  await expect(target).toHaveValue("8");
  await page.getByLabel("实测版本").selectOption("base");
  await expect(curves.locator(".lc-read").first()).toContainText("每卡输出");
  await button(page, "恢复示例").click();
  await expect(selected).toContainText("单副本并发 16");
  await expect(page.getByLabel("实测版本")).toHaveValue("both");
  await expect(pinned).toHaveAttribute("aria-pressed", "true");
  await target.fill("7");
  await expect(curves).toContainText("单副本并发 7 无实测");
  await expect(curves.getByRole("slider")).toHaveAttribute("aria-valuetext", /8 并发/);
  await expect(curves).not.toContainText("与当前单副本并发相同");
  await expect(target).toHaveValue("7");
  expect(errors).toEqual([]);
});

test("公开记录允许同配置内插，禁止外推，复测与缺失卡数保留原口径", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "公开实测").click();
  const query = page.getByLabel("查询并发");
  const results = page.getByRole("table", { name: "并发查询结果" });
  await query.fill("12");
  await expect(results).toContainText("插值");
  await page.getByText(/逐档留出验证/).click();
  await expect(page.getByRole("table", { name: "逐档留出误差" }).locator("tbody tr")).toHaveCount(7);
  await query.fill("128");
  await expect(page.locator(".pf-query")).toContainText("超出实测并发范围");
  await expect(results).toHaveCount(0);
  const filters = page.locator(".pf-library select");
  await filters.first().selectOption("DeepSeek-V4.1-Flash-1017");
  await filters.nth(1).selectOption("ds41-r91-d1");
  await expect(results.locator("tbody tr")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "同机对照实验" })).toBeVisible();
  await filters.first().selectOption("Qwen4-35B-A3B");
  await filters.nth(1).selectOption("zstep-193-8-0-0");
  await expect(results.locator("tbody tr td").last()).toHaveText("—");
  await expect(button(page, "带入长度与并发")).toHaveCount(0);
  await filters.first().selectOption("Qwen3.5-35B-A3B");
  await filters.nth(1).selectOption("qwen35-pmu-2-3503-8");
  await expect(page.locator(".pf-query")).toContainText("客户端上限 80 · 最多同时在途 72 · 目标 8 req/s");
  await expect(results.locator("tbody tr td").last()).toHaveText("—");
  await expect(button(page, "带入长度与并发")).toHaveCount(0);
  await filters.first().selectOption("Qwen3.8-Flash-Next");
  await filters.nth(1).selectOption("qwen38-207-0");
  await expect(page.locator(".pf-conditions")).toContainText("输入未披露 → 最多 128");
  await expect(page.locator(".pf-sweep")).toContainText("TTFT 中位数 · TPOT 均值");
  await expect(page.getByRole("link", { name: "原始 JSON" })).toHaveAttribute(
    "href",
    /ascend_910c_qwen38_flash_next_20261208.json/,
  );
  await query.fill("8");
  await expect(results).toContainText("70.87");
  await expect(results.locator("tbody tr td").last()).toHaveText("—");
  await query.fill("12");
  await expect(results).toHaveCount(0);
  await expect(button(page, "带入长度与并发")).toHaveCount(0);
  await filters.first().selectOption("DeepSeek-V4.1-Flash");
  await filters.nth(1).selectOption("dsv41-zstep-59");
  await expect(page.locator(".pf-conditions")).toContainText("按整机折算");
  await filters.first().selectOption("GLM-5.3");
  await filters.nth(1).selectOption("glm53-xllm-candidate");
  await expect(results.locator("tbody tr")).toHaveCount(3);
  await filters.first().selectOption("Kimi-K3");
  await expect(page.locator(".pf-panel").filter({ hasText: "未采用的报告" })).toContainText("高于并发上限");
  await filters.first().selectOption("DeepSeek-R1");
  await expect(page.locator(".pf-window")).toContainText("完成计数");
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("回放从逐请求到算子明细，调整时延阈值保留回放，改负载清除结果", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "算子回放").click();
  await button(page, "开始回放").click();
  const header = page.getByRole("region", { name: "模拟结果" });
  await expect(header).toContainText("32 请求");
  await expect(header).toContainText("距目标 4 QPS 差");
  await expect(page.getByRole("region", { name: "模拟请求时序" }).locator("button")).toHaveCount(12);
  const clock = page.getByRole("region", { name: "算子耗时构成" });
  await expect(clock).toContainText("集合通信");
  await clock.getByRole("slider").press("End");
  await expect(clock.getByRole("slider")).not.toHaveValue("0");
  const sample = page.getByRole("region", { name: "代表步算子明细" });
  await sample.getByRole("button", { name: "Decode", exact: true }).click();
  await expect(sample).toContainText("Decode 共");
  await page.getByLabel("TTFT 上限").fill("1");
  await expect(header).toContainText("0 / 32");
  await button(page, "P50").click();
  await expect(header).toContainText("P50 TTFT");
  await page.getByLabel("输入长度", { exact: true }).fill("2048");
  await expect(header).toHaveCount(0);
  await page.getByLabel("请求总数").fill("50");
  await button(page, "按 4 QPS 到达").click();
  await button(page, "开始回放").click();
  await expect(header).toContainText("客户端等待");
  await expect(header).toContainText("50 请求");
  expect(errors).toEqual([]);
});

test("更换混部执行假设会清空旧回放，并允许用另一条路径重算", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 359, height: 844 });
  await page.goto(tools);
  await button(page, "算子回放").click();
  const summary = page.locator(".pf-execution summary");
  await summary.click();
  await page.getByLabel("提前提交一批").check();
  await page.getByLabel("按录图补齐").check();
  await page.getByLabel("FlashComm1", { exact: true }).check();
  await page.getByRole("combobox", { name: "融合 MC2", exact: true }).selectOption("serial");
  await expect(summary).toContainText("提前提交一批 · FlashComm1 · 融合 MC2 分项相加");
  const header = page.getByRole("region", { name: "模拟结果" });
  await button(page, "开始回放").click();
  await expect(header).toContainText("32 请求");
  await expect(page.locator(".pf-shape")).toContainText("关键路径共");
  await page.getByLabel("按录图补齐").uncheck();
  await expect(header).toHaveCount(0);
  await page.getByRole("combobox", { name: "融合 MC2", exact: true }).selectOption("overlap");
  await expect(header).toHaveCount(0);
  await button(page, "开始回放").click();
  await expect(header).toContainText("32 请求");
  await assertNoHorizontalOverflow(page);
  await expect(page.locator(".pf-shape")).toHaveCount(0);
  await page.getByLabel("提前提交一批").uncheck();
  await expect(header).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("窄屏下调整网络只改变跨池对照，扩容改动使旧模拟失效", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 359, height: 844 });
  await page.goto(tools + "&topology=pd&id=qwen3-8b&tp=2");
  await button(page, "算子回放").click();
  await button(page, "开始回放").click();
  await expect(page.locator(".pf-execution")).toHaveCount(0);
  const pools = page.getByRole("region", { name: "分池回放比较" });
  await expect(pools.locator(".pf-pd-options>div")).toHaveCount(3);
  const header = page.getByRole("region", { name: "模拟结果" });
  const costs = header.getByRole("region", { name: "算子耗时来源" });
  await expect(costs).toContainText("Prefill 池各实例累计");
  await costs.getByRole("button", { name: "Decode 耗时来源" }).click();
  await expect(costs).toContainText("Decode 池各实例累计");
  const before = await header.innerText();
  await expect(pools).toContainText("1P + 2D 的输出最高");
  await expect(pools).toContainText("2P + 1D 的 P95 TTFT 最短");
  await button(page, "0.5× 带宽").click();
  await expect(pools).toContainText("带宽切换只影响本节");
  await expect(header).toHaveText(before, { useInnerText: true });
  await assertNoHorizontalOverflow(page);
  await button(page, "试算 2P + 1D").click();
  await expect(header).toHaveCount(0);
  await button(page, "负载分析").click();
  await expect(page.getByRole("region", { name: "双池扩容比较" }).locator("tbody tr").first()).toContainText(
    "2P + 1D",
  );
  expect(errors).toEqual([]);
});

test("节点与时延筛选优先于分池总吞吐，改目标即时复核每条请求", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools + "&topology=pd&id=qwen3-8b&tp=2");
  await button(page, "算子回放").click();
  await page.getByLabel("节点上限", { exact: true }).fill("2");
  await page.getByLabel("TTFT 上限").fill("1");
  await button(page, "开始回放").click();
  const pools = page.getByRole("region", { name: "分池回放比较" });
  await expect(pools).toContainText("节点上限内无法再放下一个完整实例");
  await expect(pools).not.toContainText("输出最高");
  await expect(pools.locator(".pf-pd-options dl")).toHaveCount(3);
  await expect(pools.getByText("0 / 32", { exact: true })).toHaveCount(3);
  const budget = page.getByLabel("节点上限", { exact: true });
  const rerun = button(page, "重新回放");
  await expect(rerun).toBeEnabled();
  await budget.fill("3");
  await expect(budget).toHaveValue("3");
  await expect(pools).toBeVisible();
  await expect(pools).not.toContainText("节点上限内无法再放下一个完整实例");
  await expect(pools).toContainText("节点上限内没有方案");
  await expect(pools.locator(".pf-pd-options dl")).toHaveCount(3);
  await expect(pools.getByText("0 / 32", { exact: true })).toHaveCount(3);
  await expect(pools).not.toContainText("输出最高");
  await expect(rerun).toBeEnabled();
  await expect(button(page, "开始回放")).toHaveCount(0);
  await page.getByLabel("TTFT 上限").fill("6000");
  await expect(pools).toContainText("优先验证增加一个 Decode 实例");
  await page.getByLabel("TTFT 上限").fill("1800");
  await expect(pools).toContainText("优先验证增加一个 Prefill 实例");
  await page.getByLabel("TPOT 上限").fill("1");
  await expect(pools).toContainText("节点上限内没有方案");
  await expect(pools).not.toContainText("输出最高");
  await expect(rerun).toBeEnabled();
  await expect(button(page, "开始回放")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("修改节点上限与时延目标仅在前端重评已有回放，不向 Worker 额外派发模拟请求", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.addInitScript(() => {
    const win = window as Window & { __simWorkerDispatches?: number };
    win.__simWorkerDispatches = 0;
    const origPostMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, ...rest: unknown[]) {
      if (
        message &&
        typeof message === "object" &&
        ("experiment" in message || "scan" in message || "sizing" in message || "candidates" in message)
      ) {
        win.__simWorkerDispatches = (win.__simWorkerDispatches ?? 0) + 1;
      }
      return (origPostMessage as (msg: unknown, ...args: unknown[]) => void).call(this, message, ...rest);
    };
  });
  const readDispatches = () =>
    page.evaluate(() => (window as Window & { __simWorkerDispatches?: number }).__simWorkerDispatches ?? 0);

  await page.goto(tools + "&topology=pd&id=qwen3-8b&tp=2");
  await button(page, "算子回放").click();
  await page.getByLabel("节点上限", { exact: true }).fill("2");
  await page.getByLabel("TTFT 上限").fill("1");
  const beforeStart = await readDispatches();

  await button(page, "开始回放").click();
  const pools = page.getByRole("region", { name: "分池回放比较" });
  await expect(pools).toContainText("节点上限内无法再放下一个完整实例");
  const baseline = await readDispatches();
  expect(baseline).toBeGreaterThan(beforeStart);

  await page.getByLabel("节点上限", { exact: true }).fill("3");
  await expect(pools).toContainText("节点上限内没有方案");
  expect(await readDispatches()).toBe(baseline);

  await page.getByLabel("TTFT 上限").fill("6000");
  await expect(pools).toContainText("优先验证增加一个 Decode 实例");
  expect(await readDispatches()).toBe(baseline);

  await page.getByLabel("TTFT 上限").fill("1800");
  await expect(pools).toContainText("优先验证增加一个 Prefill 实例");
  expect(await readDispatches()).toBe(baseline);

  await page.getByLabel("TPOT 上限").fill("1");
  await expect(pools).toContainText("节点上限内没有方案");
  expect(await readDispatches()).toBe(baseline);

  const rerun = button(page, "重新回放");
  await expect(rerun).toBeEnabled();
  await rerun.click();
  await expect.poll(readDispatches).toBe(baseline + 1);
  await expect(pools).toContainText("节点上限内没有方案");
  expect(errors).toEqual([]);
});

test("浏览器解析单轮压测、核对计划，保留带标记的详细结果并拒绝失败请求", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools + "&id=qwen3-8b");
  await button(page, "本地压测").click();
  const command = await page.locator(".pf-command pre").innerText();
  expect(command).toContain("--save-detailed");
  const tag = command.match(/infra_plan=([a-f0-9]{64})/)![1];
  const eight = (n: number) => Array(8).fill(n);
  const data = {
    infra_plan: tag,
    infra_cards: "1",
    duration: 20,
    num_prompts: 8,
    completed: 8,
    failed: 0,
    max_concurrency: 8,
    request_rate: "inf",
    input_lens: eight(8192),
    output_lens: eight(256),
    start_times: eight(20),
    total_input_tokens: 65536,
    total_output_tokens: 2048,
    ttfts: eight(2),
    latencies: eight(18),
    generated_texts: ["private-text-never-echo"],
  };
  const upload = (override: object) =>
    page.getByLabel("导入压测文件").setInputFiles({
      name: "report.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...data, ...override })),
    });
  await upload({ failed: 1 });
  await expect(page.getByRole("alert")).toContainText("失败");
  await upload({ infra_plan: "d".repeat(64) });
  const report = page.locator(".pf-measured");
  await expect(report).toContainText("部署摘要不同");
  await expect(report).toContainText("未确认物理卡分母");
  await expect(button(page, "回放实测请求")).toHaveCount(0);
  await upload({});
  await expect(report).toContainText("102.4 tok/s/物理卡");
  await page.getByLabel("输出长度", { exact: true }).fill("");
  await page.getByLabel("输出长度", { exact: true }).fill("512");
  await expect(report).toContainText("输入输出长度不同");
  await button(page, "带入长度与并发上限").click();
  await expect(report).toContainText("部署标签、卡数和压测条件与工作台一致");
  await button(page, "回放实测请求").click();
  await expect(page.getByRole("region", { name: "模拟结果" })).toContainText("输出偏差按总吞吐对照");
  await expect(page.locator(".st-perf")).not.toContainText("private-text-never-echo");
  await button(page, "清除结果").click();
  await expect(report).toHaveCount(0);
  await expect(page.getByRole("region", { name: "模拟结果" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("绑定公开量化提交后使用对应逐层精度回放，更换精度时需显式解除绑定", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "导入 ModelSlim 量化描述").click();
  const available = page.getByRole("region", { name: "公开权重版本" });
  await expect(available).toContainText("219.53 GiB · 55 个分片");
  await available.getByRole("button", { name: "使用 W4A8 权重 e6bb7715" }).click();
  await expect(button(page, "查看量化描述")).toContainText("e6bb7715");
  await button(page, "算子回放").click();
  await button(page, "开始回放").click();
  await expect(page.getByRole("region", { name: "算子耗时构成" })).toContainText("e6bb77158938");
  await button(page, "配置检查").click();
  const proof = page.getByRole("link", { name: /Eco-Tech.*e6bb77158938/ });
  await expect(proof).toHaveAttribute("href", /modelscope.cn.+Revision=e6bb7715/);
  await expect(page.locator(".st-middle")).toContainText("60 个主干层和 1 个草稿层");
  await button(page, "性能分析").click();
  await button(page, "算子回放").click();
  await page
    .locator(".st-settings .mc-options button")
    .filter({ hasText: /^W8A8$/ })
    .click({ timeout: 5000 });
  await expect(page.getByRole("region", { name: "回放设置" })).toContainText("切回对应精度或解除绑定");
  await button(page, "查看量化描述").click();
  await button(page, "解除绑定").click();
  await expect(button(page, "开始回放")).toBeVisible();
  expect(errors).toEqual([]);
});

test("复测实验按档保留所有轮次，分开显示首字尾延迟和 TPOT 均值", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "公开实测").click();
  const filter = page.locator(".pf-library select");
  const sweep = page.locator(".pf-sweep");
  const query = page.getByLabel("查询并发");
  const table = page.getByRole("table", { name: "并发查询结果" });
  await filter.first().selectOption("Qwen3-4B");
  await filter.last().selectOption("qwen3-4b-dspark");
  await query.fill("16");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(sweep).toContainText("TTFT P95 · TPOT 均值");
  await expect(table).toContainText("接受长度 3.489");
  await expect(sweep).toContainText("输出吞吐 15.02%");
  await expect(sweep).toContainText("无法同时覆盖每轮");
  await expect(sweep.getByRole("link", { name: "逐轮 CSV" })).toHaveAttribute("href", /trials-rounded\.csv/);
  await query.fill("6");
  await expect(table).toHaveCount(0);
  await filter.first().selectOption("GLM-5.2");
  await filter.last().selectOption("glm52-baseline-4k");
  const peers = page.locator(".pf-peers");
  await peers.locator("summary").click();
  const rates = page.getByRole("table", { name: "同负载实测差异" });
  await expect(rates).toContainText("+98.62%");
  await expect(rates).toContainText("+14.82%");
  await expect(peers).toContainText("逐字时延也更长");
  await expect(peers).toContainText("实际批次预算未知");
  await sweep.getByRole("button", { name: "P99", exact: true }).click();
  await expect(rates).toContainText("+98.62%");
  await expect(rates).not.toContainText("+14.82%");
  await filter.last().selectOption("glm52-matrix-1k");
  await expect(sweep.getByRole("link", { name: "压测归档" })).toHaveAttribute(
    "href",
    /fullmatrix-evidence\.tar\.gz/,
  );
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(table.locator("tbody tr").first()).toContainText("599.07");
  await sweep.getByRole("button", { name: "P99", exact: true }).click();
  await expect(table.locator("tbody tr").first()).toContainText("9.35 s");
  await filter.first().selectOption("Qwen3.6-27B");
  await filter.last().selectOption("qwen36-serving-16-12288-4096");
  await query.fill("16");
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(sweep.getByRole("button", { name: "P95", exact: true })).toHaveCount(0);
  await expect(table).toContainText("平均排队");
  await expect(table).toContainText("尾延迟告警");
  await query.fill("12");
  await expect(table).toContainText("插值");
  await expect(sweep).toContainText("每档 3 轮");
  await sweep.getByText(/逐档留出验证/).click();
  await expect(sweep).toContainText("要求每轮都达标");
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("混部按块数区间比较同一负载，切换容量并将第二副本带回配置", async ({ page }) => {
  test.setTimeout(90000);
  const errors = attachErrorCollector(page);
  await page.goto(
    tools +
      "&preset=glm-5.2&tp=8&dp=2&maxLen=67000&maxSeqs=48&batchTokens=4096&version=v0.30.0&u=0.95&cudagraph=FULL_DECODE_ONLY&load.input=4096&load.output=1024&load.first=52000&load.next=135&load.qps=0.25&load.concurrency=64&load.budget=4",
  );
  await button(page, "算子回放").click();
  await page.getByLabel("请求总数").fill("256");
  await page.locator(".pf-execution summary").click();
  await page.getByLabel("提前提交一批").check();
  await button(page, "开始回放").click();
  const region = page.getByRole("region", { name: "混部副本对照" });
  await expect(region).toContainText("副本选择随 KV 容量变化", { timeout: 65000 });
  const pool = region.getByRole("combobox");
  const current = region.locator("tbody tr").first();
  await expect(current).toContainText("时延超限");
  // 10,541,993,705 KV bytes / (128 tokens × 95,232 bytes) → 864 blocks, less one null block.
  await expect(pool).toHaveValue("863");
  await expect(region).toContainText("9 / 465");
  await pool.selectOption("1101");
  await expect(current).toContainText("模拟通过");
  await page.getByLabel("TTFT 上限").fill("1500");
  await expect(current).toContainText("时延超限");
  await expect(pool).toHaveValue("1101");
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  await button(page, "试用 2 个副本").click();
  await expect(region).toHaveCount(0);
  await expect(page.locator(".pf-panel").filter({ hasText: "2 副本 · 混部" })).toHaveCount(1);
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("多副本方案搜索沿用总并发，切换双池后不按 Decode 实例数翻倍", async ({ page }) => {
  const errors = attachErrorCollector(page);
  for (const scope of ["replicas=2", "topology=pd&pCount=1&dCount=3"]) {
    await page.goto(tools + "&preset=qwen3-8b&load.concurrency=64&" + scope);
    await expect(page.getByLabel("回放总并发")).toHaveValue("64");
    await button(page, "搜索部署方案").click();
    await expect(page.getByLabel("服务总并发下限")).toHaveValue("64", { timeout: 2500 });
    if (scope.startsWith("replicas")) {
      await page.getByLabel("服务总并发下限").fill("12");
      await page.getByLabel("候选部署模式").selectOption("single");
      await button(page, "搜索候选").click();
      await button(page, "应用到工作台").click({ timeout: 15000 });
      await expect(page.getByLabel(/^(回放总并发|单实例并发)$/)).toHaveValue("12");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  }
  expect(errors).toEqual([]);
});

test("推算保留总并发、可取消，调整并发时同时展示历史分歧，采用后清空旧报告", async ({ page }) => {
  test.setTimeout(90000);
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "按目标推算规模").click();
  const run = button(page, "开始推算");
  const fixed = page.getByRole("region", { name: "规模推算结果" });
  const alt = page.getByRole("region", { name: "调整并发后的模拟对照" });
  await page.getByLabel("请求总数").fill("10");
  await expect(run).toBeDisabled();
  await page.getByLabel("请求总数").fill("");
  await page.getByLabel("另算可调总并发").check();
  await run.click();
  await button(page, "停止推算").click();
  await expect(fixed).toHaveCount(0);
  await run.click();
  await expect(alt).toContainText("128 / 128", { timeout: 65000 });
  await expect(fixed).toContainText("固定总并发 8");
  await expect(fixed).toContainText("仍缺");
  await expect(alt).toContainText("与历史曲线不符");
  await expect(alt).toContainText("档间插值");
  await expect(alt).toContainText("20 张物理卡");
  await expect(alt).toContainText("24 张物理卡");
  await expect(alt).toContainText("整体耗时余量 +6.94%");
  await expect(alt).toContainText("+29.54%");
  await expect(page.getByLabel("单实例并发")).toHaveValue("8");
  await button(page, "试用 3 副本，设置总并发 60").click();
  await expect(alt).toHaveCount(0);
  await expect(fixed).toHaveCount(0);
  await expect(page.getByLabel("回放总并发")).toHaveValue("60");
  await expect(page.getByLabel("请求总数")).toHaveAttribute("placeholder", "240");
  await expect(page.locator(".pf-run")).toContainText("3 副本");
  expect(errors).toEqual([]);
});

test("分池推算保留同一总并发，分别试算下限和双倍带宽，改动目标后旧结果失效", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(
    tools +
      "&topology=pd&id=qwen3-8b&tp=2&load.input=128&load.output=16&load.concurrency=7&load.budget=4&pCount=2&dCount=2",
  );
  await button(page, "切换为深色夜间模式").click();
  await button(page, "算子回放").click();
  await button(page, "规模推算").click();
  const fixed = page.getByRole("region", { name: "规模推算结果" });
  const run = button(page, "开始推算");
  await run.click();
  await expect(fixed).toContainText("理论下限");
  await expect(fixed).toContainText("6 / 6 布局 · 0 通过");
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  await button(page, "填入带宽").last().click();
  await expect(fixed).toHaveCount(0);
  await run.click();
  await expect(fixed).toContainText("6 / 6 布局 · 6 通过");
  await expect(fixed).toContainText("1P + 1D");
  await assertNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1440, height: 944 });
  await button(page, "P50").click();
  await expect(fixed).toHaveCount(0);
  await run.click();
  await expect(fixed).toContainText("P50");
  await button(page, "试用此布局").click();
  await expect(fixed).toHaveCount(0);
  await expect(page.getByLabel("回放总并发")).toHaveValue("7");
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("历史请求达标率采用有限样本条件范围，切换口径不修改当前配置", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  const measure = page.getByLabel("副本试算口径");
  const shown = page.locator(".st-replicas");
  await expect(measure).toHaveValue("joint");
  await expect(shown).toContainText("24 张物理卡");
  await expect(shown).toContainText("每版 64 条");
  await expect(shown).toContainText("0.878 至 1.004 QPS");
  await measure.selectOption("nominal");
  await expect(shown).toContainText("20 张物理卡");
  await expect(page.getByLabel("单实例并发")).toHaveValue("8");
  await measure.selectOption("joint");
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  await button(page, "用 6 个历史配置副本试算").click();
  await page.setViewportSize({ width: 1440, height: 944 });
  await expect(page.getByLabel("回放总并发")).toHaveValue("96");
  await expect(shown).toContainText("24 张物理卡");
  expect(errors).toEqual([]);
});

test("候选逐请求对照复用请求、切换共享带宽、变更约束后清空旧结果", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "搜索部署方案").click();
  await button(page, "搜索候选").click();
  await button(page, "同负载回放").click();
  const report = page.getByRole("region", { name: "候选同负载回放" });
  await expect(report).toContainText("32 请求 · 总并发 8");
  const table = report.getByRole("table", { name: "候选逐请求性能对照" });
  const base = table.getByRole("row").filter({ hasText: "当前部署" });
  const selected = table.getByRole("row").filter({ hasText: "2P TP4 EP → 1D TP4 EP" }).first();
  const before = await base.innerText();
  const initial = await selected.innerText();
  await selected.getByRole("button").click();
  await report.getByLabel("共享带宽").selectOption("1");
  await expect(selected).not.toHaveText(initial, { useInnerText: true });
  expect(await base.innerText()).toBe(before);
  await button(page, "查看静态容量").click();
  await expect(report).toHaveCount(0);
  await button(page, "查看回放").click();
  await expect(selected.getByRole("button")).toHaveAttribute("aria-pressed", "true");
  const link = page.getByLabel("统一跨池净带宽");
  await link.fill("0");
  await expect(report).toHaveCount(0);
  await expect(button(page, "同负载回放")).toBeDisabled();
  await link.fill("10");
  await page.getByLabel("请求方式").selectOption("target");
  await button(page, "同负载回放").click();
  await expect(report).toContainText("从计划到达计时");
  await expect(report.getByLabel("共享带宽")).toHaveCount(0);
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  await page.getByLabel("服务总并发下限").fill("16");
  await expect(report).toHaveCount(0);
  await expect(button(page, "同负载回放")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("本地请求轨迹在工作台内共用，端到端 TTFT 一致且不向配置泄露", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto(tools);
  await button(page, "算子回放").click();
  await button(page, "本地轨迹").click();
  const config = page.getByRole("region", { name: "回放设置" });
  const start = button(page, "开始回放");
  const file = config.getByLabel("选择请求轨迹 JSON");
  await expect(start).toBeDisabled();
  async function submit(content: unknown) {
    await file.setInputFiles({
      name: "load.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(content)),
    });
  }
  const jobs = Array.from({ length: 16 }, (_, i) => ({
    arrivalMs: i % 3,
    input: i % 2 ? 500 : 130,
    output: i % 3 ? 12 : 2,
  }));
  await submit([{ ...jobs[0], prompt: "ignored-example" }]);
  await expect(config.getByRole("alert")).toContainText("去除原文");
  await expect(config).not.toContainText("ignored-example");
  await expect(start).toBeDisabled();
  await submit(jobs);
  await expect(config).toContainText("最忙 1 秒 16 条");
  await start.click();
  const header = page.getByRole("region", { name: "模拟结果" });
  await expect(header).toContainText("16 请求");
  await expect(header).toContainText("P95 TTFT · 含等待");
  const first = await header.locator(".pf-headline strong").nth(1).innerText();
  await expect(page.getByRole("region", { name: "模拟请求时序" })).toContainText("tokens");
  await button(page, "搜索部署方案").click();
  await button(page, "搜索候选").click();
  await expect(page.getByLabel("请求方式")).toHaveValue("trace");
  await button(page, "同负载回放").click();
  const report = page.getByRole("region", { name: "候选同负载回放" });
  await expect(report).toContainText("16 请求");
  await expect(report.getByRole("row").filter({ hasText: "当前部署" })).toContainText(first);
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  await page.getByRole("dialog").getByRole("button", { name: "清除轨迹" }).click();
  await expect(report).toHaveCount(0);
  await expect(button(page, "同负载回放")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(header).toHaveCount(0);
  await expect(start).toBeDisabled();
  await assertNoHorizontalOverflow(page);
  await submit(jobs);
  await expect(start).toBeEnabled();
  await page.reload();
  await button(page, "算子回放").click();
  await expect(button(page, "本地轨迹")).toHaveAttribute("aria-pressed", "false");
  expect(errors).toEqual([]);
});

const splitShort =
  tools + "&topology=pd&id=qwen3-8b&tp=2&load.input=1024&load.output=16&load.concurrency=4&load.budget=4";
test("传输曲线逐请求计时，换源清空报告，拒绝外推及无效本地文件", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(splitShort);
  await button(page, "算子回放").click();
  const sel = page.getByRole("combobox", { name: "传输计时" });
  const run = button(page, "开始回放");
  const pools = page.getByRole("region", { name: "分池回放比较" });
  await page.getByLabel("跨池净带宽").fill("0");
  await expect(run).toBeDisabled();
  await sel.selectOption("memfabric-get");
  await run.click();
  await expect(pools).toContainText("插值 16 条。平均交接 10.539 ms");
  await button(page, "2× 带宽").click();
  await expect(pools).toContainText("平均交接 5.27 ms");
  await sel.selectOption("hccl-p2d");
  await expect(pools).toHaveCount(0);
  await run.click();
  await expect(pools).toContainText("平均交接 1.441 ms");
  await page.setViewportSize({ width: 359, height: 844 });
  await sel.selectOption("local");
  await expect(run).toBeDisabled();
  const choose = (points: unknown) =>
    page.getByLabel("传输曲线 JSON", { exact: true }).setInputFiles({
      name: "link.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(points)),
    });
  const point = (mib: number, ms: number) => ({ bytes: mib * 2 ** 20, ms });
  await choose([point(128, 5), point(144, 6)]);
  await run.click();
  await expect(pools).toContainText("命中 16 条，插值 0 条。平均交接 6 ms");
  await assertNoHorizontalOverflow(page);
  await choose([point(128, 1), point(128, 2)]);
  await expect(run).toBeDisabled();
  await expect(pools).toHaveCount(0);
  await expect(page.locator(".pf-run")).toContainText("第 2 点无效");
  await choose([point(16, 1), point(128, 2)]);
  await run.click();
  await expect(page.locator(".pf-run")).toContainText("请求 #1 交接量 144 MiB");
  await expect(pools).toHaveCount(0);
  await sel.selectOption("rate");
  await expect(page.getByLabel("跨池净带宽")).toHaveValue("0");
  await expect(run).toBeDisabled();
  expect(errors).toEqual([]);
});
test("传输曲线用于规模推算和同轮候选对照，避免误用固定带宽", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(splitShort);
  await button(page, "算子回放").click();
  await button(page, "规模推算").click();
  const sel = page.getByRole("combobox", { name: "传输计时" });
  await sel.selectOption("memfabric-get");
  await button(page, "开始推算").click();
  const size = page.getByRole("region", { name: "规模推算结果" });
  await expect(size).toContainText("MemFabric · get 命中 0 条，插值 16 条");
  await expect(button(page, "填入带宽")).toHaveCount(0);
  await button(page, "搜索部署方案").click();
  await button(page, "搜索候选").click();
  const choices = page.locator(".st-trial-controls");
  await choices.getByLabel("传输计时").selectOption("hccl-p2d");
  await button(page, "同负载回放").click();
  const report = page.getByRole("region", { name: "候选同负载回放" });
  await expect(report).toContainText("分池统一采用 HCCL · P → D");
  await expect(report.getByLabel("共享带宽")).toHaveCount(0);
  await expect(report.getByRole("row").filter({ hasText: "当前部署" })).toContainText("125.54");
  await choices.getByLabel("传输计时").selectOption("rate");
  await expect(report).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("混部日志只修正容量对照，保留逐 DP 差异、更换方案即失效", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.setViewportSize({ width: 359, height: 844 });
  await page.goto(
    "/#/tools?view=performance&card=a3-die64g&precision=w8a8_dynamic&kv=auto&nz=1&tp=8&pp=1&dp=2&pcp=1&dcp=1&ep=1&u=0.9&maxLen=67000&batchTokens=4096&maxSeqs=48&cudagraph=FULL_DECODE_ONLY&prefill=512&decodeBatch=16&decodeCtx=4096&version=v0.30.0&load.input=4096&load.output=8&load.first=52000&load.next=135&load.qps=0.25&load.reserve=20&load.budget=4&load.percentile=P95&load.isolated=false&load.concurrency=4&preset=glm-5.2&rev=cf457fa734ab149ffef225f80893eb38c6ff5cdc&graphMax=96",
  );
  await button(page, "算子回放").click();
  const controls = page.getByRole("region", { name: "回放设置" });
  const start = button(page, "开始回放");
  await expect(start).toBeDisabled();
  const agree = controls.getByRole("checkbox", { name: /假设启动成功/ });
  await agree.check();
  const summary = controls.locator(".pf-startup summary");
  await summary.click();
  const raw = controls.getByLabel("用于容量对照的启动日志");
  const secret = "private-log-value-a3";
  const cfg =
    "non-default args: {'api_key':'" + secret + "','compilation_config':{'max_cudagraph_capture_size':96}}";
  const a = "(EngineCore_DP0 pid=71) Maximum concurrency for 67,000 tokens per request: 1.37x";
  await raw.fill(cfg.replace("96", "192") + "\n" + a);
  await button(page, "核对容量").click();
  await expect(controls.getByRole("alert")).toContainText("max_cudagraph_capture_size");
  await expect(start).toBeDisabled();
  await expect(raw).toHaveValue("");
  await raw.fill(cfg + "\n" + a);
  await button(page, "核对容量").click();
  await expect(summary).toContainText("DP0 715–719 块");
  await start.click();
  const main = page.getByRole("region", { name: "模拟结果" });
  await expect(main).toContainText("方案原估算");
  const prior = await main.innerText();
  const table = page.getByRole("region", { name: "混部副本对照" });
  await expect(table).toContainText("仅观测到 DP0");
  await expect(table.getByRole("button", { name: /试用/ })).toHaveCount(0);
  await button(page, "移除日志容量").click();
  await expect(main).toHaveCount(0);
  const logs = [
    cfg,
    "(EngineCore_DP1 pid=73) GPU KV cache size: 91,805 tokens",
    "(EngineCore_DP0 pid=71) GPU KV cache size: 92,061 tokens",
  ];
  await controls
    .getByLabel("读取日志文件")
    .setInputFiles({ name: "test.log", mimeType: "text/plain", buffer: Buffer.from(logs.join("\n")) });
  await expect(summary).toContainText("DP0 719 块 · DP1 717 块");
  await start.click();
  await expect(table).toContainText("DP0 719 块 · DP1 717 块");
  expect(await main.innerText()).toBe(prior);
  await assertNoHorizontalOverflow(page);
  expect(page.url()).not.toContain(secret);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(secret);
  await page.setViewportSize({ width: 1440, height: 944 });
  await button(page, "高级参数").click();
  await page.getByLabel("录图上限（token）").fill("48");
  await page.getByLabel("自定义录图尺寸").fill("1，2,8,16, 48");
  await expect(page.locator(".st-advanced")).toContainText("目标模型预计录图 5 档");
  await expect(page.locator(".st-advanced")).toContainText("MC2 上限为 48 token");
  await button(page, "应用参数").click();
  await expect(table).toHaveCount(0);
  await expect(summary).toContainText("按方案估算");
  await expect(agree).not.toBeChecked();
  expect(errors).toEqual([]);
});

test("历史单副本换算保留逐轮边界与当前总并发，不把总吞吐当成达标速率", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(
    "/#/tools?view=performance&card=a3-die64g&precision=w8a8_dynamic&kv=auto&nz=1&tp=8&pp=1&dp=2&pcp=1&dcp=1&ep=1&u=0.95&maxLen=67000&batchTokens=4096&maxSeqs=48&cudagraph=FULL_DECODE_ONLY&prefill=512&decodeBatch=16&decodeCtx=4096&version=v0.30.0&load.input=4096&load.output=1024&load.first=150000&load.next=200&load.qps=1&load.reserve=20&load.budget=4&load.percentile=P95&load.isolated=false&load.concurrency=64&preset=glm-5.2&rev=cf457fa734ab149ffef225f80893eb38c6ff5cdc",
  );
  const box = page.getByRole("region", { name: "历史单副本换算" });
  const select = box.getByLabel("用于换算的实测配置");
  await select.selectOption("glm52-matrix-4k/64");
  await expect(box).toContainText("32 卡");
  await expect(box).toContainText("40 卡");
  await expect(box).toContainText("总并发 320");
  await expect(box).toContainText("速率未达标");
  await box.getByText("逐轮依据与换算条件").click();
  await expect(box.getByRole("table").locator("tbody tr")).toHaveCount(3);
  await expect(box.getByRole("table")).toContainText("250 – 256 / 256");
  await select.selectOption("glm52-baseline-4k/64");
  await expect(box).toContainText("至少一轮未达标");
  await expect(box).not.toContainText("40 卡");
  await select.selectOption("glm52-matrix-4k/64");
  await page.getByLabel("TTFT 上限").fill("110000");
  await page.getByLabel("TTFT 上限").blur();
  await expect(box).toContainText("分位证据不足");
  await expect(box).not.toContainText("40 卡");
  await box.getByRole("button", { name: "查看相关记录" }).click();
  const filter = page.locator(".pf-library select");
  await filter.last().selectOption("glm52-matrix-4k");
  const detail = page.locator(".pf-report-scale");
  await detail.locator("summary").first().click();
  await expect(detail).toContainText("分位证据不足");
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("逐请求核对联合达标数，保留双输入长度和隐藏明细时的范围", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(
    tools +
      "&load.first=1800&load.next=16.75&load.qps=1.05&load.reserve=20&load.budget=1&load.percentile=P95",
  );
  await button(page, "公开实测").click();
  const filters = page.locator(".pf-library select");
  await filters.first().selectOption("Qwen3.5-4B");
  await filters.last().selectOption("qwen35-4b-vllm-rc2");
  const box = page.locator(".pf-report-scale");
  await box.locator("summary").first().click();
  await expect(box).toContainText("2033–2034");
  await expect(box).toContainText("逐请求达标 QPS");
  await expect(box).toContainText("3 卡");
  await expect(box).toContainText("4 卡");
  await box.getByText("逐轮依据与换算条件").click();
  const rows = box.getByRole("table").locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.last()).toContainText("44 / 48");
  await expect(rows.last()).toContainText("42 – 47");
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("设备步时对照只换算相同布局，逐轮验收保留缺失值与单核偏差", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "公开实测").click();
  const model = page.locator(".pf-library select").first();
  const report = page.locator(".pf-device-steps");
  await model.selectOption("DeepSeek-V4.1-Flash");
  await report.locator("summary").click();
  await expect(report).toContainText("88.22 变为 82.45 ms");
  await expect(report).toContainText("三项误差均在 3% 内");
  const choose = report.locator("select").last();
  await choose.selectOption("185/4/64");
  await expect(report).toContainText("至少一项误差超过");
  await expect(report.getByRole("table", { name: "跨版本性能误差" })).toContainText("+4.2%");
  await expect(report).toContainText("3.81%");
  await expect(report).toContainText("485.77 ms");
  await expect(report).toContainText("5.17% → 1.49%");
  const origin = report.getByRole("combobox", { name: "基线版本" });
  await origin.selectOption("182");
  await choose.selectOption("185/2/64");
  await expect(report).toContainText("488.02 ms");
  await origin.selectOption("185");
  await choose.selectOption("191/4/32");
  await expect(report).toContainText("最佳一轮的平均 TPOT 36 ms");
  await expect(report).toContainText("2.21% → 1.99%");
  await expect(report).not.toContainText("0/0");
  await origin.selectOption("179");
  await report.locator("select").first().selectOption("available");
  await choose.selectOption("185/4/10");
  await expect(report).toContainText("此档沿用旧版服务数据");
  await expect(report).toContainText("无法判断三项是否都通过");
  await expect(report).toContainText("-19.94%");
  await report.getByRole("button", { name: "查看长输入与投机批次对照" }).click();
  await expect(report.getByRole("table", { name: "跨输入长度的预测误差" })).toContainText("+5.64%");
  await expect(report.getByRole("table", { name: "投机批次上限对照" })).toContainText("-24.7%");
  await expect(report).toContainText("0/6 组");
  await model.selectOption("GLM-5.3-Flash");
  await report.locator("summary").click();
  await expect(report.getByRole("table")).toContainText("11.51 μs");
  await expect(report).toContainText("未参与校准");
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  await model.selectOption("Qwen3-4B");
  await expect(report).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("单 rank 执行轨迹按区间计时，切换模型后不沿用上一模型的分解", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "公开实测").click();
  const model = page.locator(".pf-library select").first(),
    trace = page.locator(".pf-forward");
  await model.selectOption("Qwen3-32B");
  await expect(trace).toContainText("252 行通信记录对应 126 个不同区间");
  const cursor = trace.getByRole("slider", { name: "选择层间片段" });
  await cursor.press("End");
  await expect(cursor).toHaveValue("63");
  await trace.getByRole("button", { name: "定位最慢片段" }).click();
  await expect(cursor).toHaveValue("1");
  await trace.getByRole("combobox").selectOption("qwen3-32b_pf_4112tok.csv");
  await trace.locator("summary").click();
  const ledger = trace.getByRole("table", { name: "片段耗时拆分" });
  await expect(ledger).toContainText("21.61%");
  await expect(trace).toContainText("+3.71%");
  await page.setViewportSize({ width: 359, height: 844 });
  await assertNoHorizontalOverflow(page);
  await model.selectOption("GLM-5.1");
  await expect(cursor).toHaveValue("78");
  await expect(trace).toContainText("rejection_random_sample_kernel");
  await expect(trace.locator(".fw-operators")).toContainText("546.14 μs");
  await cursor.press("Home");
  await expect(trace).not.toContainText("rejection_random_sample_kernel");
  await expect(ledger).toHaveCount(0);
  await expect(trace).toContainText("SparseFlashAttention");
  await model.selectOption("DeepSeek-V3");
  await expect(trace).toContainText("60 个片段");
  await model.selectOption("Qwen3-4B");
  await expect(trace).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("投机解码区分配对路径、整轮计数与稳态时延，缺卡数时只显示服务输出", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  await button(page, "公开实测").click();
  const filters = page.locator(".pf-library select");
  const detail = page.locator(".pf-speculation");
  const rows = page.getByRole("table", { name: "投机解码实测对照" }).locator("tbody tr");
  await filters.first().selectOption("GLM-5.3");
  await filters.nth(1).selectOption("glm53-c4-0");
  await detail.locator("summary").click();
  await expect(rows).toHaveCount(2);
  await expect(detail).toContainText("步耗时和 TPOT 变化方向相反");
  await expect(detail).toContainText("3.651");
  await expect(detail).not.toContainText("历史");
  await filters.first().selectOption("DeepSeek-V4.1-Flash");
  await filters.nth(1).selectOption("ds41-pool-0");
  await page.getByLabel("查询并发", { exact: true }).fill("32");
  await detail.locator("summary").click();
  await expect(rows.nth(1)).toContainText("4.673");
  await expect(detail).toContainText("只列整批输出");
  await expect(page.getByRole("table", { name: "并发查询结果" }).locator("tbody td").last()).toHaveText("—");
  await filters.first().selectOption("DeepSeek-V4.1-Flash-1017");
  await filters.nth(1).selectOption("ds41-r91-d1");
  await detail.locator("summary").click();
  await expect(rows).toHaveCount(2);
  await expect(detail).toContainText("不用于反推服务步耗时");
  await assertNoHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test("无日志扫描核对每档，改时延只重算达标数，显式应用后再改当前负载", async ({ page }) => {
  const errors = attachErrorCollector(page);
  await page.goto(tools);
  const panel = page.getByRole("region", { name: "并发扫描结果" });
  const trial = page.getByRole("region", { name: "当前方案模拟" });
  const current = page.getByLabel("单实例并发");
  await button(page, "扫描并发").click();
  await expect(panel).toBeVisible();
  await expect(trial).toContainText("7 档，共 508 条请求");
  await expect(panel).toContainText("32 / 32 请求");
  const chart = panel.getByRole("slider");
  await expect(chart).toHaveAttribute("aria-valuenow", "8");
  await expect(panel.locator(".lc-read").first()).toContainText("69.19");
  await expect(panel).toContainText("并发 16 的合格请求速率最高");
  await button(page, "查看模拟 32 并发").click();
  await expect(chart).toHaveAttribute("aria-valuenow", "32");
  await expect(panel).toContainText("114 / 128 请求");
  await expect(panel).toContainText("时延超限");
  await expect(current).toHaveValue("8");
  await page.getByLabel("TTFT 上限").fill("2000");
  await expect(panel).toContainText("100 / 128 请求");
  await expect(panel).toContainText("并发 4 的合格请求速率最高");
  await chart.press("Home");
  await expect(chart).toHaveAttribute("aria-valuenow", "1");
  const plot = panel.locator(".lc-track").nth(1);
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  await page.mouse.move(box!.x + box!.width * 0.5, box!.y + 20);
  await expect(panel.locator(".lc-caption")).toContainText("/ 32 请求");
  await expect(chart).toHaveAttribute("aria-valuenow", "1");
  await plot.click();
  await expect(chart).toHaveAttribute("aria-valuenow", "8");

  await panel.getByRole("button", { name: "查看并发 4", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 813 });
  await assertNoHorizontalOverflow(page);
  await button(page, "用并发 4 试算").click();
  await expect(current).toHaveValue("4");
  await expect(panel).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 768 });
  await page.getByLabel("输出长度").fill("1");
  await button(page, "扫描并发").click();
  await expect(panel.locator(".lc-line")).toHaveCount(2);
  await expect(panel).toContainText("无 TPOT");
  expect(errors).toEqual([]);
});
