import { expect, test } from "@playwright/test";

test("硬件只加载当前平台，已访问平台切换时复用模型", async ({ page }) => {
  const models: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".glb")) models.push(request.url().split("/").at(-1)!);
  });
  await page.goto("/#/hardware");
  const hardware = page.locator(".experience-frame");
  const hwRoot = hardware.locator(".hw-root");
  await expect(hwRoot).toHaveAttribute("data-platform", "ascend");
  await expect(hardware.locator("#loading")).toBeHidden();
  expect(models.sort()).toEqual(["atlas-800t-a2.glb", "cabinet-42u.glb"]);
  await hardware.getByRole("button", { name: "NVIDIA", exact: true }).click();
  await expect(hwRoot).toHaveAttribute("data-platform", "nvidia");
  await expect(hardware.locator("#loading")).toBeHidden();
  await hardware.getByRole("button", { name: "华为 ASCEND", exact: true }).click();
  await expect(hwRoot).toHaveAttribute("data-platform", "ascend");
  await hardware.getByRole("button", { name: "NVIDIA", exact: true }).click();
  await expect(hwRoot).toHaveAttribute("data-platform", "nvidia");
  expect(models.sort()).toEqual(["atlas-800t-a2.glb", "cabinet-42u.glb", "dgx-h100.glb"]);
});

test("另一平台加载失败可以重试，不必刷新整个页面", async ({ page }) => {
  let attempts = 0;
  await page.route("**/dgx-h100.glb", async (route) => {
    if (++attempts === 1) await route.abort("failed");
    else await route.continue();
  });
  await page.goto("/#/hardware");
  const hardware = page.locator(".experience-frame");
  const hwRoot = hardware.locator(".hw-root");
  await expect(hwRoot).toHaveAttribute("data-platform", "ascend");
  await hardware.getByRole("button", { name: "NVIDIA", exact: true }).click();
  await expect(hardware.locator("#loading b")).toHaveText("模型载入失败");
  await hardware.getByRole("button", { name: "重试加载", exact: true }).click();
  await expect(hwRoot).toHaveAttribute("data-platform", "nvidia");
  await expect(hardware.locator("#loading")).toBeHidden();
  expect(attempts).toBe(2);
});

test("昇腾四款机型按需懒加载，并支持从机柜连续深入到第五层封装晶粒", async ({ page }) => {
  const models: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".glb")) models.push(request.url().split("/").at(-1)!);
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/#/hardware");
  const hardware = page.locator(".experience-frame");
  const hwRoot = hardware.locator(".hw-root");
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "atlas-800t-a2");
  expect(models.sort()).toEqual(["atlas-800t-a2.glb", "cabinet-42u.glb"]);

  // Dock and step-note should not overlap vertically
  const dockBox = await hardware.locator(".dock").boundingBox();
  const noteBox = await hardware.locator(".step-note").boundingBox();
  expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(noteBox!.y);

  // Switch across new Ascend models and verify on-demand loading
  await hardware.locator('[data-model-key="atlas-800i-a3"]').click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "atlas-800i-a3");
  await expect(hardware.locator("#title")).toHaveText("华为 Atlas 800I A3");
  expect(models).toContain("atlas-800i-a3.glb");

  await hardware.locator('[data-model-key="atlas-800-3000"]').click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "atlas-800-3000");
  await expect(hardware.locator("#title")).toHaveText("华为 Atlas 800 (型号 3000)");
  expect(models).toContain("atlas-800-3000.glb");

  await hardware.locator('[data-model-key="ascend-950dt"]').click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "ascend-950dt");
  await expect(hardware.locator("#title")).toHaveText("昇腾 950DT 架构节点");
  expect(models).toContain("ascend-950dt.glb");

  // Enter Level 4 (封装晶粒) and verify 3D pin callouts
  await hardware.locator('[data-level="4"]').click();
  await expect(hwRoot).toHaveAttribute("data-level", "4");
  await expect(hardware.locator("#title")).toContainText("昇腾 950DT 白皮书 UMA 封装示意");
  await expect(hardware.locator("#callouts .callout-tag")).toHaveCount(4);
});

