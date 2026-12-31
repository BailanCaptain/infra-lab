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

test("昇腾三代按需加载，950 从 44OU 计算柜连续深入到第五层封装晶粒", async ({ page }) => {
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
  await expect(hardware.locator(".dock:visible")).toHaveCount(1);
  const dockBox = await hardware.getByRole("navigation", { name: "观察层级" }).boundingBox();
  const noteBox = await hardware.locator(".step-note").boundingBox();
  expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(noteBox!.y);

  // Switch across new Ascend models and verify on-demand loading
  await hardware.locator('[data-model-key="atlas-800i-a3"]').click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "atlas-800i-a3");
  await expect(hardware.locator("#title")).toHaveText("华为 Atlas 800I A3");
  expect(models).toContain("atlas-800i-a3.glb");

  await expect(hardware.locator("#modelgrid button b")).toHaveText([
    "Atlas 800T A2",
    "Atlas 800I A3",
    "昇腾 950",
  ]);
  expect(models).not.toContain("atlas-800-3000.glb");

  await hardware.locator('[data-model-key="ascend-950dt"]').click();
  await expect(hardware.locator("#loading")).toBeHidden();
  await expect(hwRoot).toHaveAttribute("data-model", "ascend-950dt");
  await expect(hardware.locator("#title")).toHaveText("Atlas 950 · 计算柜 01");
  await expect(hwRoot).toHaveAttribute("data-pod", "atlas-950");
  await expect(hardware.locator("#formfactor")).toContainText("44OU");
  await expect(hardware.locator("#rack-device option")).toHaveCount(9);
  await hardware.locator("#rack-drill").click();
  await expect(hardware.locator("#title")).toContainText("NPU 计算刀片");
  await hardware.locator("#next").click();
  await expect(hardware.locator("#components")).toContainText("NPU8 · 950DT");
  expect(models).toContain("ascend-950dt.glb");

  // Enter Level 4 (封装晶粒) and verify 3D pin callouts
  await hardware.locator('[data-level="4"]').click();
  await expect(hwRoot).toHaveAttribute("data-level", "4");
  await expect(hardware.locator("#title")).toContainText("昇腾 950DT · UMA 封装");
  await expect(hardware.locator("#callouts .callout-tag")).toHaveCount(4);

  expect(models).not.toContain("ascend-950pr.glb");
  await page.goto("/#/hardware?vendor=ascend&model=ascend-950pr&level=4");
  await expect(hwRoot).toHaveAttribute("data-model", "ascend-950pr");
  await expect(hardware.locator("#title")).toContainText("昇腾 950PR · UMA 封装");
  await expect(hardware.locator("#boundary")).toContainText("机柜和刀片沿用 Atlas 950");
  await expect(hardware.locator("#callouts")).toContainText("高速内存模块 ×8");
  await expect(hardware.locator("#facts")).toContainText("1.6 TB/s");
  expect(models).toContain("ascend-950pr.glb");
  await page.goto("/#/hardware?vendor=ascend&model=atlas-950&rack=11&device=6&level=2");
  await expect(hwRoot).toHaveAttribute("data-model", "atlas-950");
  await expect(hardware.locator('[data-pod-key="atlas-950"]')).toHaveAttribute("aria-pressed", "true");
  await expect(hardware.locator("#drill-cabinet")).toContainText("11");
  await expect(hardware.locator("#title")).toContainText("950DT");
  await hardware.locator('[data-model-key="ascend-950dt"]').click();
  await expect(hwRoot).toHaveAttribute("data-level", "0");
  await hardware.locator('[data-level="4"]').click();
  await expect(hardware.locator("#callouts")).toContainText("高速内存模块 ×4");
  await expect(hardware.locator("#facts")).toContainText("4 TB/s");
  await page.goto("/#/hardware?vendor=ascend&model=atlas-800-3000&level=1");
  await expect(hwRoot).toHaveAttribute("data-model", "atlas-800-3000");
  await expect(hardware.locator("#title")).toHaveText("华为 Atlas 800 (型号 3000)");
  expect(models).toContain("atlas-800-3000.glb");
  await expect(hardware.locator("#modelgrid button")).toHaveCount(3);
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
  await expect(hw.locator("#rearview")).toBeHidden();
  await hw.locator("#hud-face-btn").click();
  await expect(hw.locator("#callouts")).toBeHidden();
  await hw.locator("#hud-face-btn").click();
  await expect(hw.locator("#callouts")).toBeVisible();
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
    [1280, 800],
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

for (const [key, label, size, last] of [
  ["atlas-800i-a3-384", "LingQu 630 V1", "42U", 14],
  ["atlas-900-a3", "LingQu 630 V1", "47U", 14],
  ["atlas-950", "LingQu 550L Box", "44OU", 4],
] as const) {
  test(`${key} 整排点选总线柜，末柜末台抽出、翻面、拆解与复位`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/#/hardware?vendor=ascend&model=${key}&level=0`);
    const hw = page.locator(".hw-root");
    const click = (id: string) => hw.locator(`#${id}`).click();
    if (key === "atlas-800i-a3-384") {
      await hw.locator("#pod-node").selectOption({ label: "48" });
      await hw.locator("#pod-plane").selectOption({ label: "7" });
      await expect(hw.locator("#pod-node")).toHaveValue("47");
      await expect(hw.locator("#pod-plane")).toHaveValue("6");
    }
    await click("pod-front");
    const stage = (await hw.locator("#stage").boundingBox())!;
    const hit = (x: number, y: number) =>
      page.mouse.click(stage.x + stage.width * x, stage.y + stage.height * y);
    await hit(0.47, 0.55);
    await expect(hw).toHaveAttribute("data-rack-view", "fabric");
    await expect(hw.locator("#formfactor")).toContainText(size);
    if (key === "atlas-800i-a3-384") {
      await expect(hw.locator("#diagram")).toContainText("384 颗昇腾 910C");
    }
    await expect(hw.locator("#rack-device option")).toHaveCount(last + 1);
    await hw.locator('[data-rack-view="compute"]').click();
    await expect(hw).toHaveAttribute("data-rack-view", "compute");
    await hw.locator('[data-rack-view="fabric"]').click();
    await hw.locator("#rack-index").selectOption("4");
    await hw.locator("#rack-device").selectOption(String(last - 1));
    await click("rearview");
    await expect(hw.locator("#rack-device")).toHaveValue(String(last - 1));
    await click("rack-drill");
    await expect(hw.locator("#title")).toContainText(label);
    await expect(hw.locator("#drill-device")).toContainText(`设备 ${last}`);
    await expect(hw.locator("#facts")).toContainText(last === 4 ? "128 口" : "48 × 400G");
    await expect(hw.locator('[data-level="4"]')).toBeHidden();
    await click("rearview");
    await expect(hw.locator("#local-pins .local-pin:visible").first()).toBeVisible();
    await click("next");
    await expect(hw.locator("#title")).toContainText("内部结构");
    for (const ratio of ["0", "0.25", "1", "0.65"]) {
      await hw.locator("#spread").fill(ratio);
      await expect(hw.locator("#amount")).toHaveText(`${Number(ratio) * 100}%`);
    }
    await expect(hw.locator("#components button")).toHaveCount(8);
    await click("next");
    const pins = hw.locator("#local-pins .local-pin:visible");
    await expect(pins).toHaveCount(2);
    for (const [i, id] of ["A", "B"].entries()) {
      await expect(pins.nth(i)).toContainText(
        last === 4 ? `芯片 ${id} · 51.2 Tbit/s` : `芯片 ${id} · 48 路 200G`,
      );
      await expect(pins.nth(i)).toContainText(last === 4 ? "128 × 800G OSFP-RHS" : "48 × 400G QSFP-DD");
    }
    await expect(hw.locator("#local-pins circle:visible")).toHaveCount(2);
    await click("previous");
    await hw.locator("#components button").filter({ hasText: /光口/ }).click();
    await expect(hw.locator("#title")).toContainText(last === 4 ? "OSFP-RHS" : "QSFP-DD");
    await expect(hw.locator("#boundary")).toContainText("教学示意");
    await click("next");
    await click("previous");
    await click("previous");
    await expect(hw.locator("#rack-index")).toHaveValue("4");
    await expect(hw.locator("#rack-device")).toHaveValue(String(last - 1));
    await click("pod-front");
    // The same screen position can be a 1U cable guide on either A3 rack.
    // Click the 3D face under the actual last switch's projected anchor.
    const pin = hw.locator("#local-pins circle:visible").first();
    await expect(pin).toBeVisible();
    const dot = (await pin.boundingBox())!;
    await page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
    await expect(hw).toHaveAttribute("data-level", "1");
    await expect(hw.locator("#drill-device")).toContainText(`设备 ${last}`);
    await click("drill-row");
    await expect(hw.locator("#scale-row-btn")).toHaveClass(/active/);
    await expect(hw.locator("#next")).not.toContainText("NaN");
    if (key === "atlas-800i-a3-384") {
      await expect(hw.locator("#pod-node")).toHaveValue("47");
      await expect(hw.locator("#pod-plane")).toHaveValue("6");
    }
    expect(errors).toEqual([]);
  });
}

