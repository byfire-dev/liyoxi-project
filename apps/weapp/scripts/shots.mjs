#!/usr/bin/env node
// 小程序页面截图。根脚本是 pnpm weapp:shots（= pnpm --filter @liyoxi/weapp shots）。
//
// 用法：pnpm weapp:shots [-- --page <路由> …] [--component <组件名> …] [--sheet <样张名> …] [--no-build]
//   不带参数           页面清单（src/pages.ts）里已建的页各出一张；组件陈列（src/gallery.ts）的目录页一张、
//                      每个组件的预览各一张、每张基础样张各一张
//   --page <路由>      只出这一页，可给多次。路由照页面清单的写法，如 pages/home/index
//   --component <名字> 只出这个组件的预览，可给多次。名字是 src/components/ 下的目录名，如 Button
//   --sheet <名字>     只出这张基础样张，可给多次。名字照 src/gallery.ts 的 GALLERY_SHEETS，如 colors
//   --scene <名字>     只出账户固定离线场景，可多次；场景见 shots/account-scenes.ts
//   --no-build         不重新构建，直接用上一次的 H5 产物
// 组件预览的图（W0-27b）：文件名 gallery__<组件名>.png，截整页（预览比一屏长），其余的页只截一屏。
// 基础样张的图（W0-29）：文件名 gallery__sheet-<样张名>.png，同样截整页；陈列的目录页也截整页（看样要看全各组的节号与要点）。
// 做法（任务书 W0-27a 第 11 节第 1 项）：先出一份 Taro 的 H5 构建（shots/dist/h5/），本机起一个只服务这个目录的
// 静态服务，用 Playwright 的 Chromium 按 375 × 812、1 倍像素打开每一页截图。产物在 shots/dist/png/，
// 文件名是路由把 / 换成 __，宽 375；不入库，CI 把这个目录作为产物 weapp-shots 上传。
// 浏览器：缺省用 Playwright 自带的 Chromium（CI 里先 playwright install）；本机可用 LYX_E2E_CHANNEL=chrome。
// 与真机的差异（PR 描述里要写）：H5 是近似，不是小程序渲染层。原生导航栏在 H5 下不出现（没有标题栏与胶囊），
// 标签栏是 Taro 的 H5 仿制件，高度与字体都与微信不同；自绘导航取不到胶囊位置，用的是兜底值；页面底色没有铺满，
// 内容区是白的；尺寸在 375 宽下恰好是原型的 px。真机上的样子以开发者工具与手机为准（E16、E7）。
// 退出码：0 全部出图；1 有页面没出来（路由不在已建的页里、页面报错、截不到）；2 用法或环境错误。
import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { chromium, expect } from "@playwright/test";
import { coverRegression } from "../shots/cover-regressions.mjs";
import {
  deliveryRegression,
  deliveryNavigationRegression,
} from "../shots/delivery-regressions.mjs";
import { orderRegression, publishRegression } from "../shots/order-regressions.mjs";
import { searchEntryRegression, searchRegression } from "../shots/search-regressions.mjs";
import { trailerRegression } from "../shots/trailer-regressions.mjs";
import { assetRegression } from "../shots/asset-regressions.mjs";
import { homeAssetsRegression } from "../shots/asset-home-regressions.mjs";
import { assetUploadRegression } from "../shots/asset-upload-regressions.mjs";
import { assetActionRegression } from "../shots/asset-action-regressions.mjs";
import { orderReferenceRegression } from "../shots/order-reference-regressions.mjs";
import { runInvoiceRegression } from "../shots/invoice-regressions.mjs";
import { runContractsRegression } from "../shots/contracts-regressions.mjs";
import { runLedgerRegression } from "../shots/ledger-regressions.mjs";
import { runPlanPickRegression } from "../shots/plan-pick-regressions.mjs";
import { runTopupRegression } from "../shots/topup-regressions.mjs";
import { tenantRegression } from "../shots/tenant-regressions.mjs";
import { settingsRegression } from "../shots/settings-regressions.mjs";
import { portalApprovalRegression } from "../shots/portal-approval-regressions.mjs";
import {
  profileContactRegression,
  profileAuthorizationRegression,
  profileContextRegression,
  profileEditRegression,
  profilePageReady,
  profileMissingRegression,
  profileCertificateSheetRegression,
} from "../shots/profile-regressions.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const h5Dir = path.join(appRoot, "shots/dist/h5");
const outDir = path.join(appRoot, "shots/dist/png");
const VIEWPORT = { width: 375, height: 812 };
/** 同时开几个标签页截图 */
const CONCURRENCY = 3;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function fail(message, code = 2) {
  console.error(`小程序截图：${message}`);
  process.exit(code);
}

