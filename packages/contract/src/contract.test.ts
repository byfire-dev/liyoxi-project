// 契约自测（任务书 W0-08 第 7 节第 1–6 条）。段落标题里的“验收 N”对应任务书的验收编号。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { OpenAPIHono, createRoute } from "@hono/zod-openapi";
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from "vitest";
// 包自己的子路径，按使用方的写法引：exports 配错了这里过不了类型检查
import type { CommonErrorSymbol as SubpathErrorSymbol } from "@liyoxi/contract/errors";
import * as adminQueries from "@liyoxi/contract/queries/admin";
import type { components as AdminComponents } from "@liyoxi/contract/types/admin";
import type { components as MerchantComponents } from "@liyoxi/contract/types/merchant";
import type { components as PortalComponents } from "@liyoxi/contract/types/portal";

import { GENERATED_DIR, generate, renderGenerated } from "../scripts/generate.js";
import * as fixtures from "./__fixtures__/routes.js";
import { importsReachableFrom } from "./__fixtures__/import-scan.js";
import * as contract from "./index.js";
import {
  COMMON_ERRORS,
  COMMON_ERROR_DETAILS,
  COMMON_ERROR_SYMBOLS,
  ContractRouteError,
  HTTP_STATUSES,
  READ_IDEMPOTENT_REASON,
  adminRoute,
  allMetaOnlyRoutes,
  allRegistryOnly,
  allRoutes,
  defineRouteRegistry,
  findUnregisteredRoutes,
  hookRoute,
  merchantRoute,
  okResponse,
  portalRoute,
  registryOnly,
  routeRegistry,
  z,
  type CommonErrorDetails,
  type CommonErrorSymbol,
  type DictRef,
  type ErrorBody,
} from "./index.js";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(packageDir, "../..");

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** 深度优先走一遍文档里的每个对象节点 */
function walk(value: unknown, visit: (node: Node) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
    return;
  }
  if (!isNode(value)) return;
  visit(value);
  for (const child of Object.values(value)) walk(child, visit);
}

const allowsNull = (schema: unknown) =>
  isNode(schema) && Array.isArray(schema.type) && schema.type.includes("null");

it("商家字典查询收 1–10 个类型及字面布尔；结构只给商家字段", () => {
  expect(contract.MerchantDictItemListQuerySchema.parse({ typeKey: "industry,region" })).toEqual({
    typeKey: ["industry", "region"],
    includeDisabled: false,
  });
  expect(
    contract.MerchantDictItemListQuerySchema.parse({ typeKey: "industry", includeDisabled: "true" })
      .includeDisabled,
  ).toBe(true);
  for (const query of [
    { typeKey: "" },
    { typeKey: Array(11).fill("industry").join(",") },
    { typeKey: "industry", includeDisabled: "1" },
    { typeKey: "industry", includeDisabled: true },
  ])
    expect(contract.MerchantDictItemListQuerySchema.safeParse(query).success).toBe(false);
  expect(
    contract.MerchantDictItemViewSchema.parse({
      code: "C01",
      parentCode: null,
      name: "行业",
      description: null,
      tags: [],
      ext: {},
      position: 0,
      isSelectable: true,
      isEnabled: true,
      internal: "hidden",
    }),
  ).not.toHaveProperty("isEnabled");
});

describe("验收 2：通用错误码与登记表对账", () => {
  /** docs/api/registry-errors.md 第 1 节的表：符号、数值、HTTP、可重试 */
  function registryRows() {
    const text = readFileSync(join(repoRoot, "docs/api/registry-errors.md"), "utf8");
    const section = text.slice(text.indexOf("\n## 1. "), text.indexOf("\n## 2. "));
    return section
      .split("\n")
      .map((line) => /^\| `([A-Z_]+)` \| (\d+) \| (\d+) \| (是|否|—) \|/.exec(line))
      .filter((match) => match !== null)
      .map((match) => ({
        symbol: match[1],
        code: Number(match[2]),
        http: Number(match[3]),
        // “—”取 false（任务书 W0-08 第 11 节第 3 项）
        retryable: match[4] === "是",
      }));
  }

  it("28 行，符号、数值、HTTP、可重试 0 差异，行序一致", () => {
    const rows = registryRows();
    expect(rows).toHaveLength(28);
    const ours = COMMON_ERROR_SYMBOLS.map((symbol) => ({
      symbol,
      code: COMMON_ERRORS[symbol].code,
      http: COMMON_ERRORS[symbol].http,
      retryable: COMMON_ERRORS[symbol].retryable,
    }));
    expect(ours).toEqual(rows);
  });

  it("符号与数值各自不重复；数值五位；HTTP 在约定 C24 之内；默认文案不为空", () => {
    const rows = registryRows();
    expect(new Set(rows.map((row) => row.symbol)).size).toBe(28);
    expect(new Set(rows.map((row) => row.code)).size).toBe(28);
    const defs = Object.values(COMMON_ERRORS);
    expect(new Set(defs.map((item) => item.code)).size).toBe(28);
    for (const [symbol, item] of Object.entries(COMMON_ERRORS)) {
      expect(symbol).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(String(item.code)).toMatch(/^\d{5}$/);
      expect(HTTP_STATUSES).toContain(item.http);
      expect(item.message.trim().length, symbol).toBeGreaterThan(0);
    }
  });

  it("可重试为真的只有约定 C26 列的六个", () => {
    const retryable = COMMON_ERROR_SYMBOLS.filter((symbol) => COMMON_ERRORS[symbol].retryable);
    expect(retryable.sort()).toEqual([
      "BUSY",
      "IDEMPOTENCY_IN_PROGRESS",
      "MAINTENANCE",
      "PROVIDER_UNAVAILABLE",
      "RATE_LIMITED",
      "UPSTREAM_TIMEOUT",
    ]);
  });

  it("带 details 的码：纯常量一侧与 Zod 一侧的符号、类型一致", () => {
    const flagged = COMMON_ERROR_SYMBOLS.filter((symbol) => COMMON_ERRORS[symbol].hasDetails);
    expect(flagged.sort()).toEqual(["CONSENT_REQUIRED", "REMINDED_TODAY", "VERSION_CONFLICT"]);
    expect(Object.keys(COMMON_ERROR_DETAILS).sort()).toEqual(flagged);
    type Inferred = {
      [K in keyof typeof COMMON_ERROR_DETAILS]: z.infer<(typeof COMMON_ERROR_DETAILS)[K]>;
    };
    expectTypeOf<Inferred>().toEqualTypeOf<CommonErrorDetails>();
    expect(
      COMMON_ERROR_DETAILS.REMINDED_TODAY.safeParse({
        scene: "confirm_plan",
        nextAvailableDate: "2026-10-05",
      }).success,
    ).toBe(true);
    // 约定 C52：details 带库里的最新版本，键是请求里的版本字段名（例外的列用各自的字段名）
    for (const details of [{ lockVersion: 3 }, { draftLockVersion: 0 }]) {
      expect(COMMON_ERROR_DETAILS.VERSION_CONFLICT.parse(details)).toEqual(details);
    }
    for (const bad of [{ lockVersion: "3" }, { lockVersion: -1 }, { lockVersion: 1.5 }]) {
      expect(COMMON_ERROR_DETAILS.VERSION_CONFLICT.safeParse(bad).success).toBe(false);
    }
    const consent = {
      pendingConsents: [
        {
          agreementKey: "user",
          name: "《用户协议》",
          agreementVersionId: "01928e77-4000-7000-8000-000000000001",
          versionLabel: "v1.0",
          effectiveAt: "2026-10-06T00:00:00.000Z",
          summary: "用户协议",
        },
      ],
    };
    expect(COMMON_ERROR_DETAILS.CONSENT_REQUIRED.parse(consent)).toEqual(consent);
  });
});