for (const [id, memory] of [
  ["950dt-128g", 4],
  ["950pr-128g", 8],
] as const) {
  test(`${id} 的八个 Rank 落在 1OU 刀片上，选末位进入相应封装`, async ({ page }) => {
    const encoded = Buffer.from(
      JSON.stringify({
        v: 1,
        m: "qwen3-8b",
        c: id,
        tp: 8,
        pp: 1,
        dp: 1,
        ep: 0,
        r: 8,
        cg: memory === 4 ? 144 : 119.21,
        u: 0.92,
        w: 7.629,
        kv: 19.762,
        rt: 3.588,
        oom: "fits",
      }),
    ).toString("base64url");
    await page.goto(`/#/hardware?vendor=ascend&model=ascend-950dt&level=2&deploy=${encoded}`);
    const hw = page.locator(".hw-root");
    await expect(hw.locator(".deploy-rank-tag")).toHaveCount(8);
    await expect(hw.locator("#formfactor")).toContainText("1 OU");
    await expect(hw.locator("#components")).toContainText("2P 组 4");
    await hw.locator('.deploy-rank-tag[data-rank="7"]').click();
    await hw.locator('[data-level="4"]').click();
    await expect(hw.locator("#title")).toContainText("NPU8");
    await expect(hw.locator("#callouts")).toContainText(`高速内存模块 ×${memory}`);
    for (const flow of ["decode", "l2", "interconnect"]) {
      await hw.locator(`[data-flow-mode="${flow}"]`).click();
      await hw.locator("#dieflowscrub").fill("100");
      await expect(hw.locator("#dieflowpct")).toHaveText("100%");
    }
    await hw.locator('[data-level="0"]').click();
    await expect(hw.locator("#formfactor")).toContainText("44OU");
    await expect(hw.locator("#deploy-labels")).toBeHidden();
    await expect(hw.locator(".deploy-rank-tag")).toHaveCount(0);
    if (memory === 8) await expect(hw.locator("#description")).toContainText("950PR");
    await hw.getByTestId("deploy-rank-pill-3").click();
    await expect(hw.locator(".deploy-rank-tag")).toHaveCount(8);
    await hw.locator('[data-level="4"]').click();
    await expect(hw.locator("#title")).toContainText("NPU4");
  });
}

test("950 集群的第二个节点回到对应 44OU 槽位，从柜内再选 Rank 能直达封装", async ({ page }) => {
  const encoded = Buffer.from(
    JSON.stringify({
      v: 1,
      m: "qwen3-32b",
      c: "950dt-128g",
      tp: 8,
      pp: 1,
      dp: 2,
      ep: 0,
      r: 16,
      cg: 144,
      u: 0.92,
      w: 7.629,
      kv: 19.762,
      rt: 3.588,
      oom: "fits",
    }),
  ).toString("base64url");
  await page.goto(`/#/hardware?vendor=ascend&model=ascend-950dt&level=cluster&deploy=${encoded}`);
  const hw = page.locator(".hw-root");
  await expect(hw.locator("#cabinetlabel")).toContainText("44OU");
  await expect(hw.locator("#facts")).toContainText("1OU");
  await expect(hw.locator("#diagram")).toContainText("1OU · 8 颗 950DT");
  await hw.getByTestId("deploy-node-pill-1").click();
  await expect(hw.locator(".deploy-rank-tag")).toHaveCount(8);
  await expect(hw.getByTestId("deploy-roce-exit-0")).toContainText("Phoenix");
  await hw.locator('[data-level="0"]').click();
  await expect(hw.locator("#rack-device")).toHaveValue("1");
  await hw.getByTestId("deploy-rank-pill-15").click();
  await hw.locator('[data-level="4"]').click();
  await expect(hw.locator("#title")).toContainText("NPU8");
});

test("交换设备抽出动画结束时无需移动镜头就能看见标注", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const hw = page.locator(".hw-root");
  for (const model of ["atlas-900-a3", "atlas-950"]) {
    await page.goto(`/#/hardware?vendor=ascend&model=${model}&rackView=fabric&rack=2&device=2&level=0`);
    await expect(hw).toHaveAttribute("data-pod", model);
    await hw.locator("#rack-drill").click();
    await expect(hw).toHaveAttribute("data-level", "1");
    await page.waitForFunction(() => {
      const viewer = (window as Window & { __viewer?: { animationActive: boolean } }).__viewer;
      return viewer?.animationActive === false;
    });
    await expect(hw.locator("#local-pins .local-pin:visible").first()).toBeVisible();
  }
});

test("800I A3 交换机深链跨 A2 重放后恢复 10U 主机，跨产品退出文案不带旧型号", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const link = "/#/hardware?vendor=ascend&model=atlas-800i-a3-384&rack=1&rackView=fabric&level=1";
  const hw = page.locator(".hw-root");
  await page.goto(link);
  await expect(hw.locator("#title")).toContainText("LingQu 630 V1");
  await hw.locator('[data-model-key="atlas-800t-a2"]').click();
  await expect(hw).toHaveAttribute("data-model", "atlas-800t-a2");
  await page.goto(link);
  await expect(hw.locator("#title")).toContainText("LingQu 630 V1");
  await hw.locator("#drill-row").click();
  await hw.locator('[data-level="1"]').click();
  await expect(hw.locator("#status")).toContainText("ACU1");
  await hw.locator("#next").click();
  await expect(hw.locator("#components")).toContainText("K · CPU 抽屉");
  await expect(hw.locator("#components")).toContainText("A1 抽屉 · LAAC");
  await hw.locator('[data-pod-key="atlas-950"]').click();
  await expect(hw.locator("#pod-exit")).toHaveText("返回单机拆解视图");
});

