import { expect } from "@playwright/test";
import path from "node:path";

export async function runContractsRegression(page, scene, outDir) {
  const active = (selector) =>
    page.locator(".taro_page_stationed:not(.taro_page_shade)").locator(selector);
  await expect(active("#contracts-ready")).toBeVisible();
  await expect(active(".billing-contracts")).toContainText("2026-08-01 10:30");
  const calls = () => page.evaluate(() => globalThis.__LYX_CONTRACT_CALLS__ ?? []);
  if (scene === "contracts-scroll") {
    const names = ["会员服务协议", "积分规则", "定制内容授权使用协议", "用户服务协议", "隐私政策"];
    const read = active(".billing-contracts .lyx-text-button").filter({ hasText: "查看所签版本" });
    await expect(read).toHaveCount(names.length);
    for (const [index, name] of names.entries()) {
      await read.nth(index).click();
      const sheet = active(".billing-contract-sheet");
      await expect(sheet.locator(".lyx-sheet__title")).toHaveText(name);
      await expect(sheet).toContainText(`第 24 条 · ${name}`);
      await expect
        .poll(() =>
          sheet.evaluate((node) => !node.closest(".nut-popup")?.className.includes("enter-active")),
        )
        .toBe(true);
      const body = sheet.locator(".lyx-sheet__body");
      const footer = sheet.locator(".lyx-sheet__footer");
      const close = sheet.locator(".lyx-sheet__close");
      const bounds = await body.boundingBox();
      const fixed = await footer.boundingBox();
      expect(bounds.height).toBeGreaterThan(100);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(fixed.y);
      await expect(footer).toBeInViewport({ ratio: 0.99 });
      await expect(close).toBeInViewport({ ratio: 0.99 });
      const height = await body.evaluate((node) => node.scrollHeight);
      expect(height).toBeGreaterThan(bounds.height);
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.wheel(0, height);
      await expect
        .poll(() => body.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop))
        .toBeLessThan(2);
      await expect(body.getByText(`第 24 条 · ${name}`, { exact: true })).toBeInViewport();
      expect((await footer.boundingBox()).y).toBeCloseTo(fixed.y, 0);
      await page.screenshot({ path: path.join(outDir, `billing__contracts-scroll-${index}.png`) });
      await page.mouse.wheel(0, -height);
      await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBe(0);
      await close.click();
      await expect(sheet).not.toBeVisible();
    }
    expect(
      (await calls()).filter((call) => call.path.includes("/agreement-versions/")),
    ).toHaveLength(5);
    expect((await calls()).every((call) => call.method === "GET")).toBe(true);
    return;
  }
  if (scene === "contracts-clerk") {
    await expect(active(".billing-contracts")).toContainText("仅展示本人");
    await expect(active(".billing-contracts")).not.toContainText("关联单号");
    await expect(active(".billing-contracts")).not.toContainText("单据内容");
    expect((await calls()).some((call) => call.path.endsWith("/summary"))).toBe(false);
  } else {
    await expect(active(".billing-contracts")).toContainText("前任老板");
    await expect(active(".billing-contracts")).toContainText("开通签署时专业版");
  }
  await active(".billing-contracts .lyx-text-button")
    .filter({ hasText: "查看所签版本" })
    .first()
    .click();
  if (scene === "contracts-clerk") {
    await expect(active(".lyx-sheet__title")).toHaveText("商家服务协议");
    await expect(active(".lyx-sheet")).toContainText("本人确认的用户协议");
    await expect(active(".lyx-sheet")).toContainText("注册、登录与使用规则");
    await expect(active(".lyx-sheet")).not.toContainText("套餐服务协议");
    await expect(active(".lyx-sheet")).not.toContainText("付款单和套餐内容");
  } else await expect(active(".lyx-sheet")).toContainText("签署时的服务约定");
  await expect(active(".lyx-sheet")).toContainText("v1.0");
  await expect(active(".lyx-sheet")).toContainText("2026-08-01 10:30 生效");
  await expect(active(".lyx-sheet")).toContainText("历史版本");
  const open = active(".lyx-sheet .lyx-button").filter({ hasText: "打开所签版本 PDF" });
  await open.click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (globalThis.__LYX_CONTRACT_DOCUMENTS__ ?? []).filter((item) => item === "open").length,
      ),
    )
    .toBe(1);
  await expect(open).not.toHaveClass(/loading/);
  await open.click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (globalThis.__LYX_CONTRACT_DOCUMENTS__ ?? []).filter((item) => item === "open").length,
      ),
    )
    .toBe(2);
  const evidence = await calls();
  const versions = evidence.filter((call) => call.path.includes("/agreement-versions/"));
  expect(versions).toHaveLength(3);
  const versionId =
    scene === "contracts-clerk"
      ? "00000000-0000-4000-8000-000000000043"
      : "00000000-0000-4000-8000-000000000041";
  expect(versions.every((call) => call.path === `/m/agreement-versions/${versionId}`)).toBe(true);
  expect(evidence.every((call) => call.method === "GET")).toBe(true);
}