describe("验收 3：样例路由进三份文档", () => {
  let outDir: string;
  const docs: Record<string, Node> = {};
  const types: Record<string, string> = {};

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), "lyx-contract-"));
    await generate({ outDir, routes: fixtures.sampleRegistry.routes });
    for (const name of ["merchant", "admin", "portal"]) {
      docs[name] = JSON.parse(readFileSync(join(outDir, `${name}.openapi.json`), "utf8")) as Node;
      types[name] = readFileSync(join(outDir, `${name}.d.ts`), "utf8");
    }
  });
  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  const operationsOf = (doc: Node) =>
    Object.entries(doc.paths as Record<string, Record<string, Node>>).flatMap(([path, item]) =>
      Object.entries(item).map(([method, operation]) => ({ path, method, operation })),
    );

  it("三份文档各含且只含自己那一条", () => {
    const summary = Object.fromEntries(
      Object.entries(docs).map(([name, doc]) => [
        name,
        operationsOf(doc).map(
          (item) => `${item.method} ${item.path} ${String(item.operation.operationId)}`,
        ),
      ]),
    );
    expect(summary).toEqual({
      merchant: ["patch /api/v1/m/fixture-things/{fixtureThingId} m.fixtureThing.update"],
      admin: ["get /api/v1/admin/fixture-things admin.fixtureThing.list"],
      portal: ["get /api/v1/portal/fixture-things portal.fixtureThing.list"],
    });
  });

  it("回调与探活不出现在任何一份里", () => {
    // 文档自带一个顶层键 webhooks，所以按“路径段、operationId 前缀、探活名”来认
    const leaked = /\/hooks\/|hooks\.[a-z]|healthz/;
    for (const name of Object.keys(docs)) {
      const text = readFileSync(join(outDir, `${name}.openapi.json`), "utf8");
      expect(leaked.test(text), `${name}.openapi.json`).toBe(false);
      expect(leaked.test(types[name]!), `${name}.d.ts`).toBe(false);
    }
    expect(readdirSync(outDir).sort()).toEqual([
      "admin.d.ts",
      "admin.openapi.json",
      "merchant.d.ts",
      "merchant.openapi.json",
      "portal.d.ts",
      "portal.openapi.json",
      // 路由清单（W0-10）：回调与探活在清单里，但清单不是接口文档，上面的泄漏检查不看它
      "routes.json",
    ]);
  });

  it("路径参数必填且不可为 null", () => {
    const seen: string[] = [];
    const bad: string[] = [];
    walk(Object.values(docs), (node) => {
      if (node.in !== "path") return;
      seen.push(String(node.name));
      if (node.required !== true || allowsNull(node.schema)) bad.push(String(node.name));
    });
    expect(seen).toEqual(["fixtureThingId"]);
    expect(bad).toEqual([]);
  });

  it("数组里引用的组件不登记成可空", () => {
    for (const doc of Object.values(docs)) {
      const schemas = (doc.components as { schemas: Record<string, unknown> }).schemas;
      const nullable = new Set(
        Object.entries(schemas)
          .filter(([, schema]) => allowsNull(schema))
          .map(([name]) => `#/components/schemas/${name}`),
      );
      const bad: string[] = [];
      walk(doc, (node) => {
        if (node.type !== "array" || !isNode(node.items)) return;
        const ref = node.items.$ref;
        if (typeof ref === "string" && nullable.has(ref)) bad.push(ref);
      });
      expect(bad).toEqual([]);
    }
  });

  it("每份文档都登记了通用结构与错误体；错误响应指向 ErrorBody", () => {
    for (const [name, doc] of Object.entries(docs)) {
      const schemas = (doc.components as { schemas: Record<string, unknown> }).schemas;
      expect(Object.keys(schemas), name).toEqual(
        expect.arrayContaining(["DictRef", "ErrorBody", "SentryEnvelope", "FixtureThing"]),
      );
    }
    const [update] = operationsOf(docs.merchant!);
    const responses = update!.operation.responses as Record<string, Node>;
    expect(Object.keys(responses)).toEqual(["200", "400", "404", "409"]);
    expect(JSON.stringify(responses["404"])).toContain("#/components/schemas/ErrorBody");
  });

  it("元数据进了文档：缺省值已补，值为 null 的键不出", () => {
    const [update] = operationsOf(docs.merchant!);
    expect(update!.operation).toMatchObject({
      "x-auth": "member",
      "x-capability": "fixture.manage",
      "x-clerk-view": "none",
      "x-idempotent": "required",
    });
    const [list] = operationsOf(docs.admin!);
    expect(list!.operation).toMatchObject({
      "x-auth": "staff",
      "x-idempotent": "none",
      "x-idempotent-reason": READ_IDEMPOTENT_REASON,
    });
    expect(list!.operation).not.toHaveProperty("x-permission");
    const [cursorList] = operationsOf(docs.portal!);
    expect(cursorList!.operation).toMatchObject({ "x-auth": "portal" });
    expect(cursorList!.operation).not.toHaveProperty("x-capability");
  });

  it("x-open-enum 生成“已知值 | (string & {})”；占位值不进文档（约定 C37）", () => {
    const thing = (docs.admin!.components as { schemas: Record<string, Node> }).schemas
      .FixtureThing!;
    expect((thing.properties as Record<string, Node>).status).toEqual({
      enum: ["draft", "live"],
      type: "string",
      "x-open-enum": true,
    });
    for (const name of Object.keys(docs)) {
      expect(types[name]).toContain('status: "draft" | "live" | (string & {});');
      expect(types[name]).toContain('previousStatus: ("draft" | "live" | (string & {})) | null;');
      expect(types[name]).not.toContain("__lyx_open_enum__");
      expect(JSON.stringify(docs[name])).not.toContain("__lyx_open_enum__");
    }
  });

  it("输出稳定：两次生成字节相同，键有序，结尾换行", async () => {
    const first = await renderGenerated(fixtures.sampleRegistry.routes);
    const reversed = [...fixtures.sampleRegistry.routes].reverse();
    const second = await renderGenerated(reversed);
    expect([...second]).toEqual([...first]);
    for (const [name, content] of first) {
      expect(content.endsWith("\n"), name).toBe(true);
      expect(content, name).toBe(readFileSync(join(outDir, name), "utf8"));
    }
    walk(Object.values(docs), (node) => {
      const keys = Object.keys(node);
      expect(keys).toEqual([...keys].sort());
    });
  });

  it("样例路由能挂到 OpenAPIHono 上，入参按契约校验", async () => {
    const id = "0192a3b4-c5d6-7e8f-9a0b-1c2d3e4f5a6b";
    const app = new OpenAPIHono().openapi(fixtures.sampleMerchantRoute, (c) => {
      const { fixtureThingId } = c.req.valid("param");
      const { priceFen } = c.req.valid("json");
      return c.json(
        {
          code: 0 as const,
          message: "ok" as const,
          data: {
            id: fixtureThingId,
            status: "live" as const,
            previousStatus: null,
            category: null,
            tags: [],
            priceFen,
            createdAt: new Date(0).toISOString(),
          },
        },
        200,
      );
    });
    const call = (path: string, body: unknown) =>
      app.request(path, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const okResult = await call(`/api/v1/m/fixture-things/${id}`, { priceFen: 990, extra: 1 });
    expect(okResult.status).toBe(200);
    expect(await okResult.json()).toMatchObject({ code: 0, data: { id, priceFen: 990 } });
    expect((await call("/api/v1/m/fixture-things/1024", { priceFen: 990 })).status).toBe(400);
    expect((await call(`/api/v1/m/fixture-things/${id}`, { priceFen: 9.9 })).status).toBe(400);
  });
});