test("950 单机深链钳制 CPU 层级，保留计算柜模组和 PR 往返互联柜的芯片身份", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const hw = page.locator(".hw-root");
  const base = "/#/hardware?vendor=ascend&model=ascend-950";
  await page.goto(`${base}dt&blade=cpu&level=4&processor=1&flow=decode`);
  await expect(hw.locator("#title")).toContainText("CPU1 · 鲲鹏 950");
  await expect(hw).toHaveAttribute("data-level", "3");
  await expect(hw.locator('[data-level="4"]')).toBeDisabled();
  await expect(page).toHaveURL(/blade=cpu&level=3&processor=1$/);
  await page.goto(`${base}dt&level=0&rack=2&device=3&module=8`);
  await hw.locator("#rack-drill").click();
  await expect(hw).toHaveAttribute("data-module", "8");
  await expect(hw.locator("#drill-cabinet")).toHaveText("计算柜 02");
  await expect(hw.locator("#drill-device")).toContainText("逻辑节点 3");
  await page.goto(`${base}pr&level=4&rack=3&device=4&module=7`);
  await expect(hw.locator("#title")).toContainText("NPU7 · 昇腾 950PR");
  await hw.locator("#scale-row-btn").click();
  await hw.locator("#previous").click();
  await expect(hw).toHaveAttribute("data-rack-view", "fabric");
  await hw.locator("#rack-drill").click();
  await expect(hw.locator("#title")).toContainText("LingQu 550L Box");
  await hw.locator("#drill-row").click();
  await expect(hw.locator("#next")).toHaveText("查看计算柜 03 →");
  await hw.locator('[data-level="4"]').click();
  await expect(hw.locator("#title")).toContainText("NPU7 · 昇腾 950PR");
  await expect(hw.locator("#callouts")).toContainText("高速内存模块 ×8");
  await expect(page).toHaveURL(/model=ascend-950pr/);
});

test("950 TP16 冷启动和同层重放按 Rank 定位，手选模组与柜位反向同步部署", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const encoded = Buffer.from(
    JSON.stringify({
      v: 1,
      m: "qwen3-32b",
      c: "950dt-128g",
      tp: 16,
      pp: 1,
      dp: 1,
      ep: 0,
      r: 16,
      cg: 144,
      u: 0.92,
      w: 7.629,
      kv: 19.762,
      rt: 3.588,
      oom: "fits",
    }),
  ).toString("base64url");
  const open = (level: number, rank: number) =>
    page.goto(`/#/hardware?vendor=ascend&model=ascend-950dt&level=${level}&deploy=${encoded}&rank=${rank}`);
  const hw = page.locator(".hw-root");
  await open(4, 7);
  await expect(hw.locator("#title")).toContainText("NPU8 · 昇腾 950DT");
  await open(4, 1);
  await expect(hw.locator("#title")).toContainText("NPU2 · 昇腾 950DT");
  await open(3, 15);
  await expect(hw.locator("#status")).toContainText("逻辑节点 2 · NPU8");
  await open(3, 10);
  await expect(hw.locator("#status")).toContainText("逻辑节点 2 · NPU3");
  await hw.locator("#components").getByText("NPU1 · 950DT", { exact: true }).click();
  await expect(page).toHaveURL(/&rank=8(&|$)/);
  await expect(hw.getByTestId("deploy-rank-pill-8")).toHaveAttribute("aria-pressed", "true");
  // Replay the exact pre-click URL, including its original lack of an explicit node.
  await open(3, 10);
  await expect(hw.locator("#status")).toContainText("逻辑节点 2 · NPU3");
  await open(3, 8);
  await expect(hw.locator("#status")).toContainText("逻辑节点 2 · NPU1");
  await hw.locator('[data-level="0"]').click();
  await expect(hw.locator("#rack-device")).toHaveValue("1");
  await hw.locator("#rack-device").selectOption("0");
  await expect(hw.locator("#stepnote")).toContainText("NPU 18 OU");
  await expect(hw.locator("#deploy-panel-summary")).toContainText("Node #0 · R0–R7");
  await expect(hw.getByTestId("deploy-rank-pill-8")).toHaveCount(0);
  await hw.locator('[data-level="2"]').click();
  await expect(hw.locator('.deploy-rank-tag[data-rank="0"]')).toBeVisible();
  for (const [device, blade] of [
    ["1", "cpu"],
    ["5", "npu"],
  ]) {
    await hw.locator('[data-level="0"]').click();
    await hw.locator("#rack-device").selectOption(device);
    await hw.locator("#rack-blade").selectOption(blade);
    await expect(hw.locator("#deploy-banner")).toContainText("当前未选中部署刀片");
    await expect(hw.getByTestId("deploy-rank-selector")).toHaveCount(0);
    await hw.locator('[data-level="2"]').click();
    await expect(hw).toHaveAttribute("data-blade", blade);
    await expect(hw.locator(".deploy-rank-tag")).toHaveCount(0);
    await expect(hw.locator("#deploy-panel-summary")).not.toContainText("Node #");
    await expect(page).not.toHaveURL(/[?&]rank=/);
  }
  await hw.getByTestId("deploy-node-pill-1").click();
  await expect(hw.locator("#formfactor")).toContainText("19 OU");
  await expect(hw.locator('.deploy-rank-tag[data-rank="8"]')).toBeVisible();
  await hw.locator('[data-level="0"]').click();
  await hw.locator("#pod-front").click();
  const io = hw.locator("#local-pins circle:visible").nth(2);
  await expect(io).toBeVisible();
  const dot = (await io.boundingBox())!;
  await page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await expect(hw.locator("#rack-blade")).toHaveValue("io");
  await expect(hw.getByTestId("deploy-rank-selector")).toHaveCount(0);
  await hw.locator("#rack-blade").selectOption("cpu");
  await expect(page).not.toHaveURL(/[?&]node=/);
  await hw.locator("#rack-blade").selectOption("npu");
  await expect(page).toHaveURL(/[?&]node=1(&|$)/);
  await hw.locator("#rack-blade").selectOption("cpu");
  await expect(hw.locator("#previous")).toHaveText("返回部署");
  await hw.locator("#previous").click();
  await expect(hw).toHaveAttribute("data-blade", "npu");
  await expect(hw.locator("#formfactor")).toContainText("19 OU");
  await expect(hw.locator('.deploy-rank-tag[data-rank="8"]')).toBeVisible();
});

test("旧 950PR 部署链接只加载 PR 模型，八块内存与读取动画保持一致", async ({ page }) => {
  const files: string[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith(".glb")) files.push(req.url().split("/").at(-1)!);
  });
  const encoded = Buffer.from(
    JSON.stringify({
      v: 1,
      m: "qwen3-8b",
      c: "950pr-128g",
      tp: 2,
      pp: 1,
      dp: 1,
      ep: 0,
      r: 2,
      cg: 119.21,
      u: 0.92,
      w: 7.629,
      kv: 19.762,
      rt: 3.588,
      oom: "fits",
    }),
  ).toString("base64url");
  await page.goto(`/#/hardware?vendor=ascend&model=ascend-950dt&level=2&deploy=${encoded}`);
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw).toHaveAttribute("data-model", "ascend-950pr");
  await expect(hw.locator("#loading")).toBeHidden();
  expect(files).toContain("ascend-950pr.glb");
  expect(files).not.toContain("ascend-950dt.glb");
  await hw.locator('button[data-level="4"]').click();
  await hw.locator('button[data-flow-mode="decode"]').click();
  await hw.locator("#dieflowscrub").fill("16");
  await expect(hw.locator("#dieflowstage")).toContainText("8 个高速内存模块（128 GB）");
  await expect(hw.locator("#callout-tags")).toContainText("1.6 TB/s");
  await expect(hw.locator("#boundary")).not.toContainText("950DT");
});