test("NVIDIA 四机型谱系按需加载并支持五层封装晶粒透视与平台记忆", async ({ page }) => {
  const models: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".glb")) models.push(request.url().split("/").at(-1)!);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/hardware?vendor=nvidia");
  const hardware = page.locator(".experience-frame");
  const hwRoot = hardware.locator(".hw-root");
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-platform", "nvidia");
  await expect(hwRoot).toHaveAttribute("data-model", "dgx-h100");
  await expect(hardware.locator("#modelpicker")).toBeVisible();
  await expect(hardware.locator("#modelgrid button")).toHaveCount(4);
  expect(models.sort()).toEqual(["cabinet-42u.glb", "dgx-h100.glb"]);

  await hardware.locator('[data-model-key="dgx-b200"]').click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "dgx-b200");
  await expect(hardware.locator("#title")).toHaveText("NVIDIA DGX B200");
  await expect(hardware.locator('#wikilinks a[href="/#/wiki/tensor-parallel"]')).toBeVisible();
  await hardware.locator('[data-level="1"]').click();
  await expect(hardware.locator("#facts")).toContainText("2 × NVSwitch (NVLink 5)");
  expect(models).toContain("dgx-b200.glb");

  // Flip NVIDIA -> Ascend -> NVIDIA and assert dgx-b200 platform memory is preserved without re-fetching
  const glbRequestsBeforeFlip = models.length;
  await hardware.getByRole("button", { name: "华为 ASCEND", exact: true }).click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-platform", "ascend");
  await expect(hwRoot).toHaveAttribute("data-model", "atlas-800t-a2");
  expect(models).toContain("atlas-800t-a2.glb");

  await hardware.getByRole("button", { name: "NVIDIA", exact: true }).click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-platform", "nvidia");
  await expect(hwRoot).toHaveAttribute("data-model", "dgx-b200");
  await expect(hardware.locator("#title")).toHaveText("NVIDIA DGX B200");
  expect(models.length).toBe(glbRequestsBeforeFlip + 1); // only atlas-800t-a2.glb loaded once; dgx-b200 reused from cache

  await hardware.locator('[data-model-key="gb200-nvl72"]').click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "gb200-nvl72");
  await expect(hardware.locator("#title")).toHaveText("NVIDIA GB200 NVL72 计算托盘");
  expect(models.filter((m) => m === "cabinet-48u.glb")).toHaveLength(1);
  await hardware.locator('button[data-level="0"]').click();
  await expect(hardware.locator("#facts")).toContainText("48U");
  await expect(hardware.locator("#description")).toContainText("9 个 NVLink 交换托盘");
  await expect(hardware.locator("#diagram")).not.toContainText("42U");
  await expect(hardware.locator('#wikilinks a[href="/#/wiki/expert-parallel"]')).toBeVisible();
  await hardware.locator('[data-level="2"]').click();
  await expect(hardware.locator("#facts")).toContainText("CPU/GPU 液冷 · 网卡/存储风冷");
  await expect(hardware.locator("#components")).toContainText("1U 外围辅助风冷风扇排");
  await hardware.locator("#spread").fill("1");
  expect(models).toContain("gb200-nvl72.glb");

  await hardware.locator('[data-model-key="h100-nvl-pcie"]').click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "h100-nvl-pcie");
  await expect(hardware.locator("#status")).toContainText("H100 NVL PCIe");
  expect(models.filter((m) => m === "cabinet-42u.glb")).toHaveLength(1);
  await expect(hardware.locator("#facts")).toContainText("每对 2×94 GB");
  await expect(hardware.locator("#facts")).toContainText("16-pin 12V-2x6 / 12VHPWR");
  await expect(hardware.locator('#wikilinks a[href="/#/wiki/pipeline-parallel"]')).toBeVisible();
  expect(models).toContain("h100-nvl-pcie.glb");

  // Verify all Wiki chip hrefs on the active NVIDIA model use canonical /#/wiki/<slug> format
  const wikiHrefs = await hardware
    .locator("#wikilinks a")
    .evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""));
  expect(wikiHrefs).toEqual([
    "/#/wiki/hardware-devices",
    "/#/wiki/memory-hierarchy-and-data-movement",
    "/#/wiki/cluster-infrastructure-and-storage",
    "/#/wiki/pipeline-parallel",
  ]);

  // Enter Level 4 (封装晶粒) on H100 NVL PCIe and verify 4 callout tags + L4 dataflow teaching bar + real Wiki jump
  await hardware.locator('[data-level="4"]').click();
  await expect(hwRoot).toHaveAttribute("data-level", "4");
  await expect(hardware.locator("#title")).toContainText("H100 NVL PCIe");
  await expect(hardware.locator("#callouts .callout-tag")).toHaveCount(4);
  await expect(hardware.locator("#dieflowbar")).toBeVisible();
  await expect(hardware.locator('#dieflowmodes button[data-flow-mode="off"]')).toHaveClass(/active/);
  await hardware.locator('#dieflowmodes button[data-flow-mode="decode"]').click();
  await expect(hardware.locator('#dieflowmodes button[data-flow-mode="decode"]')).toHaveClass(/active/);
  await expect(hardware.locator("#dieflowbar")).toContainText("空间路径示意 · 非硬件实测 Trace");
  await hardware.locator("#dieflowscrub").fill("100");
  await expect(hardware.locator("#dieflowpct")).toHaveText("100%");
  await expect(hardware.locator("#dieflowplay")).toHaveText("播放");
  await expect(hardware.locator("#dieflowplay")).not.toHaveAttribute("aria-pressed");

  await hardware.locator('#wikilinks a[href="/#/wiki/pipeline-parallel"]').click();
  await expect(page).toHaveURL(/#\/wiki\/pipeline-parallel$/);
  await expect(page.locator("article h1, main h1").first()).toContainText("流水线并行");
});