describe("提交的生成物（任务书 W0-08 第 11 节第 1 项）", () => {
  it("发布清单可空封面不将旧图片数组的共享ImageRef组件变成可空", () => {
    expect(contract.PublishListViewSchema.shape.cover.safeParse(null).success).toBe(true);
    expect(contract.PublishListAdminViewSchema.shape.cover.safeParse(null).success).toBe(true);
    expect(
      contract.PublishListAdminViewSchema.shape.cover.safeParse({
        fileId: "0192a3b4-c5d6-7e8f-9a0b-1c2d3e4f5a6b",
        url: null,
        expiresAt: null,
      }).success,
    ).toBe(true);
    expectTypeOf<AdminComponents["schemas"]["PublishListAdminView"]["cover"]>().toEqualTypeOf<
      contract.PublishListAdminView["cover"]
    >();
    for (const name of ["admin", "merchant", "portal"]) {
      const doc = JSON.parse(readFileSync(join(GENERATED_DIR, `${name}.openapi.json`), "utf8")) as {
        components: { schemas: Record<string, Node> };
      };
      expect(doc.components.schemas.ImageRef?.type, name).toBe("object");
      if (name !== "admin") {
        const cover = (doc.components.schemas.PublishListView?.properties as Node).cover;
        expect(cover, name).toEqual({
          anyOf: [{ $ref: "#/components/schemas/ImageRef" }, { type: "null" }],
        });
      }
    }
  });

  // 下面这一条钉的是现状，不是长期的黄金条目，后面的包要按新的现状替换它：
  //   - 各域第一个后端 PR 把路由从“只有元数据”换成带结构的：改两个条数与“paths 为空”，
  //     加具名结构时再改组件清单（现在只有 DictRef、ErrorBody、SentryEnvelope）。
  // 这是预期替换，不算“删改已有黄金条目”。替换时把断言换成新的现状（条数、组件名），不要整条删掉。
  // 路由清单本身的条数、与路线图的对账在 src/routes/routes.test.ts 与 pnpm contract:docs-check。
  it("路由都已登记：带结构的 539 条按商家、后台与下载页进入各自文档，回调不进入客户端文档；其余还只有元数据，三份文档都有通用结构与错误体", async () => {
    // W1-03：协议与主体门店 8 条；W1-04：商家会话与当前账号 6 条；W1-01a：后台登录链路 9 条；W1-01b：员工增查与角色只读 4 条；W1-06：审批与字典读侧 4 条；W1-04b：商家字典 1 条；W1-07：文件 9 条；W1-13：内容读侧4条；W1-08a：商家档案13条；W1-11b：付款13条；W1-08b：后台档案6条；W1-14：发布15条；W1-15a：报价与订购2条；W1-15b：选剧单与读侧12条；W1-16a PR1：工单与方案10条；PR2：样片成片包10条；W1-16b：登录逐集下载4条
    // 最新 main 补 W3-01 两条后台文件操作与 W2-21 两条微信回调；W3-11 补站点/Banner/搜索 11 条；W2-03 补员工全量 18 条；W3-02 补批量上传 8 条；W3-10 补版权/调价 9 条；W2-12 PR2 补协议管理 8 条；W3-09 补短剧生命周期 19 条。
    // 已合 main 补素材/需求 20 条；W3-15 补原 ASR 回调的正式结构 1 条。
    // 已合主体成员/邀请补 9 条；门店停用及恢复补 store.archive、store.restore 各 1 条，旧黄金按正式生成物对齐。
    // 已合 M2/M3/M4 补 94 条具名路由；完整清单继续逐项精确匹配，已有条目未删除。
    // W4-05 补套餐周期清单、摘要、详情和补发提醒四条。
    // W4-08 补积分调整、延长审批与账户/流水十七条，旧具名结构集合保持。
    // W4-07 最后后台报价一条，复用PlanQuote/PurchasePolicy并只增本片结构。
    // W4-10 补十三条后台现金退款与一条真实微信退款回调，保留其余全部具名契约。
    // W4-11 仅补四条付款差异接口与PaymentExceptionDetail。
    // W4-12 仅补两条对账接口与ReconDayRow/ReconMonth。
    // W5-01 补取消执行一条及完整CancelRequestDetail；W5-02 补其余九条及Card/Summary，原条目保持。
    // W5-03 PR2 补活动流、指派、纠偏/求值、返工/改期、催办与补发十一条，旧具名结构不减少。
    // W5-04 补制作人工入口四条、素材两条及下载历史一条；旧路由与具名结构保持。
    // W5-05 补样片compose/markSent、后台试算及订单活动四条，保留原精确清单。
    // W5-07 补授权书查询、下载、更正、作废与重渲八条，原精确清单保持。
    // W5-08 补商家广告/播放九条、后台广告取消两条及样片代录修改一条，原精确清单保持。
    // W5-09 补原后台广告十条：typed 475+10=485、meta-only 189-10=179；商家 paths 122 保持，后台 310+10=320。
    // W5-09 只增后台广告相关具名结构；原所有条目继续保留。
    // W5-09 PR2 将十条既有广告meta-only落为typed：475+10=485、189-10=179，后台十个新唯一path：310+10=320。
    // W6-05：10条票据/会话落为typed；W6-06按Q9移出2条未实现样片登记，typed仍495、meta-only167。
    // W6-02：9条发布清单/上线工作台资源落为typed；495+9=504，167-9=158，原具名结构保留。
    // W6-03：巡检与账号健康12条落为typed；495+12=507，meta-only167-12=155。
    // 两包合流：495+9+12=516，meta-only167-9-12=146；所有原具名结构和精确集合保留。
    expect(allRoutes.map((route) => route.operationId).sort()).toEqual([
      "admin.accountChangeRequest.approve",
      "admin.accountChangeRequest.create",
      "admin.accountChangeRequest.get",
      "admin.accountChangeRequest.list",
      "admin.accountChangeRequest.reject",
      "admin.accountChangeRequest.withdraw",
      "admin.ad.adVersion.create",
      "admin.ad.assign",
      "admin.ad.cancelQuote",
      "admin.ad.cancelRequest.create",
      "admin.ad.get",
      "admin.ad.list",
      "admin.ad.remind",
      "admin.ad.requestChange",
      "admin.ad.return",
      "admin.ad.summary",
      "admin.adVersion.markSent",
      "admin.adVersion.push",
      "admin.agreement.agreementVersion.create",
      "admin.agreement.get",
      "admin.agreement.list",
      "admin.agreementConsent.get",
      "admin.agreementConsent.list",
      "admin.agreementVersion.schedule",
      "admin.agreementVersion.update",
      "admin.agreementVersion.withdraw",
      "admin.approval.get",
      "admin.approval.list",
      "admin.approval.summary",
      "admin.assetDemand.cancel",
      "admin.assetDemand.complete",
      "admin.assetDemand.create",
      "admin.assetDemand.list",
      "admin.assignmentHistory.markContacted",
      "admin.assignmentPoolMember.list",
      "admin.auditLog.get",
      "admin.auditLog.list",
      "admin.auth.activate",
      "admin.auth.bindWecom",
      "admin.auth.changePassword",
      "admin.auth.confirmTotp",
      "admin.auth.enrollTotp",
      "admin.auth.login",
      "admin.auth.me.confirmTotp",
      "admin.auth.me.enrollTotp",
      "admin.auth.me.get",
      "admin.auth.setPassword",
      "admin.auth.stepUp",
      "admin.auth.verifyMfa",
      "admin.billingParam.list",
      "admin.billingParam.withdraw",
      "admin.calendarDay.batchImport",
      "admin.calendarDay.list",
      "admin.cancelRequest.approve",
      "admin.cancelRequest.execute",
      "admin.cancelRequest.get",
      "admin.cancelRequest.list",
      "admin.cancelRequest.reject",
      "admin.cancelRequest.summary",
      "admin.cancelRequest.void",
      "admin.cancelRequest.withdraw",
      "admin.channelAccount.get",
      "admin.channelAccount.list",
      "admin.channelAccount.markAbnormal",
      "admin.channelAccount.summary",
      "admin.channelAccountSubmission.approve",
      "admin.channelAccountSubmission.get",
      "admin.channelAccountSubmission.reject",
      "admin.checklistTemplate.activate",
      "admin.checklistTemplate.create",
      "admin.checklistTemplate.discard",
      "admin.checklistTemplate.list",
      "admin.clientError.create",
      "admin.deliveryPlan.draft.replace",
      "admin.deliveryPlan.get",
      "admin.deliveryPlan.push",
      "admin.deliveryRelease.get",
      "admin.deliveryRelease.pack",
      "admin.deliveryTicket.activity.list",
      "admin.deliveryTicket.assignEditor",
      "admin.deliveryTicket.assignManager",
      "admin.deliveryTicket.assignPublisher",
      "admin.deliveryTicket.episodeOutput.create",
      "admin.deliveryTicket.episodeOutput.list",
      "admin.deliveryTicket.forceTransition",
      "admin.deliveryTicket.get",
      "admin.deliveryTicket.inspectEpisodes",
      "admin.deliveryTicket.inspectPackage",
      "admin.deliveryTicket.list",
      "admin.deliveryTicket.material.downloadUrls",
      "admin.deliveryTicket.material.list",
      "admin.deliveryTicket.publishList.get",
      "admin.deliveryTicket.publishList.import",
      "admin.deliveryTicket.publishList.replace",
      "admin.deliveryTicket.pushPackage",
      "admin.deliveryTicket.reevaluate",
      "admin.deliveryTicket.reissue.create",
      "admin.deliveryTicket.remind",
      "admin.deliveryTicket.rework",
      "admin.deliveryTicket.sample.create",
      "admin.deliveryTicket.summary",
      "admin.dictItem.create",
      "admin.dictItem.list",
      "admin.dictItem.update",
      "admin.dictType.list",
      "admin.drama.activity.list",
      "admin.drama.basic.update",
      "admin.drama.cast.replace",
      "admin.drama.commercial.update",
      "admin.drama.confirmPermitRecheck",
      "admin.drama.copyright.replace",
      "admin.drama.create",
      "admin.drama.delist",
      "admin.drama.dramaCopyrightRevision.create",
      "admin.drama.dramaEpisode.list",
      "admin.drama.dramaPermit.create",
      "admin.drama.dramaPermit.list",
      "admin.drama.dramaPriceRevision.create",
      "admin.drama.get",
      "admin.drama.list",
      "admin.drama.listingChecks.get",
      "admin.drama.mediaReadiness.get",
      "admin.drama.shelve",
      "admin.drama.summary",
      "admin.drama.trailer.replace",
      "admin.dramaEpisode.update",
      "admin.dramaPermit.retire",
      "admin.dramaPermit.update",
      "admin.dramaPrice.list",
      "admin.dramaPrice.summary",
      "admin.dramaPriceRevision.list",
      "admin.dramaPriceRevision.withdraw",
      "admin.entity.close",
      "admin.entity.get",
      "admin.entity.member.list",
      "admin.entity.quota.update",
      "admin.featureFlag.list",
      "admin.featureFlag.update",
      "admin.file.cancel",
      "admin.file.complete",
      "admin.file.create",
      "admin.file.downloadUrls",
      "admin.file.erase",
      "admin.file.get",
      "admin.file.list",
      "admin.file.refreshCredentials",
      "admin.file.restore",
      "admin.financeConfigRevision.approve",
      "admin.financeConfigRevision.create",
      "admin.financeConfigRevision.list",
      "admin.financeConfigRevision.reject",
      "admin.financeConfigRevision.withdraw",
      "admin.followUp.complete",
      "admin.followUp.create",
      "admin.followUp.list",
      "admin.followUp.update",
      "admin.homeBanner.batchReorder",
      "admin.homeBanner.create",
      "admin.homeBanner.list",
      "admin.homeBanner.summary",
      "admin.homeBanner.update",
      "admin.invoiceRequest.get",
      "admin.invoiceRequest.issue",
      "admin.invoiceRequest.issueRed",
      "admin.invoiceRequest.list",
      "admin.invoiceRequest.reject",
      "admin.invoiceRequest.resend",
      "admin.invoiceRequest.summary",
      "admin.launchCalendar.get",
      "admin.launchSubmission.approve",
      "admin.launchSubmission.get",
      "admin.launchSubmission.reject",
      "admin.launchSubmission.revoke",
      "admin.launchTask.list",
      "admin.launchTask.summary",
      "admin.licenseLetter.correct",
      "admin.licenseLetter.void",
      "admin.licenseLetterRevision.rerender",
      "admin.mediaJob.list",
      "admin.mediaJob.retry",
      "admin.merchantUser.disable",
      "admin.merchantUser.enable",
      "admin.merchantUser.forceLogout",
      "admin.order.activity.list",
      "admin.order.cancelQuote",
      "admin.order.cancelRequest.create",
      "admin.order.get",
      "admin.order.list",
      "admin.order.quote",
      "admin.order.summary",
      "admin.orderItem.download.list",
      "admin.orderItem.licenseLetter.list",
      "admin.orderItem.rescheduleLaunch",
      "admin.outboxDelivery.list",
      "admin.outboxEvent.retry",
      "admin.paramValue.list",
      "admin.paramValue.replace",
      "admin.paramValue.withdraw",
      "admin.patrolTask.create",
      "admin.patrolTask.get",
      "admin.patrolTask.list",
      "admin.patrolTask.markAbnormal",
      "admin.patrolTask.markNormal",
      "admin.patrolTask.recover",
      "admin.patrolTask.remind",
      "admin.patrolTask.summary",
      "admin.paymentException.create",
      "admin.paymentException.get",
      "admin.paymentException.list",
      "admin.paymentException.resolve",
      "admin.paymentOrder.create",
      "admin.paymentOrder.get",
      "admin.paymentOrder.list",
      "admin.paymentOrder.refundQuote",
      "admin.paymentOrder.refundRequest.create",
      "admin.paymentOrder.summary",
      "admin.paymentOrder.transferProof.create",
      "admin.paymentTransaction.list",
      "admin.paymentTransaction.summary",
      "admin.piiReveal.create",
      "admin.plan.create",
      "admin.plan.delist",
      "admin.plan.list",
      "admin.plan.planRevision.create",
      "admin.plan.quote",
      "admin.plan.shelve",
      "admin.plan.summary",
      "admin.plan.update",
      "admin.planRevision.list",
      "admin.planRevision.withdraw",
      "admin.pointAccount.adjustmentQuote",
      "admin.pointAccount.get",
      "admin.pointAccount.list",
      "admin.pointAccount.pointLedgerEntry.list",
      "admin.pointAccount.summary",
      "admin.pointAdjustmentRequest.approve",
      "admin.pointAdjustmentRequest.create",
      "admin.pointAdjustmentRequest.get",
      "admin.pointAdjustmentRequest.reject",
      "admin.pointAdjustmentRequest.withdraw",
      "admin.pointPack.create",
      "admin.pointPack.delist",
      "admin.pointPack.list",
      "admin.pointPack.shelve",
      "admin.pointPack.summary",
      "admin.pointPack.update",
      "admin.priceTierRevision.list",
      "admin.pricingChange.create",
      "admin.pricingChange.list",
      "admin.productionRecord.list",
      "admin.productionRecord.normalize",
      "admin.productionRecord.recheck",
      "admin.productionRecord.restamp",
      "admin.purgeRun.approve",
      "admin.purgeRun.list",
      "admin.purgeRun.reject",
      "admin.qualificationDoc.update",
      "admin.qualificationSubmission.approve",
      "admin.qualificationSubmission.get",
      "admin.qualificationSubmission.reject",
      "admin.qualificationSubmission.rejectQuote",
      "admin.reconciliation.list",
      "admin.reconciliation.rerun",
      "admin.referralCode.create",
      "admin.referralCode.disable",
      "admin.referralCode.enable",
      "admin.referralCode.list",
      "admin.refundRequest.approve",
      "admin.refundRequest.confirmNotAccepted",
      "admin.refundRequest.execute",
      "admin.refundRequest.get",
      "admin.refundRequest.list",
      "admin.refundRequest.recordOffline",
      "admin.refundRequest.reject",
      "admin.refundRequest.retry",
      "admin.refundRequest.summary",
      "admin.refundRequest.void",
      "admin.refundRequest.withdraw",
      "admin.reissue.cancel",
      "admin.reissue.publish",
      "admin.role.defaults.get",
      "admin.role.get",
      "admin.role.list",
      "admin.role.replace",
      "admin.sample.inspect",
      "admin.sample.markSent",
      "admin.sample.push",
      "admin.sample.requestChange",
      "admin.session.current.delete",
      "admin.siteConfig.draft.replace",
      "admin.siteConfig.get",
      "admin.siteConfig.publish",
      "admin.siteConfig.revision.list",
      "admin.siteNotice.list",
      "admin.staff.bindWecom",
      "admin.staff.create",
      "admin.staff.disable",
      "admin.staff.duty.update",
      "admin.staff.enable",
      "admin.staff.get",
      "admin.staff.handover",
      "admin.staff.inviteWecom",
      "admin.staff.list",
      "admin.staff.openWork.get",
      "admin.staff.poolMembership.replace",
      "admin.staff.reissueActivationCode",
      "admin.staff.resetMfa",
      "admin.staff.resetPassword",
      "admin.staff.summary",
      "admin.staff.unlock",
      "admin.staff.update",
      "admin.staffGroup.list",
      "admin.staffSession.list",
      "admin.staffSession.revoke",
      "admin.store.activity.list",
      "admin.store.assignDeliveryManager",
      "admin.store.get",
      "admin.store.list",
      "admin.store.profile.get",
      "admin.store.profile.update",
      "admin.store.qualification.get",
      "admin.store.reassignDeliveryManager",
      "admin.store.summary",
      "admin.storeAsset.confirmPortraitAuth",
      "admin.storeAsset.create",
      "admin.storeAsset.delete",
      "admin.storeAsset.get",
      "admin.storeAsset.list",
      "admin.storeAsset.portraitAuth.create",
      "admin.storeAsset.reprocess",
      "admin.storeAsset.review",
      "admin.storeAsset.summary",
      "admin.subscriptionTerm.extensionQuote",
      "admin.subscriptionTerm.get",
      "admin.subscriptionTerm.list",
      "admin.subscriptionTerm.remind",
      "admin.subscriptionTerm.summary",
      "admin.takedownTask.batchCheck",
      "admin.takedownTask.check",
      "admin.takedownTask.escalate",
      "admin.takedownTask.get",
      "admin.takedownTask.list",
      "admin.takedownTask.markOnline",
      "admin.takedownTask.sendBreachNotice",
      "admin.takedownTask.summary",
      "admin.termExtensionRequest.approve",
      "admin.termExtensionRequest.create",
      "admin.termExtensionRequest.get",
      "admin.termExtensionRequest.reject",
      "admin.termExtensionRequest.withdraw",
      "admin.timer.cancel",
      "admin.timer.list",
      "admin.timer.reschedule",
      "admin.transferProof.approveReview",
      "admin.transferProof.confirm",
      "admin.transferProof.get",
      "admin.transferProof.list",
      "admin.transferProof.reject",
      "admin.transferProof.rejectReview",
      "admin.transferProof.summary",
      "admin.uploadBatch.cancel",
      "admin.uploadBatch.commit",
      "admin.uploadBatch.create",
      "admin.uploadBatch.get",
      "admin.uploadBatch.refreshCredentials",
      "admin.uploadBatch.start",
      "admin.uploadBatchItem.complete",
      "admin.uploadBatchItem.update",
      "admin.webhookEvent.list",
      "admin.webhookEvent.retry",
      "hooks.asr.mediaJob.wake",
      "hooks.ci.mediaJob.wake",
      "hooks.wechat.message.receive",
      "hooks.wechat.message.verify",
      "hooks.wechatpay.refund.notify",
      "hooks.wechatpay.transaction.notify",
      "m.ad.confirm",
      "m.ad.create",
      "m.ad.downloadUrls",
      "m.ad.get",
      "m.ad.list",
      "m.ad.quote",
      "m.ad.requestChange",
      "m.ad.submit",
      "m.agreement.list",
      "m.agreementConsent.create",
      "m.agreementConsent.list",
      "m.agreementConsent.summary",
      "m.agreementVersion.get",
      "m.analyticsEvent.batchCreate",
      "m.assetDemand.list",
      "m.bootstrap.get",
      "m.cartItem.acceptPrice",
      "m.cartItem.create",
      "m.cartItem.delete",
      "m.cartItem.list",
      "m.channelAccount.create",
      "m.channelAccount.list",
      "m.channelAccount.submit",
      "m.channelAccount.unbind",
      "m.clientError.create",
      "m.deliveryPlan.confirm",
      "m.deliveryPlan.get",
      "m.deliveryPlan.requestChange",
      "m.dictItem.list",
      "m.download.report",
      "m.drama.get",
      "m.drama.list",
      "m.drama.search",
      "m.entity.create",
      "m.file.cancel",
      "m.file.complete",
      "m.file.create",
      "m.file.get",
      "m.file.refreshCredentials",
      "m.home.get",
      "m.invitation.accept",
      "m.invitation.create",
      "m.invitation.lookup",
      "m.invitation.markShared",
      "m.invitation.revoke",
      "m.invoiceRequest.create",
      "m.invoiceRequest.downloadUrls",
      "m.invoiceRequest.list",
      "m.invoiceRequest.summary",
      "m.launchTask.get",
      "m.launchTask.list",
      "m.launchTask.submit",
      "m.launchTask.summary",
      "m.licenseLetter.downloadUrls",
      "m.licenseLetter.get",
      "m.licenseLetter.list",
      "m.licenseLetter.summary",
      "m.licenseLetter.testConsent",
      "m.mallConfig.get",
      "m.me.changePhone",
      "m.me.currentStore.replace",
      "m.me.deletion.create",
      "m.me.get",
      "m.me.membership.leave",
      "m.me.overview.get",
      "m.me.update",
      "m.me.userNotice.acknowledge",
      "m.me.wechatIdentity.delete",
      "m.me.wechatIdentity.list",
      "m.member.list",
      "m.member.remove",
      "m.member.update",
      "m.message.batchRead",
      "m.message.list",
      "m.message.read",
      "m.message.summary",
      "m.notifySetting.list",
      "m.order.create",
      "m.order.get",
      "m.order.list",
      "m.order.quote",
      "m.orderItem.downloadGrant.create",
      "m.orderItem.downloadUrls",
      "m.orderItem.get",
      "m.orderItem.list",
      "m.orderItem.publishList.get",
      "m.orderItem.release.get",
      "m.orderItem.sample.get",
      "m.orderItem.summary",
      "m.paymentOrder.cancel",
      "m.paymentOrder.create",
      "m.paymentOrder.get",
      "m.paymentOrder.list",
      "m.paymentOrder.summary",
      "m.paymentOrder.sync",
      "m.paymentOrder.transferProof.create",
      "m.paymentOrder.wechatPrepay",
      "m.plan.list",
      "m.plan.quote",
      "m.playable.get",
      "m.pointLedgerEntry.list",
      "m.pointPack.list",
      "m.portalSession.list",
      "m.portalSession.revoke",
      "m.portalTicket.approve",
      "m.portalTicket.lookup",
      "m.portalTicket.reject",
      "m.purchasePolicy.get",
      "m.qualificationDoc.create",
      "m.qualificationDoc.downloadUrls",
      "m.qualificationDoc.remove",
      "m.qualificationDoc.update",
      "m.qualificationSubmission.list",
      "m.sample.confirm",
      "m.sample.downloadUrls",
      "m.sample.requestChange",
      "m.session.create",
      "m.session.current.delete",
      "m.session.phoneLogin",
      "m.smsCode.create",
      "m.store.archive",
      "m.store.create",
      "m.store.delete",
      "m.store.list",
      "m.store.restore",
      "m.storeAsset.create",
      "m.storeAsset.feedback.create",
      "m.storeAsset.get",
      "m.storeAsset.list",
      "m.storeAsset.portraitAuth.create",
      "m.storeAsset.summary",
      "m.storeProfile.basic.get",
      "m.storeProfile.basic.update",
      "m.storeProfile.contact.update",
      "m.storeProfile.contactSmsCode.create",
      "m.storeProfile.get",
      "m.storeProfile.media.get",
      "m.storeProfile.media.update",
      "m.storeProfile.qualification.discard",
      "m.storeProfile.qualification.get",
      "m.storeProfile.qualification.submit",
      "m.storeProfile.qualification.update",
      "m.storeProfile.service.get",
      "m.storeProfile.service.update",
      "m.subscribeResult.create",
      "m.takedownTask.confirm",
      "m.takedownTask.list",
      "m.takedownTask.summary",
      "m.wallet.get",
      "portal.ad.get",
      "portal.ad.list",
      "portal.ad.playbackUrls",
      "portal.clientError.create",
      "portal.licenseVerification.get",
      "portal.orderItem.downloadUrls",
      "portal.orderItem.list",
      "portal.orderItem.publishList.get",
      "portal.orderItem.release.get",
      "portal.portalTicket.create",
      "portal.portalTicket.exchange",
      "portal.portalTicket.get",
      "portal.session.current.delete",
      "portal.session.current.get",
    ]);
    expect(allMetaOnlyRoutes).toHaveLength(124);
    expect(allRegistryOnly).toHaveLength(5);
    /** 各文档的 paths 条数与具名结构 */
    const expected: Record<string, { paths: number; schemas: string[] }> = {
      merchant: {
        paths: 135,
        schemas: [
          "DownloadGrantResult",
          "DownloadReportBody",
          "DownloadReportResult",
          "MerchantTakedownTaskPage",
          "MerchantTakedownTaskSummary",
          "TakedownTaskCard",
          "TakedownTaskConfirmBody",
          "TakedownTaskWriteResult",

          "PublishListView",
          "AdState",
          "LicenseLetterCard",
          "LicenseLetterDetail",
          "LicenseLetterDownloadBody",
          "LicenseLetterDownloadUrl",
          "LicenseLetterPage",
          "LicenseLetterPreview",
          "LicenseLetterSummary",
          "LicenseTestPreview",
          "LicenseRenderIssue",
          "AnalyticsEventBatch",
          "AnalyticsIngestResult",
          "ImageRef",
          "Playable",
          "PlayableSource",
          "DownloadUrl",
          "EpisodeDownloadBody",
          "EpisodeDownloadUrl",
          "DownloadGrantView",
          "ReleaseView",
          "SampleConfirmBody",
          "SampleRequestChangeBody",
          "SampleView",
          "SampleWriteResult",
          "AddressView",
          "AgreementConsentReceipt",
          "AgreementConsentSummary",
          "AgreementCurrent",
          "AgreementVersionBrief",
          "AgreementVersionDetail",
          "Attribution",
          "Bootstrap",
          "ChannelAccountAttention",
          "ChannelAccountBrief",
          "ChannelAccountCard",
          "ChannelAccountCreateBody",
          "ChannelAccountSubmitBody",
          "ChecklistItemView",
          "Completeness",
          "ConsentInput",
          "ConsentRecord",
          "ConsentRecordForClerk",
          "ContactView",
          "DeliveryPlanDetail",
          "DeviceInfo",
          "DictRef",
          "DictTypeItems",
          "DramaCard",
          "DramaCardForClerk",
          "DramaDetailClerk",
          "DramaDetailGuest",
          "DramaDetailOwner",
          "DramaPageClerk",
          "DramaPageGuest",
          "DramaPageOwner",
          "EntityBrief",
          "EntityQuotaCard",
          "ErrorBody",
          "FileRegistration",
          "FileRegistrationList",
          "FileStatusView",
          "HomeClerk",
          "HomeGuest",
          "HomeOwner",
          "LaunchSubmissionView",
          "LaunchTaskCard",
          "LaunchTaskDetail",
          "LaunchTaskItem",
          "LaunchTaskOrderGroup",
          "LaunchTaskSubmitBody",
          "MaintenanceNotice",
          "MallConfigView",
          "MeOverview",
          "MeOverviewForClerk",
          "MeUser",
          "MeView",
          "MediaFileView",
          "MemberPreview",
          "MembershipBrief",
          "MembershipResult",
          "MembershipStore",
          "MerchantDictItemView",
          "MerchantFileCreateBody",
          "OrderCreateBody",
          "OrderCreateResult",
          "OrderDetail",
          "OrderItemInOrder",
          "OrderQuote",
          "OrderQuoteBody",
          "OrderQuoteItem",
          "OrderTodo",
          "QuoteBlocker",
          "OverviewPlanCard",
          "OverviewStore",
          "OverviewStoreForClerk",
          "PaymentOrderDetail",
          "PendingConsent",
          "PhoneLoginResult",
          "PlanCard",
          "PlanContentView",
          "PlanQuote",
          "PostPolicy",
          "PurchasePolicy",
          "QualificationDoc",
          "QualificationDocRecognized",
          "QualificationRound",
          "QualificationView",
          "SentryEnvelope",
          "SignedAgreementItem",
          "SignedAgreementItemForClerk",
          "SignedUrl",
          "SilentLoginResult",
          "StoreCard",
          "StoreCardForClerk",
          "StoreCreateBody",
          "StoreProfileBasic",
          "StoreProfileMedia",
          "StoreProfileOverview",
          "StoreProfileService",
          "SubscribeResultBody",
          "SubscribeResultOutcome",
          "StsCredential",
          "UserNotice",
          "Wallet",
          "CartAcceptBody",
          "CartCreateBody",
          "CartItem",
          "CartItemAcceptResult",
          "CartList",
          "MerchantOrderItemList",
          "MerchantOrderList",
          "OrderCard",
          "OrderItemDetail",
          "OrderItemRow",
          "OrderItemSummary",
          "AssetDemandItem",
          "AssetFeedbackBody",
          "AssetTag",
          "PortalSessionItem",
          "PortalSessionList",
          "PortalTicketDecision",
          "PortalTicketPreview",
          "PortraitAuthBody",
          "StoreAssetCard",
          "StoreAssetCreateBody",
          "StoreAssetDetail",
          "StoreAssetSummary",
          "UploaderView",
          "InvitationCard",
          "InvitationPreview",
          "MemberItem",
          "MemberItemForClerk",
          "MemberRemovalResult",
          "PendingInvitationItem",
          "SeatInfo",
          "StoreArchiveResult",
          "StoreDeleteResult",
          "ContactSmsCodeResult",
          "DeletionResult",
          "InvoiceDocView",
          "InvoiceRequestCard",
          "PaymentOrderCancelResult",
          "PaymentOrderCard",
          "PendingChange",
          "QualificationDiscardBody",
          "QualificationDocRemoveResult",
          "QualificationRecord",
          "SmsCodeResult",
          "UserNoticeAckResult",
          "WechatIdentityItem",
          "WechatIdentityList",
          "WechatIdentityRemoveResult",
        ],
      },
      admin: {
        paths: 345,
        schemas: [
          "AdminTakedownTaskPage",
          "AdminTakedownTaskSummary",
          "TakedownEventView",
          "TakedownTaskBatchCheckBody",
          "TakedownTaskBatchCheckResult",
          "TakedownTaskCheckBody",
          "TakedownTaskDetail",
          "TakedownTaskRow",

          "PublishListAdminView",
          "PublishListSaveResult",
          "PublishListImportResult",
          "LaunchCalendarItem",
          "LaunchCalendar",
          "LaunchTrackItem",
          "LaunchTrackPage",
          "LaunchTrackSummary",
          "AdAssignBody",
          "AdReturnBody",
          "AdVersionCreateBody",
          "AdVersionPushBody",
          "AdminAdRequestChangeBody",
          "AdminAdVersionView",
          "AdminAdRevisionView",
          "AdTaskCard",
          "AdTaskDetail",
          "AdminAdPage",
          "AdSummary",
          "AdminLicenseLetterView",
          "LicenseLetterCorrectBody",
          "LicenseLetterList",
          "LicenseLetterRerenderBody",
          "LicenseLetterRevisionView",
          "LicenseLetterVoidBody",
          "LicenseLetterVoidResult",
          "LicenseRenderIssue",
          "DownloadHistory",
          "DownloadRecord",
          "MaterialDownloadBody",
          "MaterialDownloadResult",
          "MaterialList",
          "NormalizeBody",
          "ProductionJobAccepted",
          "ProductionRecordPage",
          "ProductionRecordView",
          "RecheckBody",
          "RestampBody",
          "ReconDayRow",
          "ReconMonth",
          "PaymentExceptionDetail",
          "CashRefundQuote",
          "RefundRequestDetail",
          "PlanAdminQuote",
          "PlanAdminQuoteBody",
          "PlanQuote",
          "PurchasePolicy",
          "ActivityItem",
          "DramaActivityResult",
          "DramaBasicBody",
          "DramaCastBody",
          "DramaCommercialBody",
          "DramaCreateBody",
          "DramaDelistBody",
          "DramaEpisodeListResult",
          "DramaEpisodeRow",
          "DramaEpisodeUpdateBody",
          "DramaEpisodeWriteResult",
          "DramaListResult",
          "DramaPermit",
          "DramaPermitCreateBody",
          "DramaPermitCreateResult",
          "DramaPermitListResult",
          "DramaPermitRetireBody",
          "DramaPermitUpdateBody",
          "DramaPermitWriteResult",
          "DramaRow",
          "DramaShelveBody",
          "DramaSummary",
          "DramaTrailerBody",
          "DramaTrailerWriteResult",
          "MediaReadiness",
          "AiUsage",
          "BatchUploadCredentials",
          "UploadBatchCommitResult",
          "UploadBatchCoverage",
          "UploadBatchCreateBody",
          "UploadBatchDetail",
          "UploadBatchItem",
          "UploadBatchItemUpdateBody",
          "ActivationDeliveryBody",
          "HandoverBody",
          "HandoverResult",
          "OpenWorkSummary",
          "PoolMemberList",
          "StaffCounts",
          "StaffDisableBody",
          "StaffDutyBody",
          "StaffGroupSummary",
          "StaffPoolMembershipReplaceBody",
          "StaffResetBody",
          "StaffSessionView",
          "StaffUnlockBody",
          "StaffUpdateBody",
          "StaffWecomBindBody",
          "FlowOpsNoteBody",
          "OutboxDeliveryPage",
          "OutboxDeliveryView",
          "OutboxRetryBody",
          "TimerCancelBody",
          "TimerPage",
          "MediaJobNoteBody",
          "MediaJobPage",
          "MediaJobView",
          "TimerView",
          "WebhookEventPage",
          "WebhookEventView",
          "AuditLogDetail",
          "AuditLogItem",
          "AuditLogPage",
          "BindWecomSelfBody",
          "ChangePasswordBody",
          "ConfirmTotpSelfBody",
          "PiiRevealBody",
          "PiiRevealResult",
          "RoleConfig",
          "RoleDetail",
          "RoleReplaceBody",
          "StaffWecom",
          "TotpReEnrollResult",
          "TotpReEnrollment",
          "AdminOrderItemWriteResult",
          "AdminRemindResult",
          "AssignStaffBody",
          "ChecklistResultInput",
          "ForceTransitionBody",
          "ReevaluateBody",
          "ReevaluateResult",
          "ReissueCancelBody",
          "ReissueCreateBody",
          "ReissuePublishBody",
          "ReissuePublishResult",
          "ReissueView",
          "ReissueWriteResult",
          "RescheduleLaunchBody",
          "ReworkBody",
          "TicketActivityPage",
          "OrderActivityPage",
          "AdminOrderQuoteBody",
          "OrderQuoteResult",
          "TicketRemindBody",
          "AdminSampleWriteResult",
          "EpisodeGrid",
          "EpisodeOutputView",
          "EpisodeRegisterBody",
          "EpisodeRegisterResult",
          "InspectEpisodesBody",
          "InspectEpisodesResult",
          "InspectPackageBody",
          "InspectPackageResult",
          "PushPackageBody",
          "PushPackageResult",
          "ReleaseAdminView",
          "DeliveryReleaseDetail",
          "DeliveryReleasePackResult",
          "ReleaseManifestItem",
          "SampleCreateBody",
          "SampleInspectBody",
          "SamplePushBody",
          "ActivateBody",
          "ActivationIssue",
          "AdminChecklistItemView",
          "AdminDeliveryPlanDetail",
          "AdminFileCreateBody",
          "AdminFileView",
          "AdminPlanContentView",
          "AdminQualificationDoc",
          "AdminStoreBrief",
          "ApprovalCounts",
          "ApprovalDecisionView",
          "ApprovalDetail",
          "ApprovalItem",
          "AuthNext",
          "ChannelAccountBrief",
          "ChannelAccountDecisionResult",
          "ChannelAccountDetail",
          "ChannelAccountRow",
          "ChannelAccountSubmissionDetail",
          "ChecklistTemplateView",
          "ConfirmTotpBody",
          "DeliveryTicketCard",
          "DeliveryTicketDetail",
          "DictItemList",
          "DictItemView",
          "DictRef",
          "EnrollTotpBody",
          "ErrorBody",
          "FileDownloadUrlsBody",
          "FileRegistration",
          "ImageRef",
          "LaunchSubmissionDetail",
          "LoginBody",
          "ManagerAssignResult",
          "PaymentOrderAdminDetail",
          "PlanContentInput",
          "PlanItemContentView",
          "PoolMember",
          "PostPolicy",
          "PublishApprovalView",
          "QualificationSubmissionDetail",
          "RoleSummary",
          "RoleSummaryList",
          "SentryEnvelope",
          "SetPasswordBody",
          "SignedUrl",
          "StaffBrief",
          "StaffCreateBody",
          "StaffDetail",
          "StaffListItem",
          "StaffMe",
          "StaffMutationResult",
          "StepUpBody",
          "StepUpResult",
          "StoreHeader",
          "StoreRow",
          "StsCredential",
          "SubscriptionBrief",
          "SystemConfigJsonValue",
          "TotpConfirmResult",
          "TotpEnrollment",
          "TransferProofDetail",
          "VerifyMfaBody",
          "AdminOrderCard",
          "AdminOrderDetail",
          "AdminOrderItemRow",
          "AdminOrderList",
          "OrderCancelRequestCard",
          "CancelRequestDetail",
          "CancelRequestCard",
          "CancelRequestSummary",
          "OrderReferenceFile",
          "OrderSummary",
          "AdminAgreementVersionBrief",
          "AdminDramaDetail",
          "AdminDramaWriteResult",
          "AgreementConsentDetail",
          "AgreementConsentItem",
          "AgreementDetail",
          "AgreementFileBrief",
          "AgreementListItem",
          "AgreementVersionCreateBody",
          "AgreementVersionItem",
          "AgreementVersionMutationResult",
          "AgreementVersionScheduleBody",
          "AgreementVersionUpdateBody",
          "AgreementVersionWithdrawBody",
          "ConfirmPermitRecheckBody",
          "ContentConversion",
          "CopyrightReplaceBody",
          "CopyrightRevision",
          "CopyrightRevisionCreateBody",
          "CopyrightRevisionCreateResult",
          "DramaCopyright",
          "DramaCopyrightSnapshot",
          "DramaFileBrief",
          "DramaPriceCreateBody",
          "DramaPriceCreateResult",
          "DramaPriceNoteBody",
          "DramaPricePage",
          "DramaPriceRevision",
          "DramaPriceRevisionPage",
          "DramaPriceRow",
          "DramaPriceSummary",
          "DramaPricing",
          "ListingCheckResult",
          "PlanPrice",
          "PriceTierList",
          "PriceTierRow",
          "TrailerBrief",
          "AdminStoreAssetDetail",
          "AdminStoreAssetRow",
          "AdminStoreAssetSummary",
          "AssetDemandRow",
          "AssetTag",
          "MediaFileView",
          "PortraitAuthBody",
          "EntityCard",
          "EntityCloseBody",
          "EntityQuotaUpdateBody",
          "EntityStoreRow",
          "MemberRow",
          "MerchantUserBrief",
          "PendingInvitationRow",
          "AccountChangeApproveBody",
          "AccountChangeCreateBody",
          "AccountChangeRejectBody",
          "AccountChangeRequestCard",
          "AccountChangeRequestDetail",
          "AccountChangeRequestList",
          "AccountChangeWithdrawBody",
          "AddressView",
          "AdminFilePage",
          "AdminPaymentOrderCreateBody",
          "AdminStoreProfile",
          "AdminStoreQualificationView",
          "AdminTransferProofCreateBody",
          "AssignmentContactView",
          "BillingParamList",
          "BillingParamView",
          "BillingParamWithdrawBody",
          "Completeness",
          "FileEraseBody",
          "FinanceConfigRevisionView",
          "FollowUpItem",
          "FollowUpPage",
          "InvoiceDocView",
          "InvoiceRequestAdminDetail",
          "ManagerTransferReason",
          "ManagerTransferResult",
          "MerchantUserStatusView",
          "PaymentOrderAdminRow",
          "PaymentTransactionRow",
          "PendingChange",
          "PlanAdminColumn",
          "PlanAdminList",
          "PlanCreateBody",
          "PlanNameUpdateBody",
          "PlanRevisionCreateBody",
          "PlanRevisionPage",
          "PlanRevisionView",
          "PlanRevisionWithdrawBody",
          "PlanSummary",
          "PricingChangeCreateBody",
          "PricingChangePage",
          "PricingChangeRecord",
          "ProxyEditBody",
          "PurgeApproveBody",
          "PurgeRunPage",
          "PurgeRunView",
          "QualificationRoundRecord",
          "ReasonRequiredBody",
          "ReferralCodeRow",
          "StoreActivityItem",
          "StoreActivityPage",
          "StoreListSummary",
          "TransferProofApproveReviewBody",
          "TransferProofRejectReviewBody",
          "ChannelAccountMarkAbnormalBody",
          "ChannelAccountSummary",
          "PatrolSummary",
          "PatrolTaskCreateBody",
          "PatrolTaskCreateResult",
          "PatrolTaskDetail",
          "PatrolTaskMarkAbnormalBody",
          "PatrolTaskMarkNormalBody",
          "PatrolTaskRecoverBody",
          "PatrolTaskRow",
        ],
      },
      portal: {
        paths: 13,
        schemas: [
          "LicenseRevisionBrief",
          "LicenseRevisionProof",
          "LicenseVerificationView",
          "Playable",
          "PlayableSource",
          "PortalAdCard",
          "PortalAdDetail",
          "PortalAdPage",
          "PortalAdPlaybackBody",
          "PortalAdVersionView",
          "PortalDownloadBody",
          "PortalDownloadResult",
          "PortalGrantView",
          "PortalOrderItemCard",
          "PortalOrderItemPage",
          "PortalReleaseBrief",
          "PortalReleaseView",
          "SignedUrl",
          "ImageRef",
          "PublishListView",
          "DictRef",
          "ErrorBody",
          "PortalSessionView",
          "PortalTicketCreated",
          "PortalTicketExchangeResult",
          "PortalTicketStatusView",
          "SentryEnvelope",
        ],
      },
    };
    for (const [name, want] of Object.entries(expected)) {
      const doc = JSON.parse(
        readFileSync(join(GENERATED_DIR, `${name}.openapi.json`), "utf8"),
      ) as Node;
      expect(doc.openapi).toBe("3.1.0");
      expect(Object.keys(doc.paths as Node), name).toHaveLength(want.paths);
      expect(Object.keys((doc.components as { schemas: Node }).schemas).sort(), name).toEqual(
        [...want.schemas].sort(),
      );
    }
  });

  it("与源码一致：文件清单与内容逐字节相同（过期就跑 pnpm contract:generate）", async () => {
    const fresh = await renderGenerated();
    expect(readdirSync(GENERATED_DIR).sort()).toEqual([...fresh.keys()].sort());
    for (const [name, content] of fresh) {
      expect(readFileSync(join(GENERATED_DIR, name), "utf8"), name).toBe(content);
    }
  });

  it("都已交给 git：已跟踪的文件清单与现生成的一致（新增了生成物就 git add）", async () => {
    // pnpm contract:check 用 git diff，看不见未跟踪的文件；它又会先把文件生成出来，
    // 所以同一个检出里先跑它、再跑上一条用例，上一条也看不出“新增的生成物忘了提交”。
    // 这里直接问 git 的索引，与两步的先后无关。需要在 git 检出里跑（contract:check 同样需要）。
    const tracked = execFileSync("git", ["ls-files", "--", "generated"], {
      cwd: packageDir,
      encoding: "utf8",
    });
    const fresh = await renderGenerated();
    expect(tracked.split("\n").filter(Boolean).sort()).toEqual(
      [...fresh.keys()].map((name) => `generated/${name}`).sort(),
    );
  });

  it("生成的类型与 Zod 结构同形", () => {
    expectTypeOf<MerchantComponents["schemas"]["DictRef"]>().toEqualTypeOf<DictRef>();
    // 三种首页城市和推荐品类保留具名 DictRef | null，供页面直接消费生成类型。
    expectTypeOf<
      MerchantComponents["schemas"]["HomeOwner"]["city"]
    >().toEqualTypeOf<DictRef | null>();
    expectTypeOf<
      MerchantComponents["schemas"]["HomeClerk"]["city"]
    >().toEqualTypeOf<DictRef | null>();
    expectTypeOf<
      MerchantComponents["schemas"]["HomeGuest"]["city"]
    >().toEqualTypeOf<DictRef | null>();
    type HomeMatch = NonNullable<
      NonNullable<MerchantComponents["schemas"]["HomeOwner"]["recommend"]>["matchBy"]
    >;
    expectTypeOf<HomeMatch["category"]>().toEqualTypeOf<DictRef | null>();
    expectTypeOf<AdminComponents["schemas"]["DictRef"]>().toEqualTypeOf<DictRef>();
    expectTypeOf<PortalComponents["schemas"]["ErrorBody"]>().toEqualTypeOf<ErrorBody>();
    expectTypeOf<SubpathErrorSymbol>().toEqualTypeOf<CommonErrorSymbol>();
    expectTypeOf<MerchantComponents["schemas"]["CartItem"]["drama"]>().toEqualTypeOf<
      MerchantComponents["schemas"]["DramaCard"]
    >();
    expectTypeOf<MerchantComponents["schemas"]["OrderCard"]["pinnedTodo"]>().toEqualTypeOf<
      MerchantComponents["schemas"]["OrderTodo"] | null
    >();
    expectTypeOf<MerchantComponents["schemas"]["OrderItemRow"]["pendingTodo"]>().toEqualTypeOf<
      MerchantComponents["schemas"]["OrderTodo"] | null
    >();
    expectTypeOf<AdminComponents["schemas"]["AdminOrderCard"]["deliveryManager"]>().toEqualTypeOf<
      AdminComponents["schemas"]["StaffBrief"] | null
    >();
    expectTypeOf<AdminComponents["schemas"]["OrderReferenceFile"]["thumbnail"]>().toEqualTypeOf<
      AdminComponents["schemas"]["SignedUrl"] | null
    >();
    expectTypeOf<AdminComponents["schemas"]["OrderCancelRequestCard"]["requester"]>().toEqualTypeOf<
      AdminComponents["schemas"]["StaffBrief"] | null
    >();
  });
});