test("从任意昇腾单机直接选整柜产品，计算柜和互联柜可各自放大", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/hardware?vendor=ascend&model=ascend-950pr&level=2");
  const hw = page.locator(".experience-frame .hw-root");
  const picker = hw.locator("#modelpicker #pod-picker");
  await expect(hw.locator("#loading")).toBeHidden();
  await expect(picker).toBeInViewport({ ratio: 1 });
  await expect(picker.locator("[data-pod-key]")).toHaveCount(3);
  await picker.locator('[data-pod-key="atlas-950"]').click();
  await expect(hw).toHaveAttribute("data-pod", "atlas-950");
  await expect(hw.locator("#modelgrid [aria-pressed=true]")).toHaveCount(0);
  await expect(hw.locator("#title")).toHaveText("Atlas 950 SuperPoD");
  await expect(hw.locator(".dock:visible")).toHaveCount(1);
  await expect(hw.getByRole("navigation", { name: "观察层级" })).toBeVisible();
  await expect(hw.getByRole("navigation", { name: "超节点机柜角色切换" })).toBeHidden();
  await expect(hw.locator("#level-dock")).toBeVisible();
  await expect(hw.locator("#scale-row-btn")).toHaveClass(/active/);
  await expect(hw.locator("#formfactor")).toHaveText("1,024 卡 · 20 柜");
  await expect(hw.locator("#facts")).toContainText("昇腾 950DT");
  await expect(hw.locator("#facts")).not.toContainText("950PR");
  await expect(hw.locator(".pod-crown:visible")).toHaveText(["计算柜 × 8", "灵衢互联柜 × 4", "计算柜 × 8"]);
  await expect(hw.locator("#source")).toHaveAttribute("href", /hiascend\.com\/hardware\/cluster/);
  await hw.locator("#pod-front").click();
  // Raycast the central four cabinets, then a cabinet in the left wing.
  const rect = (await hw.locator("#stage").boundingBox())!;
  const clickRack = (fraction: number) =>
    page.mouse.click(rect.x + rect.width * fraction, rect.y + rect.height * 0.55);
  await clickRack(0.47);
  await expect(hw).toHaveAttribute("data-rack-view", "fabric");
  await expect(hw.locator("#facts")).toContainText("512 个");
  await hw.locator("#pod-exit").click();
  await clickRack(0.23);
  await expect(hw).toHaveAttribute("data-rack-view", "compute");
  await expect(hw.locator("#local-pins")).toContainText("NPU 计算刀片 × 8");
  await hw.locator("#rack-device").selectOption({ label: "逻辑节点 5" });
  await expect(hw.locator("#stepnote")).toHaveText("CPU 28 OU · NPU 23 OU · 共享 IO 27 OU");
  await expect(hw.locator(".local-pin:visible")).toHaveCount(3);
  await expect(hw.locator("#local-pins")).toContainText("供 4 个节点共用");
  await hw.locator("#rack-device").selectOption({ label: "逻辑节点 4" });
  await expect(hw.locator("#stepnote")).toHaveText("CPU 17 OU · NPU 21 OU · 共享 IO 13 OU");
  await hw.locator("#rearview").click();
  await expect(hw.locator("#rack-device")).toHaveValue("-1");
  await expect(hw.locator(".local-pin:visible").filter({ hasText: "灵衢互联刀片 × 4" })).toHaveCount(1);
  await picker.locator('[data-pod-key="atlas-900-a3"]').click();
  await expect(hw.locator("#formfactor")).toHaveText("384 卡 · 16 柜");
  await expect(hw.locator("#source")).toHaveAttribute("href", /c6e81925d3cf4673a44a687d03a0d6d7/);
  await expect(hw.locator("#facts")).toContainText("12 × 47U");
  await hw.locator("#next").click();
  await expect(hw.locator("#facts")).toContainText("4 × 8U");
  await hw.locator("#rack-device").selectOption({ label: "计算节点 4" });
  await expect(hw.locator("#stepnote")).toHaveText("33–40 U");
  await hw.locator("#rearview").click();
  await expect(hw.locator(".local-pin:visible").filter({ hasText: "参数面 · PIC8" })).toContainText(
    "8 个光口",
  );
  await expect(hw.locator(".local-pin:visible").filter({ hasText: "灵衢 · PIC1–7" })).toContainText("7 × 8");
  await hw.locator('[data-rack-view="fabric"]').click();
  await expect(hw.locator("#facts")).toContainText("14 × 2U");
  await expect(hw.locator(".local-pin:visible").filter({ hasText: "GE 交换机" })).toContainText("3U · 可选");
  await expect(hw.locator("#rack-device option")).toHaveCount(15);
  await expect(hw.locator("#rack-device")).toHaveValue("-1");
  await hw.locator('[data-model-key="atlas-800t-a2"]').click();
  await expect(hw.locator("#pod-controls")).toBeHidden();
  await expect(hw.locator("#rack-scope")).toBeHidden();
  await expect(hw.getByRole("navigation", { name: "观察层级" })).toBeVisible();
  await expect(hw.locator("#title")).toContainText("800T A2");
});

test("整柜直达链接独立加载，浏览器后退还原型号，不下载其他机型 GLB", async ({ page }) => {
  const glbs: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".glb")) glbs.push(request.url());
  });
  await page.goto("/#/hardware?vendor=ascend&model=atlas-900-a3&level=0");
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw).toHaveAttribute("data-pod", "atlas-900-a3");
  await hw.locator('[data-pod-key="atlas-950"]').click();
  await expect(page).toHaveURL(/model=atlas-950/);
  await expect(hw).toHaveAttribute("data-pod", "atlas-950");
  await page.goBack();
  await expect(hw).toHaveAttribute("data-pod", "atlas-900-a3");
  expect(glbs).toEqual([]);
  await hw.locator("#pod-toggle").click();
  await expect(hw).toHaveAttribute("data-pod", "atlas-800i-a3");
  await expect(hw.locator("#pod-controls")).toBeVisible();
  expect(glbs.some((url) => url.endsWith("/atlas-800i-a3.glb"))).toBeTruthy();
});