test("A2 部件特写支持从外侧翻到内侧，换部件和复位都回到外侧", async ({ page }) => {
  await page.goto("/#/hardware?vendor=ascend&model=atlas-800t-a2&level=2");
  const hw = page.locator(".experience-frame .hw-root");
  const parts = hw.locator("#components");
  const inside = hw.getByRole("button", { name: "部件内侧", exact: true });
  await parts.getByText("PCIe Riser 与管理口", { exact: true }).click();
  await expect(hw.locator("#modulelabel")).toHaveText("部件特写");
  await expect(hw.locator("#description")).toContainText("Slot 1 和 Slot 2");
  await expect(inside).toHaveAttribute("aria-pressed", "false");
  await inside.click();
  await expect(inside).toHaveAttribute("aria-pressed", "true");
  await parts.getByText("前置风扇 ×8", { exact: true }).click();
  await expect(inside).toHaveAttribute("aria-pressed", "false");
  await inside.click();
  await hw.locator("#reset").click();
  await expect(inside).toHaveAttribute("aria-pressed", "false");
  await hw.locator("#next").click();
  await expect(hw).toHaveAttribute("data-level", "4");
  await expect(hw.locator("#modulelabel")).toHaveText("NPU 模组");
  await expect(hw.locator("#rearview")).toHaveText("隐藏标注");
});

test("A3 从抽屉进入封装和共用冷板时保持 ACU 归属", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto("/#/hardware?vendor=ascend&model=atlas-800i-a3&level=2");
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw).toHaveAttribute("data-level", "2");
  await expect(hw.locator("#facts")).toContainText("单模组带宽");
  await expect(hw.locator("#diagram")).toContainText("64 槽");
  for (const [drawer, module] of [
    ["A2", "ACU1"],
    ["A1", "ACU3"],
  ]) {
    await hw.locator(`[data-diagram-id="drawer:${drawer}"]`).click();
    await expect(hw.locator("#title")).toContainText(`${drawer} · NPU 抽屉`);
    await hw.locator("#next").click();
    await expect(hw).toHaveAttribute("data-level", "4");
    await expect(hw.locator("#components .active")).toContainText(`${module}（`);
    await hw.locator('[data-diagram-id="level:3"]').click();
    await hw.locator('[data-diagram-id="kind:cooling"]').click();
    await expect(hw.locator("#title")).toHaveText(`${drawer} 抽屉 · LAAC`);
    await hw.locator('button[data-level="2"]').click();
  }
});