describe("验收 4：构造器把关", () => {
  const responses = okResponse(z.null());
  const problemsOf = (build: () => unknown): string => {
    try {
      build();
    } catch (error) {
      expect(error).toBeInstanceOf(ContractRouteError);
      return (error as ContractRouteError).problems.join("\n");
    }
    throw new Error("本该抛错，却构造成功了");
  };
  /** 一条还没声明幂等方式的商家端写路由；各用例在它上面加减字段 */
  const write = {
    method: "post",
    path: "/m/fixture-things",
    operationId: "m.fixtureThing.create",
    "x-clerk-view": "none",
    responses,
  } as const;
  const created = { 201: { description: "约定不用 201" } };
  const fixtureHook = {
    method: "post",
    path: "/hooks/fixture/events",
    operationId: "hooks.fixture.event.receive",
    "x-idempotent": "natural",
    "x-idempotent-by": ["uq_fixture"],
    responses: { 200: { description: "按 Provider 协议应答" } },
  } as const;

  it("写路由缺 x-idempotent", () => {
    // @ts-expect-error 写路由必须显式声明幂等方式
    expect(problemsOf(() => merchantRoute(write))).toMatch(/写路由须声明 x-idempotent/);
  });

  it("natural 缺 x-idempotent-by", () => {
    const missing = { ...write, "x-idempotent": "natural" } as const;
    // @ts-expect-error natural 须同时写出约束名
    expect(problemsOf(() => merchantRoute(missing))).toMatch(/natural 须同时写出 x-idempotent-by/);
    const empty = { ...missing, "x-idempotent-by": [] } as const;
    // @ts-expect-error 约束名数组不能为空
    expect(problemsOf(() => merchantRoute(empty))).toMatch(/natural 须同时写出 x-idempotent-by/);
  });

  it("none 缺 x-idempotent-reason", () => {
    const missing = { ...write, "x-idempotent": "none" } as const;
    // @ts-expect-error none 须写理由
    expect(problemsOf(() => merchantRoute(missing))).toMatch(/none 须写理由/);
    const blank = { ...missing, "x-idempotent-reason": "  " } as const;
    expect(problemsOf(() => merchantRoute(blank))).toMatch(/none 须写理由/);
  });

  it("后台路由缺 x-permission；写 null 表示不设权限点，可以", () => {
    const admin = {
      method: "post",
      path: "/admin/fixture-things",
      operationId: "admin.fixtureThing.create",
      "x-idempotent": "required",
      responses,
    } as const;
    // @ts-expect-error adminRoute 的 x-permission 必填
    expect(problemsOf(() => adminRoute(admin))).toMatch(/后台路由须声明 x-permission/);
    expect(adminRoute({ ...admin, "x-permission": null })["x-permission"]).toBeNull();
    expect(adminRoute({ ...admin, "x-permission": "assert-in-handler" })["x-permission"]).toBe(
      "assert-in-handler",
    );
    expect(problemsOf(() => adminRoute({ ...admin, "x-permission": "" }))).toMatch(
      /x-permission 须为非空字符串或 null/,
    );
  });

  it("operationId 不合约定 C14", () => {
    const build = (operationId: string) =>
      problemsOf(() => merchantRoute({ ...write, "x-idempotent": "required", operationId }));
    for (const bad of [
      "m.FixtureThing.create", // 资源段不是小驼峰
      "m.fixture-thing.create", // 带短横线
      "m.create", // 少一段
      "m.a.b.c.d", // 多一段
      "merchant.fixtureThing.create", // 组名不对
    ]) {
      expect(build(bad), bad).toMatch(/不合约定 C14/);
    }
    expect(build("admin.fixtureThing.create")).toMatch(/第一段须为 m/);
  });

  it("operationId 重复：登记时报错", () => {
    const one = merchantRoute({ ...write, "x-idempotent": "required" });
    const other = merchantRoute({
      ...write,
      path: "/m/fixture-others",
      "x-idempotent": "required",
    });
    expect(problemsOf(() => defineRouteRegistry({ routes: [one, other] }))).toMatch(
      /operationId 或登记键重复：m\.fixtureThing\.create/,
    );
    const probe = registryOnly({ registryKey: "hooks.healthz.get", path: "/healthz" });
    expect(
      problemsOf(() => defineRouteRegistry({ routes: [one], registryOnly: [probe, probe] })),
    ).toMatch(/登记键重复：hooks\.healthz\.get/);
  });

  it("同一个“方法 + 路径”登记两次：登记时报错", () => {
    const one = merchantRoute({ ...write, "x-idempotent": "required" });
    const other = merchantRoute({
      ...write,
      operationId: "m.fixtureThing.batchCreate",
      "x-idempotent": "required",
    });
    expect(problemsOf(() => defineRouteRegistry({ routes: [one, other] }))).toMatch(
      /方法与路径重复：post \/api\/v1\/m\/fixture-things/,
    );
  });

  it("绕开构造器直接写的路由进不了登记表", () => {
    const raw = createRoute({ method: "get", path: "/api/v1/m/raw", responses });
    expect(problemsOf(() => defineRouteRegistry({ routes: [raw as never] }))).toMatch(
      /不是由 merchantRoute/,
    );
  });

  it("缺省值：商家端 member、后台 staff、回调 signed；GET 固定 none 并带理由", () => {
    const read = merchantRoute({
      method: "get",
      path: "/m/fixture-things",
      operationId: "m.fixtureThing.list",
      "x-clerk-view": "same",
      responses,
    });
    expect(read).toMatchObject({
      path: "/api/v1/m/fixture-things",
      "x-auth": "member",
      "x-capability": null,
      "x-idempotent": "none",
      "x-idempotent-reason": READ_IDEMPOTENT_REASON,
    });
    expect(read.getRoutingPath()).toBe("/api/v1/m/fixture-things");
    expect(fixtures.sampleAdminRoute["x-auth"]).toBe("staff");
    expect(fixtures.sampleHookRoute["x-auth"]).toBe("signed");
    expect(Object.isFrozen(read)).toBe(true);
  });

  const m = { ...write, "x-idempotent": "required" } as const;

  it("路径、状态码、路径参数不合约定", () => {
    const cases: Array<[string, () => unknown, RegExp]> = [
      ["路径不在本组", () => merchantRoute({ ...m, path: "/admin/things" }), /须以 \/m\/ 开头/],
      ["路径带 /api/v1", () => merchantRoute({ ...m, path: "/api/v1/m/a" }), /须以 \/m\/ 开头/],
      ["路径段写成驼峰", () => merchantRoute({ ...m, path: "/m/fixtureThings" }), /短横线小写/],
      ["用了 201", () => merchantRoute({ ...m, responses: created }), /201/],
      ["路径参数没声明", () => merchantRoute({ ...m, path: "/m/things/{thingId}" }), /路径参数/],
    ];
    for (const [name, build, pattern] of cases) expect(problemsOf(build), name).toMatch(pattern);
  });

  it("x-auth、x-clerk-view、x-permission 用错了组", () => {
    const { "x-clerk-view": _clerkView, ...noClerkView } = m;
    // @ts-expect-error 商家端须声明 x-clerk-view
    expect(problemsOf(() => merchantRoute(noClerkView))).toMatch(/须声明 x-clerk-view/);
    const staffInMerchant = { ...m, "x-auth": "staff" } as const;
    // @ts-expect-error staff 只在后台
    expect(problemsOf(() => merchantRoute(staffInMerchant))).toMatch(/x-auth 须为/);
    const permissionInMerchant = { ...m, "x-permission": "fixture.manage" } as const;
    expect(problemsOf(() => merchantRoute(permissionInMerchant))).toMatch(/只用于后台/);
    const portal = { ...noClerkView, path: "/portal/a", operationId: "portal.a.create" } as const;
    // @ts-expect-error 下载页的 x-auth 没有缺省，须显式声明
    expect(problemsOf(() => portalRoute(portal))).toMatch(/x-auth 须为/);
    const publicHook = { ...fixtureHook, "x-auth": "public" } as const;
    expect(problemsOf(() => hookRoute(publicHook))).toMatch(/x-auth 须为 signed/);
    const skipWithoutPermission = {
      ...noClerkView,
      path: "/admin/fixture-things/reject",
      operationId: "admin.fixtureThing.reject",
      "x-permission": null,
      "x-step-up": "skip",
    } as const;
    expect(problemsOf(() => adminRoute(skipWithoutPermission))).toMatch(/须有权限点/);
  });

  it("幂等声明互相矛盾", () => {
    const readAsRequired = { ...m, method: "get" } as const;
    // @ts-expect-error GET 的幂等方式只能是 none
    expect(problemsOf(() => merchantRoute(readAsRequired))).toMatch(/GET 不写库/);
    const byOnRequired = { ...m, "x-idempotent-by": ["uq_fixture"] } as const;
    expect(problemsOf(() => merchantRoute(byOnRequired))).toMatch(/只用于 x-idempotent: natural/);
    const redactOnNone = {
      ...write,
      "x-idempotent": "none",
      "x-idempotent-reason": "签发短时地址",
      "x-redact-on-replay": ["url"],
    } as const;
    expect(problemsOf(() => merchantRoute(redactOnNone))).toMatch(/只用于 x-idempotent: required/);
  });

  it("只登记的条目只收探活", () => {
    expect(
      problemsOf(() => registryOnly({ registryKey: "hooks.ping.get", path: "/ping" })),
    ).toMatch(/只登记的条目只有探活/);
    expect(problemsOf(() => registryOnly({ registryKey: "healthz", path: "/healthz" }))).toMatch(
      /登记键/,
    );
    const internal = registryOnly({
      registryKey: "hooks.internalHealth.flow.get",
      path: "/internal/health/flow",
    });
    expect(internal).toMatchObject({ registryKeyOnly: true, method: "get", internalOnly: true });
    expect(fixtures.sampleProbe.internalOnly).toBe(false);
  });
});