test("A3 机柜内按需查看 384 组网，返回单柜并钻入单机，切换机型清理选择", async ({ page }) => {
  await page.goto("/#/hardware?model=atlas-800i-a3&level=0");
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw.locator("#loading")).toBeHidden();
  await expect(hw.locator("#door")).toBeVisible();
  await hw.locator("#pod-toggle").click();
  await expect(hw.locator("#door")).toBeHidden();
  await expect(hw.locator("#title")).toContainText("800I A3 超节点");
  await expect(hw.locator("#pod-node option")).toHaveCount(48);
  await expect(hw.locator("#pod-plane option")).toHaveCount(7);
  await hw.locator("#pod-node").selectOption({ label: "48" });
  await hw.locator("#pod-plane").selectOption({ label: "7" });
  await expect(hw.locator("#next")).toContainText("第 48 台");
  await expect(hw.locator("#description")).toContainText("第 7 个平面");
  await expect(hw.locator("#source")).toHaveAttribute("href", /5f99170196404c5f90a7d0638c613652/);
  await hw.locator("#next").click();
  await expect(hw).toHaveAttribute("data-level", "1");
  await expect(hw.locator("#formfactor")).toContainText("第 48 台");
  await expect(hw.locator("#previous")).toHaveText("返回超节点");
  await hw.locator("#previous").click();
  await expect(hw.locator("#pod-controls")).toBeVisible();
  await expect(hw.locator("#pod-node option:checked")).toHaveText("48");
  await expect(hw.locator("#pod-plane option:checked")).toHaveText("7");
  await hw.locator("#previous").click();
  await expect(hw.locator("#pod-controls")).toBeHidden();
  await expect(hw.locator("#door")).toBeVisible();
  await hw.locator('[data-diagram-id="scope"]').click();
  await hw.locator("#next").click();
  await expect(hw).toHaveAttribute("data-level", "1");
  await expect(hw.locator("#pod-controls")).toBeHidden();
  await hw.locator('[data-level="0"]').click();
  await hw.locator("#pod-toggle").click();
  await hw.locator('[data-model-key="atlas-800t-a2"]').click();
  await expect(hw).toHaveAttribute("data-model", "atlas-800t-a2");
  await expect(hw.locator("#pod-toggle")).toBeVisible();
  await expect(hw.locator("#pod-toggle")).toHaveAttribute("aria-pressed", "false");
  await expect(hw.locator("#pod-controls")).toBeHidden();
  await expect(hw.locator("#door")).toBeVisible();
});

test("A3 共用冷板只移动选中一对，允许切换冷板与下层模组并保留封装身份", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/hardware?model=atlas-800i-a3&level=2");
  const hw = page.locator(".experience-frame .hw-root");
  await hw.locator("#components").getByText("A1 · ACU8（下）", { exact: true }).click();
  await hw.locator("#presets").getByRole("button", { name: "共用冷板" }).click();
  const selector = hw.locator("#local-switch");
  await expect(selector.locator('[aria-pressed="true"]')).toHaveText("ACU7 / 8");
  await expect(hw.locator("#description")).toContainText("ACU8（槽 4）在下");
  await selector.getByText("ACU3 / 4", { exact: true }).click();
  await hw.locator("#spread").fill("0");
  await expect(hw.locator("#amount")).toHaveText("0%");
  await hw.locator("#spread").fill("1");
  await expect(hw.locator("#amount")).toHaveText("100%");
  await selector.getByText("仅冷板", { exact: true }).click();
  await expect(hw.locator("#transport")).toBeHidden();
  await hw.locator('[data-diagram-id="pair:1"]').click();
  await expect(hw.locator("#transport")).toBeVisible();
  await hw.locator('[data-diagram-id="member:1"]').click();
  await expect(hw.locator("#title")).toHaveText("A1 · ACU8（下）");
  await hw.locator('[data-diagram-id="kind:cooling"]').click();
  await hw.locator("#next").click();
  await expect(hw).toHaveAttribute("data-level", "4");
  await expect(hw.locator("#components .active")).toContainText("ACU8");
  await expect(selector).toBeHidden();
});

for (const dt of [false, true]) {
  const key = dt ? "atlas-950" : "atlas-900-a3";
  test(`${key} 从末柜拆到指定芯片，返回时还原设备与模组`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    const glbs: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (r.url().endsWith(".glb")) glbs.push(r.url().split("/").pop()!);
    });
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/#/hardware?vendor=ascend&model=${key}&level=0`);
    const hw = page.locator(".experience-frame .hw-root");
    const click = (id: string) => hw.locator(`#${id}`).click();
    const number = dt ? "16" : "12";
    const device = dt ? "逻辑节点 5" : "计算节点 4";
    await expect(hw).toHaveAttribute("data-pod", key);
    await click("next");
    await hw.locator("#rack-index").selectOption(number);
    await hw.locator("#rack-device").selectOption({ label: device });
    await expect(hw.locator("#stepnote")).toContainText(dt ? "NPU 23 OU" : "33–40 U");
    expect(glbs).toEqual([]);
    await click("rack-drill");
    await expect(hw.locator("#drill-path")).toBeVisible({ timeout: 30_000 });
    await expect(hw).toHaveAttribute("data-model", key);
    await expect(hw).toHaveAttribute("data-level", "1");
    await expect(hw.locator("#drill-cabinet")).toHaveText(`计算柜 ${number}`);
    await expect(hw.locator("#drill-device")).toHaveText(dt ? "逻辑节点 5 · 23 OU" : "节点 4 · 33–40 U");
    await expect(hw.locator("#drill-module option")).toHaveCount(8);
    await expect(hw.locator("#source")).toHaveAttribute("href", dt ? /20260918-2/ : /c6e81925d3cf/);
    await expect(hw.locator("#source-alt")).toHaveAttribute(
      "href",
      dt ? /Atlas-950-SuperPoD/ : /atlas-900-a3-superpod/,
    );
    await expect(hw.locator("#download")).not.toHaveAttribute("href", /glb/);
    await expect(hw.locator("#description")).toContainText(dt ? "28 OU" : "六对供回水口");
    expect(glbs).toEqual([dt ? "ascend-950dt.glb" : "atlas-800i-a3.glb"]);
    await click("rearview");
    await click("next");
    await expect(hw).toHaveAttribute("data-level", "2");
    await expect(hw.locator(".local-pin:visible")).toHaveCount(dt ? 4 : 3);
    await expect(hw.locator("#local-pins")).toContainText(dt ? "NPU7 / NPU8" : "ACU 3 / 4 / 7 / 8");
    await hw.locator("#drill-module").selectOption("8");
    await expect(hw).toHaveAttribute("data-level", "3");
    await expect(hw.locator("#formfactor")).toContainText(dt ? "NPU8 · Slot ID 7" : "A1 · ACU8 · 槽 4");
    await hw.locator("#presets").getByRole("button", { name: "共用冷板" }).click();
    await expect(hw.locator("#local-pins")).toContainText(dt ? "NPU8" : "ACU8");
    await expect(hw).toHaveAttribute("data-module", "8");
    await click("next");
    if (dt) {
      await expect(hw).toHaveAttribute("data-level", "3");
      await click("next");
    }
    await expect(hw).toHaveAttribute("data-level", "4");
    await expect(hw.locator("#title")).toContainText(dt ? "NPU8 · 昇腾 950DT" : "ACU8 · 昇腾 910");
    await expect(hw.locator("#facts")).toContainText(dt ? "96 GB" : "逻辑 ID 14、15");
    await expect(hw.locator("#callout-tags")).toContainText(dt ? "96 GB" : "128 GB");
    await hw.locator('button[data-flow-mode="decode"]').click();
    await expect(hw.locator("#dieflowstage")).toBeVisible();
    for (const id of ["facts", "description", "callout-tags", "dieflowstage", "diagram"]) {
      await expect(hw.locator(`#${id}`)).not.toContainText(
        dt ? /144 GB|950PR|4U |参考载体/ : /LAAC|10U |800I/,
      );
    }
    for (const level of ["3", "2", "1", "0"]) {
      await click("previous");
      await expect(hw).toHaveAttribute("data-level", level);
    }
    await expect(hw.locator("#rack-index")).toHaveValue(number);
    await expect(hw.locator("#rack-device option:checked")).toHaveText(device);
    await click("next");
    await expect(hw.locator("#drill-module")).toHaveValue("8");
    await click("drill-row");
    await expect(hw).toHaveAttribute("data-rack-view", "row");
    await expect(hw.locator("#drill-path")).toBeHidden();
    await hw.locator('[data-model-key="atlas-800t-a2"]').click();
    await expect(hw).toHaveAttribute("data-model", "atlas-800t-a2");
    await expect(hw.locator("#source-alt")).toBeHidden();
    await expect(hw).not.toHaveAttribute("data-module", /.+/);
    expect(errors).toEqual([]);
  });
}