test("A2 32 GB 部署叠加方案在规格、图解、晶粒标注及 Decode 阶段保持一致", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 940 });
  const encoded = Buffer.from(
    JSON.stringify({
      v: 1,
      m: "qwen3-8b",
      c: "a2-32g",
      tp: 2,
      pp: 1,
      dp: 1,
      ep: 0,
      r: 2,
      cg: 32,
      u: 0.92,
      w: 7.629,
      kv: 19.762,
      rt: 3.588,
      oom: "fits",
      mn: "Qwen/Qwen3-8B",
      pr: "bf16",
      ml: 8192,
    }),
    "utf8",
  ).toString("base64url");
  await page.goto(`/#/hardware?vendor=ascend&model=atlas-800t-a2&level=2&deploy=${encoded}`);
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw).toHaveAttribute("data-level", "2", { timeout: 40000 });
  const r0 = page.getByTestId("deploy-rank-pill-0");
  const r1 = page.getByTestId("deploy-rank-pill-1");
  if ((await r0.getAttribute("aria-pressed")) !== "true") await r0.click();
  const rankTag = hw.getByRole("button", { name: "R1 · 卡 1", exact: true });
  await expect(rankTag).toHaveAttribute("aria-pressed", "false");
  await rankTag.press("Enter");
  await expect(rankTag).toHaveAttribute("aria-pressed", "true");
  await expect(r1).toHaveAttribute("aria-pressed", "true");
  await hw.locator('button[data-level="3"]').click();
  await expect(hw.locator("#title")).toHaveText("NPU 模组 2");
  await hw.locator('button[data-level="2"]').click();
  await r0.click();
  await hw.locator('button[data-level="4"]').click();
  await expect(hw.locator("#components .active")).toHaveText("NPU 模组 1");
  await hw.locator('button[data-flow-mode="decode"]').click();
  await hw.locator("#dieflowscrub").fill("0");
  for (const id of ["facts", "description", "diagram", "callout-tags", "dieflowstage"]) {
    await expect(hw.locator(`#${id}`)).toContainText("32 GB");
    await expect(hw.locator(`#${id}`)).not.toContainText("64 GB");
  }
  await hw.locator('[data-model-key="atlas-800i-a3"]').click();
  await expect(hw.locator("#callout-tags")).toContainText("128 GB");
  await hw.locator('[data-model-key="atlas-800t-a2"]').click();
  await expect(hw.locator("#callout-tags")).toContainText("32 GB");
});

test("A3 互联标注随窗口布局和旋转视角避开连接器", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/hardware?vendor=ascend&model=atlas-800i-a3&level=4&flow=interconnect");
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw).toHaveAttribute("data-level", "4");
  await expect(hw.locator("#callout-lines circle")).toHaveCount(4);
  await hw.locator("#dieflowscrub").fill("47");
  for (const [width, height] of [
    [1440, 940],
    [851, 886],
    [840, 914],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const button of ["#reset", "#top"]) {
      await hw.locator(button).click();
      await expect
        .poll(() =>
          hw.evaluate((el) => {
            const stage = el.querySelector("#stage")!.getBoundingClientRect();
            const labels = Array.from(el.querySelectorAll(".callout-tag,.hw-top-hud"), (t) =>
              t.getBoundingClientRect(),
            );
            const dots = Array.from(el.querySelectorAll("#callout-lines circle"));
            return dots.filter((dot) => {
              const rect = dot.getBoundingClientRect();
              return (
                rect.left >= stage.left &&
                rect.top >= stage.top &&
                rect.right <= stage.right &&
                rect.bottom <= stage.bottom &&
                labels.every(
                  (t) =>
                    rect.right < t.left || rect.left > t.right || rect.bottom < t.top || rect.top > t.bottom,
                )
              );
            }).length;
          }),
        )
        .toBe(4);
      await expect(hw.locator("#dieflowpct")).toHaveText("47%");
    }
  }
});