describe("验收 5：导出的路由都已登记", () => {
  it("干净的包：返回空", () => {
    expect(findUnregisteredRoutes(contract, routeRegistry)).toEqual([]);
  });

  it("导出了却没登记的夹具：返回该路由名", () => {
    expect(findUnregisteredRoutes(fixtures, fixtures.sampleRegistry)).toEqual(["orphanRoute"]);
  });

  it("只登记的条目同样要进登记表", () => {
    const withoutProbe = defineRouteRegistry({ routes: fixtures.sampleRegistry.routes });
    expect(findUnregisteredRoutes(fixtures, withoutProbe)).toEqual(["orphanRoute", "sampleProbe"]);
  });
});

describe("验收 6：公共子路径边界（纯常量不带 Zod，查询复用既有 schema）", () => {
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
    exports: Record<string, { types: string; default?: string }>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  it("./errors 可达的源文件没有任何包的 import（zod、@hono/zod-openapi、hono 都到不了）", () => {
    const target = manifest.exports["./errors"]!;
    expect(target.default).toBe("./src/errors/index.ts");
    expect(target.types).toBe(target.default);
    const scan = importsReachableFrom(join(packageDir, target.default!));
    // 可达的恰好是 src/errors 下的全部源文件（W0-09b 加了领域错误码：define.ts、registry.ts、domain/ 下一个文档一个文件）
    const sources = readdirSync(join(packageDir, "src/errors"), { recursive: true })
      .map((name) => `src/errors/${String(name)}`)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .concat("src/common/pending-consent.types.ts")
      .sort();
    expect(sources).toContain("src/errors/common.ts");
    expect(sources).toContain("src/errors/domain/m01-account.ts");
    expect(scan.files.map((file) => file.slice(packageDir.length + 1)).sort()).toEqual(sources);
    expect(scan.packages).toEqual([]);
    // 参数不是字面量的动态 import 扫描跟不过去：纯常量子路径里一处都不许有
    expect(scan.unresolved).toEqual([]);
  });

  it("反例：经一层转手、只在类型上引 zod，也扫得出来", () => {
    const scan = importsReachableFrom(join(packageDir, "src/__fixtures__/reach-zod/entry.ts"));
    // zod/mini 是模板字符串写的动态 import（import(`zod/mini`)），hono 是引号写的
    expect(scan.packages).toEqual(["@hono/zod-openapi", "hono", "zod", "zod/mini"]);
    expect(scan.unresolved.map((item) => item.slice(packageDir.length + 1))).toEqual([
      "src/__fixtures__/reach-zod/leaf.ts: import(name);",
    ]);
    const fromRoot = importsReachableFrom(join(packageDir, "src/index.ts"));
    expect(fromRoot.packages).toContain("@hono/zod-openapi");
    expect(fromRoot.unresolved).toEqual([]);
  });

  it("src/zod.ts 直接 import zod：依赖方向检查靠这一行看见 Zod", () => {
    // weapp-no-zod、shared-no-zod 按“能不能走到 zod”来拦，而 @hono/zod-openapi 解析到它的 dist/，
    // 被该检查的排除项滤掉（状态文件 W0-08 偏差 6）。所以这行直接 import 不能删，
    // 也不能改成只经 @hono/zod-openapi 拿 z：那样小程序与 shared 引包入口时门禁看不见。
    const scan = importsReachableFrom(join(packageDir, "src/zod.ts"));
    expect(scan.files.map((file) => file.slice(packageDir.length + 1))).toEqual(["src/zod.ts"]);
    expect(scan.packages).toEqual(["@hono/zod-openapi", "zod"]);
  });

  it("./types/* 只给类型，指向生成的声明文件；声明文件不引任何模块", () => {
    for (const name of ["merchant", "admin", "portal"]) {
      expect(manifest.exports[`./types/${name}`]).toEqual({ types: `./generated/${name}.d.ts` });
      const text = readFileSync(join(GENERATED_DIR, `${name}.d.ts`), "utf8");
      expect(text).not.toMatch(/^\s*import\s/m);
      expect(text).not.toMatch(/\bfrom\s+["']/);
    }
  });

  it("exports 精确登记已有子路径及 W2-02 的后台查询入口；纯常量与查询边界分别验证", () => {
    expect(Object.keys(manifest.exports)).toEqual([
      ".",
      "./errors",
      "./enums",
      "./registry",
      "./config/flags",
      "./config/params",
      "./authz",
      "./notify",
      "./analytics/events",
      "./types/merchant",
      "./types/admin",
      "./types/portal",
      "./queries/admin",
    ]);
  });

  it("./queries/admin 只暴露十份已落地查询 schema，不经契约根装配", () => {
    const target = manifest.exports["./queries/admin"]!;
    expect(target).toEqual({ types: "./src/queries/admin.ts", default: "./src/queries/admin.ts" });
    expect(Object.keys(adminQueries).sort()).toEqual([
      "ApprovalListQuerySchema",
      "AuditLogListQuerySchema",
      "DramaPriceListQuerySchema",
      "DramaPriceRevisionListQuerySchema",
      "DramaPriceSummaryQuerySchema",
      "MediaJobListQuerySchema",
      "OutboxDeliveryListQuerySchema",
      "StaffListQuerySchema",
      "TimerListQuerySchema",
      "WebhookEventListQuerySchema",
    ]);
    expect(adminQueries.StaffListQuerySchema).toBe(contract.StaffListQuerySchema);
    expect(adminQueries.ApprovalListQuerySchema).toBe(contract.ApprovalListQuerySchema);
    expect(adminQueries.AuditLogListQuerySchema).toBe(contract.AuditLogListQuerySchema);
    const scan = importsReachableFrom(join(packageDir, target.default!));
    expect(scan.files).not.toContain(join(packageDir, "src/index.ts"));
    expect(scan.unresolved).toEqual([]);
  });

  it("后台公开查询入口保留实际 CSV、布尔转换及跨字段拒绝", () => {
    expect(
      adminQueries.StaffListQuerySchema.parse({
        roleKey: "cs,finance",
        withLoad: "true",
        sort: "openWorkCount",
        pageSize: "50",
      }),
    ).toMatchObject({ roleKey: "cs,finance", withLoad: true, sort: "openWorkCount", pageSize: 50 });
    expect(adminQueries.StaffListQuerySchema.safeParse({ sort: "openWorkCount" }).success).toBe(
      false,
    );
    expect(
      adminQueries.ApprovalListQuerySchema.parse({
        kind: "qualification,qualification",
        overdue: "true",
        pageSize: "100",
      }),
    ).toMatchObject({ kind: ["qualification"], overdue: true, pageSize: 100, tab: "todo" });
    expect(adminQueries.ApprovalListQuerySchema.safeParse({ overdue: true }).success).toBe(false);
    expect(
      adminQueries.ApprovalListQuerySchema.safeParse({ kind: ["qualification"] }).success,
    ).toBe(false);
  });

  it("日志公开查询保留游标和原跨字段校验", () => {
    expect(
      adminQueries.AuditLogListQuerySchema.parse({ limit: "100", category: "param,dict" }),
    ).toMatchObject({ stream: "ops", limit: 100, category: "param,dict" });
    expect(
      adminQueries.AuditLogListQuerySchema.safeParse({
        targetId: "01900000-0000-7000-8000-000000000001",
        targetKey: "key",
      }).success,
    ).toBe(false);
    expect(
      adminQueries.AuditLogListQuerySchema.safeParse({
        createdFrom: "2026-10-08",
        createdTo: "2026-10-07",
      }).success,
    ).toBe(false);
  });

  it("contract 不依赖任何工作区包（验收 9）", () => {
    const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    expect(names.filter((name) => name.startsWith("@liyoxi/"))).toEqual([]);
  });
});