test("800I A3 组网复用原 42U 机柜和整机，回到第 48 台和第 7 个平面", async ({ page }) => {
  test.setTimeout(75_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/hardware?vendor=ascend&model=atlas-800i-a3-384&level=0");
  const hw = page.locator(".experience-frame .hw-root");
  await hw.locator("#pod-node").selectOption({ label: "48" });
  await hw.locator("#pod-plane").selectOption({ label: "7" });
  await hw.locator("#pod-cabinet").click();
  await expect(hw.locator("#rack-index")).toHaveValue("16");
  await expect(hw.locator("#rack-device option:checked")).toHaveText("服务器 48");
  await expect(hw.locator("#facts")).toContainText("3 × 8 = 24");
  await hw.locator("#rack-drill").click();
  await hw.locator("#next").click();
  await expect(hw.locator("#drill-device")).toHaveText("服务器 48 · 21–30 U");
  await expect(hw.locator(".local-pin:visible")).toHaveCount(3);
  await hw.locator("#drill-module").selectOption("8");
  await hw.locator("#next").click();
  await expect(hw.locator("#title")).toContainText("ACU8");
  await expect(hw.locator("#facts")).toContainText("逻辑 ID 14、15");
  await hw.locator("#drill-cabinet").click();
  await expect(hw.locator("#rack-device option:checked")).toHaveText("服务器 48");
  await hw.locator("#previous").click();
  await expect(hw.locator("#pod-controls")).toBeVisible();
  await expect(hw.locator("#pod-node option:checked")).toHaveText("48");
  await expect(hw.locator("#pod-plane option:checked")).toHaveText("7");
});

test("950 同一逻辑节点的 CPU 与 NPU 刀片分别出柜，芯片详情不串用", async ({ page }) => {
  test.setTimeout(80_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/hardware?vendor=ascend&model=atlas-950&level=0");
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw).toHaveAttribute("data-pod", "atlas-950");
  await hw.locator("#next").click();
  await hw.locator("#rack-index").selectOption("16");
  await hw.locator("#rack-device").selectOption({ label: "逻辑节点 5" });
  await hw.locator("#rack-blade").selectOption("cpu");
  await expect(hw.locator("#next")).toContainText("28 OU CPU");
  await hw.locator("#rack-drill").click();
  await expect(hw.locator("#drill-device")).toHaveText("逻辑节点 5 · 28 OU", { timeout: 28_000 });
  await expect(hw.locator("#title")).toContainText("CPU 计算刀片");
  await expect(hw.locator("#facts")).toContainText("2 × 12 = 24");
  await expect(hw.locator('button[data-level="4"]')).toBeHidden();
  await hw.locator("#next").click();
  await expect(hw.locator("#local-pins")).toContainText("CPU0");
  await expect(hw.locator("#local-pins")).toContainText("CPU1");
  await expect(hw.locator("#drill-module option")).toHaveCount(2);
  await hw.locator("#drill-module").selectOption({ label: "CPU1 · 鲲鹏 950" });
  await expect(hw.locator("#title")).toHaveText("CPU1 · 鲲鹏 950");
  await expect(hw.locator("#description")).not.toContainText("950DT");
  await expect(hw.locator("#dieflowbar")).toBeHidden();
  await expect(hw.locator("#source")).toHaveAttribute("href", /20260918-2/);
  await hw.locator("#next").click();
  await expect(hw.locator("#rack-index")).toHaveValue("16");
  await expect(hw.locator("#rack-device option:checked")).toHaveText("逻辑节点 5");
  await expect(hw.locator("#rack-blade")).toHaveValue("cpu");
  await hw.locator("#rack-blade").selectOption("npu");
  await hw.locator("#next").click();
  await expect(hw.locator("#drill-device")).toHaveText("逻辑节点 5 · 23 OU");
  await expect(hw.locator("#drill-module option")).toHaveCount(8);
  await hw.locator('button[data-level="4"]').click();
  await expect(hw.locator("#title")).toContainText("NPU1 · 昇腾 950DT");
  await expect(hw.locator("#callout-tags")).toContainText("96 GB");
});

test("950 柜面标注、冷板标注与整排往返保持原节点和芯片", async ({ page }) => {
  test.setTimeout(95_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/hardware?vendor=ascend&model=atlas-950&level=0&rack=16&device=5");
  const hw = page.locator(".experience-frame .hw-root");
  const pin = (name: string) => hw.locator("#local-pins button:visible").filter({ hasText: name }).click();
  await pin("NPU 刀片");
  await expect(hw.locator("#drill-device")).toHaveText("逻辑节点 5 · 23 OU", { timeout: 30_000 });
  await hw.locator("#next").click();
  await pin("2P 组 4");
  await pin("NPU8");
  await hw.locator("#next").click();
  await expect(hw.locator("#title")).toContainText("NPU8 · 昇腾 950DT");
  await hw.locator("#drill-row").click();
  await expect(hw.locator("#next")).toContainText("计算柜 16");
  await hw.locator("#next").click();
  await expect(hw.locator("#rack-index")).toHaveValue("16");
  await expect(hw.locator("#rack-device option:checked")).toHaveText("逻辑节点 5");
  await hw.locator("#rack-drill").click();
  await expect(hw.locator("#drill-module")).toHaveValue("8");
  await hw.locator("#drill-cabinet").click();
  await pin("CPU 刀片");
  await expect(hw.locator("#drill-device")).toHaveText("逻辑节点 5 · 28 OU");
  await hw.locator("#next").click();
  await pin("CPU1");
  await expect(hw.locator("#title")).toHaveText("CPU1 · 鲲鹏 950");
  await hw.locator("#next").click();
  await hw.locator("#previous").click();
  await hw.locator("#next").click();
  await expect(hw.locator("#rack-blade")).toHaveValue("cpu");
  await hw.locator("#rack-drill").click();
  await expect(hw.locator("#drill-module option:checked")).toHaveText("CPU1 · 鲲鹏 950");
  await hw.locator("#drill-cabinet").click();
  await hw.locator("#rack-index").selectOption("1");
  await expect(hw.locator("#rack-index")).toHaveValue("1");
  await expect(hw.locator("#rack-device option:checked")).toHaveText("全部设备");
  await expect(hw.locator("#rack-blade")).toHaveValue("npu");
});

test("900 A3 深链落在指定 ACU，K 抽屉和 A1 抽屉只进入各自的芯片", async ({ page }) => {
  test.setTimeout(80_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/hardware?vendor=ascend&model=atlas-900-a3&level=4&rack=12&device=4&module=8");
  const hw = page.locator(".experience-frame .hw-root");
  const pin = (name: string) => hw.locator("#local-pins button:visible").filter({ hasText: name }).click();
  await expect(hw.locator("#title")).toContainText("ACU8 · 昇腾 910", { timeout: 30_000 });
  await expect(hw.locator("#drill-cabinet")).toHaveText("计算柜 12");
  await expect(hw.locator("#drill-device")).toHaveText("节点 4 · 33–40 U");
  await hw.locator('button[data-level="2"]').click();
  await pin("K · CPU");
  await expect(hw.locator("#next")).toContainText("查看 CPU 1");
  await hw.locator("#next").click();
  await expect(hw.locator("#title")).toContainText("CPU 1");
  await expect(hw).not.toHaveAttribute("data-module", /.+/);
  await hw.locator("#next").click();
  await expect(hw).toHaveAttribute("data-level", "2");
  await pin("A1 · NPU");
  await hw.locator("#presets").getByRole("button", { name: "共用冷板" }).click();
  await hw.locator("#local-switch").getByText("ACU7 / 8").click();
  await pin("ACU8");
  await hw.locator("#next").click();
  await expect(hw.locator("#title")).toContainText("ACU8 · 昇腾 910");
  await hw.locator("#drill-row").click();
  await hw.locator("#next").click();
  await expect(hw.locator("#rack-index")).toHaveValue("12");
  await expect(hw.locator("#rack-device option:checked")).toHaveText("计算节点 4");
  await hw.locator("#rack-drill").click();
  await expect(hw.locator("#drill-module")).toHaveValue("8");
});

test("退出 A3 组网后连续钻入，路由回传不重置刚展开的抽屉", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/hardware?vendor=ascend&model=atlas-800i-a3-384&level=0");
  const hw = page.locator(".hw-root");
  await expect(hw).toHaveAttribute("data-pod", "atlas-800i-a3");
  // Dispatch the next steps before React can replay the level=0 navigation.
  await hw.evaluate(async (root) => {
    for (const button of ["#pod-exit", '[data-level="1"]', '[data-level="2"]']) {
      root.querySelector<HTMLButtonElement>(button)!.click();
    }
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  });
  await expect(page).toHaveURL(/model=atlas-800i-a3&level=0/);
  await expect(hw).toHaveAttribute("data-level", "2");
  await hw.locator("#components").getByText("A2 抽屉 · LAAC", { exact: true }).click();
  await expect(hw.locator("#local-switch")).toBeVisible();
  await page.goBack();
  await expect(hw).toHaveAttribute("data-pod", "atlas-800i-a3");
  await expect(hw.locator("#scale-row-btn")).toHaveClass(/active/);
});

test("统一六级尺度栏支持超节点一键直达晶粒、全层级 3D 单击钻入与静止 0.0 Hz 休眠", async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  const glbs: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith(".glb")) glbs.push(r.url().split("/").pop()!);
  });

  // 1. 00 SuperPoD row -> 1-click jump straight to 05 Die
  await page.goto("/#/hardware?vendor=ascend&model=atlas-950&level=0");
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw).toHaveAttribute("data-pod", "atlas-950");
  await expect(hw.locator("#level-dock")).toBeVisible();
  await expect(hw.locator("#scale-row-btn")).toHaveClass(/active/);
  expect(glbs).toEqual([]);

  await hw.locator('button[data-level="4"]').click();
  await expect(hw).toHaveAttribute("data-level", "4", { timeout: 30_000 });
  await expect(hw.locator("#title")).toContainText("NPU1 · 昇腾 950DT");
  await expect(hw.locator("#drill-path")).toBeVisible();
  expect(glbs).toEqual(["ascend-950dt.glb"]);

  // Clickable callout tag AND direct 3D canvas click on Ascend 950DT Communication Die (index 1) anchor dot!
  const firstCallout = hw.locator("#callouts .callout-tag").first();
  await firstCallout.click();
  await expect(firstCallout).toHaveClass(/is-selected/);
  const commDot = await hw.locator("#callout-lines circle").nth(1).boundingBox();
  expect(commDot).not.toBeNull();
  await page.mouse.click(commDot!.x + commDot!.width / 2, commDot!.y + commDot!.height / 2);
  await expect(hw.locator('#callouts .callout-tag[data-die-index="1"]')).toHaveClass(/is-selected/);

  await hw.locator("#drill-blade-toggle").click();
  await expect(hw).toHaveAttribute("data-blade", "cpu");
  await expect(hw).toHaveAttribute("data-level", "3");
  await expect(hw.locator("#title")).toContainText("鲲鹏 950");
  await hw.locator("#drill-blade-toggle").click();
  await expect(hw).toHaveAttribute("data-blade", "npu");

  // 1-click return to 01 single compute cabinet, switch cabinet 01 -> 02 (全部设备) and verify extraction matches 18 OU NPU
  await hw.locator('button[data-level="0"]').click();
  await expect(hw).toHaveAttribute("data-level", "0");
  await expect(hw).toHaveAttribute("data-rack-view", "compute");
  await hw.locator("#hud-face-btn").click();
  await expect(hw.locator("#rearview")).toHaveAttribute("aria-pressed", "true");
  await expect(hw.locator("#hud-face-btn")).toHaveAttribute("aria-pressed", "true");
  await hw.locator("#hud-face-btn").click();
  await expect(hw.locator("#rearview")).toHaveAttribute("aria-pressed", "false");
  await expect(hw.locator("#hud-face-btn")).toHaveAttribute("aria-pressed", "false");

  await hw.locator("#rack-device").selectOption("4");
  await hw.locator("#rack-index").selectOption("2");
  await expect(hw.locator("#rack-device")).toHaveValue("-1");
  await expect(hw.locator("#next")).toContainText("抽出 18 OU NPU");
  await hw.locator("#rack-drill").click();
  await expect(hw).toHaveAttribute("data-level", "1");
  await expect(hw.locator("#drill-cabinet")).toContainText("02");
  await expect(hw.locator("#drill-device")).toContainText("18 OU");

  // Return to cabinet and test 1-click 3D extraction directly on cabinet face
  await hw.locator('button[data-level="0"]').click();
  await hw.locator("#pod-front").click();
  const stageRect = (await hw.locator("#stage").boundingBox())!;
  await page.mouse.click(stageRect.x + stageRect.width * 0.5, stageRect.y + stageRect.height * 0.5);
  await expect(hw).toHaveAttribute("data-level", "1");

  // 2. Standalone 42U rack lineage: non-SuperPoD models hide fake 00 parent; 800I A3 links 00 -> 800I A3 · 384 (same 42U GLB)
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  await hw.locator('[data-model-key="atlas-800t-a2"]').click();
  await expect(hw).toHaveAttribute("data-model", "atlas-800t-a2");
  await expect(hw.locator("#scale-row-btn")).toBeHidden();
  await expect(hw.locator("#diagram")).not.toContainText("Atlas 900 A3");
  await expect(hw.locator("#pod-picker")).toBeVisible();

  await hw.locator('[data-model-key="atlas-800i-a3"]').click();
  await expect(hw).toHaveAttribute("data-model", "atlas-800i-a3");
  await expect(hw).toHaveAttribute("data-level", "0");
  await expect(hw.locator("#scale-row-btn")).toBeVisible();
  await hw.locator("#scale-row-btn").click();
  await expect(hw).toHaveAttribute("data-pod", "atlas-800i-a3");
  await hw.locator('button[data-level="0"]').click();
  await expect(hw).toHaveAttribute("data-rack-view", "compute");
  await hw.locator("#pod-exit").click();
  await hw.locator("#pod-exit").click();
  await expect(hw).not.toHaveAttribute("data-pod", /.+/);
  await page.mouse.click(stageRect.x + stageRect.width * 0.46, stageRect.y + stageRect.height * 0.52);
  await expect(hw).toHaveAttribute("data-level", "1");
  await page.mouse.click(stageRect.x + stageRect.width * 0.46, stageRect.y + stageRect.height * 0.52);
  await expect(hw).toHaveAttribute("data-level", "2");
  await hw.locator("#components").getByText("A2 抽屉 · LAAC", { exact: true }).click();
  await expect(hw).toHaveAttribute("data-level", "3");
  await expect(hw.locator("#local-switch")).toBeVisible();
  // Sweep pointer across shared cold-plate focus scene to verify zero proxy/material TypeErrors
  for (const fx of [0.38, 0.5, 0.62]) {
    for (const fy of [0.42, 0.52, 0.62]) {
      await page.mouse.move(stageRect.x + stageRect.width * fx, stageRect.y + stageRect.height * fy);
    }
  }
  expect(pageErrors).toEqual([]);
  await hw.locator("#components").getByText("A2 · ACU1（上）", { exact: true }).click();
  await expect(hw).toHaveAttribute("data-level", "3");
  await page.mouse.click(stageRect.x + stageRect.width * 0.5, stageRect.y + stageRect.height * 0.52);
  await expect(hw).toHaveAttribute("data-level", "4");

  await page.mouse.move(8, 8);
  await page.waitForTimeout(300);
  const idleStats = await page.evaluate(async () => {
    let draws = 0;
    let rafs = 0;
    const orig = WebGL2RenderingContext.prototype.drawElements;
    const origInst = WebGL2RenderingContext.prototype.drawElementsInstanced;
    const origArrays = WebGL2RenderingContext.prototype.drawArrays;
    const origRaf = window.requestAnimationFrame;
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      draws += 1;
      return orig.apply(this, args);
    };
    WebGL2RenderingContext.prototype.drawElementsInstanced = function (...args) {
      draws += 1;
      return origInst.apply(this, args);
    };
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      draws += 1;
      return origArrays.apply(this, args);
    };
    window.requestAnimationFrame = (cb) => {
      rafs += 1;
      return origRaf.call(window, cb);
    };
    await new Promise((resolve) => setTimeout(resolve, 450));
    WebGL2RenderingContext.prototype.drawElements = orig;
    WebGL2RenderingContext.prototype.drawElementsInstanced = origInst;
    WebGL2RenderingContext.prototype.drawArrays = origArrays;
    window.requestAnimationFrame = origRaf;
    return { draws, rafs };
  });
  expect(idleStats).toEqual({ draws: 0, rafs: 0 });
});