/** 合同页授权增量只查本域消费；原协议场景仍使用原回归，不降低其断言。 */
async function runLicenseContractsRegression(page, scene) {
  const active = (selector) =>
    page.locator(".taro_page_stationed:not(.taro_page_shade)").locator(selector);
  const calls = () => page.evaluate(() => globalThis.__LYX_CONTRACT_CALLS__ ?? []);
  const documents = () => page.evaluate(() => globalThis.__LYX_CONTRACT_DOCUMENTS__ ?? []);
  const openCount = async () => (await documents()).filter((item) => item === "open").length;
  const detail = () =>
    active(".lyx-sheet").filter({
      has: page.locator(".lyx-sheet__title", { hasText: "定制内容授权书" }),
    });
  await expect(active("#contracts-ready")).toBeVisible();
  await expect(active(".billing-contracts")).toContainText("查看所签版本");
  if (scene === "contracts-license-clerk") {
    await expect(active(".billing-contracts")).toContainText("仅展示本人");
    await expect(active(".billing-licenses")).toContainText("仅门店老板");
    expect((await calls()).some((call) => call.path.startsWith("/m/license-letters"))).toBe(false);
    expect((await calls()).some((call) => call.path.endsWith("/summary"))).toBe(false);
    return;
  }
  const section = active(".billing-licenses");
  await expect(active("#licenses-ready")).toBeVisible();
  const licenseCalls = (await calls()).filter((call) => call.path.startsWith("/m/license-letters"));
  const list = licenseCalls.find(
    (call) => new URL(call.path, "https://request.invalid").pathname === "/m/license-letters",
  );
  const summary = licenseCalls.find(
    (call) =>
      new URL(call.path, "https://request.invalid").pathname === "/m/license-letters/summary",
  );
  expect(list).toBeDefined();
  expect(summary).toBeDefined();
  const query = new URL(list.path, "https://request.invalid").searchParams;
  const summaryQuery = new URL(summary.path, "https://request.invalid").searchParams;
  expect(query.get("storeId")).toBe("00000000-0000-4000-8000-000000000001");
  expect(summaryQuery.get("storeId")).toBe(query.get("storeId"));
  expect(summaryQuery.get("includeVoided")).toBe(query.get("includeVoided"));
  expect(summaryQuery.get("orderId")).toBe(query.get("orderId"));
  const read = section.locator(".lyx-text-button").filter({ hasText: "查看授权详情" });
  if (scene === "contracts-license-test-consent") {
    await read.first().click();
    await expect(detail()).toContainText("不构成正式商业授权");
    await expect(detail()).toContainText("未电子签署");
    const confirm = detail().locator(".lyx-button").filter({ hasText: "确认同意（仅测试）" });
    await expect(confirm).toHaveClass(/disabled/);
    await expect(confirm).toBeInViewport({ ratio: 0.99 });
    const body = detail().locator(".lyx-sheet__body");
    const footer = detail().locator(".lyx-sheet__footer");
    await expect
      .poll(() =>
        detail().evaluate(
          (node) => !node.closest(".nut-popup")?.className.includes("enter-active"),
        ),
      )
      .toBe(true);
    const bounds = await body.boundingBox();
    const fixed = await footer.boundingBox();
    expect(bounds.height).toBeGreaterThan(100);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(fixed.y);
    expect(await body.evaluate((node) => node.scrollHeight)).toBeGreaterThan(bounds.height);
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.wheel(0, 250);
    await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    expect((await footer.boundingBox()).y).toBeCloseTo(fixed.y, 0);
    const scrolled = await body.evaluate((node) => node.scrollTop);
    await page.mouse.wheel(0, -120);
    await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeLessThan(scrolled);
    await page.screenshot({
      path: path.join(outDir, "billing__contracts-license-test-unchecked.png"),
    });
    await detail().locator(".lyx-checkbox").click();
    await expect(confirm).not.toHaveClass(/disabled/);
    await detail().locator(".lyx-checkbox").click();
    await expect(confirm).toHaveClass(/disabled/);
    await detail().locator(".lyx-checkbox").click();
    await confirm.click();
    await expect(detail()).toContainText("完成本版测试确认");
    expect((await calls()).filter((call) => call.path.endsWith("/test-consent"))).toHaveLength(1);
    expect((await calls()).some((call) => call.path.endsWith("/download-urls"))).toBe(false);
    expect(await openCount()).toBe(0);
  } else if (scene === "contracts-license-empty") {
    await expect(section).toContainText("暂无定制内容授权书");
    await expect(read).toHaveCount(0);
    await active(".billing-contracts .lyx-text-button")
      .filter({ hasText: "查看所签版本" })
      .first()
      .click();
    await expect(active(".lyx-sheet")).toContainText("签署时的服务约定");
    await expect(active(".lyx-sheet")).toContainText("历史版本");
    await active(".lyx-sheet__close").click();
    await expect(active(".lyx-sheet")).not.toBeVisible();
    await expect(active(".lyx-sheet-overlay")).not.toBeVisible();
    await active(".billing-contracts").evaluate((node) => node.scrollIntoView({ block: "start" }));
  } else if (scene === "contracts-license-list") {
    await expect(section).toContainText(/定制内容授权书[\s·：]*4(?:\s*份)?/);
    await expect(read).toHaveCount(3);
    await expect(section).toContainText("待生效");
    await expect(section).toContainText("生效中");
    await expect(section).toContainText("已失效");
    await expect(section).toContainText("邻里咖啡福田店");
    await expect(section).toContainText("邻里咖啡视频号");
    await read.nth(1).click();
    await expect(detail()).toContainText("示例版权方有限公司");
    await expect(detail()).toContainText("邻里咖啡视频号");
    const open = detail().locator(".lyx-button").filter({ hasText: "打开当前版 PDF" });
    await open.click();
    await expect.poll(openCount).toBe(1);
    await expect(open).not.toHaveClass(/loading/);
    await open.click();
    await expect.poll(openCount).toBe(2);
    const signed = (await calls()).filter((call) => call.path.endsWith("/download-urls"));
    expect(signed).toHaveLength(2);
    expect(signed.every((call) => call.path.includes("00000000-0000-4000-8000-000000000152"))).toBe(
      true,
    );
    const urls = await page.evaluate(() => globalThis.__LYX_CONTRACT_DOWNLOAD_URLS__ ?? []);
    expect(urls).toHaveLength(2);
    expect(new Set(urls).size).toBe(2);
    await detail().locator(".lyx-sheet__close").click();
    await section.locator(".lyx-button").filter({ hasText: "加载更多授权书" }).click();
    await expect(read).toHaveCount(4);
    expect(
      (await calls()).some(
        (call) =>
          new URL(call.path, "https://request.invalid").searchParams.get("cursor") ===
          "license-next+/?",
      ),
    ).toBe(true);
    await active(".billing-contracts").evaluate((node) => node.scrollIntoView({ block: "start" }));
  } else if (scene === "contracts-license-history") {
    await expect(section).toContainText("已失效");
    await expect(section).toContainText("已作废");
    await read.first().click();
    await expect(detail()).toContainText("第 3 版");
    const old = detail().locator(".lyx-text-button").filter({ hasText: "打开第 1 版 PDF" });
    await old.click();
    await expect.poll(openCount).toBe(1);
    const signed = (await calls()).filter((call) => call.path.endsWith("/download-urls"));
    expect(signed).toHaveLength(1);
    expect(signed[0].data).toEqual({ revNo: 1 });
    await detail()
      .locator(".lyx-sheet__body")
      .evaluate((node) => {
        for (const child of [node, ...node.querySelectorAll("*")]) child.scrollTop = 0;
      });
    await expect(detail()).toBeInViewport({ ratio: 0.99 });
  } else if (scene === "contracts-license-generating") {
    await read.first().click();
    await expect(detail()).toContainText(/尚未就绪|尚未出件/);
    await expect(detail()).toBeInViewport({ ratio: 0.99 });
    expect((await calls()).some((call) => call.path.endsWith("/download-urls"))).toBe(false);
  } else if (scene === "contracts-license-unavailable") {
    await expect(section).toContainText("𠮷");
    await read.nth(1).click();
    const open = detail().locator(".lyx-button").filter({ hasText: "打开当前版 PDF" });
    await open.click();
    await expect(detail()).toContainText(/PDF.*重试/);
    expect(await openCount()).toBe(0);
    await expect(open).not.toHaveClass(/loading/);
    await open.click();
    await expect
      .poll(async () => (await documents()).filter((item) => item === "download").length)
      .toBe(1);
    await expect(open).not.toHaveClass(/loading/);
    expect(await openCount()).toBe(0);
    await expect(detail()).toBeInViewport({ ratio: 0.99 });
    await page.screenshot({
      path: path.join(outDir, "billing__contracts-license-download-failed.png"),
    });
    await open.click();
    await expect.poll(openCount).toBe(1);
    const signed = (await calls()).filter((call) => call.path.endsWith("/download-urls"));
    expect(signed).toHaveLength(3);
    const urls = await page.evaluate(() => globalThis.__LYX_CONTRACT_DOWNLOAD_URLS__ ?? []);
    expect(urls).toHaveLength(2);
    expect(new Set(urls).size).toBe(2);
    await detail().locator(".lyx-sheet__close").click();
    await read.first().click();
    await expect(detail()).toContainText("𠮷");
    await expect(detail()).toContainText(/U\+20BB7/);
    await expect(detail()).toBeInViewport({ ratio: 0.99 });
  } else if (scene === "contracts-license-updating") {
    await expect(read).toHaveCount(1);
    await read.first().click();
    await expect(detail()).toContainText("最新授权期限");
    await expect(detail()).toContainText("2026-09-01 至 2028-12-31");
    await expect(detail()).toContainText("当前已出件版本 · 第 1 版");
    await expect(detail()).toContainText("本版授权期限");
    await expect(detail()).toContainText("自上线首日起 至 2027-12-31");
    await expect(detail()).toContainText(
      "最新期限尚未出件，当前 PDF 仍为第 1 版，仅包含下方的本版授权期限。",
    );
    const open = detail().locator(".lyx-button").filter({ hasText: "打开当前版 PDF" });
    await open.click();
    await expect.poll(openCount).toBe(1);
    await expect(open).not.toHaveClass(/loading/);
    const signed = (await calls()).filter((call) => call.path.endsWith("/download-urls"));
    expect(signed).toHaveLength(1);
    expect(signed[0].data).toEqual({});
    const urls = await page.evaluate(() => globalThis.__LYX_CONTRACT_DOWNLOAD_URLS__ ?? []);
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]).pathname).toBe(
      "/licenses/00000000-0000-4000-8000-000000000152/rev-1.pdf",
    );
    await detail()
      .locator(".lyx-sheet__body")
      .evaluate((node) => {
        for (const child of [node, ...node.querySelectorAll("*")]) child.scrollTop = 0;
      });
    await expect(detail()).toBeInViewport({ ratio: 0.99 });
  } else if (scene === "contracts-license-order") {
    const orderId = "0193e8c0-abcd-7000-8000-000000000150";
    await expect(page).toHaveURL(new RegExp(`[?&]orderId=${orderId}(?:&|$)`));
    expect(query.get("orderId")).toBe(orderId);
    expect(summaryQuery.get("orderId")).toBe(orderId);
    await expect(section).toContainText(/定制内容授权书[\s·：]*4(?:\s*份)?/);
    await expect(read).toHaveCount(3);
    const agreementCalls = (await calls()).filter((call) => call.path.startsWith("/m/agreement-"));
    expect(agreementCalls.length).toBeGreaterThan(0);
    expect(
      agreementCalls.every(
        (call) => !new URL(call.path, "https://request.invalid").searchParams.has("orderId"),
      ),
    ).toBe(true);
    const validUrl = page.url();
    const invalidUrl = new URL(validUrl);
    invalidUrl.hash = invalidUrl.hash.replace(`orderId=${orderId}`, "orderId=bad-order");
    await page.evaluate(() => {
      globalThis.__LYX_CONTRACT_CALLS__ = [];
    });
    await page.goto(invalidUrl.href, { waitUntil: "networkidle" });
    await expect(active("#licenses-ready")).toBeVisible();
    await expect(active(".billing-licenses")).toContainText("订单参数无效，请从订单详情重新进入");
    await expect(active("#contracts-ready")).toBeVisible();
    await expect(active(".billing-contracts")).toContainText("查看所签版本");
    const invalidCalls = await calls();
    expect(invalidCalls.some((call) => call.path.startsWith("/m/license-letters"))).toBe(false);
    expect(
      invalidCalls.every(
        (call) => !new URL(call.path, "https://request.invalid").searchParams.has("orderId"),
      ),
    ).toBe(true);
    await page.screenshot({
      path: path.join(outDir, "billing__contracts-license-order-invalid.png"),
    });
    await page.evaluate(() => {
      globalThis.__LYX_CONTRACT_CALLS__ = [];
    });
    await page.goto(validUrl, { waitUntil: "networkidle" });
    await expect(active("#contracts-ready")).toBeVisible();
    await expect(active("#licenses-ready")).toBeVisible();
    await expect(active(".billing-licenses")).not.toContainText("订单参数无效");
    await expect(read).toHaveCount(3);
    await active(".billing-contracts").evaluate((node) => node.scrollIntoView({ block: "start" }));
  }
  const evidence = await calls();
  const signed = evidence.filter((call) => call.path.endsWith("/download-urls"));
  expect(signed.every((call) => call.method === "POST" && call.idempotencyKey === undefined)).toBe(
    true,
  );
  expect(
    evidence
      .filter(
        (call) =>
          !call.path.endsWith("/download-urls") &&
          !(scene === "contracts-license-test-consent" && call.path.endsWith("/test-consent")),
      )
      .every((call) => call.method === "GET"),
  ).toBe(true);
}

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const wanted = [];
const wantedComponents = [];
const wantedSheets = [];
const wantedScenes = [];
async function m5OrderRegression(page, scene) {
  const calls = () => page.evaluate(() => globalThis.__LYX_ORDER_CALLS__ ?? []);
  if (scene.startsWith("my-dramas-")) {
    if (scene === "my-dramas-error") {
      await expect(page.getByText("短剧加载失败，请重试", { exact: true })).toBeVisible();
      await page.locator(".my-dramas .lyx-button").filter({ hasText: "重新加载" }).click();
      await expect(
        page.locator(".my-dramas__title").filter({ hasText: "烟火里的重逢" }),
      ).toBeVisible();
      await page.screenshot({ path: path.join(outDir, "order__my-dramas-error-recovered.png") });
    }
    if (scene === "my-dramas-empty")
      await expect(page.getByText("暂无短剧", { exact: true })).toBeVisible();
    if (scene === "my-dramas-list") {
      await expect(
        page.locator(".my-dramas .lyx-tabs__item").filter({ hasText: "全部" }),
      ).toContainText("2");
      await page.locator(".my-dramas .lyx-button").filter({ hasText: "继续查看短剧" }).click();
      await expect(
        page.locator(".my-dramas__title").filter({ hasText: "邻里有好戏" }),
      ).toBeVisible();
      expect(await page.locator(".my-dramas .lyx-card").count()).toBe(2);
      await page.locator(".my-dramas .lyx-tabs__item").filter({ hasText: "已结束" }).click();
      await expect(page.getByText("暂无短剧", { exact: true })).toBeVisible();
      await page.locator(".my-dramas .lyx-tabs__item").filter({ hasText: "全部" }).click();
      await expect(
        page.locator(".my-dramas__title").filter({ hasText: "烟火里的重逢" }),
      ).toBeVisible();
      const requests = await calls();
      expect(requests.some((call) => call.path.includes("cursor=m5-next%2B%2F%3F"))).toBe(true);
      expect(requests.some((call) => call.path === "/m/order-items/summary")).toBe(true);
    }
    expect((await calls()).every((call) => call.method === "GET")).toBe(true);
  }
  if (scene.startsWith("checkout-ads")) {
    const checkbox = (text) =>
      page.locator(".checkout-page .lyx-checkbox").filter({ hasText: text });
    await checkbox("抖音 · 邻里咖啡").click();
    await expect(page.locator("#order-ready")).toBeVisible();
    const ad = checkbox("GG202610070001");
    await ad.click();
    await expect(ad).toHaveClass(/lyx-checkbox--checked/);
    await expect(page.locator("#order-ready")).toBeVisible();
    await page.locator(".checkout-page .lyx-chip").filter({ hasText: "主推服务" }).click();
    await checkbox("我已阅读并同意本次协议").click();
    await page.screenshot({ path: path.join(outDir, `order__${scene}-selected.png`) });
    await page
      .locator(".checkout-page .lyx-card")
      .filter({ hasText: "选用广告（选填）" })
      .screenshot({ path: path.join(outDir, `order__${scene}-ad-version.png`) });
    const submit = page.locator(".checkout-page .lyx-footer-bar .lyx-button");
    if (scene === "checkout-ads-invalid") {
      await page.evaluate(() => globalThis.__LYX_ORDER_M5_CONTROL__.invalidateAds());
      await checkbox("选用顶级制作模型").click();
      await expect(ad).toHaveClass(/lyx-checkbox--disabled/);
      await expect(ad).not.toHaveClass(/lyx-checkbox--checked/);
      await expect(checkbox("我已阅读并同意本次协议")).not.toHaveClass(/lyx-checkbox--checked/);
      await expect(submit).toHaveClass(/lyx-button--disabled/);
      await page
        .locator(".checkout-page .lyx-card")
        .filter({ hasText: "选用广告（选填）" })
        .screenshot({ path: path.join(outDir, "order__checkout-ads-invalid-unavailable.png") });
      expect(
        (await calls()).filter((call) => call.path === "/m/orders" && call.method === "POST"),
      ).toHaveLength(0);
    } else {
      await submit.click();
      await expect(page.getByText("网络暂时中断，请重试", { exact: true })).toBeVisible();
      await submit.click();
      await expect(page.getByText("订购成功", { exact: true })).toBeVisible();
      const writes = (await calls()).filter(
        (call) => call.path === "/m/orders" && call.method === "POST",
      );
      expect(writes).toHaveLength(2);
      expect(writes[0].key).toBe(writes[1].key);
      expect(writes[0].data.adIds).toEqual(["00000000-0000-4000-8000-000000000801"]);
      expect(
        (await calls()).some((call) => call.path.startsWith("/m/orders/") && call.method === "GET"),
      ).toBe(true);
    }
    const quotes = (await calls()).filter((call) => call.path === "/m/orders/quote");
    expect(quotes.length).toBeGreaterThanOrEqual(3);
    expect(
      quotes.every(
        (call) =>
          Object.keys(call.data).sort().join(",") === "channelAccountIds,dramaIds,isTopModel",
      ),
    ).toBe(true);
  }
  if (scene === "order-detail-after-sale") {
    await expect(page.getByText("待执行", { exact: true })).toBeVisible();
    await expect(page.getByText("待实际执行", { exact: true })).toHaveCount(3);
    await expect(page.getByText("SQ202610070001-DY", { exact: true })).toBeVisible();
    await expect(page.getByText("查看本订单合同与授权书", { exact: true })).toBeVisible();
    await page
      .locator(".order-detail .lyx-card")
      .filter({ hasText: "售后与取消进度" })
      .screenshot({ path: path.join(outDir, "order__order-detail-after-sale-progress.png") });
    await page
      .locator(".order-detail .lyx-card")
      .filter({ hasText: "授权信息" })
      .screenshot({ path: path.join(outDir, "order__order-detail-after-sale-license.png") });
    expect((await calls()).every((call) => call.method === "GET")).toBe(true);
  }
}
async function m5SampleRegression(page, scene) {
  if (!["sample-change", "sample-change-stale", "sample-paused"].includes(scene)) return;
  const button = (text) => page.locator(".lyx-button").filter({ hasText: text }),
    calls = () => page.evaluate(() => globalThis.__LYX_DELIVERY_CALLS__ ?? []);
  if (scene === "sample-paused") {
    await expect(page.getByText("制作已暂停，请联系服务经理。", { exact: true })).toBeVisible();
    await expect(button("提出合成修改")).toHaveCount(0);
    expect((await calls()).every((call) => call.method === "GET")).toBe(true);
    return;
  }
  await button("提出合成修改").click();
  await page.locator(".lyx-sheet textarea").fill("字幕遮挡，请上移");
  await page.locator(".lyx-sheet .lyx-upload-grid__add").click();
  await expect(page.locator(".lyx-sheet .lyx-upload-grid__image")).toHaveCount(1);
  await page.screenshot({ path: path.join(outDir, `delivery__${scene}-sheet.png`) });
  if (scene === "sample-change-stale") {
    await page.locator(".lyx-sheet__close").click();
    await page.evaluate(() => globalThis.__LYX_DELIVERY_CONTROL__.nextSample());
    await button("刷新样片").click();
    await expect(page.getByText("我已查看第 3 版样片", { exact: true })).toBeVisible();
    await button("提出合成修改").click();
    await expect(page.locator(".lyx-sheet textarea")).toHaveValue("");
    await expect(page.locator(".lyx-sheet .lyx-upload-grid__image")).toHaveCount(0);
    await expect(page.locator(".lyx-checkbox")).not.toHaveClass(/lyx-checkbox--checked/);
    await expect(
      page.locator(".lyx-sheet .lyx-button").filter({ hasText: "提交合成修改意见" }),
    ).toBeInViewport();
    await page.screenshot({ path: path.join(outDir, "delivery__sample-change-stale-cleared.png") });
  } else {
    const endpoint = "/m/samples/00000000-0000-4000-8000-000000000020/request-change";
    await page.evaluate((path) => globalThis.__LYX_DELIVERY_CONTROL__.fail(path), endpoint);
    const submit = page.locator(".lyx-sheet .lyx-button").filter({ hasText: "提交合成修改意见" });
    await submit.click();
    await expect(page.getByText("网络暂时中断，请重试", { exact: true })).toBeVisible();
    await submit.click();
    await expect(page.getByText("已提交的合成修改", { exact: true })).toBeVisible();
    const requests = await calls(),
      writes = requests.filter((call) => call.path === endpoint);
    expect(writes).toHaveLength(2);
    expect(writes[0].key).toBe(writes[1].key);
    expect(writes[0].data).toEqual({
      feedbackKind: "compose",
      note: "字幕遮挡，请上移",
      imageFileIds: ["00000000-0000-4000-8000-000000000091"],
    });
    expect(
      requests.filter((call) => call.path.endsWith("/sample") && call.method === "GET").length,
    ).toBeGreaterThan(1);
    await page.screenshot({ path: path.join(outDir, "delivery__sample-change-success.png") });
  }
  expect((await calls()).some((call) => call.path.endsWith("/download-urls"))).toBe(false);
}