test("超节点 rear=1 深链、冷启动跨机型切换、CPU->04 NPU 跳转与多机部署跨厂商切回保持状态一致", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  // 1. P1-1: rear=1 SuperPoD deep-link preserves rear camera orientation
  await page.goto("/#/hardware?vendor=ascend&model=atlas-950&rack=2&device=3&level=0&rear=1");
  const hw = page.locator(".experience-frame .hw-root");
  await expect(hw).toHaveAttribute("data-pod", "atlas-950");
  await expect(hw.locator("#rearview")).toHaveAttribute("aria-pressed", "true");
  await expect(hw.locator("#hud-face-btn")).toContainText("视角 · 背面");

  // 2. P1-3 + P2-3 + P2-2 + P2-6: cold-boot 950 CPU blade level=3 -> 01 -> 04 NPU module -> cabinet 02 -> 00 row -> 800I A3 with auto-rotate
  await page.goto("/#/hardware?vendor=ascend&model=atlas-950&rack=16&device=5&blade=cpu&processor=1&level=3");
  await expect(hw).toHaveAttribute("data-blade", "cpu");
  await expect(hw.locator("#title")).toContainText("鲲鹏 950");
  await hw.locator('button[data-level="0"]').click();
  await expect(hw).toHaveAttribute("data-level", "0");
  await hw.locator('button[data-level="3"]').click();
  await expect(hw).toHaveAttribute("data-blade", "npu");
  await expect(hw.locator("#title")).toContainText("NPU1 · 950DT");

  await hw.locator('button[data-level="0"]').click();
  await hw.locator("#rack-index").selectOption("2");
  await expect(hw.locator("#rack-device")).toHaveValue("-1");
  await hw.locator("#scale-row-btn").click();
  await expect(hw).toHaveAttribute("data-rack-view", "row");
  await hw.locator('button[data-level="0"]').click();
  await expect(hw.locator("#rack-index")).toHaveValue("2");

  // Cold switch from 950 level=3 mid-localMotion + autoRotate to uncached 800I A3 · 384 without null crash
  await hw.locator('button[data-level="3"]').click();
  await expect(hw).toHaveAttribute("data-level", "3");
  await hw.locator("#rotate").click();
  await hw.locator("#presets button").last().click();
  await hw.locator('[data-pod-key="atlas-800i-a3"]').click();
  await expect(hw).toHaveAttribute("data-pod", "atlas-800i-a3", { timeout: 30_000 });
  await expect(hw.locator("#stagecode")).toHaveText("00 / A3 · 384");
  await hw.locator("#rotate").click();
  expect(pageErrors).toEqual([]);

  // 3. P1-2: Multi-node ?deploy=... switching vendor to NVIDIA then clicking 00 cluster -> 03 restores targetModel
  const multiDeploy = Buffer.from(
    JSON.stringify({
      v: 1,
      m: "qwen3-32b",
      c: "a2-64g",
      tp: 8,
      pp: 1,
      dp: 2,
      ep: 0,
      r: 16,
      cg: 64,
      u: 0.9,
      w: 7.78,
      kv: 44.0,
      rt: 3.2,
      oom: "fits",
      mn: "Qwen/Qwen3-32B",
      pr: "bf16",
      ml: 8192,
    }),
    "utf8",
  ).toString("base64url");
  await page.goto(`/#/hardware?vendor=ascend&model=atlas-800t-a2&level=cluster&deploy=${multiDeploy}`);
  await expect(hw).toHaveAttribute("data-level", "cluster");
  await hw.locator('[data-vendor="nvidia"]').click();
  await expect(hw).toHaveAttribute("data-model", "dgx-h100");
  await hw.locator("#scale-row-btn").click();
  await expect(hw).toHaveAttribute("data-level", "cluster");
  await expect(hw).toHaveAttribute("data-model", "atlas-800t-a2");
  await expect(hw.locator("#facts")).toContainText("800T A2");
  await hw.locator('button[data-level="2"]').click();
  await expect(hw).toHaveAttribute("data-level", "2");
  await expect(hw).toHaveAttribute("data-model", "atlas-800t-a2");
  await expect(hw.locator(".deploy-rank-tag").first()).toBeVisible();
  expect(pageErrors).toEqual([]);
});