async function adRegression(page, scene) {
  const calls = () => page.evaluate(() => globalThis.__LYX_AD_CALLS__ ?? []);
  const button = (text) => page.locator(".lyx-button").filter({ hasText: text });
  const shot = (name) => page.screenshot({ path: path.join(outDir, `ad__${name}.png`) });
  if (scene === "ad-mine") {
    await expect(page.getByText("待确认3条", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() =>
        globalThis.__LYX_AD_AGGREGATE_CALLS__.some(
          (call) => call.path === "/m/me/overview" && call.method === "GET",
        ),
      ),
    ).toBe(true);
    return;
  }
  if (scene === "ad-profile") {
    await expect(
      page.getByText("已确认2 · 待确认3 · 制作中1 · 修改中1", { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() =>
        globalThis.__LYX_PROFILE_CALLS__.some((call) => call.path === "/m/store-profile"),
      ),
    ).toBe(true);
    await page
      .locator(".lyx-card")
      .filter({ hasText: "我的广告" })
      .screenshot({ path: path.join(outDir, "ad__profile-counts.png") });
    return;
  }
  if (scene === "ad-clerk") {
    await expect(page.getByText("仅老板可查看和管理广告", { exact: true })).toBeVisible();
    await expect(button("制作新广告")).toHaveCount(0);
    expect(await calls()).toHaveLength(0);
    return;
  }
  if (scene === "ad-error") {
    await expect(page.getByText("广告加载失败，请重试", { exact: true })).toBeVisible();
    await button("重新加载").click();
    await expect(page.getByText("片头贴片 · 5秒", { exact: true })).toBeVisible();
    await shot("error-recovered");
  }
  if (scene === "ad-empty") await expect(page.getByText("暂无广告", { exact: true })).toBeVisible();
  if (scene === "ad-list") {
    await button("加载更多广告").click();
    await expect(page.getByText("门店新风味", { exact: true })).toBeVisible();
    await page.locator(".ad-page .lyx-tabs__item").filter({ hasText: "已确认" }).click();
    await expect(page.getByText("暂无广告", { exact: true })).toBeVisible();
    await page.locator(".ad-page .lyx-tabs__item").filter({ hasText: "全部" }).click();
    await button("加载更多广告").click();
    await expect(page.getByText("门店新风味", { exact: true })).toBeVisible();
    expect(
      (await calls()).filter((call) => call.path.includes("cursor=ad-next%2B%2F%3F")),
    ).toHaveLength(2);
    expect((await calls()).every((call) => call.method === "GET")).toBe(true);
    await shot("list-paged");
  }
  if (
    [
      "ad-agreement-unavailable",
      "ad-quote-error",
      "ad-agreement-withdrawn",
      "ad-agreement-updated",
    ].includes(scene)
  ) {
    await button("制作新广告").click();
    const sheet = page.locator(".lyx-sheet");
    const submit = sheet.locator(".lyx-sheet__footer .lyx-button");
    const retry = sheet.locator(".lyx-button").filter({ hasText: /^重新加载$/ });
    if (scene === "ad-quote-error") {
      await expect(sheet.getByText("网络暂时中断，请重试", { exact: true })).toBeVisible();
      await expect(sheet.getByText("正在取得广告报价…", { exact: true })).toHaveCount(0);
      await expect(submit).toHaveClass(/lyx-button--disabled/);
      await retry.click();
      await expect(sheet.getByText("片头", { exact: true })).toBeVisible();
      await expect(sheet.getByText("网络暂时中断，请重试", { exact: true })).toHaveCount(0);
      await expect(submit).toHaveClass(/lyx-button--disabled/);
    } else {
      if (scene !== "ad-agreement-unavailable") {
        await sheet
          .locator(".lyx-chip")
          .filter({ hasText: /^片头$/ })
          .click();
        await sheet.locator(".lyx-chip").filter({ hasText: /^5秒$/ }).click();
        await sheet.locator(".lyx-chip").filter({ hasText: "主推服务" }).click();
        await sheet
          .locator(".lyx-checkbox")
          .filter({ hasText: "我已阅读并同意广告制作协议" })
          .click();
        await expect(submit).not.toHaveClass(/lyx-button--disabled/);
        await page.evaluate(
          (updated) =>
            globalThis.__LYX_AD_CONTROL__.setAgreement(
              updated ? "00000000-0000-4000-8000-000000000999" : null,
            ),
          scene === "ad-agreement-updated",
        );
        await submit.click();
      }
      if (scene === "ad-agreement-updated") {
        await expect(
          sheet.getByText("报价或协议已更新，请重新核对并同意", { exact: true }),
        ).toBeVisible();
        await expect(sheet.locator(".lyx-checkbox")).not.toHaveClass(/lyx-checkbox--checked/);
        await retry.click();
        await expect(
          sheet.getByText("报价或协议已更新，请重新核对并同意", { exact: true }),
        ).toHaveCount(0);
        await expect(sheet.locator(".lyx-checkbox")).not.toHaveClass(/lyx-checkbox--checked/);
      } else {
        await expect(
          sheet.getByText("广告制作协议尚未就绪，暂时无法提交需求。请联系服务经理。", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(retry).toHaveCount(0);
        await expect(sheet.locator(".lyx-checkbox")).toHaveCount(0);
        await expect(sheet.getByText("协议已更新，请重新报价并阅读", { exact: true })).toHaveCount(
          0,
        );
      }
      await expect(sheet.getByText("正在取得广告报价…", { exact: true })).toHaveCount(0);
      await expect(submit).toHaveClass(/lyx-button--disabled/);
    }
    expect(
      (await calls()).filter((call) => call.method === "POST" && call.path !== "/m/ads/quote"),
    ).toHaveLength(0);
    expect(await page.evaluate(() => globalThis.__LYX_AD_CONTROL__.creation())).toMatchObject({
      createdCount: 0,
      holdCount: 0,
    });
    await sheet.screenshot({ path: path.join(outDir, `${scene}.png`) });
    return;
  }
  if (scene === "ad-create") {
    await button("制作新广告").click();
    const sheet = page.locator(".lyx-sheet");
    await sheet
      .locator(".lyx-chip")
      .filter({ hasText: /^片头$/ })
      .click();
    await sheet.locator(".lyx-chip").filter({ hasText: /^5秒$/ }).click();
    await sheet.locator(".lyx-chip").filter({ hasText: "主推服务" }).click();
    await sheet.locator(".lyx-checkbox").filter({ hasText: "我已阅读并同意广告制作协议" }).click();
    await sheet.screenshot({ path: path.join(outDir, "ad__create-quote-agreement.png") });
    const submit = sheet.locator(".lyx-sheet__footer .lyx-button");
    await submit.click();
    await expect(page.getByText("网络暂时中断，请重试", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => globalThis.__LYX_AD_CONTROL__.creation())).toEqual({
      createdCount: 1,
      holdCount: 1,
      availablePoints: 0,
    });
    await sheet
      .locator(".lyx-button")
      .filter({ hasText: /^重新加载$/ })
      .click();
    await expect(sheet.getByText("可用积分不足", { exact: true })).toBeVisible();
    await expect(submit).toContainText("恢复提交结果");
    await expect(submit).not.toHaveClass(/lyx-button--disabled/);
    await expect(
      sheet.locator(".lyx-checkbox").filter({ hasText: "我已阅读并同意广告制作协议" }),
    ).not.toHaveClass(/lyx-checkbox--checked/);
    const quoteCount = (await calls()).filter((call) => call.path === "/m/ads/quote").length;
    await sheet.screenshot({ path: path.join(outDir, "ad__create-insufficient-recovery.png") });
    await submit.click();
    await expect(
      sheet.getByText("需求已受理，暂时无法取得广告，请重试", { exact: true }),
    ).toBeVisible();
    await submit.click();
    await expect(page.getByText("广告编号", { exact: true })).toBeVisible();
    const requests = await calls(),
      writes = requests.filter((call) => call.path === "/m/ads" && call.method === "POST");
    expect(writes).toHaveLength(2);
    expect(writes[0].key).toBe(writes[1].key);
    expect(writes[0].data).toEqual(writes[1].data);
    expect(requests.filter((call) => call.path === "/m/ads/quote")).toHaveLength(quoteCount);
    expect(await page.evaluate(() => globalThis.__LYX_AD_CONTROL__.creation())).toEqual({
      createdCount: 1,
      holdCount: 1,
      availablePoints: 0,
    });
    expect(writes[0].data).toMatchObject({
      type: "opening",
      durationSec: 5,
      promoPointCodes: ["product"],
      expectChargePoints: 100,
      isAgreementChecked: true,
    });
    expect(
      requests.some((call) => call.path.endsWith("000000000801") && call.method === "GET"),
    ).toBe(true);
    await shot("create-result");
    return;
  }
  if (scene === "ad-no-evidence") {
    const checkbox = page.locator(".lyx-checkbox").filter({ hasText: "我已查看" });
    await expect(checkbox).toHaveClass(/lyx-checkbox--disabled/);
    await expect(page.locator(".lyx-footer-bar .lyx-button")).toHaveClass(/lyx-button--disabled/);
    expect((await calls()).every((call) => call.method === "GET")).toBe(true);
  }
  if (scene === "ad-detail") {
    const check = page.locator(".lyx-checkbox").filter({ hasText: "我已查看" });
    await expect(page.locator(".lyx-footer-bar .lyx-button")).toHaveClass(/lyx-button--disabled/);
    await check.click();
    await page.locator(".lyx-footer-bar .lyx-button").click();
    await page
      .locator(".lyx-sheet__footer .lyx-button")
      .filter({ hasText: "确认本版广告" })
      .click();
    await expect(
      page.locator(".ad-page .lyx-status-tag").filter({ hasText: "已确认" }),
    ).toBeVisible();
    const writes = (await calls()).filter((call) => call.path.endsWith("/confirm"));
    expect(writes).toHaveLength(1);
    expect(writes[0].data).toEqual({ versionNo: 2, viewedVia: "weapp", hasViewed: true });
    await shot("confirmed");
  }
  if (scene === "ad-change-paid") {
    await button("提出广告修改").click();
    const sheet = page.locator(".lyx-sheet");
    await sheet.locator("textarea").fill("广告字幕请上移");
    await sheet.locator(".lyx-upload-grid__add").click();
    await expect(sheet.locator(".lyx-upload-grid__image")).toHaveCount(1);
    const submit = sheet.locator(".lyx-sheet__footer .lyx-button");
    await expect(submit).toHaveClass(/lyx-button--disabled/);
    await sheet.locator(".lyx-checkbox").filter({ hasText: "我同意本次修改" }).click();
    await sheet.screenshot({ path: path.join(outDir, "ad__paid-change-accepted.png") });
    await page.evaluate(() => globalThis.__LYX_AD_CONTROL__.failNext());
    await submit.click();
    await expect(sheet.getByText("网络暂时中断，请重试", { exact: true })).toBeVisible();
    await submit.click();
    const writes = (await calls()).filter((call) => call.path.endsWith("/request-change"));
    expect(writes).toHaveLength(2);
    expect(writes[0].key).toBe(writes[1].key);
    expect(writes[0].data).toEqual({
      versionNo: 2,
      note: "广告字幕请上移",
      screenshotFileIds: ["00000000-0000-4000-8000-000000000091"],
      acceptChargePoints: 45,
    });
    await expect(
      page.locator(".ad-page .lyx-status-tag").filter({ hasText: "修改中" }),
    ).toBeVisible();
    await shot("change-result");
  }
  if (scene === "ad-returned") {
    await button("补充后重新提交").click();
    await page.locator(".lyx-sheet textarea").first().fill("补充街角咖啡文案");
    await page.locator(".lyx-sheet__footer .lyx-button").click();
    await expect(page.getByText("补充后重新提交", { exact: true })).toHaveCount(0);
    const writes = (await calls()).filter((call) => call.path.endsWith("/submit"));
    expect(writes).toHaveLength(1);
    expect(writes[0].data.copy).toBe("补充街角咖啡文案");
    expect(
      (await calls()).filter((call) => call.path === "/m/ads" && call.method === "POST"),
    ).toHaveLength(0);
    await shot("resubmitted");
  }
  if (scene === "ad-stale") {
    await page.locator(".lyx-checkbox").filter({ hasText: "我已查看" }).click();
    await button("提出广告修改").click();
    await page.locator(".lyx-sheet textarea").fill("旧版意见");
    await page.locator(".lyx-sheet .lyx-upload-grid__add").click();
    await page.locator(".lyx-sheet__close").click();
    await page.evaluate(() => globalThis.__LYX_AD_CONTROL__.nextVersion());
    await button("刷新广告与查看证据").click();
    await expect(page.getByText("我已查看第3版广告", { exact: true })).toBeVisible();
    await expect(page.locator(".lyx-checkbox").filter({ hasText: "我已查看" })).not.toHaveClass(
      /lyx-checkbox--checked/,
    );
    await button("提出广告修改").click();
    await expect(page.locator(".lyx-sheet textarea")).toHaveValue("");
    await expect(page.locator(".lyx-sheet .lyx-upload-grid__image")).toHaveCount(0);
    await expect(page.locator(".lyx-sheet__footer .lyx-button")).toBeInViewport();
    await shot("new-version-cleared");
    expect((await calls()).every((call) => call.method === "GET")).toBe(true);
  }
}

const { ACCOUNT_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/account-scenes.ts")).href
);
const { PROFILE_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/profile-scenes.ts")).href
);
const { BILLING_SCENES: LEGACY_BILLING_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/billing-scenes.ts")).href
);
const { INVOICE_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/invoice-scenes.ts")).href
);
const { CONTRACT_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/contracts-scenes.ts")).href
);
const { TOPUP_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/topup-scenes.ts")).href
);
const { LEDGER_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/ledger-scenes.ts")).href
);
const BILLING_SCENES = [
  ...LEGACY_BILLING_SCENES,
  ...INVOICE_SCENES,
  ...CONTRACT_SCENES,
  ...TOPUP_SCENES,
  ...LEDGER_SCENES,
];
const { TRAILER_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/trailer-scenes.ts")).href
);
const { CATALOG_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/catalog-scenes.ts")).href
);
const { ORDER_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/order-scenes.ts")).href
);
const { PUBLISH_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/publish-scenes.ts")).href
);
const { DELIVERY_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/delivery-scenes.ts")).href
);
const { MESSAGE_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/message-scenes.ts")).href
);
const { SETTINGS_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/settings-scenes.ts")).href
);
const { PORTAL_APPROVAL_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/portal-approval-scenes.ts")).href
);
const { SEARCH_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/search-scenes.ts")).href
);
const { ASSET_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/asset-scenes.ts")).href
);
const { ASSET_HOME_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/asset-home-scenes.ts")).href
);
const { ASSET_UPLOAD_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/asset-upload-scenes.ts")).href
);
const { ASSET_ACTION_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/asset-action-scenes.ts")).href
);
const { ORDER_REFERENCE_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/order-reference-scenes.ts")).href
);
const { TENANT_SCENES } = await import(
  pathToFileURL(path.join(appRoot, "shots/tenant-scenes.ts")).href
);
const { AD_SCENES } = await import(pathToFileURL(path.join(appRoot, "shots/ad-scenes.ts")).href);
let build = true;
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === "--no-build") build = false;
  else if (args[index] === "--page") {
    const route = args[(index += 1)];
    if (!route) fail("--page 后面要跟一个路由，如 pages/home/index");
    wanted.push(route.replace(/^\//, ""));
  } else if (args[index] === "--component") {
    const name = args[(index += 1)];
    if (!name) fail("--component 后面要跟一个组件名，如 Button");
    wantedComponents.push(name);
  } else if (args[index] === "--sheet") {
    const name = args[(index += 1)];
    if (!name) fail("--sheet 后面要跟一个样张名，如 colors");
    wantedSheets.push(name);
  } else if (args[index] === "--scene") {
    const name = args[(index += 1)];
    if (
      ![
        ...AD_SCENES,
        ...ACCOUNT_SCENES,
        ...PROFILE_SCENES,
        ...TENANT_SCENES,
        ...BILLING_SCENES,
        ...CATALOG_SCENES,
        ...TRAILER_SCENES,
        ...ORDER_SCENES,
        ...PUBLISH_SCENES,
        ...DELIVERY_SCENES,
        ...MESSAGE_SCENES,
        ...SETTINGS_SCENES,
        ...PORTAL_APPROVAL_SCENES,
        ...SEARCH_SCENES,
        ...ASSET_SCENES,
        ...ASSET_HOME_SCENES,
        ...ASSET_UPLOAD_SCENES,
        ...ASSET_ACTION_SCENES,
        ...ORDER_REFERENCE_SCENES,
      ].some((item) => item.name === name)
    )
      fail(`未知固定场景 ${name}`);
    wantedScenes.push(name);
  } else fail(`不认识的参数 ${args[index]}`);
}

// 页面清单是 TypeScript，用 Node 自带的类型擦除直接读（文件里不得有要运行的 import）
const { WEAPP_PAGES, isBuilt } = await import(
  pathToFileURL(path.join(appRoot, "src/pages.ts")).href
);
// 组件陈列（开发用的分包，H5 构建一律带）：目录页照普通页面出，每个组件的预览另出一张整页的
const { GALLERY_ITEMS, GALLERY_SHEETS, GALLERY_INDEX_ROUTE, GALLERY_PREVIEW_ROUTE } = await import(
  pathToFileURL(path.join(appRoot, "src/gallery.ts")).href
);
const builtRoutes = [...WEAPP_PAGES.filter(isBuilt).map((item) => item.route), GALLERY_INDEX_ROUTE];
const unknown = wanted.filter((route) => !builtRoutes.includes(route));
if (unknown.length > 0) {
  fail(`这些路由不在已建的页里：${unknown.join("、")}。已建的页：${builtRoutes.join("、")}`, 1);
}
const componentNames = GALLERY_ITEMS.map((item) => item.name);
const unknownComponents = wantedComponents.filter((name) => !componentNames.includes(name));
if (unknownComponents.length > 0) {
  fail(`这些组件不在陈列的登记（src/gallery.ts）里：${unknownComponents.join("、")}`, 1);
}
const sheetNames = GALLERY_SHEETS.map((item) => item.name);
const unknownSheets = wantedSheets.filter((name) => !sheetNames.includes(name));
if (unknownSheets.length > 0) {
  fail(`这些样张不在陈列的登记（src/gallery.ts）里：${unknownSheets.join("、")}`, 1);
}
const all =
  wanted.length === 0 &&
  wantedComponents.length === 0 &&
  wantedSheets.length === 0 &&
  wantedScenes.length === 0;
/** 要出的图：url 是 # 后面的部分，file 是不带扩展名的文件名，fullPage 为真截整页 */
const targets = [
  ...(all
    ? AD_SCENES
    : AD_SCENES.filter(
        (item) => wantedScenes.includes(item.name) || wanted.includes(item.route.split("?")[0]),
      )
  ).map((item) => ({
    label: item.name,
    url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
    file: `ad__${item.name}`,
    scene: item.name,
    kind: "ad",
    fullPage: false,
  })),
  ...(all
    ? ASSET_HOME_SCENES
    : ASSET_HOME_SCENES.filter((item) => wantedScenes.includes(item.name))
  ).map((item) => ({
    label: item.name,
    url: `${item.route}?lyxShot=${item.name}`,
    file: item.name,
    scene: item.name,
    kind: "asset-home",
    fullPage: false,
  })),
  ...(all
    ? TENANT_SCENES
    : TENANT_SCENES.filter(
        (item) => wantedScenes.includes(item.name) || wanted.includes(item.route.split("?")[0]),
      )
  ).map((item) => ({
    label: item.name,
    url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
    file: `tenant__${item.name}`,
    scene: item.name,
    kind: "tenant",
    fullPage: false,
  })),
  ...(all
    ? ORDER_REFERENCE_SCENES
    : ORDER_REFERENCE_SCENES.filter((item) => wantedScenes.includes(item.name))
  ).map((item) => ({
    label: item.name,
    url: `${item.route}&lyxShot=${item.name}`,
    file: item.name,
    scene: item.name,
    kind: "order-reference",
    fullPage: false,
  })),
  ...(all ? ACCOUNT_SCENES : ACCOUNT_SCENES.filter((item) => wantedScenes.includes(item.name))).map(
    (item) => ({
      label: item.name,
      url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
      file: `account__${item.name}`,
      scene: item.name,
      kind: "account",
      fullPage: false,
    }),
  ),
  ...(all ? PROFILE_SCENES : PROFILE_SCENES.filter((item) => wantedScenes.includes(item.name))).map(
    (item) => ({
      label: item.name,
      url: `${item.route}?lyxShot=${item.name}`,
      file: `profile__${item.name}`,
      scene: item.name,
      kind: "profile",
      fullPage: false,
    }),
  ),
  ...(all
    ? BILLING_SCENES
    : BILLING_SCENES.filter(
        (item) =>
          wantedScenes.includes(item.name) ||
          (item.route.split("?")[0] === "sub/billing/contracts/index" &&
            wanted.includes(item.route.split("?")[0])),
      )
  ).map((item) => ({
    label: item.name,
    url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
    file: `billing__${item.name}`,
    scene: item.name,
    kind: "billing",
    fullPage: false,
  })),
  ...(all ? CATALOG_SCENES : CATALOG_SCENES.filter((item) => wantedScenes.includes(item.name))).map(
    (item) => ({
      label: item.name,
      url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
      file: `catalog__${item.name}`,
      scene: item.name,
      kind: "catalog",
      fullPage: false,
    }),
  ),
  ...(all ? TRAILER_SCENES : TRAILER_SCENES.filter((item) => wantedScenes.includes(item.name))).map(
    (item) => ({
      label: item.name,
      url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
      file: `catalog__${item.name}`,
      scene: item.name,
      kind: "trailer",
      fullPage: false,
    }),
  ),
  ...(all ? PUBLISH_SCENES : PUBLISH_SCENES.filter((item) => wantedScenes.includes(item.name))).map(
    (item) => ({
      label: item.name,
      url: `${item.route}?lyxShot=${item.name}`,
      file: `publish__${item.name}`,
      scene: item.name,
      kind: "publish",
      fullPage: false,
    }),
  ),
  ...(all
    ? ORDER_SCENES
    : ORDER_SCENES.filter(
        (item) => wantedScenes.includes(item.name) || wanted.includes(item.route.split("?")[0]),
      )
  ).map((item) => ({
    label: item.name,
    url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
    file: `order__${item.name}`,
    scene: item.name,
    kind: "order",
    fullPage: false,
  })),
  ...(all
    ? ASSET_ACTION_SCENES
    : ASSET_ACTION_SCENES.filter((item) => wantedScenes.includes(item.name))
  ).map((item) => ({
    label: item.name,
    url: `${item.route}&lyxShot=${item.name}`,
    file: `asset__${item.name}`,
    scene: item.name,
    kind: "asset-action",
    fullPage: false,
  })),
  ...(all
    ? DELIVERY_SCENES
    : DELIVERY_SCENES.filter(
        (item) => wantedScenes.includes(item.name) || wanted.includes(item.route.split("?")[0]),
      )
  ).map((item) => ({
    label: item.name,
    url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
    file: `delivery__${item.name}`,
    scene: item.name,
    kind: "delivery",
    fullPage: false,
  })),
  ...(all ? MESSAGE_SCENES : MESSAGE_SCENES.filter((item) => wantedScenes.includes(item.name))).map(
    (item) => ({
      label: item.name,
      url: `${item.route}?lyxShot=${item.name}`,
      file: `message__${item.name}`,
      scene: item.name,
      kind: "message",
      fullPage: false,
    }),
  ),
  ...(all
    ? SETTINGS_SCENES
    : SETTINGS_SCENES.filter((item) => wantedScenes.includes(item.name))
  ).map((item) => ({
    label: item.name,
    url: `${item.route}?lyxShot=${item.name}`,
    file: `settings__${item.name}`,
    scene: item.name,
    kind: "settings",
    fullPage: false,
  })),
  ...(all
    ? PORTAL_APPROVAL_SCENES
    : PORTAL_APPROVAL_SCENES.filter((item) => wantedScenes.includes(item.name))
  ).map((item) => ({
    label: item.name,
    url: `${item.route}?lyxShot=${item.name}`,
    file: `portal-approval__${item.name}`,
    scene: item.name,
    kind: "portal-approval",
    fullPage: false,
  })),
  ...(all
    ? SEARCH_SCENES
    : SEARCH_SCENES.filter(
        (item) => wantedScenes.includes(item.name) || wanted.includes(item.route),
      )
  ).map((item) => ({
    label: item.name,
    url: `${item.route}?lyxShot=${item.name}`,
    file: `search__${item.name}`,
    scene: item.name,
    kind: "search",
    fullPage: false,
  })),
  ...(all
    ? ASSET_SCENES
    : ASSET_SCENES.filter(
        (item) => wantedScenes.includes(item.name) || wanted.includes(item.route.split("?")[0]),
      )
  ).map((item) => ({
    label: item.name,
    url: `${item.route}${item.route.includes("?") ? "&" : "?"}lyxShot=${item.name}`,
    file: `asset__${item.name}`,
    scene: item.name,
    kind: "asset",
    fullPage: false,
  })),
  ...(all
    ? ASSET_UPLOAD_SCENES
    : ASSET_UPLOAD_SCENES.filter(
        (item) => wantedScenes.includes(item.name) || wanted.includes(item.route),
      )
  ).map((item) => ({
    label: item.name,
    url: `${item.route}?lyxShot=${item.name}`,
    file: `asset__${item.name}`,
    scene: item.name,
    kind: "asset-upload",
    fullPage: false,
  })),
  ...(all
    ? builtRoutes.filter(
        (route) =>
          !["pages/login/index", "pages/agreement/index", "pages/mine/index"].includes(route) &&
          !PROFILE_SCENES.some((item) => item.route === route) &&
          !BILLING_SCENES.some((item) => item.route === route) &&
          !CATALOG_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !TRAILER_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !AD_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !ORDER_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !PUBLISH_SCENES.some((item) => item.route === route) &&
          !DELIVERY_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !MESSAGE_SCENES.some((item) => item.route === route) &&
          !SETTINGS_SCENES.some((item) => item.route === route) &&
          !PORTAL_APPROVAL_SCENES.some((item) => item.route === route) &&
          !SEARCH_SCENES.some((item) => item.route === route) &&
          !ASSET_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !ASSET_UPLOAD_SCENES.some((item) => item.route === route) &&
          !TENANT_SCENES.some((item) => item.route.split("?")[0] === route),
      )
    : wanted.filter(
        (route) =>
          route !== "sub/billing/contracts/index" &&
          !AD_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !ORDER_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !DELIVERY_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !SEARCH_SCENES.some((item) => item.route === route) &&
          !ASSET_SCENES.some((item) => item.route.split("?")[0] === route) &&
          !ASSET_UPLOAD_SCENES.some((item) => item.route === route) &&
          !TENANT_SCENES.some((item) => item.route.split("?")[0] === route),
      )
  ).map((route) => ({
    label: route,
    url: route,
    file: route.replaceAll("/", "__"),
    fullPage: route === GALLERY_INDEX_ROUTE,
    ...(PROFILE_SCENES.some((item) => item.route === route)
      ? { scene: PROFILE_SCENES.find((item) => item.route === route)?.name, kind: "profile" }
      : route === "sub/service/messages/index"
        ? { scene: "messages-owner", kind: "message" }
        : route === "sub/service/settings/index"
          ? { scene: "settings-owner", kind: "settings" }
          : route === "sub/publish/portal-approve/index"
            ? { scene: "portal-approve-pair", kind: "portal-approval" }
            : {}),
  })),
  ...(all ? componentNames : wantedComponents).map((name) => ({
    label: `组件 ${name}`,
    url: `${GALLERY_PREVIEW_ROUTE}?name=${name}`,
    file: `gallery__${name}`,
    kind: "component",
    fullPage: true,
  })),
  ...(all ? sheetNames : wantedSheets).map((name) => ({
    label: `样张 ${name}`,
    url: `${GALLERY_PREVIEW_ROUTE}?sheet=${name}`,
    file: `gallery__sheet-${name}`,
    fullPage: true,
  })),
];

if (build) {
  const result = spawnSync(process.execPath, [path.join(appRoot, "scripts/build.mjs"), "h5"], {
    cwd: appRoot,
    stdio: "inherit",
  });
  if (result.status !== 0) fail("H5 构建没过，出不了图", result.status ?? 1);
}
if (!existsSync(path.join(h5Dir, "index.html"))) fail("没有 H5 产物：去掉 --no-build 再跑");

/** 只服务 H5 产物目录的静态服务：只听本机，路径越出目录即 404 */
const server = createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
  const file = path.join(h5Dir, pathname === "/" ? "index.html" : pathname);
  if (!file.startsWith(h5Dir + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
  });
  createReadStream(file).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
let browser;
try {
  browser = await chromium.launch({ channel: process.env.LYX_E2E_CHANNEL || undefined });
} catch (error) {
  server.close();
  fail(`浏览器起不来（本机可加 LYX_E2E_CHANNEL=chrome）。${String(error.message).split("\n")[0]}`);
}
const context = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 1,
  locale: "zh-CN",
  timezoneId: "Asia/Shanghai",
});
const failed = [];
async function shoot(target) {
  const isolated = target.scene
    ? await browser.newContext({
        viewport: VIEWPORT,
        deviceScaleFactor: 1,
        locale: "zh-CN",
        timezoneId: "Asia/Shanghai",
      })
    : null;
  const page = await (isolated ?? context).newPage();
  if (target.scene === "cert-sheet") await page.setViewportSize({ width: 320, height: 568 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    if (target.scene) {
      await page.addInitScript(
        ({ scene, kind }) => {
          globalThis.__LYX_ACCOUNT_SHOT__ = [
            "profile",
            "billing",
            "order",
            "publish",
            "delivery",
          ].includes(kind)
            ? "mine-owner"
            : scene;
          if (kind === "trailer") {
            globalThis.__LYX_ACCOUNT_SHOT__ = "mine-owner";
            globalThis.__LYX_TRAILER_SHOT__ = scene;
            if (scene === "trailer-inline-landscape") globalThis.__LYX_CATALOG_SHOT__ = scene;
          }
          if (kind === "catalog") {
            globalThis.__LYX_ACCOUNT_SHOT__ = scene.endsWith("clerk")
              ? "mine-clerk"
              : scene.endsWith("guest")
                ? "mine-guest"
                : "mine-owner";
            globalThis.__LYX_CATALOG_SHOT__ = scene;
            if (scene === "home-clerk" || scene === "home-owner")
              globalThis.__LYX_ASSET_HOME_SHOT__ = `asset-${scene}`;
            if (scene.startsWith("home-") || scene.startsWith("mall-"))
              globalThis.__LYX_SEARCH_SHOT__ = scene.endsWith("clerk")
                ? "search-clerk"
                : scene.endsWith("guest")
                  ? "search-guest"
                  : "search-owner";
          }
          if (kind === "asset-home") {
            const clerk = scene === "asset-home-clerk";
            globalThis.__LYX_ACCOUNT_SHOT__ = clerk ? "mine-clerk" : "mine-owner";
            globalThis.__LYX_CATALOG_SHOT__ = clerk ? "home-clerk" : "home-owner";
            globalThis.__LYX_SEARCH_SHOT__ = clerk ? "search-clerk" : "search-owner";
            globalThis.__LYX_ASSET_HOME_SHOT__ = scene;
            globalThis.__LYX_ASSET_SHOT__ = clerk ? "asset-lib-clerk" : "asset-lib-owner";
            globalThis.__LYX_ASSET_UPLOAD_SHOT__ = "asset-upload-image";
          }
          if (kind === "tenant") {
            globalThis.__LYX_ACCOUNT_SHOT__ =
              scene === "tenant-staff-profile" || scene === "tenant-stores-clerk"
                ? "mine-clerk"
                : scene.startsWith("tenant-join-")
                  ? "mine-guest"
                  : "mine-owner";
            globalThis.__LYX_TENANT_SHOT__ = scene;
          }
          if (kind === "settings") {
            globalThis.__LYX_ACCOUNT_SHOT__ = scene.endsWith("guest")
              ? "mine-guest"
              : scene.endsWith("clerk")
                ? "mine-clerk"
                : "mine-owner";
            globalThis.__LYX_SETTINGS_SHOT__ = scene;
          }
          if (kind === "portal-approval") {
            globalThis.__LYX_ACCOUNT_SHOT__ = "mine-owner";
            globalThis.__LYX_PORTAL_APPROVAL_SHOT__ = scene;
          }
          if (kind === "search") {
            globalThis.__LYX_ACCOUNT_SHOT__ = scene.endsWith("clerk")
              ? "mine-clerk"
              : scene.endsWith("guest")
                ? "mine-guest"
                : "mine-owner";
            globalThis.__LYX_SEARCH_SHOT__ = scene;
            globalThis.__LYX_CATALOG_SHOT__ = scene;
          }
          if (kind === "asset") {
            globalThis.__LYX_ACCOUNT_SHOT__ = scene.endsWith("clerk") ? "mine-clerk" : "mine-owner";
            globalThis.__LYX_ASSET_SHOT__ = scene;
          }
          if (kind === "asset-action") {
            globalThis.__LYX_ACCOUNT_SHOT__ = scene.endsWith("clerk") ? "mine-clerk" : "mine-owner";
            globalThis.__LYX_ASSET_ACTION_SHOT__ = scene;
          }
          if (kind === "order-reference") {
            globalThis.__LYX_ACCOUNT_SHOT__ = "mine-owner";
            globalThis.__LYX_ORDER_REFERENCE_SHOT__ = scene;
          }
          if (kind === "asset-upload") {
            globalThis.__LYX_ACCOUNT_SHOT__ = scene.endsWith("clerk-gated")
              ? "mine-clerk"
              : "mine-owner";
            globalThis.__LYX_ASSET_UPLOAD_SHOT__ = scene;
          }
          if (kind === "order") globalThis.__LYX_ORDER_SHOT__ = scene;
          if (kind === "publish") globalThis.__LYX_PUBLISH_SHOT__ = scene;
          if (kind === "delivery") globalThis.__LYX_DELIVERY_SHOT__ = scene;
          if (kind === "ad") {
            globalThis.__LYX_ACCOUNT_SHOT__ =
              scene === "ad-clerk" ? "mine-clerk" : scene === "ad-mine" ? "ad-mine" : "mine-owner";
            globalThis.__LYX_AD_SHOT__ = scene;
            if (scene === "ad-profile") globalThis.__LYX_PROFILE_SHOT__ = scene;
          }
          if (kind === "profile") globalThis.__LYX_PROFILE_SHOT__ = scene;
          if (kind === "billing") {
            globalThis.__LYX_BILLING_SHOT__ = scene;
            globalThis.__LYX_ACCOUNT_SHOT__ =
              scene === "contracts-clerk" ||
              scene === "contracts-license-clerk" ||
              scene === "topup-clerk" ||
              scene === "ledger-clerk"
                ? "mine-clerk"
                : "mine-owner";
          }
          if (kind === "message") {
            globalThis.__LYX_ACCOUNT_SHOT__ =
              scene === "messages-no-store"
                ? scene
                : scene === "messages-clerk"
                  ? "mine-clerk"
                  : "mine-owner";
            globalThis.__LYX_MESSAGE_SHOT__ = scene;
          }
        },
        { scene: target.scene, kind: target.kind },
      );
      await page.route("**/*", (route) => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        errors.push(`离线场景外发请求：${route.request().url()}`);
        return route.abort();
      });
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
    }
    await page.goto(`${origin}/#/${target.url}`, { waitUntil: "networkidle" });
    const taroPage = page.locator(".taro_page").first();
    await taroPage.waitFor({ state: "visible", timeout: 15_000 });
    if (target.scene) {
      await page
        .locator(
          target.kind === "ad"
            ? target.scene === "ad-mine"
              ? "#account-ready"
              : target.scene === "ad-profile"
                ? "#profile-ready"
                : "#ad-ready"
            : target.kind === "settings"
              ? "#settings-ready"
              : target.kind === "portal-approval"
                ? "#portal-approve-ready"
                : target.kind === "profile" || target.kind === "tenant"
                  ? "#profile-ready"
                  : target.kind === "billing"
                    ? target.scene.startsWith("invoice-")
                      ? "#invoices-ready"
                      : target.scene.startsWith("contracts-")
                        ? "#contracts-ready"
                        : target.scene.startsWith("topup-")
                          ? "#topup-ready"
                          : target.scene === "ledger-loading"
                            ? ".billing-ledger .lyx-skeleton"
                            : target.scene.startsWith("ledger-") && target.scene !== "ledger-entry"
                              ? "#ledger-ready"
                              : "#billing-ready"
                    : target.kind === "publish"
                      ? "#publish-ready"
                      : target.kind === "order" || target.kind === "order-reference"
                        ? target.scene.startsWith("my-dramas-")
                          ? "#my-dramas-ready"
                          : "#order-ready"
                        : target.kind === "asset-home"
                          ? "#asset-home-ready"
                          : target.kind === "trailer"
                            ? target.scene === "trailer-inline-landscape"
                              ? "#catalog-ready"
                              : "#trailer-ready"
                            : target.kind === "catalog"
                              ? "#catalog-ready"
                              : target.kind === "search"
                                ? "#search-ready"
                                : target.kind === "asset-upload"
                                  ? target.scene.startsWith("asset-uploader-")
                                    ? ".asset-uploader#asset-uploader-ready"
                                    : target.scene.endsWith("loading")
                                      ? ".asset-upload .lyx-skeleton"
                                      : ".asset-upload#asset-upload-ready"
                                  : target.kind === "asset" || target.kind === "asset-action"
                                    ? target.scene === "asset-lib-loading"
                                      ? ".asset-lib .lyx-skeleton"
                                      : "#asset-ready"
                                    : target.kind === "message"
                                      ? target.scene === "messages-loading"
                                        ? ".messages-page .lyx-skeleton"
                                        : "#messages-ready"
                                      : target.kind === "delivery"
                                        ? "#delivery-ready"
                                        : target.scene === "login-empty" ||
                                            target.scene === "login-unavailable"
                                          ? ".account-login .lyx-empty"
                                          : "#account-ready",
        )
        .waitFor({ state: "visible", timeout: 15_000 });
      if (target.kind === "billing" && target.scene.startsWith("invoice-"))
        await runInvoiceRegression(page, target.scene);
      if (target.kind === "billing" && target.scene.startsWith("contracts-")) {
        if (target.scene.startsWith("contracts-license-"))
          await runLicenseContractsRegression(page, target.scene);
        else await runContractsRegression(page, target.scene, outDir);
      }
      if (target.kind === "billing" && target.scene.startsWith("ledger-"))
        await runLedgerRegression(page, target.scene);
      if (
        target.kind === "billing" &&
        (target.scene === "plan-pick-no-channels" ||
          target.scene === "plan-renew" ||
          target.scene.startsWith("plan-upgrade") ||
          target.scene === "wallet-upgrade-highest")
      )
        await runPlanPickRegression(page, target.scene);
      if (target.kind === "billing" && target.scene.startsWith("topup-"))
        await runTopupRegression(page, target.scene);
      if (target.kind === "search") await searchRegression(page, target.scene);
      if (target.kind === "trailer") await trailerRegression(page, target.scene);
      if (target.kind === "settings") await settingsRegression(page, target.scene);
      if (target.kind === "portal-approval") await portalApprovalRegression(page, target.scene);
      if (target.kind === "tenant") await tenantRegression(page, target.scene);
      if (target.kind === "asset") await assetRegression(page, target.scene, origin);
      if (target.kind === "asset-home") await homeAssetsRegression(page, target.scene);
      if (target.kind === "asset-upload") await assetUploadRegression(page, target.scene);
      if (target.kind === "asset-action") await assetActionRegression(page, target.scene);
      if (target.kind === "order-reference")
        await orderReferenceRegression(page, target.scene, origin);
      if (target.kind === "publish" && target.scene === "accounts-bind") {
        await page.locator(".accounts-page .lyx-button").filter({ hasText: "绑定新账号" }).click();
        await page.locator(".accounts-page__form").waitFor({ state: "visible" });
      }
      if (target.kind === "message") {
        if (target.scene === "messages-loading") {
          await expect(page.locator(".messages-page .lyx-skeleton")).toBeVisible();
          await expect(page.getByText("暂无消息", { exact: true })).toHaveCount(0);
        }
        if (target.scene === "messages-error") {
          await expect(page.getByText("网络异常，请检查网络后重试", { exact: true })).toBeVisible();
          await expect(page.getByText("重新加载", { exact: true })).toBeVisible();
          await expect(page.getByText("暂无消息", { exact: true })).toHaveCount(0);
        }
        if (target.scene === "messages-category") {
          await page.locator(".lyx-filter-chips__item").filter({ hasText: "审核" }).click();
          await expect(page.locator(".messages-page__row")).toHaveCount(1);
          await expect(page.locator(".messages-page__row")).toContainText("门店审核通过");
        }
        if (target.scene === "messages-more") {
          const activePage = page.locator(".taro_page_stationed:not(.taro_page_shade)");
          const more = page
            .locator(".messages-page .lyx-button")
            .filter({ hasText: "继续查看消息" });
          const cursorCalls = () =>
            page.evaluate(() =>
              (globalThis.__LYX_MESSAGE_CALLS__ ?? []).filter((call) => {
                const url = new URL(call.path, "http://local");
                return url.pathname === "/m/messages" && url.searchParams.has("cursor");
              }),
            );
          const assertCursor = async () => {
            const calls = await cursorCalls();
            expect(calls).toHaveLength(1);
            expect(calls[0].method).toBe("GET");
            expect([...new URL(calls[0].path, origin).searchParams]).toEqual([
              ["tab", "all"],
              ["limit", "20"],
              ["cursor", "opaque+/=page2"],
            ]);
          };
          const scrollPage = async (bottom) => {
            await activePage.evaluate((node, toBottom) => {
              node.removeAttribute("data-shot-scroll");
              node.addEventListener("scroll", () => node.setAttribute("data-shot-scroll", "done"), {
                once: true,
              });
              node.scrollTo(0, toBottom ? node.scrollHeight : 0);
            }, bottom);
            await expect(activePage).toHaveAttribute("data-shot-scroll", "done");
          };
          await expect(page.locator(".messages-page__row")).toHaveCount(20);
          const height = await activePage.evaluate((node) => Math.ceil(node.scrollHeight));
          await page.setViewportSize({ width: VIEWPORT.width, height: height + VIEWPORT.height });
          await expect(more).toBeInViewport({ ratio: 1 });
          expect(await activePage.evaluate((node) => node.scrollTop)).toBe(0);
          expect(await cursorCalls()).toHaveLength(0);
          await page
            .locator(".messages-page .lyx-button")
            .filter({ hasText: "继续查看消息" })
            .click();
          await expect(page.locator(".messages-page__row")).toHaveCount(24);
          await assertCursor();
          await page.setViewportSize(VIEWPORT);
          await page.reload({ waitUntil: "networkidle" });
          await page.locator("#messages-ready").waitFor({ state: "visible", timeout: 15_000 });
          await expect(page.locator(".messages-page__row")).toHaveCount(20);
          expect(await cursorCalls()).toHaveLength(0);
          await scrollPage(true);
          await expect(page.locator(".messages-page__row")).toHaveCount(24);
          await assertCursor();
          await scrollPage(false);
          await scrollPage(true);
          await assertCursor();
          expect(page.viewportSize()).toEqual(VIEWPORT);
        }
        if (target.scene === "messages-all-read") {
          await page.locator(".messages-page__action").filter({ hasText: "全部已读" }).click();
          await expect(page.locator(".messages-page__toolbar")).toContainText("未读 0 条");
          const writes = await page.evaluate(() =>
            globalThis.__LYX_MESSAGE_CALLS__.filter((call) => call.path === "/m/messages/read"),
          );
          if (
            writes.length !== 2 ||
            writes[0].key !== writes[1].key ||
            writes[0].data.upToMessageId !== writes[1].data.upToMessageId
          )
            throw new Error("全读网络重试未保持同一边界/幂等键");
        }
        if (target.scene === "messages-empty")
          await expect(page.getByText("暂无消息", { exact: true })).toBeVisible();
        if (
          target.scene === "messages-clerk" &&
          (await page.locator(".messages-page__row").allTextContents()).some((text) =>
            text.includes("积分变动"),
          )
        )
          throw new Error("店员消息出现老板财务文案");
        if (target.scene === "messages-no-store") {
          const headers = await page.evaluate(() => globalThis.__LYX_MESSAGE_HEADERS__);
          if (!headers.length || headers.some((item) => item.storeId !== undefined))
            throw new Error("无店场景仍发送门店头");
          await expect(page.getByText("账号安全提醒", { exact: true })).toBeVisible();
        }
        if (target.scene === "messages-unavailable") {
          await page.locator(".messages-page__row").first().click();
          await expect(
            page.getByText("该内容暂不可访问，消息仍会保留", { exact: true }),
          ).toBeVisible();
          await page.locator(".messages-page__action").filter({ hasText: "订阅通知设置" }).click();
          await expect(page.getByText("暂不可用", { exact: true })).toBeVisible();
          await expect(page.locator(".lyx-sheet-popup")).toBeInViewport({ ratio: 1 });
        }
      }
      if (target.kind === "delivery") {
        if (target.scene === "plan-change") {
          await page.locator(".lyx-button").filter({ hasText: "联系服务经理修改" }).click();
          await page.locator(".lyx-sheet .lyx-chip").first().click();
          await page.locator(".lyx-sheet textarea").fill("请调整到月底上线");
          await page.waitForTimeout(350);
        }
        if (target.scene === "sample-viewed") {
          await page.waitForFunction(
            () =>
              !globalThis.document
                .querySelector(".lyx-checkbox")
                ?.classList.contains("lyx-checkbox--disabled"),
          );
          await page.locator(".lyx-checkbox").click();
          const calls = await page.evaluate(() => globalThis.__LYX_DELIVERY_CALLS__);
          if (
            calls.filter((c) => c.path.endsWith("/sample")).length !== 1 ||
            calls.some((c) => c.path.endsWith("/download-urls"))
          )
            throw new Error("样片应在小程序内查看并自主勾选，不应调用下载签名");
        }
        await page.waitForTimeout(2100);
        if (target.scene === "sample-unsaved") {
          if (
            (await page.locator(".lyx-checkbox--checked").count()) ||
            !(await page.locator(".lyx-footer-bar .lyx-button--disabled").count())
          )
            throw new Error("未勾选我已查看即可确认样片");
        }
      }
      if (target.kind === "delivery") {
        if (target.scene === "tasks-submit") {
          await page.locator(".lyx-button").filter({ hasText: "回填上线链接" }).first().click();
          await page.locator(".lyx-sheet input").nth(0).fill("https://example.test/collection");
          await page.locator(".lyx-sheet input").nth(1).fill("30");
          await page.locator(".lyx-sheet input").nth(2).fill("2026-10-07");
          await page.waitForTimeout(350);
        }
        if (target.scene === "downloads-expired") {
          if ((await page.locator(".lyx-button--disabled").count()) !== 60)
            throw new Error("过期授权可保存");
        }
        if (target.scene === "downloads-default") {
          for (let n = 0; n < 2; n++) {
            await page.locator(".lyx-button").filter({ hasText: "存到相册" }).first().click();
            await page.locator(".lyx-button--loading").waitFor({ state: "hidden" });
          }
          const calls = await page.evaluate(() =>
            globalThis.__LYX_DELIVERY_CALLS__.filter((c) => c.path.endsWith("download-urls")),
          );
          if (
            calls.length !== 2 ||
            calls.some((c) => c.key || c.data?.kind !== "episode" || c.data?.episodeNo !== 1)
          )
            throw new Error("逐集保存没有每次独立签名");
          await page.waitForTimeout(2100);
        }
      }
      if (target.kind === "catalog") {
        if (target.scene === "cart-default")
          await page.locator(".cart-page__row .lyx-checkbox").first().click();
        if (target.scene === "cart-price-changed") {
          await page
            .locator(".cart-page__actions .lyx-button")
            .filter({ hasText: "确认新价格" })
            .click();
          await page.getByText("确认价格", { exact: true }).waitFor({ state: "visible" });
          await page.waitForTimeout(350);
        }

        if (target.scene === "mall-end") {
          await page.getByText("继续向下浏览", { exact: true }).click();
          await page.getByText("没有更多了", { exact: true }).scrollIntoViewIfNeeded();
        }
        if (target.scene === "mall-empty") {
          await page.getByText("暂无分类", { exact: true }).click();
          await page.getByText("没有符合条件的短剧", { exact: true }).waitFor({ state: "visible" });
        }
        if (target.scene.endsWith("clerk")) {
          const cartCalls = await page.evaluate(() =>
            Object.entries(globalThis.__LYX_CATALOG_COUNTS__ ?? {})
              .filter(([key]) => key.includes("/m/cart-items"))
              .reduce((sum, [, n]) => sum + n, 0),
          );
          if (cartCalls !== 0) throw new Error("店员场景触发了cart请求");
        }
      }
      if (target.scene.startsWith("bank-")) {
        await page.locator(".lyx-button").filter({ hasText: "对公转账" }).click();
        await page.locator(".lyx-button").filter({ hasText: "确认付款" }).click();
        await page.getByText("选择转账凭证", { exact: true }).waitFor({ state: "visible" });
        if (target.scene === "bank-selected") {
          await page.getByText("选择转账凭证", { exact: true }).click();
          await page
            .locator(".billing-receipt .lyx-button")
            .filter({ hasText: "提交转账凭证" })
            .waitFor({ state: "visible" });
          await page.waitForFunction(() => {
            const button = globalThis.document.querySelector(".billing-receipt .lyx-button");
            return button && !button.classList.contains("lyx-button--disabled");
          });
          await page.waitForTimeout(300);
        }
        await page.waitForTimeout(500);
      }
      if (target.scene.startsWith("login")) {
        if (target.scene === "login-empty" || target.scene === "login-unavailable") {
          const message =
            target.scene === "login-empty"
              ? "登录协议暂不可用，请稍后重试"
              : "暂时无法加载，请重试";
          await expect(page.getByText(message, { exact: true })).toBeVisible();
          await expect(page.locator(".lyx-skeleton")).toHaveCount(0);
          await page.locator(".account-login .lyx-empty .lyx-button").click();
          await expect(page.getByText(message, { exact: true })).toBeVisible();
        } else if (target.scene === "login-checked")
          await page.getByText("我已阅读并同意", { exact: true }).click();
        else await page.locator(".lyx-button").filter({ hasText: "手机号快捷登录" }).click();
      }
      if (target.scene === "store-switch")
        await page.locator(".lyx-text-button").filter({ hasText: "切换门店" }).click();
      if (target.scene === "reconsent")
        await page.getByText("请确认更新后的协议", { exact: true }).waitFor({ state: "visible" });
      if (target.scene === "store-switch" || target.scene === "reconsent")
        await page.waitForTimeout(400);
      if (target.kind === "profile") {
        if (target.scene === "basic-normal") {
          await page.locator("input").first().fill("邻里咖啡新店");
          await page.locator(".lyx-button").filter({ hasText: "保存草稿" }).click();
          await page.locator(".lyx-button--loading").waitFor({ state: "hidden" });
          const body = await page.evaluate(
            () =>
              globalThis.__LYX_PROFILE_CALLS__.find(
                (call) => call.path === "/m/store-profile/basic" && call.method === "PATCH",
              )?.data,
          );
          if (
            body?.brandName !== "邻里咖啡新店" ||
            body?.draft !== true ||
            body?.lockVersion !== 1 ||
            body?.address?.latitude !== null ||
            body?.address?.longitude !== null ||
            body?.address?.poiName !== null ||
            body?.businessHours?.[0]?.start !== "09:00"
          )
            throw new Error("基础信息保存未按当前DTO发送");
          await taroPage.evaluate((node) => {
            node.scrollTop = 0;
          });
        }
        if (target.scene === "store-normal" || target.scene === "service-normal") {
          const media = target.scene === "store-normal";
          await page.locator(".lyx-button").filter({ hasText: "保存草稿" }).click();
          await page.locator(".lyx-button--loading").waitFor({ state: "hidden" });
          const body = await page.evaluate(
            (path) =>
              globalThis.__LYX_PROFILE_CALLS__.find(
                (call) => call.path === path && call.method === "PATCH",
              )?.data,
            media ? "/m/store-profile/media" : "/m/store-profile/service",
          );
          if (
            body?.draft !== true ||
            body?.lockVersion !== 1 ||
            (media
              ? body?.groups?.interior?.length !== 3
              : body?.serviceItems?.[0]?.priceFen !== 2800 ||
                body?.sellingPointCodes?.[0] !== "fresh")
          )
            throw new Error("建档保存未按当前DTO发送");
          await taroPage.evaluate((node) => {
            node.scrollTop = 0;
          });
        }
        if (target.scene === "cert-missing") {
          await page.locator(".lyx-checkbox").filter({ hasText: "我确认所填信息" }).click();
          await expect(
            page.locator(".lyx-checkbox").filter({ hasText: "我确认所填信息" }),
          ).toHaveClass(/lyx-checkbox--checked/);
          await page.locator(".lyx-button").filter({ hasText: "提交资质审核" }).click();
          const missing = page.getByText("请补充门店必填资料", { exact: true });
          await missing.waitFor({ state: "visible" });
          await expect(page).toHaveURL(/sub\/profile\/cert\/index/);
          await missing.scrollIntoViewIfNeeded();
        }
        if (target.scene === "review-rejected")
          await page
            .locator(".taro_page_stationed:not(.taro_page_shade) .lyx-card")
            .filter({ has: page.locator(".lyx-card__title", { hasText: /^审核进度$/ }) })
            .getByText("证照不清晰", { exact: true })
            .waitFor({ state: "visible" });
      }
    }
    if (target.kind === "catalog") await searchEntryRegression(page, target.scene);
    if (errors.length > 0) throw new Error(`页面报错：${errors[0]}`);
    if (target.fullPage) {
      // 页面上开着弹层时，等它的进场动画走完
      if ((await page.locator(".nut-overlay").count()) > 0) await page.waitForTimeout(500);
      // Taro 的 H5 页面在自己的容器里滚动，整页截图要先把视口撑到内容那么高
      const height = await taroPage.evaluate((node) => Math.ceil(node.scrollHeight));
      await page.setViewportSize({ width: VIEWPORT.width, height: Math.max(height, 200) });
      // 视口刚撑高，新露出来的那一段可能还没重画：并着截、机器忙的时候截到过上一屏的残影（W0-29），等一下再截
      await page.waitForTimeout(200);
    }
    const file = path.join(outDir, `${target.file}.png`);
    await page.screenshot({ path: file });
    if (target.kind === "component" && target.file === "gallery__Cover")
      await coverRegression(page);
    if (target.kind === "ad") await adRegression(page, target.scene);
    if (target.kind === "delivery") await deliveryRegression(page, target.scene);
    if (target.kind === "order" && !target.scene.startsWith("checkout-ads"))
      await orderRegression(page, target.scene);
    if (target.kind === "order") await m5OrderRegression(page, target.scene);
    if (target.kind === "delivery") await m5SampleRegression(page, target.scene);
    if (target.kind === "order" && target.scene === "order-detail-producing")
      await deliveryNavigationRegression(
        page,
        path.join(outDir, "delivery__order-entry-sample.png"),
      );
    if (target.kind === "publish") await publishRegression(page, target.scene);
    if (target.kind === "catalog") {
      if (target.scene === "cart-default") {
        if (!(await page.locator(".cart-page__total").innerText()).includes("900 积分"))
          throw new Error("选择合计必须使用服务端S900");
        await page.locator(".cart-page__row .lyx-checkbox").first().click();
        if (!(await page.locator(".cart-page__total").innerText()).includes("0 积分"))
          throw new Error("复选项必须可以取消");
      }
      if (target.scene === "cart-price-changed") {
        const before = await page.evaluate(
          () => globalThis.__LYX_CATALOG_COUNTS__["GET /m/cart-items"],
        );
        await page.locator(".lyx-sheet .lyx-button").filter({ hasText: "确认价格" }).click();
        await page.getByText("网络暂时中断，请重试", { exact: true }).waitFor({ state: "visible" });
        await page.locator(".lyx-sheet .lyx-button").filter({ hasText: "确认价格" }).click();
        await page.getByText("确认新价格", { exact: true }).waitFor({ state: "hidden" });
        const result = await page.evaluate(() => ({
          calls: globalThis.__LYX_CATALOG_MUTATIONS__,
          reads: globalThis.__LYX_CATALOG_COUNTS__["GET /m/cart-items"],
        }));
        if (
          result.calls.length !== 2 ||
          result.calls[0].key !== result.calls[1].key ||
          result.calls[1].data.acceptedPricePoints !== 1200 ||
          result.reads <= before
        )
          throw new Error("P/samekey/C50重放GET验收不成立");
      }
      if (target.scene === "cart-invalid") {
        await page
          .locator(".cart-page__actions .lyx-button")
          .filter({ hasText: "移出选剧单" })
          .first()
          .click();
        await page.locator(".lyx-sheet .lyx-button").filter({ hasText: "确认移出" }).click();
        await page.getByText("已下架，请移出选剧单", { exact: true }).waitFor({ state: "hidden" });
        if ((await page.locator(".cart-page__row").count()) !== 1)
          throw new Error("真实删除后列表未刷新");
      }
      if (target.scene === "detail-owner") {
        await page.locator(".detail-page .lyx-button").filter({ hasText: "加入选剧单" }).click();
        await page.getByText("已在选剧单", { exact: true }).waitFor({ state: "visible" });
        await page.waitForFunction(
          () => globalThis.__LYX_CATALOG_COUNTS__["GET /m/cart-items"] >= 1,
        );
        await page.locator(".detail-page .lyx-button").filter({ hasText: "已在选剧单" }).click();
        await page.waitForFunction(
          () => globalThis.__LYX_CATALOG_COUNTS__["GET /m/cart-items"] >= 2,
        );
        if (
          (await page.evaluate(() => globalThis.__LYX_CATALOG_COUNTS__["POST /m/cart-items"])) !== 2
        )
          throw new Error("natural重复加入没有真实回放");
      }
      if (
        target.scene === "home-clerk" &&
        (await page.getByText("上线概览", { exact: true }).count())
      )
        throw new Error("店员首页出现owner数据");
      if (
        target.scene === "home-guest" &&
        (await page.getByText("可用积分", { exact: true }).count())
      )
        throw new Error("游客首页出现财务数据");
    }
    if (target.scene === "profile-not-started") {
      if (
        await page.evaluate(() =>
          globalThis.__LYX_PROFILE_CALLS__.some((call) => call.path === "/m/entities"),
        )
      )
        throw new Error("打开建档首页不应创建主体");
      await page.locator(".lyx-button").filter({ hasText: "开始建档" }).click();
      await page.getByText("建档完成度", { exact: true }).waitFor({ state: "visible" });
      if (
        (await page.evaluate(
          () =>
            globalThis.__LYX_PROFILE_CALLS__.filter((call) => call.path === "/m/entities").length,
        )) !== 1
      )
        throw new Error("开始建档须只创建一次");
    }
    if (target.scene === "cert-normal") {
      await profileContactRegression(page);
      await profileAuthorizationRegression(page);
      await page.locator(".lyx-checkbox:visible").filter({ hasText: "我确认所填信息" }).click();
      await expect(
        page.locator(".lyx-checkbox:visible").filter({ hasText: "我确认所填信息" }),
      ).toHaveClass(/lyx-checkbox--checked/);
      await page.locator(".lyx-button:visible").filter({ hasText: "提交资质审核" }).click();
      await page
        .getByText("信息确认已更新，请刷新后重新阅读并确认", { exact: true })
        .waitFor({ state: "visible" });
      await page.locator(".lyx-text-button").filter({ hasText: "刷新并核对" }).click();
      await page.getByText("确认版本：2", { exact: true }).waitFor({ state: "visible" });
      const submit = page.locator(".lyx-button:visible").filter({ hasText: "提交资质审核" });
      if (!(await submit.getAttribute("class"))?.includes("lyx-button--disabled"))
        throw new Error("声明更新后须重新勾选");
      await page.locator(".lyx-checkbox:visible").filter({ hasText: "我确认所填信息" }).click();
      await expect(
        page.locator(".lyx-checkbox:visible").filter({ hasText: "我确认所填信息" }),
      ).toHaveClass(/lyx-checkbox--checked/);
      await page.evaluate(() =>
        globalThis.__LYX_PROFILE_CONTROL__.authorization.failNextRedirect(),
      );
      await submit.dblclick();
      await page
        .getByText("资料已保存，页面跳转失败，请点击下方重试", { exact: true })
        .waitFor({ state: "visible" });
      await expect(page).toHaveURL(/sub\/profile\/cert\/index/);
      await page.locator(".lyx-text-button").filter({ hasText: "重新进入审核进度" }).click();
      await expect(page).toHaveURL(/sub\/profile\/review\/index/);
      await profilePageReady(page, "review");
      await page.getByText("平台审核中", { exact: true }).waitFor({ state: "visible" });
      const submitted = await page.evaluate(() =>
        globalThis.__LYX_PROFILE_CALLS__
          .filter((call) => call.path === "/m/store-profile/qualification/submit")
          .map((call) => call.data.declarationVersion),
      );
      if (JSON.stringify(submitted) !== JSON.stringify(["1", "2"]))
        throw new Error("提交没有携带本次声明版本");
      await page.evaluate(() => globalThis.__LYX_PROFILE_CONTROL__.authorization.enter());
      await profilePageReady(page, "cert");
      await profileContextRegression(page, "cert");
    }
    if (target.scene === "cert-sheet")
      await profileCertificateSheetRegression(
        page,
        path.join(outDir, "profile__cert-sheet-bottom.png"),
      );
    if (["basic-normal", "store-normal", "service-normal"].includes(target.scene))
      await profileEditRegression(page, target.scene);
    if (
      [
        "profile-missing-items",
        "service-no-points",
        "service-disabled-points",
        "cert-declaration",
      ].includes(target.scene)
    )
      await profileMissingRegression(page, target.scene);
    if (errors.length > 0) throw new Error(`页面报错：${errors[0]}`);
    console.log(`已出图 ${path.relative(appRoot, file)}`);
  } catch (error) {
    failed.push(`${target.label}：${String(error.message)}`);
  }
  await page.close();
  await isolated?.close();
}
// 一张图的时间大半花在等（等网络空闲、等动画），几页并着截；每页各用各的标签页，互不影响
const queue = [...targets];
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (let target = queue.shift(); target; target = queue.shift()) await shoot(target);
  }),
);
await browser.close();
server.close();
if (failed.length > 0) fail(`有页面没出图。\n  ${failed.join("\n  ")}`, 1);
console.log(
  `小程序截图：${targets.length} 张，宽 ${VIEWPORT.width}，在 apps/weapp/shots/dist/png/`,
);
